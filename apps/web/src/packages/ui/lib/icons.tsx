import type { ReactNode } from "react";

/** A chrome glyph: 14px in a 16 box. Decoration only; the control around it carries the name. */
function Glyph({ stroke = 1.4, children }: { stroke?: number; children: ReactNode }) {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={stroke}
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export function ChatIcon() {
  return (
    <Glyph>
      <path strokeLinejoin="round" d="M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z" />
    </Glyph>
  );
}

export function VisualizeIcon() {
  return (
    <Glyph>
      <rect x="1.5" y="2" width="4.5" height="3.5" rx="1" />
      <rect x="10" y="2" width="4.5" height="3.5" rx="1" />
      <rect x="5.75" y="10.5" width="4.5" height="3.5" rx="1" />
      <path d="M6 3.75h4M12.25 5.5v2.5H8v2.5" />
    </Glyph>
  );
}

export function SchedulesIcon() {
  return (
    <Glyph>
      <circle cx="8" cy="8.5" r="5.5" />
      <path strokeLinecap="round" d="M8 5.5v3l2 1.5M5.5 1.5h5" />
    </Glyph>
  );
}

export function MemoryIcon() {
  return (
    <Glyph>
      <ellipse cx="8" cy="3.5" rx="5" ry="2" />
      <path d="M3 3.5v9c0 1.1 2.2 2 5 2s5-.9 5-2v-9M3 8c0 1.1 2.2 2 5 2s5-.9 5-2" />
    </Glyph>
  );
}

export function LeftPanelIcon() {
  return (
    <Glyph stroke={1.3}>
      <rect x="2" y="3" width="12" height="10" rx="1.5" />
      <path d="M6 3v10" />
    </Glyph>
  );
}

export function RightPanelIcon() {
  return (
    <Glyph stroke={1.3}>
      <rect x="2" y="3" width="12" height="10" rx="1.5" />
      <path d="M10 3v10" />
    </Glyph>
  );
}

/** The gear: 16px in a 24 box. */
export function SettingsIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}
