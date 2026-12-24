// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { fileURLToPath } from 'node:url';

import { defineConfig, type Options } from 'tsup';

import { dropSourcesContent } from '../../scripts/tsup-drop-sources-content.mjs';

/** What the published entries and the job worker are built with alike. */
const shared = {
  splitting: false,
  sourcemap: true,
  format: ['esm', 'cjs'],
  target: 'es2020',
  // [#10993] `runtime-version.ts` reads its own `package.json` via
  // `createRequire(import.meta.url)` — correct as written for the ESM
  // output, but esbuild EMPTIES `import.meta` in a CJS bundle (measured:
  // `packages/lint`'s own dist already warns `[empty-import-meta]` on the
  // dependency that does this without the shim). `shims: true` makes tsup
  // rewrite `import.meta.url` in the CJS build to a real `__filename`-derived
  // value instead (its `assets/cjs_shims.js`), so `require('@objectstack/
  // runtime')` resolves the SAME package.json `dist/index.js` does. Need-based
  // injection — nothing here references `__dirname`/`__filename`, so the ESM
  // build's shim path is a no-op.
  shims: true,
  // Mark driver packages as external so they are resolved at runtime, not bundled
  external: [
    '@objectstack/driver-memory',
    '@objectstack/driver-sql',
    '@objectstack/driver-sqlite-wasm',
    '@objectstack/driver-mongodb',
    // OPTIONAL install, loaded through `turso-driver-factory.ts`'s lazy
    // `import()` (#5820). External so esbuild never tries to resolve/bundle a
    // package that is deliberately not a dependency of this one.
    '@objectstack/driver-turso',
    '@objectstack/metadata',
    '@objectstack/objectql',
  ],
  esbuildOptions: dropSourcesContent,
} satisfies Options;

/**
 * `quickjs-job-worker` is no export: it is the `worker_threads` entry a job
 * body runs on, started from `new URL('./quickjs-job-worker.js' | '.cjs',
 * import.meta.url)`, so it sits beside `index` in both formats.
 *
 * Every run starts one, so what it loads is time and memory each run pays. The
 * runner needs two names of `@objectstack/objectql`, and that package's entry
 * is the whole engine: two thirds of the start. The worker's build takes the
 * two from the source files that define them instead, which import nothing.
 */
export const jobWorkerConfig = {
  ...shared,
  entry: { 'quickjs-job-worker': 'src/sandbox/quickjs-job-worker.ts' },
  noExternal: ['@objectstack/objectql'],
  esbuildPlugins: [{
    name: 'job-worker-without-the-engine',
    setup(build) {
      build.onResolve({ filter: /^@objectstack\/objectql$/ }, () => ({ path: 'errors', namespace: 'objectql-errors' }));
      build.onLoad({ filter: /.*/, namespace: 'objectql-errors' }, () => ({
        contents: "export { TransactionUnsupportedError } from './transaction-errors.ts';\n"
          + "export { isUnlandedWriteRefusal } from './summary-errors.ts';\n",
        resolveDir: fileURLToPath(new URL('../objectql/src', import.meta.url)),
      }));
    },
  }],
} satisfies Options;

export default defineConfig([
  {
    ...shared,
    // `compiled-plugin-manifest-file` is its own import-free entry, so the CLI
    // reads the manifest filename without loading the root entry (#28080).
    entry: ['src/index.ts', 'src/compiled-plugin-manifest-file.ts'],
    // The two builds run side by side: this one must not remove what the other wrote.
    clean: ['!quickjs-job-worker.*'],
    dts: !process.env.OS_SKIP_DTS,
  },
  jobWorkerConfig,
]);
