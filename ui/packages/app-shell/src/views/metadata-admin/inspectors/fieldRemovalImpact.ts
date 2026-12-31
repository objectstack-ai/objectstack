// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What reads a field the author is about to delete, looked up before the
 * delete is asked about.
 *
 * The judges are the platform's own (`@objectstack/lint`, the rules
 * `os validate` and the save door run), asked twice: over the object with the
 * field and over the object without it. What only the second run finds is
 * something that reads the field. No list of places lives here, so a place the
 * judges learn to read is found with no change to this module.
 *
 * - A **blocker** is an error of the save door's own gate
 *   (`runRuntimeAuthoringRules`): with the field gone the server refuses the
 *   object, so the delete cannot be saved until that place is changed.
 * - A **use** is any other finding (a view's column, a dashboard, a flow
 *   step): the delete can be saved, and that place loses the field.
 *
 * Code (a hook's or an action's JavaScript, a React page's source) is the one
 * thing the judges cannot read here: their parsers do not load in a browser,
 * and one that fails to load ends the whole run. So code is taken out of what
 * they are given, and an item whose code names the field is a use of it.
 *
 * The lint package is loaded on the first lookup, as every browser reader of
 * it does, so it stays out of the Console's main bundle.
 */

import { tFormat, t, translateSchemaFieldLabel, type SupportedLocale } from '../i18n.js';
import { readFields } from '../previews/object-fields-io.js';

type Rec = Record<string, unknown>;

/** One place that reads the field. */
export interface FieldReader {
  /** The metadata type and API name of the item the place is in. */
  type: string;
  name: string;
  /** The place in the author's words, e.g. `“Total” (Formula)`. */
  text: string;
}

export interface FieldRemovalImpact {
  blockers: FieldReader[];
  uses: FieldReader[];
}

/** The collections the judges read, with the metadata type each one lists. */
const COLLECTIONS = [
  ['objects', 'object'],
  ['views', 'view'],
  ['datasets', 'dataset'],
  ['dashboards', 'dashboard'],
  ['pages', 'page'],
  ['flows', 'flow'],
  ['hooks', 'hook'],
  ['reports', 'report'],
  ['forms', 'form'],
] as const;

type Collection = (typeof COLLECTIONS)[number][0];
type Stack = Record<Collection, Rec[]>;

const TYPE_OF: Readonly<Record<string, string>> = Object.fromEntries(COLLECTIONS);

interface Finding {
  rule?: string;
  path?: string;
  where: string;
  message: string;
}

const isRec = (v: unknown): v is Rec => !!v && typeof v === 'object' && !Array.isArray(v);
const nameOf = (v: Rec | undefined): string => (typeof v?.name === 'string' ? v.name : '');

/** The object with its fields keyed by name, so no other field's path moves when one is taken out. */
function objectBody(draft: Rec, without?: string): Rec {
  const entries = readFields(draft.fields).entries.filter((e) => e.name !== without);
  return { ...draft, fields: Object.fromEntries(entries.map((e) => [e.name, e.def])) };
}

/** `name` as a whole word, so the field `fee` is not found in `fee_total`. */
function names(message: string, field: string): boolean {
  return new RegExp(`(?<![\\w$])${field.replace(/[^\w]/g, '\\$&')}(?![\\w$])`).test(message);
}

const isScript = (body: unknown): body is Rec => isRec(body) && body.language === 'js';

const mapRecords = (value: unknown, change: (item: Rec) => Rec): unknown =>
  Array.isArray(value) ? value.map((item) => (isRec(item) ? change(item) : item)) : value;

/** The item without the code the judges' parsers would be loaded for. */
function withoutCode(collection: Collection, item: Rec): Rec {
  const { body, source, ...rest } = item;
  if (collection === 'hooks' && isScript(body)) return source === undefined ? rest : { ...rest, source };
  if (collection === 'pages' && item.kind === 'react') return body === undefined ? rest : { ...rest, body };
  if (collection !== 'objects' || !Array.isArray(item.actions)) return item;
  return {
    ...item,
    actions: mapRecords(item.actions, (action) => {
      if (!isScript(action.body)) return action;
      const { body: _code, ...kept } = action;
      return kept;
    }),
  };
}

/**
 * The items whose code names the field, as findings at that item. Code that
 * belongs to another object counts only when it names this object too, so an
 * equally named field elsewhere is not taken for this one.
 */
function namedInCode(stack: Stack, objectName: string, field: string): Finding[] {
  const reads = (code: unknown, own: boolean) =>
    typeof code === 'string' && names(code, field) && (own || names(code, objectName));
  const at = (path: string): Finding => ({ path, where: path, message: '' });
  return [
    ...stack.hooks.flatMap((hook, i) =>
      isScript(hook.body) && reads(hook.body.source, [hook.object].flat().includes(objectName)) ? [at(`hooks[${i}]`)] : []),
    ...stack.pages.flatMap((page, i) =>
      page.kind === 'react' && reads(page.source, page.object === objectName) ? [at(`pages[${i}]`)] : []),
    ...stack.objects.flatMap((object, i) =>
      (Array.isArray(object.actions) ? object.actions : []).flatMap((action: unknown, j) =>
        isRec(action) && isScript(action.body) && reads(action.body.source, nameOf(object) === objectName)
          ? [at(`objects[${i}].actions[${j}]`)] : [])),
  ];
}

/**
 * The findings only the run without the field makes. One at a place that
 * already had a finding counts only when it names the field: that place was
 * refused before, and its message may have changed for another reason.
 */
function added(withField: readonly Finding[], without: readonly Finding[], field: string): Finding[] {
  const at = (f: Finding) => `${f.rule ?? ''}|${f.path ?? f.where}`;
  const places = new Set(withField.map(at));
  const said = new Set(withField.map((f) => `${at(f)}|${f.message}`));
  return without.filter((f) => !said.has(`${at(f)}|${f.message}`) && (!places.has(at(f)) || names(f.message, field)));
}

/** The inspector's label of the input a field key is edited in. */
const FIELD_INPUTS: Readonly<Record<string, string>> = {
  visibleWhen: 'designer.field.visibleWhen',
  readonlyWhen: 'designer.field.readonlyWhen',
  requiredWhen: 'designer.field.requiredWhen',
  summaryOperations: 'designer.field.summary.object',
  options: 'designer.field.picklistValues',
  reference: 'designer.field.relatedObject',
};

function labelOf(item: Rec | undefined, fallback: string): string {
  const label = item?.label;
  return typeof label === 'string' && label.trim() !== '' ? label.trim() : fallback;
}

/** The item a finding sits in, and the rest of its path, whichever way the rule spells the place. */
function placeOf(finding: Finding, stack: Stack): { type: string; item: Rec | undefined; name: string; rest: string } | null {
  const keyed = /^([a-z]+)(?:\[(\d+)\]|\.([A-Za-z_]\w*))\.?(.*)$/.exec(finding.path ?? '');
  if (keyed && TYPE_OF[keyed[1]]) {
    const items = stack[keyed[1] as Collection];
    const item = keyed[2] !== undefined ? items[Number(keyed[2])] : items.find((i) => nameOf(i) === keyed[3]);
    return { type: TYPE_OF[keyed[1]], item, name: nameOf(item) || (keyed[3] ?? ''), rest: keyed[4] };
  }
  const prose = /^([a-z]+) ['"]([^'"]+)['"](.*)$/.exec(finding.where);
  const collection = COLLECTIONS.find(([, type]) => type === prose?.[1])?.[0];
  if (!prose || !collection) return null;
  const action = /· action '([^']+)'/.exec(prose[3]);
  return {
    type: prose[1],
    item: stack[collection].find((i) => nameOf(i) === prose[2]),
    name: prose[2],
    rest: action ? `actions.${action[1]}` : '',
  };
}

/** The place inside an object, in the author's words; `''` for one with no words of its own. */
function placeInObject(object: Rec | undefined, rest: string, locale: SupportedLocale): string {
  const [key = '', member = '', slot] = rest.replace(/\[(\d+)\]/g, '.$1').split('.');
  const members = object?.[key];
  const entry = Array.isArray(members)
    ? members.find((v, i) => String(i) === member || (isRec(v) && v.name === member))
    : isRec(members) ? members[member] : undefined;
  const label: string = isRec(entry) ? labelOf(entry, nameOf(entry) || member) : member;
  if (key === 'fields' && member) {
    const type = isRec(entry) ? entry.type : undefined;
    const inputKey = slot === 'expression'
      ? (type === 'formula' ? 'designer.field.formula' : 'designer.field.storedExpression')
      : FIELD_INPUTS[slot ?? 'options'];
    return inputKey
      ? tFormat('designer.field.remove.inFieldInput', locale, { field: label, input: t(inputKey, locale) })
      : tFormat('designer.field.remove.inField', locale, { field: label });
  }
  if (key === 'validations' && member) return tFormat('designer.field.remove.inRule', locale, { rule: label });
  if (key === 'actions' && member) return tFormat('designer.field.remove.inAction', locale, { action: label });
  if (key === 'listViews' && member) return tFormat('designer.field.remove.inView', locale, { name: label });
  return key ? tFormat('designer.field.remove.inSetting', locale, { setting: translateSchemaFieldLabel(key, key, locale) ?? key }) : '';
}

const ITEM_KEYS: Readonly<Record<string, string>> = {
  view: 'designer.field.remove.inView',
  dataset: 'designer.field.remove.inDataset',
  dashboard: 'designer.field.remove.inDashboard',
  page: 'designer.field.remove.inPage',
  flow: 'designer.field.remove.inFlow',
  hook: 'designer.field.remove.inHook',
  report: 'designer.field.remove.inReport',
  form: 'designer.field.remove.inForm',
};

/** The dashboards whose widgets show the field through a dataset member that reads it. */
function dashboardsThrough(findings: readonly Finding[], stack: Stack): Rec[] {
  const lost = new Map<string, Set<string>>();
  for (const { path } of findings) {
    const at = /^datasets\[(\d+)\]\.(dimensions|measures)\[(\d+)\]/.exec(path ?? '');
    const dataset = at ? stack.datasets[Number(at[1])] : undefined;
    const members = at && dataset ? dataset[at[2]] : undefined;
    const member = at && Array.isArray(members) ? members[Number(at[3])] : undefined;
    if (!dataset || !isRec(member)) continue;
    const of = lost.get(nameOf(dataset)) ?? new Set<string>();
    lost.set(nameOf(dataset), of.add(nameOf(member)));
  }
  return stack.dashboards.filter((dashboard) =>
    Array.isArray(dashboard.widgets) && dashboard.widgets.some((widget) => {
      const of = isRec(widget) && typeof widget.dataset === 'string' ? lost.get(widget.dataset) : undefined;
      return !!of && [widget.dimensions, widget.values].flat().some((n) => of.has(n));
    }));
}

/** The places the findings sit at, each named once. `forms` are the views that stand for a form. */
function readersOf(
  findings: readonly Finding[],
  stack: Stack,
  forms: ReadonlySet<Rec>,
  objectName: string,
  locale: SupportedLocale,
): FieldReader[] {
  const readers = new Map<string, FieldReader>();
  const add = (type: string, name: string, text: string) => readers.set(`${type}|${text}`, { type, name, text });
  for (const finding of findings) {
    const place = placeOf(finding, stack);
    if (!place) continue;
    const { item, name, rest } = place;
    if (place.type !== 'object') {
      const type = item && forms.has(item) ? 'form' : place.type;
      add(type, name, tFormat(ITEM_KEYS[type], locale, { name: labelOf(item, name) }));
      continue;
    }
    const inside = placeInObject(item, rest, locale);
    const object = labelOf(item, name);
    if (!inside) add('object', name, tFormat('designer.field.remove.inObject', locale, { object }));
    else add('object', name, name === objectName ? inside : tFormat('designer.field.remove.inOtherObject', locale, { object, place: inside }));
  }
  for (const dashboard of dashboardsThrough(findings, stack)) {
    add('dashboard', nameOf(dashboard), tFormat(ITEM_KEYS.dashboard, locale, { name: labelOf(dashboard, nameOf(dashboard)) }));
  }
  return [...readers.values()];
}

/** Lists the served items of one metadata type. */
export type ServedItems = (type: string) => Promise<readonly unknown[] | null | undefined>;

/**
 * What reads `field` of the object `draft`. Rejects when a served list or the
 * judges could not be read: that is "not known", never "nothing reads it".
 */
export async function fieldRemovalImpact(
  draft: Rec,
  field: string,
  list: ServedItems,
  locale: SupportedLocale,
): Promise<FieldRemovalImpact> {
  const [lint, ...lists] = await Promise.all([
    import('@objectstack/lint'),
    ...COLLECTIONS.map(async ([, type]) =>
      ((await list(type)) ?? [])
        .map((raw) => (isRec(raw) && isRec(raw.item) ? raw.item : raw))
        .filter(isRec)),
  ]);
  const served = Object.fromEntries(COLLECTIONS.map(([collection], i) => [collection, lists[i]])) as Stack;
  const objectName = nameOf(draft);
  const others = served.objects.filter((o) => nameOf(o) !== objectName);
  const judgeable = Object.fromEntries(
    COLLECTIONS.map(([collection]) => [collection, served[collection].map((item) => withoutCode(collection, item))]),
  ) as Stack;
  const judgeableOthers = others.map((o) => withoutCode('objects', o));
  // The form-layout judge reads a form as the form view item it stands for.
  const formViews: Rec[] = served.forms.map(({ name, object, ...config }) => ({ name, label: config.label, object, viewKind: 'form', config }));
  const before = objectBody(draft);
  const after = objectBody(draft, field);
  const over = (object: Rec): Stack => ({
    ...judgeable,
    objects: [...judgeableOthers, withoutCode('objects', object)],
    views: [...judgeable.views, ...formViews],
  });

  const refusals = (item: Rec): readonly Finding[] =>
    lint.runRuntimeAuthoringRules({
      type: 'object',
      item: withoutCode('objects', item),
      context: { objects: [...judgeableOthers, withoutCode('objects', before)], datasets: judgeable.datasets },
    }).errors;
  const judged = (object: Rec): Finding[] =>
    [
      lint.validateReferenceIntegrity,
      lint.validateFormLayout,
      lint.validateWidgetBindings,
      lint.validateStackExpressions,
    ].flatMap((judge) => [...(judge({ ...over(object) }) as readonly Finding[])]);

  const stack: Stack = { ...served, objects: [...others, before], views: [...served.views, ...formViews] };
  const read = (findings: Finding[]) => readersOf(findings, stack, new Set(formViews), objectName, locale);
  const blockers = read(added(refusals(before), refusals(after), field));
  const uses = read([...added(judged(before), judged(after), field), ...namedInCode(stack, objectName, field)]);
  return { blockers, uses: uses.filter((use) => !blockers.some((b) => b.type === use.type && b.text === use.text)) };
}
