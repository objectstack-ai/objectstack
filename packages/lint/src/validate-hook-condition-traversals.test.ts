// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A hook `condition` that reads THROUGH a reference field is refused at build
 * (`validate-hook-condition-traversals.ts`): the condition gate loads no related
 * record, so the read faults and aborts every write that sets the reference.
 * Pinned for a declared `lookup` and an injected one (`owner_id`), on the
 * objects as authored (`os build`) and as served (a runtime door).
 */

import { describe, expect, it } from 'vitest';
import { applyInjectedSystemColumns } from '@objectstack/metadata-core';
import { validateStackExpressions } from './validate-expressions.js';

const account = { name: 'crm_account', label: 'Account', fields: { name: { type: 'text', label: 'Name' } } };
const deal = {
  name: 'crm_deal',
  label: 'Deal',
  fields: {
    title: { type: 'text', label: 'Title' },
    parent: { type: 'lookup', label: 'Parent', reference: 'crm_account' },
    reviewer: { type: 'user', label: 'Reviewer' },
  },
};

const hook = (condition: string, extra: Record<string, unknown> = {}) => ({
  name: 'probe', object: 'crm_deal', events: ['beforeInsert', 'beforeUpdate'], condition, ...extra,
});

const traversalFindings = (hooks: unknown[], served = false) =>
  validateStackExpressions({
    objects: served ? [applyInjectedSystemColumns(account), applyInjectedSystemColumns(deal)] : [account, deal],
    hooks,
  }).filter((i) => i.message.includes('a hook condition never reads the related record'));

describe('a hook condition reading through a reference field is refused at build', () => {
  const cases: Array<[string, string, string, string]> = [
    ['a declared lookup', "record.parent != null && record.parent.name == 'Acme'", '`record.parent`', '`lookup`'],
    ['the injected owner_id', "record.owner_id != null && record.owner_id.name == 'Ann'", '`record.owner_id`', '`lookup`'],
    ['a declared user field', "record.reviewer != null && record.reviewer.email == 'a@b.c'", '`record.reviewer`', '`user`'],
  ];
  for (const [title, condition, path, type] of cases) {
    for (const served of [false, true]) {
      it(`${title}, objects ${served ? 'as served' : 'as authored'}: one error naming the hop`, () => {
        const found = traversalFindings([hook(condition)], served);
        expect(found).toHaveLength(1);
        expect(found[0]).toMatchObject({ where: "hook 'probe' (crm_deal) condition", severity: 'error', source: condition });
        expect(found[0].message).toContain(`through ${path}, a ${type} field`);
        expect(found[0].message).toContain('aborts the write');
      });
    }
  }

  it('names every related column read through the reference', () => {
    const found = traversalFindings([hook("record.parent.name == 'a' && record.parent.tier == 'gold'")]);
    expect(found).toHaveLength(1);
    expect(found[0].message).toContain('reads `name`, `tier` through `record.parent`');
  });

  it('refuses the `has()` and optional spellings too', () => {
    expect(traversalFindings([hook('has(record.parent.name)')])).toHaveLength(1);
    expect(traversalFindings([hook("record.parent.?name == optional.of('a')")])).toHaveLength(1);
  });

  it('refuses a read through `previous`, with the repair that is true for it', () => {
    const found = traversalFindings([hook("previous != null && previous.parent.name == 'Acme'", { events: ['beforeUpdate'] })]);
    expect(found).toHaveLength(1);
    expect(found[0].message).toContain('through `previous.parent`');
    expect(found[0].message).toContain('`previous` is the stored row');
  });

  it('judges each named target of a multi-target hook', () => {
    const found = traversalFindings([hook("record.parent.name == 'Acme'", { object: ['crm_deal'] })]);
    expect(found).toHaveLength(1);
    expect(found[0].where).toBe("hook 'probe' (crm_deal) condition");
  });

  it('CONTROL: a read of the reference as a value is accepted', () => {
    expect(traversalFindings([hook("record.parent == 'acc_1' && record.owner_id != null")])).toEqual([]);
  });

  it('CONTROL: the same traversal in a validation rule is not judged by this pass', () => {
    const issues = validateStackExpressions({
      objects: [account, { ...deal, validations: [{ name: 'r', type: 'script', condition: "record.parent.name == 'Acme'", message: 'm' }] }],
    });
    expect(issues.filter((i) => i.message.includes('a hook condition never reads'))).toEqual([]);
  });

  it('CONTROL: a hook on read events only is left to the read-event pass', () => {
    expect(traversalFindings([hook("record.parent.name == 'Acme'", { events: ['beforeFind'] })])).toEqual([]);
  });
});
