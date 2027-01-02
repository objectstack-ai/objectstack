// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0034 — Runtime metadata persistence seam.
 *
 * Runtime editing of **views / reports / dashboards** is unified with studio's
 * `/meta` per-item **draft → publish → version** model. A runtime edit stages a
 * per-item **draft** (invisible to other users, live in the editor's own
 * preview); an explicit **publish** promotes it to the active overlay and
 * records a version.
 *
 * This module is the single seam every runtime persistence call flows through,
 * so the call sites (ObjectView / ReportView / DashboardView / RuntimeDraftBar)
 * stay decoupled from the `MetadataClient` shape.
 *
 * The bespoke per-type tables (`sys_view` / `sys_report` / `sys_dashboard`) and
 * their shape adapters have been retired — there is no longer a feature flag or
 * a legacy write path here.
 *
 * **This seam is a view WRITER, so it invalidates the DataSource's view caches**
 * (objectui#4373). `ObjectStackAdapter` caches two view-shaped reads, and the
 * rows this module writes are the rows those reads enumerate — but the two
 * writers were disjoint: the adapter's own `createView`/`updateView`/… fixed
 * their key lists in objectui#4363, while the console's real create-and-publish
 * flow comes through HERE and invalidated nothing. Which keys they are stays the
 * adapter's business ({@link ViewCacheInvalidator}); all this module decides is
 * whether a given write is a view write, and it hands the object name down from
 * the call site.
 *
 * **Every write here also changes the pending-drafts ledger, so it announces
 * itself on the assistant bus** (objectui#13139). The draft preview bar, the
 * home banner, the Studio topbar and the chat bar all count pending drafts
 * through `usePendingDrafts`, which re-reads on the `emitMetadataRefresh()`
 * pulse and on nothing a write in this module did. So a runtime Save left the
 * preview bar saying "no unpublished changes", and a runtime Publish left it
 * offering "Publish to see it live", until a reload. The pulse goes out from
 * each write function below, after its write lands and never after a refused
 * one ({@link announceDraftLedgerWrite}).
 */

import { authoredPublished, type AuthoredLayers } from '@object-ui/data-objectstack';
import { RuntimeCreateTaken, isCreateConflict, isRuntimeCreateTaken } from './runtimeCreateTaken.js';
import {
  ORGANIZATION_CUSTOMIZATION_PACKAGE_ID,
  isOrganizationCustomizationMetadataType,
  stripReadDecorations,
} from '@objectstack/spec/browser-safe';
import { emitMetadataRefresh } from '../assistant/assistantBus.js';
import { slugify } from './metadata-admin/createDerive.js';
import {
  isDraftVersionConflict,
  type DraftPin,
  type DraftSaveOutcome,
  type DraftVersionGuard,
  loadDraftPinSchemas,
  type DraftPinSchemas,
} from './metadata-admin/draftVersionGuard.js';
import { putTogether, refusedTogether, type AskClash } from './metadata-admin/liveMerge.js';
import {
  customerPackageOf,
  ensureCustomizationPackage,
  ensureOrganizationCustomizationPackage,
} from './studio-design/packages-io.js';
import { listedCustomizationPairOf, listedPackageVersion, type ListedPackageSummary } from './studio-design/packages-io.js';
import { fetchListedPackageSummaries } from './studio-design/packageSummaryRead.js';
import { overrideDraftBody } from './studio-design/customizeOverride.js';
import { publishedPinAt, takeBackOwnDraft } from './inPlacePublishPin.js';

/** The runtime-editable artifact types ADR-0034 unifies. `page` (a record
 *  `PageSchema`) joins the original three (#1541): a record page is edited in
 *  the browser and staged/published through the same `/meta` draft model.
 *  objectstack#37359 — `mapping`, a shared import mapping saved from the import
 *  wizard, is created the same way: into a package of the app, published at once.
 *  objectstack#37087 — `form` (ADR-0159), the public form Setup switches and
 *  Studio's form editor saves, through the same package targets. */
export type RuntimeArtifactType = 'view' | 'report' | 'dashboard' | 'page' | 'mapping' | 'form';

/**
 * The metadata `name` (the `:name` in `/meta/page/:name`) for an object's
 * record page. Prefer an already-assigned record page's name; otherwise mint
 * the convention `<object>_record`. Editing the synthesized default for the
 * first time materialises a real named page under this key so it has something
 * to draft / publish / version against.
 */
export function recordPageName(objectName: string, existingName?: string | null): string {
  return existingName || `${objectName}_record`;
}

/**
 * Wrap an edited `PageSchema` as a persistable **record page** body: ensures the
 * `name` / `object` / `type: 'record'` / `kind: 'full'` identity fields the
 * resolver (`usePageAssignment`) matches on, so a published page overrides the
 * synthesized default for that object on the next render.
 *
 * `type` is the one record-page discriminator. The envelope used to write
 * `type: 'page'` plus `pageType: 'record'`: `PageSchema` refuses both (`'page'`
 * is not a page type, and `pageType` is a declared alias of `type`), and the
 * resolver reads `type` alone (objectui#9674).
 */
export function recordPageEnvelope(
  objectName: string,
  schema: Record<string, any>,
  name?: string,
): Record<string, any> {
  return {
    ...schema,
    type: 'record',
    name: recordPageName(objectName, name ?? (schema?.name as string | undefined)),
    object: objectName,
    kind: 'full',
  };
}

/**
 * The adapter-side cache seam this module routes view writes through.
 *
 * Structural on purpose: the only implementation is `ObjectStackAdapter`
 * (`@object-ui/data-objectstack`), and the call sites already hold it as the
 * `dataSource` prop `AppContent` takes from `useAdapter()` — so this module
 * needs the SHAPE, not the class, and app-shell gains no import it did not have.
 * Every other `dataSource` view call in `ObjectView` is duck-typed the same way.
 */
export interface ViewCacheInvalidator {
  /** Drop `view:{object}:{name}` + `view-overrides:{object}`. */
  invalidateViewKeys(objectName: string, viewName: string): void;
}

/** Everything the seam needs to persist any of the four artifact types. */
export interface RuntimePersistCtx {
  /** Studio metadata client — the `/meta` draft/publish/version API. */
  metadataClient: any;
  /**
   * The DataSource whose view caches this write stales (objectui#4373).
   *
   * `metadataClient` writes the `/meta/view/:name` rows that
   * `ObjectStackAdapter` caches under two view-shaped keys, and until #4373
   * nothing connected the two: a user created a view in the console and
   * published it, and the object's override map kept answering from its
   * pre-publish snapshot for the rest of the cache's 5-minute TTL. It does not
   * self-heal — `loadViewOverrides` treats a RESOLVED map as authoritative and
   * deliberately does not re-probe per view (objectui#3774) — so the per-view
   * `getView` fallback that would have masked it is by design unreachable.
   *
   * Optional: report / dashboard / page writes need nothing here, and a call
   * site without an adapter still persists exactly as before.
   *
   * Declared as what the seam really takes: the host's adapter OBJECT, whatever
   * its class, probed for the one capability named here (objectui#7483). The
   * bare `Partial<ViewCacheInvalidator>` it used to be is a weak type (every
   * member optional), so TypeScript refused a typed `DataSource` for sharing no
   * member with it (TS2559) — the published contract does not declare
   * `invalidateViewKeys`, only the `ObjectStackAdapter` class does. The `object`
   * half admits any adapter; the `Partial` half still refuses a primitive and a
   * wrongly-typed `invalidateViewKeys`.
   */
  dataSource?: (object & Partial<ViewCacheInvalidator>) | null;
  /**
   * The object a `view` write belongs to — the `{object}` half of both keys.
   *
   * Required to invalidate, and taken from the call site rather than parsed out
   * of `name`. A runtime-created view's name is the qualified `<object>.<key>`
   * ({@link viewEnvelope}), but a source-declared view's is not, so splitting
   * the name would be a second, silently-wrong identity rule (AGENTS.md #0.1).
   * Absent → nothing object-scoped can be named, and the write is left alone.
   */
  objectName?: string | null;
  /**
   * objectstack#35624 — the app the console is in, for a NEW item
   * ({@link createRuntimeMetadata}, {@link saveAndPublishRuntimeMetadata}):
   * the create is saved into a package of the app, or into the one the person
   * picks when none can be had (objectstack#38149,
   * {@link pickRuntimeCreatePackage}). Absent → a write that creates nothing
   * (an in-place save of an existing row), which names no package, as before.
   */
  app?: RuntimeCreateApp | null;
  /**
   * objectstack#39372 — the published row the body was composed over, as the
   * pin {@link saveAndPublishRuntimeMetadata}'s publish is sent with
   * (`If-Match` its version, `If-None-Match: *` for no row; read at the
   * address the publish writes, `inPlacePublishPin.ts`). A design-mode item
   * pins the row it read when it was first staged, so a publish somebody else
   * landed since is refused and nothing is written over it
   * (`'published-moved'`). Absent or `null`, the publish is not pinned, as
   * before.
   */
  publishPin?: DraftPin | null;
  /**
   * [ADR-0171 D5] The published item that {@link saveInPlace}'s body was made
   * on, as `publishPin`'s read served it. With it, what somebody else
   * published since is put into what is saved. `askClash` asks about a place
   * that both changed: left undecided, it answers `'published-moved'`.
   */
  madeOn?: Record<string, unknown> | null;
  askClash?: AskClash;
  /** [ADR-0171 D5] More went live than `body`: `saved` holds what somebody else had published. `refused`: the server refused it with that in. */
  cameIn?: (body: Record<string, unknown>, saved: Record<string, unknown>, refused?: boolean) => void;
  /** [ADR-0171 D5] Writes what is stored beside {@link saveInPlace}'s item, such as a translated name: told what is saved, once that is settled and before any of it is written. */
  beforeWrite?: (saved: Record<string, unknown>) => Promise<void>;
  /**
   * objectstack#40125 — this write is a CREATE: sent as `createOnly`, so a name
   * the package holds (published or draft) throws {@link RuntimeCreateTaken} and
   * nothing is written. Absent, an edit that upserts: ⛔ never the default.
   */
  createOnly?: boolean;
}

/**
 * objectstack#35624 — the app a console create runs in, and how a create that
 * no package of the app can take is answered (objectstack#38149).
 */
export interface RuntimeCreateApp {
  /**
   * The routed app's package — the one the draft preview bar counts
   * (`draftBarPackageOf`), so a view saved into it, or into its customization
   * package, is a view that bar counts and publishes. `null` outside any app.
   */
  packageId: string | null;
  /**
   * objectstack#38149 — ask the person to pick a package or create one
   * (`PackageCreateAsk.tsx`), when no package of the app can be had. Resolves
   * the package id, or `null` when they cancel: nothing is written then.
   * objectstack#40333 — `type` is the type being created, so the ask offers
   * a package that restricts its types only where it admits this one.
   */
  askPackage: (request: { preselect?: string | null; type?: string }) => Promise<string | null>;
}

/** The package doors {@link resolveRuntimeCreatePackage} asks. */
export interface RuntimeCreatePackageDoors {
  /** Every listed package by id, with the server's `writable` verdict and its manifest. */
  listPackages: () => Promise<ReadonlyMap<string, { writable: boolean; manifest?: Record<string, unknown> }>>;
  /** `POST /packages/:base/ensure-customization`: the base's pair, created on first use. */
  ensureCustomization: (basePackageId: string) => Promise<{ packageId: string; writable: boolean }>;
  /** `POST /packages/ensure-organization-customization`: the organization customization package, created on first use. */
  ensureOrganizationCustomization: () => Promise<{ packageId: string; writable: boolean }>;
}

const PACKAGE_DOORS: RuntimeCreatePackageDoors = {
  listPackages: fetchListedPackageSummaries,
  ensureCustomization: ensureCustomizationPackage,
  ensureOrganizationCustomization: ensureOrganizationCustomizationPackage,
};

/**
 * Where {@link resolveRuntimeCreatePackage} says a console create goes:
 *  - `package` — that package, named in the save;
 *  - `ask` — no package of the app can be had, so the person picks one or
 *    creates one (objectstack#38149); `preselect` is the app's package when
 *    the list names it as writable, else none;
 *  - `refused` — no pick could take it: the app is a system app, whose
 *    package the platform ships, and the organization customization package
 *    does not take the type (`system-app`: a report, decisions Q-b of topic
 *    objectstack#37424, answered C), or the ensure door refuses this caller itself (`caller-refused`, a walled
 *    deployment's tenant administrator, `403`), carrying the door's reason.
 */
export type RuntimeCreatePackage =
  | { kind: 'package'; packageId: string }
  | { kind: 'ask'; preselect: string | null }
  | { kind: 'refused'; reason: 'system-app' }
  | { kind: 'refused'; reason: 'caller-refused'; message: string };

/**
 * objectstack#35624 (ruling C, 「C 存进应用定制包」) — where a view or report
 * created in an app's console is saved: the app's own package when it is
 * writable, else the app's customization package `<base>.custom` (ADR-0146 D3,
 * the App is the customization unit), asked of the ensure door, which creates
 * it on first use and names it, so its id is never spelled here.
 *
 * objectstack#38149 — when neither can be had, the create is no longer saved
 * naming no package. Outside any app, for an app whose package is not listed,
 * or where the ensure door refuses the base, the person is asked
 * (`kind: 'ask'`). A refusal of the caller by the ensure door (`403`) is
 * refused instead, because no pick would be taken there either
 * (`kind: 'refused'`).
 *
 * objectstack#42776 — a system app (a kernel-scoped package) has no pair: what
 * a customer adds to it is saved into the organization customization package
 * ({@link customerPackageOf}), asked of its own ensure door the same way. A
 * type that package does not take is refused, and neither door is asked.
 */
export async function resolveRuntimeCreatePackage(
  appPackageId: string | null | undefined,
  /** The metadata type being created, named in the warning when a door fails. */
  type: string,
  doors: RuntimeCreatePackageDoors = PACKAGE_DOORS,
): Promise<RuntimeCreatePackage> {
  if (!appPackageId) return { kind: 'ask', preselect: null };
  let listed: { writable: boolean; manifest?: Record<string, unknown> } | undefined;
  try {
    listed = (await doors.listPackages()).get(appPackageId);
  } catch (err) {
    console.warn(`[runtime-metadata] the package list could not be read; the ${type} asks for its package:`, err);
    return { kind: 'ask', preselect: null };
  }
  if (!listed) return { kind: 'ask', preselect: null };
  if (listed.writable) return { kind: 'package', packageId: appPackageId };
  const organization = customerPackageOf(listed, appPackageId) === ORGANIZATION_CUSTOMIZATION_PACKAGE_ID;
  if (organization && !isOrganizationCustomizationMetadataType(type)) return { kind: 'refused', reason: 'system-app' };
  try {
    const custom = organization
      ? await doors.ensureOrganizationCustomization()
      : await doors.ensureCustomization(appPackageId);
    return custom.writable ? { kind: 'package', packageId: custom.packageId } : { kind: 'ask', preselect: null };
  } catch (err) {
    if ((err as { status?: unknown } | null)?.status === 403) {
      return { kind: 'refused', reason: 'caller-refused', message: err instanceof Error ? err.message : String(err) };
    }
    console.warn(`[runtime-metadata] the customization package of "${appPackageId}" could not be had; the ${type} asks for its package:`, err);
    return { kind: 'ask', preselect: null };
  }
}

/**
 * objectstack#38149 — a console create that was not saved, and why: the
 * person cancelled the ask (`cancelled`), or no package could take it
 * ({@link RuntimeCreatePackage} `refused`). Nothing was written.
 */
export class RuntimeCreateNotSavedError extends Error {
  readonly reason: 'cancelled' | 'system-app' | 'caller-refused';
  constructor(reason: 'cancelled' | 'system-app' | 'caller-refused', message?: string) {
    super(message ?? `The create was not saved (${reason}).`);
    this.name = 'RuntimeCreateNotSavedError';
    this.reason = reason;
  }
}

/** Whether `err` is a {@link RuntimeCreateNotSavedError}. */
export function isRuntimeCreateNotSaved(err: unknown): err is RuntimeCreateNotSavedError {
  return err instanceof RuntimeCreateNotSavedError;
}

/**
 * objectstack#38149 — the package a console create is saved into: the one
 * {@link resolveRuntimeCreatePackage} names, else the one the person picks or
 * creates when asked. Throws {@link RuntimeCreateNotSavedError} when they
 * cancel or the create is refused, before anything is written.
 */
export async function pickRuntimeCreatePackage(
  app: RuntimeCreateApp,
  type: string,
  doors: RuntimeCreatePackageDoors = PACKAGE_DOORS,
): Promise<string> {
  const target = await resolveRuntimeCreatePackage(app.packageId, type, doors);
  if (target.kind === 'package') return target.packageId;
  if (target.kind === 'refused') {
    throw new RuntimeCreateNotSavedError(target.reason, target.reason === 'caller-refused' ? target.message : undefined);
  }
  const chosen = await app.askPackage({ preselect: target.preselect, type });
  if (!chosen) throw new RuntimeCreateNotSavedError('cancelled');
  return chosen;
}

/**
 * Drop the view-shaped cache keys a just-written view row stales.
 *
 * The key set itself lives in ONE place — the adapter's `invalidateViewKeys`
 * (objectui#4373) — so this module never spells `view-overrides:` and cannot
 * drift from it. Here we only decide WHETHER a write is a view write.
 *
 * Applied uniformly to every function in this module, including the draft-only
 * ones, and that is deliberate over-invalidation: both cached readers enumerate
 * PUBLISHED rows, so a draft save or a discard stales neither. It matches the
 * rule the adapter's own draft half already follows, for the same reason — an
 * unnecessary invalidation costs one refetch, a missed one costs up to the
 * 5-minute TTL, and a per-function exception list is precisely how this key set
 * got forgotten twice already.
 *
 * Never throws: a cache drop that fails must not fail the persist that
 * succeeded. The worst case is the staleness this fix removes.
 */
function invalidateViewCaches(
  type: RuntimeArtifactType,
  name: string,
  ctx: RuntimePersistCtx,
): void {
  // [#37087] A `form` save over an old shape removes the old-shape `view` row
  // at that address (ADR-0159 card ②), so the object's cached views are stale too.
  if (type !== 'view' && type !== 'form') return;
  const objectName = ctx.objectName;
  if (!objectName || !name) return;
  const invalidate = ctx.dataSource?.invalidateViewKeys;
  if (typeof invalidate !== 'function') return;
  try {
    invalidate.call(ctx.dataSource, objectName, name);
  } catch (err) {
    console.warn('[runtime-metadata] view cache invalidation failed:', err);
  }
}

/**
 * Announce a landed write to the pending-drafts ledger (objectui#13139).
 *
 * `emitMetadataRefresh()` is the one signal every `usePendingDrafts` surface
 * re-reads on, and it drops the `_drafts` reads already on the wire before
 * they do, so the count they install is read after this write. It is the
 * pulse a publish path raises (Studio, the chat card, the draft preview bar's
 * own Publish), and the one the chat already raises when an agent STAGES a
 * draft (`AiChatPage`, objectui#5801): a draft save here is that second kind.
 *
 * Every function in this module that writes calls it, for the reason
 * {@link invalidateViewCaches} is applied uniformly: a save adds a draft, a
 * discard removes one, a publish promotes one, and a per-function exception
 * list is how a stale count is left behind.
 *
 * Called only after the write resolves, so a refused write announces nothing.
 * Never throws: a listener that fails must not turn a write that landed into
 * a reported failure.
 */
function announceDraftLedgerWrite(): void {
  try {
    emitMetadataRefresh();
  } catch (err) {
    console.warn('[runtime-metadata] metadata refresh announcement failed:', err);
  }
}

/**
 * Unwrap a `?state=draft` GET response into its bare body, or `null` when
 * there is nothing pending.
 *
 * The framework wraps draft reads in a `{ type, name, item }` envelope; a
 * published read is the bare body. This accepts either shape and returns
 * `null` for an empty/absent draft so `!!readRuntimeDraft(...)` is a reliable
 * "has pending changes" check.
 *
 * The tolerant sibling of `@object-ui/data-objectstack`'s `extractDraftBody`,
 * and the tolerance is load-bearing rather than defensive: `readRuntimeDraft`
 * reads through `MetadataClient.get()`, which UNWRAPS the envelope at the
 * client boundary (objectui#4271), so the bare-body limb is the normal path
 * here and the envelope limb covers a body arriving by any other route. That
 * is the only reason this is a separate function; the two split on which
 * client method feeds them, not on what they mean.
 *
 * ⚠️ It mirrors that helper's read-decoration strip too (objectui#8181): the
 * body this returns is handed to `RuntimeDraftBar`'s `onResume`, which seeds
 * the host editor whose next save writes it back, so a served `_diagnostics` /
 * `_draft` would complete the round trip the spec's `stripReadDecorations`
 * exists to break. The key list is the spec's, never a copy; the ADR-0010
 * protection envelope is deliberately not on it and survives untouched.
 *
 * The emptiness verdict is taken BEFORE the strip — what counts as a pending
 * draft is the server's answer, and removing our own decorations must not be
 * able to turn a served draft into "no draft".
 */
export function unwrapDraftBody(
  resp: unknown,
): Record<string, unknown> | null {
  if (!resp || typeof resp !== 'object') return null;
  const env = resp as Record<string, unknown>;
  if ('item' in env) {
    const body = env.item;
    if (!body || typeof body !== 'object') return null;
    return Object.keys(body as object).length > 0
      ? (stripReadDecorations(body) as Record<string, unknown>)
      : null;
  }
  return Object.keys(env).length > 0
    ? (stripReadDecorations(env) as Record<string, unknown>)
    : null;
}

/**
 * Persist a runtime edit of a view / report / dashboard as a per-item DRAFT
 * (invisible to other users until {@link publishRuntimeMetadata}).
 *
 * objectstack#36137 — `saveDraft` is the editing buffer's draft-version guard
 * (`useDraftSaveGuard`'s `save`): the write is sent pinned to the draft the
 * buffer was loaded from (`If-Match`, or `If-None-Match: *` over no draft),
 * and a `409 METADATA_CONFLICT` is asked about instead of overwriting. Without
 * one the write goes unpinned, as a report's still does. Resolves
 * `'reloaded'` when the author chose the saved version: nothing was written.
 */
export async function persistRuntimeMetadata(
  type: RuntimeArtifactType,
  name: string,
  body: any,
  ctx: RuntimePersistCtx,
  saveDraft?: DraftVersionGuard['save'],
): Promise<DraftSaveOutcome> {
  if (saveDraft) {
    if ((await saveDraft(type, name, body, { mode: 'draft' })) === 'reloaded') return 'reloaded';
  } else {
    await ctx.metadataClient.save(type, name, body, { mode: 'draft' });
  }
  invalidateViewCaches(type, name, ctx);
  announceDraftLedgerWrite();
  return 'saved';
}

/**
 * The canonical runtime-created **list view** body (ADR-0017 ViewItem). The
 * same shape Studio's create flow emits (`metadata-admin/anchors.ts`
 * `createBuildBody`), so a view born from the record-list "Add View" dialog is
 * indistinguishable from one authored in the designer.
 */
export interface ViewEnvelope {
  /** Globally-unique qualified id `<object>.<key>` — used as BOTH the URL
   *  segment and the body identity (see {@link viewEnvelope}). */
  name: string;
  object: string;
  viewKind: 'list';
  label: string;
  config: Record<string, any>;
}

/**
 * Derive the machine **key** (the bare `<key>` half of `<object>.<key>`) for a
 * runtime-created view.
 *
 * Order of preference:
 *   1. An explicit machine name the user typed (the CreateViewDialog now
 *      collects one, sanitized). A fully-qualified `<object>.<key>` that slips
 *      in is reduced to its `<key>` so we never double-qualify.
 *   2. `slugify(label)` for Latin labels.
 *   3. A unique last-resort fallback — reached only for a non-Latin (CJK/…)
 *      label with no machine name (`slugify` returns empty for those, #2767 P5).
 *      The dialog requires manual entry in that case, so this is defence in
 *      depth, not the common path.
 */
export function deriveViewKey(opts: {
  name?: string | null;
  label?: string | null;
  type?: string | null;
}): string {
  const explicit = String(opts.name ?? '').trim();
  if (explicit) {
    return explicit.includes('.')
      ? explicit.slice(explicit.lastIndexOf('.') + 1)
      : explicit;
  }
  const fromLabel = slugify(String(opts.label ?? ''));
  if (fromLabel) return fromLabel;
  const type = String(opts.type ?? '').trim() || 'view';
  return `${type}_${Date.now().toString(36)}`;
}

/**
 * Wrap an assembled list-view `spec` (type / columns / sub-config / filter …)
 * as a canonical {@link ViewEnvelope} ready for the `/meta` draft seam.
 *
 * **Identity is unified** (#2767 P1): the returned `name` is the qualified
 * `<object>.<key>`, and callers MUST pass it as BOTH the URL segment and the
 * body — `createRuntimeMetadata('view', env.name, env)`. The server keys the
 * `sys_metadata` row by the URL segment, so a split (bare key as segment,
 * qualified name in the body) writes a row the draft → read → publish loop
 * can't find (404), and a later Studio save forks a second row for the same
 * view. One name, used everywhere, keeps the tab id, the row key, and
 * `body.name` identical.
 *
 * The object binding is stamped under `config.data` so `listViews()` can match
 * the view to its object after publish (it filters on `config.data.object` /
 * top-level `object`).
 */
export function viewEnvelope(
  objectName: string | undefined,
  spec: Record<string, any>,
  opts: { name?: string | null; label?: string | null } = {},
): ViewEnvelope {
  const object = String(objectName ?? '');
  const label = String(opts.label ?? spec?.label ?? '').trim();
  const key = deriveViewKey({ name: opts.name, label, type: spec?.type });
  const qualifiedName = object ? `${object}.${key}` : key;
  // `name` / `label` live at the envelope top level (the canonical ViewItem
  // shape) — strip them from the nested config so the two don't drift.
  const config: Record<string, any> = { ...(spec ?? {}) };
  delete config.name;
  delete config.label;
  config.data = { provider: 'object', ...(spec?.data ?? {}), object };
  return { name: qualifiedName, object, viewKind: 'list', label, config };
}

/**
 * Create a NEW runtime artifact as a per-item draft. Returns its name (for the
 * caller's auto-activation). A new view's spec (default columns, the
 * kanban/gallery sub-config) is built before it gets here, by `buildNewViewSpec`
 * (`newViewSpec.ts`), and the auto-activation stays in the call site.
 *
 * objectstack#35624 — a NEW VIEW created in an app ({@link RuntimePersistCtx.app})
 * is saved into the app ({@link resolveRuntimeCreatePackage}): into a package
 * the app's draft preview bar counts and publishes, and that travels with the
 * app's customization. Its later edit, read, discard and publish name no
 * package, as every call of this module does: the `/meta` doors address a
 * name's one holding package when the request names none (ADR-0146 D8), so
 * they reach this draft in the pair, and a view saved package-less before this
 * card keeps its package-less address (a `?package=` there would fork it).
 * objectstack#38149 — any type a caller passes an app for is saved this way,
 * and when no package of the app can be had the person is asked
 * ({@link pickRuntimeCreatePackage}): a create never saves naming no package.
 * The callers pass an app for every create they make.
 */
export async function createRuntimeMetadata(
  type: RuntimeArtifactType,
  name: string,
  body: any,
  ctx: RuntimePersistCtx,
): Promise<string | undefined> {
  if (!name || !String(name).trim()) {
    // Defence in depth against the empty-`:name` 405 (#2767): the server's
    // `PUT /meta/:type/:name` route rejects a missing segment. `viewEnvelope`
    // already guarantees a non-empty qualified name, so hitting this means a
    // caller bypassed it — fail loud rather than emit a malformed URL.
    throw new Error(
      `createRuntimeMetadata: name must be non-empty (type="${type}").` +
        ' The server PUT /meta/:type/:name route requires a name segment.',
    );
  }
  const packageId = ctx.app ? await pickRuntimeCreatePackage(ctx.app, type) : null;
  // objectstack#36137 — the first-write pin: a create over a name that already
  // holds a pending draft is refused `409 METADATA_CONFLICT`, never written over it.
  // objectstack#40125 — and says it is a create: a PUBLISHED holder is refused too.
  try {
    await ctx.metadataClient.save(
      type,
      name,
      body,
      packageId
        ? { mode: 'draft', packageId, ifNoneMatch: '*', createOnly: true }
        : { mode: 'draft', ifNoneMatch: '*', createOnly: true },
    );
  } catch (err) {
    if (isCreateConflict(err)) throw new RuntimeCreateTaken(type, name, packageId, err);
    throw err;
  }
  invalidateViewCaches(type, name, ctx);
  announceDraftLedgerWrite();
  return name;
}

/**
 * Read the pending draft body for a runtime artifact (for the "unpublished
 * changes" indicator and resume-on-open). Returns the bare body, or `null`
 * when nothing is pending.
 */
export async function readRuntimeDraft<T = Record<string, unknown>>(
  type: RuntimeArtifactType,
  name: string,
  ctx: RuntimePersistCtx,
): Promise<T | null> {
  const resp = await ctx.metadataClient.get(type, name, { state: 'draft' });
  return unwrapDraftBody(resp) as T | null;
}

/**
 * objectstack#36350 — the pending draft as the runtime draft bar shows it: its
 * bare body (as {@link readRuntimeDraft} answers it) and the `version` the
 * strict draft read's envelope carries, which pins the bar's Publish
 * ({@link publishRuntimeMetadata}) to this draft. Read through
 * `MetadataClient.getDraft`, whose answer keeps the envelope; `draftVersion`
 * is absent when no draft is pending or the envelope carries none (a server
 * from before the read served one), and the Publish then goes unpinned.
 */
export async function readRuntimeDraftForPublish<T = Record<string, unknown>>(
  type: RuntimeArtifactType,
  name: string,
  ctx: RuntimePersistCtx,
): Promise<{ body: T | null; draftVersion?: string }> {
  const answer = await ctx.metadataClient.getDraft(type, name);
  const body = unwrapDraftBody(answer) as T | null;
  const draftVersion = body ? receiptVersion(answer) : undefined;
  return draftVersion ? { body, draftVersion } : { body };
}

/**
 * Discard the pending draft of a runtime artifact (Studio's "Discard draft").
 * The published overlay is untouched.
 */
export async function discardRuntimeDraft(
  type: RuntimeArtifactType,
  name: string,
  ctx: RuntimePersistCtx,
): Promise<void> {
  await ctx.metadataClient.reset(type, name, { state: 'draft' });
  invalidateViewCaches(type, name, ctx);
  announceDraftLedgerWrite();
}

/**
 * Publish a previously-staged runtime edit: promote the pending draft to the
 * active overlay and record a version.
 *
 * **This is the moment objectui#4373 measures.** Publish is what turns an
 * invisible draft into a published row, which is the world both cached readers
 * enumerate — so it is the write that genuinely stales
 * `view-overrides:{object}`, and the one that used to leave it stale for the
 * full TTL. See {@link RuntimePersistCtx.dataSource}.
 */
export async function publishRuntimeMetadata(
  type: RuntimeArtifactType,
  name: string,
  ctx: RuntimePersistCtx,
  draftVersion?: string,
): Promise<void> {
  // objectstack#36350 — pinned to the draft the bar showed when its caller
  // has that draft's version: a draft another writer changed since is refused
  // `409 METADATA_CONFLICT` and nothing is published. Without one, whichever
  // draft is pending is published, as before.
  if (draftVersion) await ctx.metadataClient.publish(type, name, { draftVersion });
  else await ctx.metadataClient.publish(type, name);
  invalidateViewCaches(type, name, ctx);
  announceDraftLedgerWrite();
}

/**
 * The version token a draft save's receipt carries (`version`), or
 * `undefined` when it carries none: the publish is then unpinned, as before.
 */
function receiptVersion(receipt: unknown): string | undefined {
  const version = (receipt as { version?: unknown } | null | undefined)?.version;
  return typeof version === 'string' && version.length > 0 ? version : undefined;
}

/**
 * objectstack#36350 — a publish refused `409 METADATA_CONFLICT` whose
 * `currentVersion` is `null` (read through the spec's
 * `MetadataConflictErrorSchema`): the pinned draft is no longer pending, so
 * there is nothing left to publish or to review.
 */
function isNothingPendingConflict(schemas: DraftPinSchemas, err: unknown): boolean {
  const body = schemas.MetadataConflictErrorSchema.safeParse((err as { body?: unknown } | null | undefined)?.body);
  return body.success && body.data.currentVersion === null;
}

/**
 * What {@link saveAndPublishRuntimeMetadata} did. `'published-moved'`
 * (objectstack#39372): the publish was pinned ({@link RuntimePersistCtx.publishPin})
 * and somebody else published the item since that pin was read, so nothing
 * went live and the draft this call wrote was taken back.
 */
export type SaveAndPublishOutcome = 'published' | 'pending-draft' | 'published-moved';

/**
 * objectstack#35955 — a confirmed save that everyone sees at once (ruling
 * record 7058616478 on that card): the body is staged as the item's draft and
 * published in the same act.
 *
 * Only over NO pending draft. The draft write carries the first-write pin
 * (`ifNoneMatch: '*'`), so the server refuses it `409 METADATA_CONFLICT` when
 * a draft is already pending — whoever saved it, the reader included: the
 * door does not say who did — and nothing is written: resolves
 * `'pending-draft'`. That draft is never published on its saver's behalf.
 *
 * objectstack#36350 — the publish is pinned to the draft this call wrote (its
 * receipt's version, `draftVersion`). When another writer's draft write lands
 * between the two, the server refuses the publish `409 METADATA_CONFLICT` and
 * publishes nothing; the moved draft is left pending, never discarded, and
 * this resolves `'pending-draft'`. When the refusal says no draft is pending
 * any more (`currentVersion: null`: another writer published or discarded it),
 * there is nothing to review, and the refusal is rethrown.
 *
 * objectstack#39372 — given {@link RuntimePersistCtx.publishPin}, the
 * publish is pinned to the published row the body was composed over too.
 * When somebody else published the item since that row was read, the server
 * refuses the publish `409 METADATA_CONFLICT` and promotes nothing; the draft
 * this call wrote is taken back (pinned to its own version, which also tells
 * this refusal from the draft pin's) and this resolves `'published-moved'`.
 *
 * Any other publish refusal leaves no draft of this call behind: the draft
 * it wrote is discarded (it was the only one, by the pin) and the refusal is
 * rethrown. Any other refusal is rethrown as it came.
 *
 * objectstack#36409 — a NEW view shared at once (the view dropdown's create)
 * passes the app it was made in
 * ({@link RuntimePersistCtx.app}): its first write is saved into the app's
 * package as {@link createRuntimeMetadata} saves it. The publish names no
 * package (ADR-0146 D8 addresses the name's one holder). objectstack#38149 —
 * when no package of the app can be had the person is asked, and a cancelled
 * or refused ask writes nothing ({@link pickRuntimeCreatePackage}).
 */
export async function saveAndPublishRuntimeMetadata(
  type: RuntimeArtifactType,
  name: string,
  body: any,
  ctx: RuntimePersistCtx,
): Promise<SaveAndPublishOutcome> {
  const packageId = ctx.app ? await pickRuntimeCreatePackage(ctx.app, type) : null;
  let draftVersion: string | undefined;
  try {
    // objectstack#40125 — a create says so (`createOnly`), per call, never by default.
    const intent = ctx.createOnly ? { createOnly: true } : {};
    const receipt = await ctx.metadataClient.save(
      type,
      name,
      body,
      packageId ? { mode: 'draft', ifNoneMatch: '*', packageId, ...intent } : { mode: 'draft', ifNoneMatch: '*', ...intent },
    );
    draftVersion = receiptVersion(receipt);
  } catch (err) {
    // objectstack#40125 — for a create, the save's 409 is the name taken in
    // that package (published, or a pending draft somebody else owns), not a
    // draft of this item to review: nothing was written.
    if (ctx.createOnly && isCreateConflict(err)) throw new RuntimeCreateTaken(type, name, packageId, err);
    if (isDraftVersionConflict(err)) {
      return 'pending-draft';
    }
    throw err;
  }
  const publishPin = ctx.publishPin ?? null;
  try {
    // objectstack#36350 — the publish is pinned to the draft this call wrote
    // (`draftVersion`, its receipt's version). Another writer's draft write
    // landing in between (a rename, pin or set-default on the same view) moves
    // the draft, and the server refuses the publish `409 METADATA_CONFLICT`
    // rather than publishing that writer's unreviewed change on their behalf.
    // objectstack#39372 — and, given one, to the published row the body was
    // composed over (`publishPin`), judged after the draft pin.
    if (draftVersion || publishPin) {
      await ctx.metadataClient.publish(type, name, { ...(publishPin ?? {}), ...(draftVersion ? { draftVersion } : {}) });
    } else await ctx.metadataClient.publish(type, name);
  } catch (err) {
    if (isDraftVersionConflict(err)) {
      // objectstack#39372 — which pin refused: the draft this call wrote is
      // taken back pinned to its own version, which succeeds only when the
      // draft pin held, so the published row moved: nothing went live, and
      // nothing of the other writer's publish is written over.
      if (publishPin && (await takeBackOwnDraft(ctx.metadataClient, type, name, draftVersion))) {
        invalidateViewCaches(type, name, ctx);
        announceDraftLedgerWrite();
        return 'published-moved';
      }
      invalidateViewCaches(type, name, ctx);
      announceDraftLedgerWrite();
      // `currentVersion: null`: no draft is pending any more — another writer
      // published or discarded it inside the window. There is no draft to
      // review, so the refusal itself is the answer, rethrown as it came.
      if (isNothingPendingConflict(await loadDraftPinSchemas(), err)) throw err;
      // The draft moved: it now holds the other writer's change on top of
      // this call's body, so it is no longer this call's own — ⛔ never
      // discarded here. It stays pending for the draft bar's review, exactly
      // as a draft found pending before the write does.
      return 'pending-draft';
    }
    try {
      await ctx.metadataClient.reset(type, name, { state: 'draft' });
    } catch (discardErr) {
      // The draft this call wrote stays pending: the view settings' draft
      // bar shows it, and its Discard removes it.
      console.error('[runtime-metadata] a refused publish left its draft pending:', discardErr);
    }
    invalidateViewCaches(type, name, ctx);
    announceDraftLedgerWrite();
    throw err;
  }
  invalidateViewCaches(type, name, ctx);
  announceDraftLedgerWrite();
  return 'published';
}

/**
 * objectstack#36372 — where an item edited on its own page (a dashboard, or
 * a report in the report builder, objectstack#36716) would be saved, as read
 * when the editor opens: the package that owns it when that package is
 * writable, else the app's customization package `<base>.custom` (ADR-0146
 * D2/D3), the layer Studio's Customize writes. `refused` when the owner is not
 * listed (or the list cannot be read).
 *
 * Read only: opening writes nothing. A customization target names the pair
 * only when the package list already lists it (`listedCustomizationPairOf`,
 * the read Studio makes of a pair); the pair is asked of the ensure door,
 * which creates it on first use, at Save and never before
 * ({@link ensureInPlaceSaveTarget}).
 *
 * `unbound` is an item that names no package: it is saved where it lives,
 * naming none.
 */
export type InPlaceEditTarget =
  | { kind: 'unbound' }
  | { kind: 'package'; packageId: string }
  | { kind: 'customization'; base: string; basedOn: string | null; pair: string | null }
  | { kind: 'refused'; reason: string };

/** Where a save lands, once the ensure door has answered for a customization. */
export type InPlaceSaveTarget =
  | { kind: 'unbound' }
  | { kind: 'package'; packageId: string }
  | { kind: 'customization'; packageId: string; base: string; basedOn: string | null };

/** The two package doors an in-page editor asks: the list to read, the ensure door to write. */
export interface InPlaceSaveTargetDoors {
  listPackages: () => Promise<ReadonlyMap<string, Pick<ListedPackageSummary, 'writable' | 'manifest'>>>;
  ensureCustomization: (basePackageId: string) => Promise<{ packageId: string; writable: boolean }>;
}

/** The dashboard editor's names for the shared targets above. */
export type DashboardEditTarget = InPlaceEditTarget;
export type DashboardSaveTarget = InPlaceSaveTarget;
export type DashboardSaveTargetDoors = InPlaceSaveTargetDoors;

const IN_PLACE_TARGET_DOORS: InPlaceSaveTargetDoors = {
  listPackages: fetchListedPackageSummaries,
  ensureCustomization: ensureCustomizationPackage,
};

/** {@link InPlaceEditTarget} for an item `ownerPackageId` owns. Reads the package list only. */
export async function resolveInPlaceEditTarget(
  ownerPackageId: string | null | undefined,
  doors: Pick<InPlaceSaveTargetDoors, 'listPackages'> = IN_PLACE_TARGET_DOORS,
): Promise<InPlaceEditTarget> {
  if (!ownerPackageId) return { kind: 'unbound' };
  let listed: ReadonlyMap<string, Pick<ListedPackageSummary, 'writable' | 'manifest'>>;
  try {
    listed = await doors.listPackages();
  } catch (err) {
    return { kind: 'refused', reason: err instanceof Error ? err.message : String(err) };
  }
  const owner = listed.get(ownerPackageId);
  if (!owner) return { kind: 'refused', reason: `The package '${ownerPackageId}' is not listed.` };
  if (owner.writable) return { kind: 'package', packageId: ownerPackageId };
  const manifests = listed as ReadonlyMap<string, ListedPackageSummary>;
  return {
    kind: 'customization',
    base: ownerPackageId,
    basedOn: listedPackageVersion(manifests, ownerPackageId),
    pair: listedCustomizationPairOf(manifests, ownerPackageId),
  };
}

/** The dashboard editor's name for {@link resolveInPlaceEditTarget}. */
export const resolveDashboardEditTarget = resolveInPlaceEditTarget;

/**
 * The {@link InPlaceSaveTarget} a save writes to. A customization asks the
 * ensure door for the pair here, at Save, the first write of the edit (the
 * door creates the pair on first use, as Studio's first saved customization
 * does). Throws the door's refusal, or when the pair it answers is not
 * writable: nothing has been written then.
 */
export async function ensureInPlaceSaveTarget(
  target: Exclude<InPlaceEditTarget, { kind: 'refused' }>,
  doors: Pick<InPlaceSaveTargetDoors, 'ensureCustomization'> = IN_PLACE_TARGET_DOORS,
): Promise<InPlaceSaveTarget> {
  if (target.kind !== 'customization') return target;
  const pair = await doors.ensureCustomization(target.base);
  if (!pair.writable) throw new Error(`The customization package '${pair.packageId}' is not writable.`);
  return { kind: 'customization', packageId: pair.packageId, base: target.base, basedOn: target.basedOn };
}

/** The dashboard editor's name for {@link ensureInPlaceSaveTarget}. */
export const ensureDashboardSaveTarget = ensureInPlaceSaveTarget;

/**
 * The body an in-page save writes: `doc` without its top-level `_` keys (the
 * read's decorations belong to the served item), and, into a customization
 * package, declaring the override of its base (`overrideDraftBody`, the body
 * Studio's Customize writes). `null` when an override is owed and there is no
 * version to declare it at: the editor is refused up front for that
 * (`'no-version'`), as Studio's Customize is.
 */
export async function inPlaceSaveBody(
  doc: Record<string, unknown>,
  target: Exclude<InPlaceEditTarget, { kind: 'refused' }> | InPlaceSaveTarget,
): Promise<Record<string, unknown> | null> {
  if (target.kind === 'customization') return overrideDraftBody(doc, target.base, target.basedOn);
  const body: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(doc)) {
    if (!key.startsWith('_')) body[key] = value;
  }
  return body;
}

/** The dashboard editor's name for {@link inPlaceSaveBody}. */
export const dashboardSaveBody = inPlaceSaveBody;

/**
 * objectstack#36372 — save an item edited on its page so everyone sees it at
 * once: staged as its draft in `target`'s package and published from it in
 * the same act ({@link saveAndPublishRuntimeMetadata}, the confirmed-save door
 * of ruling record 7058616478). One item's publish: no package-wide
 * publish-drafts. Over a draft already pending there nothing is written
 * (`'pending-draft'`), so a Studio draft is never published on its saver's
 * behalf.
 *
 * ADR-0171 D5 — given what the body was made on ({@link RuntimePersistCtx.madeOn}),
 * what went live since is put into it first. An app's own item only: an
 * installed app's customization is pinned, as before.
 */
export async function saveInPlace(
  type: RuntimeArtifactType,
  name: string,
  body: Record<string, unknown>,
  target: InPlaceSaveTarget,
  ctx: RuntimePersistCtx,
): Promise<SaveAndPublishOutcome> {
  let sent = body;
  let pinned = ctx;
  if (ctx.madeOn && ctx.publishPin && target.kind !== 'customization') {
    const bodyOf = async (doc: Record<string, unknown>) => (await inPlaceSaveBody(doc, target)) ?? {};
    const put = await putTogether(
      { body: await bodyOf(ctx.madeOn), pin: ctx.publishPin },
      body,
      async () => {
        const at = target.kind === 'package' ? { packageId: target.packageId } : {};
        const layers = (await ctx.metadataClient.layered(type, name, at)) as AuthoredLayers;
        return { body: await bodyOf(authoredPublished(type, layers)), pin: publishedPinAt(await loadDraftPinSchemas(), layers) };
      },
      async (clash) => (await ctx.askClash?.({ ...clash, type, name })) ?? 'cancel',
    );
    if (!put) return 'published-moved';
    sent = put.body;
    pinned = { ...ctx, publishPin: put.live.pin };
  }
  await ctx.beforeWrite?.(sent);
  const outcome = await (
    target.kind === 'unbound'
      ? saveAndPublishRuntimeMetadata(type, name, sent, pinned)
      : saveAndPublishInPackage(type, name, sent, target.packageId, pinned)
  ).catch((err: unknown) => {
    refusedTogether(err, body, sent, ctx.cameIn);
    throw err;
  });
  if (outcome === 'published' && sent !== body) ctx.cameIn?.(body, sent);
  return outcome;
}

/** {@link saveInPlace} for a dashboard. */
export function saveDashboardInPlace(
  name: string,
  body: Record<string, unknown>,
  target: DashboardSaveTarget,
  ctx: RuntimePersistCtx,
): Promise<SaveAndPublishOutcome> {
  return saveInPlace('dashboard', name, body, target, ctx);
}

/**
 * {@link saveAndPublishRuntimeMetadata} into the package `packageId`: the
 * draft, its publish and the discard of a refused publish all name it. Used
 * where an item is created in a known package, such as a dashboard or report
 * made from the design mode's 「Add menu item」 (objectstack#36364), which is
 * saved where the menu is.
 */
export function saveAndPublishInPackage(
  type: RuntimeArtifactType,
  name: string,
  body: Record<string, unknown>,
  packageId: string,
  ctx: RuntimePersistCtx,
): Promise<SaveAndPublishOutcome> {
  return saveAndPublishRuntimeMetadata(type, name, body, {
    ...ctx,
    metadataClient: boundToPackage(ctx.metadataClient, packageId),
  }).catch((err: unknown) => {
    // The package was bound into the client, so the taken-name marker names it here.
    if (isRuntimeCreateTaken(err) && err.packageId === null) throw new RuntimeCreateTaken(type, name, packageId, err.cause);
    throw err;
  });
}

/**
 * `client` with `packageId` named on every write {@link saveAndPublishRuntimeMetadata}
 * makes (`save`, `publish`, `reset`: `?package=` on the draft, the publish and
 * the discard of a refused publish), so the one door serves a package-bound save
 * unchanged. Only those three: they are all the door calls.
 */
function boundToPackage(client: any, packageId: string): any {
  return {
    save: (type: string, name: string, body: unknown, options: Record<string, unknown> = {}) =>
      client.save(type, name, body, { ...options, packageId }),
    publish: (type: string, name: string, options: Record<string, unknown> = {}) =>
      client.publish(type, name, { ...options, packageId }),
    reset: (type: string, name: string, options: Record<string, unknown> = {}) =>
      client.reset(type, name, { ...options, packageId }),
  };
}
