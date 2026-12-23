import { QueryClient } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/App.tsx";
import { createFakeClient } from "./packages/api/fake.ts";
import { ApiProvider } from "./packages/api/react.ts";
import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("index.html has no #root element");

const client = createFakeClient();
const queryClient = new QueryClient();

createRoot(root).render(
  <StrictMode>
    <ApiProvider client={client} queryClient={queryClient}>
      <App />
    </ApiProvider>
  </StrictMode>,
);
