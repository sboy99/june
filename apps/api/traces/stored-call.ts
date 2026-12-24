import { SPAN_ATTRIBUTE, type StoredTrace, type TracedToolCall } from "@june/core";

import type { TraceSpan } from "./trace-steps.ts";

/** The stored Tool call a span ran or refused. */
export const storedCall = (
  span: TraceSpan,
  calls: StoredTrace["toolCalls"],
): TracedToolCall | undefined =>
  calls.find((call) => call.recordId === span.attributes[SPAN_ATTRIBUTE.toolRecordId]);

/** A call's stored (redacted, capped) args as the inspector shows them. */
export const argsText = ({ args }: TracedToolCall): string => JSON.stringify(args, null, 2);
