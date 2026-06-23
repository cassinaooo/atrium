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
    // Local build output of the /ui-preview snapshot publisher (gitignored).
    ".ui-preview-out/**",
    "build/**",
    "next-env.d.ts",
    // Vendored, generated WASM glue (emscripten output) — not ours to lint.
    "src/lib/vendor/vo-aac.mjs",
    // Reference/scratch PoC (Python + standalone Node scripts) — not app code, not linted.
    "prototypes/**",
    // The forced-alignment service is self-contained Python — out of the Node
    // toolchain entirely (it has its own pytest CI in aligner.yml).
    "services/**",
  ]),
]);

export default eslintConfig;
