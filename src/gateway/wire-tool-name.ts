/** Providers accept only [a-zA-Z0-9_-] in tool names, but June names tools `files.read`, `mcp.server.tool`. */
const INTERNAL_SEPARATOR = ".";
const WIRE_SEPARATOR = "__";

export const toWireToolName = (name: string): string =>
  name.replaceAll(INTERNAL_SEPARATOR, WIRE_SEPARATOR);

export const fromWireToolName = (name: string): string =>
  name.replaceAll(WIRE_SEPARATOR, INTERNAL_SEPARATOR);
