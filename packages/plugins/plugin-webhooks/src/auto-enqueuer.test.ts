// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * AutoEnqueuer end-to-end test.
 *
 * Verifies the bridge between `IRealtimeService` (data events) and the shared
 * `service-messaging` HTTP outbox (ADR-0018 M3 — enqueue via `messaging.enqueueHttp`):
 *
 *   - On startup, subscription rules are loaded from the engine.
 *   - `data.record.created/updated/deleted` events fan out to matching
 *     `sys_webhook` rows, enqueued as `source: 'webhook'`.
 *   - The `triggers` CSV column filters which actions fire.
 *   - The `object_name` field scopes events to a specific object.
 *   - Edits to `sys_webhook` self-heal the cache without restart.
 *   - Enqueue is fire-and-forget (handler never throws or blocks).
 *   - The deterministic dedupKey (`<webhookId>:<eventId>`) collapses replays.
 */

import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BulkDataEventSchema, DataEventSchema } from '@objectstack/spec/api';
import { SECRET_MASK } from '@objectstack/spec/data';
import type {
    IDataEngine,
    IRealtimeService,
    RealtimeEventHandler,
    RealtimeEventPayload,
} from '@objectstack/spec/contracts';
import type { EnqueueHttpInput } from '@objectstack/service-messaging';
import { AutoEnqueuer, WEBHOOK_DEDUP_DIGEST_PREFIX, type HttpEnqueueFn } from './auto-enqueuer.js';
import { METADATA_ACTIVATION_TABLE, currentRecordChangeChain, runInRecordChangeChain } from '@objectstack/core';
import { assertEngineFindOnePredicate } from '@objectstack/metadata-core';

// ---------------------------------------------------------------------------
// Fakes
// ---------------------------------------------------------------------------

/**
 * Records `enqueueHttp` calls and dedups on `(source, dedupKey)` — mirroring the
 * shared outbox's UNIQUE constraint so the replay test still holds.
 */
function makeRecorder() {
    const calls: EnqueueHttpInput[] = [];
    const seen = new Map<string, string>();
    const enqueue: HttpEnqueueFn = async (input) => {
        const key = `${input.source}::${input.dedupKey}`;
        const existing = seen.get(key);
        if (existing) return existing;
        seen.set(key, key);
        calls.push(input);
        return key;
    };
    return { enqueue, calls };
}

class FakeRealtime implements IRealtimeService {
    private subs = new Map<string, { handler: RealtimeEventHandler; opts?: any }>();
    private n = 0;

    async publish(event: RealtimeEventPayload): Promise<void> {
        for (const sub of this.subs.values()) {
            const o = sub.opts ?? {};
            if (o.object && event.object !== o.object) continue;
            await sub.handler(event);
        }
    }
    async subscribe(_channel: string, handler: any, opts?: any): Promise<string> {
        const id = `s-${++this.n}`;
        this.subs.set(id, { handler, opts });
        return id;
    }
    async unsubscribe(id: string): Promise<void> {
        this.subs.delete(id);
    }
}

class FakeEngine implements IDataEngine {
    rows: Record<string, any[]> = {};

    constructor(seed?: Record<string, any[]>) {
        if (seed) this.rows = JSON.parse(JSON.stringify(seed));
    }

    async find(name: string, q?: any): Promise<any[]> {
        const all = this.rows[name] ?? [];
        if (!q?.where) return all;
        return all.filter((r) => Object.entries(q.where).every(([k, v]) => { if (k.startsWith('$')) throw new Error(`fake driver: unsupported operator ${k}`); return r[k] === v; }));
    }
    async findOne(name: string, q?: any): Promise<any> {
        assertEngineFindOnePredicate(name, q);
        return (await this.find(name, q))[0] ?? null;
    }
    async insert(name: string, data: any): Promise<any> {
        const arr = (this.rows[name] = this.rows[name] ?? []);
        arr.push(data);
        return data;
    }
    async update(name: string, data: any, opts?: any): Promise<any> {
        const arr = this.rows[name] ?? [];
        for (const r of arr) {
            if (opts?.where && Object.entries(opts.where).every(([k, v]) => r[k] === v)) {
                Object.assign(r, data);
            }
        }
        return { affected: 0 };
    }
    async delete(name: string, opts?: any): Promise<any> {
        const arr = this.rows[name] ?? [];
        const before = arr.length;
        this.rows[name] = arr.filter(
            (r) =>
                !(
                    opts?.where &&
                    Object.entries(opts.where).every(([k, v]) => {
                        if (k.startsWith('$')) throw new Error(`fake driver: unsupported operator ${k}`);
                        return r[k] === v;
                    })
                ),
        );
        return { affected: before - this.rows[name].length };
    }
    async count(name: string): Promise<number> {
        return (this.rows[name] ?? []).length;
    }
    async aggregate(): Promise<any[]> {
        return [];
    }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function webhook(over: Partial<any> = {}): any {
    return {
        id: over.id ?? 'wh-1',
        name: over.name ?? 'default',
        active: over.active ?? true,
        object_name: over.object_name ?? 'contact',
        triggers: over.triggers ?? 'create,update,delete',
        url: over.url ?? 'https://hooks.example/wh',
        method: 'POST',
        definition_json: over.definition_json,
        ...over,
    };
}

/**
 * A `data.record.*` envelope whose `payload` is a full `DataEvent`
 * (`@objectstack/spec/api`) — what the engine publishes since #4626. Built
 * through the spec schema so the fixture cannot drift from the contract the
 * enqueuer now reads (`recordId` is a required top-level string).
 */
function event(
    type: 'created' | 'updated' | 'deleted',
    object: string,
    record: any,
    timestamp = '2026-05-24T00:00:00.000Z',
    // [#13566] The RECORD's organization, the way the engine stamps it
    // (#14970). Omitted = the spec's one spelling for "belongs to no
    // organization"; the schema refuses the empty string.
    extra: { organizationId?: string } = {},
): RealtimeEventPayload {
    const payload = DataEventSchema.parse({
        id: randomUUID(),
        type: `data.record.${type}`,
        object,
        recordId: String(record.id),
        ...(type === 'deleted' ? {} : { after: record }),
        ...(extra.organizationId !== undefined ? { organizationId: extra.organizationId } : {}),
        timestamp,
    });
    return { type: payload.type, object, payload: { ...payload }, timestamp };
}

/**
 * A `data.records.*` envelope whose `payload` is a full `BulkDataEvent`
 * (#4639) — what the engine publishes for a predicate (`multi: true`) write.
 * Built through the spec schema for the same reason as {@link event}: the
 * fixture cannot drift from the contract the enqueuer reads.
 */
function bulkEvent(
    type: 'updated' | 'deleted',
    object: string,
    matched: number,
    timestamp = '2026-05-24T00:00:00.000Z',
    // [#13566] The ONE organization the tenant wall named for the batch, the
    // way the engine stamps it (#15225 / #15813). Omitted = "the producer did
    // not assert one organization for the batch" — a routine value there.
    extra: { organizationId?: string } = {},
): RealtimeEventPayload {
    const payload = BulkDataEventSchema.parse({
        id: randomUUID(),
        type: `data.records.${type}`,
        object,
        ...(extra.organizationId !== undefined ? { organizationId: extra.organizationId } : {}),
        matched,
        timestamp,
    });
    return { type: payload.type, object, payload: { ...payload }, timestamp };
}

async function flush() {
    await new Promise((r) => setTimeout(r, 0));
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('AutoEnqueuer', () => {
    it('enqueues a delivery when a matching data event fires', async () => {
        const engine = new FakeEngine({ sys_webhook: [webhook()] });
        const realtime = new FakeRealtime();
        const { enqueue, calls } = makeRecorder();
        const ae = new AutoEnqueuer(engine, realtime, enqueue, { refreshIntervalMs: 0 });
        await ae.start();

        await realtime.publish(event('created', 'contact', { id: 'c-1', name: 'Alice' }));
        await flush();

        expect(calls).toHaveLength(1);
        expect(calls[0].source).toBe('webhook');
        expect(calls[0].refId).toBe('wh-1');
        expect(calls[0].url).toBe('https://hooks.example/wh');
        expect(calls[0].label).toBe('data.record.created');
        expect((calls[0].payload as any).recordId).toBe('c-1');
        // [#4626] The delivered body carries the fulfilled DataEvent — the
        // record itself stays nested under `after`, and the envelope keys
        // (object/recordId/action/timestamp) still win.
        expect((calls[0].payload as any).after).toEqual({ id: 'c-1', name: 'Alice' });
        expect((calls[0].payload as any).object).toBe('contact');
        expect((calls[0].payload as any).action).toBe('created');
        await ae.stop();
    });

    // [#13546] The delivery row belongs to the SUBSCRIPTION's organization —
    // `sys_webhook` is organization-scoped (#8554), the enqueuer runs
    // fire-and-forget off the write path with no request context, so the
    // subscription row is the one honest tenant source. Without the stamp the
    // row lands `organization_id = NULL` — the driver's global-row arm — and
    // the redeliver() cross-organization wall (#10740) excludes nothing.
    it("stamps the subscription's organization onto the enqueue input (#13546)", async () => {
        const engine = new FakeEngine({
            sys_webhook: [webhook({ organization_id: 'org_pin_alpha' })],
        });
        const realtime = new FakeRealtime();
        const { enqueue, calls } = makeRecorder();
        const ae = new AutoEnqueuer(engine, realtime, enqueue, { refreshIntervalMs: 0 });
        await ae.start();

        // [#13566] The event names the subscription's own organization: an
        // organization-owned subscription receives only its organization's
        // events now, so the stamp is pinned on a delivery that still happens.
        await realtime.publish(event('created', 'contact', { id: 'c-1' }, undefined, { organizationId: 'org_pin_alpha' }));
        await flush();

        expect(calls).toHaveLength(1);
        // Verbatim from the sys_webhook row — threaded, never fabricated.
        expect(calls[0].organizationId).toBe('org_pin_alpha');
        await ae.stop();
    });

    it('an org-less subscription enqueues with NO organization (the honest global-row shape, #13546)', async () => {
        // The over-denial control: a `single`-posture install has org-less
        // sys_webhook rows, and their events must still deliver — org-less,
        // never refused, never stamped with a guess.
        const engine = new FakeEngine({ sys_webhook: [webhook()] });
        const realtime = new FakeRealtime();
        const { enqueue, calls } = makeRecorder();
        const ae = new AutoEnqueuer(engine, realtime, enqueue, { refreshIntervalMs: 0 });
        await ae.start();

        await realtime.publish(event('created', 'contact', { id: 'c-1' }));
        await flush();

        expect(calls).toHaveLength(1);
        expect(calls[0].organizationId).toBeUndefined();
        await ae.stop();
    });

    it('[#4626] drops an off-contract data event instead of enqueuing it as "unknown"', async () => {
        // Pre-#4626 the enqueuer read `recordId ?? id ?? after?.id ?? 'unknown'`,
        // so a payload that named no record still produced a delivery whose
        // recordId was the literal string 'unknown'. The payload IS a DataEvent
        // now: no top-level string `recordId` means the producer is broken, and
        // the event is dropped loudly rather than tolerated here.
        const engine = new FakeEngine({ sys_webhook: [webhook()] });
        const realtime = new FakeRealtime();
        const { enqueue, calls } = makeRecorder();
        const warn = vi.fn();
        const ae = new AutoEnqueuer(engine, realtime, enqueue, {
            refreshIntervalMs: 0,
            logger: { warn } as any,
        });
        await ae.start();

        await realtime.publish({
            type: 'data.record.created',
            object: 'contact',
            // The pre-fix engine shape for a bulk write: no usable record id.
            payload: { recordId: '', after: 2 },
            timestamp: '2026-05-24T00:00:00.000Z',
        });
        await flush();

        expect(calls).toHaveLength(0);
        expect(warn).toHaveBeenCalled();
        expect(String(warn.mock.calls[0][0])).toContain('off-contract');
        await ae.stop();
    });

    it('skips events for other objects', async () => {
        const engine = new FakeEngine({ sys_webhook: [webhook({ object_name: 'contact' })] });
        const realtime = new FakeRealtime();
        const { enqueue, calls } = makeRecorder();
        const ae = new AutoEnqueuer(engine, realtime, enqueue, { refreshIntervalMs: 0 });
        await ae.start();

        await realtime.publish(event('created', 'lead', { id: 'l-1' }));
        await flush();

        expect(calls).toHaveLength(0);
        await ae.stop();
    });

    it('respects the triggers CSV (create-only webhook ignores updates)', async () => {
        const engine = new FakeEngine({ sys_webhook: [webhook({ triggers: 'create' })] });
        const realtime = new FakeRealtime();
        const { enqueue, calls } = makeRecorder();
        const ae = new AutoEnqueuer(engine, realtime, enqueue, { refreshIntervalMs: 0 });
        await ae.start();

        await realtime.publish(event('created', 'contact', { id: 'c-1' }));
        await realtime.publish(event('updated', 'contact', { id: 'c-1' }, '2026-05-24T00:00:01.000Z'));
        await realtime.publish(event('deleted', 'contact', { id: 'c-1' }, '2026-05-24T00:00:02.000Z'));
        await flush();

        expect(calls).toHaveLength(1);
        expect(calls[0].label).toBe('data.record.created');
        await ae.stop();
    });

    it('parses triggers authored as a multi-select array', async () => {
        // The `triggers` field is now a multi-select stored as an array; the
        // parser must treat it identically to the legacy CSV form.
        const engine = new FakeEngine({ sys_webhook: [webhook({ triggers: ['create'] })] });
        const realtime = new FakeRealtime();
        const { enqueue, calls } = makeRecorder();
        const ae = new AutoEnqueuer(engine, realtime, enqueue, { refreshIntervalMs: 0 });
        await ae.start();

        await realtime.publish(event('created', 'contact', { id: 'c-1' }));
        await realtime.publish(event('updated', 'contact', { id: 'c-1' }, '2026-05-24T00:00:01.000Z'));
        await flush();

        expect(calls).toHaveLength(1);
        expect(calls[0].label).toBe('data.record.created');
        await ae.stop();
    });

    it('parses triggers stored as a JSON-encoded array string', async () => {
        // Some drivers hand a JSON array column back as a string — accept it.
        const engine = new FakeEngine({ sys_webhook: [webhook({ triggers: '["create","update"]' })] });
        const realtime = new FakeRealtime();
        const { enqueue, calls } = makeRecorder();
        const ae = new AutoEnqueuer(engine, realtime, enqueue, { refreshIntervalMs: 0 });
        await ae.start();

        await realtime.publish(event('created', 'contact', { id: 'c-1' }));
        await realtime.publish(event('deleted', 'contact', { id: 'c-1' }, '2026-05-24T00:00:02.000Z'));
        await flush();

        // create + update are subscribed; delete is not.
        expect(calls).toHaveLength(1);
        expect(calls[0].label).toBe('data.record.created');
        await ae.stop();
    });

    it('fans out to multiple matching webhooks', async () => {
        const engine = new FakeEngine({
            sys_webhook: [
                webhook({ id: 'wh-1', name: 'slack', url: 'https://slack.test' }),
                webhook({ id: 'wh-2', name: 'analytics', url: 'https://amplitude.test' }),
            ],
        });
        const realtime = new FakeRealtime();
        const { enqueue, calls } = makeRecorder();
        const ae = new AutoEnqueuer(engine, realtime, enqueue, { refreshIntervalMs: 0 });
        await ae.start();

        await realtime.publish(event('created', 'contact', { id: 'c-1' }));
        await flush();

        expect(calls).toHaveLength(2);
        expect(calls.map((r) => r.url).sort()).toEqual([
            'https://amplitude.test',
            'https://slack.test',
        ]);
        await ae.stop();
    });

    it('skips inactive webhooks', async () => {
        const engine = new FakeEngine({ sys_webhook: [webhook({ active: false })] });
        const realtime = new FakeRealtime();
        const { enqueue, calls } = makeRecorder();
        const ae = new AutoEnqueuer(engine, realtime, enqueue, { refreshIntervalMs: 0 });
        await ae.start();

        await realtime.publish(event('created', 'contact', { id: 'c-1' }));
        await flush();

        expect(calls).toHaveLength(0);
        await ae.stop();
    });

    it('skips manual-only webhooks (no triggers)', async () => {
        const engine = new FakeEngine({ sys_webhook: [webhook({ triggers: '' })] });
        const realtime = new FakeRealtime();
        const { enqueue, calls } = makeRecorder();
        const ae = new AutoEnqueuer(engine, realtime, enqueue, { refreshIntervalMs: 0 });
        await ae.start();

        await realtime.publish(event('created', 'contact', { id: 'c-1' }));
        await flush();

        expect(calls).toHaveLength(0);
        await ae.stop();
    });

    it('warns and ignores a legacy trigger the engine never emits (#3196)', async () => {
        // A row authored before undelete/api were removed keeps its valid
        // triggers; the dead ones are dropped with a warning (drift-guard).
        const engine = new FakeEngine({
            sys_webhook: [webhook({ triggers: 'create,undelete,api' })],
        });
        const realtime = new FakeRealtime();
        const { enqueue, calls } = makeRecorder();
        const warn = vi.fn();
        const ae = new AutoEnqueuer(engine, realtime, enqueue, { refreshIntervalMs: 0, logger: { warn } });
        await ae.start();

        await realtime.publish(event('created', 'contact', { id: 'c-1' }));
        await flush();

        expect(calls).toHaveLength(1); // the valid `create` trigger still fires
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining('undelete'),
            expect.objectContaining({ unknown: expect.arrayContaining(['undelete', 'api']) }),
        );
        await ae.stop();
    });

    it('skips a webhook whose only triggers are removed values (#3196)', async () => {
        const engine = new FakeEngine({ sys_webhook: [webhook({ triggers: 'undelete,api' })] });
        const realtime = new FakeRealtime();
        const { enqueue, calls } = makeRecorder();
        const ae = new AutoEnqueuer(engine, realtime, enqueue, { refreshIntervalMs: 0 });
        await ae.start();

        await realtime.publish(event('created', 'contact', { id: 'c-1' }));
        await flush();

        expect(calls).toHaveLength(0);
        await ae.stop();
    });

    it('says OUT LOUD that a zero-trigger webhook will never fire (ADR-0078 Phase 4)', async () => {
        // The skip used to be silent, under a comment blessing it as "a
        // manual-only webhook" — a mode #3196 removed (no manual fire path
        // exists). A zero-trigger ACTIVE row is a dead subscription that looks
        // armed in Setup, so the skip now warns with the same rule id the
        // author-time gate reports (`webhook/without-triggers`). Inactive rows
        // never reach parseRow (the cache query filters `active: true`), so a
        // deliberately-disabled webhook stays warning-free.
        const engine = new FakeEngine({ sys_webhook: [webhook({ triggers: '' })] });
        const realtime = new FakeRealtime();
        const { enqueue, calls } = makeRecorder();
        const warn = vi.fn();
        const ae = new AutoEnqueuer(engine, realtime, enqueue, { refreshIntervalMs: 0, logger: { warn } });
        await ae.start();

        await realtime.publish(event('created', 'contact', { id: 'c-1' }));
        await flush();

        expect(calls).toHaveLength(0);
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining('webhook/without-triggers'),
            expect.objectContaining({ id: 'wh-1' }),
        );
        expect(String(warn.mock.calls[0][0])).toContain('NEVER fire');
        await ae.stop();
    });

    describe('a webhook saved while the webhooks are being read', () => {
        /** The subscription reads wait for `release()`, each having read its rows when it was asked. */
        async function heldReads() {
            const engine = new FakeEngine({ sys_webhook: [] });
            const realtime = new FakeRealtime();
            const { enqueue, calls } = makeRecorder();
            const ae = new AutoEnqueuer(engine, realtime, enqueue, {
                refreshIntervalMs: 0,
                declaredWebhooks: { list: async () => [] } as any,
            });
            await ae.start();

            const gates: Array<() => void> = [];
            let reads = 0;
            let failNext = false;
            const find = engine.find.bind(engine);
            engine.find = async (name: string, q?: any) => {
                if (name !== 'sys_webhook') return find(name, q);
                reads += 1;
                const rows = [...(await find(name, q))];
                await new Promise<void>((resolve) => gates.push(resolve));
                if (failNext) { failNext = false; throw new Error('connection reset'); }
                return rows;
            };
            const save = async (id: string) => {
                await engine.insert('sys_webhook', webhook({ id, name: id }));
                await realtime.publish(event('created', 'sys_webhook', { id }));
                await flush();
            };
            const release = async () => { gates.shift()?.(); await flush(); };
            const selected = async () => {
                calls.length = 0;
                await realtime.publish(event('created', 'contact', { id: randomUUID() }));
                await flush();
                return calls.map((c) => c.refId).sort();
            };
            return { ae, realtime, save, release, selected, reads: () => reads, waiting: () => gates.length, fail: () => { failNext = true; } };
        }

        it('two webhooks saved back to back both fire: the second save is read after the first read', async () => {
            const { ae, save, release, selected, reads, waiting } = await heldReads();
            await save('wh-1');
            await save('wh-2'); // the read of the first save is still running, and has not seen this one
            expect(reads()).toBe(1);

            await release();
            expect(await selected()).toEqual(['wh-1']);
            expect(reads()).toBe(2);

            await release();
            expect(await selected()).toEqual(['wh-1', 'wh-2']);
            expect(waiting(), 'no third read').toBe(0);
            await ae.stop();
        });

        it('however many are saved during one read, ONE more follows it; a save during that one gets its own', async () => {
            const { ae, save, release, selected, reads, waiting } = await heldReads();
            for (const id of ['wh-1', 'wh-2', 'wh-3', 'wh-4']) await save(id);
            await release();
            expect(reads()).toBe(2);
            await save('wh-5');
            await release();
            expect(await selected()).toEqual(['wh-1', 'wh-2', 'wh-3', 'wh-4']);
            expect(reads()).toBe(3);
            await release();
            expect(await selected()).toEqual(['wh-1', 'wh-2', 'wh-3', 'wh-4', 'wh-5']);
            expect(waiting()).toBe(0);
            await ae.stop();
        });

        it('an activation switched during a running read is followed by one more read', async () => {
            const { ae, realtime, save, release, reads, waiting } = await heldReads();
            await save('wh-1');
            await realtime.publish(event('updated', METADATA_ACTIVATION_TABLE, { id: 'switch-1' }));
            await flush();
            expect(reads()).toBe(1);
            await release();
            expect(reads()).toBe(2);
            await release();
            expect(waiting()).toBe(0);
            await ae.stop();
        });

        it('a read that fails does not stop the one that follows it, and none follows once stopped', async () => {
            const { ae, save, release, selected, reads, fail } = await heldReads();
            await save('wh-1');
            await save('wh-2');
            fail();
            await release();
            await release();
            expect(await selected()).toEqual(['wh-1', 'wh-2']);
            expect(reads()).toBe(2);

            await save('wh-3');
            await save('wh-4');
            await ae.stop();
            await release();
            expect(reads()).toBe(3);
        });
    });

    it('self-heals the cache when sys_webhook changes', async () => {
        const engine = new FakeEngine({ sys_webhook: [] });
        const realtime = new FakeRealtime();
        const { enqueue, calls } = makeRecorder();
        const ae = new AutoEnqueuer(engine, realtime, enqueue, { refreshIntervalMs: 0 });
        await ae.start();

        await realtime.publish(event('created', 'contact', { id: 'c-1' }));
        await flush();
        expect(calls).toHaveLength(0);

        await engine.insert('sys_webhook', webhook());
        await realtime.publish({
            type: 'data.record.created',
            object: 'sys_webhook',
            payload: { recordId: 'wh-1' },
            timestamp: '2026-05-24T00:01:00.000Z',
        });
        await flush();
        await flush(); // Two ticks: the self-heal handler itself awaits refresh

        await realtime.publish(event('created', 'contact', { id: 'c-2' }, '2026-05-24T00:01:01.000Z'));
        await flush();

        expect(calls).toHaveLength(1);
        expect((calls[0].payload as any).recordId).toBe('c-2');
        await ae.stop();
    });

    it('uses a deterministic dedupKey so replays collapse', async () => {
        const engine = new FakeEngine({ sys_webhook: [webhook()] });
        const realtime = new FakeRealtime();
        const { enqueue, calls } = makeRecorder();
        const ae = new AutoEnqueuer(engine, realtime, enqueue, { refreshIntervalMs: 0 });
        await ae.start();

        const evt = event('created', 'contact', { id: 'c-1' });
        await realtime.publish(evt);
        await realtime.publish(evt);
        await flush();

        expect(calls).toHaveLength(1);
        await ae.stop();
    });

    it('handler is fire-and-forget (publish does not block on enqueue)', async () => {
        const engine = new FakeEngine({ sys_webhook: [webhook()] });
        const realtime = new FakeRealtime();
        let slowResolve!: () => void;
        const blocker = new Promise<void>((res) => {
            slowResolve = res;
        });
        const calls: EnqueueHttpInput[] = [];
        const enqueue: HttpEnqueueFn = async (input) => {
            await blocker;
            calls.push(input);
            return 'id';
        };

        const ae = new AutoEnqueuer(engine, realtime, enqueue, { refreshIntervalMs: 0 });
        await ae.start();

        const before = Date.now();
        await realtime.publish(event('created', 'contact', { id: 'c-1' }));
        const elapsed = Date.now() - before;
        expect(elapsed).toBeLessThan(20); // publish must not have awaited blocker

        slowResolve();
        await flush();
        expect(calls).toHaveLength(1);
        await ae.stop();
    });

    it('logs but swallows enqueue errors so other webhooks still fire', async () => {
        const engine = new FakeEngine({
            sys_webhook: [
                webhook({ id: 'wh-bad', url: 'https://bad.test' }),
                webhook({ id: 'wh-good', url: 'https://good.test' }),
            ],
        });
        const realtime = new FakeRealtime();
        const calls: EnqueueHttpInput[] = [];
        const enqueue: HttpEnqueueFn = vi.fn(async (input) => {
            if (input.refId === 'wh-bad') throw new Error('boom');
            calls.push(input);
            return 'id';
        });
        const warn = vi.fn();
        const ae = new AutoEnqueuer(engine, realtime, enqueue, { refreshIntervalMs: 0, logger: { warn } });
        await ae.start();

        await realtime.publish(event('created', 'contact', { id: 'c-1' }));
        await flush();

        expect(calls).toHaveLength(1);
        expect(calls[0].url).toBe('https://good.test');
        expect(warn).toHaveBeenCalled();
        await ae.stop();
    });
});

/**
 * #24835 — a delivery the outbox could not record is a DURABILITY loss: the
 * record write already answered 200 and the webhook still reads active, so it
 * is reported at `error` (AGENTS.md "Degradation log levels"), said once per
 * webhook, and re-armed by the next delivery recorded for that webhook. The
 * measured cause was a payload `JSON.stringify` refused on PostgreSQL; any
 * refused write takes the same path, so the fake throws that error.
 */
describe('AutoEnqueuer — a delivery that could not be recorded is reported at error (#24835)', () => {
    type Line = { level: 'debug' | 'warn' | 'error'; msg: string; meta?: any };
    function capturingLogger() {
        const lines: Line[] = [];
        const logger = {
            info() {},
            debug: (msg: string, meta?: unknown) => { lines.push({ level: 'debug', msg, meta }); },
            warn: (msg: string, meta?: unknown) => { lines.push({ level: 'warn', msg, meta }); },
            error: (msg: string, _err?: unknown, meta?: unknown) => { lines.push({ level: 'error', msg, meta }); },
        };
        // Only the lines about a lost event: they carry its `eventId`.
        const about = (level: Line['level']) => lines.filter((l) => l.level === level && l.meta?.eventId);
        return { logger, about };
    }
    const refused: HttpEnqueueFn = async () => {
        throw new TypeError("Converting circular structure to JSON --> starting at object with constructor 'Timeout'");
    };
    const at = (s: number) => `2026-10-20T00:00:0${s}.000Z`;

    it('reports the first lost delivery once at error, naming the webhook; later losses stay at debug', async () => {
        const engine = new FakeEngine({ sys_webhook: [webhook({ name: 'contact_changed' })] });
        const realtime = new FakeRealtime();
        const { logger, about } = capturingLogger();
        const ae = new AutoEnqueuer(engine, realtime, refused, { refreshIntervalMs: 0, logger });
        await ae.start();

        await realtime.publish(event('updated', 'contact', { id: 'c-1' }, at(1)));
        await realtime.publish(event('updated', 'contact', { id: 'c-1' }, at(2)));
        await flush();
        await ae.stop();

        const errors = about('error');
        expect(errors).toHaveLength(1);
        expect(errors[0].msg).toContain("'contact_changed'");
        expect(errors[0].msg).toContain('sys_http_delivery');
        expect(errors[0].meta).toMatchObject({ webhook: 'contact_changed', eventId: `contact:c-1:updated:${at(1)}` });
        expect(String(errors[0].meta.err)).toContain('circular');
        // The second loss is still on record, with its own event id — not a
        // second error, and never the old bare warn.
        expect(about('debug').map((l) => l.meta.eventId)).toEqual([`contact:c-1:updated:${at(2)}`]);
        expect(about('warn')).toHaveLength(0);
    });

    it('says it once per webhook — one failing webhook does not silence another', async () => {
        const engine = new FakeEngine({
            sys_webhook: [webhook({ id: 'wh-a', name: 'hook_a' }), webhook({ id: 'wh-b', name: 'hook_b' })],
        });
        const realtime = new FakeRealtime();
        const { logger, about } = capturingLogger();
        const ae = new AutoEnqueuer(engine, realtime, refused, { refreshIntervalMs: 0, logger });
        await ae.start();

        await realtime.publish(event('created', 'contact', { id: 'c-1' }, at(1)));
        await flush();
        await ae.stop();

        expect(about('error').map((l) => l.meta.webhook).sort()).toEqual(['hook_a', 'hook_b']);
    });

    it('is loud again once a delivery for the webhook was recorded in between', async () => {
        const engine = new FakeEngine({ sys_webhook: [webhook({ name: 'contact_changed' })] });
        const realtime = new FakeRealtime();
        const { logger, about } = capturingLogger();
        let broken = true;
        const enqueue: HttpEnqueueFn = async (input) => {
            if (broken) return refused(input);
            return 'id';
        };
        const ae = new AutoEnqueuer(engine, realtime, enqueue, { refreshIntervalMs: 0, logger });
        await ae.start();

        await realtime.publish(event('updated', 'contact', { id: 'c-1' }, at(1)));
        await flush();
        broken = false;
        await realtime.publish(event('updated', 'contact', { id: 'c-1' }, at(2)));
        await flush();
        broken = true;
        await realtime.publish(event('updated', 'contact', { id: 'c-1' }, at(3)));
        await flush();
        await ae.stop();

        expect(about('error').map((l) => l.meta.eventId)).toEqual([
            `contact:c-1:updated:${at(1)}`,
            `contact:c-1:updated:${at(3)}`,
        ]);
        expect(about('debug')).toHaveLength(0);
    });

    it('reports a lost bulk delivery through the same register', async () => {
        const engine = new FakeEngine({ sys_webhook: [webhook({ name: 'contact_bulk', triggers: 'bulk_update' })] });
        const realtime = new FakeRealtime();
        const { logger, about } = capturingLogger();
        const ae = new AutoEnqueuer(engine, realtime, refused, { refreshIntervalMs: 0, logger });
        await ae.start();

        await realtime.publish(bulkEvent('updated', 'contact', 3, at(1)));
        await flush();
        await ae.stop();

        const errors = about('error');
        expect(errors).toHaveLength(1);
        expect(errors[0].meta.webhook).toBe('contact_bulk');
        expect(about('warn')).toHaveLength(0);
    });
});

/**
 * #4639 — predicate writes dispatch under their OWN opt-in triggers.
 *
 * A `multi: true` update/delete publishes `data.records.*` carrying a count and
 * no record. Routing that to the existing `update`/`delete` subscribers would
 * hand them a body missing every field they read, so it gets its own trigger
 * pair: `bulk_update` / `bulk_delete`.
 */
describe('AutoEnqueuer — bulk data events (#4639)', () => {
    it('dispatches data.records.updated to a bulk_update subscriber', async () => {
        const engine = new FakeEngine({ sys_webhook: [webhook({ triggers: 'bulk_update' })] });
        const realtime = new FakeRealtime();
        const { enqueue, calls } = makeRecorder();
        const ae = new AutoEnqueuer(engine, realtime, enqueue, { refreshIntervalMs: 0 });
        await ae.start();

        await realtime.publish(bulkEvent('updated', 'contact', 40));
        await flush();

        expect(calls).toHaveLength(1);
        expect(calls[0].label).toBe('data.records.updated');
        const payload = calls[0].payload as any;
        expect(payload.matched).toBe(40);
        expect(payload.object).toBe('contact');
        expect(payload.action).toBe('updated');
        // No record to name — that is the contract, not an omission.
        expect(payload.recordId).toBeUndefined();
        expect(payload.after).toBeUndefined();
        await ae.stop();
    });

    // [#31699 round 3, M4] The bulk path keys its delivery with the same
    // `webhookDedupKey` as the per-record path: past the column's cap (191) a
    // fixed-length digest, never a key the outbox refuses at insert.
    it('a dedup key past 191 is the digest on the bulk path too; one that fits is unchanged', async () => {
        const longId = `wh_${'x'.repeat(160)}`;
        const engine = new FakeEngine({ sys_webhook: [
            webhook({ id: longId, name: 'bulk_long', triggers: 'bulk_update' }),
            webhook({ id: 'wh-short', name: 'bulk_short', triggers: 'bulk_update' }),
        ] });
        const realtime = new FakeRealtime();
        const { enqueue, calls } = makeRecorder();
        const ae = new AutoEnqueuer(engine, realtime, enqueue, { refreshIntervalMs: 0 });
        await ae.start();

        await realtime.publish(bulkEvent('updated', 'contact', 3));
        await flush();

        const byRef = new Map(calls.map((c) => [c.refId, c.dedupKey]));
        expect([...byRef.keys()].sort()).toEqual(['wh-short', longId].sort());
        expect(byRef.get(longId)).toMatch(new RegExp(`^${WEBHOOK_DEDUP_DIGEST_PREFIX}[0-9a-f]{64}$`));
        expect(byRef.get('wh-short')).toMatch(/^wh-short:contact:data\.records\.updated:/);
        await ae.stop();
    });

    it('dispatches data.records.deleted to a bulk_delete subscriber', async () => {
        const engine = new FakeEngine({ sys_webhook: [webhook({ triggers: ['bulk_delete'] })] });
        const realtime = new FakeRealtime();
        const { enqueue, calls } = makeRecorder();
        const ae = new AutoEnqueuer(engine, realtime, enqueue, { refreshIntervalMs: 0 });
        await ae.start();

        await realtime.publish(bulkEvent('deleted', 'contact', 7));
        await flush();

        expect(calls).toHaveLength(1);
        expect(calls[0].label).toBe('data.records.deleted');
        expect((calls[0].payload as any).matched).toBe(7);
        await ae.stop();
    });

    it("the bulk path stamps the subscription's organization too (#13546)", async () => {
        // Same tenant seam as the per-record path — a bulk delivery for an
        // organization-owned subscription must not land as a global row either.
        const engine = new FakeEngine({
            sys_webhook: [webhook({ triggers: 'bulk_update', organization_id: 'org_pin_alpha' })],
        });
        const realtime = new FakeRealtime();
        const { enqueue, calls } = makeRecorder();
        const ae = new AutoEnqueuer(engine, realtime, enqueue, { refreshIntervalMs: 0 });
        await ae.start();

        // [#13566] Same as the per-record pin: the batch is attributed to the
        // subscription's own organization, so the delivery still happens.
        await realtime.publish(bulkEvent('updated', 'contact', 3, undefined, { organizationId: 'org_pin_alpha' }));
        await flush();

        expect(calls).toHaveLength(1);
        expect(calls[0].organizationId).toBe('org_pin_alpha');
        await ae.stop();
    });

    it('does NOT deliver a bulk event to a per-record update subscriber', async () => {
        // The opt-in half of the decision: an existing `update` webhook keeps
        // receiving only bodies shaped the way it already reads them.
        const engine = new FakeEngine({ sys_webhook: [webhook({ triggers: 'create,update,delete' })] });
        const realtime = new FakeRealtime();
        const { enqueue, calls } = makeRecorder();
        const ae = new AutoEnqueuer(engine, realtime, enqueue, { refreshIntervalMs: 0 });
        await ae.start();

        await realtime.publish(bulkEvent('updated', 'contact', 40));
        await realtime.publish(bulkEvent('deleted', 'contact', 40));
        await flush();

        expect(calls).toHaveLength(0);
        await ae.stop();
    });

    it('does NOT deliver a per-record event to a bulk-only subscriber', async () => {
        const engine = new FakeEngine({ sys_webhook: [webhook({ triggers: 'bulk_update,bulk_delete' })] });
        const realtime = new FakeRealtime();
        const { enqueue, calls } = makeRecorder();
        const ae = new AutoEnqueuer(engine, realtime, enqueue, { refreshIntervalMs: 0 });
        await ae.start();

        await realtime.publish(event('updated', 'contact', { id: 'c-1' }));
        await flush();

        expect(calls).toHaveLength(0);
        await ae.stop();
    });

    it('drops an off-contract bulk event instead of guessing a count', async () => {
        const engine = new FakeEngine({ sys_webhook: [webhook({ triggers: 'bulk_update' })] });
        const realtime = new FakeRealtime();
        const { enqueue, calls } = makeRecorder();
        const warn = vi.fn();
        const ae = new AutoEnqueuer(engine, realtime, enqueue, { refreshIntervalMs: 0, logger: { warn } });
        await ae.start();

        // `matched` is the entire substance of a bulk delivery: a wrong one is
        // worse than none, so the event is dropped loudly (same discipline as
        // the #4626 per-record `recordId` check).
        await realtime.publish({
            type: 'data.records.updated',
            object: 'contact',
            payload: { id: randomUUID(), type: 'data.records.updated', object: 'contact' },
            timestamp: '2026-05-24T00:00:00.000Z',
        });
        await flush();

        expect(calls).toHaveLength(0);
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining('BulkDataEvent'),
            expect.anything(),
        );
        await ae.stop();
    });

    it('dedups on the event uuid, so same-millisecond sweeps do not collapse', async () => {
        const engine = new FakeEngine({ sys_webhook: [webhook({ triggers: 'bulk_delete' })] });
        const realtime = new FakeRealtime();
        const { enqueue, calls } = makeRecorder();
        const ae = new AutoEnqueuer(engine, realtime, enqueue, { refreshIntervalMs: 0 });
        await ae.start();

        // Two DISTINCT sweeps sharing a timestamp. A `${object}:${action}:${ts}`
        // key would silently drop the second; the producer's per-event uuid
        // keeps them apart.
        const ts = '2026-05-24T00:00:00.000Z';
        const first = bulkEvent('deleted', 'contact', 3, ts);
        const second = bulkEvent('deleted', 'contact', 5, ts);
        await realtime.publish(first);
        await realtime.publish(second);
        await flush();
        expect(calls).toHaveLength(2);

        // …while a genuine redelivery of the SAME event still collapses.
        await realtime.publish(first);
        await flush();
        expect(calls).toHaveLength(2);
        await ae.stop();
    });

    it('self-heals the cache when sys_webhook is changed by a predicate write', async () => {
        // Deactivating every webhook on an object is a bulk update. If only
        // `data.record.*` refreshed the cache, the enqueuer would keep
        // dispatching from rows the admin just turned off.
        const engine = new FakeEngine({ sys_webhook: [webhook()] });
        const realtime = new FakeRealtime();
        const { enqueue, calls } = makeRecorder();
        const ae = new AutoEnqueuer(engine, realtime, enqueue, { refreshIntervalMs: 0 });
        await ae.start();

        engine.rows.sys_webhook[0].active = false;
        await realtime.publish(bulkEvent('updated', 'sys_webhook', 1));
        await flush();

        await realtime.publish(event('created', 'contact', { id: 'c-1' }));
        await flush();

        expect(calls).toHaveLength(0);
        await ae.stop();
    });
});

/**
 * #13566 — the organization dimension of the match.
 *
 * On a walled deployment (`OS_TENANCY_POSTURE=isolated|group`) every
 * organization's `sys_webhook` rows sit in ONE cache keyed by object name, and
 * the producers now stamp the event with the organization the record belongs
 * to (#14970) or the one the tenant wall named for the batch (#15225 /
 * #15813). Matching on object name alone delivered organization A's records
 * to organization B's endpoint, signed with B's secret.
 *
 * ⭐ Every pin here asserts on WHICH SUBSCRIPTIONS THE ENQUEUER SELECTED —
 * the `refId`s handed to the enqueue seam — never on delivery rows. #13565
 * stamps each delivery with the SUBSCRIPTION's organization, so a leaked
 * delivery reads as natively owned by the receiver while carrying the
 * sender's payload: a test over `sys_http_delivery` rows passes on a live
 * leak.
 */
describe('AutoEnqueuer — organization dimension (#13566)', () => {
    const selected = (calls: EnqueueHttpInput[]) => calls.map((c) => c.refId).sort();

    describe('per-record path (data.record.*)', () => {
        it("fans out ONLY to the subscription of the organization the record belongs to", async () => {
            // The leak pin. Two organizations, each with its own webhook on
            // `contact`; before the fix both received both organizations'
            // records.
            const engine = new FakeEngine({
                sys_webhook: [
                    webhook({ id: 'wh-a', name: 'a', organization_id: 'org_a' }),
                    webhook({ id: 'wh-b', name: 'b', organization_id: 'org_b' }),
                ],
            });
            const realtime = new FakeRealtime();
            const { enqueue, calls } = makeRecorder();
            const warn = vi.fn();
            const ae = new AutoEnqueuer(engine, realtime, enqueue, { refreshIntervalMs: 0, logger: { warn } });
            await ae.start();

            await realtime.publish(event('created', 'contact', { id: 'c-a' }, undefined, { organizationId: 'org_a' }));
            await flush();
            expect(selected(calls)).toEqual(['wh-a']);

            await realtime.publish(
                event('updated', 'contact', { id: 'c-b' }, '2026-05-24T00:00:01.000Z', { organizationId: 'org_b' }),
            );
            await flush();
            expect(selected(calls)).toEqual(['wh-a', 'wh-b']);
            expect(calls.find((c) => c.refId === 'wh-b')!.organizationId).toBe('org_b');
            expect((calls.find((c) => c.refId === 'wh-b')!.payload as any).recordId).toBe('c-b');
            // A foreign organization's subscription is simply not a candidate
            // — the match term working, not a refusal worth a warning.
            expect(warn).not.toHaveBeenCalled();
            await ae.stop();
        });

        it('an org-less subscription does NOT receive an organization-walled record event — loud, once', async () => {
            // The ruling's case, verbatim: a subscription with no organisation
            // ownership does not fan out — loud refusal, never a silent
            // cross-organisation delivery.
            const engine = new FakeEngine({ sys_webhook: [webhook()] });
            const realtime = new FakeRealtime();
            const { enqueue, calls } = makeRecorder();
            const warn = vi.fn();
            const debug = vi.fn();
            const ae = new AutoEnqueuer(engine, realtime, enqueue, {
                refreshIntervalMs: 0,
                logger: { warn, debug },
            });
            await ae.start();

            await realtime.publish(event('created', 'contact', { id: 'c-1' }, undefined, { organizationId: 'org_a' }));
            await flush();
            expect(selected(calls)).toEqual([]);
            expect(warn).toHaveBeenCalledTimes(1);
            expect(warn).toHaveBeenCalledWith(
                expect.stringContaining('belongs to NO organization'),
                expect.objectContaining({ id: 'wh-1', type: 'data.record.created', object: 'contact' }),
            );
            expect(String(warn.mock.calls[0][0])).toContain('refusing to fan out');

            // Said once per subscription: the next refused event, from another
            // organization even, is debug-level.
            await realtime.publish(
                event('created', 'contact', { id: 'c-2' }, '2026-05-24T00:00:01.000Z', { organizationId: 'org_b' }),
            );
            await flush();
            expect(selected(calls)).toEqual([]);
            expect(warn).toHaveBeenCalledTimes(1);
            expect(debug).toHaveBeenCalledWith(expect.stringContaining('still refused'), expect.objectContaining({ id: 'wh-1' }));
            await ae.stop();
        });

        it('an organization-owned subscription does NOT receive a record event that names no organization (fail-closed)', async () => {
            // Absent on a DataEvent is "belongs to no organization" — an
            // environment-wide row, an object outside the wall, or the producer
            // publishing absent rather than substituting the caller's org when it
            // had no row in hand. None of those names organization A.
            const engine = new FakeEngine({ sys_webhook: [webhook({ organization_id: 'org_a' })] });
            const realtime = new FakeRealtime();
            const { enqueue, calls } = makeRecorder();
            const warn = vi.fn();
            const ae = new AutoEnqueuer(engine, realtime, enqueue, { refreshIntervalMs: 0, logger: { warn } });
            await ae.start();

            await realtime.publish(event('created', 'contact', { id: 'c-1' }));
            await flush();
            expect(selected(calls)).toEqual([]);
            expect(warn).toHaveBeenCalledTimes(1);
            expect(warn).toHaveBeenCalledWith(
                expect.stringContaining('names no organization'),
                expect.objectContaining({ id: 'wh-1', subscriptionOrganizationId: 'org_a', eventNamesOrganization: false }),
            );

            // …and its own organization's record still arrives (the positive
            // control on the same subscription).
            await realtime.publish(
                event('created', 'contact', { id: 'c-2' }, '2026-05-24T00:00:01.000Z', { organizationId: 'org_a' }),
            );
            await flush();
            expect(selected(calls)).toEqual(['wh-1']);
            await ae.stop();
        });

        it('an org-less subscription still receives an org-less record event (the single-posture control)', async () => {
            // A `single`-posture deployment stamps nothing on either side —
            // every webhook on every non-walled install lives in this cell.
            const engine = new FakeEngine({ sys_webhook: [webhook()] });
            const realtime = new FakeRealtime();
            const { enqueue, calls } = makeRecorder();
            const warn = vi.fn();
            const ae = new AutoEnqueuer(engine, realtime, enqueue, { refreshIntervalMs: 0, logger: { warn } });
            await ae.start();

            await realtime.publish(event('created', 'contact', { id: 'c-1' }));
            await flush();
            expect(selected(calls)).toEqual(['wh-1']);
            expect(calls[0].organizationId).toBeUndefined();
            expect(warn).not.toHaveBeenCalled();
            await ae.stop();
        });

        it("an any-object ('*') subscription goes through the same organization filter", async () => {
            const engine = new FakeEngine({
                sys_webhook: [
                    webhook({ id: 'wh-star-orgless', name: 'star-orgless', object_name: '' }),
                    webhook({ id: 'wh-star-a', name: 'star-a', object_name: '', organization_id: 'org_a' }),
                    webhook({ id: 'wh-star-b', name: 'star-b', object_name: '', organization_id: 'org_b' }),
                ],
            });
            const realtime = new FakeRealtime();
            const { enqueue, calls } = makeRecorder();
            const warn = vi.fn();
            const ae = new AutoEnqueuer(engine, realtime, enqueue, { refreshIntervalMs: 0, logger: { warn } });
            await ae.start();

            await realtime.publish(event('created', 'lead', { id: 'l-1' }, undefined, { organizationId: 'org_a' }));
            await flush();
            expect(selected(calls)).toEqual(['wh-star-a']);
            expect(warn).toHaveBeenCalledTimes(1);
            expect(warn).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ id: 'wh-star-orgless' }));
            await ae.stop();
        });

        it('drops a record event whose organizationId is present but off-contract, delivering to nobody', async () => {
            const engine = new FakeEngine({
                sys_webhook: [webhook({ id: 'wh-orgless' }), webhook({ id: 'wh-a', organization_id: 'org_a' })],
            });
            const realtime = new FakeRealtime();
            const { enqueue, calls } = makeRecorder();
            const warn = vi.fn();
            const ae = new AutoEnqueuer(engine, realtime, enqueue, { refreshIntervalMs: 0, logger: { warn } });
            await ae.start();

            // The schema refuses '' at the publish site; a producer that did not
            // validate is broken, and the event is dropped loudly — never
            // coerced, never read as "no organization".
            await realtime.publish({
                type: 'data.record.created',
                object: 'contact',
                payload: { recordId: 'c-1', organizationId: '' },
                timestamp: '2026-05-24T00:00:00.000Z',
            });
            await flush();
            expect(selected(calls)).toEqual([]);
            expect(warn).toHaveBeenCalledTimes(1);
            expect(String(warn.mock.calls[0][0])).toContain('off-contract');
            expect(String(warn.mock.calls[0][0])).toContain('organizationId');
            await ae.stop();
        });
    });

    describe('bulk path (data.records.*)', () => {
        it('fans out ONLY to the subscription of the organization the tenant wall named for the batch', async () => {
            const engine = new FakeEngine({
                sys_webhook: [
                    webhook({ id: 'wh-a', name: 'a', triggers: 'bulk_update', organization_id: 'org_a' }),
                    webhook({ id: 'wh-b', name: 'b', triggers: 'bulk_update', organization_id: 'org_b' }),
                ],
            });
            const realtime = new FakeRealtime();
            const { enqueue, calls } = makeRecorder();
            const warn = vi.fn();
            const ae = new AutoEnqueuer(engine, realtime, enqueue, { refreshIntervalMs: 0, logger: { warn } });
            await ae.start();

            await realtime.publish(bulkEvent('updated', 'contact', 12, undefined, { organizationId: 'org_a' }));
            await flush();
            expect(selected(calls)).toEqual(['wh-a']);
            expect((calls[0].payload as any).matched).toBe(12);
            expect(warn).not.toHaveBeenCalled();
            await ae.stop();
        });

        it('an organization-owned subscription does NOT receive a bulk event the producer could not attribute (absent = fail-closed)', async () => {
            // On the bulk path absent is a ROUTINE value: the producer stamps
            // the key only when the Layer 0 wall named exactly one organization
            // (#15687). A system sweep or a cross-membership `group` write
            // publishes it absent, and the contract says a tenant-scoped
            // consumer must not deliver that inside an organization wall.
            const engine = new FakeEngine({
                sys_webhook: [webhook({ triggers: 'bulk_update,bulk_delete', organization_id: 'org_a' })],
            });
            const realtime = new FakeRealtime();
            const { enqueue, calls } = makeRecorder();
            const warn = vi.fn();
            const ae = new AutoEnqueuer(engine, realtime, enqueue, { refreshIntervalMs: 0, logger: { warn } });
            await ae.start();

            await realtime.publish(bulkEvent('updated', 'contact', 40));
            await realtime.publish(bulkEvent('deleted', 'contact', 3));
            await flush();
            // Nothing to send: the one call is the row that says so (below).
            expect(calls.filter((c) => c.undeliverableReason === undefined)).toEqual([]);
            calls.length = 0;
            expect(warn).toHaveBeenCalledTimes(1); // said once, not once per event
            expect(warn).toHaveBeenCalledWith(
                expect.stringContaining('names no organization'),
                expect.objectContaining({ id: 'wh-1', type: 'data.records.updated', eventNamesOrganization: false }),
            );

            // Positive control on the same subscription: a batch the wall
            // attributed to its organization is delivered.
            await realtime.publish(bulkEvent('updated', 'contact', 5, undefined, { organizationId: 'org_a' }));
            await flush();
            expect(selected(calls)).toEqual(['wh-1']);
            await ae.stop();
        });

        describe('the row an unattributed bulk event leaves in the organization of a webhook it is not sent to', () => {
            beforeEach(() => {
                // Only the clock: `flush()` needs the real timers.
                vi.useFakeTimers({ toFake: ['Date'] });
                vi.setSystemTime(new Date('2026-05-24T10:20:00.000Z'));
            });
            afterEach(() => { vi.useRealTimers(); });

            async function started(webhooks: any[], enqueueWith?: HttpEnqueueFn) {
                const engine = new FakeEngine({ sys_webhook: webhooks });
                const realtime = new FakeRealtime();
                const { enqueue, calls } = makeRecorder();
                const error = vi.fn();
                const chains: unknown[] = []; // what the outbox would store beside the row
                const ae = new AutoEnqueuer(engine, realtime, (input) => {
                    chains.push(currentRecordChangeChain());
                    return (enqueueWith ?? enqueue)(input);
                }, {
                    refreshIntervalMs: 0,
                    logger: { warn: vi.fn(), error },
                });
                await ae.start();
                const publish = async (...events: RealtimeEventPayload[]) => {
                    for (const e of events) await realtime.publish(e);
                    await flush();
                };
                return { ae, engine, calls, chains, error, publish };
            }

            it('says that a change was not sent, and nothing of how many records, by whom, which event, or after which flows', async () => {
                const { ae, calls, chains, publish } = await started([
                    webhook({ name: 'crm', triggers: 'bulk_update', organization_id: 'org_a' }),
                ]);
                const sweep = bulkEvent('updated', 'contact', 40);
                (sweep.payload as any).userId = 'usr_other';
                await runInRecordChangeChain({ depth: 1, flows: ['nightly_cleanup'], at: Date.now() }, () => publish(sweep));

                expect(calls).toHaveLength(1);
                const [row] = calls;
                expect(row).toMatchObject({
                    source: 'webhook', refId: 'wh-1', webhookId: 'wh-1', organizationId: 'org_a', label: 'data.records.updated',
                });
                expect(row.payload).toEqual({ object: 'contact', action: 'updated', timestamp: sweep.timestamp });
                expect(row.dedupKey).toBe('bulk-without-organization:org_a:contact:2026-05-24T10');
                expect(JSON.stringify(row)).not.toContain((sweep.payload as any).id);
                expect(chains).toEqual([undefined]);
                expect(row.headers).toBeUndefined();
                expect(row.signingSecret).toBeUndefined();
                expect(row.undeliverableReason).toBe(
                    "Not sent: a bulk change of 'contact' did not say which organization it belongs to, and webhook 'crm' "
                        + "belongs to one. Other webhooks of this organization on 'contact' did not get it either. Such a "
                        + "change is not sent, because its records may be another organization's. This "
                        + 'row cannot be redelivered. More changes of this kind within the same hour are not listed. If the '
                        + "receiver has to stay in step with 'contact', let it read the records again. The bulk changes of a "
                        + 'scheduled flow are sent when the flow names its organization.',
                );
                await ae.stop();
            });

            it('at most one in a clock hour for one organization and one object, however many webhooks, updates and deletes together', async () => {
                const { ae, calls, publish } = await started([
                    webhook({ id: 'wh-a', object_name: '', triggers: 'bulk_update,bulk_delete', organization_id: 'org_a' }),
                    webhook({ id: 'wh-a2', triggers: 'bulk_update', organization_id: 'org_a' }),
                    webhook({ id: 'wh-b', triggers: 'bulk_update', organization_id: 'org_b' }),
                ]);
                const rowsOf = () => calls.map((c) => `${c.organizationId}:${(c.payload as any).object}`).sort();

                await publish(bulkEvent('updated', 'contact', 1), bulkEvent('deleted', 'contact', 1), bulkEvent('updated', 'account', 1));
                expect(rowsOf()).toEqual(['org_a:account', 'org_a:contact', 'org_b:contact']);

                vi.setSystemTime(new Date('2026-05-24T10:59:59.999Z'));
                await publish(bulkEvent('updated', 'contact', 1));
                expect(calls).toHaveLength(3);

                vi.setSystemTime(new Date('2026-05-24T11:00:00.000Z'));
                await publish(bulkEvent('updated', 'contact', 1));
                expect(rowsOf()).toEqual(['org_a:account', 'org_a:contact', 'org_a:contact', 'org_b:contact', 'org_b:contact']);
                await ae.stop();
            });

            it('two organizations each get their own row, and the rows share the object, the action and the time only', async () => {
                const { ae, calls, publish } = await started([
                    webhook({ id: 'wh-a', name: 'a', url: 'https://a.example/wh', triggers: 'bulk_update', organization_id: 'org_a' }),
                    webhook({ id: 'wh-b', name: 'b', url: 'https://b.example/wh', triggers: 'bulk_update', organization_id: 'org_b' }),
                ]);
                await publish(bulkEvent('updated', 'contact', 1));
                const [a, b] = calls as any[];
                expect([a.organizationId, b.organizationId]).toEqual(['org_a', 'org_b']);
                const shared = Object.keys(a).filter((k) => a[k] !== undefined && JSON.stringify(a[k]) === JSON.stringify(b[k]));
                expect(shared.sort()).toEqual(['label', 'method', 'payload', 'source']);
                expect(Object.keys(a.payload).sort()).toEqual(['action', 'object', 'timestamp']);
                await ae.stop();
            });

            it('switching the webhook off and on starts no new hour, and a new webhook does not either', async () => {
                const row = webhook({ triggers: 'bulk_update', organization_id: 'org_a' });
                const { ae, engine, calls, publish } = await started([row]);
                await publish(bulkEvent('updated', 'contact', 1));
                for (const rows of [[{ ...row, active: false }], [row], [row, { ...row, id: 'wh-new', name: 'new' }]]) {
                    engine.rows.sys_webhook = rows;
                    await ae.refresh();
                    await publish(bulkEvent('updated', 'contact', 1));
                }
                expect(calls).toHaveLength(1);
                await ae.stop();
            });

            it('a row that could not be written does not use up the hour', async () => {
                const { enqueue, calls } = makeRecorder();
                let fail = true;
                const { ae, error, publish } = await started(
                    [webhook({ triggers: 'bulk_update', organization_id: 'org_a' })],
                    async (input) => {
                        if (fail) { fail = false; throw new Error('connection reset'); }
                        return enqueue(input);
                    },
                );
                await publish(bulkEvent('updated', 'contact', 1));
                expect(calls).toHaveLength(0);
                expect(error).toHaveBeenCalledTimes(1);
                await publish(bulkEvent('updated', 'contact', 1), bulkEvent('updated', 'contact', 1));
                expect(calls).toHaveLength(1);
                await ae.stop();
            });

            it.each([
                ['another organization’s bulk change', { organization_id: 'org_a' }, () => bulkEvent('updated', 'contact', 1, undefined, { organizationId: 'org_b' })],
                ['a webhook that does not ask for bulk changes', { organization_id: 'org_a', triggers: 'update' }, () => bulkEvent('updated', 'contact', 1)],
                ['a webhook of one company, which takes no bulk change', { organization_id: 'org_a', record_company_id: 'co_1' }, () => bulkEvent('updated', 'contact', 1)],
                ['a webhook of no organization, and a change that names one', {}, () => bulkEvent('updated', 'contact', 1, undefined, { organizationId: 'org_b' })],
                ['a single record that belongs to no organization', { organization_id: 'org_a', triggers: 'update,bulk_update' }, () => event('updated', 'contact', { id: 'c-1' })],
            ])('leaves none for %s', async (_what, over, change) => {
                const { ae, calls, publish } = await started([webhook({ triggers: 'bulk_update', ...over })]);
                await publish(change());
                expect(calls).toEqual([]);
                await ae.stop();
            });
        });

        it('an org-less subscription receives an unattributed bulk event (the deployment-wide consumer the contract names)', async () => {
            const engine = new FakeEngine({ sys_webhook: [webhook({ triggers: 'bulk_update' })] });
            const realtime = new FakeRealtime();
            const { enqueue, calls } = makeRecorder();
            const warn = vi.fn();
            const ae = new AutoEnqueuer(engine, realtime, enqueue, { refreshIntervalMs: 0, logger: { warn } });
            await ae.start();

            await realtime.publish(bulkEvent('updated', 'contact', 40));
            await flush();
            expect(selected(calls)).toEqual(['wh-1']);
            expect(warn).not.toHaveBeenCalled();
            await ae.stop();
        });

        it('an org-less subscription does NOT receive an organization-walled bulk event — loud, once', async () => {
            const engine = new FakeEngine({ sys_webhook: [webhook({ triggers: 'bulk_update' })] });
            const realtime = new FakeRealtime();
            const { enqueue, calls } = makeRecorder();
            const warn = vi.fn();
            const ae = new AutoEnqueuer(engine, realtime, enqueue, { refreshIntervalMs: 0, logger: { warn } });
            await ae.start();

            await realtime.publish(bulkEvent('updated', 'contact', 40, undefined, { organizationId: 'org_a' }));
            await realtime.publish(bulkEvent('updated', 'contact', 41, undefined, { organizationId: 'org_b' }));
            await flush();
            expect(selected(calls)).toEqual([]);
            expect(warn).toHaveBeenCalledTimes(1);
            expect(warn).toHaveBeenCalledWith(
                expect.stringContaining('belongs to NO organization'),
                expect.objectContaining({ id: 'wh-1', type: 'data.records.updated' }),
            );
            await ae.stop();
        });

        it('drops a bulk event whose organizationId is present but off-contract, delivering to nobody', async () => {
            const engine = new FakeEngine({
                sys_webhook: [
                    webhook({ id: 'wh-orgless', triggers: 'bulk_update' }),
                    webhook({ id: 'wh-a', triggers: 'bulk_update', organization_id: 'org_a' }),
                ],
            });
            const realtime = new FakeRealtime();
            const { enqueue, calls } = makeRecorder();
            const warn = vi.fn();
            const ae = new AutoEnqueuer(engine, realtime, enqueue, { refreshIntervalMs: 0, logger: { warn } });
            await ae.start();

            await realtime.publish({
                type: 'data.records.updated',
                object: 'contact',
                payload: { id: randomUUID(), type: 'data.records.updated', object: 'contact', matched: 4, organizationId: 42 },
                timestamp: '2026-05-24T00:00:00.000Z',
            });
            await flush();
            expect(selected(calls)).toEqual([]);
            expect(warn).toHaveBeenCalledTimes(1);
            expect(String(warn.mock.calls[0][0])).toContain('off-contract bulk data event');
            expect(String(warn.mock.calls[0][0])).toContain('organizationId');
            await ae.stop();
        });
    });

    it('the say-once ledger forgets a row the refresh no longer sees, so a re-created row reports again', async () => {
        const engine = new FakeEngine({ sys_webhook: [webhook()] });
        const realtime = new FakeRealtime();
        const { enqueue, calls } = makeRecorder();
        const warn = vi.fn();
        const ae = new AutoEnqueuer(engine, realtime, enqueue, { refreshIntervalMs: 0, logger: { warn } });
        await ae.start();

        await realtime.publish(event('created', 'contact', { id: 'c-1' }, undefined, { organizationId: 'org_a' }));
        await flush();
        expect(warn).toHaveBeenCalledTimes(1);

        // Row deleted → refresh prunes the ledger; row re-created under the
        // same id → its first refusal is loud again.
        engine.rows.sys_webhook = [];
        await ae.refresh();
        engine.rows.sys_webhook = [webhook()];
        await ae.refresh();
        await realtime.publish(
            event('created', 'contact', { id: 'c-2' }, '2026-05-24T00:00:01.000Z', { organizationId: 'org_a' }),
        );
        await flush();
        expect(selected(calls)).toEqual([]);
        expect(warn).toHaveBeenCalledTimes(2);
        await ae.stop();
    });
});

// The outbound body (sent off-box and stored as the delivery row's payload)
// applies the write-response non-exposure rules to the record bodies, by the
// same helper: credential-class fields masked, `internal: true` fields
// omitted. Defence in depth beside the engine's own event-body projection, so
// these events are built UNPROJECTED on purpose. Synthetic values.
describe('AutoEnqueuer outbound body — credential mask and internal-field omission', () => {
    const CREDENTIAL = 'synthetic-credential-e83b';
    const INTERNAL = 'synthetic-internal-4c6d';
    const schemaFor = (name: string) => name !== 'contact' ? undefined : {
        name: 'contact',
        fields: {
            id: { name: 'id', type: 'text' },
            name: { name: 'name', type: 'text' },
            api_token: { name: 'api_token', type: 'secret' },
            lookup_digest: { name: 'lookup_digest', type: 'text', internal: true },
        },
    };

    async function boot() {
        const engine = new FakeEngine({ sys_webhook: [webhook()] });
        (engine as unknown as { getSchema: typeof schemaFor }).getSchema = schemaFor;
        const realtime = new FakeRealtime();
        const { enqueue, calls } = makeRecorder();
        const ae = new AutoEnqueuer(engine, realtime, enqueue, { refreshIntervalMs: 0 });
        await ae.start();
        return { realtime, calls, ae };
    }

    it('masks credential fields and omits internal fields in `after`', async () => {
        const { realtime, calls, ae } = await boot();
        await realtime.publish(event('created', 'contact', {
            id: 'c-1', name: 'Alice', api_token: CREDENTIAL, lookup_digest: INTERNAL,
        }));
        await flush();
        expect(calls).toHaveLength(1);
        const body = calls[0].payload as any;
        expect(body.after).toEqual({ id: 'c-1', name: 'Alice', api_token: SECRET_MASK });
        expect(JSON.stringify(body)).not.toContain(CREDENTIAL);
        expect(JSON.stringify(body)).not.toContain(INTERNAL);
        await ae.stop();
    });

    it('projects `changes` too, and leaves the shared event untouched', async () => {
        const { realtime, calls, ae } = await boot();
        const ev = event('updated', 'contact', { id: 'c-2', name: 'Bob', api_token: CREDENTIAL });
        (ev.payload as any).changes = { api_token: CREDENTIAL, lookup_digest: INTERNAL };
        await realtime.publish(ev);
        await flush();
        const body = calls[0].payload as any;
        expect(body.changes).toEqual({ api_token: SECRET_MASK });
        expect(body.after.api_token).toBe(SECRET_MASK);
        // The realtime bus hands the same event to every subscriber.
        expect((ev.payload as any).after.api_token).toBe(CREDENTIAL);
        expect((ev.payload as any).changes.lookup_digest).toBe(INTERNAL);
        await ae.stop();
    });
});

// A delivery never triggers another delivery: no stored subscription, however
// it names its object, receives an event on the object deliveries are written
// to. The subscriptions object is held to the same rule.
describe('AutoEnqueuer — events on the delivery and webhook objects are never delivered', () => {
    const DELIVERY = 'sys_http_delivery';
    const ALL_TRIGGERS = ['create', 'update', 'delete', 'bulk_update', 'bulk_delete'];

    async function start(rows: any[]) {
        const engine = new FakeEngine({ sys_webhook: rows });
        const realtime = new FakeRealtime();
        const { enqueue, calls } = makeRecorder();
        const logger = { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() };
        const ae = new AutoEnqueuer(engine, realtime, enqueue, { refreshIntervalMs: 0, logger });
        await ae.start();
        return { ae, engine, realtime, calls, logger };
    }

    /** Every event shape the engine publishes for `object`. */
    async function publishAll(realtime: FakeRealtime, object: string) {
        for (const type of ['created', 'updated', 'deleted'] as const) {
            await realtime.publish(event(type, object, { id: 'r-1' }));
        }
        for (const type of ['updated', 'deleted'] as const) {
            await realtime.publish(bulkEvent(type, object, 3));
        }
        await flush();
    }

    /** The log lines about webhook `name`, whatever their level. */
    const about = (logger: Record<string, ReturnType<typeof vi.fn>>, name: string) =>
        Object.values(logger).flatMap((fn) => fn.mock.calls).filter(([m]) => String(m).includes(`'${name}'`));

    it.each([
        ['named exactly', DELIVERY],
        ['no object (any object)', ''],
        ['the any-object key itself', '*'],
    ])('a stored subscription, %s, enqueues nothing for a delivery row', async (_label, object_name) => {
        const { ae, realtime, calls } = await start([webhook({ object_name, triggers: ALL_TRIGGERS })]);
        await publishAll(realtime, DELIVERY);
        expect(calls).toEqual([]);
        await ae.stop();
    });

    it('a webhook with no object still receives every app object', async () => {
        const { ae, realtime, calls } = await start([webhook({ object_name: '', triggers: ALL_TRIGGERS })]);
        await publishAll(realtime, DELIVERY);
        await publishAll(realtime, 'contact');
        expect(calls.map((c) => c.label)).toEqual([
            'data.record.created', 'data.record.updated', 'data.record.deleted',
            'data.records.updated', 'data.records.deleted',
        ]);
        expect(calls.every((c) => (c.payload as any).object === 'contact')).toBe(true);
        await ae.stop();
    });

    it.each([DELIVERY, 'sys_webhook'])('a stored subscription on %s is reported once, not per event or per refresh', async (object_name) => {
        const { ae, realtime, calls, logger } = await start([
            webhook({ id: 'wh-a', name: 'first', object_name }),
            webhook({ id: 'wh-b', name: 'second', object_name }),
        ]);
        await publishAll(realtime, object_name);
        await ae.refresh();
        await publishAll(realtime, object_name);
        expect(calls).toEqual([]);
        for (const name of ['first', 'second']) {
            const lines = about(logger, name);
            expect(lines).toHaveLength(1);
            expect(lines[0][1]).toMatchObject({ webhook: name, object: object_name });
        }
        expect(logger.warn).toHaveBeenCalledTimes(2);
        await ae.stop();
    });

    it('a webhook with no object is reported once, at info, when an event is first withheld from it', async () => {
        const { ae, realtime, logger } = await start([webhook({ name: 'everything', object_name: '', triggers: 'create' })]);
        expect(about(logger, 'everything')).toEqual([]);
        // The two objects no webhook can name are not what it is told of.
        await publishAll(realtime, DELIVERY);
        await publishAll(realtime, 'sys_webhook');
        expect(about(logger, 'everything')).toEqual([]);
        await publishAll(realtime, 'sys_user');
        await publishAll(realtime, 'sys_team');
        await ae.refresh();
        await publishAll(realtime, 'sys_user');
        expect(about(logger, 'everything')).toHaveLength(1);
        expect(about(logger, 'everything')[0][1]).toMatchObject({ object: 'sys_user' });
        expect(logger.info).toHaveBeenCalledTimes(1);
        expect(logger.warn).not.toHaveBeenCalled();
        await ae.stop();
    });

    it('a subscription moved to another object delivers, and is reported again if it is moved back', async () => {
        const { ae, engine, realtime, calls, logger } = await start([webhook({ name: 'moved', object_name: DELIVERY })]);
        engine.rows.sys_webhook[0].object_name = 'contact';
        await ae.refresh();
        await realtime.publish(event('created', 'contact', { id: 'c-1' }));
        await flush();
        expect(calls).toHaveLength(1);
        engine.rows.sys_webhook[0].object_name = DELIVERY;
        await ae.refresh();
        expect(about(logger, 'moved')).toHaveLength(2);
        await ae.stop();
    });
});

// A webhook without an object sends app records only; one that names a
// platform object sends its records without the columns the platform restricts.
// Built from the live schema, so the fixtures declare what the registry would.
describe('AutoEnqueuer — what a webhook sends of a platform object', () => {
    const RESTRICTED = ['manage_platform_settings'];
    const fields = {
        id: { type: 'text' },
        subject: { type: 'text' },
        body: { type: 'textarea', requiredPermissions: RESTRICTED },
        note: { type: 'text', requiredPermissions: [] },
    };
    const SCHEMAS: Record<string, unknown> = {
        sys_probe_log: { name: 'sys_probe_log', fields },
        probe_system: { name: 'probe_system', isSystem: true, fields },
        cloud_probe: { name: 'cloud_probe', fields },
        ai_probe: { name: 'ai_probe', fields },
        sys_probe_list: { name: 'sys_probe_list', requiredPermissions: RESTRICTED, fields },
        sys_probe_read: { name: 'sys_probe_read', requiredPermissions: { read: RESTRICTED }, fields },
        sys_probe_write: { name: 'sys_probe_write', requiredPermissions: { read: [], create: RESTRICTED }, fields },
        probe_app: { name: 'probe_app', isSystem: false, fields: { id: fields.id, subject: fields.subject } },
    };
    const RECORD = { id: 'r-1', subject: 'S', body: 'B', note: 'N' };
    const ALL_TRIGGERS = ['create', 'update', 'delete', 'bulk_update', 'bulk_delete'];

    async function start(rows: any[], getSchema: (name: string) => unknown = (name) => SCHEMAS[name]) {
        const engine = new FakeEngine({ sys_webhook: rows });
        (engine as unknown as { getSchema: typeof getSchema }).getSchema = getSchema;
        const realtime = new FakeRealtime();
        const { enqueue, calls } = makeRecorder();
        const logger = { info: vi.fn(), warn: vi.fn() };
        const ae = new AutoEnqueuer(engine, realtime, enqueue, { refreshIntervalMs: 0, logger });
        await ae.start();
        return { ae, realtime, calls, logger };
    }

    it.each([
        ['one marked isSystem', 'probe_system'],
        ['one with the reserved name', 'sys_probe_log'],
        ['one with the reserved name of the cloud', 'cloud_probe'],
        ['one with the reserved name of the AI service', 'ai_probe'],
        ['one with the reserved name and no schema to read', 'sys_unregistered'],
    ])('a webhook without an object sends no record and no bulk event of a platform object: %s', async (_label, object) => {
        const { ae, realtime, calls, logger } = await start([
            webhook({ id: 'wh-empty', name: 'empty', object_name: '', triggers: ALL_TRIGGERS }),
            webhook({ id: 'wh-star', name: 'star', object_name: '*', triggers: ALL_TRIGGERS }),
        ]);
        await realtime.publish(event('created', object, RECORD));
        await realtime.publish(event('updated', object, RECORD));
        await realtime.publish(event('deleted', object, RECORD));
        await realtime.publish(bulkEvent('updated', object, 3));
        await realtime.publish(bulkEvent('deleted', object, 3));
        await flush();
        expect(calls).toEqual([]);
        // Each webhook is told so once, as information.
        expect(logger.info).toHaveBeenCalledTimes(2);
        expect(logger.warn).not.toHaveBeenCalled();
        await ae.stop();
    });

    it('a webhook without an object sends an app record whole', async () => {
        const { ae, realtime, calls } = await start([webhook({ object_name: '', triggers: ALL_TRIGGERS })]);
        await realtime.publish(event('created', 'probe_app', { id: 'r-1', subject: 'S' }));
        await realtime.publish(bulkEvent('updated', 'probe_app', 3));
        await flush();
        expect(calls.map((c) => c.label)).toEqual(['data.record.created', 'data.records.updated']);
        expect((calls[0].payload as any).after).toEqual({ id: 'r-1', subject: 'S' });
        await ae.stop();
    });

    it.each(['probe_system', 'sys_probe_log', 'cloud_probe', 'ai_probe', 'sys_probe_write'])(
        'a webhook that names %s sends its records without the restricted columns, in every record part',
        async (object) => {
            const { ae, realtime, calls } = await start([webhook({ object_name: object, triggers: ALL_TRIGGERS })]);
            const ev = event('updated', object, RECORD);
            const sent = { subject: 'S', note: 'N' };
            Object.assign(ev.payload as any, {
                changes: { ...sent, body: 'B' }, before: { ...sent, body: 'B' }, previous: { ...sent, body: 'B' },
            });
            await realtime.publish(ev);
            await flush();
            expect(calls).toHaveLength(1);
            expect(calls[0].payload).toMatchObject({ object, recordId: 'r-1', action: 'updated' });
            const { after, changes, before, previous } = calls[0].payload as any;
            expect(after).toEqual({ id: 'r-1', ...sent });
            expect([changes, before, previous]).toEqual([sent, sent, sent]);
            // The realtime bus hands the same event to every subscriber.
            expect((ev.payload as any).after).toEqual(RECORD);
            await ae.stop();
        },
    );

    /** An update that carries every record part the envelope can. */
    const fullUpdate = (object: string) => {
        const ev = event('updated', object, RECORD);
        Object.assign(ev.payload as any, { changes: RECORD, before: RECORD, previous: RECORD });
        return ev;
    };

    it.each([
        ['the list form', 'sys_probe_list'],
        ['read in the per-operation form', 'sys_probe_read'],
    ])('a platform object that asks a permission to be read is sent with no record part: %s', async (_label, object) => {
        const { ae, realtime, calls, logger } = await start([webhook({ object_name: object, triggers: ALL_TRIGGERS })]);
        await realtime.publish(fullUpdate(object));
        await realtime.publish(event('deleted', object, RECORD));
        await flush();
        const [updated, deleted] = calls.map((c) => c.payload as any);
        expect(updated).toMatchObject({ object, recordId: 'r-1', action: 'updated' });
        for (const part of ['after', 'changes', 'before', 'previous']) expect(updated).not.toHaveProperty(part);
        // The shape a delete has.
        expect(Object.keys(updated).sort()).toEqual(Object.keys(deleted).filter((k) => k !== 'after').sort());
        expect(logger.warn).not.toHaveBeenCalled();
        await ae.stop();
    });

    it('a platform object whose schema cannot be read is sent with no record part, and warned about once', async () => {
        const { ae, realtime, calls, logger } = await start(
            [webhook({ object_name: 'sys_probe_log', triggers: ALL_TRIGGERS })],
            () => { throw new Error('no registry'); },
        );
        await realtime.publish(fullUpdate('sys_probe_log'));
        await realtime.publish(event('created', 'sys_probe_log', RECORD));
        await flush();
        expect(calls).toHaveLength(2);
        for (const { payload } of calls) {
            expect(payload).toMatchObject({ object: 'sys_probe_log', recordId: 'r-1' });
            for (const part of ['after', 'changes', 'before', 'previous']) expect(payload).not.toHaveProperty(part);
        }
        expect(logger.warn).toHaveBeenCalledTimes(1);
        expect(logger.warn.mock.calls[0][1]).toEqual({ object: 'sys_probe_log' });
        await ae.stop();
    });

    it('a bulk event of a named platform object carries the count and no record', async () => {
        const { ae, realtime, calls } = await start([webhook({ object_name: 'probe_system', triggers: ALL_TRIGGERS })]);
        await realtime.publish(bulkEvent('updated', 'probe_system', 3));
        await flush();
        expect(calls).toHaveLength(1);
        expect(Object.keys(calls[0].payload as object).sort()).toEqual(
            ['action', 'id', 'matched', 'object', 'timestamp', 'type'],
        );
        await ae.stop();
    });
});
