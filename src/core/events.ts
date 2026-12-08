import type { Envelope } from "./envelope.ts";

/** Gate numbers: input (1), tool call (2), memory write (3), reply (4). */
export type GateId = 1 | 2 | 3 | 4;

/** Base shape of every domain event. */
export interface DomainEvent<TType extends string = string, TPayload = unknown> {
  readonly type: TType;
  readonly envelope: Envelope;
  readonly occurredAt: string;
  readonly payload: TPayload;
}

export type MemoryWrittenEvent = DomainEvent<"memory.written", { memoryId: string }>;
export type MemoryForgottenEvent = DomainEvent<"memory.forgotten", { memoryId: string }>;
export type ToolCalledEvent = DomainEvent<"tool.called", { toolName: string }>;
export type GateDeniedEvent = DomainEvent<"gate.denied", { gate: GateId; reason: string }>;
/** A Tool call denied by Gate 2 is a `gate.denied` event with `gate: 2`. */
export type ApprovalTimedOutEvent = DomainEvent<
  "approval.timed_out",
  { approvalId: string; toolCallId: string }
>;
export type JobCompletedEvent = DomainEvent<"job.completed", { jobId: string }>;
export type JobFailedEvent = DomainEvent<"job.failed", { jobId: string; attempts: number }>;

export type JuneEvent =
  | MemoryWrittenEvent
  | MemoryForgottenEvent
  | ToolCalledEvent
  | GateDeniedEvent
  | ApprovalTimedOutEvent
  | JobCompletedEvent
  | JobFailedEvent;

export type Unsubscribe = () => void;

export interface IEventBus {
  publish(event: JuneEvent): Promise<void>;
  subscribe<TType extends JuneEvent["type"]>(
    type: TType,
    handler: (event: Extract<JuneEvent, { type: TType }>) => void | Promise<void>,
  ): Unsubscribe;
}
