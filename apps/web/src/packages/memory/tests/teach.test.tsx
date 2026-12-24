import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import type { JuneClient } from "../../api/client.ts";
import { JuneError } from "../../api/errors.ts";
import { MemoryView } from "../index.ts";
import { ForgetNotices } from "../notices.ts";
import { keys, renderMemory, rows } from "./load.tsx";

afterEach(cleanup);

const loaded = () => screen.findByRole("list", { name: "Memories" });

const field = (name: string) => screen.getByLabelText(name) as HTMLInputElement;
const fill = (name: string, value: string) => fireEvent.change(field(name), { target: { value } });

function teach(key: string, value: string, kind = "semantic") {
  fill("Key", key);
  fill("Value", value);
  fill("Kind of memory", kind);
  fireEvent.click(screen.getByRole("button", { name: "Remember" }));
}

const HINT = "This looks like a secret or personal detail. June doesn't keep those.";

test("teaches June a memory, and clears the form", async () => {
  const { june } = renderMemory(<MemoryView />);
  await loaded();

  teach("Tea", "green, after 17:00", "episodic");

  expect(await screen.findByText("Remembered tea.")).toBeDefined();
  await waitFor(() => expect(keys()).toContain("tea"));
  expect((await june.memory.list()).map((memory) => memory.content)).toContain(
    "tea: green, after 17:00",
  );
  expect(field("Key").value).toBe("");
  expect(field("Value").value).toBe("");
});

test("supersedes the memory that has the key, rather than adding another", async () => {
  const { june } = renderMemory(<MemoryView />);
  await loaded();

  teach("Mara", "walking again");

  expect(await screen.findByText("Superseded mara.")).toBeDefined();
  await waitFor(() => expect(rows()[0]?.slice(0, 2)).toEqual(["mara", "walking again · semantic"]));
  const memories = await june.memory.list();
  expect(memories).toHaveLength(6);
  expect(memories[0]?.id).not.toBe("mara");
});

test("sends a waiting forget before teaching its key again", async () => {
  const { june } = renderMemory(
    <>
      <MemoryView />
      <ForgetNotices />
    </>,
  );
  await loaded();

  fireEvent.click(screen.getByRole("button", { name: "Forget mara" }));
  await waitFor(() => expect(keys()).not.toContain("mara"));
  teach("mara", "walking again");

  expect(await screen.findByText("Remembered mara.")).toBeDefined();
  expect(screen.queryByRole("button", { name: /^Undo/ })).toBeNull();
  const contents = (await june.memory.list()).map((memory) => memory.content);
  expect(contents.filter((content) => content.startsWith("mara:"))).toEqual([
    "mara: walking again",
  ]);
});

test("hints at a secret, and shows why June refused it", async () => {
  const { june } = renderMemory(<MemoryView />);
  await loaded();
  expect(screen.queryByText(HINT)).toBeNull();

  fill("Key", "api key");
  fill("Value", "AKIAABCDEFGHIJKLMNOP");
  expect(screen.getByText(HINT)).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "Remember" }));

  expect((await screen.findByRole("alert")).textContent).toBe(
    "June doesn't keep secrets or personal details.",
  );
  expect(await june.memory.list()).toHaveLength(6);
  expect(field("Value").value).toBe("AKIAABCDEFGHIJKLMNOP");
});

test.each([
  "4111 1111 1111 1111",
  "4111-1111-1111-1111",
  "AKIAABCDEFGHIJKLMNOP",
  "sam@june.test",
  "+44 20 7946 0958",
])("hints at %j", async (value) => {
  renderMemory(<MemoryView />);
  await loaded();

  fill("Value", value);

  expect(screen.getByText(HINT)).toBeDefined();
});

test("takes the word password, and gives no hint", async () => {
  renderMemory(<MemoryView />);
  await loaded();

  fill("Key", "password");
  fill("Value", "kept in the blue book");

  expect(screen.queryByText(HINT)).toBeNull();
});

const refusing = (error: Error) => (fake: JuneClient) => ({
  ...fake,
  memory: { ...fake.memory, create: () => Promise.reject(error) },
});

test.each([
  [
    new JuneError("validation", "This holds an email address. Nothing was saved."),
    "This holds an email address. Nothing was saved.",
  ],
  [new JuneError("network", "fetch failed"), "Couldn't save that. Try again."],
])("shows %s as a form error", async (error, shown) => {
  renderMemory(<MemoryView />, { client: refusing(error) });
  await loaded();

  teach("sam", "sam@june.test");

  expect((await screen.findByRole("alert")).textContent).toBe(shown);
  expect(within(screen.getByRole("list", { name: "Memories" })).queryByText("sam")).toBeNull();
});

test("refuses a key that would be read back as a shorter one", async () => {
  const { june } = renderMemory(<MemoryView />);
  await loaded();

  teach("note: gate", "opens at dusk");

  expect(screen.getByText("A key can't hold a colon followed by a space.")).toBeDefined();
  expect(await june.memory.list()).toHaveLength(6);
});
