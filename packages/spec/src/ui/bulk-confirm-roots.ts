// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The names a bulk action's `confirmText` holes may use; the slot itself is
 * declared in `./bulk-action.zod.ts`.
 *
 * Zod-free, so a grid fills the sentence without the schema graph
 * (`@objectstack/spec/browser-safe`, #40029).
 */

/**
 * [#24798, ADR-0032 Decisions 2–3] The root a bulk `confirmText` hole names
 * for the affected-record count — the number of selected records the run will
 * cover (the dialog's own `rows.length`, after the def's `visible` narrowed
 * the selection). The platform's default confirm sentence already says it;
 * this is the spelling an authored sentence uses: `{{ count }}`.
 */
export const BULK_CONFIRM_COUNT_ROOT = 'count';

/**
 * [#48142] The root a bulk `confirmText` hole names for the total of one field
 * over the records the run covers, the rows `count` counts:
 * `{{ sum.<field> }}`, where `<field>` is a numeric field of the view's object
 * (`{{ sum.total }}`). The grid prints the total formatted, per currency or
 * per unit where each record names its own.
 */
export const BULK_CONFIRM_SUM_ROOT = 'sum';

/**
 * The roots a bulk action's `confirmText` holes may name — its CLOSED scope:
 * {@link BULK_CONFIRM_COUNT_ROOT}, then each of the def's params by `name`, in
 * declaration order, then {@link BULK_CONFIRM_SUM_ROOT}. A hole over any other root renders a blank fragment, so
 * the doors (`objectstack validate`, `objectstack compile`, the publish gate)
 * name it through the one template-slot judge
 * (`automation/flow-text-slot-template.ts`, `closedScopeTemplateRefusal`).
 *
 * The roots are BARE — `{{ tier }}`, never `{{ params.tier }}` — because that
 * is how the flow text slots' scope spells its roots (a flow variable is
 * `{{ v }}`, a node output `{{ lookup.result }}`, with no namespace in front),
 * and how the shipped confirm sentences already spell them. `count` comes
 * first and wins: a param named `count` is reachable only through the dialog
 * field, never through a hole. `sum` is the other way round: a def may already
 * have a param of that name, so the param keeps the root, and the field totals
 * are not available on that def.
 */
export function bulkConfirmTemplateRoots(def: { readonly params?: unknown }): string[] {
  const roots = [BULK_CONFIRM_COUNT_ROOT];
  if (Array.isArray(def.params)) {
    for (const param of def.params) {
      const name = (param as { name?: unknown } | null)?.name;
      if (typeof name === 'string' && name.length > 0 && !roots.includes(name)) roots.push(name);
    }
  }
  if (!roots.includes(BULK_CONFIRM_SUM_ROOT)) roots.push(BULK_CONFIRM_SUM_ROOT);
  return roots;
}
