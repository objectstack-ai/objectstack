// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43947] Duplicating a package that has flows, on the real composition and
 * through the HTTP doors: every flow of the copy that starts by itself, on a
 * record or on a schedule, stays still until somebody switches it on, and the
 * answer names it in `notes`; a flow that runs only when it is called runs in
 * the copy at once; the original's flows run as they did.
 *
 * What is asserted is the runs the engine records (`sys_automation_run`). Each
 * case makes its own packages, so none depends on another's.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import crmStack from '@objectstack/example-crm';
import { bootStack, type VerifyStack } from '@objectstack/verify';

const CASE_LIMIT = 60_000;
const SYSTEM = { isSystem: true, positions: [], permissions: [] };
const EVERY_SECOND = { schedule: { type: 'interval', intervalMs: 1000 } };

const subflow = (flowName: string) => ({ id: 'call', type: 'subflow', label: 'Call', config: { flowName } });
/** A flow that starts as `start` says and does nothing, or runs the one step given. */
const flow = (type: string, start: Record<string, unknown>, more: Record<string, unknown> = {}, step?: { id: string }) => ({
    type, status: 'active', runAs: 'user',
    nodes: [
        { id: 'start', type: 'start', label: 'Start', config: start },
        ...(step ? [step] : []),
        { id: 'end', type: 'end', label: 'End' },
    ],
    edges: step
        ? [{ id: 'e1', source: 'start', target: step.id }, { id: 'e2', source: step.id, target: 'end' }]
        : [{ id: 'e1', source: 'start', target: 'end' }],
    ...more,
});
const onCreate = (objectName: string) => ({ objectName, triggerType: 'record-after-create' });

describe('duplicating a package with flows', () => {
    let stack: VerifyStack;
    let admin: string;
    let engine: any;

    beforeAll(async () => {
        // Scheduled work is off in a deployment by default; the case needs it on for the original.
        vi.stubEnv('OS_AUTOMATION_SCHEDULED_WORK_ENABLED', 'true');
        stack = await bootStack({ ...(crmStack as any), requires: ['ui', 'automation', 'triggers', 'job', 'queue'] } as never, {});
        admin = await stack.signIn();
        engine = await stack.kernel.getServiceAsync('objectql');
    }, 180_000);

    afterAll(async () => {
        await stack?.stop();
        vi.unstubAllEnvs();
    }, CASE_LIMIT);

    const send = async (method: string, path: string, body?: unknown): Promise<any> => {
        const res = await stack.apiAs(admin, method, path, body as never);
        return { status: res.status, body: await res.json() };
    };
    const ok = async (method: string, path: string, body?: unknown): Promise<any> => {
        const answered = await send(method, path, body);
        expect(answered.status, `${method} ${path}: ${JSON.stringify(answered.body)}`).toBeLessThan(300);
        return answered.body.data ?? answered.body;
    };
    const save = (ns: string, type: string, name: string, body: Record<string, unknown>) =>
        ok('PUT', `/meta/${type}/${name}?package=com.dogfood.${ns}`, { name, label: `The ${name}`, ...body });
    const stored = async (ns: string, name: string) => (await ok('GET', `/meta/flow/${name}?package=com.dogfood.${ns}`)).item;

    /** A writable package `com.dogfood.<ns>` with one object and the flows given. */
    async function packageWith(ns: string, flows: Record<string, Record<string, unknown>>, dependencies?: Record<string, string>): Promise<string> {
        const id = `com.dogfood.${ns}`;
        await ok('POST', '/packages', { id, name: 'Desk', namespace: ns, version: '1.0.0', type: 'app', ...(dependencies ? { dependencies } : {}) });
        await save(ns, 'object', `${ns}_ticket`, {
            sharingModel: 'public_read_write',
            fields: { subject: { type: 'text', label: 'Subject', required: true }, due: { type: 'date', label: 'Due' } },
        });
        for (const [name, body] of Object.entries(flows)) await save(ns, 'flow', name, body);
        return id;
    }
    const duplicate = (source: string, ns: string) =>
        ok('POST', `/packages/${source}/duplicate`, { targetPackageId: `com.dogfood.${ns}` });

    /**
     * Creates a ticket in `<ns>` and answers the flows of the packages `of` that
     * ran since, each once. It reads until each flow of `awaited` ran `times`
     * times, and a moment longer: an armed flow beside those has then run too.
     */
    async function ranAfterTicket(ns: string, of: string[], awaited: string[], times = 1): Promise<string[]> {
        const read = async (): Promise<any[]> => engine.find('sys_automation_run', { where: {}, limit: 5000, context: SYSTEM });
        const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
        const before = new Set((await read()).map((r) => r.id));
        const since = async () => (await read()).filter((r) => !before.has(r.id)).map((r) => String(r.flow_name)).filter((n) => of.includes(n.split('_')[0]));
        await ok('POST', `/data/${ns}_ticket`, { subject: 'Printer', due: new Date().toISOString().slice(0, 10) });
        for (let i = 0; i < 200; i++) {
            const names = await since();
            if (awaited.every((name) => names.filter((n) => n === name).length >= times)) break;
            await pause(100);
        }
        await pause(300);
        return [...new Set(await since())].sort();
    }

    it('leaves every flow of the copy that starts by itself still, names it in `notes`, and leaves the original running', async () => {
        const dated = { ...EVERY_SECOND, timeRelative: { object: 'fla_ticket', dateField: 'due', offsetDays: [0] } };
        const source = await packageWith('fla', {
            fla_record: flow('record_change', onCreate('fla_ticket')),
            fla_draft: flow('record_change', onCreate('fla_ticket'), { status: 'draft' }),
            fla_clock: flow('schedule', EVERY_SECOND, { runAs: 'system' }),
            fla_dated: flow('schedule', dated, { runAs: 'system' }),
            fla_quiet: flow('record_change', onCreate('fla_ticket'), { status: 'obsolete' }),
            fla_called: flow('autolaunched', {}),
        });
        const original = await stored('fla', 'fla_record');
        const all = ['fla_clock', 'fla_dated', 'fla_draft', 'fla_record'];
        expect(await ranAfterTicket('fla', ['fla', 'flb'], all)).toEqual(all);

        const answer = await duplicate(source, 'flb');
        expect(answer, JSON.stringify(answer)).toMatchObject({ success: true, failedCount: 0, failed: [] });
        // The original's clock is the control: three of its turns are three due times of the copy's.
        expect(await ranAfterTicket('flb', ['fla', 'flb'], ['fla_clock'], 3), 'a record of the copy, and its due times, start nothing in it').toEqual(['fla_clock']);
        expect(answer.notes).toEqual(['record', 'draft', 'clock', 'dated'].map((name) => (
            { type: 'flow', name: `flb_${name}`, label: `The fla_${name}`, code: 'flow_switched_off' }
        )));
        expect((await stored('flb', 'flb_record')).status).toBe('obsolete');
        expect((await stored('flb', 'flb_called')).status, 'a flow that starts only when it is called is copied as it is').toBe('active');

        expect(await stored('fla', 'fla_record'), 'the original is as it was').toEqual(original);
        expect(await ranAfterTicket('fla', ['fla', 'flb'], all)).toEqual(all);
    }, CASE_LIMIT);

    it('does not run the copy beside the original on a record of an object neither package holds', async () => {
        await packageWith('flc', {});
        const source = await packageWith('fld', { fld_outside: flow('record_change', onCreate('flc_ticket')) }, { 'com.dogfood.flc': '^1.0.0' });
        const answer = await duplicate(source, 'fle');
        expect((await stored('fle', 'fle_outside')).nodes[0].config.objectName, 'the copy names the very object the original does').toBe('flc_ticket');
        expect(await ranAfterTicket('flc', ['fld', 'fle'], ['fld_outside'])).toEqual(['fld_outside']);
        expect(answer.notes?.map((n: any) => n.name)).toEqual(['fle_outside']);
    }, CASE_LIMIT);

    it('runs a called flow of the copy, refuses a call of a switched-off one, and runs that once it is switched on', async () => {
        const source = await packageWith('flg', {
            flg_both: flow('record_change', onCreate('flg_ticket')),
            flg_called: flow('autolaunched', {}),
            flg_caller: flow('autolaunched', {}, {}, subflow('flg_both')),
        });
        for (const target of ['flg_called', 'flg_caller', 'flg_both']) {
            await save('flg', 'action', `${target}_now`, { objectName: 'flg_ticket', type: 'flow', target, locations: ['list'] });
        }
        const answer = await duplicate(source, 'flh');
        expect(answer.notes?.map((n: any) => n.name)).toEqual(['flh_both']);

        const run = (target: string) => send('POST', `/actions/flh_ticket/${target}_now`, {});
        expect((await run('flh_called')).status).toBe(200);
        expect(await run('flh_both')).toMatchObject({ status: 409, body: { error: { code: 'FLOW_DISABLED' } } });
        expect(await run('flh_caller'), 'its subflow step fails').toMatchObject({ status: 400, body: { error: { code: 'FLOW_FAILED' } } });

        await save('flh', 'flow', 'flh_both', { ...flow('record_change', onCreate('flh_ticket')), status: 'active' });
        expect(await ranAfterTicket('flh', ['flg', 'flh'], ['flh_both'])).toEqual(['flh_both']);
        expect([(await run('flh_both')).status, (await run('flh_caller')).status]).toEqual([200, 200]);
    }, CASE_LIMIT);
});
