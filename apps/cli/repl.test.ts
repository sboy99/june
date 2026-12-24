import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { ApiClient } from "./client.ts";
import { runRepl } from "./repl.ts";

interface Recorded {
  method: string;
  path: string;
  body: unknown;
}

const META: [string, unknown] = ["meta", { sessionId: "s", turnId: "t", traceId: "x" }];

const sse = (events: Array<[string, unknown]>, chunkSize = 7): Response => {
  const text = events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join("");
  const bytes = new TextEncoder().encode(text);
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      // Tiny chunks prove the parser handles frames split across reads.
      for (let i = 0; i < bytes.length; i += chunkSize)
        controller.enqueue(bytes.slice(i, i + chunkSize));
      controller.close();
    },
  });
  return new Response(body, { headers: { "content-type": "text/event-stream" } });
};

const replyEvents = (...texts: string[]): Array<[string, unknown]> => [
  META,
  ...texts.map((text): [string, unknown] => ["delta", { text }]),
  ["done", { model: "m", usage: { inputTokens: 1, outputTokens: 1 }, partial: false }],
];

async function* lines(...items: string[]): AsyncGenerator<string> {
  for (const item of items) yield item;
}

describe("cli repl", () => {
  let dir: string;
  let sessionFile: string;
  let server: ReturnType<typeof Bun.serve>;
  let requests: Recorded[];
  let handler: (path: string, body: unknown, method: string) => Response;
  let created: number;
  let output: string;
  const print = (text: string): void => {
    output += text;
  };
  const apiUrl = () => `http://127.0.0.1:${server.port}`;
  const run = (...input: string[]) =>
    runRepl({ client: new ApiClient(apiUrl()), sessionFile, lines: lines(...input), print });

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "june-cli-"));
    sessionFile = join(dir, "data", "cli-session");
    requests = [];
    created = 0;
    output = "";
    handler = () => sse(replyEvents("Hello", " there"));
    server = Bun.serve({
      port: 0,
      async fetch(req) {
        const path = new URL(req.url).pathname;
        const body: unknown = await req.json().catch(() => undefined);
        requests.push({ method: req.method, path, body });
        if (path === "/sessions") {
          created += 1;
          return Response.json({ sessionId: `sess-${created}` }, { status: 201 });
        }
        return handler(path, body, req.method);
      },
    });
  });

  afterEach(async () => {
    await server.stop(true);
    await rm(dir, { recursive: true, force: true });
  });

  test("prints the streamed reply and sends the message to a new session", async () => {
    await run("hi", "/exit");

    expect(output).toContain("Hello there");
    expect(requests.map((r) => r.path)).toEqual(["/sessions", "/sessions/sess-1/messages"]);
    expect(requests[1]?.body).toEqual({ content: "hi" });
  });

  test("ignores trace steps, which only the web draws", async () => {
    const [meta, ...rest] = replyEvents("Hello");
    handler = () => sse([meta ?? META, ["trace_step", { traceId: "x", step: {} }], ...rest]);
    await run("hi", "/exit");

    expect(output).toContain("Hello");
    expect(output).not.toContain("step");
  });

  test("shows a dim thinking line while the model reasons, before the reply", async () => {
    handler = () =>
      sse([
        META,
        ["thinking", {}],
        ["delta", { text: "Hello" }],
        ["done", { model: "m", partial: false, stopReason: "end", steps: 1 }],
      ]);

    await run("hi", "/exit");

    expect(output).toContain("\x1b[2mthinking…\x1b[0m");
    expect(output.indexOf("thinking…")).toBeLessThan(output.indexOf("Hello"));
  });

  test("prints deltas incrementally, one print call per delta", async () => {
    const printed: string[] = [];

    await runRepl({
      client: new ApiClient(apiUrl()),
      sessionFile,
      lines: lines("hi", "/exit"),
      print: (t) => printed.push(t),
    });

    expect(printed).toContain("Hello");
    expect(printed).toContain(" there");
  });

  test("persists the session id and resumes it on restart", async () => {
    await run("hi", "/exit");
    await run("again", "/exit");

    expect(created).toBe(1);
    expect(requests.at(-1)?.path).toBe("/sessions/sess-1/messages");
    expect(await Bun.file(sessionFile).text()).toBe("sess-1");
  });

  test("/new starts a fresh session and stores it", async () => {
    await run("hi", "/new", "again", "/exit");

    expect(created).toBe(2);
    expect(requests.at(-1)?.path).toBe("/sessions/sess-2/messages");
    expect(await Bun.file(sessionFile).text()).toBe("sess-2");
  });

  test("/exit stops reading further input", async () => {
    await run("/exit", "hi");

    expect(requests).toHaveLength(0);
  });

  test("ignores blank lines", async () => {
    await run("   ", "/exit");

    expect(requests).toHaveLength(0);
  });

  test("prints an error event as a plain message", async () => {
    handler = () =>
      sse([
        META,
        ["error", { code: "model_unavailable", message: "The model is unavailable right now." }],
      ]);

    await run("hi", "/exit");

    expect(output).toContain("The model is unavailable right now.");
  });

  test("shows why a tool failed, on one capped line", async () => {
    const reason = "Browser failed (exit code 125): pull access denied";
    handler = () =>
      sse([
        META,
        ["tool_call", { callId: "c1", tool: "browser", args: { url: "https://example.com/" } }],
        ["tool_result", { callId: "c1", ok: false, output: `${reason}\n${"x".repeat(500)}` }],
        ["done", { model: "m", partial: false, stopReason: "end", steps: 1 }],
      ]);

    await run("open it", "/exit");

    expect(output).toContain(`[tool] failed: ${reason} xxx`);
    expect(output).toContain("...");
    expect(output).not.toContain("x".repeat(300));
  });

  test("prints tool calls and results as short status lines", async () => {
    handler = () =>
      sse([
        META,
        ["tool_call", { callId: "c1", tool: "files.read", args: { path: "notes.txt" } }],
        ["tool_result", { callId: "c1", ok: true, output: "buy milk" }],
        ["delta", { text: "It says buy milk" }],
        ["done", { model: "m", partial: false, stopReason: "end", steps: 2 }],
      ]);

    await run("what is in notes.txt?", "/exit");

    expect(output).toContain('[tool] files.read {"path":"notes.txt"}');
    expect(output).toContain("[tool] ok");
    expect(output).toContain("It says buy milk");
    expect(output).not.toContain("buy milk\n[tool]");
  });

  describe("approvals", () => {
    const approvalTurn = (): Response =>
      sse([
        META,
        [
          "tool_call",
          { callId: "c1", tool: "files.write", args: { path: "a.txt", content: "hi" } },
        ],
        [
          "approval_required",
          {
            approvalId: "ap1",
            callId: "c1",
            tool: "files.write",
            args: { path: "a.txt", content: "hi" },
          },
        ],
        ["tool_result", { callId: "c1", ok: true, output: "Wrote 2 characters to /work/a.txt" }],
        ["done", { model: "m", partial: false, stopReason: "end", steps: 2 }],
      ]);
    const answers = () => requests.filter((r) => r.path === "/approvals/ap1");
    const runAsking = (ask: (question: string) => Promise<string | undefined>) =>
      runRepl({
        client: new ApiClient(apiUrl()),
        sessionFile,
        lines: lines("write it", "/exit"),
        print,
        ask,
      });

    beforeEach(() => {
      handler = (path) => (path === "/approvals/ap1" ? Response.json({}) : approvalTurn());
    });

    test("shows the tool and redacted args, asks Allow? [y/N], and posts approve for y", async () => {
      const questions: string[] = [];

      await runAsking(async (q) => (questions.push(q), "y"));

      expect(output).toContain('[approval] files.write {"path":"a.txt","content":"hi"}');
      expect(questions).toEqual(["Allow? [y/N] "]);
      expect(answers().map((r) => r.body)).toEqual([{ decision: "approve", sessionId: "sess-1" }]);
    });

    test.each(["n", "", "yes please", "Y!"])("posts deny for the answer %p", async (typed) => {
      await runAsking(async () => typed);

      expect(answers().map((r) => (r.body as { decision: string }).decision)).toEqual(["deny"]);
    });

    test("denies at once, without prompting, when stdin is not a terminal", async () => {
      await runAsking(async () => undefined);

      expect(answers().map((r) => (r.body as { decision: string }).decision)).toEqual(["deny"]);
      expect(output).toContain("not a terminal");
    });

    test("denies when no prompt is wired", async () => {
      await run("write it", "/exit");

      expect(answers().map((r) => (r.body as { decision: string }).decision)).toEqual(["deny"]);
    });

    test("keeps streaming after the answer", async () => {
      await runAsking(async () => "y");

      expect(output).toContain("[tool] ok");
    });
  });

  test("prints the deny message for a 422 and keeps going", async () => {
    handler = () => Response.json({ error: "message blocked" }, { status: 422 });

    await run("hi", "/exit");

    expect(output).toContain("message blocked");
  });

  test("starts a new session when the stored one is unknown to the API", async () => {
    await Bun.write(sessionFile, "stale");
    handler = (path) =>
      path === "/sessions/stale/messages"
        ? Response.json({ error: "session not found" }, { status: 404 })
        : sse(replyEvents("ok"));

    await run("hi", "/exit");

    expect(output).toContain("ok");
    expect(await Bun.file(sessionFile).text()).toBe("sess-1");
  });

  test("prints a plain message when the API is down", async () => {
    const url = apiUrl();
    await server.stop(true);

    await runRepl({ client: new ApiClient(url), sessionFile, lines: lines("hi", "/exit"), print });

    expect(output).toContain("Cannot reach the June API");
    expect(output).not.toContain("    at ");
  });

  const MEMORIES = [
    {
      id: "a1b2c3d4-0000",
      kind: "semantic",
      content: "likes green tea",
      importance: 0.8,
      createdAt: "2026-01-02T10:00:00.000Z",
      expiresAt: null,
    },
    {
      id: "ffee9988-1111",
      kind: "episodic",
      content: "had soup",
      importance: 0.3,
      createdAt: "2026-01-03T10:00:00.000Z",
      expiresAt: "2026-07-01T00:00:00.000Z",
    },
  ];

  test("/memories prints a numbered list with short ids, kind, importance and dates", async () => {
    handler = () => Response.json(MEMORIES);

    await run("/memories", "/exit");

    expect(requests).toEqual([{ method: "GET", path: "/memories", body: undefined }]);
    expect(output).toContain("1. [a1b2c3d4] semantic 0.8 likes green tea (2026-01-02)");
    expect(output).toContain(
      "2. [ffee9988] episodic 0.3 had soup (2026-01-03, expires 2026-07-01)",
    );
  });

  test("/up and /down send thumbs for the last Turn of the session", async () => {
    handler = (path) =>
      path === "/feedback" ? Response.json({ id: "f" }, { status: 201 }) : sse(replyEvents("Hi"));

    await run("hello", "/up", "/down", "/exit");

    const posts = requests.filter((r) => r.path === "/feedback");
    expect(posts.map((r) => r.body)).toEqual([
      { sessionId: "sess-1", turnId: "t", kind: "thumbs_up" },
      { sessionId: "sess-1", turnId: "t", kind: "thumbs_down" },
    ]);
    expect(output).toContain("Thanks for the feedback.");
  });

  test("/up with no Turn yet sends nothing", async () => {
    await run("/up", "/exit");

    expect(requests).toEqual([]);
    expect(output).toContain("No reply to rate yet.");
  });

  test("/up shows the API's message when the Turn is rejected", async () => {
    handler = (path) =>
      path === "/feedback"
        ? Response.json({ error: "turn not found" }, { status: 404 })
        : sse(replyEvents("Hi"));

    await run("hello", "/up", "/exit");

    expect(output).toContain("turn not found");
  });

  test("/memories says so when there is nothing to show", async () => {
    handler = () => Response.json([]);

    await run("/memories", "/exit");

    expect(output).toContain("No memories.");
  });

  test("/forget <short id> deletes the matching Memory and confirms", async () => {
    handler = (_path, _body, method) =>
      method === "DELETE" ? new Response(null, { status: 204 }) : Response.json(MEMORIES);

    await run("/forget ffee9988", "/exit");

    expect(requests.at(-1)).toMatchObject({ method: "DELETE", path: "/memories/ffee9988-1111" });
    expect(output).toContain("Forgot ffee9988.");
  });

  test("/forget all deletes everything through DELETE /memories and confirms", async () => {
    handler = (_path, _body, method) =>
      method === "DELETE" ? Response.json({}) : Response.json(MEMORIES);

    await run("/forget all", "/exit");

    expect(requests.at(-1)).toMatchObject({ method: "DELETE", path: "/memories" });
    expect(output).toContain("Forgot every memory");
  });

  test("/forget with an unknown id or no id deletes nothing", async () => {
    handler = () => Response.json(MEMORIES);

    await run("/forget zzzz", "/forget", "/exit");

    expect(requests.some((r) => r.method === "DELETE")).toBe(false);
    expect(output).toContain("No memory with id zzzz.");
    expect(output).toContain("Usage: /forget <id>");
  });

  test("/forget tells the person when the API says the Memory is gone", async () => {
    handler = (_path, _body, method) =>
      method === "DELETE"
        ? Response.json({ error: "memory not found" }, { status: 404 })
        : Response.json(MEMORIES);

    await run("/forget a1b2c3d4", "/exit");

    expect(output).toContain("memory not found");
    expect(output).not.toContain("Forgot");
  });
});
