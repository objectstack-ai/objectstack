/**
 * objectstack#40029 (ruling 7768968688) — the `@objectstack/spec/ui` schemas
 * a first render parses with (a page element's or a navigation entry's API
 * binding, the AI inquiry page's copy, a list's URL state) are `import()`ed
 * now, behind `@object-ui/react`'s `useSpecUiRenderSchemas`, so a suite that
 * renders a list page and asserts on the same tick would read a suspended
 * render. This puts the DOM projects in the state the console reaches once
 * `apps/console/src/lib/start-spec-ui-render-schemas.ts` has started the load
 * and it has landed.
 *
 * ⛔ Not the test of the suspending path: that is
 * `packages/react/src/__tests__/useSpecUiRenderSchemas-40029.test.tsx`, which
 * reads the hooks on a fresh module whose load has not started.
 *
 * ⛔ The loader's own module, never the `@object-ui/react` entry: a setup file
 * runs before the test file's hoisted `vi.mock`s are registered, so whatever it
 * imports is already in the module registry, unmocked, when the test asks for
 * it. Through the entry that was the whole package (`useETagCache` under a
 * `vi.mock('react')`, `@object-ui/i18n` under its mock). The loader module
 * imports nothing at load time, and vitest.config.mts's `@object-ui/react`
 * alias maps this subpath to the same `src` file the entry re-exports, so the
 * load primed here is the one the hooks read.
 */
import { loadSpecUiRenderSchemas } from '@object-ui/react/useSpecUiRenderSchemas';

export async function installSpecUiRenderSchemas(): Promise<void> {
  await loadSpecUiRenderSchemas();
}
