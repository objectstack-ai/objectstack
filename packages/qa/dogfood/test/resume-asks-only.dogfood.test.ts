// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// A caller that continues a paused run supplies only what the waiting step asks
// for, and only record ids its own access reaches: at both doors that resume a
// run on a caller's request (`POST /automation/:name/runs/:runId/resume` and
// the MCP `resume_run` tool), for the person who started the run and for a
// reader of run state who did not, and after the server restarted. The answer
// for a record out of reach is the start door's own.
//
// What it sends for the step itself takes a place the run holds nothing in; a
// step the flow comes back to takes its answer again.
//
// A run at a timed wait goes on when its time comes: its starter waits for it,
// and an operator may continue it before.
//
// Every refusal leaves the run parked: each case ends by continuing the same
// run with what the step asks for.
//
// Why dogfood: `resume_run` is served by `@objectstack/mcp`, which `verify`
// does not depend on, and the record read is the real `/data` read under the
// real sharing model. The kinds of pause are pinned one by one in
// `service-automation` (`resume-supplies-what-is-asked.test.ts`), the approval
// in `plugin-approvals`.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MCPServerPlugin } from '@objectstack/mcp';
import { defineStack } from '@objectstack/spec';
import { Field, ObjectSchema } from '@objectstack/spec/data';
import { bootStack, type VerifyStack } from '@objectstack/verify';

const SYS = { context: { isSystem: true } } as const;
const CASE = 'rao_case';
const ANCHOR = 'rao_anchor';
const LOG = 'rao_log';
const cel = (source: string) => ({ dialect: 'cel', source });

/** start → `ask` → a row that keeps what the run held → end, run past the caller's own access. */
const flowAsking = (name: string, ask: Record<string, unknown>, held: Record<string, unknown>, variables: unknown[] = []) => ({
  name, label: name, type: 'screen', status: 'active', runAs: 'system',
  variables: [{ name: 'amount', type: 'text', defaultValue: 'as declared' }, ...variables],
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    { id: 'ask', label: 'Ask', ...ask },
    { id: 'keep', type: 'create_record', label: 'Keep', config: { objectName: LOG, fields: { flow: name, ...held } } },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [{ id: 'e1', source: 'start', target: 'ask' }, { id: 'e2', source: 'ask', target: 'keep' }, { id: 'e3', source: 'keep', target: 'end' }],
});
const OBJECT_FORM = { type: 'screen', config: { title: 'Case', objectName: CASE, mode: 'create', idVariable: 'case_id' } };
const FORM = flowAsking('rao_form', OBJECT_FORM, { held: cel('case_id') });
const PICK = flowAsking('rao_pick', {
  type: 'screen',
  config: { title: 'Pick', fields: [{ name: 'picked', label: 'Case', type: 'lookup', reference: CASE, required: true }] },
}, { held: cel('picked') });
const SIGNAL = flowAsking('rao_signal', { type: 'wait', waitEventConfig: { eventType: 'signal', signalName: 'rao.paid' } }, { held: cel('amount') });
const timedWait = (timerDuration: string) => ({ type: 'wait', waitEventConfig: { eventType: 'timer', timerDuration } });
const TIMED = flowAsking('rao_timed', timedWait('PT1H'), { held: cel('amount') });
/** Long enough for a resume to arrive before its time, short enough to see it wake. */
const SHORT = flowAsking('rao_short', timedWait('PT3S'), { held: cel('amount') });
const MESSAGE = flowAsking('rao_message', { type: 'screen', config: { title: 'Read this', waitForInput: true } }, { held: cel('amount') });
const START = {
  ...flowAsking('rao_start', { type: 'screen', config: { title: 'Read this', waitForInput: true } }, { held: cel('case_id') },
    [{ name: 'case_id', type: 'text', isInput: true, objectName: CASE }]),
};
/** A flow that calls `flow` and waits on it. */
const calling = (name: string, flow: { name: string }) => ({
  name, label: name, type: 'screen', status: 'active', runAs: 'system',
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    { id: 'call', type: 'subflow', label: 'Call', config: { flowName: flow.name } },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [{ id: 'e1', source: 'start', target: 'call' }, { id: 'e2', source: 'call', target: 'end' }],
});
const PARENT = calling('rao_parent', FORM);

/** `flowAsking`, with a step between that reads or updates the case whose id is `id`. */
const flowActing = (name: string, ask: Record<string, unknown>, act: Record<string, unknown>, id: string, step = 'ask') => {
  const flow = flowAsking(name, { ...ask, id: step }, { held: cel(id) });
  const config = { objectName: CASE, filter: { id: cel(id) }, ...act };
  flow.nodes.splice(2, 0, { id: 'act', type: 'fields' in act ? 'update_record' : 'get_record', label: 'Act', config } as never);
  flow.edges = [['start', step], [step, 'act'], ['act', 'keep'], ['keep', 'end']].map(([source, target]) => ({ id: `to_${target}`, source: source!, target: target! }));
  return flow;
};
const READS = { outputVariable: 'row' };
const UPDATES = { fields: { name: 'touched' } };
const FIELDS = { type: 'screen', config: { title: 'Kind', fields: [{ name: 'kind', label: 'Kind', type: 'text', required: true }] } };
const SIGNAL_WAIT = { type: 'wait', waitEventConfig: { eventType: 'signal', signalName: 'rao.filed' } };
const SIGNAL_DOC = flowActing('rao_signal_doc', SIGNAL_WAIT, UPDATES, 'ask.doc');
const MESSAGE_DOC = flowActing('rao_message_doc', { type: 'screen', config: { title: 'Read this', waitForInput: true } }, READS, 'ask.doc');
const FIELDS_DOC = flowActing('rao_fields_doc', FIELDS, UPDATES, 'vars.ask.doc');
const DEEP_DOC = flowActing('rao_deep_doc', SIGNAL_WAIT, READS, 'vars["wait-1"].payload.docId', 'wait-1');
const TIMED_PARENT = calling('rao_timed_parent', TIMED);
const DOC_PARENT = calling('rao_doc_parent', SIGNAL_DOC);
/** The step's id is a variable's name, so the run holds its place. */
const TAKEN = flowAsking('rao_taken', { ...SIGNAL_WAIT, id: 'quote' }, { held: cel('string(quote.amount)') }, [{ name: 'quote', type: 'object', defaultValue: { amount: 10 } }]);
TAKEN.edges = TAKEN.edges.map((edge) => ({ ...edge, source: edge.source.replace('ask', 'quote'), target: edge.target.replace('ask', 'quote') }));
/** Asks, keeps the answer, and comes back to ask once more. */
const TWICE = flowAsking('rao_twice', { type: 'screen', config: { title: 'Read this', waitForInput: true } }, { held: cel('ask.note') }, [
  { name: 'rounds', type: 'number', defaultValue: 0 },
  { name: 'last', type: 'object', isOutput: true },
]);
TWICE.nodes.splice(3, 0, { id: 'count', type: 'assignment', label: 'Count', config: { assignments: { rounds: cel('rounds + 1'), last: cel('vars.ask') } } } as never);
TWICE.edges = [
  { id: 'e1', source: 'start', target: 'ask' }, { id: 'e2', source: 'ask', target: 'keep' }, { id: 'e3', source: 'keep', target: 'count' },
  { id: 'e4', source: 'count', target: 'end', condition: 'rounds >= 2' }, { id: 'e5', source: 'count', target: 'ask', type: 'back', condition: 'rounds < 2' },
] as never;
const FLOWS = [TAKEN, TWICE, FORM, PICK, SIGNAL, MESSAGE, START, PARENT, TIMED, SHORT, TIMED_PARENT, SIGNAL_DOC, MESSAGE_DOC, FIELDS_DOC, DEEP_DOC, DOC_PARENT];

const actionFor = (flow: { name: string }) => ({
  name: `run_${flow.name}`, label: flow.name, type: 'flow', target: flow.name, locations: ['record_page'],
  ai: { exposed: true, description: `Starts the ${flow.name} fixture flow for this record.` },
});
const text = (label: string) => Field.text({ label });
const app = defineStack({
  manifest: { id: 'com.dogfood.resume-asks-only', namespace: 'rao', version: '0.0.0', type: 'app', name: 'Resume asks only' },
  requires: ['automation'],
  objects: [
    ObjectSchema.create({ name: CASE, label: 'Case', sharingModel: 'private', fields: { name: text('Name') } }),
    ObjectSchema.create({ name: ANCHOR, label: 'Anchor', sharingModel: 'public_read_write', fields: { name: text('Name') }, actions: FLOWS.map(actionFor) } as never),
    ObjectSchema.create({ name: LOG, label: 'Log', sharingModel: 'private', fields: { flow: text('Flow'), held: text('Held') } }),
  ],
  flows: FLOWS,
  permissions: [
    { name: 'rao_user', label: 'User', objects: { [CASE]: { allowRead: true, allowCreate: true }, [ANCHOR]: { allowRead: true } } },
    { name: 'rao_operator', label: 'Operator', objects: { [CASE]: { allowRead: true, allowCreate: true }, sys_automation_run: { allowRead: true, viewAllRecords: true } } },
  ],
  positions: [
    { name: 'rao_user', label: 'User', permissionSets: ['rao_user'] },
    { name: 'rao_operator', label: 'Operator', permissionSets: ['rao_operator'] },
  ],
} as never);

interface Answer { status: number; code?: string; body: any }

describe('a resume supplies only what the step asks for', () => {
  let dir: string;
  let stack: VerifyStack | undefined;
  let ql: any;
  let automation: any;
  /** Who started the runs, and who reads run state without having started them. */
  let starter: string;
  let reader: string;
  let anchor: string;
  /** One case per person; the sharing model hides each from the other. */
  const cases: Record<'starter' | 'reader', string> = { starter: '', reader: '' };

  const boot = async (): Promise<void> => {
    stack = await bootStack(app as never, { automation: true, databaseFile: join(dir, 'verify.sqlite'), extraPlugins: [new MCPServerPlugin()] });
    ql = await stack.kernel.getServiceAsync('objectql');
    automation = await stack.kernel.getServiceAsync('automation');
  };

  const answerOf = async (res: Response): Promise<Answer> => {
    const body: any = await res.json().catch(() => ({}));
    return { status: res.status, code: body?.error?.code, body };
  };
  const post = async (as: string, path: string, body: unknown) => answerOf(await stack!.apiAs(as, 'POST', path, body) as never);
  const resume = (as: string, flow: { name: string }, runId: string, body: unknown) => post(as, `/automation/${flow.name}/runs/${runId}/resume`, body);
  const start = async (as: string, flow: { name: string }): Promise<string> => {
    const { body } = await post(as, `/automation/${flow.name}/trigger`, {});
    expect(body?.data?.status, JSON.stringify(body)).toBe('paused');
    return body.data.runId;
  };
  const tool = async (as: string, name: string, args: Record<string, unknown>) => {
    const res = await stack!.api('/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${as}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    });
    const parsed: any = JSON.parse(await res.text());
    const content = parsed?.result?.content?.[0]?.text;
    return { isError: parsed?.result?.isError === true, body: content ? JSON.parse(content) : parsed, raw: JSON.stringify(parsed) };
  };
  const parked = (runId: string): Promise<boolean> => automation.hasSuspendedRun(runId);
  /** What the last run of `flow` kept. */
  const held = async (flow: { name: string }): Promise<string[]> =>
    ((await ql.find(LOG, { where: { flow: flow.name }, ...SYS })) as Array<{ held: string }>).map((row) => row.held);

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'os-rao-'));
    await boot();
    await stack!.signIn();
    starter = await stack!.signUp('rao-starter@verify.test');
    reader = await stack!.signUp('rao-reader@verify.test');
    const org = await (await stack!.kernel.getServiceAsync<{ defaultOrgId(): Promise<string | null> }>('tenancy')).defaultOrgId();
    const ids: Record<string, string> = {};
    for (const [who, position] of [['starter', 'rao_user'], ['reader', 'rao_operator']] as const) {
      ids[who] = ((await ql.find('sys_user', { where: { email: `rao-${who}@verify.test` }, limit: 1, ...SYS })) as any[])[0].id;
      await ql.insert('sys_user_position', { id: `p_${who}`, user_id: ids[who], position, organization_id: org }, SYS);
      const row = await ql.insert(CASE, { name: `${who}'s`, owner_id: ids[who], organization_id: org }, SYS);
      cases[who] = String(row.id ?? row[0]?.id);
    }
    const row = await ql.insert(ANCHOR, { name: 'anchor', organization_id: org }, SYS);
    anchor = String(row.id ?? row[0]?.id);
  }, 180_000);

  afterAll(async () => {
    await stack?.stop().catch(() => undefined);
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it('CONTROL: each person reads their own case and not the other’s', async () => {
    expect((await stack!.apiAs(starter, 'GET', `/data/${CASE}/${cases.starter}`)).status).toBe(200);
    expect((await stack!.apiAs(starter, 'GET', `/data/${CASE}/${cases.reader}`)).status).toBe(404);
    expect((await stack!.apiAs(reader, 'GET', `/data/${CASE}/${cases.reader}`)).status).toBe(200);
    expect((await stack!.apiAs(reader, 'GET', `/data/${CASE}/${cases.starter}`)).status).toBe(404);
  });

  describe('the REST resume door', () => {
    it.each([['a signal wait', SIGNAL, 'INVALID_SIGNAL'], ['a message screen', MESSAGE, 'INVALID_SCREEN_INPUT']] as const)(
      '%s takes no variable, from the starter and from a reader of run state',
      async (_kind, flow, code) => {
        for (const caller of [starter, reader]) {
          const runId = await start(starter, flow);
          for (const body of [{ inputs: { amount: 'other' } }, { variables: { amount: 'other' } }]) {
            const refused = await resume(caller, flow, runId, body);
            expect(refused, JSON.stringify(refused.body)).toMatchObject({ status: 400, code });
          }
          expect(await parked(runId)).toBe(true);
          expect((await resume(caller, flow, runId, { inputs: {}, output: { amount: 'other' } })).status).toBe(200);
          expect(await parked(runId)).toBe(false);
        }
        expect(await held(flow)).toEqual(['as declared', 'as declared']);
      },
    );

    it.each([['an object form', FORM, 'case_id'], ['a lookup field', PICK, 'picked']] as const)(
      '%s takes a record the caller itself can read, whoever started the run',
      async (_kind, flow, field) => {
        for (const [caller, own, others] of [[starter, cases.starter, cases.reader], [reader, cases.reader, cases.starter]] as const) {
          const runId = await start(starter, flow);
          for (const id of [others, 'names_nothing']) {
            const refused = await resume(caller, flow, runId, { inputs: { [field]: id } });
            expect(refused, JSON.stringify(refused.body)).toMatchObject({ status: 404, code: 'RECORD_NOT_FOUND' });
          }
          expect(await parked(runId)).toBe(true);
          const done = await resume(caller, flow, runId, { inputs: { [field]: own } });
          expect(done.status, JSON.stringify(done.body)).toBe(200);
        }
        expect(await held(flow)).toEqual([cases.starter, cases.reader]);
      },
    );

    it('the answer for a record out of reach is the start door’s', async () => {
      const started = await post(starter, `/automation/${START.name}/trigger`, { params: { case_id: cases.reader } });
      const runId = await start(starter, FORM);
      const resumed = await resume(starter, FORM, runId, { inputs: { case_id: cases.reader } });
      expect(started.status).toBe(404);
      expect(resumed.status).toBe(started.status);
      expect(resumed.body).toEqual(started.body);
    });

    it('a called run’s step is the one judged, through the calling run', async () => {
      const runId = await start(starter, PARENT);
      expect(await resume(starter, PARENT, runId, { inputs: { other: 1 } })).toMatchObject({ status: 400, code: 'INVALID_SCREEN_INPUT' });
      expect(await resume(starter, PARENT, runId, { inputs: { case_id: cases.reader } })).toMatchObject({ status: 404, code: 'RECORD_NOT_FOUND' });
      expect(await parked(runId)).toBe(true);
      expect((await resume(starter, PARENT, runId, { inputs: { case_id: cases.starter } })).status).toBe(200);
      expect(await parked(runId)).toBe(false);
    });

    describe('a record the flow reads out of `output` is one the caller can read', () => {
      const doc = (id: string) => ({ doc: id });
      const nameOf = async (id: string): Promise<string> => ((await ql.find(CASE, { where: { id }, ...SYS })) as Array<{ name: string }>)[0]!.name;

      it.each([
        ['a signal wait', SIGNAL_DOC, {}, [doc]],
        ['a message screen', MESSAGE_DOC, {}, [doc]],
        ['a field screen', FIELDS_DOC, { inputs: { kind: 'a' } }, [doc]],
        ['a step whose data lies deeper', DEEP_DOC, {}, [
          (id: string) => ({ payload: { docId: id } }),
          (id: string) => ({ 'payload.docId': id }),
          (id: string) => ({ payload: { docId: cases.starter }, 'payload.docId': id }),
        ]],
        ['a called run’s step', DOC_PARENT, {}, [doc]],
      ] as const)('%s: another person’s is refused and the run stays parked, one’s own is taken', async (_kind, flow, rest, places) => {
        const before = await nameOf(cases.reader);
        for (const place of places) {
          const runId = await start(starter, flow);
          for (const id of [cases.reader, 'names_nothing']) {
            const refused = await resume(starter, flow, runId, { ...rest, output: place(id) });
            expect(refused, JSON.stringify(refused.body)).toMatchObject({ status: 404, code: 'RECORD_NOT_FOUND' });
            expect(await parked(runId)).toBe(true);
          }
          expect(await resume(starter, flow, runId, { ...rest, output: place([] as never) })).toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
          // What the flow does not read as a record id is not looked at.
          const done = await resume(starter, flow, runId, { ...rest, output: { ...place(cases.starter), note: cases.reader } });
          expect(done.status, JSON.stringify(done.body)).toBe(200);
          expect(await parked(runId)).toBe(false);
        }
        expect(await nameOf(cases.reader)).toBe(before);
        const kept = await held(flow === DOC_PARENT ? SIGNAL_DOC : flow);
        expect(new Set(kept)).toEqual(new Set([cases.starter]));
      });

      it('whoever started the run: a reader of run state names its own', async () => {
        const runId = await start(starter, MESSAGE_DOC);
        expect(await resume(reader, MESSAGE_DOC, runId, { output: doc(cases.starter) })).toMatchObject({ status: 404, code: 'RECORD_NOT_FOUND' });
        expect((await resume(reader, MESSAGE_DOC, runId, { output: doc(cases.reader) })).status).toBe(200);
      });

      it('CONTROL: output the flow reads as no record id is taken as it is', async () => {
        const runId = await start(starter, SIGNAL);
        expect((await resume(starter, SIGNAL, runId, { output: { doc: cases.reader, amount: 120 } })).status).toBe(200);
        expect(await parked(runId)).toBe(false);
      });
    });

    it('a member that names itself the owning service or the engine is no member of the body', async () => {
      const runId = await start(starter, SIGNAL);
      for (const key of ['objectstack.automation.resume.serviceAuthority', 'engineBuilt', 'Symbol(engine-built signal)']) {
        expect(await resume(starter, SIGNAL, runId, { inputs: { amount: 'other' }, [key]: true })).toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
      }
      expect(await parked(runId)).toBe(true);
    });
  });

  describe('`output` takes a place the run holds nothing in', () => {
    it('a step whose id is a variable’s name takes none, and goes on without it', async () => {
      const runId = await start(starter, TAKEN);
      for (const output of [{ amount: 1 }, { note: 'x' }]) {
        const refused = await resume(starter, TAKEN, runId, { output });
        expect(refused, JSON.stringify(refused.body)).toMatchObject({ status: 400, code: 'INVALID_SIGNAL' });
        expect(refused.body.error.message).toContain(`'${Object.keys(output)[0]}'`);
        expect(await parked(runId)).toBe(true);
      }
      expect((await resume(starter, TAKEN, runId, {})).status).toBe(200);
      expect(await held(TAKEN)).toEqual(['10']);
    });

    it('nor the time a timed wait ends at, from an operator', async () => {
      const runId = await start(starter, TIMED);
      expect(await resume(reader, TIMED, runId, { output: { waitUntil: '2020-01-01T00:00:00.000Z' } })).toMatchObject({ status: 400, code: 'INVALID_SIGNAL' });
      expect(await parked(runId)).toBe(true);
      expect((await resume(reader, TIMED, runId, { output: { note: 'x' } })).status).toBe(200);
    });

    it('a step that is asked again takes its answer again, and the record of it is in no answer', async () => {
      const runId = await start(starter, TWICE);
      const answers: unknown[] = [];
      const answer = async (body: unknown): Promise<Answer> => {
        const given = await resume(starter, TWICE, runId, body);
        answers.push(given.body);
        return given;
      };
      expect((await answer({ output: { note: 'first' } })).status).toBe(200);
      expect(await parked(runId)).toBe(true);
      const run = (as: string, rest = '') => stack!.apiAs(as, 'GET', `/automation/${TWICE.name}/runs/${runId}${rest}`);
      const screen = await answerOf(await run(starter, '/screen') as never);
      expect(screen.status).toBe(200);
      answers.push(screen.body);
      const read = await answerOf(await run(starter) as never);
      expect(read.status).toBe(403);
      answers.push(read.body);
      for (const body of [{ output: { $answered: {} } }, { output: { calc: { $answered: {} } } }]) {
        expect(await resume(starter, TWICE, runId, body)).toMatchObject({ status: 400, code: 'INVALID_SIGNAL' });
      }
      // An operator's read of the paused run shows it, beside the run's other variables.
      const operated = await answerOf(await run(reader) as never);
      expect(operated.body.data.variables).toMatchObject({ 'ask.note': 'first', 'ask.$answered': { note: expect.stringContaining('sha256:') } });

      const done = await answer({ output: { note: 'second' } });
      expect(done.status, JSON.stringify(done.body)).toBe(200);
      expect(done.body.data.output).toEqual({ last: { note: 'second' } });
      expect(await held(TWICE)).toEqual(['first', 'second']);
      expect(JSON.stringify(answers)).not.toContain('$answered');
    });
  });

  describe('a timed wait ends when its time comes', () => {
    /** The refusal of a resume before the wait's time: it says until when, and leaves the run parked. */
    const refusedUntil = async (flow: { name: string }, runId: string, body: unknown = {}): Promise<void> => {
      const refused = await resume(starter, flow, runId, body);
      expect(refused, JSON.stringify(refused.body)).toMatchObject({ status: 403, code: 'PERMISSION_DENIED' });
      expect(refused.body.error.message).toMatch(/waits at step 'ask' until \d{4}-\d\d-\d\dT/);
      expect(await parked(runId)).toBe(true);
    };

    it.each([['at the run’s own step', TIMED], ['through the run that called it', TIMED_PARENT]] as const)(
      '%s: the starter waits for it, a reader of run state continues it',
      async (_where, flow) => {
        const runId = await start(starter, flow);
        for (const body of [undefined, {}, { output: { done: true } }]) await refusedUntil(flow, runId, body);
        expect((await resume(reader, flow, runId, {})).status).toBe(200);
        expect(await parked(runId)).toBe(false);
      },
    );

    it('its own timer continues the run the starter could not', async () => {
      const runId = await start(starter, SHORT);
      await refusedUntil(SHORT, runId);
      await expect.poll(() => parked(runId), { timeout: 20_000, interval: 250 }).toBe(false);
      expect(await held(SHORT)).toEqual(['as declared']);
    }, 30_000);

    it('a body cannot name its sender an operator or a timer', async () => {
      const runId = await start(starter, TIMED);
      for (const key of ['objectstack.automation.resume.operatorAdmission', 'objectstack.automation.resume.timerWake', 'correlation']) {
        expect(await resume(starter, TIMED, runId, { [key]: `flow-wait:${runId}:ask` })).toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
      }
      expect(await parked(runId)).toBe(true);
    });
  });

  describe('the MCP `resume_run` door', () => {
    const run = async (flow: { name: string }): Promise<string> => {
      const started = await tool(starter, 'run_action', { actionName: `run_${flow.name}`, objectName: ANCHOR, recordId: anchor });
      const runId = started.body?.result?.runId ?? started.body?.runId;
      expect(typeof runId, started.raw).toBe('string');
      return runId;
    };
    const refusalOf = async (runId: string, values: Record<string, unknown>) => {
      const refused = await tool(starter, 'resume_run', { runId, values });
      expect(refused.isError, refused.raw).toBe(true);
      expect(await parked(runId)).toBe(true);
      return refused.body.error;
    };

    it('a message screen takes no value, and `{}` continues it', async () => {
      const runId = await run(MESSAGE);
      expect(await refusalOf(runId, { amount: 'other' })).toMatchObject({ code: 'INVALID_SCREEN_INPUT', status: 400 });
      const done = await tool(starter, 'resume_run', { runId, values: {} });
      expect(done.isError, done.raw).toBe(false);
      expect(await parked(runId)).toBe(false);
    });

    it('sends no `output`: a run asked again goes on by its values, and no answer holds the record of the one before', async () => {
      const runId = await run(TWICE);
      const named = await tool(starter, 'resume_run', { runId, values: {}, output: { note: 'x' } });
      expect(named.isError, named.raw).toBe(true);
      expect(await parked(runId)).toBe(true);
      expect((await resume(starter, TWICE, runId, { output: { note: 'x' } })).status).toBe(200);
      const done = await tool(starter, 'resume_run', { runId, values: {} });
      expect(done.isError, done.raw).toBe(false);
      expect(done.body.result.output).toEqual({ last: { note: 'x' } });
      expect(done.raw).not.toContain('$answered');
      expect(await parked(runId)).toBe(false);
    });

    it('a timed wait is no screen: it is left to its timer', async () => {
      for (const flow of [TIMED, TIMED_PARENT]) {
        const runId = await run(flow);
        expect(await refusalOf(runId, {})).toMatchObject({ status: 409 });
      }
    });

    it.each([['an object form', FORM, 'case_id'], ['a lookup field', PICK, 'picked']] as const)('%s takes a record the caller can read', async (_kind, flow, field) => {
      const runId = await run(flow);
      expect(await refusalOf(runId, { [field]: cases.reader })).toMatchObject({ code: 'RECORD_NOT_FOUND', status: 404 });
      const done = await tool(starter, 'resume_run', { runId, values: { [field]: cases.starter } });
      expect(done.isError, done.raw).toBe(false);
    });
  });

  it('a run that waited through a restart asks for the same', async () => {
    const form = await start(starter, FORM);
    const wait = await start(starter, SIGNAL);
    const timed = await start(starter, TIMED);
    const twice = await start(starter, TWICE);
    expect((await resume(starter, TWICE, twice, { output: { note: 'x', calc: { b: 1, a: 'x' } } })).status).toBe(200);
    await stack!.stop();
    await boot();
    expect(await resume(starter, FORM, form, { inputs: { case_id: cases.reader } })).toMatchObject({ status: 404, code: 'RECORD_NOT_FOUND' });
    expect(await resume(starter, SIGNAL, wait, { inputs: { amount: 'other' } })).toMatchObject({ status: 400, code: 'INVALID_SIGNAL' });
    expect(await resume(starter, TIMED, timed, {})).toMatchObject({ status: 403, code: 'PERMISSION_DENIED' });
    expect([await parked(form), await parked(wait), await parked(timed)]).toEqual([true, true, true]);
    expect((await resume(starter, FORM, form, { inputs: { case_id: cases.starter } })).status).toBe(200);
    expect((await resume(starter, SIGNAL, wait, {})).status).toBe(200);
    expect((await resume(reader, TIMED, timed, {})).status).toBe(200);
    // The answer from before the restart is still the step's own.
    expect((await resume(starter, TWICE, twice, { output: { note: 'y', 'calc.a': 'y' } })).status).toBe(200);
    expect([await parked(form), await parked(wait), await parked(timed), await parked(twice)]).toEqual([false, false, false, false]);
  }, 180_000);
});
