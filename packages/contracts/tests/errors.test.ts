import { errorResponseSchema } from "@june/contracts/errors";

import { checkSchema } from "./fixtures.ts";

checkSchema(
  "errorResponse",
  errorResponseSchema,
  { error: "schedule not found" },
  { message: "x" },
);
