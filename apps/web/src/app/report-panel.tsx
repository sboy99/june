import { FieldReport } from "../packages/field-report/index.ts";
import { useActiveThread } from "../packages/threads/index.ts";

/** The field report of the thread on screen. */
export function ReportPanel() {
  const { thread } = useActiveThread();
  return <FieldReport threadId={thread?.id} />;
}
