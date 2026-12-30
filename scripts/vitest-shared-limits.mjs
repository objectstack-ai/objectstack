// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The shared-time-limits rule of `check-console-intercept-disarm.mjs` (#47099).
//
// vitest gives a test 5 s and a hook 10 s when a package names no limit, and that
// stopped tests that were only slow on a busy runner. `withSharedTestLimits`
// (`packages/qa/vitest-filter-preflight/src/shared-test-limits.ts`) holds the
// limits every package under `packages/` runs under instead, and the report-only
// `[slow-wait]` line that keeps a slower test visible. A new package that writes a
// plain `defineConfig({ … })` would run on vitest's defaults again with nothing to
// say so, so its package-root config must take one of three forms:
//
//   1. the bare re-export of `vitest.preset.mts`, whose default export is wrapped;
//   2. `export default withSharedTestLimits(…)`, imported from that one file;
//   3. a `testTimeout` AND a `hookTimeout` of its own (in every project's `test`
//      block when it declares inline `projects`, which inherit nothing).
//
// One limit of its own is not form 3: the other one would be vitest's default. In
// form 2 the config keeps the limit it sets and takes the other.
//
// `packages/` only. `examples/`, `apps/` and `ui/` are outside this rule.
//
// Read from the gate's own scan, never run by itself: the gate finds the configs
// and masks the source, and its `--self-test` runs `SHARED_LIMIT_CASES` below.

import { dirname, join, resolve } from 'node:path';
import { maskComments, maskCommentsAndLiterals } from './js-comment-mask.mjs';

const PRESET = 'vitest.preset.mts';
const HOME = 'packages/qa/vitest-filter-preflight/src/shared-test-limits';
const WRAPPER = 'withSharedTestLimits';
const EXPORTS_WRAPPED_RE = new RegExp(`\\bexport\\s+default\\s+${WRAPPER}\\s*\\(`);
const WRAPPER_IMPORT_RE = new RegExp(`\\bimport\\s*\\{[^}]*\\b${WRAPPER}\\b[^}]*\\}\\s*from\\s*(['"])([^'"]+)\\1`);

const setsBothLimits = (masked) => /\btestTimeout\s*:/.test(masked) && /\bhookTimeout\s*:/.test(masked);

/** Does this import, written in `configPath`, name the one file? `.js` is how TypeScript spells it. */
const isHome = (root, configPath, specifier) =>
  resolve(dirname(configPath), specifier.replace(/\.[jt]s$/, '')) === join(root, HOME);

/**
 * The finding for one package-root config, or null. `projectBlocks` is the gate's
 * reading of the masked bodies of every inline project's `test` block, or null when
 * the config declares no `projects`.
 *
 * A bare re-export is judged by the PRESET's source (`presetSource`): the preset's
 * default export has to be the wrapped one, or every re-exporter loses the limits.
 */
export function sharedLimitsFinding({ root, configPath, label, source, presetSource, projectBlocks }) {
  if (!label.startsWith('packages/')) return null;
  const masked = maskCommentsAndLiterals(presetSource ?? source);
  if (EXPORTS_WRAPPED_RE.test(masked)) {
    const from = WRAPPER_IMPORT_RE.exec(maskComments(presetSource ?? source));
    if (from && isHome(root, presetSource ? join(root, PRESET) : configPath, from[2])) return null;
  }
  if (presetSource) {
    return `${label}: re-exports ${PRESET}, whose default export is not the shared \`${WRAPPER}(…)\` — the package runs on vitest's own 5 s / 10 s limits.`;
  }
  if (projectBlocks ? projectBlocks.length > 0 && projectBlocks.every(setsBothLimits) : setsBothLimits(masked)) return null;
  return (
    `${label}: takes neither the shared time limits nor a \`testTimeout\` and a \`hookTimeout\` of its own, so ` +
    `vitest's 5 s / 10 s defaults stop a test that is only slow on a busy runner. Wrap the config:\n` +
    `    import { ${WRAPPER} } from '<path to the repo root>/${HOME}.js';\n` +
    `    export default ${WRAPPER}(defineConfig({ … }));\n` +
    `  A limit the config sets itself still wins. If the config needs nothing of its own, re-export the preset instead:\n` +
    `    export { default } from '<path to the repo root>/${PRESET}';`
  );
}

// ── cases for the gate's --self-test ────────────────────────────────────────

const IMPORT = `import { ${WRAPPER} } from '../../${HOME}.js';\n`;
const WRAPPED_PRESET = `import { ${WRAPPER} } from './${HOME}.js';\nexport default ${WRAPPER}({ test: { disableConsoleIntercept: true } });\n`;
const BARE_PRESET = `export default { test: { disableConsoleIntercept: true } };\n`;
const REEXPORT = `export { default } from '../../vitest.preset.mts';\n`;
const project = (body) => `{ test: { disableConsoleIntercept: true, ${body} } }`;

/** `config` is the package-root config of the one package `dir`; `red` is the wanted verdict. */
export const SHARED_LIMIT_CASES = [
  { name: 'a plain config with no limit is red', config: `export default { test: { disableConsoleIntercept: true } };\n`, red: true },
  { name: 'the wrapped config is green', config: `${IMPORT}export default ${WRAPPER}({ test: {} });\n`, red: false },
  { name: 'the .ts spelling of the import is green too', config: `${IMPORT.replace('.js', '.ts')}export default ${WRAPPER}({ test: {} });\n`, red: false },
  { name: 'a re-export of the wrapped preset is green', config: REEXPORT, red: false },
  { name: 'a re-export of a preset that lost the wrapper is red', config: REEXPORT, preset: BARE_PRESET, red: true },
  { name: 'both limits of its own is green', config: `export default { test: { testTimeout: 1, hookTimeout: 1 } };\n`, red: false },
  { name: 'testTimeout alone is red', config: `export default { test: { testTimeout: 10_000 } };\n`, red: true },
  { name: 'hookTimeout alone is red', config: `export default { test: { hookTimeout: 10_000 } };\n`, red: true },
  { name: 'limits named in a comment or a string are red', config: `// testTimeout: 1, hookTimeout: 1\nconst s = 'testTimeout: 1, hookTimeout: 1';\nexport default { test: {} };\n`, red: true },
  { name: 'an import that is never applied is red', config: `${IMPORT}// export default ${WRAPPER}(\nexport default { test: {} };\n`, red: true },
  { name: 'a wrapper of the same name from another file is red', config: `import { ${WRAPPER} } from './mine.mjs';\nexport default ${WRAPPER}({ test: {} });\n`, red: true },
  { name: 'own limits at the root of a projects config are red (projects inherit nothing)', config: `export default { test: { testTimeout: 1, hookTimeout: 1, projects: [${project("name: 'p'")}] } };\n`, red: true },
  { name: 'own limits in every project are green', config: `export default { test: { projects: [${project('testTimeout: 1, hookTimeout: 1')}] } };\n`, red: false },
  { name: 'own limits in one project of two are red', config: `export default { test: { projects: [${project('testTimeout: 1, hookTimeout: 1')}, ${project("name: 'q'")}] } };\n`, red: true },
  { name: 'a package outside packages/ is not judged', dir: 'examples/a', config: `export default { test: {} };\n`, red: false },
].map((c) => ({ dir: 'packages/a', preset: WRAPPED_PRESET, ...c }));
