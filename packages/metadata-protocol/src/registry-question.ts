// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0144 D2 and D6, amended] Which metadata doors ask the registry the
 * question that reads its OTHER objects — in one place.
 *
 * The registry's pre-flight (`SchemaRegistry.objectRegistrationRefusal`)
 * judges an object body ALONE unless the caller names `againstRegistry`
 * (#29673): a batch writes its rows in an order a later sibling can still
 * complete, so a question about the other end of a pair, asked before the
 * batch registers, answers both ways wrong. Only a SINGLE save or publish that
 * makes one body live and relays the refusal to its author asks it; on a
 * sealed registry it then also asks the record-currency doors that read other
 * objects (D6's roll-up half, and the follow door), so a refused body is
 * answered `422 INVALID_METADATA` and nothing is stored or promoted. An
 * `object_extension` item published on the same faces asks both
 * record-currency doors too — D6's roll-up half (the roll-ups it adds, and a
 * registered parent's roll-up over an amount it adds), and the follow door
 * of the extension judged as its object will be served.
 *
 * The follow door is not that save's alone. `registerObject` never asks it —
 * a unit registers in an order a later member can still complete — so each
 * asker asks once its unit is whole, on a sealed registry
 * (`recordCurrencyFollowRefusal` in `@objectstack/objectql`'s
 * `record-currency-aggregate-door.ts` holds the same list):
 *  - a single save or publish, of its one body before it registers (above);
 *  - a batch writer, of each object row once all its rows are registered
 *    (`batch-object-registration.ts`, below);
 *  - a registration run on a running server — an install, an upgrade, a
 *    reload — of every object layer it registered, once at the end of the
 *    outermost run (`SchemaRegistry.restoringOnRefusal`). It calls neither
 *    callee below, so it is no producer in
 *    {@link REGISTRY_QUESTION_PRODUCERS}.
 * An `extend` layer is judged like any other layer, by whichever asker
 * registers it: as its object will be served, with every enabled extension
 * and the layer in its slot, in both directions — the amounts and roll-ups
 * the layer adds against their other ends, and the registered amounts and
 * roll-ups whose other end is that object.
 *
 * Every other producer (a draft save, the batch writers, a package publish)
 * keeps the body-only question per row. A batch that makes object rows live
 * then asks the question once its unit is whole (#32369,
 * `batch-object-registration.ts`): a package duplicate, an unmanaged import, a
 * package publish and the stored-metadata migration pass register their objects
 * together and refuse — or take back and report, per row, in their own result
 * shape — every row the registry refuses, so a refused row is never left
 * stored and answered written. A NEW producer of a published
 * `saveMetaItem`, or of `promoteDraftForPublish`, states its choice here and
 * in {@link REGISTRY_QUESTION_PRODUCERS};
 * `packages/runtime/src/metadata-registry-question-producers.test.ts` (the
 * runtime's `repo` tier, which hashes every package source) fails until it does.
 */

import type { MetadataWriteFace } from './protocol-write-face.js';

/** The registry pre-flight a door asks: `'against-registry'` (single save or publish) or `'body-only'`. */
export type RegistryQuestion = 'against-registry' | 'body-only';

/**
 * The save faces that are one object made live at once and answered to its
 * author: `PUT /meta/:type/:name` (`meta-envelope`), the runtime `/meta`
 * dispatcher (`meta-dispatch`), and a datasource table's import
 * (`external-import`: each import saves ONE object and relays the save's
 * refusal to its caller, #32369 — not a batch). Each is stated at exactly one
 * call site, except `meta-dispatch`, which the open MCP draft door
 * (`packages/runtime/src/domains/mcp-authoring.ts`) also states for its
 * structured `issues[]` channel; that door saves drafts only, so it asks the
 * body-only question ({@link saveRegistryQuestion}).
 */
export const AGAINST_REGISTRY_SAVE_FACES: ReadonlySet<MetadataWriteFace> = new Set<MetadataWriteFace>(['meta-envelope', 'meta-dispatch', 'external-import']);

/** The registry question a `saveMetaItem` asks: a published save on an {@link AGAINST_REGISTRY_SAVE_FACES} face asks against the registry. */
export function saveRegistryQuestion(request: { mode?: 'draft' | 'publish'; writeFace?: MetadataWriteFace }): RegistryQuestion {
    return request.mode === 'publish' && request.writeFace !== undefined && AGAINST_REGISTRY_SAVE_FACES.has(request.writeFace)
        ? 'against-registry'
        : 'body-only';
}

/**
 * The registry question each producer of `promoteDraftForPublish` states (its
 * request's required `registryQuestion`): the per-item publish
 * (`POST /meta/:type/:name/publish`) has no sibling and asks against the
 * registry; a package publish promotes its drafts as one batch, and asks the
 * unit once every draft is promoted, before its commit (#32369) — on a runtime
 * that cannot roll back, also before any draft is promoted.
 */
export const PROMOTION_REGISTRY_QUESTION = {
    'item-publish': 'against-registry',
    'package-publish': 'body-only',
} as const satisfies Record<string, RegistryQuestion>;

/** One producer of a registry pre-flight: a call site, keyed by file and callee, with how many calls it holds there. */
export interface RegistryQuestionProducer {
    /** Repository-relative path. */
    readonly file: string;
    readonly callee: 'saveMetaItem' | 'promoteDraftForPublish';
    readonly calls: number;
    /** `'by-face'`: the request's own `writeFace` and `mode` decide ({@link saveRegistryQuestion}). */
    readonly question: RegistryQuestion | 'by-face';
    readonly why: string;
}

/**
 * Every producer of a `saveMetaItem` or `promoteDraftForPublish` call in the
 * repository's package sources, and the question it asks.
 */
export const REGISTRY_QUESTION_PRODUCERS: readonly RegistryQuestionProducer[] = [
    { file: 'packages/rest/src/meta-item-write-routes.ts', callee: 'saveMetaItem', calls: 1, question: 'by-face', why: '`PUT /meta/:type/:name`, face `meta-envelope`: against the registry when published.' },
    { file: 'packages/runtime/src/domains/meta.ts', callee: 'saveMetaItem', calls: 1, question: 'by-face', why: 'the runtime `/meta` dispatcher, face `meta-dispatch`: against the registry when published.' },
    { file: 'packages/runtime/src/domains/mcp-authoring.ts', callee: 'saveMetaItem', calls: 1, question: 'by-face', why: 'the open MCP draft door\'s `save_metadata_draft`, face `meta-dispatch` and always `mode: \'draft\'` (it has no publish tool): body-only; a person publishes in Studio, through a door that asks its own question.' },
    { file: 'packages/runtime/src/domains/automation.ts', callee: 'saveMetaItem', calls: 1, question: 'body-only', why: 'a flow clone writes a flow, never an object.' },
    { file: 'packages/runtime/src/domains/packages.ts', callee: 'saveMetaItem', calls: 1, question: 'body-only', why: 'a package publish/unpublish flips each of its apps\' visibility: writes an app, never an object.' },
    { file: 'packages/runtime/src/domains/permission-set-clone.ts', callee: 'saveMetaItem', calls: 1, question: 'body-only', why: 'a permission-set clone writes a permission set, never an object.' },
    { file: 'packages/metadata-protocol/src/protocol-permission-set-adjustment-write.ts', callee: 'saveMetaItem', calls: 1, question: 'body-only', why: 'the permission-set adjustment door\'s write (ADR-0168 D3.3, `writePermissionSetAdjustment`) writes a `permission_extension` row (the cells differing from an app\'s permission set), never an object.' },
    { file: 'packages/metadata-protocol/src/protocol-position-adjustment-write.ts', callee: 'saveMetaItem', calls: 1, question: 'body-only', why: 'the position adjustment door\'s write (ADR-0168 D3.2, `writePositionAdjustment`) writes a `position_extension` row (the sets added to and removed from an app\'s position), never an object.' },
    { file: 'packages/services/service-datasource/src/plugin.ts', callee: 'saveMetaItem', calls: 1, question: 'by-face', why: 'face `external-import`: one datasource table imported as one object, its refusal relayed to the caller: against the registry.' },
    { file: 'packages/services/service-datasource/src/datasource-record-save.ts', callee: 'saveMetaItem', calls: 1, question: 'body-only', why: 'the Setup datasource door (create, edit, credential migration) writes a datasource record, never an object, and states no face.' },
    { file: 'packages/services/service-automation/src/flow-credential-migration.ts', callee: 'saveMetaItem', calls: 1, question: 'body-only', why: 'a stored-flow migration pass writes flows, never an object.' },
    { file: 'packages/metadata-protocol/src/protocol-package-commits.ts', callee: 'saveMetaItem', calls: 2, question: 'body-only', why: 'faces `package-duplicate` and `package-unmanaged-import`: a package copied or imported row by row (batch); its objects are judged as one unit after the loop.' },
    { file: 'packages/metadata-protocol/src/protocol-packageless-overlay-migration.ts', callee: 'saveMetaItem', calls: 2, question: 'body-only', why: 'the packageless overlay migration rewrites stored rows (batch).' },
    { file: 'packages/metadata-protocol/src/protocol-package-move-in.ts', callee: 'saveMetaItem', calls: 1, question: 'body-only', why: 'the move-in door re-saves stored loose rows, bodies unchanged, into one package (batch): only the binding moves, and the save door\'s own object judges run on each.' },
    { file: 'packages/metadata-protocol/src/protocol-save.ts', callee: 'saveMetaItem', calls: 1, question: 'body-only', why: 'the stored-object migration pass re-saves stored rows (batch); its rewritten objects are judged as one unit after the pass.' },
    { file: 'packages/metadata-protocol/src/protocol-object-default-visibility-write.ts', callee: 'saveMetaItem', calls: 3, question: 'body-only', why: 'the Setup default-visibility door\'s write (ADR-0168, `writeObjectDefaultVisibility`) writes one `object_extension` row\'s `sharingModel` into its customization pair (the pending draft and the published row), states no face, and writes every other key back as stored: a key no record-currency door reads, so the body-only question judges all it changes.' },
    { file: 'packages/metadata-protocol/src/protocol-undo-saves.ts', callee: 'saveMetaItem', calls: 1, question: 'body-only', why: 'the saves a caller can take back (`undoableMetaItemSaves`): the install of an app\'s customization package writes a file\'s items one by one (batch), states no face, and puts back what it wrote when one fails.' },
    { file: 'packages/cli/src/commands/migrate/organization-ownership.ts', callee: 'saveMetaItem', calls: 1, question: 'body-only', why: 'the CLI organization-ownership migration re-saves stored rows (batch).' },
    { file: 'packages/metadata-protocol/src/protocol-history-and-publish.ts', callee: 'promoteDraftForPublish', calls: 2, question: 'by-face', why: 'states `registryQuestion` per call: the per-item publish `item-publish` (against the registry), `publishPackageDrafts` `package-publish` (body-only, the promoted unit judged before its commit).' },
    { file: 'packages/metadata-protocol/src/protocol-package-file-publish.ts', callee: 'promoteDraftForPublish', calls: 2, question: 'by-face', why: 'a publish into a package\'s own files judges each draft (`judgeOnly`) with the request its door built, `registryQuestion` included: the per-item publish against the registry, the package publish body-only with its unit judged before a file is written.' },
];
