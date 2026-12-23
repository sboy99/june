import type { ComponentType } from "react";
import { ChatIcon, MemoryIcon, SchedulesIcon, VisualizeIcon } from "../packages/ui/icons.ts";
import type { View } from "./routes.ts";

/** What each view is called, and drawn as in the view switch. */
export const viewDetails: Readonly<Record<View, { name: string; Icon: ComponentType }>> = {
  chat: { name: "Chat", Icon: ChatIcon },
  visualize: { name: "Visualize", Icon: VisualizeIcon },
  schedules: { name: "Schedules", Icon: SchedulesIcon },
  memory: { name: "Memory", Icon: MemoryIcon },
};
