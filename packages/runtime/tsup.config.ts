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
 * runner needs a few names of four packages whose entries load the engine, the
 * linter, or `@objectstack/spec` with zod. The worker's build takes them from
 * the source files that define them instead. What those files import of
 * `@objectstack/spec` is for their other names, so it is left out with them
 * (the package declares no side effects, which an external import must repeat).
 * The build fails on a name none of these files has.
 */
const workerSources: Record<string, string[]> = {
  '@objectstack/core': ['core/src/lock-wait-limit.ts'],
  '@objectstack/objectql': ['objectql/src/transaction-errors.ts', 'objectql/src/summary-errors.ts', 'objectql/src/hook-time-limit.ts'],
  '@objectstack/lint/runtime': ['lint/src/action-body-wrapper.ts'],
  '@objectstack/types': [
    'types/src/data-error-classification.ts',
    'types/src/env.ts',
    'types/src/error-leak.ts',
    'types/src/native-error-name.ts',
    'types/src/sandbox-business-message.ts',
    'types/src/server-fault-log.ts',
  ],
};

export const jobWorkerConfig = {
  ...shared,
  entry: { 'quickjs-job-worker': 'src/sandbox/quickjs-job-worker.ts' },
  noExternal: [...Object.keys(workerSources), '@objectstack/spec'],
  esbuildPlugins: [{
    name: 'job-worker-without-whole-packages',
    setup(build) {
      build.onResolve({ filter: /^@objectstack\// }, ({ path }) => {
        if (path in workerSources) return { path, namespace: 'worker-sources' };
        return path.startsWith('@objectstack/spec') ? { path, external: true, sideEffects: false } : undefined;
      });
      build.onLoad({ filter: /.*/, namespace: 'worker-sources' }, ({ path }) => ({
        contents: workerSources[path].map((file) => `export * from './${file}';\n`).join(''),
        resolveDir: fileURLToPath(new URL('..', import.meta.url)),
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
