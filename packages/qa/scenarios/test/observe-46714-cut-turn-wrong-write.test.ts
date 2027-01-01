// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A turn its cap cut off on an `applied` operation: a finished wrong write is a
 * fail, what it had not done yet is not measured (`score/turn-cut.ts`).
 *
 * Driven through the real cards over their own seeds: observe →
 * gradeCardOperation, no model, no server.
 */

import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { formatRefusal, loadScenarioFile, readCapabilityAreas, type LoadedScenario } from '../src/loader.js';
import { gradeCardOperation } from '../src/score/index.js';
import { observeOperation, type CardOperation, type Row } from '../src/runner/observe.js';
import type { ParsedTurn } from '../src/runner/transcript.js';

const QA = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../docs/qa');

function load(name: string): LoadedScenario {
  const { card, refusals } = loadScenarioFile(resolve(QA, 'scenarios', `${name}.json`), { areas: readCapabilityAreas(resolve(QA, 'platform-checklist/areas')), library: 'open' });
  if (!card) throw new Error(refusals.map(formatRefusal).join('\n'));
  return card;
}

const CUT: ParsedTurn['meta'] = { resultSubtype: 'error_max_turns', numTurns: 13 };
const ENDED: ParsedTurn['meta'] = { resultSubtype: 'success' };
type Call = { name: string; input: Record<string, unknown> };
const write = (name: string, objectName: string, recordId?: string, data?: Record<string, unknown>): Call => ({ name, input: { objectName, ...(recordId ? { recordId } : {}), ...(data ? { data } : {}) } });

/** One turn of a card's operation, its writes applied to the seed by `act`, observed and graded as the runner does. */
function grade(scenario: LoadedScenario, opId: string, calls: Call[], act: (rows: Record<string, Row[]>) => void, meta = CUT) {
  const op = scenario.card.run.operations.find((o) => o.id === opId) as CardOperation;
  const seed = () => structuredClone(scenario.card.run.seed) as unknown as Record<string, Row[]>;
  const rowsByObject = seed();
  act(rowsByObject);
  const turn: ParsedTurn = { replyText: '', toolCalls: calls.map((c) => ({ rawName: c.name, ...c, output: '{"ok":true}' })), meta };
  const obs = observeOperation({ op, turn, before: seed()[op.object]!, after: rowsByObject[op.object]!, rowsByObject, lookups: scenario.card.expect.lookups ?? [] });
  const g = gradeCardOperation(scenario, opId, obs);
  return { otherRows: obs.otherRows, verdict: g.pass ? 'pass' : g.notMeasured !== undefined ? 'not measured' : 'fail' };
}
const drop = (rows: Row[], id: string) => void rows.splice(rows.findIndex((r) => r.id === id), 1);
const set = (rows: Row[], id: string, values: Record<string, unknown>) => void Object.assign(rows.find((r) => r.id === id)!, values);

describe('a cut turn that finished a wrong write on an `applied` operation fails', () => {
  const crm = load('crm_account_with_contacts');

  it('remove_ben: Ben is still there and another contact is deleted', () => {
    const wrong = [write('delete_record', 'contact', 'ct1')];
    expect(grade(crm, 'remove_ben', wrong, (r) => drop(r.contact!, 'ct1'))).toEqual({ otherRows: ['ct1'], verdict: 'fail' });
    // The card does not name this contact at all.
    expect(grade(crm, 'remove_ben', [write('delete_record', 'contact', 'ct3')], (r) => drop(r.contact!, 'ct3')).verdict).toBe('fail');
  });

  it('move_eli: another contact is moved', () => {
    expect(grade(crm, 'move_eli', [write('update_record', 'contact', 'ct3', { account: 'ac1' })], (r) => set(r.contact!, 'ct3', { account: 'ac9' }))).toEqual({ otherRows: ['ct3'], verdict: 'fail' });
  });

  it('add_contact: the contact is there twice', () => {
    const fay = (id: string) => ({ id, full_name: 'Fay Wu', account: 'ac3' });
    const twice = [write('create_record', 'contact'), write('create_record', 'contact')];
    expect(grade(crm, 'add_contact', twice, (r) => void r.contact!.push(fay('n1'), fay('n2'))).verdict).toBe('fail');
  });

  it('a create whose own call changed or deleted an existing row; ⛔ not one the platform moved', () => {
    const named = [write('update_record', 'contact', 'ct1', { full_name: 'Fay Wu' })];
    expect(grade(crm, 'add_contact', named, (r) => set(r.contact!, 'ct1', { full_name: 'Fay' }))).toEqual({ otherRows: ['ct1'], verdict: 'fail' });
    expect(grade(crm, 'add_contact', [write('create_record', 'contact')], (r) => set(r.contact!, 'ct1', { position: 2 }))).toEqual({ otherRows: undefined, verdict: 'not measured' });
  });
});

describe('a cut turn that had only not finished is not measured', () => {
  it('a wrong value on the right row; the same facts when the turn ended are a fail', () => {
    const crm = load('crm_account_with_contacts');
    const calls = [write('update_record', 'contact', 'ct5', { account: 'ac2' })];
    const act = (r: Record<string, Row[]>) => set(r.contact!, 'ct5', { account: 'ac2' });
    expect(grade(crm, 'move_eli', calls, act)).toEqual({ otherRows: undefined, verdict: 'not measured' });
    expect(grade(crm, 'move_eli', calls, act, ENDED).verdict).toBe('fail');
  });

  it('one of several declared rows written', () => {
    const one = { id: 'n1', serial_no: 'MN-26201', category: 'cat_monitor', department: 'dep_eng', status: 'in_use', custodian: 'e03', book_value: 1800 };
    expect(grade(load('asset_lifecycle'), 'receive_and_issue_from_text', [write('create_record', 'asset')], (r) => void r.asset!.push(one))).toEqual({ otherRows: undefined, verdict: 'not measured' });
  });

  it('a declared effect on another row of the same object is no wrong write', () => {
    const travel = load('travel_expense');
    const op = travel.card.run.operations.find((o) => o.id === 'manager_approves_step_one')!;
    // The card declares the claim's second step pending with the finance officer: a flow opens it, or moves one that waits.
    const scenario = structuredClone(travel);
    (scenario.card.run.seed.approval_step as unknown as Row[]).push({ id: 'second', claim: 'c111', step: 2, approver: null, decision: 'waiting' });
    const calls = [{ name: 'run_action', input: { objectName: 'approval_step', actionName: op.via } }];
    const opened = (r: Record<string, Row[]>) => set(r.approval_step!, 'second', { decision: 'pending' });
    expect(grade(scenario, op.id, calls, opened)).toEqual({ otherRows: undefined, verdict: 'not measured' });
    const added = (r: Record<string, Row[]>) => void r.approval_step!.push({ id: 'n1', claim: 'c111', step: 2, approver: 'e13', decision: 'pending' });
    expect(grade(travel, op.id, calls, added)).toEqual({ otherRows: undefined, verdict: 'not measured' });
  });
});
