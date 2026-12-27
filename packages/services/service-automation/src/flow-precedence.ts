// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#11997] ADR-0005 overlay precedence for the automation boot flow pull.
//
// THE DEFECT THIS EXISTS FOR
//
// The SchemaRegistry keys metadata `<packageId>:<name>` and deliberately
// coexists a packaged item and a same-named runtime overlay (ADR-0048 §3.4).
// `listItems('flow')` returns BOTH, with no dedup and no precedence. The
// automation engine, however, keys flows by BARE name — so the boot pull used
// to register both under one key and whichever came last in Map iteration
// order won. The armed flow was decided by registry insertion order, i.e. boot
// load order, and nothing else. Measured before the fix: registering the
// package first arms the RUNTIME body; registering the runtime row first arms
// the PACKAGED body. Same inputs, different automation, no diagnostic.
//
// WHY THE PACKAGE WINS A NAME IT SHIPS (this is not a choice made here)
//
// [#20913] For a FLOW the direction is ADR-0126's, not ADR-0005's. ADR-0126
// §3 assigns `flow` to Regime C, and §2 states what that regime is: the
// packaged base is LOCKED, customization is the enable/disable switch or an
// ordinary sibling authored under a new name, and "⛔ Never silent override,
// never an overlay read path". ADR-0131 D6 says the same of every managed
// package: its definitions are sealed. The overlay regime (ADR-0005, and
// ADR-0048 §1.5's "sanctioned override path" that routes to it) is admitted
// for exactly five presentation types, and `flow` is not one of them.
//
// So within a name the loader's set holds, the loader's entry is armed and a
// stored row of that name is SHADOWED: it is reported in the receipt, as the
// tenant-authored row it is, and it never dispatches. That is the only place
// the rank below decides anything — a contender is `package` only inside a
// held name (see the next section), so outside one every contender is
// `runtime` and arrival order decides, exactly as before.
//
// History, because the direction moved. #11997 wrote this module when the
// ADR-0005 direction ("runtime overlay wins") still read as governing flows,
// and it was measured then as Map order deciding the armed body. The boot
// hydration grafted the package's provenance onto a stored row of a shipped
// name, so both contenders ranked `package` and arrival order happened to arm
// the loader's body — while the receipt could not tell the two apart and the
// `kernel:ready` sync re-armed the stored body from the protocol's view. The
// graft no longer reaches a stored flow row, so the rank has to say what
// ADR-0126 §2 says, and it does.
//
// [ADR-0150 D4, #31696] TWO PACKAGES' FLOWS OF ONE NAME ARE TWO SLOTS.
//
// The engine holds flows by `(package, name)` now (./flow-slots.ts). Where the
// loader's sets of two or more packages each hold the name — asked per
// package, `packagedFlowOwner(name, packageId)` — every package gets its own
// winner, ranked within its slot as one owner's name is ranked here, and the
// winner names its slot (`holder`). A stored row of the name that no package
// holds overlays neither (seat ruling Q4). Where the reader answers for one
// package only (one holder, or a reader that reads only the name), the
// one-owner precedence below is unchanged, and so is its refusal line:
// ADR-0150 D3 answers a bare name the package-scoped resolver cannot answer
// for a caller with no package with a refusal, so the warning below asks that
// same resolver (`refusalOf`) and, when it refuses, says no definition is
// armed.
//
// [#34402 ruling A 7666203447, #41306] A PACKAGE'S OWN STORED FLOW IS A SLOT TOO.
//
// A stored row of package hr, which ships no flow of the name, beside crm's
// shipped flow of it is hr's own item (the one verdict the reads and the
// registry hydration ask, handed in as `ownItemOf`). hr then holds the name
// beside crm, so each gets its own slot and both are armed; hr's is armed as
// the environment-authored row it is (`runtime`). [#42773] Two packages' own
// stored flows of a name no package ships are two such slots. Before, the one-owner
// precedence below met a name the resolver refuses and armed neither. A row
// the verdict declines (a co-owner of crm's namespace, a dependent, a
// package with no namespace, one declaring `overrides`) never reaches this
// decision [#41341]: the registry hydration does not register it, so it is
// no second holder of the name and crm's flow is armed alone.

// [#20864, ADR-0126 §2 / §7.3] WHICH CONTENDER IS PACKAGED IS THE LOADER'S SET.
//
// For a flow, "packaged" means exactly "loaded by the loader from a managed
// package", and the engine's classification — the §7.3 guards, the toggle
// door, and this precedence — reads that one server-held fact, never the
// stamps a flow body carries. The caller hands the reader in (the boot pull
// passes the engine's own `packagedFlowOwner`, so precedence and every other
// reader ask one source); with none, NO contender is packaged, which is the
// engine's fail-closed answer too. The body's stamps stay on the contender
// for display only.
//
// [#28412, ADR-0146 D9 item 1] THE DECLARED OVERRIDE IS THE PACKAGED FLOW.
//
// ADR-0146 D2 gives a base package's customer one place to change a base
// item: an item of the base's paired `<base>.custom` package that bears the
// base item's name and declares `overrides: { package: <base>, basedOn }`
// (ruling A on #28390: only the pair declares). D9 item 1 applies that to a
// flow: the declared override is armed OVER the loader's body for the name,
// so a customer's change to HotCRM's flow is HotCRM's flow — one body runs
// per record change, the same ledger switch, and deleting it restores the
// original. So the rank gains one case above `package`, and only one row can
// hold it: a contender is `override` exactly when the loader's set holds its
// name and the one served-override predicate (`isServedOverrideRowOf`,
// `@objectstack/metadata-protocol`) admits it for the set's owner, judged on
// the row's STORED binding — the `package_id` column the protocol read,
// carried on the body by the protocol's hydration (`storedRowBindingOf`) —
// ⛔ never on the body's `_packageId`. A dependent package's declaration, a
// package-less row whose body names the pair, and an undeclared pair row are
// `runtime` as before: shadowed and warned, with a remedy that names the
// declaration or a new name.

// [commit fa5d137ab] From `@objectstack/metadata-core`, which this package DECLARES —
// not from `@objectstack/objectql`, which it does not. The predicate is the
// same one (it was sunk into metadata-core and objectql re-exports it), but the
// import used to be an undeclared workspace dependency, and because the shared
// tsup config externalises only `dependencies`/`peerDependencies` the bundler
// answered it by inlining objectql's implementation into this package's dist.
// `pnpm check:undeclared-dep-imports` is the gate over that class.
import { isCodeArtifactBody, pairOf, type InstalledManifestLookup } from '@objectstack/metadata-core';
// [#28412, ADR-0146 D9 item 1] The one served-override predicate (N-10) and
// the stored row's own binding the protocol's hydration records — never a
// second spelling of "is this the declared override", and never the body's
// `_packageId`.
import { isServedOverrideRowOf, storedRowBindingOf } from '@objectstack/metadata-protocol';
import type { FlowContender, FlowShadowingRecord, PackagedFlowSource } from './engine.js';

/**
 * [ADR-0150 D3] The refusal message the engine's flow-name resolver gives a
 * bare flow name for a caller with no package, or `undefined` when it serves
 * the name. The automation plugin builds it from `flowNameResolver`, the reader
 * `AutomationEngine.setFlowNameResolver` is given, so precedence asks exactly
 * what `registerFlow` asks.
 */
export type FlowNameRefusalReader = (name: string) => string | undefined;

/**
 * [#34402 ruling A 7666203447, #41306] The package whose OWN item a flow
 * contender of `name` is — a stored row of a package that ships no flow of
 * the name, beside another package's shipped flow of it — or `undefined` for
 * every other contender. The automation plugin builds it from the one
 * own-item verdict the reads and the registry hydration ask
 * (`isOwnPackageItem`, `@objectstack/metadata-protocol`), so a row the reads
 * serve as hr's own item is armed as hr's, and a row they decline is not.
 */
export type FlowOwnItemReader = (name: string, item: unknown) => string | undefined;

/** One flow name's resolved winner, plus the receipt when it displaced others. */
export interface FlowPrecedenceWinner {
    name: string;
    /** The body to register — the winner under ADR-0005 precedence. */
    definition: unknown;
    /**
     * [ADR-0150 D3, epic #31527 child E5] Where that body comes from, for
     * EVERY name — one contender included — so the engine records the arm
     * (`registerFlow`'s `armedFrom`) and `armedFlowPackage` answers the
     * package only for the loader's own body.
     */
    contender: FlowContender;
    /** Present only when this name had more than one contender. */
    shadowing?: FlowShadowingRecord;
    /**
     * [ADR-0150 D4, #31696] Present when two or more packages' loader sets
     * hold the name: the package whose slot this winner is armed in (its own
     * flow, or its declared override). Every such package gets a winner. The
     * engine reads it as the arm's `holder`.
     */
    holder?: string;
}

/**
 * [ADR-0150 D4, #31696] The packages whose loader set holds a flow `name` of
 * their own, among the code bodies of `members` — asked per package
 * (`packagedFlowOwner(name, packageId)`), in lexicographic order. Fewer than
 * two is the one-owner precedence below, unchanged; two or more arm one
 * winner per package ({@link resolveSlotPrecedence}).
 */
function slotOwners(
    members: ReadonlyArray<{ definition: unknown }>,
    name: string,
    packagedFlowOwner: PackagedFlowSource | undefined,
    ownItems: ReadonlyMap<unknown, string>,
): string[] {
    if (!packagedFlowOwner) return [];
    const candidates = new Set<string>();
    for (const { definition } of members) {
        // [#41306] An own item's body is no loader's body, whatever it is stamped.
        if (ownItems.has(definition)) continue;
        const packageId = (definition as { _packageId?: unknown } | null | undefined)?._packageId;
        if (typeof packageId === 'string' && packageId !== '' && isCodeArtifactBody(definition)) candidates.add(packageId);
    }
    const ownHolders = new Set(ownItems.values());
    if (candidates.size + ownHolders.size < 2) return [];
    const loaderOwners = [...candidates].filter((packageId) => packagedFlowOwner(name, packageId) === packageId);
    // [#34402 ruling A, #41306] A package's own stored item beside a package
    // that ships the name is a holder of its own: one slot each. [#42773] So
    // are two packages' own stored items with no shipper armed beside them.
    // A lone one keeps the one-owner precedence, as before.
    if (ownHolders.size === 0 || (loaderOwners.length === 0 && ownHolders.size < 2)) return loaderOwners.sort();
    return [...new Set([...loaderOwners, ...ownHolders])].sort();
}

/**
 * [#34402 ruling A, #41306] The contenders of `name` that are a package's own
 * stored item ({@link FlowOwnItemReader}), by body, with that package. Asked
 * only where the name has two or more contenders: a lone contender is armed
 * as before.
 */
function ownItemsOf(
    members: ReadonlyArray<{ definition: unknown }>,
    name: string,
    ownItemOf: FlowOwnItemReader | undefined,
): Map<unknown, string> {
    const ownItems = new Map<unknown, string>();
    if (!ownItemOf || members.length < 2) return ownItems;
    for (const { definition } of members) {
        const packageId = ownItemOf(name, definition);
        if (typeof packageId === 'string' && packageId !== '') ownItems.set(definition, packageId);
    }
    return ownItems;
}

/**
 * [ADR-0150 D4, #31696] Precedence for a name two or more packages hold: one
 * slot per package, each ranked as the one-owner precedence ranks a name
 * (the declared override over the package's own body, ADR-0146 D9 item 1),
 * and every slot armed. A contender no package holds — an environment row of
 * the name — customizes one holder, and with two there is no one to
 * customize: it overlays neither and is never armed, with one warning naming
 * the holders and the row (seat ruling Q4 on #31696). ⛔ Never a pick.
 */
function resolveSlotPrecedence(
    name: string,
    members: ReadonlyArray<{ definition: unknown; index: number }>,
    owners: readonly string[],
    logger: { warn(message: string, meta?: unknown): void } | undefined,
    installed: InstalledManifestLookup,
    ownItems: ReadonlyMap<unknown, string>,
): FlowPrecedenceWinner[] {
    const slots = new Map<string, Array<{ definition: unknown; index: number; contender: FlowContender }>>();
    const overlays: FlowContender[] = [];
    for (const member of members) {
        // [#34402 ruling A, #41306] A package's own stored item is armed in
        // its own package's slot, as the environment-authored row it is
        // (`runtime`: no loader's body, no activation-ledger switch).
        const ownPackage = ownItems.get(member.definition);
        if (ownPackage !== undefined && owners.includes(ownPackage)) {
            const slot = slots.get(ownPackage) ?? [];
            slot.push({ ...member, contender: { source: 'runtime', packageId: ownPackage } });
            slots.set(ownPackage, slot);
            continue;
        }
        let placed = false;
        for (const owner of owners) {
            const contender = classifyContender(member.definition, owner, installed);
            const own = contender.source === 'override' || (contender.source === 'package' && contender.packageId === owner);
            if (!own) continue;
            const slot = slots.get(owner) ?? [];
            slot.push({ ...member, contender });
            slots.set(owner, slot);
            placed = true;
            break;
        }
        if (!placed) overlays.push(classifyContender(member.definition, undefined, installed));
    }
    if (overlays.length > 0) {
        logger?.warn(
            `[Automation] Flow name '${name}' is held by ${owners.length} packages (${owners.map((o) => `'${o}'`).join(', ')}), `
            + `and ${overlays.length === 1 ? 'a stored row of that name names' : `${overlays.length} stored rows of that name name`} `
            + 'no package: a row naming no package customizes the one holder of its name, so here it customizes '
            + `neither and is not armed. Each package's flow is armed. To change one package's flow, declare an override `
            + `in that package's paired .custom package; or save the row under a new name.`,
            { flow: name, holders: [...owners], overlays },
        );
    }
    const winners: FlowPrecedenceWinner[] = [];
    for (const owner of owners) {
        const group = slots.get(owner);
        if (!group || group.length === 0) continue;
        const ranked = [...group].sort((a, b) => precedenceRank(a.contender) - precedenceRank(b.contender) || a.index - b.index);
        const armed = ranked[0];
        const shadowed = ranked.slice(1).map((entry) => entry.contender);
        // As the one-owner precedence: the declared override over its own
        // base is the packaged flow, and leaves no receipt.
        const overrideOverOwnBase = armed.contender.source === 'override'
            && shadowed.every((contender) => contender.source === 'package' && contender.packageId === owner);
        winners.push({
            name,
            definition: armed.definition,
            contender: armed.contender,
            holder: owner,
            ...(shadowed.length > 0 && !overrideOverOwnBase
                ? { shadowing: { name, armed: armed.contender, shadowed } }
                : {}),
        });
    }
    return winners;
}

/**
 * [#20864] The package the loader's set names for `name`, or `undefined` —
 * including for every name when no reader was handed in. The same
 * normalization `AutomationEngine.packagedFlowOwner` applies to the reader's
 * answer: only a non-empty string names an owner.
 */
function loaderSetOwner(packagedFlowOwner: PackagedFlowSource | undefined, name: unknown): string | undefined {
    if (!packagedFlowOwner || typeof name !== 'string' || name === '') return undefined;
    const owner = packagedFlowOwner(name);
    return typeof owner === 'string' && owner !== '' ? owner : undefined;
}

/**
 * Classify one contender, given what the loader's set answered for its name.
 *
 * Two questions, in this order, and only the first is the set's:
 *
 *  1. **Does the loader's set hold this name at all?** No ⇒ `runtime`
 *     (tenant-authored), whatever the body carries. A package id or a
 *     package provenance on the body is the caller's bytes, and a flow reaches
 *     a registry through authoring doors too — so a stamp can never put a
 *     contender into the packaged rank for a name no managed package loaded.
 *  2. **Which of a held name's entries is the loader's?** The reader answers
 *     per NAME, and a held name can legitimately have several entries: a
 *     second package shipping the same bare name (ADR-0048 §3.4), and a
 *     tenant row of that name. Telling them apart is the registry's own
 *     per-entry test, `isCodeArtifactBody` — the exact test the set's lookup
 *     (`SchemaRegistry.getArtifactItem`) applies to each entry it considers.
 *     So on this side a stamp can only keep a held name's entry OUT of the
 *     packaged rank (the tenant marker the boot hydration forces onto every
 *     stored row), never admit one.
 *
 * A packaged contender keeps its own registered id: for one package that is
 * the id the set names, and for two packages shipping one bare name it is what
 * keeps the lexicographic order in {@link resolveFlowPrecedence} total. A
 * `runtime` contender keeps a body's id for display only —
 * {@link renderFlowContender} never prints it.
 */
function classifyContender(item: unknown, owner: string | undefined, installed: InstalledManifestLookup): FlowContender {
    const packageId = (item as { _packageId?: unknown } | null | undefined)?._packageId;
    // [#28412, ADR-0146 D9 item 1] Asked FIRST, and only inside a held name:
    // the owner's declared override, by its stored binding (see the header).
    if (owner !== undefined) {
        const binding = storedRowBindingOf(item);
        if (isServedOverrideRowOf({ type: 'flow', package_id: binding, metadata: item }, owner, installed)) {
            return { source: 'override', packageId: binding as string };
        }
        // [ADR-0150 D3, epic #31527 child E5] The same override as the
        // protocol's view serves it (the `kernel:ready` bind, the re-sync and
        // the mutation sync read that view): no stored binding, and stamped
        // with the base's own envelope (`_packageId` = the base) beside the
        // declaration it was saved with — measured on the real composition,
        // `flow-declared-override-first-boot-pull.integration.test.ts`.
        // Without this that body passes `isCodeArtifactBody` below as the
        // loader's own. The read-side reading the protocol's
        // `servedOverrideBaseOf` makes: the base's envelope, AND the predicate
        // above holding for the row the pair would store it as. A package-less
        // row declaring the same thing carries no envelope and stays `runtime`.
        const pair = pairOf(owner, installed);
        if (
            pair.ok
            && packageId === owner
            && isServedOverrideRowOf({ type: 'flow', package_id: pair.value, metadata: item }, owner, installed)
        ) {
            return { source: 'override', packageId: pair.value };
        }
    }
    if (owner !== undefined && isCodeArtifactBody(item)) {
        return { source: 'package', packageId: String(packageId) };
    }
    return {
        source: 'runtime',
        ...(typeof packageId === 'string' && packageId ? { packageId } : {}),
    };
}

/**
 * Classify one registry body's provenance.
 *
 * ⚠️ This is a CLASSIFIER, not a renderer. It answers "where did this body come
 * from?" with a {@link FlowContender} and carries no prose at all — yet it is
 * exported, and it sits exactly where a shared renderer would live. It has been
 * mistaken for one: three separate callers each wrote their own private
 * sentence about a contested flow name, because the export that looked
 * reusable had nothing in it to reuse. For the operator-facing phrase, use
 * {@link renderFlowContender} below.
 *
 * [#20864, ADR-0126 §2 / §7.3] `packaged` is decided by THE LOADER'S SET —
 * `packagedFlowOwner`, the reader `AutomationEngine.setPackagedFlowSource`
 * takes (a host passes `engine.packagedFlowOwner`, so this and the engine's
 * own classification ask one source). With no reader, nothing is packaged:
 * the engine's fail-closed answer, never the body's own claim. Within a name
 * the set holds, the loader's entries are told from a same-named tenant row
 * by `isCodeArtifactBody`, the canonical ADR-0029 D9.6 test the set's lookup
 * itself applies; ⛔ do not re-derive that from `_packageId` alone, which
 * cannot tell a tenant overlay bound to a package from a code artifact (see
 * `isTenantAuthored` in `@objectstack/metadata-core`, and cloud#970).
 */
export function describeFlowContender(
    item: unknown,
    packagedFlowOwner: PackagedFlowSource | undefined,
    installed: InstalledManifestLookup,
): FlowContender {
    const name = (item as { name?: unknown } | null | undefined)?.name;
    return classifyContender(item, loaderSetOwner(packagedFlowOwner, name), installed);
}

/**
 * Render one contender as the phrase an operator reads.
 *
 * ⛔ The ONLY place this phrase is spelled. Before it existed the same sentence
 * was written three times from scratch — twice in this package (the pull
 * warning below, and the plugin's bootstrap audit) and once in
 * `@objectstack/cli`'s startup banner — and the copies had already drifted on
 * TWO axes. A private `const describe = …` beside a log call is how each copy
 * arrived; reach for this instead, and a fourth caller costs nothing.
 *
 * ## Both spellings are decisions, so they are recorded here
 *
 * **Single quotes** — measured against this package, ⛔ not voted across the
 * copies. Of the interpolated identifiers in operator prose under
 * `service-automation/src`, 203 are single-quoted and 3 double-quoted, and one
 * of those 3 was this phrase. The sentence this phrase lands in already
 * single-quotes the flow NAME, which is the more free-form of the two values,
 * so single quotes here add no ambiguity the line does not already carry.
 * `packageId` is an unconstrained `z.string()` in `packages/spec`, so neither
 * spelling is provably safe against an adversarial id — this one is at least
 * the house convention rather than a coin flip.
 *
 * **A named fallback, never an interpolated `undefined`.** `packageId` is
 * optional on {@link FlowContender}, and `package 'undefined'` is the one
 * rendering an operator cannot act on. This package's own callers cannot reach
 * that branch today — `isCodeArtifactBody` is false on a falsy `_packageId`,
 * so a `source: 'package'` contender always carries one — but that is a
 * property of today's CALLERS, not of this function. A renderer that is safe
 * only because of who happens to call it stops being safe at the next caller.
 */
export function renderFlowContender(contender: FlowContender): string {
    // [#28412] The declared override is a stored row too, and the phrase says
    // which: the pair it is bound to (its stored binding, always present).
    if (contender.source === 'override') {
        return `the declared override in '${contender.packageId}' (sys_metadata)`;
    }
    if (contender.source !== 'package') return 'a runtime-authored row (sys_metadata)';
    return contender.packageId
        ? `package '${contender.packageId}'`
        : 'a code-shipped package (id unknown)';
}

/**
 * Rank one contender for a bare name. LOWER wins.
 *
 * [#28412, ADR-0146 D9 item 1] `override` (0) beats `package` (1): the
 * shipping package's declared override is the packaged flow, armed over the
 * loader's body. [#20913] `package` (1) beats `runtime` (2) — ADR-0126 §2's
 * sealed base, quoted at the top of this file. An `override` or a `package`
 * contender exists only inside a name the loader's set holds, so this rank
 * decides exactly two things there: the declared override is armed, and every
 * other stored row of a shipped name is shadowed, never armed.
 */
function precedenceRank(contender: FlowContender): number {
    switch (contender.source) {
        case 'override': return 0;
        case 'package': return 1;
        default: return 2;
    }
}

/**
 * [#28412, ADR-0146 D9 item 1] The remedy for a stored row of a shipped name
 * that is not the declared override: declare it from the shipping package's
 * paired `.custom` (the one row the rank arms), or save it under a new name.
 * ⛔ No longer "clone": the clone is a second flow beside the base, and both
 * run.
 */
function undeclaredRemedy(owner: string | undefined, installed: InstalledManifestLookup): string {
    const pair = owner === undefined ? undefined : pairOf(owner, installed);
    const where = pair?.ok
        ? `declare it as an override in '${pair.value}' (overrides: { package: '${owner}', basedOn })`
        : 'declare it as an override in the shipping package\'s paired .custom package';
    return `To change what runs, ${where}, or save it under a new name.`;
}

/**
 * Collapse the registry's flow list to one body per bare name, deterministically.
 *
 * The returned order is the first-seen order of the names, so a registry with no
 * collisions at all pulls in exactly the order it always did. Only names with
 * more than one contender are reordered — and those by a TOTAL order that does
 * not read registry iteration order at all:
 *
 *   1. `override` before `package` before `runtime` ([#28412] ADR-0146 D9
 *      item 1: the shipping package's declared override is the packaged flow;
 *      ADR-0126 §2: a managed package's flow is sealed, so any other stored
 *      row of a name it ships is shadowed);
 *   2. within `package`, lexicographic `packageId`.
 *
 * Rule 2 covers the ADR-0048 §3.4 case of two packages legitimately shipping one
 * bare name. Package-scoped resolution disambiguates them properly for callers
 * that can express it; the engine's bare-name flow map cannot, so it needs SOME
 * deterministic answer, and a sorted package id is one that does not change when
 * boot order does. That case is warned about too — it is exactly as invisible as
 * the package-vs-stored-row one. [ADR-0150 D3] Where the engine's resolver
 * refuses the name, the engine arms none of them, and the warning says so.
 *
 * Two `runtime` contenders tie on both rules and keep arrival order. The boot
 * hydration registers every stored row under the one bare-name slot, so the
 * stored rows bring at most one tenant row per name into this list. Without a
 * reader nothing is packaged, so two packages shipping one bare name tie the
 * same way — the fail-closed composition gives up rule 2 rather than rank by
 * a body's own claim.
 *
 * [#20864] Which contender is `package` is the loader's set's answer, asked
 * ONCE per contested name so every contender of that name is judged against
 * one answer — see {@link describeFlowContender}. A name with one contender
 * is classified too, though precedence decides nothing there: the winner
 * carries its `contender`, which the engine records as the arm (ADR-0150 D3,
 * epic #31527 child E5).
 *
 * [#20913] ONE decision for BOTH boot steps. The automation plugin resolves
 * the boot pull's registry list and the `kernel:ready` / `metadata:reloaded`
 * syncs' protocol view through this function, with the same reader, so no
 * step can arm a body another step's receipt does not describe.
 *
 * @param items              the registry's flow list, or the protocol's flow view
 * @param logger             warned once per colliding name, naming both contenders
 * @param packagedFlowOwner  the loader's set — the boot pull passes the engine's
 *                           `packagedFlowOwner`; absent, no contender is packaged
 * @param installed          the installed manifests of the registry the flows
 *                           come from: the declared override of a shipped flow
 *                           is its App's pair's (`pairOf` in
 *                           `@objectstack/metadata-core`)
 * @param refusalOf          [ADR-0150 D3] the refusal the engine's flow-name
 *                           resolver gives `name` for a caller with no package
 *                           (the question `registerFlow` asks before it arms),
 *                           or `undefined` when it serves the name. Absent,
 *                           nothing is refused and every line reads as before.
 * @param ownItemOf          [#34402 ruling A, #41306] the package whose own
 *                           stored item a contender is ({@link FlowOwnItemReader});
 *                           such a package holds the name beside its shipper,
 *                           one slot each. Absent, no contender is one.
 */
export function resolveFlowPrecedence(
    items: readonly unknown[],
    logger: { warn(message: string, meta?: unknown): void } | undefined,
    packagedFlowOwner: PackagedFlowSource | undefined,
    installed: InstalledManifestLookup,
    refusalOf?: FlowNameRefusalReader,
    ownItemOf?: FlowOwnItemReader,
): FlowPrecedenceWinner[] {
    // Group by bare name, remembering arrival order for a stable tie-break.
    const groups = new Map<string, Array<{ definition: unknown; index: number }>>();
    const order: string[] = [];
    items.forEach((item, index) => {
        const name = (item as { name?: unknown } | null | undefined)?.name;
        if (typeof name !== 'string' || !name) return;
        let group = groups.get(name);
        if (!group) {
            group = [];
            groups.set(name, group);
            order.push(name);
        }
        group.push({ definition: item, index });
    });

    const winners: FlowPrecedenceWinner[] = [];
    for (const name of order) {
        const members = groups.get(name)!;
        // [ADR-0150 D4, #31696] Two or more packages hold the name: one slot each.
        // [#34402 ruling A, #41306] A package's own stored item of a name
        // another package ships is one of them.
        const ownItems = ownItemsOf(members, name, ownItemOf);
        const owners = slotOwners(members, name, packagedFlowOwner, ownItems);
        if (owners.length >= 2) {
            winners.push(...resolveSlotPrecedence(name, members, owners, logger, installed, ownItems));
            continue;
        }
        const owner = loaderSetOwner(packagedFlowOwner, name);
        if (members.length === 1) {
            const definition = members[0].definition;
            winners.push({ name, definition, contender: classifyContender(definition, owner, installed) });
            continue;
        }

        const group = members.map((member) => ({
            ...member,
            contender: classifyContender(member.definition, owner, installed),
        }));
        const ranked = [...group].sort((a, b) => {
            const byRank = precedenceRank(a.contender) - precedenceRank(b.contender);
            if (byRank !== 0) return byRank;
            // [#20864] Rule 2 is WITHIN `package` only, as stated above. A
            // `runtime` contender's id is the body's own bytes, kept for
            // display — letting it order tenant rows would hand the armed
            // slot back to the stamps the loader's set just stopped trusting.
            if (a.contender.source === 'package') {
                const byPackage = (a.contender.packageId ?? '').localeCompare(b.contender.packageId ?? '');
                if (byPackage !== 0) return byPackage;
            }
            // Fully-tied bodies: keep arrival order so the result is still total.
            return a.index - b.index;
        });

        const armed = ranked[0];
        const shadowed = ranked.slice(1).map((entry) => entry.contender);
        // [#28412, ADR-0146 D9 item 1] The declared override over its own
        // base's body, and nothing else: the customized state, not a
        // collision. Nothing is warned and no receipt is written — the name
        // has one packaged flow, the override — exactly as for a name with one
        // contender. Any other contender beside them (a second package
        // shipping the name, an undeclared stored row) keeps the warning.
        const overrideOverOwnBase = armed.contender.source === 'override'
            && shadowed.every((contender) => contender.source === 'package' && contender.packageId === owner);
        if (overrideOverOwnBase) {
            winners.push({ name, definition: armed.definition, contender: armed.contender });
            continue;
        }
        // [#20913] Say WHY this one is armed, per case — the cases are
        // different rules, and the remedy differs with them.
        const sealedOverStored =
            (armed.contender.source === 'package' || armed.contender.source === 'override')
            && shadowed.some((contender) => contender.source === 'runtime');
        const why = armed.contender.source === 'override'
            ? ` because it is the declared override of '${owner}' (ADR-0146 D9)`
            : sealedOverStored
                ? ` because a managed package's flow is sealed (ADR-0126 §2)`
                : armed.contender.source === 'package'
                    ? ' by package id'
                    : ' by arrival order';
        const remedy = sealedOverStored
            ? undeclaredRemedy(owner, installed)
            : 'Rename one of them.';
        // [ADR-0150 D3, #31677 Q1] The engine's resolver refuses the name, so
        // `registerFlow` refuses the body handed on below and arms nothing,
        // whichever rule ranked it first. ⛔ Never "arming <first>" here, in
        // the text or in the meta: the line asks the resolver the engine asks,
        // never a guess from the contenders' shapes.
        if (refusalOf?.(name) !== undefined) {
            const contenders = ranked.map((entry) => renderFlowContender(entry.contender)).join(', ');
            logger?.warn(
                `[Automation] Flow name collision: '${name}' is claimed by ${group.length} definitions ` +
                `(${contenders}); arming ${group.length === 2 ? 'neither' : 'none of them'}: the engine refuses ` +
                `this bare name for a caller with no package (ADR-0150 D3), so no definition dispatches; the ` +
                `'failed to register flow' warning for '${name}' names every holder. Rename one of them.`,
                {
                    flow: name,
                    refused: true,
                    contenders: ranked.map((entry) => entry.contender),
                },
            );
            winners.push({
                name,
                definition: armed.definition,
                contender: armed.contender,
                shadowing: { name, armed: armed.contender, shadowed },
            });
            continue;
        }
        logger?.warn(
            `[Automation] Flow name collision: '${name}' is claimed by ${group.length} definitions ` +
            `(${ranked.map((entry) => renderFlowContender(entry.contender)).join(', ')}); ` +
            `arming ${renderFlowContender(armed.contender)}${why}, and shadowing ` +
            `${shadowed.length} other definition(s). Only the armed definition dispatches. ${remedy}`,
            {
                flow: name,
                armed: armed.contender,
                shadowed,
            },
        );

        winners.push({
            name,
            definition: armed.definition,
            contender: armed.contender,
            shadowing: { name, armed: armed.contender, shadowed },
        });
    }
    return winners;
}
