// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ## Package lifecycle response contracts (#12038)
 *
 * Response payloads for the dispatcher-served `packages.*` lifecycle routes —
 * the ADR-0067 commit timeline, the ADR-0033 draft batch doors, the ADR-0070
 * export / adopt / duplicate family — ruled on 2026-08-27 (#12038,
 * 1C · 2C · 3A · 4A · 5A).
 *
 * Every schema here is a DESCRIBE-ONLY TRANSCRIPTION of the return type its
 * producer already declares inline (`@objectstack/metadata-protocol`
 * `protocol.ts`, except where a schema's own docblock says otherwise) —
 * authoring one changes no wire byte. All of these routes are served by the
 * runtime dispatcher ONLY (no REST twin — #12038 survey §1b), which answers
 * through the `{ success, data }` envelope (`http-dispatcher.ts`), so each
 * schema declares the `data` payload, envelope-free — the same convention as
 * `PublishPackageDraftsResponseSchema` and its ledger row.
 *
 * Two pairs are the exception, each with a request half its producer PARSES
 * rather than a transcription: `ImportUnmanagedPackageRequestSchema` /
 * `ImportUnmanagedPackageResponseSchema` (ADR-0131 D6) declare a protocol verb
 * no route serves yet, and `EnsureCustomizationPackageRequestSchema` /
 * `EnsureCustomizationPackageResponseSchema` (ADR-0146 D3) declare the ensure
 * door of a base's paired `.custom` package — see their own docblocks. A third
 * pair, `EnsureOrganizationCustomizationPackageRequestSchema` /
 * `EnsureOrganizationCustomizationPackageResponseSchema` (ADR-0146 D3, as
 * amended 2026-12-09), declares the organization customization package's
 * ensure door, `POST /api/v1/packages/ensure-organization-customization`,
 * whose producer (`ensureOrganizationCustomizationPackage`,
 * `@objectstack/metadata-protocol`) parses its request through it.
 *
 * `packages.publish`'s contract is NOT here: its producer
 * (`MetadataManager.publishPackage`) already has an exact published schema,
 * `PackagePublishResultSchema` in `@objectstack/spec/system` — re-exported
 * below into this `/api` namespace (ruling 5A: re-export, never a second
 * copy) because the route-ledger resolver looks names up only in the API
 * protocol's entries — `@objectstack/spec/api`, and `/api-assembled` for the
 * declarations that embed the assembled package body (#18576).
 *
 * The retired `PackageRollbackResponseSchema` and its
 * `PackageApiContracts.rollbackPackage` binding (see `./package-api-assembled.zod.ts`)
 * declared a VERSION rollback against the live COMMIT-rollback path;
 * `RollbackToPackageCommitResponseSchema` below is the true contract,
 * authored after that retirement per the ruling's sequencing (3A).
 */

import { z } from 'zod';
import { lazySchema } from '../shared/lazy-schema';
import { MetadataLockSchema } from '../kernel/metadata-protection.zod';
import { I18nLabelSchema } from '../ui/i18n.zod';
import { ManifestSchema } from '../kernel/manifest.zod';
import { TranslationConfigSchema } from '../system/translation.zod';
import { RuntimeAuthoringIssueSchema } from './protocol.zod';
import { CUSTOM_ARRANGEMENT_KEYS } from '../data/field-customization';
import {
  ORGANIZATION_CUSTOMIZATION_NAMESPACE,
  ORGANIZATION_CUSTOMIZATION_PACKAGE_ID,
} from '../kernel/organization-customization-package';

// Ruling 5A — the `/api` re-export of the one existing declaration. The
// schema (and its type) stay declared in `system/metadata-persistence.zod.ts`
// beside the persistence vocabulary they belong to; this line only makes the
// name resolvable where the ledger resolver searches.
export { PackagePublishResultSchema, type PackagePublishResult } from '../system/metadata-persistence.zod';

/**
 * `POST /packages/:id/discard-drafts` — drop every pending draft bound to
 * the package (ADR-0033).
 *
 * Transcribed from `discardPackageDrafts`'s declared return.
 */
export const DiscardPackageDraftsResponseSchema = lazySchema(() => z.object({
  success: z.boolean().describe('True exactly when nothing failed.'),
  discardedCount: z.number().describe('How many drafts were discarded.'),
  failedCount: z.number().describe('How many drafts could not be discarded.'),
  discarded: z.array(z.object({
    type: z.string().describe('Metadata type of the discarded draft.'),
    name: z.string().describe('Name of the discarded draft.'),
  })).describe('Every draft that was discarded.'),
  failed: z.array(z.object({
    type: z.string().describe('Metadata type of the failing draft.'),
    name: z.string().describe('Name of the failing draft.'),
    error: z.string().describe('Why the discard failed.'),
    code: z.string().optional().describe('Machine-readable failure code, when one was recorded.'),
  })).describe('Every draft the discard could not remove.'),
}));

/**
 * `GET /packages/:id/commits` — the package's ADR-0067 commit timeline,
 * newest first.
 *
 * The element shape is transcribed from `listCommits`'s declared return —
 * a BARE array. The `{ commits }` wrapper is minted AT THE HANDLER
 * (`runtime/src/domains/packages.ts`, `success({ commits })`) and nowhere
 * else; this schema declares the handler's payload, wrapper included, and
 * that wrapper is declared as the handler's own, not the protocol's
 * (#12038 survey §1b rider).
 *
 * [#23073] An item's `member` tells two members of one bundle apart: for a
 * type whose identity is a pair (`email_template`, `(name, locale)`), two
 * languages of one template are two items with one `type` and `name`. It is
 * the member the stored revert plan records, the one a revert of the commit
 * acts on.
 */
export const ListPackageCommitsResponseSchema = lazySchema(() => z.object({
  commits: z.array(z.object({
    id: z.string().describe('Commit id.'),
    operation: z.enum(['apply', 'revert']).describe(
      'Whether the commit applied changes or reverted an earlier commit.',
    ),
    message: z.string().optional().describe('Commit message, when one was recorded.'),
    actor: z.string().optional().describe('Who made the commit, when recorded.'),
    aiModel: z.string().optional().describe('AI model that authored the change, when recorded.'),
    parentCommitId: z.string().optional().describe('The commit this one chains from, when recorded.'),
    itemCount: z.number().describe('How many items the commit touched.'),
    items: z.array(z.object({
      type: z.string().describe('Metadata type of the touched item.'),
      name: z.string().describe('Name of the touched item.'),
      member: z.string().optional().describe(
        'The bundle member the touched item is, for a metadata type whose identity is a pair (today only '
        + '`email_template`, identified by `(name, locale)`): its discriminator value (`zh-CN`), and the '
        + 'canonical member spelled out (`en-US`). Present on every item of such a type, so two members of '
        + 'one name are two items; absent for a type whose identity is its name alone. It is the by-name '
        + 'doors\' `member` selector (`?member=`) for that item.',
      ),
      existedBefore: z.boolean().describe('Whether the item existed before the commit.'),
      prevVersion: z.number().nullable().describe(
        'The item\'s history version before the commit, `null` when it had none.',
      ),
      writtenVersion: z.number().nullable().optional().describe(
        'The item\'s history version once the commit was made, `null` when the commit left no row. Absent on a '
        + 'commit recorded before the field, and for an item saved again while the commit was written: a revert '
        + 'works the version out from the commit\'s event range where that gives one answer, and otherwise '
        + 'reports the item as `unknown`.',
      ),
    })).describe('The items the commit touched.'),
    createdAt: z.string().optional().describe('When the commit was made (ISO-8601 string), when recorded.'),
  })).describe('The commit timeline, newest first.'),
}));

/** How an item of a commit was changed since the commit (ADR-0067 D3). */
const commitItemChange = () => z.enum(['edited', 'deleted', 'recreated', 'unknown']).describe(
  'What happened to the item since the commit: `edited` (its content is no longer what the commit wrote), '
  + '`deleted`, `recreated` (deleted and created again, with the same content or another), or `unknown` (the '
  + 'commit does not record the version it wrote, so the revert cannot tell).',
);

/** An item of a commit that was changed since, as `kept[]` and `replaced[]` name it. */
const commitChangedItem = () => ({
  type: z.string().describe('Metadata type of the item.'),
  name: z.string().describe('Name of the item.'),
  member: z.string().optional().describe('The bundle member the item is, for a bundled type; absent otherwise.'),
  change: commitItemChange(),
});

/**
 * Body of `POST /packages/:id/commits/:commitId/revert` (ADR-0067 D3). Both
 * members are optional: a commit none of whose items was changed since is
 * reverted by a call that sends neither.
 */
export const RevertPackageCommitRequestSchema = lazySchema(() => z.object({
  laterEdits: z.enum(['keep', 'replace']).optional().describe(
    'What to do with the items of the commit that were changed since it was made, for the whole revert: `keep` '
    + 'leaves them as they are and reverts the rest, `replace` reverts them too. Omitted, a commit with such an '
    + 'item is refused `409 COMMIT_REVERT_CONFIRMATION_REQUIRED` with nothing written; a commit without one is '
    + 'reverted whatever this says.',
  ),
  findingSet: z.string().optional().describe(
    'The `findingSet` of the refusal this call answers. When another set of findings stands now (an item was '
    + 'changed once more), the revert is refused again with the new set. Omitted, the choice applies to '
    + 'whatever stands now.',
  ),
}).describe('Body of the per-commit revert: the caller\'s choice for items changed since the commit.'));

/**
 * `error.details` of `409 COMMIT_REVERT_CONFIRMATION_REQUIRED`: the revert
 * wrote nothing, because items of the commit were changed since it was made
 * and the request made no choice for them (ADR-0067 D3).
 */
export const CommitRevertConfirmationDetailsSchema = lazySchema(() => z.object({
  commitId: z.string().describe('The commit the revert named.'),
  findings: z.array(z.object({
    ...commitChangedItem(),
    by: z.string().nullable().describe('User id of whoever made the newest change to the item, `null` when none is recorded.'),
    at: z.string().nullable().describe('When that change was made (ISO-8601 string), `null` when none is recorded.'),
    describe: z.string().describe('The finding as one sentence.'),
  })).min(1).describe('Every item of the commit that was changed since: what, who and when.'),
  findingSet: z.string().describe('The token of this set of findings; send it back as `findingSet` with the choice.'),
  confirmWith: z.literal('laterEdits').describe('The request member that answers the refusal.'),
}).describe('What a refused per-commit revert names: the items changed since, and how to answer.'));

/**
 * `POST /packages/:id/commits/:commitId/revert` — revert ONE commit; the
 * revert is itself a commit (ADR-0067).
 *
 * Transcribed from `revertCommit`'s declared return.
 */
export const RevertPackageCommitResponseSchema = lazySchema(() => z.object({
  success: z.boolean().describe(
    'True exactly when nothing failed and the revert did what was asked: at least one item was reverted, or '
    + 'every item changed since was kept.',
  ),
  revertedCount: z.number().describe('How many items were reverted.'),
  failedCount: z.number().describe('How many items could not be reverted.'),
  reverted: z.array(z.object({
    type: z.string().describe('Metadata type of the reverted item.'),
    name: z.string().describe('Name of the reverted item.'),
    action: z.enum(['removed', 'restored']).describe(
      'What the revert did to the item — removed what the commit created, or '
      + 'restored what it overwrote.',
    ),
  })).describe('Every item the revert touched.'),
  failed: z.array(z.object({
    type: z.string().describe('Metadata type of the failing item.'),
    name: z.string().describe('Name of the failing item.'),
    error: z.string().describe('Why the revert failed for this item.'),
    code: z.string().optional().describe('Machine-readable failure code, when one was recorded.'),
  })).describe('Every item the revert could not touch.'),
  kept: z.array(z.object(commitChangedItem())).optional().describe(
    'The items changed since the commit that `laterEdits: "keep"` left as they are. Nothing was written for '
    + 'them. Omitted when there is none.',
  ),
  replaced: z.array(z.object(commitChangedItem())).optional().describe(
    'The items changed since the commit that `laterEdits: "replace"` reverted with the rest: their later change '
    + 'is in the item\'s version history. Omitted when there is none.',
  ),
  revertCommitId: z.string().optional().describe(
    'Id of the commit the revert itself created, when one was written. A revert that kept items and changed '
    + 'no row writes none.',
  ),
  advisories: z.array(RuntimeAuthoringIssueSchema).optional().describe(
    'What the revert did beyond restoring its items, for each object an item '
    + 'restored, in '
    + 'the same element shape and omitted-when-empty discipline as '
    + '`SaveMetaItemResponseSchema.advisories`. Present ONLY when at least one '
    + 'entry was raised: an empty array is never emitted, so a clean answer\'s '
    + 'bytes are unchanged and a caller that ignores this key behaves exactly '
    + 'as before. Three rules ride it: `object-storage-sync-refused` (`warning`), '
    + 'the restored object\'s storage sync was refused; and, per stored computed '
    + 'field (a non-`formula` field declaring `expression`) the restore makes '
    + 'compute something new (added back, turned from a formula or a plain '
    + 'field, or its expression, stored type or scale changed), the fill of '
    + 'the object\'s existing rows the save door also runs: '
    + '`stored-expression-filled` (`info`, the rows written) or '
    + '`stored-expression-fill-incomplete` (`warning`, what is left and how to '
    + 'fill it). The items it names reverted either way.',
  ),
}));

/**
 * `POST /packages/:id/rollback` — roll back through ALL commits newer than
 * `commitId` (ADR-0067) — the COMMIT rollback.
 *
 * Transcribed from `rollbackToPackageCommit`'s declared return. This is the
 * TRUE contract for the live path the retired `PackageRollbackResponseSchema`
 * falsely described as a version rollback (#12038 ruling 3A — retirement
 * first, then this schema).
 */
export const RollbackToPackageCommitResponseSchema = lazySchema(() => z.object({
  success: z.boolean().describe('True exactly when nothing failed.'),
  revertedCommits: z.array(z.string()).describe(
    'Ids of the commits that were rolled back, in the order they were reverted.',
  ),
  failed: z.array(z.object({
    commitId: z.string().describe('The commit that could not be reverted.'),
    error: z.string().describe('Why reverting it failed.'),
  })).describe('Every commit the rollback could not revert.'),
  replaced: z.array(z.object({
    commitId: z.string().describe('The reverted commit the item belongs to.'),
    ...commitChangedItem(),
  })).optional().describe(
    'Every item that was changed after a reverted commit and that the rollback took back with it; a rollback '
    + 'always replaces later edits. Omitted when there is none.',
  ),
  advisories: z.array(RuntimeAuthoringIssueSchema).optional().describe(
    'Every reverted commit\'s own `advisories` '
    + '(`RevertPackageCommitResponseSchema.advisories`: a refused storage sync, '
    + 'and the fill of each restored object\'s changed stored computed fields), '
    + 'in the order the commits were reverted. Present ONLY when at least one '
    + 'step raised one: an empty array is never emitted, so a clean answer\'s '
    + 'bytes are unchanged.',
  ),
}));

/**
 * `GET /packages/:id/export` — the package's portable manifest (ADR-0070
 * offline export), the same shape `marketplace-install-local` consumes.
 *
 * Two of the fixed keys below come from the package's registry row rather
 * than from its items: `namespace` and `dependencies`, each the install
 * manifest's own declaration (`ManifestSchema`), so an export reinstalled
 * elsewhere keeps both. Without them an install door falls
 * back to the namespace derived from the id (a `.custom` pair lands under
 * `custom`, not the namespace it was installed with), and the pair loses its
 * edge to its base, which orders the install after the base (ADR-0141 D5) and
 * admits its overrides (ADR-0146 D2). Each is written when the row declares it
 * and absent when it does not.
 *
 * So are the other manifest keys an install reads (#43950): `type`, `scope`,
 * `description`, `defaultDatasource`, `engines`, `engine`, `installModes`
 * and `contributes`, each `ManifestSchema`'s own declaration, `i18n`, the
 * stack's, and `navigationContributions`, whose entries are content and as open
 * here as the items of a collection. A key the package holds and the export
 * does not write is named in `leftOut`: code cannot travel, and the settings
 * of a deployment stay with it, credentials included.
 *
 * HONESTLY OPEN (#12038 ruling 4A). `assemblePackageManifest`
 * (`runtime/src/domains/packages.ts`) builds the key set DYNAMICALLY from the
 * metadata type registry — one plural key per type present
 * (`manifest[plural] = items.map(clean)`), partitioning `views` per #5320 —
 * plus the fixed keys below. Only the fixed keys are pinnable;
 * enumerating the registry here would freeze this contract against future
 * metadata types, so everything else deliberately falls to the open
 * catch-all. Freezes nothing.
 *
 * `withheldMaps` (#28640 ruling ③A) names each map position the export
 * withheld whole. The export reads SERVED items, so the connector redactor
 * (`CONNECTOR_CREDENTIAL_MAP_PATHS`, `integration/connector-credential-redaction.ts`)
 * has already dropped each of its four header / env maps, and the item is
 * written with the map simply absent; this list is how an import tells an
 * incomplete map from one that was never written. Positions only — never a
 * header or variable name — so the credential heuristic stays the
 * redactor's, not a contract of the export. The path vocabulary is the
 * redactor's own `redactedKeys` spelling of those four positions, and
 * `package-lifecycle.test.ts` holds the two equal.
 *
 * Served (#29342): `assemblePackageManifest` writes the list, judging each
 * exported connector's stored body with the same redactor the served read ran,
 * and both install modes of `POST /marketplace/install-local` read it, accept
 * the package and name each incomplete map in their answer. Its `door` row in
 * `UNMANAGED_INSTALL_KEY_DISPOSITIONS` keeps the unmanaged import from
 * refusing an export that carries the key.
 *
 * `leftOut` (#43792) names what the package holds and the export does not
 * carry whole, one entry per metadata type or manifest key and reason: every
 * item and every key of a package is either whole in the export or named here. Seeds travel as `data` and translations
 * as `translations`, the keys a built package uses. An item the reader is
 * served only part of is in the export as served and is named here under
 * `served_in_part`, so an export by a reader who may not read every item whole
 * never reads as the complete package. An entry never carries a
 * value of what it names: no connection setting, credential or record. The
 * install door sets the key aside in both modes (its own `door` row).
 */
export const PackageExportManifestSchema = lazySchema(() => z.object({
  id: z.string().describe('The exported package\'s id.'),
  name: z.string().describe('The exported package\'s machine name.'),
  version: z.string().describe('The exported package\'s version.'),
  namespace: ManifestSchema.shape.namespace.describe(
    'The namespace the package was installed with, as its registry row\'s manifest declares it; absent when the '
    + 'row declares none. An install of the export keeps it instead of deriving one from the id, so a `.custom` '
    + 'pair is reinstalled under its own namespace rather than `custom`.',
  ),
  dependencies: ManifestSchema.shape.dependencies.describe(
    'The packages this package depends on, each id mapped to its version range, as its registry row\'s manifest '
    + 'declares them; absent when the row declares none. An install of the export orders it after each of them '
    + '(ADR-0141 D5), and a `.custom` pair keeps the edge to its base that admits its overrides (ADR-0146 D2).',
  ),
  label: z.string().optional().describe('Display label, when the package declares one.'),
  type: ManifestSchema.shape.type.optional().describe(
    'The type of the package, as its manifest declares it. An installed package of type `app` is the App that the '
    + 'customizations of its modules belong to.',
  ),
  scope: ManifestSchema.shape.scope.unwrap().optional().describe('The deployment scope the manifest declares.'),
  description: ManifestSchema.shape.description.describe('The package\'s description, when it has one.'),
  defaultDatasource: ManifestSchema.shape.defaultDatasource.unwrap().optional().describe(
    'The name of the datasource the package\'s objects use when they name none, as the manifest declares it. A name '
    + 'only: the datasource itself is never exported. Where no datasource of that name is connected, the objects use '
    + 'the default one.',
  ),
  settings: ManifestSchema.shape.settings.describe(
    'The settings page the package declares: its switches and numbers with their limits and defaults. Never a value an '
    + 'organization saved.',
  ),
  engines: ManifestSchema.shape.engines.describe(
    'The protocol and platform versions the package supports, as its manifest declares them. An install checks them '
    + 'before it loads the package.',
  ),
  engine: ManifestSchema.shape.engine.describe('The older spelling of `engines`, when the manifest declares it.'),
  installModes: ManifestSchema.shape.installModes.describe(
    'The install modes the package permits, as its manifest declares them. Absent means `managed` only.',
  ),
  i18n: TranslationConfigSchema.optional().describe(
    'The languages of the package: the default one, by which a managed install picks the starting data, and the one '
    + 'its labels are written in.',
  ),
  contributes: ManifestSchema.shape.contributes.describe('The metadata kinds the package registers.'),
  navigationContributions: z.array(z.unknown()).optional().describe(
    'The menu entries the package adds to apps of other packages, as its manifest declares them, pruned to the '
    + 'entries the reading account is served, as an app\'s own menu is. A managed install '
    + 'adds them to the same apps; an entry for an app that is not installed is kept and does not show. An unmanaged '
    + 'install refuses a package that has them.',
  ),
  withheldMaps: z.array(z.object({
    type: z.literal('connector').describe('Metadata type of the item whose map was withheld.'),
    name: z.string().describe('Name of the item whose map was withheld.'),
    path: z.enum([
      'providerConfig.headers',
      'providerConfig.defaultHeaders',
      'providerConfig.transport.headers',
      'providerConfig.transport.env',
    ]).describe('Dot path of the withheld map inside the item.'),
  }).strict()).optional().describe(
    'Every map the export withheld WHOLE because a served read never carries it: a connector\'s header '
    + 'and environment-variable maps. The item is written with that map absent, so an import reads this '
    + 'list to tell an incomplete map from one the package never had, and names each one for an operator '
    + 'to re-enter. Positions only: no header or '
    + 'variable name is listed. Absence says nothing about what was withheld when the exporter predates '
    + 'this key; from an exporter that writes it, absence means nothing was withheld.',
  ),
  leftOut: z.array(z.object({
    type: z.string().min(1).describe(
      'What was left out, or is carried in part: the metadata type of the items, singular (e.g. `datasource`), or the manifest key itself '
      + '(e.g. `functions`).',
    ),
    count: z.number().int().positive().describe(
      'How many items of the type, or entries of the key, were left out, or are carried in part, for this reason. A key that is no list counts as one.',
    ),
    names: z.array(z.string()).optional().describe(
      'The names of those items. Absent when the reader may not read items of the type, and when no item has a '
      + 'name; an item with no name is counted and not listed. `count` always says how many. For a manifest key, only '
      + 'the names of functions and of platform capabilities are given.',
    ),
    reason: z.enum([
      'connection_details',
      'database_snapshot',
      'customization_package',
      'no_language',
      'code',
      'deployment_settings',
      'not_readable',
      'not_supported',
      'served_in_part',
    ]).describe(
      'Why they were left out. `connection_details`: a datasource holds the connection details of this '
      + 'environment, so it is set up again in the target environment. `database_snapshot`: a catalog read from a '
      + 'connected database, read again from the database in the target environment. `customization_package`: an '
      + 'install of a customization package does not accept items of this type, so they are made again in the '
      + 'target environment. `no_language`: a translation that does not say which language it is for. '
      + '`code`: code, or the description of a file of code; it travels in the build of the package, never in this '
      + 'file. `deployment_settings`: a setting of the server that the package\'s own project starts, which no install '
      + 'applies; set it on the target server. '
      + '`not_readable`: the reader may not open these items; an export made by a reader who may carries them. '
      + 'A `seed` listed so is in `data` without its records. '
      + '`not_supported`: this version of the export cannot carry the type or '
      + 'key, or the value does not match its declaration. '
      + '`served_in_part`: the items are in the export, each without the parts that the reader is not served, such as '
      + 'the code of an action or the instructions of a skill; an export made by a reader who holds `manage_metadata` '
      + 'carries them whole. An entry says that a part is absent, never what it holds.',
    ),
  }).strict()).optional().describe(
    'What the package holds and this export does not carry, or carries only in part, one entry per metadata type or '
    + 'manifest key and reason. Every other item and key of the package is whole in the export, save the credentials no export carries. An entry never holds a value: no setting, credential, '
    + 'code or record. '
    + 'Business records, users and position assignments are not part of a package and are not listed. An install '
    + 'accepts the key and does not act on it. Absence says nothing about what was left out when the exporter '
    + 'predates this key; from an exporter that writes it, absence means no item was left out. An older exporter names items '
    + 'only, and no manifest key, and does not say which items it carries in part.',
  ),
}).catchall(z.unknown().describe(
  'One key per metadata type present in the package (plural spelling, e.g. '
  + '`objects`, `views`), each an array of cleaned item bodies. The key set '
  + 'is registry-derived at runtime and deliberately NOT enumerated here.',
)));

/**
 * `GET /packages/export` — the deployment's whole ontology as installable
 * packages, in one read (#28914): the exit right that
 * {@link PackageExportManifestSchema}'s route grants one package at a time.
 *
 * Served by the runtime dispatcher (`packages/runtime/src/domains/packages.ts`,
 * `assemblePackageExportBundle`), enveloped like its lifecycle siblings
 * (`{ success, data }`), with this schema as the `data`; the route's ledger row
 * names it. It was declared ahead of its producer (ADR-0049) and carried
 * `[PLANNED — not yet served]` until the change that mounted the route, which
 * dropped the marker and flipped the test that pinned it.
 *
 * ## One producer
 *
 * Each entry is exactly what `GET /packages/:id/export` answers for that
 * package. The bundle composes the per-package export and never assembles,
 * cleans or redacts an item a second way, so the two reads cannot disagree
 * about a package. Two consequences follow on purpose:
 *
 * - **A `.custom` pair is its own entry**, carrying its overriding items with
 *   their `overrides` blocks (ADR-0146 D8 item 3), and its base's entry carries
 *   the base unchanged. Environment-scope customizations stay where the
 *   per-package export already places them: under the package that owns them.
 * - **No credential value leaves.** The per-package export already withholds
 *   credential positions, as every served metadata read does. The bundle adds
 *   no rule of its own: a `credentialRef` stays the reference it is.
 *
 * ## Which packages, in which order
 *
 * Every package whose registry row's `source` (`InstalledPackageSourceSchema`,
 * kernel/package-registry.zod.ts) is not `code`, each once: the marketplace
 * and authored packages, a `.custom` pair among them. A `code` package is
 * registered by the running deployment's own code (a `defineStack()` host's
 * packages, a plugin's bundled manifest, a platform package), so it travels
 * with that code and not with the bundle: an install of the bundle never
 * re-installs it. The row's `source` is the one key that says so: the
 * registry's own ⛔ forbids deriving it from `manifest.scope` or `writable`,
 * and the per-package export already reads the row that carries it. A pair of
 * a `code` base is still exported. A metadata item bound to no package is in
 * no entry; ADR-0146 D11's migration binds it to one first.
 *
 * Enabled or not, every such package is exported, and the bundle carries no
 * enabled state: the per-package export has no `enabled` or `status` key, so an
 * install of the bundle installs every entry enabled. A package the tenant
 * switched off comes back on, and the consumer disables it again if it wants it
 * off.
 *
 * The order is ADR-0141 D5's, the order a boot hydrates installed
 * packages in: dependencies first. An entry comes after every entry its
 * package's `manifest.dependencies` names, so a pair comes after its base.
 * Installing the entries in the order listed is the whole consumption rule: a
 * consumer never re-sorts. Members of a dependency cycle keep the read's
 * listing order among themselves, as a boot hydrates them.
 *
 * ## The door
 *
 * The read gate is the per-package export's: `studio.access` or
 * `setup.access`, or a system context, asked before anything is read. The
 * query set is CLOSED and empty: the door refuses a query parameter
 * `400 VALIDATION_ERROR`, naming it. No request schema is declared, because
 * the door reads no path id, no body and no parameter. `export` can never be a
 * package id (one has at least two dot-separated segments,
 * `MANIFEST_ID_PATTERN`), so the path never shadows `GET /packages/:id`.
 *
 * The answer is whole or absent: a package whose export cannot be
 * assembled fails the read, naming that package. ⛔ Never a bundle that
 * silently lacks a package. Strict at the top level: a member the door starts
 * serving is a change to this declaration first. Each entry stays open, as
 * ruled for {@link PackageExportManifestSchema}.
 */
export const PackageExportBundleSchema = lazySchema(() => z.object({
  packages: z.array(PackageExportManifestSchema).describe(
    'Every package whose registry row\'s `source` is not `code` (the marketplace and authored packages, a `.custom` '
    + 'pair among them), enabled or not, each once and each as `GET /packages/:id/export` answers it, dependencies '
    + 'first: an entry comes after every entry its package\'s `manifest.dependencies` names, so a `.custom` pair '
    + 'comes after its base. Install the entries in this order; never re-sort them. No entry carries an enabled '
    + 'state, so every entry installs enabled. Empty when every package of the deployment is registered by its '
    + 'own code.',
  ),
}).strict().describe(
  'Whole-deployment export, the answer of `GET /packages/export` (`os package export`): every installed package '
  + 'the deployment\'s own code does not register (registry `source` other than `code`), as installable packages '
  + 'in dependency order. Carries no credential value and no enabled state. A package whose export cannot be '
  + 'assembled fails the whole read, naming it.',
));

/**
 * One item a move names: the item's metadata type and name, and for a bundled
 * type (an email template's locale) the one member. See
 * {@link MoveIntoPackageRequestSchema}.
 */
export const MoveIntoPackageItemSchema = lazySchema(() => z.object({
  type: z.string().min(1).describe('Metadata type of the loose item (singular, e.g. `flow`, `dataset`, `object`).'),
  name: z.string().min(1).describe('Machine name of the loose item.'),
  member: z.string().min(1).optional().describe(
    'The bundle member to move, for a bundled type (an email template\'s locale). Omitted, the canonical member.',
  ),
}).strict());

/**
 * `POST /packages/:id/move-in` — move a selection of loose (package-less)
 * metadata items into one installed, writable package; the client method is
 * `packages.moveIn` (ADR-0084 amendment of 2026-11-26, "Loose items stay where
 * they are, and one door moves them").
 *
 * Every item goes through the save door into the target, so it is refused
 * with the save door's own code, and the selection is judged as a set first:
 * a moved item that names a loose item left behind is refused (ADR-0150
 * D3 (a)). Any refusal refuses the whole call: what had moved is moved back
 * and every item stays loose, as before. If moving an item back fails, the
 * call answers a fault naming the items that did not go back, never
 * `refused`.
 * `dryRun: true` answers the judgement made before any door runs (loose,
 * target, the object judges, the permission-set owner, the set) and calls no
 * door, so a save-door judge that runs only on the real move can still refuse
 * it.
 */
export const MoveIntoPackageRequestSchema = lazySchema(() => z.object({
  items: z.array(MoveIntoPackageItemSchema).min(1).describe(
    'The loose items to move: one, several, or every loose item of a type, across types. Each names an item '
    + 'bound to no package; an item a package holds, a customization pair item and an overlay of a shipped item '
    + 'are not loose and are refused. Listed once each.',
  ),
  dryRun: z.boolean().optional().describe(
    'Answer what the move would do from the judgement made before any door runs (loose, target, the object '
    + 'judges, the permission-set owner, the set), calling no door and writing nothing. A save-door judge runs '
    + 'only on the real move, so it can still refuse an item a dry run passed. Omitted or false, the move is made.',
  ),
}).strict().describe(
  'Body of `POST /packages/:id/move-in`: the selection of loose items to move into the package the path names.',
));

/** What a move changes in one moved item's addresses. See {@link MoveIntoPackageResponseSchema}. */
export const MoveIntoPackageMovedItemSchema = lazySchema(() => z.object({
  type: z.string().describe('Metadata type of the moved item.'),
  name: z.string().describe('Name of the moved item; a move never renames.'),
  member: z.string().optional().describe('The bundle member moved, for a bundled type.'),
  states: z.array(z.enum(['active', 'draft'])).min(1).describe(
    'Which of the item\'s rows moved: its published row, its pending draft, or both.',
  ),
  environmentAddress: z.string().optional().describe(
    'The environment-qualified address the item answered at before the move (`_env/NAME`), present for a type '
    + 'addressed by package (ADR-0150 D5) when the target package declares a namespace. After the move it no longer resolves: the item answers at '
    + '`qualifiedAddress` and, while it is the only holder of its name, at its bare name.',
  ),
  qualifiedAddress: z.string().optional().describe(
    'The package-qualified address the item answers at after the move (`NAMESPACE/NAME`), present beside '
    + '`environmentAddress`.',
  ),
  aiFaceName: z.object({
    before: z.string().describe('The name AI clients listed the item under before the move.'),
    after: z.string().describe('The name AI clients list it under after the move.'),
  }).optional().describe(
    'The AI face name change (ADR-0150 D6), present for a tool, skill, agent or object-less action whose face '
    + 'the move changes.',
  ),
}));

/** One refused item of a move. See {@link MoveIntoPackageResponseSchema}. */
export const MoveIntoPackageRefusedItemSchema = lazySchema(() => z.object({
  type: z.string().describe('Metadata type of the refused item.'),
  name: z.string().describe('Name of the refused item.'),
  member: z.string().optional().describe('The bundle member, for a bundled type.'),
  code: z.string().describe(
    'The refusal\'s code: the save door\'s own (`WRITABLE_PACKAGE_REQUIRED`, `NAMESPACE_PREFIX`, …), '
    + '`NOT_LOOSE` for an item bound to a package or not found, or `REFERENCE_LEFT_BEHIND` for an item that '
    + 'names a loose item the selection leaves behind.',
  ),
  error: z.string().describe('What refused the item and what to do.'),
  references: z.array(z.object({
    type: z.string().describe('Metadata type of the loose item left behind.'),
    name: z.string().describe('Name of the loose item left behind.'),
  })).optional().describe(
    'For `REFERENCE_LEFT_BEHIND`: every loose item this item names that the selection leaves behind. Adding '
    + 'them to the selection moves them together.',
  ),
}));

/**
 * Answer of `POST /packages/:id/move-in`. Whole or nothing: `refused` empty
 * exactly when the move was made (or, on a dry run, would be made).
 */
export const MoveIntoPackageResponseSchema = lazySchema(() => z.object({
  outcome: z.enum(['moved', 'would_move', 'refused']).describe(
    '`moved`: every item moved. `would_move`: a dry run whose judgement passed every item; no door ran and '
    + 'nothing was written. `refused`: at least one item is refused, so what had moved was moved back and every '
    + 'item is loose, as before.',
  ),
  targetPackageId: z.string().describe('The package the items move into.'),
  moved: z.array(MoveIntoPackageMovedItemSchema).describe(
    'Every item, with what the move changes in its addresses. Empty on `refused`.',
  ),
  refused: z.array(MoveIntoPackageRefusedItemSchema).describe(
    'Every refused item, each with its own code. Empty unless `outcome` is `refused`.',
  ),
  commitId: z.string().optional().describe('The package commit the move recorded (absent on a dry run or a refusal).'),
}).strict().describe(
  'Answer of the move door: what moved (or would move) and what each moved item\'s addresses become, or every '
  + 'refusal with every item left loose.',
));

/**
 * One thing a copy changed in an item it did copy, or one that does not hold
 * in it, because the copy stands in a deployment beside other items: the element of both
 * `DuplicatePackageResponseSchema.notes` and `ImportUnmanagedPackageResponseSchema.notes`,
 * declared once so the two answers name a change the same way.
 */
const PackageCopyNoteSchema = lazySchema(() => z.object({
    type: z.string().describe('Metadata type of the copied item.'),
    name: z.string().describe('Name of the copied item, as `copied` lists it.'),
    label: I18nLabelSchema.optional().describe(
      'The item\'s own title as authored, to show in place of its name. Absent when it has none.',
    ),
    code: z.enum([
      'form_public_link_removed', 'webhook_switched_off', 'flow_switched_off', 'job_switched_off', 'unique_rule_not_in_force',
    ]).describe(
      'What the copy changed, or what does not hold in it. `form_public_link_removed`: the source form names a public address, '
      + 'which one form of a deployment holds, so the copied form has none and is open to no visitor until its '
      + 'author gives it one. A duplicate removes it from every copied form, and the source form keeps its address; '
      + 'an unmanaged install removes it only where another form of the deployment, or an earlier form of the same '
      + 'package, holds the address, and keeps it where the address is free. `webhook_switched_off`: the stored source webhook '
      + 'does not say `isActive: false` and the copy names the same receiver, so the copied webhook is stored with '
      + '`isActive: false`. Only the stored definitions are judged: where the activation switch holds a choice for a '
      + 'webhook, that choice decides whether it sends, the source and the copy each by its own. The source webhook '
      + 'is unchanged. `flow_switched_off`: the stored source flow starts by itself, on a record or on a schedule, '
      + 'and its `status` does not say off, so the copied flow is stored with `status: \'obsolete\'` and does not run, '
      + 'also when another flow or an action calls it, until its author sets it to `active`. What the flow does is '
      + 'not judged. A flow that starts only when it is called is copied as it is. The source flow is unchanged. '
      + '`job_switched_off`: the stored source job does not say `enabled: false`, so the copied job is stored with '
      + '`enabled: false` and does not run until its author switches it on, whatever it runs. The source job is unchanged. '
      + '`unique_rule_not_in_force`: the copied object or object extension declares a unique rule, and the records '
      + 'already in its table repeat a value, so the database does not keep the rule and takes further repeats. The '
      + 'item is copied as it is; correct the repeated records, then save the item again. Answered by a duplicate; '
      + 'an install says it in its `advisories`, as `unique-rule-not-in-force`.',
    ),
    publicLink: z.string().optional().describe(
      'For `form_public_link_removed`: the link the source form names, which the copied form does not carry.',
    ),
    sharedObject: z.object({
      name: z.string().describe('Name of the object.'),
      label: I18nLabelSchema.optional().describe('The object\'s own label as authored. Absent when it has none.'),
    }).optional().describe(
      'For `job_switched_off`: the object the copied job writes the same records of as the source job, because the '
      + 'copy did not copy the object. Switched on, both jobs write them. Absent when the copied job writes other '
      + 'records, or none.',
    ),
    uniqueRule: z.object({
      field: z.string().optional().describe(
        'Name of the field the rule is on, or the one field of a declared index. Absent for an index over several.',
      ),
      label: I18nLabelSchema.optional().describe('The field\'s own label as authored. Absent when it has none.'),
      message: z.string().describe(
        'One sentence: the rule, and how many records repeat it. It gives counts, never a value.',
      ),
    }).optional().describe('For `unique_rule_not_in_force`: the rule. One note per rule.'),
  }));

/**
 * `POST /packages/:id/duplicate` — clone this base into a NEW writable
 * package, re-namespacing objects and rewriting references (ADR-0070 D4).
 *
 * Transcribed from `duplicatePackage`'s declared return. ⚠️ `success` is the
 * OPERATION's verdict (`failed.length === 0 && copied.length > 0`) — on this
 * enveloped route a consumer reading the top-level envelope `success` instead
 * is told a partial or empty duplicate succeeded (the objectui#6593 defect
 * this declaration exists to end).
 */
export const DuplicatePackageResponseSchema = lazySchema(() => z.object({
  success: z.boolean().describe(
    'The duplicate\'s own verdict: true exactly when nothing failed AND at '
    + 'least one item was copied.',
  ),
  copiedCount: z.number().describe('How many items were copied.'),
  failedCount: z.number().describe('How many items could not be copied.'),
  targetPackageId: z.string().describe('The new package the base was cloned into.'),
  copied: z.array(z.object({
    type: z.string().describe('Metadata type of the copied item.'),
    name: z.string().describe('Name of the copied item.'),
  })).describe('Every item that was copied.'),
  failed: z.array(z.object({
    type: z.string().describe('Metadata type of the failing item.'),
    name: z.string().describe('Name of the failing item.'),
    error: z.string().describe('Why copying it failed.'),
  })).describe('Every item the clone could not copy.'),
  notes: z.array(PackageCopyNoteSchema).optional().describe(
    'What the copy changed in an item it did copy, one entry per item and change, in the order the items were '
    + 'written, and last each unique rule of the copy that is not in force. Every item named here is in `copied`, and a note never makes `success` false. Absent when there '
    + 'is nothing to say.',
  ),
}));

/**
 * The request of `importUnmanagedPackage` — the copy-once import behind the
 * `unmanaged` install mode (ADR-0131 D6): every metadata item of ONE package
 * is written into a NEW writable base in the environment ledger, editable from
 * then on, never upgraded.
 *
 * Unlike the transcriptions above, this declaration is ENFORCED: the producer
 * (`@objectstack/metadata-protocol` `protocol.ts`) parses its request through
 * it, so a key it does not declare is refused rather than ignored. No route
 * serves the verb yet; the install door that reads an `installMode` calls it.
 * The actor is stated by that door, never by a body, so it is not declared
 * here.
 */
export const ImportUnmanagedPackageRequestSchema = lazySchema(() => z.object({
  manifest: z.record(z.string(), z.unknown()).describe(
    'The package to import: ONE package\'s assembled body, flattened — its manifest fields beside its '
    + 'metadata collections (`objects`, `views`, …), the shape the install door hands the manifest '
    + 'service. An artifact carrying `packages` is refused: import each package body on its own.',
  ),
  targetPackageId: z.string().optional().describe(
    'Id of the NEW writable base the items are written into, in reverse-domain form. It must differ '
    + 'from the source id and name no installed package. Defaults to `<manifest.id>-copy`.',
  ),
  targetName: z.string().optional().describe(
    'Display name of the new base. Defaults to the source package\'s `name`.',
  ),
  targetNamespace: z.string().optional().describe(
    'The namespace the copy is renamed into: the new base\'s `namespace`, and the prefix every copied object name '
    + 'takes in place of the source\'s, with every reference to a renamed name rewritten (the rename '
    + '`duplicatePackage` applies). Judged by `manifest.namespace`\'s own declaration; a platform-reserved '
    + 'namespace (`base`, `system`, `sys`) is refused. Absent, the copy keeps the source package\'s namespace.',
  ),
}).strict());

/**
 * The answer of `importUnmanagedPackage`.
 *
 * Transcribed from the producer's declared return. The import is
 * all-or-nothing: every judgeable refusal is raised before the base exists,
 * and a write that fails deletes the base, so a returned answer always means
 * every item was copied — some of them changed on the way, each change named
 * in `notes` or `strippedLocks`. There is no `failed[]` and no `success`
 * verdict to read — a failure is a thrown ADR-0112 error, never a partial answer.
 *
 * `notes` names a copied form written without its public link: one form of a
 * deployment holds an address (ADR-0159, ruled question 3), so a form whose
 * address another form already holds — open or switched off, of another
 * package or an earlier form of this one — is copied without the link rather
 * than refusing the whole install. A form whose address is free keeps it.
 *
 * `strippedLocks` is the copy's one loss, stated rather than silent (ADR-0131
 * D6 and ADR-0010 §3.3 / Phase 4.3; the ruling on the D6 lock fork, record
 * 6119681934): a copy is the environment's own metadata, so the package's
 * protection lock is not copied, in either spelling — the `_lock` envelope or
 * a `protection` block — and each lock dropped is listed as a managed install
 * would have bound it, with the reason the package gave, so an administrator
 * reads why the vendor locked the item before editing it.
 */
export const ImportUnmanagedPackageResponseSchema = lazySchema(() => z.object({
  sourcePackageId: z.string().describe('The id of the package the items were copied from.'),
  sourceVersion: z.string().optional().describe(
    'The version the imported body declared, when it declared one.',
  ),
  targetPackageId: z.string().describe(
    'The new writable base that owns every copied item. Nothing is registered under the source id.',
  ),
  namespace: z.string().describe(
    'The base\'s namespace — the request\'s `targetNamespace` when it named one, else the SOURCE package\'s, '
    + 'kept so every copied object name stays valid.',
  ),
  sourceNamespace: z.string().optional().describe(
    'The SOURCE package\'s namespace, present when the copy was renamed into `namespace` — the provenance of '
    + 'every copied name. Absent when the copy kept the source\'s namespace.',
  ),
  copiedCount: z.number().describe('How many items were copied.'),
  copied: z.array(z.object({
    type: z.string().describe('Metadata type of the copied item.'),
    name: z.string().describe('Name of the copied item.'),
  })).describe('Every item that was copied, in the order it was written.'),
  strippedLocks: z.array(z.object({
    type: z.string().describe('Metadata type of the copied item.'),
    name: z.string().describe('Name of the copied item.'),
    lock: MetadataLockSchema.exclude(['none']).describe(
      'The lock the package shipped on the item — its `protection` block\'s `lock`, else its `_lock`. The copy carries no lock.',
    ),
    reason: z.string().optional().describe(
      'The reason the package gave for that lock, verbatim. Absent when it gave none.',
    ),
  })).describe(
    'Every protection lock the package shipped on a copied item and the copy does not keep, in the order the '
    + 'items were written. Empty when the package locked nothing.',
  ),
  notes: z.array(PackageCopyNoteSchema).optional().describe(
    'What the install changed in an item it copied, one entry per item and change, in the order the items were '
    + 'written: today a form written without its public link (`form_public_link_removed`), because another form '
    + 'already holds that address. Every item named here is in `copied`. Absent when there is nothing to say.',
  ),
}));

/**
 * `GET /packages/:id/customizations` — the request (ADR-0146 D8 item 4).
 *
 * The path's package id and nothing else: the door's query set is CLOSED, so
 * a query parameter is refused `400 VALIDATION_ERROR` naming it rather than
 * ignored (a `?includeDrafts=true` the door never reads must not answer as if
 * it had). Unlike its lifecycle siblings this is not a transcription: the
 * route is new, and this declaration is its contract (Clause-②, widening).
 */
export const GetPackageCustomizationsRequestSchema = lazySchema(() => z.object({
  packageId: z.string().min(1).describe(
    'The installed BASE package whose customizations are read (e.g. "com.acme.crm"). A paired '
    + '`<base>.custom` id is refused `400 VALIDATION_ERROR` with a message naming its base; an id no '
    + 'installed package carries answers `404`.',
  ),
}).strict().describe('Per-package customization read request: the base package id, no query parameters.'));

/**
 * `GET /packages/:id/customizations` — the answer (ADR-0146 D8 item 4, D3).
 *
 * "What did we change on HotCRM", in one read, for an installed base X: the
 * items X's paired `<X>.custom` package overrides, the members it adds to
 * X's objects, and X's items switched off in this deployment. Served rows and
 * ledger rows only: nothing is computed from them but the counts. ⛔ No diff
 * against the base and no `basedOn` verdict (ADR-0146 D2, D6).
 *
 * Enveloped like its lifecycle siblings: the dispatcher answers
 * `{ success, data }`, and this schema declares the `data`. Strict at every
 * level: a member the door starts serving is a change to this declaration
 * first.
 *
 * X with no `.custom` package answers empty lists and zero counts (the read
 * never creates the pair); the switched-off list does not depend on the pair.
 *
 * [#28722, ADR-0029 D7 as amended by ADR-0146 D3] Beside the pair's changes,
 * the same read names what OTHER installed packages bring to X's surface, so
 * Studio can draw those items greyed with their source: `contributions`, one
 * entry per item, each stamped with the package that contributes it. What is
 * listed is exactly three kinds: the fields another package's object extension
 * adds to an object X owns, the flows another package ships whose trigger
 * object X owns, and the navigation items another package's
 * `navigationContributions` add to an app X owns. The entry shape is per kind:
 * a `field` or `flow` entry names the base-owned `object` it is on; a `nav`
 * entry names the base-owned `app` and, when the contribution targets one,
 * its `group`, and never an `object`. The stamp is on the item, so two
 * packages adding a field of the same name are two entries and nothing is
 * joined by name on the client. Neither X's own items nor its pair's are
 * contributions: a pair item that overrides one of X's (a flow included) is in
 * `overrides`, the pair's extension members are in `extensions`, the
 * arrangements its extensions write are in `arrangements`, and any other pair
 * flow is in no list of this answer.
 *
 * [#36626, ADR-0146 D10] `arrangements` names each whole arrangement the
 * pair's object extension of an object X owns writes, one entry per object
 * and key of `CUSTOM_ARRANGEMENT_KEYS` (`fieldGroups`, `relatedLists`,
 * `actionLayout`): the record-page tab list or field groups an administrator
 * arranged, which replaces the owner's. Its own kind, never an `extensions`
 * member: an arrangement is one declaration of the whole object, not a
 * member joining one of its collections. Named, never copied and never
 * compared with the owner's: the arrangement itself is the pair's stored
 * `object_extension` item.
 *
 * [#27928, ruling 6566915346 letter E; served by #28722] A `nav` entry MUST be
 * read from the same `appNavContributions` registry the served app's
 * navigation fold reads (ADR-0029 D7), never joined by name; a disabled
 * package's contributions MUST NOT be listed, as the fold drops them; and the
 * served app's `navigation` stays as declared: no nav item carries a
 * contributor key.
 */
export const GetPackageCustomizationsResponseSchema = lazySchema(() => z.object({
  packageId: z.string().describe('The base package the customizations are of (the request\'s id).'),
  overrides: z.array(z.object({
    type: z.string().describe('Metadata type of the overriding item, canonical singular (e.g. `view`).'),
    name: z.string().describe('Name of the item: the base\'s name it is served under.'),
    member: z.string().optional().describe(
      'The bundle member, for a metadata type whose identity is a pair (`email_template`, identified by '
      + '`(name, locale)`): its discriminator value. Absent for a type whose identity is its name alone.',
    ),
    basedOn: z.string().optional().describe(
      'The base package version the declaration records (`overrides.basedOn`), copied as stored and never '
      + 'judged. Absent when the stored body records none.',
    ),
    version: z.number().int().nonnegative().optional().describe(
      'The overriding item\'s stored history version, when the row carries one.',
    ),
  }).strict()).describe(
    'Every ACTIVE item of the base\'s paired `<base>.custom` package that declares `overrides.package` = '
    + 'the base and that the effective read serves over the base\'s item of the same name: the rows the '
    + 'served-override predicate admits (a declaration from any other package, and an undeclared pair item, '
    + 'are not listed), minus the stored rows every read declines (a shipped flow name). Ordered by type, '
    + 'name and member.',
  ),
  extensions: z.array(z.object({
    object: z.string().describe('The base-owned object the member is added to.'),
    kind: z.enum(['field', 'validation', 'index']).describe('Which collection of the object the member joins.'),
    name: z.string().optional().describe(
      'The member\'s declared name: the field name, the validation rule name, the index name. Absent only for '
      + 'an index declared without a name.',
    ),
    fields: z.array(z.string()).optional().describe('For an index: the fields it covers. Absent for a field or a validation.'),
  }).strict()).describe(
    'Every field, validation rule and index the paired `<base>.custom` package declares in an object '
    + 'extension (`objectExtensions`) of an object the base owns, one entry per member, as the extension '
    + 'declares it. Ordered by object, kind and name.',
  ),
  arrangements: z.array(z.object({
    object: z.string().describe('The base-owned object whose arrangement the pair\'s extension declares.'),
    key: z.enum(CUSTOM_ARRANGEMENT_KEYS).describe(
      'Which arrangement the extension writes, under its key (`CUSTOM_ARRANGEMENT_KEYS`): `fieldGroups`, the '
      + 'record page\'s field groups; `relatedLists`, its tab list (order, titles, hidden tabs); `actionLayout`, '
      + 'its action layout.',
    ),
  }).strict()).describe(
    'Every arrangement the paired `<base>.custom` package writes in an object extension of an object the base '
    + 'owns: one entry per object and key the extension carries a value under (an empty list included), '
    + 'whichever of the base\'s pairs writes it. The extension declares that arrangement whole and it replaces '
    + 'the owner\'s (ADR-0146 D10); the entry names it and nothing more: its content is the pair\'s '
    + '`object_extension` item, and nothing is compared with the base. Ordered by object, then key in the order '
    + '`fieldGroups`, `relatedLists`, `actionLayout`.',
  ),
  switchedOff: z.array(z.object({
    type: z.string().describe('The ledger row\'s metadata type (`flow`, `action`, `position`, …).'),
    name: z.string().describe('The switched-off item\'s name.'),
  }).strict()).describe(
    'Every activation-ledger row (`sys_metadata_activation`) that records the base as its package and '
    + '`active: false`: the base\'s items this deployment switched off. Ordered by type and name.',
  ),
  // The entry shape is per kind (#27928, ruling 6566915346 letter E): a
  // `field` / `flow` entry is on an `object`, a `nav` entry on an `app`. The
  // `field` / `flow` arm accepts exactly what the member's one entry shape
  // accepted before the `nav` kind (the CONTROL pins in the test).
  contributions: z.array(z.discriminatedUnion('kind', [
    z.object({
      kind: z.enum(['field', 'flow']).describe(
        'What is contributed: `field`, a field another package\'s object extension (`objectExtensions`) adds to '
        + 'one of the base\'s objects; `flow`, a flow another package ships whose trigger object (its `start` '
        + 'node\'s `config.objectName`) is one of the base\'s objects.',
      ),
      object: z.string().describe('The base-owned object the item is on: the extended object, or the flow\'s trigger object.'),
      name: z.string().describe('The item\'s name: the field name as the extension declares it, or the flow\'s name.'),
      packageId: z.string().describe(
        'The package that contributes the item: the extension\'s package, or the package the flow is registered '
        + 'under. Never the base and never its `<base>.custom` pair.',
      ),
    }).strict().describe('A field or flow another package contributes to one of the base\'s objects.'),
    z.object({
      kind: z.literal('nav').describe(
        'What is contributed: `nav`, a navigation item another package\'s `navigationContributions` entry adds '
        + 'to the navigation of an app the base owns.',
      ),
      app: z.string().describe('The base-owned app the item is contributed to: the contribution\'s `app`.'),
      group: z.string().optional().describe(
        'The group nav item the contribution targets: its `group`, as the contribution declares it. Absent when '
        + 'the contribution targets the app\'s top level. A group the app does not declare is still named here, '
        + 'though the served navigation appends those items at the app\'s top level.',
      ),
      name: z.string().describe('The nav item\'s id, as the contribution\'s `items` declare it.'),
      packageId: z.string().describe(
        'The package that contributes the item: the package whose `navigationContributions` declares it. Never '
        + 'the base and never its `<base>.custom` pair.',
      ),
    }).strict().describe(
      'A navigation item another installed package contributes to an app the base owns, one entry per item of '
      + 'the contribution\'s `items` (a contributed group\'s children ride inside it and are not entries of their '
      + 'own), read from the same contribution registry the served app\'s navigation fold reads (ADR-0029 D7). '
      + 'An item that declares no `id` (a separator may omit it) has no `name` to give and is not an entry. '
      + 'A disabled package\'s contributions are not listed, as the fold drops them.',
    ),
  ])).describe(
    'Every field, flow and navigation item another installed package contributes to the base, one entry per '
    + 'item and contributing package: the fields of every object extension of an object the base owns, from any '
    + 'package but the base and its pair (a disabled package\'s are not listed, as the served object withholds '
    + 'its extension); every flow registered under such a package whose trigger object the '
    + 'base owns (a flow of a disabled package is not served, so not listed); and every navigation item such a '
    + 'package contributes to an app the base owns (a disabled package\'s are not listed). The entry '
    + 'shape is per `kind`: `object` for `field` and `flow`, `app` and an optional `group` for `nav`. Ordered: '
    + 'the `field` and `flow` entries first, by object, kind, name and package; then the `nav` entries, by app, '
    + 'group (an entry with no group first), name and package.',
  ),
  counts: z.object({
    overrides: z.number().int().nonnegative().describe('`overrides.length`.'),
    extensions: z.number().int().nonnegative().describe('`extensions.length`: members, not objects.'),
    arrangements: z.number().int().nonnegative().describe('`arrangements.length`: object and key pairs, not objects.'),
    switchedOff: z.number().int().nonnegative().describe('`switchedOff.length`.'),
    contributions: z.number().int().nonnegative().describe('`contributions.length`: items, not packages.'),
  }).strict().describe('Each list\'s length, derived from the lists in this same answer.'),
}).strict().describe(
  'Per-package customization read: overrides, extensions, arrangements and switched-off items of one installed '
  + 'base, and the fields, flows and navigation items other packages contribute to it.',
));

/**
 * The request of `ensureCustomizationPackage` — the ONE creation path of a
 * base's paired customization package `<base>.custom` (ADR-0146 D3: "no second
 * door builds the pair"). Given an installed base, the door answers the pair,
 * creating it when it is absent.
 *
 * ENFORCED, like `ImportUnmanagedPackageRequestSchema`: the producer
 * (`@objectstack/metadata-protocol`) parses its request through it, so a key it
 * does not declare is refused rather than ignored. `POST
 * /api/v1/packages/:id/ensure-customization` builds it from the path — the
 * route reads no body — and the actor is never stated here: creating the pair
 * records none, as every package install does.
 *
 * Everything the pair is made of is DERIVED, never requested: its id, its
 * namespace and its dependency range are the base's, through the pairing rules
 * of `@objectstack/spec/kernel` (`customizationPackageId`,
 * `customizationNamespace`, `customizationDependencyRange`). A request that
 * could name them would be a second spelling of the pair.
 */
export const EnsureCustomizationPackageRequestSchema = lazySchema(() => z.object({
  basePackageId: z.string().describe(
    'Id of the installed base whose paired customization package is ensured (`com.acme.crm` → '
    + '`com.acme.crm.custom`). The base must be installed and read-only — a writable base is customized '
    + 'directly — and must not itself be a customization package.',
  ),
}).strict());

/**
 * The answer of `ensureCustomizationPackage`, and the `data` of `POST
 * /api/v1/packages/:id/ensure-customization` (`201` when it created the pair,
 * `200` when the pair was already there).
 *
 * Transcribed from the producer's declared return. Every refusal is a thrown
 * ADR-0112 error raised before anything is written, so a returned answer
 * always names a pair that exists. An existing pair is returned UNCHANGED —
 * never rewritten, never adopted: one that does not declare the namespace and
 * the dependency below is refused, naming what it lacks.
 */
export const EnsureCustomizationPackageResponseSchema = lazySchema(() => z.object({
  basePackageId: z.string().describe('The base the pair customizes.'),
  packageId: z.string().describe('The paired customization package: `<basePackageId>.custom`.'),
  namespace: z.string().describe(
    'The pair\'s namespace: the base\'s namespace followed by `_custom` (`crm` → `crm_custom`), set '
    + 'explicitly and never derived from the pair\'s id. A new object authored into the pair is named '
    + '`<namespace>_<short>`.',
  ),
  dependencyRange: z.string().describe(
    'The range the pair declares on its base in `manifest.dependencies`. A created pair declares `^<major>` '
    + 'of the base\'s version at creation; an existing pair answers the range it declares, unchanged.',
  ),
  created: z.boolean().describe(
    'True when this call created the pair; false when the pair was already installed and was returned '
    + 'unchanged.',
  ),
  writable: z.boolean().describe(
    'Whether the pair is a writable package — the verdict the package read doors serve as `writable`. A '
    + 'created pair is writable; an existing pair delivered by code or an installed artifact is not, and its '
    + 'items are authored where it is built.',
  ),
}));

/**
 * The request of `ensureOrganizationCustomizationPackage` — the ONE creation
 * path of the deployment's organization customization package (ADR-0146 D3 as
 * amended 2026-12-09, merge question 20). The pairs' door is asked with a base
 * and this package has none, so it has a door of its own with the same
 * contract: it creates the package on the first ask and answers it after, and
 * writes nothing else.
 *
 * Its producer (`ensureOrganizationCustomizationPackage`,
 * `@objectstack/metadata-protocol`) parses its request through it, like
 * `EnsureCustomizationPackageRequestSchema`, so any key is refused rather than
 * ignored, and `POST /api/v1/packages/ensure-organization-customization` reads
 * no body, no query and no path parameter — the path segment is a literal,
 * never a package id (an id has at least one dot). The actor is never stated here: creating the
 * package records none, as every package install does.
 *
 * Everything the package is made of is a FIXED CONSTANT of the spec, never
 * requested: its id, its namespace, its name and the types it takes
 * (`@objectstack/spec/kernel` `ORGANIZATION_CUSTOMIZATION_*`). A request that
 * could name them would be a second spelling of the package.
 */
export const EnsureOrganizationCustomizationPackageRequestSchema = lazySchema(() => z.object({}).strict().describe(
  'Request of the organization customization package\'s ensure door. It takes no input: the package\'s id, '
  + 'namespace, name and the types it takes are fixed constants of the spec, never requested. Any key is '
  + 'refused.',
));

/**
 * The answer of `ensureOrganizationCustomizationPackage`, and the `data` of
 * `POST /api/v1/packages/ensure-organization-customization` (`201` when it
 * created the package, `200` when the package was already there).
 *
 * Every refusal of its producer is a thrown ADR-0112 error raised before
 * anything is written, so a returned
 * answer always names a package that exists. An existing package is returned
 * UNCHANGED — never rewritten, never adopted: one that does not declare
 * {@link ORGANIZATION_CUSTOMIZATION_NAMESPACE} is refused, and so is the ask
 * when another package owns that namespace.
 */
export const EnsureOrganizationCustomizationPackageResponseSchema = lazySchema(() => z.object({
  packageId: z.literal(ORGANIZATION_CUSTOMIZATION_PACKAGE_ID).describe(
    'The organization customization package: `com.objectstack.organization-customization`, one per deployment and '
    + 'never one per organization.',
  ),
  namespace: z.literal(ORGANIZATION_CUSTOMIZATION_NAMESPACE).describe(
    'Its namespace, `org_customization`, declared by its manifest and never derived from its id. An install of this '
    + 'id is admitted only with it.',
  ),
  created: z.boolean().describe(
    'True when this call created the package; false when it was already installed and was returned unchanged.',
  ),
  writable: z.boolean().describe(
    'Whether the package is writable — the verdict the package read doors serve as `writable`. A created package '
    + 'is writable: Setup\'s creates of positions and permission sets save into it.',
  ),
}).describe(
  'Answer of the organization customization package\'s ensure door: 201 when this call created it, 200 when it was '
  + 'already installed.',
));

export type DiscardPackageDraftsResponse = z.input<typeof DiscardPackageDraftsResponseSchema>;
/** Post-parse shape of {@link DiscardPackageDraftsResponse} — defaults applied, transforms run (ADR-0122). */
export type DiscardPackageDraftsResponseParsed = z.infer<typeof DiscardPackageDraftsResponseSchema>;
export type ListPackageCommitsResponse = z.input<typeof ListPackageCommitsResponseSchema>;
/** Post-parse shape of {@link ListPackageCommitsResponse} — defaults applied, transforms run (ADR-0122). */
export type ListPackageCommitsResponseParsed = z.infer<typeof ListPackageCommitsResponseSchema>;
export type RevertPackageCommitRequest = z.input<typeof RevertPackageCommitRequestSchema>;
/** Post-parse shape of {@link RevertPackageCommitRequest} — defaults applied, transforms run (ADR-0122). */
export type RevertPackageCommitRequestParsed = z.infer<typeof RevertPackageCommitRequestSchema>;
export type CommitRevertConfirmationDetails = z.input<typeof CommitRevertConfirmationDetailsSchema>;
/** Post-parse shape of {@link CommitRevertConfirmationDetails} — defaults applied, transforms run (ADR-0122). */
export type CommitRevertConfirmationDetailsParsed = z.infer<typeof CommitRevertConfirmationDetailsSchema>;
export type RevertPackageCommitResponse = z.input<typeof RevertPackageCommitResponseSchema>;
/** Post-parse shape of {@link RevertPackageCommitResponse} — defaults applied, transforms run (ADR-0122). */
export type RevertPackageCommitResponseParsed = z.infer<typeof RevertPackageCommitResponseSchema>;
export type RollbackToPackageCommitResponse = z.input<typeof RollbackToPackageCommitResponseSchema>;
/** Post-parse shape of {@link RollbackToPackageCommitResponse} — defaults applied, transforms run (ADR-0122). */
export type RollbackToPackageCommitResponseParsed = z.infer<typeof RollbackToPackageCommitResponseSchema>;
export type PackageExportManifest = z.input<typeof PackageExportManifestSchema>;
/** Post-parse shape of {@link PackageExportManifest} — defaults applied, transforms run (ADR-0122). */
export type PackageExportManifestParsed = z.infer<typeof PackageExportManifestSchema>;
export type PackageExportBundle = z.input<typeof PackageExportBundleSchema>;
/** Post-parse shape of {@link PackageExportBundle} — defaults applied, transforms run (ADR-0122). */
export type PackageExportBundleParsed = z.infer<typeof PackageExportBundleSchema>;
export type MoveIntoPackageItem = z.input<typeof MoveIntoPackageItemSchema>;
/** Post-parse shape of {@link MoveIntoPackageItem} — defaults applied, transforms run (ADR-0122). */
export type MoveIntoPackageItemParsed = z.infer<typeof MoveIntoPackageItemSchema>;
export type MoveIntoPackageRequest = z.input<typeof MoveIntoPackageRequestSchema>;
/** Post-parse shape of {@link MoveIntoPackageRequest} — defaults applied, transforms run (ADR-0122). */
export type MoveIntoPackageRequestParsed = z.infer<typeof MoveIntoPackageRequestSchema>;
export type MoveIntoPackageMovedItem = z.input<typeof MoveIntoPackageMovedItemSchema>;
/** Post-parse shape of {@link MoveIntoPackageMovedItem} — defaults applied, transforms run (ADR-0122). */
export type MoveIntoPackageMovedItemParsed = z.infer<typeof MoveIntoPackageMovedItemSchema>;
export type MoveIntoPackageRefusedItem = z.input<typeof MoveIntoPackageRefusedItemSchema>;
/** Post-parse shape of {@link MoveIntoPackageRefusedItem} — defaults applied, transforms run (ADR-0122). */
export type MoveIntoPackageRefusedItemParsed = z.infer<typeof MoveIntoPackageRefusedItemSchema>;
export type MoveIntoPackageResponse = z.input<typeof MoveIntoPackageResponseSchema>;
/** Post-parse shape of {@link MoveIntoPackageResponse} — defaults applied, transforms run (ADR-0122). */
export type MoveIntoPackageResponseParsed = z.infer<typeof MoveIntoPackageResponseSchema>;
export type DuplicatePackageResponse = z.input<typeof DuplicatePackageResponseSchema>;
/** Post-parse shape of {@link DuplicatePackageResponse} — defaults applied, transforms run (ADR-0122). */
export type DuplicatePackageResponseParsed = z.infer<typeof DuplicatePackageResponseSchema>;
export type ImportUnmanagedPackageRequest = z.input<typeof ImportUnmanagedPackageRequestSchema>;
/** Post-parse shape of {@link ImportUnmanagedPackageRequest} — defaults applied, transforms run (ADR-0122). */
export type ImportUnmanagedPackageRequestParsed = z.infer<typeof ImportUnmanagedPackageRequestSchema>;
export type ImportUnmanagedPackageResponse = z.input<typeof ImportUnmanagedPackageResponseSchema>;
/** Post-parse shape of {@link ImportUnmanagedPackageResponse} — defaults applied, transforms run (ADR-0122). */
export type ImportUnmanagedPackageResponseParsed = z.infer<typeof ImportUnmanagedPackageResponseSchema>;
export type GetPackageCustomizationsRequest = z.input<typeof GetPackageCustomizationsRequestSchema>;
/** Post-parse shape of {@link GetPackageCustomizationsRequest} — defaults applied, transforms run (ADR-0122). */
export type GetPackageCustomizationsRequestParsed = z.infer<typeof GetPackageCustomizationsRequestSchema>;
export type GetPackageCustomizationsResponse = z.input<typeof GetPackageCustomizationsResponseSchema>;
/** Post-parse shape of {@link GetPackageCustomizationsResponse} — defaults applied, transforms run (ADR-0122). */
export type GetPackageCustomizationsResponseParsed = z.infer<typeof GetPackageCustomizationsResponseSchema>;
export type EnsureCustomizationPackageRequest = z.input<typeof EnsureCustomizationPackageRequestSchema>;
/** Post-parse shape of {@link EnsureCustomizationPackageRequest} — defaults applied, transforms run (ADR-0122). */
export type EnsureCustomizationPackageRequestParsed = z.infer<typeof EnsureCustomizationPackageRequestSchema>;
export type EnsureCustomizationPackageResponse = z.input<typeof EnsureCustomizationPackageResponseSchema>;
/** Post-parse shape of {@link EnsureCustomizationPackageResponse} — defaults applied, transforms run (ADR-0122). */
export type EnsureCustomizationPackageResponseParsed = z.infer<typeof EnsureCustomizationPackageResponseSchema>;
export type EnsureOrganizationCustomizationPackageRequest = z.input<typeof EnsureOrganizationCustomizationPackageRequestSchema>;
/** Post-parse shape of {@link EnsureOrganizationCustomizationPackageRequest} — defaults applied, transforms run (ADR-0122). */
export type EnsureOrganizationCustomizationPackageRequestParsed = z.infer<typeof EnsureOrganizationCustomizationPackageRequestSchema>;
export type EnsureOrganizationCustomizationPackageResponse = z.input<typeof EnsureOrganizationCustomizationPackageResponseSchema>;
/** Post-parse shape of {@link EnsureOrganizationCustomizationPackageResponse} — defaults applied, transforms run (ADR-0122). */
export type EnsureOrganizationCustomizationPackageResponseParsed = z.infer<typeof EnsureOrganizationCustomizationPackageResponseSchema>;
