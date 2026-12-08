/** A failure the model may see as is: bad arguments, a path outside `/work`. Never retried. */
export class ToolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ToolError";
  }
}
