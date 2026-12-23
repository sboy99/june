import { z } from "zod";

// One branded string per kind of id, so a Turn's id cannot be passed where a Session's is meant.
// Threads are Sessions on the server, and the wire calls their id `sessionId`.

const id = <Brand extends string>() => z.string().min(1).brand<Brand>();

export const sessionIdSchema = id<"SessionId">();
export type SessionId = z.infer<typeof sessionIdSchema>;

/** A Turn's id is the id of its user message. */
export const turnIdSchema = id<"TurnId">();
export type TurnId = z.infer<typeof turnIdSchema>;

export const messageIdSchema = id<"MessageId">();
export type MessageId = z.infer<typeof messageIdSchema>;

export const traceIdSchema = id<"TraceId">();
export type TraceId = z.infer<typeof traceIdSchema>;

export const callIdSchema = id<"CallId">();
export type CallId = z.infer<typeof callIdSchema>;

export const approvalIdSchema = id<"ApprovalId">();
export type ApprovalId = z.infer<typeof approvalIdSchema>;

export const feedbackIdSchema = id<"FeedbackId">();
export type FeedbackId = z.infer<typeof feedbackIdSchema>;

export const scheduleIdSchema = id<"ScheduleId">();
export type ScheduleId = z.infer<typeof scheduleIdSchema>;

export const runIdSchema = id<"RunId">();
export type RunId = z.infer<typeof runIdSchema>;

export const memoryIdSchema = id<"MemoryId">();
export type MemoryId = z.infer<typeof memoryIdSchema>;

export const traceStepIdSchema = id<"TraceStepId">();
export type TraceStepId = z.infer<typeof traceStepIdSchema>;
