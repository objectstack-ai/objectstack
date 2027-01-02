// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { judgeActionParamConditions, type ConditionalActionParam } from './action-param-conditions';

const CLOSE: ConditionalActionParam[] = [
  { name: 'reason', required: true },
  { name: 'duplicate_of', visibleWhen: "record.reason == 'duplicate'", requiredWhen: "record.reason == 'duplicate'" },
];
const names = (set: ReadonlySet<string>) => [...set];

describe('judgeActionParamConditions (objectstack#47671)', () => {
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => { warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined); });
  afterEach(() => { warn.mockRestore(); });

  it('asks for and requires a param by what was chosen in another', () => {
    const chosen = judgeActionParamConditions(CLOSE, { reason: 'duplicate' }, null);
    expect(names(chosen.hidden)).toEqual([]);
    expect(names(chosen.required)).toEqual(['reason', 'duplicate_of']);

    const other = judgeActionParamConditions(CLOSE, { reason: 'solved' }, null);
    expect(names(other.hidden)).toEqual(['duplicate_of']);
    expect(names(other.required)).toEqual(['reason']);
  });

  it('reads a param with no value as null: no key is missing, and blank text is no value', () => {
    for (const submitted of [{}, { reason: '' }, { reason: '  ' }, { reason: null }]) {
      const verdict = judgeActionParamConditions(
        [{ name: 'reason' }, { name: 'note', visibleWhen: 'record.reason == null' }],
        submitted, null,
      );
      expect(names(verdict.hidden)).toEqual([]);
    }
    expect(warn).not.toHaveBeenCalled();
  });

  it('requires a `required` param only while it is asked for', () => {
    const params = [{ name: 'kind' }, { name: 'serial', required: true, visibleWhen: "record.kind == 'device'" }];
    expect(names(judgeActionParamConditions(params, { kind: 'device' }, null).required)).toEqual(['serial']);
    expect(names(judgeActionParamConditions(params, { kind: 'other' }, null).required)).toEqual([]);
  });

  it('reads a param that is not asked for as null in every other condition, in any declaration order', () => {
    const chain: ConditionalActionParam[] = [
      { name: 'c', visibleWhen: "record.b == 'yes'" },
      { name: 'b', visibleWhen: "record.a == 'yes'" },
      { name: 'a' },
    ];
    const submitted = { a: 'no', b: 'yes', c: 'left over' };
    expect(names(judgeActionParamConditions(chain, submitted, null).hidden).sort()).toEqual(['b', 'c']);
    expect(names(judgeActionParamConditions([...chain].reverse(), submitted, null).hidden).sort()).toEqual(['b', 'c']);
    expect(names(judgeActionParamConditions(chain, { ...submitted, a: 'yes' }, null).hidden)).toEqual([]);
  });

  it('ends on params that read each other in a circle', () => {
    const verdict = judgeActionParamConditions(
      [{ name: 'a', visibleWhen: 'record.b == null' }, { name: 'b', visibleWhen: 'record.a == null' }],
      { a: 1, b: 1 }, null,
    );
    expect(verdict.hidden.size).toBeLessThanOrEqual(2);
  });

  it('asks for a param whose visibleWhen cannot be evaluated, keeps its `required`, and says so once', () => {
    const verdict = judgeActionParamConditions(
      [{ name: 'note', required: true, visibleWhen: 'record.not_declared_47671 == 1' }], {}, null, { label: 'Close' },
    );
    expect(names(verdict.hidden)).toEqual([]);
    expect(names(verdict.required)).toEqual(['note']);
    expect(String(warn.mock.calls[0]?.[0])).toContain('visibleWhen of param \'note\' of action "Close"');
  });

  it('reports a requiredWhen that cannot be evaluated instead of reading it as not required', () => {
    const params = [{ name: 'amount' }, { name: 'note', requiredWhen: 'record.amount > 1000' }];
    const verdict = judgeActionParamConditions(params, {}, null);
    expect(names(verdict.required)).toEqual([]);
    expect(verdict.unjudged.get('note')).toContain('no such overload');
    expect(judgeActionParamConditions(params, { amount: 2000 }, null).unjudged.size).toBe(0);
  });

  it('does not judge the requiredWhen of a param that is not asked for', () => {
    const verdict = judgeActionParamConditions(
      [{ name: 'note', visibleWhen: 'false', requiredWhen: 'record.nope == 1' }], {}, null,
    );
    expect(verdict.unjudged.size).toBe(0);
  });

  it('binds the members of the acting user the server knows, and no others', () => {
    const gate = (visibleWhen: string) => judgeActionParamConditions(
      [{ name: 'note', visibleWhen: '!(' + visibleWhen + ')' }], {},
      { id: 'u1', name: 'Ada', email: 'ada@example.com', positions: ['manager'], organizationId: 'org1' },
    ).hidden.has('note');
    expect(gate("'manager' in current_user.positions")).toBe(true);
    expect(gate("current_user.organizationId == 'org1'")).toBe(true);
    // Not evaluable on either side, so the param is asked for.
    expect(gate("current_user.name == 'Ada'")).toBe(false);
  });

  it('leaves current_user unbound for a call with no person', () => {
    const params = [{ name: 'note', requiredWhen: "'manager' in current_user.positions" }];
    expect(judgeActionParamConditions(params, {}, undefined).unjudged.get('note')).toContain('current_user');
  });

  it('reads today() in the given zone', () => {
    vi.useFakeTimers({ now: new Date('2027-01-02T20:00:00Z') });
    try {
      const params = [{ name: 'note', visibleWhen: "today() == date('2027-01-03')" }];
      expect(judgeActionParamConditions(params, {}, null).hidden.size).toBe(1);
      expect(judgeActionParamConditions(params, {}, null, { timezone: 'Asia/Shanghai' }).hidden.size).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
