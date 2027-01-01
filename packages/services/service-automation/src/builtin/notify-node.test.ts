// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect, beforeEach } from 'vitest';
import { STARTED_BY_KEY } from '@objectstack/core';
import { SchemaRegistry } from '@objectstack/objectql';
import { AutomationEngine } from '../engine.js';
import { flowNameResolver } from '../plugin.js';
import { registerMapNode } from './map-node.js';
import { registerSubflowNode } from './subflow-node.js';
import { registerNotifyNode } from './notify-node.js';
import type { MessagingServiceSurface } from './notify-node.js';
import { storesItemRows } from '../item-records.testkit.js';

function createTestLogger() {
    return {
        info: () => {},
        warn: () => {},
        error: () => {},
        debug: () => {},
        child: () => createTestLogger(),
    } as any;
}

/**
 * A PluginContext stub whose `messaging` service can be toggled on/off, so we
 * exercise both the wired path and the degrade-when-absent path.
 */
function createCtx(messaging?: MessagingServiceSurface) {
    return {
        logger: createTestLogger(),
        getService(name: string) {
            if (name === 'messaging') return messaging;
            return undefined;
        },
    } as any;
}

/** A fake messaging service capturing emitted notifications. */
function fakeMessaging() {
    const emitted: any[] = [];
    const service: MessagingServiceSurface = {
        async emit(n) {
            emitted.push(n);
            return { notificationId: 'evt_1', delivered: n.audience.length, failed: 0 };
        },
    };
    return { service, emitted };
}

function notifyFlow(config: Record<string, unknown>) {
    return {
        name: 'notify_flow',
        label: 'Notify Flow',
        type: 'autolaunched' as const,
        variables: [
            { name: 'dealName', type: 'text' as const, isInput: true },
            { name: 'dealId', type: 'text' as const, isInput: true },
            { name: 'notify.delivered', type: 'number' as const, isOutput: true },
        ],
        nodes: [
            { id: 'start', type: 'start' as const, label: 'Start' },
            { id: 'notify', type: 'notify' as const, label: 'Notify', config },
            { id: 'end', type: 'end' as const, label: 'End' },
        ],
        edges: [
            { id: 'e1', source: 'start', target: 'notify' },
            { id: 'e2', source: 'notify', target: 'end' },
        ],
    };
}

describe('notify (baseline node)', () => {
    it('publishes a builtin io descriptor in the action registry', () => {
        const engine = new AutomationEngine(createTestLogger());
        registerNotifyNode(engine, createCtx());
        expect(engine.getRegisteredNodeTypes()).toContain('notify');
        const descriptor = engine.getActionDescriptor('notify');
        expect(descriptor?.source).toBe('builtin');
        expect(descriptor?.category).toBe('io');
        expect(descriptor?.paradigms).toEqual(
            expect.arrayContaining(['flow', 'approval']),
        );
    });

    it('describes `template` with the locale chain the delivery path actually resolves — per recipient (#13881)', () => {
        // This description is rendered in the Studio form an author fills in, so
        // it is the shortest path from wording to an authoring mistake. Since
        // the 2026-09-01 ruling the delivery path resolves the locale PER
        // RECIPIENT, after fan-out: the recipient's own `sys_user.locale`, else
        // the deployment default. Until then this pin refused exactly that
        // promise, because the path did not keep it. Both rungs are pinned by
        // name, the producer's retired `payload.locale` is named as inert, and
        // the pre-ruling single-value wording is refused so a later edit cannot
        // quietly tell authors that converting their nodes does not localize.
        const engine = new AutomationEngine(createTestLogger());
        registerNotifyNode(engine, createCtx());
        const schema = engine.getActionDescriptor('notify')?.configSchema as
            | { properties?: { template?: { description?: string } } }
            | undefined;
        const description = schema?.properties?.template?.description ?? '';
        expect(description).toMatch(/per recipient/);
        expect(description).toMatch(/sys_user\.locale/);
        expect(description).toMatch(/deployment default/);
        expect(description).toMatch(/payload\.locale is not consulted/);
        expect(description).not.toMatch(/not one per recipient/);
        expect(description).not.toMatch(/ONE value for the whole notification/);
        // Form help reads as product guidance (#22093): the deployment-default
        // rung is named in product words, not as the service interface behind
        // it, and the ruling's date stays in the code comment beside the key.
        expect(description).not.toMatch(/\bI[A-Z]\w*Service\b/);
        expect(description).not.toMatch(/\bruling\b|\b20\d\d-\d\d-\d\d\b/i);
    });

    describe('with a messaging service registered', () => {
        let engine: AutomationEngine;
        let messaging: ReturnType<typeof fakeMessaging>;

        beforeEach(() => {
            messaging = fakeMessaging();
            engine = new AutomationEngine(createTestLogger());
            registerNotifyNode(engine, createCtx(messaging.service));
        });

        it('emits a notification, interpolating recipients/title/body, and reports delivered count', async () => {
            engine.registerFlow('notify_flow', notifyFlow({
                topic: 'deal.won',
                recipients: ['user_1', 'user_2'],
                title: 'Deal {{ dealName }} closed',
                message: 'Congrats on {{ dealName }}',
                channels: ['inbox', 'email'],
                severity: 'info',
                // [#19939] A text slot: `{{ }}` holes, like `title`.
                actionUrl: '/opps/{{ dealId }}',
            }));

            const result = await engine.execute('notify_flow', {
                params: { dealName: 'Acme', dealId: '42' },
            } as any);

            expect(result.success).toBe(true);
            expect(messaging.emitted).toHaveLength(1);
            expect(messaging.emitted[0]).toMatchObject({
                topic: 'deal.won',
                audience: ['user_1', 'user_2'],
                channels: ['inbox', 'email'],
                severity: 'info',
                payload: {
                    title: 'Deal Acme closed',
                    body: 'Congrats on Acme',
                    url: '/opps/42',
                },
            });
            expect(result.output).toMatchObject({ 'notify.delivered': 2 });
        });

        it('forwards a click-through target via sourceObject/sourceId, evaluating the id (#2675)', async () => {
            engine.registerFlow('notify_flow', notifyFlow({
                recipients: ['user_1'],
                title: 'Quote {{ dealName }} approved',
                message: 'Fill in the line items',
                channels: ['inbox'],
                sourceObject: 'mtc_quotation',
                // [#19939] A value slot: a CEL value envelope, evaluated per run.
                sourceId: { dialect: 'cel', source: 'dealId' },
            }));

            const result = await engine.execute('notify_flow', {
                params: { dealName: 'Acme', dealId: 'q_42' },
            } as any);

            expect(result.success).toBe(true);
            expect(messaging.emitted[0]).toMatchObject({
                source: { object: 'mtc_quotation', id: 'q_42' },
            });
        });

        // #4045 — this now proves the CONVERSION, not executor tolerance. The
        // executor reads only the canonical `sourceObject`/`sourceId`; the nested
        // form reaches them because `registerFlow` applies
        // `flow-node-notify-config-aliases`, which lifts it. Verified by disabling
        // the lift: `source` comes back `undefined` and this test fails.
        it('accepts the nested source:{object,id} form and forwards actorId', async () => {
            // [#19939] `actorId` is a literal, read as written.
            engine.registerFlow('notify_flow', notifyFlow({
                recipients: ['user_1'],
                title: 'Assigned to you',
                source: { object: 'opportunity', id: { dialect: 'cel', source: 'dealId' } },
                actorId: 'user_boss',
            }));

            const result = await engine.execute('notify_flow', {
                params: { dealName: 'user_boss', dealId: '99' },
            } as any);

            expect(result.success).toBe(true);
            expect(messaging.emitted[0]).toMatchObject({
                source: { object: 'opportunity', id: '99' },
                actorId: 'user_boss',
            });
        });

        it('drops a half-specified target (object without id) rather than emitting a dead link', async () => {
            engine.registerFlow('notify_flow', notifyFlow({
                recipients: ['user_1'],
                title: 'Heads up',
                sourceObject: 'opportunity',
                // no sourceId
            }));

            const result = await engine.execute('notify_flow');
            expect(result.success).toBe(true);
            expect(messaging.emitted[0].source).toBeUndefined();
        });

        // The deprecated aliases (`to`/`subject`/`body`/`url`) are rewritten to
        // the canonical keys on rehydration — `registerFlow` runs the ADR-0087
        // D2 conversion 'flow-node-notify-config-aliases' (#3796) — so a stored
        // pre-protocol-17 flow keeps working while the executor reads canonical
        // keys only.
        it('canonicalizes a stored `url` key to `actionUrl` at load', async () => {
            engine.registerFlow('notify_flow', notifyFlow({
                recipients: ['user_1'],
                title: 'Heads up',
                url: '/opps/{{ dealId }}',
            }));

            const result = await engine.execute('notify_flow', {
                params: { dealId: '7' },
            } as any);
            expect(result.success).toBe(true);
            expect(messaging.emitted[0].payload).toMatchObject({ url: '/opps/7' });
        });

        it('canonicalizes stored `to`/`subject` keys at load (single recipient string form)', async () => {
            engine.registerFlow('notify_flow', notifyFlow({
                to: 'user_9',
                subject: 'Heads up',
            }));
            const result = await engine.execute('notify_flow');
            expect(result.success).toBe(true);
            expect(messaging.emitted[0]).toMatchObject({ audience: ['user_9'], payload: { title: 'Heads up' } });
        });

        it('fails the step when title is missing', async () => {
            // #20316 — with no `template`, `title` is a key the notify contract
            // requires, so the node is refused at registration now, in the
            // contract's own words…
            expect(() => engine.registerFlow('notify_flow', notifyFlow({ recipients: ['user_1'] }))).toThrow(/A notify node needs one content source/);
            // …and the executor still refuses one that reaches it past the doors.
            const stored = engine.registerFlow('notify_flow', notifyFlow({ recipients: ['user_1'], title: 'Hi' }));
            delete (stored.nodes.find((n) => n.id === 'notify')!.config as Record<string, unknown>).title;
            const result = await engine.execute('notify_flow');
            expect(result.success).toBe(false);
            expect(result.error).toContain('title');
        });

        // ── #9205 — the localizable content path: template references ────────
        it('emits the template reference + evaluated templateData instead of inline content', async () => {
            engine.registerFlow('notify_flow', notifyFlow({
                topic: 'deal.won',
                recipients: ['user_1'],
                channels: ['inbox', 'email'],
                template: 'crm.large_deal_won',
                // [#19939] Each value a value slot: a CEL value envelope evaluated
                // per run, or a literal.
                templateData: { dealName: { dialect: 'cel', source: 'dealName' }, dealUrl: { dialect: 'cel', source: "'/opps/' + dealId" }, kind: 'won' },
            }));

            const result = await engine.execute('notify_flow', {
                params: { dealName: 'Acme', dealId: '42' },
            } as any);

            expect(result.success).toBe(true);
            expect(messaging.emitted).toHaveLength(1);
            const payload = messaging.emitted[0].payload;
            // The reference rides RAW (a static metadata cross-reference); its
            // render context is evaluated per run — that pair is what the
            // email channel resolves at delivery time, against one locale for the
            // whole notification (`payload.locale`, else the deployment default).
            expect(payload.template).toBe('crm.large_deal_won');
            expect(payload.templateData).toEqual({ dealName: 'Acme', dealUrl: '/opps/42', kind: 'won' });
            // No inline content keys on this path: a channel without template
            // support falls back to the topic, the honest degraded rendering —
            // not an empty string masquerading as content.
            expect(payload).not.toHaveProperty('title');
            expect(payload).not.toHaveProperty('body');
        });

        it('refuses a node carrying BOTH template and inline title (the contract superRefine, at the parse seam)', async () => {
            // #21898 — refused at registration now, at the key the rule names…
            expect(() => engine.registerFlow('notify_flow', notifyFlow({
                recipients: ['user_1'],
                title: 'Deal won',
                template: 'crm.large_deal_won',
            }))).toThrow(/refused at `template`/);
            // …and the executor still refuses one that reaches it past the doors.
            const stored = engine.registerFlow('notify_flow', notifyFlow({ recipients: ['user_1'], title: 'Deal won' }));
            (stored.nodes.find((n) => n.id === 'notify')!.config as Record<string, unknown>).template = 'crm.large_deal_won';
            const result = await engine.execute('notify_flow');
            expect(result.success).toBe(false);
            expect(result.error).toContain('`template`');
            expect(result.error).toContain('`title`');
            expect(messaging.emitted).toHaveLength(0);
        });

        it('fails the step when no recipient is given', async () => {
            // #20316 — refused at registration now (`recipients` is required)…
            expect(() => engine.registerFlow('notify_flow', notifyFlow({ title: 'Hi' }))).toThrow(/leaves out `recipients`/);
            // …and the executor still refuses one that reaches it past the doors.
            const stored = engine.registerFlow('notify_flow', notifyFlow({ title: 'Hi', recipients: ['user_1'] }));
            delete (stored.nodes.find((n) => n.id === 'notify')!.config as Record<string, unknown>).recipients;
            const result = await engine.execute('notify_flow');
            expect(result.success).toBe(false);
            expect(result.error).toContain('recipient');
        });

        // ── framework#3582 — a recipient that resolves to nothing ─────────────
        // `{record.owner.manager}` walked `.manager` on a scalar foreign-key id
        // and resolved to nothing, and `String(undefined)` once made that the
        // six-character audience member "undefined". Since #19939 a recipient
        // is a CEL value envelope: the unguarded hop fails the run, naming it,
        // and the guarded one evaluates to `null`, which adds no recipient —
        // never a phantom audience member.
        const GUARDED_HOP = 'has(vars.record) && has(vars.record.owner) && has(vars.record.owner.manager) '
            + '? vars.record.owner.manager : null';

        it('never sends a phantom audience member: a recipient that evaluates to `null` is dropped', async () => {
            engine.registerFlow('notify_flow', notifyFlow({
                title: 'Escalated',
                recipients: ['user_1', { dialect: 'cel', source: GUARDED_HOP }],
            }));

            const result = await engine.execute('notify_flow', {
                record: { id: 'case_1', owner: 'usr_7' },
            } as any);

            expect(result.success).toBe(true);
            expect(messaging.emitted[0].audience).toEqual(['user_1']);
        });

        it('fails the step, naming the expression, when every recipient evaluates to nothing', async () => {
            engine.registerFlow('notify_flow', notifyFlow({
                title: 'Escalated',
                recipients: [{ dialect: 'cel', source: GUARDED_HOP }],
            }));

            const result = await engine.execute('notify_flow', {
                record: { id: 'case_1', owner: 'usr_7' },
            } as any);

            expect(result.success).toBe(false);
            expect(result.error).toContain('every recipient value expression evaluated to nothing');
            expect(result.error).toContain(`\`${GUARDED_HOP}\``);
            expect(messaging.emitted).toHaveLength(0);
        });

        it('an unguarded hop on a scalar id fails the run, naming the position and the missing key', async () => {
            engine.registerFlow('notify_flow', notifyFlow({
                title: 'Escalated',
                recipients: [{ dialect: 'cel', source: 'record.owner.manager' }],
            }));

            const result = await engine.execute('notify_flow', {
                record: { id: 'case_1', owner: 'usr_7' },
            } as any);

            expect(result.success).toBe(false);
            expect(result.error).toContain('recipients[0]: value expression failed to evaluate as CEL: No such key: manager');
            expect(messaging.emitted).toHaveLength(0);
        });

        it('resolves a recipient hop when the start node expanded the relation (#3475)', async () => {
            engine.registerFlow('notify_flow', notifyFlow({
                title: 'Escalated',
                recipients: [{ dialect: 'cel', source: 'record.owner.manager' }],
            }));

            // An expanded relation arrives on the record as a nested object.
            const result = await engine.execute('notify_flow', {
                record: { id: 'case_1', owner: { id: 'usr_7', manager: 'usr_9' } },
            } as any);

            expect(result.success).toBe(true);
            expect(messaging.emitted[0].audience).toEqual(['usr_9']);
        });
    });

    describe('without a messaging service', () => {
        it('degrades to a no-op success (skipped) rather than failing the flow', async () => {
            const engine = new AutomationEngine(createTestLogger());
            registerNotifyNode(engine, createCtx(undefined));
            engine.registerFlow('notify_flow', notifyFlow({
                recipients: ['user_1'],
                title: 'Hi',
            }));

            const result = await engine.execute('notify_flow');
            expect(result.success).toBe(true);
        });
    });
});

// A notify node that writes no link (no `sourceObject`, `sourceId` or
// `actionUrl`) links to the run's trigger record, when the run has one. The
// author's own link — a pair, an `actionUrl`, or a half-written pair — is kept
// as written, and a run with no trigger record links nowhere, as before.
describe('notify click-through defaults to the trigger record', () => {
    let engine: AutomationEngine;
    let messaging: ReturnType<typeof fakeMessaging>;

    /** A record-change run's context: the row that triggered it, and its object. */
    const recordRun = (event = 'record-after-create') =>
        ({ record: { id: 't_7', name: 'Pump' }, object: 'repair_ticket', event }) as any;

    beforeEach(() => {
        messaging = fakeMessaging();
        engine = new AutomationEngine(createTestLogger());
        registerNotifyNode(engine, createCtx(messaging.service));
    });

    it('links a record-triggered notify that names no source to the trigger record', async () => {
        engine.registerFlow('notify_flow', notifyFlow({ recipients: ['user_1'], title: 'Assigned to you' }));

        const result = await engine.execute('notify_flow', recordRun());

        expect(result.success).toBe(true);
        expect(messaging.emitted[0].source).toEqual({ object: 'repair_ticket', id: 't_7' });
        expect(messaging.emitted[0].payload.url).toBeUndefined();
    });

    it('keeps an explicit pair over the trigger record', async () => {
        engine.registerFlow('notify_flow', notifyFlow({
            recipients: ['user_1'],
            title: 'Quote ready',
            sourceObject: 'mtc_quotation',
            sourceId: 'q_42',
        }));

        await engine.execute('notify_flow', recordRun());

        expect(messaging.emitted[0].source).toEqual({ object: 'mtc_quotation', id: 'q_42' });
    });

    it('keeps an explicit actionUrl alone: no source is defaulted beside it', async () => {
        engine.registerFlow('notify_flow', notifyFlow({
            recipients: ['user_1'],
            title: 'See the board',
            actionUrl: '/boards/main',
        }));

        await engine.execute('notify_flow', recordRun());

        expect(messaging.emitted[0].source).toBeUndefined();
        expect(messaging.emitted[0].payload.url).toBe('/boards/main');
    });

    it('still drops a half-written pair rather than defaulting it', async () => {
        engine.registerFlow('notify_flow', notifyFlow({
            recipients: ['user_1'],
            title: 'Heads up',
            sourceObject: 'opportunity',
        }));

        await engine.execute('notify_flow', recordRun());

        expect(messaging.emitted[0].source).toBeUndefined();
    });

    it('links nowhere on a run with no trigger record', async () => {
        engine.registerFlow('notify_flow', notifyFlow({ recipients: ['user_1'], title: 'Daily digest' }));

        await engine.execute('notify_flow', { object: 'repair_ticket', event: 'manual' } as any);

        expect(messaging.emitted[0].source).toBeUndefined();
    });

    // The event is the flow's trigger word, as the record-change trigger hands it over.
    it.each(['record-after-delete', 'record-before-delete'])('does not link a %s run to the record it removed', async (event) => {
        engine.registerFlow('notify_flow', notifyFlow({ recipients: ['user_1'], title: 'Ticket removed' }));

        await engine.execute('notify_flow', recordRun(event));

        expect(messaging.emitted).toHaveLength(1);
        expect(messaging.emitted[0].source).toBeUndefined();
    });

    it.each(['record-after-update', 'record-before-update', 'record-after-write'])('links a %s run to its record', async (event) => {
        engine.registerFlow('notify_flow', notifyFlow({ recipients: ['user_1'], title: 'Ticket changed' }));

        await engine.execute('notify_flow', recordRun(event));

        expect(messaging.emitted[0].source).toEqual({ object: 'repair_ticket', id: 't_7' });
    });

    // The runs a delete starts inherit its trigger word. A called flow is about
    // the deleted record too; a `map` item is a stored record of its own.
    it('drops the link in a flow the delete run calls, and keeps it for each record it maps over', async () => {
        storesItemRows(engine);
        registerMapNode(engine, createCtx(messaging.service));
        registerSubflowNode(engine, createCtx(messaging.service));
        engine.registerFlow('notify_flow', notifyFlow({ recipients: ['user_1'], title: 'Heads up' }));
        engine.registerFlow('on_delete', {
            name: 'on_delete', label: 'On delete', type: 'autolaunched',
            variables: [{ name: 'tasks', type: 'list', isInput: true }],
            nodes: [
                { id: 'start', type: 'start', label: 'Start' },
                { id: 'call', type: 'subflow', label: 'Call', config: { flowName: 'notify_flow' } },
                { id: 'each', type: 'map', label: 'Each', config: { collection: { dialect: 'cel', source: 'tasks' }, flowName: 'notify_flow', itemObject: 'repair_task' } },
                { id: 'end', type: 'end', label: 'End' },
            ],
            edges: [
                { id: 'e1', source: 'start', target: 'call' },
                { id: 'e2', source: 'call', target: 'each' },
                { id: 'e3', source: 'each', target: 'end' },
            ],
        } as any);

        const result = await engine.execute('on_delete', { ...recordRun('record-after-delete'), [STARTED_BY_KEY]: { kind: 'system' }, params: { tasks: [{ id: 'k_1' }] } });

        expect(result, JSON.stringify(result)).toMatchObject({ success: true });
        expect(messaging.emitted.map((n) => n.source)).toEqual([undefined, { object: 'repair_task', id: 'k_1' }]);
    });

    // A before-create run's record is the write's input: the driver issues the
    // id at the write, after the hook, so the input carries one only when the
    // caller wrote it. With no id there is no trigger record to link.
    it('writes no source on a before-create run whose record has no id yet', async () => {
        engine.registerFlow('notify_flow', notifyFlow({ recipients: ['user_1'], title: 'Ticket incoming' }));

        const result = await engine.execute(
            'notify_flow',
            { record: { name: 'Pump' }, object: 'repair_ticket', event: 'record-before-create' } as any,
        );

        expect(result.success).toBe(true);
        expect(messaging.emitted).toHaveLength(1);
        expect(messaging.emitted[0].source).toBeUndefined();
        expect(messaging.emitted[0].payload.url).toBeUndefined();
    });

    it('links a before-create run whose caller wrote the id', async () => {
        engine.registerFlow('notify_flow', notifyFlow({ recipients: ['user_1'], title: 'Ticket incoming' }));

        await engine.execute('notify_flow', recordRun('record-before-create'));

        expect(messaging.emitted[0].source).toEqual({ object: 'repair_ticket', id: 't_7' });
    });
});

/**
 * [ADR-0150 D3, #31699] The template name is resolved at delivery, outside the
 * run, so the node records the package it resolves from beside the reference:
 * the package whose own body of the flow is armed — never the definition's
 * stamps, never an authored payload key.
 */
describe('notify records the package its email template resolves from (ADR-0150 D3, #31699)', () => {
    const P = 'com.acme.alpha';
    let engine: AutomationEngine;
    let messaging: ReturnType<typeof fakeMessaging>;
    const templated = (payload?: Record<string, unknown>) => notifyFlow({
        recipients: ['user_1'], channels: ['email'], template: 'welcome', ...(payload ? { payload } : {}),
    });

    beforeEach(() => {
        messaging = fakeMessaging();
        engine = new AutomationEngine(createTestLogger());
        registerNotifyNode(engine, createCtx(messaging.service));
        engine.setPackagedFlowSource((name) => (name === 'notify_flow' ? P : undefined));
    });

    it('a package\'s own armed body: the payload names that package beside the template', async () => {
        engine.registerFlow('notify_flow', templated(), { source: 'package', packageId: P } as never);
        expect(engine.armedFlowPackage('notify_flow')).toBe(P);
        const result = await engine.execute('notify_flow');
        expect(result.success, String(result.error)).toBe(true);
        expect(messaging.emitted[0].payload).toMatchObject({ template: 'welcome', templateCallerPackageId: P });
    });

    it('an environment body over the packaged name (or a body stamped with the package) names no package', async () => {
        engine.registerFlow('notify_flow', { ...templated(), _packageId: P } as never);
        expect(engine.armedFlowPackage('notify_flow')).toBeUndefined();
        const result = await engine.execute('notify_flow');
        expect(result.success, String(result.error)).toBe(true);
        expect(messaging.emitted[0].payload.template).toBe('welcome');
        expect(messaging.emitted[0].payload).not.toHaveProperty('templateCallerPackageId');
    });

    it('a key of that name in the literal payload is dropped, never forwarded as the caller package', async () => {
        engine.registerFlow('notify_flow', templated({ templateCallerPackageId: 'com.other.beta', kept: 'yes' }));
        const result = await engine.execute('notify_flow');
        expect(result.success, String(result.error)).toBe(true);
        expect(messaging.emitted[0].payload).not.toHaveProperty('templateCallerPackageId');
        expect(messaging.emitted[0].payload.kept).toBe('yes');
    });

    it('a template reference written in the literal payload (which the channels read alike) names the armed package too (contract review F-A)', async () => {
        engine.registerFlow('notify_flow', notifyFlow({
            recipients: ['user_1'], channels: ['email'], title: 'Hi', payload: { template: 'welcome', templateCallerPackageId: 'com.other.beta' },
        }), { source: 'package', packageId: P } as never);
        const result = await engine.execute('notify_flow');
        expect(result.success, String(result.error)).toBe(true);
        expect(messaging.emitted[0].payload).toMatchObject({ template: 'welcome', templateCallerPackageId: P });
    });

    it('a `queue:` recipient names that package too, whose queue of the name it means (ADR-0142); no other recipient does', async () => {
        const send = async (recipients: unknown, packaged: boolean) => {
            messaging.emitted.length = 0;
            engine.registerFlow('notify_flow', notifyFlow({ recipients, title: 'New lead' }), (packaged ? { source: 'package', packageId: P } : undefined) as never);
            const result = await engine.execute('notify_flow');
            expect(result.success, String(result.error)).toBe(true);
            return [messaging.emitted[0].audience, messaging.emitted[0].callerPackageId];
        };
        expect(await send('queue:lead_intake', false)).toEqual([['queue:lead_intake'], undefined]);
        expect(await send({ dialect: 'cel', source: "'queue:' + 'lead_intake'" }, true)).toEqual([['queue:lead_intake'], P]);
        expect(await send(['team:ops', 'queue_of:lead:l1'], true)).toEqual([['team:ops', 'queue_of:lead:l1'], undefined]);
    });

    it('the guarded home-queue recipient the guide teaches names the queue, and with none adds no recipient', async () => {
        const home = { dialect: 'cel', source: "isBlank(record.queue) ? null : 'queue:' + record.queue" };
        const run = async (recipients: unknown, queue: unknown) => {
            messaging.emitted.length = 0;
            engine.registerFlow('notify_flow', notifyFlow({ recipients, title: 'Claimed' }));
            const result = await engine.execute('notify_flow', { record: { id: 'case_1', owner_id: 'usr_7', queue } } as any);
            return { result, audience: messaging.emitted[0]?.audience };
        };
        expect((await run(home, 'lead_intake')).audience).toEqual(['queue:lead_intake']);
        expect((await run([home, 'usr_7'], null)).audience).toEqual(['usr_7']);
        // Left with nobody at all, the step fails, so the guide guards the start condition too.
        const alone = await run(home, null);
        expect(alone.result.success).toBe(false);
        expect(alone.audience).toBeUndefined();
    });

    it('CONTROL — the inline path names no caller package even from a package\'s own body', async () => {
        engine.registerFlow('notify_flow', notifyFlow({ recipients: ['user_1'], title: 'Hi' }), { source: 'package', packageId: P } as never);
        const result = await engine.execute('notify_flow');
        expect(result.success, String(result.error)).toBe(true);
        expect(messaging.emitted[0].payload).not.toHaveProperty('templateCallerPackageId');
    });
});

/**
 * [ADR-0150 D3] A flow a Studio package STORES (armed `runtime`, no loader
 * ships it): the template reference takes the rule a `subflow` call takes. The
 * package is recorded where a send without it would be refused, or would mean
 * the same item; every other name keeps resolving as it did.
 */
describe('notify in a stored flow: which package its email template resolves from (ADR-0150 D3)', () => {
    const OWN = 'app.own';
    const COPY = 'app.copy';
    const BASE = 'app.base';
    const BASE_COPY = 'app.base_copy';
    const FAR = 'app.far';
    const FLOW = 'notify_flow';

    /** Run `notify_flow`, a flow `flowPackage` stores (`null`: of no package), beside the holders of `welcome`. */
    async function recorded(
        holders: ReadonlyArray<string | null>,
        opts: { flowPackage?: string | null; config?: Record<string, unknown>; disabled?: string; shippedBy?: string; overriddenBy?: string } = {},
    ): Promise<unknown> {
        const registry = new SchemaRegistry();
        registry.logLevel = 'silent';
        for (const id of [OWN, COPY, BASE, BASE_COPY, FAR]) {
            registry.installPackage({
                id, name: id, version: '1.0.0', type: 'app', namespace: id.split('.')[1],
                ...(id === OWN ? { dependencies: { [BASE]: '^1.0.0', [BASE_COPY]: '^1.0.0' } } : {}),
            } as never, 'authored');
        }
        if (opts.overriddenBy) {
            registry.installPackage({
                id: opts.overriddenBy, name: opts.overriddenBy, version: '1.0.0', type: 'app', namespace: 'own_custom', dependencies: { [OWN]: '^1.0.0' },
            } as never, 'authored');
        }
        for (const id of holders) {
            const body = { name: 'welcome', label: 'Welcome', subject: 'Hi', bodyHtml: '<p>Hi</p>' };
            if (id === null) registry.registerItem('email_template', body, 'name' as never);
            else registry.registerItem('email_template', body, 'name' as never, id);
        }
        const flowPackage = opts.flowPackage === undefined ? OWN : opts.flowPackage;
        const definition = notifyFlow(opts.config ?? { recipients: ['user_1'], channels: ['email'], template: 'welcome' });
        const holder = opts.shippedBy ?? flowPackage;
        if (holder === null) registry.registerItem('flow', { ...definition }, 'name' as never);
        else registry.registerItem('flow', { ...definition }, 'name' as never, holder);
        if (opts.disabled) registry.disablePackage(opts.disabled);

        const messaging = fakeMessaging();
        const ctx = createCtx(messaging.service);
        const service = ctx.getService;
        ctx.getService = (name: string) => (name === 'objectql' ? { registry } : service(name));
        const engine = new AutomationEngine(createTestLogger());
        registerNotifyNode(engine, ctx);
        engine.setFlowNameResolver(flowNameResolver(ctx));
        if (opts.shippedBy) engine.setPackagedFlowSource((name) => (name === FLOW ? opts.shippedBy : undefined));
        engine.registerFlow(FLOW, definition, (opts.overriddenBy
            ? { source: 'override', packageId: opts.overriddenBy }
            : { source: 'runtime', ...(flowPackage === null ? {} : { packageId: flowPackage }) }) as never);
        const result = await engine.execute(FLOW);
        expect(result.success, String(result.error)).toBe(true);
        expect(messaging.emitted).toHaveLength(1);
        return messaging.emitted[0].payload.templateCallerPackageId;
    }

    it('two packages hold the name (a copy was made): its own package', async () => {
        expect(await recorded([OWN, COPY])).toBe(OWN);
    });

    it('only its own package holds the name: its own package, so a copy made before the delivery changes nothing', async () => {
        expect(await recorded([OWN])).toBe(OWN);
    });

    it('one package it depends on holds the name: its own package, which reaches the same template', async () => {
        expect(await recorded([BASE])).toBe(OWN);
    });

    it('two packages outside it hold the name: its own package, whose refusal the send then answers', async () => {
        expect(await recorded([COPY, FAR])).toBe(OWN);
        expect(await recorded([BASE, BASE_COPY])).toBe(OWN);
    });

    it('CONTROL: a name only a package it does not depend on holds names no package, so the send goes out as before', async () => {
        expect(await recorded([FAR])).toBeUndefined();
    });

    it('CONTROL: a name the environment authored, or none holds, names no package', async () => {
        expect(await recorded([null])).toBeUndefined();
        expect(await recorded([])).toBeUndefined();
    });

    it('CONTROL: its own package is disabled and another serves the name: no package, as before', async () => {
        expect(await recorded([OWN, FAR], { disabled: OWN })).toBeUndefined();
    });

    it('CONTROL: a flow of no package names none, beside two holders too', async () => {
        expect(await recorded([OWN, COPY], { flowPackage: null })).toBeUndefined();
    });

    it('CONTROL: an environment override of a packaged flow names none, beside two holders too', async () => {
        expect(await recorded([OWN, COPY], { shippedBy: OWN })).toBeUndefined();
    });

    it('[#44110] a declared override of a packaged flow: its `.custom` package, which reaches the base\'s template', async () => {
        const customized = { shippedBy: OWN, overriddenBy: `${OWN}.custom` };
        expect(await recorded([OWN, FAR], customized)).toBe(`${OWN}.custom`);
        expect(await recorded([OWN], customized)).toBe(`${OWN}.custom`);
        // Out of its package's reach, or the environment's: none, as before.
        expect(await recorded([FAR], customized)).toBeUndefined();
        expect(await recorded([null], customized)).toBeUndefined();
    });

    it('a template named in the literal payload is read alike, and an authored caller key is dropped', async () => {
        const config = {
            recipients: ['user_1'], channels: ['email'], title: 'Hi',
            payload: { template: ' welcome ', templateCallerPackageId: COPY },
        };
        expect(await recorded([OWN, COPY], { config })).toBe(OWN);
        expect(await recorded([FAR], { config })).toBeUndefined();
    });
});
