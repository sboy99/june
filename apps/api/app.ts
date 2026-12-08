import { Hono } from "hono";
import { echoRoutes } from "./echo/index.ts";
import { sessionRoutes, type SessionsDeps } from "./sessions/index.ts";
import type { EchoDeps } from "./echo/index.ts";

export type AppDeps = EchoDeps & SessionsDeps;

/** Builds the Hono app from injected collaborators; the composition root supplies them. */
export function createApp(deps: AppDeps): Hono {
  return new Hono().route("/echo", echoRoutes(deps)).route("/sessions", sessionRoutes(deps));
}
