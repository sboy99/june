import { errorName, safeErrorText } from "@june/core";
import { Hono } from "hono";
import { cors } from "hono/cors";

import { type AffectDeps, affectRoutes, AffectService } from "./affect";
import { approvalRoutes, type ApprovalsDeps } from "./approvals";
import { type EchoDeps, echoRoutes, EchoService } from "./echo";
import { eventRoutes, type EventsDeps } from "./events";
import { type FeedbackDeps, feedbackRoutes } from "./feedback";
import { type HealthDeps, healthRoutes } from "./health";
import { type MemoriesDeps, MemoriesService, memoryRoutes } from "./memories";
import { runRoutes, type RunsDeps, RunsService } from "./runs";
import { scheduleRoutes, type SchedulesDeps, SchedulesService } from "./schedules";
import { createTurnRunner, sessionRoutes, type SessionsDeps, SessionsService } from "./sessions";
import { toApiError } from "./shared/error-mapper.ts";
import { type InboundDeps, requireToken } from "./shared/inbound.ts";
import { skillRoutes, type SkillsDeps, SkillsService } from "./skills";
import { traceRoutes, type TracesDeps, TracesService } from "./traces";
import { type UserDeps, userRoutes, UserService } from "./user";

export type HonoAppDeps = EchoDeps &
  SessionsDeps &
  ApprovalsDeps &
  MemoriesDeps &
  SchedulesDeps &
  RunsDeps &
  TracesDeps &
  FeedbackDeps &
  AffectDeps &
  SkillsDeps &
  Partial<HealthDeps> &
  InboundDeps &
  Partial<Pick<UserDeps, "userData">> &
  Partial<Pick<EventsDeps, "liveEvents" | "closing" | "eventTiming">>;

/** How long a browser may reuse a preflight's answer. */
const PREFLIGHT_MAX_AGE_S = 600;

/** Builds the Hono app from injected collaborators; the composition root supplies them. */
export function createHonoApp(deps: HonoAppDeps): Hono {
  const app = new Hono();
  // Ahead of the token check: a preflight carries no token, and a refusal must be readable too.
  if (deps.webOrigin) {
    app.use(
      "*",
      cors({
        origin: deps.webOrigin,
        allowHeaders: ["Authorization", "Content-Type", "Idempotency-Key", "Last-Event-ID"],
        exposeHeaders: ["Retry-After", "Idempotent-Replay"],
        maxAge: PREFLIGHT_MAX_AGE_S,
      }),
    );
  }
  // Registered before the routes so it guards every one mounted below; health is exempt inside it.
  if (deps.auth) app.use("*", requireToken(deps.auth));
  app
    .onError((error, c) => {
      const mapped = toApiError(error);
      const span = deps.tracer.startSpan("api.error");
      span.setError(errorName(error));
      deps.logger
        ?.child({ traceId: span.traceId, spanId: span.spanId })
        .error("request.failed", { status: mapped.status, error: safeErrorText(error) });
      span.end();
      return c.json(mapped.body, mapped.status);
    })
    .route("/echo", echoRoutes(deps, new EchoService(deps)))
    .route("/sessions", sessionRoutes(deps, new SessionsService(deps, createTurnRunner(deps))))
    .route("/approvals", approvalRoutes(deps))
    .route("/memories", memoryRoutes(new MemoriesService(deps)))
    .route("/skills", skillRoutes(new SkillsService(deps)))
    .route("/schedules", scheduleRoutes(new SchedulesService(deps)))
    .route("/runs", runRoutes(new RunsService(deps)))
    .route("/traces", traceRoutes(new TracesService(deps)))
    .route("/feedback", feedbackRoutes(deps))
    .route("/affect", affectRoutes(new AffectService(deps)));
  // The live event stream is mounted only when the composition root supplies the change log.
  if (deps.liveEvents) app.route("/events", eventRoutes({ ...deps, liveEvents: deps.liveEvents }));
  // User data export and delete are mounted only when the composition root supplies a `UserDataService`.
  const withUser = deps.userData
    ? app.route(
        "/user",
        userRoutes(new UserService({ userId: deps.userId, userData: deps.userData })),
      )
    : app;
  // Probes are mounted only when the composition root supplies a HealthService.
  return deps.health ? withUser.route("/", healthRoutes({ health: deps.health })) : withUser;
}
