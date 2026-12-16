// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { PageComponentSlotPosition } from './component.zod';

/**
 * The page-component slot positions, as a zod-free list (#40029) — the
 * positions the two exported page walks descend: the ADR-0087 conversion
 * walker (`conversions/walk.ts`, every entry) and `walkAddressedPageComponents`
 * (`system/i18n-resolver.ts`, non-retired entries).
 *
 * ⛔ Not a second authority. THE list is `pageComponentSlotPositions()`
 * (`ui/component.zod.ts`), derived from the `ComponentPropsMap` rows that wrap
 * a key in `componentSlot`; it lives in the schema file because the rows are
 * zod schemas. These walks read this twin instead so that their modules — and
 * the browser consumers that import the i18n resolver on first load — do not
 * pull the whole component schema graph and zod with them.
 * `page-component-slot-positions.test.ts` deep-equals this list to the
 * derivation, entry by entry and in order, so a slot row added, removed or
 * retired in `component.zod.ts` without this line fails that test; the
 * derivation's other readers (`stack.zod.ts`, `@objectstack/lint`'s
 * `walkPageComponents`) keep reading the derivation itself.
 */
export const PAGE_COMPONENT_SLOT_POSITIONS: readonly PageComponentSlotPosition[] = Object.freeze([
  Object.freeze({ key: 'children', retired: false }),
  Object.freeze({ key: 'footer', retired: false }),
  Object.freeze({ key: 'items', panelKey: 'children', retired: false }),
]);
