// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#33529] A hook `condition` that reads a record field on a read event
 * (`beforeFind` / `afterFind`) is refused at authoring — the event carries no
 * row, and the condition gate rejects the read at run time (#4775). The read's
 * request, which the gate binds as `record`, stays readable, each optional
 * member of it behind a guard ([#43494]).
 */

import { describe, expect, it } from 'vitest';
import { ExpressionEngine } from '@objectstack/formula';
import { HookEvent, QuerySchema } from '@objectstack/spec/data';

import { runAuthoringRules } from './authoring-rules.js';
import { runRuntimeAuthoringRules } from './runtime-gate.js';
import { validateStackExpressions } from './validate-expressions.js';
import { READ_HOOK_EVENTS } from './validate-hook-read-event-reads.js';

const task = {
  name: 'crm_task',
  label: 'Task',
  fields: {
    status: { type: 'text', label: 'Status' },
    title: { type: 'text', label: 'Title', required: true },
  },
};
const caseObject = { name: 'crm_case', label: 'Case', fields: { status: { type: 'text', label: 'Status' } } };

const hookWith = (events: string[], condition: unknown, object: unknown = 'crm_task') => ({
  name: 'read_gate',
  object,
  events,
  condition,
  body: { language: 'js', source: 'return;' },
});

const allFindings = (hook: Record<string, unknown>) =>
  validateStackExpressions({ objects: [task, caseObject], hooks: [hook] });
const readEventFindings = (hook: Record<string, unknown>) =>
  allFindings(hook).filter((i) => i.message.includes('a read event'));

describe('[#33529] a hook condition that reads the record on a read event', () => {
  it('READ_HOOK_EVENTS is every `HookEvent` that is not a write event', () => {
    expect(HookEvent.options.filter((e) => !/^(before|after)(Insert|Update|Delete|Restore)$/.test(e))).toEqual([...READ_HOOK_EVENTS]);
  });

  const refused: Array<[string, string[], unknown, string]> = [
    ['`record.<field>` on `beforeFind`', ['beforeFind'], "record.status == 'open'", '`record.status`'],
    ['`record.<field>` on `afterFind`', ['afterFind'], "record.title == 'x'", '`record.title`'],
    ['a `previous.<field>` read', ['beforeFind'], "previous.status == 'open'", '`previous.status`'],
    ['a `has()` test, which is always false there', ['beforeFind'], 'has(record.status)', '`record.status`'],
    ['the `{ dialect, source }` envelope', ['beforeFind'], { dialect: 'cel', source: "record.status == 'open'" }, '`record.status`'],
  ];
  for (const [title, events, condition, read] of refused) {
    it(`refuses ${title}, naming the hook, the event and the read`, () => {
      const found = readEventFindings(hookWith(events, condition));
      expect(found).toHaveLength(1);
      expect(found[0]).toMatchObject({ severity: 'error', where: "hook 'read_gate' (crm_task) condition", path: 'hooks[0].condition' });
      expect(found[0].message).toContain(read);
      expect(found[0].message).toContain(`\`${events[0]}\``);
      expect(found[0].message).toContain('decide inside the hook body');
    });
  }

  it('a hook on a read AND a write event is refused, and told to split the read event off', () => {
    const found = readEventFindings(hookWith(['beforeFind', 'beforeUpdate'], "record.status == 'open'"));
    expect(found).toHaveLength(1);
    expect(found[0].message).toContain('`beforeUpdate`');
  });

  for (const [title, object, where] of [
    ['on several declared objects', ['crm_task', 'crm_case'], "hook 'read_gate' condition"],
    ['on every object (`*`)', '*', "hook 'read_gate' condition"],
    ['on an object the stack does not declare', 'crm_elsewhere', "hook 'read_gate' (crm_elsewhere) condition"],
  ] as const) {
    it(`a record field read is refused whatever the target gives the walk: ${title}`, () => {
      const found = readEventFindings(hookWith(['afterFind'], "record.status == 'open'", object));
      expect(found).toHaveLength(1);
      expect(found[0].where).toBe(where);
    });
  }

  it('`os validate` refuses it through the authoring registry, as the publish door does', () => {
    const stack = { objects: [task], hooks: [hookWith(['beforeFind'], "record.status == 'open'")] };
    const found = runAuthoringRules('validate', { normalized: stack }).filter((f) => f.message.includes('a read event'));
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ severity: 'error', rule: 'expression-invalid' });
  });

  const accepted: Array<[string, string[], unknown]> = [
    ['the same read on a write event', ['beforeUpdate'], "record.status == 'open'"],
    ['a read event whose condition reads no record', ['beforeFind'], 'true'],
    ['a read event with no condition', ['afterFind'], undefined],
    ['a source that does not parse (the syntax check owns it)', ['beforeFind'], 'record.status =='],
  ];
  for (const [title, events, condition] of accepted) {
    it(`CONTROL: ${title} earns no read-event finding`, () => {
      expect(readEventFindings(hookWith(events, condition))).toEqual([]);
    });
  }
});

describe('[#33529] the read\'s request, bound as `record` on a read event, stays readable', () => {
  const requestReads = [
    'has(record.options) && has(record.options.limit)',
    'has(record.options) && has(record.options.limit) && record.options.limit == 5',
    "record.ast.object == 'crm_task'",
  ];
  for (const condition of requestReads) {
    for (const event of ['beforeFind', 'afterFind']) {
      it(`\`${condition}\` on \`${event}\` with \`object: '*'\` publishes clean`, () => {
        expect(allFindings(hookWith([event], condition, '*'))).toEqual([]);
      });
    }
    // [#41007] The same verdict as on `'*'`: the walk's field-existence check passes the request too.
    for (const object of ['crm_task', ['crm_task'], ['crm_task', 'crm_case']]) {
      it(`\`${condition}\` on a named target (${JSON.stringify(object)}) publishes clean, as on \`object: '*'\``, () => {
        expect(allFindings(hookWith(['beforeFind'], condition, object))).toEqual([]);
        expect(allFindings(hookWith(['afterFind'], condition, object))).toEqual([]);
      });
    }
  }

  it('a condition reading the request AND a record field names only the field', () => {
    const found = readEventFindings(hookWith(['beforeFind'], "record.ast.object == 'x' && record.status == 'open'", '*'));
    expect(found).toHaveLength(1);
    expect(found[0].message).toContain('the condition reads `record.status`, but');
  });
});

describe('[#41007] the request members against the walk\'s field-existence check on a named target', () => {
  const own = {
    name: 'crm_own',
    label: 'Own',
    fields: {
      options: { type: 'multiselect', label: 'Options', options: [{ label: 'A', value: 'a' }] },
      ast: { type: 'number', label: 'Ast' },
    },
  };
  const ownFindings = (hook: Record<string, unknown>) => validateStackExpressions({ objects: [own], hooks: [hook] });

  it('a read AND a write event keeps the verdict: on the write event `record.options` reads the row, which lacks it', () => {
    const found = allFindings(hookWith(['beforeFind', 'beforeUpdate'], 'record.options.limit == 5'));
    expect(found).toHaveLength(1);
    expect(found[0].message).toContain('unknown field `options` on `crm_task`');
  });

  it('a misspelt request member is still refused, and the request member is suggested', () => {
    const found = allFindings(hookWith(['beforeFind'], 'record.optoins.limit == 5'));
    expect(found.map((i) => i.message).filter((m) => m.includes('unknown field `optoins`'))).toHaveLength(1);
    expect(found.find((i) => i.message.includes('unknown field `optoins`'))!.message).toContain('`options`');
  });

  it('a `previous.options` read earns the read-event finding alone', () => {
    const found = allFindings(hookWith(['beforeFind'], 'previous.options.limit == 5'));
    expect(found).toHaveLength(1);
    expect(found[0].message).toContain('the condition reads `previous.options`');
  });

  it('an own `options` / `ast` column: on read events alone the request wins, so no column verdict applies', () => {
    for (const condition of [
      'has(record.options) && has(record.options.limit) && record.options.limit == 5',
      "has(record.options) && record.options == 'a'",
      "record.ast.object == 'x'",
    ]) {
      expect(ownFindings(hookWith(['beforeFind'], condition, 'crm_own'))).toEqual([]);
    }
  });

  it('CONTROL: an own list-valued `options` column on a write event keeps its list-equality verdict', () => {
    for (const events of [['beforeUpdate'], ['beforeFind', 'beforeUpdate']]) {
      const found = ownFindings(hookWith(events, "has(record.options) && record.options == 'a'", 'crm_own'));
      expect(found).toHaveLength(1);
      expect(found[0].message).toContain('`record.options` holds a list');
    }
  });
});

describe('[#33529] one coherent finding per read on a read-event hook', () => {
  for (const [title, object] of [['a named target', 'crm_task'], ['`object: \'*\'`', '*']] as const) {
    it(`a bare name on ${title} earns one finding, which does not prescribe the \`record.\` read`, () => {
      const found = allFindings(hookWith(['afterFind'], "status == 'open'", object));
      expect(found).toHaveLength(1);
      expect(found[0].message.startsWith('bare reference `status`')).toBe(true);
      expect(found[0].message).toContain('`afterFind`, a read event');
      expect(found[0].message).not.toContain('Write `record.status`');
    });
  }

  for (const [name, condition] of [['options', 'options.limit == 5'], ['ast', "ast.object == 'crm_task'"]] as const) {
    it(`a bare request member (\`${name}\`) on \`object: '*'\` earns one finding, which prescribes \`record.${name}\``, () => {
      const found = allFindings(hookWith(['beforeFind'], condition, '*'));
      expect(found).toHaveLength(1);
      expect(found[0].message.startsWith(`bare reference \`${name}\``)).toBe(true);
      expect(found[0].message).toContain(`write \`record.${name}\``);
      expect(found[0].message).not.toContain('faults there too');
    });
  }

  // [#43494] What the bare-reference finding prescribes is fed back: the pass must not refuse it.
  for (const [bare, member] of [['options.limit == 5', 'limit'], ['ast.limit == 5', 'limit'], ['size(options.fields) > 1', 'fields']] as const) {
    for (const object of ['crm_task', '*']) {
      it(`the form prescribed for \`${bare}\` on ${JSON.stringify(object)} publishes clean`, () => {
        const name = bare.includes('options') ? 'options' : 'ast';
        const [{ message }] = allFindings(hookWith(['beforeFind'], bare, object));
        const forms = [...message.matchAll(/`([^`]*) && …`/g)].map((m) => m[1]!.replace('<member>', member));
        expect(forms.length).toBeGreaterThan(0);
        const rewritten = bare.replace(name, `record.${name}`);
        expect(allFindings(hookWith(['beforeFind'], `${forms.at(-1)} && ${rewritten}`, object))).toEqual([]);
        for (const form of forms) expect(allFindings(hookWith(['beforeFind'], form, object))).toEqual([]);
      });
    }
  }

  it('a nullable column read on read events alone earns the read-event finding only, no null guard', () => {
    const amount = { ...task, fields: { ...task.fields, amount: { type: 'number', label: 'Amount' } } };
    for (const object of ['crm_task', ['crm_task']]) {
      const found = validateStackExpressions({ objects: [amount], hooks: [hookWith(['beforeFind', 'afterFind'], 'record.amount > 5', object)] });
      expect(found).toHaveLength(1);
      expect(found[0].message).toContain('the condition reads `record.amount`');
    }
  });

  it('CONTROL: on a read AND a write event the null guard stays beside the read-event finding', () => {
    const amount = { ...task, fields: { ...task.fields, amount: { type: 'number', label: 'Amount' } } };
    const found = validateStackExpressions({ objects: [amount], hooks: [hookWith(['beforeFind', 'beforeUpdate'], 'record.amount > 5')] });
    expect(found).toHaveLength(2);
    expect(found.filter((i) => i.message.includes('declares as nullable'))).toHaveLength(1);
  });

  it('CONTROL: on a write event the bare name keeps the `record.` prescription', () => {
    const found = allFindings(hookWith(['beforeUpdate'], "status == 'open'"));
    expect(found).toHaveLength(1);
    expect(found[0].message).toContain('Write `record.status`');
  });
});

describe('[#43494] an optional member of the request, read with no guard', () => {
  /** The requests a hook sees, as the engine dispatches them: `options` is absent on a read made with none. */
  const requests: Array<Record<string, unknown>> = [
    { ast: { object: 'crm_task' } },
    { ast: { object: 'crm_task' }, options: undefined },
    { ast: { object: 'crm_task' }, options: {} },
    { ast: { object: 'crm_task', where: { status: 'x' }, offset: 5 }, options: { where: { status: 'x' }, search: 'x' } },
    { ast: { object: 'crm_task', where: {}, limit: 5000, fields: ['id'] }, options: { limit: 5000, search: { query: 'x' } } },
  ];
  /** Does the gate's own CEL engine fault on any of them? */
  const faultsAtTheGate = (source: string) =>
    requests.some((record) => !ExpressionEngine.evaluate({ dialect: 'cel', source }, { record } as never).ok);

  const doors: Record<string, (hook: Record<string, unknown>) => Array<{ message: string }>> = {
    'os validate': (hook) => runAuthoringRules('validate', { normalized: { objects: [task], hooks: [hook] } }).filter((f) => f.severity === 'error' && f.rule === 'expression-invalid'),
    'os build': (hook) => runAuthoringRules('build', { normalized: { objects: [task], hooks: [hook] } }).filter((f) => f.severity === 'error' && f.rule === 'expression-invalid'),
    publish: (hook) => runRuntimeAuthoringRules({ type: 'hook', item: hook, context: { objects: [task] } }).errors,
  };

  const refused: Array<[string, string]> = [
    ['record.ast.limit > 1000', 'has(record.ast.limit)'],
    ['record.ast.limit != null && record.ast.limit > 1000', 'has(record.ast.limit)'],
    ["record.ast['limit'] > 1000", 'has(record.ast.limit)'],
    ['has(record.ast.limit) || record.ast.limit > 1000', 'has(record.ast.limit)'],
    ['has(record.ast.offset) && record.ast.limit > 1000', 'has(record.ast.limit)'],
    ['has(record.ast.where.status)', 'has(record.ast.where)'],
    ["has(record.ast.where) && record.ast.where.status == 'x'", 'has(record.ast.where.status)'],
    ["record.ast.fields.exists(f, f == 'id')", 'has(record.ast.fields)'],
    ['record.options.limit > 1000', 'has(record.options) && has(record.options.limit)'],
    ['has(record.options.limit) && record.options.limit > 1000', 'has(record.options)'],
    ['record.options.?limit.orValue(0) > 1000', 'has(record.options)'],
  ];
  const guarded = [
    'has(record.ast.limit) && record.ast.limit > 1000',
    'record.ast.limit > 1000 && has(record.ast.limit)',
    '!has(record.ast.limit) || record.ast.limit > 1000',
    'has(record.ast.limit) ? record.ast.limit > 1000 : false',
    "'limit' in record.ast && record.ast.limit > 1000",
    'record.ast.?limit.orValue(0) > 1000',
    'record.ast.?limit.hasValue() && record.ast.limit > 1000',
    "has(record.ast.where) && has(record.ast.where.status) && record.ast.where.status == 'x'",
    "has(record.ast.fields) && record.ast.fields.exists(f, f == 'id')",
    'has(record.options) && has(record.options.limit) && record.options.limit > 1000',
    'record.?options.?limit.orValue(0) > 1000',
    "[{'ast': {'limit': 1}}].exists(record, record.ast.limit > 0)",
  ];

  for (const [title, object] of [['a named object', 'crm_task'], ["`object: '*'`", '*']] as const) {
    for (const [source, guard] of refused) {
      it(`refuses \`${source}\` on ${title}, naming \`${guard}\`, and the guarded condition publishes clean`, () => {
        expect(faultsAtTheGate(source)).toBe(true);
        for (const event of ['beforeFind', 'afterFind']) {
          const found = allFindings(hookWith([event], source, object));
          expect(found).toHaveLength(1);
          expect(found[0]).toMatchObject({ severity: 'error', path: 'hooks[0].condition' });
          expect(found[0].message).toContain(`\`${event}\``);
          expect(found[0].message).toContain(`\`${guard} && …\``);
        }
        const fixed = `${guard} && (${source})`;
        expect(faultsAtTheGate(fixed)).toBe(false);
        expect(allFindings(hookWith(['beforeFind'], fixed, object))).toEqual([]);
      });
    }
    for (const source of guarded) {
      it(`accepts \`${source}\` on ${title}, which never faults at the gate`, () => {
        expect(faultsAtTheGate(source)).toBe(false);
        expect(allFindings(hookWith(['beforeFind'], source, object))).toEqual([]);
      });
    }
    for (const [door, errorsOf] of Object.entries(doors)) {
      it(`${door}: refuses the unguarded read on ${title} and accepts the guarded one`, () => {
        const found = errorsOf(hookWith(['beforeFind'], 'record.ast.limit > 1000', object));
        expect(found).toHaveLength(1);
        expect(found[0].message).toContain('`has(record.ast.limit) && …`');
        expect(errorsOf(hookWith(['beforeFind'], 'has(record.ast.limit) && record.ast.limit > 1000', object))).toEqual([]);
      });
    }
  }

  it('every member the query schema leaves optional needs the guard, and only those', () => {
    const shape = (QuerySchema as unknown as { shape: Record<string, { safeParse(v: unknown): { success: boolean } }> }).shape;
    for (const [member, schema] of Object.entries(shape)) {
      const found = allFindings(hookWith(['beforeFind'], `record.ast.${member} == 'x'`));
      expect([member, found.length]).toEqual([member, schema.safeParse(undefined).success ? 1 : 0]);
    }
  });

  it('a read AND a write event: refused on every object, and told to split the read event off', () => {
    const found = allFindings(hookWith(['beforeFind', 'beforeUpdate'], 'record.ast.limit > 1000', '*'));
    expect(found).toHaveLength(1);
    expect(found[0].message).toContain('`beforeUpdate`');
  });

  it('CONTROL: the same source on a write event reads the row, so this pass says nothing', () => {
    expect(allFindings(hookWith(['beforeUpdate'], 'record.ast.limit > 1000', '*'))).toEqual([]);
  });
});
