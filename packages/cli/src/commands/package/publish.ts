// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `objectstack package publish` — upload a compiled artifact as a versioned
 * package into the caller's organization on ObjectOS Cloud.
 *
 * Flow (ADR-0006 v4 Phase B):
 *   1. POST /cloud/packages                  — ensure a sys_package row exists
 *      keyed by manifest_id. owner_org_id is derived from the caller's
 *      active organization (user mode) or supplied via --org (service mode).
 *   2. POST /cloud/packages/:id/versions     — snapshot dist/objectstack.json
 *      into sys_package_version.manifest_json (status=published).
 *   3. (optional) auto-install into a target environment via --env, the
 *      environment `os environments switch` recorded in cloud.json for the
 *      control plane being published to, or the organization's only
 *      environment (`utils/install-target.ts`, resolved before step 1).
 *
 * This is the "upload my local code to my org" path — the single supported
 * way to publish. (The legacy direct-to-environment `os publish` / `os
 * rollback` commands, which wrote sys_environment_revision, have been
 * removed.)
 *
 * NOTE — `os publish` and `os rollback` above are RETIRED ids, named here on
 * purpose: the sentence is *about* their removal, and neither resolves today.
 * Measured against the built oclif `Config`: the registered `publish` ids are
 * `package publish` and `plugin publish`, and no `rollback` id exists at all.
 * A sweep over the documented CLI invocations in this package will flag both
 * of them as unresolved — leave them. Re-spelling either to a live id would make the
 * sentence false, and deleting the sentence would drop accurate history.
 */

import { readFile } from 'node:fs/promises';
import { resolve as resolvePath, basename, isAbsolute } from 'node:path';
import { Args, Command, Flags } from '@oclif/core';
import {
  CreatePackageRequestSchema,
  explainSolutionTypeContradiction,
  LEGACY_CATEGORY_MAPPING,
  MarketplaceBusinessFunctionSchema,
  PackageSchema,
  type MarketplaceSolutionType,
} from '@objectstack/spec/marketplace';
import { ManifestSchema, resolveInstallModes } from '@objectstack/spec/kernel';
import { platformReservedMarkerRefusal } from '@objectstack/metadata-core';
import { printHeader, printKV, printSuccess, printError, printStep, printWarning, isExitSignal } from '../../utils/format.js';
import { checkReleaseNotes, formatReleaseNotesDiagnostic, readDeclaredReleaseNotes, tryLoadTemplateManifest } from '../../utils/release-notes-check.js';
import { DEFAULT_CLOUD_URL, resolveCloudCredential } from '../../utils/cloud-config.js';
import { describeEnvironment, installTargetLine, resolveInstallTarget, type InstallTargetResolution } from '../../utils/install-target.js';
import { readErrorMessage } from '../../utils/response-envelope.js';
import {
  CONFIRM_UPGRADE_BODY_KEY,
  readPublishRefusal,
  PUBLISH_RETRY_FLAGS,
  retryCommandOf,
  type RetryFlagSpec,
  type PublishRefusal,
} from '../../utils/publish-confirm-upgrade.js';
import {
  CONFIRM_ACCESS_UPGRADE_BODY_KEY,
  hasStop,
  printPreviewedStops,
  printPublishUpgradeStops,
  unconfirmedStops,
} from '../../utils/publish-access-upgrade.js';
import {
  DRY_RUN_BODY_KEY,
  controlPlaneOffersDryRun,
  printDeclaredRenames,
  printPublishPreview,
  previewRefusal,
  previewStops,
  readDryRunAnswer,
  type PublishPreview,
} from '../../utils/publish-dry-run.js';
import { publishedBundle } from '../../utils/artifact-actions.js';
import { publishSizeNotice } from '../../utils/package-body-size.js';
import { listingShortfall } from '../../utils/publish-listing-outcome.js';
import { printPublishRequests } from '../../utils/publish-preview.js';

/**
 * The one rule for a manifest id is `PackageSchema.manifestId` — the schema for
 * the very column this command publishes into (`sys_package.manifest_id`).
 * Imported, never transcribed: a second, hand-copied rule here is what let this
 * preflight admit shapes the control plane refuses (`com.acme.repair_desk`,
 * `COM.ACME.CRM`, `com..acme`, `com.acme.` and — on the explicit
 * `--manifest-id` path — a bare `crm`), while telling the user the contract was
 * `a-z0-9._-`. `CreatePackageRequestSchema` in `cloud/package.zod.ts` reaches
 * for the same declaration the same way.
 *
 * Read through a function rather than a module-level constant so `PackageSchema`
 * stays lazy (`lazySchema`): the first `.shape` access materialises the whole
 * package schema, and `os` boots for many commands that never publish.
 */
function manifestIdSchema() {
  return PackageSchema.shape.manifestId;
}

/** True when `value` is a manifest id the control plane will accept. */
export function isManifestId(value: string): boolean {
  return manifestIdSchema().safeParse(value).success;
}

/**
 * Describe why `value` is not a manifest id, **quoting the schema** — its own
 * `invalid_format` issue for the rule and its `.describe()` for the shape.
 *
 * Deliberately not hand-written: the hand-written sentence this replaces
 * (`Expected reverse-domain form like 'com.acme.crm' (a-z0-9._-)`) named a
 * contract that does not exist, so a user stopped by the CLI would "fix" their
 * id into something like `com.acme.repair_desk` — accepted here, refused by the
 * server. Following the error message led to a second error.
 *
 * Returns `undefined` when `value` is valid.
 */
function explainManifestId(value: string): string | undefined {
  const schema = manifestIdSchema();
  const parsed = schema.safeParse(value);
  if (parsed.success) return undefined;
  const reasons = parsed.error.issues.map((issue) => issue.message).join('; ');
  const expected = schema.description;
  return expected ? `${reasons}. Expected: ${expected}` : reasons;
}

/**
 * Mirror of `manifest.namespace`'s pattern in `@objectstack/spec`
 * (`kernel/manifest.zod.ts`, and `cloud/package.zod.ts` for the publish
 * payload): 2-20 chars, a lowercase letter followed by lowercase letters,
 * digits or underscores. Pinned against the spec schema in
 * `test/package-publish.test.ts`.
 */
export const NAMESPACE_RE = /^[a-z][a-z0-9_]{1,19}$/;

function slugify(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64) || 'app';
}

/** Where a derived manifest id came from — used to make the refusal actionable. */
export type ManifestIdSource = 'artifact-manifest-id' | 'artifact-manifest-name' | 'artifact-filename';

export interface DerivedManifestId {
  /** The id the publish would use. NOT guaranteed valid — the caller parses it. */
  id: string;
  /** Which input produced it. */
  source: ManifestIdSource;
}

/**
 * Decide the manifest_id when the user hasn't passed --manifest-id.
 * Order of precedence:
 *   1. artifact.manifest.id — whenever the artifact DECLARES one
 *   2. local.<artifact.manifest.name slug>
 *   3. local.<artifact filename without extension>
 *
 * ## Step 1 is a declaration, not a candidate
 *
 * A declared `manifest.id` is either used or refused. It is never *skipped* in
 * favour of a derived id, and that is the whole point of this branch's shape:
 * `manifestId` is immutable once published ("renaming a package requires
 * creating a new package"), so the id chosen here is a permanent, globally
 * unique identifier. Falling through on a declared-but-unusable value published
 * an id the author never wrote and cannot rename afterwards, and said nothing —
 * the substituted id appeared in the ordinary progress line, indistinguishable
 * from the case where the artifact declared no id at all.
 *
 * So an unusable declared value reaches the single gate in `run()` and is
 * refused there, quoting the schema and naming where the id came from.
 *
 * ⛔ Honouring such a value instead is not available, and not because anything
 * downstream depends on the derivation — `deriveManifestId` has exactly one
 * non-test caller. It is unavailable because the values that used to fall
 * through here are, by construction, exactly the ones
 * `PackageSchema.shape.manifestId` rejects — and
 * `CreatePackageRequestSchema.manifestId` IS that same schema node, not a copy
 * of it, so it is the declared shape of the `manifest_id` this command POSTs.
 * Forwarding one would only move the same refusal to the server, later and with
 * a worse message.
 *
 * An absent, non-string or blank `manifest.id` is not a declaration, and those
 * fall through to step 2 exactly as before.
 *
 * ## Steps 2 and 3 are the CLI's own invention
 *
 * `slugify` emits lowercase letters, digits and inner hyphens and never opens
 * with a hyphen — one legal segment under the declaration, which lets a segment
 * open with a digit — so a manifest named `2024 App` derives `local.2024-app`
 * and it parses. The derived id still passes through the same gate as every
 * other source, and it is never normalised: minting a different permanent
 * identifier than the inputs imply is worse than saying what is wrong.
 */
export function deriveManifestId(artifact: any, artifactPath: string): DerivedManifestId {
  const explicit = artifact?.manifest?.id;
  if (typeof explicit === 'string' && explicit.trim()) {
    return { id: explicit.trim(), source: 'artifact-manifest-id' };
  }
  const name = artifact?.manifest?.name;
  if (typeof name === 'string' && name.trim()) {
    return { id: `local.${slugify(name)}`, source: 'artifact-manifest-name' };
  }
  return {
    id: `local.${slugify(basename(artifactPath).replace(/\.json$/i, ''))}`,
    source: 'artifact-filename',
  };
}

/** The remedy line for a refused manifest id, by where the id came from. */
function manifestIdRemedy(source: ManifestIdSource | 'explicit'): string {
  switch (source) {
    case 'artifact-manifest-id':
      // Names the conflict: the value is the author's own declaration, and the
      // command is telling them it will not quietly publish under a different
      // one. Removing the key is listed because it is the only way back to the
      // derived id — which used to happen silently.
      return 'It is the `manifest.id` declared by the compiled artifact, and `os package publish` '
        + 'publishes under the id you declared or refuses — it does not substitute a derived one, '
        + 'because manifest_id is immutable once published. Fix `manifest.id` in objectstack.config.ts '
        + 'and rebuild, remove it to derive an id from `manifest.name`, or pass --manifest-id.';
    case 'artifact-manifest-name':
      return 'It was derived from the compiled artifact, from `manifest.name`. Pass --manifest-id, set '
        + '`manifestId` in objectstack.manifest.json, or declare `manifest.id` in objectstack.config.ts '
        + 'and rebuild.';
    case 'artifact-filename':
      return 'It was derived from the artifact filename. Pass --manifest-id, set `manifestId` in '
        + 'objectstack.manifest.json, or give the app a `manifest.name` and rebuild.';
    default:
      return 'Pass a --manifest-id the control plane accepts.';
  }
}

/**
 * Read the metadata namespace off the COMPILED ARTIFACT's manifest — the same
 * place {@link deriveManifestId} reads `manifest.id`.
 *
 * ADR-0048 addendum §A.2 (Phase A1) requires the namespace to travel with the
 * publish payload so the publish-time exclusivity gate has an input to check.
 * It is deliberately NOT overridable by a flag or by `objectstack.manifest.json`
 * (unlike `manifestId`): the namespace is the physical object-name prefix baked
 * into the artifact at build time, and a reservation that names a different
 * string than the package actually ships would be worse than no reservation —
 * a publisher could reserve `foo` while installing `bar_*` objects.
 *
 * Returns `undefined` when the artifact declares no namespace. That is a
 * supported artifact shape (`manifest.namespace` is optional), and §A.2's
 * algorithm opens with `if (namespace is absent) -> allow`.
 */
function readArtifactNamespace(artifact: any): string | undefined {
  const ns = artifact?.manifest?.namespace;
  if (typeof ns !== 'string' || !ns.trim()) return undefined;
  return ns.trim();
}

function deriveDisplayName(artifact: any, manifestId: string): string {
  const n = artifact?.manifest?.name;
  if (typeof n === 'string' && n.trim()) return n.trim();
  return manifestId;
}

function deriveVersion(artifact: any, fallback: string | undefined): string {
  if (fallback) return fallback;
  const v = artifact?.manifest?.version;
  if (typeof v === 'string' && v.trim()) return v.trim();
  // Generate a timestamped pre-release as a last resort so users can publish
  // without bumping manifest.version every time during early iteration.
  const t = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  return `0.0.0-dev.${t}`;
}

/**
 * The refusal for a retired `category`, from the manifest or the hidden
 * `--category` flag, naming the facets that replace it — for the value given
 * when `LEGACY_CATEGORY_MAPPING` knows it.
 *
 * Refused, never dropped: an author who wrote a category meant to classify the
 * package, and silently publishing it unclassified would hide that. Refused
 * before any network call, so nothing is half-published.
 */
export function retiredCategoryRefusal(source: 'manifest' | 'flag', value: unknown): string {
  const where = source === 'flag'
    ? '`--category` was removed'
    : 'objectstack.manifest.json declares `category`, which was removed';
  const head = `${where} in @objectstack/spec 18: the marketplace taxonomy is \`businessFunctions\` `
    + '(1-3 business functions, the primary one first), optional `industries` (up to 3) and `solutionType` '
    + '(`app`, `template` or `connector`).';
  const raw = typeof value === 'string' ? value.trim().toLowerCase() : '';
  const mapping = raw ? LEGACY_CATEGORY_MAPPING[raw] : undefined;
  const functions = MarketplaceBusinessFunctionSchema.options.join(', ');
  const fix = 'Delete `category` and declare the facets in objectstack.manifest.json.';
  if (!mapping) {
    return `${head} ${fix} Business functions: ${functions}.`;
  }
  // `starter` reaches this command from a project scaffolded off the blank
  // template, which shipped it as its own marker. It never classified the
  // project, so the template type the catalog maps it to is not the answer here.
  if (raw === 'starter') {
    return `${head} "starter" was the blank template's own marker, copied into projects scaffolded from it; `
      + `it does not classify your package. ${fix} Business functions: ${functions}.`;
  }
  const tag = 'tag' in mapping && mapping.tag ? ` Keep "${mapping.tag}" in \`tags\` if it helps search.` : '';
  if (mapping.kind === 'unlistable') {
    return `${head} "${raw}" has no replacement: ${mapping.reason}. Delete \`category\`.`;
  }
  if (mapping.kind === 'manual') {
    return `${head} "${raw}" maps to "solutionType": "${mapping.solutionType}", and its business functions are `
      + `yours to choose (1-3 of: ${functions}). ${fix}${tag}`;
  }
  const declared = mapping.businessFunctions.map((f) => `"${f}"`).join(', ');
  const review = mapping.review ? ' Check them: this old value covered several functions.' : '';
  return `${head} "${raw}" maps to "businessFunctions": [${declared}], "solutionType": "${mapping.solutionType}".`
    + `${review} ${fix}${tag}`;
}

/** The facet keys `objectstack.manifest.json` declares, and the wire key each is sent under. */
const TAXONOMY_WIRE_KEYS = {
  businessFunctions: 'business_functions',
  industries: 'industries',
  solutionType: 'solution_type',
  maturity: 'maturity',
} as const;

/**
 * Read the marketplace facets off `objectstack.manifest.json` and check them
 * against the built artifact: each key's own shape (the spec's schema for it),
 * then the declared `solutionType` against what the artifact ships
 * (`explainSolutionTypeContradiction`). Returns the body keys to send, or the
 * refusal. An absent key is not sent, so a re-publish leaves the stored value
 * alone.
 */
export function readPublishTaxonomy(
  manifest: Record<string, unknown>,
  artifact: any,
): { ok: true; body: Record<string, unknown> } | { ok: false; message: string } {
  const body: Record<string, unknown> = {};
  for (const [key, wire] of Object.entries(TAXONOMY_WIRE_KEYS)) {
    if (manifest[key] === undefined) continue;
    const field = CreatePackageRequestSchema.shape[key as keyof typeof TAXONOMY_WIRE_KEYS];
    const parsed = field.safeParse(manifest[key]);
    if (!parsed.success) {
      const why = parsed.error.issues.map((issue) => issue.message).join('; ');
      return { ok: false, message: `objectstack.manifest.json \`${key}\` is not valid: ${why}` };
    }
    body[wire] = parsed.data;
  }
  const solutionType = body.solution_type as MarketplaceSolutionType | undefined;
  if (solutionType !== undefined) {
    const modes = ManifestSchema.shape.installModes.safeParse(artifact?.manifest?.installModes);
    const contradiction = explainSolutionTypeContradiction(solutionType, {
      installModes: resolveInstallModes(modes.success ? { installModes: modes.data } : undefined),
      connectorCount: Array.isArray(artifact?.connectors) ? artifact.connectors.length : 0,
    });
    if (contradiction !== undefined) return { ok: false, message: contradiction };
  }
  return { ok: true, body };
}

/**
 * The refusal for a manifest that still declares the retired `visibility`
 * (ADR-0049, #31035). This command never read it from the file — the
 * `--visibility` flag carries it — so a value written there never took
 * effect. Refused, like the retired `category`, before any network call: an
 * author who wrote it meant to set the package's visibility, and publishing
 * without saying so would hide that it did not.
 */
export function retiredVisibilityRefusal(): string {
  return 'objectstack.manifest.json declares `visibility`, which was removed in @objectstack/spec 18: '
    + '`os package publish` never read it from the file. Delete it and pass --visibility (`private`, `org` '
    + 'or `marketplace`) instead.';
}

/**
 * The refusal for a manifest that still declares the retired `publisher`
 * (ADR-0049, #31035). The platform assigns a package's trust tier from the
 * publisher's credentials, so this command never sent the file's value and an
 * author's claim never took effect. Refused, like `visibility`, before any
 * network call: an author who wrote it meant to claim a trust tier, and
 * publishing without saying so would hide that the claim was never made.
 */
export function retiredPublisherRefusal(): string {
  return 'objectstack.manifest.json declares `publisher`, which was removed in @objectstack/spec 18: '
    + 'the platform assigns a package\'s publisher trust tier from the publisher\'s credentials, and '
    + '`os package publish` never sent it. Delete it.';
}

/**
 * Retired `objectstack.manifest.json` keys that never changed what this
 * command published (ADR-0049, #31035): a parse of the file refuses each one,
 * so this command names them for deletion. A warning, not a refusal: every
 * project scaffolded from the blank template before the retirement carries
 * them (`isStarter: true` included — the platform decides the starter flag and
 * this command never sent it).
 */
export const RETIRED_INERT_MANIFEST_KEYS = ['name', 'specVersion', 'skills', 'scaffold', 'isStarter'] as const;

/** The {@link RETIRED_INERT_MANIFEST_KEYS} that `manifest` declares, in list order. */
export function retiredInertManifestKeys(manifest: Record<string, unknown>): string[] {
  return RETIRED_INERT_MANIFEST_KEYS.filter((key) => manifest[key] !== undefined);
}

/**
 * Keys `objectstack.manifest.json` accepts that this command does NOT carry to
 * the control plane. `preview` is a scaffold-side extra (publish has no
 * screenshot upload path) and is not carried by the hosted catalog yet; that
 * is tracked at {@link CATALOG_SEND_ISSUE}.
 *
 * `visibility`, `publisher` and `isStarter` are no longer here: the file's
 * keys are retired. `visibility` is refused ({@link retiredVisibilityRefusal};
 * the `--visibility` flag carries it), `publisher` is refused
 * ({@link retiredPublisherRefusal}), and `isStarter` is named for deletion
 * ({@link RETIRED_INERT_MANIFEST_KEYS}). ⛔ Never send `publisher` or
 * `isStarter` from the file: both are claims only the platform can judge.
 *
 * `tags` is not here: the hosted route validates and stores it, so it is sent
 * (see the request body in `run()`).
 *
 * Dropping an authored key silently is the defect, so each one the file
 * declares is named in a warning. The warning does not fail the publish.
 *
 * Every `TemplateManifestSchema` key is classified in
 * `test/package-publish-uncarried-manifest-keys.test.ts`, so a key the schema
 * gains later goes red there until publish either sends it or lists it here.
 */
export const UNCARRIED_MANIFEST_KEYS = ['preview'] as const;

/** Where carrying the remaining catalog keys to the hosted control plane is tracked. */
export const CATALOG_SEND_ISSUE = 'https://github.com/objectstack-ai/objectstack/issues/27348';

/** The {@link UNCARRIED_MANIFEST_KEYS} that `manifest` declares, in list order. */
export function uncarriedManifestKeys(manifest: Record<string, unknown>): string[] {
  return UNCARRIED_MANIFEST_KEYS.filter((key) => manifest[key] !== undefined);
}

/**
 * The warnings for the {@link uncarriedManifestKeys} a manifest declares — one
 * for the catalog keys the hosted side does not carry yet — then one for the
 * {@link retiredInertManifestKeys} it still declares. Empty when none.
 */
export function uncarriedManifestWarnings(manifest: Record<string, unknown>): string[] {
  const catalog = uncarriedManifestKeys(manifest);
  const named = (keys: string[]) => keys.map((key) => `\`${key}\``).join(', ');
  const warnings: string[] = [];
  if (catalog.length > 0) {
    const one = catalog.length === 1;
    warnings.push(
      `objectstack.manifest.json declares ${named(catalog)}, which the `
      + 'hosted catalog does not carry yet: `os package publish` does not send '
      + (one ? 'it' : 'them')
      + `, so the published package will not show ${one ? 'it' : 'them'}. See ${CATALOG_SEND_ISSUE}.`,
    );
  }
  const retired = retiredInertManifestKeys(manifest);
  if (retired.length > 0) {
    const one = retired.length === 1;
    warnings.push(
      `objectstack.manifest.json declares ${named(retired)}, which ${one ? 'was' : 'were'} removed in `
      + `@objectstack/spec 18: ${one ? 'it' : 'they'} never changed what \`os package publish\` sent, and a `
      + `parse of the file now refuses ${one ? 'it' : 'them'}. Delete ${one ? 'it' : 'them'}.`,
    );
  }
  return warnings;
}

/**
 * Read a string that is EITHER inlined markdown OR a path relative to
 * the template manifest directory. Treats short, single-line `.md` /
 * `.markdown` strings as paths and reads them; everything else is
 * returned as-is. Path resolution honours absolute paths.
 */
async function resolveLocalizedMarkdown(
  value: string,
  baseDir: string,
): Promise<string> {
  const looksLikePath =
    value.length < 256 &&
    !value.includes('\n') &&
    /\.(md|markdown)$/i.test(value.trim());
  if (!looksLikePath) return value;
  const path = isAbsolute(value) ? value : resolvePath(baseDir, value);
  return await readFile(path, 'utf-8');
}

/**
 * What one successful publish produced — read by `os deploy`, which runs this
 * command for its publish step and then waits on the result. Set only after
 * the version POST succeeded; every refusal leaves it undefined.
 */
export interface PublishOutcome {
  manifestId: string;
  /** `sys_package.id` — the internal id the installation read is keyed by. */
  packageId: string;
  version: string;
  versionId: string | undefined;
  /** The control plane the publish went to, and the credential it used. */
  baseUrl: string;
  token: string;
  /** The environment the control plane reports installing into, when it installed. */
  installedInto: string | undefined;
}

/**
 * The retry a hosted upgrade stop prints: this run's own arguments,
 * pinned to the environment that refused. `--env` is not kept as typed but
 * appended from the resolved target, because the target may have come from
 * `$OS_ENVIRONMENT_ID`, the active environment or the organization's only
 * one — none of which the retry line would otherwise name — and the
 * confirming token names no environment (the same pin `os deploy` makes).
 */
function publishRetryCommand(argv: readonly string[], environmentId: string | undefined): string {
  const keep = environmentId ? new Set([...PUBLISH_RETRY_FLAGS].filter((name) => name !== 'env')) : PUBLISH_RETRY_FLAGS;
  return retryCommandOf(
    'os package publish',
    argv,
    PackagePublish.flags as Record<string, RetryFlagSpec>,
    keep,
    environmentId ? ['--env', environmentId] : [],
  );
}

export default class PackagePublish extends Command {
  /** See {@link PublishOutcome}. */
  outcome: PublishOutcome | undefined;

  /** The refused version POST, when the control plane refused it (`utils/publish-confirm-upgrade.ts`). */
  refusal: PublishRefusal | undefined;

  /**
   * The command an upgrade stop names as its retry. `os deploy` sets it
   * to itself; unset, it is this run's own `os package publish` argv.
   */
  retryCommand: string | undefined;

  /**
   * The dry run's answer (`utils/publish-dry-run.ts`), when the control plane
   * offers one and it was read before the install: the plan, and the stop it
   * predicts. `os deploy` reads it for its `--json` document.
   */
  preview: PublishPreview | undefined;

  /** Set by `os deploy` on its confirmed re-send: the plan was printed on the first pass. */
  skipPreview = false;

  static override description =
    'Publish a compiled artifact as a versioned package in your organization (ADR-0006 v4 Phase B)';

  static override examples = [
    '$ os package publish',
    '$ os package publish --manifest-id com.acme.crm --version 1.2.0',
    '$ os package publish --env env_abc123 --install',
    '$ os package publish --install    # into the active environment (os environments switch)',
    '$ os package publish --install --confirm-upgrade <finding-set>   # confirm the schema findings the refusal printed',
    '$ os package publish --install --confirm-access-upgrade <finding-set>   # confirm the access findings the refusal printed',
    '$ os package publish --visibility marketplace --submit --dry-run   # print what would be sent; publish nothing',
    '$ os package publish --install --dry-run   # print the upgrade plan for the environment; publish nothing',
    '$ os package publish dist/objectstack.json --visibility org --note "first cut"',
    '$ OS_CLOUD_URL=http://localhost:4000 os package publish    # local dev',
  ];

  static override args = {
    artifact: Args.string({
      description: 'Path to the compiled artifact (default: dist/objectstack.json)',
      required: false,
    }),
  };

  static override flags = {
    server: Flags.string({
      char: 's',
      description: 'ObjectOS Cloud control-plane URL (override for self-hosted registries)',
      env: 'OS_CLOUD_URL',
      default: DEFAULT_CLOUD_URL,
    }),
    token: Flags.string({
      char: 't',
      description: 'API key for ObjectOS Cloud (bearer token; defaults to OS_CLOUD_API_KEY / OS_TOKEN)',
      env: 'OS_CLOUD_API_KEY',
    }),
    'manifest-id': Flags.string({
      description: 'Reverse-domain package id (e.g. com.acme.crm). Default: derived from artifact.manifest.id or name.',
      env: 'OS_PACKAGE_MANIFEST_ID',
    }),
    version: Flags.string({
      char: 'v',
      description: 'Semver version (default: artifact.manifest.version or 0.0.0-dev.<timestamp>)',
    }),
    'display-name': Flags.string({
      description: 'Human-readable name shown in the Marketplace (default: artifact.manifest.name)',
    }),
    description: Flags.string({
      description: 'Short package description',
    }),
    // REMOVED with the spec's `category`. Still declared, hidden, so passing
    // it is answered with the facets that replace it rather than oclif's bare
    // "Nonexistent flag".
    category: Flags.string({
      description: 'REMOVED: declare businessFunctions / industries / solutionType in objectstack.manifest.json',
      hidden: true,
    }),
    // ⛔ No `default:` here. The package upsert is also the RE-publish path, and
    // the control plane patches an existing package's visibility whenever the
    // body carries one — it cannot tell a CLI default from a choice. A default
    // on this flag therefore rewrote every package on every publish: a
    // `marketplace` package re-published without repeating the flag silently
    // became `org` and left the marketplace. Omitted flag ⇒ omitted key.
    visibility: Flags.string({
      description:
        "Who can see / install this package. " +
        "'org': auto-visible/installable across your organization's environments. " +
        "'private': only explicitly-granted orgs/envs. " +
        "'marketplace': public after review. " +
        'Omit it to leave an existing package\'s visibility unchanged; a new package then gets ' +
        "the control plane's default ('org' on ObjectOS Cloud).",
      options: ['private', 'org', 'marketplace'],
    }),
    org: Flags.string({
      description: 'owner_org_id (required when using a bearer key in service mode; ignored in user mode)',
      env: 'OS_ORG_ID',
    }),
    env: Flags.string({
      description:
        'Environment id to install the new version into after publish. Defaults to the '
        + 'environment `os environments switch` recorded for this control plane in cloud.json, '
        + "then to your organization's only environment",
      env: 'OS_ENVIRONMENT_ID',
    }),
    install: Flags.boolean({
      description:
        'Install the new version after publishing, into --env or the environment it defaults to. '
        + 'With no environment to name, the command exits non-zero before publishing anything.',
      default: false,
    }),
    // [epic cloud#3652 Q3, #30887] The hosted install's schema upgrade
    // confirmation: sent as `confirm_schema_upgrade` on the version POST.
    'confirm-upgrade': Flags.string({
      description:
        'With --install: confirm the schema findings of this upgrade (a suspected rename, a type change that is not '
        + "safe) with the finding-set token the control plane's refusal printed",
    }),
    // The same confirmation for the access findings of the hosted install:
    // sent as `confirm_access_upgrade` on the version POST.
    'confirm-access-upgrade': Flags.string({
      description:
        'With --install: confirm the access findings of this upgrade (an access choice made in the environment that '
        + "the new version would change) with the finding-set token the control plane's refusal printed",
    }),
    // [#30887, cloud#5409] Print the hosted install's upgrade plan and stop.
    'dry-run': Flags.boolean({
      description:
        'Print what this publish would send (the listing in each language, the visibility, the review or approval '
        + 'asked for, the checksum of the artifact), and stop: no key needed, nothing sent. With --install: print the '
        + 'upgrade plan the install would apply to the environment instead, which needs a control plane that offers a '
        + 'dry run. Nothing is registered, published or installed either way',
      default: false,
    }),
    'seed-sample-data': Flags.boolean({
      description: 'Include sample data when auto-installing',
      default: false,
    }),
    'pre-release': Flags.boolean({
      description: 'Mark this version as a pre-release',
      default: false,
    }),
    submit: Flags.boolean({
      description:
        'After publishing, submit the new version for marketplace review ' +
        "(requires the package's visibility to be marketplace — already stored, or set with " +
        '--visibility marketplace — and a complete listing). Exits non-zero when the version is stored ' +
        'without being submitted.',
      default: false,
    }),
    'auto-approve': Flags.boolean({
      description:
        'Platform admin only: skip the review queue and publish straight to the ' +
        'marketplace catalog. Used by first-party CI / dogfood publishes. Exits non-zero when the ' +
        'version is stored without being approved.',
      default: false,
    }),
    readme: Flags.string({
      description:
        'Inline marketplace README (markdown). Required for marketplace listings unless ' +
        'already stored on the package row. Mutually exclusive with --readme-file.',
    }),
    'readme-file': Flags.string({
      description: 'Path to a marketplace README file (markdown). Read at publish time.',
    }),
    'icon-url': Flags.string({
      description:
        'Public http(s) icon URL shown in the marketplace catalog. Required for ' +
        'marketplace listings unless already stored on the package row. ' +
        'Mutually exclusive with --icon-file.',
    }),
    'icon-file': Flags.string({
      description:
        'Local image file (PNG/JPEG/WebP/SVG, ≤256 KB) to upload to the cloud icon ' +
        'CDN. The server returns a stable URL (e.g. /icons/<manifest>.png) and ' +
        'rewrites sys_package.icon_url for you. Mutually exclusive with --icon-url.',
    }),
    'homepage-url': Flags.string({
      description: 'Public project / docs URL (optional, surfaced in the catalog).',
    }),
    license: Flags.string({
      description: 'SPDX license identifier (e.g. Apache-2.0, MIT).',
    }),
    note: Flags.string({
      char: 'n',
      description: 'Release notes (markdown ok). Overrides `releaseNotesPath` in objectstack.manifest.json.',
    }),
    timeout: Flags.integer({
      description: 'HTTP timeout in milliseconds (0 disables)',
      env: 'OS_CLOUD_TIMEOUT_MS',
      default: 120_000,
    }),
  };

  async run(): Promise<void> {
    const { args, flags } = await this.parse(PackagePublish);

    printHeader('Publish Package');

    try {
      const artifactPath = args.artifact
        ? resolvePath(process.cwd(), args.artifact)
        : resolvePath(process.cwd(), 'dist/objectstack.json');

      printStep(`Loading artifact from ${artifactPath}...`);
      let artifactBytes: Uint8Array;
      let artifactRaw: string;
      try {
        const read = await readFile(artifactPath);
        artifactBytes = read;
        artifactRaw = read.toString('utf-8');
      } catch (err: any) {
        printError(`Cannot read artifact: ${err.message}. Run \`objectstack build\` first.`);
        this.exit(1);
        return;
      }

      let artifact: any;
      try {
        artifact = JSON.parse(artifactRaw);
      } catch (err: any) {
        printError(`Artifact is not valid JSON: ${err.message}`);
        this.exit(1);
        return;
      }
      printSuccess(`Loaded artifact (${(artifactRaw.length / 1024).toFixed(1)} KB)`);

      // Load `objectstack.manifest.json` (optional). Provides declarative
      // defaults for manifestId / displayName / the facets / tagline / readme
      // / per-locale translations etc. CLI flags always win over manifest.
      const tplManifest = await tryLoadTemplateManifest(process.cwd());
      if (tplManifest) {
        printStep(`Loaded objectstack.manifest.json`);
      }
      const m = tplManifest?.data ?? {};
      // The retired `category`, from either source, is refused before
      // anything else is read or sent — see retiredCategoryRefusal.
      if (flags.category !== undefined) {
        printError(retiredCategoryRefusal('flag', flags.category));
        this.exit(1);
        return;
      }
      if (m.category !== undefined) {
        printError(retiredCategoryRefusal('manifest', m.category));
        this.exit(1);
        return;
      }
      if (m.visibility !== undefined) {
        printError(retiredVisibilityRefusal());
        this.exit(1);
        return;
      }
      if (m.publisher !== undefined) {
        printError(retiredPublisherRefusal());
        this.exit(1);
        return;
      }
      const taxonomy = readPublishTaxonomy(m, artifact);
      if (!taxonomy.ok) {
        printError(taxonomy.message);
        this.exit(1);
        return;
      }
      for (const warning of uncarriedManifestWarnings(m)) printWarning(warning);
      const baseDir = tplManifest?.baseDir ?? process.cwd();

      // Release notes: `--note` wins, then the file `releaseNotesPath` names.
      // Judged before any network call; a warning is the author's to weigh.
      const notes = flags.note !== undefined
        ? { text: flags.note, diagnostics: checkReleaseNotes(flags.note, '--note') }
        : await readDeclaredReleaseNotes(m, baseDir);
      for (const d of notes.diagnostics) {
        (d.severity === 'error' ? printError : printWarning)(`Release notes: ${formatReleaseNotesDiagnostic(d)}`);
      }
      if (notes.diagnostics.some((d) => d.severity === 'error')) {
        this.exit(1);
        return;
      }

      // One gate for both paths — the explicitly supplied id and the derived one
      // are parsed by the same schema the control plane parses `manifest_id`
      // with. Keeping a looser local copy "to fail early" is what this command
      // used to do, and it did not fail early: it PASSED early, and the server
      // answered 400.
      const supplied =
        flags['manifest-id']
        ?? (typeof m.manifestId === 'string' ? m.manifestId : undefined);
      const derived = supplied === undefined ? deriveManifestId(artifact, artifactPath) : undefined;
      const manifestId = (supplied ?? derived!.id).trim();
      const manifestIdProblem = explainManifestId(manifestId);
      if (manifestIdProblem !== undefined) {
        printError(
          `Invalid manifest-id '${manifestId}'. ${manifestIdProblem}. `
          + manifestIdRemedy(derived?.source ?? 'explicit'),
        );
        this.exit(1);
        return;
      }
      // ADR-0048 addendum §A.2 Phase A1 — the namespace must reach the control
      // plane, and it must be the artifact's real one. A malformed value is
      // refused here, before any network call: silently dropping it would
      // publish an artifact whose namespace the exclusivity gate never sees,
      // which is precisely the hole this phase exists to close.
      const namespace = readArtifactNamespace(artifact);
      if (namespace !== undefined && !NAMESPACE_RE.test(namespace)) {
        printError(
          `Invalid manifest.namespace '${namespace}' in the artifact. Expected 2-20 characters: ` +
          'a lowercase letter followed by lowercase letters, digits or underscores ' +
          "(e.g. 'crm'). Fix `manifest.namespace` in objectstack.config.ts and rebuild.",
        );
        this.exit(1);
        return;
      }
      // [#40601] The platform's markers are not an author's: a package that
      // declares a platform-reserved namespace, `scope: 'system'` or an id
      // under `com.objectstack.` (the id this command publishes under, so a
      // `--manifest-id` is judged too) would be read as the platform's
      // wherever it is installed. Refused before any network call — the same
      // predicate the install doors ask. The control plane's own publish door
      // is the authority; this is the author's early, named answer.
      const reservedRefusal = platformReservedMarkerRefusal(
        { id: manifestId, namespace, scope: (artifact as { manifest?: { scope?: unknown } } | undefined)?.manifest?.scope },
        { packageId: manifestId, action: 'published' },
      );
      if (reservedRefusal !== undefined) {
        printError(reservedRefusal.message);
        this.exit(1);
        return;
      }
      const displayName = (
        flags['display-name']
        ?? (typeof m.displayName === 'string' ? m.displayName : undefined)
        ?? deriveDisplayName(artifact, manifestId)
      ).trim();
      const version = deriveVersion(artifact, flags.version);

      // Resolve auth + server URL. Credential precedence:
      //   1. explicit --token flag  (or $OS_TOKEN env)
      //   2. ~/.objectstack/cloud.json (written by `os cloud login`)
      //   3. fail with a clear "run `os cloud login`" message
      //
      // Server URL precedence:
      //   1. explicit --server flag (or $OS_CLOUD_URL env)
      //   2. cloud.json's recorded url
      //   3. https://cloud.objectos.ai (DEFAULT_CLOUD_URL)
      //
      // Note: we deliberately do NOT fall back to ~/.objectstack/credentials.json
      // (the *runtime* identity, written by `os login`). Publishing a package
      // and managing a local ObjectOS instance are two distinct identities —
      // see `os cloud login` for the cloud identity.
      // One resolution, shared with `os deploy` (`resolveCloudCredential`).
      const { token = '', baseUrl } = await resolveCloudCredential({ token: flags.token, server: flags.server });
      // Without `--install` a dry run only prints what would be sent, so it needs no key.
      const previewOnly = flags['dry-run'] && !flags.install;
      if (!token && !previewOnly) {
        printError(
          'Not logged in to ObjectOS Cloud. Run `os cloud login` first, or pass --token / set $OS_TOKEN.',
        );
        this.exit(1);
        return;
      }

      // ---- Step 0: where an install goes, decided BEFORE any write ---------
      // `utils/install-target.ts` owns the order (`--env` / $OS_ENVIRONMENT_ID,
      // then the active environment recorded in `cloud.json` FOR THIS CONTROL
      // PLANE, then the organization's only environment) and every refusal.
      // ⛔ It runs ahead of step 1 on purpose: an `--install` that cannot name
      // an environment exits non-zero here, before the package row is touched —
      // a publish that was asked to install and did not must not read as
      // success. `credentials.json` is never read for this value (the url gate
      // lives in `utils/active-environment.ts`; this line must not grow a
      // second one).
      let installTarget: Extract<InstallTargetResolution, { kind: 'resolved' }> | undefined;
      if (flags['confirm-upgrade'] !== undefined && !flags.install) {
        printError('`--confirm-upgrade` confirms the schema findings of an install; add --install, or drop the flag. Nothing was published.');
        this.exit(1);
        return;
      }
      if (flags['confirm-access-upgrade'] !== undefined && !flags.install) {
        printError('`--confirm-access-upgrade` confirms the access findings of an install; add --install, or drop the flag. Nothing was published.');
        this.exit(1);
        return;
      }
      if (flags.install) {
        const resolution = await resolveInstallTarget({
          subject: '`--install`',
          explicit: flags.env,
          baseUrl,
          token,
          timeoutMs: flags.timeout,
        });
        if (resolution.kind === 'refused') {
          printError(resolution.message);
          this.exit(1);
          return;
        }
        installTarget = resolution;
      }

      // The version POST's body: the dry run (below) sends exactly what the
      // install sends, plus `dry_run`.
      const versionBody = (): Record<string, any> => {
        const body: Record<string, any> = {
          version,
          bundle: publishedBundle(artifact),
          is_pre_release: flags['pre-release'] || /-(alpha|beta|rc|dev|preview|staging|pr)/i.test(version),
        };
        if (notes.text) body.release_notes = notes.text;
        if (flags.submit) body.submit_for_review = true;
        if (flags['auto-approve']) body.auto_approve = true;
        if (installTarget) {
          body.install_env_id = installTarget.environmentId;
          body.seed_sample_data = flags['seed-sample-data'];
          if (flags['confirm-upgrade'] !== undefined) body[CONFIRM_UPGRADE_BODY_KEY] = flags['confirm-upgrade'];
          if (flags['confirm-access-upgrade'] !== undefined) body[CONFIRM_ACCESS_UPGRADE_BODY_KEY] = flags['confirm-access-upgrade'];
        }
        return body;
      };
      // [#47976] Said before the first request; the control plane decides.
      const sizeNotice = publishSizeNotice(publishedBundle(artifact));
      if (sizeNotice) printWarning(sizeNotice);
      // The confirmations this run sends, and the command its stops name.
      const sent = { access: flags['confirm-access-upgrade'], schema: flags['confirm-upgrade'] };
      const retryCommand = (): string => this.retryCommand ?? publishRetryCommand(this.argv, installTarget?.environmentId);
      const where = installTarget ? describeEnvironment({ id: installTarget.environmentId, displayName: installTarget.displayName }) : '';

      // ---- Step 0b: --install --dry-run — the plan, and nothing written ---
      // The package is named by its manifest id (the version route reads an id
      // or a manifest id), so the package row is not touched either.
      if (flags['dry-run'] && installTarget) {
        const versionsUrl = `${baseUrl}/api/v1/cloud/packages/${encodeURIComponent(manifestId)}/versions`;
        const post = this.postJson.bind(this);
        if (!(await controlPlaneOffersDryRun(post, versionsUrl, token, flags.timeout))) {
          printError(
            `${baseUrl} does not offer a dry run of an install (or does not know ${manifestId} yet). Nothing was sent `
            + 'that could store anything. Publish without `--dry-run`: an upgrade that renames or retypes a stored '
            + 'field, or changes an access choice made in the environment, stops before anything is published, listing '
            + 'its findings.',
          );
          this.exit(1);
          return;
        }
        const answer = await this.postJson(versionsUrl, { ...versionBody(), [DRY_RUN_BODY_KEY]: true }, token, flags.timeout);
        const preview = answer.ok ? readDryRunAnswer(answer.body) : undefined;
        if (!preview) {
          printError(answer.ok
            ? `${baseUrl} answered the dry run without \`dry_run: true\`; check whether ${version} was stored.`
            : `Dry run failed (${answer.status}): ${answer.error}`);
          this.refusal = answer.ok ? undefined : readPublishRefusal(answer);
          this.exit(1);
          return;
        }
        this.preview = preview;
        printPublishPreview(preview, manifestId, where);
        // Previewed, not refused: the stops are reported, and the run that
        // would meet them is named, but a dry run that read its plan succeeds.
        const stops = previewStops(preview);
        printPreviewedStops(stops, retryCommand(), sent);
        if (preview.widenedPermissions) {
          // The publish route sends no consent, so a widening is refused
          // (PERMISSION_RECONSENT_REQUIRED) whatever the schema verdict says.
          console.log('');
          printWarning('The install would be refused: this version asks for the permissions listed above beyond what the installation granted. Nothing installs until someone accepts that widening for the installation.');
        }
        // Access choices that could not be read are not "nothing to confirm".
        if (!hasStop(stops) && !preview.widenedPermissions && !preview.unavailable.includes('access')) {
          console.log('');
          printSuccess(`Dry run: the install would apply this plan without asking. Nothing was published or installed.`);
        } else {
          printStep('Dry run: nothing was published or installed.');
        }
        return;
      }

      // ---- Step 1: ensure sys_package row ---------------------------------
      // Manifest defaults already loaded above; CLI flags win.
      const pkgBody: Record<string, any> = {
        manifest_id: manifestId,
        display_name: displayName,
      };
      // Absent flag ⇒ absent key, so the control plane keeps an existing
      // package's visibility and applies its own default to a new one.
      // `CreatePackageRequestSchema.visibility` is optional; see the flag.
      if (flags.visibility) pkgBody.visibility = flags.visibility;
      // Absent namespace ⇒ absent key. `CreatePackageRequestSchema.namespace`
      // is optional and §A.2 allows an unnamespaced publish; sending `null` or
      // `''` would turn "declares no namespace" into a value the gate has to
      // interpret.
      if (namespace) pkgBody.namespace = namespace;
      // A top-level `tagline` has no column on the hosted side: `description`
      // is the catalog's short listing text. So a tagline stands in for the
      // description only when neither the flag nor the file gives one, and is
      // otherwise not sent — and the author is told, not dropped silently.
      // The per-locale `translations.*.tagline` below is a different path.
      const tagline = typeof m.tagline === 'string' && m.tagline.trim() ? m.tagline.trim() : undefined;
      const desc = flags.description ?? (typeof m.description === 'string' ? m.description : undefined);
      if (desc) {
        pkgBody.description = desc;
        if (tagline) {
          printWarning(
            'objectstack.manifest.json declares a top-level `tagline`, which the hosted catalog does not store, '
            + 'and a description is already given, so `os package publish` does not send it. The catalog\'s '
            + 'short listing text is `description`.',
          );
        }
      } else if (tagline) {
        pkgBody.description = tagline;
      }
      // The marketplace facets (`businessFunctions`, `industries`,
      // `solutionType`, `maturity`), already checked above. `category` never
      // reaches this point.
      Object.assign(pkgBody, taxonomy.body);
      // Listing tags, as the author wrote them. The hosted route owns the
      // shape and the bounds (it trims, de-duplicates and caps them) and
      // answers a 400 that is printed as it is; this command keeps no copy of
      // those numbers. An absent key leaves the stored tags alone; `[]` clears
      // them.
      if (m.tags !== undefined) pkgBody.tags = m.tags;
      if (flags.org) pkgBody.owner_org_id = flags.org;
      if (flags['icon-url'] && flags['icon-file']) {
        printError('Pass either --icon-url or --icon-file, not both.');
        this.exit(1);
        return;
      }
      const iconUrl = flags['icon-url'] ?? (typeof m.iconUrl === 'string' ? m.iconUrl : undefined);
      if (iconUrl) pkgBody.icon_url = iconUrl;
      const homepage = flags['homepage-url'] ?? (typeof m.homepageUrl === 'string' ? m.homepageUrl : undefined);
      if (homepage) pkgBody.homepage_url = homepage;
      const license = flags.license ?? (typeof m.license === 'string' ? m.license : undefined);
      if (license) pkgBody.license = license;

      // Resolve readme: --readme wins, then --readme-file, then manifest.readmePath.
      // Don't auto-discover a README.md in cwd — that often leaks dev
      // notes into the catalog.
      if (flags.readme && flags['readme-file']) {
        printError('Pass either --readme or --readme-file, not both.');
        this.exit(1);
        return;
      }
      if (flags.readme) {
        pkgBody.readme = flags.readme;
      } else if (flags['readme-file']) {
        const readmePath = resolvePath(process.cwd(), flags['readme-file']);
        try {
          pkgBody.readme = await readFile(readmePath, 'utf-8');
        } catch (err: any) {
          printError(`Cannot read --readme-file '${readmePath}': ${err.message}`);
          this.exit(1);
          return;
        }
      } else if (typeof m.readmePath === 'string' && m.readmePath.trim()) {
        const readmePath = isAbsolute(m.readmePath) ? m.readmePath : resolvePath(baseDir, m.readmePath);
        try {
          pkgBody.readme = await readFile(readmePath, 'utf-8');
        } catch (err: any) {
          printError(`Cannot read manifest.readmePath '${readmePath}': ${err.message}`);
          this.exit(1);
          return;
        }
      }

      // Marketplace per-locale translations. Schema is
      // `PackageTranslationsSchema` from @objectstack/spec/marketplace. Per-entry
      // `readme` may be inlined markdown OR a path (e.g. `README.zh-CN.md`)
      // — we resolve paths against the manifest directory.
      if (m.translations && typeof m.translations === 'object') {
        const out: Record<string, Record<string, any>> = {};
        for (const [locale, entryRaw] of Object.entries(m.translations as Record<string, unknown>)) {
          if (!entryRaw || typeof entryRaw !== 'object') continue;
          const entry = entryRaw as Record<string, any>;
          const resolved: Record<string, any> = {};
          for (const key of ['displayName', 'description', 'tagline'] as const) {
            if (typeof entry[key] === 'string' && entry[key].trim()) resolved[key] = entry[key];
          }
          if (typeof entry.readme === 'string' && entry.readme.trim()) {
            try {
              resolved.readme = await resolveLocalizedMarkdown(entry.readme, baseDir);
            } catch (err: any) {
              printError(`Cannot read translations['${locale}'].readme: ${err.message}`);
              this.exit(1);
              return;
            }
          }
          if (entry.screenshotCaptions && typeof entry.screenshotCaptions === 'object') {
            resolved.screenshotCaptions = entry.screenshotCaptions;
          }
          if (Object.keys(resolved).length > 0) out[locale] = resolved;
        }
        if (Object.keys(out).length > 0) pkgBody.translations = out;
      }

      // `--icon-file` is read here, ahead of the first request, so the dry run
      // and the publish refuse the same file and a bad one leaves no package row.
      let icon: { bytes: Uint8Array; contentType: string } | undefined;
      if (flags['icon-file']) {
        const iconPath = resolvePath(process.cwd(), flags['icon-file']);
        let bytes: Uint8Array;
        try {
          bytes = await readFile(iconPath);
        } catch (err: any) {
          printError(`Cannot read --icon-file '${iconPath}': ${err.message}`);
          this.exit(1);
          return;
        }
        const contentType = guessImageContentType(iconPath);
        if (!contentType) {
          printError(`Cannot infer image type from '${iconPath}'. Use a .png/.jpg/.jpeg/.webp/.svg file.`);
          this.exit(1);
          return;
        }
        icon = { bytes, contentType };
      }

      if (previewOnly) {
        printPublishRequests({
          baseUrl,
          artifactBytes,
          packageBody: pkgBody,
          versionBody: versionBody(),
          icon: icon && { bytes: icon.bytes.length, contentType: icon.contentType },
        });
        return;
      }

      printStep(`Registering package '${manifestId}'...`);
      const pkgRes = await this.postJson(`${baseUrl}/api/v1/cloud/packages`, pkgBody, token, flags.timeout);
      if (!pkgRes.ok) {
        printError(`Register package failed (${pkgRes.status}): ${pkgRes.error}`);
        this.exit(1);
        return;
      }
      const pkg = pkgRes.body?.data ?? pkgRes.body;
      printSuccess(`${pkg?.created ? 'Created' : 'Updated'} sys_package ${pkg?.id} (${manifestId})`);
      // The visibility the package now has: the control plane's answer, else
      // the value this publish explicitly asked for (the upsert stores it).
      // With the flag omitted only the control plane knows — there is no
      // local default to fall back on, and the summary says so.
      const visibility: string | undefined =
        typeof pkg?.visibility === 'string' ? pkg.visibility : flags.visibility;

      // ---- Step 1b: optional icon upload ---------------------------------
      // When --icon-file is set we upload raw bytes BEFORE version publish.
      // The icon route updates sys_package.icon_url to a stable served URL
      // (e.g. /icons/<manifest>.png) — that way the marketplace-policy
      // validator at version-publish time sees an icon and won't 422.
      if (icon) {
        printStep(`Uploading icon (${icon.bytes.length} bytes, ${icon.contentType})...`);
        const iconRes = await this.postBinary(
          `${baseUrl}/api/v1/cloud/packages/${encodeURIComponent(pkg.id)}/icon`,
          icon.bytes,
          icon.contentType,
          token,
          flags.timeout,
        );
        if (!iconRes.ok) {
          printError(`Icon upload failed (${iconRes.status}): ${iconRes.error}`);
          this.exit(1);
          return;
        }
        const iconUrl = iconRes.body?.data?.icon_url ?? iconRes.body?.icon_url;
        if (iconUrl) printKV('  Icon URL', String(iconUrl));
      }

      // ---- Step 2: create sys_package_version -----------------------------
      const versionsUrl = `${baseUrl}/api/v1/cloud/packages/${encodeURIComponent(pkg.id)}/versions`;
      const verBody = versionBody();
      if (installTarget && installTarget.source !== 'flag') printStep(installTargetLine(installTarget));

      // ---- Step 2a: the plan first, where the control plane offers a dry run.
      // Where it does not, nothing is previewed and the install's own refusal
      // is the stop (`utils/publish-dry-run.ts`).
      if (installTarget && !this.skipPreview && (await controlPlaneOffersDryRun(this.postJson.bind(this), versionsUrl, token, flags.timeout))) {
        const answer = await this.postJson(versionsUrl, { ...verBody, [DRY_RUN_BODY_KEY]: true }, token, flags.timeout);
        const preview = answer.ok ? readDryRunAnswer(answer.body) : undefined;
        if (answer.ok && !preview) {
          printError(`${baseUrl} answered the dry run without \`dry_run: true\`; check whether ${version} was stored before publishing again.`);
          this.exit(1);
          return;
        }
        // A refused dry run prints nothing here: the real POST below is judged
        // the same way and answers the authoritative refusal.
        if (preview) {
          this.preview = preview;
          printPublishPreview(preview, manifestId, where);
          const stops = unconfirmedStops(previewStops(preview), sent);
          if (hasStop(stops)) {
            this.refusal = previewRefusal(preview, manifestId, stops);
            printPublishUpgradeStops(stops, retryCommand(), sent);
            this.exit(1);
            return;
          }
        }
      }

      printStep(`Publishing version ${version}...`);
      const verRes = await this.postJson(
        versionsUrl,
        verBody,
        token,
        flags.timeout,
      );
      if (!verRes.ok) {
        this.refusal = readPublishRefusal(verRes);
        const stops = { access: this.refusal.accessUpgrade, schema: this.refusal.schemaUpgrade };
        if (hasStop(stops)) {
          printPublishUpgradeStops(stops, retryCommand(), sent);
          this.exit(1);
          return;
        }
        printError(`Publish version failed (${verRes.status}): ${verRes.error}`);
        // 422 surfaces marketplace policy violations — show them so the author
        // knows what to fix without crawling the server log.
        const failViolations = Array.isArray(verRes.body?.violations) ? verRes.body.violations : [];
        if (failViolations.length > 0) {
          console.log('');
          console.log('  Marketplace policy violations:');
          for (const v of failViolations) console.log(`    • ${v}`);
          console.log('');
          console.log(
            '  Fix the items above on the sys_package row (use --readme / --readme-file,\n' +
            '  --icon-url, --description; the facets in objectstack.manifest.json) and re-run with\n' +
            '  --submit or --auto-approve.',
          );
        }
        this.exit(1);
        return;
      }
      const ver = verRes.body?.data ?? verRes.body;
      this.outcome = {
        manifestId,
        packageId: String(pkg?.id ?? ''),
        version: String(ver?.version ?? version),
        versionId: typeof ver?.id === 'string' ? ver.id : undefined,
        baseUrl,
        token,
        installedInto: ver?.installation
          ? String(ver.installation.environment_id ?? installTarget?.environmentId ?? '')
          : undefined,
      };
      const violations = Array.isArray(verRes.body?.violations) ? verRes.body.violations : [];
      const warnings = Array.isArray(ver?.warnings) ? ver.warnings : [];

      console.log('');
      printSuccess('Package published');
      printKV('  Package',        manifestId);
      printKV('  Package ID',     String(pkg?.id ?? '—'));
      if (namespace) printKV('  Namespace', namespace);
      printKV('  Version',        String(ver?.version ?? version));
      printKV('  Version ID',     String(ver?.id ?? '—'));
      if (ver?.checksum) printKV('  Checksum', String(ver.checksum).slice(0, 16));
      printKV('  Visibility',     visibility ?? 'not reported by the control plane');
      if (pkg?.owner_org_id) printKV('  Owner Org', String(pkg.owner_org_id));
      if (ver?.installation) {
        console.log('');
        printSuccess('Installed into environment');
        printKV('  Environment', String(ver.installation.environment_id ?? installTarget?.environmentId ?? '—'));
        printKV('  Installation', String(ver.installation.installation_id ?? '—'));
        printDeclaredRenames(this.preview);
      }
      printKV('  Server',         baseUrl);

      // Surface the listing state so authors know whether their package is
      // public yet. With --submit it lands in pending_review; with
      // --auto-approve it goes straight to approved (admins only). An asked-for
      // review or approval that did not happen is the error at the very end.
      const listingStatus = typeof ver?.listing_status === 'string' ? ver.listing_status : undefined;
      const shortfall = listingShortfall({
        submit: flags.submit,
        autoApprove: flags['auto-approve'],
        status: listingStatus,
        visibility,
        version: String(ver?.version ?? version),
      });
      if (ver?.listing_status) {
        console.log('');
        printKV('  Listing', String(ver.listing_status));
        if (ver.listing_status === 'draft' && visibility === 'marketplace' && shortfall === undefined) {
          console.log('');
          console.log(
            '  Hint: visibility is marketplace but the version is still draft. Pass --submit on the\n' +
            '        next publish (or POST /cloud/packages/:id/versions/:vid/submit) to request review.',
          );
        }
        if (ver.listing_status === 'pending_review') {
          console.log('');
          console.log('  A platform admin will review this version and either approve or reject it.');
        }
        if (ver.listing_status === 'approved') {
          console.log('');
          console.log('  Version is live in the public marketplace catalog.');
        }
      }
      if (warnings.length > 0) {
        console.log('');
        for (const w of warnings) console.log(`  ⚠️  ${w}`);
      }
      if (violations.length > 0) {
        console.log('');
        console.log('  Marketplace policy violations:');
        for (const v of violations) console.log(`    • ${v}`);
      }
      if (shortfall !== undefined) {
        console.log('');
        printError(shortfall);
        this.exit(1);
      }
    } catch (error) {
      if (isExitSignal(error)) throw error;
      printError((error as Error).message);
      this.exit(1);
    }
  }

  /**
   * Tiny fetch wrapper that returns a normalised envelope so the command
   * body can stay flat. Honours an AbortController timeout.
   */
  private async postJson(
    url: string,
    body: unknown,
    token: string | undefined,
    timeoutMs: number,
  ): Promise<{ ok: boolean; status: number; body: any; error?: string }> {
    const controller = new AbortController();
    const timer = timeoutMs > 0 ? setTimeout(() => controller.abort(), timeoutMs) : undefined;
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      let parsed: any = null;
      try { parsed = await response.json(); } catch { /* empty/non-json */ }
      if (!response.ok) {
        return { ok: false, status: response.status, body: parsed, error: readErrorMessage(parsed, response) };
      }
      return { ok: true, status: response.status, body: parsed };
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        return {
          ok: false,
          status: 0,
          body: null,
          error: `Request timed out after ${timeoutMs}ms. Use --timeout <ms> to extend it (0 disables).`,
        };
      }
      return { ok: false, status: 0, body: null, error: err?.message ?? String(err) };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /**
   * POST raw bytes with a binary Content-Type. Used by the icon upload
   * step — the cloud icon route reads `req.rawBody()`.
   */
  private async postBinary(
    url: string,
    body: Uint8Array,
    contentType: string,
    token: string | undefined,
    timeoutMs: number,
  ): Promise<{ ok: boolean; status: number; body: any; error?: string }> {
    const controller = new AbortController();
    const timer = timeoutMs > 0 ? setTimeout(() => controller.abort(), timeoutMs) : undefined;
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': contentType,
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: new Blob([new Uint8Array(body)]),
        signal: controller.signal,
      });
      let parsed: any = null;
      try { parsed = await response.json(); } catch { /* empty/non-json */ }
      if (!response.ok) {
        return { ok: false, status: response.status, body: parsed, error: readErrorMessage(parsed, response) };
      }
      return { ok: true, status: response.status, body: parsed };
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        return { ok: false, status: 0, body: null, error: `Request timed out after ${timeoutMs}ms.` };
      }
      return { ok: false, status: 0, body: null, error: err?.message ?? String(err) };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}

/** Map a local file extension to the cloud icon route's accepted Content-Type. */
function guessImageContentType(filePath: string): string | null {
  const m = filePath.toLowerCase().match(/\.([a-z0-9]+)$/);
  if (!m) return null;
  switch (m[1]) {
    case 'png':  return 'image/png';
    case 'jpg':
    case 'jpeg': return 'image/jpeg';
    case 'webp': return 'image/webp';
    case 'svg':  return 'image/svg+xml';
    default:     return null;
  }
}
