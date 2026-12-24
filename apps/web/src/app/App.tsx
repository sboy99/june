import { ModelChip, SettingsMenu } from "../packages/settings/index.ts";
import { AppShell } from "../packages/shell/index.ts";
import { RoutesList, ThreadTabs } from "../packages/threads/index.ts";
import { PanelPlaceholder, StatusPlaceholder, ViewPlaceholder } from "./placeholders.tsx";
import { useRoute } from "./routes.ts";
import { ViewSwitch } from "./view-switch.tsx";

/** Picking a thread is asking to read it. */
const openChat = () => {
  window.location.hash = "chat";
};

export function App() {
  const view = useRoute();
  return (
    <AppShell
      breadcrumb={`/ ${view}`}
      titleActions={<SettingsMenu />}
      tabs={<ThreadTabs onOpen={openChat} />}
      viewSwitch={<ViewSwitch current={view} />}
      view={<ViewPlaceholder view={view} />}
      left={{ title: "Routes", content: <RoutesList onOpen={openChat} /> }}
      right={{ title: "Field report", content: <PanelPlaceholder /> }}
      statusLeft={<StatusPlaceholder />}
      statusRight={<ModelChip />}
    />
  );
}
