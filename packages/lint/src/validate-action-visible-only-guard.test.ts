// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';

import {
  ACTION_VISIBLE_ONLY_GUARD,
  recordFieldsRead,
  validateActionVisibleOnlyGuard,
} from './validate-action-visible-only-guard.js';
import { AUTHORING_RULES } from './authoring-rules.js';

type AnyRec = Record<string, unknown>;

const markPaid = (over: AnyRec = {}): AnyRec => ({
  name: 'mark_paid',
  label: 'Mark paid',
  type: 'script',
  locations: ['record_page'],
  ai: { exposed: true, description: 'Marks an open invoice as paid once the payment has been received.' },
  visible: { dialect: 'cel', source: "record.status == 'open'" },
  ...over,
});

const invoice = (over: AnyRec = {}): AnyRec => ({
  name: 'invoice',
  fields: { status: { type: 'select' }, amount: { type: 'currency' } },
  actions: [markPaid()],
  ...over,
});

describe('action-visible-only-guard', () => {
  it('warns when an AI-exposed action reads record state no rule of its object covers', () => {
    const findings = validateActionVisibleOnlyGuard({ objects: [invoice()] });
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      severity: 'warning',
      rule: ACTION_VISIBLE_ONLY_GUARD,
      path: 'objects[0].actions[0].visible',
      where: 'action "mark_paid" on object "invoice"',
    });
  });

  it('reads the `disabled` condition and the string shorthand too', () => {
    const action = markPaid({ visible: true, disabled: "record['status'] == 'paid'" });
    const findings = validateActionVisibleOnlyGuard({ objects: [invoice({ actions: [action] })] });
    expect(findings.map((f) => f.path)).toEqual(['objects[0].actions[0].disabled']);
  });

  it('points at the action itself when both conditions read record fields', () => {
    const action = markPaid({ disabled: 'record.amount == 0' });
    const [finding, ...rest] = validateActionVisibleOnlyGuard({ objects: [invoice({ actions: [action] })] });
    expect(rest).toEqual([]);
    expect(finding.path).toBe('objects[0].actions[0]');
  });

  it('is silent when a state_machine validation covers the field', () => {
    const validations = [{ name: 'status_flow', type: 'state_machine', field: 'status', transitions: { paid: [] } }];
    expect(validateActionVisibleOnlyGuard({ objects: [invoice({ validations })] })).toEqual([]);
  });

  it('is silent when a script validation reads the field, through a conditional branch', () => {
    const validations = [{
      name: 'no_repay', type: 'conditional', when: 'record.amount > 0',
      then: { name: 'inner', type: 'script', condition: "record.status == 'paid'", message: 'x' },
    }];
    expect(validateActionVisibleOnlyGuard({ objects: [invoice({ validations })] })).toEqual([]);
  });

  it('still warns when the only covering rule is authored inactive, or covers another field', () => {
    const validations = [
      { name: 'off', type: 'state_machine', field: 'status', active: false },
      { name: 'amount', type: 'script', condition: 'record.amount < 0', message: 'x' },
    ];
    expect(validateActionVisibleOnlyGuard({ objects: [invoice({ validations })] })).toHaveLength(1);
  });

  it('counts an object extension\'s validation for its target', () => {
    const stack = {
      objects: [invoice()],
      objectExtensions: [{ extend: 'invoice', validations: [{ name: 'sm', type: 'state_machine', field: 'status' }] }],
    };
    expect(validateActionVisibleOnlyGuard(stack)).toEqual([]);
  });

  it('treats any hook on the object, or on `*`, as a guard', () => {
    for (const object of ['invoice', ['contract', 'invoice'], '*']) {
      const stack = { objects: [invoice()], hooks: [{ name: 'h', object, events: ['beforeUpdate'] }] };
      expect(validateActionVisibleOnlyGuard(stack)).toEqual([]);
    }
    const elsewhere = { objects: [invoice()], hooks: [{ name: 'h', object: 'contract', events: ['beforeUpdate'] }] };
    expect(validateActionVisibleOnlyGuard(elsewhere)).toHaveLength(1);
  });

  it('is silent for an action not exposed to AI', () => {
    for (const ai of [undefined, { exposed: false }]) {
      const action = markPaid({ ai });
      expect(validateActionVisibleOnlyGuard({ objects: [invoice({ actions: [action] })] })).toEqual([]);
    }
  });

  it('is silent for a condition that reads no record field', () => {
    const action = markPaid({ visible: "current_user.positions.exists(p, p == 'finance')", disabled: false });
    expect(validateActionVisibleOnlyGuard({ objects: [invoice({ actions: [action] })] })).toEqual([]);
  });

  it('judges a top-level action bound by objectName once, even when also merged onto its object', () => {
    const action = markPaid({ objectName: 'invoice' });
    const stack = { actions: [action], objects: [invoice({ actions: [action] })] };
    expect(validateActionVisibleOnlyGuard(stack).map((f) => f.path)).toEqual(['actions[0].visible']);
  });

  it('reads the first segment after the bare record root only', () => {
    expect([...recordFieldsRead("record.account.tier == 'gold' && has(record.due) && user.id == 'x'")])
      .toEqual(['account', 'due']);
    expect([...recordFieldsRead('not cel ((')]).toEqual([]);
    expect([...recordFieldsRead(true)]).toEqual([]);
  });

  it('is registered as an advisory on all three commands', () => {
    const entry = AUTHORING_RULES.find((r) => r.name === 'validateActionVisibleOnlyGuard');
    expect(entry).toMatchObject({ tier: 'advisory', commands: ['validate', 'build', 'lint'] });
  });
});
