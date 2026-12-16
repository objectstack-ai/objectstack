/**
 * objectstack#40029 (ruling 7768968688) — the `@objectstack/spec/ui` schemas
 * a first render parses with (a page element's or a navigation entry's API
 * binding, the AI inquiry page's copy, a list's URL state) are `import()`ed
 * now, behind `@object-ui/react`'s `useSpecUiRenderSchemas`, so a suite that
 * renders a list page and asserts on the same tick would read a suspended
 * render. This puts the DOM projects in the state `apps/console/src/main.tsx`
 * reaches by starting `loadSpecUiRenderSchemas()` at boot, once that load has
 * landed.
 *
 * ⛔ Not the test of the suspending path: that is
 * `packages/react/src/__tests__/useSpecUiRenderSchemas-40029.test.tsx`, which
 * reads the hooks on a fresh module whose load has not started.
 */
// The module itself, not the `@object-ui/react` barrel: it is the same module
// instance the barrel re-exports, and this light setup stays off the barrel's
// graph.
import { loadSpecUiRenderSchemas } from './packages/react/src/useSpecUiRenderSchemas';

export async function installSpecUiRenderSchemas(): Promise<void> {
  await loadSpecUiRenderSchemas();
}
