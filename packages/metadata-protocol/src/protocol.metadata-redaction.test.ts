// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #8154 — the metadata READ path must not serve stored cleartext credentials,
 * and the WRITE path must not turn that scrub into silent credential deletion.
 *
 * Both halves are pinned here because shipping either alone is a defect:
 *
 *  - read alone ⇒ an ordinary `/meta` GET → edit → PUT round trip converts
 *    today's loud `422` into SILENT credential DELETION (measured on
 *    `origin/main`; it is the reason this card is one PR);
 *  - write alone ⇒ nothing changes.
 *
 * Every row here is seeded DIRECTLY into the stub engine, never through
 * `saveMetaItem`. That is not a shortcut — it is the population under test:
 * #8078 closed the write door on inline credentials, so a legacy row holding
 * `config.password` can no longer be created through any authoring path. The
 * rows that leak are the ones written BEFORE that door closed, and only a
 * direct seed reproduces them.
 *
 * ## Anti-vacuity
 *
 * Two arms, both wired:
 *
 *  1. **The redaction assertions go red when the redactor is removed.** The
 *     `ablate the redactor` block re-registers `datasource` with an IDENTITY
 *     redactor through the public `registerMetadataTypeRedactor` overlay and
 *     asserts the cleartext comes back — so the green in the blocks above is a
 *     statement about the redactor running, not about the fixture being
 *     credential-free.
 *  2. **The badge assertions go red when the `_diagnostics` ordering is
 *     inverted.** `computeMetadataDiagnostics` on the REDACTED body returns
 *     `valid:true` (pinned directly below), because the redacted body is
 *     exactly what the post-#8078 schema accepts. So the `valid:false`
 *     assertions on the read exits fail the moment diagnostics are computed
 *     after redaction instead of before — which is the ordering that would
 *     destroy the #8081 item-3 operator inventory.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { assertEngineDeleteDispatch, assertEngineUpdateDispatch, hashSpec, assertEngineFindOnePredicate } from '@objectstack/metadata-core';
import {
    getMetadataTypeRedactor,
    getMetadataTypeSchema,
    registerMetadataTypeRedactor,
} from '@objectstack/spec/kernel';
import {
    ObjectStackProtocolImplementation,
    carryForwardRedactedValues,
    computeMetadataDiagnostics,
    hasMetadataRedactor,
    redactMetadataItem,
} from './index.js';
// `@objectstack/lint` is reached through the save door's author-time gate, a
// dynamic `import()` (`metadata-diagnostics.ts`). Paid here, at collection, so no
// case's `testTimeout` window pays that first load
// (`scripts/check-test-source-alias.mjs`, "The source reach").
import '@objectstack/lint';
// [#20611] Not on the package entry — the gate's half of the carry-forward,
// consumed inside this package only.
import { redactedPathsCarriedForward } from './metadata-redaction.js';
import { NO_PACKAGE_SCOPED_READS } from './no-package-scoped-reads.testkit.js';
import { PLURAL_TO_SINGULAR } from '@objectstack/spec/shared';

interface Row {
    id: string;
    type: string;
    name: string;
    organization_id: string | null;
    package_id: string | null;
    state: string;
    metadata: string;
    checksum?: string;
    version?: number;
}

/** [#24371] One `where` value as the store reads it: `{ $in: [...] }` (the by-name read's both-spellings `type`) or equality. */
const whereValueMatches = (actual: unknown, want: unknown): boolean =>
    want !== null && typeof want === 'object' && Array.isArray((want as { $in?: unknown }).$in)
        ? (want as { $in: unknown[] }).$in.includes(actual)
        : actual === want;

function matches(r: Row, where: Record<string, unknown>): boolean {
    for (const [k, v] of Object.entries(where)) {
        if (v === undefined) continue;
        if (!whereValueMatches((r as any)[k], v)) return false;
    }
    return true;
}

function keyOf(w: Record<string, unknown>) {
    return `${w.type}|${w.name}|${w.organization_id ?? '__env__'}|${w.state ?? 'active'}|${w.package_id ?? '__nopkg__'}`;
}

/** The writable package a first save of a new item names. */
const TEST_PKG = 'test_pkg';

function makeStubEngine() {
    const rows = new Map<string, Row>();
    let nextId = 0;
    const findRow = (w: Record<string, unknown>) => {
        for (const [k, r] of rows) if (matches(r, w)) return { key: k, row: r };
        return null;
    };
    const engine: any = {
        async findOne(_t: string, opts: { where: Record<string, unknown> }) {
            assertEngineFindOnePredicate(_t, opts);
            return findRow(opts.where)?.row ?? null;
        },
        async find(_t: string, opts: { where: Record<string, unknown> }) {
            return Array.from(rows.values()).filter((r) => matches(r, opts.where));
        },
        async insert(table: string, data: Record<string, unknown>) {
            if (table !== 'sys_metadata') return { id: 'side_table' };
            const row = { id: `r_${++nextId}`, ...(data as any) } as Row;
            rows.set(keyOf(data), row);
            return { id: row.id };
        },
        async update(table: string, data: Record<string, unknown>, opts: { where: Record<string, unknown> }) {
            assertEngineUpdateDispatch(data, opts);
            if (table !== 'sys_metadata') return { id: null };
            const found = findRow(opts.where);
            if (!found) return { id: null };
            const merged = { ...found.row, ...(data as any) };
            rows.delete(found.key);
            rows.set(keyOf(merged), merged);
            return { id: found.row.id };
        },
        async delete(_t: string, opts?: Record<string, unknown>) {
            assertEngineDeleteDispatch(opts);
            return { deleted: 0 };
        },
        async transaction<T>(cb: (ctx: any, info: { owned: boolean }) => Promise<T>): Promise<T> {
            return cb(undefined, { owned: true });
        },
        async syncObjectSchema() { /* no DDL in this stub */ },
        registry: {
            ...NO_PACKAGE_SCOPED_READS,
            listItems: () => [],
            isPackageDisabled: () => false,
            getItem: () => undefined,
            registerItem: () => {},
            registerObject: () => {},
            // [#38174] installs {@link TEST_PKG}: a new item is saved into a
            // writable package (ADR-0070 D1).
            getPackage: (id: string) => (id === TEST_PKG ? { manifest: { id } } : undefined),
        },
    };
    return { engine, rows };
}

/** The password the fixture stores inline, and the one embedded in its URL. */
const INLINE_PASSWORD = 'hunter2';
const URL_PASSWORD = 's3cr3t';
const STORED_URL = `postgresql://reporting:${URL_PASSWORD}@db.internal:5432/warehouse`;
/** What the read path serves in the URL's place — username kept, password gone. */
const SERVED_URL = 'postgresql://reporting@db.internal:5432/warehouse';

/**
 * A `datasource` row exactly as it exists at rest from before #8078: an inline
 * `config.password` AND a password embedded in `config.url`. Both spellings
 * matter — dropping the inline key while serving the identical credential one
 * key over would be a scrub in name only.
 */
function legacyDatasourceBody() {
    return {
        name: 'warehouse',
        label: 'Warehouse',
        driver: 'postgres',
        config: {
            host: 'db.internal',
            port: 5432,
            database: 'warehouse',
            username: 'reporting',
            password: INLINE_PASSWORD,
            url: STORED_URL,
        },
    };
}

function seedLegacyRow(rows: Map<string, Row>, state: 'active' | 'draft' = 'active') {
    const where = {
        type: 'datasource',
        name: 'warehouse',
        organization_id: null,
        package_id: null,
        state,
    };
    const body = legacyDatasourceBody();
    rows.set(keyOf(where), {
        id: 'r_seed',
        ...where,
        metadata: JSON.stringify(body),
        // A real row carries its own checksum. Omitting it makes the
        // optimistic-lock parent (`repo.get()` → `row.checksum ?? hashSpec`)
        // disagree with the conflict check (which reads the column), and every
        // save 409s for a reason that has nothing to do with this card.
        checksum: hashSpec(body),
        version: 1,
    } as Row);
}

const storedRow = (rows: Map<string, Row>, state: 'active' | 'draft' = 'active') =>
    Array.from(rows.values()).find((r) => r.name === 'warehouse' && r.state === state)!;

const storedBody = (rows: Map<string, Row>, state: 'active' | 'draft' = 'active') =>
    JSON.parse(storedRow(rows, state).metadata);

/** Every string anywhere in a served payload, so a leak cannot hide in a nested key. */
function allStrings(value: unknown, out: string[] = []): string[] {
    if (typeof value === 'string') out.push(value);
    else if (Array.isArray(value)) value.forEach((v) => allStrings(v, out));
    else if (value && typeof value === 'object') Object.values(value).forEach((v) => allStrings(v, out));
    return out;
}

function expectNoCredential(payload: unknown) {
    const strings = allStrings(payload);
    expect(strings).not.toContain(INLINE_PASSWORD);
    expect(strings.some((s) => s.includes(URL_PASSWORD))).toBe(false);
}

// Restore the built-in after any block that overlays it (the registry overlay
// is process-global, and a leaked identity redactor would silently vacuum every
// later assertion in the run).
const BUILTIN_DATASOURCE_REDACTOR = getMetadataTypeRedactor('datasource')!;
afterEach(() => {
    registerMetadataTypeRedactor('datasource', BUILTIN_DATASOURCE_REDACTOR);
});

describe('#8154 — the seam this card consumes', () => {
    it('resolves a redactor for `datasource`, in both the plural and singular spellings', () => {
        // `GET /api/v1/meta/datasources` arrives as the plural; the registry is
        // keyed singular. A read that normalised one way and not the other
        // would serve cleartext on exactly one of the two URLs.
        expect(hasMetadataRedactor('datasource')).toBe(true);
        expect(hasMetadataRedactor('datasources')).toBe(true);
    });

    it('[#31699, #31527 B-shape item 4] registers no redactor for `email_template`, so a save never takes the carry-forward\'s code-layer read (`readCodeLayerForCarryForward`) for it, whatever package the save names', () => {
        expect(hasMetadataRedactor('email_template')).toBe(false);
        expect(hasMetadataRedactor('email_templates')).toBe(false);
    });

    it('registers no redactor for an ordinary type, and leaves its body by reference', () => {
        expect(hasMetadataRedactor('view')).toBe(false);
        const body = { name: 'v', label: 'V' };
        expect(redactMetadataItem('view', body)).toBe(body);
    });
});

describe('#8154 — the `_diagnostics` ordering is load-bearing (ruling 4)', () => {
    it('the RAW stored body is `valid:false` and the REDACTED body is `valid:true`', () => {
        // This is the whole reason the ordering is pinned rather than assumed,
        // and it is what makes every `valid:false` assertion below an
        // anti-vacuity arm: computing diagnostics AFTER redaction flips the
        // verdict, because the redacted body is precisely the shape #8078's
        // schema accepts. The #8081 item-3 operator inventory — "which rows
        // still hold a stored credential" — is that `valid:false` badge, so an
        // inverted ordering deletes the remedy while the leak looks fixed.
        const raw = legacyDatasourceBody();
        expect(computeMetadataDiagnostics('datasource', raw)?.valid).toBe(false);

        const redacted = redactMetadataItem('datasource', raw);
        expect(computeMetadataDiagnostics('datasource', redacted)?.valid).toBe(true);

        // …and the schema agrees directly, so the pin does not depend on the
        // diagnostics wrapper keeping its current shape.
        const schema = getMetadataTypeSchema('datasource')!;
        expect(schema.safeParse(raw).success).toBe(false);
        expect(schema.safeParse(redacted).success).toBe(true);
    });

    it('does not mutate the stored body — the connect path still reads cleartext', () => {
        const raw = legacyDatasourceBody();
        const redacted = redactMetadataItem('datasource', raw) as any;
        expect(redacted).not.toBe(raw);
        expect(raw.config.password).toBe(INLINE_PASSWORD);
        expect(raw.config.url).toBe(STORED_URL);
        expect(redacted.config.password).toBeUndefined();
        expect(redacted.config.url).toBe(SERVED_URL);
    });
});

describe('#8154 — the read exits withhold the stored credential', () => {
    it('getMetaItems (GET /api/v1/meta/datasources — the card`s named door)', async () => {
        const { engine, rows } = makeStubEngine();
        seedLegacyRow(rows);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const res: any = await protocol.getMetaItems({ type: 'datasource' });
        const item = res.items.find((i: any) => i.name === 'warehouse');
        expect(item).toBeDefined();
        expect(item.config.password).toBeUndefined();
        expect(item.config.url).toBe(SERVED_URL);
        expectNoCredential(res);

        // The migration-inventory badge survives — computed on the RAW body.
        expect(item._diagnostics.valid).toBe(false);

        // …and the stored row is untouched: redaction is a SERVING act.
        expect(storedBody(rows).config.password).toBe(INLINE_PASSWORD);
        expect(storedBody(rows).config.url).toBe(STORED_URL);
    });

    it('getMetaItem (single-item read)', async () => {
        const { engine, rows } = makeStubEngine();
        seedLegacyRow(rows);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const res: any = await protocol.getMetaItem({ type: 'datasource', name: 'warehouse' });
        expect(res.item.config.password).toBeUndefined();
        expect(res.item.config.url).toBe(SERVED_URL);
        expect(res.item._diagnostics.valid).toBe(false);
        expectNoCredential(res);
    });

    it('getMetaItemLayered — ALL THREE layers, `code` and `overlay` included', async () => {
        // The exit `decorateMetadataItem` does not reach: this method computes
        // `_diagnostics` itself and serves its layers raw. Before this change
        // it returned `hunter2` in BOTH `overlay` and `effective`.
        //
        // Redacting `code`/`overlay` is a reading of #7556's deliberate
        // rawness, stated in the PR body for its lane to contest: those layers
        // are raw so a Studio diff shows what the tenant customised, and
        // redacting the key on BOTH sides leaves that diff unchanged.
        const { engine, rows } = makeStubEngine();
        seedLegacyRow(rows);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const res: any = await protocol.getMetaItemLayered({ type: 'datasource', name: 'warehouse' });
        expect(res.overlay).not.toBeNull();
        expect(res.overlay.config.password).toBeUndefined();
        expect(res.overlay.config.url).toBe(SERVED_URL);
        expect(res.effective.config.password).toBeUndefined();
        expect(res.effective.config.url).toBe(SERVED_URL);
        expectNoCredential(res);

        // The badge on this exit is computed from the raw effective body too.
        expect(res._diagnostics.valid).toBe(false);
    });

    it('ABLATION — every assertion above goes red when the redactor is removed', async () => {
        // Anti-vacuity arm 1. Overlay the registry entry with an identity
        // redactor (the public extension seam), re-run the three exits, and
        // watch the cleartext come back. If this block ever goes green, the
        // blocks above are asserting nothing.
        registerMetadataTypeRedactor('datasource', (item) => ({ item, redactedKeys: [] }));

        const { engine, rows } = makeStubEngine();
        seedLegacyRow(rows);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const list: any = await protocol.getMetaItems({ type: 'datasource' });
        expect(list.items[0].config.password).toBe(INLINE_PASSWORD);

        const one: any = await protocol.getMetaItem({ type: 'datasource', name: 'warehouse' });
        expect(one.item.config.url).toBe(STORED_URL);

        const layered: any = await protocol.getMetaItemLayered({ type: 'datasource', name: 'warehouse' });
        expect(layered.overlay.config.password).toBe(INLINE_PASSWORD);
        expect(layered.effective.config.password).toBe(INLINE_PASSWORD);
    });
});

describe('#8154 — the write-path inverse (the read scrub may NOT ship alone)', () => {
    it('the GET → edit → PUT round trip KEEPS the stored credential', async () => {
        const { engine, rows } = makeStubEngine();
        seedLegacyRow(rows);
        const protocol = new ObjectStackProtocolImplementation(engine);

        // Exactly what Studio holds: the SERVED (redacted) document.
        const served: any = (await protocol.getMetaItem({ type: 'datasource', name: 'warehouse' })).item;
        expect(served.config.password).toBeUndefined();

        // The author edits one label and PUTs the whole body back.
        await protocol.saveMetaItem({
            type: 'datasource',
            name: 'warehouse',
            item: { ...served, label: 'Warehouse (edited)' },
        });

        const stored = storedBody(rows);
        expect(stored.label).toBe('Warehouse (edited)');
        // Without the carry-forward, BOTH of these are gone — that is the
        // silent credential deletion this card refuses to ship.
        expect(stored.config.password).toBe(INLINE_PASSWORD);
        expect(stored.config.url).toBe(STORED_URL);
    });

    it('an UNTOUCHED save persists a byte-identical body (#4326 invariant preserved)', async () => {
        const { engine, rows } = makeStubEngine();
        seedLegacyRow(rows);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const before = storedBody(rows);
        const served: any = (await protocol.getMetaItem({ type: 'datasource', name: 'warehouse' })).item;
        await protocol.saveMetaItem({ type: 'datasource', name: 'warehouse', item: served });

        expect(storedBody(rows)).toEqual(before);
    });

    it('the AUTHOR`s word wins — a changed URL is persisted verbatim, not carried over', async () => {
        const { engine, rows } = makeStubEngine();
        seedLegacyRow(rows);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const served: any = (await protocol.getMetaItem({ type: 'datasource', name: 'warehouse' })).item;
        await protocol.saveMetaItem({
            type: 'datasource',
            name: 'warehouse',
            item: { ...served, config: { ...served.config, url: 'postgresql://reporting@db2.internal:5432/warehouse' } },
        });

        const stored = storedBody(rows);
        expect(stored.config.url).toBe('postgresql://reporting@db2.internal:5432/warehouse');
        // The inline password was still untouched by the author, so it stays.
        expect(stored.config.password).toBe(INLINE_PASSWORD);
    });

    it('does NOT launder a typed-in credential past #8078`s write gate', async () => {
        const { engine, rows } = makeStubEngine();
        seedLegacyRow(rows);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const served: any = (await protocol.getMetaItem({ type: 'datasource', name: 'warehouse' })).item;
        await expect(protocol.saveMetaItem({
            type: 'datasource',
            name: 'warehouse',
            item: { ...served, config: { ...served.config, password: 'typed-by-hand' } },
        })).rejects.toMatchObject({ code: 'INVALID_METADATA', status: 422 });

        // Refused ⇒ the stored row is unchanged.
        expect(storedBody(rows).config.password).toBe(INLINE_PASSWORD);
    });

    it('a DRAFT save of a legacy row carries the credential forward from the ACTIVE row', async () => {
        // The load-bearing fallback: the first `?mode=draft` save has no draft
        // row of its own to compare against, while the body the author edited
        // came from the active row. Without it the draft drops the credential
        // and `promoteDraft` later publishes that loss.
        const { engine, rows } = makeStubEngine();
        seedLegacyRow(rows);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const served: any = (await protocol.getMetaItem({ type: 'datasource', name: 'warehouse' })).item;
        await protocol.saveMetaItem({
            type: 'datasource',
            name: 'warehouse',
            mode: 'draft',
            item: { ...served, label: 'Warehouse (draft)' },
        });

        const draft = storedBody(rows, 'draft');
        expect(draft.label).toBe('Warehouse (draft)');
        expect(draft.config.password).toBe(INLINE_PASSWORD);
        expect(draft.config.url).toBe(STORED_URL);
    });
});

describe('#8154 — carryForwardRedactedValues, the three outcomes', () => {
    const stored = legacyDatasourceBody();

    it('carries forward where the incoming body is INDISTINGUISHABLE from what was served', () => {
        const served = redactMetadataItem('datasource', stored) as any;
        const out: any = carryForwardRedactedValues('datasource', served, stored);
        expect(out.config.password).toBe(INLINE_PASSWORD);
        expect(out.config.url).toBe(STORED_URL);
    });

    it('leaves the author`s own value alone', () => {
        const served = redactMetadataItem('datasource', stored) as any;
        const incoming = { ...served, config: { ...served.config, password: 'new-one', url: 'postgresql://u@h:5432/w' } };
        const out: any = carryForwardRedactedValues('datasource', incoming, stored);
        expect(out.config.password).toBe('new-one');
        expect(out.config.url).toBe('postgresql://u@h:5432/w');
    });

    it('⛔ never MINTS a container the author removed', () => {
        // A body with no `config` at all is an author deleting the container.
        // Grafting `config.password` back would create a config holding
        // nothing but a credential.
        const incoming = { name: 'warehouse', label: 'Warehouse', driver: 'postgres' };
        const out: any = carryForwardRedactedValues('datasource', incoming, stored);
        expect(out.config).toBeUndefined();
    });

    it('does not mutate the incoming body, and is a no-op without a redactor', () => {
        const served = redactMetadataItem('datasource', stored) as any;
        const incoming = { ...served, config: { ...served.config } };
        const out = carryForwardRedactedValues('datasource', incoming, stored);
        expect(out).not.toBe(incoming);
        expect((incoming as any).config.password).toBeUndefined();

        const view = { name: 'v', label: 'V' };
        expect(carryForwardRedactedValues('view', view, { name: 'v', secret: 'x' })).toBe(view);
    });
});

// ---------------------------------------------------------------------------
// #20552 — a credential on an ARRAY element: a flow's inbound-hook secret
// ---------------------------------------------------------------------------
//
// The `flow` redactor is registered by `@objectstack/service-automation` (the
// package that knows which start-node key is the hook's HMAC secret), which this
// package does not depend on. The stand-in below emits the SAME path shape that
// redactor is pinned to emit (`nodes.<index>.config.secret`, service-automation
// `flow-credential-projection.test.ts`), so what is exercised here is this
// package's half: every read exit applies it, the execution face does not, and
// the write-path inverse walks an ARRAY hop — by identity, not by position.

const FLOW_SECRET = 'stored-hook-secret-20552';
const ROTATED = 'rotated-hook-secret-20552';

const flowStandInRedactor = (item: Record<string, unknown>) => {
    const nodes = item.nodes;
    if (!Array.isArray(nodes)) return { item, redactedKeys: [] as string[] };
    const redactedKeys: string[] = [];
    const projected = nodes.map((node: any, index: number) => {
        if (node?.type !== 'start' || !node.config || !('secret' in node.config)) return node;
        const { secret: _s, ...rest } = node.config;
        void _s;
        redactedKeys.push(`nodes.${index}.config.secret`);
        return { ...node, config: rest };
    });
    return redactedKeys.length === 0 ? { item, redactedKeys } : { item: { ...item, nodes: projected }, redactedKeys };
};

/** An inbound flow as stored — the start node deliberately NOT first. */
function storedInboundFlow(secret: string = FLOW_SECRET) {
    return {
        name: 'inbound_hook',
        label: 'Inbound hook',
        type: 'api',
        nodes: [
            { id: 'finish', type: 'end', label: 'End' },
            { id: 'begin', type: 'start', label: 'On Webhook', config: { triggerType: 'api', hookId: 'intake', secret } },
        ],
        edges: [{ id: 'e1', source: 'begin', target: 'finish' }],
    };
}

function seedFlowRow(rows: Map<string, Row>) {
    const where = { type: 'flow', name: 'inbound_hook', organization_id: null, package_id: null, state: 'active' };
    const body = storedInboundFlow();
    rows.set(keyOf(where), {
        id: 'r_flow',
        ...where,
        metadata: JSON.stringify(body),
        checksum: hashSpec(body),
        version: 1,
    } as Row);
}

const storedFlowBody = (rows: Map<string, Row>) =>
    JSON.parse(Array.from(rows.values()).find((r) => r.type === 'flow' && r.state === 'active')!.metadata);

const startNodeOf = (flow: any) => (flow.nodes as any[]).find((n) => n.type === 'start');

describe('#20552 — carryForwardRedactedValues walks an array hop by IDENTITY', () => {
    beforeEach(() => registerMetadataTypeRedactor('flow', flowStandInRedactor));

    it('carries the secret back onto the start node even when the edit REORDERED the nodes', () => {
        const stored = storedInboundFlow();
        const served = redactMetadataItem('flow', stored) as any;
        expect(JSON.stringify(served)).not.toContain(FLOW_SECRET);

        // The designer moved the start node to the front and renamed the flow.
        const incoming = { ...served, label: 'Edited', nodes: [served.nodes[1], served.nodes[0]] };
        const out: any = carryForwardRedactedValues('flow', incoming, stored);

        // By position this would have landed on the END node — the one now at
        // the stored start node's index.
        expect(startNodeOf(out).config.secret).toBe(FLOW_SECRET);
        expect(out.nodes[1]).toEqual({ id: 'finish', type: 'end', label: 'End' });
        expect(out.label).toBe('Edited');
        // Copy-on-write: the caller's body is untouched.
        expect(startNodeOf(incoming).config.secret).toBeUndefined();
    });

    it('an explicit value is the author`s word — a rotation replaces the stored secret', () => {
        const stored = storedInboundFlow();
        const served = redactMetadataItem('flow', stored) as any;
        const incoming = structuredClone(served);
        startNodeOf(incoming).config.secret = ROTATED;
        const out: any = carryForwardRedactedValues('flow', incoming, stored);
        expect(startNodeOf(out).config.secret).toBe(ROTATED);
    });

    it('carries nothing where identity cannot be established, or the author removed the container', () => {
        const stored = storedInboundFlow();
        const served = redactMetadataItem('flow', stored) as any;

        // The start node's config was removed — the author's word.
        const noConfig = { ...served, nodes: [served.nodes[0], { ...served.nodes[1], config: undefined }] };
        expect(startNodeOf(carryForwardRedactedValues('flow', noConfig, stored)).config).toBeUndefined();

        // The start node itself is gone.
        const noStart = { ...served, nodes: [served.nodes[0]] };
        expect(carryForwardRedactedValues('flow', noStart, stored)).toEqual(noStart);

        // Two nodes share the stored start node's id — neither is chosen.
        const twins = { ...served, nodes: [served.nodes[1], { ...served.nodes[1], label: 'Twin' }] };
        const out: any = carryForwardRedactedValues('flow', twins, stored);
        expect(out.nodes.every((n: any) => n.config?.secret === undefined)).toBe(true);

        // A stored start node with no `id` gives the hop no identity to follow.
        const idless: any = storedInboundFlow();
        delete idless.nodes[1].id;
        const idlessServed = redactMetadataItem('flow', idless) as any;
        const idlessOut: any = carryForwardRedactedValues('flow', idlessServed, idless);
        expect(startNodeOf(idlessOut).config.secret).toBeUndefined();
    });
});

describe('#20552 — the protocol serves the projection and executes the stored body', () => {
    beforeEach(() => registerMetadataTypeRedactor('flow', flowStandInRedactor));

    it('every read exit withholds the secret; the EXECUTION face carries it', async () => {
        const { engine, rows } = makeStubEngine();
        seedFlowRow(rows);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const list: any = await protocol.getMetaItems({ type: 'flow' });
        expect(list.items.some((i: any) => i.name === 'inbound_hook')).toBe(true);
        const one: any = await protocol.getMetaItem({ type: 'flow', name: 'inbound_hook' });
        expect(one.item.name).toBe('inbound_hook');
        const layered: any = await protocol.getMetaItemLayered({ type: 'flow', name: 'inbound_hook' });
        expect(layered.effective).not.toBeNull();
        for (const served of [list, one, layered]) expect(allStrings(served)).not.toContain(FLOW_SECRET);

        // The engine's face: the same item, the stored secret, no decorations.
        const exec: any = await protocol.getMetaItemsForExecution({ type: 'flows' });
        const executed = exec.items.find((i: any) => i.name === 'inbound_hook');
        expect(startNodeOf(executed).config.secret).toBe(FLOW_SECRET);
        expect(executed._diagnostics).toBeUndefined();
        expect(exec.items.map((i: any) => i.name)).toEqual(list.items.map((i: any) => i.name));
    });

    it('GET → edit → PUT keeps the stored secret; an explicit rotation replaces it', async () => {
        const { engine, rows } = makeStubEngine();
        seedFlowRow(rows);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const served: any = (await protocol.getMetaItem({ type: 'flow', name: 'inbound_hook' })).item;
        const { _diagnostics: _d, ...editable } = served;
        void _d;
        await protocol.saveMetaItem({
            type: 'flow',
            name: 'inbound_hook',
            item: { ...editable, label: 'Edited', nodes: [editable.nodes[1], editable.nodes[0]] },
        });
        let stored = storedFlowBody(rows);
        expect(stored.label).toBe('Edited');
        expect(startNodeOf(stored).config.secret).toBe(FLOW_SECRET);

        const again: any = (await protocol.getMetaItem({ type: 'flow', name: 'inbound_hook' })).item;
        const { _diagnostics: _d2, ...rotated } = again;
        void _d2;
        startNodeOf(rotated).config.secret = ROTATED;
        await protocol.saveMetaItem({ type: 'flow', name: 'inbound_hook', item: rotated });
        stored = storedFlowBody(rows);
        expect(startNodeOf(stored).config.secret).toBe(ROTATED);
    });

    it('ABLATION — with the `flow` redactor removed the served exits carry the secret again', async () => {
        registerMetadataTypeRedactor('flow', (item) => ({ item, redactedKeys: [] }));
        const { engine, rows } = makeStubEngine();
        seedFlowRow(rows);
        const protocol = new ObjectStackProtocolImplementation(engine);
        const one: any = await protocol.getMetaItem({ type: 'flow', name: 'inbound_hook' });
        expect(allStrings(one)).toContain(FLOW_SECRET);
    });
});

// ---------------------------------------------------------------------------
// #20552 — the FIRST save of a CODE-AUTHORED flow (no `sys_metadata` row yet)
// ---------------------------------------------------------------------------
//
// The dominant authoring shape for an inbound flow: the secret is a literal in
// the app's own source, the flow reaches the protocol through the registry, and
// NO overlay row exists until the first Studio save. The read serves the
// registry body projected; the save door must carry the secret forward from
// that same body, or the first overlay row is persisted WITHOUT it — and, since
// an overlay wins every merge, the next boot registers a secretless `api` flow
// the engine refuses, while the save said it succeeded.

/** A stub engine whose REGISTRY holds the code-authored flow, and whose `sys_metadata` holds nothing. */
function makeRegistryOnlyEngine() {
    const stub = makeStubEngine();
    const registryFlow = storedInboundFlow();
    stub.engine.registry.getItem = (type: string, name: string) =>
        (type === 'flow' || type === 'flows') && name === 'inbound_hook' ? structuredClone(registryFlow) : undefined;
    stub.engine.registry.listItems = (type: string) =>
        (type === 'flow' || type === 'flows') ? [structuredClone(registryFlow)] : [];
    return stub;
}

const overlayRow = (rows: Map<string, Row>, state: 'active' | 'draft') =>
    Array.from(rows.values()).find((r) => r.type === 'flow' && r.name === 'inbound_hook' && r.state === state);

describe('#20552 — first save of a registry-only (code-authored) flow keeps its secret', () => {
    beforeEach(() => registerMetadataTypeRedactor('flow', flowStandInRedactor));

    it('the served body saved straight back persists the overlay row WITH the stored secret', async () => {
        const { engine, rows } = makeRegistryOnlyEngine();
        const protocol = new ObjectStackProtocolImplementation(engine);
        expect(overlayRow(rows, 'active')).toBeUndefined();

        const served: any = (await protocol.getMetaItem({ type: 'flow', name: 'inbound_hook' })).item;
        expect(allStrings(served)).not.toContain(FLOW_SECRET);
        const { _diagnostics: _d, ...editable } = served;
        void _d;
        // [#38174] The first stored row of the name is a create: it names a
        // writable package (ADR-0070 D1).
        await protocol.saveMetaItem({
            type: 'flow',
            name: 'inbound_hook',
            item: { ...editable, label: 'Edited in the designer', nodes: [editable.nodes[1], editable.nodes[0]] },
            packageId: TEST_PKG,
        });

        const row = overlayRow(rows, 'active');
        expect(row).toBeDefined();
        const persisted = JSON.parse(row!.metadata);
        expect(persisted.label).toBe('Edited in the designer');
        expect(startNodeOf(persisted).config.secret).toBe(FLOW_SECRET);
    });

    it('a DRAFT save then a publish carries the secret into the active row', async () => {
        const { engine, rows } = makeRegistryOnlyEngine();
        const protocol = new ObjectStackProtocolImplementation(engine);

        const served: any = (await protocol.getMetaItem({ type: 'flow', name: 'inbound_hook' })).item;
        const { _diagnostics: _d, ...editable } = served;
        void _d;
        await protocol.saveMetaItem({ type: 'flow', name: 'inbound_hook', mode: 'draft', item: { ...editable, label: 'Draft edit' }, packageId: TEST_PKG });
        expect(startNodeOf(JSON.parse(overlayRow(rows, 'draft')!.metadata)).config.secret).toBe(FLOW_SECRET);

        await protocol.publishMetaItem({ type: 'flow', name: 'inbound_hook' });
        const active = overlayRow(rows, 'active');
        expect(active).toBeDefined();
        const published = JSON.parse(active!.metadata);
        expect(published.label).toBe('Draft edit');
        expect(startNodeOf(published).config.secret).toBe(FLOW_SECRET);
    });

    it('an explicit value on that first save is the author`s word — a rotation replaces it', async () => {
        const { engine, rows } = makeRegistryOnlyEngine();
        const protocol = new ObjectStackProtocolImplementation(engine);

        const served: any = (await protocol.getMetaItem({ type: 'flow', name: 'inbound_hook' })).item;
        const { _diagnostics: _d, ...rotated } = served;
        void _d;
        startNodeOf(rotated).config.secret = ROTATED;
        await protocol.saveMetaItem({ type: 'flow', name: 'inbound_hook', item: rotated, packageId: TEST_PKG });
        expect(startNodeOf(JSON.parse(overlayRow(rows, 'active')!.metadata)).config.secret).toBe(ROTATED);
    });
});

// ---------------------------------------------------------------------------
// #20590 position 3 — the carry-forward never lands a credential where the
// projection does not withhold it
// ---------------------------------------------------------------------------
//
// The two halves pick positions by different rules. The read side withholds by
// the element's KIND (a flow's start node); the write side follows an array hop
// by the stored element's IDENTITY (`id`). An ordinary round trip that keeps a
// node's id and changes its kind therefore used to graft the stored credential
// onto a node the next read serves whole. The save door runs the carry-forward
// after every authoring gate, so no node-config check stood in the way there.

/**
 * The served body of the seeded flow, relocated: the old start node's kind
 * changed, a new start node added. [#20611] `secret` is what the author types on
 * the NEW start node — omitted, it carries none, and the flow is an `api` flow
 * whose start node holds no secret, which the runtime authoring gate refuses.
 */
function relocate(served: any, secret?: string) {
    const [finish, begin] = served.nodes;
    return {
        ...served,
        nodes: [
            finish,
            { ...begin, type: 'assignment', label: 'Was the start node', config: {} },
            {
                id: 'begin_v2', type: 'start', label: 'On Webhook',
                config: { triggerType: 'api', hookId: 'intake', ...(secret !== undefined ? { secret } : {}) },
            },
        ],
        // `e2` keeps the old start node reached: the save door's flow lint
        // refuses a node no edge reaches (`flow-node-unreachable`), which is
        // not the refusal these tests are about.
        edges: [{ id: 'e1', source: 'begin_v2', target: 'finish' }, { id: 'e2', source: 'begin_v2', target: 'begin' }],
    };
}

describe('#20590 — a relocating round trip never carries a credential into a served position', () => {
    beforeEach(() => registerMetadataTypeRedactor('flow', flowStandInRedactor));

    it('carryForwardRedactedValues drops a carried value the projection would not withhold at its new position', () => {
        const stored = storedInboundFlow();
        const incoming = relocate(redactMetadataItem('flow', stored));
        const out: any = carryForwardRedactedValues('flow', incoming, stored);
        // What the next read serves from the persisted body.
        expect(allStrings(redactMetadataItem('flow', out))).not.toContain(FLOW_SECRET);
        expect(allStrings(out)).not.toContain(FLOW_SECRET);
    });

    it('the save door: the next served read of a relocated flow carries no credential', async () => {
        const { engine, rows } = makeStubEngine();
        seedFlowRow(rows);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const served: any = (await protocol.getMetaItem({ type: 'flow', name: 'inbound_hook' })).item;
        const { _diagnostics: _d, ...editable } = served;
        void _d;
        // [#20611] The new start node carries the author's own secret, so the
        // flow is one the runtime authoring gate admits and the save reaches
        // the carry-forward this test is about; the secretless relocation is
        // the refusal pinned next.
        await protocol.saveMetaItem({ type: 'flow', name: 'inbound_hook', item: relocate(editable, ROTATED) });

        const next: any = await protocol.getMetaItem({ type: 'flow', name: 'inbound_hook' });
        expect(next.item.nodes.map((n: any) => n.id)).toEqual(['finish', 'begin', 'begin_v2']);
        expect(allStrings(next)).not.toContain(FLOW_SECRET);
        expect(allStrings(next)).not.toContain(ROTATED);
        const list: any = await protocol.getMetaItems({ type: 'flow' });
        expect(allStrings(list)).not.toContain(FLOW_SECRET);
        // Nothing was grafted at rest either: the relocated node holds no
        // credential, and the new start node holds only what the author typed.
        const atRest = storedFlowBody(rows);
        expect(allStrings(atRest)).not.toContain(FLOW_SECRET);
        expect(atRest.nodes.find((n: any) => n.id === 'begin').config).toEqual({});
        expect(startNodeOf(atRest).config.secret).toBe(ROTATED);
    });

    it('[#20611] the secretless relocation is REFUSED at the save door — the stored secret is on a node that is no longer a start node', async () => {
        const { engine, rows } = makeStubEngine();
        seedFlowRow(rows);
        const protocol = new ObjectStackProtocolImplementation(engine);
        const before = storedFlowBody(rows);

        const served: any = (await protocol.getMetaItem({ type: 'flow', name: 'inbound_hook' })).item;
        const { _diagnostics: _d, ...editable } = served;
        void _d;
        const err: any = await protocol
            .saveMetaItem({ type: 'flow', name: 'inbound_hook', item: relocate(editable) })
            .catch((e: unknown) => e);

        // The carry-forward would drop the stored secret (#20590 position 3),
        // so nothing is restored at the new start node: absent and not stored.
        expect({ code: err?.code, status: err?.status }).toEqual({ code: 'INVALID_METADATA', status: 422 });
        expect(err.issues.map((i: any) => [i.rule, i.path])).toEqual([
            ['flow-api-trigger-secret-missing', 'flows[0].nodes[2].config.secret'],
        ]);
        // Nothing landed: the row at rest is the seeded one, secret and all.
        expect(storedFlowBody(rows)).toEqual(before);
    });
});

// ---------------------------------------------------------------------------
// #20590 position 1 — a credential inside a REGION, and the removal door
// ---------------------------------------------------------------------------
//
// The real `flow` projection (service-automation `flow-credential-projection.ts`)
// withholds an `http` node's `config.signingSecret` and a start node's
// `config.secret` at every depth, and serves the cleared form (`''`) as
// written. This stand-in emits the SAME path shapes that projection is pinned to
// emit in `flow-credential-positions.test.ts`
// (`nodes.<i>.config.body.nodes.<j>.config.signingSecret`,
// `nodes.<i>.config.branches.<b>.nodes.<j>.config.signingSecret`), so what is
// exercised here is this package's half: the inverse walks those paths.

const SIGNING = 'stored-signing-secret-20590';
const ROTATED_SIGNING = 'rotated-signing-secret-20590';
const STAND_IN_KEYS: Record<string, string> = { start: 'secret', http: 'signingSecret' };
const STAND_IN_REGIONS: Record<string, Array<[string, 'one' | 'many']>> = {
    loop: [['body', 'one']],
    parallel: [['branches', 'many']],
    try_catch: [['try', 'one'], ['catch', 'one']],
};

const regionFlowStandIn = (item: Record<string, unknown>) => {
    const redactedKeys: string[] = [];
    const walkNodes = (nodes: any[], path: string): any[] => nodes.map((node, i) => {
        if (!node || typeof node !== 'object' || !node.config || typeof node.config !== 'object') return node;
        const at = `${path}.${i}`;
        const config = { ...node.config };
        const key = STAND_IN_KEYS[node.type];
        if (key && key in config && config[key] !== '') {
            delete config[key];
            redactedKeys.push(`${at}.config.${key}`);
        }
        for (const [slot, arity] of STAND_IN_REGIONS[node.type] ?? []) {
            const value = config[slot];
            if (arity === 'one' && value?.nodes) config[slot] = { ...value, nodes: walkNodes(value.nodes, `${at}.config.${slot}.nodes`) };
            if (arity === 'many' && Array.isArray(value)) {
                config[slot] = value.map((r: any, b: number) => (r?.nodes ? { ...r, nodes: walkNodes(r.nodes, `${at}.config.${slot}.${b}.nodes`) } : r));
            }
        }
        return { ...node, config };
    });
    if (!Array.isArray(item.nodes)) return { item, redactedKeys };
    const nodes = walkNodes(item.nodes as any[], 'nodes');
    return redactedKeys.length === 0 ? { item, redactedKeys } : { item: { ...item, nodes }, redactedKeys: redactedKeys.sort() };
};

/** A flow whose outbound callouts sit inside a loop body and a parallel branch — the branch deliberately not first. */
function storedCalloutFlow() {
    return {
        name: 'callouts',
        label: 'Callouts',
        type: 'autolaunched',
        nodes: [
            { id: 'begin', type: 'start', label: 'Start', config: {} },
            {
                id: 'each', type: 'loop', label: 'Each',
                config: {
                    collection: { dialect: 'cel', source: 'rows' },
                    body: { nodes: [{ id: 'per_row', type: 'http', label: 'Per row', config: { url: 'https://a', durable: true, signingSecret: SIGNING } }], edges: [] },
                },
            },
            {
                id: 'fan', type: 'parallel', label: 'Fan',
                config: {
                    branches: [
                        { name: 'quiet', nodes: [{ id: 'note', type: 'assignment', label: 'Note', config: {} }] },
                        { name: 'loud', nodes: [{ id: 'push', type: 'http', label: 'Push', config: { url: 'https://b', durable: true, signingSecret: SIGNING } }] },
                    ],
                },
            },
        ],
        // Wired: the save door's flow lint refuses a top-level node no edge reaches.
        edges: [{ id: 's1', source: 'begin', target: 'each' }, { id: 's2', source: 'each', target: 'fan' }],
    };
}

const calloutOf = (flow: any, id: string): any => {
    let hit: any;
    const visit = (nodes: any[]) => nodes.forEach((n) => {
        if (n?.id === id) hit = n;
        const c = n?.config ?? {};
        if (c.body?.nodes) visit(c.body.nodes);
        if (Array.isArray(c.branches)) c.branches.forEach((b: any) => visit(b?.nodes ?? []));
        for (const k of ['try', 'catch']) if (c[k]?.nodes) visit(c[k].nodes);
    });
    visit(flow.nodes);
    return hit;
};

describe('#20590 — the inverse carries a credential back into a region', () => {
    beforeEach(() => registerMetadataTypeRedactor('flow', regionFlowStandIn));
    afterEach(() => registerMetadataTypeRedactor('flow', flowStandInRedactor));

    it('keeps both nested signing secrets on a round trip that also REORDERS the parallel branches', () => {
        const stored = storedCalloutFlow();
        const served: any = redactMetadataItem('flow', stored);
        expect(allStrings(served)).not.toContain(SIGNING);

        const fan = served.nodes[2];
        const incoming = {
            ...served,
            label: 'Edited',
            nodes: [served.nodes[0], served.nodes[1], { ...fan, config: { ...fan.config, branches: [fan.config.branches[1], fan.config.branches[0]] } }],
        };
        const out: any = carryForwardRedactedValues('flow', incoming, stored);
        expect(calloutOf(out, 'per_row').config.signingSecret).toBe(SIGNING);
        expect(calloutOf(out, 'push').config.signingSecret).toBe(SIGNING);
        // The branch the credential came from, not the one now at its old index.
        expect(out.nodes[2].config.branches[0].name).toBe('loud');
        expect(calloutOf(out, 'note').config).toEqual({});
        expect(out.label).toBe('Edited');
        // Copy-on-write: the caller's body is untouched.
        expect(allStrings(incoming)).not.toContain(SIGNING);
    });

    it('carries nothing into a branch that cannot be told apart from another', () => {
        const stored = storedCalloutFlow();
        const served: any = redactMetadataItem('flow', stored);
        const fan = served.nodes[2];
        const twinBranches = { ...fan, config: { ...fan.config, branches: [fan.config.branches[1], structuredClone(fan.config.branches[1])] } };
        const out: any = carryForwardRedactedValues('flow', { ...served, nodes: [served.nodes[0], served.nodes[1], twinBranches] }, stored);
        expect(out.nodes[2].config.branches.every((b: any) => b.nodes[0].config.signingSecret === undefined)).toBe(true);
        expect(calloutOf(out, 'per_row').config.signingSecret).toBe(SIGNING);
    });

    it('the removal door: the empty string clears a signing secret, an absent key keeps it, a value replaces it', () => {
        const stored = storedCalloutFlow();
        const served: any = redactMetadataItem('flow', stored);

        const cleared = structuredClone(served);
        calloutOf(cleared, 'push').config.signingSecret = '';
        const clearedOut: any = carryForwardRedactedValues('flow', cleared, stored);
        expect(calloutOf(clearedOut, 'push').config.signingSecret).toBe('');
        expect(calloutOf(clearedOut, 'per_row').config.signingSecret).toBe(SIGNING);
        // …and the cleared form is served as written, so the next round trip keeps it cleared.
        const reread: any = redactMetadataItem('flow', clearedOut);
        expect(calloutOf(reread, 'push').config.signingSecret).toBe('');
        expect(calloutOf(carryForwardRedactedValues('flow', reread, clearedOut), 'push').config.signingSecret).toBe('');

        const rotated = structuredClone(served);
        calloutOf(rotated, 'push').config.signingSecret = ROTATED_SIGNING;
        expect(calloutOf(carryForwardRedactedValues('flow', rotated, stored), 'push').config.signingSecret).toBe(ROTATED_SIGNING);

        // Absent is never "remove": the served form saved straight back keeps both.
        const kept: any = carryForwardRedactedValues('flow', served, stored);
        expect(calloutOf(kept, 'push').config.signingSecret).toBe(SIGNING);
        expect(calloutOf(kept, 'per_row').config.signingSecret).toBe(SIGNING);
    });

    it('a callout left in place inside a rebuilt region keeps its secret; one whose kind changed in place does not carry it', () => {
        const stored = storedCalloutFlow();
        const served: any = redactMetadataItem('flow', stored);
        const perRow = served.nodes[1].config.body.nodes[0];
        // `push` becomes an assignment in place; `per_row` stays an http node.
        const fan = served.nodes[2];
        const incoming = {
            ...served,
            nodes: [
                served.nodes[0],
                { ...served.nodes[1], config: { ...served.nodes[1].config, body: { nodes: [perRow], edges: [] } } },
                { ...fan, config: { ...fan.config, branches: [fan.config.branches[0], { ...fan.config.branches[1], nodes: [{ ...fan.config.branches[1].nodes[0], type: 'assignment', config: {} }] }] } },
            ],
        };
        const out: any = carryForwardRedactedValues('flow', incoming, stored);
        expect(calloutOf(out, 'per_row').config.signingSecret).toBe(SIGNING);
        expect(calloutOf(out, 'push').type).toBe('assignment');
        expect(calloutOf(out, 'push').config.signingSecret).toBeUndefined();
        expect(allStrings(redactMetadataItem('flow', out))).not.toContain(SIGNING);
    });

    it('the save door round trip: the stored row keeps both nested secrets, and no served read carries them', async () => {
        const { engine, rows } = makeStubEngine();
        const where = { type: 'flow', name: 'callouts', organization_id: null, package_id: null, state: 'active' };
        const body = storedCalloutFlow();
        rows.set(keyOf(where), { id: 'r_callouts', ...where, metadata: JSON.stringify(body), checksum: hashSpec(body), version: 1 } as Row);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const served: any = (await protocol.getMetaItem({ type: 'flow', name: 'callouts' })).item;
        expect(allStrings(served)).not.toContain(SIGNING);
        const { _diagnostics: _d, ...editable } = served;
        void _d;
        await protocol.saveMetaItem({ type: 'flow', name: 'callouts', item: { ...editable, label: 'Edited' } });

        const at = JSON.parse(Array.from(rows.values()).find((r) => r.name === 'callouts' && r.state === 'active')!.metadata);
        expect(at.label).toBe('Edited');
        expect(calloutOf(at, 'per_row').config.signingSecret).toBe(SIGNING);
        expect(calloutOf(at, 'push').config.signingSecret).toBe(SIGNING);
        expect(allStrings(await protocol.getMetaItems({ type: 'flow' }))).not.toContain(SIGNING);
    });
});

// ---------------------------------------------------------------------------
// #20590 patch round 1 — a node MOVED across regions keeps its credential
// ---------------------------------------------------------------------------
//
// The stored path names the credential's container through the regions the
// node sat in at rest. An author who moves that node — out of a loop body, into
// a parallel branch — keeping its id, its kind and the withheld form, sends a
// body in which that path no longer resolves. Skipping the graft there dropped
// the stored secret at save, silently, and the next durable callout went out
// unsigned. The node is found by its id across the whole incoming body instead
// (exactly one match), and the position check still decides whether it lands.

/** {@link storedCalloutFlow} plus a top-level callout, so a node can move INTO a region too. */
function storedMovesFlow() {
    const flow: any = storedCalloutFlow();
    flow.name = 'moves';
    flow.nodes.push({ id: 'call', type: 'http', label: 'Call', config: { url: 'https://c', durable: true, signingSecret: SIGNING } });
    flow.edges.push({ id: 's3', source: 'fan', target: 'call' });
    return flow;
}

const NOOP = (id: string) => ({ id, type: 'assignment', label: id, config: {} });

/** The served body with `per_row` moved from the loop body to the top level (the body keeps a stand-in node). */
function movedOutOfLoop(served: any) {
    const [begin, each, fan, call] = served.nodes;
    const perRow = each.config.body.nodes[0];
    return {
        ...served,
        nodes: [begin, { ...each, config: { ...each.config, body: { nodes: [NOOP('body_noop')], edges: [] } } }, fan, call, perRow],
        edges: [...served.edges, { id: 's4', source: 'call', target: perRow.id }],
    };
}

describe('#20590 round 1 — a node moved across regions keeps its credential', () => {
    beforeEach(() => registerMetadataTypeRedactor('flow', regionFlowStandIn));
    afterEach(() => registerMetadataTypeRedactor('flow', flowStandInRedactor));

    it('(a) an http node moved out of a loop body to the top level: the secret is kept at rest and not served', () => {
        const stored = storedMovesFlow();
        const served: any = redactMetadataItem('flow', stored);
        const incoming = movedOutOfLoop(served);
        const out: any = carryForwardRedactedValues('flow', incoming, stored);
        expect(out.nodes[4].id).toBe('per_row');
        expect(out.nodes[4].config.signingSecret).toBe(SIGNING);
        expect(calloutOf(out, 'push').config.signingSecret).toBe(SIGNING);
        expect(calloutOf(out, 'call').config.signingSecret).toBe(SIGNING);
        expect(allStrings(redactMetadataItem('flow', out))).not.toContain(SIGNING);
        expect(allStrings(incoming)).not.toContain(SIGNING);
    });

    it('(b) an http node moved from the top level into a parallel branch: the secret is kept at rest and not served', () => {
        const stored = storedMovesFlow();
        const served: any = redactMetadataItem('flow', stored);
        const [begin, each, fan, call] = served.nodes;
        const quiet = fan.config.branches[0];
        const incoming = {
            ...served,
            nodes: [begin, each, { ...fan, config: { ...fan.config, branches: [{ ...quiet, nodes: [...quiet.nodes, call] }, fan.config.branches[1]] } }],
        };
        const out: any = carryForwardRedactedValues('flow', incoming, stored);
        expect(out.nodes[2].config.branches[0].nodes[1].id).toBe('call');
        expect(out.nodes[2].config.branches[0].nodes[1].config.signingSecret).toBe(SIGNING);
        expect(calloutOf(out, 'per_row').config.signingSecret).toBe(SIGNING);
        expect(allStrings(redactMetadataItem('flow', out))).not.toContain(SIGNING);
    });

    it('(c) a node moved into a region AND changed in kind: the value is dropped — the position check still wins', () => {
        const stored = storedMovesFlow();
        const served: any = redactMetadataItem('flow', stored);
        const [begin, each, fan, call] = served.nodes;
        const incoming = {
            ...served,
            nodes: [
                begin,
                { ...each, config: { ...each.config, body: { nodes: [...each.config.body.nodes, { ...call, type: 'assignment', config: {} }], edges: [] } } },
                fan,
            ],
        };
        const out: any = carryForwardRedactedValues('flow', incoming, stored);
        expect(calloutOf(out, 'call').type).toBe('assignment');
        expect(calloutOf(out, 'call').config.signingSecret).toBeUndefined();
        expect(calloutOf(out, 'per_row').config.signingSecret).toBe(SIGNING);
        expect(allStrings(redactMetadataItem('flow', out))).not.toContain(SIGNING);
    });

    it('(d) an id duplicated across two regions: nothing is grafted onto either copy', () => {
        const stored = storedMovesFlow();
        const served: any = redactMetadataItem('flow', stored);
        const [begin, each, fan, call] = served.nodes;
        const perRow = each.config.body.nodes[0];
        const [quiet, loud] = fan.config.branches;
        const incoming = {
            ...served,
            nodes: [
                begin,
                { ...each, config: { ...each.config, body: { nodes: [NOOP('body_noop')], edges: [] } } },
                { ...fan, config: { ...fan.config, branches: [{ ...quiet, nodes: [...quiet.nodes, perRow] }, { ...loud, nodes: [...loud.nodes, structuredClone(perRow)] }] } },
                call,
            ],
        };
        const out: any = carryForwardRedactedValues('flow', incoming, stored);
        const copies = out.nodes[2].config.branches.flatMap((b: any) => b.nodes.filter((n: any) => n.id === 'per_row'));
        expect(copies).toHaveLength(2);
        expect(copies.every((n: any) => n.config.signingSecret === undefined)).toBe(true);
        // The unambiguous ones are unaffected.
        expect(calloutOf(out, 'call').config.signingSecret).toBe(SIGNING);
    });

    it('(a) through the save door: the row at rest keeps the moved node\'s secret, and no served read carries it', async () => {
        const { engine, rows } = makeStubEngine();
        const where = { type: 'flow', name: 'moves', organization_id: null, package_id: null, state: 'active' };
        const body = storedMovesFlow();
        rows.set(keyOf(where), { id: 'r_moves', ...where, metadata: JSON.stringify(body), checksum: hashSpec(body), version: 1 } as Row);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const served: any = (await protocol.getMetaItem({ type: 'flow', name: 'moves' })).item;
        expect(allStrings(served)).not.toContain(SIGNING);
        const { _diagnostics: _d, ...editable } = served;
        void _d;
        await protocol.saveMetaItem({ type: 'flow', name: 'moves', item: movedOutOfLoop(editable) });

        const at = JSON.parse(Array.from(rows.values()).find((r) => r.name === 'moves' && r.state === 'active')!.metadata);
        expect(at.nodes.map((n: any) => n.id)).toEqual(['begin', 'each', 'fan', 'call', 'per_row']);
        expect(at.nodes[4].config.signingSecret).toBe(SIGNING);
        expect(calloutOf(at, 'body_noop').config).toEqual({});
        expect(allStrings(await protocol.getMetaItem({ type: 'flow', name: 'moves' }))).not.toContain(SIGNING);
        expect(allStrings(await protocol.getMetaItems({ type: 'flow' }))).not.toContain(SIGNING);
    });
});

// ---------------------------------------------------------------------------
// #20590 patch round 2 — only a NODE can stand where the moved node stood
// ---------------------------------------------------------------------------
//
// The by-id lookup must count the elements that stand where the owner stood —
// the elements of an array under the same key as the owner's container — and
// nothing else. A flow keeps node ids and edge ids in separate spaces, so an
// edge may share a moved node's id and still be a valid flow; counted as a
// second match, it blocked the relocation and dropped the credential at save.

describe('#20590 round 2 — the relocation counts nodes, not every object carrying the id', () => {
    beforeEach(() => registerMetadataTypeRedactor('flow', regionFlowStandIn));
    afterEach(() => registerMetadataTypeRedactor('flow', flowStandInRedactor));

    /** {@link movedOutOfLoop} plus a top-level EDGE whose id is the moved node's. */
    function movedWithEdgeTwin(served: any) {
        const moved: any = movedOutOfLoop(served);
        return { ...moved, edges: [...moved.edges, { id: 'per_row', source: 'begin', target: 'per_row' }] };
    }

    it('(e) a moved node plus an edge sharing its id: the credential is kept', () => {
        const stored = storedMovesFlow();
        const incoming = movedWithEdgeTwin(redactMetadataItem('flow', stored));
        const out: any = carryForwardRedactedValues('flow', incoming, stored);
        expect(out.edges.map((e: any) => e.id)).toEqual(['s1', 's2', 's3', 's4', 'per_row']);
        expect(out.nodes[4].id).toBe('per_row');
        expect(out.nodes[4].config.signingSecret).toBe(SIGNING);
        expect(allStrings(redactMetadataItem('flow', out))).not.toContain(SIGNING);
    });

    it('(e) through the save door: the edge twin is a valid flow, and the row at rest keeps the moved node\'s secret', async () => {
        const { engine, rows } = makeStubEngine();
        const where = { type: 'flow', name: 'moves', organization_id: null, package_id: null, state: 'active' };
        const body = storedMovesFlow();
        rows.set(keyOf(where), { id: 'r_moves', ...where, metadata: JSON.stringify(body), checksum: hashSpec(body), version: 1 } as Row);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const served: any = (await protocol.getMetaItem({ type: 'flow', name: 'moves' })).item;
        const { _diagnostics: _d, ...editable } = served;
        void _d;
        await protocol.saveMetaItem({ type: 'flow', name: 'moves', item: movedWithEdgeTwin(editable) });

        const at = JSON.parse(Array.from(rows.values()).find((r) => r.name === 'moves' && r.state === 'active')!.metadata);
        expect(at.edges.map((e: any) => e.id)).toEqual(['s1', 's2', 's3', 's4', 'per_row']);
        expect(at.nodes[4].config.signingSecret).toBe(SIGNING);
        expect(allStrings(await protocol.getMetaItem({ type: 'flow', name: 'moves' }))).not.toContain(SIGNING);
    });

    it('(f) two NODES sharing the moved node\'s id in different regions: nothing is grafted', () => {
        const stored = storedMovesFlow();
        const served: any = redactMetadataItem('flow', stored);
        const [begin, each, fan, call] = served.nodes;
        const [quiet, loud] = fan.config.branches;
        const incoming = {
            ...served,
            nodes: [
                begin,
                { ...each, config: { ...each.config, body: { nodes: [...each.config.body.nodes, call], edges: [] } } },
                { ...fan, config: { ...fan.config, branches: [{ ...quiet, nodes: [...quiet.nodes, { ...NOOP('call') }] }, loud] } },
            ],
        };
        const out: any = carryForwardRedactedValues('flow', incoming, stored);
        const moved = out.nodes[1].config.body.nodes.find((n: any) => n.id === 'call');
        expect(moved.type).toBe('http');
        expect(moved.config.signingSecret).toBeUndefined();
        expect(out.nodes[2].config.branches[0].nodes.find((n: any) => n.id === 'call').config).toEqual({});
        // The unambiguous ones are unaffected.
        expect(calloutOf(out, 'per_row').config.signingSecret).toBe(SIGNING);
    });
});

// ---------------------------------------------------------------------------
// #20611 — the runtime authoring gate reads the redaction context
// ---------------------------------------------------------------------------
//
// `flow-api-trigger-secret-missing` runs at the runtime publish gate, and the
// gate judges a `/meta` save BEFORE the carry-forward restores the secret the
// read withheld — on purpose, so no gate handles a restored credential. The
// gate is handed the POSITIONS that restore fills instead: withheld and stored
// is present, absent and not stored is missing. #20552's two round-trip pins
// above ("GET → edit → PUT keeps the stored secret…" and "the served body saved
// straight back…") stay green with the rule live; the refusals below are what
// prove it is live at this door in this harness, so those greens are verdicts
// and not a gate that ran nothing.

/** A brand-new `api` flow: nothing at rest, nothing in the registry. */
function freshInboundFlow(config: Record<string, unknown> = { triggerType: 'api', hookId: 'intake' }) {
    const flow: any = storedInboundFlow();
    flow.name = 'fresh_hook';
    flow.nodes[1].config = config;
    return flow;
}

const flowRowsNamed = (rows: Map<string, Row>, name: string) =>
    Array.from(rows.values()).filter((r) => r.type === 'flow' && r.name === name);

describe('#20611 — the runtime authoring gate reads a withheld-and-stored secret as present', () => {
    beforeEach(() => registerMetadataTypeRedactor('flow', flowStandInRedactor));

    it('refuses a secretless NEW api flow at /meta with the rule id, stores nothing — and passes the signed round trip in the same harness', async () => {
        const { engine, rows } = makeStubEngine();
        seedFlowRow(rows);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const err: any = await protocol
            .saveMetaItem({ type: 'flow', name: 'fresh_hook', item: freshInboundFlow(), packageId: TEST_PKG })
            .catch((e: unknown) => e);
        expect({ code: err?.code, status: err?.status }).toEqual({ code: 'INVALID_METADATA', status: 422 });
        expect(err.issues.map((i: any) => [i.rule, i.path])).toEqual([
            ['flow-api-trigger-secret-missing', 'flows[0].nodes[1].config.secret'],
        ]);
        expect(err.rulesRun).toContain('validateFlowApiTriggerSecret');
        expect(flowRowsNamed(rows, 'fresh_hook')).toEqual([]);

        // Same door, same gate: the seeded signed flow's served body, saved
        // straight back, reaches the gate with no secret and is admitted,
        // because its stored secret is restored at that position.
        const served: any = (await protocol.getMetaItem({ type: 'flow', name: 'inbound_hook' })).item;
        const { _diagnostics: _d, ...editable } = served;
        void _d;
        expect(startNodeOf(editable).config.secret).toBeUndefined();
        await expect(
            protocol.saveMetaItem({ type: 'flow', name: 'inbound_hook', item: { ...editable, label: 'Edited' } }),
        ).resolves.toMatchObject({ success: true });
        expect(startNodeOf(storedFlowBody(rows)).config.secret).toBe(FLOW_SECRET);

        // …and the new flow is admitted once its author gives it a secret.
        await expect(
            protocol.saveMetaItem({
                type: 'flow',
                name: 'fresh_hook',
                item: freshInboundFlow({ triggerType: 'api', hookId: 'intake', secret: ROTATED }),
                packageId: TEST_PKG,
            }),
        ).resolves.toMatchObject({ success: true });
    });

    it('the draft door is not a bypass: a secretless api draft saves, and its PUBLISH is refused with no active row', async () => {
        const { engine, rows } = makeStubEngine();
        const protocol = new ObjectStackProtocolImplementation(engine);

        await protocol.saveMetaItem({ type: 'flow', name: 'fresh_hook', mode: 'draft', item: freshInboundFlow(), packageId: TEST_PKG });
        expect(flowRowsNamed(rows, 'fresh_hook').map((r) => r.state)).toEqual(['draft']);

        const err: any = await protocol.publishMetaItem({ type: 'flow', name: 'fresh_hook' }).catch((e: unknown) => e);
        expect({ code: err?.code, status: err?.status }).toEqual({ code: 'INVALID_METADATA', status: 422 });
        expect(err.issues.map((i: any) => i.rule)).toEqual(['flow-api-trigger-secret-missing']);
        expect(flowRowsNamed(rows, 'fresh_hook').map((r) => r.state)).toEqual(['draft']);
    });

    it('absent and not stored is missing: the round trip of a stored api flow that never had a secret is refused, the row untouched', async () => {
        const { engine, rows } = makeStubEngine();
        const where = { type: 'flow', name: 'inbound_hook', organization_id: null, package_id: null, state: 'active' };
        const unsigned: any = storedInboundFlow();
        delete unsigned.nodes[1].config.secret;
        rows.set(keyOf(where), { id: 'r_unsigned', ...where, metadata: JSON.stringify(unsigned), checksum: hashSpec(unsigned), version: 1 } as Row);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const served: any = (await protocol.getMetaItem({ type: 'flow', name: 'inbound_hook' })).item;
        const { _diagnostics: _d, ...editable } = served;
        void _d;
        const err: any = await protocol
            .saveMetaItem({ type: 'flow', name: 'inbound_hook', item: { ...editable, label: 'Edited' } })
            .catch((e: unknown) => e);
        expect({ code: err?.code, status: err?.status }).toEqual({ code: 'INVALID_METADATA', status: 422 });
        expect(err.issues.map((i: any) => [i.rule, i.path])).toEqual([
            ['flow-api-trigger-secret-missing', 'flows[0].nodes[1].config.secret'],
        ]);
        expect(storedFlowBody(rows)).toEqual(unsigned);
    });

    it('an explicit blank secret is the author`s word, not a withheld one: refused, and the stored secret stays at rest', async () => {
        const { engine, rows } = makeStubEngine();
        seedFlowRow(rows);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const served: any = (await protocol.getMetaItem({ type: 'flow', name: 'inbound_hook' })).item;
        const { _diagnostics: _d, ...cleared } = served;
        void _d;
        startNodeOf(cleared).config.secret = '';
        const err: any = await protocol
            .saveMetaItem({ type: 'flow', name: 'inbound_hook', item: cleared })
            .catch((e: unknown) => e);
        expect({ code: err?.code, status: err?.status }).toEqual({ code: 'INVALID_METADATA', status: 422 });
        expect(err.issues.map((i: any) => i.rule)).toEqual(['flow-api-trigger-secret-missing']);
        expect(startNodeOf(storedFlowBody(rows)).config.secret).toBe(FLOW_SECRET);
    });

    it('redactedPathsCarriedForward names exactly the positions carryForwardRedactedValues fills, in the INCOMING body', () => {
        const stored = storedInboundFlow();
        const served: any = redactMetadataItem('flow', stored);
        const changedPaths = (incoming: any) => {
            const out: any = carryForwardRedactedValues('flow', incoming, stored);
            return out.nodes.flatMap((n: any, i: number) =>
                n.config?.secret !== incoming.nodes[i]?.config?.secret ? [`nodes.${i}.config.secret`] : [],
            );
        };
        const cases: Array<[string, any]> = [
            ['served, as is', served],
            ['reordered — the start node moves to index 0', { ...served, nodes: [served.nodes[1], served.nodes[0]] }],
            ['rotated — the author`s word', { ...served, nodes: [served.nodes[0], { ...served.nodes[1], config: { ...served.nodes[1].config, secret: ROTATED } }] }],
            ['relocated — the old start node is an assignment now', relocate(served)],
        ];
        const expected: Record<string, string[]> = {
            'served, as is': ['nodes.1.config.secret'],
            'reordered — the start node moves to index 0': ['nodes.0.config.secret'],
            'rotated — the author`s word': [],
            'relocated — the old start node is an assignment now': [],
        };
        for (const [label, incoming] of cases) {
            expect(redactedPathsCarriedForward('flow', incoming, stored), label).toEqual(expected[label]);
            expect(changedPaths(incoming), label).toEqual(expected[label]);
        }
        // No redactor, no positions.
        expect(redactedPathsCarriedForward('view', { name: 'v' }, { name: 'v', secret: 'x' })).toEqual([]);
    });
});

// ---------------------------------------------------------------------------
// The `connector` read: a top-level key the authored entry does not declare
// ---------------------------------------------------------------------------
//
// A row stored while the connector entry was open can hold a top-level key the
// entry does not declare. Seeded directly, never through `saveMetaItem`: the
// save door now refuses such a key, so only a direct seed reproduces the row.

const ROOT_KEY_VALUE = 'TEST_PLACEHOLDER_ROOT_KEY_VALUE';
const ROOT_PLAIN_VALUE = 'TEST_PLACEHOLDER_ROOT_PLAIN_VALUE';

function storedConnectorBody() {
    return {
        name: 'vendor_api',
        label: 'Vendor API',
        type: 'api',
        provider: 'rest',
        providerConfig: { baseUrl: 'https://api.vendor.example/v1' },
        auth: { type: 'bearer', credentialRef: 'VENDOR_API_TOKEN' },
        apiKey: ROOT_KEY_VALUE,
        region: ROOT_PLAIN_VALUE,
    };
}

function seedConnectorRow(rows: Map<string, Row>) {
    const where = { type: 'connector', name: 'vendor_api', organization_id: null, package_id: null, state: 'active' };
    const body = storedConnectorBody();
    rows.set(keyOf(where), {
        id: 'r_connector',
        ...where,
        metadata: JSON.stringify(body),
        checksum: hashSpec(body),
        version: 1,
    } as Row);
}

const storedConnector = (rows: Map<string, Row>) =>
    JSON.parse(Array.from(rows.values()).find((r) => r.type === 'connector' && r.state === 'active')!.metadata);

function expectRootKeysWithheld(served: any) {
    expect(served).not.toHaveProperty('apiKey');
    expect(served).not.toHaveProperty('region');
    expect(served.name).toBe('vendor_api');
    expect(served.providerConfig).toEqual({ baseUrl: 'https://api.vendor.example/v1' });
}

function expectNoRootKeyValue(payload: unknown) {
    const strings = allStrings(payload);
    expect(strings.some((s) => s.includes(ROOT_KEY_VALUE) || s.includes(ROOT_PLAIN_VALUE))).toBe(false);
}

const BUILTIN_CONNECTOR_REDACTOR = getMetadataTypeRedactor('connector')!;

describe('the connector read withholds root keys the entry shape does not declare', () => {
    afterEach(() => registerMetadataTypeRedactor('connector', BUILTIN_CONNECTOR_REDACTOR));

    it('withholds undeclared root keys on read: the item read', async () => {
        const { engine, rows } = makeStubEngine();
        seedConnectorRow(rows);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const res: any = await protocol.getMetaItem({ type: 'connector', name: 'vendor_api' });
        expectRootKeysWithheld(res.item);
        expectNoRootKeyValue(res);
        // The badge is computed on the raw body: the row is still reported invalid.
        expect(res.item._diagnostics.valid).toBe(false);
        expect(storedConnector(rows).apiKey).toBe(ROOT_KEY_VALUE);
    });

    it('withholds undeclared root keys on read: the list read, both spellings', async () => {
        const { engine, rows } = makeStubEngine();
        seedConnectorRow(rows);
        const protocol = new ObjectStackProtocolImplementation(engine);

        for (const type of ['connector', 'connectors']) {
            const res: any = await protocol.getMetaItems({ type });
            const item = res.items.find((i: any) => i.name === 'vendor_api');
            expect(item, type).toBeDefined();
            expectRootKeysWithheld(item);
            expectNoRootKeyValue(res);
        }
    });

    it('withholds undeclared root keys on read: the layered read', async () => {
        const { engine, rows } = makeStubEngine();
        seedConnectorRow(rows);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const res: any = await protocol.getMetaItemLayered({ type: 'connector', name: 'vendor_api' });
        expect(res.overlay).not.toBeNull();
        expectRootKeysWithheld(res.overlay);
        expectRootKeysWithheld(res.effective);
        expectNoRootKeyValue(res);
    });

    it('a save of the served form keeps the withheld keys at rest', async () => {
        const { engine, rows } = makeStubEngine();
        seedConnectorRow(rows);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const served: any = (await protocol.getMetaItem({ type: 'connector', name: 'vendor_api' })).item;
        await protocol.saveMetaItem({
            type: 'connector',
            name: 'vendor_api',
            item: { ...served, label: 'Vendor API (edited)' },
        });

        const atRest = storedConnector(rows);
        expect(atRest.label).toBe('Vendor API (edited)');
        expect(atRest.apiKey).toBe(ROOT_KEY_VALUE);
        expect(atRest.region).toBe(ROOT_PLAIN_VALUE);
        const reread: any = await protocol.getMetaItem({ type: 'connector', name: 'vendor_api' });
        expectRootKeysWithheld(reread.item);
    });

    it('an undeclared root key the author types is refused, and the row is unchanged', async () => {
        const { engine, rows } = makeStubEngine();
        seedConnectorRow(rows);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const served: any = (await protocol.getMetaItem({ type: 'connector', name: 'vendor_api' })).item;
        await expect(protocol.saveMetaItem({
            type: 'connector',
            name: 'vendor_api',
            item: { ...served, apiKey: 'typed-by-hand' },
        })).rejects.toMatchObject({ code: 'INVALID_METADATA', status: 422 });
        expect(storedConnector(rows)).toEqual(storedConnectorBody());
    });

    it('ABLATION — with an identity `connector` redactor the item, list and layered reads carry the keys again', async () => {
        registerMetadataTypeRedactor('connector', (item) => ({ item, redactedKeys: [] }));
        const { engine, rows } = makeStubEngine();
        seedConnectorRow(rows);
        const protocol = new ObjectStackProtocolImplementation(engine);

        expect(((await protocol.getMetaItem({ type: 'connector', name: 'vendor_api' })) as any).item.apiKey).toBe(ROOT_KEY_VALUE);
        expect(((await protocol.getMetaItems({ type: 'connector' })) as any).items[0].apiKey).toBe(ROOT_KEY_VALUE);
        expect(((await protocol.getMetaItemLayered({ type: 'connector', name: 'vendor_api' })) as any).effective.apiKey).toBe(ROOT_KEY_VALUE);
    });
});

// ---------------------------------------------------------------------------
// The carry-forward keeps a withheld key whose own name carries a dot
// ---------------------------------------------------------------------------
//
// `redactedKeys` joins each path on dots, so a key spelled `v1.url` reads like
// a nested path `v1` → `url`. A save of the served form must still keep it at
// rest: the carry-forward tries the standard split first, then the whole
// string as a single key.

const DOTTED_ROOT_VALUE = 'TEST_PLACEHOLDER_DOTTED_ROOT_VALUE';
const DOTTED_PROVIDER_URL = 'https://svc:TEST_PLACEHOLDER_DOTTED_PROVIDER@api.vendor.example/v1';

function storedDottedConnectorBody() {
    return {
        name: 'vendor_api',
        label: 'Vendor API',
        type: 'api',
        provider: 'rest',
        providerConfig: { baseUrl: 'https://api.vendor.example/v1', 'v1.url': DOTTED_PROVIDER_URL },
        auth: { type: 'bearer', credentialRef: 'VENDOR_API_TOKEN' },
        'x.y': DOTTED_ROOT_VALUE,
    };
}

function seedDottedConnectorRow(rows: Map<string, Row>) {
    const where = { type: 'connector', name: 'vendor_api', organization_id: null, package_id: null, state: 'active' };
    const body = storedDottedConnectorBody();
    rows.set(keyOf(where), {
        id: 'r_connector_dotted', ...where, metadata: JSON.stringify(body), checksum: hashSpec(body), version: 1,
    } as Row);
}

describe('the connector carry-forward keeps a withheld dot-spelled key at rest', () => {
    const BUILTIN_CONNECTOR_REDACTOR = getMetadataTypeRedactor('connector')!;
    afterEach(() => registerMetadataTypeRedactor('connector', BUILTIN_CONNECTOR_REDACTOR));

    it('the served read withholds the dot-spelled root key and the dot-spelled providerConfig URL', async () => {
        const { engine, rows } = makeStubEngine();
        seedDottedConnectorRow(rows);
        const protocol = new ObjectStackProtocolImplementation(engine);
        const served: any = (await protocol.getMetaItem({ type: 'connector', name: 'vendor_api' })).item;
        expect(served['x.y']).toBeUndefined();
        expect(served.providerConfig['v1.url']).toBeUndefined();
        expect(served.providerConfig.baseUrl).toBe('https://api.vendor.example/v1');
        expect(allStrings(served)).not.toContain(DOTTED_ROOT_VALUE);
    });

    it('carryForwardRedactedValues restores both dot-spelled positions into a served body', () => {
        const stored = storedDottedConnectorBody();
        const served: any = redactMetadataItem('connector', stored);
        const out: any = carryForwardRedactedValues('connector', served, stored);
        expect(out['x.y']).toBe(DOTTED_ROOT_VALUE);
        expect(out.providerConfig['v1.url']).toBe(DOTTED_PROVIDER_URL);
        // redactedPathsCarriedForward names the same positions it fills.
        expect(redactedPathsCarriedForward('connector', served, stored).sort())
            .toEqual(['providerConfig.v1.url', 'x.y']);
    });

    it('a save of the served form keeps both dot-spelled values at rest', async () => {
        const { engine, rows } = makeStubEngine();
        seedDottedConnectorRow(rows);
        const protocol = new ObjectStackProtocolImplementation(engine);
        const served: any = (await protocol.getMetaItem({ type: 'connector', name: 'vendor_api' })).item;
        await protocol.saveMetaItem({ type: 'connector', name: 'vendor_api', item: { ...served, label: 'Vendor API (edited)' } });
        const atRest = storedConnector(rows);
        expect(atRest.label).toBe('Vendor API (edited)');
        expect(atRest['x.y']).toBe(DOTTED_ROOT_VALUE);
        expect(atRest.providerConfig['v1.url']).toBe(DOTTED_PROVIDER_URL);
    });

    it('the author`s own value wins — a new dot-spelled providerConfig URL is not refused by the entry (it is not a top-level key) and replaces the stored one', async () => {
        // A dot-spelled key UNDER providerConfig is a provider setting, not a
        // top-level entry key, so the closed entry does not refuse it; the
        // author editing it is the author's word.
        const { engine, rows } = makeStubEngine();
        seedDottedConnectorRow(rows);
        const protocol = new ObjectStackProtocolImplementation(engine);
        const served: any = (await protocol.getMetaItem({ type: 'connector', name: 'vendor_api' })).item;
        const edited = { ...served, providerConfig: { ...served.providerConfig, 'v1.url': 'https://api.vendor.example/v2' } };
        await protocol.saveMetaItem({ type: 'connector', name: 'vendor_api', item: edited });
        expect(storedConnector(rows).providerConfig['v1.url']).toBe('https://api.vendor.example/v2');
    });

    it('the dotted-alias ambiguity is explicit: a nested position and a same-spelled dotted key collide, and neither is carried', () => {
        // Two stored positions whose `redactedKeys` entry is the IDENTICAL
        // string `providerConfig.v1.url`: the nested `{ v1: { url } }` (its URL
        // rewritten in place) and the literal `'v1.url'` (withheld whole). The
        // two cannot be told apart from one dotted string, so the carry-forward
        // refuses to guess — its two-onto-one guard carries NEITHER rather than
        // graft a stored credential onto the wrong position. The read stays
        // fail-closed (both secrets absent from what is served); a save of the
        // served form does not restore either, which is the honest outcome of a
        // genuinely ambiguous spelling.
        const nestedUrl = 'https://svc:TEST_PLACEHOLDER_NESTED@api.vendor.example/nested';
        const literalUrl = 'https://svc:TEST_PLACEHOLDER_LITERAL@api.vendor.example/literal';
        const stored = {
            name: 'vendor_api', label: 'Vendor API', type: 'api', provider: 'rest',
            auth: { type: 'bearer', credentialRef: 'VENDOR_API_TOKEN' },
            providerConfig: { v1: { url: nestedUrl }, 'v1.url': literalUrl },
        };
        const served: any = redactMetadataItem('connector', stored);
        expect(allStrings(served)).not.toContain('TEST_PLACEHOLDER_NESTED');
        expect(allStrings(served)).not.toContain('TEST_PLACEHOLDER_LITERAL');
        // The same string names both withheld positions.
        const redactedForStored = (getMetadataTypeRedactor('connector')!)(stored as any).redactedKeys;
        expect(redactedForStored.filter((p) => p === 'providerConfig.v1.url')).toHaveLength(2);
        // The collision trips the two-onto-one guard: nothing is carried.
        expect(redactedPathsCarriedForward('connector', served, stored)).toEqual([]);
        expect(carryForwardRedactedValues('connector', served, stored)).toBe(served);
    });
});

describe('the read exits withhold the declared ssl secret member of a datasource', () => {
    /** The stored client key, which no read exit may serve; the public members it sits beside. */
    const SSL_KEY = 'TEST_PLACEHOLDER_SSL_KEY';
    const SSL_PUBLIC = { enabled: true, rejectUnauthorized: true, ca: 'TEST_CA_PEM', cert: 'TEST_CERT_PEM' };

    function seedTlsRow(rows: Map<string, Row>, ssl: Record<string, unknown>) {
        const where = { type: 'datasource', name: 'tls_pg', organization_id: null, package_id: null, state: 'active' };
        const body = { name: 'tls_pg', label: 'TLS PG', driver: 'postgres', config: { host: 'db.internal', database: 'app' }, ssl };
        rows.set(keyOf(where), { id: 'r_tls', ...where, metadata: JSON.stringify(body), checksum: hashSpec(body), version: 1 } as Row);
    }
    const tlsBody = (rows: Map<string, Row>) =>
        JSON.parse(Array.from(rows.values()).find((r) => r.name === 'tls_pg')!.metadata);

    it('getMetaItems, getMetaItem and getMetaItemLayered serve ssl without its key', async () => {
        const { engine, rows } = makeStubEngine();
        seedTlsRow(rows, { ...SSL_PUBLIC, key: SSL_KEY });
        const protocol = new ObjectStackProtocolImplementation(engine);

        const list: any = await protocol.getMetaItems({ type: 'datasource' });
        const listed = list.items.find((i: any) => i.name === 'tls_pg');
        expect(listed.ssl).toEqual(SSL_PUBLIC);

        const one: any = await protocol.getMetaItem({ type: 'datasource', name: 'tls_pg' });
        expect(one.item.ssl).toEqual(SSL_PUBLIC);

        const layered: any = await protocol.getMetaItemLayered({ type: 'datasource', name: 'tls_pg' });
        expect(layered.overlay.ssl).toEqual(SSL_PUBLIC);
        expect(layered.effective.ssl).toEqual(SSL_PUBLIC);

        for (const served of [list, one, layered]) expect(allStrings(served)).not.toContain(SSL_KEY);
        // A serving act only: the stored row keeps its key for the connect path.
        expect(tlsBody(rows).ssl.key).toBe(SSL_KEY);
    });

    it('control: an ssl block with no key is served as stored', async () => {
        const { engine, rows } = makeStubEngine();
        seedTlsRow(rows, SSL_PUBLIC);
        const protocol = new ObjectStackProtocolImplementation(engine);
        const one: any = await protocol.getMetaItem({ type: 'datasource', name: 'tls_pg' });
        expect(one.item.ssl).toEqual(SSL_PUBLIC);
    });

    it('the GET → edit → PUT round trip keeps the stored key', async () => {
        const { engine, rows } = makeStubEngine();
        seedTlsRow(rows, { ...SSL_PUBLIC, key: SSL_KEY });
        const protocol = new ObjectStackProtocolImplementation(engine);

        const served: any = (await protocol.getMetaItem({ type: 'datasource', name: 'tls_pg' })).item;
        expect(served.ssl.key).toBeUndefined();
        await protocol.saveMetaItem({ type: 'datasource', name: 'tls_pg', item: { ...served, label: 'TLS PG (edited)' } });

        const stored = tlsBody(rows);
        expect(stored.label).toBe('TLS PG (edited)');
        expect(stored.ssl).toEqual({ ...SSL_PUBLIC, key: SSL_KEY });
    });
});

// ---------------------------------------------------------------------------
// [#28640 ②B] Legacy cleartext under a connector's undeclared `auth` key drains
// on a normal save, and the save names what it dropped
// ---------------------------------------------------------------------------
//
// The instance-auth shapes are strict, so the save door refuses an undeclared
// `auth` key: a row holding one was written before they were, and only a direct
// seed reproduces it. The redactor marks the position withheld AND not carried
// forward, so a save of the served form persists the row without it.

const LEGACY_AUTH_TOKEN = 'TEST_PLACEHOLDER_LEGACY_AUTH_TOKEN';
const MAP_HEADER_VALUE = 'TEST_PLACEHOLDER_MAP_HEADER_VALUE';

function legacyAuthConnectorBody() {
    return {
        name: 'vendor_api',
        label: 'Vendor API',
        type: 'api',
        provider: 'rest',
        // A DECLARED credential position (withheld whole, carried forward): the control.
        providerConfig: { baseUrl: 'https://api.vendor.example/v1', headers: { Authorization: `Bearer ${MAP_HEADER_VALUE}` } },
        auth: { type: 'bearer', credentialRef: 'VENDOR_API_TOKEN', token: LEGACY_AUTH_TOKEN },
    };
}

function seedLegacyAuthConnectorRow(rows: Map<string, Row>, body: Record<string, unknown> = legacyAuthConnectorBody()) {
    const where = { type: 'connector', name: 'vendor_api', organization_id: null, package_id: null, state: 'active' };
    rows.set(keyOf(where), {
        id: 'r_connector_legacy_auth', ...where, metadata: JSON.stringify(body), checksum: hashSpec(body), version: 1,
    } as Row);
}

const droppedNotice = (path: string) => expect.objectContaining({
    rule: 'withheld-key-dropped',
    severity: 'warning',
    where: 'connector "vendor_api"',
    path,
});

describe('[#28640 ②B] a save of the served connector form drains an undeclared `auth` key', () => {
    it('read serves without it → save of the served form stores no `auth.token` and names it on `advisories`', async () => {
        const { engine, rows } = makeStubEngine();
        seedLegacyAuthConnectorRow(rows);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const read: any = await protocol.getMetaItem({ type: 'connector', name: 'vendor_api' });
        expect(read.item.auth).toEqual({ type: 'bearer', credentialRef: 'VENDOR_API_TOKEN' });
        expect(allStrings(read)).not.toContain(LEGACY_AUTH_TOKEN);

        const res: any = await protocol.saveMetaItem({
            type: 'connector', name: 'vendor_api', item: { ...read.item, label: 'Vendor API (edited)' },
        });

        const atRest = storedConnector(rows);
        expect(atRest.label).toBe('Vendor API (edited)');
        expect(atRest.auth).toEqual({ type: 'bearer', credentialRef: 'VENDOR_API_TOKEN' });
        expect(allStrings(atRest)).not.toContain(LEGACY_AUTH_TOKEN);
        expect(res.advisories).toEqual([droppedNotice('connectors[0].auth.token')]);
        // The notice names the position, never the value it dropped.
        expect(allStrings(res)).not.toContain(LEGACY_AUTH_TOKEN);
    });

    it('CONTROL: the declared credential position beside it (a header map) round-trips through the carry-forward unchanged', async () => {
        const { engine, rows } = makeStubEngine();
        seedLegacyAuthConnectorRow(rows);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const served: any = (await protocol.getMetaItem({ type: 'connector', name: 'vendor_api' })).item;
        expect(served.providerConfig).toEqual({ baseUrl: 'https://api.vendor.example/v1' });
        await protocol.saveMetaItem({ type: 'connector', name: 'vendor_api', item: served });

        expect(storedConnector(rows).providerConfig).toEqual(legacyAuthConnectorBody().providerConfig);
    });

    it('the drain converges: a second save of the served form drops nothing and carries no `advisories` key', async () => {
        const { engine, rows } = makeStubEngine();
        seedLegacyAuthConnectorRow(rows);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const first: any = (await protocol.getMetaItem({ type: 'connector', name: 'vendor_api' })).item;
        await protocol.saveMetaItem({ type: 'connector', name: 'vendor_api', item: first });
        const second: any = (await protocol.getMetaItem({ type: 'connector', name: 'vendor_api' })).item;
        const res: any = await protocol.saveMetaItem({ type: 'connector', name: 'vendor_api', item: second });

        expect(res).not.toHaveProperty('advisories');
        expect(storedConnector(rows).providerConfig.headers).toEqual(legacyAuthConnectorBody().providerConfig.headers);
    });

    it('a draft save drains too, and names the drop on its answer', async () => {
        const { engine, rows } = makeStubEngine();
        seedLegacyAuthConnectorRow(rows);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const served: any = (await protocol.getMetaItem({ type: 'connector', name: 'vendor_api' })).item;
        const res: any = await protocol.saveMetaItem({ type: 'connector', name: 'vendor_api', item: served, mode: 'draft' });

        expect(res.state).toBe('draft');
        expect(res.advisories).toEqual([droppedNotice('connectors[0].auth.token')]);
        expect(allStrings(res)).not.toContain(LEGACY_AUTH_TOKEN);
        const draft = JSON.parse(Array.from(rows.values()).find((r) => r.type === 'connector' && r.state === 'draft')!.metadata);
        expect(draft.auth).toEqual({ type: 'bearer', credentialRef: 'VENDOR_API_TOKEN' });
    });

    it('a cleared undeclared `auth` key is withheld too, so the served form saves instead of meeting the strict shape', async () => {
        const { engine, rows } = makeStubEngine();
        seedLegacyAuthConnectorRow(rows, { ...legacyAuthConnectorBody(), auth: { type: 'bearer', credentialRef: 'VENDOR_API_TOKEN', token: null } });
        const protocol = new ObjectStackProtocolImplementation(engine);

        const served: any = (await protocol.getMetaItem({ type: 'connector', name: 'vendor_api' })).item;
        expect(served.auth).toEqual({ type: 'bearer', credentialRef: 'VENDOR_API_TOKEN' });
        const res: any = await protocol.saveMetaItem({ type: 'connector', name: 'vendor_api', item: served });

        expect(storedConnector(rows).auth).toEqual({ type: 'bearer', credentialRef: 'VENDOR_API_TOKEN' });
        expect(res.advisories).toEqual([droppedNotice('connectors[0].auth.token')]);
        // The message names the key and claims no stored value: here there was none.
        expect(res.advisories[0].message).toContain("'auth.token'");
        expect(res.advisories[0].message).not.toMatch(/held a value/);
    });

    it('CONTROL: a datasource row\'s carry-forward is unchanged — its credentials stay at rest and the answer carries no `advisories`', async () => {
        const { engine, rows } = makeStubEngine();
        seedLegacyRow(rows);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const served: any = (await protocol.getMetaItem({ type: 'datasource', name: 'warehouse' })).item;
        const res: any = await protocol.saveMetaItem({ type: 'datasource', name: 'warehouse', item: { ...served, label: 'Warehouse (edited)' } });

        expect(storedBody(rows)).toEqual({ ...legacyDatasourceBody(), label: 'Warehouse (edited)' });
        expect(res).not.toHaveProperty('advisories');
    });
});

// ---------------------------------------------------------------------------
// The connector doors judge a provider URL the way a URL parser reads it
// ---------------------------------------------------------------------------
//
// A provider builds its request with `new URL()`, so whatever that parser reads
// a credential from is refused by the save door and withheld by the read
// exits, at every provider URL position — whatever surrounds the URL and
// however many slashes or backslashes follow its scheme. The write half goes
// through the real `saveMetaItem`; the read half seeds rows directly, the
// population a refused write can no longer create.

const PROVIDER_URL_SECRET = 'TEST_PLACEHOLDER_PROVIDER_URL_SECRET';
const UNIT_SEPARATOR = String.fromCharCode(0x1f);
const VERTICAL_TAB = String.fromCharCode(0x0b);
const BACKSLASH = String.fromCharCode(0x5c);

/** [position, a connector holding `url` there, the path it sits at]. */
const PROVIDER_URL_POSITIONS: Array<[string, (name: string, url: string) => Record<string, unknown>, string[]]> = [
    ['the rest baseUrl', (name, url) => ({
        name, label: name, type: 'api', provider: 'rest',
        providerConfig: { baseUrl: url }, auth: { type: 'bearer', credentialRef: 'VENDOR_API_TOKEN' },
    }), ['providerConfig', 'baseUrl']],
    ['the mcp transport url', (name, url) => ({
        name, label: name, type: 'api', provider: 'mcp',
        providerConfig: { transport: { kind: 'http', url } },
    }), ['providerConfig', 'transport', 'url']],
    ['the openapi spec URL', (name, url) => ({
        name, label: name, type: 'api', provider: 'openapi',
        providerConfig: { spec: url }, auth: { type: 'bearer', credentialRef: 'VENDOR_API_TOKEN' },
    }), ['providerConfig', 'spec']],
    ['the openapi baseUrl', (name, url) => ({
        name, label: name, type: 'api', provider: 'openapi',
        providerConfig: { spec: 'openapi/vendor.json', baseUrl: url }, auth: { type: 'bearer', credentialRef: 'VENDOR_API_TOKEN' },
    }), ['providerConfig', 'baseUrl']],
];

/** Spellings a URL parser reads a userinfo or a credential query parameter from. */
const PROVIDER_URL_SPELLINGS: string[] = [
    `${UNIT_SEPARATOR}https:/u:${PROVIDER_URL_SECRET}@api.vendor.example/v1`,
    `https:${PROVIDER_URL_SECRET}@api.vendor.example/v1${VERTICAL_TAB}`,
    `https:${BACKSLASH}${BACKSLASH}api.vendor.example${BACKSLASH}v1?token=${PROVIDER_URL_SECRET}`,
    ` https:api.vendor.example/v1?api_key=${PROVIDER_URL_SECRET}${UNIT_SEPARATOR}`,
];

/** Whether a URL parser reads a userinfo, or a `token` / `api_key` query value, from `value`. */
function parserReadsProviderCredential(value: string): boolean {
    let url: URL;
    try {
        url = new URL(value);
    } catch {
        return false;
    }
    return url.username !== '' || url.password !== ''
        || [...url.searchParams].some(([name, v]) => v !== '' && ['token', 'api_key'].includes(name));
}

const readPath = (body: any, path: string[]) => path.reduce((node, key) => node?.[key], body);

describe('the connector doors judge a provider URL the way a URL parser reads it', () => {
    it('every spelling here is one a URL parser reads a credential from', () => {
        for (const url of PROVIDER_URL_SPELLINGS) expect(parserReadsProviderCredential(url), JSON.stringify(url)).toBe(true);
    });

    it.each(PROVIDER_URL_POSITIONS)('the save door refuses a credential in %s, in every spelling, and stores nothing', async (_position, connectorWith) => {
        const { engine, rows } = makeStubEngine();
        const protocol = new ObjectStackProtocolImplementation(engine);
        for (const [i, url] of PROVIDER_URL_SPELLINGS.entries()) {
            const name = `vendor_${i}`;
            const refusal = await protocol.saveMetaItem({ type: 'connector', name, item: connectorWith(name, url) }).then(
                () => undefined,
                (err: any) => err,
            );
            expect({ code: refusal?.code, status: refusal?.status }, JSON.stringify(url)).toEqual({ code: 'INVALID_METADATA', status: 422 });
            expect(allStrings(refusal?.issues ?? []).some((s) => s.includes(PROVIDER_URL_SECRET))).toBe(false);
        }
        expect(Array.from(rows.values()).filter((r) => r.type === 'connector')).toEqual([]);
    });

    it.each(PROVIDER_URL_POSITIONS)('CONTROL: the save door stores %s when no spelling of it carries a credential', async (_position, connectorWith, path) => {
        const { engine, rows } = makeStubEngine();
        const protocol = new ObjectStackProtocolImplementation(engine);
        const url = `${UNIT_SEPARATOR}https:/api.vendor.example/v1?page=2`;
        await protocol.saveMetaItem({ type: 'connector', name: 'vendor_clean', item: connectorWith('vendor_clean', url), packageId: TEST_PKG });
        expect(readPath(storedConnector(rows), path)).toBe(url);
    });

    it.each(PROVIDER_URL_POSITIONS)('the read exits withhold a stored credential in %s, in every spelling', async (_position, connectorWith, path) => {
        for (const url of PROVIDER_URL_SPELLINGS) {
            const { engine, rows } = makeStubEngine();
            const where = { type: 'connector', name: 'vendor_api', organization_id: null, package_id: null, state: 'active' };
            const body = connectorWith('vendor_api', url);
            rows.set(keyOf(where), { id: 'r_provider_url', ...where, metadata: JSON.stringify(body), checksum: hashSpec(body), version: 1 } as Row);
            // The seeded row holds the credential at rest: what follows is the read's doing.
            expect(readPath(storedConnector(rows), path)).toBe(url);

            const protocol = new ObjectStackProtocolImplementation(engine);
            const one: any = (await protocol.getMetaItem({ type: 'connector', name: 'vendor_api' })).item;
            const list: any = await protocol.getMetaItems({ type: 'connector' });
            const layered: any = await protocol.getMetaItemLayered({ type: 'connector', name: 'vendor_api' });
            expect(allStrings([one, list, layered]).some((s) => s.includes(PROVIDER_URL_SECRET)), JSON.stringify(url)).toBe(false);
            const servedUrl = readPath(one, path);
            expect(typeof servedUrl).toBe('string');
            expect(parserReadsProviderCredential(servedUrl), JSON.stringify(servedUrl)).toBe(false);
        }
    });
});

// ---------------------------------------------------------------------------
// A first save at a package address carries only that package's own credential
// ---------------------------------------------------------------------------
//
// The rule: with no stored row at the address a save names, the credential
// carry-forward starts from the code layer at that address: the package's own
// item, an item bound to no package (the environment's), or none. It carries
// that package's own withheld credential, the environment's, or none, for
// every type whose items carry one, the types addressed by `(package, name)`
// included.
//
// The registry double keeps each package's item in that package's slot, and
// each package declares its own namespace, so a package's save of a name
// another package ships is its own item (ADR-0150 D2). A package's save of a
// name it ships itself is sealed, so the CONTROL for its own shipped
// credential reads the code layer directly, as the datasource pin in
// objectql's exact-qualifier suite does.

const OWN_PKG = 'com.acme.alpha';
const OTHER_PKG = 'com.acme.beta';
const THIRD_PKG = 'com.acme.gamma';

const tagOf = (pkg: string) => pkg.split('.').pop()!;
const credentialOf = (pkg: string) => `Bearer ${tagOf(pkg)}-connector-credential`;
const hookSecretOf = (pkg: string) => `${tagOf(pkg)}-hook-secret`;

/** A connector as a package ships it, its credential in a withheld `providerConfig` position. */
function shippedConnector(pkg: string) {
    return {
        name: 'vendor_api',
        label: `${tagOf(pkg)} connector`,
        type: 'api',
        provider: 'rest',
        providerConfig: { baseUrl: `https://${tagOf(pkg)}.example/v1`, headers: { Authorization: credentialOf(pkg) } },
        auth: { type: 'bearer', credentialRef: `${tagOf(pkg).toUpperCase()}_TOKEN` },
    };
}

/** What a package's author sends on a first save: its own endpoint, no credential typed in. */
function savedConnector(pkg: string) {
    const { providerConfig, ...rest } = shippedConnector(pkg);
    return { ...rest, label: `${tagOf(pkg)} connector, saved`, providerConfig: { baseUrl: providerConfig.baseUrl } };
}

/** A webhook as a package ships it, its signing secret a withheld value. */
function shippedWebhook(pkg: string) {
    return { name: 'vendor_hook', label: `${tagOf(pkg)} webhook`, url: `https://${tagOf(pkg)}.example/hook`, triggers: ['create'], secret: `${tagOf(pkg)}-webhook-secret` };
}

/** What a package's author sends on a first save of the webhook: its own endpoint, no secret typed in. */
function savedWebhook(pkg: string) {
    const { secret: _s, ...rest } = shippedWebhook(pkg);
    void _s;
    return { ...rest, label: `${tagOf(pkg)} webhook, saved` };
}

/** A flow as a package ships it, its credential on the start node. */
function shippedHookFlow(pkg: string) {
    const flow = storedInboundFlow(hookSecretOf(pkg));
    return { ...flow, label: `${tagOf(pkg)} hook` };
}

/** What a package's author sends on a first save of the flow: the served form, no secret typed in. */
function savedHookFlow(pkg: string) {
    const flow = shippedHookFlow(pkg);
    return {
        ...flow,
        label: `${tagOf(pkg)} hook, saved`,
        nodes: flow.nodes.map((node: any) => {
            if (node.type !== 'start') return node;
            const { secret: _s, ...config } = node.config;
            void _s;
            return { ...node, config };
        }),
    };
}

/**
 * A stub engine whose registry ships `type`/`name` from each of `holders`, in
 * that registration order, each item stamped with its package.
 */
function makePackagesEngine(type: string, name: string, holders: readonly string[], ship: (pkg: string) => Record<string, unknown>) {
    const stub = makeStubEngine();
    const slots = new Map<string, Record<string, unknown>>();
    for (const pkg of holders) slots.set(pkg, { ...ship(pkg), _packageId: pkg });
    const installed = new Set([OWN_PKG, OTHER_PKG, THIRD_PKG, TEST_PKG]);
    const ours = (t: string, n: string) => (PLURAL_TO_SINGULAR[t] ?? t) === type && n === name;
    const firstRegistered = () => slots.values().next().value;
    Object.assign(stub.engine.registry, {
        getPackage: (id: string) => (installed.has(id) ? { manifest: { id, name: id, version: '1.0.0', type: 'app', namespace: tagOf(id) } } : undefined),
        getItem: (t: string, n: string, pkg?: string) => {
            if (!ours(t, n)) return undefined;
            const item = (pkg !== undefined ? slots.get(pkg) : undefined) ?? firstRegistered();
            return item === undefined ? undefined : structuredClone(item);
        },
        getPackageScopedItem: (t: string, n: string, pkg: string) => {
            const item = ours(t, n) ? slots.get(pkg) : undefined;
            return item === undefined ? undefined : structuredClone(item);
        },
        listItems: (t: string) => ((PLURAL_TO_SINGULAR[t] ?? t) === type ? [...slots.values()].map((item) => structuredClone(item)) : []),
    });
    return stub;
}

const savedRowAt = (rows: Map<string, Row>, type: string, pkg: string) =>
    Array.from(rows.values()).find((r) => r.type === type && r.package_id === pkg && r.state === 'active');

/** The registration orders each case runs in: the other holders in both orders, and the saving package's item first and last. */
const byOrder = (orders: readonly (readonly string[])[]) => orders.map((holders) => [holders.join(' then '), holders] as const);
const OTHER_HOLDERS = byOrder([[OTHER_PKG], [OTHER_PKG, THIRD_PKG], [THIRD_PKG, OTHER_PKG]]);
const WITH_OWN = byOrder([[OWN_PKG, OTHER_PKG], [OTHER_PKG, OWN_PKG]]);

describe('a first save at a package address carries only that package\'s own credential', () => {
    let flowRedactorBefore: ReturnType<typeof getMetadataTypeRedactor>;
    beforeEach(() => {
        flowRedactorBefore = getMetadataTypeRedactor('flow');
        registerMetadataTypeRedactor('flow', flowStandInRedactor);
    });
    afterEach(() => {
        registerMetadataTypeRedactor('connector', BUILTIN_CONNECTOR_REDACTOR);
        if (flowRedactorBefore) registerMetadataTypeRedactor('flow', flowRedactorBefore);
    });

    it.each(OTHER_HOLDERS)('connector: a package holding no item of the name carries no credential (registered %s)', async (_order, holders) => {
        expect(hasMetadataRedactor('connector'), 'the connector redactor is registered').toBe(true);
        const { engine, rows } = makePackagesEngine('connector', 'vendor_api', holders, shippedConnector);
        const protocol = new ObjectStackProtocolImplementation(engine);
        await protocol.saveMetaItem({ type: 'connector', name: 'vendor_api', item: savedConnector(OWN_PKG), packageId: OWN_PKG });
        const row = savedRowAt(rows, 'connector', OWN_PKG);
        expect(row, 'the save stored its row at its own package').toBeDefined();
        const body = JSON.parse(row!.metadata);
        expect(body.providerConfig).toEqual({ baseUrl: `https://${tagOf(OWN_PKG)}.example/v1` });
        expect(allStrings(Array.from(rows.values()))).toEqual(expect.not.arrayContaining(holders.map(credentialOf)));
    });

    it.each(OTHER_HOLDERS)('webhook: a package holding no item of the name carries no credential (registered %s)', async (_order, holders) => {
        expect(hasMetadataRedactor('webhook'), 'the webhook schema marks its credentials').toBe(true);
        const { engine, rows } = makePackagesEngine('webhook', 'vendor_hook', holders, shippedWebhook);
        const protocol = new ObjectStackProtocolImplementation(engine);
        await protocol.saveMetaItem({ type: 'webhook', name: 'vendor_hook', item: savedWebhook(OWN_PKG), packageId: OWN_PKG });
        const row = savedRowAt(rows, 'webhook', OWN_PKG);
        expect(row, 'the save stored its row at its own package').toBeDefined();
        expect(JSON.parse(row!.metadata)).not.toHaveProperty('secret');
        expect(allStrings(Array.from(rows.values()))).toEqual(expect.not.arrayContaining(holders.map((pkg) => shippedWebhook(pkg).secret)));
    });

    it.each(OTHER_HOLDERS)('flow: a package holding no item of the name carries no credential, so a first save with no secret of its own is refused 422 (registered %s)', async (_order, holders) => {
        const { engine, rows } = makePackagesEngine('flow', 'inbound_hook', holders, shippedHookFlow);
        const protocol = new ObjectStackProtocolImplementation(engine);
        const err = await protocol.saveMetaItem({ type: 'flow', name: 'inbound_hook', item: savedHookFlow(OWN_PKG), packageId: OWN_PKG })
            .then(() => undefined, (e: { code?: string; status?: number; message?: string }) => e);
        expect([err?.status, err?.code]).toEqual([422, 'INVALID_METADATA']);
        expect(err?.message).toContain('flow-api-trigger-secret-missing');
        expect(Array.from(rows.values()).filter((r) => r.type === 'flow')).toEqual([]);
    });

    it.each(OTHER_HOLDERS)('flow: a first save with the package\'s own secret stores that secret (registered %s)', async (_order, holders) => {
        const { engine, rows } = makePackagesEngine('flow', 'inbound_hook', holders, shippedHookFlow);
        const protocol = new ObjectStackProtocolImplementation(engine);
        await protocol.saveMetaItem({ type: 'flow', name: 'inbound_hook', item: shippedHookFlow(OWN_PKG), packageId: OWN_PKG });
        expect(startNodeOf(JSON.parse(savedRowAt(rows, 'flow', OWN_PKG)!.metadata)).config.secret).toBe(hookSecretOf(OWN_PKG));
    });

    it.each(OTHER_HOLDERS)('connector: a first DRAFT save carries no credential either (registered %s)', async (_order, holders) => {
        const { engine, rows } = makePackagesEngine('connector', 'vendor_api', holders, shippedConnector);
        const protocol = new ObjectStackProtocolImplementation(engine);
        await protocol.saveMetaItem({ type: 'connector', name: 'vendor_api', mode: 'draft', item: savedConnector(OWN_PKG), packageId: OWN_PKG });
        const draft = Array.from(rows.values()).find((r) => r.type === 'connector' && r.package_id === OWN_PKG && r.state === 'draft');
        expect(draft, 'the draft row at its own package').toBeDefined();
        expect(JSON.parse(draft!.metadata).providerConfig).toEqual({ baseUrl: `https://${tagOf(OWN_PKG)}.example/v1` });
    });

    it.each([
        ['connector', 'vendor_api', shippedConnector, savedConnector, (item: any) => item?.providerConfig?.headers?.Authorization],
        ['webhook', 'vendor_hook', shippedWebhook, savedWebhook, (item: any) => item?.secret],
    ] as const)('%s: the metadata service\'s copy of another package, listed or not, is no code layer at the address', async (type, name, ship, save, credential) => {
        for (const stamp of [OTHER_PKG, 'com.acme.unlisted']) {
            const { engine, rows } = makePackagesEngine(type, name, [], ship);
            const metadata = {
                get: async () => ({ ...ship(stamp), _packageId: stamp }),
                getDiagnosed: async () => ({ data: { ...ship(stamp), _packageId: stamp }, degraded: false, errors: [] }),
            };
            const protocol = new ObjectStackProtocolImplementation(engine, () => new Map<string, unknown>([['metadata', metadata]]));
            await protocol.saveMetaItem({ type, name, item: save(OWN_PKG), packageId: OWN_PKG });
            const row = savedRowAt(rows, type, OWN_PKG);
            expect(row, `${type}, the service keeping ${stamp}'s copy: stored at its own package`).toBeDefined();
            expect(credential(JSON.parse(row!.metadata)), `${type}, the service keeping ${stamp}'s copy`).toBeUndefined();
        }
    });

    it('flow: the metadata service\'s copy of another package is no code layer at the address', async () => {
        const { engine, rows } = makePackagesEngine('flow', 'inbound_hook', [], shippedHookFlow);
        const metadata = {
            get: async () => ({ ...shippedHookFlow(OTHER_PKG), _packageId: OTHER_PKG }),
            getDiagnosed: async () => ({ data: { ...shippedHookFlow(OTHER_PKG), _packageId: OTHER_PKG }, degraded: false, errors: [] }),
        };
        const protocol = new ObjectStackProtocolImplementation(engine, () => new Map<string, unknown>([['metadata', metadata]]));
        const err = await protocol.saveMetaItem({ type: 'flow', name: 'inbound_hook', item: savedHookFlow(OWN_PKG), packageId: OWN_PKG })
            .then(() => undefined, (e: { code?: string; status?: number }) => e);
        expect([err?.status, err?.code]).toEqual([422, 'INVALID_METADATA']);
        expect((err as { message?: string } | undefined)?.message).toContain('flow-api-trigger-secret-missing');
        expect(Array.from(rows.values()).filter((r) => r.type === 'flow')).toEqual([]);
    });

    it.each([
        ['connector', 'vendor_api', shippedConnector, savedConnector, (item: any) => item?.providerConfig?.headers?.Authorization],
        ['webhook', 'vendor_hook', shippedWebhook, savedWebhook, (item: any) => item?.secret],
    ] as const)('CONTROL — %s: the metadata service\'s copy bound to no package, or to the saving package, is the code layer at the address', async (type, name, ship, save, credential) => {
        for (const [copy, stamp] of [['bound to no package', undefined], ['stamped with the saving package', OWN_PKG]] as const) {
            const { engine, rows } = makePackagesEngine(type, name, [], ship);
            const body = { ...ship('com.acme.served'), ...(stamp ? { _packageId: stamp } : {}) };
            const metadata = {
                get: async () => structuredClone(body),
                getDiagnosed: async () => ({ data: structuredClone(body), degraded: false, errors: [] }),
            };
            const protocol = new ObjectStackProtocolImplementation(engine, () => new Map<string, unknown>([['metadata', metadata]]));
            await protocol.saveMetaItem({ type, name, item: save(OWN_PKG), packageId: OWN_PKG });
            expect(credential(JSON.parse(savedRowAt(rows, type, OWN_PKG)!.metadata)), `${type}, the service's copy ${copy}`).toBe(credential(ship('com.acme.served')));
        }
    });

    it('CONTROL — connector: an item bound to no package (the environment\'s) is still the code layer at a package address', async () => {
        const { engine, rows } = makePackagesEngine('connector', 'vendor_api', [], shippedConnector);
        const envConnector = shippedConnector('com.acme.environment');
        engine.registry.getItem = (t: string, n: string) => (t === 'connector' && n === 'vendor_api' ? structuredClone(envConnector) : undefined);
        const protocol = new ObjectStackProtocolImplementation(engine);
        await protocol.saveMetaItem({ type: 'connector', name: 'vendor_api', item: savedConnector(OWN_PKG), packageId: OWN_PKG });
        expect(JSON.parse(savedRowAt(rows, 'connector', OWN_PKG)!.metadata).providerConfig.headers).toEqual({ Authorization: credentialOf('com.acme.environment') });
    });

    it.each(WITH_OWN)('CONTROL — a package that ships the name carries its own credential, connector, flow and webhook (registered %s)', async (_order, holders) => {
        const cases = [
            { type: 'connector', name: 'vendor_api', ship: shippedConnector, save: savedConnector, credential: (item: any) => item?.providerConfig?.headers?.Authorization, own: credentialOf(OWN_PKG) },
            { type: 'flow', name: 'inbound_hook', ship: shippedHookFlow, save: savedHookFlow, credential: (item: any) => startNodeOf(item)?.config?.secret, own: hookSecretOf(OWN_PKG) },
            { type: 'webhook', name: 'vendor_hook', ship: shippedWebhook, save: savedWebhook, credential: (item: any) => item?.secret, own: shippedWebhook(OWN_PKG).secret },
        ] as const;
        for (const c of cases) {
            const { engine } = makePackagesEngine(c.type, c.name, holders, c.ship);
            const protocol = new ObjectStackProtocolImplementation(engine) as unknown as {
                readCodeLayerForCarryForward(type: string, name: string, packageId: string | null): Promise<unknown>;
            };
            const codeLayer = await protocol.readCodeLayerForCarryForward(c.type, c.name, OWN_PKG);
            expect(codeLayer, `${c.type}: the code layer at its own package`).toBeDefined();
            expect(c.credential(carryForwardRedactedValues(c.type, c.save(OWN_PKG), codeLayer)), c.type).toBe(c.own);
        }
    });

    it.each(OTHER_HOLDERS)('CONTROL — connector: a package\'s own stored item keeps its own credential across a save of the served form (registered %s)', async (_order, holders) => {
        const { engine, rows } = makePackagesEngine('connector', 'vendor_api', holders, shippedConnector);
        const protocol = new ObjectStackProtocolImplementation(engine);
        await protocol.saveMetaItem({ type: 'connector', name: 'vendor_api', item: shippedConnector(OWN_PKG), packageId: OWN_PKG });
        const served: any = redactMetadataItem('connector', JSON.parse(savedRowAt(rows, 'connector', OWN_PKG)!.metadata));
        expect(served.providerConfig.headers, 'the read withholds it').toBeUndefined();
        await protocol.saveMetaItem({ type: 'connector', name: 'vendor_api', item: { ...served, label: 'edited' }, packageId: OWN_PKG });
        const body = JSON.parse(savedRowAt(rows, 'connector', OWN_PKG)!.metadata);
        expect([body.label, body.providerConfig.headers]).toEqual(['edited', { Authorization: credentialOf(OWN_PKG) }]);
    });

    it.each([['connector', 'vendor_api', shippedConnector], ['flow', 'inbound_hook', shippedHookFlow]] as const)(
        'CONTROL — %s: an address naming no package reads the code layer as before', async (type, name, ship) => {
            const { engine } = makePackagesEngine(type, name, [OTHER_PKG, THIRD_PKG], ship);
            const protocol = new ObjectStackProtocolImplementation(engine) as unknown as {
                readCodeLayerForCarryForward(type: string, name: string, packageId: string | null): Promise<unknown>;
            };
            const codeLayer = await protocol.readCodeLayerForCarryForward(type, name, null);
            expect((codeLayer as { label?: string } | undefined)?.label).toBe(ship(OTHER_PKG).label);
        });
});
