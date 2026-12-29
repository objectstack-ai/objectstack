/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import React from 'react';
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  // Does this schema-driven action render for THIS row? The ONE definition
  // for every row menu, and here it governs BOTH surfaces a def can land on —
  // the "⋮" item ({@link RowActionMenuItem}) and the inline primary button
  // ({@link RowActionInlineButton}) — and the "⋮" guard's count, so a def
  // cannot be visible on one and hidden on another. It asks the action
  // family's `hasDeclaredVisibilityGate` whether a gate is declared, so a
  // blank `visible` is no gate here as it is on every toolbar. This file used
  // to keep a twin with a "declared?" test of its own (objectui#11294).
  isCustomRowActionVisible,
  // THE icon-name seam (`name -> component | null`): a declared `icon` is drawn
  // beside the label on both custom-action surfaces below; an unknown name
  // resolves to `null` and the label renders alone (objectui#12772).
  resolveIcon,
  // The reason a row action greyed out by its DECLARED `disabled` gives, the
  // same helper the data-table's row item and the `action:*` renderers read:
  // the menu item's second line and the inline button's tooltip trigger.
  useDisabledReason,
  DisabledReasonTrigger,
  DisabledReasonMenuLabel,
  menuItemReasonAria,
} from '@object-ui/components';
import { Edit, Trash2, MoreVertical, PanelRightOpen } from 'lucide-react';
import { evalRowPredicate, hasDeclaredPredicate, isActionSwitchedOff, type CrudAffordances } from '@object-ui/core';
import { useObjectTranslation, useRowPredicate, useCapabilityGate, usePredicateScope } from '@object-ui/react';
import { orderRowMenuActions } from '../rowActionArrangement';

const ROW_ACTION_FALLBACKS: Record<string, string> = {
  'grid.openMenu': 'Open menu',
  'grid.edit': 'Edit',
  'grid.delete': 'Delete',
  'table.open': 'Open',
};

function useRowActionTranslation() {
  // useObjectTranslation is provider-safe (react-i18next falls back to the
  // global instance and never throws), so no try/catch — wrapping the hook call
  // would violate rules-of-hooks. The per-key fallback still applies below.
  const { t } = useObjectTranslation();
  return (key: string) => {
    const v = t(key);
    return v === key ? (ROW_ACTION_FALLBACKS[key] ?? key) : v;
  };
}

/**
 * Format an action identifier string into a human-readable label.
 * e.g., 'send_email' → 'Send Email'
 */
export function formatActionLabel(action: string): string {
  return action.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}

/** Action definition for row-context menu items. Subset of ActionDef. */
export interface RowActionDef {
  name: string;
  label?: string;
  icon?: string;
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost' | 'link';
  confirmText?: string;
  /** Original action def — forwarded to the dispatcher untouched. */
  [key: string]: any;
}

/**
 * Per-record CEL predicates gating a built-in Edit/Delete row action
 * (objectui#2614) — DERIVED from the type whose values this file actually
 * receives, never restated by hand (objectui#4429, inheriting PR #4423).
 *
 * The source is NOT the data-table's `DataTableSchema.rowEditPredicates` /
 * `rowDeletePredicates`: this surface is never handed those keys. `ObjectGrid`
 * resolves the OBJECT's `userActions.edit` / `delete` through
 * `resolveRowCrudAffordances` (`../rowCrudAffordances`), which returns
 * `CrudAffordances['editPredicates']` / `['deletePredicates']` — the spec-owned
 * `RowCrudPredicates` (ADR-0103), parsed in exactly one place
 * (`@object-ui/core`'s `normalizeUserAction`) and re-exported there from
 * `@objectstack/spec/data`. Deriving from the data-table's twins would have
 * bound this file to a schema key it never sees: a NEW wrong coupling in place
 * of the old missing one.
 *
 * The union of the two twins is deliberate, exactly as in PR #4423: every
 * consumer that reads this alias serves BOTH built-ins (`name: 'edit' |
 * 'delete'`), so it may only read keys that BOTH affordance keys declare — if
 * either twin dropped one, the read stops compiling instead of silently reading
 * `undefined`. Today the twins are declared as one named type, so the union
 * collapses onto it; the construction is what states the constraint that
 * outlives that coincidence.
 *
 * Deriving also TIGHTENS what this file accepts, and that is the point rather
 * than a side effect: the hand-written pair typed both keys `unknown`, while
 * the spec types them `Expression | ExpressionInput` — the authored CEL
 * shorthand or its `{ dialect, source }` envelope. `@object-ui/core` retired
 * the same imprecision at its own seam and said so in as many words ("The local
 * `unknown` was imprecision, not a deliberate dialect"); this was the last copy
 * of it.
 *
 * Behavior is unchanged and stays the posture `RowCrudActionOverrideSchema`
 * specifies: `visibleWhen` fails CLOSED (the item is not rendered for this row),
 * `disabledWhen` fails soft (a faulting predicate leaves the item enabled), both
 * evaluated per row on the canonical CEL engine — the same machinery as custom
 * actions' `visible` / `disabled`. The fail direction is where the two families
 * part: a custom action's `disabled` fails CLOSED since objectui#11242, while
 * `disabledWhen` keeps the posture above (PR objectui#4515).
 */
export type BuiltinRowActionPredicates = NonNullable<
  CrudAffordances['editPredicates'] | CrudAffordances['deletePredicates']
>;

export interface RowActionMenuProps {
  /** The row data record */
  row: any;
  /** Custom row action identifiers (legacy, label = mechanical title-case) */
  rowActions?: string[];
  /** Full action defs — render with proper label/icon/variant from schema. */
  rowActionDefs?: RowActionDef[];
  /** Whether edit operation is available */
  canEdit?: boolean;
  /** Whether delete operation is available */
  canDelete?: boolean;
  /** Per-record predicates for the built-in Edit item (from `userActions.edit`). */
  editPredicates?: BuiltinRowActionPredicates;
  /** Per-record predicates for the built-in Delete item (from `userActions.delete`). */
  deletePredicates?: BuiltinRowActionPredicates;
  /**
   * Open the row's own record (objectstack#46178). Handed only by a list whose
   * rows lead to another record (`recordLink`): there no press on the row
   * reaches the row's own record, so its menu does. Absent: no Open item.
   */
  onOpen?: (row: any) => void;
  /** Callback when edit is clicked */
  onEdit?: (row: any) => void;
  /** Callback when delete is clicked */
  onDelete?: (row: any) => void;
  /** Callback when a custom row action (string id) is clicked */
  onAction?: (action: string, row: any) => void;
  /** Callback when a schema-driven row action is clicked. */
  onActionDef?: (def: RowActionDef, row: any) => void;
  /**
   * How many `variant:'primary'` row actions may render as inline buttons
   * before the rest fold into the "⋮" overflow menu. Bounds the row's inline
   * width so multiple primary actions (e.g. Open + Upgrade Plan) can't crowd
   * and clip each other in the narrow actions column. Defaults to 1.
   *
   * Counts the primaries that actually RENDER for this row, not the ones
   * declared: a primary suppressed by its own `visible` occupies no slot
   * (objectui#3762). The bound is a width budget for real buttons, so spending
   * it on an action that renders nothing helps no layout and hides the row's CTA
   * behind the "⋮".
   */
  maxInlineActions?: number;
  /**
   * The object's field definitions (`objectSchema.fields`). Passed to every
   * predicate on this row so a relation field is bound as the FOREIGN KEY the
   * server stores rather than the record `$expand` substituted for it — the
   * grid expands every relational COLUMN, which would otherwise decide whether
   * `record.owner == os.user.id` can be true (see `toPredicateRecord`).
   */
  objectFields?: unknown;
  /**
   * This row's actions are about to be used (objectstack#34208): called when a
   * pointer or the focus reaches the row's actions cell, when its "⋮" opens,
   * and when any menu holding its items mounts (the row context menu among
   * them). The grid asks the record-grained Edit / Delete verdicts only from
   * here, never on first paint; a call after the first is free.
   */
  onActionsDemand?: () => void;
  /**
   * The record-grained verdict for the built-in item is on its way
   * (objectstack#34208). The item still shows — the object-level verdict
   * stands until the answer lands — but inert, so it cannot be clicked into a
   * write the answer is about to refuse.
   */
  crudVerdictPending?: { edit?: boolean; delete?: boolean };
}

// ---------------------------------------------------------------------------
// Visibility — ONE definition, read by the items AND by the "⋮" guard
// ---------------------------------------------------------------------------

/**
 * Evaluate a built-in Edit/Delete `visibleWhen` predicate the way this file's
 * items do — on the canonical CEL engine, failing CLOSED with a diagnosable
 * warning — but WITHOUT a hook. (A schema-driven action's `visible` is decided
 * by `isCustomRowActionVisible`, imported above; it evaluates the same way.)
 *
 * Hook-free matters because the guard below asks this question inside one
 * `useMemo`, beside a VARIABLE number of declared actions; a `useRowPredicate`
 * per action would tie the hook count to `rowActionDefs.length`. Mirrors
 * `useRowPredicate(pred, row, { fallback: false, warnOnError: true, label, fields })`
 * exactly, boolean short-circuit included — a boolean handed to the engine
 * faults ("AST-only evaluation not yet supported") and fails closed, which is
 * how `visible: true` once hid a bulk button from everyone (objectui#3492; the
 * same short-circuit is spelled out at length in this package's
 * `bulkEligibility`).
 */
function evalRowActionVisibility(
  pred: unknown,
  row: any,
  scope: Record<string, unknown>,
  label: string,
  fields: unknown,
): boolean {
  if (typeof pred === 'boolean') return pred;
  // Not dead, and not the place that decides "was a gate declared?" — the
  // caller below answers that first, by its own rule. `''` still arrives here
  // from `isBuiltinRowActionVisible`, whose gate is `!= null` alone; a
  // nothing-to-evaluate predicate that reached an evaluator fails CLOSED like
  // any other unevaluable one.
  if (pred == null || pred === '') return false;
  return evalRowPredicate(pred as never, row ?? {}, {
    fallback: false,
    scope,
    warnOnError: true,
    label,
    fields: fields as never,
  });
}

/**
 * Does the built-in Edit/Delete item render for THIS row? The single
 * definition, read both by {@link BuiltinRowActionItem} itself and by the guard
 * that decides whether this row gets a "⋮" trigger at all.
 *
 * The two disagreeing is objectui#3562: the guard counted whether HANDLERS were
 * supplied, the items were then filtered a second time by these per-record
 * predicates, and a row with every item suppressed still grew a trigger that
 * opened an empty 128×10 box with zero `[role=menu]` children.
 *
 * `visibleWhen` counts as a declared gate by `!= null`, not by truthiness —
 * `visibleWhen: false` hides the item rather than reading as "ungated". This is
 * the item's historical rule, extracted verbatim.
 *
 * The parameter is consumption-shaped — visibility is all this decides, so
 * `disabledWhen` is deliberately absent — but `Pick`ed from the derived
 * authoring shape rather than hand-written, so it is a SUBSET of that shape by
 * construction (objectui#4429).
 */
export function isBuiltinRowActionVisible(
  predicates: Pick<BuiltinRowActionPredicates, 'visibleWhen'> | undefined,
  name: 'edit' | 'delete',
  row: any,
  scope: Record<string, unknown>,
  fields?: unknown,
): boolean {
  const pred = predicates?.visibleWhen;
  if (pred == null) return true;
  return evalRowActionVisibility(pred, row, scope, `builtin:${name}:visibleWhen`, fields);
}

/** What this row's action cell will actually render. */
export interface RowActionMenuPlan {
  /**
   * The `variant:'primary'` actions rendering as inline buttons: the first
   * `maxInlineActions` primaries that SURVIVE their own `visible` for this row,
   * in declared order (objectui#3762).
   */
  inline: RowActionDef[];
  /** The Open item renders in the menu: the list handed `onOpen`. */
  open: boolean;
  /** The built-in Edit item renders in the menu for this row. */
  edit: boolean;
  /** The built-in Delete item renders in the menu for this row. */
  remove: boolean;
  /**
   * Menu-bound defs surviving their own `visible`: the surviving primaries that
   * did not fit an inline slot, then the surviving non-primaries — each group in
   * declared order, primaries above secondaries as before. The defs the
   * object's `actionLayout.record` names lead, in its order (objectstack#36494).
   */
  custom: RowActionDef[];
  /** Legacy string row actions. Predicate-free, so all of them render. */
  legacy: string[];
  /**
   * Items that will render INSIDE the "⋮" menu. `0` means: render no trigger at
   * all (#3562).
   *
   * Named `menuCount` rather than the data-table plan's `count` because this
   * surface also has an inline button path, and inline buttons are NOT part of
   * the trigger's decision — a row may legitimately show an inline CTA and no
   * "⋮" (that is today's behavior for a single primary action).
   */
  menuCount: number;
}

/**
 * Resolve ONE row's action cell — which items survive their per-record
 * predicates, and how many that leaves inside the "⋮" menu.
 *
 * Per ROW, not per grid: `visibleWhen` / `visible` are per-record predicates,
 * so two rows of the same grid legitimately differ (one keeps Edit, the next
 * has nothing left). `RowActionMenu` is already instantiated per row by the
 * `_actions` column's `cell`, so the decision lives here.
 *
 * Only visibility is decided here — a `disabled` item still renders (greyed
 * out) and still COUNTS, exactly as before. That counting is pinned where it
 * can be OBSERVED, on the rendered menu, by `RowActionMenu.emptyGuard.test.tsx`'s
 * "keeps the trigger for a row whose only item renders merely DISABLED"
 * (objectui#4429) — this function never reads `disabledWhen`, so no assertion on
 * its return value can pin that claim. Capability filtering
 * (ADR-0066 D4 / framework#3923) happens upstream of this call, on the declared
 * set, so its verdict reaches the guard the same way.
 *
 * Inline slot allocation happens HERE, after visibility, and that ordering is
 * the whole of objectui#3762: an inline slot is spent only on a primary that
 * actually renders for this row. It used to be sliced off the DECLARED primaries
 * before any predicate ran, so a suppressed leading primary held a slot that
 * rendered nothing (`RowActionInlineButton` returned `null` into it) while the
 * next primary — the one that DID survive — had already been folded into the "⋮".
 * A row with exactly one visible primary and a budget of one inline button
 * showed no button and a "⋮" hiding its main CTA. Deciding survival and
 * placement in one function is also why they cannot drift: there is no second
 * place that partitions the defs.
 */
export function planRowActionMenu(input: {
  row: any;
  scope: Record<string, unknown>;
  /**
   * The row's action defs in DECLARED order, already capability-gated
   * (ADR-0066 D4) but NOT partitioned — this function splits primary from
   * non-primary and allocates the inline slots, because both decisions depend on
   * which defs survive `visible` (objectui#3762).
   */
  actionDefs?: readonly RowActionDef[];
  /**
   * Inline-button budget, i.e. how many SURVIVING primaries render inline before
   * the rest fold into the menu. Defaults to 1, matching
   * {@link RowActionMenuProps.maxInlineActions}; negative values are clamped to 0.
   */
  maxInlineActions?: number;
  /** Legacy string row actions (no predicates). */
  rowActions?: readonly string[];
  canEdit?: boolean;
  canDelete?: boolean;
  onOpen?: unknown;
  onEdit?: unknown;
  onDelete?: unknown;
  /**
   * The predicate parameters are consumption-shaped — this function reads
   * `visibleWhen` and nothing else, and the signatures keep saying so — but each
   * is `Pick`ed from the exact affordance key its production caller passes
   * (`ObjectGrid` → `resolveRowCrudAffordances`), rather than hand-restated
   * (objectui#4429). Same subset as before, minus the drift: a rename in the
   * spec-owned `RowCrudPredicates` fails here at compile time instead of leaving
   * a stale hand-copy that still type-checks against nothing.
   */
  editPredicates?: Pick<NonNullable<CrudAffordances['editPredicates']>, 'visibleWhen'>;
  deletePredicates?: Pick<NonNullable<CrudAffordances['deletePredicates']>, 'visibleWhen'>;
  objectFields?: unknown;
}): RowActionMenuPlan {
  const { row, scope, objectFields } = input;
  const open = Boolean(input.onOpen);
  const edit = Boolean(input.canEdit && input.onEdit)
    && isBuiltinRowActionVisible(input.editPredicates, 'edit', row, scope, objectFields);
  const remove = Boolean(input.canDelete && input.onDelete)
    && isBuiltinRowActionVisible(input.deletePredicates, 'delete', row, scope, objectFields);
  // One `visible` evaluation per def, as before — the partition below is pure
  // array work on the survivors, so honoring the fix costs nothing extra.
  const surviving = (input.actionDefs ?? []).filter(
    (def) => isCustomRowActionVisible(def, row, scope, objectFields),
  );
  const survivingPrimaries = surviving.filter((def) => def.variant === 'primary');
  const inlineBudget = Math.max(0, input.maxInlineActions ?? 1);
  const inline = survivingPrimaries.slice(0, inlineBudget);
  // objectstack#36494 — the object's `actionLayout.record` order leads the
  // menu (`rankRowActionDefs`); defs it does not rank keep the order below.
  const custom = orderRowMenuActions([
    // Primaries that outran the inline budget stay above the secondaries, the
    // menu order this surface has always had.
    ...survivingPrimaries.slice(inlineBudget),
    ...surviving.filter((def) => def.variant !== 'primary'),
  ]);
  const legacy = [...(input.rowActions ?? [])];
  return {
    inline,
    open,
    edit,
    remove,
    custom,
    legacy,
    menuCount: (open ? 1 : 0) + (edit ? 1 : 0) + (remove ? 1 : 0) + custom.length + legacy.length,
  };
}

/**
 * Is a declared action off for this record? The rule, without a hook, so a
 * selection can ask it once per record (`../bulkEligibility`,
 * objectstack#44500) and give the row menu's answer. Fails CLOSED, as
 * {@link RowActionMenuItem} says, and only where a gate is declared.
 */
export function isRowActionDisabled(
  def: { name: string; disabled?: unknown },
  row: any,
  scope: Record<string, unknown>,
  objectFields: unknown,
): boolean {
  const gate = def.disabled;
  if (!hasDeclaredPredicate(gate)) return false;
  if (typeof gate === 'boolean') return gate;
  return evalRowPredicate(gate as never, row ?? {}, {
    fallback: true,
    scope,
    warnOnError: true,
    label: `${def.name}:disabled`,
    fields: objectFields as never,
  });
}

/**
 * {@link isRowActionDisabled} for one row, and why: read by the menu item, the
 * button, and the selection bar's report to the command palette
 * (objectstack#43809).
 */
export function useRowActionDisabled(
  def: RowActionDef,
  row: any,
  objectFields: unknown,
): { isDisabled: boolean; disabledReason: ReturnType<typeof useDisabledReason> } {
  const scope = usePredicateScope();
  const isDisabled = React.useMemo(
    () => isRowActionDisabled(def, row, scope, objectFields),
    [def, row, scope, objectFields],
  );
  // The record header's reason for the same verdict; only the declared
  // `disabled` earns it.
  const disabledReason = useDisabledReason(isDisabled, def.disabledReason);
  return { isDisabled, disabledReason };
}

/**
 * The same question for a built-in Edit or Delete. `disabledWhen` fails soft;
 * a record-grained verdict on its way (objectstack#34208) turns the item off
 * without earning a reason.
 */
export function useBuiltinRowActionDisabled(
  name: 'edit' | 'delete',
  predicates: BuiltinRowActionPredicates | undefined,
  row: any,
  objectFields: unknown,
  verdictPending: boolean,
): { disabled: boolean; disabledReason: ReturnType<typeof useDisabledReason> } {
  const isDisabled = useRowPredicate(predicates?.disabledWhen, row, {
    fallback: false,
    warnOnError: true,
    label: `builtin:${name}:disabledWhen`,
    fields: objectFields,
  });
  const disabledByPredicate = predicates?.disabledWhen != null && isDisabled;
  // The reason the record page gives for the same verdict (objectstack#35135):
  // `userActions` declares no reason key, so the generic
  // `actions.notAvailableForRecord` sentence.
  const disabledReason = useDisabledReason(disabledByPredicate);
  return { disabled: verdictPending || disabledByPredicate, disabledReason };
}

/**
 * One schema-driven row-action menu item. Extracted into its own component
 * so the `visible` CEL predicate can be evaluated with a hook
 * (`useCondition`) without violating the rules-of-hooks inside a `.map()`.
 * Mirrors `ActionMenuItem` on the record_page path: when a `visible`
 * predicate is present and evaluates false against the row, the item is
 * hidden (so e.g. "Resume" no longer shows on a running record). Bare field
 * references (`status == "active"`, `is_default != true`) resolve against
 * the row record passed in as evaluation context.
 */
const RowActionMenuItem: React.FC<{
  def: RowActionDef;
  row: any;
  objectFields?: unknown;
  onActionDef?: (def: RowActionDef, row: any) => void;
}> = ({ def, row, objectFields, onActionDef }) => {
  // Evaluate predicates against the row on the canonical CEL engine (issue
  // #1584): the row is bound as `record.*`, and the ambient
  // `features`/`current_user` scope is merged. Both keys fail CLOSED, each in
  // its own direction: a `visible` that faults hides the item (and warns), so a
  // broken predicate can't silently expose an action — matching ActionEngine's
  // posture; a `disabled` that faults DISABLES it (and warns).
  //
  // `disabled` used to fail soft (not disabled), so `disabled:
  // !current_user.can(…)` left the item pressable until the permissions
  // payload arrived, and for good where it never arrives (objectui#11242 —
  // Rider 1 of objectui#4421: a permission-shaped gate is closed while that
  // payload has not loaded). The mechanism is `page:header`'s
  // (objectui#11212): the caller names its key's fail direction as the
  // evaluator's `fallback`, and the policy is per key, not a `can()` special
  // case. The fallback also answers an ABSENT predicate, so the verdict only
  // counts where a gate is DECLARED — core's one definition of that question.
  // The built-in Edit / Delete `disabledWhen` below keeps its documented
  // fail-soft posture.
  //
  // `visible` goes through the shared `isCustomRowActionVisible` — the SAME
  // function the guard in `RowActionMenu` counts with, so an item can never be
  // suppressed behind a "⋮" trigger that survived (objectui#3562).
  const scope = usePredicateScope();
  const isVisible = React.useMemo(
    () => isCustomRowActionVisible(def, row, scope, objectFields),
    [def, row, scope, objectFields],
  );
  // The reason is the item's second line and its accessible description.
  const { isDisabled, disabledReason } = useRowActionDisabled(def, row, objectFields);
  if (!isVisible) return null;
  // The declared `icon`, drawn the way the built-in Edit / Delete items beside
  // it draw theirs; `null` (none declared, or a name no glyph answers) leaves
  // the label alone, exactly as before (objectui#12772).
  const ActionIcon = resolveIcon(def.icon);
  return (
    <DropdownMenuItem
      disabled={isDisabled}
      onClick={() => { if (!isDisabled) onActionDef?.(def, row); }}
      data-testid={`row-action-${def.name}`}
      {...menuItemReasonAria(disabledReason)}
      className={def.variant === 'danger' ? 'text-destructive focus:text-destructive' : undefined}
    >
      {/* Resolved from the shared icon seam, not a component created during render. */}
      {/* eslint-disable-next-line react-hooks/static-components */}
      {ActionIcon && <ActionIcon className="me-2 h-4 w-4" />}
      {/* An item with no reason keeps its bare label, as before. */}
      {disabledReason
        ? <DisabledReasonMenuLabel reason={disabledReason}>{def.label ?? formatActionLabel(def.name)}</DisabledReasonMenuLabel>
        : def.label ?? formatActionLabel(def.name)}
    </DropdownMenuItem>
  );
};

/**
 * A built-in Edit/Delete menu item gated by per-record CEL predicates
 * (objectui#2614). Extracted into a component so `useRowPredicate` runs
 * hook-safe, mirroring `RowActionMenuItem` for custom actions. Note the
 * evaluation is naturally lazy: this only renders inside the (Radix)
 * `DropdownMenuContent`, which mounts when the row's "⋮" menu opens — so
 * declaring predicates costs nothing while the grid renders.
 *
 * Posture matches the spec contract (`RowCrudActionOverrideSchema`):
 * `visibleWhen` fails CLOSED (a faulting predicate hides + warns once, so a
 * broken predicate can't expose an affordance the author meant to gate);
 * `disabledWhen` fails soft (button stays enabled — the server hook is the
 * real enforcement).
 */
export const BuiltinRowActionItem: React.FC<{
  name: 'edit' | 'delete';
  /**
   * The whole authoring shape, because this component reads BOTH keys —
   * derived from the affordance type rather than hand-copied (objectui#4429).
   * This is the site with the most to gain: a hand-copy that keeps one key in
   * common with a renamed source satisfies TS weak-type detection and drifts
   * with ZERO diagnostics (measured on the data-table twin in PR #4423).
   */
  predicates?: BuiltinRowActionPredicates;
  row: any;
  icon: React.ReactNode;
  label: string;
  className?: string;
  objectFields?: unknown;
  onSelect: (row: any) => void;
  /** The record-grained verdict is on its way: shown, but inert (objectstack#34208). */
  verdictPending?: boolean;
}> = ({ name, predicates, row, icon, label, className, objectFields, onSelect, verdictPending = false }) => {
  // `visibleWhen` is read through the shared `isBuiltinRowActionVisible`, the
  // same function the "⋮" guard counts with — see objectui#3562.
  const scope = usePredicateScope();
  const isVisible = React.useMemo(
    () => isBuiltinRowActionVisible(predicates, name, row, scope, objectFields),
    [predicates, name, row, scope, objectFields],
  );
  const { disabled, disabledReason } = useBuiltinRowActionDisabled(name, predicates, row, objectFields, verdictPending);
  if (!isVisible) return null;
  return (
    <DropdownMenuItem
      disabled={disabled}
      aria-busy={verdictPending || undefined}
      onClick={() => { if (!disabled) onSelect(row); }}
      data-testid={`row-action-builtin-${name}`}
      {...menuItemReasonAria(disabledReason)}
      className={className}
    >
      {icon}
      {/* An item with no reason keeps its bare label, as before. */}
      {disabledReason
        ? <DisabledReasonMenuLabel reason={disabledReason}>{label}</DisabledReasonMenuLabel>
        : label}
    </DropdownMenuItem>
  );
};

/** Map a schema action variant onto a Button variant. `primary` is the
 * accent ("default") button so the action reads as the row's main CTA. */
function toButtonVariant(v: RowActionDef['variant']): 'default' | 'secondary' | 'destructive' | 'ghost' | 'link' {
  switch (v) {
    case 'danger': return 'destructive';
    case 'secondary': return 'secondary';
    case 'ghost': return 'ghost';
    case 'link': return 'link';
    default: return 'default'; // 'primary' (and unset) → accent button
  }
}

/**
 * A `variant: 'primary'` row action rendered as an inline button (not folded
 * into the "⋮" overflow), so the row's main CTA — e.g. "Open" on an
 * environment — is immediately visible and clickable. Hook-safe per item so
 * the `visible` CEL predicate is honored just like the menu path.
 *
 * "Just like the menu path" is now literal rather than parallel prose: the
 * predicate is read through the shared `isCustomRowActionVisible`, so a primary
 * action whose `visible` fails for this row cannot render inline while the same
 * def would be hidden in the menu (objectui#3562, the inline half of the same
 * single-source rule).
 *
 * `disabled` is read the way the "⋮" item reads it: the same evaluator, the
 * same fail-closed direction (a faulting predicate DISABLES the button), and
 * only where a gate is DECLARED. A disabled button carries the action's reason
 * the way the record header's button does: `aria-describedby` on the button,
 * a focusable tooltip trigger around it.
 */
export const RowActionInlineButton: React.FC<{
  def: RowActionDef;
  row: any;
  objectFields?: unknown;
  onActionDef?: (def: RowActionDef, row: any) => void;
  /** objectstack#35678 — the selection bar draws its exposed actions as outline buttons, at its own size. */
  buttonVariant?: 'default' | 'secondary' | 'destructive' | 'ghost' | 'link' | 'outline';
  buttonClassName?: string;
}> = ({ def, row, objectFields, onActionDef, buttonVariant, buttonClassName }) => {
  const scope = usePredicateScope();
  const isVisible = React.useMemo(
    () => isCustomRowActionVisible(def, row, scope, objectFields),
    [def, row, scope, objectFields],
  );
  const { isDisabled, disabledReason } = useRowActionDisabled(def, row, objectFields);
  if (!isVisible) return null;
  // Same seam and same posture as the "⋮" item: the icon goes BESIDE the label,
  // never instead of it (objectui#12772).
  const ActionIcon = resolveIcon(def.icon);
  const button = (
    <Button
      variant={buttonVariant ?? toButtonVariant(def.variant)}
      size="sm"
      className={buttonClassName ?? 'h-6'}
      data-testid={`row-action-inline-${def.name}`}
      disabled={isDisabled}
      aria-describedby={disabledReason?.id}
      onClick={(e) => { e.stopPropagation(); if (!isDisabled) onActionDef?.(def, row); }}
    >
      {/* Resolved from the shared icon seam, not a component created during render. */}
      {/* eslint-disable-next-line react-hooks/static-components */}
      {ActionIcon && <ActionIcon className="me-2 h-4 w-4" />}
      {def.label ?? formatActionLabel(def.name)}
    </Button>
  );
  return <DisabledReasonTrigger reason={disabledReason}>{button}</DisabledReasonTrigger>;
};

/**
 * THE row-action resolver (objectstack#28434): what ONE row offers, read by
 * both of its entry points — the "⋮" cell ({@link RowActionMenu}) and the row
 * context menu (`./RowContextMenu`). Both menus call this hook, so a
 * `record_row` action shows in both or in neither: same capability gate
 * (ADR-0066 D4), same switch-off, same per-record predicates, same order.
 *
 * `maxInlineActions` is the only input the two read differently: the cell has
 * a width budget for inline primaries, the context menu has none and passes
 * `0`, which folds every surviving primary into the list in the position the
 * plan always gives them — above the secondaries.
 */
export function useRowActionPlan(
  props: Omit<RowActionMenuProps, 'maxInlineActions' | 'onAction' | 'onActionDef'>,
  maxInlineActions: number,
): RowActionMenuPlan {
  const {
    row,
    rowActions,
    rowActionDefs,
    canEdit,
    canDelete,
    editPredicates,
    deletePredicates,
    onOpen,
    onEdit,
    onDelete,
    objectFields,
  } = props;
  // [ADR-0066 D4 / framework#3923] Capability gate, applied ONCE to the whole
  // declared set so the inline CTA, the overflow menu and `hasMenu` all agree.
  // This surface filters its own actions instead of going through
  // `ActionEngine.getActionsForLocation`, so the engine's gate never reached
  // `record_row` — a row action declaring a capability nobody holds still
  // rendered. Unknown capabilities fail OPEN (see `useCapabilityGate`); the
  // server remains the authority.
  const mayInvoke = useCapabilityGate();
  const gatedActionDefs = React.useMemo(
    () => (rowActionDefs ?? []).filter(d => mayInvoke((d as any)?.requiredPermissions) && !isActionSwitchedOff(d)),
    [rowActionDefs, mayInvoke],
  );
  // What this row will ACTUALLY render, per-record predicates applied — the
  // guard and the items read one visibility source, so they cannot disagree.
  //
  // `variant: 'primary'` actions surface inline (as the row's main CTA) and
  // everything else stays in the "⋮" overflow menu; only `maxInlineActions` of
  // them render inline, so a row never shows more inline buttons than the actions
  // column can fit — which previously clipped the leftmost button ("Open" hidden
  // behind "Upgrade Plan"). That partition lives inside `planRowActionMenu`
  // rather than here (objectui#3762) precisely because the budget must be spent
  // on the primaries that SURVIVE this row's predicates: slicing the declared
  // primaries first left a suppressed one holding an empty slot while the
  // surviving next primary was already folded behind the "⋮".
  //
  // objectui#3562: the old guard asked whether handlers were supplied and how
  // many actions were DECLARED (`(canEdit && onEdit) || … || menuDefs.length > 0`
  // — `menuDefs` being the pre-partitioned slice that #3762 moved into the plan),
  // while the items were filtered a second time, per row, by `visibleWhen` /
  // `visible`. Handlers present + every item suppressed for this record = a "⋮"
  // that opens an empty box — measured at 128×10 with zero `[role=menu]`
  // children on `sys_approval_request`, whose `record_row` actions (approve /
  // reject / recall) are gated for approvers and fail for an admin browsing the
  // "全部" view. The capability gate above was already folded in for exactly
  // this reason (objectstack-ai/objectstack#3923); the per-record predicates were not.
  const scope = usePredicateScope();
  return React.useMemo(
    () =>
      planRowActionMenu({
        row,
        scope,
        actionDefs: gatedActionDefs,
        maxInlineActions,
        rowActions,
        canEdit,
        canDelete,
        onOpen,
        onEdit,
        onDelete,
        editPredicates,
        deletePredicates,
        objectFields,
      }),
    [
      row,
      scope,
      gatedActionDefs,
      maxInlineActions,
      rowActions,
      canEdit,
      canDelete,
      onOpen,
      onEdit,
      onDelete,
      editPredicates,
      deletePredicates,
      objectFields,
    ],
  );
}

/**
 * The menu items of ONE row's plan — Edit, Delete, the surviving custom
 * actions, the legacy string actions — as `DropdownMenuItem`s, for whichever
 * menu content hosts them: the "⋮" menu below and the row context menu
 * (objectstack#28434) render this one list, so the two cannot drift.
 */
export const RowActionMenuItems: React.FC<{
  plan: RowActionMenuPlan;
  props: RowActionMenuProps;
}> = ({ plan, props }) => {
  const t = useRowActionTranslation();
  const {
    row, editPredicates, deletePredicates, objectFields, onOpen, onEdit, onDelete, onAction, onActionDef, crudVerdictPending,
  } = props;
  // [objectstack#34208] A menu showing this row's items is the row's actions
  // in use — whichever menu hosts them. A repeat call is free, so a new
  // callback identity re-running this costs nothing.
  const { onActionsDemand } = props;
  React.useEffect(() => {
    onActionsDemand?.();
  }, [onActionsDemand]);
  return (
    <>
      {/* Rendered off the PLAN, the same object the trigger's existence
          was decided from — the items and the "⋮" cannot drift apart
          (#3562). Each item component re-reads the shared visibility
          function too, so it stays correct when used standalone. */}
      {plan.open && (
        <DropdownMenuItem onClick={() => onOpen?.(row)} data-testid="row-action-open">
          <PanelRightOpen className="me-2 h-4 w-4 rtl:-scale-x-100" />
          {t('table.open')}
        </DropdownMenuItem>
      )}
      {plan.edit && (
        <BuiltinRowActionItem
          name="edit"
          predicates={editPredicates}
          row={row}
          icon={<Edit className="me-2 h-4 w-4" />}
          label={t('grid.edit')}
          objectFields={objectFields}
          verdictPending={!!crudVerdictPending?.edit}
          onSelect={(r) => onEdit?.(r)}
        />
      )}
      {plan.custom.map(def => (
        <RowActionMenuItem
          key={def.name}
          def={def}
          row={row}
          objectFields={objectFields}
          onActionDef={onActionDef}
        />
      ))}
      {plan.legacy.map(action => (
        <DropdownMenuItem
          key={action}
          onClick={() => onAction?.(action, row)}
          data-testid={`row-action-${action}`}
        >
          {formatActionLabel(action)}
        </DropdownMenuItem>
      ))}
      {/* objectstack#35554 — Delete is the menu's last item, set apart by a
          separator and drawn in the danger colour, whichever menu hosts it
          (the row's "⋮", the row's context menu, the page bar's overflow). */}
      {plan.remove && (plan.open || plan.edit || plan.custom.length > 0 || plan.legacy.length > 0) && (
        <DropdownMenuSeparator data-testid="row-action-delete-separator" />
      )}
      {plan.remove && (
        <BuiltinRowActionItem
          name="delete"
          predicates={deletePredicates}
          row={row}
          icon={<Trash2 className="me-2 h-4 w-4" />}
          label={t('grid.delete')}
          objectFields={objectFields}
          verdictPending={!!crudVerdictPending?.delete}
          className="text-destructive focus:text-destructive"
          onSelect={(r) => onDelete?.(r)}
        />
      )}
    </>
  );
};

export const RowActionMenu: React.FC<RowActionMenuProps> = (props) => {
  const { row, objectFields, onActionDef, onActionsDemand, maxInlineActions = 1 } = props;
  const t = useRowActionTranslation();
  // The one resolver both of this row's menus read (objectstack#28434).
  const plan = useRowActionPlan(props, maxInlineActions);
  // Nothing left to show → no trigger. An affordance that opens empty reads as
  // a broken page, which is the whole of #3562. The wrapper `<div>` is still
  // returned, so the `_actions` cell stays present and every row keeps the same
  // `<td>` count — a row with nothing to offer renders an empty cell, the shape
  // a grid with no actions at all has always produced.
  const hasMenu = plan.menuCount > 0;
  return (
    <div
      className="flex items-center justify-end gap-1 whitespace-nowrap"
      onClick={(e) => e.stopPropagation()}
      // [objectstack#34208] Reaching the cell is the earliest sign the row's
      // actions are wanted: asking here usually lands the answer before the
      // "⋮" opens. Focus covers the keyboard, pointer covers mouse and touch.
      onPointerEnter={onActionsDemand}
      onFocus={onActionsDemand}
    >
      {plan.inline.map(def => (
        <RowActionInlineButton
          key={def.name}
          def={def}
          row={row}
          objectFields={objectFields}
          onActionDef={onActionDef}
        />
      ))}
      {hasMenu && (
        <DropdownMenu onOpenChange={(open) => { if (open) onActionsDemand?.(); }}>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              // Drawn on every row at rest, on every pointer type, in the muted
              // tone (objectstack#28871): a header over a column of cells that
              // look empty until the pointer reaches a row reads as "no actions".
              // Full strength on row hover, on focus-within, on a selected row,
              // on its own keyboard focus, while its menu is open and on a coarse
              // pointer, where no hover will ever lift it. The tone
              // is a text colour, never an opacity, so the resting glyph keeps
              // the muted-foreground contrast every other secondary icon has.
              className="h-6 w-6 min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 text-muted-foreground transition-colors group-hover/row:text-foreground group-focus-within/row:text-foreground group-data-[state=selected]/row:text-foreground data-[state=open]:text-foreground focus-visible:text-foreground pointer-coarse:text-foreground"
              data-testid="row-action-trigger"
            >
              <MoreVertical className="h-4 w-4" />
              <span className="sr-only">{t('grid.openMenu')}</span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
            <RowActionMenuItems plan={plan} props={props} />
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
};
