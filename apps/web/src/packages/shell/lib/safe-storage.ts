import type { StateStorage } from "zustand/middleware";

/** Local storage that warns instead of throwing: blocked or full storage must not stop a toggle. */
export const safeStorage: StateStorage = {
  getItem: (key) => {
    try {
      return localStorage.getItem(key);
    } catch (error) {
      console.warn("Could not read the saved panels.", error);
      return null;
    }
  },
  setItem: (key, value) => {
    try {
      localStorage.setItem(key, value);
    } catch (error) {
      console.warn("Could not save the panels. They last until the page closes.", error);
    }
  },
  removeItem: (key) => {
    try {
      localStorage.removeItem(key);
    } catch (error) {
      console.warn("Could not clear the saved panels.", error);
    }
  },
};
