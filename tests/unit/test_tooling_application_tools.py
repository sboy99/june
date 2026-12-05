"""The file and web_fetch tools depend on their ports only: tested with in-memory fakes."""

import pytest

from june.shared.errors import ToolError
from june.tooling import FetchedPage
from june.tooling.application.tools.read_file import ReadFileTool
from june.tooling.application.tools.web_fetch import WebFetchTool
from june.tooling.application.tools.write_file import WriteFileTool

pytestmark = pytest.mark.unit


class FakeFiles:
    def __init__(self) -> None:
        self.reads: list[str] = []
        self.writes: list[tuple[str, str]] = []

    def read_text(self, path: str) -> str:
        self.reads.append(path)
        return "contents"

    def write_text(self, path: str, content: str) -> int:
        self.writes.append((path, content))
        return len(content)


class FakeFetcher:
    async def fetch(self, url: str) -> FetchedPage:
        return FetchedPage(url + "final", "page text")


async def test_read_file_returns_what_the_port_read():
    files = FakeFiles()

    assert await ReadFileTool(files).run({"path": "a.txt"}) == "contents"
    assert files.reads == ["a.txt"]


async def test_write_file_reports_the_bytes_the_port_wrote():
    files = FakeFiles()

    result = await WriteFileTool(files).run({"path": "a.txt", "content": "data"})

    assert result == "wrote 4 bytes to a.txt"
    assert files.writes == [("a.txt", "data")]


async def test_file_tools_reject_non_string_arguments_before_calling_the_port():
    files = FakeFiles()

    with pytest.raises(ToolError, match="'path' must be a string"):
        await ReadFileTool(files).run({"path": 1})
    with pytest.raises(ToolError, match="'content' must be a string"):
        await WriteFileTool(files).run({"path": "a", "content": 1})
    assert files.reads == [] and files.writes == []


async def test_web_fetch_frames_the_fetched_page_as_untrusted():
    result = await WebFetchTool(FakeFetcher()).run({"url": "http://a/"})

    assert result == "[untrusted web content from http://a/final]\npage text"


async def test_web_fetch_rejects_a_non_string_url():
    with pytest.raises(ToolError, match="'url' must be a string"):
        await WebFetchTool(FakeFetcher()).run({"url": 5})
