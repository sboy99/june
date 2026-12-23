import type { StreamEventInput } from "@june/contracts/stream";

/** A contract event as the api hands it to SSE: `type` names the frame, the other fields are its data. */
type Frame<Event> = Event extends { type: infer Type }
  ? { readonly event: Type; readonly data: Omit<Event, "type" | "id"> }
  : never;

/** Ends the replay of a stored Turn. */
export type ReplayedDoneEvent = Frame<Extract<StreamEventInput, { replayed: true }>>;

/** The events of a live Turn. The contract's `warn` is not sent yet. */
export type TurnEvent = Frame<Exclude<StreamEventInput, { replayed: true } | { type: "warn" }>>;
