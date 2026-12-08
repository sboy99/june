const TAG = "tool_result";
const CLOSING_TAG = new RegExp(`</\\s*${TAG}`, "gi");

const escapeAttribute = (value: string): string =>
  value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * Wraps a tool result as untrusted data for the model. Any closing tag inside the content is
 * escaped, so the content cannot end the wrapper early and pose as instructions.
 */
export function wrapToolResult(toolName: string, content: string): string {
  const safe = content.replace(CLOSING_TAG, `&lt;/${TAG}`);
  return `<${TAG} tool="${escapeAttribute(toolName)}" untrusted="true">${safe}</${TAG}>`;
}
