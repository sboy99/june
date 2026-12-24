// @ts-check
// Deep-module enforcement for dependency-cruiser.
//
// Each package under the packages root is a DEEP MODULE: a lot of behaviour
// behind a small interface. A package's PUBLIC SURFACE is its ENTRY POINTS:
// the files at the package root. Implementation lives in SUBFOLDERS and is
// private (by convention `lib/` for implementation and `tests/` for tests,
// though any subfolder is private). A package may expose several small entry
// points (index.ts, client.ts, server.ts, …); prefer that over one giant
// barrel index.
//
// Edit PACKAGES_ROOT for the location, and the layering rules as packages are added.

/** Where packages live. One immediate child dir per package (flat, no nesting). */
const PACKAGES_ROOT = "src/packages";

// --- derived patterns (no need to edit) -------------------------------------
const R = PACKAGES_ROOT;
/**
 * A package's private internals: anything nested inside a package subfolder.
 * The package's root files are its entry points and are NOT matched here:
 * they stay importable from outside.
 */
const PACKAGE_INTERNALS = `^${R}/[^/]+/[^/]+/`;
/** A test file inside a package: anything under tests/, or a *.test file at any depth. */
const PACKAGE_TESTS = `^${R}/([^/]+)/(?:tests/|.*\\.test\\.tsx?$)`;
/** The packages every other layer may build on. */
const FOUNDATION = "api|theme|ui|shortcuts|storage";

/**
 * @param {string} features pattern for the importing feature package names
 * @param {...string} allowed patterns those features may also import
 * @returns {import('dependency-cruiser').IForbiddenRuleType}
 */
function featureLayering(features, ...allowed) {
  return {
    name: "feature-imports-foundation-only",
    comment:
      "A feature imports only foundation packages, except: chat and visualize may import threads, and field-report may import schedules/status.ts.",
    severity: "error",
    from: { path: `^${R}/(${features})/` },
    to: { path: `^${R}/`, pathNot: [`^${R}/$1/`, `^${R}/(${FOUNDATION})/`, ...allowed] },
  };
}

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: "entrypoint-boundary-from-app",
      comment:
        "App/root code may import a package's entry points (its root files), but nothing inside its subfolders.",
      severity: "error",
      from: { pathNot: `^${R}/[^/]+/` }, // importer is NOT inside any package folder
      to: { path: PACKAGE_INTERNALS },
    },
    {
      name: "entrypoint-boundary-across-packages",
      comment:
        "A package's own files import each other freely, but may reach OTHER packages only through their entry points, never their internals.",
      severity: "error",
      // importer is inside a package ($1), but is not a test file
      from: { path: `^${R}/([^/]+)/`, pathNot: PACKAGE_TESTS },
      to: {
        path: PACKAGE_INTERNALS,
        pathNot: `^${R}/$1/`, // same package → intra-package freedom
      },
    },
    {
      name: "tests-through-entrypoints",
      comment:
        "A package's tests exercise it through its entry points like everyone else: they may import any package's entry points and their own tests/ fixtures, but never any package's internals, not even their own.",
      severity: "error",
      from: { path: PACKAGE_TESTS }, // a test file, in package $1
      to: {
        path: PACKAGE_INTERNALS,
        pathNot: `^${R}/$1/tests/`, // own tests/ fixtures → allowed
      },
    },
    {
      name: "tests-folder-is-private",
      comment:
        "A package's tests/ folder is reachable only from tests: nothing else may import fixtures.",
      severity: "error",
      from: { pathNot: PACKAGE_TESTS }, // importer is not itself a test
      to: { path: `^${R}/[^/]+/tests/` },
    },
    {
      name: "packages-import-only-packages",
      comment:
        "A package imports no local code outside a package folder: a module there could re-export any package and bypass layering.",
      severity: "error",
      from: { path: `^${R}/[^/]+/` },
      to: { dependencyTypes: ["local"], pathNot: `^${R}/[^/]+/` },
    },
    {
      name: "no-circular",
      comment: "No dependency cycles, inside packages or out.",
      severity: "error",
      from: {},
      to: { circular: true },
    },

    // --- Layering ---------------------------------------------------------------
    // Interface-hiding controls HOW you import; layering controls WHICH packages
    // may depend on which. Any package that is neither foundation nor frame is a
    // feature.
    {
      name: "foundation-imports-no-package",
      comment:
        "Foundation packages (api, theme, ui, shortcuts, storage) import no other web package.",
      severity: "error",
      from: { path: `^${R}/(${FOUNDATION})/` },
      to: { path: `^${R}/`, pathNot: `^${R}/$1/` },
    },
    {
      name: "shell-imports-only-foundation",
      comment: "shell imports only foundation packages. It takes feature views as slots.",
      severity: "error",
      from: { path: `^${R}/shell/` },
      to: { path: `^${R}/`, pathNot: `^${R}/(shell|${FOUNDATION})/` },
    },
    // One rule in three parts: each part is a set of features and what that set
    // may import besides itself and the foundation.
    featureLayering(`(?!(?:${FOUNDATION}|shell|chat|visualize|field-report)/)[^/]+`),
    // threads, through any of its entry points (subfolders are blocked above).
    featureLayering("chat|visualize", `^${R}/threads/`),
    // only the schedules status entry point.
    featureLayering("field-report", `^${R}/schedules/status\\.ts$`),
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    tsConfig: { fileName: "tsconfig.json" },
    // typescript@7 lacks the compiler API dependency-cruiser needs, so parse with swc.
    parser: "swc",
    // Without this, `import type` is invisible to every rule.
    tsPreCompilationDeps: true,
    enhancedResolveOptions: {
      extensions: [".ts", ".tsx", ".js", ".jsx", ".json"],
    },
  },
};
