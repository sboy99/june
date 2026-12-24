import { useState } from "react";
import { useLiveSync } from "../packages/api/sync.ts";
import { type AskChannel, ChatView, useReattach } from "../packages/chat/index.ts";
import { MemoryView } from "../packages/memory/index.ts";
import { ForgetNotices } from "../packages/memory/notices.ts";
import { MemoryPeek } from "../packages/memory/peek.ts";
import { ModelChip, SettingsMenu } from "../packages/settings/index.ts";
import { AppShell } from "../packages/shell/index.ts";
import { RoutesList, ThreadTabs } from "../packages/threads/index.ts";
import { VisualizeView } from "../packages/visualize/index.ts";
import { showInVisualize, type ToolCallTraceStep } from "../packages/visualize/selection.ts";
import { NextRunLink } from "./next-run-link.tsx";
import { NoticeCounts } from "./notice-counts.tsx";
import { StatusPlaceholder } from "./placeholders.tsx";
import { ReportPanel } from "./report-panel.tsx";
import { useRoute } from "./routes.ts";
import { SchedulesSlot } from "./schedules-slot.tsx";
import { ViewSwitch } from "./view-switch.tsx";

/** Picking a thread, or a row, is asking to read it. */
const openChat = () => {
  window.location.hash = "chat";
};

/** A tool row shows its step; "Visualize next send" shows the run just sent. */
const openInVisualize = (traceStep?: ToolCallTraceStep) => {
  showInVisualize(traceStep);
  window.location.hash = "visualize";
};

type AppProps = {
  /** Tells the other tabs of an answered ask. */
  readonly asks?: AskChannel;
};

/** "Schedule this…": the message waits here until the Schedules view takes it into its form. */
function useScheduling() {
  const [prefill, setPrefill] = useState<string>();
  return {
    prefill,
    onSchedule: (prompt: string) => {
      setPrefill(prompt);
      window.location.hash = "schedules";
    },
    onPrefillTaken: () => setPrefill(undefined),
  };
}

export function App({ asks }: AppProps) {
  const view = useRoute();
  useLiveSync();
  useReattach();
  const { onSchedule, ...scheduled } = useScheduling();
  return (
    <>
      <AppShell
        breadcrumb={`/ ${view}`}
        titleActions={<SettingsMenu />}
        tabs={<ThreadTabs onOpen={openChat} />}
        viewSwitch={<ViewSwitch current={view} />}
        view={
          view === "chat" ? (
            <ChatView
              openInVisualize={openInVisualize}
              onSchedule={onSchedule}
              {...(asks ? { channel: asks } : {})}
            />
          ) : view === "memory" ? (
            <MemoryView />
          ) : view === "schedules" ? (
            <SchedulesSlot {...scheduled} />
          ) : (
            <VisualizeView />
          )
        }
        left={{
          title: "Routes",
          content: (
            <>
              <RoutesList onOpen={openChat} />
              <MemoryPeek />
            </>
          ),
        }}
        right={{ title: "Field report", content: <ReportPanel /> }}
        statusLeft={
          <>
            <StatusPlaceholder />
            <NoticeCounts onJump={openChat} />
          </>
        }
        statusRight={
          <>
            <NextRunLink />
            <ModelChip />
          </>
        }
      />
      <ForgetNotices />
    </>
  );
}
