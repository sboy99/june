import { MODELS } from "./models.ts";

const STORAGE_KEY = "june.model";

/** The stored choice, or the default when there is none, it is gone or storage is blocked. */
export function readStoredModel(): string {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return MODELS.find((model) => model === stored) ?? MODELS[0];
  } catch (error) {
    console.warn("Could not read the stored model.", error);
    return MODELS[0];
  }
}

export function storeModel(model: string): void {
  try {
    localStorage.setItem(STORAGE_KEY, model);
  } catch (error) {
    console.warn("Could not store the model. It lasts until the page closes.", error);
  }
}
