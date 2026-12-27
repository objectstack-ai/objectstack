// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The open MCP draft door: the authoring registry this runtime injects into
 * `handleHttpRequest` as `authoring` (design `docs/design/mcp-local-first-door.md`,
 * Design A; rulings D2 A, D3 A and E3 of the local-first door's epic).
 *
 * Six tools: four reads (`list_metadata_items`, `get_metadata_item`,
 * `list_drafts`, `describe_object_access`) and two draft writes (`save_metadata_draft`,
 * `delete_metadata_draft`). No tool publishes and none takes a `force` (D2 A):
 * a person reviews and publishes the drafts in Studio.
 *
 * [#35761] `list_metadata_items` with `contract: true` also answers the type's
 * contract: the entry `getMetaTypes` serves `GET /meta/types` for it, its JSON
 * Schema (`getMetadataTypeSchema` through the protocol's one converter) and
 * its `createSeed`, never a second derivation. A flag, not a sixth tool: it
 * costs `tools/list` fewer bytes (the PR states both). The default answer is
 * the schema's lean form, a one-level projection of that served schema;
 * `contractPath` drills into it and is answered without the item listing, and
 * no contract exceeds `CONTRACT_REPLY_BYTE_CAP`.
 *
 * ## Who is admitted (seat ruling D1 A)
 *
 * The effective right is an intersection, and both halves are read here, once
 * per request (the HTTP door is stateless, so every `tools/call` is a request
 * of its own and is judged afresh):
 *
 *  1. The TOKEN consents: its grant names `metadata:write`. The MCP runtime's
 *     own gate (`grantsAuthoringTools` in `@objectstack/mcp`) stays the
 *     authority on this half; it is read here only so an API key, a session
 *     or a data-only token costs no grant read. An API key or a session
 *     carries no grant at all and is never injected anything.
 *  2. The HUMAN holds the authoring capability. An OAuth agent's envelope
 *     carries no system permission unless its token also holds
 *     `actions:execute` (`assemble-execution-context.ts`, ADR-0090 D10), so
 *     the capability cannot be read off the request. The user the token was
 *     issued to (`ExecutionContext.userId`) is resolved through the same
 *     grant resolution a request uses (`resolveUserAuthzGrants`), in the
 *     organization the token's consent bound (`tenantId`), and judged by the
 *     one predicate every `/meta` write door asks, `metaWriteCapabilityVerdict`
 *     (ADR-0066 D1, ADR-0131 D6). An AI service account resolves to no system
 *     permission and is refused there.
 *
 * Fail closed: no `userId`, or a grant resolution that throws, admits nothing.
 *
 * ## What a refused user sees (the listing rule of the federation pair)
 *
 * Listing and calling read ONE verdict, taken before the server is built: the
 * registry lists its tools only when the verdict admitted the user, and every
 * call reads the same verdict again before it touches the protocol. So a
 * token with `metadata:write` whose user lacks `manage_metadata` is listed no
 * authoring tool, the shape the MCP door gives every tool its caller cannot
 * pass, and a call that reaches the registry anyway is refused
 * `403 PERMISSION_DENIED`.
 *
 * ## What the reads serve
 *
 * The metadata protocol's public reads (`getMetaItems`, `getMetaItem`,
 * `listDrafts`), judged by the `/meta` doors' own per-caller read gates, with
 * the HUMAN as the caller. The door is not whole-for-author:
 *
 *  - The object-schema mask does not apply: a holder of `manage_metadata` is
 *    exempt from it on every `/meta` door (ADR-0106 D4,
 *    `isObjectSchemaMaskExempt`), and the same predicate admits the
 *    pending-drafts read (`mayReadPendingDrafts`).
 *  - The read gates do apply, as `@objectstack/rest` exports them
 *    (`createMetaItemReadGate`, `createMetaListReadGate`). They refuse on the
 *    caller's own `systemPermissions` and docs audience with no
 *    `manage_metadata` exemption: a dashboard, a list view or an app whose
 *    `requiredPermissions` the human does not hold, and a book or doc outside
 *    their ADR-0046 audience, are refused here as every `/meta` door refuses
 *    them to that human ("either way, author or not", ruling 5856774816).
 *    Whatever spelling of `type` the agent sends: the door folds it once, at
 *    its boundary, with the fold the protocol's reads apply
 *    (`canonicalMetaUrlType`), and hands the one folded type to the protocol
 *    read, to the unknown-type refusal and to both gates. The gates judge the
 *    SINGULAR type only and leave the fold to their caller, as every `/meta`
 *    caller of them folds first; an unfolded `dashboards` or `docs` would be
 *    read as the dashboard or doc by the protocol and judged by no gate.
 *    The caller the gates read is built from the grants the admission
 *    resolved (`resolveUserAuthzGrants`), never from the agent's envelope,
 *    whose system permissions and permission sets are the token's ceiling.
 *  - Before either gate and before any protocol read, both reads ask the
 *    `/meta` type-level read admission (`metaTypeReadRefusal`, over
 *    `META_TYPE_READ_CAPABILITIES`) of the folded type, with the same human
 *    caller, on every `state`: a type whose own door requires a capability
 *    the human does not hold is refused here as every `/meta` read refuses
 *    it, `manage_metadata` or not.
 *  - The item read runs `STORED_VERSION_DOOR_POLICY`, the policy of the
 *    `/meta` doors that serve a stored version for authoring (the plain read's
 *    `?state=draft` branch among them): only the per-caller gates, and the
 *    author exemption for a container's entries, since this caller may save
 *    the item. A whole refusal stays a refusal.
 *  - A gate that cannot evaluate (a books or doc read that throws, a security
 *    service that cannot resolve holdings) refuses: the read answers that
 *    fault, never the item (ADR-0049).
 *  - `list_drafts` runs no item gate on its rows, as `/meta/_drafts` runs none
 *    for this same caller: a draft row carries the item's identity and its own
 *    `label`, no body for a gate to judge (each row's verdict is gated, below).
 *
 * ## Who may do what on an object (`describe_object_access`)
 *
 * The access read an AI assistant answers "can sales reps see contracts?" or
 * "who can delete accounts?" from (objectstack-ai/cloud#5439, under the
 * generic-capability-on-the-platform-door rule recorded there): one call, the
 * configured access, never an item-by-item walk of permission sets. It asks
 * the security service as the admitted HUMAN — the caller the read gates read,
 * built from their own grants — so the service's own gates decide:
 * `describeObjectAccess` admits a holder of `studio.access`, and `explain`
 * about another person needs `manage_users` (or a delegated scope covering
 * them). Nothing is computed here ({@link objectAccessReply}); a part that is
 * refused, not served or fails is named in `notRead`, never answered as no
 * access. The `object` type's read admission applies first, as on the item
 * read. The rows are named in the request's locale (`label`, the name Setup
 * shows), and an object name no object carries is answered with the next step
 * ({@link unregisteredObjectHint}).
 *
 * The rows are metadata, inside `metadata:write`. People and record facts are
 * not: `metadata:write` is a tool-surface grant, not a data grant, so on the
 * MCP door a person's verdict, a record's and the holder counts are served
 * only when the token's grant also names `data:read`; otherwise they are named
 * in `notRead` with the missing scope. The in-process entry has no token and
 * serves them to the signed-in person.
 *
 * ## What the writes do (E3: the save answers with the publish verdict)
 *
 *  - `save_metadata_draft` saves through `saveMetaItem` with `mode: 'draft'`,
 *    `surface: 'mcp'` and the token's OAuth client as `client`, attributed to
 *    the human (`actor`). A draft save runs the type's schema parse and no
 *    authoring rule, so the reply carries what a publish would answer: the
 *    protocol's public `draftPublishJudgement` on the stored draft, every
 *    finding whole (rule id, path, message, hint, severity), and the Studio
 *    routes a person reviews it on. `package` is required (seat ruling D4):
 *    Studio's Changes review is per package, and a save naming none is
 *    refused with the writable packages named. A judgement that fails after
 *    the save landed is said beside the saved identity, never as a refused
 *    save.
 *  - [#34774] `save_metadata_draft`'s optional `clientSpecVersion` is judged
 *    first ({@link clientSpecVersionVerdict}).
 *  - A save and `list_drafts` answer `menuAdvisory` when nothing opens what was
 *    drafted from a menu, because its package holds no `app` item
 *    (`../mcp-authoring-menu-advisory.ts` says when, and when not). It costs one
 *    list read of the apps with their drafts, and one of the installed packages
 *    when it is about to speak. On the metadata store the first is at most four
 *    statements (the published rows and the drafts of the type, each asked under
 *    its other spelling when it holds none) and the second at most two; a host
 *    with a metadata service adds what that service's own list reads. It is asked
 *    after the verdict of a saved object, page, dashboard or report, and after
 *    the last verdict of a list, so it spends none of the verdict budget. No read
 *    is made for any other save, nor for a package this registry already saw an
 *    app in.
 *  - `delete_metadata_draft` discards a pending draft through `deleteMetaItem`
 *    with `state: 'draft'`, never an active item.
 *  - Both ask the `/meta` type-level write admission (`metaTypeWriteRefusal`,
 *    the save as `PUT`, the discard as `DELETE`) with the human as the caller,
 *    then the walled refusal (`walledCatalogWriteVerdict`, ADR-0131 D3/D12),
 *    before anything is written, as every `/meta` write door does, on the
 *    posture this transport reads (`readEffectiveTenancyPosture`). The
 *    authoring admission (D1) alone does not cover a type whose own write
 *    door requires more.
 *  - A verdict is a read of the stored draft's body, so the save's verdict
 *    and each listed draft's verdict are told only where the type-level read
 *    admission admits the human; elsewhere the reply says it was withheld.
 *  - `list_drafts` stays ungated as a list (as `/meta/_drafts`), and each
 *    entry now carries its publish verdict. The verdict is read off the
 *    draft's body, so it is told only where the `/meta` item gate admits the
 *    strict draft read for this human; elsewhere the entry says it was
 *    withheld and why.
 *
 * ## The names (seat ruling D3 A)
 *
 * The design table's `list_metadata` is already a hosted platform tool
 * (`PLATFORM_TOOLS_BY_PACKAGE` in `@objectstack/spec/system`), so the two item
 * reads are `list_metadata_items` and `get_metadata_item`. None of the six
 * names is an MCP native tool: the SDK refuses a duplicate registration by
 * throwing, and the request would fail with it.
 *
 * ## A host with a build door of its own
 *
 * There is no host hook for this injection to defer to: a host that serves its
 * own build door passes its own `authoring` at its own `handleHttpRequest`
 * call, and the option is one object, so the two registries are never merged
 * and their names never meet.
 *
 * ## The in-process entry
 *
 * [#37944] A host's own AI assistant that runs in the server process (an
 * in-app ask turn) calls the same six tools through
 * `createInProcessAuthoringRegistry` (`../in-process-authoring.ts`, exported by
 * the package). It is built by this module's {@link buildOpenAuthoringRegistry}
 * over a request the dispatcher placed, so the read gates, the writer and the
 * verdicts are these; there is no token, so its admission is the human half
 * alone, and its saves state `surface: 'copilot'`.
 */

import { createRequire } from 'node:module';
import { contextOfUserGrants, resolveUserAuthzGrants, userTextLocalesOf } from '@objectstack/core';
import {
    authoredKnowledgeSourceRefusal,
    isOrganizationCustomizationManifest,
    metaWriteCapabilityVerdict,
    organizationCustomizationTypeRefusalMessage,
    walledCatalogWriteVerdict,
} from '@objectstack/metadata-core';
import { listSlotNameOf, OBJECT_EXTENSION_TYPE } from '@objectstack/metadata-protocol';
import { resolveKnowledgeServiceForSave } from '../knowledge-service-lookup.js';
import {
    createMetaItemReadGate,
    createMetaListReadGate,
    metaTypeReadRefusal,
    metaTypeWriteRefusal,
    refuseUnknownMetaListType,
    STORED_VERSION_DOOR_POLICY,
    type MetaItemReadGateSources,
    type MetaReadGateCaller,
} from '@objectstack/rest';
import { MCP_OAUTH_SCOPE_DATA_READ, MCP_OAUTH_SCOPE_METADATA_WRITE } from '@objectstack/spec/ai';
import { SEMVER_2_0_0_VERSION_PATTERN, isOrganizationCustomizationNamedFirst } from '@objectstack/spec/kernel';
import { canonicalMetaUrlType } from '@objectstack/spec/shared';
import type { ErrorCode, ListDraftsResponse, MetadataAuthoringSurface, MetadataProtocol, RuntimeAuthoringIssue } from '@objectstack/spec/api';
import type { AIToolDefinition, ISecurityService, ObjectAccess } from '@objectstack/spec/contracts';
import type { ExplainDecision } from '@objectstack/spec/security';
import type { HttpProtocolContext } from '../http-dispatcher.js';
import type { DomainHandlerDeps } from '../domain-handler-registry.js';
import { readEffectiveTenancyPosture } from './activation-gate.js';
import { editsPublished, mayOweAnApp, menuAdvisoryOf, opensFromMenu, packagesHoldingAnApp, withoutMenu, type MenuCandidate } from '../mcp-authoring-menu-advisory.js';
import { FLOW_RUNTIME_STATE_KEY, flowRuntimeStateOf, studioChangesReviewLink, studioItemReviewLink } from '@objectstack/types';

/** The read tools' names, in the order the registry lists them. */
export const OPEN_AUTHORING_READ_TOOL_NAMES = ['list_metadata_items', 'get_metadata_item', 'list_drafts', 'describe_object_access'] as const;

/** The draft write tools' names, listed after the reads. */
export const OPEN_AUTHORING_WRITE_TOOL_NAMES = ['save_metadata_draft', 'delete_metadata_draft'] as const;

const PERMISSION_DENIED: ErrorCode = 'PERMISSION_DENIED';
/** A malformed argument this door judges itself; a protocol refusal keeps its own code. */
const VALIDATION_ERROR: ErrorCode = 'VALIDATION_ERROR';
const RESOURCE_NOT_FOUND: ErrorCode = 'RESOURCE_NOT_FOUND';
const SERVICE_UNAVAILABLE: ErrorCode = 'SERVICE_UNAVAILABLE';
const INTERNAL_ERROR: ErrorCode = 'INTERNAL_ERROR';
/**
 * [#38965] A listed draft `list_drafts` did not judge: the standard caller-side
 * limit (the call asked for more verdicts than one call reads), whose remedy is
 * the request's, a narrower list.
 */
const MAX_RECORDS_EXCEEDED: ErrorCode = 'MAX_RECORDS_EXCEEDED';

/**
 * [#38965] The most drafts one `list_drafts` call judges. A verdict costs one
 * strict draft read and one publish judgement, about 25 queries plus one per
 * closure-relevant draft in its package (the strict read collects the package
 * closure for its own `_diagnostics`), so the work of a whole list grows with
 * the square of a package's size. The console's draft review card lists at
 * most this many drafts a turn (`DRAFT_REVIEW_MAX`), so the drafts one turn
 * saved fit under it, judged most recently saved first.
 */
export const LIST_DRAFTS_VERDICT_CAP = 50;

/**
 * [#38965] Once this many milliseconds have passed since the call began,
 * `list_drafts` starts no new verdict. The cap alone is not a time bound: on a
 * remote database a verdict in a large package takes seconds. The draft being
 * judged when it runs out finishes, so the answer lands well inside an MCP
 * client's default 60-second request timeout.
 */
export const LIST_DRAFTS_VERDICT_BUDGET_MS = 20_000;

/** [#34774] The `@objectstack/spec` this process resolves (the version `initialize` states). */
const SERVER_SPEC_VERSION: string | undefined = (() => {
    try {
        const { version } = createRequire(import.meta.url)('@objectstack/spec/package.json') as { version?: unknown };
        return typeof version === 'string' && version ? version : undefined;
    } catch {
        return undefined;
    }
})();

/**
 * The SemVer example the door's agent-facing text shows: this server's own
 * `@objectstack/spec` version, so an agent that copies the example declares the
 * version the verdict below accepts. A literal example ages into another major
 * and teaches a value the door refuses. Without a readable version the text
 * names the form instead of inventing a number.
 */
function specVersionExample(server = SERVER_SPEC_VERSION): string {
    return server ? `e.g. ${server}` : 'MAJOR.MINOR.PATCH';
}

/**
 * [#34774] The save's judgement of the client's declared spec version (#34659
 * ruling D4 = A), before anything is written: another major is refused with the
 * install line (`refusal`), another minor is saved with an `advisory`, and none
 * or the same major and minor says nothing. The type's schema parse on the save
 * stays the final gate either way.
 */
function clientSpecVersionVerdict(declared: unknown, server = SERVER_SPEC_VERSION): { refusal?: string; advisory?: string } {
    if (declared === undefined) return {};
    if (typeof declared !== 'string' || !SEMVER_2_0_0_VERSION_PATTERN.test(declared)) {
        return { refusal: `\`clientSpecVersion\` is the \`@objectstack/spec\` version you built against, in SemVer form (${specVersionExample(server)}).` };
    }
    if (!server) return { advisory: `This server could not read its own @objectstack/spec version, so ${declared} was not compared.` };
    const [clientMajor, clientMinor] = declared.split('.').map(Number);
    const [serverMajor, serverMinor] = server.split('.').map(Number);
    const install = `npm i -D @objectstack/spec@${server}`;
    if (clientMajor !== serverMajor) {
        return {
            refusal: `This server runs @objectstack/spec ${server}, and you built against ${declared}, another major: what `
                + 'that major lets an item say is not what this server accepts. Nothing was saved. Install the server\'s '
                + `version, rebuild the item against it and save again: ${install}`,
        };
    }
    if (clientMinor === serverMinor) return {};
    return {
        advisory: `This server runs @objectstack/spec ${server}, and you built against ${declared}: the same major, so the `
            + `draft was saved, but a key or value one of the two minors adds may be refused or not understood. ${install}`,
    };
}

/** The lifecycle selector the item reads take. */
const STATES = ['active', 'draft'] as const;
type ReadState = (typeof STATES)[number];

const TYPE_PARAMETER = {
    type: 'string',
    minLength: 1,
    description: 'The metadata type, singular: `object`, `view`, `flow`, `dashboard`, `app`, and so on.',
} as const;

const STATE_PARAMETER = {
    type: 'string',
    enum: [...STATES],
} as const;

/**
 * The four read tools, in the `AIToolDefinition` shape every authoring
 * registry hands the MCP runtime: a JSON Schema `parameters` the runtime
 * converts into the tool's input schema, so an argument outside it is refused
 * before the registry is called.
 */
const READ_TOOLS: readonly AIToolDefinition[] = Object.freeze([
    {
        name: 'list_metadata_items',
        description:
            'List the items of one metadata type in this environment. A pending draft is listed in place of '
            + 'its published version and marked `draft: true`. Pass `state: "active"` for the published items '
            + 'only, or `state: "draft"` for the pending drafts only. Each entry is a summary (name, label, '
            + 'package); read one item\'s full definition with `get_metadata_item`.',
        parameters: {
            type: 'object',
            properties: {
                type: TYPE_PARAMETER,
                state: {
                    ...STATE_PARAMETER,
                    description: 'Omit to list drafts in place of their published versions; `active` lists the published items only; `draft` lists the pending drafts only.',
                },
                contract: {
                    type: 'boolean',
                    description: '`true` adds `contract`: the type\'s JSON Schema in lean form (each top-level key\'s type, enum and description; `drill` marks nested structure) and its create seed. `schema: null` says why none is served.',
                },
                contractPath: {
                    type: 'string',
                    description: 'With `contract: true`, a JSON Pointer such as `/properties/fields`: answers `contract` alone, without `items`: the full schema there, or its lean form marked `truncated` when over the reply cap.',
                },
            },
            required: ['type'],
            additionalProperties: false,
        },
    },
    {
        name: 'get_metadata_item',
        description:
            'Read one metadata item\'s full definition. Without `state`, a pending draft is read in place of '
            + 'the published version and the answer says `draft: true`. `state: "draft"` reads the pending '
            + 'draft only and is refused when there is none; `state: "active"` reads the published version. '
            + 'The answer\'s `version` is the token `save_metadata_draft` takes as `ifMatch`, the one of the '
            + 'version it read: without `state`, the pending draft\'s when it says `draft: true` and the published '
            + 'version\'s otherwise. It carries none when the item changed while it was read: read it again. '
            + '`version: null` means save without `ifMatch`. '
            + 'Pass `package` to read one package\'s item: where two packages hold the name, a read without it is '
            + 'refused `409` naming them. '
            + 'A flow\'s answer also carries `runtimeState.enabled`: `false` means the flow is switched off and '
            + 'does not run, whatever its `status` reads.',
        parameters: {
            type: 'object',
            properties: {
                type: TYPE_PARAMETER,
                name: { type: 'string', minLength: 1, description: 'The item\'s machine name.' },
                state: {
                    ...STATE_PARAMETER,
                    description: 'Omit to read a pending draft where one exists and the published version otherwise; `draft` or `active` reads that version only.',
                },
                package: { type: 'string', minLength: 1, description: 'The id of the package whose item to read.' },
            },
            required: ['type', 'name'],
            additionalProperties: false,
        },
    },
    {
        name: 'list_drafts',
        description:
            'List the pending metadata drafts in this environment: what was saved as a draft and is not '
            + 'published yet. A person reviews and publishes drafts in Studio. Each draft carries its publish '
            + 'verdict: `verdict.refusals` lists what a publish would refuse it on (rule id, path, hint), empty '
            + 'when it would publish. Pass `package` to list one package\'s drafts. '
            + `Every draft is listed, but one call judges at most ${LIST_DRAFTS_VERDICT_CAP} drafts, most recently `
            + `saved first, and starts none after ${LIST_DRAFTS_VERDICT_BUDGET_MS / 1000} seconds: \`judged\` counts them, `
            + 'and the rest answer `verdict: null` with `verdictWithheld`, so pass `package` to judge fewer.',
        parameters: {
            type: 'object',
            properties: {
                package: { type: 'string', minLength: 1, description: 'The id of the package whose drafts to list.' },
            },
            additionalProperties: false,
        },
    },
    {
        name: 'describe_object_access',
        description:
            'Answer who may do what on one object, from the access configured in this environment: per '
            + 'permission set and per position, whether it allows read, create, edit, delete, export and transfer, '
            + 'and the record depth it declares (`readScope` / `writeScope`; `null` = the object\'s own default record '
            + 'visibility). A set row is what that set grants on its own, with the positions that grant it and how many '
            + 'people it reaches; a position row is what a holder of that position alone gets. Each row\'s `label` is the '
            + 'name Setup shows for it: name every set and position in your answer by its `label`, never by a name you '
            + 'word yourself; `permissionSet`, `position`, `positions` and `grantedBy` are machine names, so look their '
            + 'labels up in the rows. `registered: false` means no object is available under the name you passed, '
            + 'and `hint` says how to find the right one. A set row with `baseline` '
            + '`member` is held by every member who is not external, and one with `external` by every external member, '
            + 'beside its positions and counts, '
            + 'which do not include that baseline. `platform_admin` may always '
            + 'access everything, and `guest` (signed-out visitors) is a separate audience: neither is listed, so do not '
            + 'conclude from these rows what a signed-out visitor may do. Two set rows of the same name share one '
            + 'reach: do not add their counts. Use it for any question such as "can sales reps see contracts?" or '
            + '"who can delete accounts?" before reading permission sets one by one. Pass `userId` to also get that '
            + 'person\'s own verdict per verb (their positions and sets included), and `recordId` to judge one record; '
            + '`record.allowed: false` with no `decidedBy` means the record was not found or you cannot read it, not that '
            + 'access is denied. '
            + 'A part that could not be read is listed under `notRead`, with why: say so in your answer, never treat it '
            + 'as no access.',
        parameters: {
            type: 'object',
            properties: {
                object: { type: 'string', minLength: 1, description: 'The object\'s machine name, e.g. `account`.' },
                userId: {
                    type: 'string',
                    minLength: 1,
                    description: 'Optional: a person\'s user id. Adds `person`: their own verdict for read, create, update and delete. Naming someone other than yourself needs the right to manage users.',
                },
                recordId: {
                    type: 'string',
                    minLength: 1,
                    description: 'Optional: one record\'s id. Adds the per-record verdict to `person` (yourself when `userId` is omitted).',
                },
            },
            required: ['object'],
            additionalProperties: false,
        },
    },
]);

/**
 * The two draft write tools. `package` is required (seat ruling D4) and is
 * judged by the registry rather than by the input schema's `required`, so a
 * save naming none is answered with the packages it may name instead of the
 * schema validator's bare refusal.
 */
const WRITE_TOOLS: readonly AIToolDefinition[] = Object.freeze([
    {
        name: 'save_metadata_draft',
        description:
            'Save one metadata item as a DRAFT in a package. Nothing is published: a person reviews and '
            + 'publishes drafts in Studio, and this server has no publish tool. The reply answers what a publish '
            + 'would say about the saved draft: `verdict.refusals` lists every rule the publish would refuse it '
            + 'on, each with its rule id, the path in the item and a `hint` (the next step); fix the item and '
            + 'save again until it is empty. `verdict.advisories` are findings a publish still returns. `review` '
            + 'names the Studio routes where the draft is reviewed. Saving again replaces the pending draft.',
        parameters: {
            type: 'object',
            properties: {
                type: TYPE_PARAMETER,
                name: { type: 'string', minLength: 1, description: 'The item\'s machine name.' },
                item: { type: 'object', description: 'The item\'s full definition, as `get_metadata_item` reads it.' },
                package: {
                    type: 'string',
                    minLength: 1,
                    description: 'Required: the id of the package the draft is saved into. Studio reviews drafts per package; a save without one is refused with the writable packages named.',
                },
                ifMatch: {
                    type: 'string',
                    minLength: 1,
                    description: 'Optional: the `version` a read or a save answered. The save is refused if the item changed since: '
                        + 'the pending draft, or the published item while it has no draft yet. The refusal names the current version.',
                },
                clientSpecVersion: {
                    type: 'string',
                    minLength: 1,
                    description: `Recommended: the \`@objectstack/spec\` version you built the item against (SemVer, ${specVersionExample()}). `
                        + 'This server\'s version is the `Authoring contract` line of its instructions. Another major is '
                        + 'refused before anything is saved, naming the version to install; another minor is saved and '
                        + 'advised. The saved item is still validated either way.',
                },
            },
            required: ['type', 'name', 'item'],
            additionalProperties: false,
        },
    },
    {
        name: 'delete_metadata_draft',
        description:
            'Discard one pending metadata draft. The published version, if any, is not touched. Pass '
            + '`package` to discard that package\'s draft of the item.',
        parameters: {
            type: 'object',
            properties: {
                type: TYPE_PARAMETER,
                name: { type: 'string', minLength: 1, description: 'The item\'s machine name.' },
                package: { type: 'string', minLength: 1, description: 'The id of the package whose draft to discard.' },
            },
            required: ['type', 'name'],
            additionalProperties: false,
        },
    },
]);

/** The publish judgement of a stored draft (`ObjectStackProtocolImplementation#draftPublishJudgement`). */
export interface OpenAuthoringDraftJudgement {
    refusals: RuntimeAuthoringIssue[];
    advisories: RuntimeAuthoringIssue[];
}

/** The protocol calls this door makes, named structurally (a host may fill the slot partially). */
export type OpenAuthoringProtocol = Partial<Pick<MetadataProtocol, 'getMetaTypes' | 'getMetaItems' | 'getMetaItem' | 'saveMetaItem' | 'deleteMetaItem'>> & {
    listDrafts?(request: { packageId?: string; type?: string }): Promise<ListDraftsResponse>;
    /** The metadata protocol's public draft verdict; with no `body`, it judges the stored draft at the address. */
    draftPublishJudgement?(draft: {
        type: string; name: string; packageId: string | null; member?: string;
        userTextLocales?: readonly (string | undefined)[];
        /** One map per pass: each package's publish closure is collected once, on its first draft. */
        packageClosures?: Map<string, Promise<unknown>>;
    }): Promise<OpenAuthoringDraftJudgement>;
};

/**
 * What the write tools need beyond the protocol, built per request by
 * {@link resolveOpenAuthoringInjection}; a registry handed none refuses every
 * write (fail closed).
 */
export interface OpenAuthoringWriter {
    /** The OAuth client the token was issued to, stated on the save as its `client`. */
    clientId?: string;
    /** The languages the verdict's user sentences are composed in (`userTextLocalesOf`). */
    userTextLocales: string[];
    /** The walled refusal for a write of `type` (`walledCatalogWriteVerdict`). */
    writeVerdict(type: string): Promise<{ allowed: true } | { allowed: false; code: ErrorCode; message: string; status: number }>;
    /**
     * [ADR-0161 K4, guard two] The refusal of a `knowledge_source` save
     * (`authoredKnowledgeSourceRefusal`, judged for the admitted human), or
     * `undefined` when the save may go on. A save is refused when its author
     * may not themselves search what it would index, and when no knowledge
     * service serves the request's environment. Every other type answers
     * `undefined`.
     */
    itemSaveRefusal(type: string, item: unknown): Promise<{ code: ErrorCode; message: string; status: number } | undefined>;
}

/**
 * The `/meta` read gates' ports for one protocol, with the admitted human as
 * the caller. Built by {@link resolveOpenAuthoringInjection}; a registry
 * handed none refuses every read (fail closed).
 */
export type OpenAuthoringReadGateSources = (protocol: OpenAuthoringProtocol) => MetaItemReadGateSources;

/**
 * The per-call context the MCP runtime stamps on every authoring call
 * (`McpAuthoringToolContext` in `@objectstack/mcp`), named structurally as
 * this package names every MCP shape: it takes no dependency on that package.
 * `in_process` is the context `createInProcessAuthoringRegistry` stamps on its
 * own calls (`../in-process-authoring.ts`); the registry reads only
 * `principal.userId`.
 */
export interface OpenAuthoringCallContext {
    door: 'mcp' | 'in_process';
    principal: { userId: string };
    environmentId?: string;
}

/** One tool call, as the MCP runtime hands it to an authoring registry. */
export interface OpenAuthoringToolCall {
    toolCallId: string;
    toolName: string;
    input: unknown;
}

/** One tool result, as the MCP runtime reads it back (`formatToolOutput` reads `output.value`). */
export interface OpenAuthoringToolResult {
    type: 'tool-result';
    toolCallId: string;
    toolName: string;
    output: { type: 'text'; value: string };
    isError?: boolean;
}

/** The registry half of `McpAuthoringInjection`. */
export interface OpenAuthoringRegistry {
    getAll(): AIToolDefinition[];
    execute(toolCall: OpenAuthoringToolCall, context: OpenAuthoringCallContext): Promise<OpenAuthoringToolResult>;
}

/** What `handleHttpRequest` receives as `authoring` (`McpAuthoringInjection`). */
export interface OpenAuthoringInjection {
    registry: OpenAuthoringRegistry;
    principal: { userId: string; organizationId?: string; clientId?: string; scopes: readonly string[] };
    environmentId?: string;
}

/**
 * The open authoring injection for this request, or `undefined` when none is
 * owed: a grant without `metadata:write` (an API key and a session carry no
 * grant), or an envelope with no `userId`. A token whose user is not admitted
 * still gets the injection, with a registry that lists nothing and refuses
 * every call: one verdict, read by both.
 */
export async function resolveOpenAuthoringInjection(
    deps: DomainHandlerDeps,
    context: HttpProtocolContext,
    grantedScopes: readonly string[] | undefined,
): Promise<OpenAuthoringInjection | undefined> {
    if (!Array.isArray(grantedScopes) || !grantedScopes.includes(MCP_OAUTH_SCOPE_METADATA_WRITE)) return undefined;
    const ec: any = context.executionContext;
    const userId = typeof ec?.userId === 'string' && ec.userId.length > 0 ? (ec.userId as string) : undefined;
    // Fail closed: a token principal with no user has no human whose grant to read.
    if (!userId) return undefined;
    const organizationId = typeof ec?.tenantId === 'string' && ec.tenantId.length > 0 ? (ec.tenantId as string) : undefined;
    const clientId = typeof ec?.performedBy?.clientId === 'string' ? (ec.performedBy.clientId as string) : undefined;

    const { registry } = await buildOpenAuthoringRegistry(deps, context, { userId, organizationId, clientId, surface: 'mcp', grantedScopes });
    return {
        registry,
        principal: {
            userId,
            ...(organizationId ? { organizationId } : {}),
            ...(clientId ? { clientId } : {}),
            scopes: [...grantedScopes],
        },
        ...(context.environmentId !== undefined ? { environmentId: context.environmentId } : {}),
    };
}

/**
 * The authoring surface a registry's draft saves state
 * (`MetadataAuthoringSurfaceSchema`): `mcp` for the MCP door, `copilot` for
 * the in-process entry, the published value for an AI assistant's tool
 * writing on a person's behalf, which only an in-process caller may state.
 */
export type OpenAuthoringSurface = Extract<MetadataAuthoringSurface, 'mcp' | 'copilot'>;

/**
 * The one assembly both entries call, over a request already placed in its
 * environment: the human admitted by {@link resolveHumanReader}, then the
 * registry over that verdict, with the read gates and the writer built for
 * that human. The MCP door ({@link resolveOpenAuthoringInjection}) passes its
 * `/mcp` request and `surface: 'mcp'`; the in-process entry
 * (`../in-process-authoring.ts`) passes the request the dispatcher's own
 * placement step placed for it and `surface: 'copilot'`. So both read the same
 * services, the same way, and one implementation answers both.
 */
export async function buildOpenAuthoringRegistry(
    deps: DomainHandlerDeps,
    context: HttpProtocolContext,
    principal: {
        userId: string;
        organizationId: string | undefined;
        /** The OAuth client an MCP token was issued to; an in-process caller has none. */
        clientId: string | undefined;
        surface: OpenAuthoringSurface;
        /** The OAuth grant's scopes on the MCP door ({@link createOpenAuthoringRegistry}'s `grantedScopes`); none in process. */
        grantedScopes?: readonly string[];
    },
): Promise<{ registry: OpenAuthoringRegistry; admitted: boolean }> {
    const { userId, organizationId, clientId, surface, grantedScopes } = principal;
    const reader = await resolveHumanReader(deps, context, userId, organizationId, surface);
    const admitted = reader !== undefined;
    return {
        admitted,
        registry: createOpenAuthoringRegistry({
            admitted,
            userId,
            getProtocol: async () => (await deps.resolveService(context, 'protocol', context.environmentId)) as OpenAuthoringProtocol | undefined,
            getAutomation: async () => {
                try {
                    return await deps.resolveService(context, 'automation', context.environmentId);
                } catch {
                    return undefined;
                }
            },
            ...(reader ? { readGate: openReadGateSources(deps, context, reader), writer: openWriter(deps, context, clientId, reader) } : {}),
            logger: deps.logger,
            surface,
            ...(grantedScopes ? { grantedScopes } : {}),
        }),
    };
}

/**
 * The human the token was issued to (in process: the signed-in person), as
 * the `/meta` read gates read a caller,
 * when they hold `manage_metadata` in the organization the token's consent
 * bound; `undefined` when they do not, or when the grant resolution cannot be
 * read (no data engine, or a read that throws): a capability nobody could read
 * is not held.
 *
 * The caller is the human's own grants, never the agent envelope's: its
 * `systemPermissions` and permission sets are what the gates' audience and
 * `requiredPermissions` arms read. `mayWriteItem` is this door's save answer,
 * the one `metaWriteCapabilityVerdict` just gave, as the `/meta` save door
 * gives it.
 */
async function resolveHumanReader(
    deps: DomainHandlerDeps,
    context: HttpProtocolContext,
    userId: string,
    organizationId: string | undefined,
    surface: OpenAuthoringSurface,
): Promise<MetaReadGateCaller | undefined> {
    try {
        const ql = (await deps.getObjectQL(context, context.environmentId))
            ?? (await deps.resolveService(context, 'objectql', context.environmentId));
        if (!ql) throw new Error('no data engine to resolve the user\'s grants from');
        const grants = await resolveUserAuthzGrants(ql, userId, organizationId ? { tenantId: organizationId } : {});
        // The human's own grant, never the request envelope's: `isSystem` is not
        // passed, and an agent envelope's system permissions are not read.
        if (!metaWriteCapabilityVerdict({ systemPermissions: grants.systemPermissions, operation: 'save' }).allowed) return undefined;
        return {
            // The enforcement context the resolver describes for this user
            // (organization reach, email, posture, audience), as REST's
            // `/security/explain` hands its caller's: `explain` and its by-id
            // record read evaluate policies on it. The fields below are the
            // gates' own and win.
            ...contextOfUserGrants(userId, grants),
            userId,
            ...(organizationId ? { tenantId: organizationId } : {}),
            positions: grants.positions,
            permissions: grants.permissions,
            ...(grants.permissionSetAddresses ? { permissionSetAddresses: grants.permissionSetAddresses } : {}),
            systemPermissions: grants.systemPermissions,
            principalKind: grants.principalKind ?? 'human',
            isSystem: false,
            mayWriteItem: true,
        };
    } catch (error) {
        // A functional degradation (the authoring tools are not listed, and
        // nothing claims to have persisted), so `warn`.
        (deps.logger ?? console).warn?.(
            surface === 'mcp'
                ? '[MCP] The authoring tools are not served on this request: the user\'s metadata permission could not be read.'
                : '[authoring] The in-process authoring tools are not served: the user\'s metadata permission could not be read.',
            { error: error instanceof Error ? error.message : String(error) },
        );
        return undefined;
    }
}

/**
 * The write tools' per-request inputs. The walled refusal is the one every
 * `/meta` write door asks (`walledCatalogWriteVerdict`), on the posture this
 * transport reads; a posture that cannot be read refuses the write `503`,
 * never a permit. The caller's posture rung is the request envelope's, as the
 * `/meta` doors and the MCP `import_object` tool read it.
 *
 * [ADR-0161 K4, guard two] `itemSaveRefusal` judges a `knowledge_source` save
 * for the admitted HUMAN (`reader`, the caller `resolveHumanReader` admitted):
 * their grants, never the request envelope's.
 */
function openWriter(
    deps: DomainHandlerDeps,
    context: HttpProtocolContext,
    clientId: string | undefined,
    reader: MetaReadGateCaller,
): OpenAuthoringWriter {
    const ec: any = context.executionContext;
    return {
        ...(clientId ? { clientId } : {}),
        userTextLocales: userTextLocalesOf(ec),
        async writeVerdict(type) {
            let tenancyPosture: Awaited<ReturnType<typeof readEffectiveTenancyPosture>>;
            try {
                tenancyPosture = await readEffectiveTenancyPosture(deps, context);
            } catch {
                return {
                    allowed: false,
                    code: SERVICE_UNAVAILABLE,
                    message: 'This environment\'s tenancy posture could not be read, so no metadata is written. Nothing was saved or discarded; try again.',
                    status: 503,
                };
            }
            const walled = walledCatalogWriteVerdict({ type, tenancyPosture, isSystem: ec?.isSystem === true, callerPosture: ec?.posture });
            return walled.allowed ? { allowed: true } : { allowed: false, code: PERMISSION_DENIED, message: walled.message, status: 403 };
        },
        async itemSaveRefusal(type, item) {
            const refused = await authoredKnowledgeSourceRefusal({
                type,
                item,
                // The human the door admitted: their grants, never the envelope's.
                executionContext: reader,
                // The classified lookup (`resolveKnowledgeServiceForSave`): an
                // absent service, and a registration with no instance in this
                // scope, are each refused `503` with their own sentence; a
                // registered one that cannot be resolved rejects and the
                // predicate answers `503`.
                resolveKnowledgeService: () => resolveKnowledgeServiceForSave(deps, context),
            });
            if (!refused) return undefined;
            return {
                // A 403 is spelled in this door's vocabulary; any other verdict
                // keeps its own ADR-0112 code, so a `400 VALIDATION_ERROR` (a
                // source that names no adapter where none can hold it,
                // ADR-0161 K4) arrives as one, as on the REST door.
                code: refused.status === 403 ? PERMISSION_DENIED : (refused.code as ErrorCode),
                message: refused.message,
                status: refused.status,
            };
        },
    };
}

/** Where the app gate's nav-servability prune log records what it has already said, for this door. */
const NAV_PRUNE_LOGGED = new Set<string>();

/**
 * The read gates' ports for this request, the I/O the runtime `/meta` domain
 * hands the same gates, with `caller` in place of the request's envelope. Only
 * I/O: every verdict is the gate's.
 */
function openReadGateSources(
    deps: DomainHandlerDeps,
    context: HttpProtocolContext,
    caller: MetaReadGateCaller,
): OpenAuthoringReadGateSources {
    return (protocol) => ({
        resolveCaller: async () => caller,
        resolveSecurityService: () => deps.resolveService(context, 'security'),
        // `undefined` when the protocol has no list read: an unreadable input,
        // which the gates refuse on, never an empty one.
        listMetaItems: (type) => (typeof protocol.getMetaItems === 'function' ? protocol.getMetaItems({ type }) : undefined),
        serviceProbe: () => async (name: string) => {
            try {
                return (await deps.resolveService(context, name)) != null;
            } catch {
                return false;
            }
        },
        navPruneLogged: NAV_PRUNE_LOGGED,
        resolveMessageTranslator: async () => {
            let i18n: { t?: unknown } | null | undefined;
            try {
                i18n = await deps.resolveService(context, 'i18n');
            } catch {
                return undefined;
            }
            if (!i18n || typeof i18n.t !== 'function') return undefined;
            const t = i18n.t as (key: string, locale: string, params?: Record<string, unknown>) => string;
            return (key, locale, params) => t.call(i18n, key, locale, params);
        },
        // [#45077] `caller` is the human's grants alone and names no language;
        // the request's own envelope does, and a refusal is worded in it.
        requestLocale: () => context.executionContext?.locale,
    });
}

/**
 * The registry over one admission verdict. Exported for its pins; the door
 * builds it through {@link resolveOpenAuthoringInjection}.
 */
export function createOpenAuthoringRegistry(opts: {
    admitted: boolean;
    userId: string;
    getProtocol: () => Promise<OpenAuthoringProtocol | undefined>;
    /**
     * [#36856] The automation service, whose reading says whether a flow runs
     * now (`flowRuntimeStateOf`); without it a flow's answer carries no
     * `runtimeState`, which reads as unknown.
     */
    getAutomation?: () => Promise<unknown>;
    /** The `/meta` read gates' ports; without them every read is refused. */
    readGate?: OpenAuthoringReadGateSources;
    /** The write tools' inputs; without them every write is refused. */
    writer?: OpenAuthoringWriter;
    logger?: { warn?: (...args: unknown[]) => void };
    /**
     * The surface every draft save states: `mcp` (the default, the MCP door)
     * or `copilot` (the in-process entry). It also picks the sentence a caller
     * the verdict did not admit is refused with, and the warnings' prefix.
     */
    surface?: OpenAuthoringSurface;
    /**
     * On the `mcp` surface, the scopes the OAuth grant names. `metadata:write`
     * is a tool-surface grant, not a data grant, so `describe_object_access`
     * serves people and record facts there (a person's verdict, a record's,
     * holder counts) only when the grant also names `data:read`; absent reads
     * as not named. Not read in process, where no token stands between the
     * person and their own reads.
     */
    grantedScopes?: readonly string[];
}): OpenAuthoringRegistry {
    const { admitted, userId, getProtocol, getAutomation, readGate, writer } = opts;
    const surface: OpenAuthoringSurface = opts.surface ?? 'mcp';
    const logPrefix = surface === 'mcp' ? '[MCP]' : '[authoring]';
    /** The packages this registry saw an `app` item in: `menuAdvisory` reads nothing for them. */
    const packagesWithApp = new Set<string>();
    return {
        getAll: () => (admitted ? [...READ_TOOLS, ...WRITE_TOOLS] : []),
        async execute(toolCall, context) {
            const answer = (body: unknown): OpenAuthoringToolResult => ({
                type: 'tool-result',
                toolCallId: toolCall.toolCallId,
                toolName: toolCall.toolName,
                // Written without indentation: the reader is a model, and an answer stays
                // in its window for the rest of the turn.
                output: { type: 'text', value: JSON.stringify(body) },
            });
            const refuse = (code: ErrorCode, message: string, status: number, issues?: unknown[]): OpenAuthoringToolResult => ({
                ...answer({ error: { code, message, status, ...(issues ? { issues } : {}) } }),
                isError: true,
            });

            // The same verdict the listing read, and the same user it was taken for.
            if (!admitted || context?.principal?.userId !== userId) {
                return refuse(
                    PERMISSION_DENIED,
                    surface === 'mcp'
                        ? 'The authoring tools need the `metadata:write` scope on your connection and the `manage_metadata` capability on your own account.'
                        : 'The authoring tools need the `manage_metadata` capability on your own account.',
                    403,
                );
            }

            const input = (toolCall.input && typeof toolCall.input === 'object' ? toolCall.input : {}) as Record<string, unknown>;
            const state = input.state;
            if (state !== undefined && !STATES.includes(state as ReadState)) {
                return refuse(VALIDATION_ERROR, '`state` is `active` or `draft`.', 400);
            }

            const protocol = await getProtocol();
            // Fail closed: a registry with no read gate cannot judge what this
            // caller may read, so it reads nothing.
            if (typeof readGate !== 'function') {
                return refuse(PERMISSION_DENIED, 'The authoring tools cannot judge what your account may read on this request.', 403);
            }
            /** The `/meta` item gate, as the doors that serve a stored version for authoring run it. */
            const itemGate = (type: string, name: string, stored: unknown) =>
                createMetaItemReadGate(readGate(protocol ?? {}), type, name, [stored], STORED_VERSION_DOOR_POLICY)(stored);
            try {
                switch (toolCall.toolName) {
                    case 'list_metadata_items': {
                        if (typeof protocol?.getMetaItems !== 'function') return unavailable();
                        const type = canonicalTypeOf(input.type);
                        if (!type) return refuse(VALIDATION_ERROR, 'Name the metadata type as `type`.', 400);
                        const contractPath = input.contractPath;
                        if (contractPath !== undefined) {
                            if (input.contract !== true) {
                                return refuse(VALIDATION_ERROR, '`contractPath` drills into the contract: send it with `contract: true`.', 400);
                            }
                            if (typeof contractPath !== 'string' || (contractPath !== '' && !contractPath.startsWith('/'))) {
                                return refuse(VALIDATION_ERROR, '`contractPath` is a JSON Pointer into the type\'s schema, such as `/properties/fields`.', 400);
                            }
                        }
                        const typeRefused = await typeReadRefusal(type);
                        if (typeRefused) return typeRefused;
                        // A type the platform does not declare and this deployment holds
                        // nothing under is refused, as the `/meta` list refuses it, rather
                        // than answered an empty list.
                        await refuseUnknownMetaListType(protocol, type);
                        const contract = input.contract === true ? await typeContractOf(protocol, type, contractPath as string | undefined) : undefined;
                        if (contract === null) return unavailable();
                        if (contract && 'unresolved' in contract) return refuse(VALIDATION_ERROR, contract.unresolved, 400);
                        // A drilled part is a follow-up to a `contract: true` read that
                        // listed the items already, so the listing is not read or sent again.
                        if (contract && contractPath !== undefined) return answer({ type, contract });
                        // `state: "draft"` reads the draft-overlaid list and keeps its
                        // drafts, rather than `listDrafts({ type })`: the list gate
                        // below judges each item's BODY (its `requiredPermissions`,
                        // a doc's audience), and a draft row carries none.
                        const listed = await protocol.getMetaItems({
                            type,
                            ...(state === 'active' ? {} : { previewDrafts: true }),
                        });
                        // What the `/meta` list withholds from this human is not listed.
                        const kept = await createMetaListReadGate(readGate(protocol), type)(
                            Array.isArray(listed?.items) ? listed.items : [],
                        );
                        const items = kept
                            .map((item) => summaryOf(item, type))
                            .filter((item) => state !== 'draft' || item.draft);
                        return answer({ type: listed?.type ?? type, count: items.length, items, ...(contract ? { contract } : {}) });
                    }
                    case 'get_metadata_item': {
                        if (typeof protocol?.getMetaItem !== 'function') return unavailable();
                        const type = canonicalTypeOf(input.type);
                        const name = requiredString(input.name);
                        if (!type || !name) return refuse(VALIDATION_ERROR, 'Name the item as `type` and `name`.', 400);
                        const pkg = input.package === undefined ? undefined : requiredString(input.package);
                        if (input.package !== undefined && !pkg) return refuse(VALIDATION_ERROR, '`package` is a package id.', 400);
                        // [#42666] Every read below names the same package, so the
                        // served item and its token are read at one address.
                        const address = { type, name, ...(pkg ? { packageId: pkg } : {}) };
                        const typeRefused = await typeReadRefusal(type);
                        if (typeRefused) return typeRefused;
                        // [#38982] A read without `state` serves the pending draft
                        // where one exists and the published item otherwise, through
                        // the protocol's `previewDrafts` read, which answers no
                        // `version`: no one lifecycle's token describes it. So the
                        // token of each lifecycle is read here, by the strict read a
                        // `state` read makes, and the answer below carries the one of
                        // the lifecycle the served item came from. The tokens are read
                        // BEFORE the served item, never after: a change in between
                        // leaves the token older than what was served, and a save
                        // pinned to it is refused naming the current version. Read
                        // after, a newer token would pin a save to content the caller
                        // never saw. A draft that is published, discarded or first
                        // saved in between leaves no token of the served lifecycle,
                        // and the answer then carries none.
                        let servedTokens: { draft?: unknown; active?: unknown } | undefined;
                        if (state === undefined) {
                            let pending: { item?: unknown; version?: unknown } | undefined;
                            try {
                                pending = await protocol.getMetaItem({ ...address, state: 'draft' });
                            } catch (error) {
                                // No pending draft: the strict draft read's 404.
                                if ((error as { code?: unknown } | null)?.code !== 'NO_DRAFT') throw error;
                            }
                            if (pending?.item !== undefined && pending.item !== null) {
                                servedTokens = pending.version !== undefined ? { draft: pending.version } : {};
                            } else {
                                const published = await protocol.getMetaItem(address);
                                servedTokens = published?.version !== undefined ? { active: published.version } : {};
                            }
                        }
                        const read = await protocol.getMetaItem({
                            ...address,
                            ...(state === 'draft' ? { state: 'draft' as const } : state === 'active' ? {} : { previewDrafts: true }),
                        });
                        const notFound = () => refuse(RESOURCE_NOT_FOUND, `No '${type}' item named '${name}' in ${pkg ? `package '${pkg}'` : 'this environment'}.`, 404);
                        const stored = read?.item;
                        if (stored === undefined || stored === null) return notFound();
                        // The `/meta` item gate, as the doors that serve a stored version
                        // for authoring run it. `absent` is the not-found answer itself
                        // (an unpublished app stays unobservable, ADR-0045 §3).
                        const verdict = await itemGate(type, name, stored);
                        if (verdict.kind === 'refuse') {
                            const { refusal } = verdict;
                            if (refusal.reason === 'absent') return notFound();
                            return refuse(refusal.code, refusal.message, refusal.status);
                        }
                        const item = verdict.document;
                        const draft = state === 'draft' || (item as { _draft?: unknown })._draft === true;
                        // A `state` read's own token; a read without `state`, the
                        // token read above of the lifecycle served, if one was.
                        const version = servedTokens === undefined
                            ? read.version
                            : draft ? servedTokens.draft : servedTokens.active;
                        // [#36856] A flow's switch is not in its definition: an admin
                        // who switched it off left `status: 'active'` on the item. The
                        // engine's reading rides beside the item, ahead of it, so a
                        // reply cut short still says it; read only after the gate
                        // admitted the item, so it tells nothing about one withheld.
                        const runtimeState = type === 'flow' && getAutomation
                            ? flowRuntimeStateOf(await getAutomation(), read.name ?? name)
                            : undefined;
                        return answer({
                            type: read.type ?? type,
                            name: read.name ?? name,
                            draft,
                            ...(version !== undefined ? { version } : {}),
                            ...(runtimeState ? { [FLOW_RUNTIME_STATE_KEY]: runtimeState } : {}),
                            item,
                        });
                    }
                    case 'list_drafts': {
                        if (typeof protocol?.listDrafts !== 'function') return unavailable();
                        const pkg = input.package === undefined ? undefined : requiredString(input.package);
                        if (input.package !== undefined && !pkg) return refuse(VALIDATION_ERROR, '`package` is a package id.', 400);
                        // ADR-0131 D6: no organization, as the `/meta` drafts list; every
                        // draft is saved environment-wide.
                        if (typeof protocol.draftPublishJudgement !== 'function' || typeof protocol.getMetaItem !== 'function') {
                            return unavailable();
                        }
                        // [#38965] The verdict budget runs from here: the list read spends it too.
                        const began = Date.now();
                        const listed = await protocol.listDrafts(pkg ? { packageId: pkg } : {});
                        const drafts = Array.isArray(listed?.drafts) ? listed.drafts : [];
                        // The list itself runs no item gate, as `/meta/_drafts` runs
                        // none: a row is the item's identity and its own label. Each
                        // verdict is read off the draft's BODY, so it is told only where
                        // the item gate admits the strict draft read for this human.
                        // Cost per draft: that strict read, which the item gate needs
                        // (it judges the served body, and the read folds its own verdict
                        // into `_diagnostics` as every `/meta` draft read does), and the
                        // judgement, which reads the row as stored (the bytes the publish
                        // judges; the served copy is not) and answers each finding whole.
                        // The closure a draft is judged against is its package's alone,
                        // so one map collects it once per package for the judgements.
                        const packageClosures = new Map<string, Promise<unknown>>();
                        // [#38965] That cost grows with a package's size, so a whole
                        // list of verdicts is bounded twice: at most
                        // LIST_DRAFTS_VERDICT_CAP drafts are judged, and none is
                        // started once LIST_DRAFTS_VERDICT_BUDGET_MS has passed. The
                        // most recently saved drafts are judged first (the ones the
                        // caller most likely just saved); a draft with no timestamp
                        // comes after every dated one, and ties keep the list's order.
                        // Verdicts run one after another: each reads the database,
                        // and running them side by side would multiply that load.
                        // Every draft is still listed, in the list's own order.
                        const recency = (draft: { updatedAt?: string | null }) => {
                            const at = typeof draft.updatedAt === 'string' ? Date.parse(draft.updatedAt) : Number.NaN;
                            return Number.isNaN(at) ? Number.NEGATIVE_INFINITY : at;
                        };
                        const order = drafts.map((_, index) => index)
                            .sort((a, b) => (recency(drafts[b]!) - recency(drafts[a]!)) || a - b);
                        const verdicts: Array<Awaited<ReturnType<typeof gatedDraftVerdict>> | undefined> = [];
                        // What `menuAdvisory` considers: the drafts judged below whose
                        // body the item gate admitted. A listed `app` draft settles its package.
                        const menuCandidates: MenuCandidate[] = [];
                        for (const draft of drafts) if (draft.type === 'app' && draft.packageId) packagesWithApp.add(draft.packageId);
                        let judged = 0;
                        let budgetSpent = false;
                        for (const index of order) {
                            if (judged >= LIST_DRAFTS_VERDICT_CAP) break;
                            if (Date.now() - began >= LIST_DRAFTS_VERDICT_BUDGET_MS) {
                                budgetSpent = true;
                                break;
                            }
                            verdicts[index] = await gatedDraftVerdict(protocol, drafts[index]!, packageClosures, menuCandidates);
                            judged += 1;
                        }
                        const unjudged = drafts.length - judged;
                        // A short reason on each row; the sentence that says how to
                        // get the rest is the answer's own, said once.
                        const notJudged = {
                            code: MAX_RECORDS_EXCEEDED,
                            message: budgetSpent
                                ? `Not judged: this call stopped starting verdicts after ${LIST_DRAFTS_VERDICT_BUDGET_MS / 1000} seconds.`
                                : `Not judged: one call judges at most ${LIST_DRAFTS_VERDICT_CAP} drafts.`,
                            status: 400,
                        };
                        // After the last verdict: the budget above bounds verdicts alone.
                        const menu = await menuAdvice(protocol, menuCandidates);
                        const rows = drafts.map((draft, index) => ({ ...draft, ...(verdicts[index] ?? { verdict: null, verdictWithheld: notJudged }) }));
                        // The counts ride ahead of the rows, so a reply cut short still says them.
                        return answer({
                            count: rows.length,
                            judged,
                            ...(unjudged > 0
                                ? {
                                    notJudged: `${unjudged} of ${rows.length} drafts were not judged (${budgetSpent
                                        ? `this call starts no verdict after ${LIST_DRAFTS_VERDICT_BUDGET_MS / 1000} seconds`
                                        : `one call judges at most ${LIST_DRAFTS_VERDICT_CAP} drafts`}, most recently saved first): `
                                        + 'they answer `verdict: null` with `verdictWithheld`. Pass `package` to list fewer drafts and judge those.',
                                }
                                : {}),
                            ...menu,
                            drafts: rows,
                        });
                    }
                    case 'save_metadata_draft': {
                        if (typeof protocol?.saveMetaItem !== 'function' || typeof protocol.draftPublishJudgement !== 'function') {
                            return unavailable();
                        }
                        if (!writer) return refuse(PERMISSION_DENIED, 'The authoring tools cannot write on this request.', 403);
                        // Folded once to the canonical singular, as the protocol folds a
                        // plural spelling, so the walled verdict, the save, the verdict and
                        // the review route all name the type the protocol writes.
                        const type = canonicalTypeOf(input.type);
                        const name = requiredString(input.name);
                        if (!type || !name) return refuse(VALIDATION_ERROR, 'Name the item as `type` and `name`.', 400);
                        const item = input.item;
                        if (!item || typeof item !== 'object' || Array.isArray(item)) {
                            return refuse(VALIDATION_ERROR, 'Send the item\'s full definition as `item`, an object.', 400);
                        }
                        const pkg = requiredString(input.package);
                        // Seat ruling D4: Studio's Changes review is per package.
                        if (!pkg) return refuse(VALIDATION_ERROR, await packageRequiredMessage(protocol, type), 400);
                        const ifMatch = input.ifMatch === undefined ? undefined : requiredString(input.ifMatch);
                        if (input.ifMatch !== undefined && !ifMatch) {
                            return refuse(VALIDATION_ERROR, '`ifMatch` is the `version` a read or a save answered.', 400);
                        }
                        // [#34774] The client's spec version, judged before anything is written.
                        const specVerdict = clientSpecVersionVerdict(input.clientSpecVersion);
                        if (specVerdict.refusal) return refuse(VALIDATION_ERROR, specVerdict.refusal, 400);
                        const advised = specVerdict.advisory ? { specVersionAdvisory: specVerdict.advisory } : {};
                        // The `/meta` type-level write admission, before anything is written.
                        const typeWriteRefused = await typeAdmission('PUT', type);
                        if (typeWriteRefused) return refuse(typeWriteRefused.code, typeWriteRefused.message, typeWriteRefused.status);
                        const walled = await writer.writeVerdict(type);
                        if (!walled.allowed) return refuse(walled.code, walled.message, walled.status);
                        // [ADR-0161 K4, guard two] Source admission at save, for the human.
                        const itemRefused = await writer.itemSaveRefusal(type, item);
                        if (itemRefused) return refuse(itemRefused.code, itemRefused.message, itemRefused.status);
                        // Built field by field: `item` is data, never a channel, so no
                        // `force`, `mode` or `writeFace` rides in through it.
                        const saved = await protocol.saveMetaItem({
                            type,
                            name,
                            item,
                            packageId: pkg,
                            mode: 'draft',
                            surface,
                            ...(writer.clientId ? { client: { id: writer.clientId } } : {}),
                            // The face of a door with no `force` and a structured issues channel.
                            writeFace: 'meta-dispatch',
                            ...(ifMatch ? { parentVersion: ifMatch } : {}),
                            actor: userId,
                            userTextLocales: writer.userTextLocales,
                        });
                        const identity = {
                            type,
                            name,
                            package: pkg,
                            state: (saved as { state?: unknown } | undefined)?.state ?? 'draft',
                            ...((saved as { version?: unknown } | undefined)?.version !== undefined ? { version: (saved as { version?: unknown }).version } : {}),
                        };
                        if (type === 'app') packagesWithApp.add(pkg);
                        const review = reviewRoutes(pkg, type, name);
                        // The verdict is a read of the stored draft: told only where the
                        // `/meta` type-level read admission admits this human.
                        const typeReadRefused = await typeAdmission('read', type);
                        if (typeReadRefused) {
                            return answer({ saved: identity, verdict: null, verdictWithheld: typeReadRefused, review, ...advised });
                        }
                        const menuCandidates = opensFromMenu(type, item) ? [{ packageId: pkg, type, name }] : [];
                        let judgement: OpenAuthoringDraftJudgement;
                        try {
                            judgement = await protocol.draftPublishJudgement({ type, name, packageId: pkg, userTextLocales: writer.userTextLocales });
                        } catch (error) {
                            // The draft is saved; only its verdict is missing, and the
                            // reply says so rather than reading as a refused save.
                            return answer({ saved: identity, verdict: null, verdictError: verdictErrorOf(error), review, ...advised, ...await menuAdvice(protocol, menuCandidates) });
                        }
                        return answer({ saved: identity, verdict: verdictOf(judgement), review, ...advised, ...await menuAdvice(protocol, menuCandidates) });
                    }
                    case 'delete_metadata_draft': {
                        if (typeof protocol?.deleteMetaItem !== 'function') return unavailable();
                        if (!writer) return refuse(PERMISSION_DENIED, 'The authoring tools cannot write on this request.', 403);
                        const type = canonicalTypeOf(input.type);
                        const name = requiredString(input.name);
                        if (!type || !name) return refuse(VALIDATION_ERROR, 'Name the draft as `type` and `name`.', 400);
                        const pkg = input.package === undefined ? undefined : requiredString(input.package);
                        if (input.package !== undefined && !pkg) return refuse(VALIDATION_ERROR, '`package` is a package id.', 400);
                        const typeWriteRefused = await typeAdmission('DELETE', type);
                        if (typeWriteRefused) return refuse(typeWriteRefused.code, typeWriteRefused.message, typeWriteRefused.status);
                        const walled = await writer.writeVerdict(type);
                        if (!walled.allowed) return refuse(walled.code, walled.message, walled.status);
                        // `state: 'draft'`: the pending draft only, never an active item.
                        await protocol.deleteMetaItem({ type, name, state: 'draft', ...(pkg ? { packageId: pkg } : {}), actor: userId });
                        if (type === 'app') packagesWithApp.clear();
                        return answer({ discarded: { type, name, package: pkg ?? null } });
                    }
                    case 'describe_object_access': {
                        const object = requiredString(input.object);
                        if (!object) return refuse(VALIDATION_ERROR, 'Name the object as `object`, its machine name.', 400);
                        const personId = input.userId === undefined ? undefined : requiredString(input.userId);
                        if (input.userId !== undefined && !personId) return refuse(VALIDATION_ERROR, '`userId` is a user id.', 400);
                        const recordId = input.recordId === undefined ? undefined : requiredString(input.recordId);
                        if (input.recordId !== undefined && !recordId) return refuse(VALIDATION_ERROR, '`recordId` is a record id.', 400);
                        // An object's access is read off its definition's grants: the
                        // `object` type's own read admission applies, as on `get_metadata_item`.
                        const typeRefused = await typeReadRefusal('object');
                        if (typeRefused) return typeRefused;
                        const reply = await objectAccessReply(readGate(protocol ?? {}), {
                            object,
                            ...(personId ? { userId: personId } : {}),
                            ...(recordId ? { recordId } : {}),
                            ...(writer?.userTextLocales[0] ? { locale: writer.userTextLocales[0] } : {}),
                            peopleReads: surface !== 'mcp' || (opts.grantedScopes ?? []).includes(MCP_OAUTH_SCOPE_DATA_READ),
                        }, (message, meta) => (opts.logger ?? console).warn?.(`${logPrefix} describe_object_access: ${message}`, meta));
                        if (reply.whollyRefused) {
                            const first = reply.body.notRead[0]!;
                            return refuse(first.code as ErrorCode, first.message, first.status, reply.body.notRead);
                        }
                        return answer(reply.body);
                    }
                    default:
                        return refuse(VALIDATION_ERROR, `'${toolCall.toolName}' is not one of this registry's tools.`, 400);
                }
            } catch (error) {
                return refusalFromThrown(error);
            }

            /**
             * The `/meta` type-level read admission (`metaTypeReadRefusal`), asked
             * of the folded type with the human as the caller, before any read
             * of the protocol, on every `state`: a type whose own door requires
             * a capability the human lacks is refused here as every `/meta` read
             * refuses it, whether or not the named item exists.
             */
            async function typeReadRefusal(type: string): Promise<OpenAuthoringToolResult | undefined> {
                const refusal = await typeAdmission('read', type);
                return refusal ? refuse(refusal.code, refusal.message, refusal.status) : undefined;
            }

            /**
             * The `/meta` type-level admissions, read or write, with the human as
             * the caller: `metaTypeReadRefusal` for a read of a typed item (a draft's
             * body, the verdict read off it), `metaTypeWriteRefusal` for a draft save
             * (`PUT`) or discard (`DELETE`), as the `/meta` entry asks them of the
             * same verbs. `undefined` admits.
             */
            async function typeAdmission(
                kind: 'read' | 'PUT' | 'DELETE',
                type: string,
            ): Promise<{ code: ErrorCode; message: string; status: number } | undefined> {
                const caller = await readGate!(protocol ?? {}).resolveCaller();
                return kind === 'read' ? metaTypeReadRefusal('GET', type, caller) : metaTypeWriteRefusal(kind, type, caller);
            }

            function unavailable(): OpenAuthoringToolResult {
                return refuse(SERVICE_UNAVAILABLE, 'This environment serves no metadata protocol this tool can use.', 503);
            }

            /**
             * `menuAdvisory`, or nothing. One read of the apps with their drafts
             * in place of the published versions, only for a package not known
             * to hold an app; then, only when the sentence is about to be said,
             * one of the installed packages, which says whether the package is
             * switched on and what it declares itself to be. That list is read
             * as the missing-package refusal reads it, and nothing of it is told.
             * A read that is refused or fails, or an answer with no list, says
             * nothing: the reply it rides on stands without it.
             */
            async function menuAdvice(p: OpenAuthoringProtocol, candidates: readonly MenuCandidate[]): Promise<{ menuAdvisory?: string }> {
                const asked = candidates.filter(({ packageId }) => !packagesWithApp.has(packageId) && mayOweAnApp(packageId));
                if (asked.length === 0 || typeof p.getMetaItems !== 'function') return {};
                try {
                    if (await typeAdmission('read', 'app')) return {};
                    const apps = (await p.getMetaItems({ type: 'app', previewDrafts: true }))?.items;
                    if (!Array.isArray(apps)) return {};
                    for (const holder of packagesHoldingAnApp(apps)) packagesWithApp.add(holder);
                    const unopened = withoutMenu(asked, apps);
                    if (unopened.length === 0) return {};
                    const packages = (await p.getMetaItems({ type: 'package' }))?.items;
                    if (!Array.isArray(packages)) return {};
                    const menuAdvisory = menuAdvisoryOf(unopened, apps, packages);
                    return menuAdvisory ? { menuAdvisory } : {};
                } catch (error) {
                    (opts.logger ?? console).warn?.(`${logPrefix} ${toolCall.toolName}: the apps or the packages could not be read, so the reply says nothing about the menu`, {
                        error: error instanceof Error ? error.message : String(error),
                    });
                    return {};
                }
            }

            /** One draft's verdict, told where the item gate admits this human's strict draft read. */
            async function gatedDraftVerdict(
                p: OpenAuthoringProtocol,
                listed: { type: string; name: string; packageId?: string | null; member?: string },
                packageClosures: Map<string, Promise<unknown>>,
                menuCandidates: MenuCandidate[],
            ): Promise<{ verdict: ReturnType<typeof verdictOf> | null; verdictWithheld?: unknown; verdictError?: unknown }> {
                // The gate and the judgement read the canonical singular, folded by
                // the door's one helper; a row with no type keeps the row's own.
                const draft = { ...listed, type: canonicalTypeOf(listed.type) ?? listed.type };
                try {
                    // A type this human may not read: neither its body nor a verdict read off it.
                    const typeRefused = await typeAdmission('read', draft.type);
                    if (typeRefused) return { verdict: null, verdictWithheld: typeRefused };
                    // A package-unbound draft is read without a package: the strict
                    // draft read's own address resolution then names it.
                    // [#39001] The read folds its own publish verdict into
                    // `_diagnostics` against the same package closure as the
                    // judgement below, so it takes the same map: one collection
                    // per package for the whole list, not one per draft read.
                    const read = await p.getMetaItem!({
                        type: draft.type,
                        name: draft.name,
                        state: 'draft',
                        ...(draft.packageId ? { packageId: draft.packageId } : {}),
                        ...(draft.member !== undefined ? { member: draft.member } : {}),
                        packageClosures,
                    } as Parameters<NonNullable<OpenAuthoringProtocol['getMetaItem']>>[0]);
                    if (read?.item === undefined || read.item === null) {
                        return { verdict: null, verdictWithheld: { code: RESOURCE_NOT_FOUND, message: `No '${draft.type}' draft named '${draft.name}' is readable here.`, status: 404 } };
                    }
                    const gate = await itemGate(draft.type, draft.name, read.item);
                    if (gate.kind === 'refuse') {
                        const { refusal } = gate;
                        return {
                            verdict: null,
                            verdictWithheld: refusal.reason === 'absent'
                                ? { code: RESOURCE_NOT_FOUND, message: `No '${draft.type}' draft named '${draft.name}' is readable here.`, status: 404 }
                                : { code: refusal.code, message: refusal.message, status: refusal.status },
                        };
                    }
                    if (draft.packageId && opensFromMenu(draft.type, read.item) && !editsPublished(read.draftChanges)) {
                        menuCandidates.push({ packageId: draft.packageId, type: draft.type, name: draft.name });
                    }
                    const judgement = await p.draftPublishJudgement!({
                        type: draft.type,
                        name: draft.name,
                        packageId: draft.packageId ?? null,
                        ...(draft.member !== undefined ? { member: draft.member } : {}),
                        ...(writer ? { userTextLocales: writer.userTextLocales } : {}),
                        packageClosures,
                    });
                    return { verdict: verdictOf(judgement) };
                } catch (error) {
                    return { verdict: null, verdictError: verdictErrorOf(error) };
                }
            }

            /** A verdict that could not be reached: a coded refusal keeps its code; a fault is named without its text. */
            function verdictErrorOf(error: unknown): { code: string; message: string; status: number } {
                const code = (error as { code?: unknown } | null)?.code;
                const status = (error as { status?: unknown } | null)?.status;
                if (typeof code === 'string' && code.length > 0 && typeof status === 'number' && status < 500) {
                    return { code, message: error instanceof Error ? error.message : String(error), status };
                }
                (opts.logger ?? console).warn?.(`${logPrefix} ${toolCall.toolName}: the publish verdict could not be read`, {
                    error: error instanceof Error ? error.message : String(error),
                });
                return { code: INTERNAL_ERROR, message: 'The publish verdict could not be read.', status: 500 };
            }

            /**
             * A coded throw (the protocol's own refusals: an unknown type, a draft
             * that does not exist, a package-scoped refusal) keeps its code, status
             * and sentence. Anything else is a fault, answered without its text.
             */
            function refusalFromThrown(error: unknown): OpenAuthoringToolResult {
                const code = (error as { code?: unknown } | null)?.code;
                const status = (error as { status?: unknown } | null)?.status;
                if (typeof code === 'string' && code.length > 0 && typeof status === 'number' && status < 500) {
                    // The structured findings travel beside the message: the save
                    // states the `meta-dispatch` face, whose spec-validation refusal
                    // trims its message to a headline because the face carries
                    // `issues[]` (`specValidationFindings`), so they are relayed here.
                    const issues = (error as { issues?: unknown } | null)?.issues;
                    const message = error instanceof Error ? error.message : String(error);
                    // [#42666] A name several packages hold, read naming none: the
                    // protocol's sentence names the holders and its own doors'
                    // spelling of the remedy, so this tool's spelling is added.
                    const reason = (error as { refusal?: { reason?: unknown } } | null)?.refusal?.reason;
                    const remedy = toolCall.toolName === 'get_metadata_item' && input.package === undefined && reason === 'ambiguous-in-environment'
                        ? ' With `get_metadata_item`, pass the id of one of these packages as `package`.'
                        : '';
                    return refuse(code as ErrorCode, `${message}${remedy}`, status, Array.isArray(issues) ? issues : undefined);
                }
                (opts.logger ?? console).warn?.(`${logPrefix} ${toolCall.toolName} failed`, {
                    error: error instanceof Error ? error.message : String(error),
                });
                return refuse(
                    INTERNAL_ERROR,
                    toolCall.toolName === 'save_metadata_draft' ? 'Saving the draft failed.'
                        : toolCall.toolName === 'delete_metadata_draft' ? 'Discarding the draft failed.'
                            : 'Reading the metadata failed.',
                    500,
                );
            }
        },
    };
}

/** The person verbs `describe_object_access` asks `explain` for, in this order. */
const PERSON_OPERATIONS = ['read', 'create', 'update', 'delete'] as const;

/** One part `describe_object_access` could not read, and why. */
export interface ObjectAccessNotRead {
    /**
     * `access` (the per-set and per-position rows), `counts` (the holder
     * counts in them), `person` (the named person, every verb: a refusal, or a
     * token without `data:read`), or `person.<operation>` (one verb's fault).
     */
    part: string;
    code: string;
    message: string;
    status: number;
}

/** One verb of a person, as `explain` decided it. */
export interface ObjectAccessPersonVerdict {
    allowed: boolean;
    /** The layers that denied it, each with its own sentence, when `allowed` is false. */
    deniedBy?: Array<{ layer: string; detail: string }>;
    /** The layers that narrow it to fewer rows (record depth, sharing, row rules), when allowed. */
    narrowedBy?: string[];
    /**
     * With `recordId`: whether it is allowed on that record, and the layer that
     * decided. `allowed: false` with no `decidedBy` means the record was not
     * found, or the asker cannot read it (`explain` says no more than that).
     */
    record?: { recordId: string; allowed: boolean; decidedBy?: string };
}

/**
 * The body of `describe_object_access`, read as the admitted human
 * (`sources.resolveCaller()`, the caller the read gates read) from the
 * security service's own reads: `describeObjectAccess` for the per-set and
 * per-position rows, and `explain` for a named person, one operation at a time.
 * Nothing here computes access: every verdict is the service's, and its gates
 * are its own (`studio.access` for the rows, `manage_users` for a person other
 * than the caller).
 *
 * A part that is refused, not served, or fails is named in `notRead`, never
 * answered as no access (ADR-0049: a read that did not happen is not an empty
 * answer). `whollyRefused` is true when no part was read at all, so the door
 * answers a refusal rather than an empty success.
 */
export async function objectAccessReply(
    sources: { resolveCaller(): Promise<MetaReadGateCaller | undefined>; resolveSecurityService(): Promise<unknown> },
    args: {
        object: string;
        userId?: string;
        recordId?: string;
        /** The request's locale, which the rows' labels are served in; omitted, the labels as authored. */
        locale?: string;
        /**
         * May people and record facts be told (a person's verdict, a record's,
         * holder counts)? `false` on an MCP token whose grant names no
         * `data:read`: the rows are still served, those parts are named in
         * `notRead`. Default `true`.
         */
        peopleReads?: boolean;
    },
    warn: (message: string, meta: Record<string, unknown>) => void,
): Promise<{ whollyRefused: boolean; body: Record<string, unknown> & { notRead: ObjectAccessNotRead[] } }> {
    const { object, userId, recordId, locale } = args;
    const peopleReads = args.peopleReads !== false;
    const scopeWithheld = (part: string, what: string): ObjectAccessNotRead => ({
        part,
        code: PERMISSION_DENIED,
        message: `This token's grant does not include \`${MCP_OAUTH_SCOPE_DATA_READ}\`, so ${what} not read. Connect with \`${MCP_OAUTH_SCOPE_DATA_READ}\` to read it.`,
        status: 403,
    });
    const caller = await sources.resolveCaller();
    // A service that could not be resolved is a fault, not an absence: each
    // part then reads as a server fault (and is warned), never as "not served".
    let resolveFault: { error: unknown } | undefined;
    const security = (await sources.resolveSecurityService().catch((error: unknown) => {
        resolveFault = { error };
        return undefined;
    })) as Partial<Pick<ISecurityService, 'describeObjectAccess' | 'explain'>> | undefined;
    const notRead: ObjectAccessNotRead[] = [];
    /** Names `part` in `notRead`; `true` when the error was the service's own refusal, `false` for a fault. */
    const failed = (part: string, error: unknown): boolean => {
        const code = (error as { code?: unknown } | null)?.code;
        const status = (error as { status?: unknown } | null)?.status;
        if (typeof code === 'string' && code !== '' && typeof status === 'number' && status < 500) {
            notRead.push({ part, code, message: error instanceof Error ? error.message : String(error), status });
            return true;
        }
        warn('a read failed', { part, error: error instanceof Error ? error.message : String(error) });
        notRead.push({ part, code: INTERNAL_ERROR, message: 'This part could not be read because of a server fault.', status: 500 });
        return false;
    };

    let access: ObjectAccess | undefined;
    if (resolveFault !== undefined) {
        failed('access', resolveFault.error);
    } else if (typeof security?.describeObjectAccess !== 'function') {
        notRead.push({
            part: 'access',
            code: SERVICE_UNAVAILABLE,
            message: 'This environment\'s security service does not describe access per object, so the permission sets and positions were not read.',
            status: 503,
        });
    } else {
        try {
            access = await security.describeObjectAccess(object, (locale ? { ...caller, locale } : caller) as never);
        } catch (error) {
            failed('access', error);
        }
    }
    if (access && !peopleReads) {
        // The rows are metadata; how many people hold each is not.
        access = {
            ...access,
            permissionSets: access.permissionSets.map((row) => ({ ...row, holderCount: null, directHolderCount: null })),
            positions: access.positions.map((row) => ({ ...row, holderCount: null })),
        };
        notRead.push(scopeWithheld('counts', 'how many people hold each set and position was'));
    }

    let person: Record<string, unknown> | undefined;
    if (userId !== undefined || recordId !== undefined) {
        if (!peopleReads) {
            notRead.push(scopeWithheld('person', recordId !== undefined ? 'the person\'s and the record\'s access were' : 'the person\'s access was'));
        } else if (resolveFault !== undefined) {
            // The same fault the `access` part named and warned: named again, said once.
            notRead.push({ part: 'person', code: INTERNAL_ERROR, message: 'This part could not be read because of a server fault.', status: 500 });
        } else if (typeof security?.explain !== 'function') {
            notRead.push({ part: 'person', code: SERVICE_UNAVAILABLE, message: 'This environment\'s security service explains no access, so the person\'s verdict was not read.', status: 503 });
        } else {
            const verbs: Record<string, ObjectAccessPersonVerdict> = {};
            let principal: ExplainDecision['principal'] | undefined;
            for (const operation of PERSON_OPERATIONS) {
                try {
                    const decision = await security.explain({
                        object,
                        operation,
                        ...(userId !== undefined ? { userId } : {}),
                        ...(recordId !== undefined ? { recordId } : {}),
                    }, caller as never);
                    principal ??= decision.principal;
                    verbs[operation] = personVerdictOf(decision);
                } catch (error) {
                    // A refusal (the person may not be explained by this asker, or
                    // does not exist) holds for every verb: named once, as `person`.
                    if (failed(`person.${operation}`, error)) {
                        notRead[notRead.length - 1]!.part = 'person';
                        break;
                    }
                }
            }
            if (Object.keys(verbs).length > 0) {
                person = {
                    userId: principal?.userId ?? userId ?? (typeof caller?.userId === 'string' ? caller.userId : null),
                    positions: principal?.positions ?? [],
                    permissionSets: principal?.permissionSets ?? [],
                    verbs,
                };
            }
        }
    }

    const body = {
        object,
        ...(access
            ? {
                registered: access.registered,
                ...(access.registered ? {} : { hint: unregisteredObjectHint(object) }),
                organizationId: access.organizationId,
                permissionSets: access.permissionSets,
                positions: access.positions,
            }
            : {}),
        ...(person ? { person } : {}),
        notRead,
    };
    return { whollyRefused: !access && !person, body };
}

/**
 * The next step beside `registered: false`. It names no object: a near match
 * could be one the caller may not read, and the two lists it points at each
 * apply their own read rules to the caller. Both are named because a host may offer
 * this read without `list_metadata_items` (an in-app assistant's first turn),
 * and a `metadata:write` token has no `list_objects`.
 */
function unregisteredObjectHint(object: string): string {
    return `No object is available in this environment under the machine name \`${object}\`, so this answer does not say who may `
        + 'access the object that was asked about. Look its machine name up in the object list (`list_objects`, or '
        + '`list_metadata_items` with type `object`), matching the words the person used against the labels, then call '
        + '`describe_object_access` again with that name. Do not say that the object does not exist before that list was read.';
}

/** One `explain` decision, as `describe_object_access` reports a person's verb. */
function personVerdictOf(decision: ExplainDecision): ObjectAccessPersonVerdict {
    const layers = Array.isArray(decision.layers) ? decision.layers : [];
    const record = decision.record;
    return {
        allowed: decision.allowed === true,
        ...(decision.allowed === true
            ? (() => {
                const narrowedBy = layers.filter((l) => l.verdict === 'narrows').map((l) => l.layer);
                return narrowedBy.length > 0 ? { narrowedBy } : {};
            })()
            : { deniedBy: layers.filter((l) => l.verdict === 'denies').map((l) => ({ layer: l.layer, detail: l.detail })) }),
        ...(record
            ? { record: { recordId: record.recordId, allowed: record.visible, ...(record.decidedBy ? { decidedBy: record.decidedBy } : {}) } }
            : {}),
    };
}

/**
 * [#35761] The most bytes a contract may take in a reply, measured as an
 * indented `{ contract }` ({@link contractReplyBytes}). 24 KiB: MCP clients commonly
 * cap one tool result near 25,000 tokens (Claude Code's default), and JSON
 * dense with punctuation tokenizes at about two bytes a token at worst, so a
 * capped contract stays near half that budget and leaves the rest for the
 * item list the first read carries. The served schemas of the most-written types are
 * far larger (`object` about 185 KB compact, `view` about 370 KB), which is
 * why the default answer is the lean form and the full schema is read one
 * `contractPath` at a time.
 */
export const CONTRACT_REPLY_BYTE_CAP = 24 * 1024;

/** A contract as `list_metadata_items` answers it. */
export type TypeContract = {
    /** `lean` is a one-level projection of the served schema; `full` is the served schema at `path`, verbatim. */
    form?: 'lean' | 'full';
    /** The JSON Pointer answered, on a `contractPath` read. */
    path?: string;
    schema: unknown;
    reason?: string;
    createSeed?: unknown;
    /** The answer at `path` is not the whole of it: it was cut to fit {@link CONTRACT_REPLY_BYTE_CAP}. */
    truncated?: true;
    note?: string;
};

/**
 * [#35761] One type's contract, read off the entry `getMetaTypes` answers
 * `GET /meta/types` with: no second converter. Without `path` the answer is
 * the lean form, a projection of that same served schema
 * ({@link leanSchemaOf}); with `path`, a JSON Pointer into it, the served
 * sub-schema there, verbatim, or its lean form marked `truncated` when the
 * full one would exceed {@link CONTRACT_REPLY_BYTE_CAP}. No answer exceeds the
 * cap. `null` when the protocol has no type listing; `{ unresolved }` names a
 * path that does not resolve. A type with no JSON Schema is answered
 * `schema: null` with the reason, never `{}`.
 */
async function typeContractOf(
    protocol: OpenAuthoringProtocol,
    type: string,
    path: string | undefined,
): Promise<TypeContract | { unresolved: string } | null> {
    if (typeof protocol.getMetaTypes !== 'function') return null;
    const listing = await protocol.getMetaTypes();
    const entry = listing?.entries?.find((e) => e?.type === type) as { schema?: unknown; createSeed?: unknown } | undefined;
    const schema = entry?.schema;
    const seed = entry?.createSeed !== undefined ? { createSeed: entry.createSeed } : {};
    if (!isSchemaRecord(schema) || Object.keys(schema).length === 0) {
        const reason = entry
            ? `The platform derives no JSON Schema for '${type}'. Read a published item of the type, and let the save validate yours.`
            : `This environment's type listing has no entry for '${type}', so no contract is served for it.`;
        if (path !== undefined) return { unresolved: `\`contractPath\` '${path}' has no schema to resolve in. ${reason}` };
        return { schema: null, reason, ...seed };
    }
    if (path === undefined) {
        return fitContract(LEAN_LEVELS.map((level, i) => ({
            form: 'lean',
            schema: leanSchemaOf(schema, '', level),
            ...seed,
            ...(i === 0 ? {} : { truncated: true as const, note: LEAN_CUT }),
        })), '');
    }
    const resolved = resolveContractPath(schema, path);
    if ('unresolved' in resolved) return { unresolved: `\`contractPath\` '${path}' does not resolve in the '${type}' schema: ${resolved.unresolved}` };
    const { node, kind } = resolved;
    const lean = (level: LeanLevel) => kind === 'map' && isSchemaRecord(node)
        ? Object.fromEntries(Object.entries(node).map(([k, v]) => [k, descriptorOf(v, `${path}/${escapePointer(k)}`, level.descriptions)]))
        : kind === 'array' && Array.isArray(node)
            ? node.map((v, i) => descriptorOf(v, `${path}/${i}`, level.descriptions))
            : kind === 'schema' && isSchemaRecord(node) ? leanSchemaOf(node, path, level) : undefined;
    const candidates: TypeContract[] = [{ form: 'full', path, schema: node }];
    if (kind !== 'value') {
        candidates.push(...LEAN_LEVELS.map((level) => ({ form: 'lean' as const, path, schema: lean(level), truncated: true as const, note: DRILL_AGAIN })));
    }
    return fitContract(candidates, path);
}

const DRILL_AGAIN = 'The full schema here is over the reply cap: this is its lean form. Send a `drill` pointer below as the next `contractPath`.';
const LEAN_CUT = 'Cut to fit the reply cap: send a `drill` pointer below as `contractPath` to read that part whole.';

/** The first candidate within {@link CONTRACT_REPLY_BYTE_CAP}, else a `schema: null` that says so: never a reply over the cap. */
function fitContract(candidates: readonly TypeContract[], path: string): TypeContract {
    for (const candidate of candidates) {
        if (contractReplyBytes(candidate) <= CONTRACT_REPLY_BYTE_CAP) return candidate;
    }
    return {
        ...(path ? { path } : {}),
        schema: null,
        reason: `The schema at '${path || '/'}' is over the reply cap of ${CONTRACT_REPLY_BYTE_CAP} bytes even in its lean form. Send a narrower \`contractPath\`, such as '${path}/properties/' followed by one key.`,
    };
}

/**
 * The bytes a contract takes when it is indented. The door's reply is not, so
 * it is always smaller: the cap is measured this way to keep what fits under it
 * unchanged, not to say how large a reply is.
 */
export function contractReplyBytes(contract: unknown): number {
    return new TextEncoder().encode(JSON.stringify({ contract }, null, 2)).length;
}

/**
 * How much of a node the lean form keeps, tried richest first until the reply
 * fits: `descriptions` keeps each key's one-line description; `alternatives`
 * lists a union node's alternatives by their own keys rather than one
 * descriptor each.
 */
type LeanLevel = { descriptions: boolean; alternatives: boolean };
const LEAN_LEVELS: readonly LeanLevel[] = [
    { descriptions: true, alternatives: true },
    { descriptions: false, alternatives: true },
    { descriptions: true, alternatives: false },
    { descriptions: false, alternatives: false },
];

/** Keywords whose value maps names to schemas. */
const SCHEMA_MAP_KEYWORDS = new Set(['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas']);
/** Keywords whose value is an array of schemas. */
const SCHEMA_ARRAY_KEYWORDS = new Set(['anyOf', 'oneOf', 'allOf', 'prefixItems']);
/** Keywords whose value is one schema. */
const SCHEMA_KEYWORDS = new Set([
    'items', 'additionalProperties', 'not', 'if', 'then', 'else', 'contains', 'propertyNames', 'unevaluatedProperties', 'unevaluatedItems',
]);
/** Keywords the lean form leaves out: the meta-schema id and sample values. */
const LEAN_DROPPED_KEYWORDS = new Set(['$schema', 'examples']);
const LEAN_ENUM_CAP = 20;
const LEAN_DESCRIPTION_CAP = 160;
const LEAN_UNION_ARMS_CAP = 12;

function isSchemaRecord(value: unknown): value is Record<string, unknown> {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

function escapePointer(segment: string): string {
    return segment.replace(/~/g, '~0').replace(/\//g, '~1');
}

/**
 * The lean form of one schema node: its own scalar keywords as served, its
 * description cut to one line, an enum cut to {@link LEAN_ENUM_CAP} values
 * (`enumTotal` then says how many there are), and every sub-schema
 * (`properties`, `items`, `anyOf`, `$defs`, …) replaced by its
 * {@link descriptorOf} — never inlined. A projection of the served node, so it
 * cannot say anything the full schema does not.
 */
function leanSchemaOf(node: Record<string, unknown>, pointer: string, level: LeanLevel): Record<string, unknown> {
    const withDescriptions = level.descriptions;
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(node)) {
        if (LEAN_DROPPED_KEYWORDS.has(key)) continue;
        const at = `${pointer}/${escapePointer(key)}`;
        if (SCHEMA_MAP_KEYWORDS.has(key) && isSchemaRecord(value)) {
            out[key] = Object.fromEntries(Object.entries(value).map(([k, v]) => [k, descriptorOf(v, `${at}/${escapePointer(k)}`, withDescriptions)]));
        } else if (SCHEMA_ARRAY_KEYWORDS.has(key) && Array.isArray(value)) {
            // A union that IS the node (no `properties` of its own, as `view`'s
            // root) lists its alternatives' own top-level keys: they are this
            // node's keys, not nested ones.
            const alternatives = level.alternatives && (key === 'anyOf' || key === 'oneOf') && node.properties === undefined;
            out[key] = value.map((v, i) => alternatives && isSchemaRecord(v) && typeof v.$ref !== 'string'
                ? { ...leanSchemaOf(v, `${at}/${i}`, level), drill: `${at}/${i}` }
                : descriptorOf(v, `${at}/${i}`, withDescriptions));
        } else if (SCHEMA_KEYWORDS.has(key) && isSchemaRecord(value)) {
            out[key] = descriptorOf(value, at, withDescriptions);
        } else if (key === 'description') {
            if (withDescriptions && typeof value === 'string') out.description = oneLine(value);
        } else if (key === 'enum' && Array.isArray(value)) {
            Object.assign(out, cappedEnum(value));
        } else if (key === 'default') {
            out.default = value;
        } else if (isPlainValue(value)) {
            out[key] = value;
        }
    }
    return out;
}

/**
 * One sub-schema as the lean form names it: its `type` (a union summarised
 * as `a | b`, an array of scalars as `string[]`), `const`, a capped `enum`,
 * its `default` as served, a one-line `description`, its `$ref`, and `drill`,
 * the JSON Pointer to send as `contractPath` to read it whole, wherever it
 * has structure of its own.
 *
 * The `default` is what tells a client that a key listed under the parent's
 * `required` need not be written: the served schema is the OUTPUT derivation,
 * which lists every defaulted key as required because the parse always fills
 * it. Without it the lean form reads such a key as one the author must supply.
 */
function descriptorOf(node: unknown, pointer: string, withDescriptions: boolean): Record<string, unknown> {
    if (!isSchemaRecord(node)) return { type: node === false ? 'never' : 'any' };
    const out: Record<string, unknown> = {};
    const type = typeSummaryOf(node);
    if (type !== undefined) out.type = type;
    if (node.const !== undefined && isPlainValue(node.const)) out.const = node.const;
    const values = Array.isArray(node.enum) ? node.enum
        : isSchemaRecord(node.items) && Array.isArray(node.items.enum) ? node.items.enum : undefined;
    if (values) Object.assign(out, cappedEnum(values));
    if (node.default !== undefined) out.default = node.default;
    if (withDescriptions && typeof node.description === 'string') out.description = oneLine(node.description);
    const ref = typeof node.$ref === 'string' ? node.$ref : undefined;
    if (ref !== undefined) out.$ref = ref;
    if (!isLeafSchema(node)) out.drill = ref?.startsWith('#/') ? ref.slice(1) : pointer;
    return out;
}

/** A schema with no structure a client would drill into: no sub-schema beyond scalar items or scalar union arms. */
function isLeafSchema(node: unknown): boolean {
    if (!isSchemaRecord(node)) return true;
    if (typeof node.$ref === 'string') return false;
    for (const key of [...SCHEMA_MAP_KEYWORDS, ...SCHEMA_ARRAY_KEYWORDS, ...SCHEMA_KEYWORDS]) {
        const value = node[key];
        if (value === undefined || typeof value === 'boolean') continue;
        if (key === 'items' && isLeafSchema(value)) continue;
        if ((key === 'anyOf' || key === 'oneOf') && Array.isArray(value) && value.every(isLeafSchema)) continue;
        return false;
    }
    return true;
}

function typeSummaryOf(node: Record<string, unknown>): string | undefined {
    if (node.type !== undefined) {
        const type = Array.isArray(node.type) ? node.type.join(' | ') : String(node.type);
        if (type === 'array' && isSchemaRecord(node.items)) {
            const inner = typeSummaryOf(node.items);
            if (inner !== undefined) return inner.includes(' | ') ? `(${inner})[]` : `${inner}[]`;
        }
        return type;
    }
    const arms = Array.isArray(node.anyOf) ? node.anyOf : Array.isArray(node.oneOf) ? node.oneOf : undefined;
    if (!arms) return undefined;
    const names = [...new Set(arms.map((arm) => {
        if (!isSchemaRecord(arm)) return 'any';
        if (arm.const !== undefined && isPlainValue(arm.const)) return JSON.stringify(arm.const);
        return typeSummaryOf(arm) ?? (typeof arm.$ref === 'string' ? arm.$ref : 'any');
    }))];
    return names.length > LEAN_UNION_ARMS_CAP
        ? `${names.slice(0, LEAN_UNION_ARMS_CAP).join(' | ')} | …`
        : names.join(' | ');
}

function cappedEnum(values: readonly unknown[]): { enum: unknown[]; enumTotal?: number } {
    return values.length > LEAN_ENUM_CAP
        ? { enum: values.slice(0, LEAN_ENUM_CAP), enumTotal: values.length }
        : { enum: [...values] };
}

function oneLine(text: string): string {
    const line = text.split('\n').find((l) => l.trim().length > 0)?.trim().replace(/\s+/g, ' ') ?? '';
    return line.length > LEAN_DESCRIPTION_CAP ? `${line.slice(0, LEAN_DESCRIPTION_CAP - 1)}…` : line;
}

/** A scalar, or an array of scalars (`required`, a `type` list, a scalar `default`). */
function isPlainValue(value: unknown): boolean {
    if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) return true;
    return Array.isArray(value) && value.every((v) => v === null || ['string', 'number', 'boolean'].includes(typeof v));
}

/**
 * Resolve a JSON Pointer (RFC 6901) into a served schema, tracking what each
 * step lands on: a schema, a name → schema map, an array of schemas, or a
 * plain value. Own keys only, so `__proto__` resolves nowhere. A miss names
 * the deepest pointer that resolved and the keys there.
 */
function resolveContractPath(
    root: Record<string, unknown>,
    path: string,
): { node: unknown; kind: 'schema' | 'map' | 'array' | 'value' } | { unresolved: string } {
    if (path === '') return { node: root, kind: 'schema' };
    let node: unknown = root;
    let kind = 'schema' as 'schema' | 'map' | 'array' | 'value';
    let at = '';
    for (const raw of path.slice(1).split('/')) {
        const segment = raw.replace(/~1/g, '/').replace(/~0/g, '~');
        let next: unknown;
        if (Array.isArray(node)) {
            if (!/^(0|[1-9][0-9]*)$/.test(segment) || Number(segment) >= node.length) {
                return { unresolved: `'${at || '/'}' is an array of ${node.length}; '${raw}' is not an index in it.` };
            }
            next = node[Number(segment)];
        } else if (isSchemaRecord(node) && Object.prototype.hasOwnProperty.call(node, segment)) {
            next = node[segment];
        } else {
            const keys = isSchemaRecord(node) ? Object.keys(node) : [];
            const named = keys.length > 60 ? `${keys.slice(0, 60).join(', ')}, …` : keys.join(', ');
            const topLevel = at !== '/properties' && isSchemaRecord(root.properties)
                ? ` The type's top-level keys, each drilled as '/properties/' followed by its name: ${Object.keys(root.properties).join(', ')}.`
                : '';
            return { unresolved: `'${at || '/'}' has no '${segment}'. ${keys.length ? `The keys there: ${named}.` : 'Nothing is under it.'}${topLevel}` };
        }
        kind = kind === 'map' || kind === 'array' ? 'schema'
            : kind === 'value' ? 'value'
                : SCHEMA_MAP_KEYWORDS.has(segment) ? 'map'
                    : SCHEMA_ARRAY_KEYWORDS.has(segment) ? 'array'
                        : SCHEMA_KEYWORDS.has(segment) ? 'schema' : 'value';
        node = next;
        at += `/${raw}`;
    }
    return { node, kind };
}

/** A judgement as the replies carry it: `publishable` is "no refusal". */
function verdictOf(judgement: OpenAuthoringDraftJudgement): {
    publishable: boolean;
    refusals: RuntimeAuthoringIssue[];
    advisories: RuntimeAuthoringIssue[];
} {
    const refusals = Array.isArray(judgement?.refusals) ? judgement.refusals : [];
    const advisories = Array.isArray(judgement?.advisories) ? judgement.advisories : [];
    return { publishable: refusals.length === 0, refusals, advisories };
}

/**
 * Where a person reviews the draft, as Console routes: the package's Changes
 * drawer (`?changes=review` on its Studio home, the Data pillar, `studioChangesLink.ts`)
 * and the item's draft review on Studio's metadata area (`?review=1`).
 */
function reviewRoutes(packageId: string, type: string, name: string): { changes: string; item: string; note: string } {
    return {
        changes: studioChangesReviewLink(packageId),
        item: studioItemReviewLink(packageId, type, name),
        note: 'Console routes. A person reviews and publishes the draft there; this server cannot publish.',
    };
}

/** How many writable package ids the missing-package refusal names. */
const NAMED_PACKAGES_CAP = 20;

/**
 * The refusal of a save naming no package (seat ruling D4), naming the
 * packages it may name: the protocol's own writability verdict on each
 * installed package (`getMetaItems({ type: 'package' })`'s `writable`), less
 * [#40333, ADR-0146 D3 merge question 18] the organization customization
 * package for a type it does not take. For a position or a permission set it
 * is named first (merge question 25).
 */
async function packageRequiredMessage(protocol: OpenAuthoringProtocol, type: string): Promise<string> {
    const admitsType = organizationCustomizationTypeRefusalMessage(type, '_', 'save') === undefined;
    const head = 'Name the package to save the draft into as `package`: Studio reviews and publishes drafts per package. Nothing was saved.';
    let writable: string[] | undefined;
    try {
        const listed = typeof protocol.getMetaItems === 'function' ? await protocol.getMetaItems({ type: 'package' }) : undefined;
        if (listed && Array.isArray(listed.items)) {
            const offered = listed.items
                .filter((p: any) => p?.writable === true)
                .filter((p: any) => admitsType || !isOrganizationCustomizationManifest(p?.manifest));
            writable = (isOrganizationCustomizationNamedFirst(type)
                ? [
                    ...offered.filter((p: any) => isOrganizationCustomizationManifest(p?.manifest)),
                    ...offered.filter((p: any) => !isOrganizationCustomizationManifest(p?.manifest)),
                ]
                : offered)
                .map((p: any) => p?.manifest?.id ?? p?.id)
                .filter((id: unknown): id is string => typeof id === 'string' && id.length > 0);
        }
    } catch {
        writable = undefined;
    }
    if (writable === undefined) return `${head} The packages could not be listed on this request; list them with list_metadata_items, type "package".`;
    if (writable.length === 0) return `${head} No package in this environment is writable: create one in Studio first.`;
    const named = writable.slice(0, NAMED_PACKAGES_CAP).join(', ');
    return `${head} Writable packages here: ${named}${writable.length > NAMED_PACKAGES_CAP ? `, and ${writable.length - NAMED_PACKAGES_CAP} more` : ''}.`;
}

/**
 * A `type` argument folded to its canonical singular (`dashboards` → `dashboard`),
 * or `undefined` when absent: the door's one fold, applied once at its
 * boundary, so the protocol read, the unknown-type refusal and both read gates
 * see the same type. It is the fold the protocol's reads apply themselves.
 */
function canonicalTypeOf(value: unknown): string | undefined {
    const type = requiredString(value);
    if (type === undefined) return undefined;
    // [#35120] The fold looks a spelling up among its map's own keys only, so
    // an inherited member's name (`constructor`, `toString`) folds to the string
    // sent, and the unknown-type refusal refuses it as any other unknown type.
    return canonicalMetaUrlType(type);
}

function requiredString(value: unknown): string | undefined {
    return typeof value === 'string' && value.trim().length > 0 ? value : undefined;
}

/**
 * One listed item as a summary: what a client needs to pick the item to read.
 *
 * A `package` item is an installed-package record (`InstalledPackageSchema`,
 * `@objectstack/spec/kernel`): its identity and display name live on its
 * `manifest` (`manifest.id`, `manifest.name`), not at the top level, so its
 * row reads them there. `name` is the id `get_metadata_item` reads the
 * package by, and `packageId` is that same id: a package holds itself, and it
 * is the value `save_metadata_draft`'s `package` names. Every other type's row
 * reads its label and owning package from the item, and its `name` is the name
 * the list read slots the item under (`listSlotNameOf`): the item's own `name`,
 * and for a body that states none — an `object_extension` carries `extend`
 * and no `name` — its target, which is the name `get_metadata_item` reads it
 * by. An `object_extension` row also says what it extends, as `extend`.
 */
function summaryOf(raw: unknown, type: string): { name: string | null; label: unknown; packageId: string | null; draft: boolean; extend?: string } {
    const item = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    if (type === 'package') {
        const manifest = (item.manifest && typeof item.manifest === 'object' ? item.manifest : {}) as Record<string, unknown>;
        const id = typeof manifest.id === 'string' ? manifest.id : null;
        return {
            name: id,
            label: typeof manifest.name === 'string' ? manifest.name : null,
            packageId: id,
            draft: item._draft === true,
        };
    }
    const pkg = item._packageId ?? item.packageId;
    const name = listSlotNameOf(type, item);
    return {
        name: typeof name === 'string' ? name : null,
        label: item.label ?? null,
        packageId: typeof pkg === 'string' ? pkg : null,
        draft: item._draft === true,
        ...(type === OBJECT_EXTENSION_TYPE && typeof item.extend === 'string' ? { extend: item.extend } : {}),
    };
}
