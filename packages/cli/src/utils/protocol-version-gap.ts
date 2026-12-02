// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { createRequire } from 'module';

import {
  assertProtocolCompat,
  checkProtocolCompat,
  isProtocolIncompatibleError,
  protocolIncompatibleAnswer,
  type ProtocolHandshakeManifest,
  type ProtocolIncompatibleAnswer,
  type ProtocolIncompatibleDiagnostic,
} from '@objectstack/metadata-core';

/**
 * Protocol-version drift advisory, and the protocol refusal `os validate` and
 * `os build` share.
 *
 * Surfaces the one thing an AI agent (or human) upgrading a third-party app
 * almost never finds on its own: the curated per-major migration guide. When
 * an app's declared compatibility range EXCLUDES the `@objectstack/spec`
 * actually installed in its `node_modules`, and the platform is the newer
 * side, the platform moved ahead of the app and there is breaking-change
 * guidance the author should read before proceeding. Every major from v12 on
 * is guaranteed a `content/docs/releases/v<major>.mdx` page (enforced by
 * `scripts/check-release-notes.mjs`), so the URL below never 404s.
 *
 * {@link checkProtocolVersionGap} is advisory-only — it never fails a build or
 * a doctor run on its own. It exists so the release notes are discoverable at the exact
 * moment of the upgrade, instead of being reverse-engineered from per-package
 * `CHANGELOG.md` files.
 *
 * The refusal is {@link findProtocolRangeRefusal} below, not the advisory: on
 * a range the boot refuses, `os validate` and `os build` (and `os compile`,
 * which `os dev` runs at boot) refuse too, with the boot's code and words
 * (ruling record 7337736429, carried from validate to the build). The build
 * still prints the advisory for a range the boot admits. That function says
 * why the two read different runtime versions.
 *
 * ## Which axis this reads, and why it is `engines.protocol`
 *
 * This advisory used to read `manifest.specVersion`. `ManifestSchema`
 * (`packages/spec/src/kernel/manifest.zod.ts`) declares no such member and is
 * not `.strict()`, so an authored `specVersion` was accepted and dropped with
 * nothing said — which made the advisory DEAD for stack configs: it could only
 * ever fire for a manifest carrying a key the schema does not offer. The axis
 * is now `manifest.engines.protocol` — declared (`PluginEnginesSchema`),
 * stamped by every scaffold and example, and genuinely enforced at boot
 * (`assertProtocolCompat`, raising `OS_PROTOCOL_INCOMPATIBLE`). `specVersion`
 * is retired from the stack config's CLI vocabulary; it keeps its meaning on
 * the unrelated marketplace TEMPLATE manifest
 * (`packages/spec/src/marketplace/template-manifest.zod.ts`), which is a different
 * surface and is untouched.
 *
 * ## Why the range is judged by `checkProtocolCompat` and not re-parsed here
 *
 * `@objectstack/metadata-core`'s handshake is the platform's single reader of
 * that range: it owns the source priority (`engines.protocol` →
 * `engines.platform` → legacy `engine.objectstack`) and the range grammar. Its
 * own header records why `resolveDeclaredRange` was exported — "two readers of
 * `engines.protocol` with two priority orders would be the 'two opinions'
 * defect". A leading-integer parse of our own would be the third such opinion,
 * and it would disagree in exactly the cases that matter: `'>=15 <18'` targets
 * 15 but ADMITS 17, so a naive parse would advise an upgrade against a range
 * that already covers the installed platform. Delegating means the advisory
 * fires precisely when boot would refuse the app — which is what makes it
 * "guidance to read before proceeding" rather than noise.
 *
 * ## Why the installed *package* version is a sound runtime version to compare
 *
 * `PROTOCOL_VERSION` is held in lockstep with the `@objectstack/spec` package
 * major (`packages/spec/src/kernel/protocol-version.test.ts` fails on drift),
 * so the protocol major and the installed package major are the same integer.
 * Comparing against the version resolved from the APP's `node_modules` — not
 * the CLI's compiled-in constant — is deliberate: a globally linked CLI must
 * still report the platform the app actually installed. It also keeps the
 * `docs/releases/v<major>` URL correct, since release majors are package
 * majors.
 */

const RELEASES_BASE = 'https://objectstack.ai/docs/releases';

export interface ProtocolVersionGap {
  /** Major of the `@objectstack/spec` resolved from the app's node_modules. */
  installedMajor: number;
  /** Major the app's declared compatibility range targets. */
  declaredMajor: number;
  /** Full installed spec version (e.g. `17.2.0`). */
  installedVersion: string;
  /** Canonical migration guide for the installed major. */
  url: string;
  /** Ready-to-print one-line advisory. */
  message: string;
  /** Ready-to-print follow-up pointing at the guide. */
  hint: string;
}

/** Resolve the installed `@objectstack/spec` version from the app being operated on. */
function resolveInstalledSpecVersion(): string | null {
  try {
    // Resolve relative to the CWD (the app), not the CLI install, so a globally
    // linked CLI still reports the app's locked spec version. Fall back to the
    // CLI's own resolution if the app doesn't hoist spec to its root.
    const requireFromApp = createRequire(`${process.cwd()}/package.json`);
    const pkg = requireFromApp('@objectstack/spec/package.json') as { version?: string };
    if (typeof pkg.version === 'string') return pkg.version;
  } catch {
    // ignore — try the CLI-relative resolution below
  }
  try {
    const requireFromCli = createRequire(import.meta.url);
    const pkg = requireFromCli('@objectstack/spec/package.json') as { version?: string };
    if (typeof pkg.version === 'string') return pkg.version;
  } catch {
    // ignore — spec not resolvable, no advisory
  }
  return null;
}

/** A field of the manifest slice, only if it is actually a string. */
function str(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/**
 * Narrow an unvalidated config manifest to the slice the handshake reads.
 *
 * The commands that call this hand over a manifest that has NOT necessarily
 * been through `ManifestSchema` yet (`doctor` runs on `normalizeStackInput`
 * output typed `any`), so `engines.protocol` can be any JSON value at this
 * point. `resolveDeclaredRange` calls `.trim()` on it — a non-string would
 * throw, and an advisory that can throw is an advisory that changes what the
 * command REJECTS. Narrowing to `string | undefined` here keeps the failure
 * mode at "no advisory". This narrows types only; the range itself is still
 * interpreted exclusively by the handshake.
 */
function toHandshakeManifest(manifest: unknown): ProtocolHandshakeManifest | null {
  if (!manifest || typeof manifest !== 'object') return null;
  const m = manifest as { id?: unknown; engines?: unknown; engine?: unknown };
  const engines = m.engines && typeof m.engines === 'object' ? (m.engines as Record<string, unknown>) : undefined;
  const engine = m.engine && typeof m.engine === 'object' ? (m.engine as Record<string, unknown>) : undefined;
  return {
    id: str(m.id),
    engines: engines ? { protocol: str(engines.protocol), platform: str(engines.platform) } : undefined,
    engine: engine ? { objectstack: str(engine.objectstack) } : undefined,
  };
}

/**
 * Compute a protocol-version drift advisory for the given app manifest, or
 * `null` when there is nothing to say: spec unresolvable, no compatibility
 * range declared, a range shape the handshake does not recognize, a range that
 * already admits the installed platform, or a range that targets a NEWER major
 * than the platform on disk (a stale/mismatched install — a different problem,
 * out of scope for release-note discoverability).
 */
export function checkProtocolVersionGap(
  manifest: unknown,
  /** Injectable for tests; defaults to the spec resolved from the app on disk. */
  installedVersion: string | null = resolveInstalledSpecVersion(),
): ProtocolVersionGap | null {
  if (!installedVersion) return null;
  const slice = toHandshakeManifest(manifest);
  if (!slice) return null;

  // The platform's own handshake decides compatibility. Anything other than a
  // positive incompatibility — `ok`, `no-range`, `unparsed-range` — is a case
  // the loader admits, so the advisory stays silent rather than second-guessing
  // it.
  const result = checkProtocolCompat(slice, installedVersion);
  if (result.status !== 'incompatible') return null;

  const declaredMajor = result.diagnostic.targetMajor;
  const installedMajor = result.runtimeMajor;
  if (declaredMajor === null) return null;
  // Only the upgrade case: the platform on disk is newer than the app targets.
  // This guard also covers an unreadable `installedVersion`, for which the
  // handshake reports `runtimeMajor: 0` — no non-negative declared major can be
  // below it, so a garbled version can never raise a false advisory.
  if (declaredMajor >= installedMajor) return null;

  const url = `${RELEASES_BASE}/v${installedMajor}`;
  // Name the key the range was actually read from. The handshake falls back to
  // `engines.platform` and legacy `engine.objectstack`, and an advisory that
  // told an author to bump `engines.protocol` when it had read `engine` would
  // be sending them to a key they never wrote.
  const source = result.source;
  return {
    installedMajor,
    declaredMajor,
    installedVersion,
    url,
    message:
      `Installed @objectstack/spec is v${installedVersion} but this app declares `
      + `${source} '${result.requiredRange}', which targets protocol v${declaredMajor}.`,
    hint: `Review the v${installedMajor} migration guide before bumping ${source}: ${url}`,
  };
}

/**
 * One protocol refusal, located: the boot's answer for the stack's declared
 * range, plus the registered semantic entries its prescribed command lists.
 */
export interface ProtocolRangeRefusalRow {
  /** Where the refused range sits in the stack, e.g. `manifest.engines.protocol`. */
  path: string;
  /** The boot's code, `OS_PROTOCOL_INCOMPATIBLE`. */
  code: ProtocolIncompatibleAnswer['code'];
  /** The status the boot's error declares. */
  httpStatus: ProtocolIncompatibleAnswer['status'];
  /** The refusal, in the boot's own words (its `Run:` command included, when it has one). */
  message: string;
  /** The boot's structured answer: the range, its key, the protocol, the target major, the command. */
  details: ProtocolIncompatibleAnswer['details'];
  /**
   * Ids of the registered ADR-0087 D3 semantic entries that govern the
   * declared range on the steps `details.migrateCommand` replays, e.g.
   * `protocol-18-range-refused` for `'^18'` on protocol 19. That command lists
   * each one as a TODO with its replacement and acceptance criteria. Empty
   * when the refusal prescribes no command (a package ahead of the runtime,
   * or below the chain's floor).
   */
  migrationEntries: string[];
}

/**
 * The leading dotted path of a semantic entry whose `surface` is the range
 * the handshake reads first (`resolveDeclaredRange`: `engines.protocol`, then
 * `engines.platform`, then `engine.objectstack`, all under the manifest).
 */
const RANGE_ENTRY_SURFACE = 'manifest.engines.protocol';

/**
 * The registered entries for {@link ProtocolRangeRefusalRow.migrationEntries}.
 * Read from the chain the installed spec carries (`MIGRATIONS_BY_MAJOR`), never
 * a spelled id. The entry is loaded only here, on a refusal: it carries the
 * whole migration registry, which a validate or build run that passes the
 * handshake has no use for.
 */
async function rangeMigrationEntries(diagnostic: ProtocolIncompatibleDiagnostic): Promise<string[]> {
  const from = diagnostic.targetMajor;
  if (diagnostic.migrateCommand === undefined || from === null) return [];
  const { MIGRATIONS_BY_MAJOR } = await import('@objectstack/spec/migrations');
  const ids: string[] = [];
  for (const step of Object.values(MIGRATIONS_BY_MAJOR)) {
    // `migrate meta --from N` replays the steps into N+1 … the runtime's major.
    if (step.toMajor <= from || step.toMajor > diagnostic.runtimeMajor) continue;
    for (const entry of step.semantic) {
      if (entry.surface === RANGE_ENTRY_SURFACE || entry.surface.startsWith(`${RANGE_ENTRY_SURFACE} `)) {
        ids.push(entry.id);
      }
    }
  }
  return ids;
}

/**
 * The boot's protocol handshake (ADR-0087 D1), run over the stack the way the
 * boot runs it, as the first judgement of the stack's content at both author
 * doors: `os validate` (step 1b') and `os build` (step 1b', ahead of every
 * write, so a refused build leaves no artifact).
 * Returns the refusal, or `null` for every range the boot admits.
 *
 * ⛔ One judge, not a second rule. The verdict is `assertProtocolCompat`'s,
 * the call `AppPlugin` makes before it registers anything, over the same slice
 * (`bundle.manifest || bundle`, the `planProtocolRange` reading in
 * `os migrate meta`). The words and the structured fields are
 * `protocolIncompatibleAnswer`'s, the one answer every door gives this
 * refusal. Nothing here parses a range or decides a major. Its warn hook is
 * silenced: an absent or unrecognised range is admitted, and neither door
 * says anything about it, as before.
 *
 * ## Why it judges against this CLI's protocol, unlike the advisory
 *
 * The advisory compares the range with the `@objectstack/spec` resolved from
 * the APP's `node_modules`, so a globally linked CLI still names the guide for
 * the platform the app installed. This refusal compares it with the protocol
 * the handshake defaults to, `PROTOCOL_VERSION` of the metadata-core this CLI
 * loads, because that is the protocol `os dev` and `os serve` boot under:
 * they import `@objectstack/runtime` from this CLI's own dependencies. The
 * same range is then refused here exactly when that boot refuses it.
 *
 * `--strict` plays no part: this is an error, not a promoted warning.
 */
export async function findProtocolRangeRefusal(stack: unknown): Promise<ProtocolRangeRefusalRow | null> {
  if (!stack || typeof stack !== 'object') return null;
  const s = stack as Record<string, unknown>;
  const nested = !!s.manifest && typeof s.manifest === 'object';
  const slice = toHandshakeManifest(nested ? s.manifest : s);
  if (!slice) return null;
  try {
    assertProtocolCompat(slice, undefined, () => {});
    return null;
  } catch (err) {
    if (!isProtocolIncompatibleError(err)) throw err;
    const answer = protocolIncompatibleAnswer(err);
    return {
      path: `${nested ? 'manifest.' : ''}${answer.details.rangeSource}`,
      code: answer.code,
      httpStatus: answer.status,
      message: answer.message,
      details: answer.details,
      migrationEntries: await rangeMigrationEntries(err.diagnostic),
    };
  }
}
