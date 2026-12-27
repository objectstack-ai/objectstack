// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import { AutomationEngine } from '../engine.js';
import { registerHttpNodes } from './http-nodes.js';
import { registerMapNode, registerSubflowNode, registerTryCatchNode, registerWaitNode } from './index.js';
import { stubbedFetchEgress } from './stubbed-fetch-egress.testkit.js';
import { createEgressGuard, createEnvEgressPolicy, egressRefusalText, type EgressGuard } from '@objectstack/core/egress';
import { defineActionDescriptor } from '@objectstack/spec/automation';

function createTestLogger() {
    return {
        info: () => {},
        warn: () => {},
        error: () => {},
        debug: () => {},
        child: () => createTestLogger(),
    } as any;
}

interface HttpSurface {
    isHttpDeliveryReady?(): boolean;
    enqueueHttp?(input: any): Promise<string>;
}

function createCtx(messaging?: HttpSurface) {
    return {
        logger: createTestLogger(),
        getService(name: string) {
            if (name === 'messaging') return messaging;
            return undefined;
        },
    } as any;
}

function httpFlow(type: 'http', config: Record<string, unknown>) {
    return {
        name: 'http_flow',
        label: 'HTTP Flow',
        type: 'autolaunched' as const,
        variables: [
            { name: 'host', type: 'text' as const, isInput: true },
            { name: 'http.status', type: 'number' as const, isOutput: true },
        ],
        nodes: [
            { id: 'start', type: 'start' as const, label: 'Start' },
            { id: 'http', type: type as any, label: 'HTTP', config },
            { id: 'end', type: 'end' as const, label: 'End' },
        ],
        edges: [
            { id: 'e1', source: 'start', target: 'http' },
            { id: 'e2', source: 'http', target: 'end' },
        ],
    };
}

// This suite's receiver listens on loopback, which the outbound-request guard
// refuses unless the operator allowlists it — so the suite allowlists it the way
// an operator does, through the environment.
beforeAll(() => {
    vi.stubEnv('OS_EGRESS_ALLOWED_TARGETS', '127.0.0.1');
});
afterAll(() => {
    vi.unstubAllEnvs();
});

describe('http (canonical node)', () => {
    it('publishes a builtin io descriptor flagged needsOutbox', () => {
        const engine = new AutomationEngine(createTestLogger());
        registerHttpNodes(engine, createCtx());
        const d = engine.getActionDescriptor('http');
        expect(d?.source).toBe('builtin');
        expect(d?.category).toBe('io');
        expect(d?.needsOutbox).toBe(true);
        expect(d?.paradigms).toEqual(expect.arrayContaining(['flow', 'approval']));
    });

    // #20590 — the designer palette (`GET /api/v1/automation/actions`) serves
    // this configSchema as the node's authoring form. A credential typed into
    // `url` or `headers` is served with the flow definition, so both fields
    // name the route that keeps it out: a declarative connector's
    // `auth.credentialRef`, called through `connector_action` (for `url`, the
    // route for a query-string key; a path-borne secret has no `credentialRef`
    // variant and is sent to a token-authenticated connector instead). The
    // prose is free to change; the named route is what is held here.
    it.each(['url', 'headers'])('the %s field names the connector credentialRef route for a credential', (key) => {
        const engine = new AutomationEngine(createTestLogger());
        registerHttpNodes(engine, createCtx());
        const props = (engine.getActionDescriptor('http')?.configSchema as
            | { properties?: Record<string, { description?: string }> }
            | undefined)?.properties;
        const description = props?.[key]?.description ?? '';
        expect(description).toContain('auth.credentialRef');
        expect(description).toContain('connector_action');
    });

    it('does NOT register the removed http_request/http_call/webhook aliases (11.0)', () => {
        const engine = new AutomationEngine(createTestLogger());
        registerHttpNodes(engine, createCtx());
        for (const removed of ['http_request', 'http_call', 'webhook']) {
            expect(engine.getRegisteredNodeTypes()).not.toContain(removed);
            expect(engine.getActionDescriptor(removed)).toBeUndefined();
        }
    });

    describe('durable mode', () => {
        it('enqueues onto the messaging HTTP outbox and returns a deliveryId', async () => {
            const enqueued: any[] = [];
            const messaging: HttpSurface = {
                isHttpDeliveryReady: () => true,
                async enqueueHttp(input) {
                    enqueued.push(input);
                    return 'dlv_1';
                },
            };
            const engine = new AutomationEngine(createTestLogger());
            registerHttpNodes(engine, createCtx(messaging));
            engine.registerFlow(
                'http_flow',
                httpFlow('http', { url: 'https://example.test/hook', durable: true, body: { a: 1 } }),
            );

            const result = await engine.execute('http_flow');
            expect(result.success).toBe(true);
            expect(enqueued).toHaveLength(1);
            expect(enqueued[0]).toMatchObject({
                source: 'flow',
                url: 'https://example.test/hook',
                method: 'POST',
                payload: { a: 1 },
            });
        });

        it('degrades to an inline fetch when no HTTP outbox is wired', async () => {
            const fetchMock = vi.fn(async () => ({ ok: true, status: 200, async json() { return { ok: true }; }, async text() { return ''; } }));
            vi.stubGlobal('fetch', fetchMock);
            const messaging: HttpSurface = { isHttpDeliveryReady: () => false };
            const engine = new AutomationEngine(createTestLogger());
            registerHttpNodes(engine, createCtx(messaging), { egress: stubbedFetchEgress() });
            engine.registerFlow('http_flow', httpFlow('http', { url: 'https://x/y', durable: true }));

            const result = await engine.execute('http_flow');
            expect(result.success).toBe(true);
            expect(fetchMock).toHaveBeenCalledOnce();
        });

        // [#13546] The producer pin: `sys_http_delivery` rows must carry the
        // organization of the run that caused them, or they land in the
        // driver's `organization_id IS NULL` global-row arm — visible to and
        // replayable by every organization through redeliver() (#10740). The
        // organization is THREADED from the run's own acting context
        // (`AutomationContext.tenantId`) — the same source, and the same
        // no-fallback rule, as the notify node's #11303 repair.
        it("threads the run's acting organization onto the enqueue input (#13546)", async () => {
            const enqueued: any[] = [];
            const messaging: HttpSurface = {
                isHttpDeliveryReady: () => true,
                async enqueueHttp(input) {
                    enqueued.push(input);
                    return 'dlv_1';
                },
            };
            const engine = new AutomationEngine(createTestLogger());
            registerHttpNodes(engine, createCtx(messaging));
            engine.registerFlow(
                'http_flow',
                httpFlow('http', { url: 'https://example.test/hook', durable: true }),
            );

            const result = await engine.execute('http_flow', { tenantId: 'org_pin_alpha' } as any);

            expect(result.success).toBe(true);
            expect(enqueued).toHaveLength(1);
            // Verbatim — the acting tenant, not a derived or defaulted value.
            expect(enqueued[0].organizationId).toBe('org_pin_alpha');
        });

        it('with NO organization in scope: still enqueues, passes NO organizationId key, and says so out loud (#13546)', async () => {
            // The over-denial control (the notify suite's PIN C shape): a
            // `single`-posture install and a stack before its first
            // organization legitimately have no tenant to thread, and a
            // durable callout there must still enqueue — org-less, loudly,
            // never refused and never guessed.
            const warnings: string[] = [];
            const logger: any = {
                info: () => {}, error: () => {}, debug: () => {},
                warn: (...args: unknown[]) => { warnings.push(args.map(String).join(' ')); },
            };
            logger.child = () => logger;
            const enqueued: any[] = [];
            const messaging: HttpSurface = {
                isHttpDeliveryReady: () => true,
                async enqueueHttp(input) {
                    enqueued.push(input);
                    return 'dlv_1';
                },
            };
            const engine = new AutomationEngine(logger);
            registerHttpNodes(engine, {
                logger,
                getService: (name: string) => (name === 'messaging' ? messaging : undefined),
            } as any);
            engine.registerFlow(
                'http_flow',
                httpFlow('http', { url: 'https://example.test/hook', durable: true }),
            );

            const result = await engine.execute('http_flow');

            expect(result.success).toBe(true);
            expect(enqueued).toHaveLength(1);
            // Absent, not null and not '' — the outbox normalizes a missing
            // value to NULL exactly once, at its insert.
            expect('organizationId' in enqueued[0]).toBe(false);
            // Fail-LOUD: the org-less durable callout is a visible event.
            expect(warnings.some((w) => w.includes('organization_id = NULL'))).toBe(true);
        });
    });

    describe('request/response mode (default)', () => {
        let fetchMock: any;
        beforeEach(() => {
            fetchMock = vi.fn(async () => ({
                ok: true,
                status: 201,
                async json() { return { created: true }; },
                async text() { return ''; },
            }));
            vi.stubGlobal('fetch', fetchMock);
        });
        afterEach(() => vi.unstubAllGlobals());

        it('runs an inline fetch and returns response + status', async () => {
            const engine = new AutomationEngine(createTestLogger());
            registerHttpNodes(engine, createCtx(), { egress: stubbedFetchEgress() });
            engine.registerFlow('http_flow', httpFlow('http', { url: 'https://api.test/items', method: 'POST', body: { n: 1 } }));

            const result = await engine.execute('http_flow');
            expect(result.success).toBe(true);
            expect(fetchMock).toHaveBeenCalledOnce();
            const [, init] = fetchMock.mock.calls[0];
            expect(init.method).toBe('POST');
            expect(JSON.parse(init.body)).toEqual({ n: 1 });
        });

        it('fails the step when url is missing', async () => {
            const engine = new AutomationEngine(createTestLogger());
            registerHttpNodes(engine, createCtx());
            // #20316 — `url` is the key the http contract requires, so a node
            // without it is refused at registration now…
            expect(() => engine.registerFlow('http_flow', httpFlow('http', { method: 'GET' }))).toThrow(/leaves out `url`/);
            // …and the executor still refuses one that reaches it past the doors.
            const stored = engine.registerFlow('http_flow', httpFlow('http', { method: 'GET', url: 'https://example.invalid/x' }));
            delete (stored.nodes.find((n) => n.id === 'http')!.config as Record<string, unknown>).url;
            const result = await engine.execute('http_flow');
            expect(result.success).toBe(false);
            expect(result.error).toContain('url');
        });

    });
});

describe('http (canonical node) — a failed call names its host and cause', () => {
    // Real fetches against real failures: the cause shape is undici's, not a mock's.
    // Only the host lookup is stubbed. `.invalid` never resolves (RFC 6761), but a
    // real lookup of it is still a DNS round-trip, and on a slow resolver that
    // outlasts the test's timeout — so the guard is the real one, handed a resolver
    // that answers ENOTFOUND for the one unknown host this suite names. An IP
    // literal never reaches the resolver; any other name is a mistake here.
    const lookups: string[] = [];
    beforeEach(() => { lookups.length = 0; });
    function stubbedLookupEgress(): EgressGuard {
        return createEgressGuard({
            policy: createEnvEgressPolicy({ allowedTargets: '127.0.0.1' }),
            resolve: async (hostname) => {
                lookups.push(hostname);
                if (hostname === 'no-such-host.invalid') {
                    throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${hostname}`), { code: 'ENOTFOUND', hostname });
                }
                throw new Error(`unexpected lookup of ${hostname}: this suite resolves no real host name`);
            },
        });
    }

    async function run(config: Record<string, unknown>, egress: EgressGuard = stubbedLookupEgress()) {
        const engine = new AutomationEngine(createTestLogger());
        registerHttpNodes(engine, createCtx(), { egress });
        engine.registerFlow('http_flow', httpFlow('http', config));
        return engine.execute('http_flow');
    }

    it('an unknown host reads the refusal a non-public target reads, naming the host and nothing of the lookup', async () => {
        const result = await run({ url: 'http://no-such-host.invalid/path' });
        expect(lookups, 'the stubbed resolver answered the lookup').toEqual(['no-such-host.invalid']);
        expect(result.success).toBe(false);
        expect(result.error).toMatch(/http: EGRESS_REFUSED: /);
        expect(result.error!.endsWith(`http: ${egressRefusalText('no-such-host.invalid')}`)).toBe(true);
        expect(result.error).not.toContain('ENOTFOUND');
    });

    it('a refused port reports the host:port and ECONNREFUSED', async () => {
        const { createServer } = await import('node:http');
        const server = createServer();
        await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
        const port = (server.address() as { port: number }).port;
        await new Promise<void>((r) => server.close(() => r()));
        const result = await run({ url: `http://127.0.0.1:${port}/x` });
        expect(result.success).toBe(false);
        expect(result.error).toContain(`127.0.0.1:${port}`);
        expect(result.error).toContain('ECONNREFUSED');
    });

    it('never names the path, query secret or userinfo of the url', async () => {
        // A query secret on a url that fails to connect.
        const q = await run({ url: 'http://no-such-host.invalid/hook/PATHSECRET?token=QUERYSECRET' });
        expect(lookups, 'the stubbed resolver answered the lookup').toEqual(['no-such-host.invalid']);
        expect(q.error).toContain('no-such-host.invalid');
        expect(q.error).not.toContain('QUERYSECRET');
        expect(q.error).not.toContain('PATHSECRET');
        // Userinfo makes undici throw a TypeError that quotes the whole url.
        const u = await run({ url: 'https://user:USERPW@no-such-host.invalid/x?token=QUERYSECRET' });
        expect(u.success).toBe(false);
        expect(u.error).toContain('no-such-host.invalid');
        expect(u.error).not.toContain('USERPW');
        expect(u.error).not.toContain('QUERYSECRET');
    });

    it('a timeout still reads "timeout after Nms"', async () => {
        const { createServer } = await import('node:http');
        const server = createServer(() => { /* never answers */ });
        await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
        const port = (server.address() as { port: number }).port;
        try {
            const result = await run({ url: `http://127.0.0.1:${port}/slow`, timeoutMs: 50 });
            expect(result.success).toBe(false);
            expect(result.error).toMatch(/http: timeout after 50ms$/);
        } finally {
            server.closeAllConnections?.();
            await new Promise<void>((r) => server.close(() => r()));
        }
    });

    it('a failure with no cause keeps its own message and the host', async () => {
        vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('boom')));
        try {
            const result = await run({ url: 'https://api.test/items' }, stubbedFetchEgress());
            expect(result.error).toMatch(/http: boom \u2014 api\.test$/);
        } finally {
            vi.unstubAllGlobals();
        }
    });
});

// Ruling 6810500711, letter D: the record save never waits on an external
// system. A durable `http` node with no messaging HTTP outbox wired used to
// fall back to the inline call on every path, so on a run after a record
// change a retry around it held the save through the whole backoff ladder.
// On the save path (the record-change trigger's after-phase, which a subflow
// or map child inherits) the fallback now sends the request once, in the
// background, and the run neither waits for it nor sees its outcome.
// [#46238] A real run's `event` is the trigger's word (`record-after-update`),
// never the hook's name; `trigger-record-change`'s `http-save-path.test.ts`
// holds the pair together over a real save.
describe('durable http with no outbox on the save path', () => {
    afterEach(() => vi.unstubAllGlobals());

    function retriedDurableFlow() {
        const flow = httpFlow('http', { url: 'https://example.test/hook', durable: true });
        return {
            ...flow,
            nodes: [
                flow.nodes[0],
                {
                    id: 'guard', type: 'try_catch' as const, label: 'Guard',
                    config: {
                        retry: { maxRetries: 3, backoffMs: 1000 },
                        try: { nodes: [flow.nodes[1]], edges: [] },
                    },
                },
                flow.nodes[2],
            ],
            edges: [
                { id: 'e1', source: 'start', target: 'guard' },
                { id: 'e2', source: 'guard', target: 'end' },
            ],
        };
    }

    function rig() {
        const logger = { ...createTestLogger(), warn: vi.fn(), error: vi.fn() };
        const ctx = { ...createCtx({ isHttpDeliveryReady: () => false }), logger };
        const engine = new AutomationEngine(createTestLogger());
        registerHttpNodes(engine, ctx, { egress: stubbedFetchEgress() });
        registerTryCatchNode(engine, ctx);
        engine.registerFlow('http_flow', retriedDurableFlow());
        return { engine, logger };
    }

    it.each([
        'record-after-create', 'record-after-insert', 'record-after-update', 'record-after-delete', 'record-after-write',
        'afterInsert', 'afterUpdate', 'afterDelete',
    ])(
        'on %s the run does not wait: one background send, no retry ladder, and a failure is logged at error',
        async (event) => {
            let fail!: (e: Error) => void;
            const fetchMock = vi.fn(() => new Promise((_resolve, reject) => { fail = reject; }));
            vi.stubGlobal('fetch', fetchMock);
            const { engine, logger } = rig();

            const result = await engine.execute('http_flow', { event, object: 'lead', record: { id: 'l1' } });
            expect(result.success, 'the run completes while the request is still in flight').toBe(true);
            expect(fetchMock).toHaveBeenCalledOnce();
            expect(logger.warn.mock.calls.map((c: unknown[]) => String(c[0])).join('\n'))
                .toContain('sent once in the background');

            fail(new Error('connect ECONNREFUSED'));
            await vi.waitFor(() => expect(logger.error).toHaveBeenCalledOnce());
            expect(String(logger.error.mock.calls[0][0])).toContain('failed and is lost');
            expect(fetchMock, 'nothing retries the background send').toHaveBeenCalledOnce();
        },
    );

    it.each<[string, Record<string, unknown>]>([
        ['before an update', { event: 'record-before-update', object: 'lead', record: { id: 'l1' } }],
        ['before a create or an update', { event: 'record-before-write', object: 'lead', record: { id: 'l1' } }],
        ['before a delete', { event: 'record-before-delete', object: 'lead', record: { id: 'l1' } }],
        ['before an update, by the hook name', { event: 'beforeUpdate', object: 'lead', record: { id: 'l1' } }],
        ['on a schedule', { event: 'schedule' }],
        ['by hand', { userId: 'u1' }],
    ])('CONTROL: a run started %s stays inline, so a retry around the node re-runs it', async (_how, context) => {
        vi.useFakeTimers();
        try {
            const fetchMock = vi.fn(async () => { throw new Error('connect ECONNREFUSED'); });
            vi.stubGlobal('fetch', fetchMock);
            const { engine } = rig();
            const run = engine.execute('http_flow', context as never);
            await vi.runAllTimersAsync();
            await run;
            expect(fetchMock, 'one attempt plus three retries').toHaveBeenCalledTimes(4);
        } finally {
            vi.useRealTimers();
        }
    });

    describe('a flow the run calls, and a run that goes on after a pause', () => {
        const UPDATED = { event: 'record-after-update', object: 'lead', record: { id: 'l1' } };

        type Step = { id: string; type: string; config?: Record<string, unknown> };
        function chain(name: string, steps: Step[]) {
            const nodes = [
                { id: 'start', type: 'start', label: 'Start' },
                ...steps.map((step) => ({ label: step.id, ...step })),
                { id: 'end', type: 'end', label: 'End' },
            ];
            return {
                name, label: name, type: 'autolaunched' as const, nodes,
                edges: nodes.slice(1).map((node, i) => ({ id: `e${i}`, source: nodes[i].id, target: node.id })),
            } as never;
        }
        const send: Step = { id: 'send', type: 'http', config: { url: 'https://example.test/hook', durable: true } };
        const call: Step = { id: 'call', type: 'subflow', config: { flowName: 'called' } };
        const each: Step = { id: 'each', type: 'map', config: { collection: ['a', 'b'], flowName: 'called' } };
        const wait: Step = { id: 'hold', type: 'wait', config: { eventType: 'signal', signalName: 'go' } };
        // Stands in for the approvals plugin's node: any type that parks its run.
        const approval: Step = { id: 'ask', type: 'approval_stand_in' };

        function pausingRig() {
            const { engine, logger } = rig();
            const ctx = createCtx();
            registerSubflowNode(engine, ctx);
            registerMapNode(engine, ctx);
            registerWaitNode(engine, ctx);
            engine.registerNodeExecutor({
                type: 'approval_stand_in',
                descriptor: defineActionDescriptor({
                    type: 'approval_stand_in', version: '1.0.0', name: 'Approval', supportsPause: true, resumeAuthority: 'any',
                }),
                async execute() { return { success: true, suspend: true }; },
            });
            return { engine, logger };
        }

        it.each([['subflow', call, 1], ['map', each, 2]] as const)(
            'a %s child of a run after a record change does not hold it',
            async (_type, step, sends) => {
                const fetchMock = vi.fn(() => new Promise(() => {}));
                vi.stubGlobal('fetch', fetchMock);
                const { engine } = pausingRig();
                engine.registerFlow('called', chain('called', [send]));
                engine.registerFlow('caller', chain('caller', [step]));
                expect(await engine.execute('caller', UPDATED)).toMatchObject({ success: true });
                expect(fetchMock).toHaveBeenCalledTimes(sends);
            },
        );

        // The save was answered when the run paused. A background send would
        // lose the outcome that such a run has always recorded.
        it.each<[string, Step[], Step[]]>([
            ['an approval', [approval, send], [send]],
            ['a wait', [wait, send], [send]],
            ['an approval in the flow it calls, which then sends', [call], [approval, send]],
            ['an approval in the flow it calls, and sends itself', [call, send], [approval]],
            ['an approval, and calls a flow that sends', [approval, call], [send]],
        ])('a run that paused for %s sends inline once it goes on, and fails with the request', async (_what, steps, called) => {
            const fetchMock = vi.fn(async () => { throw new Error('connect ECONNREFUSED'); });
            vi.stubGlobal('fetch', fetchMock);
            const { engine, logger } = pausingRig();
            engine.registerFlow('called', chain('called', called));
            engine.registerFlow('caller', chain('caller', steps));
            const paused = await engine.execute('caller', UPDATED);
            expect(paused.status).toBe('paused');
            expect(fetchMock).not.toHaveBeenCalled();

            const result = await engine.resume(paused.runId!, {});
            expect(result.success).toBe(false);
            expect(result.error).toContain('ECONNREFUSED');
            expect(fetchMock).toHaveBeenCalledOnce();
            expect(logger.error, 'the outcome is the run\'s, not a line in the log').not.toHaveBeenCalled();
        });

        it('a run after a pause that starts another tree does not mark that tree', async () => {
            const fetchMock = vi.fn(() => new Promise(() => {}));
            vi.stubGlobal('fetch', fetchMock);
            const { engine } = pausingRig();
            engine.registerFlow('called', chain('called', [send]));
            let result: unknown;
            engine.registerNodeExecutor({
                type: 'save_stand_in',
                // What a save made by this step sets off: a run of its own, on a context of its own.
                async execute(_node, _variables, context) {
                    const { $parentRunId: _parent, ...own } = context as unknown as Record<string, unknown>;
                    result = await engine.execute('called', { ...own, ...UPDATED } as never);
                    return { success: true };
                },
            });
            engine.registerFlow('caller', chain('caller', [approval, { id: 'save', type: 'save_stand_in' }]));
            const paused = await engine.execute('caller', UPDATED);
            await engine.resume(paused.runId!, {});
            expect(result).toMatchObject({ success: true });
            expect(fetchMock).toHaveBeenCalledOnce();
        });
    });
});
