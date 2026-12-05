"""In-memory `Metrics` adapter: keeps counters for the life of the process."""

from june.observability.aggregate import Aggregator


class InMemoryMetrics(Aggregator):
    """A `Metrics` that keeps everything in memory; `snapshot()` reads it back.

    Built only by the composition root (and tests); nothing else imports it.
    """
