/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Fold the object's actions placed at `selection`, and an `object-grid`
 * block's `bulkActions: string[]`, into the rich `BulkActionDef` list the
 * selection bar renders.
 *
 * This is the selection-scoped twin of {@link resolveLegacyRowActions}
 * (objectui#2960 / #2996), and it closes the same `{type: <name>}` dead end on
 * the bulk path (objectui#3002): dispatching `bulkActions: ['push_down']` put
 * the action's NAME in the runner's `type` slot, which resolves to nothing —
 * zero requests, and (since #2996) a loud failure instead of a green toast.
 *
 * ## Where a bulk action is declared
 *
 * **On the action, with the `selection` location** (protocol 19,
 * objectstack#36496). An action whose `locations` include `'selection'` is
 * drawn on the selection bar of every grid of its object, and the object's
 * `actionLayout.selection` orders the bar ({@link selectionBarActions}). Until
 * protocol 19 a list view's `bulkActions` named these actions; that key is
 * retired, and an `object-grid` block's own `bulkActions` / `batchActions`
 * are still folded here, after the object's. `ActionSchema.bulkEnabled` was
 * retired in spec 17 (objectstack-ai/objectstack#3896 close-out); do not
 * reintroduce a read of it.
 *
 * One action can be on several surfaces: declared
 * `locations: ['record', 'selection']`, it runs on one row from the kebab and
 * on N rows from the selection bar.
 *
 * ## Two vocabularies reach the selection bar
 *
 *  1. `bulkActionDefs` — rich defs authored inline in the view JSON. Left
 *     as-authored, with ONE narrowly-scoped exception: a def carrying
 *     `execution: 'aggregate'` and no inline `actionDef` resolves its `name`
 *     against `objectDef.actions` and gets the matched action attached (see
 *     below). They own their names and win every collision either way.
 *  2. the object's actions placed at `selection`, and an `object-grid`
 *     block's `bulkActions: string[]` (bare action names, resolved against
 *     `objectDef.actions`) — each PROMOTED to a def, so they carry the action's
 *     label, icon, `visible` predicate, `requiredPermissions` gate, confirm text
 *     and params instead of a bare humanized name. A promoted action always takes the
 *     per-record dispatch — it has nowhere to carry an `execution` flag, so
 *     aggregate mode (objectui#3139) requires the authored-def form above.
 *
 * ## A promoted def's params are its ACTION's, resolved when its dialog opens
 *
 * A promoted def carries no `params` of its own out of this fold. Its params
 * are the source action's (`actionDef.params`, spec `ActionParamSchema`), and
 * {@link resolvePromotedBulkParams} resolves them at DISPATCH time through
 * `resolveActionParam` — the one resolver the single-record dialog uses, which
 * lives in `@object-ui/fields` so this package can reach it (objectui#12105).
 * That is what lets a field-backed param (`{ field, objectOverride }`) inherit
 * its type, label, options and picker target from the field definition here
 * exactly as it does on the record page.
 *
 * Until objectui#12105 this module mapped those params by hand (`toBulkParam`
 * renamed `field` onto `name`, defaulted `type` to `'text'`, and read `object`
 * only off an inline `reference`), so every field-backed param drew a raw text
 * box on the selection bar and the confirm step listed raw ids. Resolving at
 * dispatch rather than here, during render, mirrors the record path's timing
 * too: the grid awaits the session's object metadata first, so an
 * `objectOverride` target that has not loaded yet is a wait, not a refusal.
 *
 * A promoted def carries `operation: 'custom'` plus the source action under
 * {@link BulkActionDef.actionDef}: it is NOT a data-plane mass update, it is
 * one action run over N records through the action runner. `useBulkExecutor`
 * routes on exactly that key — a `custom` def WITHOUT `actionDef` keeps its
 * historical no-op-per-row meaning (callout handled by the consumer's
 * `onComplete`).
 *
 * ## A name the object does not declare draws nothing
 *
 * An `object-grid` block's `bulkActions: ['<action_name>']` names an action
 * the object declares, and lint `action-name-undefined`
 * (ADR-0049) refuses any other name at authoring. The selection bar holds the
 * same line at render: a name with no match in `objectDef.actions` gets no
 * button. That covers a misspelling and an action a disabled package withholds
 * (the server leaves it out of the served object, so it reads exactly like a
 * name that never existed). The name comes back in `undeclared` only so the
 * grid can say, once and in development, which names it did not draw
 * (`describeUndeclaredActionNames`). A runner handler registered under a bare
 * name is not a declaration and does not bring the button back. The canonical
 * `'delete'` is not a name this fold sees: the grid routes it to
 * `onBulkDelete` before the call.
 */

import type { BulkActionDef, BulkActionParam } from '@object-ui/types';
import { actionRendersAt, readActionLayoutArm } from '@object-ui/types';
import { evalRowPredicate, judgeActionParamConditions, type ActionParamDef } from '@object-ui/core';
// The ONE action-param resolver, shared with app-shell's single-record dialog
// (objectui#12105). ⛔ Never re-implement any of its field lookup here.
import {
  borrowedFieldSettings,
  resolveActionParams,
  type RawActionParam,
  type ResolveActionParamsContext,
} from '@object-ui/fields';
// One authority for `NamedActionDef` (objectui#6349): `resolveLegacyRowActions.ts`
// declares the `ActionDef` subset both folds read, and this module re-exports
// it so the name stays reachable from here exactly as before. A re-export, not
// a second declaration — the one-authority gate counts declarations only.
import type { NamedActionDef } from './resolveLegacyRowActions';
export type { NamedActionDef } from './resolveLegacyRowActions';

/**
 * Concurrency for a promoted action's per-record fan-out. Well below the
 * `BulkActionDef` default (200) because each record here is a distinct runner
 * dispatch — typically an HTTP call to a custom endpoint or a flow run, not a
 * single batched data-API write. 200 in flight would be a thundering herd
 * against an endpoint that never opted into bulk traffic.
 */
export const PROMOTED_BULK_BATCH_SIZE = 25;

/** Action `variant`s that have no `BulkActionDef` counterpart are dropped. */
const BULK_VARIANTS = new Set(['primary', 'secondary', 'danger', 'ghost']);

/**
 * The plugin-grid-local hand-off key a promoted param carries when the shared
 * resolver could NOT find its backing field (`ActionParamDef.unresolvedField`,
 * `<object>.<field>`). Written only by {@link toBulkParam} and read only by
 * `BulkActionDialog`, which refuses the param on it exactly as the
 * single-record dialog does, instead of drawing an input from the placeholder
 * type the resolver fell back to.
 *
 * Deliberately NOT a declared `BulkActionParam` member: that interface is also
 * the AUTHORING face of `bulkActionDefs[].params`, and a key only the host
 * writes at runtime does not belong there (AGENTS.md #0.1). It rides the
 * interface's catch-all, and {@link unresolvedFieldOf} is its one reader.
 */
const UNRESOLVED_FIELD_KEY = 'unresolvedField';

/** The `<object>.<field>` a promoted param could not be resolved against, if any. */
export function unresolvedFieldOf(param: BulkActionParam): string | undefined {
  const value = param[UNRESOLVED_FIELD_KEY];
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/**
 * The plugin-grid-local hand-off key for a promoted param's own `visible`
 * predicate (objectstack#48007), undeclared for the reason
 * {@link UNRESOLVED_FIELD_KEY} is. ⛔ Not spelled `visible`: the spec refuses
 * that key on an authored bulk param, and reading it here would give the
 * refused spelling a reader.
 */
const PROMOTED_VISIBLE_KEY = 'promotedVisible';

/**
 * The hand-off keys for a promoted param's own `visibleWhen` / `requiredWhen`
 * (objectstack#47671), undeclared for the same reason: the spec refuses both on
 * an authored bulk param.
 */
const PROMOTED_VISIBLE_WHEN_KEY = 'promotedVisibleWhen';
const PROMOTED_REQUIRED_WHEN_KEY = 'promotedRequiredWhen';

/**
 * The params of `def` its dialog asks for: every one whose `visible` is not
 * false (objectstack#48007). Judged as the single-record dialog judges it
 * (app-shell's `filterVisibleParams`): over the host scope and no row, and a
 * predicate that cannot be evaluated SHOWS its param and is reported once.
 *
 * `preflight` is null on an action that declares one. This dialog makes no
 * preflight read, and null is what the protocol binds while there is no
 * answer, so `has(preflight.x)` is false here rather than a fault.
 */
export function visibleBulkParams(
  def: BulkActionDef | null | undefined,
  scope: Record<string, unknown>,
): BulkActionParam[] {
  const params = def?.params ?? [];
  const judged = (def?.actionDef as { preflight?: unknown } | undefined)?.preflight
    ? { ...scope, preflight: null }
    : scope;
  return params.filter((param) => {
    const visible = param[PROMOTED_VISIBLE_KEY];
    if (typeof visible !== 'string') return true;
    return evalRowPredicate(visible, null, {
      fallback: true,
      scope: judged,
      rowless: true,
      warnOnError: true,
      label: `param "${param.name}" of action "${def?.label ?? def?.name}"`,
    });
  });
}

const conditionOf = (param: BulkActionParam, key: string): string | undefined => {
  const value = param[key];
  return typeof value === 'string' ? value : undefined;
};

/**
 * Of the params the dialog offers ({@link visibleBulkParams}), those it asks
 * for with what is entered now, each with the `required` that holds now
 * (objectstack#47671). The judge is the one the single-record dialog and the
 * server use. A param without a condition is returned as it is.
 */
export function askedBulkParams(
  def: BulkActionDef | null | undefined,
  offered: BulkActionParam[],
  entered: Record<string, unknown>,
  currentUser: unknown,
  timezone?: string,
): BulkActionParam[] {
  const conditional = (p: BulkActionParam) =>
    conditionOf(p, PROMOTED_VISIBLE_WHEN_KEY) !== undefined || conditionOf(p, PROMOTED_REQUIRED_WHEN_KEY) !== undefined;
  if (!offered.some(conditional)) return offered;
  const names = new Set(offered.map((p) => p.name));
  const { hidden, required } = judgeActionParamConditions(
    (def?.params ?? []).map((p) => ({
      name: p.name,
      required: p.required,
      visibleWhen: conditionOf(p, PROMOTED_VISIBLE_WHEN_KEY),
      requiredWhen: conditionOf(p, PROMOTED_REQUIRED_WHEN_KEY),
    })),
    Object.fromEntries(Object.entries(entered).filter(([name]) => names.has(name))),
    currentUser,
    { label: def?.label ?? def?.name, timezone },
  );
  return offered
    .filter((p) => !hidden.has(p.name))
    .map((p) => (conditional(p) ? { ...p, required: required.has(p.name) } : p));
}

/**
 * Map ONE resolved param onto the bulk dialog's `BulkActionParam` vocabulary.
 *
 * The input is the shared resolver's output, never the authored param: the
 * field lookup, the label (i18n via `fieldLabel`, inline per-locale maps via
 * `locale`), the option labels and the picker target were all settled there.
 * This function only RENAMES onto the bulk spelling — `helpText` → `help`,
 * `defaultValue` → `default`, `referenceTo` → `object`, `displayField` →
 * `labelField` — and carries `dependsOn`, which the bulk param declares.
 * `accept` / `maxSize` ride along because the file widgets read them and a
 * promoted param always delivered them (the hand-mapper spread the raw param).
 *
 * The picker settings a reference-bearing field declares — `lookupFilters`,
 * `lookupColumns`, `lookupPageSize`, `descriptionField` and `allowCreate` — are carried under
 * their own names, the spellings `LookupField` reads and the ones app-shell's
 * `paramToField` hands the single-record dialog's picker
 * (objectstack-ai/objectstack#26951). No rename is needed: `BulkActionParam`'s
 * catch-all holds them and `bulkParamToField` spreads the rest onto the
 * widget's field. Dropping them let the selection bar's picker offer a record
 * the field's `lookupFilters` hides from the row menu's picker.
 * The field's own settings (`max`, `scale`, `currencyConfig`, …) ride the same
 * way, by the resolver's one list (`borrowedFieldSettings`): without `max` a
 * percent field's 13 is stored as 0.13 (objectstack#45510).
 * `idField` / `titleFormat` are still not carried: the resolver reads them off
 * undeclared snake keys only, and no bulk reader has asked for them.
 *
 * Collecting the values ONCE in the bulk dialog is the whole point, so the
 * runner must not be handed the param defs again (it would re-prompt per
 * record) — see `stripCollectedActionKeys` in `ObjectGrid`.
 */
function toBulkParam(resolved: ActionParamDef): BulkActionParam | null {
  // An inline param with neither `name` nor `field` resolves to `name: ''`: it
  // has no body key to collect a value under, so it is not offered.
  if (!resolved.name) return null;
  return {
    name: resolved.name,
    label: resolved.label,
    type: resolved.type,
    ...(resolved.required !== undefined && { required: resolved.required }),
    ...(resolved.helpText !== undefined && { help: resolved.helpText }),
    ...(resolved.defaultValue !== undefined && { default: resolved.defaultValue }),
    ...(resolved.options !== undefined && { options: resolved.options }),
    ...(resolved.placeholder !== undefined && { placeholder: resolved.placeholder }),
    ...(resolved.multiple !== undefined && { multiple: resolved.multiple }),
    ...(resolved.referenceTo !== undefined && { object: resolved.referenceTo }),
    ...(resolved.displayField !== undefined && { labelField: resolved.displayField }),
    ...(resolved.dependsOn !== undefined && { dependsOn: resolved.dependsOn }),
    ...(resolved.descriptionField !== undefined && { descriptionField: resolved.descriptionField }),
    ...(resolved.lookupColumns !== undefined && { lookupColumns: resolved.lookupColumns }),
    ...(resolved.lookupFilters !== undefined && { lookupFilters: resolved.lookupFilters }),
    ...(resolved.lookupPageSize !== undefined && { lookupPageSize: resolved.lookupPageSize }),
    ...(resolved.allowCreate !== undefined && { allowCreate: resolved.allowCreate }),
    ...(resolved.accept !== undefined && { accept: resolved.accept }),
    ...(resolved.maxSize !== undefined && { maxSize: resolved.maxSize }),
    ...borrowedFieldSettings(resolved),
    ...(resolved.visible !== undefined && { [PROMOTED_VISIBLE_KEY]: resolved.visible }),
    ...(resolved.visibleWhen !== undefined && { [PROMOTED_VISIBLE_WHEN_KEY]: resolved.visibleWhen }),
    ...(resolved.requiredWhen !== undefined && { [PROMOTED_REQUIRED_WHEN_KEY]: resolved.requiredWhen }),
    ...(resolved.unresolvedField !== undefined && { [UNRESOLVED_FIELD_KEY]: resolved.unresolvedField }),
  };
}

/**
 * Resolve a promoted def's params for its dialog, through the ONE resolver
 * (objectui#12105). Called by `ObjectGrid` when the user opens the def, after
 * it has asked the session for its object metadata — the single-record
 * dialog's order exactly (`useConsoleActionRuntime`'s param handler).
 *
 * Returned unchanged (by reference):
 *  - an authored def with no attached action — its `params` are already in the
 *    bulk vocabulary and are used as authored;
 *  - a def whose author wrote `params` itself (an `execution: 'aggregate'` def
 *    naming an action): authored keys win every collision, as they do in the
 *    fold below;
 *  - an action that declares no params.
 *
 * `ctx` is the resolver's own context, unchanged: the owning object
 * (`objectName`), every object known to the caller (`objects` — union the
 * grid's own schema with the session's via `withKnownObjects`, caller first),
 * and the label translators.
 */
export function resolvePromotedBulkParams(
  def: BulkActionDef,
  ctx: ResolveActionParamsContext,
): BulkActionDef {
  const source = def.actionDef;
  if (!source || Array.isArray(def.params)) return def;
  const declared = Array.isArray(source.params) ? source.params : [];
  const raw = declared.filter(
    (p): p is RawActionParam => !!p && typeof p === 'object',
  );
  if (raw.length === 0) return def;
  const params = resolveActionParams(raw, ctx)
    .map(toBulkParam)
    .filter((p): p is BulkActionParam => p !== null);
  return params.length > 0 ? { ...def, params } : def;
}

/** Resolves an action's display label through the app's i18n bundle. */
export type ActionLabelResolver = (actionName: string, fallback: string) => string;

/** Build the selection-bar def for an object action. */
function toBulkActionDef(action: NamedActionDef, localize?: ActionLabelResolver): BulkActionDef {
  const name = String(action.name);
  // No `params` here: the action's params are resolved when its dialog opens
  // (`resolvePromotedBulkParams`, objectui#12105) — see the module header.
  const variant = typeof action.variant === 'string' && BULK_VARIANTS.has(action.variant)
    ? (action.variant as BulkActionDef['variant'])
    : undefined;
  // `confirmText` only. The structured `confirm.message` fallback that used to
  // sit here is retired (objectui#4314): spec's action surface carries no
  // structured confirm, so the branch read a key `objectDef.actions` can never
  // deliver — and tolerating it kept a second confirm dialect alive (#0.1).
  const confirmText = typeof action.confirmText === 'string' ? action.confirmText : undefined;
  // A non-string `I18nLabel` (the `{ en, zh }` map form) is dropped rather than
  // forwarded: the bar renders `def.label` as a React child, so an object here
  // would take the page down. Falling through to `formatActionLabel(name)`
  // matches how the grid treats a non-string column label.
  const rawLabel = typeof action.label === 'string' ? action.label : undefined;
  const label = localize ? localize(name, rawLabel ?? name) : rawLabel;

  return {
    name,
    ...(label !== undefined && { label }),
    ...(typeof action.icon === 'string' && { icon: action.icon }),
    ...(variant && { variant }),
    // Not an `update`/`delete` mass mutation — the source action owns what it
    // does. `actionDef` below is what makes this run (see useBulkExecutor).
    operation: 'custom',
    ...(confirmText !== undefined && { confirmText }),
    ...(action.visible != null && { visible: action.visible as BulkActionDef['visible'] }),
    // [ADR-0066 D4 / objectui#3492] The capability gate travels with the action.
    // Dropping it here is what let a `requiredPermissions` action that the row
    // kebab hides reappear in the selection bar: the bar has no other route to
    // the declaration, since it renders defs, not `ActionDef`s.
    ...(Array.isArray(action.requiredPermissions) && {
      requiredPermissions: action.requiredPermissions as string[],
    }),
    batchSize: PROMOTED_BULK_BATCH_SIZE,
    actionDef: action,
  };
}

/**
 * Is this authored `bulkActionDefs` member a def the selection bar can render?
 *
 * "Usable" is defined by WHAT THE RENDERER READS, not by a fresh opinion about
 * what a def ought to carry: `BulkActionBar` uses `def.name` twice — as the
 * React `key` of the button it maps to, and as the argument to
 * `formatActionLabel` when the def declares no `label`. A member without a
 * non-empty string `name` therefore has no identity and no label, and
 * `formatActionLabel(undefined)` threw `TypeError: Cannot read properties of
 * undefined (reading 'replace')` DURING RENDER — taking the whole selection bar
 * down on the author's first multi-row selection (objectui#8730).
 *
 * Every other `BulkActionDef` key is optional at the read site (an absent
 * `operation` falls through to the button's default treatment, an absent
 * `visible` means ungated), so `name` is the whole predicate. It covers the
 * reported bare string and, by the same test, `null`, a number, `{}` and
 * `{ name: '' }`.
 *
 * ⛔ NOT a coercion. A bare `'approve'` is NOT lifted into `{ name: 'approve' }`
 * and resolved the way `bulkActions` is: that would make the two vocabularies
 * interchangeable, which is a product change to what a `bulkActionDefs` member
 * MEANS (objectui#3002 / objectui#3139 established them as two vocabularies
 * deliberately), not a crash fix. The member is skipped, and said out loud.
 */
export function isUsableBulkActionDef(member: unknown): member is BulkActionDef {
  if (!member || typeof member !== 'object') return false;
  const name = (member as { name?: unknown }).name;
  return typeof name === 'string' && name.length > 0;
}

/** Where the offending block lives, for the first line of the message. */
export interface BulkActionDefsAddress {
  /** The schema node's `type` — `object-grid`, or the `view:grid` alias. */
  blockType?: unknown;
  /** The object the grid queries, when it names one. */
  objectName?: unknown;
  /** The grid's authored label, when it has one — often the only human name. */
  label?: unknown;
}

function quote(value: unknown): string {
  return typeof value === 'string' ? `'${value}'` : String(value);
}

function describeAddress({ blockType, objectName, label }: BulkActionDefsAddress): string {
  const block = typeof blockType === 'string' && blockType.length > 0 ? blockType : 'object-grid';
  const parts: string[] = [];
  if (typeof objectName === 'string' && objectName.length > 0) parts.push(`objectName: '${objectName}'`);
  else parts.push('no objectName');
  if (typeof label === 'string' && label.length > 0) parts.push(`label: '${label}'`);
  return `${block} (${parts.join(', ')})`;
}

/**
 * Describe ONE skipped member: what it spells, and what to write instead.
 *
 * Each branch reports only what it checked. The string arm carries the extra
 * sentence because a bare action name is not nonsense — it is the OTHER key's
 * vocabulary, and naming that key is the whole fix for the author.
 */
function describeMember(member: unknown): string {
  if (member === null || member === undefined) {
    return `the entry is ${String(member)}, not a def object`;
  }
  if (typeof member !== 'object') {
    const rewrite = typeof member === 'string' && member.length > 0
      ? ` Write \`{ name: '${member}', operation: 'custom' }\` here, or add \`'selection'\` to the `
        + '`locations` of the action of that name, which puts it on the selection bar of every grid of its object.'
      : '';
    return `the entry is a ${typeof member} (${quote(member)}), not a def object — this key's `
      + `members are full \`BulkActionDef\` objects, used as authored.${rewrite}`;
  }
  const entry = member as Record<string, unknown>;
  const keys = Object.keys(entry);
  const seen = keys.length > 0
    ? `keys seen: ${keys.map((k) => `\`${k}\``).join(', ')}`
    : 'the entry is empty `{}`';
  if (!('name' in entry)) {
    return `${seen} — no \`name\` key, so the def has no identity.`;
  }
  const name = entry.name;
  if (typeof name !== 'string') {
    return `${seen} — \`name\` is a ${name === null ? 'null' : typeof name} (${quote(name)}), `
      + 'and only a non-empty string names an action.';
  }
  return `${seen} — \`name\` is an empty string, so the button would carry no key and no label.`;
}

/**
 * The message for a `bulkActionDefs` array carrying members the bar cannot
 * render, or `null` when every authored member is usable.
 *
 * Naming the ADDRESS is the whole point: which block, which object, which
 * index, what was seen, and what to write instead. A message that only said
 * something went wrong would leave the author exactly where the crash did.
 *
 * The channel is `ObjectGrid`'s existing one for "you declared it, the renderer
 * dropped it" — a `useEffect` keyed on the schema slice and one `console.warn`
 * prefixed `[ObjectUI] ObjectGrid <topic>:`, the same shape as the columns
 * diagnostic and the export-format warning, rather than a third differently
 * shaped one beside them.
 */
export function describeUnusableBulkActionDefs(
  members: unknown,
  address: BulkActionDefsAddress,
): string | null {
  if (!Array.isArray(members) || members.length === 0) return null;
  const skipped = members
    .map((member, index) => ({ index, member }))
    .filter(({ member }) => !isUsableBulkActionDef(member));
  if (skipped.length === 0) return null;

  const survivors = members.length - skipped.length;
  const subject = `${skipped.length} of ${members.length} authored bulk-action `
    + `def${members.length === 1 ? '' : 's'} cannot be rendered and `
    + `${skipped.length === 1 ? 'is' : 'are'} skipped`;
  const headline = survivors === 0
    ? `${subject}, so this selection bar offers NO bulk-action buttons`
    : `${subject} (${survivors} still render)`;
  const lines = skipped.map(({ index, member }) => `  • bulkActionDefs[${index}]: ${describeMember(member)}`);

  return `[ObjectUI] ObjectGrid bulkActionDefs: ${describeAddress(address)} — ${headline}.\n`
    + `${lines.join('\n')}\n`
    + '  A `bulkActionDefs` member must be an object with a non-empty string `name`: the selection '
    + 'bar uses it as the button\'s React key AND as the source of its label.';
}

/** The selection bar's order and buttons, from the object's `actionLayout.selection`. */
export interface SelectionBarActions {
  /** The object's actions placed at `selection`, in the bar's order. */
  readonly actions: readonly NamedActionDef[];
  /**
   * The arm's `pinned` names: the bar's buttons, in order. `undefined` when the
   * object sets no `selection` arm: the bar then draws the first three of its
   * order as buttons.
   */
  readonly pinned?: readonly string[];
}

/**
 * The object's actions placed at `selection` (objectstack#36496), in the
 * selection bar's order: the ones `actionLayout.selection.pinned` names, in
 * that order, then the ones its `more` names, in that order, then the rest in
 * their default order — `order` ascending (unset 0), then as served. The first
 * action of a name wins; an unnamed one is not drawn. A name the arm gives
 * that no action placed at `selection` carries draws nothing.
 */
export function selectionBarActions(
  objectActions: readonly NamedActionDef[] | null | undefined,
  layoutArm: unknown,
): SelectionBarActions {
  const seen = new Set<string>();
  const placed = (Array.isArray(objectActions) ? objectActions : []).filter((action) => {
    const name = typeof action?.name === 'string' ? action.name : '';
    if (!name || seen.has(name)) return false;
    if (!actionRendersAt(action as { locations?: readonly string[] }, 'selection')) return false;
    seen.add(name);
    return true;
  });
  const rankOf = (a: NamedActionDef) => (typeof a.order === 'number' ? a.order : 0);
  const byDefault = placed
    .map((action, i) => ({ action, i }))
    .sort((a, b) => rankOf(a.action) - rankOf(b.action) || a.i - b.i)
    .map(({ action }) => action);
  const arm = readActionLayoutArm(layoutArm);
  if (!arm) return { actions: byDefault };
  const named = [...arm.pinned, ...(arm.more ?? [])];
  const lead = named
    .filter((name, i) => named.indexOf(name) === i)
    .map((name) => byDefault.find((a) => a.name === name))
    .filter((a): a is NamedActionDef => !!a);
  return { actions: [...lead, ...byDefault.filter((a) => !lead.includes(a))], pinned: arm.pinned };
}

export function resolveBulkActions(opts: {
  /**
   * The object's actions placed at `selection`, in the bar's order
   * ({@link selectionBarActions}). Promoted ahead of `bulkActions`.
   */
  selectionActions?: readonly NamedActionDef[] | null;
  /**
   * An `object-grid` block's `bulkActions` names, already stripped of the canonical
   * `'delete'` entry (it routes to the grid's `onBulkDelete`, not the runner —
   * same carve-out the row fold makes for `'edit'` / `'delete'`).
   */
  bulkActions?: readonly string[] | null;
  /** Rich defs authored inline in the view/list JSON. */
  bulkActionDefs?: readonly BulkActionDef[] | null;
  /** Every action declared on the object (`objectDef.actions`). */
  objectActions?: readonly NamedActionDef[] | null;
  /**
   * Resolves a promoted def's label through the app's i18n bundle, so a bulk
   * action reads the same in the selection bar as its row entry does in the
   * kebab. Omit to use the authored label verbatim.
   */
  localizeLabel?: ActionLabelResolver;
}): {
  /**
   * Authored defs, then the object's selection actions in the bar's order,
   * then the promoted names in `bulkActions` order. Returned by
   * REFERENCE when nothing was promoted, so a view with no names to fold keeps
   * its identity across renders.
   */
  defs: readonly BulkActionDef[];
  /**
   * Names that matched no declared action. NOT drawn and NOT dispatched: they
   * exist for the development warning only.
   */
  undeclared: string[];
} {
  // [objectui#8730] THE GUARD SITE. This is the one place where the authored
  // `bulkActionDefs` array becomes the list the selection bar maps over, so the
  // React `key` and the label are read off the SAME validated def. A member the
  // bar cannot render is dropped here rather than refused, coerced, or defended
  // against again downstream — `BulkActionBar` keeps reading `def.name`
  // unconditionally, because by this line it can.
  //
  // Referential identity is preserved when nothing is dropped (`every` before
  // `filter`): the `defs` contract below promises the authored array BY
  // REFERENCE when nothing folds in, and an always-allocating filter would
  // break that for every clean view — see `resolveBulkActions.test.ts`'s
  // "returns the authored array by reference when nothing folds in".
  const authoredMembers = Array.isArray(opts.bulkActionDefs) ? opts.bulkActionDefs : [];
  const rawAuthored = authoredMembers.every(isUsableBulkActionDef)
    ? authoredMembers
    : authoredMembers.filter(isUsableBulkActionDef);
  const names = Array.isArray(opts.bulkActions) ? opts.bulkActions : [];
  const objectActions = Array.isArray(opts.objectActions) ? opts.objectActions : [];
  const selectionActions = Array.isArray(opts.selectionActions) ? opts.selectionActions : [];

  // [#3139] An authored def opting into the aggregate dispatch usually just
  // NAMES a declared object action (`{ name, operation: 'custom', execution:
  // 'aggregate' }`) instead of duplicating it inline. Resolve that name and
  // attach the action as `actionDef` — merged so authored keys win — because
  // `useBulkExecutor` dispatches nothing without one. Scoping the merge to an
  // EXPLICIT `execution: 'aggregate'` (with no inline `actionDef`) is what
  // keeps it safe: a plain authored `custom` def that happens to share a name
  // with an object action keeps its historical no-op/callout meaning. The
  // promoted `batchSize` is dropped — an aggregate run is one call by
  // contract, never chunked.
  const wantsAggregateResolve = (def: BulkActionDef | undefined | null): boolean =>
    !!def
    && def.execution === 'aggregate'
    && def.operation === 'custom'
    && !def.actionDef
    && typeof def.name === 'string'
    && def.name !== '';
  // Mapped only when at least one def qualifies, so the common case keeps the
  // authored array's referential identity (see the `defs` return doc).
  const authored = rawAuthored.some(wantsAggregateResolve)
    ? rawAuthored.map((def) => {
        if (!wantsAggregateResolve(def)) return def;
        const match = objectActions.find(a => a?.name === def.name);
        if (!match) return def;
        const { batchSize: _batchSize, ...promoted } = toBulkActionDef(match, opts.localizeLabel);
        return { ...promoted, ...def };
      })
    : rawAuthored;

  const claimed = new Set(
    authored.map(d => d?.name).filter((n): n is string => typeof n === 'string' && n !== ''),
  );

  const promoted: BulkActionDef[] = [];
  const undeclared: string[] = [];
  // [objectstack#36496] The object's own selection actions first, in the bar's
  // order. An authored def of the same name has claimed it and wins.
  for (const action of selectionActions) {
    const name = typeof action?.name === 'string' ? action.name : '';
    if (!name || claimed.has(name)) continue;
    claimed.add(name);
    promoted.push(toBulkActionDef(action, opts.localizeLabel));
  }
  for (const name of names) {
    if (typeof name !== 'string' || name === '') continue;
    // Already surfaced (an authored def of the same name, or an earlier pass
    // over a repeated entry) — drop the duplicate rather than render a twin.
    // Both outcomes claim the name, so a repeated undeclared name is reported
    // once.
    if (claimed.has(name)) continue;
    claimed.add(name);
    const match = objectActions.find(a => a?.name === name);
    if (match) {
      promoted.push(toBulkActionDef(match, opts.localizeLabel));
    } else {
      undeclared.push(name);
    }
  }

  return {
    defs: promoted.length > 0 ? [...authored, ...promoted] : authored,
    undeclared,
  };
}
