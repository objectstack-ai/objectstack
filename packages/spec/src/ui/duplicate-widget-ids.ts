// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The ONE predicate behind "a dashboard declares each widget id once".
 *
 * `DashboardWidgetSchema.id` is documented as the unique widget identifier,
 * and every reader that names a widget names it by that id: a global filter's
 * `targetWidgets`, the translation catalog (`dashboards.NAME.widgets.ID.title`
 * and its siblings, `system/i18n-resolver.ts`), the packaged-part lookup that
 * pairs a customised widget with the one it overrides, the dashboard grid's
 * item key and the designer's selection. Two widgets under one id are two
 * widgets behind one name: each of those readers finds one of them, or both,
 * and nothing tells the author which.
 *
 * Read by `DashboardSchema`'s `widgets` refinement (`dashboard.zod.ts`), so
 * every door that parses a dashboard strictly refuses the pair: `defineStack`,
 * `os validate`, `os build` and the dashboard save and publish door. A body
 * already installed or built is loaded past it with one finding per hit: the
 * rule is one of `AT_REST_TOLERATED_RULES`, under
 * {@link DASHBOARD_WIDGET_DUPLICATE_ID_RULE_ID} (ruling record 7859140568).
 *
 * Scope: ONE dashboard's own `widgets` array. Widgets carry no nested widget
 * list, so the array is the whole id space of a dashboard; two dashboards may
 * reuse an id.
 */

/**
 * The rule's id in `AT_REST_TOLERATED_RULES`: the id of its D3 semantic
 * migration entry (`ui-dashboard-widget-duplicate-id-refused`), so a finding,
 * the upgrade guide and the stored preview share one name. Declared here, not
 * in the at-rest module, so it stays off the public export list; the at-rest
 * module imports it.
 */
export const DASHBOARD_WIDGET_DUPLICATE_ID_RULE_ID = 'ui-dashboard-widget-duplicate-id-refused' as const;

/** One widget id that a dashboard's `widgets` array declares more than once. */
export interface DuplicateWidgetId {
  /** The repeated id. */
  readonly id: string;
  /** Every index of `widgets` that declares it, ascending. */
  readonly indexes: readonly number[];
  /** The refusal's message, naming the id, every index and the fix. */
  readonly message: string;
}

/** `widgets[0] and widgets[1]`, `widgets[0], widgets[2] and widgets[5]`. */
function joinIndexes(indexes: readonly number[]): string {
  const sites = indexes.map((i) => `widgets[${i}]`);
  if (sites.length <= 1) return sites.join('');
  return `${sites.slice(0, -1).join(', ')} and ${sites[sites.length - 1]}`;
}

/**
 * Every widget id that `widgets` declares more than once, in the order each id
 * first appears. An empty list means nothing to refuse. A non-array, a
 * non-object entry and an entry whose `id` is not a non-empty string are left
 * to the schema's own issues.
 */
export function duplicateWidgetIds(widgets: unknown): DuplicateWidgetId[] {
  if (!Array.isArray(widgets)) return [];
  const indexesById = new Map<string, number[]>();
  widgets.forEach((widget, index) => {
    if (widget === null || typeof widget !== 'object') return;
    const { id } = widget as { id?: unknown };
    if (typeof id !== 'string' || id.length === 0) return;
    const list = indexesById.get(id);
    if (list) list.push(index);
    else indexesById.set(id, [index]);
  });
  const out: DuplicateWidgetId[] = [];
  for (const [id, indexes] of indexesById) {
    if (indexes.length < 2) continue;
    out.push({
      id,
      indexes,
      message:
        `This dashboard declares the widget id '${id}' `
        + `${indexes.length === 2 ? 'twice' : `${indexes.length} times`} in widgets: ${joinIndexes(indexes)}. `
        + 'A widget\'s id is the name everything else refers to it by: a global filter\'s `targetWidgets`, the '
        + 'translation keys of its title and description, and the designer\'s selection. Under one id those '
        + 'references cannot tell the widgets apart. Give all but one of them an id of their own (and update every '
        + '`targetWidgets` entry and translation key that means a renamed one), or delete the copy.',
    });
  }
  return out;
}
