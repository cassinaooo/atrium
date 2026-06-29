import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Vendored, generated WASM glue (emscripten output) — not ours to lint.
    "src/lib/vendor/vo-aac.mjs",
    // Reference/scratch PoC (Python + standalone Node scripts) — not app code, not linted.
    "prototypes/**",
    // The forced-alignment service is self-contained Python — out of the Node
    // toolchain entirely (it has its own pytest CI in aligner.yml).
    "services/**",
    // design-sync (claude.ai/design) inputs + generated build output: tooling
    // scripts and preview fixtures that import the published "reader-app" global,
    // not app code. See .design-sync/NOTES.md.
    ".design-sync/**",
    ".ds-sync/**",
    "ds-bundle/**",
  ]),
]);

export default eslintConfig;
