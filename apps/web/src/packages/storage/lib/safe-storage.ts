import type { StateStorage } from "zustand/middleware";

/**
 * Local storage that warns instead of throwing: blocked or full storage must not stop the app.
 * `what` names what is saved, in the warnings.
 */
export function createSafeStorage(what: string): StateStorage {
  return {
    getItem: (key) => {
      try {
        return localStorage.getItem(key);
      } catch (error) {
        console.warn(`Could not read the saved ${what}.`, error);
        return null;
      }
    },
    setItem: (key, value) => {
      try {
        localStorage.setItem(key, value);
      } catch (error) {
        console.warn(`Could not save the ${what}. They last until the page closes.`, error);
      }
    },
    removeItem: (key) => {
      try {
        localStorage.removeItem(key);
      } catch (error) {
        console.warn(`Could not clear the saved ${what}.`, error);
      }
    },
  };
}
