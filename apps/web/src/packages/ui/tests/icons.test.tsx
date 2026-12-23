import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import {
  ChatIcon,
  LeftPanelIcon,
  MemoryIcon,
  RightPanelIcon,
  SchedulesIcon,
  SettingsIcon,
  VisualizeIcon,
} from "../icons.ts";
import { IconButton } from "../index.ts";
import { inEveryTheme } from "./themes.ts";

const icons = {
  Chat: ChatIcon,
  Visualize: VisualizeIcon,
  Schedules: SchedulesIcon,
  Memory: MemoryIcon,
  Settings: SettingsIcon,
  "Toggle routes panel": LeftPanelIcon,
  "Toggle field report": RightPanelIcon,
};

inEveryTheme(() => {
  test.each(Object.entries(icons))("the %s icon is silent inside its button", (label, Icon) => {
    render(
      <IconButton label={label}>
        <Icon />
      </IconButton>,
    );

    const button = screen.getByRole("button", { name: label });

    expect(button.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    expect(screen.queryByRole("img")).toBeNull();
  });
});
