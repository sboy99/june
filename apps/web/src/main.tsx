import { QueryClient } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/App.tsx";
import { clientFromEnv } from "./app/june-client.ts";
import { seedFromSearch } from "./app/long-seed.ts";
import { ApiProvider } from "./packages/api/react.ts";
import { ThemeProvider } from "./packages/theme/index.ts";
import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("index.html has no #root element");

// A development build can be opened on a long thread, with `?seed=long`.
const seed = import.meta.env.DEV ? seedFromSearch(window.location.search) : undefined;
const client = clientFromEnv(import.meta.env, seed);
const queryClient = new QueryClient();
const asks = new BroadcastChannel("june.asks");

createRoot(root).render(
  <StrictMode>
    <ApiProvider client={client} queryClient={queryClient}>
      <ThemeProvider>
        <App asks={asks} />
      </ThemeProvider>
    </ApiProvider>
  </StrictMode>,
);
