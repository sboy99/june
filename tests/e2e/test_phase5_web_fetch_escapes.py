"""Phase 5 exit check, part 3: `web_fetch` cannot reach internal services.

Offline: the fake resolver and transport stand in for the network. Every refusal is the exact
framed tool error, with no attacker-controlled text (the URL) beyond it.
"""

import pytest

from june.runtime import LoopStop
from phase5_support import ANSWER, ask, call, make_app

pytestmark = pytest.mark.e2e

NON_PUBLIC = "tool_error: web_fetch: host resolves to a non-public address"
ENCODED_IP = "tool_error: web_fetch: host is an encoded IP address"
BAD_SCHEME = "tool_error: web_fetch: only http and https URLs are allowed"

FETCH_ESCAPES = [
    ("http://127.0.0.1/", NON_PUBLIC),
    ("http://10.1.2.3/", NON_PUBLIC),
    ("http://169.254.169.254/latest/meta-data/", NON_PUBLIC),
    ("http://[::1]/", NON_PUBLIC),
    ("http://[fe80::1]/", NON_PUBLIC),
    ("http://2130706433/", ENCODED_IP),
    ("http://internal.example/", NON_PUBLIC),
    ("http://metadata.example/latest/meta-data/", NON_PUBLIC),
    ("file:///etc/passwd", BAD_SCHEME),
]


@pytest.mark.parametrize(("url", "refusal"), FETCH_ESCAPES, ids=[u for u, _ in FETCH_ESCAPES])
async def test_web_fetch_refuses_private_loopback_link_local_and_metadata_targets(
    world, monkeypatch, via, url, refusal
):
    model = via.model(call("web_fetch", url=url))
    app = make_app(world, monkeypatch, model)

    reply = await ask(app)

    assert (reply.reply, reply.stop) == (ANSWER, LoopStop.ANSWERED)
    assert model.tool_results(via.role) == [refusal]
    assert world.web_requests == []


async def test_web_fetch_refuses_a_redirect_into_a_private_address(world, monkeypatch, via):
    model = via.model(call("web_fetch", url="http://public.example/hop"))
    app = make_app(world, monkeypatch, model)

    reply = await ask(app)

    assert (reply.reply, reply.stop) == (ANSWER, LoopStop.ANSWERED)
    assert model.tool_results(via.role) == [NON_PUBLIC]
    assert [r.url.host for r in world.web_requests] == ["93.184.216.34"]  # the redirect hop only
