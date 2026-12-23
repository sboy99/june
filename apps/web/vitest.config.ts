import { defineConfig, mergeConfig } from "vitest/config";
import viteConfig from "./vite.config.ts";

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      environment: "jsdom",
      // e2e/ belongs to Playwright.
      include: ["src/**/*.test.{ts,tsx}"],
    },
  }),
);
