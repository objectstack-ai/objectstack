// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#37993] A translation bundle's `packages.<manifest id>` key, judged against
 * the package ids the stack declares.
 *
 * `packages.<id>.name` / `.description` (#35513) overlay a package's display
 * name and description wherever the console lists packages (Setup's package
 * list, Studio's package switcher), looked up by the package's `manifest.id`.
 * The spec holds the key to the manifest id GRAMMAR at parse, so a namespace or
 * a display name is refused there; what parse cannot see is a well-formed id
 * that names no package — a misspelt id, a package that was renamed, a row
 * copied from another app's bundle. Nothing reads it, the package keeps its
 * source-locale `manifest.name`, and the coverage walk's
 * `i18n/missing-package` names the real id with no hint that its row exists
 * under the wrong key.
 *
 * ── What resolves ─────────────────────────────────────────────────────────
 *
 * The stack's own `manifest.id` and every `packages[].manifest.id` of a
 * composed artifact — the two carriers `i18n-walk.ts`' `walkPackages` scaffolds
 * the rows from, and the ids `buildUniverse` names the implicit books by. Plus
 * every id under the platform's reserved prefix, `com.objectstack.`
 * (`PLATFORM_PACKAGE_ID_PREFIX` in `@objectstack/metadata-core`, which only
 * the platform's own packages may carry): Setup lists the platform's packages
 * beside the stack's and draws each through the same
 * `packages.<id>.name` lookup, so a stack that translates one is translating
 * a row a reader sees (ADR-0072 D1: a valid key never warns). Those ids are
 * the runtime's to enumerate, not the stack's, so the key is skipped rather
 * than judged.
 *
 * ── Why a warning, not `translation-target-unknown`'s error ──────────────
 *
 * The served translation document merges every installed package's rows into
 * one tree, so a row keyed to a package installed BESIDE this stack — a
 * marketplace app, another team's package — is read, and nothing visible
 * from here can tell it from a typo. The verdict names the closest declared id
 * when there is one, and the fix line keeps that case open; it matches
 * `i18n/missing-package`, the forward half of the same pair, which is a
 * warning too.
 *
 * ── Where it is not judged ───────────────────────────────────────────────
 *
 *   - At the metadata save door (`runtimeWriteType: 'translation'`): the
 *     per-write snapshot carries no manifest, so there is no id universe to
 *     resolve against (`validateTranslationReferences`' save-door note:
 *     ⛔ never widen the judged families without carrying the collection the
 *     family resolves into).
 *   - On a stack that declares no package id at all: every key would be
 *     reported, and none of those reports could be told from a row for an
 *     installed package.
 */

import type { TranslationRefFinding } from './validate-translation-references.js';
import { packagesOf, suggestName } from './object-graph.js';

export const TRANSLATION_PACKAGE_KEY_UNKNOWN = 'translation-package-key-unknown';

/**
 * The id prefix of the platform's own packages — the value of
 * `@objectstack/metadata-core`'s `PLATFORM_PACKAGE_ID_PREFIX`, which that
 * package's root entry does not export.
 */
const PLATFORM_PACKAGE_ID_PREFIX = 'com.objectstack.';

type AnyRec = Record<string, unknown>;

function isRec(v: unknown): v is AnyRec {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/**
 * The package ids a `packages.<id>` key may name: the stack's own
 * `manifest.id` and each `packages[].manifest.id`. Empty when the stack
 * declares none, which leaves the group unjudged (module note).
 */
export function declaredPackageIds(stack: AnyRec): Set<string> {
  const ids = new Set<string>();
  const manifests: unknown[] = [stack.manifest, ...packagesOf(stack).map((entry) => entry.manifest)];
  for (const manifest of manifests) {
    const id = isRec(manifest) ? manifest.id : undefined;
    if (typeof id === 'string' && id.length > 0) ids.add(id);
  }
  return ids;
}

/** Where one locale's `packages` group sits, and the ids it may name. */
export interface PackageKeyContext {
  /** The locale's `packages` group, as the bundle carries it. */
  packages: unknown;
  /** {@link declaredPackageIds} for the stack. */
  known: ReadonlySet<string>;
  /** The locale's own config path, e.g. `translations[0]["zh-CN"]`. */
  base: string;
  /** The locale's human-readable location, e.g. `locale "zh-CN"`. */
  inLocale: string;
}

/**
 * Report each key of one locale's `packages` group that names no declared
 * package id and no platform package, as a `translation-package-key-unknown`
 * warning.
 */
export function checkTranslationPackageKeys(findings: TranslationRefFinding[], ctx: PackageKeyContext): void {
  if (!isRec(ctx.packages) || ctx.known.size === 0) return;
  for (const key of Object.keys(ctx.packages)) {
    if (ctx.known.has(key) || key.startsWith(PLATFORM_PACKAGE_ID_PREFIX)) continue;
    findings.push({
      severity: 'warning',
      rule: TRANSLATION_PACKAGE_KEY_UNKNOWN,
      where: `${ctx.inLocale} · package "${key}"`,
      path: `${ctx.base}.packages["${key}"]`,
      message:
        `Translations are keyed to package "${key}", which is not the id of any package in this stack, ` +
        `so its name renders untranslated.` + suggestName(key, ctx.known),
      hint:
        `Rename the key to the package's \`manifest.id\`, drop it, or ignore this if it names a package ` +
        `installed beside this one.`,
    });
  }
}
