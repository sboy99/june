import { Hono } from "hono";

import { deleteUser, exportUser, type UserDeps } from "./service.ts";

export const CONFIRM_DELETE_HEADER = "X-Confirm-Delete";

/** Routes mounted at `/user`. */
export function userRoutes(deps: UserDeps): Hono {
  const routes = new Hono();

  routes.post("/export", async (c) => {
    const body = await exportUser(deps);
    return c.json(body, 200, { "Content-Disposition": 'attachment; filename="june-export.json"' });
  });

  routes.delete("/", async (c) => {
    const outcome = await deleteUser(deps, c.req.header(CONFIRM_DELETE_HEADER));
    if (outcome === "unconfirmed")
      return c.json(
        { error: `send the user id in the ${CONFIRM_DELETE_HEADER} header to delete everything` },
        400,
      );
    return c.json(outcome);
  });

  return routes;
}
