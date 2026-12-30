// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The record ids a caller supplies when it resumes a run are judged in its own
 * scope, as a start's are: which supplied values name a record, of which
 * object, and what the check answers for one the caller cannot read. That both
 * doors ask it, on a real engine, is `resume-asks-only.dogfood.test.ts`.
 */

import { describe, it, expect, vi } from 'vitest';
import { FlowSchema } from '@objectstack/spec/automation';
import { RESUME_SUPPLIED_ADMISSION, type ResumeSuppliedStep, type ScreenSpec } from '@objectstack/spec/contracts';
import { valueSupplierOf, valueSuppliersOn } from '@objectstack/core';
import '@objectstack/metadata';
import { withSuppliedRecordAdmission } from './resume-record-admission.js';

const cel = (source: string) => ({ dialect: 'cel', source });
const CALLER: object = { userId: 'u1' };

/** A flow whose nodes are `extra`, between a start and an end. */
const flowOf = (extra: Array<Record<string, unknown>>, variables: Array<Record<string, unknown>> = [], name = 'wizard') =>
    FlowSchema.parse({
        name, label: name, type: 'screen', variables,
        nodes: [{ id: 'start', type: 'start', label: 'Start' }, ...extra, { id: 'end', type: 'end', label: 'End' }],
        edges: [{ id: 'e', source: 'start', target: 'end' }],
    });

const OBJECT_FORM: ScreenSpec = { nodeId: 'ask', kind: 'object-form', objectName: 'crm_account', idVariable: 'account_id', fields: [] };

/** Ask the check of one resume, for a caller that can read the rows `readable` names (`object/id`). */
async function ask(
    variables: Record<string, unknown>,
    step: Partial<ResumeSuppliedStep>,
    readable: readonly string[] = [],
    { ec = CALLER as object, flows = {} as Record<string, unknown> } = {},
): Promise<{ answer: unknown; read: string[] }> {
    const read: string[] = [];
    const { output = {} } = step;
    const signal = withSuppliedRecordAdmission({ variables, output }, {
        automation: { getFlow: vi.fn(async (name: string) => flows[name] ?? null) },
        registry: async () => undefined,
        executionContext: ec,
        readRecord: async (object, id) => {
            read.push(`${object}/${id}`);
            if (!readable.includes(`${object}/${id}`)) throw Object.assign(new Error('no such row'), { code: 'RECORD_NOT_FOUND', status: 404 });
            return { object, id, record: { id } };
        },
    });
    const admit = signal[RESUME_SUPPLIED_ADMISSION]!;
    const answer = await admit({ runId: 'r1', flowName: 'wizard', flow: flowOf([]), nodeId: 'ask', variables, output, ...step })
        .then(() => 'admitted', (err) => ({ code: err.code, status: err.status }));
    return { answer, read };
}

const NOT_FOUND = { code: 'RECORD_NOT_FOUND', status: 404 };

describe('the record ids a resume supplies', () => {
    it('an object form’s id is a record of the form’s object', async () => {
        expect(await ask({ account_id: 'a1' }, { screen: OBJECT_FORM }, ['crm_account/a1'])).toEqual({ answer: 'admitted', read: ['crm_account/a1'] });
        expect((await ask({ account_id: 'a2' }, { screen: OBJECT_FORM }, ['crm_account/a1'])).answer).toEqual(NOT_FOUND);
        expect((await ask({ account_id: { id: 'a1' } }, { screen: OBJECT_FORM }, ['crm_account/a1'])).answer).toMatchObject({ code: 'VALIDATION_FAILED' });
    });

    it('it is judged there also when the flow declares the same variable an input (a wizard that opens an existing record)', async () => {
        const flow = flowOf([], [{ name: 'account_id', type: 'text', isInput: true }]);
        expect((await ask({ account_id: 'a1' }, { flow, screen: OBJECT_FORM }, ['crm_account/a1'])).answer).toBe('admitted');
        expect((await ask({ account_id: 'a2' }, { flow, screen: OBJECT_FORM }, ['crm_account/a1'])).answer).toEqual(NOT_FOUND);
    });

    it('a lookup field names a record of the object it references, a list each of them', async () => {
        const screen: ScreenSpec = {
            nodeId: 'ask',
            fields: [{ name: 'owner', type: 'lookup', reference: 'sys_user' }, { name: 'note', type: 'text' }],
        };
        expect(await ask({ owner: 'u2', note: 'u9' }, { screen }, ['sys_user/u2'])).toEqual({ answer: 'admitted', read: ['sys_user/u2'] });
        expect((await ask({ owner: 'u3' }, { screen }, ['sys_user/u2'])).answer).toEqual(NOT_FOUND);
        expect((await ask({ owner: ['u2', 'u3'] }, { screen }, ['sys_user/u2'])).answer).toEqual(NOT_FOUND);
        expect(await ask({ note: 'only' }, { screen })).toEqual({ answer: 'admitted', read: [] });
        // A field left empty names nothing.
        expect(await ask({ owner: '' }, { screen })).toEqual({ answer: 'admitted', read: [] });
    });

    it('a field the running flow reads as a record id is judged against the object it reads', async () => {
        const screen: ScreenSpec = { nodeId: 'ask', fields: [{ name: 'case_id', type: 'text' }] };
        const flow = flowOf([
            { id: 'load', type: 'get_record', label: 'Load', config: { objectName: 'support_case', filter: { id: cel('case_id') }, outputVariable: 'row' } },
        ]);
        expect(await ask({ case_id: 'c1' }, { flow, screen }, ['support_case/c1'])).toEqual({ answer: 'admitted', read: ['support_case/c1'] });
        expect((await ask({ case_id: 'c2' }, { flow, screen }, ['support_case/c1'])).answer).toEqual(NOT_FOUND);
    });

    it('and one it hands on to a called flow, against the object that flow reads', async () => {
        const screen: ScreenSpec = { nodeId: 'ask', fields: [{ name: 'case_id', type: 'text' }] };
        const flow = flowOf([{ id: 'call', type: 'subflow', label: 'Call', config: { flowName: 'closer', input: { target: cel('case_id') } } }]);
        const closer = flowOf(
            [{ id: 'load', type: 'get_record', label: 'Load', config: { objectName: 'support_case', filter: { id: cel('target') }, outputVariable: 'row' } }],
            [{ name: 'target', type: 'text', isInput: true }],
            'closer',
        );
        expect((await ask({ case_id: 'c2' }, { flow, screen }, [], { flows: { closer } })).answer).toEqual(NOT_FOUND);
        expect((await ask({ case_id: 'c1' }, { flow, screen }, ['support_case/c1'], { flows: { closer } })).answer).toBe('admitted');
    });

    it('a start input the resume does not supply is not asked about again', async () => {
        const flow = flowOf(
            [{ id: 'load', type: 'get_record', label: 'Load', config: { objectName: 'crm_lead', filter: { id: cel('recordId') }, outputVariable: 'row' } }],
            [{ name: 'recordId', type: 'text', isInput: true }],
        );
        expect(await ask({ account_id: 'a1' }, { flow, screen: OBJECT_FORM }, ['crm_account/a1'])).toEqual({ answer: 'admitted', read: ['crm_account/a1'] });
    });

    it('the system principal is not judged, as at a start', async () => {
        expect(await ask({ account_id: 'a2' }, { screen: OBJECT_FORM }, [], { ec: { isSystem: true } })).toEqual({ answer: 'admitted', read: [] });
    });

    it('a signal that supplies no variable and no output carries no check and no supplier', () => {
        const door = { automation: {}, registry: async () => undefined, executionContext: CALLER, readRecord: async () => null };
        for (const signal of [{}, { variables: {} }, { output: {} }, { variables: {}, output: {} }]) {
            expect(withSuppliedRecordAdmission(signal, door)).toBe(signal);
            expect(valueSuppliersOn(withSuppliedRecordAdmission(signal, door))).toBeUndefined();
        }
        for (const signal of [{ variables: { id: 'x' } }, { output: { id: 'x' } }]) {
            expect(valueSuppliersOn(withSuppliedRecordAdmission(signal, door)), 'says whose values they are').toEqual([valueSupplierOf(CALLER)]);
            expect(withSuppliedRecordAdmission(signal, door)[RESUME_SUPPLIED_ADMISSION]).toBeTypeOf('function');
            expect(valueSuppliersOn(withSuppliedRecordAdmission(signal, { ...door, executionContext: undefined })), 'and that nobody is named').toEqual([{ kind: 'unknown' }]);
        }
    });
});

describe('the record ids a resume sends in `output`', () => {
    /** A flow that loads the support case whose id is `id`. */
    const loading = (id: unknown, variables: Array<Record<string, unknown>> = [], name = 'wizard') => flowOf(
        [{ id: 'load', type: 'get_record', label: 'Load', config: { objectName: 'support_case', filter: { id }, outputVariable: 'row' } }], variables, name);
    const send = (output: Record<string, unknown>, step: Partial<ResumeSuppliedStep>, flows: Record<string, unknown> = {}) =>
        ask({}, { output, ...step }, ['support_case/c1', 'support_case/c2'], { flows });
    const own = (...ids: string[]) => ({ answer: 'admitted', read: ids.map((id) => `support_case/${id}`) });

    it.each(['ask.doc', 'vars.ask.doc', 'ask["doc"]', "vars['ask'].doc"])('a value the flow reads as a record id under the step’s own id, spelled `%s`', async (source) => {
        const flow = loading(cel(source));
        expect(await send({ doc: 'c1' }, { flow })).toEqual(own('c1'));
        expect((await send({ doc: 'c9' }, { flow })).answer).toEqual(NOT_FOUND);
        expect((await send({ doc: { id: 'c1' } }, { flow })).answer).toMatchObject({ code: 'VALIDATION_FAILED' });
    });

    it('under a step id that is no name of the expression language', async () => {
        const flow = loading(cel('vars["wait-1"].doc'));
        expect(await send({ doc: 'c1' }, { flow, nodeId: 'wait-1' })).toEqual(own('c1'));
        expect((await send({ doc: 'c9' }, { flow, nodeId: 'wait-1' })).answer).toEqual(NOT_FOUND);
    });

    it('a list the flow reads as record ids, each of them, also item by item in a called flow', async () => {
        const each = flowOf([{ id: 'each', type: 'map', label: 'Each', config: { collection: cel('ask.docs'), flowName: 'closer', input: { target: cel('item') } } }]);
        const closer = loading(cel('target'), [{ name: 'target', type: 'text', isInput: true }], 'closer');
        for (const flow of [loading({ $in: cel('ask.docs') }), each]) {
            expect(await send({ docs: ['c1', 'c2'] }, { flow }, { closer })).toEqual(own('c1', 'c2'));
            expect((await send({ docs: ['c1', 'c9'] }, { flow }, { closer })).answer).toEqual(NOT_FOUND);
        }
    });

    it('a value further in, whichever way the keys divide its place, and each value sent for it', async () => {
        const flow = loading(cel('ask.payload.docId'));
        for (const place of [(id: string) => ({ payload: { docId: id } }), (id: string) => ({ 'payload.docId': id })]) {
            expect(await send(place('c1'), { flow })).toEqual(own('c1'));
            expect((await send(place('c9'), { flow })).answer).toEqual(NOT_FOUND);
        }
        expect(await send({ payload: { docId: 'c1' }, 'payload.docId': 'c2' }, { flow })).toEqual(own('c2', 'c1'));
        expect((await send({ payload: { docId: 'c1' }, 'payload.docId': 'c9' }, { flow })).answer).toEqual(NOT_FOUND);
        expect((await send({ 'payload.docId': 'c1', payload: { docId: 'c9' } }, { flow })).answer).toEqual(NOT_FOUND);
        const deeper = loading(cel('ask.a.b["x.y"]'));
        expect((await send({ 'a.b': { 'x.y': 'c9' } }, { flow: deeper })).answer).toEqual(NOT_FOUND);
        expect((await send({ a: { b: { 'x.y': 'c9' } } }, { flow: deeper })).answer).toEqual(NOT_FOUND);
    });

    it('one handed on to a called flow, against the object that flow reads', async () => {
        const flow = flowOf([{ id: 'call', type: 'subflow', label: 'Call', config: { flowName: 'closer', input: { target: cel('ask.doc') } } }]);
        const closer = loading(cel('target'), [{ name: 'target', type: 'text', isInput: true }], 'closer');
        expect(await send({ doc: 'c1' }, { flow }, { closer })).toEqual(own('c1'));
        expect((await send({ doc: 'c9' }, { flow }, { closer })).answer).toEqual(NOT_FOUND);
    });

    it('one the flow declares a record id, by the variable’s own name', async () => {
        const flow = flowOf([], [{ name: 'ask.doc', type: 'text', isInput: true, objectName: 'support_case' }]);
        expect(await send({ doc: 'c1' }, { flow })).toEqual(own('c1'));
        expect((await send({ doc: 'c9' }, { flow })).answer).toEqual(NOT_FOUND);
    });

    it('read inside a region of the flow', async () => {
        const flow = flowOf([{
            id: 'try', type: 'try_catch', label: 'Try',
            config: { try: { nodes: [{ id: 'load', type: 'get_record', label: 'Load', config: { objectName: 'support_case', filter: { id: cel('ask.doc') }, outputVariable: 'row' } }], edges: [] } },
        }]);
        expect((await send({ doc: 'c9' }, { flow })).answer).toEqual(NOT_FOUND);
    });

    it('sent beside a screen’s own fields, both are judged', async () => {
        const screen: ScreenSpec = { nodeId: 'ask', fields: [{ name: 'owner', type: 'lookup', reference: 'sys_user' }] };
        const step = { flow: loading(cel('ask.doc')), screen };
        expect(await ask({ owner: 'u2' }, { ...step, output: { doc: 'c1' } }, ['sys_user/u2', 'support_case/c1'])).toEqual({ answer: 'admitted', read: ['sys_user/u2', 'support_case/c1'] });
        expect((await ask({ owner: 'u2' }, { ...step, output: { doc: 'c9' } }, ['sys_user/u2'])).answer).toEqual(NOT_FOUND);
    });

    it('output the flow does not read as a record id is not judged', async () => {
        const none = { answer: 'admitted', read: [] };
        const flow = loading(cel('ask.doc'));
        // Another member, the same name under no step, or an inherited member of the value.
        expect(await send({ amount: 120, note: 'c9', payload: { doc: 'c9' } }, { flow })).toEqual(none);
        expect(await send({ doc: 'c9' }, { flow: loading(cel('doc')) })).toEqual(none);
        expect(await send({ doc: 'c9' }, { flow, nodeId: 'other' })).toEqual(none);
        expect(await send({ payload: {} }, { flow: loading(cel('ask.payload.toString')) })).toEqual(none);
        // Computed from it, and named only in a condition.
        expect(await send({ doc: 'c9' }, { flow: loading(cel('ask.doc + ""')) })).toEqual(none);
        // Sent empty, it names nothing.
        expect(await send({ doc: '' }, { flow })).toEqual(none);
    });
});
