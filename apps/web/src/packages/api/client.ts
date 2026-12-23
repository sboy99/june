import type { Approval, ApprovalRequest, ApprovalResponse } from "@june/contracts/approvals";
import type { ApprovalId, MemoryId, ScheduleId, SessionId, TraceId } from "@june/contracts/ids";
import type {
  ForgetAllResponse,
  Memory,
  MemoryCreateRequest,
  MemoryListQuery,
} from "@june/contracts/memory";
import type {
  Run,
  Schedule,
  ScheduleCreateRequest,
  ScheduleUpdateRequest,
} from "@june/contracts/schedules";
import type { StreamEvent } from "@june/contracts/stream";
import type { CreateSessionResponse, MessagePage, ThreadPage } from "@june/contracts/threads";
import type { TracedRun, TraceStep } from "@june/contracts/traces";

export interface PageQuery {
  /** The `nextCursor` of the page before. */
  readonly cursor?: string;
  /** 50 when absent, never more than 100. */
  readonly limit?: number;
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

export interface SendMessageInput {
  readonly text: string;
  /** A repeated key starts no new Turn: `stream` replays the one it started. */
  readonly idempotencyKey?: string;
}

export interface SendOptions {
  /** Aborting it aborts the Turn. */
  readonly signal?: AbortSignal;
}

export interface StreamOptions {
  /** Yield only the events after this id. */
  readonly lastEventId?: number;
  /** Aborting it aborts the Turn and ends the iteration without an error. */
  readonly signal?: AbortSignal;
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
    /** Answers with the running Run; `jobRuns.list` shows how it ended. */
    runNow(id: ScheduleId): Promise<Run>;
  };
  readonly jobRuns: {
    /** Newest first. */
    list(query?: RunQuery): Promise<Run[]>;
  };
  readonly memory: {
    /** Importance first, then newest. */
    list(query?: MemoryListQuery): Promise<Memory[]>;
    create(input: MemoryCreateRequest): Promise<Memory>;
    /** Puts a forgotten Memory back as it was, id included. */
    restore(memory: Memory): Promise<Memory>;
    forget(id: MemoryId): Promise<void>;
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
}
