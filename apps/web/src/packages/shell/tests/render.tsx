import { render } from "@testing-library/react";
import { vi } from "vitest";

/** Loads `shell` afresh, as a page load does: panel state comes from storage and the viewport. */
export async function loadShell() {
  vi.resetModules();
  const { AppShell } = await import("../index.ts");
  return render(
    <AppShell
      breadcrumb="/ crumb"
      titleActions={<span>gear slot</span>}
      tabs={<span>tabs slot</span>}
      viewSwitch={<span>switch slot</span>}
      view={
        <>
          <span>view slot</span>
          <input aria-label="Message" />
        </>
      }
      left={{ title: "Routes", content: <span>left slot</span> }}
      right={{ title: "Field report", content: <span>right slot</span> }}
      statusLeft={<span>status left</span>}
      statusRight={<span>status right</span>}
    />,
  );
}
