import type { RunPayload } from "@june/core";

/** Reads a Run Job's payload and names the Run a fire time belongs to. */
export class RunPayloadParser {
  /** Throws `invalid run payload` unless the payload holds a user, a Schedule and a fire time. */
  public parse(text: string): RunPayload {
    const value: unknown = JSON.parse(text);
    const record =
      typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
    const { userId, scheduleId, fireTime } = record;
    if (
      typeof userId !== "string" ||
      typeof scheduleId !== "string" ||
      typeof fireTime !== "string"
    ) {
      throw new Error("invalid run payload");
    }
    return { userId, scheduleId, fireTime };
  }

  /** One Run per Schedule fire time, so a retried Job finds the Run its earlier attempt started. */
  public runIdFor(payload: RunPayload): string {
    return `run:${payload.scheduleId}:${payload.fireTime}`;
  }
}
