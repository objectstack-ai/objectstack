// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#33529] A hook `condition` that reads the record on a read event
 * (`beforeFind` / `afterFind`) is refused at authoring — the event carries no
 * record, and the condition gate rejects the read at run time (#4775).
 */

import { describe, expect, it } from 'vitest';

import { runAuthoringRules } from './authoring-rules.js';
import { validateStackExpressions } from './validate-expressions.js';

const task = {
  name: 'crm_task',
  label: 'Task',
  fields: {
    status: { type: 'text', label: 'Status' },
    title: { type: 'text', label: 'Title', required: true },
  },
};

const hookWith = (events: string[], condition: unknown, object: unknown = 'crm_task') => ({
  name: 'read_gate',
  object,
  events,
  condition,
  body: { language: 'js', source: 'return;' },
});

const readEventFindings = (hook: Record<string, unknown>) =>
  validateStackExpressions({ objects: [task], hooks: [hook] }).filter((i) => i.message.includes('a read event'));

describe('[#33529] a hook condition that reads the record on a read event', () => {
  const refused: Array<[string, string[], unknown, string]> = [
    ['`record.<field>` on `beforeFind`', ['beforeFind'], "record.status == 'open'", '`record.status`'],
    ['`record.<field>` on `afterFind`', ['afterFind'], "record.title == 'x'", '`record.title`'],
    ['a `previous.<field>` read', ['beforeFind'], "previous.status == 'open'", '`previous.status`'],
    ['a bare field name', ['afterFind'], "status == 'open'", '`status`'],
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
    });
  }

  it('a hook on a read AND a write event is refused, and told to split the read event off', () => {
    const found = readEventFindings(hookWith(['beforeFind', 'beforeUpdate'], "record.status == 'open'"));
    expect(found).toHaveLength(1);
    expect(found[0].message).toContain('`beforeUpdate`');
  });

  it('a hook on several objects is judged against each target\'s fields', () => {
    const found = readEventFindings(hookWith(['afterFind'], "status == 'open'", ['crm_task', 'crm_case']));
    expect(found).toHaveLength(1);
    expect(found[0].where).toBe("hook 'read_gate' condition");
  });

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
