// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Commit 809e61221 — the face inventory for `saveMetaItem`'s Phase 3a-destructive
 * `409 DESTRUCTIVE_CHANGE`, and the pins that hold its conclusion.
 *
 * ## The duplication that raised the card
 *
 * The refusal renders its own findings into the message
 * (`issues.slice(0, 3).map((i) => i.message).join('; ')` plus a `(+N more)`
 * tail) AND attaches the same array as `err.issues`. A console that renders
 * both channels shows every finding twice — the render-then-attach shape
 * #10524 trimmed on the publish refusals.
 *
 * ## The conclusion: DO NOT TRIM. The message is a SOLE CARRIER.
 *
 * #10524 established the order — **declare a structured channel on every face
 * that quotes the message, and only then trim the message**. This file is the
 * measurement that says the first half is not done here, so the second half
 * must not happen. It is the same verdict, reached the same way, as the
 * sibling `INVALID_METADATA` message one gate down (which was trial-trimmed
 * during #10524 and REVERTED).
 *
 * ## The inventory, and how it was enumerated
 *
 * The 409 is raised in ONE place ({@link ObjectStackProtocolImplementation.saveMetaItem},
 * Phase 3a-destructive). A *face* is therefore any place a caller's catch puts
 * the thrown value's `.message` onto a response. So the enumeration is: every
 * caller of `saveMetaItem` in the repo, then — for each — can it reach the
 * gate at all, and if so what does its catch emit.
 *
 * The gate fires only when ALL of: `!request.force`, the folded type is
 * `object` (or `object_extension`, which came later and is judged on its own
 * live fields), an item already exists under the target name, and the diff is
 * non-empty. That predicate is what eliminates four of the seven.
 *
 * ⚠️ [commit 2d8b92ff1] That type list read `object` or `field` while this inventory was
 * being built, and the `field` half could not produce a finding — so the
 * enumeration above had to chase a `field` face population that does not
 * exist. The limb is now trimmed; the reachable type set (`object` and
 * `object_extension`) is pinned by `protocol.destructive-gate-reachable-types.test.ts`, which also
 * carries the measurements for both reasons the limb was inert.
 *
 * | # | caller | type | `force` | reaches gate | face | `issues` structurally |
 * |:--|:--|:--|:--|:--|:--|:--|
 * | 1 | `@objectstack/rest` `PUT /meta/:type/:name`   | any     | `?force` | **yes** | `handleRouteError` 409 body | **yes** — top-level `issues` |
 * | 2 | `@objectstack/rest` `PUT /meta/:type/:a/:b`   | any     | `?force` — since #11095 | **yes** | the same `handleRouteError` body | **yes** (same face as #1) |
 * | 3 | `@objectstack/runtime` dispatcher `PUT /meta` | any     | never — and no query string to put one on | **yes** | `errorFromThrown` → `details.issues` | **yes** |
 * | 4 | `@objectstack/runtime` ADR-0045 visibility flip | `'app'` | no     | no — type | (`unhideError`) | n/a |
 * | 5 | `migrateStoredMetadata` (this file's protocol) | any    | **true** | no — `force` | (`rows[].reason`) | n/a |
 * | 6 | {@link ObjectStackProtocolImplementation.duplicatePackage} | `row.type` incl. `object` | no | **yes** | `failed[].error` on a **200** | ⛔ **NO — sole carrier** |
 * | 7 | `plugin-security` permission-set projection ×4 | `'permission'` | no | no — type | n/a | n/a |
 * | 8 | `@objectstack/service-datasource` external-table import (`persistObject`) | `'object'` | never — the import route reads no `force` | **yes** | the import route's `400 EXTERNAL_IMPORT_ERROR`, message only | ⛔ **NO — sole carrier** |
 * | 9 | `@objectstack/cloud-connection` install of a paired or the organization customization package | every item of the file | **true** for `object_extension`, none for the rest | `object` only | the install's refusal: its message and `details.refused[]` | **yes** — `details.refused[].issues` |
 * | 10 | `writeObjectDefaultVisibility` (Setup) | `'object_extension'` | **true** on the carried-over draft | no — `force`; the published row's save changes one key and drops no field | n/a | n/a |
 * | 11 | unmanaged package import (`writeFace: 'package-unmanaged-import'`) | every item | no | no — it writes a package that held no row when it began | n/a | n/a |
 *
 * The `unique_over_duplicates` finding is asked of a forced save too, and of
 * none that states `carriesDefinitionOver`: rows 5, 6, 9, 10 and 11 state it,
 * so none of them is refused for a rule the writer did not author.
 *
 * Rows 1-3, 6 and 8 are pinned below. Rows 4, 5 and 7 are eliminated by a
 * constant in the call itself (a literal `type`, or `force: true`), which is
 * why they are argued rather than pinned: there is no runtime state that could
 * make them reach the gate. Rows 9 to 11 were added with `object_extension`:
 * row 9's `force` is pinned in cloud-connection's
 * `marketplace-install-local-customization-pair-install.test.ts`, row 10's in
 * `protocol-object-default-visibility-write.test.ts`. Row 6 copies extensions
 * too, and section 4 pins one.
 *
 * ## Why row 6 is the one that forbids the trim
 *
 * `duplicatePackage` reports a per-item failure as **response DATA on a 200**
 * (`POST /packages/:id/duplicate`), so no HTTP boundary is involved and
 * `details.issues` never exists. Its declared return types `failed[]` inline as
 * `Array<{ type: string; name: string; error: string }>` and the push adds no
 * `issues` key — section 3 pins exactly that, at runtime, on a real refusal.
 *
 * ⚠️ [#15853] The contrast with `publishPackageDrafts` is REAL, but it is
 * **not** 「one has a response schema and the other has none」. This block used
 * to argue that `duplicatePackage` had *no response schema in `packages/spec`
 * at all*. That clause has EXPIRED — re-measured on `a4816a79d`, it is FALSE,
 * and the live argument runs on the declared SHAPE instead:
 *
 *  - `DuplicatePackageResponseSchema` DOES exist
 *    (`packages/spec/src/api/package-lifecycle.zod.ts`) and the route IS bound
 *    to it (`packages/runtime/src/route-ledger.ts`). But it is a describe-only
 *    TRANSCRIPTION of the inline return above: its `failed[]` element declares
 *    exactly `type`, `name` and `error` — **no `issues`**, and no `code`.
 *  - `PublishPackageDraftsResponseSchema`'s `failed[]`
 *    (`packages/spec/src/api/protocol.zod.ts`) DOES declare
 *    `issues: z.array(RuntimeAuthoringIssueSchema).optional()`. That DECLARED
 *    channel is what #10524 / commit a79bd3561 trimmed the message against.
 *
 * ⇒ The verdict is unchanged and the axis is sharper: #10524's order —
 * declare a structured channel, and only then trim — is still unsatisfied
 * here, because what row 6 lacks is a declared `issues`, not a schema. The
 * schema's existence does not supply the missing channel; it FREEZES its
 * absence into a published, route-bound surface. That RAISES the bar rather
 * than lowering it: declaring `issues` here now moves a spec schema carrying
 * its own conformance pin (`packages/spec/src/api/package-lifecycle.test.ts`)
 * as well as the inline producer type, and is deliberately NOT part of this
 * card.
 *
 * ⚠️ The same expired sentence still stands at the RAISE SITE, in
 * `protocol.ts`'s comment on the 409 refusal. Filed as #16125 and deliberately
 * not touched here — that file was held by another in-flight claim.
 *
 * ⚠️ Row 6's reachability was MEASURED, not argued, and the obvious first
 * attempt says the wrong thing: a plain duplicate re-namespaces every object
 * (`com.acme.crm` → `com.acme.crm2` maps `crm_task` → `crm2_task`), so the
 * target name usually does not exist yet, `prev` is null, and the gate is
 * skipped — the copy fails the author-time gate instead. The gate is reached
 * on the ordinary *duplicate-again* workflow, where the target namespace
 * already holds the renamed object. That is the case pinned below.
 *
 * ## Reverse verification — direction predicted BEFORE running
 *
 * Predicted with the message trimmed to a headline (the trim this card
 * declines): section 3's two prose assertions go RED, because the per-field
 * prose has no other channel on that face; sections 1 and 2 stay GREEN,
 * because the structured channel is untouched by a message trim. Measured:
 * exactly that. See the PR body for the run.
 *
 * The tests import `./protocol.js` — a RELATIVE source specifier — so vitest
 * resolves the subject to `src/protocol.ts` and no `dist/` is on the path;
 * the ablation therefore needs no rebuild, and its RED result is what rules
 * out the stale-artifact false green.
 *
 * ## [commit 82cb6e849] The same inventory, read one column further left
 *
 * The `force` column above is not decoration: it says which faces can lift
 * this refusal. When commit 82cb6e849 was written only ROW 1 could. Rows 2, 3 and 6 all
 * reached the gate with no way to set `force` — rows 2 and 3 because their
 * routes never threaded the parameter, row 6 because `duplicatePackage` has no
 * `force` field at all — yet every one of them was handed the sentence
 * `re-submit with ?force=true to proceed.` A caller who did what it said got
 * the identical refusal back.
 *
 * Commit 82cb6e849 repaired the clause on ROW 6, where a genuinely different remedy
 * exists to prescribe (a free target namespace, or reconciling the collision).
 * Rows 2 and 3 were left as measured and filed as #11095: the honest repair for
 * a `PUT` that cannot acknowledge a risk may be to thread `force` on those
 * routes, which is a contract decision and not a message fix. Section 4 pins
 * row 6; section 1's remedy guard pins that row 1's wording is untouched.
 *
 * ## [#11095] Rows 2 and 3, disposed of — and they went DIFFERENT ways
 *
 * The maintainer ruled a SPLIT (2026-08-23), so the two rows this file used to
 * carry as one open item are no longer one item at all:
 *
 *  - **Row 2 threads `?force`.** `@objectstack/rest`'s compound-name
 *    `PUT /meta/:type/:a/:b` now reads the parameter and passes `force: true`,
 *    so the clause it renders became TRUE rather than being reworded — and its
 *    face is still row 1's `'meta-envelope'`, which is now a statement rather
 *    than an inherited default. The argument is #7019's, quoted at the call
 *    site: that route is "word for word the same operation" as its
 *    single-segment twin, and gating only the twin was MEASURED to leave this
 *    one a bypass. #8805 and #7035 closed later divergences on the same
 *    finding. **The `force` column above therefore reads `?force` on two rows,
 *    and this file no longer pins row 2 as a defect** — `packages/rest`'s
 *    `meta-compound-save-force-parity.test.ts` drives the door itself, both
 *    directions, because whether a ROUTE reads a query parameter is not a fact
 *    this package can observe.
 *  - **Row 3 does NOT.** The runtime dispatcher gets `'meta-dispatch'`, a face
 *    of its own, and section 5 below pins its clause. It has no twin precedent
 *    and a different call shape: the branch is reached with a path, a method
 *    and a body, so `?force=true` names a channel the transport does not have
 *    rather than a parameter someone forgot to read.
 *
 * ⛔ The split is the ruling. A later reader who "harmonises" the two — either
 * by giving the dispatcher a `force` or by taking row 2's back out — is undoing
 * a decision, not tidying an inconsistency.
 *
 * ## [#21841] Row 8 — the external-table import, a face of its own
 *
 * "Import as Object" saves through this very `saveMetaItem` since #21788, so a
 * re-import that would shrink an object it already created reaches the gate.
 * The import route relays every throw as `400 EXTERNAL_IMPORT_ERROR` with the
 * message alone, and it reads no `force`, so the default clause sent a caller
 * round in a circle exactly as rows 2, 3 and 6 once did. It went row 3's way,
 * not row 2's: the route has no twin that reads `?force`, and no first-party
 * caller re-imports through it (the console's import dialog saves its draft
 * through `PUT /meta/object/:name`), so threading a `force` would be a new
 * capability with no pull. `'external-import'` names the two remedies that
 * exist instead — a new `name`, or the metadata door with `?force=true` — and
 * section 6 below pins it.
 *
 * Row 8 is also a second SOLE CARRIER beside row 6: the route's envelope has
 * no `issues`, so the findings prose reaches the caller through the message
 * alone. That is one more reason the commit 809e61221 verdict stands, and it is
 * why `'external-import'` keeps the 422's default, full-prose clause.
 *
 * ⛔ Never a bare `toThrow()` here. `duplicatePackage` does not throw, it
 * REPORTS, and what the report says IS the defect; and for the throw itself
 * the minimum assertion is `code` + `status` (ADR-0112 envelope), with the
 * message text asserted on top because the message text is the contract this
 * file exists to protect.
 */
import { describe, expect, it } from 'vitest';
// The ONE rule both HTTP doors read (`@objectstack/types`). Asserting against
// the shared resolver rather than re-implementing either door is what makes
// rows 1-3 of the inventory one measurement instead of three guesses.
import { resolveThrownHttpError } from '@objectstack/types';
// The refusal names still-shown items with lint's judges, loaded lazily: pay
// that first load during collection, never inside a clocked case.
import './lint-root-preload.testkit.js';
import { ObjectStackProtocolImplementation } from './protocol.js';
import { assertEngineFindOnePredicate } from '@objectstack/metadata-core';

// ---------------------------------------------------------------------------
// Harness — the `sys_metadata`-backed kernel the #8333 batch-verb suite uses,
// minus its fault injection (nothing here is about driver text).
// ---------------------------------------------------------------------------

interface Row {
    id: string;
    type: string;
    name: string;
    organization_id: string | null;
    package_id: string | null;
    state: string;
    metadata: string;
    checksum: string;
    version?: number;
}

const PKG = 'com.acme.crm';
const TARGET_PKG = 'com.acme.crm2';

const row = (o: Partial<Row> & { type: string; name: string }): Row => ({
    id: `row_${o.type}_${o.name}_${o.state ?? 'active'}`,
    organization_id: null,
    package_id: PKG,
    state: 'active',
    metadata: JSON.stringify({ name: o.name, label: 'seeded' }),
    checksum: 'sha256_10886_fixture',
    version: 1,
    ...o,
});

/** An `object` body with the given fields — the only type the gate can act on. */
const objectRow = (name: string, fields: readonly string[], pkg = PKG): Row => row({
    type: 'object',
    name,
    package_id: pkg,
    metadata: JSON.stringify({
        name,
        label: name,
        fields: Object.fromEntries(fields.map((f) => [f, { name: f, type: 'text' }])),
    }),
});

function makeKernel(opts: { seed?: Row[] } = {}) {
    const rows = new Map<string, Row>();
    for (const r of opts.seed ?? []) rows.set(r.id, r);

    const match = (r: Row, where: Record<string, unknown>): boolean =>
        Object.entries(where ?? {}).every(([k, v]) => {
            if (k === '$or') return (v as Array<Record<string, unknown>>).some((c) => match(r, c));
            return v === null || v === undefined
                ? (r as any)[k] === null || (r as any)[k] === undefined
                : whereValueMatches((r as any)[k], v);
        });

    const engine: any = {
        async find(table: string, o?: { where?: Record<string, unknown> }) {
            if (table !== 'sys_metadata') return [];
            return Array.from(rows.values()).filter((r) => match(r, o?.where ?? {}));
        },
        async findOne(table: string, o: { where: Record<string, unknown> }) {
            assertEngineFindOnePredicate(table, o);
            if (table !== 'sys_metadata') return null;
            for (const r of rows.values()) if (match(r, o?.where ?? {})) return r;
            return null;
        },
        async insert(table: string, data: Record<string, unknown>) {
            if (table === 'sys_metadata') {
                const r = { ...(data as any) } as Row;
                r.id = String(data.id ?? `r_${rows.size}`);
                rows.set(r.id, r);
            }
            return { id: String(data.id ?? 'r_new') };
        },
        // ⚠️ NO `update` / `delete` on this double, deliberately. Every case in
        // this file drives a REFUSAL — the save is rejected at the Phase
        // 3a-destructive gate before anything is persisted — so the write
        // verbs are never called, and a double that implements a verb its
        // subject never reaches is dead code that also has to be pinned.
        // ⛔ Adding a case here that actually PERSISTS means adding those two
        // verbs back, and they must then route through
        // `assertEngineUpdateDispatch` / `assertEngineDeleteDispatch`
        // (`@objectstack/metadata-core`, #5480 / #4550) so this double cannot
        // accept a call `ObjectQL` itself refuses. Never hand-mirror those
        // checks — `check:engine-double-contract` exists for exactly that.
        registry: {
            registerItem: () => {}, registerObject: () => {}, listItems: () => [],
            getItem: () => undefined, getArtifactItem: () => undefined,
            removeRuntimeShadow: () => false, removeOverlayEntry: () => {}, uninstallPackage: () => {},
            // [#26921] The package the seeded rows are bound to is installed:
            // a promotion into it, or a save naming none over its rows, asks
            // the named-base rule, which refuses a package the registry lacks.
            getPackage: (id: string) => (id === PKG ? { manifest: { id } } : undefined),
        },
    };

    const protocol = new ObjectStackProtocolImplementation(engine, () => new Map()) as any;
    return { protocol, engine, rows };
}

/** The refusal this whole file is about, raised by the real producer. */
async function destructiveRefusal(writeFace?: string): Promise<any> {
    const { protocol } = makeKernel({
        seed: [objectRow('crm_task', ['a', 'b', 'c', 'd'])],
    });
    try {
        await protocol.saveMetaItem({
            type: 'object',
            name: 'crm_task',
            item: { name: 'crm_task', label: 'crm_task', fields: { a: { name: 'a', type: 'text' } } },
            ...(writeFace ? { writeFace } : {}),
        });
    } catch (e: any) {
        return e;
    }
    throw new Error('expected saveMetaItem to refuse the destructive change');
}

/**
 * The remedy sentence that must survive ANY future trim (the non-effect commit 809e61221 measured),
 * as the ordinary REST `PUT` door renders it. `?force=true` is a real query
 * parameter THERE — the route reads it and threads it into the request.
 */
const PUT_REMEDY = 're-submit with ?force=true to proceed.';
/**
 * [commit 82cb6e849] …and as the DUPLICATE door renders it, which is a different
 * sentence because `?force=true` is not a thing a caller can set on that face.
 * See section 4 — the remedy stays, the mechanism it names becomes one that
 * exists.
 */
const DUPLICATE_REMEDY_HEAD = 'this copy cannot be forced';
/**
 * [#11095] …and as the runtime DISPATCHER renders it — the third distinct
 * answer this one clause gives. Not a variant of the duplicate wording: that
 * door has a `force`-shaped alternative (a free target namespace), this one has
 * no query string at all, so what it denies and what it prescribes both differ.
 * See section 5.
 */
const DISPATCH_REMEDY_HEAD = 'this save cannot be forced';
/**
 * [#21841] …and as the external-table IMPORT renders it — the fourth answer.
 * Unlike the dispatcher, a door that DOES read `?force` exists for this very
 * object, so the clause sends the caller there by name. See section 6.
 */
const IMPORT_REMEDY_HEAD = 'this import cannot be forced';
/** The metadata door the import face prescribes, spelled for the fixture's item. */
const IMPORT_REMEDY_DOOR = 'PUT /api/v1/meta/object/crm_task?force=true';
/** One finding's prose, as `detectDestructiveObjectChanges` words it. */
const FINDING_PROSE = "Field 'b' removed — existing data in this column will become inaccessible.";

// ═══════════════════════════════════════════════════════════════════════════
// 1. The duplication is real — both channels carry the same findings
// ═══════════════════════════════════════════════════════════════════════════

/** [#24371] One `where` value as the store reads it: `{ $in: [...] }` (the by-name read's both-spellings `type`) or equality. */
const whereValueMatches = (actual: unknown, want: unknown): boolean =>
    want !== null && typeof want === 'object' && Array.isArray((want as { $in?: unknown }).$in)
        ? (want as { $in: unknown[] }).$in.includes(actual)
        : actual === want;

describe('[#10886] the 409 renders its findings into the message AND attaches them', () => {
    it('declares the ADR-0112 envelope and attaches the structured findings', async () => {
        const err = await destructiveRefusal();

        // Minimum assertion set for a refusal: code + status, never a bare throw.
        expect(err.code).toBe('DESTRUCTIVE_CHANGE');
        expect(err.status).toBe(409);
        expect(err.issues).toEqual(expect.arrayContaining([
            expect.objectContaining({ code: 'field_removed', field: 'b', message: FINDING_PROSE }),
        ]));
    });

    it('the message restates the SAME prose the `issues` array carries', async () => {
        const err = await destructiveRefusal();

        // This is the duplication itself. A console rendering both channels
        // shows this sentence twice.
        expect(err.message).toContain(FINDING_PROSE);
        expect(err.issues.map((i: { message: string }) => i.message)).toContain(FINDING_PROSE);
    });

    it('[GUARD] the message ends with the actionable remedy — no structural channel carries it', async () => {
        const err = await destructiveRefusal();

        // ⭐ The expected NON-effect of any future trim. Unlike a validation
        // refusal, this is a risk-ACKNOWLEDGEMENT flow: the remedy is the
        // whole point, it is not one of the `issues`, and nothing else on any
        // face carries it.
        // No `writeFace` on this request — the ordinary REST/Studio save, the
        // one door where `?force=true` is real. [commit 82cb6e849] made this clause
        // face-aware; this default is byte-identical to what it always said.
        expect(err.message).toContain(PUT_REMEDY);
        const wire = JSON.stringify(err.issues);
        expect(wire).not.toContain('force=true');
    });

    /**
     * [commit d806081dd] The two switches that read `writeFace` answer DIFFERENT
     * questions, and this pin holds them independent.
     *
     * That card made the sibling `422 INVALID_METADATA` findings clause
     * face-aware too, and the `/meta` HTTP write doors now state
     * `writeFace: 'meta-envelope'` on every `saveMetaItem` call — including
     * the ones that land on THIS gate. `'meta-envelope'` is exactly the
     * single-segment REST `PUT` among other doors, so `?force=true` is still
     * its real remedy and this clause must not move.
     *
     * Without this pin the coupling is invisible: a later edit that folds the
     * two switches together, or that gives `destructiveChangeRemedy` a case
     * for the new face, would change a 409 remedy on the busiest write door
     * in the product while every 422 test stayed green.
     */
    it('[GUARD] a face declared for the 422 does NOT move the 409 remedy', async () => {
        const err = await destructiveRefusal('meta-envelope');

        expect(err.code).toBe('DESTRUCTIVE_CHANGE');
        expect(err.status).toBe(409);
        expect(err.message).toContain(PUT_REMEDY);
        expect(err.message).not.toContain(DUPLICATE_REMEDY_HEAD);
        // …and the findings prose is still restated here, because this gate's
        // sole-carrier verdict (commit 809e61221) is untouched by commit d806081dd: the 422's face
        // split applies to the 422's clause only.
        expect(err.message).toContain(FINDING_PROSE);
    });
});

// ═══════════════════════════════════════════════════════════════════════════
// 2. Inventory rows 1-3 — the HTTP faces DO carry `issues` structurally
// ═══════════════════════════════════════════════════════════════════════════

describe('[#10886] the HTTP doors are not sole carriers — `issues` reaches them structurally', () => {
    it('the shared boundary resolver threads `issues` into `details`', async () => {
        const err = await destructiveRefusal();

        // Rows 1-3 of the inventory all resolve through this one function:
        // `@objectstack/rest`'s `handleRouteError` reads `error.issues` onto a
        // top-level `issues`, and the dispatcher's `errorFromThrown` puts
        // `thrown.details` on the envelope. Either way the findings survive a
        // message trim — which is exactly why those faces do NOT block one.
        const thrown = resolveThrownHttpError(err, 400);

        expect(thrown.status).toBe(409);
        expect(thrown.code).toBe('DESTRUCTIVE_CHANGE');
        expect(thrown.details?.issues).toEqual(err.issues);
    });
});

// ═══════════════════════════════════════════════════════════════════════════
// 3. [GUARD] Inventory row 6 — the SOLE CARRIER. ⛔ This is what forbids the trim.
// ═══════════════════════════════════════════════════════════════════════════

describe('[#10886] [GUARD] `duplicatePackage`’s `failed[].error` is the SOLE carrier of the destructive prescription', () => {
    /**
     * The reachability case. Source package `com.acme.crm` (namespace `crm`)
     * holds `crm_task` with one field; the target namespace `crm2` ALREADY
     * holds `crm2_task` with four — the state left by an earlier duplicate.
     * The copy would drop three columns, so the gate fires on the copy.
     */
    const duplicateIntoOccupiedNamespace = () => makeKernel({
        seed: [
            objectRow('crm_task', ['a']),
            objectRow('crm2_task', ['a', 'b', 'c', 'd'], TARGET_PKG),
        ],
    });

    it('reaches the gate at all — the copy is refused with the destructive change', async () => {
        const { protocol } = duplicateIntoOccupiedNamespace();

        const r = await protocol.duplicatePackage({
            sourcePackageId: PKG, targetPackageId: TARGET_PKG,
        });

        expect(r.failedCount).toBe(1);
        expect(r.failed[0]).toMatchObject({ type: 'object', name: 'crm_task' });
        expect(r.failed[0].error).toContain('would drop or transform existing data');
    });

    it('⛔ carries the per-field prose with NO structured channel beside it', async () => {
        const { protocol } = duplicateIntoOccupiedNamespace();

        const r = await protocol.duplicatePackage({
            sourcePackageId: PKG, targetPackageId: TARGET_PKG,
        });
        const entry = r.failed[0];

        // The prose reaches the caller ONLY through this string …
        expect(entry.error).toContain(FINDING_PROSE);
        // … and there is no `issues` beside it. Not "an empty array" — the key
        // is absent, and the array's own type has no slot for it. Trimming the
        // message would delete these findings from the wire outright.
        expect('issues' in entry).toBe(false);
        expect(entry.issues).toBeUndefined();
    });

    it('⛔ carries the remedy, on a response with no other channel for it', async () => {
        const { protocol } = duplicateIntoOccupiedNamespace();

        const r = await protocol.duplicatePackage({
            sourcePackageId: PKG, targetPackageId: TARGET_PKG,
        });

        // ⚠️ [commit 82cb6e849] This assertion USED to read `toContain(REMEDY)` with
        // REMEDY = the `?force=true` sentence, and it passed — because the
        // producer rendered that sentence on every face. It was pinning the
        // defect: this door accepts no `force`, so the prescription it quoted
        // was unactionable. Replaced rather than re-spelled, because what it
        // asserted stopped being true of a correct producer. What commit 809e61221 put
        // it here to protect is unchanged and still asserted: SOME remedy
        // reaches the caller through this string and through nothing else.
        expect(r.failed[0].error).toContain(DUPLICATE_REMEDY_HEAD);
        // The whole response, not just the entry: nothing anywhere else on it
        // states the remedy or the findings.
        const wire = JSON.stringify({ ...r, failed: r.failed.map((f: any) => ({ ...f, error: '' })) });
        expect(wire).not.toContain('cannot be forced');
        expect(wire).not.toContain('inaccessible');
    });
});

// ═══════════════════════════════════════════════════════════════════════════
// 4. [commit 82cb6e849] [GUARD] The remedy names a mechanism THIS face actually has
// ═══════════════════════════════════════════════════════════════════════════

describe('[#11015] [GUARD] the destructive remedy clause is face-aware', () => {
    /** Same reachability fixture as section 3 — the duplicate-AGAIN workflow. */
    const duplicateIntoOccupiedNamespace = () => makeKernel({
        seed: [
            objectRow('crm_task', ['a']),
            objectRow('crm2_task', ['a', 'b', 'c', 'd'], TARGET_PKG),
        ],
    });

    const duplicateFailure = async (extra: Record<string, unknown> = {}) => {
        const { protocol } = duplicateIntoOccupiedNamespace();
        const r = await protocol.duplicatePackage({
            sourcePackageId: PKG, targetPackageId: TARGET_PKG, ...extra,
        });
        return r;
    };

    it('⛔ the duplicate face never prescribes `force` — the door accepts none', async () => {
        const r = await duplicateFailure();

        // The defect, stated as the assertion that would have failed before
        // the fix. Not `not.toContain(PUT_REMEDY)` alone: the substring that
        // must be gone is the MECHANISM NAME, because a caller reading it goes
        // looking for a parameter that does not exist on this door.
        expect(r.failed[0].error).not.toContain('force=true');
        expect(r.failed[0].error).not.toContain(PUT_REMEDY);
    });

    it('prescribes the remedies that DO exist on this face, and names the collision', async () => {
        const r = await duplicateFailure();
        const error: string = r.failed[0].error;

        // Both real remedies, in the caller's own vocabulary — `targetNamespace`
        // is a parameter this door genuinely accepts.
        expect(error).toContain('target namespace');
        expect(error).toContain('reconcile');
        // …and WHICH item collides, which is the copy's re-namespaced name
        // (`crm_task` → `crm2_task`), not the source row's.
        expect(error).toContain('crm2_task');
    });

    it('[#10886 non-effect] the per-field findings prose is still there, untrimmed', async () => {
        const r = await duplicateFailure();

        // ⛔ This card repaired the remedy clause ONLY. Commit 809e61221's verdict — the
        // findings prose stays, because `failed[].error` is its sole carrier on
        // this face — is untouched, and this is the assertion that says so.
        expect(r.failed[0].error).toContain(FINDING_PROSE);
        expect(r.failed[0].error).toContain('would drop or transform existing data');
    });

    it('the refusal still REFUSES — this is a message repair, not a behaviour one', async () => {
        const r = await duplicateFailure();

        // Clause-② line: no accept/reject behaviour moved. The copy is still
        // rejected, still reported as data on the 200, still counted.
        expect(r.success).toBe(false);
        expect(r.copiedCount).toBe(0);
        expect(r.failedCount).toBe(1);
        expect(r.copied).toEqual([]);
    });

    it('⛔ the face is stated by the SERVER — a caller cannot smuggle one in', async () => {
        // The duplicate route builds `duplicatePackage`'s request field by
        // field and this method hard-codes the face on its internal
        // `saveMetaItem` call, so neither a `force` nor a `writeFace` on the
        // caller's request can reach the gate. Asserted from the OUTSIDE
        // rather than by reading the type, because the type is what a future
        // edit would widen: if adding `force` to this door ever becomes the
        // decision, this test is the one that has to be rewritten deliberately
        // instead of quietly starting to pass.
        const smuggled = await duplicateFailure({ force: true, writeFace: undefined });

        expect(smuggled.failedCount).toBe(1);
        expect(smuggled.failed[0].error).toContain(DUPLICATE_REMEDY_HEAD);
        expect(smuggled.failed[0].error).not.toContain('force=true');
    });

    it('a copied `object_extension` that would drop a field the target\'s extension holds is reported the same way', async () => {
        // An extension of an object outside the package keeps its name in the
        // copy, so the duplicate-AGAIN save meets the target's own extension.
        const extension = (fields: readonly string[], pkg: string): Row => row({
            id: `row_ext_${pkg}`, type: 'object_extension', name: 'acct_account', package_id: pkg,
            metadata: JSON.stringify({ extend: 'acct_account', fields: Object.fromEntries(fields.map((f) => [f, { type: 'text', label: f }])) }),
        });
        const { protocol, rows } = makeKernel({ seed: [extension(['crm_a'], PKG), extension(['crm_a', 'crm2_b'], TARGET_PKG)] });

        const r = await protocol.duplicatePackage({ sourcePackageId: PKG, targetPackageId: TARGET_PKG });

        expect(r).toMatchObject({ success: false, copiedCount: 0, failedCount: 1 });
        expect(r.failed[0]).toMatchObject({ type: 'object_extension', name: 'acct_account' });
        expect(r.failed[0].error).toContain("Field 'crm2_b' removed");
        expect(r.failed[0].error).toContain(DUPLICATE_REMEDY_HEAD);
        expect(r.failed[0].error).not.toContain('force=true');
        expect(JSON.parse(rows.get(`row_ext_${TARGET_PKG}`)!.metadata).fields).toHaveProperty('crm2_b');
    });

    it('the OTHER faces keep the `?force=true` wording — a switch, not a global delete', async () => {
        // Row 1 of the inventory, driven at the producer with no face stated.
        const err = await destructiveRefusal();

        expect(err.code).toBe('DESTRUCTIVE_CHANGE');
        expect(err.status).toBe(409);
        expect(err.message).toContain(PUT_REMEDY);
        expect(err.message).not.toContain(DUPLICATE_REMEDY_HEAD);
    });
});

// ═══════════════════════════════════════════════════════════════════════════
// 5. [#11095] [GUARD] Inventory row 3 — the dispatcher face, which has no
//    `force` to prescribe and must stop prescribing one
// ═══════════════════════════════════════════════════════════════════════════

describe('[#11095] [GUARD] the `meta-dispatch` face prescribes a remedy that door HAS', () => {
    it('declares the ADR-0112 envelope — the refusal itself is unchanged', async () => {
        const err = await destructiveRefusal('meta-dispatch');

        // Minimum assertion set, restated on the new face rather than assumed
        // from row 1: this card moves a SENTENCE, and a card that moved the
        // status or the code by accident would still satisfy a prose-only test.
        expect(err.code).toBe('DESTRUCTIVE_CHANGE');
        expect(err.status).toBe(409);
        expect(err.issues).toEqual(expect.arrayContaining([
            expect.objectContaining({ code: 'field_removed', field: 'b' }),
        ]));
    });

    it('⛔ never prescribes `force` — the dispatcher has no query string to put one on', async () => {
        const err = await destructiveRefusal('meta-dispatch');

        // The defect, stated as the assertion that fails without the fix. The
        // substring that must be gone is the MECHANISM NAME: a caller reading
        // it goes looking for a parameter this transport cannot accept, does
        // exactly what the sentence says, and is refused identically.
        expect(err.message).not.toContain('force=true');
        expect(err.message).not.toContain(PUT_REMEDY);
    });

    it('prescribes what the caller CAN do here, and says why force is absent', async () => {
        const err = await destructiveRefusal('meta-dispatch');

        // Named door + denied mechanism + two real remedies — the same grammar
        // the duplicate face composes, because it is the same kind of answer.
        expect(err.message).toContain(DISPATCH_REMEDY_HEAD);
        expect(err.message).toContain('accepts no `force`');
        expect(err.message).toContain('reconcile');
        // …and WHICH item, so a caller reading a batch of these can tell them
        // apart. `name` is the only fixture value the clause interpolates.
        expect(err.message).toContain('crm_task');
    });

    it('[#10886 non-effect] the per-field findings prose is still there, untrimmed', async () => {
        const err = await destructiveRefusal('meta-dispatch');

        // ⛔ Commit 809e61221's sole-carrier verdict is untouched by this card, exactly as
        // it was untouched by commit 82cb6e849: only the remedy clause is face-aware, and
        // the findings the refusal renders stay whole on every face.
        expect(err.message).toContain(FINDING_PROSE);
        expect(err.message).toContain('would drop or transform existing data');
    });

    it('⛔ the three faces are a SWITCH — repairing one did not move the others', async () => {
        const [plain, envelope, dispatch] = await Promise.all([
            destructiveRefusal(),
            destructiveRefusal('meta-envelope'),
            destructiveRefusal('meta-dispatch'),
        ]);

        // Row 1 and row 2 — both REST `PUT` doors, both reading `?force` since
        // #11095 — keep the sentence that is now true of both of them.
        expect(plain.message).toContain(PUT_REMEDY);
        expect(envelope.message).toContain(PUT_REMEDY);
        // Row 3 does not, and does not borrow the duplicate door's wording
        // either: three faces, three answers, no shared fallback.
        expect(dispatch.message).not.toContain(PUT_REMEDY);
        expect(dispatch.message).not.toContain(DUPLICATE_REMEDY_HEAD);
        expect(envelope.message).not.toContain(DISPATCH_REMEDY_HEAD);
    });

    /**
     * ⭐ The coupling this card had to get right, and the one a future edit is
     * most likely to break.
     *
     * `writeFace` feeds TWO switches — {@link destructiveChangeRemedy} (409,
     * "which remedy exists here") and `specValidationFindings` (422, "does a
     * structured channel reach the consumer"). The dispatcher's answers differ:
     * it has no `force`, but it DOES carry `issues[]` (`errorFromThrown` →
     * `details.issues`), which is why it was `'meta-envelope'` in the first
     * place. So splitting the face for the 409's sake had to leave the 422
     * exactly where it was.
     *
     * The 422's polarity makes that failure SILENT in the dangerous direction:
     * silence renders the full prose, so a `'meta-dispatch'` that fell to the
     * default would re-introduce the duplication commit d806081dd removed on one door only, with
     * every 409 assertion above still green. This case is what says otherwise.
     */
    it('⛔ [COUPLING] the new face changes the 409 clause and NOTHING about the 422', async () => {
        const { protocol } = makeKernel({ seed: [objectRow('crm_task', ['a', 'b', 'c', 'd'])] });
        const invalid = async (writeFace?: string) => {
            try {
                await protocol.saveMetaItem({
                    type: 'view',
                    name: 'task_list',
                    // A view whose `summary` carries a typo'd key — the same
                    // shape `protocol.invalid-metadata-422-face-inventory.test.ts`
                    // drives, so the two files agree about what a 422 looks like.
                    item: {
                        name: 'task_list', object: 'task', type: 'list', label: 'Tasks',
                        columns: [{ field: 'title', summary: { type: 'sum', fieldd: 'amount' } }],
                    },
                    ...(writeFace ? { writeFace } : {}),
                });
            } catch (e: any) { return e; }
            throw new Error('expected saveMetaItem to refuse the invalid body');
        };

        const envelope = await invalid('meta-envelope');
        const dispatch = await invalid('meta-dispatch');

        // Same refusal, same envelope …
        expect(dispatch.code).toBe('INVALID_METADATA');
        expect(dispatch.status).toBe(422);
        // … and byte-for-byte the same headline the door had before it was
        // given a face of its own. Not `toMatch(/\d+ issues?/)`: an equality
        // against the sibling face is what catches a fall-through to the prose
        // branch, which would also match a loose headline pattern.
        expect(dispatch.message).toBe(envelope.message);
        // The trim is still in force here — no finding restated in the sentence.
        for (const i of dispatch.issues) expect(dispatch.message).not.toContain(i.message);
    });
});

// ═══════════════════════════════════════════════════════════════════════════
// 6. [#21841] [GUARD] Inventory row 8 — the external-table import face, which
//    names the door that DOES read `force` for this object
// ═══════════════════════════════════════════════════════════════════════════

describe('[#21841] [GUARD] the `external-import` face prescribes remedies that exist', () => {
    it('declares the ADR-0112 envelope — the refusal itself is unchanged', async () => {
        const err = await destructiveRefusal('external-import');

        // This card moves a SENTENCE. The import route restamps the envelope as
        // `400 EXTERNAL_IMPORT_ERROR`, but what it relays is this refusal, so the
        // producer's own code, status and findings must not move under it.
        expect(err.code).toBe('DESTRUCTIVE_CHANGE');
        expect(err.status).toBe(409);
        expect(err.issues).toEqual(expect.arrayContaining([
            expect.objectContaining({ code: 'field_removed', field: 'b' }),
        ]));
    });

    it('⛔ never tells the caller to re-submit the import with `?force=true`', async () => {
        const err = await destructiveRefusal('external-import');

        // The defect, stated as the assertion that fails without the fix: the
        // import route reads no `force`, so this sentence sent a caller round.
        expect(err.message).not.toContain(PUT_REMEDY);
        expect(err.message).not.toContain('re-submit with ?force=true');
    });

    it('names the door, denies the mechanism, then prescribes the two remedies that exist', async () => {
        const err = await destructiveRefusal('external-import');

        expect(err.message).toContain(IMPORT_REMEDY_HEAD);
        expect(err.message).toContain('accepts no `force`');
        // Remedy one: the import itself, under a name nothing stores yet.
        expect(err.message).toContain('under a new `name`');
        // Remedy two: the metadata door, which reads `?force` for this item.
        expect(err.message).toContain(IMPORT_REMEDY_DOOR);
    });

    it('[#10886 non-effect] the per-field findings prose is still there, untrimmed', async () => {
        const err = await destructiveRefusal('external-import');

        // Row 8 is a sole carrier (the route relays the message alone), so the
        // findings must stay in the sentence on this face above all.
        expect(err.message).toContain(FINDING_PROSE);
        expect(err.message).toContain('would drop or transform existing data');
    });

    it('⛔ the four faces are a SWITCH — the new one moved none of the others', async () => {
        const [plain, envelope, dispatch, imported] = await Promise.all([
            destructiveRefusal(),
            destructiveRefusal('meta-envelope'),
            destructiveRefusal('meta-dispatch'),
            destructiveRefusal('external-import'),
        ]);

        expect(plain.message).toContain(PUT_REMEDY);
        expect(envelope.message).toContain(PUT_REMEDY);
        expect(dispatch.message).toContain(DISPATCH_REMEDY_HEAD);
        for (const other of [plain, envelope, dispatch]) {
            expect(other.message).not.toContain(IMPORT_REMEDY_HEAD);
        }
        expect(imported.message).not.toContain(DISPATCH_REMEDY_HEAD);
        expect(imported.message).not.toContain(DUPLICATE_REMEDY_HEAD);
    });

    /**
     * ⭐ The coupling, from the other side of section 5's.
     *
     * `'meta-dispatch'` had to JOIN the 422's trimming case because its door
     * carries `issues[]`. The import route does not: it answers
     * `sendError(res, 400, 'EXTERNAL_IMPORT_ERROR', message)` and nothing else,
     * so the 422's findings reach that caller through the message alone. The
     * import face must therefore stay OUT of the trimming case and keep the
     * full-prose default. Adding it there would delete the author's findings
     * from that wire with every 409 assertion above still green.
     */
    it('⛔ [COUPLING] the new face changes the 409 clause and NOTHING about the 422', async () => {
        const { protocol } = makeKernel({ seed: [objectRow('crm_task', ['a', 'b', 'c', 'd'])] });
        const invalid = async (writeFace?: string) => {
            try {
                await protocol.saveMetaItem({
                    type: 'view',
                    name: 'task_list',
                    item: {
                        name: 'task_list', object: 'task', type: 'list', label: 'Tasks',
                        columns: [{ field: 'title', summary: { type: 'sum', fieldd: 'amount' } }],
                    },
                    ...(writeFace ? { writeFace } : {}),
                });
            } catch (e: any) { return e; }
            throw new Error('expected saveMetaItem to refuse the invalid body');
        };

        const plain = await invalid();
        const imported = await invalid('external-import');

        expect(imported.code).toBe('INVALID_METADATA');
        expect(imported.status).toBe(422);
        // Byte-for-byte the default clause, which restates the findings (its
        // first three; the fixture has fewer) in the sentence itself.
        expect(imported.message).toBe(plain.message);
        expect(imported.issues.length).toBeGreaterThan(0);
        for (const i of imported.issues.slice(0, 3)) expect(imported.message).toContain(i.message);
    });
});
