import { safeErrorText } from "@june/core";
import { Hono } from "hono";

import { type AffectDeps, affectRoutes, AffectService } from "./affect/index.ts";
import { approvalRoutes, type ApprovalsDeps } from "./approvals/index.ts";
import { type EchoDeps, echoRoutes, EchoService } from "./echo/index.ts";
import { type FeedbackDeps, feedbackRoutes } from "./feedback/index.ts";
import { type HealthDeps, healthRoutes } from "./health/index.ts";
import { type MemoriesDeps, MemoriesService, memoryRoutes } from "./memories/index.ts";
import { runRoutes, type RunsDeps, RunsService } from "./runs/index.ts";
import { scheduleRoutes, type SchedulesDeps, SchedulesService } from "./schedules/index.ts";
import { sessionRoutes, type SessionsDeps, SessionsService } from "./sessions/index.ts";
import { toApiError } from "./shared/error-mapper.ts";
import { type InboundDeps, requireToken } from "./shared/inbound.ts";
import { skillRoutes, type SkillsDeps, SkillsService } from "./skills/index.ts";
import { type UserDeps, userRoutes, UserService } from "./user/index.ts";

export type HonoAppDeps = EchoDeps &
  SessionsDeps &
  ApprovalsDeps &
  MemoriesDeps &
  SchedulesDeps &
  RunsDeps &
  FeedbackDeps &
  AffectDeps &
  SkillsDeps &
  Partial<HealthDeps> &
  InboundDeps &
  Partial<Pick<UserDeps, "userData">>;

/** Builds the Hono app from injected collaborators; the composition root supplies them. */
export function createHonoApp(deps: HonoAppDeps): Hono {
  const app = new Hono();
  // Registered first so it guards every route mounted below; health is exempt inside it.
  if (deps.auth) app.use("*", requireToken(deps.auth));
  app
    .onError((error, c) => {
      const mapped = toApiError(error);
      const span = deps.tracer.startSpan("api.error");
      span.setError(safeErrorText(error));
      deps.logger
        ?.child({ traceId: span.traceId, spanId: span.spanId })
        .error("request.failed", { status: mapped.status, error: safeErrorText(error) });
      span.end();
      return c.json(mapped.body, mapped.status);
    })
    .route("/echo", echoRoutes(deps, new EchoService(deps)))
    .route("/sessions", sessionRoutes(deps, new SessionsService(deps)))
    .route("/approvals", approvalRoutes(deps))
    .route("/memories", memoryRoutes(new MemoriesService(deps)))
    .route("/skills", skillRoutes(new SkillsService(deps)))
    .route("/schedules", scheduleRoutes(new SchedulesService(deps)))
    .route("/runs", runRoutes(new RunsService(deps)))
    .route("/feedback", feedbackRoutes(deps))
    .route("/affect", affectRoutes(new AffectService(deps)));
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
