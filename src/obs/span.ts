import type { ITraceSpanOptions } from "@june/core";

export type { ISpanExporter, SpanData, SpanStatus } from "@june/core";

export type Attributes = NonNullable<ITraceSpanOptions["attributes"]>;
export type AttributeValue = Attributes[string];
