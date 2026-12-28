// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The stored row rules, views and flows that still name a field the platform
 * no longer adds to objects (`WITHDRAWN_SYSTEM_FIELD_NAMES`,
 * `@objectstack/metadata-core`).
 *
 * An upgrade that withdraws such a field leaves every stored document that
 * names it as it was. A row rule on it then matches no record, so people lose
 * sight of their records and nothing says why. No pass can repair the row:
 * which field the app means instead is the app's to say. So the stored pass
 * (`os migrate meta --stored`) lists each place, and the boot says once how
 * many there are.
 *
 * **Judged on the object, never on the text alone.** An app may declare a
 * field of that name itself, and then nothing is wrong. Each place is resolved
 * to the object it reads, and that object's SERVED fields decide (packages and
 * stored rows, extensions included). A place whose object cannot be resolved
 * is reported as not judged, never as clean.
 *
 * ⛔ Not a checker for unknown fields in general: only the withdrawn names are
 * looked for.
 */

import { WITHDRAWN_SYSTEM_FIELD_NAMES } from '@objectstack/metadata-core';
import { deriveViewContainerObject } from '@objectstack/spec/ui';

type Rec = Record<string, unknown>;

/** The one registry read this module makes: an object as the runtime serves it. */
export interface ServedObjectsReader {
  getObject(name: string): unknown;
  getAllObjects(): readonly unknown[];
}

/** One place in a stored document that names a withdrawn field. */
export interface RetiredFieldPlace {
  /** The withdrawn field's name. */
  field: string;
  /** Where in the stored document, e.g. `rowLevelSecurity[0].using`. */
  path: string;
  /**
   * The object the place reads, `'*'` for a row rule over every object, `null`
   * when the document does not say (a flow no record trigger starts, say).
   */
  object: string | null;
  /**
   * `missing`: the object does not have the field. `unread`: the object could
   * not be resolved, so nothing was judged.
   */
  status: 'missing' | 'unread';
}

/** A {@link RetiredFieldPlace} with the `sys_metadata` row it is in. */
export interface StoredRetiredFieldReference extends RetiredFieldPlace {
  /** `sys_metadata.id`. */
  id: string;
  /** Singular metadata type: `permission`, `view`, `flow` or `object`. */
  type: string;
  name: string;
  /** `null` = the env-wide overlay bucket. */
  organizationId: string | null;
  /** `null` = a package-less (global) overlay row. */
  packageId: string | null;
  state: 'active' | 'draft';
}

/** The types that hold a row rule, a view or a flow. An object holds its own list views and default row scope. */
const READ_TYPES: ReadonlySet<string> = new Set(['permission', 'view', 'flow', 'object']);

/**
 * Must a person act on this place? Everything but a flow expression whose
 * record the flow does not name while some object does have the field: that one
 * may be right as it stands, and nothing could ever take it off the list.
 */
export function retiredFieldReferenceIsOpen(place: Pick<RetiredFieldPlace, 'object' | 'status'>): boolean {
  return place.status === 'missing' || place.object !== null;
}

/**
 * Can this stored row name a withdrawn field at all? A text test on the row as
 * read, so the boot parses nothing for a row that cannot.
 */
export function mayNameRetiredField(type: string, metadata: unknown): boolean {
  if (!READ_TYPES.has(type) || metadata === null || metadata === undefined) return false;
  const text = typeof metadata === 'string' ? metadata : JSON.stringify(metadata) ?? '';
  return WITHDRAWN_SYSTEM_FIELD_NAMES.some((field) => text.includes(field));
}

/** Every place in one stored document that names a withdrawn field its object does not have. */
export function retiredFieldPlaces(
  type: string,
  name: string,
  body: unknown,
  objects: ServedObjectsReader,
): RetiredFieldPlace[] {
  if (!isRec(body) || !READ_TYPES.has(type)) return [];
  const out: RetiredFieldPlace[] = [];
  for (const field of WITHDRAWN_SYSTEM_FIELD_NAMES) {
    const finder = new PlaceFinder(field, objects, out);
    if (type === 'permission') finder.permission(body);
    else if (type === 'view') finder.view(body, name);
    else if (type === 'flow') finder.flow(body);
    else finder.object(body, name);
  }
  return out;
}

/** {@link retiredFieldPlaces} of one `sys_metadata` row, `[]` for a body that is not valid JSON (the pass reports that itself). */
export function storedRetiredFieldReferences(
  row: Omit<StoredRetiredFieldReference, keyof RetiredFieldPlace>,
  metadata: unknown,
  objects: ServedObjectsReader,
): StoredRetiredFieldReference[] {
  if (!mayNameRetiredField(row.type, metadata)) return [];
  let body: unknown = metadata;
  if (typeof metadata === 'string') {
    try {
      body = JSON.parse(metadata);
    } catch {
      return [];
    }
  }
  return retiredFieldPlaces(row.type, row.name, body, objects).map((place) => ({ ...row, ...place }));
}

/** The section of the stored pass's report, empty when there is nothing to list. */
export function formatRetiredFieldReferences(
  references: readonly StoredRetiredFieldReference[],
  describeScope: (row: StoredRetiredFieldReference) => string,
): string[] {
  const lines: string[] = [];
  const at = (r: StoredRetiredFieldReference): string => `  • ${r.type}/${r.name} ${describeScope(r)} id=${r.id} — ${r.path}`;
  const missing = references.filter((r) => r.status === 'missing');
  if (missing.length > 0) {
    lines.push(
      `✗ ${missing.length} place(s) in ${rowCount(missing)} stored row(s) name a field the platform no longer adds, ` +
        'on an object that does not have it:',
    );
    for (const r of missing) lines.push(`${at(r)}: \`${r.field}\` on ${objectPhrase(r.object)}`);
    lines.push(
      '  A row rule on such a field matches no record, so the people it was for no longer see theirs. ' +
        'Use the unit field your app declares, or declare the field on the object. No run of this pass ' +
        'rewrites these rows: it cannot know which field you mean.',
    );
  }
  const unread = references.filter((r) => r.status === 'unread');
  if (unread.length > 0) {
    lines.push(
      `⚠ ${unread.length} place(s) in ${rowCount(unread)} stored row(s) name such a field and were NOT judged, ` +
        'because their object could not be read:',
    );
    for (const r of unread) {
      lines.push(
        `${at(r)}: \`${r.field}\` on ${
          r.object === null ? 'a record whose object the flow does not name' : `\`${r.object}\`, which this deployment does not serve`
        }`,
      );
    }
    lines.push('  Check each by hand: it is right only where the object declares the field.');
  }
  return lines;
}

/** The one line a boot says about its active rows, or `undefined` when no place needs a person. */
export function retiredFieldBootLine(references: readonly StoredRetiredFieldReference[]): string | undefined {
  const open = references.filter(retiredFieldReferenceIsOpen);
  if (open.length === 0) return undefined;
  const fields = [...new Set(open.map((r) => `\`${r.field}\``))].join(', ');
  return (
    `${open.length} place(s) in ${rowCount(open)} stored row rule(s), view(s) or flow(s) name ${fields}, a field the ` +
    'platform no longer adds, on an object that does not declare it or could not be read. ' +
    'A row rule on a missing field matches no record. ' +
    'Run `os migrate meta --stored` to list them.'
  );
}

function rowCount(references: readonly StoredRetiredFieldReference[]): number {
  return new Set(references.map((r) => r.id)).size;
}

function objectPhrase(object: string | null): string {
  if (object === null) return 'a record, and no object here has the field';
  return object === '*' ? 'every object, and none here has the field' : `\`${object}\``;
}

// ── Finding the places ───────────────────────────────────────────────────────

function isRec(v: unknown): v is Rec {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function hasOwn(o: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(o, key);
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v !== '' ? v : undefined;
}

/** Keys that hold text for a person, or a name of the document's own: a bare field name there is not a reference. */
const TEXT_KEYS: ReadonlySet<string> = new Set([
  'name', 'id', 'label', 'title', 'subtitle', 'description', 'helpText', 'help', 'placeholder', 'message', 'text', 'icon',
  'value', 'options', 'defaultValue', 'defaultValues', 'variable', 'outputVariable', 'iteratorVariable', 'indexVariable',
  'errorVariable', 'idVariable',
]);

/** Keys whose subtree is a condition keyed by field name, where a reference field's name may lead to a second object. */
const FILTER_KEYS: ReadonlySet<string> = new Set(['filter', 'filters', 'filterBy', 'lookupFilters']);

/** Flow config keys whose keys are fields of the node's object. */
const FLOW_FIELD_MAPS: ReadonlySet<string> = new Set(['filter', 'filters', 'fields', 'defaults']);

/** Members of a flow's read result that stand for the record itself. */
const RESULT_MEMBERS: ReadonlySet<string> = new Set(['record', 'records', 'item', 'items']);

/** Roots that hold the signed-in user or the run, never a record of the bound object. */
const CONTEXT_ROOTS: ReadonlySet<string> = new Set(['current_user', 'user', 'os', 'ctx', 'session', 'env']);

/** Roots that hold the record the place is about. */
const RECORD_ROOTS: ReadonlySet<string> = new Set(['record', 'previous', 'data', 'row']);

/** What a place inside a document is read against. */
interface Scope {
  /** The object bare names belong to; `undefined` = the document names none; `null` = not an object's data at all. */
  object: string | null | undefined;
  /** A flow's variables that hold a record, by name. */
  vars?: ReadonlyMap<string, string>;
  /** In a flow: the node's own object, for names in its field slots. */
  flowNode?: string;
  /** The walk is inside a filter. */
  inFilter?: boolean;
  /** The walk is inside a flow slot whose keys are field names. */
  inFieldMap?: boolean;
}

class PlaceFinder {
  private readonly token: RegExp;
  private readonly quoted: RegExp;
  private readonly indexed: RegExp;
  private readonly seen = new Set<string>();
  /** The flow binds a variable of the field's name itself, so a bare name there is that variable. */
  private flowBindsName = false;
  private isFlow = false;

  constructor(
    private readonly field: string,
    private readonly objects: ServedObjectsReader,
    private readonly out: RetiredFieldPlace[],
  ) {
    // The chain before the name, `record.account` in `record.account.<field>`.
    this.token = new RegExp(`((?:[A-Za-z_][\\w$]*(?:\\[[^\\]]*\\])?\\??\\.)*)(?<![\\w$])${field}(?![\\w$])`, 'g');
    this.quoted = new RegExp(`(['"])${field}\\1`, 'g');
    this.indexed = new RegExp(`\\[\\s*(['"])${field}\\1\\s*\\]`, 'g');
  }

  permission(body: Rec): void {
    const rules = Array.isArray(body.rowLevelSecurity) ? body.rowLevelSecurity : [];
    rules.forEach((rule, i) => {
      if (isRec(rule)) this.rowRule(rule, str(rule.object), `rowLevelSecurity[${i}]`);
    });
    // A field entry's row condition is written over the entry's object.
    if (isRec(body.fields)) {
      for (const [key, entry] of Object.entries(body.fields)) {
        const dot = key.indexOf('.');
        if (dot > 0 && isRec(entry)) this.condition(entry.when, { object: key.slice(0, dot) }, `fields.${key}.when`);
      }
    }
  }

  object(body: Rec, rowName: string): void {
    const object = str(body.name) ?? rowName;
    if (isRec(body.defaultRowScope)) this.rowRule(body.defaultRowScope, object, 'defaultRowScope');
    if (isRec(body.listViews)) this.walkView(body.listViews, { object }, 'listViews', '');
  }

  view(body: Rec, rowName: string): void {
    const config = isRec(body.config) ? body.config : undefined;
    const object = str(body.object) ?? dataObject(config) ?? dataObject(body)
      ?? deriveViewContainerObject(body) ?? rowName;
    this.walkView(body, { object }, '', '');
  }

  flow(body: Rec): void {
    this.isFlow = true;
    const nodes: Rec[] = [];
    collectNodes(body.nodes, nodes);
    const start = nodes.find((n) => n.type === 'start');
    const startConfig = isRec(start?.config) ? start.config : undefined;
    const sweep = isRec(startConfig?.timeRelative) ? startConfig.timeRelative : undefined;
    const trigger = str(startConfig?.objectName) ?? str(sweep?.object);
    const vars = new Map<string, string>();
    for (const node of nodes) {
      const config = isRec(node.config) ? node.config : {};
      const object = nodeObject(config);
      if (object !== undefined) {
        if (str(node.id)) vars.set(node.id as string, object);
        // A list create answers a summary, not a record.
        if (str(config.outputVariable) && config.collection === undefined) vars.set(config.outputVariable as string, object);
      }
      const list = config.collection;
      const listObject = str(config.itemObject) ?? this.listObject(list, vars, trigger);
      if (list !== undefined && listObject !== undefined) vars.set(str(config.iteratorVariable) ?? 'item', listObject);
    }
    this.flowBindsName = bindsName(body, this.field);
    this.walkFlow(body, { object: trigger, vars }, '', '');
  }

  // ── Row rules ──

  private rowRule(rule: Rec, object: string | undefined, path: string): void {
    for (const key of ['using', 'check']) this.condition(rule[key], { object }, `${path}.${key}`);
  }

  /** A condition as text, or as an expression envelope `{ dialect, source }`. */
  private condition(value: unknown, scope: Scope, path: string): void {
    if (typeof value === 'string') this.expression(value, scope, path, true);
    else if (isRec(value) && typeof value.source === 'string') this.expression(value.source, scope, `${path}.source`, true);
  }

  // ── Views ──

  private walkView(value: unknown, scope: Scope, path: string, key: string): void {
    if (typeof value === 'string') {
      this.viewString(value, scope, path, key);
      return;
    }
    if (Array.isArray(value)) {
      value.forEach((v, i) => this.walkView(v, scope, `${path}[${i}]`, key));
      return;
    }
    if (!isRec(value)) return;
    const own = isRec(value.data) && typeof value.data.provider === 'string'
      ? { ...scope, object: value.data.provider === 'object' ? str(value.data.object) ?? scope.object : null }
      : scope;
    for (const [k, v] of Object.entries(value)) {
      const at = join(path, k);
      const next = this.namedKey(k, own, at, true);
      this.walkView(v, FILTER_KEYS.has(k) ? { ...next, inFilter: true } : next, at, k);
    }
  }

  private viewString(value: string, scope: Scope, path: string, key: string): void {
    if (TEXT_KEYS.has(key)) this.expression(value, scope, path, false);
    else this.expression(value, scope, path, true);
  }

  // ── Flows ──

  private walkFlow(value: unknown, scope: Scope, path: string, key: string, inArray = false): void {
    if (typeof value === 'string') {
      const exact = value === this.field || (value.endsWith(`.${this.field}`) && /^[\w.]+$/.test(value));
      const slot = scope.flowNode !== undefined && !TEXT_KEYS.has(key)
        && (inArray || key === 'field' || key === '$field' || key.endsWith('Field'));
      if (exact && slot) this.expression(value, { object: scope.flowNode }, path, true);
      else this.expression(value, scope, path, !TEXT_KEYS.has(key) && !exact || key === 'source' || key === 'condition');
      return;
    }
    if (Array.isArray(value)) {
      value.forEach((v, i) => this.walkFlow(v, scope, `${path}[${i}]`, key, true));
      return;
    }
    if (!isRec(value)) return;
    for (const [k, v] of Object.entries(value)) {
      const at = join(path, k);
      let next = scope;
      if (k === 'config' && isRec(v)) next = { ...scope, flowNode: nodeObject(v), inFieldMap: false, inFilter: false };
      else if (k === 'timeRelative' && isRec(v)) next = { ...scope, flowNode: str(v.object), inFieldMap: false };
      else if (FLOW_FIELD_MAPS.has(k) && !scope.inFieldMap && scope.flowNode !== undefined) {
        next = { ...scope, inFieldMap: true, inFilter: FILTER_KEYS.has(k) };
      } else if (scope.inFieldMap) {
        const keyed = this.namedKey(k, { ...scope, object: scope.flowNode }, at, true);
        next = { ...scope, flowNode: keyed.object ?? undefined };
      }
      this.walkFlow(v, next, at, k);
    }
  }

  /** The object of the records in a `collection` slot, read off the variable it names. */
  private listObject(list: unknown, vars: ReadonlyMap<string, string>, trigger: string | undefined): string | undefined {
    const source = isRec(list) ? str(list.source) : str(list);
    const chain = source?.match(/^[{\s]*((?:[A-Za-z_$][\w$]*)(?:\??\.[A-Za-z_$][\w$]*)*)[}\s]*$/)?.[1];
    if (chain === undefined) return undefined;
    const object = this.chainObject(chain.split(/\??\./), { object: trigger, vars });
    return object ?? undefined;
  }

  // ── The two shapes a name appears in ──

  /** `key` as a field name; answers the scope of what is under it (a reference field in a filter leads to its target). */
  private namedKey(key: string, scope: Scope, path: string, bare: boolean): Scope {
    if (key === this.field || key.endsWith(`.${this.field}`)) this.expression(key, scope, path, bare);
    else if (scope.inFilter && typeof scope.object === 'string') {
      const target = this.referenceTarget(scope.object, key);
      if (target !== undefined) return { ...scope, object: target };
    }
    return scope;
  }

  /** Every read of the field in one text. `bare` = a name with nothing before it is a field of the scope's object. */
  private expression(text: string, scope: Scope, path: string, bare: boolean): void {
    if (!text.includes(this.field) || scope.object === null) return;
    const readable = text.replace(this.indexed, `.${this.field}`).replace(this.quoted, '');
    for (const match of readable.matchAll(this.token)) {
      const chain = (match[1] ?? '').split(/\??\./).filter((s) => s !== '').map((s) => s.replace(/\[.*\]$/, ''));
      if (chain.length === 0) {
        // `x].<field>` and the like: a read off something that is not a plain chain.
        const before = readable[match.index - 1];
        if (before === '.') this.record(path, undefined);
        else if (bare && !(this.isFlow && this.flowBindsName)) this.record(path, scope.object);
        continue;
      }
      if (CONTEXT_ROOTS.has(chain[0]!)) continue;
      const object = this.chainObject(chain, scope);
      if (object !== null) this.record(path, object);
    }
  }

  /** The object a chain ends on: `undefined` when nothing here says, `null` when it is not a record at all. */
  private chainObject(chain: readonly string[], scope: Scope): string | undefined | null {
    const steps = chain[0] === 'vars' ? chain.slice(1) : [...chain];
    const root = steps.shift();
    if (root === undefined) return undefined;
    let object: string | undefined;
    if (scope.vars?.has(root)) object = scope.vars.get(root);
    else if (RECORD_ROOTS.has(root)) object = scope.object ?? undefined;
    else if (typeof scope.object === 'string') object = this.referenceTarget(scope.object, root);
    for (const step of steps) {
      if (object === undefined) return undefined;
      const target = this.referenceTarget(object, step);
      if (target !== undefined) object = target;
      else if (!RESULT_MEMBERS.has(step)) return undefined;
    }
    return object;
  }

  // ── The verdict ──

  private record(path: string, object: string | null | undefined): void {
    if (object === null) return;
    const verdict = this.judge(object);
    if (verdict === undefined) return;
    const key = `${path}|${verdict.object ?? ''}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    this.out.push({ field: this.field, path, ...verdict });
  }

  private judge(object: string | undefined): Pick<RetiredFieldPlace, 'object' | 'status'> | undefined {
    if (object === undefined || object === '*') {
      // No object is named. Where none here has the field the answer is known all
      // the same. Where one has it, a rule over every object works there and
      // matches nothing elsewhere, as it did before.
      if (!this.someObjectHasField()) return { object: object ?? null, status: 'missing' };
      return object === '*' ? undefined : { object: null, status: 'unread' };
    }
    const fields = servedFields(this.objects.getObject(object));
    if (fields === undefined) return { object, status: 'unread' };
    return hasOwn(fields, this.field) ? undefined : { object, status: 'missing' };
  }

  private someObjectHasField(): boolean {
    return this.objects.getAllObjects().some((o) => hasOwn(servedFields(o) ?? {}, this.field));
  }

  private referenceTarget(object: string, field: string): string | undefined {
    const fields = servedFields(this.objects.getObject(object));
    const def = fields !== undefined && hasOwn(fields, field) ? fields[field] : undefined;
    if (!isRec(def)) return undefined;
    return str(def.reference) ?? (def.type === 'user' ? 'sys_user' : undefined);
  }
}

function servedFields(object: unknown): Rec | undefined {
  return isRec(object) && isRec(object.fields) ? object.fields : undefined;
}

function join(path: string, key: string): string {
  return path === '' ? key : `${path}.${key}`;
}

function dataObject(view: unknown): string | undefined {
  return isRec(view) && isRec(view.data) ? str(view.data.object) : undefined;
}

/** A flow node's object. `object` is the older spelling of `objectName` a stored row may still carry. */
function nodeObject(config: Rec): string | undefined {
  return str(config.objectName) ?? str(config.object);
}

/** Every node of a flow in document order, the ones inside a loop, a branch or a try included. */
function collectNodes(value: unknown, out: Rec[]): void {
  if (Array.isArray(value)) {
    for (const v of value) collectNodes(v, out);
    return;
  }
  if (!isRec(value)) return;
  if (typeof value.type === 'string' && (isRec(value.config) || value.id !== undefined)) out.push(value);
  for (const v of Object.values(value)) collectNodes(v, out);
}

/** Does the flow bind a variable called `field` itself: declared, written by an assignment, or asked on a screen? */
function bindsName(flow: Rec, field: string): boolean {
  if (Array.isArray(flow.variables) && flow.variables.some((v) => isRec(v) && v.name === field)) return true;
  const nodes: Rec[] = [];
  collectNodes(flow.nodes, nodes);
  return nodes.some((node) => {
    const config = isRec(node.config) ? node.config : {};
    if ([config.outputVariable, config.iteratorVariable, config.indexVariable].includes(field)) return true;
    if (node.type === 'assignment') return isRec(config.assignments) ? hasOwn(config.assignments, field) : hasOwn(config, field);
    return node.type === 'screen' && Array.isArray(config.fields) && config.fields.some((f) => isRec(f) && f.name === field);
  });
}
