"""The one error type for a broken eval setup (bad case file, bad path)."""


class EvalSetupError(Exception):
    """The evals cannot run: a case file or an argument is invalid."""
