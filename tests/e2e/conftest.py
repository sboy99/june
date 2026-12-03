import pytest

from phase5_support import HELPER, MAIN, Via, World, build_world


@pytest.fixture
def world(tmp_path) -> World:
    return build_world(tmp_path)


@pytest.fixture(params=[MAIN, HELPER])
def via(request) -> Via:
    """Runs the test once with the main loop making the call, once with a helper."""
    return Via(request.param)
