// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A hook `condition` that reads THROUGH a reference field is refused at build
 * (`validate-hook-condition-traversals.ts`): the condition gate loads no related
 * record, so the read faults and aborts every write that sets the reference.
 * Pinned for a declared `lookup` and an injected one (`owner_id`), on the
 * objects as authored (`os build`) and as served (a runtime door); and for a
 * wildcard hook (`object: '*'`), judged against the injected reference columns.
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

describe("a wildcard hook (`object: '*'`) is judged against the injected reference columns", () => {
  const wildcard = (condition: string, extra: Record<string, unknown> = {}) => hook(condition, { object: '*', ...extra });

  const injected: Array<[string, string]> = [
    ['owner_id', "record.owner_id != null && record.owner_id.name == 'Ann'"],
    ['created_by', "record.created_by.email == 'a@b.c'"],
    ['updated_by', "has(record.updated_by.name)"],
    ['organization_id', "record.organization_id.?name == optional.of('Acme')"],
    ['owning_business_unit_id', "record.owning_business_unit_id['name'] == 'EMEA'"],
  ];
  for (const [column, condition] of injected) {
    for (const served of [false, true]) {
      it(`the injected ${column}, objects ${served ? 'as served' : 'as authored'}: the finding a named object gets`, () => {
        const found = traversalFindings([wildcard(condition)], served);
        expect(found).toHaveLength(1);
        expect(found[0]).toMatchObject({ where: "hook 'probe' (*) condition", severity: 'error', source: condition });
        expect(found[0].message).toContain(`through \`record.${column}\`, a \`lookup\` field`);
        expect(found[0].message).toContain('aborts the write');
      });
    }
  }

  it('with no object in the stack at all', () => {
    const found = validateStackExpressions({ hooks: [wildcard("record.owner_id.name == 'Ann'")] })
      .filter((i) => i.message.includes('a hook condition never reads the related record'));
    expect(found).toHaveLength(1);
    expect(found[0].where).toBe("hook 'probe' (*) condition");
  });

  it('refuses a read through `previous`, with the repair that is true for it', () => {
    const found = traversalFindings([wildcard("previous != null && previous.owner_id.name == 'Ann'", { events: ['beforeUpdate'] })]);
    expect(found).toHaveLength(1);
    expect(found[0].message).toContain('through `previous.owner_id`');
    expect(found[0].message).toContain('`previous` is the stored row');
  });

  it("judges a list holding only the wildcard (`object: ['*']`), the finding the string spelling gets", () => {
    const condition = "record.owner_id.name == 'Ann'";
    for (const served of [false, true]) {
      const found = traversalFindings([hook(condition, { object: ['*'] })], served);
      expect(found).toHaveLength(1);
      expect(found[0]).toMatchObject({ where: "hook 'probe' (*) condition", severity: 'error', source: condition });
      expect(found[0].message).toContain('through `record.owner_id`, a `lookup` field');
    }
  });

  it("judges the wildcard listed beside a named target, next to that target's own finding", () => {
    const found = traversalFindings([hook("record.owner_id.name == 'Ann'", { object: ['*', 'crm_deal'] })]);
    expect(found.map((i) => i.where)).toEqual(["hook 'probe' (crm_deal) condition", "hook 'probe' (*) condition"]);
  });

  it('CONTROL: own scalar columns, and an injected reference read as a value, stay clean', () => {
    expect(traversalFindings([wildcard("record.status == 'open' && record.amount > 10 && record.owner_id != null")])).toEqual([]);
    expect(traversalFindings([wildcard("record.owner_id == 'usr_1' && previous != null && previous.created_by != record.updated_by")], true)).toEqual([]);
  });

  it("CONTROL: a read through a reference only some object declares is not judged on the wildcard", () => {
    expect(traversalFindings([wildcard("record.parent.name == 'Acme'")])).toEqual([]);
  });

  it('CONTROL: a wildcard hook on read events only is left to the read-event pass', () => {
    expect(traversalFindings([wildcard("record.owner_id.name == 'Ann'", { events: ['beforeFind'] })])).toEqual([]);
  });
});
