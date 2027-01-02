// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
import { BaseResponseSchema } from './contract.zod';
import { RuntimeAuthoringIssueSchema } from './protocol.zod';
import { InstalledPackageSchema } from '../kernel/package-registry.zod';
import { DependencyResolutionResultSchema } from '../kernel/dependency-resolution.zod';
import { PackageArtifactSchema } from '../kernel/package-artifact.zod';
import { ManifestSchema } from '../kernel/manifest.zod';
import { ArtifactReferenceSchema } from '../marketplace/marketplace.zod';
import { retiredKey } from '../shared/retired-key';
import { strictObject } from '../shared/strict-object';

/**
 * # Package API Protocol
 *
 * REST API endpoint schemas for package lifecycle management.
 *
 * Base path: /api/v1/packages
 *
 * @example Endpoints
 * ```
 * POST   /api/v1/packages                      — Install a package
 * GET    /api/v1/packages                      — List installed packages
 * GET    /api/v1/packages/:packageId           — Get package details
 * POST   /api/v1/packages/:packageId/rollback  — Rollback a package
 * DELETE /api/v1/packages/:packageId           — Uninstall a package
 * ```
 *
 * ## Five declarations of this API live one file over, on purpose
 *
 * The two READ responses (`ListInstalledPackagesResponseSchema`,
 * `GetInstalledPackageResponseSchema`), the installed-row stages they are bound
 * to (`AssembledInstalledPackageSchema`, `InstalledPackageAtEitherStageSchema`)
 * and the `PackageApiContracts` map that names both responses are declared in
 * `./package-api-assembled.zod.ts` and published from
 * `@objectstack/spec/api-assembled`, not from `@objectstack/spec/api`.
 *
 * The reason is weight, not meaning. Four of them carry the ASSEMBLED package
 * body (the fifth, the route map, names two of those four), which is the whole
 * metadata vocabulary (`../stack.zod`) plus the datasource and driver-config
 * validators behind it. While they sat in this
 * file, every `@objectstack/spec/api` bundle linked that tree, and a browser
 * consumer that imported two string constants from `./sortability.zod` paid
 * for all of it: measured at about twice the gzipped bundle of the same import
 * before the stage declarations arrived. The maintainer ruling on #18576
 * (letter B) split the entry so the browser-facing half does not carry them.
 *
 * ⛔ Nothing in this file may import `../stack.zod` or anything that reaches
 * `../data/datasource.zod`: that edge is exactly what the split removed from
 * `@objectstack/spec/api`, and `./api-entry-graph.pin.test.ts` refuses it.
 * A declaration that needs the assembled body goes in the sibling file.
 */

// ==========================================
// 1. Path Parameters
// ==========================================

/**
 * Path parameters for package-level operations.
 */
import { lazySchema } from '../shared/lazy-schema';
export const PackagePathParamsSchema = lazySchema(() => z.object({
  packageId: z.string().describe('Package identifier'),
}));
export type PackagePathParams = z.input<typeof PackagePathParamsSchema>;

// ==========================================
// 2. List Packages (GET /api/v1/packages)
// ==========================================

/**
 * One prescription, two keys — `limit` and `cursor` were the two halves of a
 * pagination capability `GET /api/v1/packages` has never had, so they retire
 * together and raise the same string.
 *
 * Tombstoned rather than deleted for the ADR-0104 reason these request schemas
 * keep paying for: this object is not `.strict()`, so a bare deletion makes Zod
 * SILENTLY STRIP whatever a generated client keeps sending — a clean parse and
 * a parameter that never takes effect, which is this card's own defect moved
 * one layer down. `retiredKey()` types the key as `never` (so `tsc` refuses it
 * at the authoring site) and raises this text at parse time.
 */
const PACKAGES_LIST_PAGINATION_REMOVED =
  '`limit` / `cursor` were removed from GET /api/v1/packages in @objectstack/spec 17.5.0 '
  + '(ADR-0049 enforce-or-remove) — both were declared here and read by nothing: the '
  + 'serving door filters on `status` / `type` / `enabled` and then returns every remaining row, so '
  + 'no page was ever withheld and no continuation token was ever minted. `limit` also '
  + 'declared `.default(50)`, so a reader of the published schema was entitled to believe '
  + 'an unparameterised list is capped at 50 rows; it has never been capped at all, and '
  + 'nothing parses a query string through this schema, so that default has never been '
  + 'stamped onto anything. Delete the key. This route is NOT paginated — it answers the '
  + 'whole installed set, which is a bounded table of tens of rows, and `hasMore` on the '
  + 'response is a constant `false` that is now true by construction. Filter with '
  + '`status`, `type` and `enabled` instead of asking for a window. A first-class package cursor, if '
  + 'one is ever designed, will be a response-minted opaque token, not this key.';

/**
 * Query parameters for listing installed packages.
 *
 * ⭐ The contract this declaration is being held to: every key here is one the
 * serving door — `handlePackagesRequest`'s `parts.length === 0 && m === 'GET'`
 * branch in `packages/runtime/src/domains/packages.ts` — actually reads, and
 * every key that door reads is here. #17667 moved it in BOTH directions
 * (maintainer ruling 2026-09-13, decision batch #126 item 1, route 2): `type`
 * was executed and undeclared, `limit` / `cursor` were declared and never
 * executed.
 *
 * ⭐ The `enabled` leg is closed too, so the symmetry above holds for every
 * key without exception: item 2 of the same ruling made that door read
 * `enabled` (`readEnabledFilter`, the filter line beside the `status` one).
 * ⛔ Do not "close" it the other way by deleting `enabled` — the ruling
 * chose to implement that key, not to retire it, and the door reads it.
 *
 * ⛔ Never add a key here that the door does not read. A declared-and-ignored
 * query parameter fails undetectably: the caller is answered `200` with the
 * unfiltered set and nothing in the status, headers or body distinguishes that
 * from a request served as asked.
 */
export const ListInstalledPackagesRequestSchema = lazySchema(() => z.object({
  /** Filter by package status */
  status: z.enum(['installed', 'disabled', 'installing', 'upgrading', 'uninstalling', 'error']).optional()
    .describe('Filter by package status'),
  /** Filter by enabled state */
  enabled: z.boolean().optional()
    .describe('Filter by enabled state'),
  /**
   * Filter by the installed manifest's `type`.
   *
   * ⭐ DECLARED BECAUSE THE DOOR ALREADY EXECUTES IT, not the other way round:
   * the list branch filters `manifest.type === query.type` on any non-empty
   * value it is given. Declared as an open string rather than a closed
   * vocabulary because that is what the door compares — `ManifestSchema.type`
   * is not a shared enum, and a narrower declaration here would state a
   * rejection this wire does not perform. An unmatched value is not an error;
   * it selects nothing.
   */
  type: z.string().optional()
    .describe('Filter by the installed manifest\'s `type` — exact match, unmatched values select nothing'),
  limit: retiredKey(PACKAGES_LIST_PAGINATION_REMOVED),
  cursor: retiredKey(PACKAGES_LIST_PAGINATION_REMOVED),
}).describe('List installed packages request'));
export type ListInstalledPackagesRequest = z.input<typeof ListInstalledPackagesRequestSchema>;
/** Post-parse shape of {@link ListInstalledPackagesRequest} — defaults applied, transforms run (ADR-0122). */
export type ListInstalledPackagesRequestParsed = z.infer<typeof ListInstalledPackagesRequestSchema>;

// The response half, `ListInstalledPackagesResponseSchema`, is declared in
// `./package-api-assembled.zod.ts` — its rows carry the assembled package body.

// ==========================================
// 3. Get Package (GET /api/v1/packages/:packageId)
// ==========================================

/**
 * Request for getting a single installed package — path parameter plus the one
 * query parameter this door honours.
 *
 * ⭐ `version` is DECLARED BECAUSE THE DOOR ALREADY EXECUTES IT (#17416 made it
 * honoured; #17667 makes the declaration say so). Until now this was
 * `PackagePathParamsSchema` — path params only — so a `?version=` the handler
 * acts on was invisible to anything generated from the contract.
 */
export const GetInstalledPackageRequestSchema = lazySchema(() => PackagePathParamsSchema.extend({
  /**
   * Scope the read to one installed version.
   *
   * What the door does, exactly: the id is resolved FIRST, so an unknown id
   * still answers `404 Package '<id>' not found` whether or not `?version=`
   * rode along; only then is the version compared, by exact string equality
   * against the row's `manifest.version` (falling back to the
   * `installedVersion` mirror). A mismatch is a `404` naming the installed
   * version. The literal `latest` means "whatever is installed" and is
   * therefore equivalent to omitting the key — it is NOT a dist-tag lookup,
   * and there is no semver-range matching at this door. Repeating the
   * parameter is a `400`.
   */
  version: z.string().optional()
    .describe('Scope the read to this exact installed version; `latest` or omitted reads the installed row'),
}).describe('Get installed package request'));
export type GetInstalledPackageRequest = z.input<typeof GetInstalledPackageRequestSchema>;

// The response half, `GetInstalledPackageResponseSchema`, is declared in
// `./package-api-assembled.zod.ts` — its row carries the assembled package body.

// ==========================================
// 4. Install Package (POST /api/v1/packages)
// ==========================================

/**
 * The one sentence an authored install that declares a platform scope is
 * refused with. Exported so a door that re-locates the refusal surfaces this
 * text rather than wording a second one.
 */
export function packageInstallScopeRefusal(input: unknown): string {
  return `manifest.scope ${JSON.stringify(input)} is not a scope a package installed through `
    + 'POST /api/v1/packages may declare: an install there AUTHORS a project package. '
    + '`cloud` and `system` are the scopes of packages the platform ships, which are read-only, '
    + 'so an authored package declaring one could never again be deleted, disabled or '
    + 'overwritten through the API. Remove `scope` (it defaults to `project`), or write `scope: \'project\'`.';
}

/**
 * The manifest an install through `POST /api/v1/packages` carries — on BOTH
 * body forms: the wrapped request's `manifest`, and the bare manifest that is
 * the whole body.
 *
 * It is `ManifestSchema` with ONE key narrowed: `scope` admits only
 * `project` (or absence, which defaults to it). Every other key, the strict
 * close and its unknown-key prescription ride the `.extend()` unchanged.
 *
 * ## Why `scope` narrows here, and only here
 *
 * The package writability rule (`isWritablePackage`,
 * `packages/metadata-protocol/src/package-writability.ts`) judges a registered
 * package read-only by its stored `manifest.scope`: `cloud` and `system` mark
 * a package the platform ships. An install through this door AUTHORS the row,
 * so a manifest that declared one of those scopes produced an authored
 * package that the read-only gate then refused on every API exit — `DELETE`,
 * `PATCH …/disable` and `?overwrite=true` all answered `422`
 * `WRITABLE_PACKAGE_REQUIRED` — and the row survived a restart. The door
 * parses its body through this declaration and answers what it declares
 * (see {@link PackageInstallBodySchema}), so the refusal lands HERE, loud, at
 * parse time.
 *
 * ⛔ Not `ManifestSchema.scope` for every producer: platform packages
 * legitimately carry `cloud` / `system`, and they reach the registry by code
 * boot (`registerApp`), never over this wire. ⛔ Nor a silent rewrite of the
 * declared scope at the door: the author is told, and writes `project`.
 */
export const PackageInstallManifestSchema = lazySchema(() => ManifestSchema.extend({
  scope: z.enum(['project'], { error: (iss) => packageInstallScopeRefusal(iss.input) })
    .default('project')
    .describe('Deployment scope — an authored install is always `project`; `cloud` / `system` are refused (platform-shipped, read-only scopes)'),
  /**
   * Refused: the page belongs to an app the platform loads from its artifact,
   * and a package written through this door, a duplicate of an app included,
   * is the environment's own. Registered here it would be declared and never
   * served.
   */
  settings: z.never({
    error: '`manifest.settings` is the settings page of an app built with `os build` and installed from its package. '
      + 'A package created here, or copied from an app, cannot carry it: only an app that is built and installed can.',
  }).optional().describe('Not accepted here: only an app installed from its built package has a settings page'),
}).describe('Package manifest installed through POST /api/v1/packages (AUTHORING stage; scope is project)'));
export type PackageInstallManifest = z.input<typeof PackageInstallManifestSchema>;
/** Post-parse shape of {@link PackageInstallManifest} — defaults applied, transforms run (ADR-0122). */
export type PackageInstallManifestParsed = z.infer<typeof PackageInstallManifestSchema>;

/**
 * Request body for installing a package, in its WRAPPED form.
 *
 * ## The door this is bound to, and the one it used to name
 *
 * This declaration was bound to `POST /api/v1/packages/install` — a path the
 * real dispatcher answers `handled=false`, because `handlePackagesRequest`
 * has no one-segment `POST` branch and `packages/rest`'s registrar mounts only
 * `POST /api/v1/packages/publish`. The install door that actually serves is
 * `POST /api/v1/packages` (`packages/runtime/src/domains/packages.ts`), and it
 * had no declared request contract at all: the read side was strictly more
 * truthful than the write side producing the rows it describes.
 *
 * The binding now names the serving door. ⛔ Never re-point it at a path on the
 * strength of a docs line or a section heading — «machine-readable surfaces
 * must not lie» is judged against what the composed runtime mounts.
 *
 * ## The manifest STAGE this names
 *
 * `manifest` is {@link PackageInstallManifestSchema} — `ManifestSchema` with
 * `scope` narrowed to `project` — the **AUTHORING** stage: `objects` is
 * `z.array(z.string())`, GLOB PATTERNS naming files a file-based loader should
 * read. That is the only stage this HTTP door is reached at: the ASSEMBLED
 * stage reaches the same table through `ObjectQL.registerApp`, never over this
 * wire. The read doors serve rows from BOTH and say so by name
 * (`InstalledPackageAtEitherStageSchema`, in `./package-api-assembled.zod.ts`);
 * the write door serves one and says so here. ⛔ Naming one stage on a surface
 * reached at two, or two on a surface reached at one, is the same defect in
 * opposite directions.
 *
 * ## CLOSED — an unknown top-level key is refused by name
 *
 * A `strictObject`, like the manifest it carries and the bare form beside it
 * in {@link PackageInstallBodySchema}: one rule for the whole install
 * contract. Why this branch is closed, and what it retired, is recorded on
 * that union's docblock below.
 *
 * @example POST /api/v1/packages
 * { manifest: {...}, platformVersion: '3.2.0', enableOnInstall: true, overwrite: true }
 */
export const PackageInstallRequestSchema = lazySchema(() => strictObject({
  surface: 'this package install request',
  history:
    'Until this shape was closed, an unknown top-level key on the wrapped install body parsed '
    + 'green and was silently dropped, so a misspelled install option was ignored without a '
    + 'word — a caller who asked for the package DISABLED got it installed ENABLED. Remove the '
    + 'key, or spell it as the declared install option it meant; the declared keys are '
    + 'enumerated by `PackageInstallRequestSchema` (@objectstack/spec, api/package-api.zod.ts).',
}, {
  /** Package manifest to install — the AUTHORING stage, `scope` narrowed to `project` ({@link PackageInstallManifestSchema}) */
  manifest: PackageInstallManifestSchema.describe('Package manifest to install (AUTHORING stage: `objects` are glob patterns; `scope` is `project`)'),

  /** User-provided settings at install time */
  settings: z.record(z.string(), z.unknown()).optional()
    .describe('User-provided settings at install time'),

  /**
   * Whether to enable the package immediately after install.
   *
   * ## ⭐ THREE STATES, and absence is one of them — that is why it is
   * `optional()` and NOT `.default(true)`
   *
   * - `true`  — the row is ENABLED after this install, existing or fresh.
   * - `false` — the row is DISABLED after this install: present-but-not-active,
   *   and the disable survives a restart.
   * - ABSENT  — the row KEEPS ITS CURRENT LIFECYCLE STATE. No lifecycle call is
   *   made at all, so a package an operator disabled stays disabled across an
   *   upgrade or a re-install. A FRESH id has no state to keep and lands
   *   ENABLED, which is the registry's own new-row value, ⛔ not a default
   *   this declaration applies.
   *
   * ⭐ 「缺省 = 保持，有旗 = 设置」 — ruled in maintainer batch #157 item 5
   * letter C and implemented at the door (`packages/runtime/src/domains/packages.ts`),
   * which reads the key off the PARSED wrapped request — the body passes
   * {@link PackageInstallBodySchema} first — and makes NO lifecycle call when
   * the key is absent. The declaration followed in batch #210 item 4 letter A.
   *
   * ⛔ `.default(true)` is what this key may never go back to, and the reason
   * is mechanical rather than stylistic: a default RESOLVES absence at parse
   * time, so a parsed request that omitted the key becomes byte-identical to
   * one that set `true`, and the third state stops existing on the published
   * surface while the door still honours it — 「declared ≠ enforced」 on a
   * contract this repo does not own both ends of.
   *
   * ⛔ Nor may the key be made to MEAN nothing in the name of making absence
   * visible: the `true` and `false` arms are unchanged by that ruling and are
   * re-read as such in `package-install-one-authority.test.ts`.
   *
   * ## ⭐ THE ONE AUTHORITY for this key, and the map to the other two
   *
   * `enableOnInstall` is declared in three published schemas. This one is the
   * authority, because it is the request contract of the door that HONOURS it:
   * `POST /api/v1/packages` moves the registry row through the same registry
   * flip and durable state write `PATCH /packages/:id/enable` and
   * `PATCH /packages/:id/disable` use.
   *
   * The other two are re-read here so a reader never has to guess which of
   * three identical-looking declarations governs:
   *
   * - `InstallPackageRequestSchema` (`src/kernel/package-registry.zod.ts`) —
   *   **a COPY of this key**, restated on the in-process protocol primitive
   *   `ObjectStackProtocol.installPackage`. Same type, same optionality, same
   *   meaning; its own implementation HONOURS it on the REGISTRY ROW —
   *   `true` enables, `false` disables, an ABSENT key makes no lifecycle
   *   call at all, the same three states this door implements
   *   (`packages/metadata-protocol/src/protocol.ts`, the `requestedEnabled`
   *   arms). The DURABLE half is not that seam's to write: the
   *   disabled-package record is keyed by ENVIRONMENT, which an
   *   `InstallPackageRequest` does not carry — which is also why this door
   *   still does not forward the key down that seam. It calls
   *   `installPackage({ manifest, settings })` and performs the
   *   enable/disable flip itself, so the record that survives a restart
   *   follows the row this door returned rather than the request's intent.
   *   Held to this declaration by
   *   `package-install-one-authority.test.ts`, not by an import: the authority
   *   sits above `kernel/` in the module graph, so a `…Schema.shape.…`
   *   reference from there is a cycle that dies under `OS_EAGER_SCHEMAS=1`.
   * - `MarketplaceInstallRequestSchema` (`src/marketplace/marketplace.zod.ts`)
   *   — **not this key at all**. That request's subject is a marketplace
   *   listing, its door is the control plane's `POST /api/v1/marketplace/install`,
   *   and its `enableOnInstall` is what a caller asks the marketplace channel
   *   to request on its behalf, one translation upstream of this one. It stays
   *   a declaration of its own and says why at its own site. Its 缺省 cell moved
   *   with the other two so the matrix stays readable as one row per state, ⛔
   *   not because the key was folded.
   *
   * ⛔ Never unify the three silently, in either direction: two of them are
   * one commitment and the third is a different party's.
   */
  enableOnInstall: z.boolean().optional()
    .describe('Whether to enable immediately after install — honoured at POST /api/v1/packages: `true` enables the installed row, `false` disables it, and ABSENT keeps the row\'s current lifecycle state (a fresh install lands enabled)'),

  /**
   * Opt back in to overwriting an already-installed package id.
   *
   * ⭐ DECLARED BECAUSE THE DOOR ALREADY HONOURS IT, not the other way round.
   * `POST /api/v1/packages` CREATES a package: an id that is already installed
   * answers `409 Conflict` rather than silently destroying the existing
   * manifest. `overwrite: true` (body) or `?overwrite=true` (query) is how an
   * intentional upgrade / re-install opts back in — read at
   * `packages/runtime/src/domains/packages.ts`, sent by the first-party SDK
   * (`client.packages.install(m, { overwrite: true })`) and pinned on both
   * sides in `packages/client/src/client.test.ts`.
   *
   * It was a live body key declared by no schema anywhere, so any parse at this
   * door would have STRIPPED it — turning a deliberate re-install into a 409.
   * ⛔ Never remove this declaration while the handler still reads the key.
   */
  overwrite: z.boolean().optional()
    .describe('Overwrite an already-installed package id instead of answering 409 Conflict; an id the deployment ships read-only (code-booted, or scope cloud / system) is refused 422 WRITABLE_PACKAGE_REQUIRED'),

  /** Current platform version for compatibility verification */
  platformVersion: z.string().optional()
    .describe('Current platform version for compatibility verification'),

  /** Artifact reference for the package (if installing from marketplace) */
  artifactRef: ArtifactReferenceSchema.optional()
    .describe('Artifact reference for marketplace installation'),
}).describe('Install package request'));
export type PackageInstallRequest = z.input<typeof PackageInstallRequestSchema>;
/** Post-parse shape of {@link PackageInstallRequest} — defaults applied, transforms run (ADR-0122). */
export type PackageInstallRequestParsed = z.infer<typeof PackageInstallRequestSchema>;

/**
 * The install door's body at WHICHEVER of its two declared forms it arrives in
 * — the wrapped request above, or a BARE manifest as the whole body.
 *
 * ## Why the bare form is declared rather than dropped
 *
 * The door reads `const manifest = body.manifest || body`, so a bare manifest
 * IS a body form it accepts, and first-party callers send it that way — the
 * runtime's own door drives (`package-door-namespace-conflict-code.test.ts`,
 * `domain-handler-registry.test.ts`) post a manifest with no wrapper at all. A
 * contract naming only the wrapped form would refuse bodies this door answers
 * `201` to, which is the defect this declaration exists to stop repeating.
 *
 * What those two drives post IS covered by this branch now — because the
 * drives were completed, ⛔ not because this branch was relaxed. Both used to
 * post a manifest with no `type`, refused here (`invalid_union`) on `type`
 * alone while the door answered it `201`, until PR #20218 made the door parse
 * the whole body and gave each drive the `type: 'app'` it lacked. That was the
 * last key repaired by the PR that made the door parse it: the duplicate-id
 * drive already had its `version` from PR #19326 and its id
 * `com.example.pkg-a` from PR #19473, in place of `pkg-a`, which
 * `MANIFEST_ID_PATTERN` refuses. So
 * `{ id, name: id, namespace, version: '1.0.0', type: 'app' }` and
 * `{ id: 'com.example.pkg-a', name: 'A', version: '1.0.0', type: 'app' }`
 * parse green through this branch, and the door answers both `201` (the
 * second on the `?overwrite=true` limb of its duplicate-id case).
 * `package-api.test.ts` transcribes them as the bodies they post, and pins the
 * bodies they used to post as refused.
 *
 * ## The two branches are disjoint — and BOTH are closed
 *
 * Every parse is a FULL parse of ONE coherent form, the discipline
 * `InstalledPackageAtEitherStageSchema` (`./package-api-assembled.zod.ts`)
 * records on the read side. The
 * two are disjoint by construction — the install manifest
 * ({@link PackageInstallManifestSchema}, an `.extend()` of `ManifestSchema`)
 * is a `strictObject` with no `manifest` key, so a wrapped body can never fall through to the bare
 * branch, and a bare manifest has no `manifest` key, so it can never satisfy
 * the wrapped branch.
 *
 * Both branches refuse an unknown key by name. The bare branch is
 * {@link PackageInstallManifestSchema}, a `strictObject`; the wrapped branch,
 * {@link PackageInstallRequestSchema}, is a `strictObject` too. So
 * `{ manifest, enabledOnInstall: false }` — a misspelled `enableOnInstall` —
 * is refused naming `enabledOnInstall` and offering the declared key, where the
 * wrapped branch used to parse it green with the key DROPPED and the package
 * installed ENABLED: the caller's explicit `false` inverted, with no word said.
 * One rule for the whole install contract — the manifest, the bare form and
 * the wrapped top level. ⛔ No alias and no grace window: the remedy for an
 * unknown top-level key is to remove it, or to spell the declared option it
 * meant.
 *
 * Ruled in decision batch #227 item 3, letter A (ruling record `5856869656`,
 * on #19328). It retires the sentence that stood here forbidding this close,
 * and the reason is mechanical: that sentence rested on «the declaration must
 * not refuse a body the door answers `201` to», which held only while the door
 * did not parse its body. Since `c02fa1276` `POST /api/v1/packages` parses the
 * whole body through this union and answers what it declares, so the door's
 * answer IS this declaration's answer and the premise constrains nothing. The
 * pins live in `package-api.test.ts` (the spec door) and
 * `packages/runtime/src/domains/packages-install-body-contract.test.ts` (the
 * install door).
 *
 * ## The measured residual — CLOSED on the answer; what remains is what is stored
 *
 * This section used to describe the declaration as a SUBSET of the live door:
 * measured through `HttpDispatcher.handlePackages`, the door answered five
 * classes differently from this schema. Every one is closed: the door refuses
 * each class as this union does — `400` / `VALIDATION_ERROR`, nothing
 * installed, ahead of its duplicate-id `409` — and every refusal the door
 * makes on a body's shape alone is this union's:
 *
 * 1. a manifest missing `version` (1a) or `type` (1b) — answered `201`. 1a
 *    closed with PR #19326, which made the door parse
 *    `ManifestSchema.shape.version` by reference; 1b closed with the
 *    whole-body parse (`c02fa1276`, PR #20218);
 * 2. unknown keys on either form — answered `201`. Inside the manifest and on
 *    the bare form they closed with the whole-body parse; at the wrapped top
 *    level, with ruling record `5856869656` (decision batch #227 item 3),
 *    which closed that branch;
 * 3. a string-typed `enableOnInstall` / `overwrite` — `'false'` installed
 *    ENABLED and a body-side `'true'` overwrite was read as ABSENT. Both keys
 *    are `z.boolean()`, so the whole-body parse refuses either string;
 * 4. install options spelled on the BARE form — the door honoured or ignored
 *    them key by key. `ManifestSchema`'s strict close refuses them, and the
 *    door's refusal names the wrapped form;
 * 5. and one class ran the OPPOSITE way: a whitespace-only `id`, which this
 *    declaration admitted while the door trimmed it and answered `400`.
 *    `ManifestSchema.id` carries `MANIFEST_ID_PATTERN` since #17534, which no
 *    whitespace-only string matches, so both faces refuse it.
 *
 * The door-side pins are in `packages/runtime/src/domains/`:
 * `packages-install-body-contract.test.ts` (1b, 2, 3 and 4),
 * `packages-install-manifest-version.test.ts` (1a) and
 * `packages-install-manifest-id.test.ts` (5).
 *
 * What the PARSED value of this declaration still does not describe is what
 * the door STORES. The parse is a gate, not a normaliser: the door hands the
 * install writer the manifest it was SENT, never the parsed copy. So a
 * default this declaration applies at parse time (`scope`,
 * `defaultDatasource`) is not stored. And an unknown key nested in a block
 * the declaration leaves in strip mode — the only kind of position where it
 * still drops such a key rather than refusing it — parses green and is gone from
 * the parsed value, while inside the manifest the door stores it as sent.
 *
 * ⛔ None of this is a licence to relax `ManifestSchema` or either branch, nor
 * to make the door answer a body differently from this declaration: which
 * keys a body may carry is this declaration's decision, and the door asks it.
 *
 * ⚠️ The bare form carries NO install options: `settings`, `enableOnInstall`
 * and `overwrite` are not manifest keys and `ManifestSchema`'s strict close
 * refuses them by name. A bare-form caller reaches `overwrite` through the
 * query string (`?overwrite=true`) alone. ⛔ Do not "fix" that by relaxing
 * either branch — a caller that needs an option sends the wrapped form.
 */
export const PackageInstallBodySchema = lazySchema(() => z.union([
  PackageInstallRequestSchema,
  PackageInstallManifestSchema,
]).describe('Install package request body, wrapped or as a bare manifest'));
export type PackageInstallBody = z.input<typeof PackageInstallBodySchema>;
/** Post-parse shape of {@link PackageInstallBody} — defaults applied, transforms run (ADR-0122). */
export type PackageInstallBodyParsed = z.infer<typeof PackageInstallBodySchema>;

/**
 * Response after installing a package (`POST /api/v1/packages`): the envelope,
 * with the installed row itself as `data`.
 *
 * ## `data` is the BARE row the door serves
 *
 * The install door answers `success(pkg)` with status `201`, where `pkg` is the
 * `InstalledPackage` row `SchemaRegistry.installPackage` recorded, on both
 * install arms (the protocol service's and the no-protocol fallback). So `data`
 * is {@link InstalledPackageSchema}, reused rather than restated.
 *
 * Until #30464 this declared `data: { package, dependencyResolution?,
 * namespaceConflicts?, message? }`, a wrapper no surface ever sent: an
 * integrator coding against it read `data.package` and got `undefined`. The
 * first-party client had already followed the wire (#12034:
 * `client.packages.install` resolves to `InstalledPackage`). ⛔ The fix is the
 * contract following the wire, never the door growing the old envelope.
 *
 * The row is at the AUTHORING stage, because this door installs the manifest
 * its own request schema ({@link PackageInstallBodySchema}) declares. It carries
 * no `writable` / `disableable`: those are the READ doors' per-read verdicts
 * (`InstalledPackageAtEitherStageSchema`, `./package-api-assembled.zod.ts`),
 * which this door does not compute.
 *
 * Contract-vs-wire pin (the real dispatcher's answer parsed with
 * `PackageApiContracts.installPackage.output`):
 * `packages/client/src/packages-write-envelope.test.ts`.
 */
export const PackageInstallResponseSchema = lazySchema(() => BaseResponseSchema.extend({
  data: InstalledPackageSchema.describe('The installed package row, served bare as `data`: the row the registry recorded, at the authoring stage'),
}).describe('Install package response'));
export type PackageInstallResponse = z.input<typeof PackageInstallResponseSchema>;
/** Post-parse shape of {@link PackageInstallResponse} — defaults applied, transforms run (ADR-0122). */
export type PackageInstallResponseParsed = z.infer<typeof PackageInstallResponseSchema>;

// ==========================================
// 5. Upgrade Package (request/response shapes — bound to no route, see `PackageApiContracts` in ./package-api-assembled.zod.ts)
// ==========================================

/**
 * Request body for upgrading a package. No route accepts it — see the note in
 * `PackageApiContracts`.
 *
 * @example
 * { packageId: 'com.acme.crm', targetVersion: '2.0.0', createSnapshot: true }
 */
export const PackageUpgradeRequestSchema = lazySchema(() => z.object({
  /** Package ID to upgrade */
  packageId: z.string().describe('Package ID to upgrade'),

  /** Target version (defaults to latest) */
  targetVersion: z.string().optional()
    .describe('Target version (defaults to latest)'),

  /** New manifest for the target version */
  manifest: ManifestSchema.optional()
    .describe('New manifest for the target version'),

  /** Whether to create a pre-upgrade snapshot */
  createSnapshot: z.boolean().default(true)
    .describe('Whether to create a pre-upgrade backup snapshot'),

  /** Merge strategy for handling customizations */
  mergeStrategy: z.enum(['keep-custom', 'accept-incoming', 'three-way-merge'])
    .default('three-way-merge')
    .describe('How to handle customer customizations'),

  /** Preview upgrade without making changes */
  dryRun: z.boolean().default(false)
    .describe('Preview upgrade without making changes'),

  /** Skip pre-upgrade compatibility checks */
  skipValidation: z.boolean().default(false)
    .describe('Skip pre-upgrade compatibility checks'),
}).describe('Upgrade package request'));
export type PackageUpgradeRequest = z.input<typeof PackageUpgradeRequestSchema>;
/** Post-parse shape of {@link PackageUpgradeRequest} — defaults applied, transforms run (ADR-0122). */
export type PackageUpgradeRequestParsed = z.infer<typeof PackageUpgradeRequestSchema>;

/**
 * Response after upgrading a package.
 */
export const PackageUpgradeResponseSchema = lazySchema(() => BaseResponseSchema.extend({
  data: z.object({
    success: z.boolean().describe('Whether the upgrade succeeded'),
    phase: z.string().describe('Current upgrade phase'),
    // `plan` RETIRED (#25608, ADR-0049) with `kernel/package-upgrade.zod.ts`:
    // it carried the zero-consumer `UpgradePlanSchema`, and no route answers
    // this body (it is bound to none, see the section note above).
    snapshotId: z.string().optional().describe('Snapshot ID for rollback'),
    conflicts: z.array(z.object({
      path: z.string().describe('Conflict path'),
      baseValue: z.unknown().describe('Base value'),
      incomingValue: z.unknown().describe('Incoming value'),
      customValue: z.unknown().describe('Custom value'),
    })).optional().describe('Unresolved merge conflicts'),
    errorMessage: z.string().optional().describe('Error message if failed'),
    message: z.string().optional().describe('Human-readable status message'),
  }),
}).describe('Upgrade package response'));
export type PackageUpgradeResponse = z.input<typeof PackageUpgradeResponseSchema>;
/** Post-parse shape of {@link PackageUpgradeResponse} — defaults applied, transforms run (ADR-0122). */
export type PackageUpgradeResponseParsed = z.infer<typeof PackageUpgradeResponseSchema>;

// ==========================================
// 6. Resolve Dependencies (request/response shapes — bound to no route, see `PackageApiContracts` in ./package-api-assembled.zod.ts)
// ==========================================

/**
 * Request body for resolving package dependencies. No route accepts it — see the
 * note in `PackageApiContracts`.
 *
 * @example
 * { manifest: {...}, platformVersion: '3.2.0' }
 */
export const ResolveDependenciesRequestSchema = lazySchema(() => z.object({
  /** Package manifest whose dependencies to resolve */
  manifest: ManifestSchema.describe('Package manifest to resolve dependencies for'),

  /** Current platform version for compatibility checking */
  platformVersion: z.string().optional()
    .describe('Current platform version for compatibility filtering'),
}).describe('Resolve dependencies request'));
export type ResolveDependenciesRequest = z.input<typeof ResolveDependenciesRequestSchema>;
/** Post-parse shape of {@link ResolveDependenciesRequest} — defaults applied, transforms run (ADR-0122). */
export type ResolveDependenciesRequestParsed = z.infer<typeof ResolveDependenciesRequestSchema>;

/**
 * Response with dependency resolution results.
 */
export const ResolveDependenciesResponseSchema = lazySchema(() => BaseResponseSchema.extend({
  data: DependencyResolutionResultSchema.describe('Dependency resolution result with topological sort'),
}).describe('Resolve dependencies response'));
export type ResolveDependenciesResponse = z.input<typeof ResolveDependenciesResponseSchema>;
/** Post-parse shape of {@link ResolveDependenciesResponse} — defaults applied, transforms run (ADR-0122). */
export type ResolveDependenciesResponseParsed = z.infer<typeof ResolveDependenciesResponseSchema>;

// ==========================================
// 7. Upload Artifact (request/response shapes — bound to no route, see `PackageApiContracts` in ./package-api-assembled.zod.ts)
// ==========================================

/**
 * Request body for uploading a package artifact. No route accepts it — see the
 * note in `PackageApiContracts`.
 *
 * @example
 * { artifact: <metadata>, file: <binary> }
 */
export const UploadArtifactRequestSchema = lazySchema(() => z.object({
  /** Artifact metadata */
  artifact: PackageArtifactSchema.describe('Package artifact metadata'),

  /** SHA256 checksum of the uploaded file (for verification) */
  sha256: z.string().regex(/^[a-f0-9]{64}$/).optional()
    .describe('SHA256 checksum of the uploaded file'),

  /** Publisher authentication token */
  token: z.string().optional()
    .describe('Publisher authentication token'),

  /** Release notes for this version */
  releaseNotes: z.string().optional()
    .describe('Release notes for this version'),
}).describe('Upload artifact request'));
export type UploadArtifactRequest = z.input<typeof UploadArtifactRequestSchema>;
/** Post-parse shape of {@link UploadArtifactRequest} — defaults applied, transforms run (ADR-0122). */
export type UploadArtifactRequestParsed = z.infer<typeof UploadArtifactRequestSchema>;

/**
 * Response after uploading a package artifact.
 */
export const UploadArtifactResponseSchema = lazySchema(() => BaseResponseSchema.extend({
  data: z.object({
    /** Whether the upload succeeded */
    success: z.boolean().describe('Whether the upload succeeded'),
    /** Artifact reference for the uploaded package */
    artifactRef: ArtifactReferenceSchema.optional()
      .describe('Artifact reference in the registry'),
    /** Submission ID for review tracking */
    submissionId: z.string().optional()
      .describe('Marketplace submission ID for review tracking'),
    /** Message */
    message: z.string().optional().describe('Upload status message'),
  }),
}).describe('Upload artifact response'));
export type UploadArtifactResponse = z.input<typeof UploadArtifactResponseSchema>;
/** Post-parse shape of {@link UploadArtifactResponse} — defaults applied, transforms run (ADR-0122). */
export type UploadArtifactResponseParsed = z.infer<typeof UploadArtifactResponseSchema>;

// ==========================================
// 8. Rollback Package (POST /api/v1/packages/:packageId/rollback)
// ==========================================

/**
 * Request body for rolling back a package upgrade.
 */
export const PackageRollbackRequestSchema = lazySchema(() => PackagePathParamsSchema.extend({
  /** Snapshot ID to restore from */
  snapshotId: z.string().describe('Snapshot ID to restore from'),

  /** Whether to also rollback customizations */
  rollbackCustomizations: z.boolean().default(true)
    .describe('Whether to restore pre-upgrade customizations'),
}).describe('Rollback package request'));
export type PackageRollbackRequest = z.input<typeof PackageRollbackRequestSchema>;
/** Post-parse shape of {@link PackageRollbackRequest} — defaults applied, transforms run (ADR-0122). */
export type PackageRollbackRequestParsed = z.infer<typeof PackageRollbackRequestSchema>;

// RETIRED (#12038, maintainer ruling 2026-08-27, sub-question 3A):
// `PackageRollbackResponseSchema` (with its `PackageRollbackResponse` /
// `PackageRollbackResponseParsed` types) declared a VERSION rollback —
// `{ success, restoredVersion?, message? }` — while the live
// `POST /packages/:id/rollback` route posts `{ commitId }` and the dispatcher
// routes it to `rollbackToPackageCommit`, the ADR-0067 COMMIT rollback: a
// different operation with a different result. The `PackageApiContracts`
// `rollbackPackage` entry bound that wrong-operation schema to the exact live
// path, so a future sweep would have read the false declaration as
// authoritative. Both went through the ADR-0087 retirement discipline
// (`RETIRED_DEFS_BY_MAJOR` `api/PackageRollbackResponse`, D3 semantic entry
// `package-rollback-response-retired`). The TRUE contract for the live route
// is `RollbackToPackageCommitResponseSchema` in `./package-lifecycle.zod`.
// `PackageRollbackRequestSchema` above stays published as ruled — only the
// response declaration and the contract-map binding were retired; the request
// schema binds to no route now that the contracts entry is gone.

// ==========================================
// 9. Uninstall Package (DELETE /api/v1/packages/:packageId)
// ==========================================

/**
 * Request for uninstalling a package — path parameter plus the one query
 * parameter this door honours.
 *
 * ⭐ `keepData` is DECLARED BECAUSE THE DOOR ALREADY EXECUTES IT (#17667).
 * Until now this was `PackagePathParamsSchema` — path params only — so the one
 * option that decides whether a tenant's object tables survive an uninstall
 * was declared by no request schema anywhere in the spec.
 */
export const UninstallPackageApiRequestSchema = lazySchema(() => PackagePathParamsSchema.extend({
  /**
   * Remove the package's metadata but PRESERVE its object tables.
   *
   * Omitted or false is the destructive default: storage is torn down with the
   * metadata. The door reads this off the query string and passes
   * `keepData: true` through to `deletePackage`.
   *
   * ⚠️ On the wire the door recognises exactly two spellings — `?keepData=true`
   * and `?keepData=1`. Any other value, `?keepData=yes` included, is read as
   * absent and the tables are DROPPED. Declared as a boolean because that is
   * the option's meaning and the shape the protocol layer receives; the two
   * accepted encodings are stated here rather than widened, because widening
   * the door's own comparison is a runtime change this declaration is not.
   */
  keepData: z.boolean().optional()
    .describe('Preserve object tables and remove metadata only; on the wire, `?keepData=true` or `?keepData=1`'),
}).describe('Uninstall package request'));
export type UninstallPackageApiRequest = z.input<typeof UninstallPackageApiRequestSchema>;

/**
 * Response after uninstalling a package.
 */
export const UninstallPackageApiResponseSchema = lazySchema(() => BaseResponseSchema.extend({
  data: z.object({
    packageId: z.string().describe('Uninstalled package ID'),
    success: z.boolean().describe('Whether uninstall succeeded'),
    message: z.string().optional().describe('Uninstall status message'),
    advisories: z.array(RuntimeAuthoringIssueSchema).optional().describe(
      'What the uninstall leaves for a person to know, in the shape a metadata save answers its findings in: one '
      + '`sync-records-left-shared` for each pull job of the package whose records a job outside it still writes. '
      + 'Those records stay. And one `object-storage-left`, severity `warning`, for each object whose table the '
      + 'uninstall was asked to drop and could not: it names the table and the datasource it is still in, or says that it may be in '
      + 'the default database where that could not be read. '
      + 'Absent when there is nothing to say.',
    ),
  }),
}).describe('Uninstall package response'));
export type UninstallPackageApiResponse = z.input<typeof UninstallPackageApiResponseSchema>;
/** Post-parse shape of {@link UninstallPackageApiResponse} — defaults applied, transforms run (ADR-0122). */
export type UninstallPackageApiResponseParsed = z.infer<typeof UninstallPackageApiResponseSchema>;

// ==========================================
// 10. Package API Error Codes
// ==========================================

/**
 * Error codes specific to Package operations.
 */
export const PackageApiErrorCode = z.enum([
  'package_not_found',
  'package_already_installed',
  'version_not_found',
  'dependency_conflict',
  'namespace_conflict',
  'platform_incompatible',
  'artifact_invalid',
  'checksum_mismatch',
  'signature_invalid',
  'upgrade_failed',
  'rollback_failed',
  'snapshot_not_found',
  'upload_failed',
]);
export type PackageApiErrorCode = z.input<typeof PackageApiErrorCode>;
