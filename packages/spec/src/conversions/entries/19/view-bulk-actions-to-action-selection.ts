// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// The `view-bulk-actions-to-action-selection` conversion (`toMajor: 19`;
// objectstack#36496, step 2 of the maintainer's rulings on #36495). A LEAF: it
// imports neither `registry.ts` nor another conversion's module. `registry.ts`
// imports `viewBulkActionsToActionSelection` and lists it in
// `MAJOR_19_CONVERSIONS`.

import type { ConversionApplication, ConversionContext, MetadataConversion } from '../../types.js';
import { mapCollection, mapPageComponents, mapViewPayloads } from '../../walk.js';
import { type Dict, isDict } from '../shared.js';

/**
 * A selection's actions are declared on the action (protocol 19).
 *
 * Until 19 a list view's `bulkActions` named the actions its selection bar
 * offered once two or more rows were selected. Those actions are the object's,
 * so protocol 19 declares them where every other placement is declared: an
 * action placed at `selection` is drawn on the selection bar of every grid of
 * its object, and the object's `actionLayout.selection` orders the bar. A
 * view's own `bulkActionDefs` stay on the view.
 *
 * ## The rewrite
 *
 * For each list payload that carries `bulkActions` — a `views[]` container's
 * `list` / `listViews.*`, a ViewItem record's `config`, a flattened overlay,
 * an object's own `listViews.*`, and a page `list-view` block's `properties`:
 *
 * - every action the list names gains `'selection'` at the end of its
 *   `locations` (an action with no `locations`, or headless `[]`, gets
 *   `['selection']`: it was drawn on the bar and nowhere else, and still is);
 * - `delete` in the list is the grid's built-in bulk Delete, which no
 *   location carries. A view keeps the Delete it had: with no
 *   `bulkActionDefs` the grid draws the built-in one; beside authored defs
 *   (which switch the built-in one off) the view's defs gain
 *   `{ name: 'delete', operation: 'delete' }`, unless one of them already
 *   runs `operation: 'delete'`;
 * - the key is deleted.
 *
 * The bar's order was the list's. Where the object's lists, merged in walk
 * order, already read in the bar's default order (`order` ascending, unset 0,
 * then the object's own actions before the stack's actions bound to it, each
 * in declaration order), nothing more is written. Where they do not, the
 * object gains `actionLayout.selection`: the first three names pinned, the
 * rest in `more` — the first three were the bar's buttons, the rest its 「More」.
 *
 * Every view of the object then draws the same actions, which is the change
 * itself: a view that listed none now draws the ones another view listed.
 * A view's own `bulkActionDefs` lead the bar while the object sets no
 * `actionLayout.selection`; where this conversion writes the arm, only its
 * `pinned` names are buttons, so the view's defs move from the bar's buttons
 * to the head of its 「More」.
 *
 * ## Left as stored, with a TODO (ADR-0087 D3)
 *
 * The move needs the view, the actions it names and, for the order, the
 * object, in one stack. A stored `view` row arrives alone (no actions), so at
 * rest every list is a TODO; built artifacts and sources carry the whole stack
 * and convert. Every view of an object is left as stored when any of them:
 *
 * - names an action the stack does not declare on the view's object (another
 *   package's action, a misspelling), or its object cannot be told;
 * - lists the same actions in an order another list of the object contradicts;
 * - needs `actionLayout.selection` on an object the stack does not declare, or
 *   on one that already has a different `selection` arm.
 *
 * An object whose `selection` arm already draws the lists' order needs
 * nothing more: its lists move and the arm is left as declared. It draws it
 * when every name the lists merge to is named by the arm, the arm's order
 * (`pinned`, then `more`) restricted to those names is theirs, and each name
 * sits on the side of the split it would get here (the first three pinned,
 * the rest in `more`). An arm the source half wrote from more lists than a
 * stored row carries is such an arm, so the stored half rewrites a
 * Studio-saved row against it. For a list not in the default order, any other
 * arm is the author's arrangement: it is never overwritten, nor read as
 * agreeing. (A list already in the default order moves before any arm is
 * read.)
 *
 * A list left as stored is refused by the protocol-19 schema until it is
 * moved by hand.
 *
 * ## Where it replays
 *
 * Retired from the load path, as the other protocol-19 entries are: an author
 * writing `bulkActions` meets the tombstone's prescription at parse. Built
 * artifacts and `os migrate meta --from 18` replay it. Idempotent by
 * construction: it acts only on a `bulkActions` key, which it deletes.
 */

/** Where one action of the stack sits. */
interface ActionSite {
  readonly action: Dict;
  /** `actions[i]` or `objects[j].actions[i]`. */
  readonly path: string;
}

/** One list payload that carries `bulkActions`. */
interface ListSite {
  readonly path: string;
  readonly object: string | undefined;
  readonly value: unknown;
  /** The payload's own `bulkActionDefs`, as stored. */
  readonly defs: unknown;
}

/** `delete` in a list is the grid's built-in bulk Delete, never an action name. */
function isBuiltinDelete(name: string): boolean {
  return name.toLowerCase() === 'delete';
}

/** The action names a list carries: strings, deduplicated, the built-in `delete` left out. */
function listedActionNames(value: unknown[]): string[] {
  return [...new Set(value.filter((n): n is string => typeof n === 'string' && n.length > 0 && !isBuiltinDelete(n)))];
}

/**
 * Whether the list's view GAINS the built-in bulk Delete in protocol 19. In
 * 18 a non-empty list drew Delete only when it named `delete`; in 19 a view
 * with no authored `bulkActionDefs` draws the built-in Delete wherever the
 * object allows one. So a non-empty list that did not name `delete`, on a view
 * with no defs, gains it (ruled: accepted and declared, 7268555255).
 */
function gainsBuiltinDelete(list: ListSite): boolean {
  if (!Array.isArray(list.value) || list.value.length === 0) return false;
  if (list.value.some((n) => typeof n === 'string' && isBuiltinDelete(n))) return false;
  return !(Array.isArray(list.defs) && list.defs.length > 0);
}

/** The view's name for a notice: its own `name`, else the `listViews` key, else its path. */
function viewLabel(list: ListSite, payload: Dict): string {
  const own = stringOf(payload.name);
  if (own) return own;
  const key = /\.listViews\.([^.]+)$/.exec(list.path);
  return key ? key[1]! : list.path;
}

/**
 * Whether the list's view keeps its bulk Delete only through a written def.
 * In protocol 18 a grid given a list drew Delete exactly when the list named
 * `delete`; in protocol 19 the grid draws its built-in Delete only on a view
 * with no `bulkActionDefs`. So a list that named `delete` beside authored defs
 * keeps it through a `{ operation: 'delete' }` def, unless one is there.
 */
function needsDeleteDef(list: ListSite): boolean {
  if (!Array.isArray(list.value) || !list.value.some((n) => typeof n === 'string' && isBuiltinDelete(n))) return false;
  if (!Array.isArray(list.defs) || list.defs.length === 0) return false;
  return !list.defs.some((d) => isDict(d) && d.operation === 'delete');
}

const OBJECT_SELECTION_ACTIONS_LIMIT = 3;

/**
 * The protocol-19 rule for the grid's built-in bulk Delete, said on every TODO
 * and on the tombstone: it follows the object's delete permission on every
 * view with no authored `bulkActionDefs` (maintainer ruling 7268555255 on
 * objectstack#36496, option 1: accept and declare).
 */
const BUILTIN_BULK_DELETE_RULE =
  'In protocol 19 a grid draws its built-in bulk Delete wherever the object allows a delete, on every view '
  + 'with no `bulkActionDefs`; a view with authored defs draws Delete only through a '
  + '`{ name: \'delete\', operation: \'delete\' }` def. A list that named actions but not `delete` used to '
  + 'hide the built-in Delete on its view; it no longer does.';

/** The def that keeps a view's bulk Delete where authored defs switch the built-in one off. */
const BUILTIN_DELETE_DEF = Object.freeze({ name: 'delete', operation: 'delete' });

function stringOf(v: unknown): string | undefined {
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

/** The object a list payload lists: its `data` binding, else its own `object`, else its container's. */
function payloadObject(payload: Dict, container?: Dict): string | undefined {
  const data = payload.data;
  if (isDict(data) && data.provider === 'object') {
    const bound = stringOf(data.object);
    if (bound) return bound;
  }
  return stringOf(payload.object) ?? (container ? stringOf(container.object) ?? stringOf(container.name) : undefined);
}

/** Every action of the stack, per object, in the bar's default declaration order. */
function actionsByObject(stack: Dict): Map<string, ActionSite[]> {
  const out = new Map<string, ActionSite[]>();
  const add = (object: string, site: ActionSite) => {
    const list = out.get(object) ?? [];
    list.push(site);
    out.set(object, list);
  };
  const objects = Array.isArray(stack.objects) ? stack.objects : [];
  objects.forEach((obj, oi) => {
    if (!isDict(obj)) return;
    const object = stringOf(obj.name);
    if (!object || !Array.isArray(obj.actions)) return;
    obj.actions.forEach((action, ai) => {
      if (isDict(action)) add(object, { action, path: `objects[${oi}].actions[${ai}]` });
    });
  });
  const actions = Array.isArray(stack.actions) ? stack.actions : [];
  actions.forEach((action, ai) => {
    if (!isDict(action)) return;
    const object = stringOf(action.objectName);
    if (object) add(object, { action, path: `actions[${ai}]` });
  });
  return out;
}

/** Every list payload that carries `bulkActions`, read only. */
function collectLists(stack: Dict): ListSite[] {
  const sites: ListSite[] = [];
  const views = Array.isArray(stack.views) ? stack.views : [];
  mapViewPayloads(stack, (payload, kind, path) => {
    if (kind !== 'list' || !Object.prototype.hasOwnProperty.call(payload, 'bulkActions')) return payload;
    const index = /^views\[(\d+)\]/.exec(path);
    const container = index ? views[Number(index[1])] : undefined;
    sites.push({ path, object: payloadObject(payload, isDict(container) ? container : undefined), value: payload.bulkActions, defs: payload.bulkActionDefs });
    return payload;
  });
  mapCollection(stack, 'objects', (obj, path) => {
    if (!isDict(obj.listViews)) return obj;
    for (const [name, entry] of Object.entries(obj.listViews)) {
      if (isDict(entry) && Object.prototype.hasOwnProperty.call(entry, 'bulkActions')) {
        sites.push({ path: `${path}.listViews.${name}`, object: stringOf(obj.name), value: entry.bulkActions, defs: entry.bulkActionDefs });
      }
    }
    return obj;
  });
  mapPageComponents(stack, (component, path) => {
    const props = component.properties;
    if (component.type === 'list-view' && isDict(props) && Object.prototype.hasOwnProperty.call(props, 'bulkActions')) {
      sites.push({ path: `${path}.properties`, object: payloadObject(props), value: props.bulkActions, defs: props.bulkActionDefs });
    }
    return component;
  });
  return sites;
}

/** What the conversion does with one object's lists. */
interface ObjectPlan {
  readonly lists: ListSite[];
  /** The names, merged in walk order. */
  names: string[];
  /** Why every list of the object stays as stored, or `undefined`. */
  todo?: string;
  /** The arm to write, or `undefined`. */
  arm?: { pinned: string[]; more?: string[] };
  /** `objects[j]`, when the stack declares the object. */
  objectPath?: string;
}

function rank(action: Dict): number {
  return typeof action.order === 'number' ? action.order : 0;
}

function planObject(
  object: string | undefined,
  lists: ListSite[],
  sites: readonly ActionSite[],
  stack: Dict,
): ObjectPlan {
  const plan: ObjectPlan = { lists, names: [] };
  if (!object) {
    plan.todo = 'The object this list view lists cannot be told (no `data: { provider: \'object\', object }` '
      + 'and no `object` on the view), so the actions it names cannot be found. Left as stored; add '
      + '`\'selection\'` to the `locations` of each action it names, on its object, and delete the key.';
    return plan;
  }
  const declared = new Map<string, ActionSite>();
  for (const site of sites) {
    const name = stringOf(site.action.name);
    if (name && !declared.has(name)) declared.set(name, site);
  }
  for (const list of lists) {
    if (!Array.isArray(list.value)) {
      plan.todo = `A \`bulkActions\` of object \`${object}\` is not a list of action names, so there is nothing to `
        + 'move. Left as stored; delete the key, and add `\'selection\'` to the `locations` of each action the '
        + 'selection bar should draw.';
      return plan;
    }
    // `delete` is the grid's built-in bulk Delete, not an action: no location
    // carries it. A list that names it keeps its view's Delete — through the
    // grid's built-in one where the view has no `bulkActionDefs`, else
    // through a written `{ operation: 'delete' }` def (`needsDeleteDef`).
    const names = listedActionNames(list.value);
    const missing = names.filter((n) => !declared.has(n));
    if (missing.length > 0) {
      plan.todo = `A list view of object \`${object}\` names ${missing.map((n) => `\`${n}\``).join(', ')} in `
        + '`bulkActions`, which this metadata does not declare as an action of that object (it may be another '
        + 'package\'s action, a stored view read alone, or a misspelling). Left as stored; add `\'selection\'` to '
        + 'the `locations` of each action it names, on its object, and delete the key.';
      return plan;
    }
    for (const name of names) if (!plan.names.includes(name)) plan.names.push(name);
  }
  // One order for the bar: each list must read in the merged order.
  for (const list of lists) {
    const names = listedActionNames(list.value as unknown[]);
    const merged = plan.names.filter((n) => names.includes(n));
    if (merged.join('\u0000') !== names.join('\u0000')) {
      plan.todo = `The list views of object \`${object}\` order their \`bulkActions\` differently, and one selection `
        + 'bar draws one order for every view. Left as stored; add `\'selection\'` to the `locations` of each '
        + 'action they name, write the order you choose as the object\'s `actionLayout.selection`, and delete '
        + 'the key on each view.';
      return plan;
    }
  }
  const byDefault = sites
    .map((site, i) => ({ site, i }))
    .sort((a, b) => rank(a.site.action) - rank(b.site.action) || a.i - b.i)
    .map(({ site }) => stringOf(site.action.name))
    .filter((n): n is string => !!n && plan.names.includes(n))
    .filter((n, i, all) => all.indexOf(n) === i);
  if (byDefault.join('\u0000') === plan.names.join('\u0000')) return plan;

  const pinned = plan.names.slice(0, OBJECT_SELECTION_ACTIONS_LIMIT);
  const more = plan.names.slice(OBJECT_SELECTION_ACTIONS_LIMIT);
  const arm = more.length > 0 ? { pinned, more } : { pinned };
  const objects = Array.isArray(stack.objects) ? stack.objects : [];
  const oi = objects.findIndex((o) => isDict(o) && o.name === object);
  const target = oi >= 0 ? (objects[oi] as Dict) : undefined;
  const layout = target?.actionLayout;
  const declaredArm = isDict(layout) ? layout.selection : undefined;
  // The declared arm already draws this order (the source half wrote it, from
  // these lists or from more of the object's lists): there is nothing to write.
  if (target && declaredArm !== undefined && armKeepsOrder(declaredArm, plan.names)) return plan;
  if (!target || declaredArm !== undefined) {
    plan.todo = `The selection bar of object \`${object}\` drew its actions in the order its list views name `
      + `them (${plan.names.map((n) => `\`${n}\``).join(', ')}), which is not their default order. Keeping it needs `
      + 'the object\'s `actionLayout.selection` to name them in that order with the first three pinned and the rest '
      + `in \`more\` (as ${JSON.stringify(arm)} does), which `
      + `${target ? `the arm it declares, ${JSON.stringify(declaredArm)}, is not` : 'this metadata does not declare the object to carry'}. `
      + 'Left as stored; add `\'selection\'` to the `locations` of each action they name, write the order you '
      + 'keep as the object\'s `actionLayout.selection`, and delete the key on each view.';
    return plan;
  }
  plan.arm = arm;
  plan.objectPath = `objects[${oi}]`;
  return plan;
}

/** The string entries of a declared arm part, or `undefined` when it is not an array of strings. */
function armPart(part: unknown): string[] | undefined {
  if (part === undefined) return [];
  return Array.isArray(part) && part.every((n) => typeof n === 'string') ? part : undefined;
}

/**
 * Whether a declared `selection` arm already draws `names` in their order, as
 * the arm this conversion writes would: every name is in the arm, the arm's
 * order (`pinned`, then `more`) restricted to the names is `names`, and each
 * name is pinned exactly when it is among the first three. The same criterion
 * the multi-list merge applies to each list, so an arm the source half built
 * from several lists agrees with each of them read alone. Any other arm (a
 * name missing, another order, a name on the other side of the split, not an
 * arm at all) is the author's arrangement, never read as agreeing.
 */
function armKeepsOrder(declared: unknown, names: readonly string[]): boolean {
  if (!isDict(declared)) return false;
  const pinned = armPart(declared.pinned);
  const more = armPart(declared.more);
  if (!pinned || !more) return false;
  const drawn = [...pinned, ...more].filter((n) => names.includes(n));
  if (drawn.join('\u0000') !== names.join('\u0000')) return false;
  return names.every((n, i) => pinned.includes(n) === i < OBJECT_SELECTION_ACTIONS_LIMIT);
}

/** The TODO path of one list. */
function todoAt(list: ListSite): string {
  return `${list.path}.bulkActions`;
}

function convert(stack: Dict, emit: (detail: ConversionApplication) => void, context: ConversionContext | undefined): Dict {
  const lists = collectLists(stack);
  if (lists.length === 0) return stack;
  const sitesByObject = actionsByObject(stack);

  const byObject = new Map<string | undefined, ListSite[]>();
  for (const list of lists) {
    const group = byObject.get(list.object) ?? [];
    group.push(list);
    byObject.set(list.object, group);
  }

  /** The list paths that move, and the action paths that gain `selection`. */
  const moving = new Set<string>();
  /** The list paths whose view keeps its bulk Delete through a written def. */
  const deleteDef = new Set<string>();
  /** The list paths whose view now draws the built-in bulk Delete, said once each. */
  const gainsDelete = new Map<string, { list: ListSite; object: string }>();
  const gaining = new Set<string>();
  const arms = new Map<string, { pinned: string[]; more?: string[] }>();
  for (const [object, group] of byObject) {
    const plan = planObject(object, group, object ? sitesByObject.get(object) ?? [] : [], stack);
    if (plan.todo) {
      for (const list of group) {
        context?.reportTodo?.({ path: todoAt(list), from: JSON.stringify(list.value), reason: `${plan.todo} ${BUILTIN_BULK_DELETE_RULE}` });
      }
      continue;
    }
    for (const list of group) {
      moving.add(list.path);
      if (needsDeleteDef(list)) deleteDef.add(list.path);
      if (gainsBuiltinDelete(list)) gainsDelete.set(list.path, { list, object: object ?? '' });
    }
    const sites = object ? sitesByObject.get(object) ?? [] : [];
    for (const name of plan.names) {
      const site = sites.find((s) => s.action.name === name);
      if (site) gaining.add(site.path);
    }
    if (plan.arm && plan.objectPath) arms.set(plan.objectPath, plan.arm);
  }
  if (moving.size === 0) return stack;

  const strip = (payload: Dict, path: string): Dict => {
    if (!moving.has(path)) return payload;
    const { bulkActions, ...rest } = payload;
    emit({ from: JSON.stringify(bulkActions), to: '(removed)', path: `${path}.bulkActions` });
    const gaining = gainsDelete.get(path);
    if (gaining) {
      emit({
        from: `view \`${viewLabel(gaining.list, payload)}\` of object \`${gaining.object}\`: no built-in bulk Delete (its list named no \`delete\`)`,
        to: 'the built-in bulk Delete, wherever the object allows a delete (protocol 19: a view with no `bulkActionDefs` draws it)',
        path: `${path}.bulkActions`,
      });
    }
    if (!deleteDef.has(path) || !Array.isArray(rest.bulkActionDefs)) return rest;
    const defs = [...rest.bulkActionDefs, { ...BUILTIN_DELETE_DEF }];
    emit({ from: JSON.stringify(rest.bulkActionDefs), to: JSON.stringify(defs), path: `${path}.bulkActionDefs` });
    return { ...rest, bulkActionDefs: defs };
  };
  const gain = (action: Dict, path: string): Dict => {
    if (!gaining.has(path)) return action;
    const locations = Array.isArray(action.locations) ? action.locations : [];
    if (locations.includes('selection')) return action;
    const next = [...locations, 'selection'];
    emit({ from: action.locations === undefined ? '(omitted)' : JSON.stringify(action.locations), to: JSON.stringify(next), path: `${path}.locations` });
    return { ...action, locations: next };
  };

  let next = mapViewPayloads(stack, (payload, kind, path) => (kind === 'list' ? strip(payload, path) : payload));
  next = mapCollection(next, 'actions', gain);
  next = mapCollection(next, 'objects', (obj, path) => {
    let out = mapCollection(obj, 'actions', (action, actionPath) => gain(action, `${path}.${actionPath}`));
    if (isDict(out.listViews)) {
      let changed = false;
      const rebuilt: Dict = { ...out.listViews };
      for (const [name, entry] of Object.entries(out.listViews)) {
        if (!isDict(entry)) continue;
        const mapped = strip(entry, `${path}.listViews.${name}`);
        if (mapped !== entry) {
          rebuilt[name] = mapped;
          changed = true;
        }
      }
      if (changed) out = { ...out, listViews: rebuilt };
    }
    const arm = arms.get(path);
    if (arm) {
      emit({ from: '(omitted)', to: JSON.stringify(arm), path: `${path}.actionLayout.selection` });
      out = { ...out, actionLayout: { ...(isDict(out.actionLayout) ? out.actionLayout : {}), selection: arm } };
    }
    return out;
  });
  return mapPageComponents(next, (component, path) => {
    if (component.type !== 'list-view' || !isDict(component.properties)) return component;
    const mapped = strip(component.properties, `${path}.properties`);
    return mapped === component.properties ? component : { ...component, properties: mapped };
  });
}

const viewBulkActionsToActionSelection: MetadataConversion = {
  id: 'view-bulk-actions-to-action-selection',
  toMajor: 19,
  retiredFromLoadPath: true,
  retiredAfter: '18.6.0',
  surface: 'view.list.bulkActions / view.listViews.*.bulkActions / object.listViews.*.bulkActions / '
    + 'page.component.list-view.bulkActions / action.locations / object.actions[].locations / '
    + 'object.actionLayout.selection',
  summary:
    "a list view's bulkActions move onto the actions they name: each gains the 'selection' location, the key is "
    + "deleted, and where the names were not in the bar's default order the object gains actionLayout.selection "
    + '(the first three pinned, the rest in more), so the selection bar draws every action it drew; a list that '
    + "named the built-in delete beside authored bulkActionDefs keeps it as a { name: 'delete', operation: 'delete' } def",
  apply(stack, emit, context) {
    return convert(stack, emit, context);
  },
  fixture: {
    before: {
      objects: [{
        name: 'crm_lead',
        label: 'Lead',
        actions: [{ name: 'assign_lead', label: 'Assign', type: 'script', locations: ['record'] }],
      }],
      actions: [
        { name: 'merge_leads', label: 'Merge', objectName: 'crm_lead', type: 'script' },
        { name: 'score_lead', label: 'Score', objectName: 'crm_lead', type: 'script', locations: ['record_row'] },
        { name: 'nurture_lead', label: 'Nurture', objectName: 'crm_lead', type: 'script', locations: [] },
        { name: 'tag_lead', label: 'Tag', objectName: 'crm_lead', type: 'script', locations: ['record'] },
        { name: 'sync_task', label: 'Sync', objectName: 'crm_task', type: 'script', locations: ['record'] },
      ],
      views: [
        {
          list: {
            type: 'grid',
            data: { provider: 'object', object: 'crm_lead' },
            columns: ['name'],
            // Not the default order (`assign_lead` is the object's own, so first by default).
            bulkActions: ['merge_leads', 'assign_lead', 'score_lead', 'nurture_lead'],
          },
          listViews: {
            hot: {
              type: 'grid',
              data: { provider: 'object', object: 'crm_lead' },
              columns: ['name'],
              // `delete` beside authored defs: the built-in Delete is off on this
              // view in 19, so the view keeps it through a written def.
              bulkActions: ['merge_leads', 'nurture_lead', 'delete', 'tag_lead'],
              bulkActionDefs: [{ name: 'close_all', operation: 'update', patch: { status: 'closed' } }],
            },
          },
        },
        {
          list: {
            type: 'grid',
            data: { provider: 'object', object: 'crm_task' },
            columns: ['subject'],
            // `delete` with no defs: the built-in Delete stays on in 19, nothing to write.
            bulkActions: ['sync_task', 'delete'],
          },
        },
      ],
    },
    after: {
      objects: [{
        name: 'crm_lead',
        label: 'Lead',
        actions: [{ name: 'assign_lead', label: 'Assign', type: 'script', locations: ['record', 'selection'] }],
        actionLayout: {
          selection: { pinned: ['merge_leads', 'assign_lead', 'score_lead'], more: ['nurture_lead', 'tag_lead'] },
        },
      }],
      actions: [
        { name: 'merge_leads', label: 'Merge', objectName: 'crm_lead', type: 'script', locations: ['selection'] },
        { name: 'score_lead', label: 'Score', objectName: 'crm_lead', type: 'script', locations: ['record_row', 'selection'] },
        { name: 'nurture_lead', label: 'Nurture', objectName: 'crm_lead', type: 'script', locations: ['selection'] },
        { name: 'tag_lead', label: 'Tag', objectName: 'crm_lead', type: 'script', locations: ['record', 'selection'] },
        { name: 'sync_task', label: 'Sync', objectName: 'crm_task', type: 'script', locations: ['record', 'selection'] },
      ],
      views: [
        {
          list: {
            type: 'grid',
            data: { provider: 'object', object: 'crm_lead' },
            columns: ['name'],
          },
          listViews: {
            hot: {
              type: 'grid',
              data: { provider: 'object', object: 'crm_lead' },
              columns: ['name'],
              bulkActionDefs: [
                { name: 'close_all', operation: 'update', patch: { status: 'closed' } },
                { name: 'delete', operation: 'delete' },
              ],
            },
          },
        },
        {
          list: {
            type: 'grid',
            data: { provider: 'object', object: 'crm_task' },
            columns: ['subject'],
          },
        },
      ],
    },
    // Three lists deleted, six actions gain `selection`, one arm written, one delete def written,
    // and one view (crm_lead's list: named actions, no `delete`, no defs) gains the built-in Delete.
    expectedNotices: 12,
  },
};

export { viewBulkActionsToActionSelection };
