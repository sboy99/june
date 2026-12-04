"""Signal handling for `ask` and `chat`: Ctrl-C is 130, SIGTERM is 143 (ADR 0019)."""

import asyncio
import signal
from collections.abc import Callable, Coroutine
from types import FrameType
from typing import Final

from june.interfaces.cli_errors import EXIT_INTERRUPTED, EXIT_TERMINATED

_SIGNAL_EXIT_CODES: Final = ((signal.SIGINT, EXIT_INTERRUPTED), (signal.SIGTERM, EXIT_TERMINATED))


class Terminated(BaseException):
    """Raised by a SIGTERM handler that cannot cancel a task (a blocking read)."""


async def run_until_signalled(command: Coroutine[object, object, int]) -> int:
    """Run `command`; a signal cancels it so its `finally` blocks clean up, then returns 130/143.

    The first signal fixes the exit code; later ones only cancel again, which abandons
    a bounded wait. A command that finishes anyway keeps its own exit code after Ctrl-C, but a
    SIGTERM always ends with 143 even when the command absorbed the cancel. The handlers are
    plain `signal.signal` ones, so a command may swap its own in and out (chat does while it
    reads and runs turns) without this one also firing.
    """
    loop = asyncio.get_running_loop()
    task = asyncio.ensure_future(command)
    received: list[int] = []

    def handler_for(code: int) -> Callable[[int, FrameType | None], None]:
        def on_signal(_number: int, _frame: FrameType | None) -> None:
            received.append(code)
            loop.call_soon_threadsafe(task.cancel)

        return on_signal

    previous = {
        number: signal.signal(number, handler_for(code)) for number, code in _SIGNAL_EXIT_CODES
    }
    try:
        code = await task
        # A SIGTERM whose cancel a bounded wait absorbed must still end with 143.
        return EXIT_TERMINATED if EXIT_TERMINATED in received else code
    except Terminated:
        return EXIT_TERMINATED
    except asyncio.CancelledError:
        if not received:
            raise
        return received[0]
    finally:
        for number, handler in previous.items():
            signal.signal(number, handler)
