import { Hono } from "hono";

import type { UserService } from "./service.ts";

export const CONFIRM_DELETE_HEADER = "X-Confirm-Delete";

/** Routes mounted at `/user`. */
export function userRoutes(service: UserService): Hono {
  const routes = new Hono();

  routes.post("/export", async (c) => {
    const body = await service.exportUser();
    return c.json(body, 200, { "Content-Disposition": 'attachment; filename="june-export.json"' });
  });

  routes.delete("/", async (c) => {
    const outcome = await service.deleteUser(c.req.header(CONFIRM_DELETE_HEADER));
    if (outcome === "unconfirmed")
      return c.json(
        { error: `send the user id in the ${CONFIRM_DELETE_HEADER} header to delete everything` },
        400,
      );
    return c.json(outcome);
  });

  return routes;
}
