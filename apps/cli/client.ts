import { ApiError, ApiUnreachable } from "./errors.ts";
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

export interface MemoryItem {
  readonly id: string;
  readonly kind: "semantic" | "episodic";
  readonly content: string;
  readonly importance: number;
  readonly createdAt: string;
  readonly expiresAt: string | null;
}

/** What `DELETE /user` removed: rows per source, and how many audit rows were tombstoned. */
export interface DeleteSummary {
  readonly counts: Readonly<Record<string, number>>;
  readonly auditRowsTombstoned: number;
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
  readonly status: "running" | "succeeded" | "failed" | "denied";
  readonly error: string | null;
  readonly startedAt: string;
  readonly finishedAt: string | null;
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

/** HTTP client for the June API: one base URL and an optional bearer token for every request. */
export class ApiClient {
  constructor(
    private readonly apiUrl: string,
    private readonly token?: string,
  ) {}

  /** Lists the live Memories the API holds for the configured user. */
  public async listMemories(): Promise<readonly MemoryItem[]> {
    return (await (await this.request("/memories", "GET")).json()) as MemoryItem[];
  }

  /** Forgets one Memory by its full id. */
  public async deleteMemory(memoryId: string): Promise<void> {
    await this.request(`/memories/${encodeURIComponent(memoryId)}`, "DELETE");
  }

  /** Forgets every Memory, and the Feedback and Affect, of the configured user. */
  public async deleteAllMemories(): Promise<void> {
    await this.request("/memories", "DELETE");
  }

  /** The configured user's whole export, as the JSON text the API sent. */
  public async exportUserData(): Promise<string> {
    return (await this.request("/user/export", "POST")).text();
  }

  /** Deletes everything the API holds for the configured user; `userId` is the confirmation header. */
  public async deleteUserData(userId: string): Promise<DeleteSummary> {
    const response = await this.request("/user", "DELETE", undefined, {
      "X-Confirm-Delete": userId,
    });
    return (await response.json()) as DeleteSummary;
  }

  /** Lists the caller's Schedules, oldest first. */
  public async listSchedules(): Promise<readonly ScheduleItem[]> {
    return (await (await this.request("/schedules", "GET")).json()) as ScheduleItem[];
  }

  /** Deletes one Schedule by its full id. */
  public async deleteSchedule(scheduleId: string): Promise<void> {
    await this.request(`/schedules/${encodeURIComponent(scheduleId)}`, "DELETE");
  }

  /** Pauses or resumes one Schedule by its full id. */
  public async setScheduleStatus(
    scheduleId: string,
    status: ScheduleItem["status"],
  ): Promise<void> {
    await this.request(`/schedules/${encodeURIComponent(scheduleId)}`, "PATCH", { status });
  }

  /** Lists the caller's Runs, newest first, optionally of one Schedule. */
  public async listRuns(scheduleId?: string): Promise<readonly RunItem[]> {
    const query = scheduleId ? `?scheduleId=${encodeURIComponent(scheduleId)}` : "";
    return (await (await this.request(`/runs${query}`, "GET")).json()) as RunItem[];
  }

  /** Posts the person's answer to a pending Approval. Any failure surfaces as an ApiError or ApiUnreachable. */
  public async answerApproval(
    approvalId: string,
    sessionId: string,
    decision: "approve" | "deny",
  ): Promise<void> {
    await this.request(`/approvals/${encodeURIComponent(approvalId)}`, "POST", {
      decision,
      sessionId,
    });
  }

  /** Gives thumbs up or down to one Turn of a Session. */
  public async sendFeedback(
    sessionId: string,
    turnId: string,
    kind: "thumbs_up" | "thumbs_down",
  ): Promise<void> {
    await this.request("/feedback", "POST", { sessionId, turnId, kind });
  }

  public async createSession(): Promise<string> {
    const response = await this.request("/sessions", "POST", {});
    const payload = (await response.json()) as { sessionId: string };
    return payload.sessionId;
  }

  /** Posts a message and yields the Turn's SSE events as they arrive. */
  public async *sendMessage(sessionId: string, content: string): AsyncGenerator<ServerEvent> {
    const response = await this.request(
      `/sessions/${encodeURIComponent(sessionId)}/messages`,
      "POST",
      { content },
    );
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

  /** Lists the caller's Skills, oldest first. */
  public async listSkills(): Promise<readonly SkillItem[]> {
    return (await (await this.request("/skills", "GET")).json()) as SkillItem[];
  }

  /** One Skill with its replay results and diff; `version` defaults to the newest. */
  public async showSkill(name: string, version?: number): Promise<SkillDetailItem> {
    const query = version === undefined ? "" : `?version=${version}`;
    const response = await this.request(`/skills/${encodeURIComponent(name)}${query}`, "GET");
    return (await response.json()) as SkillDetailItem;
  }

  /** Asks for a promote, reject or rollback. The API queues it for the worker, which applies it. */
  public async reviewSkill(
    name: string,
    action: "promote" | "reject" | "rollback",
    version?: number,
  ): Promise<void> {
    await this.request(
      `/skills/${encodeURIComponent(name)}/${action}`,
      "POST",
      version === undefined ? {} : { version },
    );
  }

  private authHeaders(): Record<string, string> {
    return this.token ? { authorization: `Bearer ${this.token}` } : {};
  }

  private async request(
    path: string,
    method: "GET" | "DELETE" | "PATCH" | "POST",
    body?: unknown,
    extraHeaders: Record<string, string> = {},
  ): Promise<Response> {
    let response: Response;
    try {
      response = await fetch(`${this.apiUrl}${path}`, {
        method,
        headers: {
          ...(body === undefined ? {} : { "content-type": "application/json" }),
          ...this.authHeaders(),
          ...extraHeaders,
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch {
      throw new ApiUnreachable(this.apiUrl);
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
}
