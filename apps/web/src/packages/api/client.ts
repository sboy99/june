import {
  type Approval,
  type ApprovalRequest,
  type ApprovalResponse,
  approvalListSchema,
  approvalResponseSchema,
} from "@june/contracts/approvals";
import type { LiveEvent } from "@june/contracts/events";
import type { ApprovalId, MemoryId, ScheduleId, SessionId, TraceId } from "@june/contracts/ids";
import type {
  ForgetAllResponse,
  Memory,
  MemoryCreateRequest,
  MemoryListQuery,
  MemorySupersedeRequest,
} from "@june/contracts/memory";
import type {
  Run,
  Schedule,
  ScheduleCreateRequest,
  ScheduleUpdateRequest,
} from "@june/contracts/schedules";
import type { StreamEvent } from "@june/contracts/stream";
import {
  type CancelTurnResponse,
  type CreateSessionResponse,
  cancelTurnResponseSchema,
  createSessionResponseSchema,
  type MessagePage,
  messagePageSchema,
  type ThreadPage,
  type ThreadState,
  threadPageSchema,
} from "@june/contracts/threads";
import type { TracedRun, TraceStep } from "@june/contracts/traces";
import { JuneError } from "./errors.ts";
import { createHttp } from "./lib/http.ts";
import { liveEvents } from "./lib/http-events.ts";
import { createHttpMemory } from "./lib/http-memory.ts";
import { createHttpTurns } from "./lib/http-turns.ts";
import type { SendMessageInput, SendOptions, StreamOptions } from "./lib/turn-options.ts";

export type { SendMessageInput, SendOptions, StreamOptions };

export interface PageQuery {
  /** The `nextCursor` of the page before. */
  readonly cursor?: string;
  /** 50 when absent, never more than 100. */
  readonly limit?: number;
}

export interface ForgetOptions {
  /** Aborting it inside the undo window of a deferring client keeps the Memory. */
  readonly signal?: AbortSignal;
  /** A deferring client deletes without waiting, a forget that is already waiting too. */
  readonly now?: boolean;
  /** Called by a deferring client as the delete goes out: there is no undoing it after. */
  readonly onSend?: () => void;
}

export interface ApprovalQuery {
  readonly sessionId?: SessionId;
  readonly status?: Approval["status"];
}

export interface TraceQuery {
  readonly sessionId?: SessionId;
}

export interface RunQuery {
  readonly scheduleId?: ScheduleId;
  readonly status?: Run["status"];
  /** Every run when absent. */
  readonly limit?: number;
}

/**
 * Everything the app can ask of June. Methods reject, and `stream` throws, with a `JuneError`.
 * A thread is a Session on the server.
 */
export interface JuneClient {
  readonly threads: {
    /** Last activity first. */
    list(query?: PageQuery): Promise<ThreadPage>;
    create(): Promise<CreateSessionResponse>;
    /** The threat and route legs of the thread; empty while June has none. */
    state(threadId: SessionId): Promise<ThreadState>;
  };
  readonly messages: {
    /** Newest first. */
    list(threadId: SessionId, query?: PageQuery): Promise<MessagePage>;
    /** Starts a Turn; read its events with `stream`. */
    send(threadId: SessionId, input: SendMessageInput, options?: SendOptions): Promise<void>;
  };
  readonly approvals: {
    /** Oldest first. */
    list(query?: ApprovalQuery): Promise<Approval[]>;
    /** Answers an ask; the Turn waiting on it goes on. The request names the ask's thread. */
    decide(id: ApprovalId, request: ApprovalRequest): Promise<ApprovalResponse>;
  };
  readonly schedules: {
    /** Oldest first. */
    list(): Promise<Schedule[]>;
    create(input: ScheduleCreateRequest): Promise<Schedule>;
    update(id: ScheduleId, input: ScheduleUpdateRequest): Promise<Schedule>;
    /** Its past runs stay. */
    delete(id: ScheduleId): Promise<void>;
    /** Starts a Run, a paused Schedule's too; `jobRuns.list` shows it and how it ends. */
    runNow(id: ScheduleId): Promise<void>;
  };
  readonly jobRuns: {
    /** Newest first. */
    list(query?: RunQuery): Promise<Run[]>;
  };
  readonly memory: {
    /** Importance first, then newest. */
    list(query?: MemoryListQuery): Promise<Memory[]>;
    create(input: MemoryCreateRequest): Promise<Memory>;
    /** Replaces the Memory with a corrected one, which has a new id. */
    supersede(id: MemoryId, input: MemorySupersedeRequest): Promise<Memory>;
    /** Deletes it for good. */
    forget(id: MemoryId, options?: ForgetOptions): Promise<void>;
    forgetAll(): Promise<ForgetAllResponse>;
  };
  readonly traces: {
    /** Newest first. */
    list(query?: TraceQuery): Promise<TracedRun[]>;
    /** The steps of one traced Turn; its id is the `traceId` of the Turn's messages. */
    get(id: TraceId): Promise<TraceStep[]>;
  };
  /** The events of the Turn `send` last started on the thread. */
  stream(threadId: SessionId, options?: StreamOptions): AsyncIterable<StreamEvent>;
  /**
   * The events of the thread's latest Turn from its start, whichever page sent it, to read on one
   * this page is not streaming. Throws `not_found` when June holds none.
   */
  attach(threadId: SessionId, options?: Pick<StreamOptions, "signal">): AsyncIterable<StreamEvent>;
  /**
   * Stops the thread's running Turns. Each stores what it had replied and ends its stream with a
   * cancelled `done`.
   */
  cancel(threadId: SessionId): Promise<CancelTurnResponse>;
  /**
   * What changes outside a Turn's stream. It reconnects by itself until `signal` aborts, and throws
   * only when June refuses it. Nothing is replayed: read everything it names again on each `ready`.
   */
  events(signal?: AbortSignal): AsyncIterable<LiveEvent>;
}

export interface HttpClientOptions {
  /** Where the API is, such as `http://localhost:3000`. */
  readonly baseUrl: string;
  /** The API token, sent as a bearer token. */
  readonly token?: string;
  readonly fetch?: typeof fetch;
}

function queryString({ cursor, limit }: PageQuery): string {
  const params = new URLSearchParams();
  if (cursor !== undefined) params.set("cursor", cursor);
  if (limit !== undefined) params.set("limit", String(limit));
  return params.size > 0 ? `?${params}` : "";
}

function approvalSearch({ sessionId, status }: ApprovalQuery): string {
  const params = new URLSearchParams();
  if (sessionId !== undefined) params.set("sessionId", sessionId);
  if (status !== undefined) params.set("status", status);
  return params.size > 0 ? `?${params}` : "";
}

/** For the areas the server has no routes for yet. */
const notImplemented = () => Promise.reject(new JuneError("server", "not implemented"));

/** A `JuneClient` over the June API. So far the server has routes for threads, messages, Turns, asks, memory and events. */
export function createHttpClient({
  baseUrl,
  token,
  // Wrapped, because a browser's `fetch` throws when it is called as another object's method.
  fetch: fetcher = (input, init) => fetch(input, init),
}: HttpClientOptions): JuneClient {
  const http = createHttp({ baseUrl, token, fetch: fetcher });
  const turns = createHttpTurns(http);

  return {
    threads: {
      list: async (query = {}) => http.json(threadPageSchema, `/sessions${queryString(query)}`),
      create: () => http.json(createSessionResponseSchema, "/sessions", { method: "POST" }),
      // The server has no source for it yet.
      state: async () => ({ threat: null, legs: [] }),
    },
    messages: {
      list: async (threadId, query = {}) =>
        http.json(
          messagePageSchema,
          `/sessions/${encodeURIComponent(threadId)}/messages${queryString(query)}`,
        ),
      send: turns.send,
    },
    approvals: {
      list: async (query = {}) =>
        http.json(approvalListSchema, `/approvals${approvalSearch(query)}`),
      decide: async (id, request) =>
        http.json(approvalResponseSchema, `/approvals/${encodeURIComponent(id)}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(request),
        }),
    },
    schedules: {
      list: notImplemented,
      create: notImplemented,
      update: notImplemented,
      delete: notImplemented,
      runNow: notImplemented,
    },
    jobRuns: { list: notImplemented },
    memory: createHttpMemory(http),
    traces: { list: notImplemented, get: notImplemented },
    stream: turns.stream,
    attach: turns.attach,
    events: (signal) => liveEvents(http, signal),
    cancel: async (threadId) =>
      http.json(cancelTurnResponseSchema, `/sessions/${encodeURIComponent(threadId)}/cancel`, {
        method: "POST",
      }),
  };
}
