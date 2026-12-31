// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Package-list helpers shared by the Studio package switcher and the builder
 * landing page.
 *
 * Writability is the SERVER's verdict, not a shape we derive. Every row of
 * `GET /api/v1/packages` carries a top-level `writable: boolean` computed by
 * `isWritablePackage` (ADR-0070 D2, objectstack#14375) — the same predicate the
 * server's authoring (`saveMetaItem`) and lifecycle (`DELETE` / `disable`) gates
 * enforce, so the badge and the gate cannot disagree. Read it; do not re-derive
 * it.
 *
 * The `scope !== 'project'` expression below is ONLY the fallback for servers
 * that predate that field, and it is WRONG for one row: a `type: module`
 * sub-package of a multi-package artifact (ADR-0130 D4) normally omits `scope`
 * — the schema default is applied at PARSE time, while the artifact load path
 * deliberately hands the RAW manifest body to `registerApp`, so the served row
 * has no `scope` key at all. The heuristic reads that as a writable database
 * base, yet the server refuses every write to it (it is in `engine.manifests`).
 * Nothing in the raw row separates it from a scope-less Studio-created base,
 * which really is writable — only the server's `engine.manifests` does, which is
 * why the client cannot compute this and a "missing scope means read-only" rule
 * would have flipped every Studio base read-only.
 *
 * Kernel packages (scope `system` / `cloud`) are not offered to an author
 * whatever their verdict says: that filter is about visibility, not
 * writability. A manifest-scoped one is left out of this list; a flat-scoped
 * one stays in it, tagged `kernel`, for its readers to hide (ADR-0016 §3.8).
 */

import {
  ORGANIZATION_CUSTOMIZATION_PACKAGE_ID,
  customizationPackageId,
  deriveNamespaceFromPackageId,
  isManifestPackageId,
  validateObjectNamespacePrefix,
} from '@objectstack/spec/browser-safe';
import { readEnvelopeFailureText } from '../../utils/apiErrorEnvelope.js';
import type { PackageSummaryManifest } from '@objectstack/spec/api';
import { whenQuiet } from '../../observability/settleSignal.js';
import { subscribeMetadataRefresh } from '../../assistant/assistantBus.js';
import { consoleApiFetch } from '../metadata-admin/metadataClientFactory.js';
import { packageNotLoaded } from './packageNotLoaded.js';
import type { DuplicatePackageResponse } from '@objectstack/spec/api';

/**
 * The console's one authenticated fetch: the stored bearer token beside the
 * session cookie. The reads wait there for a system that is still starting
 * (objectstack#44401); the writes are sent once.
 */
function authFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  return consoleApiFetch()(input, init);
}

export interface PkgEntry {
  id: string;
  /**
   * The package's HUMAN name — what the Studio top bar shows the author.
   *
   * Falls back to the id, which is what the switcher renders when the producer
   * declared no name at all. That fallback is the honest degradation; reading
   * the name from only ONE of the two shapes this endpoint serves was not
   * (objectui#7254) — see {@link parsePackages}.
   */
  name: string;
  writable: boolean;
  /**
   * The package's object-name namespace (framework#2694): every object in the
   * package must be named `<namespace>_*`. An explicit `manifest.namespace`
   * wins; otherwise it is back-derived from the id (same rule the kernel uses),
   * so authoring surfaces can prefix object names before publish rejects them.
   */
  namespace: string | null;
  /**
   * #27356 row 12 — set (only ever `true`) on a row the registry half serves
   * flat with a kernel `scope` (`system` / `cloud`) at the top level. Such a
   * row stays in the list, because the app → Studio entries read this tag to
   * draw nothing for it (`useStudioEntryGate`), as for the manifest-scoped
   * kernel packages this list leaves out (ADR-0016 §3.8).
   */
  kernel?: true;
  /**
   * objectstack#40333 — the metadata types the package takes, as the row
   * serves them (`admittedTypes`, ADR-0146 D3 merge question 18): present
   * only on a package that restricts them, the organization customization
   * package. A create offers such a package for a type only where this
   * admits it (`PackageCreateAsk.tsx`). Read as served, ⛔ never inferred
   * from the id.
   */
  admittedTypes?: readonly string[];
  /**
   * objectstack#46783 — the metadata types `os pull` and `os push` carry
   * between the package and its files, as the row serves them (`syncedTypes`,
   * ADR-0171 D2): present only on a syncable package. An item of another type
   * is not refused and stops both commands, so Studio says so
   * (`StudioSyncedPackageNotice.tsx`).
   */
  syncedTypes?: readonly string[];
}

/** The type lists a row serves (`admittedTypes`, `syncedTypes`), each only when it is an array of strings. */
function servedTypeLists(row: Record<string, unknown>): Pick<PkgEntry, 'admittedTypes' | 'syncedTypes'> {
  const out: { admittedTypes?: readonly string[]; syncedTypes?: readonly string[] } = {};
  for (const key of ['admittedTypes', 'syncedTypes'] as const) {
    const served = row[key];
    if (Array.isArray(served) && served.every((t) => typeof t === 'string')) out[key] = served as string[];
  }
  return out;
}

/**
 * `GET /api/v1/packages` merges TWO producers into one array, and they carry
 * their fields in two different positions:
 *
 *  - the durable half (`PackageService.list()`, published artifacts) nests
 *    everything under `manifest`;
 *  - the registry half (`protocol.getMetaItems({ type: 'package' })`) hands
 *    back the package METADATA DOCUMENT, whose fields are top-level.
 *
 * That is not an inference: the server's own list handler reads
 * `item.manifest?.id || item.id` on BOTH halves, i.e. the producer declares
 * both positions for the same field. This reader already matched it for `id`
 * — and only for `id`. `name` was read as `manifest.name ?? id`, so every
 * registry-shaped entry lost its human name and the Studio top bar showed the
 * reverse-domain package id (`app.b2r4`) where the author expected the app's
 * name (objectui#7254). Closing the asymmetry inside the one reader that
 * already declares both positions — not a new tolerant dialect.
 *
 * `writable` reads only the TOP level, and that is not the same asymmetry: it
 * is the server's own computed verdict (see the module doc), a field the
 * manifest does not and should not carry.
 *
 * `scope` is read in both positions, for two different answers: a manifest
 * kernel scope drops the row here, while a flat one keeps the row and tags it
 * `kernel` — the app → Studio entry gate reads that tag.
 *
 * objectstack#46686 — a package the server stores and has not loaded
 * (`packageNotLoaded.ts`) is left out, here and by
 * {@link parseListedPackageIds} and {@link parseListedPackageManifests}: the
 * list serves its row, and nothing in it can be read, opened or written until
 * the server loads it. `parseUnloadedPackages` answers those rows.
 */
export function parsePackages(payload: unknown): PkgEntry[] {
  const root = (payload as { data?: unknown })?.data ?? payload;
  const raw = Array.isArray(root) ? root : ((root as { packages?: unknown[] })?.packages ?? []);
  const out: PkgEntry[] = [];
  for (const p of raw as Array<Record<string, unknown>>) {
    if (!p || typeof p !== 'object' || packageNotLoaded(p)) continue;
    const m = (p.manifest ?? {}) as Record<string, unknown>;
    const id = String(m.id ?? p.id ?? '');
    if (!id) continue;
    const scope = typeof m.scope === 'string' ? m.scope : '';
    if (scope === 'system' || scope === 'cloud') continue; // kernel — not app packages
    const namespace =
      typeof m.namespace === 'string' && m.namespace ? m.namespace : deriveNamespaceFromPackageId(id);
    // Server first, heuristic only when the key is absent (see the module doc).
    // A non-boolean value is not a verdict, so it falls back too.
    const writable = typeof p.writable === 'boolean' ? p.writable : scope !== 'project';
    // Same two positions as `id` above, same order (objectui#7254). An empty
    // string is not a name — it falls through to the id like an absent one.
    const declaredName =
      (typeof m.name === 'string' && m.name.trim() ? m.name : undefined) ??
      (typeof p.name === 'string' && p.name.trim() ? p.name : undefined);
    const flatScope = typeof p.scope === 'string' ? p.scope : '';
    const kernel = flatScope === 'system' || flatScope === 'cloud';
    out.push({
      id,
      name: declaredName ?? id,
      writable,
      namespace,
      ...(kernel ? { kernel: true as const } : {}),
      ...servedTypeLists(p),
    });
  }
  return out;
}

/**
 * [objectstack#26708] Every package id `GET /api/v1/packages` lists, the
 * kernel packages {@link parsePackages} hides from the switcher included —
 * the answer to "is this id installed here?", which is not the switcher's
 * question: a kernel package is installed, only not offered.
 */
export function parseListedPackageIds(payload: unknown): ReadonlySet<string> {
  const root = (payload as { data?: unknown })?.data ?? payload;
  const raw = Array.isArray(root) ? root : ((root as { packages?: unknown[] })?.packages ?? []);
  const ids = new Set<string>();
  for (const p of raw as Array<Record<string, unknown>>) {
    if (!p || typeof p !== 'object' || packageNotLoaded(p)) continue;
    const m = (p.manifest ?? {}) as Record<string, unknown>;
    const id = String(m.id ?? p.id ?? '');
    if (id) ids.add(id);
  }
  return ids;
}

/**
 * The ids of {@link parseListedPackageIds}, read from the same request
 * {@link fetchPackages} sends: a caller asking both at once sends one
 * (see {@link readPackagesPayload}). objectstack#43261 — Studio's builder tells
 * an id no package has from one it merely cannot open by the summary's ids
 * (`fetchListedPackageSummaries`, `packageSummaryRead.ts`).
 */
export async function fetchListedPackageIds(): Promise<ReadonlySet<string>> {
  return parseListedPackageIds(await readPackagesPayload());
}

/**
 * [objectstack#43261] One listed package as `GET /api/v1/packages/summary`
 * serves it (`fetchListedPackageSummaries`, `packageSummaryRead.ts`): what a
 * page reads that needs no whole manifest. `manifest` has the summary's own
 * members and no other, so reading one the summary does not serve (its
 * `description`, say) is a compile error rather than an `undefined`.
 */
export interface ListedPackageSummary {
  id: string;
  name: string;
  writable: boolean;
  manifest: Readonly<Partial<PackageSummaryManifest>>;
  /** objectstack#40333 — the row's served `admittedTypes` ({@link PkgEntry.admittedTypes}); absent on a package that restricts no type. */
  admittedTypes?: readonly string[];
  /** objectstack#46783 — the row's served `syncedTypes` ({@link PkgEntry.syncedTypes}); absent on a package that is not syncable. */
  syncedTypes?: readonly string[];
  /**
   * objectstack#37454 — the row's `enabled`, as served (the installed
   * package's switch, turned in Setup → Packages); absent when the row
   * carries no boolean there. Never guessed: 概览 draws no 使用中 / 已停用
   * chip without it.
   */
  enabled?: boolean;
  /** objectstack#37454 — the row's served `source` (`code`, `marketplace`, `authored`), read as is; absent when not a string. */
  source?: string;
}

/**
 * [objectstack#28240] One row of `GET /api/v1/packages` as the package-closure
 * walk reads it: the manifest whole (its `dependencies` are what the walk
 * follows), plus the name and writability the object picker shows beside it.
 */
export interface ListedPackageManifest extends ListedPackageSummary {
  manifest: ListedPackageSummary['manifest'] & Record<string, unknown>;
  /**
   * objectstack#46631 — the row's other two served lifecycle verdicts, absent
   * when the row carries no boolean there. With `writable` they say whether
   * the platform keeps the manifest fixed (`isPlatformFixedPackage`).
   */
  disableable?: boolean;
  uninstallable?: boolean;
}

/**
 * Every listed package by id, the kernel packages {@link parsePackages} hides
 * from the switcher included: a package may declare a dependency on one, and
 * the walk must be able to read it.
 */
export function parseListedPackageManifests(payload: unknown): ReadonlyMap<string, ListedPackageManifest> {
  const root = (payload as { data?: unknown })?.data ?? payload;
  const raw = Array.isArray(root) ? root : ((root as { packages?: unknown[] })?.packages ?? []);
  const out = new Map<string, ListedPackageManifest>();
  for (const p of raw as Array<Record<string, unknown>>) {
    if (!p || typeof p !== 'object' || packageNotLoaded(p)) continue;
    const m = (p.manifest && typeof p.manifest === 'object' ? p.manifest : {}) as Record<string, unknown>;
    const id = String(m.id ?? p.id ?? '');
    if (!id || out.has(id)) continue;
    const scope = typeof m.scope === 'string' ? m.scope : '';
    // The verdict rule of `parsePackages`: the server's, else the heuristic.
    const writable = typeof p.writable === 'boolean' ? p.writable : scope !== 'project';
    const name = typeof m.name === 'string' && m.name.trim() ? m.name : id;
    out.set(id, {
      id,
      name,
      writable,
      manifest: m,
      ...(typeof p.disableable === 'boolean' ? { disableable: p.disableable } : {}),
      ...(typeof p.uninstallable === 'boolean' ? { uninstallable: p.uninstallable } : {}),
      ...(typeof p.enabled === 'boolean' ? { enabled: p.enabled } : {}),
      ...(typeof p.source === 'string' && p.source ? { source: p.source } : {}),
      ...servedTypeLists(p),
    });
  }
  return out;
}

/**
 * [objectstack#29567] The listed package `id` as a {@link PkgEntry}, or `null`
 * when the list does not name it. Unlike {@link parsePackages}, a kernel
 * package (manifest scope `system` / `cloud`) answers too, with the server's
 * verdict on its row, so a surface that has one OPEN reads it read-only as the
 * server's write gate does. The switcher's list still leaves kernel packages
 * out: that is which packages it offers, not what an open one is.
 */
export function listedPackageEntry(
  manifests: ReadonlyMap<string, ListedPackageSummary>,
  id: string,
): PkgEntry | null {
  const listed = manifests.get(id);
  if (!listed) return null;
  const declared = listed.manifest.namespace;
  const namespace = typeof declared === 'string' && declared ? declared : deriveNamespaceFromPackageId(id);
  return { id, name: listed.name, writable: listed.writable, namespace };
}

/**
 * {@link parseListedPackageManifests}, read from the request {@link fetchPackages} shares.
 *
 * objectstack#43261 — every manifest whole, megabytes on a deployment with a
 * large app, and never revalidated. ⛔ A page that needs a package's name,
 * scope, namespace, version, `writable` or `admittedTypes` reads
 * `fetchListedPackageSummaries` (`packageSummaryRead.ts`). Two kinds of reader
 * are left here. These need the manifest's `description` or the manifest whole,
 * which the summary does not serve:
 *  - 概览, `StudioPackageOverviewPage.tsx`: `enabled`, `source`, and the
 *    manifest's `description` and `type`;
 *  - the Edit dialog of the package menu, `StudioPackageMenu.tsx`: the
 *    manifest it edits, read when the dialog opens;
 *  - a translation's page, `StudioTranslationTable.tsx`: `description`.
 *
 * These read a member the summary serves too since objectstack#44850, and have
 * not moved to it:
 *  - `manifest.dependencies`, the package walk: the object picker
 *    (`objectPickerClosure.ts`), a tool's binding targets
 *    (`ToolBindingFields.tsx`), an agent's skills (`agentSkillCatalog.ts`),
 *    a refusal about another package's object (`OutsidePackageRemedy.tsx`);
 *  - the Access pages of a read-only package,
 *    `access/StudioAccessSetsSection.tsx`: `source`, which tells one declared
 *    in code from one installed.
 */
export async function fetchListedPackageManifests(): Promise<ReadonlyMap<string, ListedPackageManifest>> {
  return parseListedPackageManifests(await readPackagesPayload());
}

/**
 * [objectstack#28562, ADR-0146 D2] The version a listed package's manifest
 * declares (`manifest.version`), or `null` when the row carries none: what an
 * override declaration records as `basedOn`. Read as served, never guessed.
 */
export function listedPackageVersion(
  manifests: ReadonlyMap<string, ListedPackageSummary>,
  id: string,
): string | null {
  const version = manifests.get(id)?.manifest.version;
  return typeof version === 'string' && version ? version : null;
}

/**
 * [objectstack#28562, ADR-0146 D3] The paired customization package of the
 * base `baseId` when the package list lists it, else `null`. The pair's id is
 * asked of the spec's pairing rule (`customizationPackageId`) and then looked
 * up, as the Studio landing links a base's pair: a base with no pair has
 * nothing to read, and this read never creates one.
 *
 * READS only: what Studio shows of a pair that is already there (its pending
 * drafts, an item's draft in it). ⛔ A write into the pair takes the pair's id
 * from {@link ensureCustomizationPackage}'s answer, never from here.
 */
export function listedCustomizationPairOf(
  manifests: ReadonlyMap<string, ListedPackageSummary>,
  baseId: string,
): string | null {
  const pair = customizationPackageId(baseId);
  return pair.ok && manifests.has(pair.value) ? pair.value : null;
}

/** Manifest scopes of the packages the platform itself ships (ADR-0016 §3.8). */
const KERNEL_SCOPES: ReadonlySet<unknown> = new Set(['system', 'cloud']);

/**
 * [objectstack#42776] The package a customer's own additions to a listed
 * package are saved in, by id: its customization pair (`<base>.custom`), and
 * for a package the platform ships, which has no pair, the organization
 * customization package. `null` for an id no pair can be named for. An id
 * rule on the listed row, like {@link customizationPackageId}: whether the
 * answered package is installed is the list's question.
 */
export function customerPackageOf(listed: { manifest?: { scope?: unknown } }, packageId: string): string | null {
  if (KERNEL_SCOPES.has(listed.manifest?.scope)) return ORGANIZATION_CUSTOMIZATION_PACKAGE_ID;
  const pair = customizationPackageId(packageId);
  return pair.ok ? pair.value : null;
}

/**
 * [objectstack#28562] The answer of the ensure door, as Studio reads it. The
 * spec's own declaration (`EnsureCustomizationPackageResponseSchema`) judges it.
 */
export interface EnsuredCustomizationPackage {
  basePackageId: string;
  /** The pair: every write of a customization of the base addresses it. */
  packageId: string;
  /**
   * [objectstack#28572] The pair's namespace as the door answers it
   * (`<base namespace>_custom`, ADR-0146 D3): a new object authored into the
   * pair is prefixed with it. Never derived here.
   */
  namespace: string;
  /** True when this call created the pair (HTTP 201), false when it was there (200). */
  created: boolean;
  writable: boolean;
}

/**
 * [objectstack#28562, ADR-0146 D3] `POST /api/v1/packages/:id/ensure-customization`:
 * the base's paired customization package, created on first use. The ONE
 * creation path of the pair, so Studio never spells the pair's id itself for
 * a write: the answer names it.
 *
 * Sends no body (the door reads none: the pair's id, namespace and dependency
 * are derived by the server). Rejects with the server's sentence, verbatim by
 * the rule every reader here uses ({@link readEnvelopeFailureText}): the wall's
 * `403` names who may call it, a `409` what the existing pair lacks. A created
 * pair is a new row of the package list, so the list reads are forgotten
 * ({@link forgetPackageListReads}) and `objectui:packages-changed` is announced, as a package created anywhere
 * else in the app announces it.
 */
export async function ensureCustomizationPackage(baseId: string): Promise<EnsuredCustomizationPackage> {
  const res = await authFetch(`/api/v1/packages/${encodeURIComponent(baseId)}/ensure-customization`, {
    method: 'POST',
    credentials: 'include',
    headers: { Accept: 'application/json' },
  }).finally(forgetPackageListReads);
  const payload = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok) {
    // objectstack#38149 — the status rides along: a `403` refuses this caller
    // itself, which a console create says instead of asking for a package.
    throw Object.assign(new Error(readEnvelopeFailureText(payload) ?? `HTTP ${res.status}`), { status: res.status });
  }
  // The dispatcher envelope `{ success, data }`; the declaration is the `data`.
  // #40029: the answer's schema loads with the answer, never on the first load.
  const { EnsureCustomizationPackageResponseSchema } = await import('../../specApiSchemas.js');
  const parsed = EnsureCustomizationPackageResponseSchema.safeParse(payload?.data);
  if (!parsed.success) {
    throw new Error(`The customization package of '${baseId}' was answered with a body its declaration refuses.`);
  }
  const { basePackageId, packageId, namespace, created, writable } = parsed.data;
  if (created && typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('objectui:packages-changed'));
  }
  return { basePackageId, packageId, namespace, created, writable };
}

/**
 * objectstack#40333 (ADR-0146 D3 as amended 2026-12-09, merge question 20) —
 * the answer of the organization customization package's ensure door, as
 * Setup reads it. The spec's own declaration
 * (`EnsureOrganizationCustomizationPackageResponseSchema`) judges it.
 */
export interface EnsuredOrganizationCustomizationPackage {
  packageId: string;
  /** True when this call created the package (HTTP 201), false when it was there (200). */
  created: boolean;
  writable: boolean;
}

/**
 * `POST /api/v1/packages/ensure-organization-customization`: the deployment's
 * one organization customization package (「组织定制」), created on first use,
 * the ONE creation path of it. Sends no body (the door reads none: the
 * package's id, namespace and name are the platform's). Rejects with the
 * server's sentence and its `status`, as {@link ensureCustomizationPackage}
 * does; a created package is a new row of the package list, so the list
 * reads are forgotten and `objectui:packages-changed` is announced.
 */
export async function ensureOrganizationCustomizationPackage(): Promise<EnsuredOrganizationCustomizationPackage> {
  const res = await authFetch('/api/v1/packages/ensure-organization-customization', {
    method: 'POST',
    credentials: 'include',
    headers: { Accept: 'application/json' },
  }).finally(forgetPackageListReads);
  const payload = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok) {
    throw Object.assign(new Error(readEnvelopeFailureText(payload) ?? `HTTP ${res.status}`), { status: res.status });
  }
  const { EnsureOrganizationCustomizationPackageResponseSchema } = await import('../../specApiSchemas.js');
  const parsed = EnsureOrganizationCustomizationPackageResponseSchema.safeParse(payload?.data);
  if (!parsed.success) {
    throw new Error('The organization customization package was answered with a body its declaration refuses.');
  }
  const { packageId, created, writable } = parsed.data;
  if (created && typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('objectui:packages-changed'));
  }
  return { packageId, created, writable };
}

/**
 * objectstack#40333 — where a Setup create of a position or a permission set
 * lands (ADR-0146 D3 as amended 2026-12-09; ruling 7794435020 for a copy):
 * the organization customization package, without the package ask.
 *
 *  - `package` — the package, as listed writable, or as the ensure door
 *    answers it when the list does not name it yet (it is created then);
 *  - `read-only` — the package is there and the server does not let this
 *    deployment write it;
 *  - `refused` — the ensure door refused, with its sentence (a walled
 *    deployment's tenant administrator is answered `403`).
 *
 * Nothing is written before the person saves: the door is asked at the save.
 */
export type OrganizationCustomizationLanding =
  | { kind: 'package'; packageId: string }
  | { kind: 'read-only' }
  | { kind: 'refused'; message: string };

export async function organizationCustomizationLanding(
  /** The package's listed row, `undefined` when the list does not name it or was not read. */
  listed: { writable: boolean } | undefined,
  ensure: () => Promise<EnsuredOrganizationCustomizationPackage> = ensureOrganizationCustomizationPackage,
): Promise<OrganizationCustomizationLanding> {
  if (listed) return listed.writable ? { kind: 'package', packageId: ORGANIZATION_CUSTOMIZATION_PACKAGE_ID } : { kind: 'read-only' };
  try {
    const ensured = await ensure();
    return ensured.writable ? { kind: 'package', packageId: ensured.packageId } : { kind: 'read-only' };
  } catch (err) {
    return { kind: 'refused', message: err instanceof Error && err.message ? err.message : String(err) };
  }
}

/**
 * The packages offered to an author, off the FULL list. objectstack#43261 —
 * Studio's surfaces (the switcher, the writability courtesy gate, the
 * namespace lookup) read the same entries off the summary instead
 * (`fetchPackageSummaries`, `packageSummaryRead.ts`).
 *
 * ## The failure arm used to discard the whole answer
 *
 * It was `if (!res.ok) throw new Error(\`HTTP ${res.status}\`)`: the body was
 * never opened at all, so `message`, `code` and `userMessage` were dropped
 * together and the status became the entire report. Every caller here reports
 * through `formatMetadataError`, which renders `err.message` — so a 403 whose
 * envelope said `Reading packages requires the \`studio.access\` or
 * \`setup.access\` capability.` reached the author as the four characters
 * `HTTP 403`, and the one sentence that named the capability to grant was
 * discarded by the reader that was holding it.
 *
 * This is a strictly larger loss than the sibling `fetchFullPackage` lookup's
 * (objectui#7938), which at least read `message` and `code`. Both now read the
 * same envelope by the same rule — see {@link readEnvelopeFailureText} for the
 * rule and for why the mark outranks the diagnostic at every status.
 *
 * ⛔ The fallback stays `HTTP <status>`, unchanged and deliberately so: it is
 * what a body-less or unparseable failure (a proxy's HTML 502) still says, and
 * `StudioDesignSurface.packageListErrorPosture` pins that the Studio top bar
 * keeps working when the wire answers with nothing readable.
 *
 * Concurrent callers share one request — see {@link readPackagesPayload}.
 */
export async function fetchPackages(): Promise<PkgEntry[]> {
  return parsePackages(await readPackagesPayload());
}

/**
 * The `GET /api/v1/packages` request currently on the wire, per `fetch`
 * (objectui#11797).
 *
 * Opening a package mounts three readers at once — the switcher list, the
 * writability courtesy gate and the namespace lookup — and each one sent its
 * own request, so the same list crossed the wire three times in one
 * navigation. A caller that arrives while a request is pending now waits for
 * that request instead of sending another.
 *
 * ⛔ No client reuse window, deliberately:
 *  - the entry goes the moment the request settles, so a call made after an
 *    answer always reaches the server. There is no reuse window (no `max-age`,
 *    no copy held for a time) because no client-side list can name every write
 *    that changes the package list (an agent creates packages server-side),
 *    and a window would answer the read after such a write with the list from
 *    before it;
 *  - a failure reaches the callers already waiting and is then forgotten;
 *  - every package write in this tree drops the pending request
 *    ({@link forgetPackageListReads}), so a read asked after one is never
 *    answered by a request sent before it.
 *
 * What IS allowed is a revalidation the server answers (objectstack#42129):
 * the slim read the entries ask ({@link readPackageSummaryPayload}) is stored
 * by the browser and confirmed with the server on every use. The server knows
 * every write, and its validator is the hash of the answer it would send now,
 * so a `304` never stands for a list from before a write. This full read keeps
 * `no-store`: its few readers need the manifests as the server has them now.
 *
 * The one list held past its request is the app → Studio entries' own
 * ({@link fetchSessionPackages}), with the bounds its doc states; this read
 * holds nothing.
 *
 * Keyed by the `fetch` the request went through: a request only answers
 * callers of the same transport. Each caller parses the shared payload itself,
 * so every caller still gets its own `PkgEntry[]`.
 */
const pendingPackageReads = new WeakMap<typeof fetch, Promise<unknown>>();
let packagesChangedObserved = false;

/**
 * [objectstack#29119] A package write this tab made: the list read still on
 * the wire and the session's held list ({@link fetchSessionPackages}) are
 * both from before it, so neither answers a read asked after it. Every
 * package write in this tree calls it however the write ends (a failed write
 * may still have changed the list): the writes of this module, the Packages
 * page's lifecycle and import writes, the marketplace install and uninstall,
 * and the `objectui:packages-changed` announcement.
 */
export function forgetPackageListReads(): void {
  pendingPackageReads.delete(globalThis.fetch);
  pendingSummaryReads.delete(globalThis.fetch);
  forgetHeldPackageList();
}

/**
 * objectstack#44401 — a list read that still ended in a 503 leaves its readers
 * with a failure on screen. The connection notice's Retry sends the metadata
 * refresh pulse once the system is up; the next pulse is then passed on, once,
 * as the announcement those readers already read the list again on.
 */
let awaitingRefresh = false;
function announceListOnNextRefresh(): void {
  if (awaitingRefresh || typeof window === 'undefined') return;
  awaitingRefresh = true;
  const stop = subscribeMetadataRefresh(() => {
    stop();
    awaitingRefresh = false;
    window.dispatchEvent(new CustomEvent('objectui:packages-changed'));
  });
}

function readPackagesPayload(): Promise<unknown> {
  // Registered on first use rather than at import, and so before the
  // switcher's own `objectui:packages-changed` listener (it calls this first,
  // then subscribes): the drop runs before the refetch that event triggers.
  if (!packagesChangedObserved && typeof window !== 'undefined') {
    packagesChangedObserved = true;
    window.addEventListener('objectui:packages-changed', forgetPackageListReads);
  }
  const transport = globalThis.fetch;
  const pending = pendingPackageReads.get(transport);
  if (pending) return pending;
  const read = (async () => {
    const res = await authFetch('/api/v1/packages', {
      credentials: 'include',
      headers: { Accept: 'application/json' },
      cache: 'no-store',
    });
    if (!res.ok) {
      if (res.status === 503) announceListOnNextRefresh();
      const payload = await res.json().catch(() => null);
      throw new Error(readEnvelopeFailureText(payload) ?? `HTTP ${res.status}`);
    }
    return res.json() as Promise<unknown>;
  })();
  pendingPackageReads.set(transport, read);
  const settle = () => {
    if (pendingPackageReads.get(transport) === read) pendingPackageReads.delete(transport);
  };
  read.then(settle, settle);
  return read;
}

/**
 * objectstack#42129 — the `GET /api/v1/packages/summary` request currently on
 * the wire, per `fetch`, as {@link pendingPackageReads} is for the full list.
 */
const pendingSummaryReads = new WeakMap<typeof fetch, Promise<unknown>>();

/**
 * objectstack#42129 — the package list the app → Studio entries read, and
 * since objectstack#43261 the Studio and Setup pages (`packageSummaryRead.ts`):
 * the server's slim form, `GET /api/v1/packages/summary`. Each row is the full
 * list's row cut to `manifest.{id,name,scope,namespace,version}`, `writable`
 * `admittedTypes` and `syncedTypes`, the members the parsers here read but for
 * {@link ListedPackageManifest}'s whole manifest, `enabled` and `source`, so
 * they parse it unchanged. A few KB where the full list is hundreds.
 *
 * Revalidated, never stored as fresh: `cache: 'no-cache'` makes the browser
 * send its stored answer's `ETag` on every request, and the server answers
 * `304` while its answer is the same (no body crosses) and the new list
 * otherwise. The validator is the hash of the answer, so any write moves it,
 * a server-side one included; see the "No client reuse window" note above.
 * Concurrent callers share one request, and {@link forgetPackageListReads}
 * drops it.
 */
export function readPackageSummaryPayload(): Promise<unknown> {
  if (!packagesChangedObserved && typeof window !== 'undefined') {
    packagesChangedObserved = true;
    window.addEventListener('objectui:packages-changed', forgetPackageListReads);
  }
  const transport = globalThis.fetch;
  const pending = pendingSummaryReads.get(transport);
  if (pending) return pending;
  const read = (async () => {
    const res = await authFetch('/api/v1/packages/summary', {
      credentials: 'include',
      headers: { Accept: 'application/json' },
      cache: 'no-cache',
    });
    if (!res.ok) {
      if (res.status === 503) announceListOnNextRefresh();
      const payload = await res.json().catch(() => null);
      throw new Error(readEnvelopeFailureText(payload) ?? `HTTP ${res.status}`);
    }
    return res.json() as Promise<unknown>;
  })();
  pendingSummaryReads.set(transport, read);
  const settle = () => {
    if (pendingSummaryReads.get(transport) === read) pendingSummaryReads.delete(transport);
  };
  read.then(settle, settle);
  return read;
}

/**
 * [objectstack#42773, ADR-0150 D5] The `/automation` path of package
 * `packageId`'s flow `name`: `<namespace>/<name>`. Two packages may each hold a
 * flow of one name, and the bare name is then refused (409, naming both), so a
 * surface that knows whose flow it shows names that package. The namespace is
 * the one the package's row serves, ⛔ never derived from its id: the server
 * reads the segment as a namespace only where one is installed under it. No
 * package, no served namespace or an unread list: the bare name, as before.
 */
export async function flowDoorPath(name: string, packageId: string | undefined): Promise<string> {
  const bare = encodeURIComponent(name);
  // A flow named like one of its own sub-routes has no namespaced address.
  if (!packageId || ['clone', 'runs', 'toggle', 'trigger'].includes(name)) return bare;
  const listed = await readPackageSummaryPayload().then(parseListedPackageManifests, () => undefined);
  const namespace = listed?.get(packageId)?.manifest.namespace;
  return typeof namespace === 'string' && namespace ? `${encodeURIComponent(namespace)}/${bare}` : bare;
}

/**
 * [objectstack#29119] The package list the app → Studio entries read
 * (`useStudioEntryGate`), held for the rest of the session once read, per
 * `fetch` like {@link pendingPackageReads}.
 *
 * Those entries ask about the package of every app page a platform admin
 * opens. Read per app switch, as it was, the same list crossed the wire on
 * every app page of a session. Held, an admin's session reads it once per page
 * load; since objectstack#42129 that read is the slim, revalidated summary
 * ({@link readPackageSummaryPayload}), so a reload whose list has not changed
 * moves no list body at all.
 *
 * Only these entries read it. {@link fetchPackages} stays what its doc says,
 * not a response cache, so every Studio surface still reads the list as the
 * server has it now. What a held answer can get wrong, and for how long:
 *  - a package this tab writes: never. Every package write in this tree
 *    forgets the hold ({@link forgetPackageListReads}).
 *  - a package created elsewhere (an agent, another tab): never past the first
 *    ask. An id the held list does not name is read again, once per hold
 *    ({@link HeldPackageList.unlisted}), so its app gets its entry.
 *  - a package removed elsewhere: its app is gone too; an entry still drawn
 *    on a page that outlived it opens Studio, which reads the list itself.
 *  - a writable verdict that flips elsewhere: until this tab writes a package,
 *    the session changes or the page reloads. The entry then shows the
 *    previous posture: the edit pencil opens Studio, which reads the verdict
 *    fresh and opens read-only, or the view eye stands where the pencil would,
 *    which costs a click. The server's write gate is the authority either way.
 *
 * `session` names whose list it is (the signed-in user and the active
 * organization), so a sign-in as someone else or an organization switch that
 * stays inside the page reads again.
 */
interface HeldPackageList {
  session: string;
  payload: unknown;
  /** Every id the list names, the kernel packages {@link parsePackages} hides included. */
  listed: ReadonlySet<string>;
  /** Ids asked about after this list was read and still not in it: not read again for. */
  unlisted: Set<string>;
}

const heldPackageLists = new WeakMap<typeof fetch, HeldPackageList>();

/**
 * objectstack#35416 — how long the page's counted requests must stay quiet
 * before {@link fetchSessionPackages} starts its read, and the longest it
 * waits for that (a page that never goes quiet still gets its entries).
 */
export const SESSION_PACKAGE_READ_QUIET_MS = 750;
export const SESSION_PACKAGE_READ_MAX_WAIT_MS = 8_000;

/** Bumped by every forget, so a read asked before a write never becomes the hold. */
let heldPackageListEpoch = 0;

function forgetHeldPackageList(): void {
  heldPackageListEpoch += 1;
  heldPackageLists.delete(globalThis.fetch);
}

/**
 * The package list for `session`, read from the server at most once per
 * session: answered from the hold when it names `packageId` (or was already
 * read again for it), read and held otherwise. A failed read is not held.
 * Concurrent first asks share one request ({@link readPackageSummaryPayload}).
 */
export async function fetchSessionPackages(session: string, packageId: string): Promise<PkgEntry[]> {
  const transport = globalThis.fetch;
  const heldAnswer = (): PkgEntry[] | null => {
    const held = heldPackageLists.get(transport);
    return held && held.session === session && (held.listed.has(packageId) || held.unlisted.has(packageId))
      ? parsePackages(held.payload)
      : null;
  };
  const fromHold = heldAnswer();
  if (fromHold) return fromHold;
  // objectstack#35416 — the entries this list gates are a shortcut, absent
  // while it is unread (the full list it read then was the largest response
  // an app page read). So a read it starts waits until the page's own
  // requests have gone quiet, instead of sharing the link with the record
  // or list the page is opening. A read already on the wire is joined at once.
  if (!pendingSummaryReads.has(transport)) {
    await whenQuiet(SESSION_PACKAGE_READ_QUIET_MS, SESSION_PACKAGE_READ_MAX_WAIT_MS);
    const heldSince = heldAnswer();
    if (heldSince) return heldSince;
  }
  const epoch = heldPackageListEpoch;
  const payload = await readPackageSummaryPayload();
  if (epoch === heldPackageListEpoch) {
    const current = heldPackageLists.get(transport);
    const next =
      current && current.session === session && current.payload === payload
        ? current
        : { session, payload, listed: parseListedPackageIds(payload), unlisted: new Set<string>() };
    if (!next.listed.has(packageId)) next.unlisted.add(packageId);
    heldPackageLists.set(transport, next);
  }
  return parsePackages(payload);
}

/**
 * Duplicate a package into a NEW writable base (ADR-0070 D4 — the Airtable
 * "duplicate base" gesture; POST /packages/:id/duplicate): objects are
 * re-namespaced and intra-package references rewritten server-side. Resolves
 * to the operation's own answer; rejects when the server refused the request.
 *
 * The answer travels inside the dispatcher envelope's `data`. ⛔ The top-level
 * `success` is the ENVELOPE's, `true` on every 200; the operation's is
 * `answer.success`, and a 200 can carry `false` two ways: some items failed
 * (`failed[]` says which and why), or nothing was copied at all. Neither
 * rejects: the copy's package exists in both, and the caller says what
 * happened and leads to it (objectstack#43598).
 */
export async function duplicatePackage(
  sourceId: string,
  targetId: string,
  targetName?: string,
): Promise<DuplicatePackageResponse> {
  // objectui#11797 — a list read still pending when this write lands was asked
  // before it, so a read asked after it must not join that one, nor be answered
  // by the session's held list (objectstack#29119). Forgotten however
  // the write ends: a failed duplicate may still have copied part of a package.
  const res = await authFetch(`/api/v1/packages/${encodeURIComponent(sourceId)}/duplicate`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ targetPackageId: targetId, ...(targetName ? { targetName } : {}) }),
  }).finally(forgetPackageListReads);
  const payload = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok) {
    // The error envelope IS top-level (`{ success: false, error }`) — no `data`
    // to unwrap on this arm.
    //
    // Read by the SAME rule as `fetchPackages` above, and not by a second
    // hand-rolled ladder: this arm read `error.message` alone, so a
    // producer-marked `error.userMessage` — which the dispatcher door serving
    // this very route has emitted since objectstack `79c46da90` — had nowhere
    // to appear, and `error.code` was dropped too. One definition of the rule, in
    // {@link readEnvelopeFailureText}; leaving a copy of it a hundred lines
    // below the import is exactly the drift this extraction exists to stop.
    //
    // objectstack#44947 — the status and the envelope's `code` ride on the
    // error, as `packageActions.tsx`'s `request` carries them, so the
    // Duplicate dialog can say a taken copy ID (`409`, `422
    // NAMESPACE_CONFLICT`) in the reader's language.
    const err = new Error(readEnvelopeFailureText(payload) ?? `HTTP ${res.status}`) as Error & {
      status: number;
      code?: string;
    };
    err.status = res.status;
    const code = (payload?.error as { code?: unknown } | undefined)?.code;
    if (typeof code === 'string') err.code = code;
    throw err;
  }
  const answer = payload?.data as DuplicatePackageResponse | undefined;
  if (!answer) throw new Error(`HTTP ${res.status}`);
  return answer;
}

/**
 * Is `v` a package id the INSTALLED `@objectstack/spec` accepts?
 *
 * The one id rule every package-id form in this app judges by: the *New
 * package* dialog, the Studio landing's *Duplicate* form and the package
 * sheet's *Duplicate* form (objectui#11792, objectui#11855). It is the
 * declaration the server refuses by: `POST /api/v1/packages` and
 * `POST /api/v1/packages/:id/duplicate` both parse the id with
 * `ManifestSchema.shape.id` before anything is written, answering 400
 * otherwise.
 *
 * Judged by the spec, never by a grammar copied into this repo: the
 * hand-copied regex this replaces admitted underscores and refused a digit-led
 * first segment, so it disagreed with the server in both directions
 * (`com.acme.my_app` passed, `163.com.crm` did not). The spec's
 * `isManifestPackageId` is the field schema's verdict without the schema (its
 * test pins the two equal), so this module's first load carries no zod
 * (objectstack#40029), and a spec that renames or retires the pattern constant
 * behind it changes nothing here.
 */
export function isSpecPackageId(v: string): boolean {
  return isManifestPackageId(v);
}

/**
 * Object-namespace format (framework#2694 / `@objectstack/spec/kernel`): a
 * lowercase letter followed by 1–19 letters/digits/underscores (2–20 chars).
 * `deriveNamespaceFromPackageId` already sanitizes to this shape; the authoring
 * dialogs validate the user's edits against the same rule.
 */
export const NAMESPACE_RE = /^[a-z][a-z0-9_]{1,19}$/;

/**
 * Prefix an object name with the package namespace so it can't be authored
 * prefix-less (framework#2694 rejects those at publish with code
 * `NAMESPACE_PREFIX`). The compliance decision is the spec-owned rule
 * (`validateObjectNamespacePrefix`) — a `null` verdict means already-compliant
 * or exempt (e.g. `sys_*`), which we leave untouched (never double-prefix).
 * With no namespace we can't prefix, so the name passes through unchanged (the
 * server-side gate stays the backstop).
 */
export function prefixObjectName(rawName: string, namespace: string | null | undefined): string {
  if (!namespace) return rawName;
  return validateObjectNamespacePrefix(rawName, namespace) ? `${namespace}_${rawName}` : rawName;
}

/**
 * Normalize raw package-id keystrokes to the allowed alphabet, and SAY when
 * something was dropped — the wizard used to strip illegal characters
 * silently (`bad id!!` → `badid`), which reads as the input eating keys.
 * The `stripped` flag drives an inline notice. This is an input normalizer,
 * not the format authority: {@link isSpecPackageId} is. The alphabet keeps `_`
 * on purpose, although the spec admits none, so an underscore stays in the
 * field and the rule's hint, which names underscores, says why the id is
 * refused instead of the keystroke vanishing.
 */
export function sanitizePackageId(raw: string): { value: string; stripped: boolean } {
  const value = raw.toLowerCase().replace(/[^a-z0-9_.-]/g, '');
  // Lowercasing is benign normalization; only actually-dropped characters warrant the notice.
  return { value, stripped: value.length !== raw.length };
}
