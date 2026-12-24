export interface SseFrame {
  readonly event: string;
  readonly data: string;
  /** The `id` field, when it is a whole number. */
  readonly id?: number;
}

/** A line end, except a lone `\r` at the very end: its `\n` may be in the next chunk. */
const LINE_END = /\r\n|\n|\r(?!$)/;

const WHOLE_NUMBER = /^\d+$/;

/** The text of the field `line` sets, or undefined when it sets another one. */
function fieldOf(line: string, name: string): string | undefined {
  if (!line.startsWith(`${name}:`)) return undefined;
  return line.slice(name.length + 1).replace(/^ /, "");
}

/**
 * The frames of a Server-Sent Events body. Comments, such as the server's heartbeat, are skipped,
 * and so is a frame the body ends in the middle of. Throws what reading the body throws.
 */
export async function* sseFrames(body: ReadableStream<Uint8Array>): AsyncGenerator<SseFrame> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let rest = "";
  let event = "";
  let data: readonly string[] = [];
  let id: number | undefined;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      const lines = (rest + decoder.decode(value, { stream: true })).split(LINE_END);
      rest = lines.pop() ?? "";
      for (const line of lines) {
        if (line === "") {
          if (data.length > 0) {
            const frame = { event: event || "message", data: data.join("\n") };
            yield id === undefined ? frame : { ...frame, id };
          }
          id = undefined;
          event = "";
          data = [];
          continue;
        }
        event = fieldOf(line, "event") ?? event;
        const numbered = fieldOf(line, "id");
        if (numbered && WHOLE_NUMBER.test(numbered)) id = Number(numbered);
        const added = fieldOf(line, "data");
        if (added !== undefined) data = [...data, added];
      }
    }
  } finally {
    // A reader that stops early frees the connection. A body that already failed has nothing to free.
    void reader.cancel().catch(() => undefined);
  }
}
