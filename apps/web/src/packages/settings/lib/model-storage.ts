import { z } from "zod";
import { MODELS } from "./models.ts";

const STORAGE_KEY = "june.model";

const storedModel = z.enum(MODELS).catch(MODELS[0]);

/** The stored choice, or the default when there is none, it is gone or storage is blocked. */
export function readStoredModel(): string {
  try {
    return storedModel.parse(localStorage.getItem(STORAGE_KEY));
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
