import { QueryClient } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { deferForgets } from "../packages/api/deferred.ts";
import { createFakeClient } from "../packages/api/fake.ts";
import { ApiProvider } from "../packages/api/react.ts";
import { ThemeProvider } from "../packages/theme/index.ts";
import { App } from "./App.tsx";

/** jsdom has no `matchMedia`: a wide window, where no panel overlays the content. */
beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  // And it lays nothing out, so the chat's virtual list would hold no rows.
  for (const size of ["clientHeight", "offsetHeight"]) {
    Object.defineProperty(HTMLElement.prototype, size, { configurable: true, get: () => 800 });
  }
});

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(HTMLElement.prototype, "clientHeight");
  Reflect.deleteProperty(HTMLElement.prototype, "offsetHeight");
  vi.unstubAllGlobals();
  localStorage.clear();
  window.history.replaceState(null, "", "/");
});

const open = (hash: string, client = createFakeClient()) => {
  window.history.replaceState(null, "", `/${hash}`);
  return render(
    <ApiProvider client={client} queryClient={new QueryClient()}>
      <ThemeProvider>
        <App />
      </ThemeProvider>
    </ApiProvider>,
  );
};

const go = async (hash: string) => {
  await act(async () => {
    const changed = new Promise((resolve) =>
      window.addEventListener("hashchange", resolve, { once: true }),
    );
    window.location.hash = hash;
    await changed;
  });
};

const current = () =>
  within(screen.getByRole("navigation", { name: "View" }))
    .getAllByRole("link")
    .filter((link) => link.getAttribute("aria-current") === "page")
    .map((link) => link.getAttribute("aria-label"));

test.each([
  ["", "Chat"],
  ["#chat", "Chat"],
  ["#visualize", "Visualize"],
  ["#schedules", "Schedules"],
  ["#memory", "Memory"],
])("opens %j on the %s view", (hash, name) => {
  open(hash);

  expect(screen.getByRole("region", { name })).toBeDefined();
  expect(current()).toEqual([name]);
  expect(screen.getByRole("banner").textContent).toContain(`/ ${name.toLowerCase()}`);
});

test("sends an unknown address to #chat", () => {
  open("#nowhere");

  expect(screen.getByRole("region", { name: "Chat" })).toBeDefined();
  expect(window.location.hash).toBe("#chat");
});

test("follows the address as it changes", async () => {
  open("#chat");

  await go("#memory");

  expect(screen.getByRole("region", { name: "Memory" })).toBeDefined();
  expect(current()).toEqual(["Memory"]);
});

test("links each view switch item to the view's address", () => {
  open("");

  const links = within(screen.getByRole("navigation", { name: "View" })).getAllByRole("link");
  expect(links.map((link) => link.getAttribute("href"))).toEqual([
    "#chat",
    "#visualize",
    "#schedules",
    "#memory",
  ]);
});

test("puts the settings gear in the title bar and the model in the status bar", () => {
  open("");

  const titleBar = within(screen.getByRole("banner"));
  expect(titleBar.getByRole("button", { name: "Settings" })).toBeDefined();
  const statusBar = within(screen.getByRole("contentinfo"));
  expect(statusBar.getByRole("button", { name: "Model: claude-sonnet-5-5" })).toBeDefined();
});

test("puts the threads in the tab strip and the Routes panel, and opens one in Chat", async () => {
  open("#memory");
  const routes = within(await screen.findByRole("list", { name: "Routes" }));
  expect(screen.getByRole("tablist", { name: "Routes" })).toBeDefined();

  await act(async () => {
    const changed = new Promise((resolve) =>
      window.addEventListener("hashchange", resolve, { once: true }),
    );
    fireEvent.click(routes.getByRole("button", { name: /Depot cache audit/ }));
    await changed;
  });

  expect(screen.getByRole("region", { name: "Chat" })).toBeDefined();
  expect(screen.getByRole("tab", { selected: true }).textContent).toContain("Depot cache audit");
});

test("shows the open thread in Chat, and takes a tool row to Visualize", async () => {
  open("#chat");
  const routes = within(await screen.findByRole("list", { name: "Routes" }));
  fireEvent.click(routes.getByRole("button", { name: /east gate/ }));
  const chat = within(screen.getByRole("region", { name: "Chat" }));
  const row = await chat.findByRole("button", { name: /route\.plan/ });

  await act(async () => {
    const changed = new Promise((resolve) =>
      window.addEventListener("hashchange", resolve, { once: true }),
    );
    fireEvent.click(row);
    await changed;
  });

  expect(screen.getByRole("region", { name: "Visualize" })).toBeDefined();
  const view = within(screen.getByRole("region", { name: "Visualize" }));
  const steps = within(await view.findByRole("list", { name: "Run steps" }));
  const pressed = steps.getAllByRole("button", { pressed: true });
  expect(pressed.map((card) => card.textContent)).toEqual([expect.stringContaining("route.plan")]);
});

test("counts warnings and errors in the status bar, and takes a count to its row in Chat", async () => {
  const seeded = createFakeClient({
    seed: {
      threads: [
        {
          id: "mall",
          title: "Mall",
          messages: [{ role: "assistant", kind: "warn", content: "Choir ahead." }],
        },
      ],
    },
  });
  open("#memory", seeded);
  const statusBar = within(screen.getByRole("contentinfo"));
  expect(await statusBar.findByRole("button", { name: "0 errors" })).toBeDefined();

  await act(async () => {
    const changed = new Promise((resolve) =>
      window.addEventListener("hashchange", resolve, { once: true }),
    );
    fireEvent.click(await statusBar.findByRole("button", { name: "1 warning" }));
    await changed;
  });

  const chat = within(screen.getByRole("region", { name: "Chat" }));
  expect((await chat.findByRole("status")).textContent).toContain("Choir ahead.");
});

test("shows what June remembers in the left panel and on #memory, and follows what she learns", async () => {
  const june = createFakeClient({
    seed: { memories: [{ id: "mara", content: "mara: left ankle, day 3" }] },
  });
  open("#memory", june);
  const view = within(screen.getByRole("region", { name: "Memory" }));
  const panel = within(screen.getByRole("navigation", { name: "Routes" }));
  expect(await view.findByText("left ankle, day 3")).toBeDefined();
  expect(await panel.findByText("left ankle, day 3")).toBeDefined();

  await act(async () => {
    await june.memory.create({ kind: "semantic", content: "pharmacy: no-go" });
  });

  expect(await view.findByText("no-go")).toBeDefined();
  expect(await panel.findByText("no-go")).toBeDefined();
});

test("keeps the Undo of a forget while the view is changed", async () => {
  open("#memory", deferForgets(createFakeClient()));
  fireEvent.click((await screen.findAllByRole("button", { name: /^Forget / }))[0] as Element);

  await go("#chat");

  expect(screen.getByRole("button", { name: /^Undo forgetting / })).toBeDefined();
});

test("lists June's schedules on #schedules", async () => {
  open("#schedules");

  const view = within(screen.getByRole("region", { name: "Schedules" }));
  expect(await view.findByRole("heading", { name: "Wind watch" })).toBeDefined();
});

test("takes a composer message to the schedule form", async () => {
  open("#chat");
  const chat = within(screen.getByRole("region", { name: "Chat" }));
  await chat.findAllByRole("article");
  fireEvent.change(chat.getByRole("textbox"), { target: { value: "Count the noise" } });
  fireEvent.keyDown(chat.getByRole("button", { name: "Add context and tools" }), { key: "Enter" });

  await act(async () => {
    const changed = new Promise((resolve) =>
      window.addEventListener("hashchange", resolve, { once: true }),
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: /Schedule this/ }));
    await changed;
  });

  const form = within(screen.getByRole("form", { name: "New schedule" }));
  expect(form.getByLabelText<HTMLTextAreaElement>("What June does").value).toBe("Count the noise");
  // It delivers into the thread that was open.
  const picked = form.getByLabelText<HTMLSelectElement>("Deliver to route");
  await form.findByRole("option", { name: /east gate/i });
  expect(picked.selectedOptions[0]?.textContent).toBe(
    screen.getByRole("tab", { selected: true }).textContent?.trim(),
  );

  await go("#chat");
  await go("#schedules");
  expect(screen.queryByRole("form")).toBeNull();
});

test("shows the open thread's field report on the right, and follows the thread", async () => {
  open("#chat");
  const report = within(screen.getByRole("complementary", { name: "Field report" }));
  expect(await report.findByText(/drainage line/)).toBeDefined();
  expect(await report.findByText("wind.watch")).toBeDefined();

  const routes = within(await screen.findByRole("list", { name: "Routes" }));
  fireEvent.click(routes.getByRole("button", { name: /Depot cache audit/ }));

  await waitFor(() => expect(report.queryByText(/drainage line/)).toBeNull());
});

test("links to the schedules view from the status bar, naming what runs next", async () => {
  const june = createFakeClient({
    seed: {
      schedules: [{ id: "w", name: "Wind watch", cron: "*/15 * * * *", prompt: "Check." }],
    },
  });
  open("#chat", june);
  const statusBar = within(screen.getByRole("contentinfo"));

  const next = await statusBar.findByRole("link", { name: /next: Wind watch \d+[ms]/ });

  expect(next.getAttribute("href")).toBe("#schedules");
});
