# Architecture

Living document. Update it in the same change whenever the folder structure or the architecture changes.

## Folder structure

```
/
├── AGENTS.md            Agent instructions (CLAUDE.md points here)
├── CLAUDE.md            Pointer to AGENTS.md
├── README.md
├── package.json
├── tsconfig.json
├── docs/
│   ├── architecture.md  This file
│   ├── diagram.md       Detailed diagram explanations
│   ├── agents/          Config for agent skills (issue tracker, triage labels, domain docs)
│   └── diagrams/
│       └── architecture-diagram-v1.png   Agent architecture v1.1
├── apps/
│   ├── api/main.ts      API composition root (`bun run dev:api`)
│   ├── worker/main.ts   Worker composition root (`bun run dev:worker`)
│   └── cli/             Empty until S1
├── evals/               Eval suites
└── src/                 Layers, imported as `@june/*`
    ├── core/  store/  obs/  config/  jobs/  events/
```

## Diagrams

| Diagram | File | Description |
| ------- | ---- | ----------- |
| Agent architecture v1.1 | [architecture-diagram-v1.png](./diagrams/architecture-diagram-v1.png) | Request flow, tool loop, memory, guardrails, scheduler. See [diagram.md](./diagram.md) |

![Agent architecture v1.1](./diagrams/architecture-diagram-v1.png)

A detailed walkthrough of every diagram lives in [diagram.md](./diagram.md). Read it only when you need to work on the agent flow, memory, guardrails or scheduler.
