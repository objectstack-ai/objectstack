// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import {
    MessagingService,
    NotificationTemplateStore,
    createEmailChannel,
    createInboxChannel,
    INBOX_OBJECT,
    NOTIFICATION_EVENT_OBJECT,
} from '@objectstack/service-messaging';
import { assertEngineFindOnePredicate, type EngineFindOneQueryInput } from '@objectstack/metadata-core';
import { AutomationEngine } from '../engine.js';
import { registerNotifyNode } from './notify-node.js';

/**
 * [#25758] An address WRITTEN OUT in `recipients` is the author's constant
 * (ruling 6386629237 letter B), and only the email channel sends to an address
 * itself. The inbox keys a message by a user id, and the sms channel texts a
 * user's number or a literal phone number. So on a node whose `channels` do
 * not include `email`, an address no user holds reaches nobody: the inbox used
 * to write a `sys_inbox_message` row whose `user_id` was the address, which no
 * inbox reads, and the node reported success.
 *
 * Such a node now fails, naming the node, the recipient and the fix; nothing
 * is written, and the node never adds the email channel it did not declare.
 *
 * Wired through the REAL `MessagingService` (inline fan-out) and the REAL
 * inbox and email channels, over a data engine that stores the directory and
 * records every row the stack writes.
 *
 *  A. A written-out address no user holds, on a node that does not name
 *     `email`, fails the node and writes nothing.
 *  B. A written-out address a user holds reaches that user's inbox, as before.
 *  C. A node whose `channels` include `email` sends the address as written.
 *  D. With no directory to check it, the address is not sent.
 *  E. The same holds for an address a value envelope COMPUTES: on a node that
 *     does not name `email`, one no user holds fails the node, naming the
 *     envelope's source and never the value; one a user holds reaches that
 *     user. On a node that names `email`, ruling B's screen answers as before.
 */

function silentLogger(): any {
    const l: any = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} };
    l.child = () => l;
    return l;
}

interface Row { [key: string]: unknown; id: string }

function isInList(v: unknown): v is { $in: unknown[] } {
    return typeof v === 'object' && v !== null && Object.keys(v).length === 1 && Array.isArray((v as { $in?: unknown }).$in);
}

/**
 * A data engine holding the users and their memberships, and recording every
 * row the stack writes. `find` answers the membership reads an organization-wide
 * audience and a named recipient make, and the user reads an address makes
 * (equality or `$in` on plain fields, then offset / limit, projected to the
 * fields asked); every other `find` answers nothing, as before.
 */
function dataEngine(users: Row[], members: Row[] = []) {
    const written: Array<{ object: string; row: Record<string, unknown> }> = [];
    let seq = 0;
    const tables: Record<string, Row[]> = { sys_user: users, sys_member: members };
    const engine = {
        async insert(object: string, row: Record<string, unknown>) {
            const stored = { ...row, id: row.id != null ? String(row.id) : `row_${++seq}` };
            written.push({ object, row: stored });
            return stored;
        },
        async find(object: string, query?: { where?: Record<string, unknown>; fields?: string[]; offset?: number; limit?: number }) {
            const table = tables[object];
            if (!table) return [];
            // Equality, or `$in` over a list, on plain fields only: a combinator or any other operator is refused.
            const hits = table.filter((r) => Object.entries(query?.where ?? {}).every(([k, v]) => {
                if (!k.startsWith('$') && isInList(v)) return v.$in.includes(r[k]);
                if (k.startsWith('$') || (typeof v === 'object' && v !== null)) {
                    throw new Error(`this double matches equality on plain fields only: ${JSON.stringify(query?.where)}`);
                }
                return r[k] === v;
            }));
            const offset = query?.offset ?? 0;
            const page = hits.slice(offset, query?.limit === undefined ? undefined : offset + query.limit);
            return page.map((r) => (query?.fields ? Object.fromEntries(query.fields.map((f) => [f, r[f]])) : { ...r }));
        },
        async findOne(object: string, query?: EngineFindOneQueryInput) {
            assertEngineFindOnePredicate(object, query);
            const where = (query as { where?: Record<string, unknown> } | undefined)?.where ?? {};
            // Equality on plain fields only: a combinator or operator is refused, never read as a field name.
            const hit = (tables[object] ?? []).find((r) => Object.entries(where).every(([k, v]) => {
                if (k.startsWith('$') || (typeof v === 'object' && v !== null)) {
                    throw new Error(`this double matches equality on plain fields only: ${JSON.stringify(where)}`);
                }
                return r[k] === v;
            }));
            return hit ? { ...hit } : undefined;
        },
    };
    return { engine, written };
}

const EXEC = { id: 'usr_exec', email: 'exec@company.example' };
/** A user of the install whose one membership is in `org_2`. */
const ELSEWHERE = { id: 'usr_elsewhere', email: 'elsewhere@company.example' };

/** Two members of the run's organization (`org_1`, see {@link runOnce}) and one of another. */
const MEMBERS: Row[] = [
    { id: 'm1', organization_id: 'org_1', user_id: 'usr_exec', role: 'admin' },
    { id: 'm2', organization_id: 'org_1', user_id: 'usr_no_role', role: null },
    { id: 'm3', organization_id: 'org_2', user_id: 'usr_elsewhere', role: 'member' },
];

/** The stack: messaging with the inbox and email channels, and the notify node over them. */
function boot(opts: { withData?: boolean } = {}) {
    const { engine: data, written } = dataEngine([EXEC, ELSEWHERE], MEMBERS);
    const getData = () => (opts.withData === false ? undefined : (data as any));
    const mailed: unknown[] = [];
    const messaging = new MessagingService({ logger: silentLogger(), getData });
    messaging.registerChannel(createInboxChannel({ getData }));
    messaging.registerChannel(createEmailChannel({
        getEmail: () => ({
            async send(input) {
                mailed.push(input.to);
                return { id: `mail_${mailed.length}` };
            },
        }),
        getData,
        store: new NotificationTemplateStore({ getData: () => undefined }),
    }));
    const engine = new AutomationEngine(silentLogger());
    registerNotifyNode(engine, {
        logger: silentLogger(),
        getService: (name: string) => (name === 'messaging' ? messaging : name === 'data' ? getData() : undefined),
    } as any);
    return { engine, written, mailed };
}

function notifyFlow(config: Record<string, unknown>): any {
    return {
        name: 'escalation',
        label: 'Escalation',
        type: 'autolaunched',
        nodes: [
            { id: 'start', type: 'start', label: 'Start' },
            { id: 'alert_exec', type: 'notify', label: 'Alert Exec', config: { title: 'Critical', ...config } },
            { id: 'end', type: 'end', label: 'End' },
        ],
        edges: [
            { id: 'e1', source: 'start', target: 'alert_exec' },
            { id: 'e2', source: 'alert_exec', target: 'end' },
        ],
    };
}

async function runOnce(stack: ReturnType<typeof boot>, config: Record<string, unknown>, record?: Record<string, unknown>) {
    stack.engine.registerFlow('escalation', notifyFlow(config));
    const context = record ? { tenantId: 'org_1', object: 'crm_lead', record } : { tenantId: 'org_1' };
    const run = await stack.engine.execute('escalation', context as any);
    const runs = await stack.engine.listRuns('escalation');
    const step = runs[0]?.steps.find((s) => s.nodeId === 'alert_exec');
    return { run, step };
}

const rowsOf = (stack: ReturnType<typeof boot>, object: string) =>
    stack.written.filter((w) => w.object === object).map((w) => w.row);

describe('#25758 — a written-out address on a node that does not name email', () => {
    it.each([
        ['names no channel (inbox, the default)', { recipients: 'exec@example.com' }, 'exec@example.com'],
        ['names inbox only', { recipients: ['exec@example.com'], channels: ['inbox'] }, 'exec@example.com'],
        ['names sms only', { recipients: ['exec@example.com'], channels: 'sms' }, 'exec@example.com'],
        ['writes it as user:ADDRESS', { recipients: ['user:exec@example.com'] }, 'user:exec@example.com'],
        ['writes a user\'s address as user:ADDRESS', { recipients: ['user:exec@company.example'] }, 'user:exec@company.example'],
    ])('A: a node that %s fails, naming the node, the recipient and the fix, and writes nothing', async (_label, config, recipient) => {
        const stack = boot();
        const { run, step } = await runOnce(stack, config);
        expect(run.success).toBe(false);
        const message = step?.error?.message ?? '';
        expect(message).toContain('`alert_exec`');
        expect(message).toContain(`\`${recipient}\``);
        expect(message).toContain('`channels`');
        expect(message).toContain('user id');
        expect(rowsOf(stack, NOTIFICATION_EVENT_OBJECT)).toHaveLength(0);
        expect(rowsOf(stack, INBOX_OBJECT)).toHaveLength(0);
        // Never re-routed to the channel the author did not declare.
        expect(stack.mailed).toHaveLength(0);
    });

    it('A: names every such recipient of a list, not just the first', async () => {
        const stack = boot();
        const { run, step } = await runOnce(stack, { recipients: ['usr_exec', 'exec@example.com', 'cfo@example.com'] });
        expect(run.success).toBe(false);
        expect(step?.error?.message).toContain('`exec@example.com`');
        expect(step?.error?.message).toContain('`cfo@example.com`');
        expect(rowsOf(stack, INBOX_OBJECT)).toHaveLength(0);
    });

    it('B: a written-out address a user holds reaches that user\'s inbox, as before', async () => {
        const stack = boot();
        const { run } = await runOnce(stack, { recipients: 'exec@company.example' });
        expect(run.success).toBe(true);
        expect(rowsOf(stack, INBOX_OBJECT).map((r) => r.user_id)).toEqual(['usr_exec']);
    });

    it.each([
        ['email only', 'email'],
        ['inbox and email', ['inbox', 'email']],
    ])('C: a node whose channels are %s sends the address as written', async (_label, channels) => {
        const stack = boot();
        const { run } = await runOnce(stack, { recipients: ['exec@example.com'], channels });
        expect(run.success).toBe(true);
        expect(stack.mailed).toEqual(['exec@example.com']);
    });

    it('D: with no directory to check it, a written-out address on an inbox node is not sent', async () => {
        const stack = boot({ withData: false });
        const { run, step } = await runOnce(stack, { recipients: 'exec@example.com' });
        expect(run.success).toBe(false);
        expect(step?.error?.message).toContain('`exec@example.com`');
        expect(stack.mailed).toHaveLength(0);
    });
});

describe('#25758 — a computed address on a node that does not name email', () => {
    const CEL = (source: string) => ({ dialect: 'cel', source });
    const LEAD = {
        id: 'lead_1',
        contact: 'stranger@outside.example',
        prefixed: 'user:exec@company.example',
        owner_email: 'exec@company.example',
    };

    it.each([
        ['an address no user holds', 'record.contact', undefined],
        ['user: plus an address', 'record.prefixed', undefined],
        ['an address no user holds, on sms', 'record.contact', 'sms'],
    ])('E: an envelope that evaluates to %s fails the node, naming its source and not the value', async (_label, source, channels) => {
        const stack = boot();
        const { run, step } = await runOnce(stack, { recipients: [CEL(source)], ...(channels ? { channels } : {}) }, LEAD);
        expect(run.success).toBe(false);
        const message = step?.error?.message ?? '';
        expect(message).toContain('`alert_exec`');
        expect(message).toContain(`source: \`${source}\``);
        expect(message).toContain('`channels`');
        expect(message).not.toContain('stranger@outside.example');
        expect(rowsOf(stack, NOTIFICATION_EVENT_OBJECT)).toHaveLength(0);
        expect(rowsOf(stack, INBOX_OBJECT)).toHaveLength(0);
        expect(stack.mailed).toHaveLength(0);
    });

    it('E: an envelope that evaluates to an address a user holds reaches that user\'s inbox', async () => {
        const stack = boot();
        const { run } = await runOnce(stack, { recipients: CEL('record.owner_email') }, LEAD);
        expect(run.success).toBe(true);
        expect(rowsOf(stack, INBOX_OBJECT).map((r) => r.user_id)).toEqual(['usr_exec']);
    });

    it('E: on a node that names email, ruling B\'s screen answers as before', async () => {
        const stack = boot();
        const { run, step } = await runOnce(stack, { recipients: [CEL('record.contact')], channels: ['inbox', 'email'] }, LEAD);
        expect(run.success).toBe(false);
        expect(step?.error?.message).toContain("no member of organization 'org_1' holds it");
        expect(step?.error?.message).toContain("`recipients: { emailField: 'FIELD' }`");
    });
});

describe('[#32445] an org: recipient is an audience selector, never a written-out address', () => {
    it('org:members reaches every member of the run\'s organization, and no one outside it', async () => {
        const stack = boot();
        const { run } = await runOnce(stack, { recipients: 'org:members' });
        expect(run.success).toBe(true);
        expect(rowsOf(stack, INBOX_OBJECT).map((r) => r.user_id)).toEqual(['usr_exec', 'usr_no_role']);
    });

    it.each([
        ['names no channel (inbox, the default)', undefined],
        ['names inbox and email', ['inbox', 'email']],
    ])('an org: value shaped like an address, on a node that %s, is not refused or mailed as an address', async (_label, channels) => {
        const stack = boot();
        const { step } = await runOnce(stack, { recipients: ['org:exec@company.example'], ...(channels ? { channels } : {}) });
        // The address screen would refuse it naming `channels` and a user id,
        // or mail it as written; the resolver reads it as an unrecognized
        // organization audience instead, which reaches nobody.
        expect(step?.error?.message ?? '').not.toContain('`org:exec@company.example`');
        expect(stack.mailed).toHaveLength(0);
        expect(rowsOf(stack, INBOX_OBJECT)).toHaveLength(0);
    });
});

describe('the node judges an address by the members of the notification\'s organization alone, with one answer', () => {
    const CEL = (source: string) => ({ dialect: 'cel', source });
    /** Two addresses no member of `org_1` holds: one no user of the install holds, and {@link ELSEWHERE}'s. */
    const NOT_A_MEMBERS = ['nobody@company.example', ELSEWHERE.email] as const;
    const ONE_ANSWER = "no member of organization 'org_1' holds";

    it('on a node that does not name email, an address no member holds fails the node with the same message, and nothing is written', async () => {
        const answers: string[] = [];
        for (const address of NOT_A_MEMBERS) {
            const stack = boot();
            const { run, step } = await runOnce(stack, { recipients: address });
            expect(run.success).toBe(false);
            const message = step?.error?.message ?? '';
            expect(message).toContain(`\`${address}\` (${ONE_ANSWER} that address)`);
            answers.push(message.split(address).join('ADDRESS'));
            expect(rowsOf(stack, NOTIFICATION_EVENT_OBJECT)).toHaveLength(0);
            expect(rowsOf(stack, INBOX_OBJECT)).toHaveLength(0);
            expect(stack.mailed).toHaveLength(0);
        }
        expect(answers[1]).toBe(answers[0]);
    });

    it('on a node that names email and inbox, an address no member holds is mailed as written and handed to no other channel', async () => {
        for (const address of NOT_A_MEMBERS) {
            const stack = boot();
            const { run } = await runOnce(stack, { recipients: [address], channels: ['inbox', 'email'] });
            expect(run.success).toBe(true);
            expect(stack.mailed).toEqual([address]);
            expect(rowsOf(stack, INBOX_OBJECT)).toHaveLength(0);
        }
    });

    it('on a node that names email, a computed address no member holds fails the node with the same message, naming no address', async () => {
        const answers: string[] = [];
        for (const address of NOT_A_MEMBERS) {
            const stack = boot();
            const lead = { id: 'lead_1', owner_email: address };
            const { run, step } = await runOnce(stack, { recipients: [CEL('record.owner_email')], channels: 'email' }, lead);
            expect(run.success).toBe(false);
            const message = step?.error?.message ?? '';
            expect(message).toContain(`${ONE_ANSWER} it`);
            expect(message).not.toContain(address);
            expect(stack.mailed).toHaveLength(0);
            answers.push(message);
        }
        expect(answers[1]).toBe(answers[0]);
    });

    it('an address a member holds reaches that member, as before', async () => {
        const stack = boot();
        const { run } = await runOnce(stack, { recipients: 'exec@company.example' });
        expect(run.success).toBe(true);
        expect(rowsOf(stack, INBOX_OBJECT).map((r) => r.user_id)).toEqual(['usr_exec']);
        expect(run.summary).toMatchObject({ selected: 1, acted: 1 });
    });
});
