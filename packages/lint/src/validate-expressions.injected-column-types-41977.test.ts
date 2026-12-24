// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// #41977 — the build's field-type index carried the authored fields alone, so
// date arithmetic on a column the registry injects (`updated_at - created_at`)
// passed `os build` and was refused at the publish door, whose objects are
// served with each injected column a declared field. The index now types the
// injected columns from the registry's own definitions. The type verdict is
// asserted by the shared validator's code (`dateVerdict`, asked under the
// served types) and by build == door, not by its prose.

import { describe, it, expect } from 'vitest';

import { validateExpression } from '@objectstack/formula';
import { applyInjectedSystemColumns } from '@objectstack/metadata-core';
import { EXPRESSION_INVALID, runAuthoringRules } from './authoring-rules.js';
import { runRuntimeAuthoringRules } from './runtime-gate.js';

type Rec = Record<string, unknown>;

const account = {
  name: 'crm_account',
  label: 'Account',
  sharingModel: 'private',
  fields: { name: { type: 'text', label: 'Name' }, amount: { type: 'number', label: 'Amount' } } as Rec,
};
const withFields = (fields: Rec): Rec => ({ ...account, fields: { ...account.fields, ...fields } });

type Found = { rule: string; severity: string; where: string; path?: string; message: string };
const shape = (f: Found): Found => ({ rule: f.rule, severity: f.severity, where: f.where, path: f.path, message: f.message });
/** `os build`: the object as authored. */
const atBuild = (stack: Rec): Found[] =>
  runAuthoringRules('build', { normalized: stack, parsed: stack }).filter((f) => f.rule === EXPRESSION_INVALID).map(shape);
/** The publish door: the written item, over the objects as served. */
const atDoor = (type: string, item: Rec, objects: Rec[] = [account]): Found[] => {
  const { errors, advisories } = runRuntimeAuthoringRules({ type, item, context: { objects: objects.map((o) => applyInjectedSystemColumns(o)) } });
  // The door spells a path into the written object by name, the build by index.
  return [...errors, ...advisories].filter((f) => f.rule === EXPRESSION_INVALID).map(shape)
    .map((f) => ({ ...f, path: f.path?.replace(`objects.${account.name}.`, 'objects[0].') }));
};

/** The date family's code of the one type error the served types owe the expression, and its message. */
const dateVerdict = (source: string, scope: 'record' | 'flattened') => {
  const served = applyInjectedSystemColumns(account).fields as Record<string, { type: string }>;
  const { errors } = validateExpression('predicate', source, {
    objectName: account.name,
    fields: [...Object.keys(served), 'id'],
    fieldTypes: Object.fromEntries(Object.entries(served).map(([n, d]) => [n, d.type])),
    scope,
    faultOutcome: scope === 'flattened' ? 'run-fails' : 'fail-closed',
  });
  expect(errors, source).toHaveLength(1);
  return errors[0]!.code;
};
/** The date family's codes, whichever arm a site's fault outcome picks. */
const DATE_CODES = /^date-(text-arithmetic|arithmetic|number-ordering)/;
/** A finding about the type of a date column, whichever arm of the family it is. */
const isDateFinding = (f: Found) => !f.message.includes('declares as nullable');

const flowAt = (slot: 'start' | 'edge' | 'branch', condition: string, config: Rec = { triggerType: 'record-after-update' }): Rec => ({
  name: `at_${slot}`,
  label: 'Probe',
  type: 'autolaunched',
  nodes: [
    { id: 'start', type: 'start', label: 'Start', config: { objectName: account.name, ...config, ...(slot === 'start' ? { condition } : {}) } },
    {
      id: 'triage', type: 'decision', label: 'Triage',
      ...(slot === 'branch' ? { config: { conditions: [{ label: 'hit', expression: condition }, { label: 'rest', expression: 'true' }] } } : {}),
    },
    { id: 'alert', type: 'end', label: 'Alert' },
    { id: 'calm', type: 'end', label: 'Calm' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'triage' },
    { id: 'e2', source: 'triage', target: 'alert', ...(slot === 'branch' ? { label: 'hit' } : slot === 'edge' ? { condition } : {}) },
    { id: 'e3', source: 'triage', target: 'calm', ...(slot === 'branch' ? { label: 'rest' } : { isDefault: true }) },
  ],
});
const SLOTS = ['start', 'edge', 'branch'] as const;
const hookOn = (object: string | string[], condition: string): Rec => ({
  name: 'probe_hook', object, events: ['beforeUpdate'], condition, body: { language: 'js', source: 'return;' },
});

/** Every date shape the door refuses on the two injected timestamps, spelled off one root. */
const dateShapes = (read: (column: string) => string): string[] => [
  `${read('updated_at')} - ${read('created_at')} > duration('1h')`,
  `${read('created_at')} + 1 > 0`,
  `${read('created_at')} > 5`,
];

describe('os build types the injected columns as the publish door does (#41977)', () => {
  it('⭐ LIT — a flow\'s bare date arithmetic on `created_at` / `updated_at` is refused at the build with the door\'s finding, at every slot', () => {
    for (const source of dateShapes((c) => c)) {
      expect(dateVerdict(source, 'flattened'), source).toMatch(DATE_CODES);
      for (const slot of SLOTS) {
        const flow = flowAt(slot, source);
        const door = atDoor('flow', flow);
        expect(door, `${slot}: ${source}`).toHaveLength(1);
        expect(door[0]!.severity, `${slot}: ${source}`).toBe('error');
        expect(door[0]!.message, `${slot}: ${source}`).toContain('`created_at`');
        expect(atBuild({ objects: [account], flows: [flow] }), `${slot}: ${source}`).toEqual(door);
      }
    }
  });

  it('⭐ LIT — a flow\'s `record.` spelling, a time-relative sweep and an after-create flow get the door\'s findings too', () => {
    for (const source of dateShapes((c) => `record.${c}`)) {
      for (const config of [
        { triggerType: 'record-after-create' },
        { triggerType: 'record-before-create' },
        { timeRelative: { object: account.name, dateField: 'created_at' } },
      ]) {
        const flow = flowAt('start', source, config);
        const door = atDoor('flow', flow);
        expect(door.filter(isDateFinding), source).toHaveLength(1);
        expect(atBuild({ objects: [account], flows: [flow] }), source).toEqual(door);
      }
    }
  });

  it('⭐ LIT — a hook condition is refused at the build with the door\'s finding, on one object and on a list', () => {
    for (const source of dateShapes((c) => `record.${c}`)) {
      expect(dateVerdict(source, 'record'), source).toMatch(DATE_CODES);
      for (const object of [account.name, [account.name]]) {
        const hook = hookOn(object, source);
        const door = atDoor('hook', hook);
        expect(door.filter(isDateFinding), source).toHaveLength(1);
        expect(atBuild({ objects: [account], hooks: [hook] }), source).toEqual(door);
      }
    }
  });

  it('⭐ LIT — a top-level action\'s `visible` is refused at the build with the door\'s finding', () => {
    for (const source of dateShapes((c) => `record.${c}`)) {
      const action = { name: 'touch', label: 'Touch', objectName: account.name, type: 'script', visible: source, body: { language: 'js', source: 'return;' } };
      const door = atDoor('action', action);
      expect(door, source).toHaveLength(1);
      expect(atBuild({ objects: [account], actions: [action] }), source).toEqual(door);
    }
  });

  it('⭐ CONTROL — a well-typed read of the same columns is accepted at both doors', () => {
    for (const read of [(c: string) => c, (c: string) => `record.${c}`]) {
      for (const source of [
        `${read('created_at')} > timestamp('2025-01-01T00:00:00Z')`,
        `${read('updated_at')} > ${read('created_at')}`,
        `${read('created_at')} >= daysAgo(7)`,
        `${read('owner_id')} != null && ${read('owner_id')} == 'usr_1'`,
      ]) {
        for (const slot of SLOTS) {
          const flow = flowAt(slot, source);
          expect(atDoor('flow', flow), source).toEqual([]);
          expect(atBuild({ objects: [account], flows: [flow] }), source).toEqual([]);
        }
        if (!source.includes('record.')) continue;
        const hook = hookOn(account.name, source);
        expect(atDoor('hook', hook), source).toEqual([]);
        expect(atBuild({ objects: [account], hooks: [hook] }), source).toEqual([]);
      }
    }
  });

  it('⭐ CONTROL — the authored field wins: a `created_at` declared as a number is typed as the author declared it, at both doors', () => {
    const declared = withFields({ created_at: { type: 'number', label: 'Opened', required: true } });
    const flow = flowAt('start', 'created_at + 1 > 0');
    expect(atDoor('flow', flow, [declared])).toEqual([]);
    expect(atBuild({ objects: [declared], flows: [flow] })).toEqual([]);
  });

  it('⭐ CONTROL — an object that opts out of the audit columns has none to type', () => {
    const bare = { ...account, systemFields: { audit: false } };
    const flow = flowAt('start', 'created_at + 1 > 0');
    expect(atBuild({ objects: [bare], flows: [flow] }).filter((f) => f.message.startsWith('date arithmetic'))).toEqual([]);
    expect(atBuild({ objects: [account], flows: [flow] }).filter((f) => f.message.startsWith('date arithmetic'))).toHaveLength(1);
  });

  it('⭐ CONTROL — an injected name two packages tie on keeps no type: which definition is served is not stated', () => {
    const tie = (type: string): Rec => ({ extend: account.name, priority: 300, fields: { created_at: { type, label: 'Opened' } } });
    const flow = flowAt('start', 'created_at + 1 > 0');
    const stack = { objects: [account], objectExtensions: [{ ...tie('datetime'), _packageId: 'a' }, { ...tie('number'), _packageId: 'b' }], flows: [flow] };
    expect(atBuild(stack).filter((f) => f.message.startsWith('date arithmetic'))).toEqual([]);
  });
});

// Both doors judge an object's own body as authored, so neither typed an
// injected column there. Measured on the engine (sqlite, a system write):
// a validation rule `record.updated_at - record.created_at < duration('1h')`
// refused the create ("no such overload: dyn<string> - dyn<string>"), as the
// same rule over two declared datetimes did; a formula of it read null on
// every row, as over the declared pair; and a `requiredWhen` reading
// `record.owner_id.name` refused the create ("No such key: name").
describe('an object\'s own predicates over an injected column get the declared field\'s verdict at both doors (#41977)', () => {
  /** The object with `source` at one slot, and the slot's twin over declared fields of the same types. */
  const SITES: Record<string, (source: string) => Rec> = {
    'validation rule': (condition) => ({ ...account, validations: [{ name: 'probe_rule', type: 'script', condition, message: 'Probe', severity: 'error' }] }),
    formula: (expression) => withFields({ probe: { type: 'formula', label: 'Probe', returnType: 'boolean', expression } }),
    requiredWhen: (requiredWhen) => withFields({ probe: { type: 'text', label: 'Probe', requiredWhen } }),
    visibleWhen: (visibleWhen) => withFields({ probe: { type: 'text', label: 'Probe', visibleWhen } }),
  };
  /** The same object, its two timestamps authored under other names: what a declared datetime earns. */
  const declaredTwin = (source: string) => source.replaceAll('created_at', 'opened_at').replaceAll('updated_at', 'edited_at');
  const authored = { opened_at: { type: 'datetime', label: 'Opened' }, edited_at: { type: 'datetime', label: 'Edited' } };

  for (const [site, objectWith] of Object.entries(SITES)) {
    it(`⭐ LIT — date arithmetic at a ${site}: refused at both doors, as over a declared datetime`, () => {
      for (const source of dateShapes((c) => `record.${c}`)) {
        const obj = objectWith(source);
        const build = atBuild({ objects: [obj] });
        const twin = objectWith(declaredTwin(source));
        const declared = atBuild({ objects: [{ ...twin, fields: { ...(twin.fields as Rec), ...authored } }] }).filter(isDateFinding);
        expect(declared, source).toHaveLength(1);
        expect(build, source).toHaveLength(1);
        expect(build.map((f) => ({ ...f, message: declaredTwin(f.message) })), source).toEqual(declared);
        expect(atDoor('object', obj), source).toEqual(build);
      }
    });

    it(`⭐ CONTROL — an ordering against an instant at a ${site} is accepted at both doors`, () => {
      const obj = objectWith("record.created_at > timestamp('2025-01-01T00:00:00Z')");
      expect(atBuild({ objects: [obj] })).toEqual([]);
      expect(atDoor('object', obj)).toEqual([]);
    });
  }

  // The other type families, one row each. Unlike the date arithmetic above,
  // the text ones can evaluate today, so refusing them is a narrowing of
  // expressions that run. Measured on the engine (sqlite, `ObjectQLPlugin`):
  // `created_at < isoDate(today())` compares the stored text and answered on
  // every row; `queue > 5` answered on a row whose queue is the text '1001'
  // and faulted ("no such overload: dyn<string> > int") on 'support'.
  const synced = { ...account, managedBy: 'synced', sharingModel: 'read' };
  /** Each injected column's twin, authored under another name with the same type. */
  const TWINS: Record<string, [name: string, def: Rec]> = {
    // The stamped `created_at` owes no null guard at a rule, so its twin is required.
    created_at: ['opened_at', { ...authored.opened_at, required: true }],
    _sync_external_id: ['ext_key', { type: 'text', label: 'Ext' }],
    _sync_source: ['ext_origin', { type: 'text', label: 'Origin' }],
    _sync_run_id: ['ext_pull', { type: 'text', label: 'Pull' }],
    queue: ['lane', { type: 'text', label: 'Lane' }],
  };
  const FAMILIES: Array<[family: string, column: string, source: string, rewrite: string, base: Rec]> = [
    ['a date ordered against computed text', 'created_at', 'record.created_at < isoDate(today())', 'record.created_at < today()', account],
    ['a date ordered against a text field', 'created_at', 'record.name != null && record.created_at < record.name', 'record.name != null && isoDate(date(record.created_at)) < record.name', account],
    ['a date method', 'created_at', 'record.created_at.getFullYear() == 2026', 'date(record.created_at).getFullYear() == 2026', account],
    ['`queue` ordered against a number', 'queue', 'record.queue != null && record.queue > 5', 'record.queue != null && double(record.queue) > 5', account],
    ['`queue` in arithmetic', 'queue', 'record.queue != null && record.queue + 1 > 5', 'record.queue != null && double(record.queue) + 1 > 5', account],
    ...['_sync_external_id', '_sync_source', '_sync_run_id'].map((column): [string, string, string, string, Rec] => [
      `\`${column}\` ordered against a number`, column,
      `record.${column} != null && record.${column} > 1000`, `record.${column} != null && double(record.${column}) > 1000`, synced,
    ]),
  ];
  const ruleOn = (base: Rec, condition: string): Rec => ({ ...base, validations: [{ name: 'probe_rule', type: 'script', condition, message: 'Probe', severity: 'error' }] });
  for (const [family, column, source, rewrite, base] of FAMILIES) {
    it(`⭐ LIT — ${family}: a validation rule is refused at both doors, as over the declared twin, and its rewrite passes both`, () => {
      const [twinName, twinDef] = TWINS[column]!;
      const toTwin = (text: string) => text.replaceAll(column, twinName);
      const obj = ruleOn(base, source);
      const build = atBuild({ objects: [obj] });
      expect(build).toHaveLength(1);
      expect(build[0]!.severity).toBe('error');
      expect(atDoor('object', obj, [base])).toEqual(build);
      const declared = { ...ruleOn(base, toTwin(source)), fields: { ...account.fields, [twinName]: twinDef } };
      expect(atBuild({ objects: [declared] })).toEqual(build.map((f) => ({ ...f, message: toTwin(f.message) })));

      const rewritten = ruleOn(base, rewrite);
      expect(atBuild({ objects: [rewritten] })).toEqual([]);
      expect(atDoor('object', rewritten, [base])).toEqual([]);
    });
  }

  it('⭐ LIT — where the fault refuses no write (a formula, a `visibleWhen`) the two text families are a warning at both doors, not a refusal', () => {
    for (const source of ['record.created_at < isoDate(today())', 'record.queue > 5']) {
      for (const site of ['formula', 'visibleWhen']) {
        const obj = SITES[site]!(source);
        const build = atBuild({ objects: [obj] });
        expect(build.map((f) => f.severity), `${site}: ${source}`).toEqual(['warning']);
        expect(atDoor('object', obj), `${site}: ${source}`).toEqual(build);
      }
    }
  });

  it('⭐ LIT — a required field\'s own `visibleWhen` reading through the injected `owner_id` earns the declared lookup\'s warning at both doors', () => {
    const obj = withFields({ probe: { type: 'text', label: 'Probe', required: true, visibleWhen: "record.owner_id.name == 'x'" } });
    const build = atBuild({ objects: [obj] });
    expect(build.map((f) => f.severity)).toEqual(['warning']);
    expect(atDoor('object', obj)).toEqual(build);
  });

  it('⭐ LIT — a `requiredWhen` reading through the injected `owner_id` is refused at both doors, on the object and on an extension\'s field', () => {
    const requiredWhen = "record.owner_id.name == 'x'";
    const obj = SITES.requiredWhen!(requiredWhen);
    const build = atBuild({ objects: [obj] });
    expect(build).toHaveLength(1);
    expect(build[0]).toMatchObject({ severity: 'error', where: "object 'crm_account' · field 'probe' requiredWhen" });
    expect(atDoor('object', obj)).toEqual(build);

    const extension = { extend: account.name, fields: { probe: { type: 'text', label: 'Probe', requiredWhen } } };
    const extended = atBuild({ objects: [account], objectExtensions: [extension] });
    expect(extended).toHaveLength(1);
    expect(extended[0]!.message).toBe(build[0]!.message);
    expect(atDoor('object_extension', extension)).toEqual(extended);
  });

  it('⭐ LIT — a validation rule reading `owner_id` both through it and as a value is refused once at both doors, by the shared validator', () => {
    const obj = SITES['validation rule']!("record.owner_id != null && record.owner_id.name == 'x'");
    const build = atBuild({ objects: [obj] });
    expect(build).toHaveLength(1);
    expect(atDoor('object', obj)).toEqual(build);
  });
});

// A sharing rule's condition is judged with the types of the columns the
// platform adds, as with a declared field's. No runtime door takes the rule, so
// the build is the one place asked. The twin of each column is declared under
// another name with the same type, and the two findings are compared whole.
describe('a sharing rule\'s condition over an injected column gets the declared field\'s verdict at the build', () => {
  const synced = { ...account, managedBy: 'synced', sharingModel: 'public_read' };
  const datetime = (label: string) => ({ type: 'datetime', label });
  const text = (label: string) => ({ type: 'text', label });
  const TWINS: Record<string, [name: string, def: Rec]> = {
    created_at: ['opened_at', datetime('Opened')],
    updated_at: ['edited_at', datetime('Edited')],
    _sync_pulled_at: ['pulled_at', datetime('Pulled')],
    _sync_deleted_at: ['removed_at', datetime('Removed')],
    queue: ['lane', text('Lane')],
    _sync_external_id: ['ext_key', text('Ext')],
    _sync_source: ['ext_origin', text('Origin')],
    _sync_run_id: ['ext_pull', text('Pull')],
    _sync_source_package: ['ext_package', text('Package')],
  };
  const toTwin = (value: string) => Object.entries(TWINS).reduce((out, [column, [name]]) => out.replaceAll(new RegExp(`\\b${column}\\b`, 'g'), name), value);
  const judged = (condition: string, base: Rec): Found[] => atBuild({
    objects: [base],
    sharingRules: [{
      name: 'probe_share', label: 'Probe', object: account.name, type: 'criteria', condition,
      accessLevel: 'read', sharedWith: { type: 'position', value: 'rep' },
    }],
  });
  const declaredBase = { ...account, fields: { ...account.fields, ...Object.fromEntries(Object.values(TWINS)) } };
  /** The column's findings, after asserting the declared twin earns the same ones. */
  const asTwin = (condition: string, base: Rec): Found[] => {
    const found = judged(condition, base);
    expect(found.map((f) => ({ ...f, message: toTwin(f.message) })), condition).toEqual(judged(toTwin(condition), declaredBase));
    return found;
  };

  const DATES: Array<[column: string, base: Rec]> = [
    ['created_at', account], ['updated_at', account], ['_sync_pulled_at', synced], ['_sync_deleted_at', synced],
  ];
  for (const [column, base] of DATES) {
    it(`⭐ LIT — \`${column}\` ordered against a number is refused, as a declared datetime is, in every spelling`, () => {
      for (const condition of [
        ...['<', '<=', '>', '>='].map((op) => `record.${column} ${op} 5`),
        `5 < record.${column}`,
        `!(record.${column} < 5)`,
        `record.name == 'x' || record.${column} > 5`,
        `record.${column} > record.amount`,
      ]) {
        expect(asTwin(condition, base).map((f) => [f.severity, f.where]), condition).toEqual([['error', "sharingRule 'probe_share' (crm_account) condition"]]);
        expect(validateExpression('predicate', condition, {
          objectName: account.name, fields: ['name', 'amount', column], fieldTypes: { name: 'text', amount: 'number', [column]: 'datetime' },
          scope: 'record', filterCompiled: true,
        }).errors.map((e) => e.code), condition).toEqual(['date-number-ordering']);
      }
    });

    it(`⭐ CONTROL — \`${column}\` ordered against a date written as text, or compared for equality, is accepted`, () => {
      for (const condition of [`record.${column} > '2026-01-01'`, `record.${column} < '2026-01-01T00:00:00Z'`, `record.${column} != null`]) {
        expect(asTwin(condition, base), condition).toEqual([]);
      }
    });
  }

  const TEXTS: Array<[column: string, base: Rec]> = [
    ['queue', account], ['_sync_external_id', synced], ['_sync_source', synced], ['_sync_run_id', synced], ['_sync_source_package', synced],
  ];
  for (const [column, base] of TEXTS) {
    it(`⭐ LIT — \`${column}\` ordered against a number is a warning, as a declared text field is; compared with text it is accepted`, () => {
      for (const op of ['<', '>']) {
        expect(asTwin(`record.${column} ${op} 5`, base).map((f) => f.severity), op).toEqual(['warning']);
      }
      expect(asTwin(`record.${column} == 'support'`, base)).toEqual([]);
    });
  }

  it('⭐ CONTROL — the authored field wins, and an object that opts out of the audit columns has none to type', () => {
    expect(judged('record.created_at > 5', withFields({ created_at: { type: 'number', label: 'Opened' } }))).toEqual([]);
    expect(judged('record.created_at > 5', { ...account, systemFields: { audit: false } }).filter((f) => f.message.startsWith('date ordered'))).toEqual([]);
  });
});
