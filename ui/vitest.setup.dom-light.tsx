/**
 * ObjectUI — light DOM test setup (default for the `dom` project)
 *
 * Just enough to render a React component with @testing-library: jsdom-ish
 * polyfills (via vitest.setup.base), jest-dom matchers, and RTL auto-cleanup.
 * It deliberately does NOT import @object-ui/components / fields /
 * plugin-dashboard / plugin-grid or re-register any widgets.
 *
 * Under `isolate: true` every setup import re-executes per test file, and the
 * old single DOM setup pulled those four package graphs into ~300 files that
 * mostly never render through the ComponentRegistry — ~3.3s of pure setup per
 * file. Tests that DO drive the registry (SchemaRenderer, or page / dashboard /
 * grid widgets) run in the `dom-heavy` project instead, which keeps the full
 * `vitest.setup.dom.tsx`. See `heavyDomTests` in vitest.config.mts.
 *
 * If a test renders a component that resolves other components by type and you
 * see "<type> not registered" or an element that never appears, it belongs in
 * `heavyDomTests`, not here.
 */

import './vitest.setup.base';
import { installBuiltInLocaleCatalogues } from './vitest.setup.i18n-catalogues';
import { installSpecUiRenderSchemas } from './vitest.setup.spec-ui-render-schemas';
import '@testing-library/jest-dom';
// objectui#7479 — the nine non-`en` locale catalogues are `import()`ed on
// demand now, so a suite that mounts a provider in `zh` and asserts on the same
// tick would read the `en` fallback. This puts the DOM projects in the state
// `apps/console/src/main.tsx` reaches by awaiting `preloadBootstrapLocale()`
// before its first render. ⛔ Read the setup module's header before treating
// this as the thing that keeps the payload claim honest — it is not, and it
// names the three mechanisms that are.
installBuiltInLocaleCatalogues();
// objectstack#40029 — the spec/ui schemas a first render parses with are
// `import()`ed now; this is the state `main.tsx` reaches by starting their load
// at boot (read the setup module's header).
await installSpecUiRenderSchemas();
import { afterEach, expect, TestRunner } from 'vitest';
import { cleanup, configure, getConfig } from '@testing-library/react';
import { installSlowWaitReport } from './vitest.setup.slow-wait-report';

// objectstack#43497 — the library's own 1000 ms is shorter than one first load
// of a lazy module on a busy runner. Every wait that passes 1000 ms still prints
// a `[slow-wait]` line, so a slower suite stays visible. ⛔ One test does not
// raise its own limit to hide a race (ui/AGENTS.md § 测试纪律).
configure({ asyncUtilTimeout: 5000 });
installSlowWaitReport({ configure, getConfig }, () => ({
  file: expect.getState().testPath,
  // ⛔ Not `expect.getState().currentTestName`: measured undefined inside a case.
  name: TestRunner.getCurrentTest()?.fullTestName,
}));

// RTL installs its auto-cleanup afterEach only on first import; with modules
// cached across files in a worker, later files would accumulate DOM nodes.
// Register cleanup here so every test file gets an unmount.
afterEach(() => {
  cleanup();
});

// jsdom/happy-dom do not implement Element.prototype.scrollIntoView; some
// components call it inside effects. Polyfill as a no-op so component tests
// don't throw inside React's commit phase.
if (typeof Element !== 'undefined' && !Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = function () {};
}
