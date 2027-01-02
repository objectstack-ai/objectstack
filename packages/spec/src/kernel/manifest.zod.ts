// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
// The install modes, declared zod-free so `@objectstack/spec/browser-safe` can serve
// them (#40029); re-exported below so `./kernel` serves the same array.
import { INSTALL_MODES } from './install-modes';
import { CORE_PLUGIN_TYPES } from './plugin.zod';
import { PROTOCOL_MAJOR } from './protocol-version';
import { SEMVER_2_0_0_VERSION_PATTERN } from './version-grammar';
import { MANIFEST_ID_PATTERN, NAMESPACE_PATTERN } from './address-grammar';
import { enumWithRetiredValues, retiredKey } from '../shared/retired-key';
import { closedObject, strictObject, strictObjectError } from '../shared/strict-object';
import { formatSuggestion } from '../shared/suggestions.zod';
import { SeedSchema } from '../data/seed.zod';
import { NavigationContributionSchema } from '../ui/app.zod';
import { AppSettingsSchema } from '../system/app-settings.zod';

// ─────────────────────────────────────────────────────────────────────
// Plugin distribution (ADR-0025 §3.2) — authoritative shapes.
//
// These are the canonical schemas for a signed, permissioned plugin
// package. The cloud control plane mirrors them when it validates a
// published `.osplugin` manifest and persists the declared metadata onto
// `sys_package_version`; cloud swaps its local stopgap for these imports
// (see cloud docs/design/plugin-distribution-framework-tasks.md F1).
// ─────────────────────────────────────────────────────────────────────

/**
 * The block's own answer to a flat LIST — the one `invalid_type` it names,
 * carried on the block's error map because that is the only map a type
 * failure at this position consults (a map on the enclosing manifest is never
 * reached, and a manifest-level refinement never runs once a property has
 * failed its type). Same shape as `ListViewExportOptionsSchema`'s bare-array
 * answer (`ui/list-view-export-options.ts`).
 *
 * Worded to be true on BOTH carriers, because both read this one declaration:
 * a package manifest's `permissions`, where a list was the retired legacy
 * form and the ADR-0087 conversion strips it from existing sources, and
 * `EnvironmentArtifactSchema.grantedPermissions`, whose values are this very
 * schema and where a list was never legal — hence the two-clause
 * `os migrate meta` sentence naming the case the conversion covers.
 */
const PLUGIN_PERMISSIONS_LIST_FORM =
  'Expected the plugin permission block `{ services?, hooks?, network?, fs? }`, received a flat list. '
  + 'A list of permission strings was the legacy form of a package manifest\'s `permissions`, removed in '
  + '@objectstack/spec 18 (ADR-0049 enforce-or-remove) — no loader ever read it: what a package is '
  + 'granted at load is the consented grant set, never the manifest\'s list. Name what the plugin may touch '
  + 'in the four lists instead — platform services, lifecycle hooks, network hosts and filesystem paths, '
  + 'e.g. `{ services: [\'object\'], network: [\'api.acme.com\'] }`. A permission string has no mechanical '
  + 'mapping onto them, so translate each one by hand, or delete `permissions` when the plugin needs none. '
  + 'Run `os migrate meta --from 17` to list the mechanical edits for the package manifest case; '
  + '`--write` applies the ones it can prove, and a granted-permission record is not a source it reads.';

const PLUGIN_PERMISSIONS_SHAPE = {
  services: z.array(z.string()).optional()
    .describe('Platform services the plugin may resolve (e.g. "object", "http")'),
  hooks: z.array(z.string()).optional()
    .describe('Lifecycle hooks the plugin may register (e.g. "record.beforeInsert")'),
  network: z.array(z.string()).optional()
    .describe('Network hosts the plugin may reach (e.g. "api.acme.com")'),
  fs: z.array(z.string()).optional()
    .describe('Filesystem paths the plugin may access'),
};

/**
 * The unknown-key map `strictObject()` would build for this block. Spelled out
 * rather than through `strictObject()` only so the list answer above can sit
 * in front of it; the surface, the history, the aliases and the registered
 * declaration are the ones the block has always had.
 */
const pluginPermissionsUnknownKeyError = strictObjectError({
  surface: 'the `permissions` block of this package manifest',
  history:
    'This block has refused unknown keys since it was introduced, but through zod\'s own '
    + 'bare message: a transposed `hoooks` was echoed back and nothing else — no surface, no '
    + 'rename — while every neighbouring block on this manifest named all three. Reaching '
    + 'the author one level down inside the `permissions` union made that the whole message, '
    + 'and this block decides which services, hooks, network hosts and filesystem paths the '
    + 'plugin may touch. The declared keys are `services`, `hooks`, `network` and `fs`.',
  aliases: {
    // These two are the unreachable case: edit distance cannot reach a
    // two-letter abbreviation from the word it abbreviates, and `fs` is the
    // one key here an author is most likely to spell out in full.
    filesystem: 'fs',
    paths: 'fs',
    // `hosts` is the opposite case, and the stronger reason to curate an
    // entry: it IS within budget of `hooks`. The fallback budget is
    // `Math.max(2, Math.floor(key.length / 3))` (`shared/suggestions.zod.ts`),
    // so a 5-character key gets 2, and `hosts`/`hooks` differ by exactly 2.
    // Without this line the fallback answers `hosts` -> `hooks`, pointing the
    // author at lifecycle hooks on the one block that also grants network
    // access. This alias overrides a confident WRONG suggestion rather than
    // filling a silent gap, and `manifest-unknown-keys.test.ts` pins that.
    hosts: 'network',
  },
}, PLUGIN_PERMISSIONS_SHAPE);

/**
 * Structured permission grants requested by a plugin (ADR-0025 §3.2).
 * Each list scopes one capability surface the plugin may touch. The
 * install-time consent flow (ADR §3.5 step 2) turns this declaration into
 * the persisted `granted_permissions` set, which the loader REGISTERS on the
 * PluginPermissionEnforcer at load (#13457).
 *
 * ⚠️ **Registered is not enforced.** Nothing queries that registry: the
 * enforcer's gates are reachable only through `SecurePluginContext`, which
 * has no production construction site, and its fs/network gates are called
 * by nothing at all. A grant declared here records which surfaces were
 * consented to and REFUSES NOTHING today — authoring this block does not
 * confine the plugin. The per-plugin context that would make it refuse is
 * the ADR-0025 materialize seam (measured and recorded in commit aaacf1d5c).
 *
 * The consented set reaches the runtime on the environment artifact
 * envelope — `EnvironmentArtifactSchema.grantedPermissions`
 * (`system/environment-artifact.zod.ts`, #14865): a map keyed by this
 * manifest's `id` whose values are this very schema. The loader reads it
 * from the environment-local carrier at materialize time, never from
 * `sys_package_installation` directly (ADR-0003 / cloud ADR-0007). Absent
 * there = no consent record; `{}` = consented to nothing.
 *
 * This block is the ONLY form a manifest's `permissions` takes. The flat
 * `string[]` it used to be unioned with was retired (ADR-0049
 * enforce-or-remove, ADR-0087 conversion `manifest-permissions-string-list-removed`):
 * no reader in this repository ever acted on that list — the loader registers
 * the consented grant set, never the manifest's request — and a list has no
 * mechanical mapping onto the four surfaces below, so the conversion strips it
 * and the author translates. A list reaching this block is answered by
 * {@link PLUGIN_PERMISSIONS_LIST_FORM} rather than by zod's bare type error.
 *
 * Closed exactly as `strictObject()` closes a shape; the `prime` handle is
 * forwarded so the unknown-key map is still built on the refusal path
 * (`closedObject`'s contract). The accept set is the block's own — the list
 * answer only rewords the type error a non-object already raised.
 *
 * @example
 * ```jsonc
 * { "services": ["object", "http"], "hooks": ["record.beforeInsert"],
 *   "network": ["api.acme.com"], "fs": [] }
 * ```
 */
export const PluginPermissionsSchema = closedObject(z.object(PLUGIN_PERMISSIONS_SHAPE, {
  error: Object.assign(
    (issue: Parameters<z.core.$ZodErrorMap>[0]) => (
      issue.code === 'invalid_type' && Array.isArray(issue.input)
        ? PLUGIN_PERMISSIONS_LIST_FORM
        : pluginPermissionsUnknownKeyError(issue)
    ),
    { prime: () => (pluginPermissionsUnknownKeyError as { prime?: () => void }).prime?.() },
  ),
}).strict()).describe('Structured plugin permission grants (ADR-0025 §3.2)');

export type PluginPermissions = z.input<typeof PluginPermissionsSchema>;

/**
 * A manifest's `permissions` value — the structured plugin permission block
 * above, and nothing else.
 *
 * It used to be a union of that block and a legacy flat list of permission
 * strings; the list arm was retired (ADR-0049 enforce-or-remove, ADR-0087
 * conversion `manifest-permissions-string-list-removed`), so this is the block
 * itself, by identity. The name survives as the manifest slot's declaration:
 * `ManifestSchema.permissions` reads it, and a consumer holding the manifest
 * reading imports it under the name it always had.
 */
export const ManifestPermissionsSchema = PluginPermissionsSchema;

export type ManifestPermissions = z.input<typeof ManifestPermissionsSchema>;

/**
 * Compatibility ranges for a package (ADR-0025 §3.2, §3.10 #3).
 *
 * - `protocol` (the metadata/runtime contract version) is checked first, by
 *   major, at every load. Without it `platform` stands in, by major too.
 * - `platform` (the ObjectStack release) is checked beside it at every install,
 *   minor and patch included: a package that needs something 19.3 added says
 *   `>=19.3.0`, and a 19.2 system refuses the install naming both versions
 *   (`OS_PLATFORM_INCOMPATIBLE`). In an app of several packages every package's
 *   range counts. A prerelease counts as its release. An app that is installed
 *   already keeps loading after the platform moves; the log and its page say so.
 */
export const PluginEnginesSchema = strictObject({
  surface: 'the `engines` block of this package manifest',
  history:
    'Until this block was closed, an unknown key inside `engines:` parsed green and was '
    + 'silently dropped — a transposed `protocl` left `engines.protocol` undeclared, so the '
    + 'load-time protocol handshake had no range to check and every runtime accepted the '
    + 'package. The declared keys are `platform` and `protocol`.',
}, {
  platform: z.string().optional()
    .describe('ObjectStack release this package runs on, as a SemVer range (e.g. ">=19.3.0"). Checked at install, minor and patch included; a range that cannot be read is not enforced'),
  protocol: z.string().optional()
    .describe('Runtime/metadata protocol range, checked first (ADR §3.10 #3)'),
}).describe('Plugin compatibility ranges (ADR-0025 §3.2)');

export type PluginEngines = z.input<typeof PluginEnginesSchema>;

/**
 * Trust / isolation tier the plugin DECLARES (ADR-0025 §3.6):
 * - `node`    — in-process, full PluginContext (first-party / verified only)
 * - `sandbox` — QuickJS-WASM, capability-gated surface
 * - `worker`  — out-of-process (reserved)
 *
 * ⚠️ WHERE THIS IS ENFORCED, AND WHERE IT IS NOT — the two halves are not the
 * same answer, so read both before treating a declared tier as isolation.
 *
 * ENFORCED at the cloud marketplace **publish gate**: an unverified publisher
 * requesting the `node` tier is hard-rejected (HTTP 422) and the submission is
 * forced to manual review. That gate is a real consumer of this key, which is
 * why the tier is not a candidate for retirement.
 *
 * ENFORCED at load for a plugin `os plugin install` installed (ADR-0025 §3.5
 * M1): the boot-time loader (`packages/runtime/src/installed-plugin-loader.ts`,
 * `dispatchPluginRuntime`) dispatches on the tier before it imports anything.
 * `node` is imported in process with a full PluginContext — author code in
 * the host process, T0, NOT isolation. `sandbox` and `worker` are REFUSED by
 * name until M3 routes them, with no in-process fallback, and an installed
 * plugin that declares no tier is refused too (default-deny). So a declared
 * `sandbox` is never run unconfined: today it is not run at all. The QuickJS
 * runner under `packages/runtime/src/sandbox/` is the hook / action
 * SCRIPT-BODY sandbox and is not reached from a plugin's declared tier yet.
 *
 * A plugin a stack's own `plugins` array names is the app's code and is not
 * dispatched on this field.
 */
export const PluginRuntimeSchema = z
  .enum(['node', 'sandbox', 'worker'])
  .describe(
    'Plugin trust tier the plugin declares (ADR-0025 §3.6) — enforced at the cloud '
    + 'marketplace publish gate (an unverified publisher requesting `node` is rejected with '
    + 'HTTP 422 and forced to manual review) and at boot for a plugin `os plugin install` '
    + 'installed: only `node` is loaded (in process, not isolated); `sandbox` and `worker` are '
    + 'refused until they are routed (ADR-0025 M3), never run in process instead',
  );

export type PluginRuntime = z.input<typeof PluginRuntimeSchema>;

// `packaging: 'manifest-deps'` — the retired member's prescription
// (`enumWithRetiredValues`, `../shared/retired-key.ts`). Declared with `//` on
// purpose: an enum's error map consumes it, it is no documented surface.
//
// ADR-0025 v2 §3.3 (maintainer decision Q6, 2026-10-28): the strategy existed
// on the build side only — `os plugin build` left the `package.json`
// dependencies out of the bundle and packed `package.json` + `pnpm-lock.yaml`
// for an install-time resolution nothing ever ran — so `bundled` is the one
// strategy and the build forks are gone. The ADR-0087 D2 conversion
// `manifest-packaging-manifest-deps-removed` (`conversions/registry.ts`)
// strips the value from existing stack sources and stored artifacts, which
// lands them on `bundled`, the build's only behaviour.
const PACKAGING_RETIRED = {
  'manifest-deps':
    "`packaging: 'manifest-deps'` was removed in @objectstack/spec 18.3.0 (ADR-0025 v2 §3.3, ADR-0049 "
    + 'enforce-or-remove) — nothing ever installed the dependencies it left out of the bundle, so a plugin '
    + 'built with it could not load them. Delete the key: `bundled` is the default and the only strategy, '
    + 'and `os plugin build` inlines every dependency except the host-provided `@objectstack/*` packages. '
    + 'Coming from 17.x, start from 17 instead of 18.2. Run `os migrate meta --from 18.2` to list the mechanical edits for the stack manifest case; `--write` '
    + 'applies the ones it can prove, and an `objectstack.plugin.json` is not a source it reads: delete the '
    + 'key there by hand.',
} as const;

/**
 * Dependency packaging strategy (ADR-0025 v2 §3.3): `bundled` — every
 * dependency except the host-provided `@objectstack/*` packages is inlined
 * into `dist/index.mjs`, so install is unpack + verify with no npm or
 * toolchain at install time, and a native (`.node`) addon is refused by
 * `os plugin build`. It is the one strategy and the default, so the key is
 * optional and an absent one means the same. The former `manifest-deps`
 * member was retired (#27123) and is refused at parse with its prescription.
 */
export const PluginPackagingSchema = enumWithRetiredValues(['bundled'], PACKAGING_RETIRED)
  .describe(
    'Dependency packaging strategy (ADR-0025 v2 §3.3): `bundled` is the only one and the default — every '
    + 'dependency except the host-provided `@objectstack/*` packages is inlined into the artifact, and '
    + '`os plugin build` refuses a native (`.node`) addon',
  );

export type PluginPackaging = z.input<typeof PluginPackagingSchema>;

/**
 * Per-file content digests of the packaged artifact (ADR-0025 §3.2),
 * mapping artifact-relative path → digest string (e.g. "sha256-<base64>").
 *
 * COMPUTED AND SELF-CHECKED BY THE PUBLISHER. `os plugin build` computes the
 * map into the compiled manifest, and the `os plugin publish` preflight
 * re-hashes the artifact bytes against it, refusing the upload on a digest
 * mismatch, a declared entry with no file, or a packaged file the map does
 * not declare (#13464). An absent map is a permissive pass — the field is
 * `.optional()`.
 *
 * RE-VERIFIED AT UNPACK BY `os plugin install`. The local install loop
 * (ADR-0025 §3.5 M1) re-hashes the unpacked files against the map before it
 * materializes anything, and refuses the install by name on the same three
 * findings; an absent map is the same permissive pass there. This check sits
 * beside the install's signature check over the whole artifact, and neither
 * replaces the other. The cloud control plane stores the artifact blob
 * opaquely and checks nothing against the map.
 */
export const PluginIntegritySchema = z
  .record(z.string(), z.string())
  .describe('Per-file content digests of the plugin artifact (ADR-0025 §3.2)');

export type PluginIntegrity = z.input<typeof PluginIntegritySchema>;

/**
 * Schema for the ObjectStack Manifest.
 * This defines the structure of a package configuration in the ObjectStack ecosystem.
 * All packages (apps, plugins, drivers, modules) must conform to this schema.
 *
 * CLOSED against unknown keys (`strictObject`), like every inner authorable
 * surface the #4001 campaign closed and the top-level stack door (#8687) one
 * level up. Before this, an unknown key inside `manifest:` parsed green and
 * was silently dropped at every door — measured on 17.2.0 at all seven:
 * `defineStack` / `os validate` / `os compile` (`ObjectStackDefinitionSchema`),
 * `devPlugins[]`, the artifact `packages[]` entry (authoring and assembled),
 * `os plugin build` (`objectstack.plugin.json`), the Studio package form, the
 * `InstalledPackage` row schema and the package request/snapshot wire shapes
 * that embed this one. A transposed `namesapce` therefore left
 * `manifest.namespace` undefined, and the namespace decides every object's
 * table name, REST path and the install-time namespace gate (ADR-0129 D1-D2,
 * ADR-0048 §3.2, ADR-0130 D1/D3) — a two-letter transposition shipped objects
 * under a name the author never wrote, with exit 0. The nested `contributes`,
 * `contributes.kinds[]`, `engine` and `engines` blocks are closed under the
 * same measurement (the same doors, the same silent drop one level down).
 *
 * The retired keys stay `retiredKey()` tombstones rather than becoming
 * `guidance` entries: a tombstone types the key `never` for `tsc` AND raises
 * its prescription at parse, which is strictly stronger than a curated
 * unknown-key line, and `strictObject` keeps tombstones out of the rename
 * candidates (`acceptsNothing`) so a typo is never pointed at a dead key.
 * `main` is DECLARED rather than curated: the `os plugin build` door reads it
 * off the source manifest and writes it into the compiled one, so a
 * prescription telling authors to delete it would have described neither
 * file (see the key's own doc below).
 * 
 * @example App Package
 * ```yaml
 * id: com.acme.crm
 * version: 1.0.0
 * type: app
 * name: Acme CRM
 * description: Customer Relationship Management system
 * objects:
 *   - "./src/objects/*.object.yml"
 * ```
 */
export { MANIFEST_ID_PATTERN };

/**
 * The example ids the refusal shows an author, and the same two the TSDoc on
 * {@link ManifestSchema}'s `id` carries as `@example`.
 *
 * They are one list so the refusal cannot show an example the schema would
 * reject: `manifest.test.ts` asserts every entry here matches
 * {@link MANIFEST_ID_PATTERN}. An example that fails its own rule teaches the
 * exact wrong thing to the author who is already stuck.
 *
 * Both are neutral reverse-domain ids (#22093): `com.acme.crm` is the id the
 * Studio package dialog already offers, and `org.example.help-desk` shows the
 * other common prefix and an inner hyphen. They used to be two real products'
 * ids (`com.steedos.crm`, `org.apache.superset`), which put another vendor's
 * namespace in front of every author refused at the package door.
 */
export const MANIFEST_ID_EXAMPLES = ['com.acme.crm', 'org.example.help-desk'] as const;

/**
 * The remedy a rejected package id carries (#4001: a refusal names the key,
 * echoes the value, and prescribes the fix).
 *
 * The headline sentence names the thing in product words — "Invalid package
 * id '<value>'." — and the authoring key rides in the second sentence as a
 * parenthetical locator (#22093). The key stays in the text because some
 * doors that answer with this sentence return it as a bare message with no
 * separate location field (`POST /api/v1/packages` answers
 * `deps.error(message, 400)`, no details), and the key is what tells a caller
 * which of several id-shaped inputs was refused. It no longer leads, so a
 * surface that shows the headline alone shows no JSON path.
 *
 * The suggestion arm is deliberately conditional. A bare word — the shape the
 * scaffolder and `os init` used to produce, and what an author reaches for
 * first — has one obvious repair, `com.example.<value>`, and offering it is the
 * whole difference between a rule restated and a fix. But a bare word may itself
 * be unusable: `manifest.namespace` admits underscores, so `my_app` prefixed
 * still fails this pattern. So the candidate is VERIFIED against the pattern
 * before it is offered, hyphenating underscores when that is what rescues it,
 * and no suggestion is made at all when nothing mechanical does.
 *
 * @param key - The authoring path to name, e.g. `manifest.id` or `manifestId`.
 * @param input - Whatever the author actually wrote.
 */
export function manifestIdRefusal(key: string, input: unknown): string {
  const received = typeof input === 'string' ? input : String(input ?? '');
  const examples = MANIFEST_ID_EXAMPLES.map((e) => `'${e}'`).join(' or ');
  const base =
    `Invalid package id '${received}'. A package id (\`${key}\`) is written in reverse-domain `
    + `notation, like ${examples} — lowercase dot-separated segments of letters, digits and `
    + 'inner hyphens; a segment may not open with a hyphen; underscores are not admitted.';

  // Two mechanical repairs, tried in order, and only ever OFFERED once the
  // candidate has been checked against the pattern itself:
  //   • a value already carrying a dot is trying to be reverse-domain — the
  //     usual break is an underscore, so hyphenate and re-check;
  //   • a bare word has no prefix at all, so prefix it with the documentation
  //     namespace (and hyphenate, for a namespace-shaped `my_app`).
  const candidates = received.includes('.')
    ? [received.replace(/_/g, '-')]
    : [`com.example.${received}`, `com.example.${received.replace(/_/g, '-')}`];
  if (received.length > 0) {
    for (const candidate of candidates) {
      if (MANIFEST_ID_PATTERN.test(candidate)) return `${base} ${formatSuggestion([candidate])}`;
    }
  }
  return base;
}

export { INSTALL_MODES } from './install-modes';

/** One install mode — see {@link INSTALL_MODES}. */
export const InstallModeSchema = z.enum(INSTALL_MODES)
  .describe('Install mode: managed (registered as code, upgradeable, sealed) | unmanaged (copied once into the environment as its own metadata, no upgrade)');

export type InstallMode = z.input<typeof InstallModeSchema>;

/**
 * The install modes a package permits when its manifest declares none.
 * Read through {@link resolveInstallModes} — ⛔ never restated at a reader.
 */
export const DEFAULT_INSTALL_MODES: readonly InstallMode[] = Object.freeze(['managed'] as const);

/**
 * [ADR-0131 D6] The install modes a package permits — THE one resolver of the
 * manifest's `installModes` key.
 *
 * The key is optional and carries no parse-time default, so absence survives
 * a parse as absence: a `.default()` would stamp the key into every parsed
 * manifest and every stored package record, byte-changing every existing
 * artifact for no change of meaning. Absence means {@link DEFAULT_INSTALL_MODES}
 * — `['managed']` — and every reader asks this function for that answer, so
 * the default has one spelling. The authoring refusal (`defineStack`) and the
 * install door both read it.
 *
 * Takes a PARSED value: a door holding an untrusted manifest parses the key
 * first (`ManifestSchema.shape.installModes`), then resolves.
 */
export function resolveInstallModes(
  manifest: { installModes?: readonly InstallMode[] | undefined } | null | undefined,
): readonly InstallMode[] {
  return manifest?.installModes ?? DEFAULT_INSTALL_MODES;
}

export const ManifestSchema = strictObject({
  surface: 'this package manifest',
  history:
    'Until this surface was closed, an unknown key inside `manifest:` parsed green and its '
    + 'value was silently dropped — a transposed `namesapce` left `manifest.namespace` '
    + 'undefined, so every object name, table name, REST path and the install-time namespace '
    + 'gate were decided against a namespace the author never wrote, with `os validate` '
    + 'exiting 0. The declared keys are enumerated by `ManifestSchema` (@objectstack/spec, '
    + 'kernel/manifest.zod.ts) and in the package-manifest reference docs.',
  guidance: {
    // The prescribed range is spelled from PROTOCOL_MAJOR, the value the load-time
    // handshake compares and `os init` stamps, so it moves with the protocol instead
    // of naming a major the handshake already refuses.
    specVersion:
      '`specVersion` is not a package-manifest key. The protocol axis the runtime checks at '
      + `load is \`engines.protocol\` — declare \`engines: { protocol: '^${PROTOCOL_MAJOR}' }\` (the range the `
      + 'scaffold stamps); `specVersion` keeps its meaning only on the marketplace TEMPLATE '
      + 'manifest (`marketplace/template-manifest.zod.ts`), which is a different surface.',
  },
}, {
  /** 
   * Unique package identifier using reverse domain notation.
   * Must be unique across the entire ecosystem — so a package that is never
   * published still carries a name for the ecosystem it may one day join, which
   * is why the rule holds for a private app exactly as for a listed one.
   *
   * Enforced by {@link MANIFEST_ID_PATTERN}, the single declaration this key
   * shares with `PackageSchema.manifestId` (`../marketplace/package.zod.ts`):
   * two or more lowercase dot-separated segments of letters, digits and inner
   * hyphens. A segment may open with a letter or a digit (`com.163.crm`), never
   * with a hyphen; underscores are not admitted.
   * ⛔ `manifest.namespace` is NOT an id: it admits underscores and carries no
   * dot, so it fails this rule by construction.
   *
   * Ids under `com.objectstack.` are the platform's own packages', which load
   * with the runtime. An author's package that takes one is refused at every
   * door it arrives through — `POST /api/v1/packages` (and the install
   * primitive under it, so `POST /api/v1/packages/:id/duplicate` and the
   * unmanaged import too), the marketplace install-local door,
   * `POST /api/v1/packages/publish`, `os package publish` and
   * `os plugin publish` — and an installed one is
   * reported by `os doctor` and by the boot's `sys_packages` hydration
   * (`platformReservedMarkerRefusal`, `@objectstack/metadata-core`).
   * The exemption the doors compute: the paired customization package
   * (ADR-0146 D3) of an installed platform base the ensure door pairs
   * (`com.objectstack.workbench` → `com.objectstack.workbench.custom`) — the
   * base under the prefix itself,
   * installed, not authored, and not a kernel package (scope `system` or
   * `cloud`). It is judged against the door's registry, so the install doors
   * exempt it and the publish doors and `os doctor`, which hold none, do not;
   * `com.objectstack.custom` (base `com.objectstack`) is never exempt.
   * ADR-0146 D3 also fixes one more id under the prefix, the organization
   * customization package `com.objectstack.organization-customization`
   * (card #40333): admitted only with `namespace: 'org_customization'`, and
   * only at the doors that keep it the writable package its own ensure door
   * (`POST /api/v1/packages/ensure-organization-customization`) creates —
   * that door, `POST /api/v1/packages`, the boot's `sys_packages`
   * hydration and the marketplace install-local door (which writes its
   * export's items into that package, never registering it as code). The
   * publish doors, `os doctor`, a duplicate's target and the unmanaged
   * import refuse it.
   *
   * Both examples below are held against the pattern by `manifest.test.ts` via
   * {@link MANIFEST_ID_EXAMPLES}.
   *
   * @example "com.acme.crm"
   * @example "org.example.help-desk"
   */
  id: z.string()
    .regex(MANIFEST_ID_PATTERN, { error: (iss) => manifestIdRefusal('manifest.id', iss.input) })
    .describe('Unique package identifier — must match reverse-domain notation (e.g. com.acme.crm)'),
  
  /**
   * Short namespace identifier for metadata scoping AND the mandatory
   * prefix of every object name in this package.
   *
   * **Authoring rule (single canonical style — no alternatives):**
   * Every `object.name` in this stack MUST be `${namespace}_${shortName}`.
   * AI and humans write the full prefixed name verbatim everywhere it
   * appears (`*.object.ts`, view `data.object`, dashboard `object`,
   * report `objectName`, flow / approval / hook references, app
   * navigation `objectName`, seed dataset `externalId`, translation
   * `objects.<name>` keys, permissions, sharing rules).
   *
   * Examples:
   *   namespace: 'todo' → object names: 'todo_task', 'todo_project'
   *   namespace: 'crm'  → object names: 'crm_account', 'crm_contact'
   *
   * `defineStack()` enforces this with a validator that lists every
   * violation and the expected fix. The platform deliberately does NOT
   * provide a `ns('task') → 'todo_task'` helper or a generic factory
   * (`defineObject<'todo'>(...)`) — two writing styles cause AI to
   * guess wrong half the time. The full prefixed literal is the only
   * supported form.
   *
   * Physical storage uses the full prefixed name as the table name, so
   * multiple packages installed in the same database cannot collide.
   *
   * Rules:
   * - 2-20 characters, starting with a lowercase letter; lowercase letters,
   *   digits, and underscores only (`1leave` and `_leave` are refused).
   * - Must be unique within a running instance.
   * - Platform-reserved namespaces: "base", "system", "sys". An author's
   *   package declaring one is refused at install and publish, like the
   *   `com.objectstack.` id prefix and `scope: 'system'` (see `id`).
   * - Object names starting with `sys_` are reserved for the platform
   *   and exempt from the namespace-prefix check (apps may reference
   *   them but never define them).
   */
  namespace: z.string()
    .regex(NAMESPACE_PATTERN, 'Namespace must be 2-20 chars, start with a lowercase letter, and contain only lowercase letters, digits and underscores')
    .optional()
    .describe('Short namespace identifier; also the mandatory prefix of every object name (e.g. "todo" → object names "todo_task", "todo_project")'),

  /**
   * Default datasource for all objects in this package.
   *
   * When set, all objects defined in this package will use this datasource
   * by default unless they explicitly override it with their own `datasource` field.
   *
   * This provides package-level datasource configuration without needing to
   * specify it on every individual object.
   *
   * @example "memory"  // Use in-memory driver for all package objects
   * @example "turso"   // Use Turso/LibSQL for all package objects
   */
  defaultDatasource: z.string().optional().default('default')
    .describe('Default datasource for all objects in this package'),

  /**
   * Package version — **SemVer 2.0.0**, the whole grammar: `major.minor.patch`
   * with an optional `-prerelease` and an optional `+build` suffix.
   *
   * Identifiers are case-preserving, so `1.0.0-Beta.1` is valid. The forms the
   * standard forbids are refused: a leading zero in the numeric core
   * (`01.1.1`), an empty or leading-zero prerelease identifier
   * (`1.0.0-alpha..1`, `1.0.0-0123`), an empty build identifier (`1.0.0+.`).
   *
   * ⛔ Not a version RANGE — `engines.platform` is that, and it carries its own
   * declaration.
   *
   * @example "1.0.0"
   * @example "2.1.0"
   * @example "2.0.0-beta.1"
   * @example "1.0.0-rc.1+exp.sha.5114f85"
   */
  version: z.string().regex(SEMVER_2_0_0_VERSION_PATTERN).describe('Package version (SemVer 2.0.0 — e.g. 1.2.3, 2.0.0-beta.1, 1.0.0+20230101)'),
  
  /** 
   * Type of the package in the ObjectStack ecosystem.
   * - plugin: General-purpose functionality extension (Runtime: standard)
   * - app: Business application package
   * - driver: Connectivity adapter
   * - server: Protocol gateway (Hono, GraphQL)
   * - ui: Frontend package (Static/SPA)
   * - theme: UI Theme
   * - agent: AI Agent
   * - module: Reusable code library/shared module
   * - objectql: Core engine
   * - adapter: Host adapter (Express, Fastify)
   */
  type: z.enum([
    'plugin',
    ...CORE_PLUGIN_TYPES,
    'module',
    'gateway',  // Deprecated: use 'server'
    'adapter'
  ]).describe('Type of package'),

  /**
   * Deployment scope of this package.
   *
   * - `cloud`:   Control-plane exclusive (tenant management, credentials, package registry…).
   *              Never registered into a project kernel; accessible only via `/api/v1/cloud/*`.
   * - `system`:  Cross-project shared identity (user, org, role, i18n…).
   *              The platform's own packages only: an author's package
   *              declaring it is refused at install and publish (see `id`).
   *              In a project kernel, objects are transparently proxied to the control-plane DB
   *              with an automatic `organization_id` filter for org-scoped tables.
   *              Packages with this scope should also set `defaultDatasource: 'cloud'`.
   * - `project`: Per-project business objects (CRM, custom apps…).
   *              Registered normally into the project DB.
   */
  scope: z.enum(['cloud', 'system', 'project']).default('project')
    .describe('Deployment scope: cloud | system | project'),

  /**
   * [ADR-0131 D6] The install modes this package permits — see
   * {@link INSTALL_MODES} for what each one does.
   *
   * Optional, with NO parse-time default: absent means `['managed']` only, the
   * answer {@link resolveInstallModes} gives — the one reader of it. Non-empty
   * (omit the key instead of writing an empty list); naming a mode twice changes
   * nothing, since a reader asks only whether a mode is listed. A package may permit
   * `unmanaged` alone (a starter app a customer takes over wholesale); a
   * deployment that walls organizations then refuses it outright.
   *
   * ⭐ Declared is enforced, at both ends:
   *  - at AUTHORING: `defineStack` (so `os validate` and `os build`) refuses a
   *    package that permits `unmanaged` while it carries what the copy cannot
   *    write as environment metadata — an item of a type the metadata-type
   *    registry declares runtime-uncreatable (`allowRuntimeCreate: false`),
   *    code, an extension of another package's items — with
   *    `UNMANAGED_INSTALL_UNCOPYABLE`;
   *  - at INSTALL: `POST /api/v1/marketplace/install-local` (and so
   *    `os package install --install-mode`) refuses a mode the package does not
   *    permit, before anything is written.
   *
   * @example ['managed', 'unmanaged']
   */
  installModes: z.array(InstallModeSchema)
    .min(1, '`installModes` lists at least one install mode — omit the key for the default, [\'managed\'].')
    .optional()
    .describe('Install modes this package permits (ADR-0131 D6): managed | unmanaged. Absent means [\'managed\'].'),

  /**
   * [ADR-0171 D1] Whether this is a **syncable package**: a package of plain
   * data whose files and whose stored copy are kept in step by `os pull` and
   * `os push`.
   *
   * In every environment it is a writable base under its own id, edited in
   * Studio as a package made there, and never registered as code. So a build
   * may not carry one: `defineStack` (and with it `os validate` and
   * `os build`) refuses a stack or a `packages[]` entry whose manifest
   * declares `syncable: true` (D3).
   *
   * A server stores the key and serves it back with the types the two commands
   * carry (`syncedTypes` on the package's row), and refuses nothing by it:
   * `POST /api/v1/packages` takes it at create and `PATCH /api/v1/packages/:id`
   * on a package that already exists. Optional with no parse-time default, so
   * no stored manifest changes by a byte; absent and `false` mean the same.
   *
   * @example true
   */
  syncable: z.boolean().optional()
    .describe('Syncable package (ADR-0171): plain data, stored in the environment and edited in Studio, whose source files are synced with it. Never built or registered as code.'),

  /**
   * Human-readable name of the package.
   * Displayed in the UI for users.
   *
   * @example "Project Management"
   */
  name: z.string().describe('Human-readable package name'),
  
  /** 
   * Brief description of the package functionality.
   * Displayed in the marketplace and plugin manager.
   */
  description: z.string().optional().describe('Package description'),
  
  /**
   * Permissions the package requires — the "Scope" requested at installation.
   *
   * Takes the structured plugin permission block ({@link PluginPermissionsSchema},
   * ADR-0025 §3.2) that maps to service / hook / network / fs capabilities —
   * and only that block. The legacy flat list of permission strings is retired
   * (ADR-0049 enforce-or-remove): a list is refused at parse with its
   * prescription, and the ADR-0087 conversion
   * `manifest-permissions-string-list-removed` strips it from existing sources,
   * stored artifacts and `os migrate meta` output, because no capability
   * string maps mechanically onto the four lists.
   *
   * ⚠️ **This key carries a DIFFERENT declaration one stage along, and the two
   * are not compatible.** At this AUTHORING stage `permissions` is the
   * capability grant above. At the ASSEMBLED stage the collection wins and the
   * same key is `PermissionSet[]` — the ADR-0090 app-category sets, with
   * `name` / `isDefault` — declared by `AssembledPackageBodySchema` in
   * `../stack.zod.ts`, whose own stage table names this key beside `objects`
   * and `datasources` as one of the three that change meaning. A package
   * writes the set collection in its own stack (`defineStack({ permissions:
   * [ … ] })`); a manifest-stage `permissions` has no expression in an
   * assembled body, because the flatten order overrides it.
   *
   * ⇒ A consumer reading `permissions` off an installed-package RECORD is
   * reading whichever stage that row was installed at, so it must say which
   * one it wants and report the other rather than dropping it. The one such
   * reader today is `collectDeclaredSuggestions` in
   * `@objectstack/plugin-security` (`suggested-audience-bindings.ts`), which
   * wants the assembled reading and now names the authoring one when it meets
   * it. ⛔ The fix for that collision is never to widen this key with the
   * set shape: a union at the key would make neither stage checkable, which is
   * the road `AssembledPackageBodySchema` records as REJECTED by name
   * (Prime Directive #12).
   *
   * @example { "services": ["object", "http"], "hooks": ["record.beforeInsert"] }
   */
  permissions: ManifestPermissionsSchema.optional()
    .describe('Required permissions at the AUTHORING stage: the structured plugin block { services, hooks, network, fs } (ADR-0025 §3.2) — the legacy flat string list is retired — and at the assembled stage the same key is the ADR-0090 `PermissionSet[]` collection instead (`AssembledPackageBodySchema`)'),
  
  /** 
   * Glob patterns specifying ObjectQL schemas files.
   * Matches `*.object.yml` or `*.object.ts` files to load business objects.
   * 
   * @example ["./src/objects/*.object.yml"]
   */
  objects: z.array(z.string()).optional().describe('Glob patterns for ObjectQL schemas files'),

  /**
   * Defines system level DataSources.
   * Matches `*.datasource.yml` files.
   * 
   * @example ["./src/datasources/*.datasource.mongo.yml"]
   */
  datasources: z.array(z.string()).optional().describe('Glob patterns for Datasource definitions'),

  /**
   * Package Dependencies.
   * Map of package IDs to version requirements.
   * 
   * @example { "@steedos/plugin-auth": "^2.0.0" }
   */
  dependencies: z.record(z.string(), z.string()).optional().describe('Package dependencies'),

  /**
   * REMOVED (commit dce5cd4f0, ADR-0049 enforce-or-remove).
   *
   * `configuration` declared a per-plugin settings surface — `{ title,
   * properties }`, a simplified JSON-Schema map — and NOTHING read the
   * container anywhere: no settings UI rendered it, no loader resolved a
   * setting from it. Its `properties.*.secret` flag is why this is a
   * false-compliance finding rather than tidying: the describe() promised
   * "value is encrypted/masked (e.g. API Keys)" while nothing encrypted,
   * masked, resolved or even parsed the value — an author writing
   * `secret: true` next to an API key got exactly the same handling as
   * `secret: false`. Tombstoned rather than deleted: the tombstone types the
   * key `never` for `tsc` and raises this prescription at parse, which a bare
   * unknown-key refusal on the (since-closed) surface would not carry (the
   * `loading` precedent below).
   */
  configuration: retiredKey(
    '`manifest.configuration` was removed in @objectstack/spec 17 (ADR-0049 ' +
    'enforce-or-remove) — nothing ever read the block: no settings UI rendered it and ' +
    'no loader resolved a setting from it, so authoring it configured nothing. Worse, ' +
    '`properties.*.secret` promised "value is encrypted/masked (e.g. API Keys)" while ' +
    'nothing encrypted, masked or even parsed the flag — a false assurance about ' +
    'credential handling. Delete the key. A plugin is configured by the host that ' +
    'composes it: pass options to its constructor in ' +
    '`defineStack({ plugins: [new MyPlugin({ … })] })`, which is the enforced channel. ' +
    'The switches and numbers each organization sets for an app go in `manifest.settings`.',
  ),

  /**
   * Contribution Points (VS Code Style).
   *
   * TEN MEMBERS REMOVED in v17.x (ADR-0049 enforce-or-remove): nine at
   * commit be21955ba — `events`, `menus`, `themes`, `translations`, `actions`,
   * `drivers`, `fieldTypes`, `functions`, `commands` — and `routes` at
   * commit bc56e1881, its own enforce-or-remove fork, maintainer-ruled Option B
   * 2026-08-22 (remove; author-facing materials redirect to the imperative
   * `http.server` mount — narrowed by ruling record 6142279866: that mount is the
   * platform's own primitive, and an app declares `defineStack({ apis })`,
   * computes in a flow, and registers code as a stack function or a connector)
   * once the cloud census closed clean (2026-08-24). The
   * census behind them (recorded in commit be21955ba, re-verified at claim time, three repos with
   * control probes) measured exactly ONE non-test read of
   * `manifest.contributes` in the entire monorepo —
   * `packages/objectql/src/engine.ts` reading `kinds` — so every other
   * member parsed, entered the manifest, and changed nothing.
   * Tombstoned rather than deleted: each tombstone types its key `never` and
   * raises the prescription at parse — a plain deletion under the since-closed
   * block would answer with a bare unknown-key refusal instead of the upgrade
   * text (the `loading` precedent below).
   *
   * Survivor: `kinds` (live reader: engine → `registry.registerKind`) —
   * the block's sole remaining live member.
   */
  contributes: strictObject({
    surface: 'the `contributes` block of this package manifest',
    history:
      'Until this block was closed, an unknown key inside `contributes:` parsed green and was '
      + 'silently dropped — `kind:` for `kinds:` registered no metadata kind and said nothing. '
      + 'The one live member is `kinds`; the retired members answer with their prescriptions.',
  }, {
    /**
     * Register new Metadata Kinds (identifiers).
     *
     * A declared kind is registered by the engine (`registry.registerKind`,
     * keyed on `id`) and served back through `GET /metadata/kind`. It does
     * NOT extend file-type discovery: artifact discovery globs `filePatterns`
     * off the metadata type registry (`metadata-plugin.zod.ts`), which this
     * declaration never fed — the former `globs` sub-field promised exactly
     * that and was retired for it (#11169).
     */
    kinds: z.array(strictObject({
      surface: 'a `contributes.kinds` entry of this package manifest',
      history:
        'Until this entry shape was closed, an unknown key on a kind entry parsed green and '
        + 'was silently dropped. The declared keys are `id` and `description`; `globs` is a '
        + 'retired tombstone.',
    }, {
      id: z.string().describe('The generic identifier of the kind (e.g., "sys.bi.report")'),
      /** REMOVED (#11169) — discovery reads the metadata type registry's `filePatterns`, never this. */
      globs: retiredKey(
        '`manifest.contributes.kinds[].globs` was removed in @objectstack/spec 17 (' +
        'ADR-0049 enforce-or-remove) — it never had an effect: file-type discovery globs ' +
        '`filePatterns` off the metadata type registry, which `contributes.kinds` does not ' +
        'extend (`metadata-plugin.zod.ts` states this outright), so the watch patterns ' +
        'declared here were stored, served back through `GET /metadata/kind`, and never ' +
        "consulted. Delete the key; the kind's `id` (and optional `description`) still " +
        'register. If plugin-extensible file-type discovery is wanted, it must be designed ' +
        'against the `filePatterns` registry, not revived here.',
      ),
      description: z.string().optional().describe('Description of what this kind represents'),
    })).optional().describe('Metadata kind identifiers this package registers'),

    /** REMOVED (commit be21955ba) — the declaration drove nothing; subscribe in plugin code. */
    events: retiredKey(
      '`manifest.contributes.events` was removed in @objectstack/spec 17 (' +
      'ADR-0049 enforce-or-remove) — nothing ever read the list: its only in-repo ' +
      'author already subscribed imperatively in plugin code, so the declaration was ' +
      'decorative. Delete the key. Subscribe to system events in the plugin itself — ' +
      "`ctx.hook('kernel:ready', …)` (or the events service) from `init`/`start` is " +
      'the enforced channel; record lifecycle hooks register on the data engine.',
    ),

    /** REMOVED (commit be21955ba) — use app `navigation` / `manifest.navigationContributions`. */
    menus: retiredKey(
      '`manifest.contributes.menus` was removed in @objectstack/spec 17 (' +
      'ADR-0049 enforce-or-remove) — no renderer ever read it; two alias maps already ' +
      'redirected this spelling to `navigation`. Delete the key. Declare navigation in ' +
      "the app's `navigation` tree, or inject items into another package's app via " +
      '`manifest.navigationContributions` (ADR-0029 D7), which the engine registers.',
    ),

    /** REMOVED (commit be21955ba) — this `{id,label,path}` shape had no reader anywhere. */
    themes: retiredKey(
      '`manifest.contributes.themes` was removed in @objectstack/spec 17 (' +
      'ADR-0049 enforce-or-remove) — it never had an effect: theme registration reaches ' +
      'the registry only through the stack-level `themes` collection (a ' +
      '`ThemeSchema` surface, unrelated to this `{ id, label, path }` shape), never ' +
      'through `contributes.themes`. Delete the key; declare themes in the stack ' +
      '`themes` collection instead.',
    ),

    /** REMOVED (commit be21955ba) — use the `translation` metadata type / stack `translations`. */
    translations: retiredKey(
      '`manifest.contributes.translations` was removed in @objectstack/spec 17 ' +
      '(ADR-0049 enforce-or-remove) — no loader ever read these `{ locale, ' +
      'path }` entries; authoring them registered no translations. Delete the key. ' +
      'Declare translations as `translation` metadata: `defineTranslationBundle({ … })` ' +
      "in the stack's `translations` collection (`defineStack({ translations: […] })`), " +
      'which the engine registers and the i18n pipeline serves.',
    ),

    /** REMOVED (commit be21955ba) — use the stack `actions` collection / `registerAction`. */
    actions: retiredKey(
      '`manifest.contributes.actions` was removed in @objectstack/spec 17 (' +
      'ADR-0049 enforce-or-remove) — nothing ever read it; actions declared here were ' +
      'never invocable. Delete the key. Declare actions in the stack `actions` ' +
      'collection (registered by the engine) or register imperatively via ' +
      '`engine.registerAction`.',
    ),

    /** REMOVED (commit be21955ba) — a driver is a `driver.*` kernel service, not a declaration. */
    drivers: retiredKey(
      '`manifest.contributes.drivers` was removed in @objectstack/spec 17 (' +
      'ADR-0049 enforce-or-remove) — it never had an effect: a storage driver is wired ' +
      'by registering a kernel SERVICE named `driver.*` (the objectql plugin picks it ' +
      'up and calls `registerDriver`), and its only in-repo author was registered that ' +
      'way, not by this declaration. Delete the key.',
    ),

    /** REMOVED (commit be21955ba) — no field-type registration seam exists. */
    fieldTypes: retiredKey(
      '`manifest.contributes.fieldTypes` was removed in @objectstack/spec 17 (' +
      'ADR-0049 enforce-or-remove) — there is no `registerFieldType` seam anywhere: ' +
      'the declaration advertised an extension point the platform does not have, so ' +
      'authoring it configured nothing. Delete the key. The field-type vocabulary is ' +
      'the spec `FieldType` enum; extending it is a spec change, not a manifest ' +
      'declaration.',
    ),

    /** REMOVED (commit be21955ba) — use `defineStack({ functions })` → `registerFunction`. */
    functions: retiredKey(
      '`manifest.contributes.functions` was removed in @objectstack/spec 17 (' +
      'ADR-0049 enforce-or-remove) — nothing ever read it; ObjectQL functions declared ' +
      'here were never registered. Delete the key. Declare functions on the stack ' +
      '(`defineStack({ functions: […] })`), which the hook binder registers via ' +
      '`engine.registerFunction`.',
    ),

    /** REMOVED (commit bc56e1881) — an app declares `defineStack({ apis })`, computes in a flow, and registers code as a stack function or a connector; it does not mount routes on `http.server` (the platform's own door-building primitive). */
    routes: retiredKey(
      '`manifest.contributes.routes` was removed in @objectstack/spec 17 (' +
      'ADR-0049 enforce-or-remove) — nothing ever read it: the HttpDispatcher never ' +
      'registered a prefix from the declaration, so an entry here parsed cleanly and ' +
      'served nothing while published material kept recommending it. Delete the key. ' +
      'An app does not mount routes on `http.server` — that service is the platform\'s ' +
      'own door-building primitive, and a code-mounted route gets no caller identity, ' +
      'auth gate, rate limit, namespace carve-out or OpenAPI entry. Declare the endpoint ' +
      'under `defineStack({ apis })` (`type: \'object_operation\'` or `\'flow\'`, ADR-0121), ' +
      'compute in a flow, and register code as a stack function ' +
      '(`defineStack({ functions })`) or a connector.',
    ),

    /**
     * REMOVED (commit be21955ba) — CLI commands are oclif-auto-discovered, never resolved
     * from this declaration. The JSDoc that used to sit here described
     * Commander.js runtime resolution as current behaviour; that contradicted
     * `cli-extension.zod.ts`, which records the oclif migration: "The
     * `objectstack.config.ts` plugins array no longer determines CLI commands."
     */
    commands: retiredKey(
      '`manifest.contributes.commands` was removed in @objectstack/spec 17 (' +
      'ADR-0049 enforce-or-remove) — the CLI never resolved commands from this ' +
      'declaration: commands are auto-discovered through oclif\'s native plugin system ' +
      "(the plugin package declares an `oclif` section in its own `package.json`; see " +
      '`cli-extension.zod.ts`), and the `objectstack.config.ts` plugins array no longer ' +
      'determines CLI commands. Delete the key.',
    ),
  }).optional().describe('Platform contributions'),

  /** 
   * Initial data seeding configuration.
   * Defines default records to be inserted when the package is installed.
   * 
   * Uses the standard SeedSchema which supports idempotent upsert via
   * `externalId`, environment scoping via `env`, and multiple conflict
   * resolution modes.
   * 
   * @deprecated Prefer using the top-level `data` field on the Stack Definition
   * (defineStack({ data: [...] })) for better visibility and metadata registration.
   * This field is retained for backward compatibility with manifest-only packages.
   */
  data: z.array(SeedSchema).optional().describe('Initial seed data (prefer top-level data field)'),

  /**
   * REMOVED (commit dce5cd4f0, ADR-0049 enforce-or-remove).
   *
   * `capabilities` carried the whole `PluginCapabilityManifestSchema` block —
   * `implements`, `provides`, `requires`, `extensionPoints`, `extensions` —
   * and NOTHING read the container anywhere, which settles every key beneath
   * it at once. Its describe() sold "plugin interoperability and automatic
   * discovery"; no discovery path ever consulted it, and real dependency
   * resolution runs off top-level `manifest.dependencies`, not
   * `capabilities.requires`. The bare `.capabilities` hits a re-measurement
   * will find belong to other surfaces entirely (driver loader contracts,
   * the QuickJS sandbox argument set, REST discovery, the ADR-0066
   * stack-level `capabilities` collection) — none is reached from a
   * manifest. `PluginCapabilityManifestSchema` itself stays exported: the
   * plugin-registry surface (`plugin-registry.zod.ts`) still declares it.
   * Tombstoned rather than deleted so the rejection carries this
   * prescription in both channels (the `loading` precedent below).
   */
  capabilities: retiredKey(
    '`manifest.capabilities` was removed in @objectstack/spec 17 (ADR-0049 ' +
    'enforce-or-remove) — no discovery path ever consulted the block: nothing read ' +
    '`implements`, `provides`, `requires`, `extensionPoints` or `extensions`, so the ' +
    'declared "interoperability and automatic discovery" never happened. Delete the ' +
    'key. Real dependency resolution runs off top-level `manifest.dependencies`, ' +
    'which stays. Capability-based discovery must be designed with an enforcing ' +
    'reader first, not revived here.',
  ),

  /**
   * REMOVED (commit dce5cd4f0, ADR-0049 enforce-or-remove).
   *
   * `extensions` was an untyped escape hatch — `z.record(z.string(),
   * z.unknown())` — with zero readers anywhere, so whatever an author parked
   * here was stored and never consulted. Its emptiness in-repo was itself
   * evidence: an untyped catch-all with no users is a cheaper removal than
   * one with unknown users. Tombstoned rather than deleted so the
   * rejection carries this prescription (the `loading` precedent below).
   */
  extensions: retiredKey(
    '`manifest.extensions` was removed in @objectstack/spec 17 (ADR-0049 ' +
    'enforce-or-remove) — an untyped map with zero readers: whatever was parked here ' +
    'was stored and never consulted. Delete the key. Extend the platform through the ' +
    'enforced channels instead: `contributes.kinds` registers metadata kinds, ' +
    '`navigationContributions` injects navigation into other packages\' apps, and ' +
    'code-level extension happens in the plugin itself (`init`/`start`).',
  ),

  /**
   * Navigation contributions (ADR-0029 D7).
   *
   * Lets this package inject navigation items into apps it does not own
   * (e.g. a capability plugin adding its menu entries into the `setup` app).
   * The runtime merges these into the target app's `navigation` tree by
   * group id + priority. See {@link NavigationContributionSchema}.
   */
  navigationContributions: z.array(NavigationContributionSchema).optional()
    .describe('Navigation items this package contributes into apps owned by other packages'),

  /**
   * The settings page of this package: switches and numbers that an
   * administrator of each organization changes under Setup, and that the
   * package's own script bodies read with `ctx.settings.read()` (capability
   * `settings.read`). Each package of an artifact has its own page and reads
   * its own values only. A paired customization package cannot carry it, and a
   * package that does cannot be installed as an editable copy. See
   * {@link AppSettingsSchema}.
   */
  settings: AppSettingsSchema.optional()
    .describe('Settings page of this package: switches and numbers each organization sets and the package scripts read'),

  /**
   * Platform Compatibility Requirements.
   * Specifies the minimum ObjectStack platform version required to run this package.
   * Used at install time to prevent incompatible packages from being installed.
   *
   * @example
   * ```yaml
   * engine:
   *   objectstack: ">=3.0.0"
   * ```
   */
  engine: strictObject({
    surface: 'the legacy `engine` block of this package manifest',
    history:
      'Until this block was closed, an unknown key inside `engine:` parsed green and was '
      + 'silently dropped; its one declared key is `objectstack` (superseded by `engines`).',
  }, {
    /** ObjectStack platform version requirement (SemVer range) */
    objectstack: z.string()
      .regex(/^[><=~^]*\d+\.\d+\.\d+/)
      .describe('ObjectStack platform version requirement (SemVer range, e.g. ">=3.0.0")'),
  }).optional().describe('Platform compatibility requirements (legacy; superseded by `engines`)'),

  /**
   * Compatibility ranges (ADR-0025 §3.2). Protocol-first: `engines.protocol`
   * is checked before `engines.platform`. Supersedes the legacy single-field
   * `engine`, which is retained for backward compatibility.
   */
  engines: PluginEnginesSchema.optional()
    .describe('Plugin compatibility ranges (ADR-0025 §3.2; supersedes `engine`)'),

  /**
   * Trust / isolation tier the plugin DECLARES (ADR-0025 §3.6).
   * Unset implies a pure-metadata package (no executable code). An artifact
   * `os plugin build` produces carries code, so on one an unset tier is an
   * omission, not that declaration; the boot-time loader refuses an installed
   * plugin with no tier either way (`runtime_undeclared`, default-deny), and
   * one with no entry module too.
   *
   * ⚠️ Enforced at the cloud marketplace **publish gate** — an unverified
   * publisher requesting the `node` tier is hard-rejected (HTTP 422) and forced
   * to manual review — and **at boot for a plugin `os plugin install`
   * installed**: only `node` is loaded (in process, not isolated); `sandbox`
   * and `worker` are refused until ADR-0025 M3 routes them. See
   * {@link PluginRuntimeSchema} for the full split.
   */
  runtime: PluginRuntimeSchema.optional()
    .describe(
      'Plugin trust tier the plugin declares (ADR-0025 §3.6) — enforced at the cloud '
      + 'marketplace publish gate (unverified publisher requesting `node` → HTTP 422 + manual '
      + 'review) and at boot for a plugin `os plugin install` installed: only `node` is loaded '
      + '(in process, not isolated); `sandbox` and `worker` are refused until ADR-0025 M3 routes them',
    ),

  /**
   * Dependency packaging strategy for code-bearing plugins (ADR-0025 v2 §3.3).
   * `bundled` is the only strategy and the default, so omitting the key means
   * the same; see {@link PluginPackagingSchema}.
   */
  packaging: PluginPackagingSchema.optional()
    .describe(
      'Dependency packaging strategy (ADR-0025 v2 §3.3): `bundled`, the only one and the default — omit the key '
      + 'or write `bundled`',
    ),

  /**
   * Entry module of a code-bearing plugin, relative to the plugin root
   * (ADR-0025 §3.4 step 1).
   *
   * `os plugin build` reads it off the SOURCE `objectstack.plugin.json` to pick
   * the module esbuild bundles (`--entry` overrides it; with neither, the build
   * probes `src/index.{ts,tsx,mjs,js}`), and REWRITES it into the COMPILED
   * manifest inside the artifact as `dist/index.mjs`, the bundle a host loads.
   * Declared because that door reads it: before this surface was closed the
   * key was honoured while undeclared, so the schema described neither the
   * source manifest an author writes nor the compiled one the artifact
   * carries, and closing the surface without declaring it would have refused
   * every plugin that names its entry.
   */
  main: z.string().optional()
    .describe('Entry module of a code-bearing plugin, relative to the plugin root; `os plugin build` bundles it and writes `dist/index.mjs` here in the compiled manifest (ADR-0025 §3.4)'),

  /**
   * Per-file content digests of the packaged artifact (ADR-0025 §3.2).
   * Computed at build, self-checked at the `os plugin publish` preflight
   * (#13464), and re-verified at unpack by `os plugin install` (ADR-0025 §3.5
   * M1). The cloud control plane stores the blob opaquely.
   * See {@link PluginIntegritySchema}.
   */
  integrity: PluginIntegritySchema.optional()
    .describe('Per-file content digests of the plugin artifact (ADR-0025 §3.2)'),
});

/**
 * TypeScript type inferred from the ManifestSchema.
 * Use this type for type-safe manifest handling in TypeScript code.
 */
export type ObjectStackManifest = z.input<typeof ManifestSchema>;
/** Post-parse shape of {@link ObjectStackManifest} — defaults applied, transforms run (ADR-0122). */
export type ObjectStackManifestParsed = z.infer<typeof ManifestSchema>;

