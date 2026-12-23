/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: "core-imports-nothing",
      comment: "src/core is the leaf: it imports nothing from the project or from packages.",
      severity: "error",
      from: { path: "^src/core/", pathNot: "\\.test\\.ts$" },
      to: { pathNot: "^src/core/" },
    },
    {
      name: "modules-import-only-core",
      comment:
        "A module may import @june/core, @june/errors (the JuneError base classes, which core cannot hold because it declares no classes) and itself, never another module.",
      severity: "error",
      from: { path: "^src/([^/]+)/", pathNot: ["^src/core/", "^src/errors/"] },
      to: { path: "^src/([^/]+)/", pathNot: ["^src/core/", "^src/errors/", "^src/$1/"] },
    },
    {
      name: "errors-imports-nothing",
      comment: "src/errors is a leaf: it imports nothing from the project.",
      severity: "error",
      from: { path: "^src/errors/", pathNot: "\\.test\\.ts$" },
      to: { pathNot: "^src/errors/" },
    },
    {
      name: "only-store-imports-sqlite",
      comment:
        "Only src/store may import bun:sqlite or Drizzle. The platform smoke tests may load bun:sqlite directly to probe sqlite-vec.",
      severity: "error",
      from: { pathNot: ["^src/store/", "^evals/platform/"] },
      to: { path: ["^bun:sqlite$", "drizzle-orm"] },
    },
    {
      name: "only-worker-wires-skills",
      comment:
        "Only the worker (and evals) may import src/skills, the writer of the skills repo. The api and the cli read Skills through core interfaces only.",
      severity: "error",
      from: { pathNot: ["^src/skills/", "^apps/worker/", "^evals/"] },
      to: { path: "^src/skills/" },
    },

  ],
  options: {
    doNotFollow: { path: "node_modules" },
    // The web app has its own module rules; it is not cruised with the server's.
    exclude: { path: "^apps/web/" },
    tsConfig: { fileName: "tsconfig.json" },
    // typescript@7 lacks the compiler API dependency-cruiser needs, so parse with swc.
    parser: "swc",
    tsPreCompilationDeps: true,
    includeOnly: undefined,
  },
};
