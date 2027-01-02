// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * GATE — the runtime `/packages` door's field allowlist must not silently drop
 * a key, whether the key comes from the record it projects or from the door's
 * own post-projection stamp.
 *
 * ## The defect this exists to catch
 *
 * `INSTALLED_PACKAGE_RESPONSE_FIELDS` (`packages.ts`) is a hand-written
 * allowlist, and that was a deliberate trade: an undeclared member on the
 * registry item degrades to a field the response never mentions instead of
 * failing the whole list with `500 Converting circular structure to JSON`. The
 * price is that drift arrives as a **missing field** — a 200 with the key
 * simply absent, no red anywhere.
 *
 * Within one day of that allowlist landing, the platform started computing an
 * ADR-0070 D2 `writable` verdict for every package row. This door survived by
 * ORDERING: it projects first and stamps second. Had the two lines been the
 * other way round, the projection would have deleted the verdict — silently.
 * It was caught by a merge conflict. That is not a mechanism.
 *
 * ⚠️ `writable` itself is now pinned by name in
 * `packages-serializable-response.test.ts`, so the *known* field is covered.
 * What was missing — and is what this file supplies — is the GENERAL case:
 * **nothing generalised to the next stamped or declared key.**
 *
 * ## Two invariants, because this door has two ways to lose a key
 *
 *  1. **Coverage.** Every key on the record the door projects must reach the
 *     wire: `served ⊇ record − DELIBERATELY_NOT_SERVED`. A field added to the
 *     installed-package record and not to the allowlist reds here.
 *  2. **Stamps.** The keys the door adds on top of the projection — measured as
 *     `served − record`, never listed — must set-equal
 *     {@link DOOR_COMPUTED_STAMPS}. A reorder that puts the stamp BEFORE the
 *     projection empties that measured set and reds; a new stamp grows it and
 *     reds until someone records the decision.
 *
 * `DOOR_COMPUTED_STAMPS` is a hand-kept register, and that is the point rather
 * than a compromise: it is a **set-equality** register, so drift makes it RED,
 * where the allowlist it guards makes drift SILENT. Swapping a silent list for
 * a loud one is the whole mechanism this card asked for.
 *
 * ## The twin door has a DIFFERENT invariant — do not assume symmetry
 *
 * The REST twin (`packages/rest/src/package-routes.ts`) solved the same
 * near-miss the other way: its producer is `getMetaItems({ type: 'package' })`,
 * which stamps `writable` UPSTREAM, so over there the fix was to add the key to
 * the allowlist and the invariant is "the allowlist contains every stamped
 * key". Asserting that here would red on a correct door — this door's allowlist
 * deliberately does not contain `writable`. Its half of this gate is
 * `packages/rest/src/package-door-producer-key-carry.test.ts`.
 *
 * ## Why two files rather than one detector
 *
 * Measured, not assumed. A single file would have to reach the other package's
 * door, and both directions are worse than the split:
 *
 *  - From here, `@objectstack/rest` resolves to its **`dist/`** (no vitest
 *    alias maps it to source), which would make this gate's verdict a function
 *    of build state — a stale `dist` reds or greens for reasons that have
 *    nothing to do with the checkout. It would also GROW
 *    `KNOWN_UNALIASED_TEST_IMPORTS` in `scripts/check-test-source-alias.mjs`,
 *    a SHRINK-ONLY registry that lists no `@objectstack/rest` entry for this
 *    package today.
 *  - `@objectstack/rest` cannot import `@objectstack/runtime` at all — the
 *    dependency runs the other way.
 *
 * So: two pins, one shape. Each imports its own door as SOURCE, which is also
 * what lets a reviewer ablate one allowlist and watch exactly one gate go red.
 */

// Pays the source's first dynamic load at collection, never inside a clocked case.
import '@objectstack/metadata';
import { describe, it, expect } from 'vitest';
import { SchemaRegistry } from '@objectstack/objectql';
import { InstalledPackageSchema } from '@objectstack/spec/kernel';
import { HttpDispatcher } from '../http-dispatcher.js';

/**
 * Keys on the installed-package record this door deliberately does NOT serve.
 * **Explicit and annotated by construction** — an entry here is a
 * published-surface decision someone wrote down.
 *
 *  - `settings` — the values an install was given, an open record: no schema
 *    says which of them is a credential, so a package answer carries none.
 *    `package-answer-doors.test.ts` holds the rule at every door.
 *  - `defaultDatasourceNotFollowed` — declared, and not on the record: the door
 *    adds it after the projection, for a deployment administrator only. The
 *    reader here is none; the same file holds that rule at every door.
 *
 * ⛔ Adding a key here to make a red test green is the defect one level up. The
 * question an entry must answer is "why must this door withhold it?", and the
 * answer belongs in the comment beside it.
 */
const DELIBERATELY_NOT_SERVED: readonly string[] = ['settings', 'defaultDatasourceNotFollowed'];

/**
 * Keys this door computes ITSELF and adds after the projection — the set the
 * allowlist deliberately does not contain, so ORDER is the only thing keeping
 * them on the wire.
 *
 *  - `writable` — the ADR-0070 D2 writability verdict (`withWritableVerdict`).
 *    Not a record field: it is a property of the running engine, recomputed per
 *    read and never stored. `isWritablePackage` is the same predicate the
 *    authoring and lifecycle gates use.
 *  - `disableable` — the disable door's verdict (`withDisableableVerdict`,
 *    #28318). Not a record field either, for the same reason: it is computed
 *    per read by `isDisableablePackage`, the predicate `PATCH
 *    /packages/:id/disable` asks, and never stored.
 *  - `uninstallable` — the uninstall door's verdict (`withUninstallableVerdict`,
 *    #40333): computed per read by `isUninstallablePackage`, the predicate
 *    `DELETE /packages/:id` asks, and never stored.
 *
 * Compared by SET EQUALITY against the measured `served − record`, so both
 * directions are loud: a stamp that stops reaching the wire (the reorder this
 * card is about) and a stamp that arrives without a decision.
 */
const DOOR_COMPUTED_STAMPS: readonly string[] = ['writable', 'disableable', 'uninstallable'];

/** Authenticated caller holding the ADR-0106 D4 read capability. */
const reader = (): any => ({
    request: {},
    environmentId: 'platform',
    executionContext: { userId: 'u_admin', isSystem: false, systemPermissions: ['studio.access'] },
});

/** The engine's own `actionActivation -> store -> engine` cycle, reproduced. */
function cyclicEngine(): Record<string, unknown> {
    const engine: Record<string, unknown> = { name: '_ObjectQL' };
    const store: Record<string, unknown> = { name: 'ObjectStoreActionActivationStore', engine };
    engine.actionActivation = { name: 'ActionActivationProjection', store };
    return engine;
}

/** A host-constructed connector plugin that takes the engine on init. */
class FakeConnectorPlugin {
    name = 'connector-runtime';
    engine: unknown;
    init(engine: unknown) { this.engine = engine; }
}

/** Booted app package — the ADR-0070 predicate says read-only. */
const CODE_PROJECT = 'com.example.showcase';
/** Platform-delivered plugin package. */
const SYSTEM_SCOPED = 'com.objectstack.setup';
/** Studio-created database base: installed, never booted, scope-less. */
const DB_BASE = 'com.acme.mybase';


/**
 * The keys the installed-package RECORD declares, read from the record schema
 * ITSELF rather than typed out here.
 *
 * ⚠️ Read this before mistaking it for the design the originating card
 * rejected. What was weighed and rejected there is deriving the **production
 * allowlist** from `packages/spec` — that would publish a newly declared field
 * automatically, making the served surface a side effect of a schema edit. The
 * allowlist stays hand-written and is untouched by this file. What is derived
 * here is the TEST's EXPECTATION, which is the card's own wording for the
 * detector: "the projected key set ⊇ the producer's stamped/**declared** key
 * set minus an explicit, annotated exclusion list". Deriving the expectation is
 * what turns a newly declared field into a red test — an explicit decision at
 * the door — instead of a silent omission. It adds no import edge either:
 * `@objectstack/spec` is already a runtime dependency of this package.
 *
 * Measured, and the reason this exists at all: `installPackage` writes only the
 * fields an install can know (`manifest`, `status`, `enabled`, `installedAt`,
 * `updatedAt`, `settings`). The five lifecycle fields the record also declares
 * — `installedVersion`, `previousVersion`, `statusChangedAt`, `errorMessage`,
 * `upgradeHistory`, `registeredNamespaces` — are simply ABSENT from a freshly
 * installed record, so a gate that watched only the producer's live output
 * could not see them dropped: deleting `installedVersion` from the allowlist
 * left this gate GREEN on its first ablation.
 */
const DECLARED_RECORD_KEYS: readonly string[] = Object.keys(
    (InstalledPackageSchema as unknown as { shape: Record<string, unknown> }).shape,
);

/**
 * Give every DECLARED field a value on this record, so the door can be observed
 * either carrying it or dropping it.
 *
 * Without this the coverage assertion silently shrinks to the handful of fields
 * a fresh install happens to write, while reading as though it covered the
 * record. The values are deliberately meaningless — this gate compares KEY
 * SETS, and what each field must CONTAIN is pinned by that field's own tests.
 */
function seatDeclaredFields(record: Record<string, unknown>): void {
    for (const k of DECLARED_RECORD_KEYS) {
        if (record[k] === undefined) record[k] = `__seated__${k}`;
    }
}

/**
 * A registry in the showcase's shape, built through the REAL
 * `SchemaRegistry.installPackage` — so the records under test are the records
 * production holds, not a literal someone typed next to the assertion. A
 * fixture that hand-listed the record's keys would be a third copy of the same
 * truth and would drift with the two it is meant to compare.
 */
function realRegistry(): SchemaRegistry {
    const registry = new SchemaRegistry({ multiTenant: false, collisionPolicy: 'error' });
    (registry as unknown as { logLevel: string }).logLevel = 'silent';

    const plugin = new FakeConnectorPlugin();
    registry.installPackage({
        id: CODE_PROJECT,
        name: 'Showcase',
        namespace: 'showcase',
        version: '0.3.16',
        type: 'app',
        scope: 'project',
        description: 'Kitchen-sink showcase workspace',
        objects: [{ name: 'invoice', fields: { total: { type: 'currency' } } }],
        apps: [{ name: 'showcase', label: 'Showcase' }],
        plugins: [plugin],
    } as never, 'code');
    // Init AFTER install — the measured ordering: the manifest serialised
    // cleanly during boot and only became cyclic once the plugins came up.
    plugin.init(cyclicEngine());

    registry.installPackage({
        id: SYSTEM_SCOPED, name: 'Setup', namespace: 'setup', version: '9.3.0',
        type: 'plugin', scope: 'system',
    } as never, 'code');

    registry.installPackage({
        id: DB_BASE, name: 'My Base', namespace: 'mybase', version: '1.0.0', type: 'app',
    } as never, 'code');

    // Every declared field carries a value from here on — see
    // `seatDeclaredFields` for the measurement that made this necessary.
    for (const id of [CODE_PROJECT, SYSTEM_SCOPED, DB_BASE]) {
        seatDeclaredFields(registry.getPackage(id) as unknown as Record<string, unknown>);
    }

    return registry;
}

/**
 * The dispatcher over that registry. `manifests` is what `ObjectQL.registerApp`
 * records for every package of a loaded artifact — the ADR-0070 D2 predicate
 * reads it FIRST, so it is what makes the `writable` stamp a real computation
 * rather than a constant.
 */
function dispatcherOver(registry: SchemaRegistry): HttpDispatcher {
    const qlService: any = {
        registry,
        manifests: new Map<string, unknown>([
            [CODE_PROJECT, registry.getPackage(CODE_PROJECT)?.manifest],
            [SYSTEM_SCOPED, registry.getPackage(SYSTEM_SCOPED)?.manifest],
        ]),
    };
    const kernel: any = {
        context: { getService: (n: string) => (n === 'objectql' ? qlService : null) },
    };
    return new HttpDispatcher(kernel);
}

type Row = Record<string, unknown> & { manifest?: { id?: unknown } };

/**
 * The keys of `row` that a RESPONSE can actually carry.
 *
 * `Object.keys` alone is the wrong instrument here and the difference is
 * measured, not theoretical: `SchemaRegistry.installPackage` seats the optional
 * record fields as own properties holding `undefined`, so a package installed
 * without settings still answers `'settings' in record === true`. This door
 * omits undefined-valued fields on purpose ("the response bytes are unchanged
 * for every record that was already fine"), and `JSON.stringify` would drop
 * them anyway — so a gate counting them would red on every package for a key no
 * consumer could ever have observed, and the first repair anyone reached for
 * would be to widen the exclusion register until the real signal was buried.
 *
 * What this gate is about is a key that HAS a value and does not reach the
 * wire. That is the near-miss (`writable: false` is a value), and it is what
 * this filter keeps in view.
 */
const definedKeys = (row: Record<string, unknown>): Set<string> =>
    new Set(Object.keys(row).filter((k) => row[k] !== undefined));

const rowId = (row: Row): string | undefined => {
    const fromManifest = row?.manifest?.id;
    if (typeof fromManifest === 'string') return fromManifest;
    return typeof row.id === 'string' ? row.id : undefined;
};

/** MEASURE the record's key set from the real registry — never a literal. */
const recordKeysOf = (registry: SchemaRegistry, id: string): Set<string> =>
    definedKeys(registry.getPackage(id) as unknown as Record<string, unknown>);

/**
 * THE DETECTOR. Shared in shape with the REST twin: the keys a door drops are
 * `expected − served − excluded`, and a non-empty answer is the defect.
 *
 * Returns the dropped keys rather than asserting, so the caller can name the
 * row in the failure message.
 */
function droppedKeys(
    expected: ReadonlySet<string>,
    served: ReadonlySet<string>,
    excluded: readonly string[],
): string[] {
    const exempt = new Set(excluded);
    return [...expected].filter((k) => !served.has(k) && !exempt.has(k)).sort();
}

async function listRows(registry: SchemaRegistry): Promise<Row[]> {
    const r = await dispatcherOver(registry).handlePackages('/', 'GET', undefined, {}, reader());
    expect(r.response?.status).toBe(200);
    return (r.response?.body?.data?.packages ?? []) as Row[];
}

async function detailRow(registry: SchemaRegistry, id: string): Promise<Row> {
    const r = await dispatcherOver(registry).handlePackages(`/${id}`, 'GET', undefined, {}, reader());
    expect(r.response?.status).toBe(200);
    return (r.response?.body?.data ?? {}) as Row;
}

describe('GATE: runtime /packages carries every declared and stamped key', () => {
    it('control: the registry record is non-trivial and carries no verdict of its own', async () => {
        // ANTI-VACUITY, both halves. An empty record would make the coverage
        // assertion pass over an allowlist that was never asked a question; a
        // record that already carried `writable` would make the stamp
        // measurement below read a field this door never computed.
        const registry = realRegistry();
        // The schema read must have WORKED. `InstalledPackageSchema` is a lazy
        // proxy; a read that silently produced `{}` would make DECLARED_RECORD_KEYS
        // empty and every assertion below vacuous, in a suite that stayed green.
        expect(DECLARED_RECORD_KEYS.length).toBeGreaterThanOrEqual(8);
        expect(DECLARED_RECORD_KEYS).toContain('installedVersion');

        // …and every declared slot must be OBSERVABLE on the record, or the
        // coverage assertion silently shrinks to whatever a fresh install wrote.
        // Measured before `seatDeclaredFields` read the schema: 6 of the 12
        // declared fields were absent from the record, and deleting one of them
        // from the allowlist left this gate green.
        const record = registry.getPackage(CODE_PROJECT) as unknown as Record<string, unknown>;
        const unobservable = DECLARED_RECORD_KEYS.filter((k) => record[k] === undefined);
        expect(unobservable, 'declared fields the fixture leaves unobservable').toEqual([]);

        const keys = recordKeysOf(registry, CODE_PROJECT);
        expect(keys.has('manifest')).toBe(true);
        expect(keys.has('status')).toBe(true);
        for (const stamp of DOOR_COMPUTED_STAMPS) expect(keys.has(stamp)).toBe(false);
    });

    it('every record key survives to the wire, on the list door and the detail door', async () => {
        // THE GATE, half 1. Add a field to the installed-package record without
        // adding it to `INSTALLED_PACKAGE_RESPONSE_FIELDS` and this reds with
        // the key's own name, instead of shipping a 200 with the field absent.
        const registry = realRegistry();
        const rows = await listRows(registry);
        const report: string[] = [];

        for (const id of [CODE_PROJECT, SYSTEM_SCOPED, DB_BASE]) {
            const record = recordKeysOf(registry, id);

            const listed = rows.find((p) => rowId(p) === id);
            expect(listed, `package ${id} vanished from GET /packages`).toBeDefined();
            const listDropped = droppedKeys(record, definedKeys(listed as Row), DELIBERATELY_NOT_SERVED);
            if (listDropped.length) report.push(`list ${id}: ${listDropped.join(', ')}`);

            const detail = await detailRow(registry, id);
            const detailDropped = droppedKeys(record, definedKeys(detail), DELIBERATELY_NOT_SERVED);
            if (detailDropped.length) report.push(`detail ${id}: ${detailDropped.join(', ')}`);
        }

        expect(
            report,
            'runtime /packages dropped declared record key(s). Either add them to '
            + '`INSTALLED_PACKAGE_RESPONSE_FIELDS` in packages.ts, or record the '
            + 'withholding in `DELIBERATELY_NOT_SERVED` in this file with the reason.',
        ).toEqual([]);
    });

    it('the keys this door stamps after the projection are exactly the recorded set', async () => {
        // THE GATE, half 2 — the ORDER invariant, generalised past `writable`.
        //
        // The stamp set is MEASURED (`served − record`), never listed, and then
        // compared for SET EQUALITY against the annotated register. Reorder the
        // door to stamp before it projects and the projection deletes the stamp:
        // the measured set goes empty and this reds, where the wire would have
        // shown only a 200 with the field absent. Add a new stamp and this reds
        // until the decision is written down.
        const registry = realRegistry();
        const rows = await listRows(registry);
        const expectedStamps = [...DOOR_COMPUTED_STAMPS].sort();

        for (const id of [CODE_PROJECT, SYSTEM_SCOPED, DB_BASE]) {
            const record = recordKeysOf(registry, id);

            const listed = rows.find((p) => rowId(p) === id) as Row;
            const listStamps = [...definedKeys(listed)].filter((k) => !record.has(k)).sort();
            expect(listStamps, `GET /packages stamp set for ${id}`).toEqual(expectedStamps);

            const detail = await detailRow(registry, id);
            const detailStamps = [...definedKeys(detail)].filter((k) => !record.has(k)).sort();
            expect(detailStamps, `GET /packages/${id} stamp set`).toEqual(expectedStamps);
        }
    });

    it('control: the detector reports a dropped key rather than passing vacuously', async () => {
        // Proves the coverage assertion can FAIL, without mutating source. The
        // door is real and so is the drop: an undeclared key on the record is
        // exactly what the allowlist deletes, and the detector must say so.
        const registry = realRegistry();
        (registry.getPackage(CODE_PROJECT) as Record<string, unknown>).nextDeclaredField = 'v1';

        const rows = await listRows(registry);
        const listed = rows.find((p) => rowId(p) === CODE_PROJECT) as Row;
        const served = definedKeys(listed);

        expect(droppedKeys(recordKeysOf(registry, CODE_PROJECT), served, DELIBERATELY_NOT_SERVED))
            .toEqual(['nextDeclaredField']);
        // …and the exclusion register is the one way to make that green again.
        expect(droppedKeys(recordKeysOf(registry, CODE_PROJECT), served, [...DELIBERATELY_NOT_SERVED, 'nextDeclaredField']))
            .toEqual([]);
    });

    it('the projection still drops an undeclared LIVE member — the gate does not undo it', async () => {
        // The coverage assertion is one-directional (⊇), on purpose: this door
        // must keep degrading an unserializable member to a missing field. A
        // gate written as set EQUALITY over the record would have forced that
        // member back onto the wire and re-opened the 500.
        const registry = realRegistry();
        (registry.getPackage(CODE_PROJECT) as Record<string, unknown>).liveEngineHandle = cyclicEngine();

        const rows = await listRows(registry);
        expect(() => JSON.stringify(rows)).not.toThrow();
        expect(rows.some((p) => 'liveEngineHandle' in p)).toBe(false);
    });
});
