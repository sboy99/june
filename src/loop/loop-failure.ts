/**
 * The Loop itself failed (Gate 2, the Approval store, the tool runtime threw), as opposed to the
 * model failing or a tool returning a failed result. The API reports it as the error code `tool_failed`.
 * The cause stays here for logs; its text never goes into this message.
 */
export class LoopFailure extends Error {
  constructor(override readonly cause: unknown) {
    super("The Loop failed while handling a tool call");
    this.name = "LoopFailure";
  }
}
