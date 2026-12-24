// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0126 §3 regime C, as ADR-0131 D6 amends it] THE ACTIVATION DOOR for the
 * security catalog: `POST /security/_activation/:type/:name`, body
 * `{ enabled: boolean }`, `:type` one of `position` / `permission`, and — since
 * ADR-0131 D6 charts declared sharing rules under regime C — `sharing_rule`, a
 * rule a package declares, read from the sharing-rule service (`sharingRules`)
 * rather than the security catalog; and `webhook`, a webhook a stack declares
 * (`defineStack({ webhooks })`), read from the declared-webhook reader
 * (`declaredWebhooks`, plugin-webhooks) under the same regime (ADR-0131 D2/D6,
 * the ruling that retired the declared-webhook seeder); and, since ADR-0142,
 * `queue`, a queue a stack declares (`queues`), read from the `ownership-queue`
 * service, and `assignment_rule`, a rule a stack declares (`assignmentRules`),
 * read from the engine's metadata registry, where the evaluator reads it; and,
 * since ADR-0164 point 4, `agent`, a customer agent, packaged or authored, read
 * from the same registry (`catalog-activation-agent.ts`), the platform's own
 * `ask` / `build` refused 400 `PLATFORM_AGENT_NOT_SWITCHABLE` in either
 * direction, and one package's agent of a name two packages hold addressed
 * `agent/:name?package=PKG` on a `(package, name)` row (ADR-0150 D4/D5).
 *
 * ## Why it exists
 *
 * ADR-0131 D3 moves the on/off switch of a position and of a permission set off
 * the catalog row and into the deployment-level activation ledger,
 * `sys_metadata_activation` — one row per `(metadata_type, name)`, no tenant
 * column. `resolveUserAuthzGrants` reads that ledger for both types and never
 * the catalog row's `active` column (`readDisabledCatalogNames`,
 * `@objectstack/core`'s `security/resolve-authz-context.ts`). Before this door
 * nothing wrote the ledger for these two types — only the flow and action
 * stores did — so a deactivation switched nothing off. This is the write half
 * of that read.
 *
 * ## The spelling, and why it is the action door's
 *
 * Every activation door shares the verb (`POST`), the body
 * (`{ enabled: boolean }`, `enabled` required — `ActivationRequestSchema`,
 * {@link readActivationBody}) and the authority
 * ({@link refuseUngrantedActivationAuthoring}, then
 * {@link refuseUngrantedActivationWrite}). The path mirrors the action door,
 * `POST /actions/_activation/:object/:action`: a reserved `_activation` first
 * segment, then the address the ledger keys a row by. Machine names cannot
 * begin with `_` (`SnakeCaseIdentifierSchema`), so the segment collides with
 * nothing this domain serves, and `:type` is the ledger's own `metadata_type`
 * value — the two catalog types the resolver honours, nothing wider.
 *
 * ## What it writes, and what it deliberately does not
 *
 * One `sys_metadata_activation` row through the shared
 * `ObjectStoreMetadataActivationStore` — the same row contract the flow and
 * action stores use. Unlike theirs, this door's subjects need not be packaged:
 * a position or permission set the environment authored is switched the same
 * way (#22621 → A), and its row carries no package. ⛔ No definition is touched, ⛔ no catalog row's `active`
 * is written (ADR-0131 D3: that column is not the switch any more), ⛔ no clone
 * is authored. The write goes through the engine, so every hook on the ledger
 * runs: the last-admin guard refuses switching `admin_full_access` off
 * (ADR-0135 D5.2), and the grants cache drops what it holds for the ledger.
 *
 * Who may call it is exactly who may call the flow and action doors: the
 * caller's `manage_metadata`, then the ADR-0126 §5 posture rule (inert under
 * `single`, the platform operator under a wall). ⛔ No new authority.
 *
 * ## A permission set two packages hold — `?package=` (ADR-0150 D3/D5, #32164)
 *
 * A permission set is identified by `(package, name)` (ADR-0150 D4), and the
 * ledger keys its row the same way (`(metadata_type, package_id, name)`). A
 * name two packages hold is the D3 refusal when the request names no package:
 * `409 RESOURCE_CONFLICT`, the resolver's sentence, and every candidate
 * structured in the envelope (`candidates: [{ kind: 'package', packageId }]`),
 * nothing written — never the "nothing to switch off" `404` a miss answers.
 * `?package=PKG`, the exact qualifier `/meta` reads (ADR-0150 D2 ruling),
 * addresses exactly PKG's set and writes its ledger row naming PKG; a PKG that
 * does not hold the name is refused `409` naming the holders
 * (`not-held-by-qualifier`). With one holder, a request that names no package
 * answers as before.
 *
 * ## One ledger row per holder (ADR-0150 D4/D8 R4, epic ruling MF1 on #32164)
 *
 * The permission type's ledger store is addressed by `(package, name)`
 * ({@link PERMISSION_LEDGER_ADDRESSING}), as the flow store is: every reader of
 * a permission set's row is package-aware (core's `readDisabledCatalogNames`
 * and `ledgerRowSwitchesOff` read a row's `package_id` as its holder), so two
 * packages each keep their own row of one name, and switching one never
 * re-addresses the other's. The webhook's store is addressed the same way
 * (below), and so is the agent's (`AGENT_LEDGER_ADDRESSING`, core's
 * `agent-activation.ts`); every other type keeps the name-addressed store.
 * A row naming no package, or naming a package that no longer serves the name,
 * is a holder's switch only while the name has that one holder (D8), so only
 * then does a write take it over (`adoptPackageless`, or the stale row's
 * re-address the name-addressed store always wrote);
 * under two holders it is neither's, and the core readers keep every holder
 * off by it. {@link planPermissionSetLedgerWrite} refuses `409` a write the
 * readers would not follow: one that would re-address a switched-off row
 * another holder reads as its own (a legacy row), and an enable that another
 * row (one naming no package under two holders, or a package that no longer
 * serves the name) would still keep off. Nothing is written then.
 *
 * The door's query set is closed (AGENTS route rule 5): `package` for
 * `permission`, for the bare `webhook/:name` address (#33016, the exact
 * qualifier) and for `agent` (`catalog-activation-agent.ts`), nothing for the
 * namespace address `webhook/:ns/:name` or any other type — a name outside it is refused `400 VALIDATION_ERROR` before any
 * lookup, where it used to be dropped without a word
 * ({@link catalogActivationQueryParams}).
 *
 * ## A declared webhook two packages declare (ADR-0150 D3/D4/D5, #31699)
 *
 * Two packages of two namespaces may each declare a webhook of one name, and
 * the dispatcher reads each one's switch from its own row,
 * `(webhook, package_id, name)`. So the webhook store is addressed by
 * `(package, name)` ({@link WEBHOOK_LEDGER_ADDRESSING}): switching one
 * holder's webhook never touches the other's row. The bare
 * `webhook/:name` answers a name two packages declare `409
 * RESOURCE_CONFLICT`, naming both (it was a `503`: the reader's refusal
 * carried no `refusal`), and `POST /security/_activation/webhook/:ns/:name`
 * addresses the holder in namespace `:ns` ({@link resolveQualifiedWebhook}).
 * Two holders the namespace address cannot tell apart — two co-owners of one
 * namespace, or a package that declares no namespace beside another holder —
 * are each switched by the exact qualifier, `webhook/:name?package=PKG`
 * ({@link resolveExactWebhook}, #33016): the one webhook query parameter.
 * A row naming no package becomes the holder's own when the name has that one
 * holder (`adoptPackageless`, ADR-0150 D8), as the name-addressed store wrote
 * it before; under two holders it is neither's and is never written for one.
 * A name the reader refuses WHOLE — no declaration of it served, the
 * environment's listed beside a package's on a host whose registry holds no
 * webhook — has no switch at any address: the bare, the exact and the
 * namespace address all answer `409` naming every holder, nothing written
 * ({@link wholeWebhookNameRefusal}, #33263).
 *
 * A webhook that names no trigger event is refused `422 INVALID_METADATA` when
 * switched ON, at each of the three addresses, by the rule its save is refused
 * by (`catalog-activation-webhook.ts`); switching it off always works.
 */

import { AUDIENCE_ANCHOR_POSITIONS, GUEST_POSITION } from '@objectstack/spec/identity';
import { OWNERSHIP_QUEUE_SERVICE, type IOwnershipQueueService, type ISharingRuleService } from '@objectstack/spec/contracts';
import {
    AGENT_LEDGER_ADDRESSING,
    METADATA_ACTIVATION_TABLE,
    ObjectStoreMetadataActivationStore,
    PackageScopedNameRefusedError,
    catalogEntryAddress,
    ledgerRowSwitchesOff,
    packageScopedRefusalMessage,
    resolveCatalogReference,
    securityCatalogReaderOf,
    type PackageScopedHolder,
    type PackageScopedRefusal,
    type SecurityCatalogEntry,
    type SecurityCatalogReader,
} from '@objectstack/core';
import { repeatedQueryParamMessage, unknownQueryParamRefusalMessage } from '@objectstack/rest';
import {
    refuseUngrantedActivationWrite,
    refuseUngrantedActivationAuthoring,
    readActivationBody,
    activationWriteContext,
    POSITION_ACTIVATION_SUBJECT,
    PERMISSION_SET_ACTIVATION_SUBJECT,
    SHARING_RULE_ACTIVATION_SUBJECT,
    WEBHOOK_ACTIVATION_SUBJECT,
    QUEUE_ACTIVATION_SUBJECT,
    ASSIGNMENT_RULE_ACTIVATION_SUBJECT,
    AGENT_ACTIVATION_SUBJECT,
    type ActivationSubject,
} from './activation-gate.js';
import {
    agentAdoptsPackageless,
    declaredAgentNamed,
    refusePlatformAgentActivation,
    type DeclaredAgentAddress,
} from './catalog-activation-agent.js';
import { refuseTriggerlessWebhookActivation, type DeclaredWebhookAddress } from './catalog-activation-webhook.js';
import type { HttpProtocolContext, HttpDispatcherResult } from '../http-dispatcher.js';
import type { DomainHandlerDeps } from '../domain-handler-registry.js';
import { catalogNotImplemented, requestLocaleOf } from './own-door-bridge.js';
import { operationUserMessage } from '@objectstack/core';

/** The reserved first segment of the door (see the module doc). */
export const CATALOG_ACTIVATION_SEGMENT = '_activation';

/**
 * The ledger types this door writes, each with its refusal wording. Exactly the
 * types the resolver reads from the ledger; `capability` has no switch on the
 * regime (a declaration is a name, granted or not by the sets that switch).
 */
const CATALOG_ACTIVATION_SUBJECTS: Readonly<Record<
    'position' | 'permission' | 'sharing_rule' | 'webhook' | 'queue' | 'assignment_rule' | 'agent',
    ActivationSubject
>> = {
    position: POSITION_ACTIVATION_SUBJECT,
    permission: PERMISSION_SET_ACTIVATION_SUBJECT,
    // [ADR-0131 D6 regime C] A declared sharing rule — read from the sharing-rule
    // service, which serves no declaration this ledger switches off.
    sharing_rule: SHARING_RULE_ACTIVATION_SUBJECT,
    // [ADR-0131 D2/D6 regime C] A declared webhook — read from the declared-webhook
    // reader, which the dispatcher reads its switch through.
    webhook: WEBHOOK_ACTIVATION_SUBJECT,
    // [ADR-0142 D1] A declared ownership queue — read from the queue service,
    // which resolves no declared queue this ledger switches off.
    queue: QUEUE_ACTIVATION_SUBJECT,
    // [ADR-0142 D5] A declared assignment rule — read from the registry the
    // engine's evaluator reads, which skips a rule this ledger switches off.
    assignment_rule: ASSIGNMENT_RULE_ACTIVATION_SUBJECT,
    // [ADR-0164 point 4] A customer agent, packaged or authored — read from the
    // registry the agent catalog is read from (`catalog-activation-agent.ts`).
    agent: AGENT_ACTIVATION_SUBJECT,
};

type CatalogActivationType = keyof typeof CATALOG_ACTIVATION_SUBJECTS;

function isCatalogActivationType(type: string): type is CatalogActivationType {
    return Object.prototype.hasOwnProperty.call(CATALOG_ACTIVATION_SUBJECTS, type);
}

/** The catalog noun a sentence names, per type. */
const NOUN: Readonly<Record<CatalogActivationType, string>> = {
    position: 'Position',
    permission: 'Permission set',
    sharing_rule: 'Declared sharing rule',
    webhook: 'Declared webhook',
    queue: 'Declared queue',
    assignment_rule: 'Declared assignment rule',
    agent: 'Agent',
};

/**
 * [ADR-0131 D6 regime C] The declaration a `sharing_rule` row addresses, as the
 * sharing-rule service (`sharingRules`, plugin-sharing) reads it: declared in
 * the code, whether or not the ledger has it switched off. A rule an
 * organization authored is a `sys_sharing_rule` row with a switch of its own
 * (`active`) and is never addressed here.
 *
 * The reader is the contract's own optional member,
 * `ISharingRuleService.declaredRuleNamed` (`@objectstack/spec/contracts`): this
 * door probes for its presence and answers 503 when it is absent.
 */
type DeclaredSharingRuleReader = Required<Pick<ISharingRuleService, 'declaredRuleNamed'>>;

function declaredSharingRuleReaderOf(service: unknown): DeclaredSharingRuleReader | undefined {
    const candidate = service as Partial<DeclaredSharingRuleReader> | null | undefined;
    return typeof candidate?.declaredRuleNamed === 'function' ? (candidate as DeclaredSharingRuleReader) : undefined;
}

/** One declaration of a webhook, as the declared-webhook reader answers it. */
interface DeclaredWebhookSlot {
    /** The declaration, whole: a switch ON judges it (`catalog-activation-webhook.ts`). */
    webhook: { name: string };
    packageId?: string;
}

/**
 * [ADR-0131 D2/D6 regime C] The declaration a `webhook` row addresses, as the
 * declared-webhook reader (`declaredWebhooks`, plugin-webhooks) reads it:
 * declared in the code, whether or not the ledger has it switched off. A
 * webhook an organization authored is a `sys_webhook` row with a switch of its
 * own (`active`) and is never addressed here.
 */
interface DeclaredWebhookReader {
    declaredWebhookNamed(name: string): Promise<DeclaredWebhookSlot | null>;
    /** Every declaration, one per `(package, name)` slot (#31699): read by the qualified door. */
    list?(): Promise<DeclaredWebhookSlot[]>;
    /**
     * Every holder of a name, a DISABLED package's included (#31699 round 2).
     * The declaration reads above answer the served set; `adoptPackageless`
     * is a durable write and counts this one.
     */
    holdersOf?(name: string): Promise<ReadonlyArray<string | null>>;
}

/**
 * [ADR-0150 D8, #31699 round 2] Whether the write for a declared webhook may
 * bind the name's row naming no package to its package: only while that
 * package is the name's ONE holder, counting every holder, a disabled
 * package's included. A ledger row outlives a disable, so the row a disabled
 * co-holder shares is no holder's own (D4) and is never re-attributed to the
 * enabled one. A reader that cannot count every holder answers by its served
 * slots, `served`.
 */
async function webhookAdoptsPackageless(reader: DeclaredWebhookReader | undefined, name: string, served: number): Promise<boolean> {
    const every = typeof reader?.holdersOf === 'function' ? (await reader.holdersOf(name)).length : served;
    return every === 1;
}

/**
 * [ADR-0150 D4, #31699] The webhook type's ledger rows are addressed by
 * `(package, name)`, as flows' are (`flow-activation-store.ts`): the
 * dispatcher reads each holder's switch from its own row. Only this type and
 * the stores that already were; every other type's store stays name-addressed.
 */
export const WEBHOOK_LEDGER_ADDRESSING = { addressing: 'package-and-name' } as const;

/**
 * [ADR-0150 D5, #31699] The declared webhook `POST /security/_activation/
 * webhook/:ns/:name` addresses: among the packages of namespace `namespace`
 * (the registry's `getNamespaceOwners`), the one that declares `name`. Two —
 * a shareable namespace's co-owners — are refused naming each
 * (`ambiguous-in-namespace`); none is refused naming the holders there are
 * (`not-held-by-qualifier`), or answered `404` when nothing declares the name
 * or no package declares the namespace. `holders` is how many slots the name
 * is served in; the write's `adoptPackageless` counts every holder
 * ({@link webhookAdoptsPackageless}). The slots are the served set: a
 * DISABLED package's declaration is not one, so a namespace whose packages
 * are all disabled is answered as one that declares nothing.
 */
async function resolveQualifiedWebhook(
    reader: DeclaredWebhookReader,
    ql: any,
    namespace: string,
    name: string,
): Promise<
    | { readonly entry: DeclaredWebhookAddress & { packageId: string }; readonly holders: number }
    | { readonly refusal: PackageScopedRefusal }
    | { readonly missing: string }
> {
    const owners: string[] = typeof ql?.registry?.getNamespaceOwners === 'function'
        ? ql.registry.getNamespaceOwners(namespace) ?? []
        : [];
    if (owners.length === 0) return { missing: `no installed package declares the namespace '${namespace}'` };
    const slots = (await reader.list!()).filter((d) => d.webhook.name === name);
    const held = slots.flatMap((d) => (d.packageId !== undefined && owners.includes(d.packageId)
        ? [{ name, packageId: d.packageId, webhook: d.webhook }]
        : []));
    if (held.length === 1) return { entry: held[0], holders: slots.length };
    const holding = held.map((d) => d.packageId);
    if (holding.length === 0 && slots.length === 0) {
        const refusal = await wholeWebhookNameRefusal(reader, name);
        return refusal ? { refusal } : { missing: `nothing declares it in namespace '${namespace}'` };
    }
    const candidates: PackageScopedHolder[] = (holding.length > 1 ? holding : slots.map((d) => d.packageId))
        .map((packageId) => (packageId === undefined ? { kind: 'environment' as const } : { kind: 'package' as const, packageId }));
    const base = {
        status: 'refused' as const,
        reason: holding.length > 1 ? 'ambiguous-in-namespace' as const : 'not-held-by-qualifier' as const,
        type: 'webhook' as const,
        name,
        callerPackageId: holding.length > 1 ? null : owners[0],
        candidates,
    };
    return { refusal: { ...base, message: packageScopedRefusalMessage(base) } };
}

/**
 * [ADR-0150 D2/D5, #33016] The declared webhook `POST /security/_activation/
 * webhook/:name?package=PKG` addresses: exactly PKG's declaration of `name`
 * among the served slots — the exact qualifier `/meta` reads, and the address
 * that switches one holder wherever the namespace address cannot: two
 * co-owners of one namespace, or a package that declares no namespace beside
 * another holder. A PKG that does not hold the name is refused naming the
 * holders (`not-held-by-qualifier`); `404` when nothing serves the name, unless
 * the reader refuses the name WHOLE ({@link wholeWebhookNameRefusal}): `409`
 * naming every holder. As in {@link resolveQualifiedWebhook}, a DISABLED
 * package's declaration is no slot, so a disabled PKG holds nothing here.
 */
async function resolveExactWebhook(
    reader: DeclaredWebhookReader,
    packageId: string,
    name: string,
): Promise<
    | { readonly entry: DeclaredWebhookAddress & { packageId: string }; readonly holders: number }
    | { readonly refusal: PackageScopedRefusal }
    | { readonly missing: string }
> {
    const slots = (await reader.list!()).filter((d) => d.webhook.name === name);
    const exact = slots.find((d) => d.packageId === packageId);
    if (exact) return { entry: { name, packageId, webhook: exact.webhook }, holders: slots.length };
    if (slots.length === 0) {
        const refusal = await wholeWebhookNameRefusal(reader, name);
        return refusal ? { refusal } : { missing: 'no enabled package declares the name' };
    }
    const candidates: PackageScopedHolder[] = slots.map((d) => (d.packageId === undefined
        ? { kind: 'environment' as const }
        : { kind: 'package' as const, packageId: d.packageId }));
    const base = {
        status: 'refused' as const,
        reason: 'not-held-by-qualifier' as const,
        type: 'webhook' as const,
        name,
        callerPackageId: packageId,
        candidates,
    };
    return { refusal: { ...base, message: packageScopedRefusalMessage(base) } };
}

/**
 * [ADR-0150 D3, #33263] The refusal of a declared webhook name the reader
 * serves no slot of and yet refuses for a caller with no package: a name
 * refused WHOLE (plugin-webhooks' `wholeNameRefusal` — the metadata service
 * listing the environment's declaration beside a package's). Every address
 * then answers that refusal, `409` naming every holder: the exact and the
 * namespace address used to answer `404` "no enabled package declares the
 * name" for a package that does declare it. `undefined` when the bare read
 * answers (nothing declares the name, or its only holder is disabled: the
 * `404` stays). Called only once the served slots are known to be none; a read
 * that fails any other way throws, and the caller answers `503`.
 */
async function wholeWebhookNameRefusal(reader: DeclaredWebhookReader, name: string): Promise<PackageScopedRefusal | undefined> {
    try {
        await reader.declaredWebhookNamed(name);
        return undefined;
    } catch (err) {
        const refusal = packageScopedRefusalOf(err);
        if (refusal) return refusal;
        throw err;
    }
}

function declaredWebhookReaderOf(service: unknown): DeclaredWebhookReader | undefined {
    const candidate = service as Partial<DeclaredWebhookReader> | null | undefined;
    return typeof candidate?.declaredWebhookNamed === 'function' ? (candidate as DeclaredWebhookReader) : undefined;
}

/**
 * [ADR-0142 D1] The declaration a `queue` row addresses, as the queue service
 * (`ownership-queue`, plugin-sharing) reads it: declared in the code, whether
 * or not the ledger has it switched off. A queue an organization authored is a
 * `sys_queue` row and is never addressed here.
 */
type DeclaredQueueReader = Required<Pick<IOwnershipQueueService, 'declaredQueueNamed'>>;

function declaredQueueReaderOf(service: unknown): DeclaredQueueReader | undefined {
    const candidate = service as Partial<DeclaredQueueReader> | null | undefined;
    return typeof candidate?.declaredQueueNamed === 'function' ? (candidate as DeclaredQueueReader) : undefined;
}

/**
 * [ADR-0142 D5] The declaration an `assignment_rule` row addresses: the item of
 * that type in the engine's metadata registry — the one the engine's evaluator
 * lists on every insert — whether or not the ledger has it switched off.
 * `undefined` when the engine carries no registry to ask.
 */
function declaredAssignmentRuleNamed(
    ql: unknown,
    name: string,
): Promise<{ name: string; packageId?: string } | null> | undefined {
    const registry = (ql as { registry?: { listItems?: (type: string) => unknown } } | null | undefined)?.registry;
    if (typeof registry?.listItems !== 'function') return undefined;
    return Promise.resolve(registry.listItems('assignment_rule')).then((items) => {
        const declared = (Array.isArray(items) ? items : [])
            .filter((i: any) => i && typeof i === 'object' && i.name === name) as Array<Record<string, unknown>>;
        if (declared.length === 0) return null;
        const packageOf = (item: Record<string, unknown>): string | undefined => {
            const packageId = item._packageId ?? item.packageId;
            return typeof packageId === 'string' && packageId ? packageId : undefined;
        };
        // [ADR-0150 D3/D5, child G1] Two packages declaring the name are two
        // items, and the door names neither by package: refused naming every
        // holder (`409 RESOURCE_CONFLICT`), never the first one listed.
        const holders = [...new Set(declared.map(packageOf))];
        if (holders.length > 1) {
            const candidates: PackageScopedHolder[] = holders.map((packageId) =>
                (packageId === undefined ? { kind: 'environment' as const } : { kind: 'package' as const, packageId }));
            const refusal = {
                status: 'refused' as const,
                reason: 'ambiguous-in-environment' as const,
                type: 'assignment_rule' as const,
                name,
                callerPackageId: null,
                candidates,
            };
            throw new PackageScopedNameRefusedError({ ...refusal, message: packageScopedRefusalMessage(refusal) });
        }
        const packageId = packageOf(declared[0]);
        return { name, ...(packageId ? { packageId } : {}) };
    });
}

/**
 * [ADR-0150 D5, epic #31527 child G1] The package-scoped rule's refusal a
 * declared-name reader threw (plugin-sharing's `declaredRuleNamed` and
 * `declaredQueueNamed` since E4, the assignment-rule lookup above), or
 * `undefined` for any other failure. A refusal is an answer about the name —
 * two holders, nothing picked — never a read that failed, so the door answers
 * it as one.
 */
function packageScopedRefusalOf(err: unknown): PackageScopedRefusal | undefined {
    if (err instanceof PackageScopedNameRefusedError) return err.refusal;
    const refusal = (err as { code?: unknown; refusal?: Partial<PackageScopedRefusal> } | null | undefined);
    return refusal?.code === 'RESOURCE_CONFLICT' && refusal.refusal?.status === 'refused'
        && Array.isArray(refusal.refusal.candidates) && typeof refusal.refusal.message === 'string'
        ? refusal.refusal as PackageScopedRefusal
        : undefined;
}

/**
 * The door's answer to a refused name: `409 RESOURCE_CONFLICT`, the
 * resolver's sentence, and every candidate in the envelope — the shape the
 * `/actions` door answers its own refusal with. Nothing is written. The
 * permission-set clone door answers its refusals with it too.
 */
export function refusedNameAnswer(deps: DomainHandlerDeps, refusal: PackageScopedRefusal): HttpDispatcherResult {
    return {
        handled: true,
        response: deps.error(refusal.message, 409, { code: 'RESOURCE_CONFLICT', candidates: refusal.candidates }),
    };
}

/**
 * [#42847] {@link refusedNameAnswer} for a type this door addresses by its name
 * alone (its closed query set is empty, {@link catalogActivationQueryParams}).
 * The resolver's "address it by its package" named an address the door refuses
 * with a `400`, so the sentence names the two ways that do free the name.
 */
function refusedDeclarationAnswer(
    deps: DomainHandlerDeps,
    type: keyof typeof DECLARATION_LOOKUPS,
    refusal: PackageScopedRefusal,
): HttpDispatcherResult {
    if (catalogActivationQueryParams(type).length > 0) return refusedNameAnswer(deps, refusal);
    return refusedNameAnswer(deps, {
        ...refusal,
        message: packageScopedRefusalMessage(
            refusal,
            'this switch takes a name alone, so rename one of them, or disable a package that declares it',
        ),
    });
}

/**
 * [ADR-0150 D5, #32164; AGENTS route rule 5] The closed query set of a door
 * that addresses a permission set — `POST /security/_activation/permission/:name`
 * and `POST /security/permission-sets/:name/clone`. **Measured**: `package`
 * alone, the exact qualifier ({@link readPermissionSetPackageQuery}); neither
 * door nor any helper it calls reads another query parameter.
 */
export const PERMISSION_SET_DOOR_QUERY_PARAMS: readonly string[] = Object.freeze(['package']);

/**
 * [ADR-0150 D2/D5, #33016; AGENTS route rule 5] The closed query set of
 * `POST /security/_activation/webhook/:name`. **Measured**: `package` alone,
 * the exact qualifier ({@link resolveExactWebhook}), read by the same reader
 * as the permission set's ({@link readPermissionSetPackageQuery}). The
 * namespace address `webhook/:ns/:name` names its holder by path and keeps
 * the empty set.
 */
export const WEBHOOK_DOOR_QUERY_PARAMS: readonly string[] = Object.freeze(['package']);

/**
 * [ADR-0150 D5; AGENTS route rule 5] The closed query set of
 * `POST /security/_activation/agent/:name`. **Measured**: `package` alone, the
 * exact qualifier (`declaredAgentNamed`, `catalog-activation-agent.ts`), read
 * by the same reader as the permission set's ({@link readPermissionSetPackageQuery}).
 */
export const AGENT_DOOR_QUERY_PARAMS: readonly string[] = Object.freeze(['package']);

/**
 * [AGENTS route rule 5] The closed query set of this door for every other
 * address. **Measured**: EMPTY — a position, a declared sharing rule, queue or
 * assignment rule, and a webhook's namespace address, are addressed by their
 * path alone.
 */
const CATALOG_ACTIVATION_NO_QUERY_PARAMS: readonly string[] = Object.freeze([]);

/**
 * The closed query set of `POST /security/_activation/:type/:name`, per type;
 * `qualified` is the webhook's namespace address, `webhook/:ns/:name`.
 */
export function catalogActivationQueryParams(type: string, qualified = false): readonly string[] {
    if (type === 'permission') return PERMISSION_SET_DOOR_QUERY_PARAMS;
    if (type === 'webhook' && !qualified) return WEBHOOK_DOOR_QUERY_PARAMS;
    if (type === 'agent') return AGENT_DOOR_QUERY_PARAMS;
    return CATALOG_ACTIVATION_NO_QUERY_PARAMS;
}

/**
 * [ADR-0150 D5, #32164] Read a permission-set door's query: refuse a name
 * outside `declared` (`400 VALIDATION_ERROR`, the recognition sentence every
 * closed-query door answers), then read `?package=` — one non-empty package id,
 * or absent. A repeat is refused with the multiplicity sentence and an empty
 * value as malformed: omission is spelled by leaving the parameter out.
 */
export function readPermissionSetPackageQuery(
    deps: DomainHandlerDeps,
    query: unknown,
    declared: readonly string[],
    noun = 'permission set',
): { packageId?: string; refusal?: HttpDispatcherResult } {
    const unknownMessage = unknownQueryParamRefusalMessage(query, declared);
    if (unknownMessage !== undefined) {
        return { refusal: { handled: true, response: deps.error(unknownMessage, 400, { code: 'VALIDATION_ERROR' }) } };
    }
    if (!declared.includes('package') || !query || typeof query !== 'object'
        || !Object.prototype.hasOwnProperty.call(query, 'package')) {
        return {};
    }
    let raw = (query as Record<string, unknown>).package;
    if (Array.isArray(raw)) {
        if (raw.length > 1) {
            return {
                refusal: {
                    handled: true,
                    response: deps.error(repeatedQueryParamMessage('package', raw.length), 400, { code: 'VALIDATION_ERROR' }),
                },
            };
        }
        raw = raw[0];
    }
    if (typeof raw !== 'string' || raw.trim() === '') {
        return {
            refusal: {
                handled: true,
                response: deps.error(
                    `\`package\` names the package whose ${noun} this request addresses — a non-empty package id. `
                    + `Leave it out to address the ${noun === 'permission set' ? 'set' : noun} by its name alone.`,
                    400,
                    { code: 'VALIDATION_ERROR' },
                ),
            },
        };
    }
    return { packageId: raw.trim() };
}

/**
 * [ADR-0150 D3/D5, #32164] The permission set a door addresses: by its name
 * alone, or — `packageId` given — exactly that package's set.
 *
 * - `resolved`: the set.
 * - `not-found`: no holder of the name anywhere (the door's `404`).
 * - `refused`: the D3 refusal of the bare name (two holders), or a package
 *   that does not hold it (`not-held-by-qualifier`, naming the holders). Every
 *   candidate is structured.
 *
 * The named package is matched against the catalog's own per-holder entries
 * (`list`, one per `(package, name)`) — never through the stored-column scope,
 * whose stale-column arm reads a package that does not hold the name as no
 * package and would pick the other holder. The twin of plugin-security's
 * `judgeGrantSet`, which judges a grant's `permission_set_package` the same
 * way; the two are pinned with the same cases.
 */
export async function resolvePermissionSetAddress(
    reader: SecurityCatalogReader,
    name: string,
    packageId?: string,
): Promise<
    | { readonly status: 'resolved'; readonly entry: SecurityCatalogEntry }
    | { readonly status: 'not-found' }
    | { readonly status: 'refused'; readonly refusal: PackageScopedRefusal }
> {
    if (packageId === undefined) {
        const answer = await resolveCatalogReference(reader, 'permission', name);
        if (answer.status !== 'refused') return answer;
        return {
            status: 'refused',
            refusal: {
                status: 'refused',
                reason: answer.reason as PackageScopedRefusal['reason'],
                type: 'permission',
                name,
                callerPackageId: null,
                candidates: answer.holders ?? [],
                message: answer.message,
            },
        };
    }
    // [SF7] A holder's package is read as core's `catalogEntryAddress` reads it:
    // the overlay provenance sentinel is no package, so `?package=` naming it
    // holds nothing and a refusal names the environment, never the sentinel.
    const holders = (await reader.list('permission')).filter((e) => e.name === name);
    const exact = holders.find((e) => catalogEntryAddress(e).packageId === packageId);
    if (exact) return { status: 'resolved', entry: exact };
    if (holders.length === 0) return { status: 'not-found' };
    const candidates: PackageScopedHolder[] = holders.map((e) => {
        const holder = catalogEntryAddress(e).packageId;
        return holder !== null ? { kind: 'package' as const, packageId: holder } : { kind: 'environment' as const };
    });
    const base = {
        status: 'refused' as const,
        reason: 'not-held-by-qualifier' as const,
        type: 'permission' as const,
        name,
        callerPackageId: packageId,
        candidates,
    };
    return { status: 'refused', refusal: { ...base, message: packageScopedRefusalMessage(base) } };
}

/**
 * [ADR-0150 D4, epic ruling MF1 on #32164] The permission type's ledger rows are
 * addressed by `(package, name)` (core's `MetadataActivationRowAddressing`), as
 * flows' are (`flow-activation-store.ts`): its readers are package-aware. Only
 * this type: every other type's store stays name-addressed.
 */
export const PERMISSION_LEDGER_ADDRESSING = { addressing: 'package-and-name' } as const;

/** The ledger row a permission write reads, as stored. */
type PermissionLedgerRow = { id?: unknown; metadata_type?: unknown; name?: unknown; package_id?: unknown; active?: unknown };

/** A stored `package_id`, as the store compares it: empty and absent are no package. */
const storedPackageOf = (row: PermissionLedgerRow): string | null =>
    (typeof row.package_id === 'string' && row.package_id !== '' ? row.package_id : null);

/**
 * A stored `package_id` as the readers read it (core's `catalogEntryAddress`):
 * the overlay provenance sentinel names no package. How a refusal names a row.
 */
const readPackageOf = (row: PermissionLedgerRow, name: string): string | null => {
    const stored = storedPackageOf(row);
    return stored === null ? null : catalogEntryAddress({ name, packageId: stored }).packageId;
};

const holderPhrase = (packageId: string | null): string =>
    (packageId === null ? 'the environment\'s set' : `package "${packageId}"'s set`);

/**
 * [ADR-0150 D4/D8 R4, epic ruling MF1 on #32164] Plan a permission set's ledger
 * write under {@link PERMISSION_LEDGER_ADDRESSING}: whether it takes a row naming
 * no package over (`adoptPackageless`, only while the name has this one holder,
 * D8), or a `409` with nothing written when the readers would not follow it.
 *
 * - The row the store would write is switched off and read by core's readers
 *   as another holder's switch (a legacy row): writing it would re-arm that
 *   holder without a word (epic red line 1). Refused, naming that holder.
 * - An enable while another row keeps this holder off: a row naming no
 *   package under two holders, which keeps every holder off, or a row naming a
 *   package that no longer serves the name, read by the D3 rule. This holder's
 *   own row cannot outvote it, so a `200` would report a switch that did not
 *   happen. Refused, naming that row.
 *
 * Both are read with core's `ledgerRowSwitchesOff`, the reader's own rule, so
 * the door refuses exactly what the resolver would not follow.
 */
async function planPermissionSetLedgerWrite(
    deps: DomainHandlerDeps,
    ql: any,
    reader: SecurityCatalogReader,
    entry: { name: string; packageId?: string },
    enabled: boolean,
    context: HttpProtocolContext,
): Promise<{ refusal?: HttpDispatcherResult; adoptPackageless: boolean; bindStale?: boolean; rebindRowId?: unknown }> {
    const name = entry.name;
    const target = catalogEntryAddress(entry).packageId;
    // The holders the readers count: every holder the catalog serves, and every
    // holder the D3 rule counts when it refuses the bare name — a disabled
    // package's set included, which the catalog does not serve but the rule
    // still counts (contract review 6813617327, should-fix 2): a row naming no
    // package is every holder's switch while the rule refuses the name, so it
    // is never taken over by one of them.
    const holders = (await reader.list('permission'))
        .filter((e) => e.name === name)
        .map((e) => catalogEntryAddress(e).packageId);
    const ruled = await resolveCatalogReference(reader, 'permission', name);
    if (ruled.status === 'refused') {
        for (const holder of ruled.holders ?? []) {
            const packageId = holder.kind === 'package' ? holder.packageId : null;
            if (!holders.includes(packageId)) holders.push(packageId);
        }
    }
    // Whether `target` is the name's one holder, a package's set or the
    // environment's alike (red-line review E1 on #32306: an environment holder
    // is a one-holder answer too).
    const soleHolder = holders.length === 1 && holders[0] === target;
    // A package holder's row naming no package is its own (D8); an environment
    // holder's own row names no package already, so it adopts nothing.
    const adoptPackageless = target !== null && soleHolder;
    const found = await ql.find(METADATA_ACTIVATION_TABLE, {
        where: { metadata_type: 'permission', name },
        context: activationWriteContext(context),
    });
    const rows: PermissionLedgerRow[] = Array.isArray(found) ? found : [];
    // [D8] The name's one holder also takes over its one row when that row names
    // a package that no longer serves the name: the readers read it by the name
    // alone, so it is this holder's switch, and the name-addressed store wrote
    // exactly this re-address before (every one-holder answer unchanged). That
    // holds for the environment's set as for a package's, and for a row stamped
    // with the overlay provenance sentinel, which the name-addressed store wrote
    // for an environment-authored set before #32164 and every reader reads as
    // no package.
    const bindStale = soleHolder && rows.length === 1 && storedPackageOf(rows[0]) !== null
        && storedPackageOf(rows[0]) !== target;
    // A row is this holder's own when the readers read its package as this holder: for the environment's set, one
    // stamped with the overlay sentinel too (epic read 6817314015, S1), which the write re-addresses by id.
    const own = rows.find((r) => storedPackageOf(r) === target)
        ?? rows.find((r) => readPackageOf(r, name) === target)
        ?? (adoptPackageless ? rows.find((r) => storedPackageOf(r) === null) : undefined)
        ?? (bindStale ? rows[0] : undefined);
    const rebindRowId = own && !bindStale && storedPackageOf(own) !== target && readPackageOf(own, name) === target
        ? own.id
        : undefined;

    if (own) {
        for (const other of holders) {
            if (other === target || !(await ledgerRowSwitchesOff(ql, own, other, name))) continue;
            return {
                adoptPackageless,
                bindStale,
                refusal: {
                    handled: true,
                    response: deps.error(
                        `Permission set '${name}': the activation ledger row this switch would write ` +
                            `(${readPackageOf(own, name) === null ? 'naming no package' : `naming package "${readPackageOf(own, name)}"`}) ` +
                            `switches off ${holderPhrase(other)} too, so writing it for ${holderPhrase(target)} would switch ` +
                            `that one back on without a word (ADR-0150). Nothing was written. Delete that row from ` +
                            `${METADATA_ACTIVATION_TABLE} and switch each holder through its own row.`,
                        409,
                        { code: 'RESOURCE_CONFLICT' },
                    ),
                },
            };
        }
    }
    if (enabled) {
        for (const row of rows) {
            if (row === own || !(await ledgerRowSwitchesOff(ql, row, target, name))) continue;
            const named = readPackageOf(row, name);
            return {
                adoptPackageless,
                bindStale,
                refusal: {
                    handled: true,
                    response: deps.error(
                        `Permission set '${name}' of ${target === null ? 'the environment' : `package "${target}"`} ` +
                            `stays switched off by another activation ledger row, ` +
                            (named === null
                                ? (ruled.status === 'refused'
                                    ? 'one naming no package, which switches off every holder of the name while the name alone is refused (ADR-0150 D3: more than one package holds it, and the environment does not)'
                                    : 'one naming no package, which is read by the name alone (ADR-0150 D3)')
                                : `one naming package "${named}", which no longer serves the name, so it is read by the name alone (ADR-0150 D3)`) +
                            `, so switching it on here would not take effect. Nothing was written. Delete that row from ` +
                            `${METADATA_ACTIVATION_TABLE}, then switch each holder through its own row (ADR-0150).`,
                        409,
                        { code: 'RESOURCE_CONFLICT' },
                    ),
                },
            };
        }
    }
    return { adoptPackageless, bindStale, rebindRowId };
}

/** The definition a request resolved to; `webhook` carries a declared webhook's own declaration. */
type ActivationEntry = { name: string; packageId?: string; webhook?: unknown };

/**
 * The declaration-backed types — declarations a plugin or the engine owns, not
 * catalog entries — each with how its declaration is looked up and how it is
 * named in a refusal. `service` absent means the lookup reads the engine.
 */
const DECLARATION_LOOKUPS: Readonly<Record<'sharing_rule' | 'webhook' | 'queue' | 'assignment_rule' | 'agent', {
    service?: string;
    noun: string;
    serviceNoun: string;
    authoredRemedy: string;
    /** `packageId`: the request's `?package=`, read by the `agent` lookup alone (the one declaration type that takes it). */
    lookup(
        service: unknown,
        name: string,
        ql: unknown,
        packageId?: string,
    ): Promise<ActivationEntry | null> | undefined;
}>> = {
    sharing_rule: {
        service: 'sharingRules',
        noun: 'sharing rule',
        serviceNoun: 'sharing-rule service',
        authoredRemedy: 'A rule your organization authored is switched by its own `active` field.',
        lookup: (service, name) => declaredSharingRuleReaderOf(service)?.declaredRuleNamed(name),
    },
    webhook: {
        service: 'declaredWebhooks',
        noun: 'webhook',
        serviceNoun: 'declared-webhook reader',
        authoredRemedy: 'A webhook your organization authored is switched by its own `active` field.',
        lookup: (service, name) => {
            const reader = declaredWebhookReaderOf(service);
            return reader
                ? reader.declaredWebhookNamed(name).then((d) => (d
                    ? { name: d.webhook.name, webhook: d.webhook, ...(d.packageId !== undefined ? { packageId: d.packageId } : {}) }
                    : null))
                : undefined;
        },
    },
    queue: {
        service: OWNERSHIP_QUEUE_SERVICE,
        noun: 'queue',
        serviceNoun: 'ownership-queue service',
        authoredRemedy: 'A queue your organization authored is a `sys_queue` row: staff or delete it there.',
        lookup: (service, name) => declaredQueueReaderOf(service)?.declaredQueueNamed(name),
    },
    assignment_rule: {
        noun: 'assignment rule',
        serviceNoun: 'metadata registry',
        authoredRemedy: 'Assignment rules are declared by the application only; an organization authors none.',
        lookup: (_service, name, ql) => declaredAssignmentRuleNamed(ql, name),
    },
    agent: {
        noun: 'agent',
        serviceNoun: 'metadata registry',
        authoredRemedy: 'An agent is switched here once it is published in a package, yours or an installed one.',
        lookup: (_service, name, ql, packageId) => declaredAgentNamed(ql, name, packageId),
    },
};

function isDeclarationType(type: CatalogActivationType): type is keyof typeof DECLARATION_LOOKUPS {
    return Object.prototype.hasOwnProperty.call(DECLARATION_LOOKUPS, type);
}

/**
 * Does this request belong to the door? Every `POST` under `_activation`, with
 * no upper bound on depth, so the gate is exactly as wide as the arm: a
 * wrong-shaped path is refused by the arm with the shape named, never passed on.
 */
export function isCatalogActivationWrite(parts: readonly string[], method: string): boolean {
    return method === 'POST' && parts[0] === CATALOG_ACTIVATION_SEGMENT;
}

/** Whether the engine's registry says the ledger object is absent from this composition. */
function ledgerUnregistered(ql: any): boolean {
    const getObject = ql?.registry?.getObject;
    if (typeof getObject !== 'function') return false;
    try {
        return !getObject.call(ql.registry, METADATA_ACTIVATION_TABLE);
    } catch {
        return false; // a registry that cannot answer is not an answer: write, and let the write decide
    }
}

/**
 * `POST /security/_activation/:type/:name` — flip one position's or permission
 * set's deployment-level activation row.
 *
 * Order of operations, each step where it is for the reason given:
 *
 *  1. **Both authority gates, first** — ahead of the path and body checks and
 *     of any lookup, so a refused caller writes nothing and learns nothing:
 *     neither the body contract nor whether the name exists here. The refusal
 *     names the subject the PATH asked for; a path whose type is not a catalog
 *     type is refused with the position wording, which says nothing a refused
 *     caller could not read off the route ledger.
 *  2. **Shape**: `['_activation', type, name]`, `type` a catalog type, and
 *     not an audience anchor (`everyone` / `guest`), which this door refuses;
 *     or `['_activation', 'webhook', ns, name]` (#31699).
 *     Then the **query**: the type's closed set
 *     ({@link catalogActivationQueryParams}), and `?package=` for a
 *     permission set, an agent or a webhook's bare address
 *     ({@link readPermissionSetPackageQuery}).
 *  3. **Body**: {@link readActivationBody}.
 *  4. **Declaration**, through the catalog reader the security plugin binds to
 *     the engine — the one `resolveUserAuthzGrants` reads, so this door and
 *     the resolver cannot disagree about which names exist. No reader bound,
 *     or a reader that cannot answer ⇒ 503 (an outage is not a verdict);
 *     unknown ⇒ 404; a permission set the rule refuses, or a `?package=` that
 *     does not hold it ⇒ 409 naming every candidate
 *     ({@link resolvePermissionSetAddress}). Then, for `enabled: true`, a
 *     webhook that names no trigger ⇒ 422 `INVALID_METADATA`, as its save
 *     (`catalog-activation-webhook.ts`).
 *  5. **The durable write**, through the engine. A packaged item's row names
 *     its package; an environment-authored item's row names none.
 */
export async function handleCatalogActivationWrite(
    deps: DomainHandlerDeps,
    parts: readonly string[],
    body: unknown,
    context: HttpProtocolContext,
    query?: unknown,
): Promise<HttpDispatcherResult> {
    const requestedType = parts[1] ?? '';
    const subject = isCatalogActivationType(requestedType)
        ? CATALOG_ACTIVATION_SUBJECTS[requestedType]
        : POSITION_ACTIVATION_SUBJECT;

    // ── 1. authority ────────────────────────────────────────────────────────
    const authoringRefusal = refuseUngrantedActivationAuthoring(deps, context, subject);
    if (authoringRefusal) return authoringRefusal;
    const postureRefusal = await refuseUngrantedActivationWrite(deps, context, subject);
    if (postureRefusal) return postureRefusal;

    // ── 2. shape ────────────────────────────────────────────────────────────
    // [ADR-0150 D5, #31699] A declared webhook is also addressed by its
    // namespace: `['_activation', 'webhook', ns, name]`.
    const qualified = parts.length === 4 && requestedType === 'webhook' && !!parts[2] && !!parts[3];
    if (!qualified && (parts.length !== 3 || !isCatalogActivationType(requestedType) || !parts[2])) {
        return {
            handled: true,
            response: deps.error(
                `Path must be /security/_activation/:type/:name, with :type one of ` +
                `${Object.keys(CATALOG_ACTIVATION_SUBJECTS).map((t) => `\`${t}\``).join(', ')}` +
                (requestedType === 'webhook' ? ', or /security/_activation/webhook/:namespace/:name' : ''),
                400,
            ),
        };
    }
    const type = requestedType as CatalogActivationType;
    const namespace = qualified ? parts[2] : undefined;
    const name = qualified ? parts[3] : parts[2];
    let adoptPackageless = false;

    // ── 2b. the audience anchors ────────────────────────────────────────────
    // [ADR-0090 D5/D9] `everyone` is the authenticated baseline every signed-in
    // member holds implicitly, and `guest` the anonymous one. One row here
    // would switch either off for every principal in the deployment at once.
    // Stage 1 kept the anchors sealed against every caller-reachable write, and
    // this door keeps that: refused in either direction, before the body is
    // read and before any lookup or write, with the same 400 as a type that has
    // no switch — a well-formed target this door does not switch.
    if (type === 'position' && (AUDIENCE_ANCHOR_POSITIONS as readonly string[]).includes(name)) {
        return {
            handled: true,
            response: deps.error(
                `Position '${name}' is an audience anchor: it carries the ${name === GUEST_POSITION ? 'anonymous' : 'authenticated'} ` +
                `baseline of every principal in the deployment, so it is not switchable through this door (ADR-0090 D5/D9). ` +
                `Change what it grants through the permission sets bound to it instead.`,
                400,
            ),
        };
    }

    // [ADR-0164 point 4] The platform's own agents have no switch: refused in
    // either direction, before the body and any lookup, like the anchors above.
    if (type === 'agent') {
        const refusal = refusePlatformAgentActivation(deps, name);
        if (refusal) return refusal;
    }

    // ── 2c. query ───────────────────────────────────────────────────────────
    // [AGENTS route rule 5, ADR-0150 D5, #32164] The type's closed set, read
    // before the body and before any lookup, so a refused request reads
    // nothing and writes nothing.
    const queryReading = readPermissionSetPackageQuery(
        deps, query, catalogActivationQueryParams(type, namespace !== undefined),
        type === 'webhook' ? 'webhook' : type === 'agent' ? 'agent' : undefined,
    );
    // [ADR-0150 D2/D5, #33016] `webhook/:name?package=PKG` addresses exactly
    // PKG's declaration, as the namespace address addresses its namespace's.
    const exactWebhookPackage = type === 'webhook' ? queryReading.packageId : undefined;
    // [ADR-0150 D5] `agent/:name?package=PKG` addresses exactly PKG's agent.
    const exactAgentPackage = type === 'agent' ? queryReading.packageId : undefined;
    if (queryReading.refusal) return queryReading.refusal;

    // ── 3. body ─────────────────────────────────────────────────────────────
    const bodyReading = readActivationBody(deps, body);
    if (bodyReading.refusal) return bodyReading.refusal;
    const enabled = bodyReading.enabled;

    // ── 4. declaration ──────────────────────────────────────────────────────
    if (!context.environmentId) {
        const def = deps.getDefaultEnvironmentId();
        if (def) context.environmentId = def;
    }
    const ql: any = (await deps.resolveProjectKernelObjectQL(context))
        ?? await deps.getObjectQL(context, context.environmentId);
    if (!ql) {
        return { handled: true, response: deps.error('Data engine not available', 503) };
    }
    let entry: ActivationEntry | undefined;
    if (namespace !== undefined || exactWebhookPackage !== undefined) {
        const reader = declaredWebhookReaderOf(await deps.resolveService(context, 'declaredWebhooks'));
        if (!reader || typeof reader.list !== 'function') {
            return {
                handled: true,
                response: deps.error(
                    `Cannot verify the declaration of webhook '${name}' — no declared-webhook reader is bound to this ` +
                    `deployment. Refusing rather than writing an activation row for a name nobody can confirm exists.`,
                    503,
                    { code: 'SERVICE_UNAVAILABLE' },
                ),
            };
        }
        let address: Awaited<ReturnType<typeof resolveQualifiedWebhook>>;
        try {
            address = namespace !== undefined
                ? await resolveQualifiedWebhook(reader, ql, namespace, name)
                : await resolveExactWebhook(reader, exactWebhookPackage!, name);
        } catch (err: any) {
            return {
                handled: true,
                response: deps.error(
                    `Cannot verify the declaration of webhook '${name}' — the declared webhooks could not be read ` +
                    `(${err?.message ?? String(err)}). Refusing rather than writing an activation row for a name nobody ` +
                    `can confirm exists.`,
                    503,
                    { code: 'SERVICE_UNAVAILABLE' },
                ),
            };
        }
        if ('refusal' in address) return refusedNameAnswer(deps, address.refusal);
        if ('missing' in address) {
            const addressPhrase = namespace !== undefined
                ? `in namespace '${namespace}'`
                : `by package '${exactWebhookPackage}'`;
            return {
                handled: true,
                response: deps.error(
                    `Webhook '${name}' is not declared ${addressPhrase}: ${address.missing}. There is nothing ` +
                    `to switch ${enabled ? 'on' : 'off'}. ${DECLARATION_LOOKUPS.webhook.authoredRemedy}`,
                    404,
                ),
            };
        }
        entry = address.entry;
        adoptPackageless = await webhookAdoptsPackageless(reader, name, address.holders);
    } else if (isDeclarationType(type)) {
        const declaration = DECLARATION_LOOKUPS[type];
        const service = declaration.service ? await deps.resolveService(context, declaration.service) : undefined;
        let pending: Promise<ActivationEntry | null> | undefined;
        try {
            pending = declaration.lookup(service, name, ql, exactAgentPackage);
        } catch (err) {
            pending = Promise.reject(err); // a reader that throws before its promise is still a failed read
        }
        if (!pending) {
            return {
                handled: true,
                response: deps.error(
                    `Cannot verify the declaration of ${declaration.noun} '${name}' — no ${declaration.serviceNoun} is ` +
                    `bound to this deployment. Refusing rather than writing an activation row for a name nobody can ` +
                    `confirm exists.`,
                    503,
                    { code: 'SERVICE_UNAVAILABLE' },
                ),
            };
        }
        try {
            entry = (await pending) ?? undefined;
        } catch (err: any) {
            const refusal = packageScopedRefusalOf(err);
            if (refusal) return refusedDeclarationAnswer(deps, type, refusal);
            return {
                handled: true,
                response: deps.error(
                    `Cannot verify the declaration of ${declaration.noun} '${name}' — the declared ${declaration.noun}s ` +
                    `could not be read (${err?.message ?? String(err)}). Refusing rather than writing an activation row ` +
                    `for a name nobody can confirm exists.`,
                    503,
                    { code: 'SERVICE_UNAVAILABLE' },
                ),
            };
        }
        // [ADR-0150 D8] A bare name resolves to a package only while that
        // package is its one holder: its row naming no package is its own.
        // [#31699 round 2] One holder among EVERY holder: the served answer
        // can name the enabled one of two while the other is disabled.
        adoptPackageless = type === 'webhook' && entry?.packageId !== undefined
            && await webhookAdoptsPackageless(declaredWebhookReaderOf(service), name, 1);
        // [ADR-0150 D8] An agent's the same way: only its name's one holder.
        if (type === 'agent' && entry) adoptPackageless = agentAdoptsPackageless(entry as DeclaredAgentAddress);
        if (!entry) {
            const noun = declaration.noun.charAt(0).toUpperCase() + declaration.noun.slice(1);
            return {
                handled: true,
                response: deps.error(
                    `${noun} '${name}' is not declared by the application — there is nothing to switch ` +
                    `${enabled ? 'on' : 'off'}. ${declaration.authoredRemedy}`,
                    404,
                ),
            };
        }
    }
    const reader = isDeclarationType(type) ? undefined : securityCatalogReaderOf(ql);
    if (!isDeclarationType(type) && !reader) {
        return {
            handled: true,
            response: deps.error(
                `Cannot verify the definition of ${NOUN[type].toLowerCase()} '${name}' — no security catalog is bound to ` +
                `this deployment's data engine. Refusing rather than writing an activation row for a name nobody can ` +
                `confirm exists.`,
                503,
                { code: 'SERVICE_UNAVAILABLE' },
            ),
        };
    }
    try {
        if (reader && type === 'permission') {
            // [ADR-0150 D3/D5, #32164] By name, or exactly `?package=`'s set: a
            // refusal is an answer about the name, never a miss.
            const address = await resolvePermissionSetAddress(reader, name, queryReading.packageId);
            if (address.status === 'refused') return refusedNameAnswer(deps, address.refusal);
            entry = address.status === 'resolved' ? address.entry : undefined;
        } else if (reader) {
            entry = (await reader.resolve(type as 'position', name)) as SecurityCatalogEntry | undefined;
        }
    } catch (err: any) {
        const refusal = packageScopedRefusalOf(err);
        if (refusal) return refusedNameAnswer(deps, refusal);
        return {
            handled: true,
            response: deps.error(
                `Cannot verify the definition of ${NOUN[type].toLowerCase()} '${name}' — the security catalog could not ` +
                `be read (${err?.message ?? String(err)}). Refusing rather than writing an activation row for a name ` +
                `nobody can confirm exists.`,
                503,
                { code: 'SERVICE_UNAVAILABLE' },
            ),
        };
    }
    if (!entry) {
        return {
            handled: true,
            response: deps.error(
                `${NOUN[type]} '${name}' has no definition — there is nothing to switch ${enabled ? 'on' : 'off'}. ` +
                `The activation ledger addresses DECLARED catalog items (ADR-0126 §4).`,
                404,
            ),
        };
    }

    // ── 4b. a webhook that names no trigger ─────────────────────────────────
    // [ADR-0078] Switched on it would never fire, so the switch refuses it as
    // the save door does; switching it off is always answered.
    if (type === 'webhook' && enabled) {
        const refusal = refuseTriggerlessWebhookActivation(deps, ql, { ...entry, webhook: entry.webhook });
        if (refusal) return refusal;
    }

    // ── 5. the durable write ────────────────────────────────────────────────
    if (ledgerUnregistered(ql) || typeof ql.find !== 'function' || typeof ql.insert !== 'function'
        || typeof ql.update !== 'function') {
        // The resolver reads an absent ledger as "nothing switched off", so a
        // 200 here would report a switch that never existed.
        // [#37811] In the request's language; the noun is the catalog's own
        // (`catalog_activation_noun_<type>`), rendered in the same locale.
        const locale = requestLocaleOf(context);
        return catalogNotImplemented(deps, context, enabled ? 'catalog_activation_ledger_missing_on' : 'catalog_activation_ledger_missing_off', {
            table: METADATA_ACTIVATION_TABLE,
            noun: operationUserMessage(`catalog_activation_noun_${type}`, { locale }),
            name,
        });
    }
    try {
        // [#22621 → A] The row carries the definition's package when it names
        // one, and NO package when it does not — a position or permission set
        // the environment authored through the metadata door. That item is
        // switched exactly like a packaged one. The write runs for the caller,
        // elevated, so the row and its audit row name the administrator who
        // switched the item (`activationWriteContext`).
        //
        // [ADR-0150 D4, MF1 on #32164] A permission set's row is its holder's
        // own, addressed by `(package, name)` ({@link planPermissionSetLedgerWrite});
        // a webhook's by `(package, name)` too ({@link WEBHOOK_LEDGER_ADDRESSING},
        // #31699), with `adoptPackageless` judged at the declaration step above;
        // an agent's by `(package, name)` too (`AGENT_LEDGER_ADDRESSING`, ADR-0150 D4),
        // with `adoptPackageless` judged at the declaration step above;
        // every other type's row is addressed by `(type, name)`, as before.
        let bindStale = false;
        let rebindRowId: unknown;
        if (type === 'permission' && reader) {
            const plan = await planPermissionSetLedgerWrite(deps, ql, reader, entry, enabled, context);
            if (plan.refusal) return plan.refusal;
            adoptPackageless = plan.adoptPackageless;
            bindStale = plan.bindStale === true;
            rebindRowId = plan.rebindRowId;
        }
        const packageId = type === 'permission' ? catalogEntryAddress(entry).packageId ?? undefined : entry.packageId;
        if (rebindRowId !== undefined) {
            // The environment's sentinel-stamped row, re-addressed to name no package ({@link planPermissionSetLedgerWrite}).
            await ql.update(
                METADATA_ACTIVATION_TABLE,
                { id: rebindRowId, active: enabled, package_id: null },
                { context: activationWriteContext(context) },
            );
            return { handled: true, response: deps.success({ type, name: entry.name, enabled }) };
        }
        // A stale row the one holder takes over is the name's only row, which the
        // name-addressed store writes (`bindStale`, {@link planPermissionSetLedgerWrite}).
        const store = type === 'permission' && !bindStale
            ? new ObjectStoreMetadataActivationStore(ql, type, PERMISSION_LEDGER_ADDRESSING)
            : new ObjectStoreMetadataActivationStore(
                ql,
                type,
                type === 'webhook' ? WEBHOOK_LEDGER_ADDRESSING : type === 'agent' ? AGENT_LEDGER_ADDRESSING : undefined,
            );
        await store.setActive(
            {
                name: entry.name,
                ...(packageId !== undefined ? { packageId } : {}),
                active: enabled,
            },
            { context: activationWriteContext(context), ...(adoptPackageless ? { adoptPackageless: true } : {}) },
        );
    } catch (err: unknown) {
        // A failed write must never read as a successful flip, and its code and
        // status must say the same thing (ADR-0112). The one shared rule
        // decides both (`resolveThrownHttpError`): a hook's refusal keeps its
        // own (the last-admin guard: 403 PERMISSION_DENIED), a record
        // validation refusal is 400 VALIDATION_FAILED, and anything that
        // declares no status is a store failure, 503 SERVICE_UNAVAILABLE.
        return { handled: true, response: deps.errorFromThrown(err, 503) };
    }
    return {
        handled: true,
        response: deps.success({
            type,
            name: entry.name,
            ...(namespace !== undefined || exactWebhookPackage !== undefined || exactAgentPackage !== undefined
                ? { packageId: entry.packageId }
                : {}),
            enabled,
        }),
    };
}
