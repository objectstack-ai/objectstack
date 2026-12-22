/**
 * When the console starts loading the `@objectstack/spec/ui` schemas a render
 * parses with (`loadSpecUiRenderSchemas`, `@object-ui/react`; #40029).
 *
 * At boot only for an address that carries list state (`uf__filter`,
 * `uf__sort`, `uf__group`, …), whose list waits for them. Every other page
 * draws without them, and a load started at boot competed with that page's own
 * scripts for the first screen (#42813), so there it starts at the first press
 * or key: a filter, a sort or a grouping takes more than one, so the schemas
 * have loaded by the time a render asks. A render that asks sooner (a page
 * element with an API binding) starts the load itself.
 *
 * A failed load is absorbed here: the render that needs the schemas asks again.
 */

import { loadSpecUiRenderSchemas } from '@object-ui/react';

/** Any of the list's own `uf__*` params (`userFilterUrlState.ts` in `@object-ui/app-shell`). */
const CARRIES_LIST_STATE_RE = /[?&]uf__/;

const FIRST_INPUT_EVENTS = ['pointerdown', 'keydown'] as const;

export function startSpecUiRenderSchemas(target: Window = window): void {
  const start = (): void => {
    for (const type of FIRST_INPUT_EVENTS) target.removeEventListener(type, start, true);
    void loadSpecUiRenderSchemas().catch(() => undefined);
  };
  if (CARRIES_LIST_STATE_RE.test(target.location.search)) {
    start();
    return;
  }
  // Capture, so a handler that stops the event does not hide it.
  for (const type of FIRST_INPUT_EVENTS) target.addEventListener(type, start, true);
}
