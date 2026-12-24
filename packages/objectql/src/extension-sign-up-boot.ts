// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What the boot does with an object extension that would stop people from being
 * created or signed in (#42788; ruling records 7942120532 and 7950725563 on
 * #42783).
 *
 * `os validate`, `os build` and the install door refuse such an extension. A
 * boot can still meet one: a package built or installed before the refusal, a
 * package registered by code, two packages that break sign-ups only together.
 * The server always starts, without what would stop every sign-up:
 *
 *  - A field whose column is NOT in the database yet is not loaded, and neither
 *    is what reads it (its rules, indexes and placements). No data exists.
 *  - A field whose column IS in the database keeps its data and its pages. Only
 *    the setting that stops the sign-in library is ignored.
 *  - A rule or an index that stops it for every new row is ignored; the fields
 *    it reads stay.
 *  - One of the object's own fields declared again is served as declared, as
 *    before, unless that stops every sign-up. Then only its display properties
 *    are. A narrower limit may stop only some, so it is kept, with a warning.
 *
 * What is ignored is logged at `error` on every boot until the package is fixed, naming
 * the package, the object, the setting and the fix.
 *
 * ## Two judges
 *
 * The settings are judged by `judgeExtensionSignUp`, the judge the other doors
 * ask. What it cannot read off a declaration is tried: the row the sign-in
 * library itself writes ({@link SIGN_UP_ROWS}) goes through the engine's write
 * preview, which stores nothing, on the object with every package merged in. If
 * the preview refuses it, the extensions' defaults, demands and rules are put
 * back one at a time over the object without them, and the one that brings the
 * refusal in is found by what it does.
 *
 * That row is one sample person, and a rule may be there to decide who may sign
 * up: only the company's addresses, only one sign-in method. So a rule is
 * ignored only when all it reads is the same on every new row: fields that
 * extensions add, with a fixed default or none, and that no `beforeInsert` hook
 * may fill. The platform's own hooks do not count, because they fill the
 * platform's own columns. A rule that reads a column of the object, a record a
 * field points to, the person signed in or the time is kept, with a warning.
 *
 * A demand for a value (`required`, `requiredWhen`, `storage.notNull`) is
 * judged on an email sign-up, and is ignored when it stops every one of them.
 * Where its own condition or the field's default reads a column that differs for
 * each person, such as `email`, it may stop only some, so it is kept too. Each
 * demand on a field is judged by itself: one that is kept hides no other.
 *
 * A field that is not loaded refuses every write that names it. So where a
 * `beforeInsert` hook may write it, it is loaded, and only the setting is ignored.
 *
 * ## When
 *
 *  - {@link ExtensionSignUpBoot.settle} with `beforeSchemaSync`, before each
 *    schema sync of the boot: a unique index or a NOT NULL that stops sign-ups
 *    never reaches a database that does not have it.
 *  - {@link ExtensionSignUpBoot.judgeLate}, in the same tick as a registration
 *    after `start()` (a ledger rehydrate, a reload). Such a package passed the
 *    install door or ran before, so its fields are kept. Nothing is tried then:
 *    people are signing up. What was found by trying stays ignored for each
 *    extension that did not change, unless a hook that arrived may now fill what
 *    a rule reads: then the rule is served again.
 *  - {@link ExtensionSignUpBoot.settle} at `kernel:bootstrapped`, once every
 *    plugin has started. A `beforeInsert` hook registered in code is visible
 *    only now. It may fill the field, so what was taken for a missing value is
 *    put back and logged as a warning. The findings are logged here.
 *
 * Every settle starts from the extension as its package wrote it, so a verdict is
 * never built on an earlier one. A boot with nothing to report reads no column.
 */

import {
  judgeExtensionSignUp,
  SIGN_UP_ROWS,
  type ExtensionSignUpFinding,
} from '@objectstack/metadata-protocol';
import { parseCelToAst } from '@objectstack/formula';
import {
  BASE_FIELD_DISPLAY_WHITELIST, isCurrentUserDefaultToken, isExpressionEnvelopeDefault, isNowDefaultToken,
} from '@objectstack/spec/data';
import { StorageNameMapping, SystemFieldName } from '@objectstack/spec/system';
import { hookMatchesObject, hookNamesObject, type HookEntry } from './engine-top-level.js';
import type { ObjectQL } from './engine.js';
import { validateInsertValues } from './validation/record-validator.js';

/** The `managedBy` of an object whose rows the sign-in library writes. */
const SIGN_IN_LIBRARY = 'better-auth';

type Body = Record<string, unknown>;

const isRecord = (v: unknown): v is Body => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The settings of a field a boot may ignore, as the log names them. */
type FieldSetting = 'required' | 'requiredWhen' | 'default' | 'storage.notNull' | 'unique' | 'redeclaration';

/** One thing left out of an extension. */
type Drop =
  | { kind: 'field'; field: string }
  | { kind: 'setting'; field: string; setting: FieldSetting }
  | { kind: 'index'; at: number }
  | { kind: 'rule'; at: number };

/** The end of a warning about what may refuse only some people. */
const KEPT = 'It may refuse only some rows, so the server keeps it. If nobody can sign up, change it.';

const keyOf = (drop: Drop): string => JSON.stringify(drop);

/** What is said about one setting. */
interface Finding {
  message: string;
  rule: ExtensionSignUpFinding['rule'] | 'validation';
  field: string | undefined;
}

/** One setting that stops sign-ups, and what the boot leaves out for it. */
interface Refusal extends Finding {
  drops: Drop[];
}

/** A refusal that only trying the row found: the code and the sentence of what the preview refused. */
interface Tried extends Refusal {
  code: string;
  why: string;
}

/** The settings that ask for a value. The shared judge reports the first one that a field does not meet. */
const DEMANDS: ReadonlySet<string> = new Set<ExtensionSignUpFinding['rule']>(['required', 'required-when', 'not-null']);

/** One package's extension of one managed object. */
interface Entry {
  object: string;
  /** `undefined` for an extension the host registered under no package. */
  packageId: string | undefined;
  priority: number;
  /** The extension as the package wrote it. */
  original: Body;
  /** The contribution now in the registry: `original` itself, or what was put in its place. */
  served: unknown;
  /** `keyOf` of each drop in `served`. */
  drops: Map<string, Drop>;
  /** The drops at the last settle, joined. */
  settled: string;
  refusals: Refusal[];
  warnings: Finding[];
  /** What trying the row found at the last settle: kept while the extension does not change. */
  tried: Tried[];
  /** The object's own fields declared again, which are ignored only if trying shows that they stop sign-ups. */
  redeclared: Map<string, Finding>;
  /** Fields not loaded: they have no column. */
  notLoaded: Set<string>;
  /** Whether a schema sync has seen this entry: after it, an absent column says nothing. */
  synced: boolean;
}

export interface ExtensionSignUpLogger {
  error(message: string, error?: Error, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
}

const fieldEntries = (body: unknown): Array<[string, Body]> => {
  const fields = isRecord(body) ? body.fields : undefined;
  if (Array.isArray(fields)) {
    return fields.filter((f): f is Body => isRecord(f) && typeof f.name === 'string').map((f) => [f.name as string, f]);
  }
  return isRecord(fields) ? Object.entries(fields).filter((e): e is [string, Body] => isRecord(e[1])) : [];
};

const listOf = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** Whether `body` names `field` anywhere, as a whole word. */
const reads = (body: unknown, field: string): boolean =>
  new RegExp(`(?<![A-Za-z0-9_])${field.replace(/[^A-Za-z0-9_]/g, '\\$&')}(?![A-Za-z0-9_])`).test(JSON.stringify(body) ?? '');

/**
 * The functions whose answer depends on their arguments alone. Any other call,
 * `now()` for one, may answer differently for the next person.
 */
const PURE_CALLS: ReadonlySet<string> = new Set([
  'has', 'size', 'string', 'int', 'double', 'bool', 'timestamp', 'duration', 'date', 'datetime', 'isoDate', 'isoDatetime',
  'daysBetween', 'addDays', 'addMonths', 'abs', 'round', 'floor', 'ceil', 'min', 'max', 'upper', 'lower', 'trim', 'contains',
  'startsWith', 'endsWith', 'matches', 'joinNonEmpty', 'isBlank', 'isEmpty', 'coalesce', 'len',
]);

/** What a CEL condition or default reads: fields of `record`, and anything else that is not the same for every new row. */
interface ExpressionReads {
  fields: Set<string>;
  others: Set<string>;
}

function readsOfExpression(expression: unknown): ExpressionReads {
  const out: ExpressionReads = { fields: new Set(), others: new Set() };
  const source = typeof expression === 'string' ? expression : isRecord(expression) ? expression.source : undefined;
  const dialect = isRecord(expression) ? expression.dialect ?? 'cel' : 'cel';
  const ast = typeof source === 'string' && dialect === 'cel' ? parseCelToAst(source) : null;
  if (ast === null) {
    out.others.add('an expression that cannot be read');
    return out;
  }
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) { node.forEach(walk); return; }
    if (!isRecord(node) || typeof node.op !== 'string') return;
    const { op, args } = node as { op: string; args: unknown };
    if (op === 'id') {
      // `previous` is null on every new row. A bare `record` hands over every column.
      if (args !== 'previous') out.others.add(args === 'record' ? 'the whole record' : `'${String(args)}'`);
      return;
    }
    if ((op === '.' || op === '.?' || op === '[]' || op === '[?]') && Array.isArray(args)) {
      const [from, key] = args as [unknown, unknown];
      const name = isRecord(key) && key.op === 'value' ? key.args : key;
      if (isRecord(from) && from.op === 'id' && from.args === 'record' && typeof name === 'string') {
        out.fields.add(name);
        return;
      }
      walk(from);
      walk(key);
      // The field may be the same for everyone, and what it points to can change any time.
      const inner = isRecord(from) && Array.isArray(from.args) ? from.args as unknown[] : [];
      if (isRecord(inner[0]) && inner[0].op === 'id' && inner[0].args === 'record' && typeof inner[1] === 'string') {
        out.others.add(`what '${inner[1]}' points to`);
      }
      return;
    }
    if (op === 'call' && Array.isArray(args) && !PURE_CALLS.has(String(args[0]))) out.others.add(`\`${String(args[0])}()\``);
    walk(args);
  };
  walk(ast);
  return out;
}

/** The columns the engine stamps on an insert, whoever declares them. */
const STAMPED: ReadonlySet<string> = new Set(Object.values(SystemFieldName));

/**
 * The ids the platform binds its own hooks under. Every install door refuses
 * another package an id below `com.objectstack.`, but `registerHook` takes any id,
 * so host code that binds a hook under `plugin-NAME:` or the like counts as the
 * platform. An id not covered here counts as an app's, which keeps the rule.
 */
const isPlatformHook = (id: string | undefined): boolean =>
  id !== undefined && /^(com\.objectstack\.|(sys|objectql|(plugin|service)-[a-z-]+):)/.test(id);

/** What a validation rule reads, its nested rules included. */
function readsOfRule(rule: unknown): ExpressionReads {
  if (!isRecord(rule)) return { fields: new Set(), others: new Set() };
  switch (rule.type) {
    case 'script':
    case 'cross_field':
      return readsOfExpression(rule.condition);
    case 'state_machine':
    case 'format':
    case 'json_schema':
      return { fields: new Set([String(rule.field)]), others: new Set() };
    case 'conditional': {
      const parts = [readsOfExpression(rule.when), readsOfRule(rule.then), readsOfRule(rule.otherwise)];
      return { fields: new Set(parts.flatMap((p) => [...p.fields])), others: new Set(parts.flatMap((p) => [...p.others])) };
    }
    default:
      return { fields: new Set(), others: new Set([`a rule of type '${String(rule.type)}'`]) };
  }
}

/** The refusals that hold for every value of the kind a column carries, or for no value at all: not for one sample. */
const WHOLE_KIND: ReadonlySet<string> = new Set([
  'required', 'invalid_type', 'invalid_number', 'invalid_boolean', 'invalid_date', 'invalid_time',
]);

const without = (body: Body, ...keys: string[]): Body =>
  Object.fromEntries(Object.entries(body).filter(([k]) => !keys.includes(k)));

/** `field` with `setting` ignored. */
function ignoring(field: Body, setting: FieldSetting, ownerField: Body | undefined): Body {
  switch (setting) {
    case 'default': {
      // Written as empty, not left out: the column may carry the old default
      // in the database, which would fill a row that leaves the field out.
      const out: Body = { ...field, defaultValue: { dialect: 'cel', source: 'null' } };
      if (Array.isArray(out.options)) out.options = out.options.map((o) => (isRecord(o) ? without(o, 'default') : o));
      return out;
    }
    case 'storage.notNull':
      return { ...field, storage: without(field.storage as Body, 'notNull') };
    case 'redeclaration': {
      // The owner's field, with what an extension may change on it.
      const shown = Object.entries(field).filter(([k]) => (BASE_FIELD_DISPLAY_WHITELIST.field as readonly string[]).includes(k));
      return { ...ownerField, ...Object.fromEntries(shown) };
    }
    default:
      return without(field, setting);
  }
}

/** Judges the extensions of the sign-in library's objects at boot, and serves each without what stops sign-ups. */
export class ExtensionSignUpBoot {
  private readonly entries = new Map<string, Entry>();
  private readonly columns = new Map<string, ReadonlySet<string> | undefined>();
  private readonly logged = new Set<string>();

  constructor(private readonly ql: ObjectQL, private readonly logger: ExtensionSignUpLogger) {}

  /**
   * Judge every extension by its settings, then by trying the sign-in library's
   * own row, and serve what is left. Answers the packages whose served
   * extension changed since the last settle. The caller runs it only before the
   * socket opens: while it tries, the object is briefly served without its
   * extensions' rules.
   */
  async settle(options: { beforeSchemaSync: boolean }): Promise<Array<{ object: string; packageId: string | undefined }>> {
    const byObject = this.collect();
    for (const [object, entries] of byObject) {
      for (const entry of entries) {
        entry.tried = [];
        this.judge(entry, entries);
      }
      await this.decideLoading(object, entries, options.beforeSchemaSync);
      for (const entry of entries) this.serve(entry);
      await this.tryRow(object, entries, options.beforeSchemaSync);
      this.noteLoaded(entries);
      if (options.beforeSchemaSync) for (const entry of entries) entry.synced = true;
    }
    const changed: Array<{ object: string; packageId: string | undefined }> = [];
    for (const entry of [...byObject.values()].flat()) {
      const now = [...entry.drops.keys()].join();
      if (now !== entry.settled) changed.push({ object: entry.object, packageId: entry.packageId });
      entry.settled = now;
    }
    return changed;
  }

  /**
   * Judge what registered after `start()` by its settings alone, in the same
   * tick, before its schema sync. Every field is kept. What only trying finds is
   * found by the {@link settle} at the end of the boot, or by the next boot. What
   * it found before stays ignored, unless what arrived may make it stop only
   * some people.
   */
  judgeLate(): void {
    for (const [object, entries] of this.collect()) {
      for (const entry of entries) {
        this.judge(entry, entries);
        for (const found of entry.tried) {
          // What arrived since may fill or change what the rule reads.
          const reads = this.variesWith(entries, entry, found.drops[0]!, found.code);
          if (reads.length === 0) this.refuse(entry, found, found.drops);
          else entry.warnings.push(this.keptFinding(entry, found.drops[0]!, found.why, reads));
        }
      }
      this.dropReaders(object, entries);
      this.noteLoaded(entries);
      for (const entry of entries) this.serve(entry);
    }
  }

  /** Log every finding once: at the end of the boot, and again only for what a later registration brings. */
  report(): void {
    for (const entry of this.entries.values()) {
      const meta = { packageId: entry.packageId, object: entry.object };
      for (const refusal of entry.refusals) {
        const from = entry.packageId === undefined || refusal.message.includes(`'${entry.packageId}'`) ? '' : `Package '${entry.packageId}': `;
        const filled = DEMANDS.has(refusal.rule) && this.mayBeHooked(entry.object)
          ? ' A `beforeInsert` hook outside this package runs for this object: if it fills the field, people can sign up, and it goes on filling it.'
          : '';
        const line = `[ObjectQLPlugin] ${from}${refusal.message}${filled} ${this.outcome(entry, refusal)}`;
        if (this.logged.has(line)) continue;
        this.logged.add(line);
        this.logger.error(line, undefined, {
          ...meta, rule: refusal.rule, ...(refusal.field ? { field: refusal.field } : {}),
        });
      }
      for (const { message, rule, field } of entry.warnings) {
        if (field !== undefined && entry.drops.has(keyOf({ kind: 'field', field }))) continue;
        const line = `[ObjectQLPlugin] ${message}`;
        if (this.logged.has(line)) continue;
        this.logged.add(line);
        this.logger.warn(line, { ...meta, rule, ...(field ? { field } : {}) });
      }
    }
  }

  // ── Entries ──────────────────────────────────────────────────────────

  private entryKey(e: { object: string; packageId: string | undefined }): string {
    return `${e.object}\u0000${e.packageId ?? ''}`;
  }

  /**
   * The extensions of every object the sign-in library manages. A contribution
   * registered anew is a new entry; one with the same content (a reload, a
   * reinstall of the same version) keeps what trying found.
   */
  private collect(): Map<string, Entry[]> {
    const out = new Map<string, Entry[]>();
    const seen = new Set<string>();
    const { registry } = this.ql;
    for (const { name: object } of registry.getAllObjects()) {
      const contributors = registry.getObjectContributors(object).filter((c) => c.ownership === 'extend');
      if (contributors.length === 0 || this.ownerOf(object)?.managedBy !== SIGN_IN_LIBRARY) continue;
      out.set(object, contributors.map((c) => {
        const key = this.entryKey({ object, packageId: c.packageId });
        seen.add(key);
        let entry = this.entries.get(key);
        if (!entry || entry.served !== c.definition) {
          const unchanged = entry !== undefined && JSON.stringify(entry.original) === JSON.stringify(c.definition);
          entry = {
            object, packageId: c.packageId, priority: c.priority,
            original: c.definition as unknown as Body, served: c.definition,
            drops: new Map(), settled: '', refusals: [], warnings: [],
            tried: unchanged ? entry!.tried : [], redeclared: new Map(), notLoaded: new Set(), synced: false,
          };
          this.entries.set(key, entry);
        }
        return entry;
      }));
    }
    for (const key of [...this.entries.keys()]) if (!seen.has(key)) this.entries.delete(key);
    return out;
  }

  private ownerOf(object: string): Body | undefined {
    return this.ql.registry.getObjectOwner(object)?.definition as unknown as Body | undefined;
  }

  // ── The settings ─────────────────────────────────────────────────────

  /** Run the shared judge over `entry`, leaving out what it refuses until it refuses nothing more. */
  private judge(entry: Entry, entries: readonly Entry[]): void {
    entry.drops = new Map();
    entry.refusals = [];
    entry.redeclared = new Map();
    const owner = this.ownerOf(entry.object);
    const hooks = this.beforeInsertHooksOf(entry);
    const demands: Finding[] = [];
    const aside = new Set<string>();
    // A demand that is kept is set aside while the rest is judged, so that the next one on its field shows.
    const setAside = (finding: ExtensionSignUpFinding, message = finding.message): void => {
      if (!demands.some((known) => known.field === finding.field)) demands.push({ ...finding, message });
      const drop = this.dropFor(entry, finding);
      aside.add(keyOf(drop));
      entry.drops.set(keyOf(drop), drop);
    };
    for (;;) {
      const before = aside.size;
      const verdict = judgeExtensionSignUp({
        packageId: entry.packageId,
        objectExtensions: [{ ...this.leaveOut(entry, true), extend: entry.object }],
        hooks,
        ownerOf: () => ({ packageId: this.ql.registry.getObjectOwner(entry.object)?.packageId, definition: owner }),
        checkValues: validateInsertValues,
      });
      entry.warnings = verdict.warnings.filter((finding) => !DEMANDS.has(finding.rule));
      for (const finding of verdict.warnings) if (DEMANDS.has(finding.rule)) setAside(finding);
      const found = verdict.refusals
        .filter((finding) => {
          if (finding.rule !== 'redeclared-owner-field') {
            if (this.stopsEverySignUp(entries, entry, finding)) return true;
            const message = `${finding.message} ${KEPT}`;
            if (DEMANDS.has(finding.rule)) setAside(finding, message);
            else entry.warnings.push({ ...finding, message });
            return false;
          }
          // The other doors refuse it as it is. A running app may live with it, so here what it does decides.
          const stops = this.redeclarationStops(entries, entry, finding.field!);
          if (stops === true) return true;
          if (stops === 'may') entry.warnings.push({ ...finding, message: `${finding.message} ${KEPT}` });
          else entry.redeclared.set(finding.field!, finding);
          return false;
        })
        .map((finding) => ({ finding, drop: this.dropFor(entry, finding) }))
        .filter(({ drop }) => !entry.drops.has(keyOf(drop)));
      for (const { finding, drop } of found) this.refuse(entry, finding, [drop]);
      if (found.length === 0 && aside.size === before) break;
    }
    for (const key of aside) entry.drops.delete(key);
    entry.warnings.unshift(...demands);
  }

  /** Leave `drops` out for `finding`. One line per field: a second setting refused once the first is ignored joins its line. */
  private refuse(entry: Entry, { message, rule, field }: Finding, drops: readonly Drop[]): void {
    const fresh = drops.filter((drop) => !entry.drops.has(keyOf(drop)));
    if (fresh.length === 0) return;
    for (const drop of fresh) entry.drops.set(keyOf(drop), drop);
    const known = field === undefined ? undefined : entry.refusals.find((r) => r.field === field);
    if (known) known.drops.push(...fresh);
    else entry.refusals.push({ message, rule, field, drops: [...fresh] });
  }

  /**
   * Whether declaring the object's own `field` again asks for a value the
   * sign-in library leaves out, or makes a value that every new row shares
   * unique: the settings the row preview does not see. `'may'` where the
   * library's row is not recorded, so nobody can say. `undefined`: trying decides.
   */
  private redeclarationStops(entries: readonly Entry[], entry: Entry, field: string): true | 'may' | undefined {
    const again = new Map(fieldEntries(entry.original)).get(field)!;
    const own = new Map(fieldEntries(this.ownerOf(entry.object))).get(field)!;
    const notNull = (body: Body): boolean => isRecord(body.storage) && body.storage.notNull === true;
    const row = SIGN_UP_ROWS[entry.object];
    const written = row?.[field];
    const { defaultValue } = again;
    const fixed = defaultValue !== undefined && defaultValue !== null && this.defaultReads(entry.object, field, again).length === 0;
    if (again.unique && !own.unique && (written ? written.constant : fixed)) return true;
    const demands = (again.required === true && own.required !== true && this.demandReads(entries, entry, field, 'required').length === 0) || (notNull(again) && !notNull(own))
      || (!row && again.requiredWhen !== undefined && own.requiredWhen === undefined);
    const filled = written !== undefined || (defaultValue !== undefined && defaultValue !== null && !isCurrentUserDefaultToken(defaultValue));
    if (!demands || filled) return undefined;
    return row ? true : 'may';
  }

  /** Whether what the shared judge found on one row holds for every email sign-up. */
  private stopsEverySignUp(entries: readonly Entry[], entry: Entry, finding: ExtensionSignUpFinding): boolean {
    const drop = this.dropFor(entry, finding);
    if (DEMANDS.has(finding.rule) && drop.kind === 'setting') return this.demandReads(entries, entry, drop.field, drop.setting).length === 0;
    if (finding.rule !== 'unique') return true;
    // Leaving a default out takes nothing from a hook that fills the field. Leaving `unique` out does.
    if (drop.kind === 'setting' && drop.setting === 'default') return true;
    const owned = new Set(fieldEntries(this.ownerOf(entry.object)).map(([name]) => name));
    return (finding.index ?? [finding.field!]).every((name) => owned.has(name) || this.sameOnEveryRow(entry.object, name, entries));
  }

  /** What the demand `setting` makes for a value of `field` varies with, from one email sign-up to the next. */
  private demandReads(entries: readonly Entry[], entry: Entry, field: string, setting: FieldSetting): string[] {
    const { object } = entry;
    const body = new Map(fieldEntries(entry.original)).get(field)!;
    const own = new Map(fieldEntries(this.ownerOf(object)));
    const sameOnSignUp = (name: string): boolean => {
      if (!own.has(name)) return this.sameOnEveryRow(object, name, entries);
      return SIGN_UP_ROWS[object]?.[name]?.constant ?? this.defaultReads(object, name, own.get(name)!, entries).length === 0;
    };
    const conditions = [
      setting === 'required' ? body.visibleWhen : setting === 'requiredWhen' ? body.requiredWhen : undefined,
      isExpressionEnvelopeDefault(body.defaultValue) ? body.defaultValue : undefined,
    ].filter((c) => c !== undefined && c !== null).map(readsOfExpression);
    return [
      ...new Set(conditions.flatMap(({ fields, others }) => [...[...fields].filter((name) => !sameOnSignUp(name)).map((name) => `'${name}'`), ...others])),
    ];
  }

  /** What to leave out for one finding of the shared judge. */
  private dropFor(entry: Entry, finding: ExtensionSignUpFinding): Drop {
    const fields = new Map(fieldEntries(entry.original));
    const owned = new Set(fieldEntries(this.ownerOf(entry.object)).map(([name]) => name));
    // Without its default the field is empty on a new row, and empty values
    // never collide. The unique index stays true to its declaration, so nothing
    // is left behind in the database. Not where the column refuses an empty value.
    const canBeEmpty = (name: string): boolean => {
      const body = fields.get(name);
      return body !== undefined && !(isRecord(body.storage) && body.storage.notNull === true);
    };
    if (finding.field === undefined) {
      const own = finding.index?.find((name) => !owned.has(name) && canBeEmpty(name));
      return own === undefined
        ? { kind: 'index', at: Number(/\.indexes\[(\d+)\]$/.exec(finding.path)![1]) }
        : { kind: 'setting', field: own, setting: 'default' };
    }
    const settings: Record<string, FieldSetting> = {
      required: 'required',
      'required-when': 'requiredWhen',
      'default-refused': 'default',
      'not-null': 'storage.notNull',
      unique: canBeEmpty(finding.field) ? 'default' : 'unique',
      'redeclared-owner-field': 'redeclaration',
    };
    return { kind: 'setting', field: finding.field, setting: settings[finding.rule]! };
  }

  /**
   * The package's hooks that run before a row of the object is created:
   * declared, or registered in code. A code hook that names no package counts
   * for every extension of the object it names, because it may be theirs.
   */
  private beforeInsertHooksOf(entry: Entry): unknown[] {
    const { registry } = this.ql;
    const declared = listOf(((entry.packageId === undefined ? undefined : registry.getPackage(entry.packageId)) as { manifest?: { hooks?: unknown } } | undefined)?.manifest?.hooks);
    return [
      ...declared,
      ...this.boundBeforeInsert()
        .filter((hook) => (hook.packageId === undefined ? hookNamesObject(hook, entry.object) : hook.packageId === entry.packageId && hookMatchesObject(hook, entry.object)))
        .map((hook) => ({ name: hook.hookName ?? 'registered in code', object: entry.object, events: ['beforeInsert'] })),
    ];
  }

  /**
   * Whether any package but the platform's has a `beforeInsert` hook that runs
   * for the object, declared or registered in code. Which fields it fills cannot
   * be seen.
   */
  private mayBeHooked(object: string): boolean {
    return this.boundBeforeInsert().some((hook) => !isPlatformHook(hook.packageId) && hookMatchesObject(hook, object))
      || this.ql.registry.getAllPackages().some(({ manifest }) => !isPlatformHook(manifest.id)
        && listOf((manifest as { hooks?: unknown }).hooks).some((hook) => judgesHook(hook, object)));
  }

  private boundBeforeInsert(): readonly HookEntry[] {
    return (this.ql as unknown as { hooks: Map<string, HookEntry[]> }).hooks.get('beforeInsert') ?? [];
  }

  // ── Loaded or not ────────────────────────────────────────────────────

  /** A refused field whose column does not exist yet is not loaded, and neither is what reads it. */
  private async decideLoading(object: string, entries: readonly Entry[], beforeSchemaSync: boolean): Promise<void> {
    for (const entry of entries) {
      for (const refusal of entry.refusals) {
        const setting = refusal.drops.find((d) => d.kind === 'setting');
        if (setting?.kind !== 'setting' || setting.setting === 'redeclaration') continue;
        const { field } = setting;
        if (!entry.synced && beforeSchemaSync) {
          const columns = await this.columnsOf(object);
          if (columns !== undefined && !columns.has(field)) entry.notLoaded.add(field);
        }
      }
    }
    this.dropReaders(object, entries);
  }

  /** A field that is served gets its column, and may get values: from then on it stays, whatever is refused later. */
  private noteLoaded(entries: readonly Entry[]): void {
    for (const entry of entries) {
      for (const field of entry.notLoaded) if (!entry.drops.has(keyOf({ kind: 'field', field }))) entry.notLoaded.delete(field);
    }
  }

  /** Leave out each field that is not loaded while it is still refused, and what reads it in any package's extension. */
  private dropReaders(object: string, entries: readonly Entry[]): void {
    // A hook that writes a field the object does not have would stop every sign-up by itself.
    if (this.mayBeHooked(object)) return;
    const gone = new Set<string>();
    for (const entry of entries) {
      for (const refusal of entry.refusals) {
        for (const drop of refusal.drops) {
          if (drop.kind === 'setting' && entry.notLoaded.has(drop.field)) gone.add(drop.field);
        }
      }
    }
    if (gone.size === 0) return;
    const add = (entry: Entry, drop: Drop): void => { entry.drops.set(keyOf(drop), drop); };
    const owned = new Set(fieldEntries(this.ownerOf(object)).map(([name]) => name));
    for (const field of gone) {
      for (const entry of entries) {
        for (const [name, body] of fieldEntries(entry.original)) {
          if (name === field) {
            if (entry.notLoaded.has(field)) add(entry, { kind: 'field', field });
          } else if (!owned.has(name) && body.requiredWhen !== undefined && reads(body.requiredWhen, field)) {
            add(entry, { kind: 'setting', field: name, setting: 'requiredWhen' });
          }
        }
        listOf(entry.original.indexes).forEach((index, at) => {
          if (isRecord(index) && listOf(index.fields).includes(field)) add(entry, { kind: 'index', at });
        });
        listOf(entry.original.validations).forEach((rule, at) => {
          if (reads(rule, field)) add(entry, { kind: 'rule', at });
        });
      }
    }
  }

  /** The object's columns in the database now; `undefined` when the driver cannot say. Read once per boot. */
  private async columnsOf(object: string): Promise<ReadonlySet<string> | undefined> {
    if (!this.columns.has(object)) {
      const driver = this.ql.getDriverForObject(object) as { listPhysicalColumns?: (table: string) => Promise<string[]> } | undefined;
      let columns: ReadonlySet<string> | undefined;
      try {
        const table = StorageNameMapping.resolveTableName(this.ql.registry.getObject(object)!);
        const listed = await driver?.listPhysicalColumns?.(table);
        columns = listed && new Set(listed);
      } catch {
        // Unknown, so the field is kept and only its setting is ignored: that loses nothing.
        columns = undefined;
      }
      this.columns.set(object, columns);
    }
    return this.columns.get(object);
  }

  // ── Trying ───────────────────────────────────────────────────────────

  /** What the write preview refuses of the row the sign-in library writes, on the object as it is served now. */
  private async refusedOf(object: string, row: Body): Promise<Map<string, { code: string; message: string }>> {
    try {
      // [#44465] `skipAutomations`: a blank an app's hook may fill is answered as
      // a refusal here, since `tryRow` weighs the packages' hooks itself.
      const { results } = await this.ql.validate(object, row, { mode: 'insert', context: { isSystem: true, skipAutomations: true } });
      return new Map((results[0]?.errors ?? []).map((e) => [JSON.stringify([e.field, e.code, e.message]), { code: e.code, message: e.message }]));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return new Map([[message, { code: '', message }]]);
    }
  }

  /**
   * Try the sign-in library's own row, and ignore each setting or rule that
   * makes the server refuse every such row. What the object refuses with none of
   * its extensions' settings is not an extension's doing, and is not reported here.
   */
  private async tryRow(object: string, entries: readonly Entry[], beforeSchemaSync: boolean): Promise<void> {
    const written = SIGN_UP_ROWS[object];
    if (!written) return;
    const row = Object.fromEntries(Object.entries(written).map(([name, v]) => [name, v.value]));
    if ((await this.refusedOf(object, row)).size === 0) return;

    // Fields declared again and defaults first, then what demands a value, then the rules that read them.
    const candidates = [
      ...entries.flatMap((entry) => [...entry.redeclared.keys()].map((field) =>
        ({ entry, drop: { kind: 'setting', field, setting: 'redeclaration' } as Drop }))),
      ...this.candidates(entries, (body) => (body.defaultValue !== undefined || Array.isArray(body.options) ? ['default'] : [])),
      ...this.candidates(entries, (body) => (['required', 'requiredWhen'] as const).filter((s) => body[s] !== undefined)),
      ...entries.flatMap((entry) => listOf(entry.original.validations).map((_, at) => ({ entry, drop: { kind: 'rule', at } as Drop }))),
    ].filter(({ entry, drop }) => !entry.drops.has(keyOf(drop)) && !(drop.kind === 'setting' && entry.drops.has(keyOf({ kind: 'field', field: drop.field }))));
    for (const { entry, drop } of candidates) entry.drops.set(keyOf(drop), drop);
    for (const entry of entries) this.serve(entry);
    const base = await this.refusedOf(object, row);

    const kept: Array<{ entry: Entry; drop: Drop }> = [];
    for (const { entry, drop } of candidates) {
      entry.drops.delete(keyOf(drop));
      this.serve(entry);
      const refused = [...(await this.refusedOf(object, row))].find(([key]) => !base.has(key))?.[1];
      if (refused === undefined) continue;
      const { code, message: why } = refused;
      entry.drops.set(keyOf(drop), drop);
      this.serve(entry);
      const finding = this.triedFinding(entry, drop, why);
      const reads = this.variesWith(entries, entry, drop, code);
      if (reads.length > 0) {
        // It refuses this person, and may let the next one in: a restriction that works is never switched off.
        kept.push({ entry, drop });
        if (drop.kind === 'rule' || !entry.warnings.some((w) => w.field === finding.field)) entry.warnings.push(this.keptFinding(entry, drop, why, reads));
        continue;
      }
      if (!(drop.kind === 'setting' && drop.setting === 'redeclaration') && this.beforeInsertHooksOf(entry).some((h) => judgesHook(h, object))) {
        // The preview runs no hook, and this package's own may fill what is missing.
        kept.push({ entry, drop });
        if (!entry.warnings.some((w) => w.field !== undefined && w.field === finding.field)) entry.warnings.push(finding);
        continue;
      }
      entry.drops.delete(keyOf(drop));
      this.refuse(entry, finding, [drop]);
      entry.tried.push({ ...finding, drops: [drop], why, code });
    }
    for (const { entry, drop } of kept) entry.drops.delete(keyOf(drop));
    await this.decideLoading(object, entries, beforeSchemaSync);
    for (const entry of entries) this.serve(entry);
  }

  private candidates(entries: readonly Entry[], settingsOf: (body: Body) => FieldSetting[]): Array<{ entry: Entry; drop: Drop }> {
    const owned = new Set(entries.flatMap((entry) => fieldEntries(this.ownerOf(entry.object)).map(([name]) => name)));
    return entries.flatMap((entry) => fieldEntries(entry.original).filter(([field]) => !owned.has(field)).flatMap(([field, body]) =>
      settingsOf(body).map((setting) => ({ entry, drop: { kind: 'setting', field, setting } as Drop }))));
  }

  /**
   * What makes a tried refusal hold for this row and perhaps not for the next
   * one, in words. Empty: every new row is refused.
   */
  private variesWith(entries: readonly Entry[], entry: Entry, drop: Drop, code: string): string[] {
    const { object } = entry;
    if (drop.kind === 'rule') {
      const { fields, others } = readsOfRule(listOf(entry.original.validations)[drop.at]);
      return [...[...fields].filter((name) => !this.sameOnEveryRow(object, name, entries)).map((name) => `'${name}'`), ...others];
    }
    if (drop.kind !== 'setting') return [];
    const again = new Map(fieldEntries(entry.original)).get(drop.field)!;
    if (drop.setting === 'default') return this.defaultReads(object, drop.field, again, entries);
    if (drop.setting === 'required' || drop.setting === 'requiredWhen') return this.demandReads(entries, entry, drop.field, drop.setting);
    if (code === 'required') {
      // Which of the two refused is not said. One that is the same for everyone may be it, and then nobody can sign up.
      const asked = (['required', 'requiredWhen'] as const).filter((s) => again[s] !== undefined && again[s] !== false)
        .map((s) => this.demandReads(entries, entry, drop.field, s));
      return asked.some((reads) => reads.length === 0) ? [] : [...new Set(asked.flat())];
    }
    if (drop.setting !== 'redeclaration' || WHOLE_KIND.has(code)) return [];
    const written = SIGN_UP_ROWS[object]?.[drop.field] !== undefined;
    return written || this.defaultReads(object, drop.field, again, entries).length > 0 ? [`'${drop.field}'`] : [];
  }

  /** Whether `field` has the same value on every row the sign-in library creates. */
  private sameOnEveryRow(object: string, field: string, entries: readonly Entry[], seen: ReadonlySet<string> = new Set()): boolean {
    // The library may write any column of the object, on one way in or another.
    if (STAMPED.has(field) || fieldEntries(this.ownerOf(object)).some(([name]) => name === field)) return false;
    const declaring = entries.filter((entry) => fieldEntries(entry.original).some(([name]) => name === field));
    // The preview runs no hook, and one may fill the field differently for each person.
    if (declaring.some((entry) => this.beforeInsertHooksOf(entry).some((h) => judgesHook(h, object)))) return false;
    if (this.mayBeHooked(object)) return false;
    // Not a field at all, so every read of it answers the same; or a column the platform adds and fills.
    if (declaring.length === 0) return !fieldEntries(this.ql.registry.getObject(object)).some(([name]) => name === field);
    return declaring.every((entry) => this.defaultReads(object, field, new Map(fieldEntries(entry.original)).get(field)!, entries, seen).length === 0);
  }

  /** What the value of a field nobody writes varies with. Empty: it is the same on every new row. */
  private defaultReads(object: string, field: string, body: Body, entries: readonly Entry[] = [], seen: ReadonlySet<string> = new Set()): string[] {
    const itself = [`'${field}'`];
    if (seen.has(field) || body.expression !== undefined || ['autonumber', 'summary', 'formula'].includes(String(body.type))) return itself;
    const { defaultValue } = body;
    if (isCurrentUserDefaultToken(defaultValue) || isNowDefaultToken(defaultValue)) return itself;
    if (!isExpressionEnvelopeDefault(defaultValue)) return [];
    const { fields, others } = readsOfExpression(defaultValue);
    const visited = new Set([...seen, field]);
    return others.size > 0 || [...fields].some((name) => !this.sameOnEveryRow(object, name, entries, visited)) ? itself : [];
  }

  /** What is said about a setting or rule that refuses the tried row and is kept. */
  private keptFinding(entry: Entry, drop: Drop, why: string, reads: readonly string[]): Finding {
    const tried = `The server refuses the row tried for a new '${entry.object}' (${why.replace(/\.$/, '')}).`;
    if (drop.kind === 'setting' && drop.setting === 'redeclaration') {
      const finding = entry.redeclared.get(drop.field)!;
      return { ...finding, message: `${finding.message} ${tried} ${KEPT}` };
    }
    const { rule, field } = this.triedFinding(entry, drop, why);
    const what = drop.kind === 'rule' ? `validation rule ${this.ruleName(entry, drop.at)}` : `field '${field}'`;
    return {
      rule, field,
      message: `Extension ${what} ${this.on(entry)} may stop people from signing up. ${tried} It depends on ${reads.join(', ')}. ${KEPT}`,
    };
  }

  private on(entry: Entry): string {
    return `on object '${entry.object}'${entry.packageId === undefined ? '' : ` (package '${entry.packageId}')`}`;
  }

  private ruleName(entry: Entry, at: number): string {
    const body = listOf(entry.original.validations)[at];
    return isRecord(body) && typeof body.name === 'string' ? `'${body.name}'` : 'without a name';
  }

  private triedFinding(entry: Entry, drop: Drop, why: string): Finding {
    const on = this.on(entry);
    const stops = `The server refuses the '${entry.object}' row the sign-in library writes (${why.replace(/\.$/, '')}), so no such row could be created.`;
    if (drop.kind === 'setting' && drop.setting === 'redeclaration') return entry.redeclared.get(drop.field)!;
    if (drop.kind === 'setting') {
      const rule = drop.setting === 'default' ? 'default-refused' : drop.setting === 'required' ? 'required' : 'required-when';
      return {
        rule, field: drop.field,
        message: `Extension field '${drop.field}' ${on} has a \`${drop.setting === 'default' ? 'defaultValue' : drop.setting}\` that a new row cannot meet: `
          + `change it, or give the field a default that every rule accepts. ${stops}`,
      };
    }
    const name = this.ruleName(entry, drop.kind === 'rule' ? drop.at : -1);
    return {
      rule: 'validation', field: undefined,
      message: `Extension validation rule ${name} ${on} refuses every new row: change it so that a new row passes. ${stops}`,
    };
  }

  // ── Serving ──────────────────────────────────────────────────────────

  /** The extension without its drops. `placeholders` keeps list positions, so a path still points into the original. */
  private leaveOut(entry: Entry, placeholders = false): Body {
    const { original, drops } = entry;
    if (drops.size === 0) return original;
    const has = (drop: Drop): boolean => drops.has(keyOf(drop));
    const owner = new Map(fieldEntries(this.ownerOf(entry.object)));
    const fields = fieldEntries(original)
      .filter(([field]) => !has({ kind: 'field', field }))
      .map(([field, body]): [string, Body] => {
        let out = body;
        for (const drop of drops.values()) {
          if (drop.kind === 'setting' && drop.field === field) out = ignoring(out, drop.setting, owner.get(field));
        }
        return [field, out];
      });
    const list = (key: 'indexes' | 'validations', kind: 'index' | 'rule'): Body => {
      const items = original[key];
      if (!Array.isArray(items)) return {};
      return { [key]: placeholders ? items.map((v, at) => (has({ kind, at }) ? null : v)) : items.filter((_, at) => !has({ kind, at })) };
    };
    const gone = [...drops.values()].flatMap((d) => (d.kind === 'field' ? [d.field] : []));
    const place = Array.isArray(original.place) && gone.length > 0
      ? { place: original.place.flatMap((p) => placementWithout(p, gone)) }
      : {};
    return {
      ...original,
      ...(original.fields === undefined ? {} : { fields: Array.isArray(original.fields) ? fields.map(([, body]) => body) : Object.fromEntries(fields) }),
      ...list('indexes', 'index'),
      ...list('validations', 'rule'),
      ...place,
    };
  }

  /** Put the extension, without its drops, in the registry in place of what is there. */
  private serve(entry: Entry): void {
    if (entry.drops.size === 0 && entry.served === entry.original) return;
    const { registry } = this.ql;
    registry.registerObject({ ...this.leaveOut(entry) } as never, entry.packageId as string, undefined, 'extend', entry.priority);
    entry.served = registry.getObjectContributors(entry.object)
      .find((c) => c.ownership === 'extend' && c.packageId === entry.packageId)?.definition;
  }

  /** The end of a log line: what this boot did about the refusal. */
  private outcome(entry: Entry, refusal: Refusal): string {
    const settings = refusal.drops.flatMap((d) => (d.kind === 'setting' ? [d] : []));
    const absent = settings.find((d) => entry.drops.has(keyOf({ kind: 'field', field: d.field })));
    if (absent) {
      return `The server started without the field '${absent.field}' and the rules and indexes that read it: it has no column in the database yet, so no data is hidden.`;
    }
    if (settings.length > 0) {
      const ignored = settings.map((d) => (d.setting === 'redeclaration' ? 'everything it changes but the display properties'
        : d.field === refusal.field ? `its \`${d.setting}\`` : `the default of '${d.field}'`)).join(' and ');
      const left = settings.flatMap((d) => (d.setting === 'storage.notNull'
        ? [`If the column '${d.field}' is already NOT NULL in the database, sign-ups fail until it is relaxed: run \`os migrate plan\`, then \`os migrate apply\`.`]
        : d.setting === 'unique'
          ? [`If a unique index on '${d.field}' is already in the database, sign-ups fail until you drop it by hand.`]
          : []));
      return [`The server started and ignores ${ignored} until the package is fixed. The field and its stored data are kept.`, ...left].join(' ');
    }
    return refusal.rule === 'unique'
      ? 'The server started and ignores the index until the package is fixed. If an earlier version already created it in the database, sign-ups fail until you drop it by hand.'
      : 'The server started and ignores the rule until the package is fixed.';
  }
}

/** Whether a declared or bound hook, as {@link ExtensionSignUpBoot} lists them, runs before a row of `object` is created. */
function judgesHook(hook: unknown, object: string): boolean {
  return isRecord(hook) && listOf(hook.events).includes('beforeInsert')
    && [hook.object].flat().some((name) => name === object || name === '*');
}

/** A `place` entry without the fields that are not loaded: gone when it places one, shorter when its group lists one. */
function placementWithout(entry: unknown, gone: readonly string[]): unknown[] {
  if (!isRecord(entry)) return [entry];
  if (typeof entry.field === 'string' && gone.includes(entry.field)) return [];
  if (isRecord(entry.group) && Array.isArray(entry.group.fields)) {
    return [{ ...entry, group: { ...entry.group, fields: entry.group.fields.filter((f) => !gone.includes(f as string)) } }];
  }
  return [entry];
}
