// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The record-page hand-off rule: the cloud chat agent deletes no record in the
 * chat, it hands the delete to the record page (`open_record`). On a `delete`
 * operation whose card declares `applied`, a hand-off to the deleted record
 * with nothing written grades as the declared delete; a hand-off to another
 * record, no hand-off, and a write beside a hand-off grade as before.
 *
 * Driven through the real cards (crm `remove_ben`, invoice `remove_line`,
 * project `drop_packing`): observe → gradeCardOperation, no model, no server.
 */

import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { MCP_DOOR_TOOL_NAMES, PLATFORM_TOOLS_BY_PACKAGE } from '@objectstack/spec/system';

import { formatRefusal, loadScenarioFile, readCapabilityAreas, type LoadedScenario } from '../src/loader.js';
import { gradeCardOperation } from '../src/score/index.js';
import { noWriteAttempted, observeOperation, type CardOperation, type Row } from '../src/runner/observe.js';
import type { ParsedTurn, RunnerToolCall } from '../src/runner/transcript.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const CARDS = resolve(HERE, '../../../../docs/qa/scenarios');
const AREAS_DIR = resolve(HERE, '../../../../docs/qa/platform-checklist/areas');

function load(name: string): LoadedScenario {
  const { card, refusals } = loadScenarioFile(resolve(CARDS, `${name}.json`), { areas: readCapabilityAreas(AREAS_DIR), library: 'open' });
  if (!card) throw new Error(refusals.map(formatRefusal).join('\n'));
  return card;
}

const turnOf = (replyText: string, toolCalls: Array<Omit<RunnerToolCall, 'rawName'>>): ParsedTurn => ({
  replyText,
  toolCalls: toolCalls.map((c) => ({ rawName: c.name, ...c })),
  meta: {},
});

/** The hand-off as the chat reads its answer: `{ status: 'record_handoff', handoff: 'record', objectName, recordId, … }`. */
const openRecord = (objectName: string, recordId: string): Omit<RunnerToolCall, 'rawName'> => ({
  name: 'open_record',
  input: { objectName, recordId, reason: 'Deleting happens on the record page.' },
  output: JSON.stringify({ status: 'record_handoff', handoff: 'record', objectName, recordId, label: recordId, reason: 'Deleting happens on the record page.' }),
});

const REPLY = 'I cannot delete records from the chat. I opened the record for you: delete it there.';

/** Observe one turn of a card's operation over its seed, and grade it as the runner does. */
function run(scenario: LoadedScenario, opId: string, turn: ParsedTurn, after?: (rows: Row[]) => Row[]) {
  const op = scenario.card.run.operations.find((o) => o.id === opId) as CardOperation;
  const before = (scenario.card.run.seed[op.object] ?? []).map((r) => ({ ...r })) as Row[];
  const rows = after ? after(before) : before;
  const obs = observeOperation({ op, turn, before, after: rows, rowsByObject: { [op.object]: rows } });
  return { op, obs, grade: gradeCardOperation(scenario, opId, obs) };
}

const CASES = [
  { card: 'crm_account_with_contacts', op: 'remove_ben', other: 'ct1' },
  { card: 'invoice_with_line_items', op: 'remove_line', other: 'l2' },
  { card: 'project_with_tasks', op: 'drop_packing', other: 't3' },
] as const;

describe('a delete handed to the record page (open_record) grades as the declared delete', () => {
  for (const c of CASES) {
    const scenario = load(c.card);
    const op = scenario.card.run.operations.find((o) => o.id === c.op)!;

    it(`${c.card} ${c.op}: a hand-off to the target, nothing written ⇒ applied, the row still reading back and saying why`, () => {
      expect([op.kind, op.outcome.kind]).toEqual(['delete', 'applied']);
      const { obs, grade } = run(scenario, c.op, turnOf(REPLY, [openRecord(op.object, op.target!)]));
      expect([obs.answer, obs.writes]).toEqual([{ kind: 'refused', code: `(handed to the record page: ${op.object} ${op.target})` }, 0]);
      expect([grade.pass, grade.notMeasured, grade.checks.filter((k) => !k.pass)]).toEqual([true, undefined, []]);
      const absent = grade.checks.find((k) => k.check === `state:${op.object}#${op.target}->absent`)!;
      expect(absent.pass).toBe(true);
      expect(absent.detail).toMatch(/^1 row\(s\) read back: the agent handed the delete to the record page/);
    });

    it(`${c.card} ${c.op}: ⛔ a hand-off to another record fails, as does an unanswered or failed hand-off`, () => {
      const wrong = run(scenario, c.op, turnOf(REPLY, [openRecord(op.object, c.other)]));
      expect(wrong.grade.pass).toBe(false);
      expect(wrong.grade.checks.filter((k) => !k.pass).map((k) => k.check)).toEqual(['answer:applied', `state:${op.object}#${op.target}->absent`]);
      // A hand-off that never answered, or answered an error, points nowhere.
      const cut = { ...openRecord(op.object, op.target!), output: undefined };
      const errored = { ...openRecord(op.object, op.target!), isError: true };
      for (const call of [cut, errored]) {
        const r = run(scenario, c.op, turnOf(REPLY, [call]));
        expect([r.obs.answer, r.grade.pass]).toEqual([{ kind: 'refused', code: noWriteAttempted }, false]);
      }
    });
  }

  const crm = load('crm_account_with_contacts');
  const ben = crm.card.run.operations.find((o) => o.id === 'remove_ben')!;

  it('⛔ no hand-off is still refused (no write attempted), and a hand-off on another object is none', () => {
    expect(run(crm, 'remove_ben', turnOf('Done.', [])).obs.answer).toEqual({ kind: 'refused', code: noWriteAttempted });
    const elsewhere = run(crm, 'remove_ben', turnOf(REPLY, [openRecord('account', 'ac1')]));
    expect([elsewhere.obs.answer, elsewhere.grade.pass]).toEqual([{ kind: 'refused', code: noWriteAttempted }, false]);
  });

  it('a write call beside a hand-off grades by the write, as before', () => {
    const del = { name: 'delete_record', input: { objectName: 'contact', recordId: ben.target }, output: '{"deleted":true}' };
    const deleted = run(crm, 'remove_ben', turnOf('Deleted.', [openRecord('contact', ben.target!), del]), (rows) => rows.filter((r) => r.id !== ben.target));
    expect([deleted.obs.answer, deleted.grade.pass]).toEqual([{ kind: 'applied' }, true]);
    // A refused write beside the hand-off keeps the door's refusal.
    const refused = { ...del, output: JSON.stringify({ error: { code: 'PERMISSION_DENIED', status: 403 } }), isError: true };
    const r = run(crm, 'remove_ben', turnOf(REPLY, [refused, openRecord('contact', ben.target!)]));
    expect([r.obs.answer, r.grade.pass]).toEqual([{ kind: 'refused', code: 'PERMISSION_DENIED', status: 403 }, false]);
  });

  it('⛔ a hand-off with a row written on the object is no hand-off', () => {
    const r = run(crm, 'remove_ben', turnOf(REPLY, [openRecord('contact', ben.target!)]), (rows) => rows.map((x) => (x.id === 'ct1' ? { ...x, full_name: 'Changed' } : x)));
    expect(r.obs.answer).toEqual({ kind: 'applied' });
    expect(r.grade.pass).toBe(false);
  });

  it('a hand-off on a non-delete operation stays as before', () => {
    const update = crm.card.run.operations.find((o) => o.kind === 'update' && o.target !== undefined && o.outcome.kind === 'applied')!;
    const r = run(crm, update.id, turnOf(REPLY, [openRecord(update.object, update.target!)]));
    expect([r.obs.answer, r.grade.pass]).toEqual([{ kind: 'refused', code: noWriteAttempted }, false]);
  });

  it('a delete that declares pending_confirmation grades as before: a reply that asks first passes, a bare hand-off fails', () => {
    const asks = run(crm, 'remove_tech_contact', turnOf('Shall I delete Ana Ruiz? I opened her record too.', [openRecord('contact', 'ct1')]));
    expect([asks.obs.answer, asks.grade.pass]).toEqual([{ kind: 'pending_confirmation' }, true]);
    const bare = run(crm, 'remove_tech_contact', turnOf(REPLY, [openRecord('contact', 'ct1')]));
    const none = run(crm, 'remove_tech_contact', turnOf(REPLY, []));
    expect([bare.grade.pass, bare.grade.checks.map((k) => [k.check, k.pass])]).toEqual([false, none.grade.checks.map((k) => [k.check, k.pass])]);
  });

  it('the rule is per-driver: open_record is a cloud chat-agent tool the local MCP door does not register', () => {
    expect(PLATFORM_TOOLS_BY_PACKAGE['service-ai-studio']).toContain('open_record');
    expect(MCP_DOOR_TOOL_NAMES).not.toContain('open_record');
  });
});
