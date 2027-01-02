// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { validateStackExpressions } from './validate-expressions.js';

/** The findings about the params of one action, through the pass `os validate` and a save run. */
const judge = (params: unknown[], more: Record<string, unknown> = {}) => validateStackExpressions({
  objects: [{ name: 'ticket', fields: { title: { type: 'text' }, owner: { type: 'lookup', reference: 'sys_user' }, amount: { type: 'number' } } }],
  actions: [{ name: 'close_ticket', label: 'Close', objectName: 'ticket', type: 'script', params, ...more }],
}).map((i) => ({ where: i.where, severity: i.severity ?? 'error', message: i.message }));

const reason = { name: 'reason', type: 'select', options: [{ label: 'Duplicate', value: 'duplicate' }] };
const second = (keys: Record<string, unknown>, name = 'duplicate_of') => [reason, { name, type: 'text', ...keys }];
const BOTH = ['visibleWhen', 'requiredWhen'] as const;

describe('what the conditions of an action param may read (#47671)', () => {
  it('takes the values entered in the dialog and the person running the action', () => {
    for (const key of BOTH) {
      for (const source of [
        "record.reason == 'duplicate'",
        "record.reason != null && record.reason in ['duplicate', 'other']",
        "'agent' in current_user.positions",
        'current_user.isPlatformAdmin == true || current_user.organizationId == current_user.id',
        "today() > date('2027-01-01')",
      ]) {
        expect(judge(second({ [key]: source })), source).toEqual([]);
        expect(judge(second({ [key]: { dialect: 'cel', source } })), source).toEqual([]);
      }
    }
  });

  it('refuses a read of a record field that is no param, and says what `record` is there', () => {
    for (const key of BOTH) {
      const [issue, ...rest] = judge(second({ [key]: "record.title == 'x'" }));
      expect(rest).toEqual([]);
      expect(issue).toMatchObject({ severity: 'error', where: `stack · action 'close_ticket' param 'duplicate_of' ${key}` });
      expect(issue!.message).toContain('the action has no param `title`');
      expect(issue!.message).toContain('not the record the action runs on');
      expect(issue!.message).toContain('`reason`, `duplicate_of`');
      expect(issue!.message).toContain('`defaultFromRow: true`');
    }
    expect(judge(second({ visibleWhen: "record.reasn == 'x'" }))[0]!.message).toContain('Did you mean `record.reason`?');
    expect(judge(second({ visibleWhen: "reason == 'duplicate'" }))[0]).toMatchObject({ severity: 'error' });
  });

  it('refuses a root the judge does not bind, and points at `visible`', () => {
    for (const source of ['features.sso == true', "user.id == 'u1'", 'has(preflight.max)', "previous.reason == 'x'"]) {
      const [issue] = judge(second({ visibleWhen: source }));
      expect(issue, source).toMatchObject({ severity: 'error' });
      expect(issue!.message, source).toContain('it binds only `record`');
      expect(issue!.message, source).toContain('belongs in `visible`');
    }
  });

  it('refuses a member of the person the server does not bind', () => {
    for (const source of ["current_user.email == 'a@b.c'", "current_user.name != null"]) {
      expect(judge(second({ requiredWhen: source }))[0]!.message, source).toContain('which the server does not bind there');
    }
    expect(judge(second({ requiredWhen: "current_user.can('ticket', 'edit')" }))).toHaveLength(1);
  });

  it('refuses a read through a picked record, which is a bare id, inline or taken from a field', () => {
    for (const owner of [{ name: 'owner', type: 'lookup', reference: 'sys_user' }, { field: 'owner' }]) {
      const issues = judge([owner, { name: 'note', type: 'text', visibleWhen: "record.owner.name == 'Ada'" }]);
      expect(issues).toHaveLength(1);
      expect(issues[0]!.message).toContain('a picked record is its bare id');
    }
  });

  it('refuses a condition that fails while a param is empty, where it stands or as a whole', () => {
    const amount = { field: 'amount' };
    const of = (source: string) => judge([amount, { name: 'note', type: 'text', requiredWhen: source }]).filter((i) => i.severity === 'error');
    expect(of('record.amount > 1000')[0]!.message).toContain('Test it first: `record.amount != null && …`');
    expect(of("record.note == 'x' && record.amount > 1000")).toHaveLength(1);
    expect(of('!record.amount')).toHaveLength(1);
    expect(of("'a' in record.note")).toHaveLength(1);
    expect(of('record.amount != null && record.amount > 1000')).toEqual([]);
  });

  it('refuses a source that does not parse, once', () => {
    expect(judge(second({ visibleWhen: "record.reason == 'duplicate" }))).toHaveLength(1);
  });

  it('refuses params that read each other in a circle, once, and a param that reads itself', () => {
    const p = (name: string, reads: string) => ({ name, type: 'text', visibleWhen: `record.${reads} != null` });
    const circle = judge([p('a', 'b'), p('b', 'c'), p('c', 'a')]);
    expect(circle).toHaveLength(1);
    expect(circle[0]!.message).toContain('The `visibleWhen` of `a`, `b`, `c` read each other in a circle');
    expect(judge([p('a', 'a')])[0]!.message).toContain('reads its own value');
    // A chain, and two conditions on one param, are no circle.
    expect(judge([reason, p('a', 'reason'), p('b', 'a'), p('c', 'a')])).toEqual([]);
  });

  it('only warns where `visible` reads `record`, and names `visibleWhen`', () => {
    const issues = judge(second({ visible: "record.reason == 'duplicate'" }));
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ severity: 'warning', where: "stack · action 'close_ticket' param 'duplicate_of' visible" });
    expect(issues[0]!.message).toContain('move the condition to `visibleWhen`');
    expect(judge(second({ visible: "features.sso == true && 'a' in current_user.positions" }))).toEqual([]);
  });
});
