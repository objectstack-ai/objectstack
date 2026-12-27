// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#17502] `GET /meta/types` must not offer a column the publish door refuses.
 *
 * ## The defect, measured on the SERVED payload
 *
 * `retiredKey()` keeps a removed authorable key declared so the retirement is
 * audible, and `z.toJSONSchema` renders that tombstone as a property node:
 *
 *     { "description": "[REMOVED] <prescription>", "not": {} }
 *
 * `not: {}` says "no instance validates", so a consumer reading the SUBSCHEMA
 * is told the truth. Studio's repeater table does not read the subschema — it
 * builds its column headers from `items.properties[k].title ?? k` — so every
 * tombstone in a row shape became a column an author is invited to fill and
 * `saveMetaItem` then refuses.
 *
 * Measured on `origin/main` at 74eaab8614 over the whole served registry:
 * **80 tombstone nodes across 16 types**. Five of them were `dashboard.widgets[]`'s
 * `actionUrl`, `actionType`, `actionIcon`, `responsive` and `aria` — the row
 * this file pinned, and the carrier the card was filed on. [#25767] Those five
 * were ≤16.x retirements, and a retirement kit lives one protocol major past
 * the major it retired in: at 18 they left the shape with their tombstones, so
 * the widget row carries nothing to strip any more. The row pin moved to
 * `page.regions[].components[]`, whose `visibility` (→ `visibleWhen`, 17.7.0)
 * and `responsive` (removed, 17.2.0) tombstones are 17.x kits still on a
 * repeater row; `dashboard` keeps the depth pin through `refreshInterval` and
 * the five tombstones inside the widget's `chartConfig`. ⚠️ They are not the
 * whole reachable set: a repeater row in another type reaches an author the
 * same way, as does the flat schema-driven fallback for a layout-less type and
 * an inspector that grafts server-only properties into a "More fields" section.
 * How many sites there are at any moment is a function of the renderer and of
 * the pinned Console build, so no count of them is pinned here — the class
 * guard below is over the whole registry instead.
 *
 * ⚠️ The card's headline carrier, `flow.nodes[].outputSchema`, is NOT on the
 * served path: `flow` takes the output derivation, where `nodes.items` carries
 * no properties at all. It is visible only in the `io: 'input'` derivation that
 * `packages/spec`'s `repeater-item-titles.test.ts` takes deliberately. The
 * empty served `flow.nodes` row is a separate defect and is not this pin's.
 *
 * ## What this pin asserts, and why each half is here
 *
 * The verdict is structural, never the `[REMOVED] ` description prefix: a
 * prefix match would be a second hand-written spelling of "this is a
 * tombstone" living in a consumer, which is the shape this card removes.
 *
 * Both controls matter. The DARK half (the five columns are gone) passes
 * vacuously if the harness never reached the row, so the LIT half pins the
 * seventeen live columns that must survive beside them, and a third control
 * re-derives the pre-strip payload in-process and requires the nodes to be
 * there — which is what makes this file fail on `origin/main` today rather
 * than describe a payload nobody produced.
 *
 * Harness: the real `getMetaTypes()` on one protocol instance over a stub
 * engine — the same shape `protocol.meta-types-degenerate-derivation.test.ts`
 * uses, so the assertions are about what the endpoint SERVES and not about a
 * derivation picked for convenience.
 */
// [#35879] The served-payload pins boot the protocol, whose diagnostics load the
// lint root lazily: pay that load during collection, never inside a clocked case.
import '@objectstack/lint';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
// [#5619] The producer's OWN write-verb dispatch decisions, so the fake engine
// below cannot accept a call ObjectQL itself refuses.
import { assertEngineDeleteDispatch, assertEngineUpdateDispatch, assertEngineFindOnePredicate, type EngineFindOneQueryInput } from '@objectstack/metadata-core';
import { DEFAULT_METADATA_TYPE_REGISTRY, getMetadataTypeSchema, MetadataProtectionFields } from '@objectstack/spec/kernel';
import { METADATA_FORM_REGISTRY } from '@objectstack/spec/system';
import { ObjectStackProtocolImplementation } from './protocol.js';
import { acceptsNothing, isPlatformStampedKey } from './unauthorable-nodes.js';
// [#19295] The emitter's OWN erased-authoring hook — the baseline below is
// derived with the code the server derives with, so the one difference this
// pin reads is the strip's.
import { markErasedAuthoringInput } from './erased-authoring-mark.js';

const SERVED_TYPES = Array.from(new Set([
    ...DEFAULT_METADATA_TYPE_REGISTRY.map((e) => e.type),
    ...Object.keys(METADATA_FORM_REGISTRY),
])).sort();

function makeProtocol() {
    const engine: any = {
        async findOne(object: string, query?: EngineFindOneQueryInput) {
            assertEngineFindOnePredicate(object, query); return null;
        },
        async find() { return []; },
        async insert() { return { id: 'unused' }; },
        async update(_t: string, data: Record<string, unknown>, opts?: Record<string, unknown>) {
            assertEngineUpdateDispatch(data, opts);
            return { id: null };
        },
        async delete(_t: string, opts?: Record<string, unknown>) {
            assertEngineDeleteDispatch(opts);
            return { deleted: 1 };
        },
        async count() { return 0; },
        async transaction(fn: (ctx: unknown) => Promise<unknown>) { return fn(undefined); },
        async execute() { return {}; },
        async getObjectSchema() { return undefined; },
        registry: {
            getRegisteredTypes: () => [...SERVED_TYPES],
            registerItem: () => {},
            registerObject: () => {},
            unregisterItem: () => {},
            listItems: () => [],
            getItem: () => undefined,
            getArtifactItem: () => undefined,
        },
    };
    return new ObjectStackProtocolImplementation(engine, () => new Map(), undefined) as any;
}

async function servedSchemas(): Promise<Map<string, Record<string, unknown> | undefined>> {
    const listing = await makeProtocol().getMetaTypes();
    const map = new Map<string, Record<string, unknown> | undefined>();
    for (const entry of listing.entries as Array<{ type: string; schema?: Record<string, unknown> }>) {
        map.set(entry.type, entry.schema);
    }
    return map;
}

/**
 * The derivation the endpoint ran BEFORE this card's strip stage.
 *
 * [#19295] Derived with the emitter's OWN erased-authoring hook, for the same
 * reason the degeneracy pin's baseline carries it: that hook ADDS a vendor
 * keyword to a husk arm, and this pin's whole question is whether the served
 * payload is a derivation minus deletions and nothing else. A baseline without
 * the hook would report the mark as an unexplained addition on the eight types
 * that carry one and this pin would be red for a reason it does not own —
 * blind, meanwhile, to the over-drop it exists to catch.
 *
 * ⚠️ Its strength is unchanged: any OTHER addition or rewrite still lands in
 * `other`, and every removal is still judged by `acceptsNothing`. Whether the
 * mark itself sits in the right places is a different question, asked in
 * `protocol.meta-types-erased-authoring-mark.test.ts`.
 */
function preStripDerivation(type: string, io: 'output' | 'input' = 'output'): Record<string, unknown> | undefined {
    const schema = getMetadataTypeSchema(type);
    if (!schema) return undefined;
    try {
        return z.toJSONSchema(schema as z.ZodTypeAny, {
            unrepresentable: 'any',
            io,
            override: markErasedAuthoringInput,
        }) as Record<string, unknown>;
    } catch {
        return undefined;
    }
}

/**
 * What the strip DID to one document, read off the two documents by a parallel
 * walk rather than by re-running the strip: `removed` is every key the
 * derivation has and the served payload does not, with the node that was
 * dropped; `other` is everything else that moved — an addition, a changed
 * value, a changed array length.
 *
 * ⚠️ Deliberately NOT a second implementation of the strip. It asks only
 * "what moved"; the assertion supplies the verdict, so a defect in the strip
 * cannot appear on both sides of the comparison and cancel itself out.
 */
function strippedDiff(
    before: unknown,
    after: unknown,
): { removed: Array<{ path: string; node: unknown }>; other: string[] } {
    const removed: Array<{ path: string; node: unknown }> = [];
    const other: string[] = [];
    const visit = (b: unknown, a: unknown, p: string): void => {
        if (Array.isArray(b) || Array.isArray(a)) {
            if (!Array.isArray(b) || !Array.isArray(a) || b.length !== a.length) { other.push(p); return; }
            b.forEach((entry, i) => visit(entry, a[i], `${p}[${i}]`));
            return;
        }
        if (b && typeof b === 'object') {
            if (!a || typeof a !== 'object') { other.push(p); return; }
            const bo = b as Record<string, unknown>;
            const ao = a as Record<string, unknown>;
            for (const [key, value] of Object.entries(bo)) {
                if (!(key in ao)) { removed.push({ path: `${p}.${key}`, node: value }); continue; }
                visit(value, ao[key], `${p}.${key}`);
            }
            for (const key of Object.keys(ao)) if (!(key in bo)) other.push(`${p}.${key}`);
            return;
        }
        if (b !== a) other.push(p);
    };
    visit(before, after, '$');
    return { removed, other };
}

/**
 * Every `<path>` in a JSON Schema document whose subschema admits no instance.
 * Walks the document generically so a tombstone that moves house — into a
 * `$defs` entry, a union arm, a deeper row — is still found.
 */
function unsatisfiablePaths(node: unknown, path = '$'): string[] {
    if (Array.isArray(node)) return node.flatMap((n, i) => unsatisfiablePaths(n, `${path}[${i}]`));
    if (!node || typeof node !== 'object') return [];
    const out: string[] = [];
    for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
        if (key === 'default' || key === 'const' || key === 'enum' || key === 'examples') continue;
        if (key === 'properties' && value && typeof value === 'object') {
            for (const [prop, sub] of Object.entries(value as Record<string, unknown>)) {
                if (acceptsNothing(sub)) out.push(`${path}.properties.${prop}`);
            }
        }
        out.push(...unsatisfiablePaths(value, `${path}.${key}`));
    }
    return out;
}

/** `dashboard.widgets[]`'s row shape, off the served document. */
function widgetRow(served: Record<string, unknown> | undefined): Record<string, unknown> {
    const widgets = (served?.properties as any)?.widgets;
    const items = widgets?.items;
    const resolved = typeof items?.$ref === 'string'
        ? (served as any).$defs?.[String(items.$ref).replace('#/$defs/', '')]
        : items;
    return (resolved?.properties ?? {}) as Record<string, unknown>;
}

/** `page.regions[].components[]`'s row shape, off the served document. */
function componentRow(served: Record<string, unknown> | undefined): Record<string, unknown> {
    const resolve = (node: any): any => (typeof node?.$ref === 'string'
        ? (served as any)?.$defs?.[String(node.$ref).replace('#/$defs/', '')]
        : node);
    const regions = resolve((served?.properties as any)?.regions);
    const region = resolve(regions?.items);
    const components = resolve(region?.properties?.components);
    const component = resolve(components?.items);
    return (component?.properties ?? {}) as Record<string, unknown>;
}

/**
 * The three columns the parse door refuses on the pinned repeater row
 * (`ui/page.zod.ts` tombstones: `visibility` → `visibleWhen` at 17.7.0,
 * `responsive` removed at 17.2.0, `events` removed at 19.1.0). [#25767] The five `dashboard.widgets[]`
 * columns this file pinned before aged out of the shape with the ≤16.x kits.
 */
const RETIRED_COMPONENT_COLUMNS = ['visibility', 'responsive', 'events'] as const;

/** The live component columns that must survive beside them — the lit control. */
const LIVE_COMPONENT_COLUMNS = [
    'aria', 'className', 'dataSource', 'id', 'label', 'properties',
    'responsiveStyles', 'style', 'type', 'visibleWhen',
] as const;

/** The widget row's live columns — still the lit control there, with nothing left to strip beside them. */
const LIVE_WIDGET_COLUMNS = [
    'chartConfig', 'colorVariant', 'compareTo', 'dataset', 'description', 'dimensions', 'emptyState',
    'filter', 'filterBindings', 'id', 'layout', 'options', 'requiresObject',
    'requiresService', 'suppressWarnings', 'title', 'type', 'values',
] as const;

describe('#17502 — the served repeater row offers no column the parse door refuses', () => {
    it('control: the pre-strip derivation really did carry the three tombstone columns', () => {
        // Without this, both halves below could pass over a payload that never
        // had the nodes — and the pin would be green on `origin/main` too.
        const row = componentRow(preStripDerivation('page'));
        for (const key of RETIRED_COMPONENT_COLUMNS) {
            expect(Object.keys(row), `pre-strip page.regions[].components row declares ${key}`).toContain(key);
            expect(acceptsNothing((row as any)[key]), `${key} is a node that admits nothing`).toBe(true);
            expect(String((row as any)[key].description)).toMatch(/^\[REMOVED\] /);
        }
        expect(Object.keys(row).length).toBe(13);
    });

    it('[#25767] control: the former carrier, the pre-strip `dashboard.widgets` row, carries no tombstone any more', () => {
        // The five ≤16.x tombstones left the shape with their kits, so the
        // derivation and the served payload agree on this row without a strip.
        const row = widgetRow(preStripDerivation('dashboard'));
        expect(Object.keys(row).sort()).toEqual([...LIVE_WIDGET_COLUMNS].sort());
        expect(Object.entries(row).filter(([, node]) => acceptsNothing(node)).map(([k]) => k)).toEqual([]);
    });

    it('lit: the served `page.regions[].components` row still carries every live column', async () => {
        const row = componentRow((await servedSchemas()).get('page'));
        expect(Object.keys(row).sort()).toEqual([...LIVE_COMPONENT_COLUMNS].sort());
    });

    it('lit: the served `dashboard.widgets` row still carries every live column', async () => {
        const row = widgetRow((await servedSchemas()).get('dashboard'));
        expect(Object.keys(row).sort()).toEqual([...LIVE_WIDGET_COLUMNS].sort());
    });

    it('dark: the three retired columns are gone from the served component row', async () => {
        const row = componentRow((await servedSchemas()).get('page'));
        for (const key of RETIRED_COMPONENT_COLUMNS) {
            expect(Object.keys(row), `page.regions[].components must not offer ${key}`).not.toContain(key);
        }
    });

    it('class guard: no served type publishes a property that admits no instance', async () => {
        const served = await servedSchemas();
        const offenders: string[] = [];
        for (const type of SERVED_TYPES) {
            const schema = served.get(type);
            if (!schema) continue;
            offenders.push(...unsatisfiablePaths(schema, type));
        }
        // ⛔ An entry here is a key the endpoint advertises and the publish door
        // refuses — file it, never add it to a list.
        expect(offenders).toEqual([]);
    });

    it('over-drop guard: the served payload is its derivation MINUS unsatisfiable nodes and platform-stamped keys, nothing else', async () => {
        // ⚠️ This is the direction the blast-radius pin in
        // `protocol.meta-types-degenerate-derivation.test.ts` CANNOT see. Since
        // #17502 its baseline is `stripUnauthorableProperties(preFixDerivation(type))`,
        // so a strip that drops too much drops it on BOTH sides of that
        // comparison and stays invisible — only `dashboard.widgets`'s lit
        // columns and the CARD types' TOP-level counts guard over-dropping
        // there. This pin reads the removals themselves, at every depth, for
        // every served type. The one question this pin asks: did that node
        // admit any instance?
        const served = await servedSchemas();
        const unexplained: string[] = [];
        const overDropped: string[] = [];
        const removedByType = new Map<string, string[]>();

        for (const type of SERVED_TYPES) {
            const after = served.get(type);
            if (!after) continue;
            // The endpoint derives on zod's default arm and retries `io: 'input'`
            // only when the default one is degenerate (#17501). Take whichever
            // arm the served document is a pure DELETION of, so this pin never
            // re-spells `isDegenerateDerivation`, whose only copy belongs in
            // the emitter.
            const diff = (['output', 'input'] as const)
                .map((io) => preStripDerivation(type, io))
                .filter((d): d is Record<string, unknown> => Boolean(d))
                .map((before) => strippedDiff(before, after))
                .find((d) => d.other.length === 0);
            if (!diff) { unexplained.push(type); continue; }
            // [#35879] The strip's second class: an ADR-0010 key the platform
            // stamps, dropped from a `properties` map. Judged by its position
            // and name, never by its node — those nodes admit instances.
            const stamped = (path: string) => {
                const at = path.lastIndexOf('.properties.');
                return at >= 0 && isPlatformStampedKey(path.slice(at + '.properties.'.length));
            };
            removedByType.set(type, diff.removed.filter((r) => !stamped(r.path)).map((r) => `${type}${r.path.slice(1)}`));
            for (const r of diff.removed) {
                if (!acceptsNothing(r.node) && !stamped(r.path)) overDropped.push(`${type}${r.path.slice(1)}`);
            }
        }

        // ⛔ The strip only ever takes keys AWAY. An entry here means the served
        // payload is no longer either derivation minus something.
        expect(unexplained).toEqual([]);
        // ⛔ An entry here is a LIVE node the endpoint stopped serving — the
        // over-drop defect. File it, never add it to a list.
        expect(overDropped).toEqual([]);

        // Non-vacuity: without this the two assertions above pass over a ledger
        // that read nothing at all. `dashboard` is the type that exercises every
        // depth — one top-level tombstone and FIVE inside the widget's own
        // `chartConfig` — so the ledger is proven to reach a row shape and not
        // only the surface. [#25767] The five widget-row columns and the
        // top-level `aria` / `performance` left this list with the ≤16.x kits;
        // the repeater-row depth is pinned on `page` right below instead.
        // Sorted, so key ORDER is not what is pinned.
        expect([...(removedByType.get('dashboard') ?? [])].sort()).toEqual([
            'dashboard.properties.refreshInterval',
            // [#17751] `ChartConfigSchema.aria` retired one level deeper than the
            // widget row, inside `chartConfig`.
            'dashboard.properties.widgets.items.properties.chartConfig.properties.aria',
            // [#17385] The four STRUCTURE keys, tombstoned on the widget's own
            // `chartConfig` carrier (`DashboardWidgetChartConfigSchema`) when the
            // ownership ruling landed: on a dataset-bound widget the dataset
            // decides which series exist and which column each one reads
            // (ADR-0021; 2026-09-12). Same depth as `aria` above, and the same
            // reason for being here — a `retiredKey()` keeps the key in the
            // walked shape, so the served payload must drop the column.
            ...['type', 'xAxis', 'yAxis', 'series'].map(
                (k) => `dashboard.properties.widgets.items.properties.chartConfig.properties.${k}`,
            ),
        ].sort());
        // [#25767] The repeater-row depth: the two component-row columns pinned
        // above are among what the strip took away from `page`.
        expect(removedByType.get('page') ?? []).toEqual(expect.arrayContaining(
            RETIRED_COMPONENT_COLUMNS.map((k) => `page.properties.regions.items.properties.components.items.properties.${k}`),
        ));
    });

    // ⚠️ This control derives with zod's DEFAULT (output) arm only, which is
    // 77 nodes across 15 types. The served payload carries 80 across 16: for
    // `action` alone `toJsonSchemaSafe` falls through to the `io: 'input'`
    // retry (#17501), and that arm adds `execute` / `shortcut` / `bulkEnabled`.
    // The class guard above runs over the SERVED document and covers all 80;
    // this control deliberately does not re-spell `isDegenerateDerivation`,
    // whose only copy belongs in the emitter.
    it('control: the class really is non-empty before the strip — 77 nodes across 15 types on the output arm', () => {
        const byType = new Map<string, number>();
        for (const type of SERVED_TYPES) {
            const before = preStripDerivation(type);
            if (!before) continue;
            const n = unsatisfiablePaths(before, type).length;
            if (n > 0) byType.set(type, n);
        }
        const total = [...byType.values()].reduce((a, b) => a + b, 0);
        expect(total).toBeGreaterThan(0);
        expect(byType.has('dashboard')).toBe(true);
    });
});

describe('#17502 — the removal is payload-only: every prescription channel survives', () => {
    it('the parse still refuses the key with the tombstone prescription, byte for byte', async () => {
        const page = getMetadataTypeSchema('page') as z.ZodTypeAny;
        const result = page.safeParse({
            name: 'ops_page', label: 'Ops', type: 'app',
            regions: [{ name: 'main', components: [{ id: 'c1', type: 'object-grid', responsive: { xsmall: { columns: 1 } } }] }],
        } as never);
        expect(result.success, 'a retired component column is still refused at publish').toBe(false);
        const issue = result.error!.issues.find((i) => i.path[i.path.length - 1] === 'responsive');
        expect(issue, 'the refusal names the retired key').toBeDefined();
        expect((issue as { expected?: string }).expected).toBe('never');
        // The prescription — the FROM -> TO mapping this retirement exists to
        // deliver — is carried by the refusal, which the strip never touches.
        expect(issue!.message).toContain('was removed in @objectstack/spec 17');
        expect(issue!.message).toContain('responsiveStyles');
        expect(issue!.message).toContain('os migrate meta --from 17');
    });

    it('[#25767] an aged-out column is refused as a strict unknown key naming the upgrade guide — no prescription, no silent strip', () => {
        // The former carrier's `actionUrl` has no tombstone now; the strict
        // widget shape refuses it, and the sentence points at the guide that
        // carries the prescription the kit used to.
        const dashboard = getMetadataTypeSchema('dashboard') as z.ZodTypeAny;
        const result = dashboard.safeParse({
            name: 'ops', label: 'Ops',
            widgets: [{ id: 'w1', type: 'metric', actionUrl: '/x' }],
        } as never);
        expect(result.success).toBe(false);
        const issue = result.error!.issues.find((i) => /Unrecognized key\(s\) on this dashboard widget: `actionUrl`/.test(i.message));
        expect(issue, JSON.stringify(result.error!.issues)).toBeDefined();
        expect(issue!.message).toContain('https://objectstack.ai/docs/protocol-upgrade');
    });

    it('the Zod shape still declares the tombstone — nothing is un-retired upstream', () => {
        // `packages/spec`'s `authorable-surface/` ratchet and the generated
        // reference pages read this shape, not the served payload, so both keep
        // publishing the retirement. The strip is a property of ONE emitter.
        const row = componentRow(preStripDerivation('page'));
        for (const key of RETIRED_COMPONENT_COLUMNS) {
            expect(Object.keys(row)).toContain(key);
        }
    });
});

/**
 * [#35879] The served payload offers no key the platform stamps.
 *
 * Every metadata type spreads the ADR-0010 protection envelope, and so does
 * every schema embedded in one, so the derivation lists `_lock`, `_lockReason`,
 * `_lockSource`, `_provenance`, `_packageId`, `_packageVersion` and
 * `_lockDocsUrl` among the properties Studio and the MCP draft door read as
 * the offer. None of them is an author's to write: a package's loader and the
 * registration stamp them (ADR-0010). Measured on `origin/main` at 7605e0c9
 * before the strip: 308 such
 * nodes (44 envelopes) across 33 served types, `object` at its root, inside its
 * `fields` entries and in a `$defs` union, `view` in each union arm.
 *
 * The controls make each half fail on the tree before the fix: the pre-strip
 * derivation must carry the envelope where this pins its absence, and every
 * node the strip took must be an envelope node exactly as the envelope
 * declares it, at a place the whole envelope is spread, so a property that
 * merely shares a name is never what went missing.
 */
describe('[#35879] the served types offer no key the platform stamps', () => {
    const STAMPED = Object.keys(MetadataProtectionFields);

    /** Every `<path>.properties.<key>` in a document whose key is a stamped one, at any depth. */
    function stampedPaths(node: unknown, path = '$'): string[] {
        if (Array.isArray(node)) return node.flatMap((n, i) => stampedPaths(n, `${path}[${i}]`));
        if (!node || typeof node !== 'object') return [];
        const out: string[] = [];
        for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
            if (key === 'default' || key === 'const' || key === 'enum' || key === 'examples') continue;
            if (key === 'properties' && value && typeof value === 'object') {
                for (const prop of Object.keys(value as Record<string, unknown>)) {
                    if (STAMPED.includes(prop)) out.push(`${path}.properties.${prop}`);
                }
            }
            out.push(...stampedPaths(value, `${path}.${key}`));
        }
        return out;
    }

    /** The node at a `$`-rooted dotted path with `[i]` indices, as `stampedPaths` spells it. */
    function at(doc: unknown, path: string): unknown {
        const steps = path.slice(1).split(/\.|(?=\[)/).filter(Boolean);
        let node: any = doc;
        for (const step of steps) {
            const index = /^\[(\d+)\]$/.exec(step);
            node = index ? node?.[Number(index[1])] : node?.[step];
        }
        return node;
    }

    it('control: the pre-strip derivation lists the whole envelope on `object` (root and field entry) and in every `view` arm', () => {
        const object = preStripDerivation('object') as any;
        expect(Object.keys(object.properties)).toEqual(expect.arrayContaining(STAMPED));
        expect(Object.keys(object.properties.fields.additionalProperties.properties)).toEqual(expect.arrayContaining(STAMPED));
        const view = preStripDerivation('view') as any;
        const arms = stampedPaths(view).filter((p) => p.endsWith('.properties._lock'));
        expect(arms.length).toBeGreaterThan(1);
    });

    it('dark: no served type lists a stamped key in any properties map, at any depth', async () => {
        const served = await servedSchemas();
        const offenders: string[] = [];
        for (const type of SERVED_TYPES) offenders.push(...stampedPaths(served.get(type), type));
        // ⛔ An entry here is a key the endpoint offers that only the platform writes.
        expect(offenders).toEqual([]);
    });

    it('lit: `object` and `view` still serve the keys an author writes beside them', async () => {
        const served = await servedSchemas();
        const object = served.get('object') as any;
        for (const key of ['name', 'label', 'fields', 'enable']) expect(Object.keys(object.properties)).toContain(key);
        for (const key of ['type', 'label', 'required']) {
            expect(Object.keys(object.properties.fields.additionalProperties.properties)).toContain(key);
        }
        const view = served.get('view') as any;
        // [ADR-0159 D7] Three arms since @objectstack/spec 19 (the form arm left the union).
        expect((view.anyOf as unknown[]).length).toBe(3);
    });

    it('over-drop guard: every stamped node the strip took is the envelope\'s own node, at a place the whole envelope is spread', () => {
        // The envelope node each key derives to on its own: what a removed node
        // must equal, so a same-named property of another shape is never taken.
        const envelope = z.toJSONSchema(z.object(MetadataProtectionFields), { unrepresentable: 'any', override: markErasedAuthoringInput }) as any;
        let measured = 0;
        const foreign: string[] = [];
        for (const type of SERVED_TYPES) {
            for (const io of ['output', 'input'] as const) {
                const before = preStripDerivation(type, io);
                if (!before) continue;
                for (const path of stampedPaths(before, '$')) {
                    measured += 1;
                    const key = path.slice(path.lastIndexOf('.') + 1);
                    const parent = at(before, path.slice(0, path.lastIndexOf('.properties.'))) as any;
                    const whole = STAMPED.every((k) => k in (parent?.properties ?? {}));
                    if (!whole || JSON.stringify(parent.properties[key]) !== JSON.stringify(envelope.properties[key])) {
                        foreign.push(`${type}(${io})${path.slice(1)}`);
                    }
                }
            }
        }
        expect(measured, 'the sweep read the envelope somewhere').toBeGreaterThan(0);
        // ⛔ An entry here is a property named like a stamp that is not the envelope's: it must not be withheld.
        expect(foreign).toEqual([]);
    });

    it('the Zod shape still declares the envelope: a served body keeps re-parsing, nothing is removed upstream', () => {
        const object = getMetadataTypeSchema('object') as z.ZodTypeAny;
        const parsed = object.safeParse({ name: 'acct', label: 'Account', fields: {}, _packageId: 'com.acme.crm', _lock: 'none' });
        expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
    });
});
