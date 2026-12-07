// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The `defineView` container expansion: a container of list (and, stored before
 * protocol 19, form) views into independent `<object>.<key>` ViewItems, with the
 * collision diagnostics and the served (lists-only) cut.
 *
 * Moved verbatim out of `./view.zod.ts` (#40029) so a browser consumer can read
 * it without linking zod: `./view.zod.ts` re-exports every name from here, so
 * `@objectstack/spec/ui` serves the SAME objects it always did, and
 * `@objectstack/spec/browser-safe` serves them too. This module is in the
 * `./browser-safe` graph, which `check:browser-reachable-entries` holds zod-free
 * across every chunk it reaches — ⛔ no `zod` import here, direct or through a
 * relative hop.
 */

// ───────────────────────────────────────────────────────────────────────────
// defineView container → ViewItem expansion (shared by every loader)
//
// `defineView({ list, form, listViews, formViews })` aggregates an object's
// views into one document. Each registration path that ingests such a
// container (the ObjectQL engine boot loop AND the metadata HMR plugin) must
// expand it into N independent ViewItems registered under `<object>.<viewKey>`,
// so each view is individually addressable and `getViewsByObject()` can rebuild
// the switcher. The original container is ALSO kept under the bare `<object>`
// key for backward-compatible reads. This logic lives in `@objectstack/spec`
// (depended on by both objectql and metadata) so the two loaders cannot drift.

/** A ViewItem materialised from an aggregated container (always `package`). */
export interface ExpandedViewItem {
  name: string;
  object: string;
  viewKind: 'list' | 'form';
  label?: unknown;
  config: any;
  isDefault?: boolean;
  order: number;
  scope: 'package';
  /** Non-blocking expansion diagnostics (MetadataValidationResult wire shape).
   *  Present only when the item's name had to be rewritten to avoid a
   *  collision — loaders surface `warnings` in their boot/HMR logs and
   *  Studio can badge the view. */
  _diagnostics?: { valid: boolean; warnings: Array<{ path: string; message: string }> };
}

/** True when a raw view artifact still uses the aggregated container shape
 *  (and is not already an independent ViewItem, which carries `viewKind`). */
export function isAggregatedViewContainer(item: any): boolean {
  if (!item || typeof item !== 'object') return false;
  if (item.viewKind) return false; // already an independent ViewItem
  return Boolean(item.list || item.form || item.listViews || item.formViews);
}

/** The whole body of a list view, serialised with its keys sorted at every
 *  depth, so a `listViews` entry that restates the container's default `list`
 *  key for key (the "default == listViews.all" authoring pattern) is found
 *  whatever order its keys were written in. A restatement is the WHOLE body:
 *  two lists that differ in anything (a filter, a sort, a kanban setting) are
 *  two views, never one. The view's own `name` is its identity, not its body,
 *  and is left out. `undefined` when the body cannot be serialised; such a body
 *  restates nothing. */
function listViewBody(v: any): string | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const body = { ...v };
  delete body.name;
  try {
    return JSON.stringify(body, (_key, value) =>
      value && typeof value === 'object' && !Array.isArray(value)
        ? Object.fromEntries(Object.keys(value).sort().map((k) => [k, value[k]]))
        : value,
    );
  } catch {
    return undefined;
  }
}

/** Allocate a collision-free `<object>.<key>` name within one expansion. */
function uniqueViewName(base: string, used: Set<string>): string {
  let name = base;
  let i = 2;
  while (used.has(name)) name = `${base}_${i++}`;
  used.add(name);
  return name;
}

/** Stamp a rename warning on an expanded item whose `<object>.<key>` name was
 *  already taken (e.g. `formViews.default` vs the implicit default `list`).
 *  The rename itself is kept for backward compatibility — this makes it LOUD:
 *  loaders log the warning and Studio can render it, so authors discover that
 *  references to the requested name (form action `target`s, navigation
 *  `viewName`s) resolve to a DIFFERENT view. */
function stampRenameWarning(item: ExpandedViewItem, requestedName: string): void {
  if (item.name === requestedName) return;
  item._diagnostics = {
    valid: true,
    warnings: [{
      path: 'name',
      message:
        `View key collision: '${requestedName}' is already registered by another view in this `
        + `defineView container (list and form views share one '<object>.<key>' namespace, and the `
        + `default 'list' implicitly claims '<object>.default'). This ${item.viewKind} view was `
        + `renamed to '${item.name}'. References targeting '${requestedName}' — form action `
        + `targets, navigation viewNames — will resolve to the OTHER view. Rename the view key `
        + `to something unique to remove this warning.`,
    }],
  };
}

function cloneViewConfig(v: any): any {
  try {
    return structuredClone(v);
  } catch {
    return JSON.parse(JSON.stringify(v));
  }
}

/**
 * A view-key collision detected while expanding one `defineView` container.
 *
 * The list views of a container share a single `<object>.<key>` namespace
 * during expansion (see {@link expandViewContainer}), and the default `list`
 * implicitly claims `<object>.default`. A view holds lists only since
 * protocol 19 (ADR-0159 D7): a form is a `form` item under `forms:`, keyed by
 * its own `name`, and takes no part in this namespace. Only a container stored
 * before protocol 19 still carries form members; the form family is expanded
 * after the list family, so such a member never takes a list's name, and a
 * `view` read serves none of them ({@link expandServedViewContainer}).
 * When a later view competes for a name
 * already taken, it is renamed (`<object>.<key>` → `<object>.<key>_2`) to keep
 * the runtime registry key unique. That rename is a silent footgun: references
 * to the requested name (form action `target`s, navigation `viewName`s) resolve
 * to the OTHER view. The build-time view-ref lint turns each collision into a
 * hard error so the author fixes the key instead of shipping a broken reference.
 */
export interface ViewKeyCollision {
  /** The `<object>.<key>` name that was already registered by an earlier view. */
  requested: string;
  /** The disambiguated name the colliding view was renamed to (e.g. `…_2`). */
  renamedTo: string;
  /** Which family the renamed (losing) view belongs to. */
  viewKind: 'list' | 'form';
  /** The raw author-supplied key that collided. */
  key: string;
}

/** Result of {@link expandViewContainerWithDiagnostics}. */
export interface ExpandViewResult {
  items: ExpandedViewItem[];
  collisions: ViewKeyCollision[];
}

/**
 * Expand an aggregated view container into independent ViewItems, ALSO reporting
 * every name collision that forced a rename.
 *
 * List family: `listViews` entries first (keys taken from the author), then the
 * default `list`. A `listViews` entry whose whole body restates `list` key for
 * key (its own `name` aside) collapses with it into that one named item; a named
 * list that differs from `list` in anything else is its own view, and `list` is
 * then served as its own item.
 * The item carrying the declared default list is flagged `isDefault`; with no
 * `list`, the first named list is.
 *
 * Form family, present only in a container stored before protocol 19 (a view
 * holds lists only since; `ViewSchema` refuses both members): `formViews`
 * entries, then the default `form`. Protocol 18's `ViewSchema` made
 * `form` the container's default form and `formViews` additional named forms, so
 * `form` is always expanded as its own item (`<object>.form`) and is the only
 * form item flagged `isDefault` — a named form never stands in for it, even one
 * whose body equals it. A container with no `form` declares no default form:
 * none of its named forms is flagged. No `view` read serves a form item
 * ({@link expandServedViewContainer}).
 *
 * Collisions are captured at the exact points the shared `used` set forces a
 * rename, so the diagnostic can never drift from the expansion it describes.
 */
export function expandViewContainerWithDiagnostics(object: string, container: any): ExpandViewResult {
  const out: ExpandedViewItem[] = [];
  const collisions: ViewKeyCollision[] = [];
  const used = new Set<string>();
  let order = 0;

  // ---- list family ----
  const listBodyToName = new Map<string, string>();
  const listViews =
    container.listViews && typeof container.listViews === 'object' ? container.listViews : {};
  for (const [k, v] of Object.entries<any>(listViews)) {
    if (!v || typeof v !== 'object') continue;
    const requested = `${object}.${k}`;
    const name = uniqueViewName(requested, used);
    if (name !== requested) collisions.push({ requested, renamedTo: name, viewKind: 'list', key: k });
    const body = listViewBody(v);
    if (body !== undefined) listBodyToName.set(body, name);
    const item: ExpandedViewItem = { name, object, viewKind: 'list', label: v.label, config: cloneViewConfig(v), order: order++, scope: 'package' };
    stampRenameWarning(item, requested);
    out.push(item);
  }
  const defaultList = container.list;
  let defaultListName: string | undefined;
  if (defaultList && typeof defaultList === 'object') {
    const body = listViewBody(defaultList);
    const dup = body === undefined ? undefined : listBodyToName.get(body);
    if (dup) {
      defaultListName = dup; // already represented by a named listViews entry
    } else {
      const key = typeof defaultList.name === 'string' && defaultList.name ? defaultList.name : 'default';
      const requested = `${object}.${key}`;
      const name = uniqueViewName(requested, used);
      if (name !== requested) collisions.push({ requested, renamedTo: name, viewKind: 'list', key });
      const item: ExpandedViewItem = { name, object, viewKind: 'list', label: defaultList.label, config: cloneViewConfig(defaultList), order: order++, scope: 'package' };
      stampRenameWarning(item, requested);
      out.push(item);
      defaultListName = name;
    }
  }
  if (!defaultListName && out.length) defaultListName = out[0].name;
  for (const item of out) {
    if (item.viewKind === 'list' && item.name === defaultListName) item.isDefault = true;
  }

  // ---- form family ----
  // `form` is the default form and `formViews` are additional named forms
  // (`ViewSchema`): every named form is served by its own name and is never the
  // default; `form` is always served as its own item and is the one default.
  // Nothing here compares a named form with `form`, and nothing promotes a named
  // form when `form` is absent — a container with no `form` declares no default.
  const formViews =
    container.formViews && typeof container.formViews === 'object' ? container.formViews : {};
  for (const [k, v] of Object.entries<any>(formViews)) {
    if (!v || typeof v !== 'object') continue;
    const requested = `${object}.${k}`;
    const name = uniqueViewName(requested, used);
    if (name !== requested) collisions.push({ requested, renamedTo: name, viewKind: 'form', key: k });
    const item: ExpandedViewItem = { name, object, viewKind: 'form', label: v.label, config: cloneViewConfig(v), order: order++, scope: 'package' };
    stampRenameWarning(item, requested);
    out.push(item);
  }
  const defaultForm = container.form;
  if (defaultForm && typeof defaultForm === 'object') {
    const key = typeof defaultForm.name === 'string' && defaultForm.name ? defaultForm.name : 'form';
    const requested = `${object}.${key}`;
    const name = uniqueViewName(requested, used);
    if (name !== requested) collisions.push({ requested, renamedTo: name, viewKind: 'form', key });
    const item: ExpandedViewItem = { name, object, viewKind: 'form', label: defaultForm.label, config: cloneViewConfig(defaultForm), order: order++, scope: 'package' };
    stampRenameWarning(item, requested);
    item.isDefault = true;
    out.push(item);
  }

  return { items: out, collisions };
}

/**
 * Expand an aggregated view container into independent ViewItems.
 *
 * Thin wrapper over {@link expandViewContainerWithDiagnostics} that discards the
 * collision diagnostics — the shape every runtime loader consumes. Behaviour is
 * unchanged: colliding names are still renamed so the registry key stays unique.
 *
 * [ADR-0159 D7] This is the RAW expansion: a stored old-shape container still
 * expands its `form` and `formViews` members here, because the readers that
 * must still see a stored old-shape form read through it: the stored-row
 * holdings the replacement check and the stored-form ceremony read
 * (ADR-0159 D6 rule 11, D7), and the projection the kept withdrawal reader
 * reads (rule 10). What a `view` read SERVES is lists only:
 * {@link expandServedViewContainer}.
 */
export function expandViewContainer(object: string, container: any): ExpandedViewItem[] {
  return expandViewContainerWithDiagnostics(object, container).items;
}

/** A served view item: a list (ADR-0159 D7). */
export type ServedViewItem = ExpandedViewItem & { viewKind: 'list' };

/**
 * Whether an expanded or stored view body is one a `view` read serves
 * (ADR-0159 D7): everything except a `viewKind: 'form'` item. A list passes,
 * and so does a stored old-shape container, which carries no `viewKind` and is
 * served by name as stored.
 */
export function isServedViewItem(item: unknown): boolean {
  return !!item && typeof item === 'object' && (item as { viewKind?: unknown }).viewKind !== 'form';
}

/**
 * [ADR-0159 D7] The ViewItems a `view` read serves from an aggregated
 * container: {@link expandViewContainer}, lists only. A view serves lists only
 * since @objectstack/spec 19, so the form members of a stored old-shape
 * container (`form`, `formViews`) are not served: they are dropped here, never
 * refused, and the stored row is not rewritten. The form family is expanded
 * after the list family, so dropping it renames no list.
 */
export function expandServedViewContainer(object: string, container: any): ServedViewItem[] {
  return expandViewContainer(object, container).filter(
    (item): item is ServedViewItem => item.viewKind === 'list',
  );
}
