
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { RESUME_OPERATOR_ADMISSION, RESUME_SUPPLIED_ADMISSION } from '@objectstack/spec/contracts';
import { HttpDispatcher } from './http-dispatcher.js';
import { ObjectKernel } from '@objectstack/core';
import { ApiErrorSchema } from '@objectstack/spec/api';
import type { ConnectorDescriptor } from '@objectstack/spec/integration';
import type { IAuthService, IAutomationService } from '@objectstack/spec/contracts';

// [#10126] Pay the first transform of these dist-resolved workspace deps at MODULE
// LOAD. Each is reached below through a dynamic `import()` inside an `it()` body or a
// hook -- both of which vitest clocks, while collection is clocked against nothing. See
// `scripts/check-test-source-alias.mjs` (the clocked-window rule) and #10115 / PR #10120,
// where the same shape cost 30 ejected merge-queue builds in one night.
import '@objectstack/metadata';
import '@objectstack/metadata-protocol';

/** What the door hands every resume: whether this caller is an operator, asked only by a timed wait. */
const OPERATOR_CHECK = { [RESUME_OPERATOR_ADMISSION]: expect.any(Function) };
/** The record check the door puts on a signal that supplies a variable or an output (`resume-record-admission.test.ts` pins what it answers). */
const RECORD_CHECK = { ...OPERATOR_CHECK, [RESUME_SUPPLIED_ADMISSION]: expect.any(Function), [Symbol.for('objectstack.core.valueSuppliedBy')]: expect.any(Array) };

/**
 * [#4127] Mock-shape guard: every key must be a method the contract DECLARES.
 *
 * Signatures stay `unknown` on purpose — `vi.fn()` does not match a contract
 * signature, and forcing it to would push these mocks straight back to `as any`,
 * which is the state this is fixing. What it catches is the failure that keeps
 * actually happening: a mock naming a method the contract does not have, so the
 * handler and its test agree with each other and with no implementation.
 * `upload(file, { request })` in #4087, `authService.handler` and
 * `automation.trigger` here — each one sat green for months behind a mock
 * written to the handler's wish rather than the declared surface.
 */
type ContractMock<T> = Partial<Record<keyof T, unknown>>;

/**
 * [#5519] The dispatch domains below (`/actions`, `/automation`) now stand on
 * the platform anonymous-deny baseline, so a route-behaviour test needs a
 * caller. These cases are about ROUTING — which service method a path reaches,
 * which status a miss returns — and were only ever anonymous incidentally
 * (`{ request: {} }` is the smallest context that compiles). Anonymity itself
 * is pinned in `domains/anonymous-gate-actions-automation.test.ts`; giving
 * these a session keeps each file testing the thing it is named after.
 *
 * [#21061] `/analytics` joined the same floor, so its routing cases take the
 * same caller; its anonymity is pinned in `domains/analytics-anonymous-deny.test.ts`.
 *
 * [#22432] `/i18n` joined it too, so its cases take the same caller; its
 * anonymity is pinned in `domains/i18n-anonymous-deny.test.ts`.
 */
const AUTHED_CALLER = () => ({ request: {}, executionContext: { userId: 'u_test', isSystem: false, positions: [], permissions: [], systemPermissions: [] } }) as any;

/**
 * [#21061] The `dispatch()` half of `AUTHED_CALLER`: `dispatch()` re-resolves
 * the caller from the request, and this fixture's kernel carries no identity
 * source, so a dispatch-path analytics case signs its caller in by stubbing
 * that one resolution seam — the move `dispatcher-validation-error.test.ts`
 * already makes. Only identity is stubbed; routing and expectations are not.
 */
const signInDispatchCaller = (d: HttpDispatcher) => {
    (d as any).timedResolveExecutionContext = async () => AUTHED_CALLER().executionContext;
};

/**
 * [#7019] The same move as `AUTHED_CALLER` above, one rung up: the dispatcher's
 * `/meta` PUT now demands the `manage_metadata` authoring capability (ADR-0066
 * D1), matching the gate #6603 put on the REST twin and the one
 * `POST /_migrate-stored` already had next door.
 *
 * The PUT cases below are about ROUTING and ERROR MAPPING — which service
 * method a path reaches, whether a 422's issues survive, whether the 501
 * fallback still means "no kernel support". They were written when a session
 * alone could write metadata, i.e. their `{ userId: 'u1' }` stub encoded
 * exactly the premise the gate destroys, so without a capability they now stop
 * at the 403 before reaching the behaviour each one is named after. Only the
 * caller changes here; every mechanism, assertion and expected value is
 * untouched. The gate itself is pinned in `domains/meta-save-capability-gate.test.ts`.
 */
const METADATA_AUTHOR = () => ({ request: {}, executionContext: { userId: 'u1', systemPermissions: ['manage_metadata'] } }) as any;

/**
 * [#7033 / #7023] The same move again for the `/packages` domain, which now
 * carries an anonymous-deny floor plus per-route capability predicates
 * (`manage_metadata` for every state-changing route, `studio.access` /
 * `setup.access` for every read). The package tests below are about ROUTING and
 * ERROR MAPPING — which protocol/metadata method a path reaches, which status a
 * miss returns — and were only ever anonymous incidentally, so without a caller
 * they would now all stop at the 401 floor before reaching the behaviour each
 * one is named after. This caller holds ALL three capabilities so a single
 * context clears both the write and the read gate; the gates themselves are
 * pinned in `domains/packages-capability-gate.test.ts`.
 */
const PKG_ADMIN = () => ({ request: {}, executionContext: { userId: 'u_pkg_admin', systemPermissions: ['manage_metadata', 'studio.access', 'setup.access'] } }) as any;

/**
 * [#10145] The same move for the `/automation` DEFINITION writes — `POST /`,
 * `PUT /:name` and `DELETE /:name` now demand `manage_metadata`, the authoring
 * capability the metadata plane these flows live on already required. The cases
 * using this caller are about ROUTING — which automation-service method a
 * path reaches and with which arguments — and were written when an ordinary
 * session could register a flow, which is precisely the premise the gate
 * destroys. Only the caller changes; the gate itself is pinned in
 * `domains/automation-write-capability-gate.test.ts`.
 *
 * [commit 266436a7f] `POST /:name/toggle` uses this caller too, since the 2026-08-23
 * ruling put enablement in the same write set. The EXECUTION routes on the
 * domain (trigger / resume) keep `AUTHED_CALLER`, deliberately — that half of
 * the line did not move.
 */
const FLOW_AUTHOR = () => ({ request: {}, executionContext: { userId: 'u_flow_author', systemPermissions: ['manage_metadata'] } }) as any;

describe('HttpDispatcher', () => {
    let kernel: ObjectKernel;
    let dispatcher: HttpDispatcher;
    let mockProtocol: any;
    let mockObjectQL: any;

    beforeEach(() => {
        // Mock Kernel
        mockProtocol = {
            saveMetaItem: vi.fn().mockResolvedValue({ success: true, message: 'Saved' }),
            getMetaItem: vi.fn().mockResolvedValue({ success: true, item: { foo: 'bar' } }),
            findData: vi.fn().mockResolvedValue({ object: 'test', records: [], total: 0 }),
            getData: vi.fn().mockResolvedValue({ object: 'test', id: '1', record: {} }),
        };

        mockObjectQL = {
            insert: vi.fn().mockResolvedValue({ id: 'new_1' }),
            find: vi.fn().mockResolvedValue([]),
            update: vi.fn().mockResolvedValue({}),
            delete: vi.fn().mockResolvedValue({}),
            getObjects: vi.fn().mockReturnValue({}),
            registry: {
                getObject: vi.fn().mockReturnValue({ name: 'test_obj' }),
                getRegisteredTypes: vi.fn().mockReturnValue([]),
                getAllPackages: vi.fn().mockReturnValue([]),
            },
        };

        kernel = {
            context: {
                getService: (name: string) => {
                    if (name === 'protocol') return mockProtocol;
                    if (name === 'objectql') return mockObjectQL;
                    return null;
                }
            }
        } as any;

        dispatcher = new HttpDispatcher(kernel);
    });

    describe('handleMetadata', () => {
        it('should handle PUT /metadata/:type/:name by calling protocol.saveMetaItem', async () => {
            const context = METADATA_AUTHOR();
            const body = { label: 'New Label' };
            const path = '/objects/my_obj';

            const result = await dispatcher.handleMetadata(path, context, 'PUT', body);

            expect(result.handled).toBe(true);
            expect(result.response?.status).toBe(200);
            expect(mockProtocol.saveMetaItem).toHaveBeenCalledWith({
                type: 'objects',
                name: 'my_obj',
                item: body,
                // [commit d806081dd] Server-stated, and asserted here rather than relaxed
                // to `objectContaining`: this door's whole claim to the face is
                // that it answers through `errorFromThrown`, which carries a
                // refusal's `issues[]` in `details` (pinned below). If the face
                // ever stops being stated, `saveMetaItem`'s 422 silently goes
                // back to restating prose the envelope already carries — an
                // exact-match assertion is what makes that visible.
                //
                // [#11095] The exact-match did its job: this value CHANGED, and
                // it changed HERE first, deliberately, rather than quietly
                // starting to pass somewhere. `'meta-envelope'` asserted "I am
                // one of the doors that carry `issues[]` structurally", which is
                // still true of this one — but the same field also answers the
                // 409's question, "which remedy exists on this door", and there
                // the answer diverged: both REST `PUT`s read `?force` off a
                // query string (the compound-name twin as of this card), while
                // this branch is reached with a path, a method and a body and
                // has no query string at all. So it names itself. The 422
                // behaviour is unmoved — `specValidationFindings` lists the two
                // faces on ONE `case` — and what moved is the destructive 409's
                // remedy clause, pinned in
                // `domains/meta-save-destructive-remedy.test.ts`.
                writeFace: 'meta-dispatch',
                // [#23086] The admitted caller's user id, as `RestServer`'s
                // twin records it; rows are pinned in
                // `domains/meta-save-actor.test.ts`.
                actor: 'u1',
                // [#32656] The caller's language ladder, off the admitted
                // context (which names no locale here); pinned end to end in
                // `domains/meta-save-user-text-locale.test.ts`.
                userTextLocales: [],
            });
            expect(result.response?.body).toEqual({
                success: true,
                data: { success: true, message: 'Saved' },
                meta: undefined
            });
        });

        it('[#12195] should NOT handle a compound name — the 3+ segment fold is retired', async () => {
            const context = METADATA_AUTHOR();
            const body = { density: 'compact' };
            // `/metadata/lead/views/all_leads` used to resolve as type='lead',
            // name='views/all_leads' — the dispatcher's own compound arity,
            // folding every trailing segment into one slash-bearing key.
            //
            // Commit 7986d973f retired compound metadata item names (maintainer ruling
            // 2026-08-25); commit 311433f6b refuses every slash-bearing name at the
            // publish door, so the fold could only address names that can no
            // longer be created; commit 7986d973f removes it. The domain now DECLINES,
            // and nothing is written.
            const path = '/lead/views/all_leads';

            const result = await dispatcher.handleMetadata(path, context, 'PUT', body);

            // A LOCATED refusal: ADR-0112 code AND status, never a bare 404.
            expect(result.handled).toBe(true);
            expect(result.response?.status).toBe(404);
            expect(result.response?.body?.error?.code).toBe('ROUTE_NOT_FOUND');
            expect(mockProtocol.saveMetaItem).not.toHaveBeenCalled();
        });

        it('[#12195] still handles the ENCODED spelling as ONE two-segment name', async () => {
            const context = METADATA_AUTHOR();
            const body = { density: 'compact' };
            // The replacement spelling. This dispatcher splits the RAW path and
            // nothing decodes for it, so `%2F` keeps the path at two segments
            // and `decodeMetaNameSegment` restores the stored key — which is
            // what keeps a pre-grammar residue row addressable here, per
            // commit 311433f6b: any stored junk name stays listable and clearable.
            const result = await dispatcher.handleMetadata('/lead/views%2Fall_leads', context, 'PUT', body);

            expect(result.handled).toBe(true);
            expect(mockProtocol.saveMetaItem).toHaveBeenCalledWith(
                expect.objectContaining({ type: 'lead', name: 'views/all_leads' }),
            );
        });

        it('should fallback to MetadataService when protocol is missing saveMetaItem', async () => {
             // Mock protocol without saveMetaItem, but MetadataService with saveItem
            const mockMetaSvc = {
                saveItem: vi.fn().mockResolvedValue({ success: true, fromMetaSvc: true }),
            };
            (kernel as any).context.getService = (name: string) => {
                if (name === 'protocol') return {};
                if (name === 'metadata') return mockMetaSvc;
                if (name === 'objectql') return mockObjectQL;
                return null;
            };

            const context = METADATA_AUTHOR();
            const body = { label: 'Fallback' };
            const path = '/objects/my_obj';

            const result = await dispatcher.handleMetadata(path, context, 'PUT', body);

            expect(result.handled).toBe(true);
            expect(mockMetaSvc.saveItem).toHaveBeenCalledWith('objects', 'my_obj', body);
            expect(result.response?.body?.data).toEqual({ success: true, fromMetaSvc: true });
        });

        it('should return error if save fails', async () => {
            mockProtocol.saveMetaItem.mockRejectedValue(new Error('Save failed'));

            const context = METADATA_AUTHOR();
            const body = {};
            const path = '/objects/bad_obj';

            const result = await dispatcher.handleMetadata(path, context, 'PUT', body);

            expect(result.handled).toBe(true);
            expect(result.response?.status).toBe(400);
            expect(result.response?.body?.error?.message).toBe('Save failed');
        });

        it('preserves the 422 status + structured spec-validation issues on save', async () => {
            // protocol.saveMetaItem throws a spec-validation error carrying the
            // field-anchored issues; the dispatcher must pass them through (not
            // flatten to a single 400 message) so the Studio can point at fields.
            const err: any = new Error('[invalid_metadata] object/bad failed spec validation: fields.amount.type: Required');
            err.code = 'INVALID_METADATA';
            err.status = 422;
            err.issues = [
                { path: 'fields.amount.type', message: 'Required', code: 'invalid_type' },
                { path: 'label', message: 'Required', code: 'invalid_type' },
            ];
            mockProtocol.saveMetaItem.mockRejectedValue(err);

            const result = await dispatcher.handleMetadata('/objects/bad', METADATA_AUTHOR(), 'PUT', {});

            expect(result.handled).toBe(true);
            expect(result.response?.status).toBe(422); // NOT the old hardcoded 400
            const error = result.response?.body?.error;
            // [#3842] The spec-validation code is the `error.code`; the
            // field-anchored issues stay in `details`, which is what they are.
            expect(error?.code).toBe('INVALID_METADATA');
            expect(error?.details?.issues).toEqual(err.issues);
            expect(error?.details?.issues[0].path).toBe('fields.amount.type');
        });

        // [#42291] Route D: the protocol's served by-name read answers first on
        // every kernel; the registry is asked only on a protocol miss or on a
        // host whose protocol has no `getMetaItem`.
        it('should handle READ operations via the protocol served read, not the registry', async () => {
             mockObjectQL.registry.getObject.mockReturnValue({ name: 'my_obj', fields: {} });

             const context = { request: {}, executionContext: { userId: 'u1' } };
             const result = await dispatcher.handleMetadata('/objects/my_obj', context, 'GET');

             expect(result.handled).toBe(true);
             expect(mockProtocol.getMetaItem).toHaveBeenCalledWith(
                 expect.objectContaining({ type: 'object', name: 'my_obj' }),
             );
             expect(mockObjectQL.registry.getObject).not.toHaveBeenCalled();
        });

        it('should read the ObjectQL registry when the protocol has no getMetaItem', async () => {
             (kernel as any).context.getService = vi.fn().mockImplementation((name: string) => {
                 if (name === 'protocol') return { saveMetaItem: vi.fn() };
                 if (name === 'objectql') return mockObjectQL;
                 return null;
             });
             mockObjectQL.registry.getObject.mockReturnValue({ name: 'my_obj', fields: {} });

             const context = { request: {}, executionContext: { userId: 'u1' } };
             const result = await dispatcher.handleMetadata('/objects/my_obj', context, 'GET');

             expect(result.handled).toBe(true);
             expect(mockObjectQL.registry.getObject).toHaveBeenCalledWith('my_obj');
        });
    });

    describe('handleAutomation', () => {
        let mockAutomationService: any;

        beforeEach(() => {
            // [#4127] Everything the CONTRACT declares, checked against it.
            const contractMethods = {
                listFlows: vi.fn().mockResolvedValue(['flow_a', 'flow_b']),
                getFlow: vi.fn().mockResolvedValue({ name: 'flow_a', label: 'Flow A' }),
                registerFlow: vi.fn(),
                unregisterFlow: vi.fn(),
                execute: vi.fn().mockResolvedValue({ success: true, output: {} }),
                toggleFlow: vi.fn().mockResolvedValue(undefined),
                listRuns: vi.fn().mockResolvedValue([{ id: 'run_1', status: 'completed' }]),
                // [#19543] The run-list door calls the PAGE member; `listRuns`
                // stays declared here because the CONTRACT still declares it,
                // and this mock's subject is contract completeness (#4127).
                listRunsPage: vi.fn().mockResolvedValue({
                    runs: [{ id: 'run_1', status: 'completed' }],
                    hasMore: false,
                }),
                getRun: vi.fn().mockResolvedValue({ id: 'run_1', status: 'completed' }),
                resume: vi.fn().mockResolvedValue({ success: true, output: {}, durationMs: 7 }),
                // ASYNC per IAutomationService (#4515) — `Promise<ScreenSpec | null>`.
                // It has to be: a screen re-fetch answers for any genuinely
                // suspended run, which after a restart means reading the
                // durable suspended-run store, not just the hot cache.
                getSuspendedScreen: vi.fn().mockResolvedValue({ nodeId: 'collect', fields: [] }),
                getActionDescriptors: vi.fn().mockReturnValue([
                    { type: 'decision', name: 'Decision', category: 'logic', paradigms: ['flow'], source: 'builtin' },
                    // The canonical callout: `http_request` is a reserved retired name
                    // since 18 (#23543 F5-http), so no registry can list it.
                    { type: 'http', name: 'HTTP', category: 'io', paradigms: ['flow', 'approval'], source: 'builtin' },
                    { type: 'send_sms', name: 'Send SMS', category: 'io', paradigms: ['flow'], source: 'plugin' },
                ]),
                // [#4127] Typed as `ConnectorDescriptor[]` now that the contract
                // declares `getConnectorDescriptors`, so this fixture cannot
                // drift from the shape the route serves. The previous untyped
                // literal was already missing `origin` and `state` — both
                // REQUIRED, and both the fields a designer reads to tell a
                // declarative instance from a plugin one, or a degraded
                // connector from a live one (#3017).
                getConnectorDescriptors: vi.fn().mockReturnValue([
                    { name: 'rest', label: 'REST', type: 'api', origin: 'plugin', state: 'ready', actions: [{ key: 'request', label: 'Request' }] },
                    { name: 'slack', label: 'Slack', type: 'api', origin: 'plugin', state: 'ready', actions: [{ key: 'chat.postMessage', label: 'Post Message' }] },
                    { name: 'pg', label: 'Postgres', type: 'database', origin: 'declarative', state: 'degraded', degradedReason: 'upstream unreachable', actions: [] },
                ] satisfies ConnectorDescriptor[]),
                getFlowRuntimeStates: vi.fn().mockReturnValue([
                    { name: 'flow_a', enabled: true, bound: true },
                    { name: 'flow_b', enabled: false, bound: false },
                ]),
            } satisfies ContractMock<IAutomationService>;

            mockAutomationService = {
                ...contractMethods,
                // NEGATIVE CONTROL (#4143) — deliberately NOT on the contract.
                // Nothing in the repo implements `trigger` on the automation
                // slot; it exists here only so the legacy-route test below can
                // assert it is never called. Kept outside the checked literal
                // so it reads as the exception it is, instead of quietly
                // re-opening the hole the check above closes.
                trigger: vi.fn().mockResolvedValue({ success: true }),
            };

            // Set up kernel services to include automation
            (kernel as any).services = new Map([
                ['automation', mockAutomationService],
            ]);
        });

        // [#19543, door ④] The flow list is RETIRED — flows are listed through
        // `GET /meta/flow`. The domain keeps no `GET /` branch, so it answers
        // `handled: false` (the transport's own unmatched answer follows —
        // pinned on a real socket in
        // `dispatcher-plugin.anonymous-gate.integration.test.ts`), and the
        // engine's name enumeration is never reached from HTTP even though the
        // contract still declares it.
        it('GET / is retired — unhandled, and listFlows is never called', async () => {
            const result = await dispatcher.handleAutomation('', 'GET', {}, AUTHED_CALLER());
            expect(result.handled).toBe(false);
            expect(result.response).toBeUndefined();
            expect(mockAutomationService.listFlows).not.toHaveBeenCalled();
            // [#38174] …and POST at the same path (the create door) is retired
            // too: unhandled, and nothing is registered.
            const created = await dispatcher.handleAutomation('', 'POST', { name: 'flow_a' }, FLOW_AUTHOR());
            expect(created.handled).toBe(false);
            expect(mockAutomationService.registerFlow).not.toHaveBeenCalled();
        });

        it('should return per-flow runtime enable/bound state via GET /_status', async () => {
            const result = await dispatcher.handleAutomation('_status', 'GET', {}, AUTHED_CALLER());
            expect(result.handled).toBe(true);
            expect(result.response?.body?.data?.flows).toEqual([
                { name: 'flow_a', enabled: true, bound: true },
                { name: 'flow_b', enabled: false, bound: false },
            ]);
            // `_status` must NOT be treated as a flow name (getFlow catch-all).
            expect(mockAutomationService.getFlow).not.toHaveBeenCalledWith('_status');
        });

        it('should get a flow via GET /:name', async () => {
            const result = await dispatcher.handleAutomation('flow_a', 'GET', {}, AUTHED_CALLER());
            expect(result.handled).toBe(true);
            expect(result.response?.body?.data?.name).toBe('flow_a');
        });

        it('should return 404 for non-existent flow via GET /:name', async () => {
            mockAutomationService.getFlow.mockResolvedValue(null);
            const result = await dispatcher.handleAutomation('missing', 'GET', {}, AUTHED_CALLER());
            expect(result.handled).toBe(true);
            expect(result.response?.status).toBe(404);
        });

        // [#38174] The create door is retired: a new flow is created by
        // `PUT /meta/flow/:name?package=` (ADR-0070 D1), so `POST /` is unhandled.
        it('does not create a flow via POST / — the create door is retired', async () => {
            const body = { name: 'new_flow', label: 'New Flow' };
            const result = await dispatcher.handleAutomation('', 'POST', body, FLOW_AUTHOR());
            expect(result.handled).toBe(false);
            expect(result.response).toBeUndefined();
            expect(mockAutomationService.registerFlow).not.toHaveBeenCalled();
        });

        it('should update a flow via PUT /:name', async () => {
            const body = { definition: { label: 'Updated' } };
            const result = await dispatcher.handleAutomation('flow_a', 'PUT', body, FLOW_AUTHOR());
            expect(result.handled).toBe(true);
            expect(mockAutomationService.registerFlow).toHaveBeenCalledWith('flow_a', { label: 'Updated' });
        });

        it('should delete a flow via DELETE /:name', async () => {
            const result = await dispatcher.handleAutomation('flow_a', 'DELETE', {}, FLOW_AUTHOR());
            expect(result.handled).toBe(true);
            expect(mockAutomationService.unregisterFlow).toHaveBeenCalledWith('flow_a');
            expect(result.response?.body?.data?.deleted).toBe(true);
        });

        it('should trigger a flow via POST /:name/trigger', async () => {
            const result = await dispatcher.handleAutomation('flow_a/trigger', 'POST', { key: 'val' }, AUTHED_CALLER());
            expect(result.handled).toBe(true);
            expect(mockAutomationService.execute).toHaveBeenCalledWith('flow_a', expect.objectContaining({
                params: expect.objectContaining({ key: 'val' }),
                event: 'manual',
            }));
        });

        it('should toggle a flow via POST /:name/toggle', async () => {
            // [commit 266436a7f] `FLOW_AUTHOR`, not `AUTHED_CALLER`: toggle joined the
            // `manage_metadata` write set by ruling. This case is about ROUTING
            // — which service method the path reaches, with which arguments —
            // so only the caller changes.
            const result = await dispatcher.handleAutomation('flow_a/toggle', 'POST', { enabled: false }, FLOW_AUTHOR());
            expect(result.handled).toBe(true);
            expect(mockAutomationService.toggleFlow).toHaveBeenCalledWith('flow_a', false, expect.anything());
        });

        it('should list runs via GET /:name/runs', async () => {
            const result = await dispatcher.handleAutomation('flow_a/runs', 'GET', {}, AUTHED_CALLER());
            expect(result.handled).toBe(true);
            expect(result.response?.body?.data?.runs).toHaveLength(1);
        });

        it('should get a run via GET /:name/runs/:runId', async () => {
            const result = await dispatcher.handleAutomation('flow_a/runs/run_1', 'GET', {}, AUTHED_CALLER());
            expect(result.handled).toBe(true);
            expect(result.response?.body?.data?.id).toBe('run_1');
        });

        it('should return 404 for non-existent run', async () => {
            mockAutomationService.getRun.mockResolvedValue(null);
            const result = await dispatcher.handleAutomation('flow_a/runs/missing', 'GET', {}, AUTHED_CALLER());
            expect(result.handled).toBe(true);
            expect(result.response?.status).toBe(404);
        });

        // ── screen-flow runtime (ADR-0019 durable pause, #3528) ──────────
        it('should resume a paused run via POST /:name/runs/:runId/resume', async () => {
            const result = await dispatcher.handleAutomation(
                'flow_a/runs/run_1/resume', 'POST', { inputs: { new_assignee: 'ada' } }, AUTHED_CALLER(),
            );
            expect(result.handled).toBe(true);
            expect(mockAutomationService.resume).toHaveBeenCalledWith('run_1', {
                variables: { new_assignee: 'ada' },
                ...RECORD_CHECK,
            });
            expect(result.response?.body?.data?.success).toBe(true);
        });

        it('should accept `variables` as an alias for `inputs` on resume', async () => {
            await dispatcher.handleAutomation(
                'flow_a/runs/run_1/resume', 'POST', { variables: { note: 'hi' } }, AUTHED_CALLER(),
            );
            expect(mockAutomationService.resume).toHaveBeenCalledWith('run_1', {
                variables: { note: 'hi' },
                ...RECORD_CHECK,
            });
        });

        it('should forward approval-style output + branchLabel on resume', async () => {
            await dispatcher.handleAutomation(
                'flow_a/runs/run_1/resume', 'POST',
                { output: { comment: 'ok' }, branchLabel: 'approve' }, AUTHED_CALLER(),
            );
            expect(mockAutomationService.resume).toHaveBeenCalledWith('run_1', {
                output: { comment: 'ok' },
                branchLabel: 'approve',
                ...RECORD_CHECK,
            });
        });

        it('should resume with an empty signal when the body carries no input', async () => {
            await dispatcher.handleAutomation('flow_a/runs/run_1/resume', 'POST', undefined, AUTHED_CALLER());
            expect(mockAutomationService.resume).toHaveBeenCalledWith('run_1', OPERATOR_CHECK);
        });

        it('should surface the next screen when a resumed run pauses again', async () => {
            mockAutomationService.resume.mockResolvedValue({
                success: true, status: 'paused', runId: 'run_1',
                screen: { nodeId: 'step2', title: 'Confirm', fields: [] },
            });
            const result = await dispatcher.handleAutomation(
                'flow_a/runs/run_1/resume', 'POST', { inputs: {} }, AUTHED_CALLER(),
            );
            expect(result.response?.body?.data?.status).toBe('paused');
            expect(result.response?.body?.data?.screen?.nodeId).toBe('step2');
        });

        // #3801: a run parked on a service-gated node (an `approval` pause,
        // resumable only through ApprovalService) comes back `forbidden` from
        // the engine. That is an AUTHORIZATION answer and must read as one —
        // a 200 carrying `success: false` reads as "your resume ran and the
        // flow failed", which is the opposite of what happened.
        it('should answer 403 when the engine refuses the resume as service-gated', async () => {
            mockAutomationService.resume.mockResolvedValue({
                success: false, code: 'PERMISSION_DENIED',
                error: "Run 'run_1' is paused at an 'approval' node, which only its owning service may resume",
            });
            const result = await dispatcher.handleAutomation(
                'flow_a/runs/run_1/resume', 'POST', { branchLabel: 'approve' }, AUTHED_CALLER(),
            );
            expect(result.handled).toBe(true);
            expect(result.response?.status).toBe(403);
            expect(result.response?.body?.error?.message ?? result.response?.body?.message)
                .toMatch(/only its owning service may resume/);
        });

        // A run that resumed and then FAILED is not an authorization answer —
        // and since #8684 it is not a 200 either.
        //
        // This assertion used to demand the ordinary success envelope
        // (`body.data.success === false`), which is exactly the double envelope
        // #3962 ruled out for `/actions`: a caller that branches on the HTTP
        // status alone read a failed run as a successful one. #8684 inherits that
        // ruling for this route and IS the documented decision that flipped this
        // pin — the same way #3962's own checklist flipped
        // `actions-validation-envelope.test.ts`. The 403 half of the name is
        // unchanged and still the point: a failed run is not an authorization
        // answer.
        it('should not 403 an ordinary failed resume — it answers 400 FLOW_FAILED', async () => {
            mockAutomationService.resume.mockResolvedValue({ success: false, error: 'node blew up' });
            const result = await dispatcher.handleAutomation(
                'flow_a/runs/run_1/resume', 'POST', { inputs: {} }, AUTHED_CALLER(),
            );
            expect(result.response?.status).not.toBe(403);
            expect(result.response?.status).toBe(400);
            expect(result.response?.body?.error?.code).toBe('FLOW_FAILED');
            expect(result.response?.body?.error?.message).toBe('node blew up');
            // The double envelope is gone, not merely re-labelled: there is no
            // inner `data` for a status-blind caller to misread.
            expect(result.response?.body?.data).toBeUndefined();
            expect(result.response?.body?.success).toBe(false);
        });

        // [#8684] The WIRE SHAPE of that 400, pinned field by field rather than
        // by status alone — this is the single point where the consumer contract
        // can be silently lost. objectui reads the flow author's own failure text
        // from `error.details.errorMessage` and from nowhere else (module header
        // of `packages/app-shell/src/utils/flowResponse.ts`, PR #4899): the
        // ADR-0112 envelope has no `data`, so a producer that builds its message
        // out of `result.error` alone drops the author's words while every status
        // assertion stays green. The live `/actions` producer used to do exactly
        // that; since #9585 it ships both fields through its typed refusal
        // carrier (`action-execution.ts`), pinned door-against-door in
        // `actions-flow-dispatch-status.test.ts`.
        it('should carry the flow-authored errorMessage and the run summary in the 400 details', async () => {
            mockAutomationService.resume.mockResolvedValue({
                success: false,
                error: "Node 'create_opportunity' failed: Amount must be greater than zero",
                errorMessage: 'We could not create the opportunity — check the amount and try again.',
                durationMs: 45,
                summary: { selected: 0, acted: 0, skipped: 0, unmeasured: 0, nodes: [
                    { nodeId: 'create_opportunity', nodeType: 'create_record', status: 'failure', runs: 1, failures: 1 },
                ] },
            });
            const result = await dispatcher.handleAutomation(
                'flow_a/runs/run_1/resume', 'POST', { inputs: { amount: 0 } }, AUTHED_CALLER(),
            );
            expect(result.response?.status).toBe(400);
            expect(result.response?.body?.error?.code).toBe('FLOW_FAILED');
            // The raw node error stays the human-readable message …
            expect(result.response?.body?.error?.message)
                .toMatch(/Node 'create_opportunity' failed/);
            // … and the author's message is NOT folded into it, nor dropped.
            expect(result.response?.body?.error?.details?.errorMessage)
                .toBe('We could not create the opportunity — check the amount and try again.');
            // Which node failed survives the envelope change.
            expect(result.response?.body?.error?.details?.summary?.nodes?.[0]?.status).toBe('failure');
            // `code` is promoted out of `details` into the declared field, never
            // duplicated in both (`error-envelope.ts`).
            expect(result.response?.body?.error?.details?.code).toBeUndefined();
        });

        // [#8684] The other half of the producer-first split: an exit where
        // nothing ran because the suspension is STALE — the flow was
        // deregistered, or the node was edited away under a live pause. The
        // engine now reports both under `RUN_NOT_FOUND`, so they answer 404
        // (terminal, unresumable) instead of being mislabelled a business
        // rejection. The route reads the engine's classification; it does not
        // infer one from the shape of the result.
        it('should answer 404 when the suspension is stale rather than the run having failed', async () => {
            mockAutomationService.resume.mockResolvedValue({
                success: false, code: 'RUN_NOT_FOUND',
                error: "Suspended node 'collect' no longer exists in flow 'flow_a'",
            });
            const result = await dispatcher.handleAutomation(
                'flow_a/runs/run_1/resume', 'POST', { inputs: {} }, AUTHED_CALLER(),
            );
            expect(result.response?.status).toBe(404);
            expect(result.response?.body?.error?.message).toMatch(/no longer exists in flow/);
            // [#21724] The engine's own code, not the 404's generic
            // `RESOURCE_NOT_FOUND` the builder derives when a row hands it none.
            expect(result.response?.body?.error?.code).toBe('RUN_NOT_FOUND');
        });

        // [#8684] `INVALID_SIGNAL` / `INVALID_SCREEN_INPUT` are refusals the
        // engine makes BEFORE consuming the suspension, so the pause is still
        // live and the caller can correct the submission and retry. They must
        // keep their own codes: the console treats only `FLOW_FAILED` as terminal
        // (PR #4899), so folding a retryable refusal into it would close the
        // wizard on a submission the user could have fixed.
        //
        // [#21724] This pin used to assert only what the code was NOT
        // (`FLOW_FAILED`), and the wire carried the status-derived
        // `VALIDATION_ERROR` the whole time. It names the code now.
        it('should answer INVALID_SCREEN_INPUT as its own code', async () => {
            mockAutomationService.resume.mockResolvedValue({
                success: false, code: 'INVALID_SCREEN_INPUT',
                error: "Invalid screen input: Unknown screen field \"nickname\" — declared fields: 'full_name'",
            });
            const result = await dispatcher.handleAutomation(
                'flow_a/runs/run_1/resume', 'POST', { inputs: { nickname: 'ada' } }, AUTHED_CALLER(),
            );
            expect(result.response?.status).toBe(400);
            expect(result.response?.body?.error?.code).toBe('INVALID_SCREEN_INPUT');
            expect(result.response?.body?.error?.message).toMatch(/Unknown screen field/);
        });

        // #3853 follow-up: the reserved-name rule lives in the ENGINE, at the one
        // place a signal reaches the variable map — the route only maps its
        // verdict onto a status. (Guarding one body field at a time here is what
        // let `output` reopen the hole `inputs` had just closed.)
        it('should answer 400 when the engine rejects the signal as engine-internal', async () => {
            mockAutomationService.resume.mockResolvedValue({
                success: false, code: 'INVALID_SIGNAL',
                error: "Resume signal may not set engine-internal variables (signoffs.$mapItemDone) — " +
                    "names starting with '$' (or containing '.$') are reserved by the flow engine",
            });
            const result = await dispatcher.handleAutomation(
                'flow_a/runs/run_1/resume', 'POST',
                { output: { $mapItemDone: true } }, AUTHED_CALLER(),
            );
            expect(result.response?.status).toBe(400);
            // [#21724] Its own code, so a caller can tell it from
            // `INVALID_SCREEN_INPUT`; both used to answer `VALIDATION_ERROR`.
            expect(result.response?.body?.error?.code).toBe('INVALID_SIGNAL');
            expect(result.response?.body?.error?.message).toMatch(/reserved by the flow engine/);
        });

        // Both body fields reach the engine verbatim — it, not the route, decides.
        it('should forward `output` and `inputs` unfiltered for the engine to judge', async () => {
            await dispatcher.handleAutomation(
                'flow_a/runs/run_1/resume', 'POST',
                { inputs: { new_assignee: 'ada', 'collect.note': 'hi', price$: 3 }, output: { decision: 'ok' } },
                AUTHED_CALLER(),
            );
            expect(mockAutomationService.resume).toHaveBeenCalledWith('run_1', {
                variables: { new_assignee: 'ada', 'collect.note': 'hi', price$: 3 },
                output: { decision: 'ok' },
                ...RECORD_CHECK,
            });
        });

        it('should return 501 when the automation service cannot resume', async () => {
            delete mockAutomationService.resume;
            const result = await dispatcher.handleAutomation(
                'flow_a/runs/run_1/resume', 'POST', { inputs: {} }, AUTHED_CALLER(),
            );
            expect(result.handled).toBe(true);
            expect(result.response?.status).toBe(501);
        });

        it('should get the pending screen via GET /:name/runs/:runId/screen', async () => {
            const result = await dispatcher.handleAutomation('flow_a/runs/run_1/screen', 'GET', {}, AUTHED_CALLER());
            expect(result.handled).toBe(true);
            expect(mockAutomationService.getSuspendedScreen).toHaveBeenCalledWith('run_1');
            expect(result.response?.body?.data?.screen?.nodeId).toBe('collect');
            // `screen` must NOT be swallowed by the getRun route below it.
            //
            // [#7968] Asserted on the ANSWER, not on `getRun` being unused: the
            // screen route now reads the run to resolve its trigger identity
            // for the read gate, so "getRun was never called" stopped being a
            // proxy for "the path did not fall through". What the routing claim
            // actually says is that the caller got the SCREEN envelope
            // (`{ runId, screen }`) and not the `ExecutionLogEntry` the
            // `/:name/runs/:runId` branch serves verbatim — which the mock
            // makes distinguishable: that entry is `{ id: 'run_1', status:
            // 'completed' }`, carrying neither key below.
            expect(result.response?.body?.data?.runId).toBe('run_1');
            expect(result.response?.body?.data?.id).toBeUndefined();
            expect(result.response?.body?.data?.status).toBeUndefined();
        });

        it('should return 404 when the run is not awaiting a screen', async () => {
            mockAutomationService.getSuspendedScreen.mockResolvedValue(null);
            const result = await dispatcher.handleAutomation('flow_a/runs/run_1/screen', 'GET', {}, AUTHED_CALLER());
            expect(result.handled).toBe(true);
            expect(result.response?.status).toBe(404);
        });

        /**
         * [#4127] This used to assert `trigger('flow_a', { data: 1 }, { request })`
         * — a method the mock invented. Nothing in the repo implements `trigger`
         * on the automation slot and `IAutomationService` never declared it, so
         * the branch it pinned was dead on every deployment while the "fallback"
         * to `execute` was the actual route. Same test shape that let #4087 sit
         * green on a `/storage` handler calling `upload` with the wrong
         * arguments: mock what the handler wants, and the handler always agrees.
         *
         * The route goes through the CONTRACT method now, with the body
         * translated into an AutomationContext. Identity forwarding is covered
         * in domain-handler-registry.test.ts, which can seed an
         * executionContext without dispatch() overwriting it.
         */
        it('routes the legacy POST /trigger/:name through execute, never a non-contract trigger()', async () => {
            const result = await dispatcher.handleAutomation('trigger/flow_a', 'POST', { data: 1 }, AUTHED_CALLER());
            expect(result.handled).toBe(true);
            expect(mockAutomationService.trigger).not.toHaveBeenCalled();
            expect(mockAutomationService.execute).toHaveBeenCalledTimes(1);
            const [name, ctx] = mockAutomationService.execute.mock.calls[0];
            expect(name).toBe('flow_a');
            // A flat body survives as flow params rather than being handed to
            // the engine as an AutomationContext it cannot read anything from.
            expect(ctx.params).toEqual({ data: 1 });
            expect(ctx.event).toBe('manual');
        });

        // ── GET /actions — action descriptor registry (ADR-0018) ──────────
        it('should list action descriptors via GET /actions', async () => {
            const result = await dispatcher.handleAutomation('actions', 'GET', {}, AUTHED_CALLER());
            expect(result.handled).toBe(true);
            expect(mockAutomationService.getActionDescriptors).toHaveBeenCalled();
            expect(result.response?.body?.data?.total).toBe(3);
            expect(result.response?.body?.data?.actions.map((a: any) => a.type)).toEqual(
                ['decision', 'http', 'send_sms'],
            );
        });

        it('must NOT let GET /actions be shadowed by the /:name flow lookup', async () => {
            const result = await dispatcher.handleAutomation('actions', 'GET', {}, AUTHED_CALLER());
            expect(result.handled).toBe(true);
            // The actions registry is returned, NOT a getFlow('actions') result.
            expect(mockAutomationService.getFlow).not.toHaveBeenCalled();
            expect(result.response?.body?.data?.actions).toBeDefined();
        });

        it('should filter GET /actions by ?source', async () => {
            const result = await dispatcher.handleAutomation('actions', 'GET', {}, AUTHED_CALLER(), { source: 'plugin' });
            expect(result.handled).toBe(true);
            expect(result.response?.body?.data?.total).toBe(1);
            expect(result.response?.body?.data?.actions[0].type).toBe('send_sms');
        });

        it('should filter GET /actions by ?paradigm', async () => {
            const result = await dispatcher.handleAutomation('actions', 'GET', {}, AUTHED_CALLER(), { paradigm: 'approval' });
            expect(result.handled).toBe(true);
            expect(result.response?.body?.data?.total).toBe(1);
            expect(result.response?.body?.data?.actions[0].type).toBe('http');
        });

        it('should return an empty registry when the service lacks getActionDescriptors', async () => {
            delete mockAutomationService.getActionDescriptors;
            const result = await dispatcher.handleAutomation('actions', 'GET', {}, AUTHED_CALLER());
            expect(result.handled).toBe(true);
            expect(result.response?.body?.data?.actions).toEqual([]);
            expect(result.response?.body?.data?.total).toBe(0);
        });

        // ── GET /connectors — connector descriptor registry (ADR-0022) ────
        it('should list connector descriptors via GET /connectors', async () => {
            const result = await dispatcher.handleAutomation('connectors', 'GET', {}, AUTHED_CALLER());
            expect(result.handled).toBe(true);
            expect(mockAutomationService.getConnectorDescriptors).toHaveBeenCalled();
            expect(result.response?.body?.data?.total).toBe(3);
            expect(result.response?.body?.data?.connectors.map((c: any) => c.name)).toEqual(
                ['rest', 'slack', 'pg'],
            );
        });

        it('must NOT let GET /connectors be shadowed by the /:name flow lookup', async () => {
            const result = await dispatcher.handleAutomation('connectors', 'GET', {}, AUTHED_CALLER());
            expect(result.handled).toBe(true);
            // The connector registry is returned, NOT a getFlow('connectors') result.
            expect(mockAutomationService.getFlow).not.toHaveBeenCalled();
            expect(result.response?.body?.data?.connectors).toBeDefined();
        });

        it('should filter GET /connectors by ?type', async () => {
            const result = await dispatcher.handleAutomation('connectors', 'GET', {}, AUTHED_CALLER(), { type: 'database' });
            expect(result.handled).toBe(true);
            expect(result.response?.body?.data?.total).toBe(1);
            expect(result.response?.body?.data?.connectors[0].name).toBe('pg');
        });

        // [#4127] The route serves the WHOLE descriptor. `origin` and `state`
        // are what the designer reads to distinguish a live declarative
        // instance from a plugin connector, and a dispatchable one from a
        // degraded one (ADR-0097 §4, #3017) — while the contract did not
        // declare the method, nothing pinned that they survive the hop.
        it('should preserve origin / state / degradedReason on GET /connectors', async () => {
            const result = await dispatcher.handleAutomation('connectors', 'GET', {}, AUTHED_CALLER());
            expect(result.handled).toBe(true);
            const byName = Object.fromEntries(
                result.response?.body?.data?.connectors.map((c: ConnectorDescriptor) => [c.name, c]),
            );
            expect(byName.rest).toMatchObject({ origin: 'plugin', state: 'ready' });
            expect(byName.pg).toMatchObject({
                origin: 'declarative',
                state: 'degraded',
                degradedReason: 'upstream unreachable',
            });
        });

        it('should return an empty registry when the service lacks getConnectorDescriptors', async () => {
            delete mockAutomationService.getConnectorDescriptors;
            const result = await dispatcher.handleAutomation('connectors', 'GET', {}, AUTHED_CALLER());
            expect(result.handled).toBe(true);
            expect(result.response?.body?.data?.connectors).toEqual([]);
            expect(result.response?.body?.data?.total).toBe(0);
        });
    });

    // ═══════════════════════════════════════════════════════════════
    // Async Service Resolution Tests
    // Covers: getService awaits Promise-based (async factory) services
    // ═══════════════════════════════════════════════════════════════

    describe('Async service resolution (Promise-based injection)', () => {

        describe('handleAnalytics with async service', () => {
            // [#21061] The dispatch-path cases below need a signed-in caller too.
            beforeEach(() => signInDispatchCaller(dispatcher));

            it('should resolve analytics service from Promise (async factory)', async () => {
                const mockAnalytics = {
                    query: vi.fn().mockResolvedValue({ rows: [{ id: 1 }], total: 1 }),
                    getMeta: vi.fn().mockResolvedValue({ tables: ['t1'] }),
                    generateSql: vi.fn().mockResolvedValue({ sql: 'SELECT 1' }),
                };
                // Inject as Promise (simulates async factory registration)
                (kernel as any).getService = vi.fn().mockImplementation((name: string) => {
                    if (name === 'analytics') return Promise.resolve(mockAnalytics);
                    return null;
                });

                const result = await dispatcher.handleAnalytics('query', 'POST', { cube: 't1', measures: ['count'] }, AUTHED_CALLER());
                expect(result.handled).toBe(true);
                expect(result.response?.status).toBe(200);
                expect(mockAnalytics.query).toHaveBeenCalled();
            });

            // [#2852] The execution context must reach the analytics service so
            // it scopes each object by its per-object read filter (tenant + RLS).
            // Previously it was dropped and the query ran UNSCOPED.
            it('threads the execution context into analytics.query and generateSql (RLS scoping)', async () => {
                const mockAnalytics = {
                    query: vi.fn().mockResolvedValue({ rows: [], total: 0 }),
                    generateSql: vi.fn().mockResolvedValue({ sql: 'SELECT 1', params: [] }),
                };
                (kernel as any).getService = vi.fn().mockImplementation((name: string) =>
                    name === 'analytics' ? mockAnalytics : null,
                );
                const ec = { userId: 'u1', positions: [], permissions: [], tenantId: 'org-1' };

                // [#3878] The ORIGINAL body must be forwarded (no parse-output
                // substitution): a parsed body would carry the schema's
                // `timezone: 'UTC'` default and override org-timezone resolution.
                const body = { cube: 'leads', measures: ['count'] };
                await dispatcher.handleAnalytics('query', 'POST', body, { request: {}, executionContext: ec } as any);
                expect(mockAnalytics.query).toHaveBeenCalledWith(body, ec);
                expect(mockAnalytics.query.mock.calls[0][0]).toBe(body);

                await dispatcher.handleAnalytics('sql', 'POST', body, { request: {}, executionContext: ec } as any);
                expect(mockAnalytics.generateSql).toHaveBeenCalledWith(body, ec);
            });

            it('should handle POST /analytics/sql with async service', async () => {
                const mockAnalytics = {
                    generateSql: vi.fn().mockResolvedValue({ sql: 'SELECT * FROM t' }),
                };
                (kernel as any).getService = vi.fn().mockResolvedValue(mockAnalytics);

                const result = await dispatcher.handleAnalytics('sql', 'POST', { cube: 'test', measures: ['count'] }, AUTHED_CALLER());
                expect(result.handled).toBe(true);
                expect(result.response?.status).toBe(200);
                expect(mockAnalytics.generateSql).toHaveBeenCalled();
            });

            it('should handle GET /analytics/meta with async service', async () => {
                const mockAnalytics = {
                    getMeta: vi.fn().mockResolvedValue({ tables: ['users', 'orders'] }),
                };
                (kernel as any).getService = vi.fn().mockResolvedValue(mockAnalytics);

                const result = await dispatcher.handleAnalytics('meta', 'GET', {}, AUTHED_CALLER());
                expect(result.handled).toBe(true);
                expect(result.response?.status).toBe(200);
                expect(result.response?.body?.data?.tables).toEqual(['users', 'orders']);
            });

            // [#3584] GET /analytics/meta?cube=<name> — the optional single-cube
            // filter the client's analytics.meta(cube) sends. The cube name must
            // reach AnalyticsService.getMeta(cubeName?); absent/empty stays a
            // full listing (getMeta called with undefined).
            it('threads the ?cube= filter into getMeta, full dispatch path included', async () => {
                const mockAnalytics = {
                    getMeta: vi.fn().mockResolvedValue([{ name: 'leads' }]),
                };
                (kernel as any).getService = vi.fn().mockResolvedValue(mockAnalytics);

                const viaDispatch = await dispatcher.dispatch('GET', '/analytics/meta', undefined, { cube: 'leads' }, { request: {} });
                expect(viaDispatch.handled).toBe(true);
                expect(mockAnalytics.getMeta).toHaveBeenCalledWith('leads');

                mockAnalytics.getMeta.mockClear();
                await dispatcher.handleAnalytics('meta', 'GET', undefined, AUTHED_CALLER(), { cube: '' });
                expect(mockAnalytics.getMeta).toHaveBeenCalledWith(undefined);
            });

            it('should return unhandled when analytics service is not registered', async () => {
                (kernel as any).getService = vi.fn().mockResolvedValue(null);
                (kernel as any).services = new Map();

                const result = await dispatcher.handleAnalytics('query', 'POST', {}, AUTHED_CALLER());
                expect(result.handled).toBe(false);
            });

            // [#4000] ADR-0076 D12 conclusion 3 binds consumers: only
            // `handlerReady: true` is a real capability. The dispatcher gated
            // on presence alone, so anything occupying the slot got called and
            // its fabricated rows went back as a 200 — the shape #3891 retired
            // one layer up, kept alive in dev by plugin-dev's analytics stub
            // (retired with this change). A stub slot is an empty slot.
            it('returns unhandled when the analytics slot holds a self-declared stub, without calling it', async () => {
                const stub = {
                    __serviceInfo: { status: 'stub' },
                    query: vi.fn().mockResolvedValue({ rows: [], fields: [] }),
                    getMeta: vi.fn().mockResolvedValue([]),
                    generateSql: vi.fn().mockResolvedValue({ sql: '', params: [] }),
                };
                (kernel as any).getService = vi.fn().mockResolvedValue(stub);

                for (const [sub, method] of [['query', 'POST'], ['meta', 'GET'], ['sql', 'POST']] as const) {
                    const result = await dispatcher.handleAnalytics(sub, method, { cube: 'leads', measures: ['count'] }, AUTHED_CALLER());
                    expect(result.handled, `${method} /analytics/${sub}`).toBe(false);
                }
                expect(stub.query).not.toHaveBeenCalled();
                expect(stub.getMeta).not.toHaveBeenCalled();
                expect(stub.generateSql).not.toHaveBeenCalled();
            });

            // The same gate read through the standard descriptor, and its other
            // half: `degraded` means "working, but partial" — `handlerReady`
            // defaults to true there, so it keeps serving. Only a self-confessed
            // non-handler is treated as an empty slot.
            it('honours __serviceInfo: stub 404s, degraded still serves', async () => {
                const make = (info: Record<string, unknown>) => ({
                    __serviceInfo: info,
                    query: vi.fn().mockResolvedValue({ rows: [], fields: [] }),
                });

                const stub = make({ status: 'stub', message: 'dev fake' });
                (kernel as any).getService = vi.fn().mockResolvedValue(stub);
                expect((await dispatcher.handleAnalytics('query', 'POST', { cube: 'leads', measures: ['count'] }, AUTHED_CALLER())).handled).toBe(false);
                expect(stub.query).not.toHaveBeenCalled();

                const degraded = make({ status: 'degraded' });
                (kernel as any).getService = vi.fn().mockResolvedValue(degraded);
                expect((await dispatcher.handleAnalytics('query', 'POST', { cube: 'leads', measures: ['count'] }, AUTHED_CALLER())).handled).toBe(true);
                expect(degraded.query).toHaveBeenCalled();
            });

            it('should return unhandled for unknown analytics sub-path', async () => {
                const mockAnalytics = { query: vi.fn() };
                (kernel as any).getService = vi.fn().mockResolvedValue(mockAnalytics);

                const result = await dispatcher.handleAnalytics('unknown', 'POST', {}, AUTHED_CALLER());
                expect(result.handled).toBe(false);
            });

            // [#3878] Entry validation: a malformed body raises the duck-typed
            // VALIDATION_FAILED shape BEFORE the service runs — previously it
            // reached the engine, inferred a column-less cube, and died as an
            // SQL syntax error (or had its off-contract filter silently
            // dropped). The domain throws through (same contract as service
            // errors, see 'should propagate analytics query error'); the HTTP
            // bridge maps the shape to a 400 envelope — pinned end-to-end in
            // `dispatcher-validation-error.real.test.ts`.
            describe('AnalyticsQuery body validation (#3878)', () => {
                const service = () => {
                    const mockAnalytics = {
                        query: vi.fn().mockResolvedValue({ rows: [] }),
                        generateSql: vi.fn().mockResolvedValue({ sql: 'SELECT 1', params: [] }),
                    };
                    (kernel as any).getService = vi.fn().mockResolvedValue(mockAnalytics);
                    return mockAnalytics;
                };

                // [#25767] The envelope's tombstone aged out with the ≤16.x
                // kits: `query` is a strict unknown key naming the upgrade
                // guide now, with no per-key prescription.
                it('rejects the retired {cube, query:{...}} envelope as a strict unknown key naming the upgrade guide', async () => {
                    const mockAnalytics = service();
                    await expect(dispatcher.dispatch(
                        'POST', '/analytics/query', { cube: 'x', query: { measures: ['count'] } }, {}, { request: {} },
                    )).rejects.toMatchObject({
                        name: 'ValidationError',
                        code: 'VALIDATION_FAILED',
                        message: expect.stringMatching(/Unrecognized key\(s\) on this analytics query: `query`[\s\S]*https:\/\/objectstack\.ai\/docs\/protocol-upgrade/),
                    });
                    expect(mockAnalytics.query).not.toHaveBeenCalled();
                });

                it('rejects a `filters` key, pointing at the contract field `where`', async () => {
                    const mockAnalytics = service();
                    await expect(dispatcher.dispatch(
                        'POST', '/analytics/query',
                        { cube: 'x', measures: ['count'], filters: [{ member: 'status', operator: 'equals', values: ['active'] }] },
                        {}, { request: {} },
                    )).rejects.toMatchObject({
                        code: 'VALIDATION_FAILED',
                        message: expect.stringContaining('`where`'),
                    });
                    expect(mockAnalytics.query).not.toHaveBeenCalled();
                });

                it('rejects a body with no measures, naming the missing field', async () => {
                    const mockAnalytics = service();
                    await expect(dispatcher.dispatch(
                        'POST', '/analytics/query', { cube: 'x' }, {}, { request: {} },
                    )).rejects.toMatchObject({
                        code: 'VALIDATION_FAILED',
                        fields: expect.arrayContaining([expect.objectContaining({ field: 'measures' })]),
                    });
                    expect(mockAnalytics.query).not.toHaveBeenCalled();
                });

                it('validates /analytics/sql with the same contract', async () => {
                    const mockAnalytics = service();
                    await expect(dispatcher.dispatch(
                        'POST', '/analytics/sql', { cube: 'x', query: {} }, {}, { request: {} },
                    )).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
                    expect(mockAnalytics.generateSql).not.toHaveBeenCalled();
                });

                it('a valid bare body still reaches the service untouched', async () => {
                    const mockAnalytics = service();
                    const body = { cube: 'x', measures: ['count'], where: { status: 'active' } };
                    const result: any = await dispatcher.dispatch(
                        'POST', '/analytics/query', body, {}, { request: {} },
                    );
                    expect(result.response?.status).toBe(200);
                    expect(mockAnalytics.query.mock.calls[0][0]).toBe(body);
                });
            });
        });

        // ADR-0030: the /api/v1/notifications surface, resolved from the
        // `notification` core service slot (the messaging service) and scoped to
        // the authenticated user from the execution context.
        describe('handleNotification (ADR-0030 inbox surface)', () => {
            const notifKernel = (service: any) =>
                ({ context: { getService: (name: string) => (name === 'notification' ? service : null) } } as any);
            const ctx = (userId?: string) =>
                ({ request: {}, executionContext: userId ? { userId } : undefined } as any);

            it('GET /notifications lists the inbox for the authed user (with read/limit filters)', async () => {
                const service = {
                    listInbox: vi.fn().mockResolvedValue({ notifications: [{ id: 'n1', read: false }], unreadCount: 1 }),
                };
                const d = new HttpDispatcher(notifKernel(service));
                const result = await d.handleNotification('', 'GET', undefined, { read: 'false', limit: '10' }, ctx('u1'));
                expect(result.handled).toBe(true);
                expect(result.response?.status).toBe(200);
                expect(result.response?.body?.data?.unreadCount).toBe(1);
                expect(service.listInbox).toHaveBeenCalledWith('u1', { read: false, type: undefined, limit: 10 });
            });

            it('POST /read marks the posted ids read', async () => {
                const service = {
                    listInbox: vi.fn(),
                    markRead: vi.fn().mockResolvedValue({ success: true, readCount: 2 }),
                };
                const d = new HttpDispatcher(notifKernel(service));
                const result = await d.handleNotification('/read', 'POST', { ids: ['n1', 'n2'] }, {}, ctx('u1'));
                expect(result.handled).toBe(true);
                expect(result.response?.body?.data?.readCount).toBe(2);
                expect(service.markRead).toHaveBeenCalledWith('u1', ['n1', 'n2'], {});
            });

            it('POST /read/all marks all read for the user', async () => {
                const service = {
                    listInbox: vi.fn(),
                    markAllRead: vi.fn().mockResolvedValue({ success: true, readCount: 5 }),
                };
                const d = new HttpDispatcher(notifKernel(service));
                const result = await d.handleNotification('/read/all', 'POST', undefined, {}, ctx('u1'));
                expect(result.handled).toBe(true);
                expect(result.response?.body?.data?.readCount).toBe(5);
                expect(service.markAllRead).toHaveBeenCalledWith('u1', {});
            });

            it('returns 401 for an anonymous request and never touches the service', async () => {
                const service = { listInbox: vi.fn() };
                const d = new HttpDispatcher(notifKernel(service));
                const result = await d.handleNotification('', 'GET', undefined, {}, ctx());
                expect(result.handled).toBe(true);
                expect(result.response?.status).toBe(401);
                expect(service.listInbox).not.toHaveBeenCalled();
            });

            // [#4093 follow-up] Was `handled: false` (→ the dispatcher's
            // ROUTE_NOT_FOUND 404). `/notifications` is mounted, so that 404's
            // hint — "No handler matched this request" — was false, and it
            // pointed at a discovery page that correctly omits the route.
            it('answers 501 when no notification service is registered', async () => {
                const d = new HttpDispatcher(notifKernel(null));
                const result = await d.handleNotification('', 'GET', undefined, {}, ctx('u1'));
                expect(result.handled).toBe(true);
                expect(result.response?.status).toBe(501);
                expect(result.response?.body?.error?.message ?? '').toContain('service-messaging');
            });
        });

        // ADR-0090 D5/D9: the /api/v1/security/suggested-bindings surface,
        // dispatched to the `security` service registered by plugin-security.
        describe('handleSecurity (ADR-0090 D5/D9 suggested audience bindings)', () => {
            const secKernel = (service: any) =>
                ({ context: { getService: (name: string) => (name === 'security' ? service : null) } } as any);
            const ctx = (userId?: string) =>
                ({ request: {}, executionContext: userId ? { userId } : undefined } as any);
            const makeService = () => ({
                listAudienceBindingSuggestions: vi.fn().mockResolvedValue({ suggestions: [{ id: 's1', status: 'pending' }], synced: { created: 1 } }),
                confirmAudienceBindingSuggestion: vi.fn().mockResolvedValue({ suggestion: { id: 's1', status: 'confirmed' }, bindingCreated: true }),
                dismissAudienceBindingSuggestion: vi.fn().mockResolvedValue({ suggestion: { id: 's1', status: 'dismissed' } }),
                reopenAudienceBindingSuggestion: vi.fn().mockResolvedValue({ suggestion: { id: 's1', status: 'pending' } }),
            });

            it('GET /suggested-bindings lists via the service with status/packageId filters', async () => {
                const service = makeService();
                const d = new HttpDispatcher(secKernel(service));
                const result = await d.handleSecurity('/suggested-bindings', 'GET', undefined, { status: 'pending', packageId: 'com.example.crm' }, ctx('u1'));
                expect(result.handled).toBe(true);
                expect(result.response?.status).toBe(200);
                expect(result.response?.body?.data?.suggestions).toHaveLength(1);
                expect(service.listAudienceBindingSuggestions).toHaveBeenCalledWith({ userId: 'u1' }, { status: 'pending', packageId: 'com.example.crm' });
            });

            it('POST /suggested-bindings/:id/confirm passes the caller execution context', async () => {
                const service = makeService();
                const d = new HttpDispatcher(secKernel(service));
                const result = await d.handleSecurity('/suggested-bindings/s1/confirm', 'POST', undefined, {}, ctx('u1'));
                expect(result.handled).toBe(true);
                expect(result.response?.body?.data?.bindingCreated).toBe(true);
                expect(service.confirmAudienceBindingSuggestion).toHaveBeenCalledWith({ userId: 'u1' }, 's1');
            });

            it('POST /suggested-bindings/:id/dismiss dismisses via the service', async () => {
                const service = makeService();
                const d = new HttpDispatcher(secKernel(service));
                const result = await d.handleSecurity('/suggested-bindings/s1/dismiss', 'POST', undefined, {}, ctx('u1'));
                expect(result.handled).toBe(true);
                expect(result.response?.body?.data?.suggestion?.status).toBe('dismissed');
            });

            // [#27149] Re-open: back to pending through the service, with the caller's context.
            it('POST /suggested-bindings/:id/reopen re-opens via the service with the caller execution context', async () => {
                const service = makeService();
                const d = new HttpDispatcher(secKernel(service));
                const result = await d.handleSecurity('/suggested-bindings/s1/reopen', 'POST', undefined, {}, ctx('u1'));
                expect(result.handled).toBe(true);
                expect(result.response?.status).toBe(200);
                expect(result.response?.body?.data?.suggestion?.status).toBe('pending');
                expect(service.reopenAudienceBindingSuggestion).toHaveBeenCalledWith({ userId: 'u1' }, 's1');
                expect(service.confirmAudienceBindingSuggestion).not.toHaveBeenCalled();
            });

            it('POST /suggested-bindings/:id/reopen answers 501 when the service does not implement the optional door', async () => {
                const { reopenAudienceBindingSuggestion: _absent, ...service } = makeService();
                const d = new HttpDispatcher(secKernel(service));
                const result = await d.handleSecurity('/suggested-bindings/s1/reopen', 'POST', undefined, {}, ctx('u1'));
                expect(result.handled).toBe(true);
                expect(result.response?.status).toBe(501);
                expect(service.dismissAudienceBindingSuggestion).not.toHaveBeenCalled();
            });

            it('POST /suggested-bindings/:id/reopen maps a not-dismissed refusal onto 409', async () => {
                const service = makeService();
                service.reopenAudienceBindingSuggestion = vi.fn().mockRejectedValue(
                    Object.assign(new Error("Audience-binding suggestion 's1' is pending, not dismissed"), { code: 'SUGGESTION_STATE', statusCode: 409 }),
                );
                const d = new HttpDispatcher(secKernel(service));
                const result = await d.handleSecurity('/suggested-bindings/s1/reopen', 'POST', undefined, {}, ctx('u1'));
                expect(result.response?.status).toBe(409);
                expect(result.response?.body?.error?.code).toBe('SUGGESTION_STATE');
            });

            it('maps typed service errors onto their HTTP status (403/404/409)', async () => {
                const service = makeService();
                service.confirmAudienceBindingSuggestion = vi.fn().mockRejectedValue(
                    Object.assign(new Error('[Security] Access denied: tenant admin required'), { statusCode: 403 }),
                );
                const d = new HttpDispatcher(secKernel(service));
                const result = await d.handleSecurity('/suggested-bindings/s1/confirm', 'POST', undefined, {}, ctx('u1'));
                expect(result.handled).toBe(true);
                expect(result.response?.status).toBe(403);
            });

            it('401s an anonymous request without touching the service', async () => {
                const service = makeService();
                // NOTE: no options — requireAuth defaults false, yet the admin
                // surface still denies anonymous (the gate is UNCONDITIONAL,
                // hardcoded requireAuth:true into shouldDenyAnonymous — #2567).
                const d = new HttpDispatcher(secKernel(service));
                const result = await d.handleSecurity('/suggested-bindings', 'GET', undefined, {}, ctx());
                expect(result.handled).toBe(true);
                expect(result.response?.status).toBe(401);
                // Shared anonymous-deny body shape (locks the seam migration).
                // [#3842] `ANONYMOUS_DENY_CODE` reaches `error.code` now — it was
                // parked in `details` while the status occupied the field.
                expect(result.response?.body?.error?.code).toBe('UNAUTHENTICATED');
                expect(service.listAudienceBindingSuggestions).not.toHaveBeenCalled();
            });

            it('503s when the security service is missing (plugin-security not loaded)', async () => {
                const d = new HttpDispatcher(secKernel(null));
                const result = await d.handleSecurity('/suggested-bindings', 'GET', undefined, {}, ctx('u1'));
                expect(result.handled).toBe(true);
                expect(result.response?.status).toBe(503);
            });
        });

        describe('handleAuth with async service', () => {
            // [#4127] This mocked `{ handler }` — a method `IAuthService` does
            // not declare and `AuthManager` does not have — and asserted it was
            // called, which is why the dead branch stayed green. Exactly the
            // test-side hole that kept #4087 alive: the mock was written to the
            // handler's fabricated shape instead of the declared contract. It
            // pins `handleRequest` now, and `satisfies` makes a future drift
            // back to an undeclared name a compile error rather than a passing
            // test asserting a call nothing makes.
            it('should resolve auth service from Promise and call the contract method', async () => {
                const mockAuth = {
                    handleRequest: vi.fn().mockResolvedValue({ user: { id: '1' } }),
                    verify: vi.fn().mockResolvedValue({ success: true }),
                } satisfies Pick<IAuthService, 'handleRequest' | 'verify'>;
                (kernel as any).getService = vi.fn().mockImplementation((name: string) => {
                    if (name === 'auth') return Promise.resolve(mockAuth);
                    return null;
                });

                const result = await dispatcher.handleAuth('', 'POST', {}, { request: {}, response: {} });
                expect(result.handled).toBe(true);
                expect(mockAuth.handleRequest).toHaveBeenCalled();
            });

            // [#4113] Was: "should fallback to mock auth when async auth
            // service has no handleRequest", asserting 200 + a fabricated user.
            // A wrong-shaped occupant is the sharpest case for the retired
            // mock — the slot is FILLED, so discovery advertises `routes.auth`
            // and reports auth available, while the request got a fabricated
            // session. It now takes the same 501 an empty slot takes.
            it('answers 501 when the async auth service does not implement the contract', async () => {
                (kernel as any).getService = vi.fn().mockResolvedValue({});

                const result = await dispatcher.handleAuth('/login', 'POST', { email: 'test@example.com' }, { request: {} });
                expect(result.handled).toBe(true);
                expect(result.response?.status).toBe(501);
                expect(result.response?.body?.user).toBeUndefined();
                expect(result.response?.body?.session).toBeUndefined();
            });

            // [#4113] Was: "should return unhandled …" — with the mock gone
            // every /auth path answers 501 rather than falling through, so the
            // domain gives one answer for "no auth here" instead of two that
            // differ by path.
            it('answers 501 for any auth path when no service is registered', async () => {
                (kernel as any).getService = vi.fn().mockResolvedValue(null);
                (kernel as any).services = new Map();

                const result = await dispatcher.handleAuth('/profile', 'GET', {}, { request: {} });
                expect(result.handled).toBe(true);
                expect(result.response?.status).toBe(501);
            });
        });

        // [#4113] The mock this block used to pin is GONE. It answered
        // sign-up/sign-in/get-session/sign-out with 200 + a fabricated user and
        // a 24h `mock_token_*` session for ANY email and ANY password (the
        // password was never read), from `packages/runtime` — not a dev-only
        // plugin — gated on nothing but an empty `auth` slot. ADR-0115 retired
        // this class inside plugin-dev; this was its last member and the only
        // one that shipped to production.
        describe('no auth service: 501, never a fabricated session (#4113)', () => {
            beforeEach(() => {
                (kernel as any).getService = vi.fn().mockResolvedValue(null);
                (kernel as any).services = new Map();
            });

            // Every path the mock used to answer 200 on. Parametrized so a
            // re-introduction of any single one fails with its own name.
            const FORMERLY_MOCKED = [
                ['/sign-up/email', 'POST', { email: 'test@example.com', name: 'Test' }],
                ['/register',      'POST', { email: 'test@example.com' }],
                ['/sign-in/email', 'POST', { email: 'test@example.com', password: 'anything' }],
                ['/login',         'POST', { email: 'test@example.com', password: 'anything' }],
                ['/get-session',   'GET',  {}],
                ['/sign-out',      'POST', {}],
            ] as const;

            it.each(FORMERLY_MOCKED)('%s %s answers 501 with no session', async (path, method, body) => {
                const result = await dispatcher.handleAuth(path, method, body, { request: {} });
                expect(result.handled).toBe(true);
                expect(result.response?.status).toBe(501);
                // The point of the issue: no user, no session, no token, ever.
                const serialized = JSON.stringify(result.response?.body ?? {});
                expect(serialized).not.toContain('mock_');
                expect(result.response?.body?.user).toBeUndefined();
                expect(result.response?.body?.session).toBeUndefined();
            });

            it('names the remedy rather than just refusing', async () => {
                const result = await dispatcher.handleAuth('/sign-in/email', 'POST', { email: 'a@b.c' }, { request: {} });
                expect(JSON.stringify(result.response?.body)).toContain('plugin-auth');
            });

            // The honest answer must not depend on the credentials — a 501 that
            // varied by password would be an oracle.
            it('answers identically for any credentials', async () => {
                const a = await dispatcher.handleAuth('/sign-in/email', 'POST', { email: 'real@user.com', password: 'correct' }, { request: {} });
                const b = await dispatcher.handleAuth('/sign-in/email', 'POST', { email: 'nobody@nowhere', password: '' }, { request: {} });
                expect(a.response?.status).toBe(b.response?.status);
                expect(JSON.stringify(a.response?.body)).toBe(JSON.stringify(b.response?.body));
            });

            it('still delegates to a registered auth service instead of 501ing', async () => {
                const handleRequest = vi.fn().mockResolvedValue({ ok: true });
                (kernel as any).getService = vi.fn().mockResolvedValue({ handleRequest });
                const result = await dispatcher.handleAuth('/sign-in/email', 'POST', { email: 'a@b.c' }, { request: {} });
                expect(result.handled).toBe(true);
                expect(handleRequest).toHaveBeenCalledTimes(1);
                expect(result.response?.status).toBeUndefined();
            });
        });

        /**
         * [#4087] The `/storage` bridge is retired — these tests used to pin
         * it, and they are the reason it survived: every one of them mocked a
         * `file-storage` service shaped the way the handler wanted rather than
         * the way `IStorageService` declares. `upload` was asserted only as
         * "was called" (it was called as `upload(file, { request })` against a
         * contract of `upload(key, data, options?)` — a TypeError on any real
         * implementation), and `download` was mocked to resolve
         * `{ data, mimeType }` when the contract resolves a `Buffer`. Green
         * tests, zero working requests.
         *
         * What replaces them is the absence itself: no `handleStorage` method,
         * no `/storage` domain, no dispatcher-plugin mount.
         */
        describe('storage bridge retired (#4087)', () => {
            it('exposes no handleStorage method', () => {
                expect((dispatcher as any).handleStorage).toBeUndefined();
            });

            it('does not claim /storage — dispatch falls through to ROUTE_NOT_FOUND', async () => {
                const mockStorage = { upload: vi.fn(), download: vi.fn() };
                (kernel as any).getService = vi.fn().mockImplementation((name: string) => {
                    if (name === 'storage') return Promise.resolve(mockStorage);
                    return null;
                });

                const result = await dispatcher.dispatch('POST', '/storage/upload', { name: 'a.txt' }, {}, { request: {} } as any);
                expect(result.response?.status).toBe(404);
                expect(result.response?.body?.error?.code).toBe('ROUTE_NOT_FOUND');
                // The service is registered and still never touched — the
                // dispatcher has no business calling it over HTTP.
                expect(mockStorage.upload).not.toHaveBeenCalled();
                expect(mockStorage.download).not.toHaveBeenCalled();
            });
        });

        describe('handleAutomation with async service', () => {
            // [#19543] Probed through `GET /_status` — the flow-list route this
            // case used to read is retired, and the subject is service
            // RESOLUTION, which any served route of the domain exercises.
            it('should resolve automation service from Promise (async factory)', async () => {
                const mockAuto = {
                    getFlowRuntimeStates: vi.fn().mockReturnValue([{ name: 'f1', enabled: true, bound: true }]),
                };
                (kernel as any).getService = vi.fn().mockImplementation((name: string) => {
                    if (name === 'automation') return Promise.resolve(mockAuto);
                    return null;
                });

                const result = await dispatcher.handleAutomation('_status', 'GET', {}, AUTHED_CALLER());
                expect(result.handled).toBe(true);
                expect(result.response?.body?.data?.flows).toEqual([{ name: 'f1', enabled: true, bound: true }]);
            });

            // [#4093 follow-up] Was `handled: false` → 404; now 501 with the
            // remedy, because the route is mounted and only the implementation
            // is missing.
            it('answers 501 when the automation service is not registered', async () => {
                (kernel as any).getService = vi.fn().mockResolvedValue(null);
                (kernel as any).services = new Map();

                const result = await dispatcher.handleAutomation('_status', 'GET', {}, AUTHED_CALLER());
                expect(result.handled).toBe(true);
                expect(result.response?.status).toBe(501);
                expect(result.response?.body?.error?.message ?? '').toContain('service-automation');
            });
        });

        describe('handleMetadata with async protocol service', () => {
            it('should resolve protocol service from async getService', async () => {
                const asyncProtocol = {
                    saveMetaItem: vi.fn().mockResolvedValue({ success: true }),
                };
                (kernel as any).context.getService = vi.fn().mockImplementation((name: string) => {
                    if (name === 'protocol') return Promise.resolve(asyncProtocol);
                    return null;
                });

                const result = await dispatcher.handleMetadata('/objects/my_obj', METADATA_AUTHOR(), 'PUT', { label: 'Test' });
                expect(result.handled).toBe(true);
                expect(result.response?.status).toBe(200);
                expect(asyncProtocol.saveMetaItem).toHaveBeenCalled();
            });

            it('should fallback to ObjectQL registry when async protocol returns null', async () => {
                (kernel as any).context.getService = vi.fn().mockImplementation((name: string) => {
                    if (name === 'objectql') return mockObjectQL;
                    return null;
                });
                mockObjectQL.registry.getObject.mockReturnValue({ name: 'my_obj', fields: {} });

                const result = await dispatcher.handleMetadata('/objects/my_obj', { request: {}, executionContext: { userId: 'u1' } } as any, 'GET');
                expect(result.handled).toBe(true);
                expect(mockObjectQL.registry.getObject).toHaveBeenCalledWith('my_obj');
            });
        });
    });

    // ═══════════════════════════════════════════════════════════════
    // Synchronous service resolution (backward compatibility)
    // ═══════════════════════════════════════════════════════════════

    describe('Synchronous service resolution (backward compat)', () => {
        it('should work with synchronous service from services Map', async () => {
            const syncAnalytics = {
                query: vi.fn().mockResolvedValue({ rows: [], total: 0 }),
            };
            (kernel as any).services = new Map([['analytics', syncAnalytics]]);

            const result = await dispatcher.handleAnalytics('query', 'POST', { cube: 't', measures: ['count'] }, AUTHED_CALLER());
            expect(result.handled).toBe(true);
            expect(syncAnalytics.query).toHaveBeenCalled();
        });

        it('should work with synchronous getService returning service directly', async () => {
            const syncAuto = {
                getFlowRuntimeStates: vi.fn().mockReturnValue([{ name: 'flow_x', enabled: true, bound: true }]),
            };
            (kernel as any).getService = vi.fn().mockReturnValue(syncAuto);

            const result = await dispatcher.handleAutomation('_status', 'GET', {}, AUTHED_CALLER());
            expect(result.handled).toBe(true);
            expect(result.response?.body?.data?.flows).toEqual([{ name: 'flow_x', enabled: true, bound: true }]);
        });
    });

    // ═══════════════════════════════════════════════════════════════
    // getServiceAsync preferred path
    // ═══════════════════════════════════════════════════════════════

    describe('getServiceAsync preferred path', () => {
        it('should prefer getServiceAsync over getService for analytics', async () => {
            const asyncAnalytics = {
                query: vi.fn().mockResolvedValue({ rows: [1], total: 1 }),
            };
            (kernel as any).getServiceAsync = vi.fn().mockResolvedValue(asyncAnalytics);
            (kernel as any).getService = vi.fn().mockImplementation(() => {
                throw new Error("Service 'analytics' is async - use await");
            });

            const result = await dispatcher.handleAnalytics('query', 'POST', { cube: 't', measures: ['count'] }, AUTHED_CALLER());
            expect(result.handled).toBe(true);
            expect(asyncAnalytics.query).toHaveBeenCalled();
            expect((kernel as any).getServiceAsync).toHaveBeenCalledWith('analytics');
        });

        it('should prefer getServiceAsync over getService for auth', async () => {
            // [#4127] Second copy of the same fabricated `handler` mock — this
            // one asserted the resolution PATH (getServiceAsync over
            // getService) while pinning a method no auth service has, so it
            // proved the lookup worked and nothing about the call. The path
            // assertion is the point of this test and is unchanged; the mock
            // now names the contract method the handler actually invokes.
            const asyncAuth = {
                handleRequest: vi.fn().mockResolvedValue({ user: { id: '1' } }),
            } satisfies ContractMock<IAuthService>;
            (kernel as any).getServiceAsync = vi.fn().mockResolvedValue(asyncAuth);
            (kernel as any).getService = vi.fn().mockImplementation(() => {
                throw new Error("Service 'auth' is async - use await");
            });

            const result = await dispatcher.handleAuth('', 'POST', {}, { request: {}, response: {} });
            expect(result.handled).toBe(true);
            expect(asyncAuth.handleRequest).toHaveBeenCalled();
            expect((kernel as any).getServiceAsync).toHaveBeenCalledWith('auth');
        });

        it('should prefer getServiceAsync over getService for automation', async () => {
            const asyncAuto = {
                getFlowRuntimeStates: vi.fn().mockReturnValue([{ name: 'flow_async', enabled: true, bound: true }]),
            };
            (kernel as any).getServiceAsync = vi.fn().mockResolvedValue(asyncAuto);

            const result = await dispatcher.handleAutomation('_status', 'GET', {}, AUTHED_CALLER());
            expect(result.handled).toBe(true);
            expect(result.response?.body?.data?.flows).toEqual([{ name: 'flow_async', enabled: true, bound: true }]);
            expect((kernel as any).getServiceAsync).toHaveBeenCalledWith('automation');
        });

        // The `file-storage` variant of this trio went with the `/storage`
        // bridge (#4087) — `resolveService`'s async preference is the same one
        // code path for every slot, and auth / automation above still pin it.

        it('should resolve protocol service via getServiceAsync for handleMetadata', async () => {
            const asyncProtocol = {
                saveMetaItem: vi.fn().mockResolvedValue({ success: true }),
            };
            (kernel as any).getServiceAsync = vi.fn().mockImplementation((name: string) => {
                if (name === 'protocol') return Promise.resolve(asyncProtocol);
                return Promise.resolve(null);
            });
            // Remove context.getService to ensure getServiceAsync is used
            (kernel as any).context = {};

            const result = await dispatcher.handleMetadata('/objects/my_obj', METADATA_AUTHOR(), 'PUT', { label: 'Test' });
            expect(result.handled).toBe(true);
            expect(result.response?.status).toBe(200);
            expect(asyncProtocol.saveMetaItem).toHaveBeenCalled();
            expect((kernel as any).getServiceAsync).toHaveBeenCalledWith('protocol');
        });

        it('should fall through when getServiceAsync returns null', async () => {
            (kernel as any).getServiceAsync = vi.fn().mockResolvedValue(null);
            const syncAnalytics = {
                query: vi.fn().mockResolvedValue({ rows: [], total: 0 }),
            };
            (kernel as any).services = new Map([['analytics', syncAnalytics]]);

            const result = await dispatcher.handleAnalytics('query', 'POST', { cube: 't', measures: ['count'] }, AUTHED_CALLER());
            expect(result.handled).toBe(true);
            expect(syncAnalytics.query).toHaveBeenCalled();
        });

        it('should fall through when getServiceAsync throws', async () => {
            (kernel as any).getServiceAsync = vi.fn().mockRejectedValue(new Error('not found'));
            const syncAnalytics = {
                query: vi.fn().mockResolvedValue({ rows: [], total: 0 }),
            };
            (kernel as any).services = new Map([['analytics', syncAnalytics]]);

            const result = await dispatcher.handleAnalytics('query', 'POST', { cube: 't', measures: ['count'] }, AUTHED_CALLER());
            expect(result.handled).toBe(true);
            expect(syncAnalytics.query).toHaveBeenCalled();
        });
    });

    // ═══════════════════════════════════════════════════════════════
    // handleData — expand/populate parameter flow
    // ═══════════════════════════════════════════════════════════════

    describe('handleData', () => {
        it('should pass expand and select to protocol for GET /data/:object/:id', async () => {
            mockProtocol.getData.mockResolvedValue({ object: 'order_item', id: 'oi_1', record: { id: 'oi_1' } });

            const result = await dispatcher.handleData(
                '/order_item/oi_1', 'GET', {},
                { expand: 'order,product', select: 'name,total' },
                AUTHED_CALLER()
            );

            expect(result.handled).toBe(true);
            expect(result.response?.status).toBe(200);
            expect(mockProtocol.getData).toHaveBeenCalledWith(
                { object: 'order_item', id: 'oi_1', expand: 'order,product', select: 'name,total', context: AUTHED_CALLER().executionContext }
            );
        });

        it('refuses a non-allowlisted param for GET /data/:object/:id, never dropping it (#26898)', async () => {
            mockProtocol.getData.mockResolvedValue({ object: 'task', id: 't1', record: {} });

            const result = await dispatcher.handleData(
                '/task/t1', 'GET', {},
                { expand: 'assignee', malicious: 'drop_table', filter: 'hack' },
                AUTHED_CALLER()
            );

            // The route's closed set (#7606), `RestServer`'s: the names outside
            // it are refused before the read, and the sentence names them.
            // They used to be dropped and the read served (`200`).
            expect(result.handled).toBe(true);
            expect(result.response?.status).toBe(400);
            expect(result.response?.body?.error?.code).toBe('VALIDATION_ERROR');
            expect(result.response?.body?.error?.message).toMatch(/^The query parameters "filter", "malicious" are not supported by this endpoint\./);
            expect(mockProtocol.getData).not.toHaveBeenCalled();
        });

        it('should pass full query (with expand/populate) for GET /data/:object list', async () => {
            mockProtocol.findData.mockResolvedValue({ object: 'task', records: [], total: 0 });

            const query = { populate: 'assignee,project', top: '10', skip: '0' };
            const result = await dispatcher.handleData(
                '/task', 'GET', {},
                query,
                AUTHED_CALLER()
            );

            expect(result.handled).toBe(true);
            // Wire params ride through VERBATIM (#3795): the dispatcher used to
            // carry its own top→limit / skip→offset fold next to findData's —
            // two copies of one precedence, disagreeing on three alias pairs.
            // Folding is owned by the protocol normalizer alone now.
            expect(mockProtocol.findData).toHaveBeenCalledWith(
                { object: 'task', query: { populate: 'assignee,project', top: '10', skip: '0' }, context: AUTHED_CALLER().executionContext }
            );
        });

        it('should pass expand in query for GET /data/:object list', async () => {
            mockProtocol.findData.mockResolvedValue({ object: 'order', records: [], total: 0 });

            const query = { expand: 'customer,products' };
            await dispatcher.handleData('/order', 'GET', {}, query, AUTHED_CALLER());

            expect(mockProtocol.findData).toHaveBeenCalledWith(
                { object: 'order', query: { expand: 'customer,products' }, context: AUTHED_CALLER().executionContext }
            );
        });

        it('should return error if object name is missing', async () => {
            const result = await dispatcher.handleData('/', 'GET', {}, {}, AUTHED_CALLER());
            expect(result.handled).toBe(true);
            expect(result.response?.status).toBe(400);
        });

        // ADR-0138 D2: the anonymous decision is the domain's FIRST statement,
        // so every case above signs its caller in — they are about which
        // protocol verb a face reaches and with which arguments, and were only
        // ever anonymous incidentally. The anonymous answer is pinned here, and
        // per face in `domains/domain-floor-anonymous-deny.test.ts`.
        it('refuses an anonymous caller 401 UNAUTHENTICATED before any face, the 400 included', async () => {
            for (const [path, method] of [['/order_item/oi_1', 'GET'], ['/task', 'GET'], ['/', 'GET'], ['/task/query', 'POST']] as const) {
                const result = await dispatcher.handleData(path, method, {}, {}, { request: {} });
                expect(result.handled).toBe(true);
                expect(result.response?.status).toBe(401);
                expect(result.response?.body?.error?.code).toBe('UNAUTHENTICATED');
            }
            expect(mockProtocol.getData).not.toHaveBeenCalled();
            expect(mockProtocol.findData).not.toHaveBeenCalled();
        });

        it('should handle POST /data/:object/query with body containing expand', async () => {
            mockProtocol.findData.mockResolvedValue({ object: 'task', records: [] });

            await dispatcher.handleData(
                '/task/query', 'POST',
                { filter: { status: 'active' }, populate: ['assignee'] },
                {},
                AUTHED_CALLER()
            );

            expect(mockProtocol.findData).toHaveBeenCalledWith(
                { object: 'task', query: { filter: { status: 'active' }, populate: ['assignee'] }, context: AUTHED_CALLER().executionContext }
            );
        });
    });

    // ═══════════════════════════════════════════════════════════════
    // Error handling for service method failures
    // ═══════════════════════════════════════════════════════════════

    describe('Service method error handling', () => {
        it('should propagate analytics query error', async () => {
            const badAnalytics = {
                query: vi.fn().mockRejectedValue(new Error('Query timeout')),
            };
            (kernel as any).getService = vi.fn().mockResolvedValue(badAnalytics);

            await expect(
                dispatcher.handleAnalytics('query', 'POST', { cube: 't', measures: ['count'] }, AUTHED_CALLER())
            ).rejects.toThrow('Query timeout');
        });

        // The storage-upload variant went with the `/storage` bridge (#4087);
        // service-method errors reach the same exit from every domain, and the
        // analytics case above pins it.
    });

    // ═══════════════════════════════════════════════════════════════
    // Package Publish / Revert Endpoints
    // ═══════════════════════════════════════════════════════════════

    describe('Package publish/revert endpoints', () => {
        it('should handle POST /packages/:id/publish via metadata service', async () => {
            const mockMetadata = {
                publishPackage: vi.fn().mockResolvedValue({
                    success: true,
                    packageId: 'com.acme.crm',
                    version: 2,
                    publishedAt: '2025-06-01T00:00:00Z',
                    itemsPublished: 3,
                }),
            };
            const mockRegistry = {
                getAllPackages: vi.fn().mockReturnValue([]),
                enablePackage: vi.fn(),
                disablePackage: vi.fn(),
            };
            (kernel as any).getService = vi.fn().mockImplementation((name: string) => {
                if (name === 'metadata') return Promise.resolve(mockMetadata);
                if (name === 'objectql') return Promise.resolve({ registry: mockRegistry });
                return null;
            });

            const result = await dispatcher.handlePackages('/com.acme.crm/publish', 'POST', { publishedBy: 'admin' }, {}, PKG_ADMIN());
            expect(result.handled).toBe(true);
            expect(result.response?.status).toBe(200);
            expect(mockMetadata.publishPackage).toHaveBeenCalledWith('com.acme.crm', { publishedBy: 'admin' });
        });

        it('should handle POST /packages/:id/revert via metadata service', async () => {
            const mockMetadata = {
                revertPackage: vi.fn().mockResolvedValue(undefined),
            };
            const mockRegistry = {
                getAllPackages: vi.fn().mockReturnValue([]),
                enablePackage: vi.fn(),
                disablePackage: vi.fn(),
            };
            (kernel as any).getService = vi.fn().mockImplementation((name: string) => {
                if (name === 'metadata') return Promise.resolve(mockMetadata);
                if (name === 'objectql') return Promise.resolve({ registry: mockRegistry });
                return null;
            });

            const result = await dispatcher.handlePackages('/com.acme.crm/revert', 'POST', {}, {}, PKG_ADMIN());
            expect(result.handled).toBe(true);
            expect(result.response?.status).toBe(200);
            expect(mockMetadata.revertPackage).toHaveBeenCalledWith('com.acme.crm');
        });

        // [#7559] ADR-0112 — a route that cannot serve the request answers a
        // DECLARED 4xx, not a 500. The QA run saw a flat 500 from
        // `POST /packages/:id/revert`.
        //
        // WHERE THAT 500 CAME FROM, measured rather than assumed: NOT from the
        // route. `handlePackagesRequest` wraps its whole body in one
        // `try { … } catch (e) { errorFromThrown(e, 500) }`, so the throw was
        // always classified — `errorFromThrown` reads `status`/`code` off the
        // error and falls back to 500 only when it finds neither, and
        // `MetadataManager.revertPackage` threw bare `Error`s carrying neither.
        // The whole defect is upstream, in the thrown shape; the first reading
        // of this card (add a per-route `catch`) would have changed nothing,
        // and reverse verification is what caught it — with the manager fixed
        // and the route untouched, these cases already pass.
        //
        // So this pins the CHAIN, which is the part a manager-only unit test
        // cannot see: a declared refusal survives the dispatcher as its own
        // status AND code rather than being flattened. Both are asserted —
        // status alone is green against a 404 with an empty envelope, code
        // alone against a 500 that happens to carry one.
        it.each([
            ['RESOURCE_NOT_FOUND', 404, "No metadata items found for package 'com.acme.crm'"],
            ['RESOURCE_CONFLICT', 409, "Package 'com.acme.crm' has never been published"],
        ])('POST /packages/:id/revert answers %s / %i, not 500', async (code, status, message) => {
            const refusal = new Error(message) as Error & { code?: string; status?: number };
            refusal.code = code as string;
            refusal.status = status as number;
            const mockMetadata = { revertPackage: vi.fn().mockRejectedValue(refusal) };
            const mockRegistry = {
                getAllPackages: vi.fn().mockReturnValue([]),
                enablePackage: vi.fn(),
                disablePackage: vi.fn(),
            };
            (kernel as any).getService = vi.fn().mockImplementation((name: string) => {
                if (name === 'metadata') return Promise.resolve(mockMetadata);
                if (name === 'objectql') return Promise.resolve({ registry: mockRegistry });
                return null;
            });

            const result = await dispatcher.handlePackages('/com.acme.crm/revert', 'POST', {}, {}, PKG_ADMIN());

            expect(result.handled).toBe(true);
            expect(result.response?.status).toBe(status);
            expect(result.response?.body?.error?.code).toBe(code);
        });

        it('should return 503 for publish when metadata service unavailable', async () => {
            const mockRegistry = {
                getAllPackages: vi.fn().mockReturnValue([]),
            };
            (kernel as any).getService = vi.fn().mockImplementation((name: string) => {
                if (name === 'metadata') return Promise.resolve(null);
                if (name === 'objectql') return Promise.resolve({ registry: mockRegistry });
                return null;
            });

            const result = await dispatcher.handlePackages('/crm/publish', 'POST', {}, {}, PKG_ADMIN());
            expect(result.handled).toBe(true);
            expect(result.response?.status).toBe(503);
        });

        it('PATCH /packages/:id edits the manifest via protocol.updatePackage', async () => {
            const updatePackage = vi.fn().mockResolvedValue({
                package: { manifest: { id: 'com.acme.crm', name: 'Acme CRM v2', version: '1.2.0' } },
                message: 'Updated package: com.acme.crm',
            });
            (kernel as any).getService = vi.fn().mockImplementation((name: string) => {
                if (name === 'protocol') return Promise.resolve({ updatePackage });
                if (name === 'objectql') return Promise.resolve({ registry: { getAllPackages: vi.fn().mockReturnValue([]) } });
                return null;
            });

            const result = await dispatcher.handlePackages(
                '/com.acme.crm',
                'PATCH',
                { name: '  Acme CRM v2 ', version: '1.2.0' },
                {},
                PKG_ADMIN(),
            );
            expect(result.handled).toBe(true);
            expect(result.response?.status).toBe(200);
            // name is trimmed; only sent fields are in the patch.
            expect(updatePackage).toHaveBeenCalledWith({
                packageId: 'com.acme.crm',
                patch: { name: 'Acme CRM v2', version: '1.2.0' },
            });
            expect(result.response?.body?.data?.manifest?.name).toBe('Acme CRM v2');
        });

        it('PATCH /packages/:id accepts a { manifest } wrapper too', async () => {
            const updatePackage = vi.fn().mockResolvedValue({ package: { manifest: { id: 'a.b' } } });
            (kernel as any).getService = vi.fn().mockImplementation((name: string) => {
                if (name === 'protocol') return Promise.resolve({ updatePackage });
                if (name === 'objectql') return Promise.resolve({ registry: { getAllPackages: vi.fn().mockReturnValue([]) } });
                return null;
            });

            await dispatcher.handlePackages('/a.b', 'PATCH', { manifest: { description: 'hi' } }, {}, PKG_ADMIN());
            expect(updatePackage).toHaveBeenCalledWith({ packageId: 'a.b', patch: { description: 'hi' } });
        });

        it('POST /packages creates a new package (201) after checking the id is free', async () => {
            const installPackage = vi
                .fn()
                .mockReturnValue({ manifest: { id: 'com.acme.new', name: 'New', version: '0.1.0' } });
            const mockRegistry = {
                getPackage: vi.fn().mockReturnValue(undefined),
                installPackage,
                getAllPackages: vi.fn().mockReturnValue([]),
            };
            (kernel as any).getService = vi.fn().mockImplementation((name: string) => {
                if (name === 'objectql') return Promise.resolve({ registry: mockRegistry });
                return null; // no protocol service → fall back to registry.installPackage
            });

            const result = await dispatcher.handlePackages(
                '',
                'POST',
                { manifest: { id: 'com.acme.new', name: 'New', version: '0.1.0', type: 'app' } },
                {},
                PKG_ADMIN(),
            );
            expect(result.response?.status).toBe(201);
            expect(mockRegistry.getPackage).toHaveBeenCalledWith('com.acme.new');
            expect(installPackage).toHaveBeenCalled();
        });

        it('POST /packages rejects a duplicate id with 409 instead of silently overwriting', async () => {
            const installPackage = vi.fn();
            const mockRegistry = {
                getPackage: vi.fn().mockReturnValue({ manifest: { id: 'com.acme.crm', name: 'Existing' } }),
                installPackage,
                getAllPackages: vi.fn().mockReturnValue([]),
            };
            (kernel as any).getService = vi.fn().mockImplementation((name: string) => {
                if (name === 'objectql') return Promise.resolve({ registry: mockRegistry });
                return null;
            });

            const result = await dispatcher.handlePackages(
                '',
                'POST',
                // [#19328] `type` present: without it the whole-body parse
                // answers 400, which is ordered ahead of the 409 under test.
                { manifest: { id: 'com.acme.crm', name: 'Clobber', version: '9.9.9', type: 'app' } },
                {},
                PKG_ADMIN(),
            );
            expect(result.response?.status).toBe(409);
            // The existing manifest must NOT be overwritten.
            expect(installPackage).not.toHaveBeenCalled();
        });

        it('POST /packages?overwrite=true allows intentional overwrite of an existing id', async () => {
            const installPackage = vi
                .fn()
                .mockReturnValue({ manifest: { id: 'com.acme.crm', name: 'Upgraded', version: '2.0.0' } });
            const mockRegistry = {
                getPackage: vi.fn().mockReturnValue({ manifest: { id: 'com.acme.crm' } }),
                installPackage,
                getAllPackages: vi.fn().mockReturnValue([]),
            };
            (kernel as any).getService = vi.fn().mockImplementation((name: string) => {
                if (name === 'objectql') return Promise.resolve({ registry: mockRegistry });
                return null;
            });

            const result = await dispatcher.handlePackages(
                '',
                'POST',
                { manifest: { id: 'com.acme.crm', name: 'Upgraded', version: '2.0.0', type: 'app' } },
                { overwrite: 'true' },
                PKG_ADMIN(),
            );
            expect(result.response?.status).toBe(201);
            expect(installPackage).toHaveBeenCalled();
        });

        it('POST /packages rejects a missing id with 400', async () => {
            const mockRegistry = {
                getPackage: vi.fn(),
                installPackage: vi.fn(),
                getAllPackages: vi.fn().mockReturnValue([]),
            };
            (kernel as any).getService = vi.fn().mockImplementation((name: string) => {
                if (name === 'objectql') return Promise.resolve({ registry: mockRegistry });
                return null;
            });

            const result = await dispatcher.handlePackages(
                '',
                'POST',
                { manifest: { name: 'No Id' } },
                {},
                PKG_ADMIN(),
            );
            expect(result.response?.status).toBe(400);
            expect(mockRegistry.installPackage).not.toHaveBeenCalled();
        });

        it('PATCH /packages/:id rejects an empty patch with 400', async () => {
            (kernel as any).getService = vi.fn().mockImplementation((name: string) => {
                if (name === 'objectql') return Promise.resolve({ registry: { getAllPackages: vi.fn().mockReturnValue([]) } });
                return null;
            });
            const result = await dispatcher.handlePackages('/a.b', 'PATCH', {}, {}, PKG_ADMIN());
            expect(result.response?.status).toBe(400);
        });

        it('PATCH /packages/:id rejects a non-semantic version with 400', async () => {
            (kernel as any).getService = vi.fn().mockImplementation((name: string) => {
                if (name === 'objectql') return Promise.resolve({ registry: { getAllPackages: vi.fn().mockReturnValue([]) } });
                return null;
            });
            const result = await dispatcher.handlePackages('/a.b', 'PATCH', { version: '1.2' }, {}, PKG_ADMIN());
            expect(result.response?.status).toBe(400);
        });

        it('PATCH /packages/:id falls back to the registry and 404s an unknown package', async () => {
            const updatePackageManifest = vi.fn().mockReturnValue(undefined);
            (kernel as any).getService = vi.fn().mockImplementation((name: string) => {
                // No protocol service → fallback path.
                if (name === 'objectql')
                    return Promise.resolve({ registry: { getAllPackages: vi.fn().mockReturnValue([]), updatePackageManifest } });
                return null;
            });
            const result = await dispatcher.handlePackages('/nope', 'PATCH', { name: 'x' }, {}, PKG_ADMIN());
            expect(updatePackageManifest).toHaveBeenCalledWith('nope', { name: 'x' });
            expect(result.response?.status).toBe(404);
        });

        it('POST /packages/:id/publish-drafts routes to protocol.publishPackageDrafts', async () => {
            const publishPackageDrafts = vi.fn().mockResolvedValue({
                success: true, publishedCount: 3, failedCount: 0, published: [], failed: [],
            });
            (kernel as any).getService = vi.fn().mockImplementation((name: string) => {
                if (name === 'protocol') return Promise.resolve({ publishPackageDrafts });
                if (name === 'objectql') return Promise.resolve({ registry: { getAllPackages: vi.fn().mockReturnValue([]) } });
                return null;
            });

            const result = await dispatcher.handlePackages('/app.edu/publish-drafts', 'POST', {}, {}, PKG_ADMIN());

            expect(result.handled).toBe(true);
            expect(result.response?.status).toBe(200);
            expect(publishPackageDrafts).toHaveBeenCalledWith(expect.objectContaining({ packageId: 'app.edu' }));
            expect((result.response as any)?.body?.data?.publishedCount).toBe(3);
        });

        it('POST /packages/:id/publish-drafts announces metadata:reloaded so boot-cached consumers re-sync', async () => {
            // #2560 follow-up: a flow published while the server runs must bind its
            // trigger WITHOUT a restart. The publish path fires 'metadata:reloaded'
            // — the same signal a dev artifact reload fires — so the automation
            // service re-syncs the just-published flow from the protocol.
            const publishPackageDrafts = vi.fn().mockResolvedValue({
                success: true, publishedCount: 1, failedCount: 0,
                published: [{ type: 'flow', name: 'ticket_closed', version: '1' }], failed: [],
            });
            (kernel as any).getService = vi.fn().mockImplementation((name: string) => {
                if (name === 'protocol') return Promise.resolve({ publishPackageDrafts });
                if (name === 'objectql') return Promise.resolve({ registry: { getAllPackages: vi.fn().mockReturnValue([]) } });
                return null;
            });
            const trigger = vi.fn().mockResolvedValue(undefined);
            (kernel as any).context.trigger = trigger;

            const result = await dispatcher.handlePackages('/com.example.ops/publish-drafts', 'POST', {}, {}, PKG_ADMIN());

            expect(result.response?.status).toBe(200);
            expect(trigger).toHaveBeenCalledWith(
                'metadata:reloaded',
                expect.objectContaining({ changed: expect.arrayContaining(['flow/ticket_closed']) }),
            );
        });

        it('POST /packages/:id/publish-drafts does NOT announce when nothing was published', async () => {
            const publishPackageDrafts = vi.fn().mockResolvedValue({
                success: false, publishedCount: 0, failedCount: 0, published: [], failed: [],
            });
            (kernel as any).getService = vi.fn().mockImplementation((name: string) => {
                if (name === 'protocol') return Promise.resolve({ publishPackageDrafts });
                if (name === 'objectql') return Promise.resolve({ registry: { getAllPackages: vi.fn().mockReturnValue([]) } });
                return null;
            });
            const trigger = vi.fn().mockResolvedValue(undefined);
            (kernel as any).context.trigger = trigger;

            await dispatcher.handlePackages('/app.empty/publish-drafts', 'POST', {}, {}, PKG_ADMIN());
            expect(trigger).not.toHaveBeenCalled();
        });

        it('POST /packages/:id/publish-drafts returns 501 when protocol lacks the method', async () => {
            (kernel as any).getService = vi.fn().mockImplementation((name: string) => {
                if (name === 'protocol') return Promise.resolve({});
                if (name === 'objectql') return Promise.resolve({ registry: { getAllPackages: vi.fn().mockReturnValue([]) } });
                return null;
            });

            const result = await dispatcher.handlePackages('/app.edu/publish-drafts', 'POST', {}, {}, PKG_ADMIN());
            expect(result.handled).toBe(true);
            expect(result.response?.status).toBe(501);
        });

        // ── ADR-0067: commit history & rollback routes ──────────────────
        it('GET /packages/:id/commits routes to protocol.listCommits', async () => {
            const listCommits = vi.fn().mockResolvedValue([
                { id: 'cmt_2', operation: 'apply', itemCount: 1, items: [], createdAt: '2026-06-24T00:00:02.000Z' },
                { id: 'cmt_1', operation: 'apply', itemCount: 2, items: [], createdAt: '2026-06-24T00:00:01.000Z' },
            ]);
            (kernel as any).getService = vi.fn().mockImplementation((name: string) => {
                if (name === 'protocol') return Promise.resolve({ listCommits });
                if (name === 'objectql') return Promise.resolve({ registry: { getAllPackages: vi.fn().mockReturnValue([]) } });
                return null;
            });

            const result = await dispatcher.handlePackages('/app.edu/commits', 'GET', {}, {}, PKG_ADMIN());

            expect(result.handled).toBe(true);
            expect(result.response?.status).toBe(200);
            expect(listCommits).toHaveBeenCalledWith(expect.objectContaining({ packageId: 'app.edu' }));
            expect((result.response as any)?.body?.data?.commits).toHaveLength(2);
        });

        it('POST /packages/:id/commits/:commitId/revert routes to protocol.revertCommit', async () => {
            const revertCommit = vi.fn().mockResolvedValue({ success: true, revertedCount: 1, failedCount: 0, reverted: [], failed: [] });
            (kernel as any).getService = vi.fn().mockImplementation((name: string) => {
                if (name === 'protocol') return Promise.resolve({ revertCommit });
                if (name === 'objectql') return Promise.resolve({ registry: { getAllPackages: vi.fn().mockReturnValue([]) } });
                return null;
            });

            const result = await dispatcher.handlePackages('/app.edu/commits/cmt_1/revert', 'POST', { actor: 'ai:claude' }, {}, PKG_ADMIN());

            expect(result.handled).toBe(true);
            expect(result.response?.status).toBe(200);
            // [#28414] A body `actor` is ignored: the revert commit records the
            // signed-in caller (`packages-write-actor-session.test.ts` pins every door).
            expect(revertCommit).toHaveBeenCalledWith(expect.objectContaining({ commitId: 'cmt_1', actor: 'u_pkg_admin' }));
        });

        it('POST /packages/:id/rollback routes to protocol.rollbackToPackageCommit', async () => {
            const rollbackToPackageCommit = vi.fn().mockResolvedValue({ success: true, revertedCommits: ['c2', 'c3'], failed: [] });
            (kernel as any).getService = vi.fn().mockImplementation((name: string) => {
                if (name === 'protocol') return Promise.resolve({ rollbackToPackageCommit });
                if (name === 'objectql') return Promise.resolve({ registry: { getAllPackages: vi.fn().mockReturnValue([]) } });
                return null;
            });

            const result = await dispatcher.handlePackages('/app.edu/rollback', 'POST', { commitId: 'c1' }, {}, PKG_ADMIN());

            expect(result.handled).toBe(true);
            expect(result.response?.status).toBe(200);
            expect(rollbackToPackageCommit).toHaveBeenCalledWith(expect.objectContaining({ commitId: 'c1' }));
        });

        it('POST /packages/:id/rollback returns 400 without a commitId', async () => {
            (kernel as any).getService = vi.fn().mockImplementation((name: string) => {
                if (name === 'protocol') return Promise.resolve({ rollbackToPackageCommit: vi.fn() });
                if (name === 'objectql') return Promise.resolve({ registry: { getAllPackages: vi.fn().mockReturnValue([]) } });
                return null;
            });

            const result = await dispatcher.handlePackages('/app.edu/rollback', 'POST', {}, {}, PKG_ADMIN());
            expect(result.handled).toBe(true);
            expect(result.response?.status).toBe(400);
        });

        it('GET /packages/:id/commits returns 501 when protocol lacks listCommits', async () => {
            (kernel as any).getService = vi.fn().mockImplementation((name: string) => {
                if (name === 'protocol') return Promise.resolve({});
                if (name === 'objectql') return Promise.resolve({ registry: { getAllPackages: vi.fn().mockReturnValue([]) } });
                return null;
            });
            const result = await dispatcher.handlePackages('/app.edu/commits', 'GET', {}, {}, PKG_ADMIN());
            expect(result.handled).toBe(true);
            expect(result.response?.status).toBe(501);
        });

        // Integration: publishing a `seed` draft must LOAD its rows. This
        // exercises applyPublishedSeeds end-to-end against the REAL
        // SeedLoaderService (only the engine/metadata are mocked), so it pins
        // the read-back shape (protocol.getMetaItem returns a WRAPPER whose body
        // is under `.item`), the renamed `seeds` request field, and the loader
        // invocation — the exact chain that silently loaded 0 rows on staging.
        it('POST /packages/:id/publish-drafts applies published `seed` rows', async () => {
            const records = [
                { name: 'Apollo', status: 'active', budget_amount: 120000 },
                { name: 'Gemini', status: 'planned', budget_amount: 45000 },
            ];
            const publishPackageDrafts = vi.fn().mockResolvedValue({
                success: true, publishedCount: 1, failedCount: 0,
                published: [{ type: 'seed', name: 'project_seed', version: 'h' }], failed: [],
            });
            // protocol.getMetaItem returns the WRAPPER shape (body under `.item`).
            const getMetaItem = vi.fn().mockResolvedValue({
                type: 'seed', name: 'project_seed', lock: null, editable: true,
                item: { object: 'project', externalId: 'name', mode: 'upsert', records },
            });
            // Mirror the real engine's array-form insert (bulk path): an
            // array in → an array of created records out — framework#2678.
            const insert = vi.fn().mockImplementation(async (_obj: string, rec: any) => (
                Array.isArray(rec) ? rec.map((r) => ({ id: `id_${r.name}` })) : { id: `id_${rec.name}` }
            ));
            // No existing rows → all insert. [ADR-0131 D3] The install holds its
            // Default Organization from boot, and the un-pinned publish stamps
            // every seed row with it (with none of it, D9 refuses the rows).
            const find = vi.fn().mockImplementation(async (obj: string) =>
                (obj === 'sys_organization' ? [{ id: 'org_default' }] : []));
            (kernel as any).getService = vi.fn().mockImplementation((name: string) => {
                if (name === 'protocol') return Promise.resolve({ publishPackageDrafts, getMetaItem });
                if (name === 'objectql') return Promise.resolve({ insert, find, update: vi.fn(), registry: { getAllPackages: vi.fn().mockReturnValue([]) } });
                if (name === 'metadata') return Promise.resolve({ getObject: vi.fn().mockResolvedValue({ name: 'project', fields: { name: { type: 'text' }, status: { type: 'select' }, budget_amount: { type: 'currency' } } }) });
                return null;
            });

            const result = await dispatcher.handlePackages('/com.workspace/publish-drafts', 'POST', {}, {}, PKG_ADMIN());

            expect(result.response?.status).toBe(200);
            const seedApplied = (result.response as any)?.body?.data?.seedApplied;
            expect(seedApplied?.success).toBe(true);
            expect(seedApplied?.inserted).toBe(2);
            // rows actually went to the engine — batched into one bulk
            // insert() call rather than one per record (framework#2678).
            expect(insert).toHaveBeenCalledTimes(1);
            expect(insert).toHaveBeenCalledWith(
                'project',
                [expect.objectContaining({ name: 'Apollo' }), expect.objectContaining({ name: 'Gemini' })],
                expect.anything(),
            );
        });

        // ADR-0045 §3: "Publish" = live AND visible. A materialized (additive)
        // build leaves its app at `_unpublished: true`; publish-drafts must clear
        // that gate so one publish verb serves both the draft and the
        // materialize regimes.
        //
        // #4829 — the gate moved off `hidden`. The KEY matters here as much as
        // the behaviour: `hidden` also means "keep out of the App Switcher", so
        // the old flip silently rewrote a presentation choice on publish, and
        // the REST gate reading the same flag erased the built-in `account` app
        // for every non-builder.
        it('POST /packages/:id/publish-drafts clears the publish gate on the package\'s unpublished app', async () => {
            const publishPackageDrafts = vi.fn().mockResolvedValue({
                success: true, outcome: 'published', publishedCount: 0, failedCount: 0, published: [], failed: [], seedApplied: { success: true },
            });
            const getMetaItems = vi.fn().mockResolvedValue([
                { name: 'production_management', label: '生产管理', _unpublished: true, navigation: [] },
                { name: 'already_published', _unpublished: false, navigation: [] },
            ]);
            const saveMetaItem = vi.fn().mockResolvedValue({ ok: true });
            (kernel as any).getService = vi.fn().mockImplementation((name: string) => {
                if (name === 'protocol') return Promise.resolve({ publishPackageDrafts, getMetaItems, saveMetaItem });
                if (name === 'objectql') return Promise.resolve({ registry: { getAllPackages: vi.fn().mockReturnValue([]) } });
                return null;
            });

            const result = await dispatcher.handlePackages('/app.production_management/publish-drafts', 'POST', {}, {}, PKG_ADMIN());

            expect(result.response?.status).toBe(200);
            expect(getMetaItems).toHaveBeenCalledWith(expect.objectContaining({ type: 'app', packageId: 'app.production_management' }));
            // Only the unpublished app is re-saved, with `_unpublished: false`
            // and everything else intact.
            expect(saveMetaItem).toHaveBeenCalledTimes(1);
            expect(saveMetaItem).toHaveBeenCalledWith(expect.objectContaining({
                type: 'app',
                name: 'production_management',
                item: expect.objectContaining({ _unpublished: false, label: '生产管理' }),
                packageId: 'app.production_management',
            }));
            expect((result.response as any)?.body?.data?.unhiddenApps).toEqual(['production_management']);
        });

        // #4829 — the other half of the split, pinned at the WRITE point.
        // Publishing must not touch navigation presentation: an app authored
        // `hidden: true` (the Account / personal-settings shape) that is also
        // unpublished comes out of Publish still hidden from the App Switcher.
        // Under the old regime this write was what destroyed that choice,
        // because "publish" and "show in the switcher" were one key.
        it('POST /packages/:id/publish-drafts leaves `hidden` untouched — it publishes, it does not un-hide', async () => {
            const publishPackageDrafts = vi.fn().mockResolvedValue({
                success: true, outcome: 'published', publishedCount: 0, failedCount: 0, published: [], failed: [], seedApplied: { success: true },
            });
            const getMetaItems = vi.fn().mockResolvedValue([
                { name: 'account_like', hidden: true, _unpublished: true, navigation: [] },
                // Hidden but already published: nothing to do here. A flip keyed
                // on `hidden` would have re-saved this one and un-hidden it.
                { name: 'account', hidden: true, navigation: [] },
            ]);
            const saveMetaItem = vi.fn().mockResolvedValue({ ok: true });
            (kernel as any).getService = vi.fn().mockImplementation((name: string) => {
                if (name === 'protocol') return Promise.resolve({ publishPackageDrafts, getMetaItems, saveMetaItem });
                if (name === 'objectql') return Promise.resolve({ registry: { getAllPackages: vi.fn().mockReturnValue([]) } });
                return null;
            });

            const result = await dispatcher.handlePackages('/app.acct/publish-drafts', 'POST', {}, {}, PKG_ADMIN());

            expect(result.response?.status).toBe(200);
            expect(saveMetaItem).toHaveBeenCalledTimes(1);
            expect(saveMetaItem).toHaveBeenCalledWith(expect.objectContaining({
                name: 'account_like',
                item: expect.objectContaining({ hidden: true, _unpublished: false }),
            }));
            expect(saveMetaItem).not.toHaveBeenCalledWith(expect.objectContaining({ name: 'account' }));
            expect((result.response as any)?.body?.data?.unhiddenApps).toEqual(['account_like']);
        });

        it('POST /packages/:id/publish-drafts reports (not throws) when the visibility flip fails', async () => {
            const publishPackageDrafts = vi.fn().mockResolvedValue({
                success: true, outcome: 'published', publishedCount: 1, failedCount: 0, published: [], failed: [], seedApplied: { success: true },
            });
            const getMetaItems = vi.fn().mockRejectedValue(new Error('meta backend down'));
            const saveMetaItem = vi.fn();
            (kernel as any).getService = vi.fn().mockImplementation((name: string) => {
                if (name === 'protocol') return Promise.resolve({ publishPackageDrafts, getMetaItems, saveMetaItem });
                if (name === 'objectql') return Promise.resolve({ registry: { getAllPackages: vi.fn().mockReturnValue([]) } });
                return null;
            });

            const result = await dispatcher.handlePackages('/app.edu/publish-drafts', 'POST', {}, {}, PKG_ADMIN());

            // The draft publish itself succeeded — the flip failure is surfaced, not fatal.
            expect(result.response?.status).toBe(200);
            // [#8516] Re-spelled, not weakened: this case's subject is that the
            // door REPORTS rather than throws, and it still does. `meta backend
            // down` is a bare `Error` declaring no 4xx, so ADR-0112 withholds
            // its sentence and the stable one takes its place — the field, and
            // the fact it is populated at all, are what this case pins. The
            // disclosure itself is owned by
            // `packages-flip-announce-disclosure.test.ts`.
            expect((result.response as any)?.body?.data?.unhideError).toBe('visibility flip failed');
            expect(saveMetaItem).not.toHaveBeenCalled();
        });

        // #4754 — the flip is a metadata WRITE riding on someone else's success.
        // `unhideError` in a 200 body is not a signal anyone reads: the route
        // still answers success, so the loss ("I published it but the app never
        // appeared") surfaces much later to someone who cannot connect it back
        // here. That is the #4669 shape, so AGENTS.md → "Degradation log levels"
        // requires `error`, naming the CONSEQUENCE and the FIX.
        it('POST /packages/:id/publish-drafts logs at ERROR (consequence + fix) when the saveMetaItem write fails', async () => {
            const publishPackageDrafts = vi.fn().mockResolvedValue({
                success: true, outcome: 'published', publishedCount: 1, failedCount: 0, published: [], failed: [], seedApplied: { success: true },
            });
            const getMetaItems = vi.fn().mockResolvedValue([
                { name: 'edu_admin', _unpublished: true, navigation: [] },
            ]);
            const saveMetaItem = vi.fn().mockRejectedValue(new Error('sys_metadata write rejected'));
            (kernel as any).getService = vi.fn().mockImplementation((name: string) => {
                if (name === 'protocol') return Promise.resolve({ publishPackageDrafts, getMetaItems, saveMetaItem });
                if (name === 'objectql') return Promise.resolve({ registry: { getAllPackages: vi.fn().mockReturnValue([]) } });
                return null;
            });
            // No host logger is attached to the dispatcher in this harness, so
            // the domain falls back to `console` (`deps.logger ?? console`).
            const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

            try {
                const result = await dispatcher.handlePackages('/app.edu/publish-drafts', 'POST', {}, {}, PKG_ADMIN());

                // Unchanged contract: the drafts ARE published, so this still 200s
                // and still carries the machine-readable `unhideError`.
                // [#8516] The driver's sentence moved OUT of the payload and is
                // now only in the `error` line asserted below — which is this
                // case's actual subject and is unchanged. The two assertions
                // together are the whole ADR-0112 rule: withheld from the
                // caller, whole in the log.
                expect(result.response?.status).toBe(200);
                expect((result.response as any)?.body?.data?.unhideError).toBe('visibility flip failed');

                expect(errorSpy).toHaveBeenCalledTimes(1);
                const line = String(errorSpy.mock.calls[0]?.[0] ?? '');
                // The consequence, concretely — what is not durable, and that the
                // system keeps looking healthy anyway.
                expect(line).toContain('app.edu');
                expect(line).toMatch(/unpublished/i);
                expect(line).toMatch(/publish reports success|reports success/i);
                // The fix — the concrete action that restores the intended state.
                expect(line).toContain('publish-drafts');
                // And the cause is not swallowed.
                expect(line).toContain('sys_metadata write rejected');
            } finally {
                errorSpy.mockRestore();
            }
        });

        // #5242 — the flip is a LOOP of independent writes, and each one that
        // resolves is durable on its own. When app k of N throws, the k-1 that
        // already persisted ARE visible on disk; a response that omits them
        // tells the caller nothing happened for apps whose state DID change,
        // and the 'metadata:reloaded' announce (which reads `unhiddenApps`)
        // then skips exactly those apps, leaving boot-cached consumers stale.
        it('POST /packages/:id/publish-drafts reports the apps already published when the flip fails MID-LOOP', async () => {
            const publishPackageDrafts = vi.fn().mockResolvedValue({
                success: true, outcome: 'published', publishedCount: 0, failedCount: 0, published: [], failed: [], seedApplied: { success: true },
            });
            // 4 unpublished apps; the write for the 3rd rejects. So `alpha` and
            // `beta` are persisted published, `gamma` and `delta` are not.
            const getMetaItems = vi.fn().mockResolvedValue([
                { name: 'alpha', _unpublished: true, navigation: [] },
                { name: 'beta', _unpublished: true, navigation: [] },
                { name: 'gamma', _unpublished: true, navigation: [] },
                { name: 'delta', _unpublished: true, navigation: [] },
            ]);
            const saveMetaItem = vi.fn().mockImplementation(async ({ name }: { name: string }) => {
                if (name === 'gamma') throw new Error('sys_metadata write rejected');
                return { ok: true };
            });
            (kernel as any).getService = vi.fn().mockImplementation((name: string) => {
                if (name === 'protocol') return Promise.resolve({ publishPackageDrafts, getMetaItems, saveMetaItem });
                if (name === 'objectql') return Promise.resolve({ registry: { getAllPackages: vi.fn().mockReturnValue([]) } });
                return null;
            });
            const trigger = vi.fn().mockResolvedValue(undefined);
            (kernel as any).context.trigger = trigger;
            const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

            try {
                const result = await dispatcher.handlePackages('/app.partial/publish-drafts', 'POST', {}, {}, PKG_ADMIN());

                // The loop stopped at `gamma` — `delta` was never attempted.
                expect(result.response?.status).toBe(200);
                expect(saveMetaItem).toHaveBeenCalledTimes(3);
                expect(saveMetaItem).not.toHaveBeenCalledWith(expect.objectContaining({ name: 'delta' }));

                const data = (result.response as any)?.body?.data;
                // The two flips that DID persist are reported, not discarded
                // with the stack — and the failure is reported alongside them,
                // so the body names what flipped AND that something did not.
                expect(data?.unhiddenApps).toEqual(['alpha', 'beta']);
                // [#8516] The split report is what #5242 pinned here and it is
                // untouched — the withhold changes the failure SENTENCE, never
                // the list of what persisted beside it. The driver text is
                // asserted in the log line below instead.
                expect(data?.unhideError).toBe('visibility flip failed');

                // ...and the same two reach the re-sync broadcast, so a
                // boot-cached consumer picks up the apps that really changed
                // instead of waiting for a restart.
                expect(trigger).toHaveBeenCalledWith(
                    'metadata:reloaded',
                    expect.objectContaining({ changed: ['app/alpha', 'app/beta'] }),
                );

                // The operator-facing line names BOTH halves: what flipped and
                // what is still stored unpublished. The old wording claimed
                // "every hidden app is still stored hidden", which is false here.
                const line = errorSpy.mock.calls
                    .map((c) => String(c?.[0] ?? ''))
                    .find((l) => l.includes('[Packages] publish-drafts')) ?? '';
                expect(line).toContain('alpha, beta');
                expect(line).toMatch(/PARTWAY/);
                expect(line).toMatch(/REMAINING unpublished app/);
                expect(line).toContain('sys_metadata write rejected');
            } finally {
                errorSpy.mockRestore();
            }
        });

        // #32455 — ADR-0067 D2, "no partial visibility flip": the flip follows
        // only an outcome that refused nothing (`published`, or
        // `nothing_to_publish` for an additive build). A refused batch answers
        // this 200 too, and the flip used to unhide the package's app anyway.
        // The real producer's refusals are pinned in
        // `packages-publish-drafts-change-note.integration.test.ts`.
        const flipDoubles = (publishResult: Record<string, unknown>) => {
            const publishPackageDrafts = vi.fn().mockResolvedValue(publishResult);
            const getMetaItems = vi.fn().mockResolvedValue([{ name: 'crm', _unpublished: true, navigation: [] }]);
            const saveMetaItem = vi.fn().mockResolvedValue({ ok: true });
            const trigger = vi.fn().mockResolvedValue(undefined);
            (kernel as any).context.trigger = trigger;
            (kernel as any).getService = vi.fn().mockImplementation((name: string) => {
                if (name === 'protocol') return Promise.resolve({ publishPackageDrafts, getMetaItems, saveMetaItem });
                if (name === 'objectql') return Promise.resolve({ registry: { getAllPackages: vi.fn().mockReturnValue([]) } });
                return null;
            });
            return { getMetaItems, saveMetaItem, trigger };
        };

        it('POST /packages/:id/publish-drafts runs no visibility flip after a REFUSED publish, and announces nothing', async () => {
            const { getMetaItems, saveMetaItem, trigger } = flipDoubles({
                success: false, outcome: 'refused', publishedCount: 0, failedCount: 2, published: [],
                failed: [
                    { type: 'object', name: 'ticket', error: 'refused', code: 'INVALID_METADATA' },
                    { type: 'view', name: 'ticket.open', error: 'not published', code: 'BATCH_ABORTED' },
                ],
            });

            const result = await dispatcher.handlePackages('/app.crm/publish-drafts', 'POST', {}, {}, PKG_ADMIN());

            expect(result.response?.status).toBe(200);
            const data = (result.response as any)?.body?.data;
            expect(data?.outcome).toBe('refused');
            expect(data?.failed?.[0]?.code).toBe('INVALID_METADATA');
            expect(getMetaItems).not.toHaveBeenCalled();
            expect(saveMetaItem).not.toHaveBeenCalled();
            expect(data).not.toHaveProperty('unhiddenApps');
            expect(data).not.toHaveProperty('unhideError');
            expect(trigger).not.toHaveBeenCalled();
        });

        it('POST /packages/:id/publish-drafts flips nothing on an answer that names no refusal-free outcome — it fails closed', async () => {
            // No `outcome` at all (an off-contract producer), and a value the
            // declaration does not name: neither says "nothing was refused".
            for (const outcome of [{}, { outcome: 'partial' }]) {
                const { getMetaItems, saveMetaItem, trigger } = flipDoubles({
                    success: true, ...outcome, publishedCount: 0, failedCount: 0, published: [], failed: [],
                });

                const result = await dispatcher.handlePackages('/app.crm/publish-drafts', 'POST', {}, {}, PKG_ADMIN());

                expect(result.response?.status, JSON.stringify(outcome)).toBe(200);
                expect(getMetaItems, JSON.stringify(outcome)).not.toHaveBeenCalled();
                expect(saveMetaItem, JSON.stringify(outcome)).not.toHaveBeenCalled();
                expect((result.response as any)?.body?.data, JSON.stringify(outcome)).not.toHaveProperty('unhiddenApps');
                expect(trigger, JSON.stringify(outcome)).not.toHaveBeenCalled();
            }
        });

        // #33277 — a batch whose drafts landed while the registry refused an
        // object answers `published_unregistered`; it used to answer
        // `published`, and the flip keeps following it (contract review of PR #33528).
        it('POST /packages/:id/publish-drafts still runs the visibility flip after published_unregistered', async () => {
            const { getMetaItems, saveMetaItem, trigger } = flipDoubles({
                success: false, outcome: 'published_unregistered', publishedCount: 1, failedCount: 0,
                published: [{ type: 'object', name: 'ticket', version: 'v1' }], failed: [],
                unregistered: [{ type: 'object', name: 'ticket', rule: 'object-registry-refused' }],
            });

            const result = await dispatcher.handlePackages('/app.crm/publish-drafts', 'POST', {}, {}, PKG_ADMIN());

            expect(result.response?.status).toBe(200);
            const data = (result.response as any)?.body?.data;
            expect(data?.outcome).toBe('published_unregistered');
            expect(data?.unregistered).toEqual([{ type: 'object', name: 'ticket', rule: 'object-registry-refused' }]);
            expect(getMetaItems).toHaveBeenCalledTimes(1);
            expect(saveMetaItem).toHaveBeenCalledWith(expect.objectContaining({ type: 'app', name: 'crm' }));
            expect(data?.unhiddenApps).toEqual(['crm']);
            expect(trigger).toHaveBeenCalledWith(
                'metadata:reloaded',
                expect.objectContaining({ changed: ['object/ticket', 'app/crm'] }),
            );
        });
    });

    // ═══════════════════════════════════════════════════════════════
    // Package install — POST /packages routes through protocol.installPackage
    // (ADR-0033 consolidation: registry + sys_packages in one primitive)
    // ═══════════════════════════════════════════════════════════════

    describe('POST /packages install', () => {
        it('routes through protocol.installPackage and returns the unwrapped package', async () => {
            const installPackage = vi.fn().mockResolvedValue({
                package: { manifest: { id: 'app.demo' }, status: 'installed' },
                message: 'Installed package: app.demo',
            });
            const mockRegistry = {
                installPackage: vi.fn(),
                getPackage: vi.fn().mockReturnValue(undefined),
                getAllPackages: vi.fn().mockReturnValue([]),
            };
            (kernel as any).getService = vi.fn().mockImplementation((name: string) => {
                if (name === 'protocol') return Promise.resolve({ installPackage });
                if (name === 'objectql') return Promise.resolve({ registry: mockRegistry });
                return null;
            });

            // [#19328] `type: 'app'` — `'application'` is no member of the
            // declared `type` enum, and the door now parses the whole body.
            const manifest = { id: 'app.demo', name: 'Demo', version: '1.0.0', type: 'app' };
            const result = await dispatcher.handlePackages('', 'POST', { manifest, settings: { a: 1 } }, {}, PKG_ADMIN());

            expect(result.handled).toBe(true);
            expect(result.response?.status).toBe(201);
            expect(installPackage).toHaveBeenCalledWith({ manifest, settings: { a: 1 } });
            expect(mockRegistry.installPackage).not.toHaveBeenCalled(); // primitive owns the write
            expect((result.response as any)?.body?.data?.manifest?.id).toBe('app.demo');
        });

        it('falls back to registry.installPackage when the protocol lacks the method', async () => {
            const mockRegistry = {
                installPackage: vi.fn().mockReturnValue({ manifest: { id: 'app.fb' }, status: 'installed' }),
                getPackage: vi.fn().mockReturnValue(undefined),
                getAllPackages: vi.fn().mockReturnValue([]),
            };
            (kernel as any).getService = vi.fn().mockImplementation((name: string) => {
                if (name === 'protocol') return Promise.resolve({}); // no installPackage
                if (name === 'objectql') return Promise.resolve({ registry: mockRegistry });
                return null;
            });

            const manifest = { id: 'app.fb', name: 'FB', version: '1.0.0', type: 'app' };
            const result = await dispatcher.handlePackages('', 'POST', { manifest }, {}, PKG_ADMIN());

            expect(result.response?.status).toBe(201);
            expect(mockRegistry.installPackage).toHaveBeenCalledWith(manifest, 'authored', undefined);
            expect((result.response as any)?.body?.data?.manifest?.id).toBe('app.fb');
        });
    });

    // ═══════════════════════════════════════════════════════════════
    // GET /metadata/_drafts — ADR-0033 pending-changes list
    // ═══════════════════════════════════════════════════════════════

    describe('GET /metadata/_drafts', () => {
        // [ADR-0106 D5(4) / #6599] `_drafts` is authoring-gated: a pending object
        // draft carries its full `fields`, so the route 403s a non-author rather
        // than serve it. These plumbing cases therefore run as an AUTHOR
        // (`studio.access` — one of the D4 exemptions); the non-author refusal
        // itself is pinned just below, and the full per-caller matrix lives in
        // the shared ADR-0106 case table (`domains/meta-object-fls.test.ts`).
        const AUTHOR = { userId: 'u1', systemPermissions: ['studio.access'] };

        it('routes to protocol.listDrafts with ?package= + type and returns drafts', async () => {
            const listDrafts = vi.fn().mockResolvedValue({
                drafts: [{ type: 'object', name: 'course', packageId: 'app.edu', updatedAt: 't1', updatedBy: 'ai' }],
            });
            (kernel as any).getService = vi.fn().mockImplementation((name: string) => {
                if (name === 'protocol') return Promise.resolve({ listDrafts });
                return null;
            });

            const result = await dispatcher.handleMetadata('_drafts', { request: {}, executionContext: { ...AUTHOR } } as any, 'GET', undefined, {
                // [#31490] the wire spelling is `?package=`; it reaches listDrafts as `packageId`.
                package: 'app.edu',
                type: 'object',
            });

            expect(result.handled).toBe(true);
            expect(result.response?.status).toBe(200);
            expect(listDrafts).toHaveBeenCalledWith(
                expect.objectContaining({ packageId: 'app.edu', type: 'object' }),
            );
            expect((result.response as any)?.body?.data?.drafts?.[0]?.name).toBe('course');
        });

        it('returns 501 when the protocol does not implement listDrafts', async () => {
            (kernel as any).getService = vi.fn().mockImplementation((name: string) => {
                if (name === 'protocol') return Promise.resolve({});
                return null;
            });

            const result = await dispatcher.handleMetadata('_drafts', { request: {}, executionContext: { ...AUTHOR } } as any, 'GET', undefined, {});
            expect(result.handled).toBe(true);
            expect(result.response?.status).toBe(501);
        });

        it('is not mistaken for a metadata type (does not hit getMetaItems)', async () => {
            const getMetaItems = vi.fn().mockResolvedValue({ items: [] });
            const listDrafts = vi.fn().mockResolvedValue({ drafts: [] });
            (kernel as any).getService = vi.fn().mockImplementation((name: string) => {
                if (name === 'protocol') return Promise.resolve({ getMetaItems, listDrafts });
                return null;
            });

            await dispatcher.handleMetadata('_drafts', { request: {}, executionContext: { ...AUTHOR } } as any, 'GET', undefined, {});
            expect(listDrafts).toHaveBeenCalledTimes(1);
            expect(getMetaItems).not.toHaveBeenCalled();
        });

        it('[#6599] 403s a non-author BEFORE the protocol is resolved (gate-first)', async () => {
            // The gate must refuse without ever touching listDrafts, so the
            // 501-vs-200 answer cannot be used to probe kernel support.
            const listDrafts = vi.fn().mockResolvedValue({ drafts: [] });
            (kernel as any).getService = vi.fn().mockImplementation((name: string) => {
                if (name === 'protocol') return Promise.resolve({ listDrafts });
                return null;
            });

            const result = await dispatcher.handleMetadata('_drafts', { request: {}, executionContext: { userId: 'u1' } } as any, 'GET', undefined, {});

            // ADR-0112 envelope: code AND status, not just "it 403s".
            expect(result.response?.status).toBe(403);
            expect((result.response as any)?.body?.error?.code).toBe('PERMISSION_DENIED');
            expect(listDrafts).not.toHaveBeenCalled();
        });
    });

    // ═══════════════════════════════════════════════════════════════
    // Metadata getPublished Endpoint
    // ═══════════════════════════════════════════════════════════════

    describe('Metadata getPublished endpoint', () => {
        it('should handle GET /metadata/:type/:name/published via metadata service', async () => {
            const mockMetadata = {
                getPublished: vi.fn().mockResolvedValue({ name: 'account', label: 'Account' }),
            };
            (kernel as any).getService = vi.fn().mockImplementation((name: string) => {
                if (name === 'metadata') return Promise.resolve(mockMetadata);
                return null;
            });

            const result = await dispatcher.handleMetadata('/object/account/published', { request: {}, executionContext: { userId: 'u1' } } as any, 'GET');
            expect(result.handled).toBe(true);
            expect(result.response?.status).toBe(200);
            expect(result.response?.body?.data).toEqual({ name: 'account', label: 'Account' });
            expect(mockMetadata.getPublished).toHaveBeenCalledWith('object', 'account');
        });

        it('should return 404 when published item not found', async () => {
            const mockMetadata = {
                getPublished: vi.fn().mockResolvedValue(undefined),
            };
            (kernel as any).getService = vi.fn().mockImplementation((name: string) => {
                if (name === 'metadata') return Promise.resolve(mockMetadata);
                return null;
            });

            const result = await dispatcher.handleMetadata('/object/nonexistent/published', { request: {}, executionContext: { userId: 'u1' } } as any, 'GET');
            expect(result.handled).toBe(true);
            expect(result.response?.status).toBe(404);
        });

        it('should fallback to resolveService for getPublished when metadata service unavailable', async () => {
            const metaSvc = {
                getPublished: vi.fn().mockResolvedValue({ name: 'account', fields: ['name'] }),
            };
            (kernel as any).getService = vi.fn().mockImplementation((name: string) => {
                if (name === 'metadata') return Promise.resolve(metaSvc);
                if (name === 'objectql') return Promise.resolve(mockObjectQL);
                return null;
            });
            (kernel as any).context = {
                getService: (name: string) => {
                    if (name === 'metadata') return metaSvc;
                    if (name === 'objectql') return mockObjectQL;
                    return null;
                }
            };

            const result = await dispatcher.handleMetadata('/object/account/published', { request: {}, executionContext: { userId: 'u1' } } as any, 'GET');
            expect(result.handled).toBe(true);
            expect(result.response?.status).toBe(200);
            expect(metaSvc.getPublished).toHaveBeenCalledWith('object', 'account');
        });
    });

    // ═══════════════════════════════════════════════════════════════
    // handleI18n — i18n route dispatching
    // ═══════════════════════════════════════════════════════════════

    describe('handleI18n', () => {
        let mockI18nService: any;

        beforeEach(() => {
            mockI18nService = {
                getLocales: vi.fn().mockReturnValue(['en', 'zh-CN', 'ja']),
                // The nested shape every producer writes and #3778 converged
                // on. This used to be flat `o.account.label` keys — a dialect
                // no bundle has ever carried.
                getTranslations: vi.fn().mockReturnValue({
                    objects: { account: { label: '客户', fields: { name: { label: '名称' } } } },
                }),
                // Declared optional on `II18nService` and implemented by NO
                // shipped provider — the tests below that assert it is called
                // cover the dispatcher's handling of a provider that supplies
                // it, not a path any current stack takes. See #3833.
                getFieldLabels: vi.fn().mockReturnValue({ name: '名称', industry: '行业' }),
            };

            (kernel as any).getService = vi.fn().mockImplementation((name: string) => {
                if (name === 'i18n') return mockI18nService;
                return null;
            });
        });

        it('should list locales via GET /locales', async () => {
            const result = await dispatcher.handleI18n('/locales', 'GET', {}, AUTHED_CALLER());
            expect(result.handled).toBe(true);
            expect(result.response?.status).toBe(200);
            // Descriptors, not bare codes — the shape `GetLocalesResponseSchema`
            // declares and both surfaces now emit (#3859 follow-up).
            expect(result.response?.body?.data?.locales.map((l: any) => l.code)).toEqual(['en', 'zh-Hans', 'ja']);
            expect(mockI18nService.getLocales).toHaveBeenCalled();
        });

        it('should get translations via GET /translations/:locale', async () => {
            const result = await dispatcher.handleI18n('/translations/zh-CN', 'GET', {}, AUTHED_CALLER());
            expect(result.handled).toBe(true);
            expect(result.response?.status).toBe(200);
            expect(result.response?.body?.data?.locale).toBe('zh-CN');
            expect(result.response?.body?.data?.translations).toEqual({
                objects: { account: { label: '客户', fields: { name: { label: '名称' } } } },
            });
            expect(mockI18nService.getTranslations).toHaveBeenCalledWith('zh-CN');
        });

        it('should get translations via GET /translations?locale=zh-CN (query param)', async () => {
            const result = await dispatcher.handleI18n('/translations', 'GET', { locale: 'zh-CN' }, AUTHED_CALLER());
            expect(result.handled).toBe(true);
            expect(result.response?.status).toBe(200);
            expect(result.response?.body?.data?.locale).toBe('zh-CN');
            expect(mockI18nService.getTranslations).toHaveBeenCalledWith('zh-CN');
        });

        it('should return 400 when translations requested without locale', async () => {
            const result = await dispatcher.handleI18n('/translations', 'GET', {}, AUTHED_CALLER());
            expect(result.handled).toBe(true);
            expect(result.response?.status).toBe(400);
            expect(result.response?.body?.error?.message).toBe('Missing locale parameter');
        });

        it('should get field labels via GET /labels/:object/:locale', async () => {
            const result = await dispatcher.handleI18n('/labels/account/zh-CN', 'GET', {}, AUTHED_CALLER());
            expect(result.handled).toBe(true);
            expect(result.response?.status).toBe(200);
            expect(result.response?.body?.data?.object).toBe('account');
            expect(result.response?.body?.data?.locale).toBe('zh-CN');
            expect(result.response?.body?.data?.labels).toEqual({ name: '名称', industry: '行业' });
            expect(mockI18nService.getFieldLabels).toHaveBeenCalledWith('account', 'zh-CN');
        });

        it('should get field labels via GET /labels/:object?locale=zh-CN (query param)', async () => {
            const result = await dispatcher.handleI18n('/labels/account', 'GET', { locale: 'zh-CN' }, AUTHED_CALLER());
            expect(result.handled).toBe(true);
            expect(result.response?.status).toBe(200);
            expect(result.response?.body?.data?.object).toBe('account');
            expect(mockI18nService.getFieldLabels).toHaveBeenCalledWith('account', 'zh-CN');
        });

        it('should return 400 when labels requested without locale', async () => {
            const result = await dispatcher.handleI18n('/labels/account', 'GET', {}, AUTHED_CALLER());
            expect(result.handled).toBe(true);
            expect(result.response?.status).toBe(400);
            expect(result.response?.body?.error?.message).toBe('Missing locale parameter');
        });

        /**
         * The dispatcher's error body is the SHAPE the autonomously-mounted
         * i18n/storage services were aligned to in #3675 — nested `error`, with
         * the `success` flag — and, as of #3842, the CONTRACT as well.
         *
         * #3687 pinned the one deviating field here rather than moving it, with
         * the instruction that the pin be DELETED once the dispatcher was fixed
         * rather than updated. That is what happened: the assertion is now that
         * `ApiErrorSchema` parses, spelled against the schema imported from
         * `packages/spec` so it tracks the contract if the contract moves. The
         * exhaustive per-branch version lives in
         * `error-envelope.conformance.test.ts`; this one keeps the guard at the
         * scene of the original pin.
         */
        it('emits an ApiErrorSchema-conformant error body (#3842, was the #3675 pin)', async () => {
            const result = await dispatcher.handleI18n('/translations', 'GET', {}, AUTHED_CALLER());
            const body = result.response?.body as { success?: boolean; error?: unknown };

            expect(body.success).toBe(false);
            expect(typeof body.error).toBe('object');

            const parsed = ApiErrorSchema.safeParse(body.error);
            expect(parsed.error?.issues ?? []).toEqual([]);
            expect(parsed.success).toBe(true);
            // The status is on `httpStatus`; `code` is the semantic string it
            // used to displace — derived here, since this branch has no code of
            // its own to carry.
            expect(body.error).toMatchObject({ code: 'VALIDATION_ERROR', httpStatus: 400 });
        });

        /**
         * This is the path EVERY provider takes, not an edge case:
         * `getFieldLabels` is optional on `II18nService` and nothing implements
         * it — not `memory-i18n`, not `file-i18n-adapter` — so the dedicated-
         * method branch above is dead in production and this derivation always
         * runs.
         *
         * Its predecessor fed flat `o.contact.fields.first_name` keys and
         * asserted labels came back. That dialect was retired by #3778 (no
         * producer ever wrote it), so the test passed on data that cannot
         * occur while the real path — scanning for an `o.` prefix in a bundle
         * whose top-level keys are `objects`/`apps`/`messages` — returned `{}`
         * for every caller. Feeding the shape real bundles actually have is
         * the whole point of the test (#3833).
         */
        it('derives labels from the NESTED bundle shape every producer writes (#3833)', async () => {
            delete mockI18nService.getFieldLabels;
            mockI18nService.getTranslations.mockReturnValue({
                objects: {
                    contact: {
                        label: 'Contact',
                        fields: {
                            first_name: { label: 'First Name' },
                            email: { label: 'Email', help: 'Primary address' },
                            status: { label: 'Status', options: { open: 'Open' } },
                            // No label — partial translation is the normal
                            // state, and a blank entry would overwrite the
                            // caller's source label with an empty string.
                            phone: { help: 'Mobile preferred' },
                        },
                    },
                },
                messages: { save: 'Save' },
            });

            const result = await dispatcher.handleI18n('/labels/contact/en', 'GET', {}, AUTHED_CALLER());
            expect(result.handled).toBe(true);
            expect(result.response?.status).toBe(200);
            // Entries are objects carrying help/options, per
            // `GetFieldLabelsResponseSchema` — not the bare strings both
            // surfaces used to emit against it (#3847).
            expect(result.response?.body?.data?.labels).toEqual({
                first_name: { label: 'First Name' },
                email: { label: 'Email', help: 'Primary address' },
                status: { label: 'Status', options: { open: 'Open' } },
            });
        });

        it('returns {} for an object the locale does not translate, without throwing', async () => {
            delete mockI18nService.getFieldLabels;
            mockI18nService.getTranslations.mockReturnValue({
                objects: { contact: { fields: { email: { label: 'Email' } } } },
            });

            const result = await dispatcher.handleI18n('/labels/account/en', 'GET', {}, AUTHED_CALLER());
            expect(result.handled).toBe(true);
            expect(result.response?.status).toBe(200);
            expect(result.response?.body?.data?.labels).toEqual({});
        });

        it('should return 501 when i18n service is not available', async () => {
            (kernel as any).getService = vi.fn().mockResolvedValue(null);
            (kernel as any).services = new Map();

            const result = await dispatcher.handleI18n('/locales', 'GET', {}, AUTHED_CALLER());
            expect(result.handled).toBe(true);
            expect(result.response?.status).toBe(501);
        });

        it('should return unhandled for non-GET methods', async () => {
            const result = await dispatcher.handleI18n('/locales', 'POST', {}, AUTHED_CALLER());
            expect(result.handled).toBe(false);
        });

        it('should dispatch /i18n routes via dispatch()', async () => {
            signInDispatchCaller(dispatcher);
            const result = await dispatcher.dispatch('GET', '/i18n/locales', undefined, {}, { request: {} });
            expect(result.handled).toBe(true);
            expect(result.response?.body?.data?.locales.map((l: any) => l.code)).toEqual(['en', 'zh-Hans', 'ja']);
        });

        it('should resolve locale via fallback (zh → zh-CN) for translations', async () => {
            // Override mock to be locale-aware: only 'zh-CN' has data, 'zh' returns empty
            mockI18nService.getTranslations = vi.fn().mockImplementation((locale: string) => {
                if (locale === 'zh-CN') return { 'o.task.label': '任务' };
                return {};
            });

            const result = await dispatcher.handleI18n('/translations/zh', 'GET', {}, AUTHED_CALLER());
            expect(result.handled).toBe(true);
            expect(result.response?.status).toBe(200);
            const data = result.response?.body?.data;
            expect(data.locale).toBe('zh-CN');
            expect(data.requestedLocale).toBe('zh');
            expect(data.translations).toEqual({ 'o.task.label': '任务' });
        });

        it('should resolve locale via case-insensitive fallback (ZH-CN → zh-CN) for translations', async () => {
            // Override mock to be locale-aware: 'ZH-CN' returns empty, 'zh-CN' has data
            mockI18nService.getTranslations = vi.fn().mockImplementation((locale: string) => {
                if (locale === 'zh-CN') return { 'o.task.label': '任务' };
                return {};
            });

            const result = await dispatcher.handleI18n('/translations/ZH-CN', 'GET', {}, AUTHED_CALLER());
            expect(result.handled).toBe(true);
            expect(result.response?.status).toBe(200);
            const data = result.response?.body?.data;
            expect(data.locale).toBe('zh-CN');
            expect(data.translations).toEqual({ 'o.task.label': '任务' });
        });
    });

    // ═══════════════════════════════════════════════════════════════
    // Discovery ↔ Handler i18n consistency
    // ═══════════════════════════════════════════════════════════════

    describe('discovery-handler i18n consistency', () => {
        it('should report i18n as available in discovery when service is registered', async () => {
            const mockI18nService = {
                getLocales: vi.fn().mockReturnValue(['en', 'zh-CN', 'ja']),
                getTranslations: vi.fn().mockReturnValue({}),
                getDefaultLocale: vi.fn().mockReturnValue('en'),
            };

            (kernel as any).getService = vi.fn().mockImplementation((name: string) => {
                if (name === 'i18n') return mockI18nService;
                return null;
            });

            const info = await dispatcher.getDiscoveryInfo('/api/v1');
            expect(info.services.i18n.enabled).toBe(true);
            expect(info.services.i18n.status).toBe('available');
            expect(info.routes.i18n).toBe('/api/v1/i18n');
            expect(info.capabilities.i18n.enabled).toBe(true);
        });

        it.each([
            ['a language somebody set', async () => ({ value: 'zh-CN', source: 'env' }), 'zh-CN'],
            ['CONTROL: the setting nobody touched', async () => ({ value: 'en-US', source: 'default' }), 'en'],
            ['a settings read that fails', async () => { throw new Error('store down'); }, 'en'],
        ])('[#47341] locale.default is the Localization setting, then the app default: %s', async (_name, get, expected) => {
            const i18n = {
                getLocales: () => ['en', 'zh-CN'],
                getTranslations: () => ({}),
                getDefaultLocale: () => 'en',
            };
            (kernel as any).getService = vi.fn().mockImplementation((name: string) =>
                name === 'i18n' ? i18n : name === 'settings' ? { get } : null);
            const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
            try {
                const info = await dispatcher.getDiscoveryInfo('/api/v1');
                expect(info.locale).toEqual({ default: expected, supported: ['en', 'zh-CN'], timezone: 'UTC' });
            } finally {
                warn.mockRestore();
            }
        });

        it('should report i18n as unavailable in discovery when service is not registered', async () => {
            (kernel as any).getService = vi.fn().mockResolvedValue(null);
            (kernel as any).services = new Map();

            const info = await dispatcher.getDiscoveryInfo('/api/v1');
            expect(info.services.i18n.enabled).toBe(false);
            expect(info.services.i18n.status).toBe('unavailable');
            expect(info.routes.i18n).toBeUndefined();
            expect(info.capabilities.i18n.enabled).toBe(false);
        });

        // [#4093 follow-up] Discovery's remedy line must name a package that can
        // actually be installed. It used to be templated from the slot name
        // (`Install a ${slot} plugin to enable`), which named nothing real for
        // `ai` / `search` / `workflow` and got it wrong wherever the package is
        // not called after its slot. Both builders now read one table.
        describe('unavailable slots name a real remedy (#4093 follow-up)', () => {
            beforeEach(() => {
                (kernel as any).getService = vi.fn().mockResolvedValue(null);
                (kernel as any).services = new Map();
            });

            it('names the actual package, including where the name differs from the slot', async () => {
                const info = await dispatcher.getDiscoveryInfo('/api/v1');
                // service-messaging fills `notification` — the case a
                // name-derived guess can never get right.
                expect(info.services.notification.message).toBe('Install @objectstack/service-messaging to enable');
                expect(info.services.auth.message).toBe('Install @objectstack/plugin-auth to enable');
                expect(info.services.storage.message).toBe('Install @objectstack/service-storage to enable');
            });

            it('mirrors the storage row verbatim under the deprecated file-storage alias key (#9683)', async () => {
                // Existing consumers (objectui's console endpoint catalog)
                // read the 'file-storage' services key; the alias key must
                // stay byte-equal to the canonical row until it retires at the
                // next major.
                const info = await dispatcher.getDiscoveryInfo('/api/v1');
                expect(info.services['file-storage']).toEqual(info.services.storage);
            });

            it('says nothing ships rather than naming a package that does not exist', async () => {
                const info = await dispatcher.getDiscoveryInfo('/api/v1');
                // `workflow` left this list with its slot (#4451, v17).
                for (const slot of ['ai', 'search'] as const) {
                    expect(info.services[slot].message, `services.${slot}.message`).not.toMatch(/Install/);
                    expect(info.services[slot].message, `services.${slot}.message`).toContain(slot);
                }
            });

            it('reports no entry at all for the retired workflow slot (#4451)', async () => {
                const info = await dispatcher.getDiscoveryInfo('/api/v1');
                expect(info.services).not.toHaveProperty('workflow');
                expect(info.routes).not.toHaveProperty('workflow');
                expect(info.capabilities).not.toHaveProperty('workflow');
            });

            it('never emits the old slot-name-derived template', async () => {
                const info = await dispatcher.getDiscoveryInfo('/api/v1');
                for (const [slot, entry] of Object.entries(info.services as Record<string, any>)) {
                    if (typeof entry?.message !== 'string') continue;
                    expect(entry.message, `services.${slot}.message`).not.toMatch(/Install a .+ plugin to enable/);
                }
            });

            it('gives the same remedy as the metadata-protocol builder', async () => {
                const { ObjectStackProtocolImplementation } = await import('@objectstack/metadata-protocol');
                const fromProtocol = (await new ObjectStackProtocolImplementation(
                    mockObjectQL as any,
                    () => new Map<string, any>(),
                ).getDiscovery()).services;
                const fromDispatcher = (await dispatcher.getDiscoveryInfo('/api/v1')).services as Record<string, any>;

                // Every slot both builders report must carry the same remedy —
                // two hosts telling a consumer to install different things is
                // the drift #4089/#4130 closed for `metadata` and `data`.
                for (const slot of Object.keys(fromProtocol)) {
                    const mine = fromDispatcher[slot];
                    if (!mine || mine.enabled !== false) continue;
                    expect(mine.message, `services.${slot}.message parity`).toBe((fromProtocol as any)[slot].message);
                }
            });
        });

        it('should detect i18n via getServiceAsync (async factory) in discovery', async () => {
            const mockI18nService = {
                getLocales: vi.fn().mockReturnValue(['en', 'fr']),
                getTranslations: vi.fn().mockReturnValue({}),
                getDefaultLocale: vi.fn().mockReturnValue('fr'),
            };

            // Service NOT in sync map, only accessible via async factory
            (kernel as any).services = new Map();
            (kernel as any).getServiceAsync = vi.fn().mockImplementation(async (name: string) => {
                if (name === 'i18n') return mockI18nService;
                return null;
            });

            const info = await dispatcher.getDiscoveryInfo('/api/v1');
            expect(info.services.i18n.enabled).toBe(true);
            expect(info.services.i18n.status).toBe('available');

            // Handler should also find it
            const result = await dispatcher.handleI18n('/locales', 'GET', {}, AUTHED_CALLER());
            expect(result.handled).toBe(true);
            expect(result.response?.status).toBe(200);
            expect(result.response?.body?.data?.locales.map((l: any) => l.code)).toEqual(['en', 'fr']);
        });

        it('should populate locale from actual i18n service', async () => {
            const mockI18nService = {
                getLocales: vi.fn().mockReturnValue(['en', 'zh-CN', 'ja']),
                getTranslations: vi.fn().mockReturnValue({}),
                getDefaultLocale: vi.fn().mockReturnValue('zh-CN'),
            };

            (kernel as any).getService = vi.fn().mockImplementation((name: string) => {
                if (name === 'i18n') return mockI18nService;
                return null;
            });

            const info = await dispatcher.getDiscoveryInfo('/api/v1');
            expect(info.locale.default).toBe('zh-CN');
            expect(info.locale.supported).toEqual(['en', 'zh-CN', 'ja']);
        });

        it('should use default locale when i18n service is not available', async () => {
            (kernel as any).getService = vi.fn().mockResolvedValue(null);
            (kernel as any).services = new Map();

            const info = await dispatcher.getDiscoveryInfo('/api/v1');
            expect(info.locale.default).toBe('en');
            expect(info.locale.supported).toEqual(['en']);
            expect(info.locale.timezone).toBe('UTC');
        });

        it('should ensure discovery and dispatch are consistent for root path', async () => {
            const mockI18nService = {
                getLocales: vi.fn().mockReturnValue(['en']),
                getTranslations: vi.fn().mockReturnValue({}),
                getDefaultLocale: vi.fn().mockReturnValue('en'),
            };

            (kernel as any).getService = vi.fn().mockImplementation((name: string) => {
                if (name === 'i18n') return mockI18nService;
                return null;
            });

            // Dispatch to root should return the same discovery data
            const result = await dispatcher.dispatch('GET', '', undefined, {}, { request: {} });
            expect(result.handled).toBe(true);
            const data = result.response?.body?.data;
            expect(data.services.i18n.enabled).toBe(true);
            expect(data.locale.default).toBe('en');
        });
    });

    // ═══════════════════════════════════════════════════════════════
    // Honest capabilities — ADR-0076 D12 (#2462)
    // ═══════════════════════════════════════════════════════════════

    describe('discovery honest capabilities (D12)', () => {
        it('never advertises a /realtime route and reports a registered realtime service as degraded', async () => {
            (kernel as any).getService = vi.fn().mockImplementation((name: string) => {
                if (name === 'realtime') return { publish: vi.fn(), subscribe: vi.fn() };
                return null;
            });

            const info = await dispatcher.getDiscoveryInfo('/api/v1');

            // No HTTP/WS surface exists — a discovery-advertised route would 404.
            expect(info.routes.realtime).toBeUndefined();
            expect(info.capabilities.websockets.enabled).toBe(false);
            // [#14646] `enabled` is `false`: `realtime` is a CHANNEL SLOT, so
            // the field is `isSubscribableChannel` (handlerReady AND a route),
            // not "the slot is filled". It read `true` beside this entry's own
            // "no HTTP/WS surface is mounted" message — both true, one field,
            // two meanings — and a client keying on it subscribed to nothing.
            // `status: 'degraded'` still says the slot IS occupied. Full pins:
            // `discovery-realtime-channel.pin.test.ts`.
            expect(info.services.realtime.enabled).toBe(false);
            expect(info.services.realtime.status).toBe('degraded');
            expect(info.services.realtime.handlerReady).toBe(false);
            // …and a /realtime request indeed has no handler
            const result = await dispatcher.dispatch('POST', '/realtime/subscribe', {}, {}, { request: {} });
            expect(result.response?.status).toBe(404);
        });

        it('reports realtime as unavailable when no service is registered', async () => {
            (kernel as any).getService = vi.fn().mockResolvedValue(null);
            (kernel as any).services = new Map();

            const info = await dispatcher.getDiscoveryInfo('/api/v1');
            expect(info.routes.realtime).toBeUndefined();
            expect(info.services.realtime.enabled).toBe(false);
            expect(info.services.realtime.status).toBe('unavailable');
        });

        it('reports a stub-marked service as stub, never available', async () => {
            (kernel as any).getService = vi.fn().mockImplementation((name: string) => {
                if (name === 'ai') return { __serviceInfo: { status: 'stub', message: 'Development stub — not a production implementation' }, chat: vi.fn() };
                return null;
            });

            const info = await dispatcher.getDiscoveryInfo('/api/v1');
            expect(info.services.ai.enabled).toBe(true);
            expect(info.services.ai.status).toBe('stub');
            expect(info.services.ai.handlerReady).toBe(false);
            expect(info.services.ai.message).toContain('stub');
        });

        it('reports a __serviceInfo-marked fallback with its declared status and message', async () => {
            (kernel as any).getService = vi.fn().mockImplementation((name: string) => {
                if (name === 'analytics') return {
                    __serviceInfo: { status: 'degraded', handlerReady: true, message: 'Lightweight fallback' },
                    query: vi.fn(),
                };
                return null;
            });

            const info = await dispatcher.getDiscoveryInfo('/api/v1');
            expect(info.services.analytics.enabled).toBe(true);
            expect(info.services.analytics.status).toBe('degraded');
            expect(info.services.analytics.handlerReady).toBe(true);
            expect(info.services.analytics.message).toBe('Lightweight fallback');
            // Route stays advertised — the fallback genuinely serves it.
            expect(info.routes.analytics).toBe('/api/v1/analytics');
        });

        // [#4000] The other half of the same marker: a stub occupying the
        // analytics slot must not have its route advertised, because the
        // dispatcher now answers it with the empty-slot 404. Reporting the
        // service itself stays maximally informative — `stub` /
        // `handlerReady: false` says more than `unavailable` would.
        it('stops advertising the analytics route for a stub, while still reporting it as a stub', async () => {
            (kernel as any).getService = vi.fn().mockImplementation((name: string) =>
                name === 'analytics' ? { __serviceInfo: { status: 'stub' }, query: vi.fn() } : null,
            );

            const info = await dispatcher.getDiscoveryInfo('/api/v1');
            expect(info.routes.analytics).toBeUndefined();
            expect(info.capabilities.analytics.enabled).toBe(false);
            expect(info.services.analytics.enabled).toBe(true);
            expect(info.services.analytics.status).toBe('stub');
            expect(info.services.analytics.handlerReady).toBe(false);
            // …and the advertisement matches what the route actually does:
            // `handled: false`, which the caller answers with the 404 — for a
            // signed-in caller; an anonymous one is refused first (#21061).
            signInDispatchCaller(dispatcher);
            const result = await dispatcher.dispatch('POST', '/analytics/query', { cube: 'leads', measures: ['count'] }, {}, { request: {} });
            expect(result.handled).toBe(false);
        });

        it('keeps reporting unmarked services as available', async () => {
            // Was pinned on `workflow` until that slot retired (#4451, v17);
            // `auth` exercises the same unmarked-service path.
            (kernel as any).getService = vi.fn().mockImplementation((name: string) => {
                if (name === 'auth') return { validateToken: vi.fn() };
                return null;
            });

            const info = await dispatcher.getDiscoveryInfo('/api/v1');
            expect(info.services.auth.enabled).toBe(true);
            expect(info.services.auth.status).toBe('available');
            expect(info.services.auth.handlerReady).toBe(true);
        });

        // ── The `metadata` slot: computed, not hardcoded (#4089) ──────────────
        //
        // This entry used to be a fixed `degraded` + "In-memory registry; DB
        // persistence pending" whatever filled the slot, so it was wrong for
        // every stack with a persisted registry — and it was the exact reverse
        // of metadata-protocol's hardcoded `available`, which was wrong for
        // every stack running the kernel's in-memory fallback.

        it('reports the kernel in-memory metadata fallback as degraded, with the fallback\'s own message', async () => {
            const { createMemoryMetadata } = await import('@objectstack/core');
            const fallback = createMemoryMetadata();
            (kernel as any).getService = vi.fn().mockImplementation((name: string) =>
                name === 'metadata' ? fallback : null,
            );

            const info = await dispatcher.getDiscoveryInfo('/api/v1');
            expect(info.services.metadata.enabled).toBe(true);
            expect(info.services.metadata.status).toBe('degraded');
            expect(info.services.metadata.message).toContain('no persistence');
            // `handlerReady` is about the route, not the service: `/meta` is
            // served by the protocol on every host, so a degraded service in
            // this slot does not unmount it.
            expect(info.services.metadata.handlerReady).toBe(true);
            expect(info.routes.metadata).toBe('/api/v1/meta');
        });

        it('reports an unmarked metadata service as available, with no stale "persistence pending" message', async () => {
            (kernel as any).getService = vi.fn().mockImplementation((name: string) =>
                name === 'metadata' ? { register: vi.fn(), get: vi.fn(), list: vi.fn() } : null,
            );

            const info = await dispatcher.getDiscoveryInfo('/api/v1');
            expect(info.services.metadata.status).toBe('available');
            expect(info.services.metadata.message).toBeUndefined();
            expect(info.services.metadata.handlerReady).toBe(true);
        });

        it('answers the metadata slot identically to the metadata-protocol builder', async () => {
            const [{ createMemoryMetadata }, { ObjectStackProtocolImplementation }] = await Promise.all([
                import('@objectstack/core'),
                import('@objectstack/metadata-protocol'),
            ]);
            // One service instance, both builders — the two used to give this
            // very object opposite verdicts (`degraded` here, `available` there).
            const fallback = createMemoryMetadata();
            (kernel as any).getService = vi.fn().mockImplementation((name: string) =>
                name === 'metadata' ? fallback : null,
            );

            const fromDispatcher = (await dispatcher.getDiscoveryInfo('/api/v1')).services.metadata;
            const fromProtocol = (await new ObjectStackProtocolImplementation(
                mockObjectQL as any,
                () => new Map<string, any>([['metadata', fallback]]),
            ).getDiscovery()).services.metadata;

            expect(fromDispatcher.status).toBe(fromProtocol.status);
            expect(fromDispatcher.handlerReady).toBe(fromProtocol.handlerReady);
            expect(fromDispatcher.message).toBe(fromProtocol.message);
            expect(fromDispatcher.route).toBe(fromProtocol.route);
        });

        // ── The `data` slot: the same hardcode, one degree weaker (#4130) ─────
        //
        // `available` / `handlerReady: true` was true here only by a convention
        // in another package (ObjectQL is the slot's only producer, and
        // plugin-dev always loads it as a child so its `data` stub never lands).
        // These pin the computation that replaces the convention.

        it('keeps reporting a real (unmarked) data engine as available — the hardcode it replaces', async () => {
            (kernel as any).getService = vi.fn().mockImplementation((name: string) =>
                name === 'data' ? mockObjectQL : null,
            );

            const info = await dispatcher.getDiscoveryInfo('/api/v1');
            expect(info.services.data.enabled).toBe(true);
            expect(info.services.data.status).toBe('available');
            expect(info.services.data.handlerReady).toBe(true);
            expect(info.services.data.route).toBe('/api/v1/data');
            expect(info.services.data.provider).toBe('kernel');
            expect(info.services.data.message).toBeUndefined();
        });

        it('reports plugin-dev\'s data stub as a stub with no ready handler, not as a query engine', async () => {
            // The real marker plugin-dev attaches (DEV_STUB_SELF_INFO.data):
            // `stub` with no explicit handlerReady, which readServiceSelfInfo
            // defaults to false.
            const devDataStub = {
                __serviceInfo: {
                    status: 'stub',
                    message: 'Dev stub — find() always returns [], insert() mints an id and stores nothing. Register ObjectQLPlugin for a real engine.',
                },
                find: vi.fn().mockResolvedValue([]),
                insert: vi.fn().mockResolvedValue({ id: 'x' }),
            };
            (kernel as any).getService = vi.fn().mockImplementation((name: string) =>
                name === 'data' ? devDataStub : null,
            );

            const info = await dispatcher.getDiscoveryInfo('/api/v1');
            expect(info.services.data.status).toBe('stub');
            expect(info.services.data.handlerReady).toBe(false);
            expect(info.services.data.message).toContain('ObjectQLPlugin');
        });

        it('answers the data slot identically to the metadata-protocol builder', async () => {
            const { ObjectStackProtocolImplementation } = await import('@objectstack/metadata-protocol');
            const degradedData = {
                __serviceInfo: { status: 'degraded', message: 'read-only engine' },
                find: vi.fn().mockResolvedValue([]),
            };
            (kernel as any).getService = vi.fn().mockImplementation((name: string) =>
                name === 'data' ? degradedData : null,
            );

            const fromDispatcher = (await dispatcher.getDiscoveryInfo('/api/v1')).services.data;
            const fromProtocol = (await new ObjectStackProtocolImplementation(
                mockObjectQL as any,
                () => new Map<string, any>([['data', degradedData]]),
            ).getDiscovery()).services.data;

            expect(fromDispatcher.status).toBe(fromProtocol.status);
            expect(fromDispatcher.handlerReady).toBe(fromProtocol.handlerReady);
            expect(fromDispatcher.message).toBe(fromProtocol.message);
            expect(fromDispatcher.route).toBe(fromProtocol.route);
        });

        // ── The class-wide gate (#3898): the fake INVENTORY, not spot checks ──
        //
        // Everything above pins one slot each. This iterates the actual list of
        // in-memory fallbacks the kernel auto-registers — CORE_FALLBACK_FACTORIES
        // is the complete fake inventory now that plugin-dev's stub table is
        // retired (ADR-0115) and the third marker kind, `_fallback`, was
        // eliminated rather than recognized (#4058 step 1) — and registers each
        // product into its own slot: discovery must never call any of them
        // `available`. Table-driven so the next fallback added to the table is
        // gated the day it lands; this class of hole recurs with every new
        // fallback. cache/queue/job had no per-slot pin before this — dropping
        // their occupant argument (`svcAvailable(…, svc)` then,
        // `svcInProcess(slot, svc)` since #4318), the exact #4130 regression
        // shape, was test-invisible.

        it('reports every CORE_FALLBACK_FACTORIES product as degraded, never available (#3898)', async () => {
            const { CORE_FALLBACK_FACTORIES, createMemoryJob } = await import('@objectstack/core');
            expect(Object.keys(CORE_FALLBACK_FACTORIES).length).toBeGreaterThan(0);

            // [#10746] `job` came OFF the pre-injection list (a fallback must
            // not fake capability), but `createMemoryJob` stays exported for
            // deliberate registration — so its product stays in THIS gate's
            // inventory: however it reaches a slot, discovery must never call
            // it `available`.
            const inventory = { ...CORE_FALLBACK_FACTORIES, job: createMemoryJob };
            for (const [slot, factory] of Object.entries(inventory)) {
                const fallback = factory();
                (kernel as any).getService = vi.fn().mockImplementation((n: string) => (n === slot ? fallback : null));
                (kernel as any).services = new Map([[slot, fallback]]);

                const info = await dispatcher.getDiscoveryInfo('/api/v1');
                const reported = (info.services as Record<string, any>)[slot];
                expect(reported, `services.${slot}`).toBeDefined();
                expect(reported.enabled, `services.${slot}.enabled`).toBe(true);
                expect(reported.status, `services.${slot}.status`).toBe('degraded');
                expect(reported.message, `services.${slot}.message`).toBeTruthy();
            }
        });

        // ── Kernel-internal slots (#4318): no route, handlerReady is the fact ──
        //
        // service-cache/-queue/-job mount no HTTP routes — the slots are
        // in-process contracts, so no route is ever advertised for them and
        // `handlerReady` is `false` as a fact, not a proxy. `svcAvailable`
        // used to claim `handlerReady: true` for an unmarked occupant here — a
        // handler that does not exist. The status stays `available` for an
        // unmarked real implementation: "no HTTP surface" is not reduced
        // capability for an in-process contract (contrast realtime).
        it('reports unmarked cache/queue/job occupants available with no route and handlerReady false (#4318)', async () => {
            for (const slot of ['cache', 'queue', 'job']) {
                const svc = { /* real, unmarked */ };
                (kernel as any).getService = vi.fn().mockImplementation((n: string) => (n === slot ? svc : null));
                (kernel as any).services = new Map([[slot, svc]]);

                const info = await dispatcher.getDiscoveryInfo('/api/v1');
                const reported = (info.services as Record<string, any>)[slot];
                expect(reported.enabled, `services.${slot}.enabled`).toBe(true);
                expect(reported.status, `services.${slot}.status`).toBe('available');
                expect(reported.handlerReady, `services.${slot}.handlerReady`).toBe(false);
                expect(reported.route, `services.${slot}.route`).toBeUndefined();
                expect(reported.message, `services.${slot}.message`).toContain('no HTTP surface');
            }
        });

        it('answers the cache/queue/job slots identically to the metadata-protocol builder (#4318)', async () => {
            const { ObjectStackProtocolImplementation } = await import('@objectstack/metadata-protocol');
            const { CORE_FALLBACK_FACTORIES, createMemoryJob } = await import('@objectstack/core');

            // [#10746] `job` is no longer ON the pre-injection map, but its
            // factory stays exported and explicitly registrable, so the slot
            // keeps both occupant shapes here.
            const factoryFor = (slot: string) =>
                slot === 'job' ? createMemoryJob : CORE_FALLBACK_FACTORIES[slot];
            for (const slot of ['cache', 'queue', 'job']) {
                // Both shapes an occupant can take: a real (unmarked) service
                // and the self-describing in-memory fallback.
                for (const svc of [{}, factoryFor(slot)()]) {
                    (kernel as any).getService = vi.fn().mockImplementation((n: string) => (n === slot ? svc : null));
                    (kernel as any).services = new Map([[slot, svc]]);

                    const fromDispatcher = ((await dispatcher.getDiscoveryInfo('/api/v1')).services as Record<string, any>)[slot];
                    const fromProtocol = (await new ObjectStackProtocolImplementation(
                        mockObjectQL as any,
                        () => new Map<string, any>([[slot, svc]]),
                    ).getDiscovery()).services[slot];

                    expect(fromDispatcher.status, `${slot}.status`).toBe(fromProtocol.status);
                    expect(fromDispatcher.handlerReady, `${slot}.handlerReady`).toBe(fromProtocol.handlerReady);
                    expect(fromDispatcher.message, `${slot}.message`).toBe(fromProtocol.message);
                    expect(fromDispatcher.route, `${slot}.route`).toBe(fromProtocol.route);
                }
            }
        });

        // ── `search`: the one slot of the #4318 shape it did not reach (#7939) ──
        //
        // `svcAvailable(undefined, undefined, searchSvc)` defaulted an unmarked
        // occupant to `handlerReady: true` — a lie by this very map's own
        // contract (stated above `svcAvailable`'s definition): the dispatcher
        // has NO `/search` route (no `route-ledger.ts` entry, no branch here,
        // `route` is always `undefined`), so "the handler is ready" cannot be
        // true. Latent until now because `CORE_SERVICE_PROVIDER['search']` is
        // `null` — nothing registers this slot anywhere — so the fixture below
        // fills it explicitly; without that the assertion would be vacuous.
        it('reports an unmarked search occupant with no route and handlerReady false, not true (#7939)', async () => {
            const searchSvc = { /* real, unmarked ISearchService-shaped occupant */
                index: vi.fn(), remove: vi.fn(), search: vi.fn(),
            };
            (kernel as any).getService = vi.fn().mockImplementation((n: string) => (n === 'search' ? searchSvc : null));
            (kernel as any).services = new Map([['search', searchSvc]]);

            const info = await dispatcher.getDiscoveryInfo('/api/v1');
            // Cast like the #4318 cache/queue/job tests above: `svcInProcess`'s
            // return type carries no `route` key at all (route-less by
            // construction), so a direct `info.services.search.route` read
            // does not typecheck against the narrowed union.
            const reported = (info.services as Record<string, any>).search;
            expect(reported.enabled, 'services.search.enabled').toBe(true);
            expect(reported.status, 'services.search.status').toBe('available');
            expect(reported.handlerReady, 'services.search.handlerReady').toBe(false);
            expect(reported.route, 'services.search.route').toBeUndefined();
            // The remedy string is search's OWN wording, not the shared
            // cache/queue/job "Kernel-internal service" sentence — a search
            // engine is an external occupant with no dispatcher surface, not a
            // kernel-managed one, so reusing that sentence would misdescribe it.
            expect(reported.message, 'services.search.message').not.toContain('Kernel-internal');
            expect(reported.message, 'services.search.message').toMatch(/no HTTP route/i);
            expect(reported.message, 'services.search.message').toContain('capabilities.search');
        });

        it('reports a self-describing search occupant (e.g. a dev stub) with its own status, still handlerReady false (#7939)', async () => {
            const stubSearch = {
                __serviceInfo: { status: 'stub', message: 'Development stub — no real search backend' },
                index: vi.fn(), remove: vi.fn(), search: vi.fn(),
            };
            (kernel as any).getService = vi.fn().mockImplementation((n: string) => (n === 'search' ? stubSearch : null));
            (kernel as any).services = new Map([['search', stubSearch]]);

            const info = await dispatcher.getDiscoveryInfo('/api/v1');
            expect(info.services.search.enabled).toBe(true);
            expect(info.services.search.status).toBe('stub');
            expect(info.services.search.handlerReady).toBe(false);
            expect(info.services.search.message).toContain('no real search backend');
        });
    });

    // ═══════════════════════════════════════════════════════════════
    // [#4058] handlerReady across the REST of the service domains
    //
    // #4000 executed ADR-0076 D12 conclusion 3 for `analytics` alone; the other
    // domains kept gating on "is the slot occupied", so a self-declared stub in
    // any of them was still called like a real implementation. These pin the
    // class-wide rule and, just as importantly, its limit: `degraded` — an
    // implementation that really serves with reduced capability — is NOT
    // affected. A single predicate decides both (`service-serveable.ts`), so the
    // route/feature advertisement and the handler cannot disagree.
    // ═══════════════════════════════════════════════════════════════

    describe('handlerReady gating across service domains (D12 / #4058)', () => {
        /** A fake that fabricates: every method answers, none does the work. */
        const stubbed = (methods: Record<string, any>) => ({
            __serviceInfo: { status: 'stub', message: 'dev fake' },
            ...methods,
        });
        /** A fake that really does the work in memory — `handlerReady` defaults true. */
        const degraded = (methods: Record<string, any>) => ({
            __serviceInfo: { status: 'degraded', message: 'in-memory' },
            ...methods,
        });

        const serveOnly = (name: string, svc: unknown) => {
            (kernel as any).getService = vi.fn().mockImplementation((n: string) => (n === name ? svc : null));
            (kernel as any).services = new Map([[name, svc]]);
        };

        // The sharpest case in the class: `execute` reported `{ success: true }`
        // for a flow that never ran, and the domain served it as a 200 — a
        // caller (or an agent) read "flow executed" off nothing happening.
        it('/automation — a stub slot is an empty slot, and is never called', async () => {
            // Held as a local so the assertion below reads a typed mock — the
            // `stubbed()` spread types its members away (the TS2339 debt this
            // file's siblings still carry in `test-typecheck-debt.json`).
            const getFlowRuntimeStates = vi.fn().mockReturnValue([]);
            const stub = stubbed({
                execute: vi.fn().mockResolvedValue({ success: true, output: undefined, durationMs: 0 }),
                trigger: vi.fn().mockResolvedValue({ success: true }),
                getFlowRuntimeStates,
                registerFlow: vi.fn(),
            });
            serveOnly('automation', stub);

            // [#4093 follow-up] The answer is 501 now, not `handled: false`.
            // What this test pins is unchanged and is the part that matters:
            // the stub is NEVER CALLED, so nothing can read "flow executed"
            // off a flow that never ran.
            // [#10145] The caller is per row now. `POST /` is a DEFINITION
            // write and demands `manage_metadata`, whose gate sits ahead of the
            // service probe deliberately — so an unentitled caller stops at a
            // 403 and never reaches the 501 this row exists to pin. Giving that
            // one row the capability keeps the row measuring what it is named
            // after; the execution rows keep the ordinary caller, which is
            // exactly the scope line #10145 drew.
            // [#19543] The GET row reads `/_status`: the flow list at `GET /`
            // is retired, and a row naming it would pin a route nobody serves.
            const rows = [
                ['_status', 'GET', AUTHED_CALLER],
                ['', 'POST', FLOW_AUTHOR],
                ['trigger/x', 'POST', AUTHED_CALLER],
                ['x/trigger', 'POST', AUTHED_CALLER],
            ] as const;
            for (const [path, method, caller] of rows) {
                const result = await dispatcher.handleAutomation(path, method, { name: 'x' }, caller());
                expect(result.response?.status, `${method} /automation/${path}`).toBe(501);
            }
            expect(stub.execute).not.toHaveBeenCalled();
            expect(stub.trigger).not.toHaveBeenCalled();
            expect(getFlowRuntimeStates).not.toHaveBeenCalled();
            expect(stub.registerFlow).not.toHaveBeenCalled();
        });

        it('/automation — a degraded engine keeps serving', async () => {
            const svc = degraded({ getFlowRuntimeStates: vi.fn().mockReturnValue([{ name: 'flow_a', enabled: true, bound: true }]) });
            serveOnly('automation', svc);

            const result = await dispatcher.handleAutomation('_status', 'GET', {}, AUTHED_CALLER());
            expect(result.handled).toBe(true);
            expect(result.response?.body?.data?.flows).toEqual([{ name: 'flow_a', enabled: true, bound: true }]);
        });

        // [#4087] The two `/storage` cases this block carried are gone with the
        // domain. Gating the bridge was correct as far as it went, but the
        // thing being gated could not serve a request either way: it called
        // `upload(key, data, options?)` as `upload(file, { request })`. The
        // "degraded store keeps serving" case is the shape of the problem —
        // asserting a 200 off `upload` mocked to resolve `{ key }`, a return
        // value the contract (`Promise<void>`) does not have. `storage`
        // (spelled `file-storage` before #9683)
        // keeps its slot and its `handlerReady` gate on the ADVERTISEMENT
        // (`routes.storage`, pinned in the discovery block above); what it no
        // longer has is a dispatcher handler to gate.

        it('/i18n — a stub slot answers the not-available 501; a degraded provider serves', async () => {
            const stub = stubbed({ getLocales: vi.fn().mockReturnValue(['xx']) });
            serveOnly('i18n', stub);
            const stubResult = await dispatcher.handleI18n('/locales', 'GET', {}, AUTHED_CALLER());
            expect(stubResult.response?.status).toBe(501);
            expect(stub.getLocales).not.toHaveBeenCalled();

            const svc = degraded({
                getLocales: vi.fn().mockReturnValue(['en']),
                getDefaultLocale: vi.fn().mockReturnValue('en'),
            });
            serveOnly('i18n', svc);
            const okResult = await dispatcher.handleI18n('/locales', 'GET', {}, AUTHED_CALLER());
            expect(okResult.response?.status).toBe(200);
            expect(svc.getLocales).toHaveBeenCalled();
        });

        // The inbox surface was already protected by accident — the `listInbox`
        // duck-type kept `send`-only fakes out. Now it is protected on purpose,
        // so a stub that grows a `listInbox` stays out too.
        it('/notifications — a stub slot is an empty slot even when it implements listInbox', async () => {
            const stub = stubbed({
                listInbox: vi.fn().mockResolvedValue({ messages: [] }),
                send: vi.fn().mockResolvedValue({ success: true, messageId: 'x' }),
            });
            serveOnly('notification', stub);

            const result = await dispatcher.handleNotification('', 'GET', undefined, {}, {
                request: {}, executionContext: { userId: 'usr_1' },
            } as any);
            expect(result.response?.status).toBe(501);
            expect(stub.listInbox).not.toHaveBeenCalled();
        });

        // Being truthy, a stub used to fall through to the `!routes` 503 — which
        // reads as a fault AND loses the empty-list courtesy the console's
        // per-navigation `GET /ai/agents` poll depends on. Treating it as an
        // empty slot restores both.
        it('/ai — a stub slot 501s per route and keeps the /ai/agents empty list', async () => {
            const stub = stubbed({ chat: vi.fn(), listModels: vi.fn() });
            serveOnly('ai', stub);

            // [#7653] Authenticated — the same principal the `/notifications`
            // stub-slot case above passes, and for the same reason. What this
            // test pins is that a STUB slot degrades like an empty one; the
            // anonymous gate is a separate axis, and since #7653 it is consulted
            // before these capability answers, so an empty context would now
            // measure the 401 instead of the degradation.
            const authed = { request: {}, executionContext: { userId: 'usr_1' } };
            const chat = await dispatcher.handleAI('/ai/chat', 'POST', { messages: [] }, {}, authed);
            expect(chat.handled).toBe(true);
            expect(chat.response?.status).toBe(501);
            expect(stub.chat).not.toHaveBeenCalled();

            const agents = await dispatcher.handleAI('/ai/agents', 'GET', undefined, {}, authed);
            expect(agents.handled).toBe(true);
            expect(agents.response?.status).toBe(200);
            // #4053 enveloped this body while #4058 was in flight. The courtesy
            // this test pins is unchanged — an empty list rather than a fault —
            // it just travels under `data` now. `AiAgentsResponseSchema`'s
            // `{ agents }` is RELOCATED, not flattened to the bare array, so
            // `client.ai.agents.list()` still reads `.agents` off what
            // `unwrapResponse` returns. Cloud's `service-ai` — the route's other
            // producer — answers the same shape (cloud#929).
            expect(agents.response?.body).toEqual({ success: true, data: { agents: [] }, meta: undefined });
            expect(agents.response?.body?.agents).toBeUndefined();
        });

        // Discovery must say exactly what the domains do — one predicate feeds
        // both. `services.*` deliberately stays presence-gated: a registered
        // stub self-reporting `status: 'stub'` says strictly more than
        // `unavailable` / "install a plugin" would.
        it('stops advertising routes/features for stub slots, while still reporting them as stubs', async () => {
            const stubs: Record<string, unknown> = {
                storage:        stubbed({ upload: vi.fn() }),
                automation:     stubbed({ execute: vi.fn() }),
                notification:   stubbed({ send: vi.fn() }),
                ai:             stubbed({ chat: vi.fn() }),
                i18n:           stubbed({ getLocales: vi.fn().mockReturnValue([]) }),
            };
            (kernel as any).getService = vi.fn().mockImplementation((n: string) => stubs[n] ?? null);
            (kernel as any).services = new Map(Object.entries(stubs));

            const info = await dispatcher.getDiscoveryInfo('/api/v1');
            for (const key of ['storage', 'automation', 'notifications', 'ai', 'i18n'] as const) {
                expect(info.routes[key], `routes.${key}`).toBeUndefined();
            }
            for (const key of ['files', 'ai', 'notifications', 'i18n'] as const) {
                expect(info.capabilities[key].enabled, `capabilities.${key}.enabled`).toBe(false);
            }
            for (const key of ['storage', 'automation', 'notification', 'ai', 'i18n'] as const) {
                expect(info.services[key].enabled, `services.${key}.enabled`).toBe(true);
                expect(info.services[key].status, `services.${key}.status`).toBe('stub');
                expect(info.services[key].handlerReady, `services.${key}.handlerReady`).toBe(false);
                expect(info.services[key].route, `services.${key}.route`).toBeUndefined();
            }
        });

        it('keeps advertising routes/features for degraded slots that really serve', async () => {
            const degradeds: Record<string, unknown> = {
                storage:        degraded({ upload: vi.fn() }),
                automation:     degraded({ listFlows: vi.fn() }),
                notification:   degraded({ listInbox: vi.fn() }),
                ai:             degraded({ chat: vi.fn() }),
                i18n:           degraded({ getLocales: vi.fn().mockReturnValue(['en']), getDefaultLocale: vi.fn().mockReturnValue('en') }),
            };
            (kernel as any).getService = vi.fn().mockImplementation((n: string) => degradeds[n] ?? null);
            (kernel as any).services = new Map(Object.entries(degradeds));

            const info = await dispatcher.getDiscoveryInfo('/api/v1');
            expect(info.routes.storage).toBe('/api/v1/storage');
            expect(info.routes.automation).toBe('/api/v1/automation');
            expect(info.routes.notifications).toBe('/api/v1/notifications');
            expect(info.routes.ai).toBe('/api/v1/ai');
            expect(info.routes.i18n).toBe('/api/v1/i18n');
            expect(info.capabilities.files.enabled).toBe(true);
            expect(info.capabilities.i18n.enabled).toBe(true);
            expect(info.services.storage.status).toBe('degraded');
            expect(info.services.storage.handlerReady).toBe(true);
        });
    });

    // ═══════════════════════════════════════════════════════════════
    // [#4093] /ui advertisement reads what /ui reads
    //
    // domains/ui.ts serves GET /ui/view/:object off the `protocol` service and
    // 503s without it; the `ui` SLOT never enters that decision — nothing in
    // the platform registers a `ui` service (plugin-dev's shapeless
    // placeholder, retired in #4093, was its only occupant ever). Discovery
    // used to gate `routes.ui` on that slot, which was wrong in both
    // directions: a boot with the placeholder but no protocol advertised a
    // route that could only 503, and a production boot with a working
    // protocol hid a route that serves. Same predicate ⇒ same answer
    // (the `hasMcp` rule).
    // ═══════════════════════════════════════════════════════════════

    describe('/ui discovery gates on the protocol service, not the vestigial ui slot (#4093)', () => {
        const serveMap = (services: Record<string, unknown>) => {
            (kernel as any).getService = vi.fn().mockImplementation((n: string) => services[n] ?? null);
            (kernel as any).services = new Map(Object.entries(services));
        };

        it('advertises /ui and serves it when a protocol with getUiView is registered', async () => {
            const protocol = { getUiView: vi.fn().mockResolvedValue({ object: 'account', type: 'list', view: {} }) };
            serveMap({ protocol });

            const info = await dispatcher.getDiscoveryInfo('/api/v1');
            expect(info.routes.ui).toBe('/api/v1/ui');
            expect(info.services.ui.enabled).toBe(true);
            expect(info.services.ui.status).toBe('available');
            expect(info.services.ui.handlerReady).toBe(true);
            expect(info.services.ui.provider).toBe('metadata-protocol');

            // The advertised route really answers — same predicate, same fact.
            // Signed in: since ADR-0138 D2 the domain refuses an anonymous
            // caller 401 as its first statement — asserted beside it.
            const served = await dispatcher.handleUi('/view/account', {}, AUTHED_CALLER());
            expect(served.handled).toBe(true);
            expect(served.response?.status).toBe(200);
            expect(protocol.getUiView).toHaveBeenCalledWith({ object: 'account', type: 'list' });

            const anonymous = await dispatcher.handleUi('/view/account', {}, { request: {} });
            expect(anonymous.response?.status).toBe(401);
            expect(anonymous.response?.body?.error?.code).toBe('UNAUTHENTICATED');
            expect(protocol.getUiView).toHaveBeenCalledTimes(1);
        });

        it('does not advertise /ui without a protocol, and names the actual remedy', async () => {
            serveMap({});

            const info = await dispatcher.getDiscoveryInfo('/api/v1');
            expect(info.routes.ui).toBeUndefined();
            expect(info.services.ui.enabled).toBe(false);
            expect(info.services.ui.handlerReady).toBe(false);
            // Not svcUnavailable's "Install a ui plugin" — no such plugin exists.
            expect(info.services.ui.message).toContain('MetadataPlugin');
        });

        it('a ui-slot occupant buys no route: the old dev-boot shape stays un-advertised and un-served', async () => {
            // What plugin-dev used to register: a shapeless placeholder in the
            // `ui` slot, no protocol anywhere. /ui could only refuse —
            // discovery must say so instead of advertising it.
            const placeholder = { _serviceName: 'ui', __serviceInfo: { status: 'stub', handlerReady: false, message: 'Dev placeholder' } };
            serveMap({ ui: placeholder });

            const info = await dispatcher.getDiscoveryInfo('/api/v1');
            expect(info.routes.ui).toBeUndefined();
            expect(info.services.ui.enabled).toBe(false);

            const served = await dispatcher.handleUi('/view/account', {}, AUTHED_CALLER());
            expect(served.handled).toBe(true);
            expect(served.response?.status).toBe(501);
        });

        it('a wrong-shaped protocol (no getUiView) is not advertised — mirrors the domain 501', async () => {
            serveMap({ protocol: { saveMetaItem: vi.fn() } });

            const info = await dispatcher.getDiscoveryInfo('/api/v1');
            expect(info.routes.ui).toBeUndefined();
            expect(info.services.ui.enabled).toBe(false);
        });
    });

    // ═══════════════════════════════════════════════════════════════
    // i18n across server/dev/mock environments
    // ═══════════════════════════════════════════════════════════════

    describe('i18n environment consistency', () => {
        it('should work with dev stub i18n service (in-memory translations)', async () => {
            // Simulate dev plugin i18n stub — Map-backed, all sync
            const translations = new Map<string, Record<string, unknown>>();
            let defaultLocale = 'en';
            const devI18nStub = {
                t: (key: string, locale: string) => {
                    const t = translations.get(locale);
                    return (t?.[key] as string) ?? key;
                },
                getTranslations: (locale: string) => translations.get(locale) ?? {},
                loadTranslations: (locale: string, data: Record<string, unknown>) => {
                    translations.set(locale, { ...translations.get(locale), ...data });
                },
                getLocales: () => [...translations.keys()],
                getDefaultLocale: () => defaultLocale,
                setDefaultLocale: (locale: string) => { defaultLocale = locale; },
            };

            // Load data like AppPlugin would
            devI18nStub.loadTranslations('en', { 'o.task.label': 'Task' });
            devI18nStub.loadTranslations('zh-CN', { 'o.task.label': '任务' });

            (kernel as any).getService = vi.fn().mockImplementation((name: string) => {
                if (name === 'i18n') return devI18nStub;
                return null;
            });

            // Discovery should reflect loaded locales
            const info = await dispatcher.getDiscoveryInfo('/api/v1');
            expect(info.services.i18n.enabled).toBe(true);
            expect(info.locale.supported).toEqual(['en', 'zh-CN']);

            // Handler should serve translations
            const result = await dispatcher.handleI18n('/translations/zh-CN', 'GET', {}, AUTHED_CALLER());
            expect(result.response?.status).toBe(200);
            expect(result.response?.body?.data?.translations['o.task.label']).toBe('任务');
        });

        it('should handle MSW catch-all dispatch pattern for i18n', async () => {
            // MSW routes all requests through dispatcher.dispatch()
            const mockI18nService = {
                getLocales: vi.fn().mockReturnValue(['en', 'de']),
                getTranslations: vi.fn().mockReturnValue({ 'o.account.label': 'Konto' }),
                getDefaultLocale: vi.fn().mockReturnValue('de'),
            };

            (kernel as any).getService = vi.fn().mockImplementation((name: string) => {
                if (name === 'i18n') return mockI18nService;
                return null;
            });

            // MSW-style dispatch: full path stripped to relative
            signInDispatchCaller(dispatcher);
            const localesResult = await dispatcher.dispatch('GET', '/i18n/locales', undefined, {}, { request: {} });
            expect(localesResult.handled).toBe(true);
            expect(localesResult.response?.body?.data?.locales.map((l: any) => l.code)).toEqual(['en', 'de']);

            const translationsResult = await dispatcher.dispatch('GET', '/i18n/translations/de', undefined, {}, { request: {} });
            expect(translationsResult.handled).toBe(true);
            expect(translationsResult.response?.body?.data?.translations['o.account.label']).toBe('Konto');

            // Discovery and handler agree
            const discovery = await dispatcher.getDiscoveryInfo('/api/v1');
            expect(discovery.services.i18n.enabled).toBe(true);
            expect(discovery.locale.default).toBe('de');
        });

        it('should return 501 consistently when i18n is unavailable in both discovery and handler', async () => {
            (kernel as any).getService = vi.fn().mockResolvedValue(null);
            (kernel as any).services = new Map();

            // Discovery: unavailable
            const info = await dispatcher.getDiscoveryInfo('/api/v1');
            expect(info.services.i18n.enabled).toBe(false);
            expect(info.services.i18n.status).toBe('unavailable');

            // Handler: 501
            const result = await dispatcher.handleI18n('/locales', 'GET', {}, AUTHED_CALLER());
            expect(result.response?.status).toBe(501);

            // Dispatch: also 501
            signInDispatchCaller(dispatcher);
            const dispatchResult = await dispatcher.dispatch('GET', '/i18n/locales', undefined, {}, { request: {} });
            expect(dispatchResult.response?.status).toBe(501);
        });

        it('should handle context-based service resolution (mock kernel)', async () => {
            // Simulate a kernel that only provides i18n through context.getService
            const mockI18n = {
                getLocales: vi.fn().mockReturnValue(['en']),
                getTranslations: vi.fn().mockReturnValue({}),
                getDefaultLocale: vi.fn().mockReturnValue('en'),
            };

            (kernel as any).services = new Map();
            (kernel as any).getService = undefined;
            (kernel as any).getServiceAsync = undefined;
            (kernel as any).context = {
                getService: vi.fn().mockImplementation((name: string) => {
                    if (name === 'i18n') return mockI18n;
                    return null;
                }),
            };

            const info = await dispatcher.getDiscoveryInfo('/api/v1');
            expect(info.services.i18n.enabled).toBe(true);

            const result = await dispatcher.handleI18n('/locales', 'GET', {}, AUTHED_CALLER());
            expect(result.response?.status).toBe(200);
        });
    });

    describe('handleMetadata with minimal kernel (serverless/lightweight)', () => {
        let minimalKernel: any;
        let minimalDispatcher: HttpDispatcher;

        beforeEach(() => {
            // Minimal kernel — simulates a lightweight/serverless setup
            // where only the protocol service and/or ObjectQL registry are available.
            minimalKernel = {
                context: {
                    getService: vi.fn().mockReturnValue(null),
                },
            };
            minimalDispatcher = new HttpDispatcher(minimalKernel);
        });

        it('GET /meta should return default types with minimal kernel', async () => {
            const context = { request: {}, executionContext: { userId: 'u1' } };
            const result = await minimalDispatcher.handleMetadata('', context, 'GET');
            expect(result.handled).toBe(true);
            expect(result.response?.status).toBe(200);
            expect(result.response?.body?.data?.types).toContain('object');
        });

        it('GET /meta/types should return default types with minimal kernel', async () => {
            const context = { request: {}, executionContext: { userId: 'u1' } };
            const result = await minimalDispatcher.handleMetadata('/types', context, 'GET');
            expect(result.handled).toBe(true);
            expect(result.response?.status).toBe(200);
            expect(result.response?.body?.data?.types).toContain('object');
        });

        it('GET /meta/objects should use ObjectQL registry', async () => {
            const mockRegistry = {
                getAllObjects: vi.fn().mockReturnValue([{ name: 'account' }]),
                getObject: vi.fn(),
            };
            minimalKernel.context.getService = vi.fn().mockImplementation((name: string) => {
                if (name === 'objectql') return { registry: mockRegistry };
                return null;
            });

            const context = { request: {}, executionContext: { userId: 'u1' } };
            const result = await minimalDispatcher.handleMetadata('/objects', context, 'GET');
            expect(result.handled).toBe(true);
            expect(result.response?.status).toBe(200);
            expect(mockRegistry.getAllObjects).toHaveBeenCalled();
        });

        it('GET /meta/objects/:name should use ObjectQL registry', async () => {
            const mockRegistry = {
                registry: {
                    getObject: vi.fn().mockReturnValue({ name: 'account', fields: {} }),
                },
            };
            minimalKernel.context.getService = vi.fn().mockImplementation((name: string) => {
                if (name === 'objectql') return mockRegistry;
                return null;
            });

            const context = { request: {}, executionContext: { userId: 'u1' } };
            const result = await minimalDispatcher.handleMetadata('/objects/account', context, 'GET');
            expect(result.handled).toBe(true);
            expect(result.response?.status).toBe(200);
            expect(mockRegistry.registry.getObject).toHaveBeenCalledWith('account');
        });

        it('GET /meta/:type/:name/published should return 404 when metadata service is unavailable', async () => {
            const context = { request: {}, executionContext: { userId: 'u1' } };
            const result = await minimalDispatcher.handleMetadata('/object/my_obj/published', context, 'GET');
            expect(result.handled).toBe(true);
            expect(result.response?.status).toBe(404);
        });

        it('PUT /meta/:type/:name should return 501 when protocol is unavailable', async () => {
            const context = METADATA_AUTHOR();
            const body = { label: 'Test' };
            const result = await minimalDispatcher.handleMetadata('/objects/my_obj', context, 'PUT', body);
            expect(result.handled).toBe(true);
            expect(result.response?.status).toBe(501);
        });

        it('should use protocol service with minimal kernel', async () => {
            const mockProtocolLocal = {
                getMetaTypes: vi.fn().mockResolvedValue({ types: ['custom_type'] }),
            };
            minimalKernel.context.getService = vi.fn().mockImplementation((name: string) => {
                if (name === 'protocol') return mockProtocolLocal;
                return null;
            });

            const context = { request: {}, executionContext: { userId: 'u1' } };
            const result = await minimalDispatcher.handleMetadata('/types', context, 'GET');
            expect(result.handled).toBe(true);
            expect(result.response?.status).toBe(200);
            expect(mockProtocolLocal.getMetaTypes).toHaveBeenCalled();
            expect(result.response?.body?.data?.types).toContain('custom_type');
        });
    });

    // NOTE (ADR-0006 Phase 5): the `resolveEnvironmentContext` suite that
    // lived here moved with the behavior — environment resolution is owned
    // by the host's KernelResolver now. Equivalent coverage:
    //   cloud packages/objectos-runtime/src/kernel-resolver.test.ts


    describe('enforceProjectMembership (RBAC)', () => {
        const SYSTEM_ENVIRONMENT_ID = '00000000-0000-0000-0000-000000000001';
        const PLATFORM_ORG_ID = '00000000-0000-0000-0000-000000000000';

        function buildDispatcher(opts: {
            memberRows?: any[];
            userId?: string;
            orgId?: string;
            enforce?: boolean;
        }) {
            const memberQL = {
                ...mockObjectQL,
                find: vi.fn().mockImplementation(async (name: string) => {
                    if (name === 'sys_environment_member') return opts.memberRows ?? [];
                    return [];
                }),
            };
            const authService = {
                api: {
                    getSession: vi.fn().mockResolvedValue(
                        opts.userId
                            ? {
                                user: { id: opts.userId },
                                session: { activeOrganizationId: opts.orgId },
                            }
                            : null,
                    ),
                },
            };
            const k: any = {
                context: {
                    getService: (name: string) => {
                        if (name === 'protocol') return mockProtocol;
                        if (name === 'objectql') return memberQL;
                        if (name === 'auth') return authService;
                        return null;
                    },
                },
            };
            return {
                dispatcher: new HttpDispatcher(k, undefined, {
                    enforceProjectMembership: opts.enforce ?? true,
                }),
                memberQL,
            };
        }

        it('returns 403 when user is not a member of the scoped project', async () => {
            const { dispatcher: d, memberQL } = buildDispatcher({
                memberRows: [],
                userId: 'user-1',
                orgId: 'org-tenant',
            });
            const ctx: any = { request: { headers: {} }, environmentId: 'proj-private' };
            const result = await (d as any).enforceProjectMembership(
                ctx,
                '/api/v1/environments/proj-private/data/task',
            );
            expect(result).not.toBeNull();
            expect(result.status).toBe(403);
            // [#3842] Was `details.type` — the only site using that spelling,
            // parked there because `error.code` held the status. `details` keeps
            // the two genuine context fields.
            expect(result.body.error.code).toBe('PROJECT_MEMBERSHIP_REQUIRED');
            expect(result.body.error.details).toEqual({
                environmentId: 'proj-private',
                userId: 'user-1',
            });
            expect(memberQL.find).toHaveBeenCalledWith('sys_environment_member', expect.objectContaining({
                where: { environment_id: 'proj-private', user_id: 'user-1' },
            }));
        });

        it('bypasses the check for the system project', async () => {
            const { dispatcher: d, memberQL } = buildDispatcher({
                memberRows: [],
                userId: 'user-1',
                orgId: 'org-tenant',
            });
            const ctx: any = { request: { headers: {} }, environmentId: SYSTEM_ENVIRONMENT_ID };
            const result = await (d as any).enforceProjectMembership(
                ctx,
                `/api/v1/environments/${SYSTEM_ENVIRONMENT_ID}/meta`,
            );
            expect(result).toBeNull();
            expect(memberQL.find).not.toHaveBeenCalled();
        });

        it('bypasses the check for platform-org members', async () => {
            const { dispatcher: d, memberQL } = buildDispatcher({
                memberRows: [],
                userId: 'staff-1',
                orgId: PLATFORM_ORG_ID,
            });
            // The organization the request's resolution vetted, as `dispatch()`
            // writes it before this gate runs.
            const ctx: any = {
                request: { headers: {} },
                environmentId: 'proj-any',
                executionContext: { userId: 'staff-1', tenantId: PLATFORM_ORG_ID },
            };
            const result = await (d as any).enforceProjectMembership(
                ctx,
                '/api/v1/environments/proj-any/data/task',
            );
            expect(result).toBeNull();
            expect(memberQL.find).not.toHaveBeenCalled();
        });

        it('reads the platform org only from a resolution of the same user', async () => {
            const { dispatcher: d, memberQL } = buildDispatcher({
                memberRows: [],
                userId: 'staff-1',
                orgId: PLATFORM_ORG_ID,
            });
            for (const executionContext of [undefined, { userId: 'someone-else', tenantId: PLATFORM_ORG_ID }, { userId: 'staff-1' }]) {
                memberQL.find.mockClear();
                const ctx: any = { request: { headers: {} }, environmentId: 'proj-any', executionContext };
                const result = await (d as any).enforceProjectMembership(ctx, '/api/v1/environments/proj-any/data/task');
                expect(result?.status).toBe(403);
                expect(memberQL.find).toHaveBeenCalledWith('sys_environment_member', expect.objectContaining({
                    where: { environment_id: 'proj-any', user_id: 'staff-1' },
                }));
            }
        });

        it('[#32230] a member removed between two calls is refused on the second', async () => {
            const memberRows = [{ id: 'm1', role: 'admin' }];
            const { dispatcher: d } = buildDispatcher({
                memberRows,
                userId: 'user-1',
                orgId: 'org-tenant',
            });
            const ctx: any = { request: { headers: {} }, environmentId: 'proj-a' };

            const r1 = await (d as any).enforceProjectMembership(
                ctx,
                '/api/v1/environments/proj-a/data/task',
            );
            expect(r1).toBeNull();

            memberRows.length = 0;

            const r2 = await (d as any).enforceProjectMembership(
                ctx,
                '/api/v1/environments/proj-a/data/task',
            );
            expect(r2?.status).toBe(403);
            expect(r2?.body?.error?.code).toBe('PROJECT_MEMBERSHIP_REQUIRED');
        });

        it('is a no-op when enforcement is disabled', async () => {
            const { dispatcher: d, memberQL } = buildDispatcher({
                memberRows: [],
                userId: 'user-1',
                orgId: 'org-tenant',
                enforce: false,
            });
            const ctx: any = { request: { headers: {} }, environmentId: 'proj-any' };
            const result = await (d as any).enforceProjectMembership(
                ctx,
                '/api/v1/environments/proj-any/data/task',
            );
            expect(result).toBeNull();
            expect(memberQL.find).not.toHaveBeenCalled();
        });
    });
});


describe('HttpDispatcher — ADR-0066 D4 action requiredPermissions gate', () => {
  // `type: 'script'` (with a handler `target`) is what this fixture needs: the
  // gate is type-agnostic, but since #3915 the route dispatches on the declared
  // type, and a `type: 'api'` action never reaches `executeAction` at all — it
  // dispatches on `target`, at another endpoint. The permitted cases below
  // assert the handler DID run, so the declaration has to be a dispatchable one.
  const gated = { name: 'issue_and_sign', label: 'Issue', type: 'script', target: 'issueAndSign', requiredPermissions: ['manage_platform_settings'] };
  const make = (actionDef: any, execCtx: any) => {
    const executeAction = vi.fn().mockResolvedValue({ ran: true });
    const schemaOf = (name: string) => ({ name, actions: actionDef ? [actionDef] : [] });
    const ql: any = {
      executeAction,
      getSchema: schemaOf,
      // getObjectQLService only returns a service when `svc.registry` is truthy.
      registry: { getObject: schemaOf },
      find: vi.fn().mockResolvedValue([]),
      insert: vi.fn(), update: vi.fn(), delete: vi.fn(),
    };
    const kernel: any = { context: { getService: (n: string) => (n === 'objectql' ? ql : null) } };
    const dispatcher = new HttpDispatcher(kernel);
    const ctx: any = { request: {}, environmentId: 'platform', executionContext: execCtx };
    return { dispatcher, executeAction, ctx };
  };

  it('rejects (403) when the caller lacks the action capability', async () => {
    const { dispatcher, executeAction, ctx } = make(gated, { userId: 'u1', systemPermissions: [] });
    const res = await dispatcher.handleActions('/sys_license/issue_and_sign', 'POST', {}, ctx);
    expect(res.response.status).toBe(403);
    expect(executeAction).not.toHaveBeenCalled();
  });

  it('allows when the caller holds the capability', async () => {
    const { dispatcher, executeAction, ctx } = make(gated, { userId: 'u1', systemPermissions: ['manage_platform_settings'] });
    const res = await dispatcher.handleActions('/sys_license/issue_and_sign', 'POST', {}, ctx);
    expect(executeAction).toHaveBeenCalledTimes(1);
    expect(res.response.status).not.toBe(403);
  });

  it('bypasses the gate for a system context', async () => {
    const { dispatcher, executeAction, ctx } = make(gated, { isSystem: true });
    await dispatcher.handleActions('/sys_license/issue_and_sign', 'POST', {}, ctx);
    expect(executeAction).toHaveBeenCalledTimes(1);
  });

  it('does not gate an action without requiredPermissions', async () => {
    const { dispatcher, executeAction, ctx } = make({ name: 'mark_done', label: 'Mark', type: 'script', execute: 'true' }, { userId: 'u1', systemPermissions: [] });
    await dispatcher.handleActions('/task/mark_done', 'POST', {}, ctx);
    expect(executeAction).toHaveBeenCalledTimes(1);
  });

  it('denies an unauthenticated caller for a gated action — now at the 401 FLOOR, not the 403 gate (#5519)', async () => {
    // The one place #5519 visibly REORDERS two denials. This case used to
    // reach `actionPermissionError` and answer 403 "you are missing
    // [manage_platform_settings]" — a message that describes the wrong
    // problem and implies a session exists. `/actions` now stands on the
    // platform anonymous-deny baseline, which answers first and answers 401.
    //
    // The verdict is unchanged where it counts (denied, nothing dispatched);
    // only the reason improved. The capability gate itself is untouched — the
    // three cases above still exercise it for authenticated callers, which is
    // the population it was ever able to judge.
    const { dispatcher, executeAction, ctx } = make(gated, undefined);
    const res = await dispatcher.handleActions('/sys_license/issue_and_sign', 'POST', {}, ctx);
    expect(res.response.status).toBe(401);
    expect(res.response.body?.error?.code ?? res.response.body?.error?.details?.code).toBe('UNAUTHENTICATED');
    expect(executeAction).not.toHaveBeenCalled();
  });
});

describe('HttpDispatcher — action body ctx.user identity (#2701)', () => {
  // The action body sandbox must see the SESSION operator (id + business
  // roles), resolved from the request's ExecutionContext — the same envelope
  // `dispatch()` populates and that the MCP / record-change paths already read.
  // Pre-#2701 the fallback chain read `_context.user` / `_context.userId`
  // (fields HttpProtocolContext never carries) and hard-fell to `system`, so
  // every action ran blind to who invoked it.
  const captureCtx = (execCtx: any) => {
    const executeAction = vi.fn(async () => ({ ok: true }));
    const schemaOf = (name: string) => ({
      name,
      actions: [{ name: 'convert', label: 'Convert', type: 'script', execute: 'true' }],
    });
    const ql: any = {
      executeAction,
      getSchema: schemaOf,
      registry: { getObject: schemaOf },
      find: vi.fn().mockResolvedValue([]),
      insert: vi.fn(), update: vi.fn(), delete: vi.fn(),
    };
    const kernel: any = { context: { getService: (n: string) => (n === 'objectql' ? ql : null) } };
    const dispatcher = new HttpDispatcher(kernel);
    const ctx: any = { request: {}, environmentId: 'platform', executionContext: execCtx };
    return { dispatcher, executeAction, ctx };
  };

  const actionUser = (executeAction: any) => executeAction.mock.calls[0]?.[2]?.user;
  const actionSession = (executeAction: any) => executeAction.mock.calls[0]?.[2]?.session;

  it('forwards the session user id + positions to the action body (not `system`)', async () => {
    const { dispatcher, executeAction, ctx } = captureCtx({
      userId: 'user_42',
      positions: ['sales_rep', 'org_member'],
      permissions: ['convert_lead'],
      email: 'rep@acme.test',
      tenantId: 'org_acme',
    });
    await dispatcher.handleActions('/lead/convert', 'POST', {}, ctx);
    const user = actionUser(executeAction);
    expect(user.id).toBe('user_42');
    expect(user.positions).toEqual(['sales_rep', 'org_member']);
    // #6011 retired the `roles` alias on ctx.user outright (ADR-0090 D3's
    // banned spelling; no consumer read it). The assertion that used to sit
    // here read `user.roles` and is replaced by its inverse rather than
    // dropped, so a re-added alias fails HERE and not only in the shape test.
    // ⚠️ ctx.session is a DIFFERENT face and still dual-emits `roles` for
    // #5613's deprecation window — see the test three cases below.
    expect('roles' in user).toBe(false);
    expect(user.permissions).toEqual(['convert_lead']);
    expect(user.email).toBe('rep@acme.test');
    // #3280 made `organizationId` the blessed name; the `tenantId` alias was
    // removed in v16 (#3290) and must no longer be emitted on ctx.user.
    expect(user.organizationId).toBe('org_acme');
    expect(user.tenantId).toBeUndefined();
  });

  it('exposes ctx.session.organizationId and no longer emits the removed tenantId alias to the action body (#3290)', async () => {
    const { dispatcher, executeAction, ctx } = captureCtx({
      userId: 'user_42',
      positions: ['sales_rep'],
      tenantId: 'org_acme',
    });
    await dispatcher.handleActions('/lead/convert', 'POST', {}, ctx);
    const session = actionSession(executeAction);
    expect(session).toBeDefined();
    expect(session.userId).toBe('user_42');
    expect(session.organizationId).toBe('org_acme');
    expect(session.tenantId).toBeUndefined();
  });

  it('hands the body its positions under the canonical `positions`, with `roles` as the equal deprecated alias (#5613)', async () => {
    // Verified through a REAL dispatch rather than by calling the builder — the
    // ADR-0087 semantic migration `action-session-roles-to-positions` asks for
    // exactly this shape of evidence: invoke an action as a caller holding
    // positions, then assert what the BODY observed.
    const { dispatcher, executeAction, ctx } = captureCtx({
      userId: 'user_42',
      positions: ['sales_rep', 'org_admin'],
      tenantId: 'org_acme',
    });
    await dispatcher.handleActions('/lead/convert', 'POST', {}, ctx);
    const session = actionSession(executeAction);
    // The canonical key an action body should read (ADR-0090 D3 vocabulary).
    expect(session.positions).toEqual(['sales_rep', 'org_admin']);
    // The alias, dual-emitted with the SAME value for the length of the
    // deprecation window — which is what makes migrating a body a change of
    // key and nothing else. This assertion is removed by the change that
    // stops producing `roles`, not before.
    expect(session.roles).toEqual(session.positions);
    expect(Object.keys(session).sort()).toEqual(['organizationId', 'positions', 'roles', 'userId']);
  });

  it('falls back to a `system` principal for a SELF-INVOKED call — the anonymous door is 401 now (#5519)', async () => {
    // REPLACED, not re-spelled. This was driven with NO execution context —
    // the shape an anonymous HTTP request has — and asserted over the action
    // context the body received. Since #5519 an anonymous `/actions` POST is
    // denied 401 before anything dispatches, so `executeAction` is never
    // called and the old assertions would have been reading `undefined`:
    // green for the empty reason, which is worse than red.
    //
    // What #2701's fallback actually still describes is the SELF-INVOKED
    // caller — a context with `isSystem: true` and no `userId`, which is the
    // one identity-less shape that legitimately reaches the body (and cannot
    // be forged from the wire). That half is pinned here; the anonymous half
    // is pinned as the denial it now is.
    const selfInvoked = captureCtx({ isSystem: true });
    await selfInvoked.dispatcher.handleActions('/lead/convert', 'POST', {}, selfInvoked.ctx);
    const user = actionUser(selfInvoked.executeAction);
    expect(user.id).toBe('system');
    expect(user.positions).toEqual([]);
    // The retired alias stays absent on the system principal too (#6011) — a
    // partial removal that left `roles: []` here would still satisfy a
    // `toEqual([])` pin, which is why this asserts the key, not the value.
    expect('roles' in user).toBe(false);
    // No resolved caller → no session (parity with the hook surface).
    expect(actionSession(selfInvoked.executeAction)).toBeUndefined();

    // …and the anonymous door, asserted rather than left implied.
    const anon = captureCtx(undefined);
    const denied: any = await anon.dispatcher.handleActions('/lead/convert', 'POST', {}, anon.ctx);
    expect(denied.response.status).toBe(401);
    expect(anon.executeAction).not.toHaveBeenCalled();
  });

  it('sources identity from executionContext, ignoring a stray `_context.user` (regression guard)', async () => {
    // HttpProtocolContext carries no `user`/`userId`; a caller must not be able
    // to spoof identity by stuffing one on. The resolved session is the one source.
    const { dispatcher, executeAction, ctx } = captureCtx({ userId: 'ec_user', positions: ['viewer'] });
    (ctx as any).user = { id: 'spoofed' };
    (ctx as any).userId = 'spoofed_2';
    await dispatcher.handleActions('/lead/convert', 'POST', {}, ctx);
    expect(actionUser(executeAction).id).toBe('ec_user');
  });

  it('resolves the session end-to-end: dispatch(/actions/…) threads the authenticated principal into ctx.user', async () => {
    // Full pipeline: an api-key request → dispatch() → resolveExecutionContext →
    // handleActions. This is the path registerActionRoutes now takes (it calls
    // `dispatch('POST', '/actions/…')`) — the identity resolution that was
    // bypassed pre-#2701, when the action route called handleActions directly.
    const rows: any[] = [];
    const executeAction = vi.fn(async () => ({ ok: true }));
    const schemaOf = (name: string) => ({ name, actions: [{ name: 'convert', label: 'C', type: 'script', execute: 'true' }] });
    const ql: any = {
      executeAction,
      getSchema: schemaOf,
      registry: { getObject: schemaOf },
      insert: async (_o: string, data: any) => { const id = `key_${rows.length + 1}`; rows.push({ id, ...data }); return { id }; },
      find: async (obj: string, opts: any) => {
        const where = opts?.where ?? {};
        // The key's owner exists: an API key authenticates only as an owner who exists.
        if (obj === 'sys_user') return where.id === 'user_9' ? [{ id: 'user_9' }] : [];
        if (obj !== 'sys_api_key') return [];
        return rows.filter((r) => Object.entries(where).every(([k, v]) => { if (k.startsWith('$')) throw new Error(`fake driver: unsupported operator ${k}`); return r[k] === v; }));
      },
      update: async () => ({}), delete: async () => ({}),
    };
    const kernel: any = {
      getService: (n: string) => (n === 'objectql' ? ql : undefined),
      getServiceAsync: async (n: string) => (n === 'objectql' ? ql : undefined),
      context: { getService: (n: string) => (n === 'objectql' ? ql : undefined) },
    };
    const dispatcher = new HttpDispatcher(kernel, undefined, { enforceProjectMembership: false });

    // Mint an api key bound to `user_9`, then invoke an action authenticated by it.
    const mint = await dispatcher.handleKeys('POST', { name: 'agent' }, {
      request: { headers: {} }, executionContext: { userId: 'user_9', positions: [], permissions: [] },
      admission: { credential: 'session', authGate: undefined },
    } as any);
    const raw = mint.response.body.data.key;

    await dispatcher.dispatch('POST', '/actions/lead/convert', {}, {}, {
      request: { headers: { 'x-api-key': raw } },
    } as any);

    const user = executeAction.mock.calls[0]?.[2]?.user;
    expect(user?.id).toBe('user_9'); // was `system` before the fix — the route bypassed dispatch()
  });
});

describe('HttpDispatcher — MCP action bridge (list_actions / run_action)', () => {
  // A `todo_task` object with declarative actions, mirroring examples/app-todo:
  //  - complete_task: script bound to the `completeTask` handler (row-context)
  //  - issue_license: script gated behind a capability (ADR-0066 D4)
  //  - defer_task: modal (UI-only, no headless dispatch)
  const completeAction = {
    name: 'complete_task',
    label: 'Mark Complete',
    objectName: 'todo_task',
    type: 'script',
    target: 'completeTask', // handler key differs from the declarative name
    locations: ['record'],
    ai: { exposed: true, description: 'Mark a todo task as complete.' },
  };
  const gatedAction = {
    name: 'issue_license',
    label: 'Issue',
    objectName: 'todo_task',
    type: 'script',
    target: 'issueLicense',
    requiredPermissions: ['manage_platform_settings'],
    ai: { exposed: true, description: 'Issue a license for the current tenant.' },
  };
  const modalAction = {
    name: 'defer_task',
    label: 'Defer',
    objectName: 'todo_task',
    type: 'modal',
    target: 'defer_modal',
  };
  // Invokable script the author did NOT expose to AI (`ai.exposed` absent) —
  // must be invisible + fail-closed on the MCP surface (#2849).
  const unexposedAction = {
    name: 'internal_cleanup',
    label: 'Internal Cleanup',
    objectName: 'todo_task',
    type: 'script',
    target: 'internalCleanup',
  };
  const todoObject = {
    name: 'todo_task',
    label: 'Task',
    fields: { subject: { type: 'text', label: 'Subject' }, status: { type: 'select', label: 'Status' } },
    actions: [completeAction, gatedAction, modalAction, unexposedAction],
  };
  // A system object carrying an action — must be hidden + fail-closed.
  const sysObject = {
    name: 'sys_api_key',
    label: 'API Key',
    actions: [{ name: 'rotate', type: 'script', target: 'rotate', objectName: 'sys_api_key' }],
  };

  const makeBridge = (execCtx: any) => {
    const store: Record<string, any> = { t1: { id: 't1', subject: 'A', status: 'open' } };
    const executeAction = vi.fn(async (obj: string, key: string, ctx: any) => {
      if (key === 'completeTask') {
        const id = ctx?.record?.id ?? ctx?.params?.recordId;
        if (store[id]) store[id].status = 'completed';
        return { updated: id };
      }
      if (key === 'issueLicense') return { issued: true };
      throw new Error(`Action '${key}' on object '${obj}' not found`);
    });
    const ql: any = {
      executeAction,
      // [#21321] The engine's enumeration of the handlers `executeAction`
      // answers above — `list_actions` advertises a script action only when
      // one of its handler keys is registered here.
      listRegisteredActions: () => [
        { objectName: 'todo_task', actionName: 'completeTask' },
        { objectName: 'todo_task', actionName: 'issueLicense' },
      ],
      registry: { getObject: (n: string) => (n === 'todo_task' ? todoObject : null) },
      insert: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      find: vi.fn(async (_o: string, opts: any) => {
        const id = opts?.where?.id;
        return id && store[id] ? [store[id]] : [];
      }),
    };
    const metadata: any = {
      listObjects: vi.fn(async () => [todoObject, sysObject]),
      getObject: vi.fn(async (n: string) =>
        n === 'todo_task' ? todoObject : n === 'sys_api_key' ? sysObject : undefined,
      ),
    };
    const kernel: any = {
      context: {
        getService: (n: string) => (n === 'objectql' ? ql : n === 'metadata' ? metadata : null),
      },
    };
    const dispatcher = new HttpDispatcher(kernel);
    const ctx: any = { request: {}, environmentId: 'platform', executionContext: execCtx };
    const bridge = (dispatcher as any).buildMcpBridge(ctx);
    return { bridge, executeAction, store };
  };

  it('list_actions returns only AI-exposed, invokable, permitted, non-system actions', async () => {
    const { bridge } = makeBridge({ userId: 'u1', systemPermissions: [] });
    const names = (await bridge.listActions()).map((a: any) => a.name);
    expect(names).toContain('complete_task'); // script + exposed + permitted
    expect(names).not.toContain('issue_license'); // gated, caller lacks the capability
    expect(names).not.toContain('defer_task'); // modal = UI-only, no headless path
    expect(names).not.toContain('internal_cleanup'); // ai.exposed absent → hidden (#2849)
    expect(names).not.toContain('rotate'); // sys_api_key → hidden fail-closed
  });

  // [#2849 / ADR-0011] The AI-exposure gate is the real agent-facing boundary:
  // action bodies run TRUSTED (context-less engine, RLS/FLS-bypassing), so an
  // action the author never opted into the AI surface must be uninvokable —
  // fail-closed, never reaching the handler.
  it('run_action refuses an action the author did not expose to AI (ai.exposed absent)', async () => {
    const { bridge, executeAction } = makeBridge({ userId: 'u1', systemPermissions: [] });
    await expect(bridge.runAction('internal_cleanup', { recordId: 't1' })).rejects.toThrow(/not exposed to AI/i);
    expect(executeAction).not.toHaveBeenCalled();
  });

  it('run_action refuses an unexposed action even for an AGENT holding every capability', async () => {
    const { bridge, executeAction } = makeBridge({
      userId: 'u1', principalKind: 'agent', onBehalfOf: { userId: 'u1' },
      systemPermissions: ['manage_platform_settings'],
    });
    await expect(bridge.runAction('internal_cleanup', { recordId: 't1' })).rejects.toThrow(/not exposed to AI/i);
    expect(executeAction).not.toHaveBeenCalled();
  });

  it('list_actions surfaces record-context + summary metadata', async () => {
    const { bridge } = makeBridge({ userId: 'u1', systemPermissions: [] });
    const complete = (await bridge.listActions()).find((a: any) => a.name === 'complete_task');
    expect(complete).toMatchObject({ objectName: 'todo_task', type: 'script', requiresRecord: true });
    expect(complete.description).toMatch(/complete/i);
  });

  it('list_actions reveals a gated action once the caller holds the capability', async () => {
    const { bridge } = makeBridge({ userId: 'u1', systemPermissions: ['manage_platform_settings'] });
    const names = (await bridge.listActions()).map((a: any) => a.name);
    expect(names).toContain('issue_license');
  });

  it('run_action dispatches a script action via executeAction using its target handler key', async () => {
    const { bridge, executeAction, store } = makeBridge({ userId: 'u1', systemPermissions: [] });
    const res = await bridge.runAction('complete_task', { recordId: 't1' });
    expect(res.ok).toBe(true);
    expect(executeAction).toHaveBeenCalledWith(
      'todo_task',
      'completeTask', // the action's target, NOT its declarative name
      expect.objectContaining({
        record: expect.objectContaining({ id: 't1' }),
        params: expect.objectContaining({ recordId: 't1', objectName: 'todo_task' }),
      }),
    );
    expect(store.t1.status).toBe('completed'); // the handler actually ran
  });

  it('run_action enforces the ADR-0066 D4 capability gate (throws, never dispatches)', async () => {
    const { bridge, executeAction } = makeBridge({ userId: 'u1', systemPermissions: [] });
    await expect(bridge.runAction('issue_license', {})).rejects.toThrow(/requires capability/i);
    expect(executeAction).not.toHaveBeenCalled();
  });

  it('run_action allows a gated action for a holder of the capability', async () => {
    const { bridge, executeAction } = makeBridge({ userId: 'u1', systemPermissions: ['manage_platform_settings'] });
    const res = await bridge.runAction('issue_license', {});
    expect(res.ok).toBe(true);
    expect(executeAction).toHaveBeenCalledWith('todo_task', 'issueLicense', expect.anything());
  });

  // [ADR-0090 D10 #2] An MCP agent acting on behalf of a user carries the user's
  // action capabilities (delegated by the `actions:execute` scope — the producer
  // populates `systemPermissions` accordingly). The action gate is identity-
  // agnostic, so a gated action the user can run is invokable by the agent; an
  // agent whose scope did not delegate the capability is denied.
  it('run_action allows a gated action for an AGENT that inherited the delegating user\'s capability', async () => {
    const { bridge, executeAction } = makeBridge({
      userId: 'u1', principalKind: 'agent', onBehalfOf: { userId: 'u1' },
      systemPermissions: ['manage_platform_settings'],
    });
    const res = await bridge.runAction('issue_license', {});
    expect(res.ok).toBe(true);
    expect(executeAction).toHaveBeenCalledWith('todo_task', 'issueLicense', expect.anything());
  });

  it('run_action denies a gated action for an AGENT that did NOT inherit the capability (no actions:execute)', async () => {
    const { bridge, executeAction } = makeBridge({
      userId: 'u1', principalKind: 'agent', onBehalfOf: { userId: 'u1' },
      systemPermissions: [],
    });
    await expect(bridge.runAction('issue_license', {})).rejects.toThrow(/requires capability/i);
    expect(executeAction).not.toHaveBeenCalled();
  });

  it('run_action blocks system-object actions fail-closed (even for a system context)', async () => {
    const { bridge, executeAction } = makeBridge({ isSystem: true });
    await expect(bridge.runAction('rotate', { objectName: 'sys_api_key' })).rejects.toThrow(/system object/i);
    expect(executeAction).not.toHaveBeenCalled();
  });

  it('run_action rejects an unknown action name', async () => {
    const { bridge } = makeBridge({ userId: 'u1', systemPermissions: [] });
    await expect(bridge.runAction('nope', {})).rejects.toThrow(/not found/i);
  });

  it('run_action refuses a UI-only (modal) action', async () => {
    const { bridge } = makeBridge({ userId: 'u1', systemPermissions: [] });
    // [#31923] The bridge runs the REST door's admitted sequence under the
    // ai posture: the `ai.exposed` gate comes before the type check, so this
    // never-exposed modal action is refused there (403 PERMISSION_DENIED, an
    // authorization verdict; nothing ran) instead of with the old "cannot be
    // invoked via MCP" sentence. The bridge throws the refusal's `code` and
    // `status`, so the envelope is asserted with the sentence.
    await expect(bridge.runAction('defer_task', { recordId: 't1' })).rejects.toMatchObject({
      status: 403,
      code: 'PERMISSION_DENIED',
      message: expect.stringMatching(/is not exposed to AI/i),
    });
  });

  // ── flow dispatch (type:'flow' → automation flow runner) ──
  const flowAction = {
    name: 'escalate_ticket',
    label: 'Escalate',
    objectName: 'todo_task',
    type: 'flow',
    target: 'escalation_flow',
    locations: ['record_page'],
    ai: { exposed: true, description: 'Escalate a ticket to the on-call team.' },
  };
  const makeFlowBridge = (execCtx: any, automation: any) => {
    const flowObject = { ...{ name: 'todo_task', label: 'Task', fields: {} }, actions: [flowAction] };
    const ql: any = {
      executeAction: vi.fn(),
      registry: { getObject: () => flowObject },
      // [#16370] Answer the by-id subject pre-load — the bridge refuses a
      // row-scoped invocation whose caller-scope load did not deliver the row,
      // and these cases are about the flow DISPATCH, not about the load.
      find: vi.fn(async (_object: string, options?: any) =>
        (options?.where?.id ? [{ id: options.where.id }] : [])),
      insert: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    };
    const metadata: any = {
      listObjects: vi.fn(async () => [flowObject]),
      getObject: vi.fn(async () => flowObject),
    };
    const kernel: any = {
      context: {
        getService: (n: string) =>
          n === 'objectql' || n === 'data' ? ql : n === 'metadata' ? metadata : n === 'automation' ? automation : null,
      },
    };
    const dispatcher = new HttpDispatcher(kernel);
    const ctx: any = { request: {}, environmentId: 'platform', executionContext: execCtx };
    return { bridge: (dispatcher as any).buildMcpBridge(ctx), ql };
  };

  it('list_actions includes a flow action only when an automation service is present', async () => {
    const withAuto = makeFlowBridge({ userId: 'u1', systemPermissions: [] }, { execute: vi.fn() });
    expect((await withAuto.bridge.listActions()).map((a: any) => a.name)).toContain('escalate_ticket');
    const noAuto = makeFlowBridge({ userId: 'u1', systemPermissions: [] }, null);
    expect((await noAuto.bridge.listActions()).map((a: any) => a.name)).not.toContain('escalate_ticket');
  });

  it('run_action dispatches a flow action through the automation flow runner', async () => {
    const execute = vi.fn(async () => ({ success: true, output: { escalated: true } }));
    const { bridge, ql } = makeFlowBridge({ userId: 'u1', systemPermissions: [] }, { execute });
    const res = await bridge.runAction('escalate_ticket', { recordId: 't1', params: { reason: 'sla' } });
    expect(res.ok).toBe(true);
    expect(ql.executeAction).not.toHaveBeenCalled(); // flow path, not executeAction
    // A proper AutomationContext (not the former `triggerData` envelope the
    // engine never read): record + object + explicit params (winning on clash).
    expect(execute).toHaveBeenCalledWith(
      'escalation_flow',
      expect.objectContaining({
        record: expect.objectContaining({ id: 't1' }),
        object: 'todo_task',
        params: expect.objectContaining({ reason: 'sla' }),
      }),
    );
  });

  // [#2849 / ADR-0049] The caller's identity must reach the flow engine so a
  // `runAs:'user'` flow enforces RLS as the invoker instead of falling into the
  // user-less UNSCOPED (fail-open) path.
  it('run_action forwards the caller identity (userId/positions/tenantId) into the flow context', async () => {
    const execute = vi.fn(async () => ({ success: true }));
    const { bridge } = makeFlowBridge(
      { userId: 'u1', positions: ['support_rep'], tenantId: 'org_1', systemPermissions: [] },
      { execute },
    );
    await bridge.runAction('escalate_ticket', { recordId: 't1' });
    expect(execute).toHaveBeenCalledWith(
      'escalation_flow',
      expect.objectContaining({ userId: 'u1', positions: ['support_rep'], tenantId: 'org_1' }),
    );
  });

  it('run_action surfaces a flow failure as an error', async () => {
    const execute = vi.fn(async () => ({ success: false, error: 'boom' }));
    const { bridge } = makeFlowBridge({ userId: 'u1', systemPermissions: [] }, { execute });
    await expect(bridge.runAction('escalate_ticket', {})).rejects.toThrow(/boom/i);
  });

  // ── standalone authored `action` rows (#3010) ──
  // Studio-authored standalone `action` metadata items execute since #2608
  // (`resyncAuthoredActions` registers their body under the declarative name),
  // but the bridge used to read declarations only from `object.actions`, so
  // they were invisible to list_actions and unresolvable by run_action.
  const standaloneScoped = {
    name: 'archive_task',
    label: 'Archive',
    objectName: 'todo_task',
    type: 'script',
    body: { language: 'js', source: 'ctx.record.archived = true;' },
    locations: ['record_page'],
    params: [{ name: 'reason', type: 'text', required: true }],
    ai: { exposed: true, description: 'Archive a completed todo task.' },
  };
  const standaloneGlobal = {
    name: 'nightly_cleanup',
    label: 'Nightly Cleanup',
    type: 'script',
    body: { language: 'js', source: 'return 1;' },
    ai: { exposed: true, description: 'Purge stale drafts.' },
  };
  const standaloneUnexposed = {
    name: 'raw_reindex',
    objectName: 'todo_task',
    type: 'script',
    body: { language: 'js', source: 'return 1;' },
  };
  // [#27681] Unflagged: since ruling 6513869839 a `sys_*` action is refused by
  // its object only when it does not declare `ai.exposed` — the flagged case
  // is pinned in `mcp-system-object-action-exposure.test.ts`.
  const standaloneOnSysObject = {
    name: 'rotate_all',
    objectName: 'sys_api_key',
    type: 'script',
    body: { language: 'js', source: 'return 1;' },
  };
  // Same key as the embedded `complete_task` declaration — the embedded one wins.
  const standaloneShadowing = {
    name: 'complete_task',
    objectName: 'todo_task',
    type: 'script',
    body: { language: 'js', source: 'return 1;' },
    ai: { exposed: true, description: 'SHADOW — must not surface.' },
  };

  const makeStandaloneBridge = (execCtx: any, standaloneRows: any[]) => {
    const executeAction = vi.fn(async (obj: string, key: string) => {
      if (obj === 'todo_task' && key === 'archive_task') return { archived: true };
      if (obj === 'global' && key === 'nightly_cleanup') return { purged: 3 };
      if (key === 'completeTask') return { updated: true };
      throw new Error(`Action '${key}' on object '${obj}' not found`);
    });
    const ql: any = {
      executeAction,
      // [#21321] The handlers `executeAction` answers above, enumerated.
      listRegisteredActions: () => [
        { objectName: 'todo_task', actionName: 'archive_task' },
        { objectName: 'global', actionName: 'nightly_cleanup' },
        { objectName: 'todo_task', actionName: 'completeTask' },
      ],
      registry: { getObject: (n: string) => (n === 'todo_task' ? todoObject : null) },
      insert: vi.fn(), update: vi.fn(), delete: vi.fn(),
      find: vi.fn(async () => []),
    };
    const metadata: any = {
      listObjects: vi.fn(async () => [todoObject, sysObject]),
      getObject: vi.fn(async (n: string) => (n === 'todo_task' ? todoObject : undefined)),
      loadMany: vi.fn(async (type: string) => (type === 'action' ? standaloneRows : [])),
    };
    const kernel: any = {
      context: { getService: (n: string) => (n === 'objectql' ? ql : n === 'metadata' ? metadata : null) },
    };
    const dispatcher = new HttpDispatcher(kernel);
    const ctx: any = { request: {}, environmentId: 'platform', executionContext: execCtx };
    return { bridge: (dispatcher as any).buildMcpBridge(ctx), executeAction, metadata };
  };

  it('list_actions surfaces standalone authored rows — object-scoped and global — under the engine-key object name', async () => {
    const { bridge } = makeStandaloneBridge({ userId: 'u1', systemPermissions: [] }, [
      standaloneScoped, standaloneGlobal, standaloneUnexposed, standaloneOnSysObject,
    ]);
    const actions = await bridge.listActions();
    const archive = actions.find((a: any) => a.name === 'archive_task');
    expect(archive).toMatchObject({ objectName: 'todo_task', type: 'script' });
    expect(archive.params).toEqual([expect.objectContaining({ name: 'reason', required: true })]);
    expect(actions.find((a: any) => a.name === 'nightly_cleanup')).toMatchObject({ objectName: 'global' });
    const names = actions.map((a: any) => a.name);
    expect(names).not.toContain('raw_reindex'); // ai.exposed absent → hidden (#2849)
    expect(names).not.toContain('rotate_all'); // unflagged sys_* owner → hidden fail-closed
  });

  it('list_actions dedupes a standalone row that shadows an object-embedded declaration (embedded wins)', async () => {
    const { bridge } = makeStandaloneBridge({ userId: 'u1', systemPermissions: [] }, [standaloneShadowing]);
    const matches = (await bridge.listActions()).filter((a: any) => a.name === 'complete_task');
    expect(matches).toHaveLength(1);
    expect(matches[0].description).not.toMatch(/SHADOW/);
  });

  it('run_action dispatches a standalone body action under its declarative name key', async () => {
    const { bridge, executeAction } = makeStandaloneBridge({ userId: 'u1', systemPermissions: [] }, [standaloneScoped]);
    const res = await bridge.runAction('archive_task', { params: { reason: 'done' } });
    expect(res.ok).toBe(true);
    expect(executeAction).toHaveBeenCalledWith(
      'todo_task',
      'archive_task', // body-based → registered under the declarative name, not a target
      expect.objectContaining({ params: expect.objectContaining({ reason: 'done' }) }),
    );
  });

  it('run_action dispatches a standalone GLOBAL action under the global wildcard key', async () => {
    const { bridge, executeAction } = makeStandaloneBridge({ userId: 'u1', systemPermissions: [] }, [standaloneGlobal]);
    const res = await bridge.runAction('nightly_cleanup', {});
    expect(res.ok).toBe(true);
    expect(executeAction).toHaveBeenCalledWith('global', 'nightly_cleanup', expect.anything());
  });

  it('run_action refuses an unexposed standalone row and never dispatches', async () => {
    const { bridge, executeAction } = makeStandaloneBridge({ userId: 'u1', systemPermissions: [] }, [standaloneUnexposed]);
    await expect(bridge.runAction('raw_reindex', {})).rejects.toThrow(/not exposed to AI/i);
    expect(executeAction).not.toHaveBeenCalled();
  });

  it('run_action blocks an unflagged standalone row owned by a system object', async () => {
    const { bridge, executeAction } = makeStandaloneBridge({ userId: 'u1', systemPermissions: [] }, [standaloneOnSysObject]);
    await expect(bridge.runAction('rotate_all', {})).rejects.toThrow(/system object/i);
    expect(executeAction).not.toHaveBeenCalled();
  });

  it('the bridge tolerates a metadata service without loadMany (standalone source absent)', async () => {
    const { bridge } = makeBridge({ userId: 'u1', systemPermissions: [] }); // makeBridge's metadata mock has no loadMany
    const names = (await bridge.listActions()).map((a: any) => a.name);
    expect(names).toContain('complete_task');
  });
});
