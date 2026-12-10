import type { SkillReviewAction } from "@june/core";
import { Hono } from "hono";
import type { Context } from "hono";

import { parseName, parseStatus, parseVersion } from "./parser.ts";
import { listSkills, requestReview, showSkill, type SkillsDeps } from "./service.ts";

const NOT_FOUND = { error: "skill not found" };
const REVIEW_ACTIONS: readonly SkillReviewAction[] = ["promote", "reject", "rollback"];

/**
 * Routes mounted at `/skills`. Reads are served here; promote, reject and rollback are queued for
 * the worker (202), which is the only writer of the skills repo. There is no route a model can reach.
 */
export function skillRoutes(deps: SkillsDeps): Hono {
  const routes = new Hono();

  routes.get("/", async (c) => {
    const status = parseStatus(c.req.query("status"));
    if (!status.ok) return c.json({ error: status.error }, 400);
    return c.json(await listSkills(deps, status.value));
  });

  routes.get("/:name", async (c) => {
    const name = parseName(c.req.param("name"));
    const version = parseVersion(c.req.query("version"));
    if (!name.ok) return c.json({ error: name.error }, 400);
    if (!version.ok) return c.json({ error: version.error }, 400);
    const detail = await showSkill(deps, name.value, version.value);
    return detail ? c.json(detail) : c.json(NOT_FOUND, 404);
  });

  for (const action of REVIEW_ACTIONS)
    routes.post(`/:name/${action}`, (c) => review(c, deps, action));

  return routes;
}

async function review(c: Context, deps: SkillsDeps, action: SkillReviewAction): Promise<Response> {
  const name = parseName(c.req.param("name") ?? "");
  const body: unknown = await c.req.json().catch(() => ({}));
  const version = parseVersion(
    typeof body === "object" && body !== null ? (body as { version?: unknown }).version : undefined,
  );
  if (!name.ok) return c.json({ error: name.error }, 400);
  if (!version.ok) return c.json({ error: version.error }, 400);
  const outcome = await requestReview(deps, name.value, action, version.value);
  if (outcome.status === "not_found") return c.json(NOT_FOUND, 404);
  if (outcome.status === "refused") return c.json({ error: outcome.reason }, 409);
  return c.json({ jobId: outcome.jobId }, 202);
}
