import babel from "@rolldown/plugin-babel";
import tailwindcss from "@tailwindcss/vite";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { themeBootScript } from "./src/packages/theme/boot.ts";

/** Inlines the theme script in <head>, so data-theme is set before first paint. */
const themeBoot: Plugin = {
  name: "june-theme-boot",
  transformIndexHtml: () => [{ tag: "script", children: themeBootScript, injectTo: "head" }],
};

export default defineConfig({
  plugins: [themeBoot, react(), babel({ presets: [reactCompilerPreset()] }), tailwindcss()],
});
