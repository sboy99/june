import { expect, test } from "bun:test";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { serverOptions } from "./server-options.ts";

/** Well past Bun's default 10s idle timeout, which fires a little late. */
const SILENCE_MS = 13_000;
const TEST_TIMEOUT_MS = 25_000;

test(
  "keeps an SSE stream open while it is silent for longer than Bun's default idle timeout",
  async () => {
    // Arrange
    const app = new Hono().get("/", (c) =>
      streamSSE(c, async (stream) => {
        await stream.writeSSE({ event: "tool_call", data: "{}" });
        await Bun.sleep(SILENCE_MS);
        await stream.writeSSE({ event: "done", data: "{}" });
      }),
    );
    const server = Bun.serve(serverOptions({ hostname: "127.0.0.1", port: 0 }, app.fetch));

    // Act
    const text = await (await fetch(`http://127.0.0.1:${server.port}`)).text();
    await server.stop(true);

    // Assert
    expect(text).toContain("event: done");
  },
  TEST_TIMEOUT_MS,
);
