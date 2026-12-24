import { useChatStatus } from "../status.ts";

export function Status() {
  const { warnings, errors, busy, jumpTo } = useChatStatus();
  return (
    <>
      <button type="button" onClick={() => jumpTo("warn")}>
        warnings: {warnings}
      </button>
      <button type="button" onClick={() => jumpTo("err")}>
        errors: {errors}
      </button>
      <output>{busy ? "busy" : "idle"}</output>
    </>
  );
}
