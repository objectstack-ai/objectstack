import { defineConfig } from 'tsup';

import { dropSourcesContent } from '../../scripts/tsup-drop-sources-content.mjs';

/**
 * `@objectstack/formula` ships three entry points:
 * - `index.ts`: the engine (CEL, the stdlib, validation, filters, templates).
 * - `eval-permissions.ts`: `toEvalPermissions`, the one door permission data
 *   comes through on its way into an evaluation. It parses with
 *   `EffectiveObjectPermissionSchema` (`@objectstack/spec/security`).
 * - `formula-return.ts`: `inferFormulaReturn`, a formula field's declared
 *   result. It reads `CurrencyConfigSchema` (`@objectstack/spec/data`).
 *
 * The two schema-bound functions are off the main entry because a static
 * import of a spec subpath is an edge a browser bundle follows whether or not
 * anything calls the function behind it, and those two subpaths carry zod's
 * schema graph. `src/main-entry-spec-edges.test.ts` holds the main entry's
 * import graph to that.
 *
 * `splitting: true`, in both formats: the subpath entries share the engine's
 * modules (the CEL environment, the type inference) with the main entry
 * through common chunks, so a process that loads two entries holds ONE
 * engine. With `splitting: false` each entry would carry its own copy.
 */
export default defineConfig({
  entry: ['src/index.ts', 'src/eval-permissions.ts', 'src/formula-return.ts'],
  splitting: true,
  sourcemap: true,
  clean: true,
  dts: !process.env.OS_SKIP_DTS,
  format: ['esm', 'cjs'],
  target: 'es2020',
  esbuildOptions: dropSourcesContent,
});
