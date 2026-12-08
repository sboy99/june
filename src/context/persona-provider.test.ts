import { expect, test } from "bun:test";
import { PersonaProvider } from "./persona-provider.ts";

test("loads the persona text once through the injected reader", async () => {
  let reads = 0;
  const persona = await PersonaProvider.load("persona.md", async () => {
    reads += 1;
    return "Be direct.\n";
  });

  expect(persona.text).toBe("Be direct.");
  expect(persona.text).toBe("Be direct.");
  expect(reads).toBe(1);
});

test("fails fast naming the file when the persona is empty", async () => {
  const load = PersonaProvider.load("persona.md", async () => "  \n");

  await expect(load).rejects.toThrow("Persona file is empty: persona.md");
});

test("fails fast naming the file when the persona cannot be read", async () => {
  const load = PersonaProvider.load("missing.md", async () => {
    throw new Error("ENOENT");
  });

  await expect(load).rejects.toThrow("Persona file could not be read: missing.md");
});
