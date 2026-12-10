import { parseSse } from "./sse.ts";

export type ServerEvent =
  | {
      readonly event: "meta";
      readonly data: {
        sessionId: string;
        turnId: string;
        traceId: string;
        tools?: readonly string[];
      };
    }
  | { readonly event: "delta"; readonly data: { text: string } }
  | { readonly event: "thinking"; readonly data: Record<string, never> }
  | {
      readonly event: "tool_call";
      readonly data: { callId: string; tool: string; args: Record<string, unknown> };
    }
  | {
      readonly event: "tool_result";
      readonly data: { callId: string; ok: boolean; output: string };
    }
  | {
      readonly event: "approval_required";
      readonly data: {
        approvalId: string;
        callId: string;
        tool: string;
        args: Record<string, unknown>;
      };
    }
  | {
      readonly event: "done";
      readonly data: { model: string; partial: boolean; stopReason?: string; steps?: number };
    }
  | { readonly event: "error"; readonly data: { code: string; message: string } };

export class ApiUnreachable extends Error {
  constructor(readonly url: string) {
    super(`Cannot reach ${url}`);
    this.name = "ApiUnreachable";
  }
}

/** The API answered with a non-success status; `message` is safe to show the user. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

let bearerToken: string | undefined;

/** Sets (or clears) the API token every request carries as `Authorization: Bearer`. Called once at startup. */
export function useApiToken(token: string | undefined): void {
  bearerToken = token;
}

const authHeaders = (): Record<string, string> =>
  bearerToken ? { authorization: `Bearer ${bearerToken}` } : {};

async function post(apiUrl: string, path: string, body: unknown): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(`${apiUrl}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...authHeaders() },
      body: JSON.stringify(body),
    });
  } catch {
    throw new ApiUnreachable(apiUrl);
  }
  if (response.ok) return response;
  const payload: unknown = await response.json().catch(() => undefined);
  const message =
    payload &&
    typeof payload === "object" &&
    "error" in payload &&
    typeof payload.error === "string"
      ? payload.error
      : `The API returned status ${response.status}.`;
  throw new ApiError(response.status, message);
}

export interface MemoryItem {
  readonly id: string;
  readonly kind: "semantic" | "episodic";
  readonly content: string;
  readonly importance: number;
  readonly createdAt: string;
  readonly expiresAt: string | null;
}

async function apiRequest(
  apiUrl: string,
  path: string,
  method: "GET" | "DELETE" | "PATCH" | "POST",
  body?: unknown,
  extraHeaders: Record<string, string> = {},
): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(`${apiUrl}${path}`, {
      method,
      headers: {
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        ...authHeaders(),
        ...extraHeaders,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch {
    throw new ApiUnreachable(apiUrl);
  }
  if (response.ok) return response;
  const payload: unknown = await response.json().catch(() => undefined);
  const message =
    payload &&
    typeof payload === "object" &&
    "error" in payload &&
    typeof payload.error === "string"
      ? payload.error
      : `The API returned status ${response.status}.`;
  throw new ApiError(response.status, message);
}

/** Lists the live Memories the API holds for the configured user. */
export async function listMemories(apiUrl: string): Promise<readonly MemoryItem[]> {
  const response = await apiRequest(apiUrl, "/memories", "GET");
  return (await response.json()) as MemoryItem[];
}

/** Forgets one Memory by its full id. */
export async function deleteMemory(apiUrl: string, memoryId: string): Promise<void> {
  await apiRequest(apiUrl, `/memories/${encodeURIComponent(memoryId)}`, "DELETE");
}

/** Forgets every Memory, and the Feedback and Affect, of the configured user. */
export async function deleteAllMemories(apiUrl: string): Promise<void> {
  await apiRequest(apiUrl, "/memories", "DELETE");
}

/** What `DELETE /user` removed: rows per source, and how many audit rows were tombstoned. */
export interface DeleteSummary {
  readonly counts: Readonly<Record<string, number>>;
  readonly auditRowsTombstoned: number;
}

/** The configured user's whole export, as the JSON text the API sent. */
export async function exportUserData(apiUrl: string): Promise<string> {
  return (await apiRequest(apiUrl, "/user/export", "POST")).text();
}

/** Deletes everything the API holds for the configured user; `userId` is the confirmation header. */
export async function deleteUserData(apiUrl: string, userId: string): Promise<DeleteSummary> {
  return (await (
    await apiRequest(apiUrl, "/user", "DELETE", undefined, { "X-Confirm-Delete": userId })
  ).json()) as DeleteSummary;
}

export interface ScheduleItem {
  readonly id: string;
  readonly cron: string;
  readonly timezone: string;
  readonly prompt: string;
  readonly status: "active" | "paused";
  readonly nextRunAt: string;
  readonly createdAt: string;
}

export interface RunItem {
  readonly id: string;
  readonly scheduleId: string;
  readonly sessionId: string;
  readonly fireTime: string;
  readonly status: "running" | "succeeded" | "failed";
  readonly error: string | null;
  readonly startedAt: string;
  readonly finishedAt: string | null;
}

/** Lists the caller's Schedules, oldest first. */
export async function listSchedules(apiUrl: string): Promise<readonly ScheduleItem[]> {
  return (await (await apiRequest(apiUrl, "/schedules", "GET")).json()) as ScheduleItem[];
}

/** Deletes one Schedule by its full id. */
export async function deleteSchedule(apiUrl: string, scheduleId: string): Promise<void> {
  await apiRequest(apiUrl, `/schedules/${encodeURIComponent(scheduleId)}`, "DELETE");
}

/** Pauses or resumes one Schedule by its full id. */
export async function setScheduleStatus(
  apiUrl: string,
  scheduleId: string,
  status: ScheduleItem["status"],
): Promise<void> {
  await apiRequest(apiUrl, `/schedules/${encodeURIComponent(scheduleId)}`, "PATCH", { status });
}

/** Lists the caller's Runs, newest first, optionally of one Schedule. */
export async function listRuns(apiUrl: string, scheduleId?: string): Promise<readonly RunItem[]> {
  const query = scheduleId ? `?scheduleId=${encodeURIComponent(scheduleId)}` : "";
  return (await (await apiRequest(apiUrl, `/runs${query}`, "GET")).json()) as RunItem[];
}

/** Posts the person's answer to a pending Approval. Any failure surfaces as an ApiError or ApiUnreachable. */
export async function answerApproval(
  apiUrl: string,
  approvalId: string,
  sessionId: string,
  decision: "approve" | "deny",
): Promise<void> {
  await post(apiUrl, `/approvals/${encodeURIComponent(approvalId)}`, { decision, sessionId });
}

/** Gives thumbs up or down to one Turn of a Session. */
export async function sendFeedback(
  apiUrl: string,
  sessionId: string,
  turnId: string,
  kind: "thumbs_up" | "thumbs_down",
): Promise<void> {
  await post(apiUrl, "/feedback", { sessionId, turnId, kind });
}

export async function createSession(apiUrl: string): Promise<string> {
  const response = await post(apiUrl, "/sessions", {});
  const payload = (await response.json()) as { sessionId: string };
  return payload.sessionId;
}

/** Posts a message and yields the Turn's SSE events as they arrive. */
export async function* sendMessage(
  apiUrl: string,
  sessionId: string,
  content: string,
): AsyncGenerator<ServerEvent> {
  const response = await post(apiUrl, `/sessions/${encodeURIComponent(sessionId)}/messages`, {
    content,
  });
  if (!response.body) return;
  for await (const frame of parseSse(response.body)) {
    let data: unknown;
    try {
      data = JSON.parse(frame.data);
    } catch {
      continue;
    }
    yield { event: frame.event, data } as ServerEvent;
  }
}

export type SkillStatus = "draft" | "staged" | "active" | "deprecated";

export interface SkillItem {
  readonly name: string;
  readonly status: SkillStatus;
  readonly activeVersion: number | null;
  readonly latestVersion: number;
  readonly evalScore: number | null;
  readonly updatedAt: string;
}

export interface SkillDetailItem {
  readonly name: string;
  readonly status: SkillStatus;
  readonly activeVersion: number | null;
  readonly shown: {
    readonly version: number;
    readonly toolCeiling: readonly string[];
    readonly evalScore: number | null;
    readonly replay: {
      readonly results: readonly {
        test: string;
        baselinePassed: boolean;
        withSkillPassed: boolean;
      }[];
      readonly baselinePassed: number;
      readonly withSkillPassed: number;
      readonly regressions: number;
      readonly judge: { passed: boolean; reason: string } | null;
    } | null;
  };
  readonly diff: {
    readonly base: number | null;
    readonly files: readonly { path: string; change: string; patch: string }[];
  };
}

/** Lists the caller's Skills, oldest first. */
export async function listSkills(apiUrl: string): Promise<readonly SkillItem[]> {
  return (await (await apiRequest(apiUrl, "/skills", "GET")).json()) as SkillItem[];
}

/** One Skill with its replay results and diff; `version` defaults to the newest. */
export async function showSkill(
  apiUrl: string,
  name: string,
  version?: number,
): Promise<SkillDetailItem> {
  const query = version === undefined ? "" : `?version=${version}`;
  return (await (
    await apiRequest(apiUrl, `/skills/${encodeURIComponent(name)}${query}`, "GET")
  ).json()) as SkillDetailItem;
}

/** Asks for a promote, reject or rollback. The API queues it for the worker, which applies it. */
export async function reviewSkill(
  apiUrl: string,
  name: string,
  action: "promote" | "reject" | "rollback",
  version?: number,
): Promise<void> {
  await post(
    apiUrl,
    `/skills/${encodeURIComponent(name)}/${action}`,
    version === undefined ? {} : { version },
  );
}
