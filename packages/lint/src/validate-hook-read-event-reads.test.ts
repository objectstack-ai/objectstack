// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#33529] A hook `condition` that reads a record field on a read event
 * (`beforeFind` / `afterFind`) is refused at authoring — the event carries no
 * row, and the condition gate rejects the read at run time (#4775). The read's
 * request, which the gate binds as `record`, stays readable.
 */

import { describe, expect, it } from 'vitest';
import { HookEvent } from '@objectstack/spec/data';

import { runAuthoringRules } from './authoring-rules.js';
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
    expect(HookEvent.options.filter((e) => !/^(before|after)(Insert|Update|Delete)$/.test(e))).toEqual([...READ_HOOK_EVENTS]);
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
  const requestReads = ['has(record.options.limit)', 'record.options.limit == 5', "record.ast.object == 'crm_task'"];
  for (const condition of requestReads) {
    for (const event of ['beforeFind', 'afterFind']) {
      it(`\`${condition}\` on \`${event}\` with \`object: '*'\` publishes clean`, () => {
        expect(allFindings(hookWith([event], condition, '*'))).toEqual([]);
      });
    }
    it(`\`${condition}\` on a named target earns no read-event finding`, () => {
      expect(readEventFindings(hookWith(['beforeFind'], condition))).toEqual([]);
    });
  }

  it('a condition reading the request AND a record field names only the field', () => {
    const found = readEventFindings(hookWith(['beforeFind'], "record.options.limit == 5 && record.status == 'open'", '*'));
    expect(found).toHaveLength(1);
    expect(found[0].message).toContain('the condition reads `record.status`, but');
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
