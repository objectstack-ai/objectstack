/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * "May a person edit this field by hand, now?" — the ONE answer every console
 * surface a person edits through reads (ruling record 7180466652, the
 * two-tier field-lock model of `@objectstack/spec` `Field`).
 *
 * The verdict lives in `@objectstack/formula` (`field-hand-lock.ts`, which
 * carries the full model, the hand-surface roster and the fault directions),
 * moved there by ruling 「5395 A」 on objectstack-ai/cloud#5395 so the in-app
 * assistant's writes, which run in a server that links no UI package, judge the
 * same locks with the same function. This module re-exports it unchanged, so
 * every console surface keeps importing it from `@object-ui/core`.
 *
 * The hand surfaces (each reads this module, never `def.readonly` alone): the
 * create and edit dialogs and the payload they submit, the record page's
 * inline edit, the highlight-strip chip, grid inline edit and its multi-row
 * save, kanban drag between columns grouped by the field, calendar drag and
 * quick-create, the Gantt's drag, resize, progress handle, dependency link and in-place edit
 * (`@object-ui/plugin-gantt` `ganttHandLock.ts`), the timesheet cell, and the
 * command palette's create-as prefill. NOT hand surfaces, and so still on the
 * raw `readonly` read: the import wizard's target mapping (an import keeps the
 * write) and the Studio/designer authoring reads (they describe the
 * declaration, not a person's edit).
 */
export {
  effectiveUiReadonlyWhen,
  fieldHasConditionalHandLock,
  fieldLockPredicates,
  fieldReadOnlyByHand,
  fieldStaticallyReadOnlyByHand,
} from '@objectstack/formula';
export type { FieldHandLockContext, FieldHandLockDef, ObjectHandLockDef } from '@objectstack/formula';
