// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#17501] `GET /meta/types` must not serve an empty JSON Schema for a type
 * that accepts 48 keys.
 *
 * ## What was wrong
 *
 * `ActionSchema` is `lazySchema(() => actionObject().refine(...))`, a `ZodPipe`,
 * and the OUTPUT derivation of a pipe carries no properties. The protocol
 * derived what it serves with `z.toJSONSchema(schema, { unrepresentable: 'any' })`
 * — zod's default `io: 'output'` — so `action` was advertised as the husk
 * `{"$schema": "https://json-schema.org/draft/2020-12/schema"}`. The
 * hand-crafted fallback declared for exactly this case never fired: conversion
 * did not throw, it SUCCEEDED, and a truthy husk short-circuits `??`.
 *
 * ## Why this suite pins a COUNT and not just `action`
 *
 * The obvious repair is to derive everything with `io: 'input'`. It was
 * measured across the whole served surface and refused: 24 of the 26 types
 * carrying a Zod schema answer differently under `input`, and the direction is
 * a WEAKENING of a published contract (`required` entries 1132 to 867,
 * `additionalProperties: false` 663 to 637). So the fix gates the authoring
 * derivation behind a degeneracy check, and the load-bearing assertion is the
 * BLAST RADIUS: exactly one served type may differ from the pre-fix
 * derivation. A suite that only pinned `action`'s key count would stay green
 * through a later widening to `io: 'input'` for everything — which is the
 * change this card exists to refuse. This one goes red on it.
 *
 * ⚠️ The pre-fix baseline is recomputed here from the raw output derivation
 * rather than checked in, so the assertion keeps meaning as schemas evolve: it
 * always asks "how many types does the degeneracy retry move, TODAY".
 *
 * ## The positive control matters as much as the pin
 *
 * The card that filed this reported thirteen types as "identical under both io
 * settings". Those numbers are correct and reproduce exactly — they are
 * top-level PROPERTY COUNTS. What they cannot see is `required` and
 * `additionalProperties`, which is where the payload difference actually lives,
 * and reading payload identity out of them is what produced the wrong first
 * ruling. The counts are pinned below as a control proving this suite's
 * instrument agrees with the card wherever the card actually measured, and the
 * canonicalising comparison is what tells content apart from key ordering.
 *
 * ## [#17502] Why the baseline is now STRIPPED before it is compared
 *
 * There are two declared reasons a served payload may differ from the raw
 * derivation, and this suite owns exactly one of them. #17502 made
 * `toJsonSchemaSafe` drop every property whose subschema admits no instance —
 * a `retiredKey()` tombstone — so 15 of the served types legitimately differ
 * from their raw derivation for a reason that has nothing to do with the
 * degeneracy retry. Comparing against the raw document would make this pin red
 * for that reason and blind to its own: a later blanket widening to
 * `io: 'input'` would arrive inside an already-red assertion nobody could read.
 *
 * So the baseline has the SAME strip applied — through the emitter's own
 * `stripUnauthorableProperties`, never a second spelling — and what remains on
 * the two sides of the comparison is exactly the retry's blast radius. The
 * assertion is unchanged in strength: widen the retry to every type and 24
 * types move, not one.
 *
 * The property-count controls keep the CARD's original numbers as their
 * authority and add back what the strip removed, so the constant still fails
 * when a live property appears or disappears, and the subtraction is derived
 * rather than a second hand-maintained table.
 *
 * ## [#19295] Why the baseline now also carries the erased-authoring mark
 *
 * A THIRD declared reason joined the two above, and it gets the treatment
 * #17502 established rather than a new one. `markErasedAuthoringInput`
 * annotates the husk arm of a member whose authoring type the output
 * derivation erased — a `ZodPipe`'s string arm — with a vendor keyword. Nine
 * served types carry such a member, so a baseline derived without the hook
 * would differ from the served payload for a reason this suite does not own,
 * and the blanket-`io: 'input'` widening it exists to refuse would once again
 * arrive inside an already-red assertion.
 *
 * So the baseline is derived with the SAME `override` the server passes —
 * the emitter's own function, never a second spelling — and what is left on
 * the two sides is again exactly the degeneracy retry's blast radius.
 *
 * ⚠️ The assertion's strength is unchanged, and that is checkable rather than
 * asserted: the mark is emitted only where the OUTPUT derivation erased an
 * input type, so under a blanket `io: 'input'` no arm is a husk, nothing is
 * marked on either side, and the 24 types that answer differently move on
 * `required` / `additionalProperties` exactly as before. The widening still
 * reds this file.
 *
 * Harness: the real `getMetaTypes()` on one protocol instance over a stub
 * engine, so the assertions are about what the endpoint SERVES. A pin taken on
 * a derivation chosen for convenience would not cover the served path at all —
 * that is precisely the gap #17500's `io: 'input'` pin deliberately left open.
 */
// `@objectstack/lint` is reached through the save door's author-time gate, a
// dynamic `import()` (`metadata-diagnostics.ts`). Paid here, at collection, so no
// case's `testTimeout` window pays that first load
// (`scripts/check-test-source-alias.mjs`, "The source reach").
import '@objectstack/lint';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
// [#5619] The producer's OWN write-verb dispatch decisions, so the fake engine
// below cannot accept a call ObjectQL itself refuses.
import { assertEngineDeleteDispatch, assertEngineUpdateDispatch, assertEngineFindOnePredicate, type EngineFindOneQueryInput } from '@objectstack/metadata-core';
import { DEFAULT_METADATA_TYPE_REGISTRY, getMetadataTypeSchema } from '@objectstack/spec/kernel';
import { METADATA_FORM_REGISTRY } from '@objectstack/spec/system';
import { ObjectStackProtocolImplementation } from './protocol.js';
// [#17502] The emitter's OWN strip and its predicate — the baseline below is
// stripped with the same code the server runs, so this pin can never drift
// into measuring a second, hand-written idea of "admits nothing".
import { acceptsNothing, isPlatformStampedKey, stripUnauthorableProperties } from './unauthorable-nodes.js';
// [#19295] The emitter's OWN erased-authoring hook, for the same reason: the
// baseline is derived with the code the server derives with, so the only
// difference left to find is the degeneracy retry's.
import { markErasedAuthoringInput } from './erased-authoring-mark.js';

/**
 * The whole served surface: every declared metadata type plus every
 * form-bearing one. Passed through the stub registry so `getMetaTypes()` lists
 * them all — the blast-radius count is only meaningful over the full set.
 */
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

/** The served derivation as it behaved BEFORE the fix: zod's default `io: 'output'`. */
function preFixDerivation(type: string): Record<string, unknown> | undefined {
    const schema = getMetadataTypeSchema(type);
    if (!schema) return undefined;
    try {
        return z.toJSONSchema(schema as z.ZodTypeAny, {
            unrepresentable: 'any',
            // [#19295] The emitter's own hook — see the header section on why
            // the baseline carries it.
            override: markErasedAuthoringInput,
        }) as Record<string, unknown>;
    } catch {
        return undefined;
    }
}

/**
 * [#17502] The pre-fix derivation with this card's strip applied — the baseline
 * the blast-radius pin compares against, so the only difference left to find is
 * the degeneracy retry's.
 */
function preFixServedBaseline(type: string): Record<string, unknown> | undefined {
    return stripUnauthorableProperties(preFixDerivation(type));
}

/**
 * [#17502] How many TOP-LEVEL properties the strip removes from this type's
 * served document. [#35879] That is the ones no instance satisfies AND the
 * ADR-0010 keys the platform stamps: both are declared on the type and
 * withheld from the served offer, so both are added back to reach the declared
 * total each count below pins.
 *
 * Counted on whichever derivation the server can actually use: `action` has no
 * properties at all on the default arm, so its three tombstones are visible
 * only on the `io: 'input'` retry that #17501 gave it.
 */
function retiredTopLevelCount(type: string): number {
    const schema = getMetadataTypeSchema(type);
    if (!schema) return 0;
    for (const io of ['output', 'input'] as const) {
        let json: Record<string, unknown>;
        try {
            json = z.toJSONSchema(schema as z.ZodTypeAny, { unrepresentable: 'any', io }) as Record<string, unknown>;
        } catch {
            continue;
        }
        const properties = json.properties as Record<string, unknown> | undefined;
        if (properties && Object.keys(properties).length > 0) {
            return Object.entries(properties).filter(([key, node]) => acceptsNothing(node) || isPlatformStampedKey(key)).length;
        }
    }
    return 0;
}

/**
 * Recursive key sort. Two documents that differ only in key ORDER canonicalise
 * to the same string; anything still different after this is real content.
 */
function canonicalise(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(canonicalise);
    if (value && typeof value === 'object') {
        const out: Record<string, unknown> = {};
        for (const k of Object.keys(value as Record<string, unknown>).sort()) {
            out[k] = canonicalise((value as Record<string, unknown>)[k]);
        }
        return out;
    }
    return value;
}
const canon = (v: unknown) => JSON.stringify(canonicalise(v));

async function servedSchemas(): Promise<Map<string, Record<string, unknown> | undefined>> {
    const listing = await makeProtocol().getMetaTypes();
    const map = new Map<string, Record<string, unknown> | undefined>();
    for (const entry of listing.entries as Array<{ type: string; schema?: Record<string, unknown> }>) {
        map.set(entry.type, entry.schema);
    }
    return map;
}

describe('#17501 — /meta/types serves a real schema for `action`, and moves nothing else', () => {
    it('serves `action` with a populated schema, not the empty husk', async () => {
        const served = (await servedSchemas()).get('action');

        expect(served, '`action` must be served with a schema').toBeDefined();
        // The exact document the endpoint used to serve, pinned as the thing
        // that must never come back.
        expect(canon(served)).not.toBe(canon({ $schema: 'https://json-schema.org/draft/2020-12/schema' }));
        expect(served!.type).toBe('object');

        const properties = served!.properties as Record<string, unknown>;
        expect(properties, '`action` must name its properties').toBeDefined();
        // [#17502] 49 is the key set `action` DECLARES — 46 accepted plus the
        // three that admit no instance and are therefore refused — and that
        // declared total stays the pinned authority. The served document no
        // longer carries those three, so they are added back rather than the
        // constant being lowered — a live key going missing is still red.
        // [#21095] 48 → 49: `outcomeMessages` joined the accepted set, and it
        // is named in the sample below so the served schema is held to
        // carrying it, not merely to having one more key than before.
        // [#21795] 49 → 50: `requiresMembershipReach` joined the accepted set.
        // [#25767] 50 → 47: the three keys that admitted no instance were ≤16.x
        // retirements, and a retirement kit lives one protocol major past the
        // major it retired in — at 18 they left the declared set with their
        // tombstones. The declared total shrinks by exactly those three; the
        // live sample below still holds every live key.
        // [#26619] 47 → 48: `disabledReason` (why a greyed action is
        // unavailable) joined the accepted set, and the sample names it.
        // [#27946] 48 → 49: `pressed` (the reader's pressed-state predicate)
        // joined the accepted set, and the sample names it.
        // [#27944] 49 → 50: `submitText` (the param dialog's submit button
        // label) joined the accepted set, and the sample names it.
        // [#28404] 50 → 51: `overrides` (the ADR-0146 D2 override declaration
        // a `<base>.custom` item carries) joined the accepted set, and the
        // sample names it.
        // [#28519] 51 → 52: `cancelText` (the dismiss button label of the
        // action's confirm or param dialog) joined the accepted set, and the
        // sample names it.
        // [#31840] 52 → 53: `preflight` (the same-origin read the param dialog
        // shows before submit) joined the accepted set, and the sample names it.
        // [#34273] 53 → 54: `refusals` (the action body's declared refusal
        // catalogue) joined the accepted set, and the sample names it.
        // [#34374, action half] 54 → 55: `texts` (the sentences the action's
        // body writes into records, in the organization's language) joined
        // the accepted set, and the sample names it.
        // [#39182] 55 → 56: `notices` (the notices the action's confirm or
        // param dialog draws, each while its condition holds) joined the
        // accepted set, and the sample names it.
        // [#47065] 61 → 62: `handlerReads`, the hidden fields a handler was checked for.
        // [#45611] 60 → 61: `memoryMb`, the memory limit of a `handler` function.
        // [#13718] 57 → 60: `handler`, `capabilities` and `timeoutMs`, the function
        // form of the script, authored in source only.
        // [#40960] 56 → 57: `outcomeSeverity` (the toast tone per handler
        // outcome, beside `outcomeMessages`) joined the accepted set, and the
        // sample names it.
        expect(Object.keys(properties).length + retiredTopLevelCount('action')).toBe(62);
        // A sample an author would actually address, and the one #17500's
        // repeater titles need a node to sit on.
        for (const key of ['name', 'label', 'objectName', 'type', 'params', 'locations', 'outcomeMessages', 'requiresMembershipReach', 'disabledReason', 'pressed', 'submitText', 'cancelText', 'overrides', 'preflight', 'refusals', 'texts', 'notices', 'outcomeSeverity']) {
            expect(Object.keys(properties)).toContain(key);
        }
    });

    it('moves the served payload of EXACTLY one type — the blast-radius pin', async () => {
        const served = await servedSchemas();

        const moved: string[] = [];
        for (const type of SERVED_TYPES) {
            if (!getMetadataTypeSchema(type)) continue; // absence is not degeneracy — see below
            const before = preFixServedBaseline(type);
            const after = served.get(type);
            if (canon(before) !== canon(after)) moved.push(type);
        }

        // ⛔ If this ever reads more than one, the degeneracy gate has been
        // widened into a blanket `io: 'input'` — which weakens the published
        // contract for every other type and is a `packages/spec` decision, not
        // a change this file may make.
        expect(moved).toEqual(['action']);
    });

    it('leaves every other type byte-identical, ordering excluded as a cause', async () => {
        const served = await servedSchemas();

        for (const type of SERVED_TYPES) {
            if (type === 'action' || !getMetadataTypeSchema(type)) continue;
            const before = preFixServedBaseline(type);
            const after = served.get(type);
            // Raw equality first: these must not move at all.
            expect(JSON.stringify(after), `${type} served payload moved`).toBe(JSON.stringify(before));
            // And canonicalised, so a future reordering cannot be mistaken for
            // a content change by the assertion above.
            expect(canon(after)).toBe(canon(before));
        }
    });

    it('absence is not degeneracy: a type with no zod schema still serves no schema', async () => {
        // `external_catalog` is declared in the registry but resolves no zod
        // schema. Advertising nothing is honest; advertising an empty object is
        // the lie this card closes. The retry must not invent a document here.
        expect(getMetadataTypeSchema('external_catalog')).toBeFalsy();
        expect((await servedSchemas()).get('external_catalog')).toBeUndefined();
    });

    /**
     * Positive control. These are the card's own thirteen counts, reproduced
     * against the SERVED document. They prove two things at once: this suite
     * measures the same thing the card measured, and none of the thirteen was
     * disturbed by the fix. `field` moved 74 → 75 when it gained `picklist`
     * (the shared-option-list reference), a declared key, not a derivation change;
     * `object` moved 43 → 44 the same way when it gained `imageField` (the
     * record's picture, beside `nameField`). `page` moved 24 → 25 the same way
     * when it gained `print` (#22158, the print-page declaration), and
     * 25 → 26 when it gained `record` (#24265, the row an app page binds as
     * `record`). `object`
     * moved 44 → 45 the same way when it gained `attachedOnRead` (#22386, the
     * blocks a service attaches per caller on read), 45 → 46 when it gained
     * `defaultRowScope` (#24338, the object's default row scope), and 46 → 47
     * when it gained `membershipKeys` (#25234, the roster object's declarative
     * membership keys), and 47 → 48 when it gained `sharing` (#25760, the
     * per-object sharing opt-ins of the ADR-0055 §3 amendment). `field` moved 75 → 77 the
     * same way when it gained `dueLike` and `settledWhen` (#22227, a date's
     * deadline and when it is settled), 77 → 78 when it gained
     * `conditionalFormatting` (#22228, a field's cell formatting rules), and
     * 78 → 79 when it gained `mailAssociation` (#22870, the inbound-mail
     * correspondent flag on an email field), and 79 → 80 when it gained
     * `referenceDeletedWhen` (#23735, a polymorphic pointer's platform-deleted
     * predicate).
     * `dashboard` moved 21 → 22 the same way when it gained
     * `requiredPermissions` (#22611, the audience gate). `position` moved
     * 12 → 13 the same way when it gained `permissionSets` (ADR-0131 D3/D4,
     * the sets a position distributes). `flow` moved 23 → 24 the same way
     * when it gained `requiredPermissions` (who may start the flow, checked at
     * every start door). `report` moved 21 → 23 the same way when it gained
     * `dateRange` and `exportOptions` (#26548, the report's period and the
     * download of its table).
     */
    // [#25767] The ≤16.x tombstones aged out of the declared sets at 18 (a kit
    // lives one major past the major it retired in), so each count below moved
    // DOWN by exactly the top-level tombstones that left its shape: `agent`
    // 26 → 24 (`tools`, `knowledge`), `app` 30 → 22 (`version`, `homePageId`,
    // `objects`, `apis`, `sharing`, `embed`, `mobileNavigation`, `aria`),
    // `dashboard` 22 → 20 (`aria`, `performance`), `field` 80 → 79
    // (`conditionalRequired`), `flow` 24 → 22 (`template`, `active`), `skill`
    // 17 → 16 (`triggerPhrases`). The live sets are unchanged.
    // [#26170] `hook` 22 → 23: the declared refusal catalogue, `refusals`.
    // [#27069] `object` 48 → 49: `relatedLists`, the business order of the
    // record page's related lists.
    // [#27973] `field` 79 → 80: `percentDisplay`, a percent field's read-only
    // face (the progress bar or the plain percentage).
    // [#27945] `field` 80 → 81: `lookupAutofill`, the fields a pick in a
    // lookup fills.
    // [#29171] `field` 81 → 82: `referenceNameVisible`, a lookup's declared
    // name exposure.
    // [#30880] `field` 82 → 83: `renamedFrom`, the earlier key(s) a package
    // upgrade carries a field's column from (cloud#3652 ruling D3).
    // [#28022] `app` 22 → 23: `landing`, the per-audience landing list.
    // [#28404] `app` 23 → 24, `dashboard` 20 → 21, `dataset` 16 → 17, `flow`
    // 22 → 23, `page` 26 → 27, `report` 23 → 24: `overrides`, the ADR-0146 D2
    // override declaration, on each overridable type. The excluded types
    // (`agent`, `field`, `hook`, `object`, `position`, `skill`, `tool`) do not
    // gain it, and their counts stay.
    // [#28979] `page` 27 → 28: `apps`, the app scope of a record page.
    // [#32955] `object` 49 → 50: `schemaReadDelegate`, the service an object's
    // owner names to serve its definition to callers its own door admits.
    // [#32983] `position` 13 → 14: `renamedFrom`, the earlier names whose
    // holders the security plugin moves to the renamed position at boot.
    // [#34167] `skill` 16 → 17: `mcpPrompt`, the owner's opt-out of MCP
    // prompt projection for a skill written for the in-product agents only.
    // [#45611] `hook` 25 → 26: `memoryMb`, the memory limit of a `handler` function.
    // [#46004] `hook` 26 → 27: `batch`, a hook that takes every record of one insert.
    // [#13718] `hook` 24 → 25: `capabilities`, what a `handler` function may use.
    // [#34374] `hook` 23 → 24: the declared texts, `texts`, a hook's
    // sentences written into records in the organization's language.
    // [#34655] `flow` 23 → 24: `defaultActive`, the default of the
    // packaged-flow switch (a package ships the flow switched off).
    // [#35489] `field` 83 → 84: `unitConfig`, the unit a quantity is in or
    // that a text field holds a unit code (ADR-0158 U4, Open item 8).
    // [#35985] `object` 50 → 51: `color`, the palette name the console draws
    // the object's icon tile in.
    // [#36425] `field` 84 → 85: `showOnCreate`, whether a field is asked for
    // when a record is created.
    // [#36290] `field` 85 → 86: `fieldHistory`, the field's own switch for
    // old → new values on the record activity timeline (false turns them off).
    // [#36366] `object` 51 → 52: `actionLayout`, the order of the object's
    // actions and which are buttons, per action scope (list, record).
    // [#35315] `field` 86 → 87: `transferBehavior`, whether Change Owner on the
    // referenced record can cascade along the reference.
    // [#36806] `field` 87 → 89: `uiReadonly` and `uiReadonlyWhen`, the hand
    // lock (no person edits the field at the console; writes keep it).
    // [#37141] `skill` 17 → 18: `context`, the context pack a skill works
    // from (ADR-0160 D8), which gives its MCP prompt a record argument.
    // [#47762] `skill` 19 → 20: `optionalTools`, the bound tools a skill can do
    // without, which a connection may lack and still be offered its MCP prompt.
    // [#37402] `object` 52 → 53: `uiReadonlyWhen`, the whole-record hand lock
    // (no person edits a field of the record at the console; writes keep it).
    // [ADR-0162 D1] `object` 53 → 54: `closedStates`, the states in which a
    // record and its master-detail lines are closed to change.
    // [#37792] `object` 54 → 55: `pinOverview`, the record page layout switch
    // (ADR-0085's Note of 2026-11-27).
    // [#37802] `object` 55 → 56: `fieldTabs`, the record page's field tabs
    // (the same Note).
    // [ADR-0109 amendment A4, A8] `tool` 14 → 15: `binding`, the action or
    // flow a tool record runs, required on every authored record.
    // [ADR-0109 amendment, "Policy fields"] `tool` 15 → 17: `effect` (required
    // on a flow binding) and the record's own `requiresConfirmation`.
    // [cloud#5023 slice 1] `agent` 24 → 26: `description` (what the agent
    // does, for the administrators who choose it) and `writeBack` (the text
    // field a run's answer is written into).
    // [ADR-0165 D1] `agent` 26 → 27: `trigger`, the save that starts a run in
    // the background.
    // [cloud#5791] `agent` 27 → 28: `webSearch`, the switch for the model
    // provider's own web search on a customer agent's run.
    // [#40791] `field` 89 → 90: `suggestFrom`, the sibling field a field's
    // suggested value is drawn from.
    // [#46446] `report` 25 → 26: `userFilters`, the filters a report gives its reader.
    // [#46774] `report` 26 → 27: `hideSubtotals`, a summary without a subtotal for each level.
    // [#44467] `report` 24 → 25: `hideZeroRows`, the switch that leaves out the
    // rows whose every number is 0.
    // [#44081] `object` 56 → 57: `owningCompany`, the lookups a new
    // record takes its company from (ADR-0117).
    // [#48461] `field` 92 → 93: `clone`, whether a copy of a record takes the value.
    // [#45528] `field` 91 → 92: `nullLabel`, the word shown where a number's
    // value is empty.
    const CARD_PROPERTY_COUNTS: Record<string, number> = {
        agent: 28, app: 24, dashboard: 21, dataset: 17, field: 93, flow: 24,
        hook: 27, object: 57, page: 28, position: 14, report: 27, skill: 20, tool: 17,
    };

    it.each(Object.entries(CARD_PROPERTY_COUNTS))(
        'control: `%s` still serves %i top-level properties',
        async (type, count) => {
            const served = (await servedSchemas()).get(type as string);
            expect(served, `${type} must be served`).toBeDefined();
            // [#17502] The card's count is the authority; what the strip
            // removed is added back, derived, so this stays a control over
            // LIVE properties rather than a number quietly rewritten.
            expect(
                Object.keys(served!.properties as Record<string, unknown>).length
                + retiredTopLevelCount(type as string),
            ).toBe(count);
        },
    );

    // [ADR-0159 D7] Three arms since @objectstack/spec 19: the form arm left
    // the union with the `form` metadata type.
    it('control: `view` still answers a three-arm union', async () => {
        const served = (await servedSchemas()).get('view');
        expect(Array.isArray(served!.anyOf)).toBe(true);
        expect((served!.anyOf as unknown[]).length).toBe(3);
    });
});
