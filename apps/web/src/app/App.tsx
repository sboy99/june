import { ModelChip, SettingsMenu } from "../packages/settings/index.ts";
import { AppShell } from "../packages/shell/index.ts";
import {
  PanelPlaceholder,
  StatusPlaceholder,
  TabsPlaceholder,
  ViewPlaceholder,
} from "./placeholders.tsx";
import { useRoute } from "./routes.ts";
import { ViewSwitch } from "./view-switch.tsx";

export function App() {
  const view = useRoute();
  return (
    <AppShell
      breadcrumb={`/ ${view}`}
      titleActions={<SettingsMenu />}
      tabs={<TabsPlaceholder />}
      viewSwitch={<ViewSwitch current={view} />}
      view={<ViewPlaceholder view={view} />}
      left={{ title: "Routes", content: <PanelPlaceholder /> }}
      right={{ title: "Field report", content: <PanelPlaceholder /> }}
      statusLeft={<StatusPlaceholder />}
      statusRight={<ModelChip />}
    />
  );
}
