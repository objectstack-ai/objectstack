// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The whole-package actions of the Packages page's development face, in one
 * place, so every surface that offers one runs the same code (objectstack#37139):
 *
 *   - the development face's detail sheet (`PackageDetailSheet` in
 *     `PackagesPage.tsx`), where they were written;
 *   - Studio's 「⋯」 package menu beside the app or package name
 *     (`studio-design/StudioPackageMenu.tsx`).
 *
 * What lives here is each action's REQUEST and its DIALOG or FORM; where the
 * answer is shown (the sheet's message line, Studio's toast) stays with the
 * surface. ⛔ A surface that offers one of these actions imports it from here;
 * it never writes a second copy.
 *
 * objectstack#41133 (ADR-0084, amended 2026-12-13) — Disable, Enable and
 * Delete are here too: their requests, the rule that says which of them a
 * served row offers ({@link packageLifecycleOffers}) and the two
 * confirmations ({@link DisablePackageDialog}, {@link DeletePackageDialog}),
 * moved from the detail sheet so Studio's menu opens the same ones.
 */

import * as React from 'react';
import type { PackageExportManifest, UninstallPackageApiResponse } from '@objectstack/spec/api';
import { Copy } from 'lucide-react';
import { toast } from 'sonner';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Badge,
  Button,
  Input,
  Label,
  RadioGroup,
  RadioGroupItem,
} from '@object-ui/components';
import { useAdapter, useMetadata } from '@object-ui/react';
import { t, tFormat, translateMetadataType, useMetadataLocale, type SupportedLocale } from './i18n.js';
import { consoleApiFetch } from './metadataClientFactory.js';
import {
  holdsAccess,
  readPackageAccessContents,
  readPackageAccessHolderCount,
  type PackageAccessContents,
  type PackageHolderCount,
} from './packageDisableAccess.js';
import { readPackageRemovalContents, type PackageRemovalState } from './packageRemovalContents.js';
import { PackageRemovalSummary } from './PackageRemovalSummary.js';
import { censusNeedsAcknowledgement, PackageAccessCensusSummary, usePackageAccessCensus } from './packageAccessCensus.js';
import { PackageFormDialog } from './PackageFormDialog.js';
import { readEnvelopeFailureText } from '../../utils/apiErrorEnvelope.js';
import { forgetPackageListReads, isSpecPackageId } from '../studio-design/packages-io.js';
import { PackageIdInput } from '../studio-design/PackageIdInput.js';
import type { InstalledPackageRow, PackageManifestRow } from './PackagesPage.js';

/* -------------------------------------------------------------------------- */
/* The package REST surface                                                    */
/* -------------------------------------------------------------------------- */

export const PACKAGES_API = '/api/v1/packages';

/** The console's shared fetch, authenticated: a read met by a starting system waits, a write is sent once. */
function authFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  return consoleApiFetch()(input, init);
}

/**
 * One `/api/v1/packages` request, read the Packages page's way: the answer's
 * `data` (or the bare object), or an `Error` carrying the refusal's sentence,
 * `code` and `details`.
 */
export async function packagesApiJson<T>(path: string, init?: RequestInit): Promise<T> {
  // objectstack#29119 — every write this page sends (publish, revert, discard,
  // delete, move-in, enable/disable, import) may change the package list, so the
  // list reads from before it are forgotten however it ends, the session's
  // held list the app → Studio entries read included.
  const writes = (init?.method ?? 'GET').toUpperCase() !== 'GET';
  const res = await authFetch(path, {
    credentials: 'include',
    headers: { Accept: 'application/json', ...(init?.headers || {}) },
    ...init,
  }).finally(() => {
    if (writes) forgetPackageListReads();
  });
  const text = await res.text();
  const payload = text ? JSON.parse(text) : null;
  if (!res.ok || payload?.success === false) {
    // The ADR-0112 envelope first, by the ONE shared rule — a producer-marked
    // `error.userMessage` outranks the diagnostic `error.message`, and
    // `error.code` rides along behind whichever won. This helper used to read
    // `error.message` and stop, so a marked sentence arrived on the wire (both
    // doors serving these package routes emit the channel) and had nowhere to
    // appear. See {@link readEnvelopeFailureText}.
    //
    // The two rungs BELOW it stay, and stay here rather than moving into the
    // shared reader: they are not the ADR-0112 envelope. A bare-string `error`
    // and a top-level `message` are older runtimes' shapes, live for this page
    // and not for the Studio readers, and folding them in would have handed
    // every other consumer of the rule a tolerant dialect it never asked for.
    const msg =
      readEnvelopeFailureText(payload) ||
      payload?.error ||
      payload?.message ||
      `Request failed (${res.status})`;
    const err = new Error(typeof msg === 'string' ? msg : `Request failed (${res.status})`) as Error & {
      code?: string;
      details?: unknown;
    };
    // ADR-0141 D2 — the envelope's `code` and `details` ride on the error, so a
    // caller that draws a refusal from its facts (`DEPENDENCY_MISSING` at the
    // import door) can; every other caller reads the message as before.
    if (typeof payload?.error?.code === 'string') err.code = payload.error.code;
    if (payload?.error?.details !== undefined) err.details = payload.error.details;
    throw err;
  }
  // Runtime wraps successful payloads in { data, ... } or returns the object directly.
  return (payload?.data ?? payload) as T;
}

/* -------------------------------------------------------------------------- */
/* The actions' requests                                                       */
/* -------------------------------------------------------------------------- */

const packagePath = (id: string, door = '') => `${PACKAGES_API}/${encodeURIComponent(id)}${door}`;

/**
 * Revert: `POST /packages/:id/revert`, the package back to its last published
 * state (the stored members' drafts dropped; a never-published package is
 * refused by the server).
 */
export function revertPackage(id: string): Promise<unknown> {
  return packagesApiJson(packagePath(id, '/revert'), { method: 'POST' });
}

type LeftOut = NonNullable<PackageExportManifest['leftOut']>[number];
type WithheldMap = NonNullable<PackageExportManifest['withheldMaps']>[number];

/**
 * What a package holds and its exported file does not carry, or carries only
 * in part, as the export door names it.
 */
export interface PackageExportGaps {
  leftOut: LeftOut[];
  /** A connector's header and environment-variable maps, dropped whole because they may hold credentials. */
  withheldMaps: WithheldMap[];
}

/** The entries of a served list; none for an answer without it, or for another shape. */
const entriesOf = <T,>(list: readonly T[] | undefined): T[] =>
  Array.isArray(list) ? list.filter((entry) => typeof entry === 'object' && entry !== null) : [];

/**
 * Export: the package as the export door serves it, downloaded as
 * `<id>.package.json` — the file Import takes back.
 *
 * Answers what the file lacks, for the surface to show (objectstack#47741).
 */
export async function exportPackageFile(id: string): Promise<PackageExportGaps> {
  const manifest = await packagesApiJson<Partial<PackageExportManifest> | null>(packagePath(id, '/export'));
  const blob = new Blob([JSON.stringify(manifest, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${id}.package.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  return { leftOut: entriesOf(manifest?.leftOut), withheldMaps: entriesOf(manifest?.withheldMaps) };
}

/**
 * Why something is not in an exported file and what to do about it: the words
 * of `os package export` (`LEFT_OUT_WHY`, `packages/cli`). Keyed by the
 * contract's own list, so a reason added there does not compile here until it
 * has its words.
 */
export const LEFT_OUT_WHY_KEYS: Record<LeftOut['reason'], string> = {
  connection_details: 'engine.packages.leftOut.connectionDetails',
  database_snapshot: 'engine.packages.leftOut.databaseSnapshot',
  customization_package: 'engine.packages.leftOut.customizationPackage',
  no_language: 'engine.packages.leftOut.noLanguage',
  code: 'engine.packages.leftOut.code',
  deployment_settings: 'engine.packages.leftOut.deploymentSettings',
  not_readable: 'engine.packages.leftOut.notReadable',
  not_supported: 'engine.packages.leftOut.notSupported',
  served_in_part: 'engine.packages.leftOut.servedInPart',
};

/** One thing an exported file lacks, in words. */
export interface PackageExportGapLine {
  what: string;
  names: string;
  why: string;
}

/**
 * What an exported file lacks, one line per entry, in the order and the words
 * of `leftOutLines` of `os package export`; empty when the file lacks nothing.
 * A map is named by its connector and its place, never by what it held.
 */
export function packageExportGapLines({ leftOut, withheldMaps }: PackageExportGaps, locale: string): PackageExportGapLine[] {
  return [
    ...leftOut.map((entry) => leftOutLine(entry, locale)),
    ...withheldMaps.map((map) => ({
      what: String(map.path),
      names: `${translateMetadataType(String(map.type), locale)}: ${map.name}`,
      why: t('engine.packages.leftOut.withheldMap', locale),
    })),
  ];
}

/**
 * One `leftOut` entry: a metadata type by its label, a manifest key as it is
 * spelled, and a reason this console does not know (a newer server's) as the
 * server sent it.
 */
function leftOutLine(entry: LeftOut, locale: string): PackageExportGapLine {
  const type = String(entry.type);
  const isKey = entry.reason === 'code' || entry.reason === 'deployment_settings' || type === 'syncable' || /[A-Z]/.test(type);
  const why =
    type === 'syncable' && entry.reason === 'not_supported'
      ? t('engine.packages.leftOut.syncable', locale)
      : Object.prototype.hasOwnProperty.call(LEFT_OUT_WHY_KEYS, entry.reason)
        ? t(LEFT_OUT_WHY_KEYS[entry.reason], locale)
        : tFormat('engine.packages.leftOut.unknownReason', locale, { reason: String(entry.reason) });
  return {
    what: tFormat('engine.packages.leftOut.what', locale, {
      type: isKey ? type : translateMetadataType(type, locale),
      count: entry.count,
    }),
    names: Array.isArray(entry.names) ? entry.names.join(', ') : '',
    why,
  };
}

/**
 * Disable or enable: `PATCH /packages/:id/disable` and `/enable`. The disable
 * door refuses a package that is not `disableable`, and refuses with
 * {@link DISABLE_RESTRICTED_BY_VALIDATION_RULE} while a rule elsewhere reads a
 * field the package adds; the enable door has no writability gate.
 */
export function setPackageEnabled(id: string, enabled: boolean): Promise<unknown> {
  return packagesApiJson(packagePath(id, enabled ? '/enable' : '/disable'), { method: 'PATCH' });
}

/**
 * The code `PATCH /packages/:id/disable` answers, with `409`, while a
 * validation rule of an enabled package reads a field the package adds through
 * `objectExtensions` (registered in the spec's error-code ledger). Its message
 * names every such rule and the remedy; the refusal carries no `details`.
 */
export const DISABLE_RESTRICTED_BY_VALIDATION_RULE = 'PACKAGE_DISABLE_RESTRICTED_BY_VALIDATION_RULE';

/**
 * What *Delete package* removes (ADR-0070 D4, Q3). `structure` removes the
 * package's metadata and keeps the object tables with their records
 * (`?keepData=true`); `all` also drops those tables.
 */
export type PackageDeleteMode = 'structure' | 'all';

/**
 * Delete: `DELETE /packages/:id` — the WHOLE package (ADR-0033): every
 * metadata row, active and draft, and, unless the author keeps the data, each
 * object's physical table. The server refuses a read-only package
 * (`WRITABLE_PACKAGE_REQUIRED`).
 *
 * Answers what the uninstall leaves for the person to know, one sentence each:
 * records of the package's sync jobs that another job still writes, say, or,
 * as a warning, an object's table that could not be dropped (objectstack#48252).
 */
export async function deletePackage(id: string, mode: PackageDeleteMode): Promise<PackageDeleteNotice[]> {
  const answer = await packagesApiJson<Partial<UninstallPackageApiResponse['data']> | null>(
    `${packagePath(id)}${mode === 'structure' ? '?keepData=true' : ''}`,
    { method: 'DELETE' },
  );
  return (answer?.advisories ?? []).map((finding) => ({
    text: finding.userMessage || finding.message,
    warning: finding.severity === 'warning',
  }));
}

/** One sentence of {@link deletePackage}'s answer; a `warning` says the delete left something it was asked to remove. */
export interface PackageDeleteNotice {
  text: string;
  warning: boolean;
}

/**
 * Say that the package is deleted, with what {@link deletePackage} answered
 * under the title. With a warning in it the toast is no success, and it stays
 * until it is closed: it names a table the person has to remove elsewhere.
 */
export function showPackageDeleted(title: string, notices: readonly PackageDeleteNotice[]): void {
  if (notices.length === 0) { toast.success(title); return; }
  const options = { description: notices.map(({ text }) => text).join('\n'), classNames: { description: 'whitespace-pre-line' } };
  if (notices.some(({ warning }) => warning)) toast.warning(title, { ...options, duration: Infinity });
  else toast.success(title, { ...options, duration: 10_000 });
}

/**
 * What a served package row says about its lifecycle: the three verdicts the
 * read doors stamp on it (`writable`, objectstack#14375; `disableable`,
 * objectstack#28318; `uninstallable`, objectstack#40333) and whether it is in
 * service. Every key is optional: a key the row does not carry as a boolean
 * is an answer the server did not give, and offers nothing.
 */
export interface PackageLifecycleFacts {
  writable?: boolean;
  disableable?: boolean;
  /**
   * objectstack#40333 — the uninstall door's verdict, which the duplicate-source
   * and manifest-edit doors answer too. ⛔ Never derived from `writable`: the
   * organization customization package is writable and not uninstallable.
   */
  uninstallable?: boolean;
  enabled?: boolean;
  status?: string;
}

/**
 * One package's lifecycle facts, read from its detail door
 * (`GET /packages/:id`, which stamps the same verdicts the list door does).
 * For a surface that holds no served row of its own: Studio's menu.
 */
export async function readPackageLifecycle(id: string): Promise<PackageLifecycleFacts> {
  const row = await packagesApiJson<Record<string, unknown> | null>(packagePath(id));
  return {
    ...(typeof row?.writable === 'boolean' ? { writable: row.writable } : {}),
    ...(typeof row?.disableable === 'boolean' ? { disableable: row.disableable } : {}),
    ...(typeof row?.uninstallable === 'boolean' ? { uninstallable: row.uninstallable } : {}),
    ...(typeof row?.enabled === 'boolean' ? { enabled: row.enabled } : {}),
    ...(typeof row?.status === 'string' ? { status: row.status } : {}),
  };
}

/** Whether the row is in service, as the Packages list's Status column reads it. */
export function isPackageEnabled(row: Pick<PackageLifecycleFacts, 'enabled' | 'status'>): boolean {
  return row.enabled !== false && row.status !== 'disabled';
}

/** Which lifecycle actions a surface offers on a package: at most one of `disable` and `enable`. */
export interface PackageLifecycleOffers {
  disable: boolean;
  enable: boolean;
  delete: boolean;
}

/**
 * The ONE rule for which of Disable, Enable and Delete a surface offers on a
 * package (objectstack#41133), asked by Setup → Packages' detail sheet and by
 * Studio's menu alike:
 *
 *  - Disable — an enabled package the disable door accepts: the served
 *    `disableable`, never re-derived from `writable`, `manifest.type` or
 *    `scope` (a module of an installed app is `disableable` and not
 *    `writable`);
 *  - Enable — any disabled package: the enable door has no writability gate;
 *  - Delete — a package the server calls `uninstallable` (objectstack#40333),
 *    the uninstall door's own verdict: a writable base authored in this
 *    environment, never the organization customization package, which is
 *    writable and kept by the platform.
 *
 * And none of them to a caller who does not hold `manage_metadata`
 * (`canManage`, `useCanAuthorMetadata`): every package write door requires
 * it, while the two verdicts are facts of the package, the same for every
 * caller, so offering from the verdicts alone drew buttons that answer 403.
 * A row not read yet (`null`) offers nothing.
 */
export function packageLifecycleOffers(
  row: PackageLifecycleFacts | null | undefined,
  canManage: boolean,
): PackageLifecycleOffers {
  if (!row || !canManage) return { disable: false, enable: false, delete: false };
  const enabled = isPackageEnabled(row);
  return {
    disable: enabled && row.disableable === true,
    enable: !enabled,
    delete: row.uninstallable === true,
  };
}

/**
 * objectstack#40333 (ADR-0146 D3 as amended 2026-12-09) — a package the
 * platform keeps fixed: the server lets it be authored into (`writable`) and
 * refuses to disable, uninstall, duplicate or re-describe it (`disableable`
 * and `uninstallable` both false). Today that is the organization
 * customization package 「组织定制」. Read from the three served verdicts,
 * ⛔ never from the package id; a verdict the row does not carry decides
 * nothing, so no mark is drawn.
 */
export function isPlatformFixedPackage(row: PackageLifecycleFacts | null | undefined): boolean {
  return !!row && row.writable === true && row.disableable === false && row.uninstallable === false;
}

/**
 * objectstack#40333 — the 平台固定 mark of a package the platform keeps
 * ({@link isPlatformFixedPackage}: writable, never disabled or uninstalled),
 * beside its name in the list and in the detail sheet. Its title says what
 * the mark means, so the absent lifecycle actions are explained where the
 * package is seen.
 */
export function PlatformFixedBadge({ pkg }: { pkg: PackageLifecycleFacts }) {
  const locale = useMetadataLocale();
  if (!isPlatformFixedPackage(pkg)) return null;
  return (
    <Badge
      variant="outline"
      className="shrink-0 font-normal"
      title={t('engine.packages.platformFixedHint', locale)}
      data-testid="pkg-platform-fixed"
    >
      {t('engine.packages.platformFixed', locale)}
    </Badge>
  );
}

/* -------------------------------------------------------------------------- */
/* The actions' dialogs and forms                                              */
/* -------------------------------------------------------------------------- */

/**
 * EditPackageDialog — thin wrapper over the spec-driven {@link PackageFormDialog}
 * in `edit` mode. The manifest form locks `id` / `type` / `namespace` / scope
 * as immutable and submits only name / description / version / dependencies —
 * all the REST `PATCH /api/v1/packages/:id` persists. Only the row's manifest
 * is read, so a surface holding the listed manifest alone (Studio's menu) opens
 * it the same way the detail sheet does.
 */
export function EditPackageDialog({
  pkg,
  open,
  onOpenChange,
  onSaved,
}: {
  pkg: { manifest: PackageManifestRow } | null;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onSaved: (updated: InstalledPackageRow) => void;
}) {
  return (
    <PackageFormDialog
      mode="edit"
      open={open}
      onOpenChange={onOpenChange}
      manifest={pkg?.manifest ?? null}
      onSaved={(r) => onSaved((r.package as unknown as InstalledPackageRow) ?? (pkg as InstalledPackageRow))}
    />
  );
}
/**
 * ADR-0070 D4 — the Duplicate form (objectui#11784): the new package's name and
 * id, the same id input (`PackageIdInput`) and the same id rule
 * (`isSpecPackageId`, objectui#11855) the create dialog and the duplicate route
 * judge by. It opens on 「Copy of NAME」 and `<id>-copy`; mounting it again
 * starts it again. It asks; `onDuplicate` sends (`duplicatePackage`).
 */
export function DuplicatePackageForm({
  sourceId,
  displayName,
  busy,
  duplicating,
  onDuplicate,
  onCancel,
  locale,
}: {
  sourceId: string;
  displayName: string;
  /** An action is running: the form sends nothing more. */
  busy: boolean;
  /** The running action is this form's duplicate. */
  duplicating: boolean;
  onDuplicate: (targetId: string, targetName: string) => void;
  onCancel: () => void;
  locale: string;
}) {
  const [name, setName] = React.useState(() =>
    tFormat('engine.studio.landing.dupDefaultName', locale, { name: displayName }),
  );
  const [targetId, setTargetId] = React.useState(() => `${sourceId}-copy`);
  const armed = name.trim().length > 0 && isSpecPackageId(targetId.trim());
  const go = () => {
    if (armed && !busy) onDuplicate(targetId.trim(), name.trim());
  };
  return (
    <div className="flex flex-col gap-1.5 rounded-md border p-2.5" data-testid="pkg-detail-dup-form">
      <input
        autoFocus
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') go();
          if (e.key === 'Escape') onCancel();
        }}
        placeholder={t('engine.studio.landing.dupNamePlaceholder', locale)}
        aria-label={t('engine.studio.landing.dupNamePlaceholder', locale)}
        data-testid="pkg-detail-dup-name-input"
        className="h-7 w-full rounded-md border bg-background px-2 text-[11px] outline-none focus:ring-1 focus:ring-primary"
      />
      <PackageIdInput
        value={targetId}
        onChange={setTargetId}
        onEnter={go}
        onEscape={onCancel}
        placeholder={t('engine.studio.landing.dupIdPlaceholder', locale)}
        locale={locale}
        testId="pkg-detail-dup-id-input"
      />
      <div className="flex items-center gap-1.5">
        <Button size="sm" onClick={go} disabled={busy || !armed}>
          <Copy className="me-1.5 h-3.5 w-3.5" />
          {duplicating ? t('engine.packages.detail.duplicating', locale) : t('engine.packages.detail.duplicateGo', locale)}
        </Button>
        <Button size="sm" variant="outline" onClick={onCancel} disabled={busy}>
          {t('engine.cancel', locale)}
        </Button>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Disable and Delete: the two confirmations (objectstack#41133)               */
/* -------------------------------------------------------------------------- */

/**
 * How many pending DRAFT items are bound to `packageId` (ADR-0033), read while
 * a confirmation that states them is open; `null` until the read answers, and
 * when it cannot be read. A confirmation draws its drafts line only on a count
 * above zero, so an unread count is never said as "none".
 */
function usePackageDraftCount(packageId: string | undefined): number | null {
  const [read, setRead] = React.useState<{ packageId: string; count: number } | null>(null);
  React.useEffect(() => {
    if (!packageId) return;
    let cancelled = false;
    packagesApiJson<{ drafts?: unknown[] }>(`/api/v1/meta/_drafts?package=${encodeURIComponent(packageId)}`)
      .then((r) => {
        if (!cancelled) setRead({ packageId, count: Array.isArray(r?.drafts) ? r.drafts.length : 0 });
      })
      .catch(() => {
        if (!cancelled) setRead(null);
      });
    return () => {
      cancelled = true;
    };
  }, [packageId]);
  // Another package's count is never said as this one's.
  return read !== null && read.packageId === packageId ? read.count : null;
}

/* What a disable takes away from people (objectstack#40301) ----------------- */

/**
 * The Disable dialog's state for the access list: still reading, the read
 * failed, or the contents with the holder count (`undefined` while it is
 * read, `{ error }` when it cannot be read; `packageDisableAccess.ts`).
 */
export type PackageDisableAccessState =
  | { status: 'loading' }
  | { status: 'failed' }
  | { status: 'ready'; contents: PackageAccessContents; holders: PackageHolderCount | { error: true } | undefined };

/**
 * Whether another item of the same list has `item`'s label. Only then is the
 * stored name drawn beside the label, to tell the two apart (objectstack#47393).
 */
function sharesLabel(items: readonly { name: string; label: string }[], item: { name: string; label: string }): boolean {
  return items.some((other) => other.name !== item.name && other.label === item.label);
}

/**
 * The Disable dialog's access block: drawn only when the package holds
 * positions or permission sets. While the list is read, or when it cannot be
 * read, one line says so rather than nothing, so "nothing listed" never reads
 * as "nothing lost".
 */
export function PackageDisableAccessSummary({
  state,
  locale,
}: {
  state: PackageDisableAccessState | null;
  locale: SupportedLocale;
}) {
  if (!state) return null;
  if (state.status === 'loading') {
    return (
      <p className="text-xs text-muted-foreground" data-testid="pkg-detail-disable-access-loading">
        {t('engine.packages.detail.disableAccessLoading', locale)}
      </p>
    );
  }
  if (state.status === 'failed') {
    return (
      <p className="text-xs text-muted-foreground" data-testid="pkg-detail-disable-access-failed">
        {t('engine.packages.detail.disableAccessFailed', locale)}
      </p>
    );
  }
  const { positions, permissionSets } = state.contents;
  if (positions.length === 0 && permissionSets.length === 0) return null;
  const holders = state.holders;
  return (
    <div className="grid gap-2 text-sm" data-testid="pkg-detail-disable-access">
      <p
        role="alert"
        className="rounded-md border border-destructive/50 bg-destructive/10 p-2 text-xs text-destructive"
        data-testid="pkg-detail-disable-access-headline"
      >
        {tFormat('engine.packages.detail.disableAccessHeadline', locale, {
          positions: positions.length,
          permissionSets: permissionSets.length,
        })}
        {/* Chinese sentences join with no space after the full stop. */}
        {locale === 'en-US' ? ' ' : ''}
        <span data-testid="pkg-detail-disable-access-holders">
          {holders === undefined
            ? t('engine.packages.detail.disableAccessHoldersCounting', locale)
            : 'error' in holders
              ? t('engine.packages.detail.disableAccessHoldersUnknown', locale)
              : holders.everyone
                ? t('engine.packages.detail.disableAccessHoldersEveryone', locale)
                : holders.truncated
                  ? tFormat('engine.packages.detail.disableAccessHoldersAtLeast', locale, { count: holders.count })
                  : holders.count === 1
                    ? tFormat('engine.packages.detail.disableAccessHoldersOne', locale, { count: holders.count })
                    : tFormat('engine.packages.detail.disableAccessHoldersOther', locale, { count: holders.count })}
        </span>
      </p>
      <ul className="grid max-h-40 gap-1 overflow-y-auto rounded-md border p-2 text-xs">
        {positions.map((p) => (
          <li key={`position:${p.name}`} className="flex items-baseline justify-between gap-3" data-testid={`pkg-detail-disable-position-${p.name}`}>
            <span className="min-w-0 break-words">
              {p.label}
              {sharesLabel(positions, p) && <span className="ms-1 font-mono text-muted-foreground [unicode-bidi:isolate]">{p.name}</span>}
            </span>
            <span className="shrink-0 text-muted-foreground">{translateMetadataType('position', locale)}</span>
          </li>
        ))}
        {permissionSets.map((s) => (
          <li key={`permission:${s.name}`} className="flex items-baseline justify-between gap-3" data-testid={`pkg-detail-disable-permission-${s.name}`}>
            <span className="min-w-0 break-words">
              {s.label}
              {sharesLabel(permissionSets, s) && <span className="ms-1 font-mono text-muted-foreground [unicode-bidi:isolate]">{s.name}</span>}
            </span>
            <span className="shrink-0 text-muted-foreground">{translateMetadataType('permission', locale)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The Disable confirmation's body, mounted each time the dialog opens, so the
 * positions and permission sets that go out of service, and how many people
 * hold them, are read again each time (objectstack#40301).
 */
function DisablePackageDialogBody({
  packageId,
  displayName,
  statesDrafts,
  onConfirm,
}: {
  packageId: string;
  displayName: string;
  statesDrafts: boolean;
  onConfirm: () => void;
}) {
  const locale = useMetadataLocale();
  // The holder count reads the data list and the position and permission
  // registries; both are read through a ref, kept current from an effect, so
  // the read keys on the package id alone (ui/AGENTS.md #10).
  const adapter = useAdapter();
  const adapterRef = React.useRef(adapter);
  const metadataStore = useMetadata();
  const metadataStoreRef = React.useRef(metadataStore);
  React.useEffect(() => {
    adapterRef.current = adapter;
    metadataStoreRef.current = metadataStore;
  });
  const [access, setAccess] = React.useState<PackageDisableAccessState>({ status: 'loading' });
  React.useEffect(() => {
    let cancelled = false;
    setAccess({ status: 'loading' });
    packagesApiJson<unknown>(packagePath(packageId, '/export'))
      .then((manifest) => {
        if (cancelled) return;
        const contents = readPackageAccessContents(manifest);
        setAccess({ status: 'ready', contents, holders: undefined });
        if (!holdsAccess(contents)) return;
        readPackageAccessHolderCount(adapterRef.current, metadataStoreRef.current, packageId, contents)
          .catch(() => ({ error: true as const }))
          .then((holders) => {
            if (cancelled) return;
            setAccess((prev) => (prev.status === 'ready' ? { ...prev, holders } : prev));
          });
      })
      .catch(() => {
        if (!cancelled) setAccess({ status: 'failed' });
      });
    return () => {
      cancelled = true;
    };
  }, [packageId]);
  const draftCount = usePackageDraftCount(statesDrafts ? packageId : undefined);
  // objectstack#41806 — the access adjustments that stop applying; a listed
  // tightening arms the confirm only once acknowledged (ADR-0168 R8).
  const census = usePackageAccessCensus(packageId, metadataStore);
  const [acknowledged, setAcknowledged] = React.useState(false);
  const armed = !censusNeedsAcknowledgement(census) || acknowledged;

  return (
    <>
      <AlertDialogHeader>
        <AlertDialogTitle>{tFormat('engine.packages.detail.disableTitle', locale, { name: displayName })}</AlertDialogTitle>
        <AlertDialogDescription>{t('engine.packages.detail.disableDescription', locale)}</AlertDialogDescription>
        {/* objectstack#31003 — the served `disableable` says what the
            package allows, not whether a rule elsewhere still reads its
            fields; the door answers that only when asked, so the dialog
            says the disable can still be refused. */}
        <p className="text-sm text-muted-foreground" data-testid="pkg-detail-disable-may-refuse">
          {t('engine.packages.detail.disableMayBeRefused', locale)}
        </p>
        {draftCount !== null && draftCount > 0 && (
          <p className="text-sm text-muted-foreground" data-testid="pkg-detail-disable-drafts">
            {draftCount === 1
              ? tFormat('engine.packages.detail.disableDraftsOne', locale, { count: draftCount })
              : tFormat('engine.packages.detail.disableDraftsOther', locale, { count: draftCount })}
          </p>
        )}
      </AlertDialogHeader>
      <PackageDisableAccessSummary state={access} locale={locale} />
      <PackageAccessCensusSummary
        state={census}
        mode="disable"
        locale={locale}
        acknowledged={acknowledged}
        onAcknowledgedChange={setAcknowledged}
      />
      <AlertDialogFooter>
        <AlertDialogCancel data-testid="pkg-detail-disable-cancel">{t('engine.cancel', locale)}</AlertDialogCancel>
        <AlertDialogAction
          data-testid="pkg-detail-disable-confirm"
          disabled={!armed}
          onClick={(e) => {
            if (!armed) {
              e.preventDefault();
              return;
            }
            onConfirm();
          }}
        >
          {t('engine.packages.detail.disable', locale)}
        </AlertDialogAction>
      </AlertDialogFooter>
    </>
  );
}

/**
 * The Disable confirmation (objectstack#27521, objectstack#40301). Disable
 * takes a package's metadata out of service for every user, so it is
 * confirmed first, in-app (objectui#11784): the dialog lists the positions
 * and permission sets that lose their grants and how many people hold them,
 * "unknown" where the count cannot be read, never `0`. It asks; `onConfirm`
 * sends ({@link setPackageEnabled}) and the surface shows the answer.
 *
 * `statesDrafts` — Studio's menu sets it (ADR-0084, amended 2026-12-13): the
 * confirmation then also says how many unpublished drafts the package has.
 * Setup → Packages does not, and its confirmation is as it was.
 */
export function DisablePackageDialog({
  packageId,
  displayName,
  open,
  onOpenChange,
  onConfirm,
  statesDrafts = false,
}: {
  /** The package the confirmation asks about. */
  packageId: string;
  /** The name its title shows. */
  displayName: string;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  /** The author confirmed: the dialog has closed, and the surface sends the disable. */
  onConfirm: () => void;
  /** Say the package's unpublished drafts in the confirmation. */
  statesDrafts?: boolean;
}) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent data-testid="pkg-detail-disable-dialog">
        <DisablePackageDialogBody
          packageId={packageId}
          displayName={displayName}
          statesDrafts={statesDrafts}
          onConfirm={() => {
            onOpenChange(false);
            onConfirm();
          }}
        />
      </AlertDialogContent>
    </AlertDialog>
  );
}

/**
 * The Delete confirmation's body, mounted each time the dialog opens: it
 * starts with no mode chosen and no name typed, and reads what the delete
 * removes again (objectstack#31025) — the export door's items, each object
 * with the rows the data list counts, and the package's pending drafts.
 */
function DeletePackageDialogBody({
  packageId,
  displayName,
  deleting,
  onDelete,
}: {
  packageId: string;
  displayName: string;
  deleting: boolean;
  onDelete: (mode: PackageDeleteMode) => void;
}) {
  const locale = useMetadataLocale();
  // `''` = not chosen yet: the dialog has no default, so the author always picks one.
  const [mode, setMode] = React.useState<PackageDeleteMode | ''>('');
  const [typed, setTyped] = React.useState('');
  const [removal, setRemoval] = React.useState<PackageRemovalState>({ status: 'loading' });
  // The count reads key on the package id alone (ui/AGENTS.md #10): the
  // adapter is read through a ref, kept current from an effect.
  const adapter = useAdapter();
  const adapterRef = React.useRef(adapter);
  React.useEffect(() => {
    adapterRef.current = adapter;
  });
  // objectstack#44017 — the census names are said from the served lists.
  const metadataStore = useMetadata();
  const fieldId = React.useId();
  const draftCount = usePackageDraftCount(packageId);
  // objectstack#41806 — the access adjustments the delete removes, and the
  // places outside the app that name its permission sets (S30).
  const census = usePackageAccessCensus(packageId, metadataStore);
  const [acknowledged, setAcknowledged] = React.useState(false);

  React.useEffect(() => {
    let cancelled = false;
    setRemoval({ status: 'loading' });
    packagesApiJson<unknown>(packagePath(packageId, '/export'))
      .then((manifest) => {
        if (cancelled) return;
        const contents = readPackageRemovalContents(manifest);
        setRemoval({ status: 'ready', contents, counts: {} });
        const source = adapterRef.current;
        for (const { name } of contents.objects) {
          const counted: Promise<number | null> =
            source && typeof source.find === 'function'
              ? source
                  .find(name, { $top: 0 })
                  .then((r) => (typeof r?.total === 'number' ? r.total : null))
                  .catch(() => null)
              : Promise.resolve(null);
          void counted.then((count) => {
            if (cancelled) return;
            setRemoval((prev) =>
              prev.status === 'ready' ? { ...prev, counts: { ...prev.counts, [name]: count } } : prev,
            );
          });
        }
      })
      .catch(() => {
        if (!cancelled) setRemoval({ status: 'failed' });
      });
    return () => {
      cancelled = true;
    };
  }, [packageId]);

  // Armed only once a mode is chosen, the typed name is the one the title shows,
  // and any listed tightening is acknowledged (objectstack#41806).
  const armed =
    mode !== '' && typed.trim() === displayName.trim() && (!censusNeedsAcknowledgement(census) || acknowledged);

  return (
    <>
      <AlertDialogHeader>
        <AlertDialogTitle>{tFormat('engine.packages.detail.deleteTitle', locale, { name: displayName })}</AlertDialogTitle>
        <AlertDialogDescription>{t('engine.packages.detail.deleteDescription', locale)}</AlertDialogDescription>
      </AlertDialogHeader>
      <RadioGroup
        value={mode}
        onValueChange={(v) => setMode(v === 'structure' || v === 'all' ? v : '')}
        aria-label={t('engine.packages.detail.deletePackage', locale)}
        className="gap-3"
      >
        <div className="flex items-start gap-2">
          <RadioGroupItem
            value="structure"
            id={`${fieldId}-delete-structure`}
            data-testid="pkg-detail-delete-mode-structure"
            className="mt-0.5"
          />
          <Label htmlFor={`${fieldId}-delete-structure`} className="grid gap-0.5 font-normal">
            <span className="font-medium">{t('engine.packages.detail.deleteModeStructure', locale)}</span>
            <span className="text-xs text-muted-foreground">
              {t('engine.packages.detail.deleteModeStructureHint', locale)}
            </span>
          </Label>
        </div>
        <div className="flex items-start gap-2">
          <RadioGroupItem
            value="all"
            id={`${fieldId}-delete-all`}
            data-testid="pkg-detail-delete-mode-all"
            className="mt-0.5"
          />
          <Label htmlFor={`${fieldId}-delete-all`} className="grid gap-0.5 font-normal">
            <span className="font-medium">{t('engine.packages.detail.deleteModeAll', locale)}</span>
            <span className="text-xs text-muted-foreground">
              {t('engine.packages.detail.deleteModeAllHint', locale)}
            </span>
          </Label>
        </div>
      </RadioGroup>
      <PackageRemovalSummary
        state={removal}
        draftCount={draftCount ?? 0}
        dropsTables={mode === 'all'}
        locale={locale}
      />
      <PackageAccessCensusSummary
        state={census}
        mode="delete"
        locale={locale}
        acknowledged={acknowledged}
        onAcknowledgedChange={setAcknowledged}
      />
      <div className="grid gap-1.5">
        <Label htmlFor={`${fieldId}-delete-name`} className="text-sm font-medium">
          {tFormat('engine.packages.detail.deleteTypeName', locale, { name: displayName })}
        </Label>
        <Input
          id={`${fieldId}-delete-name`}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          placeholder={displayName}
          autoComplete="off"
          data-testid="pkg-detail-delete-name-input"
        />
      </div>
      <AlertDialogFooter>
        <AlertDialogCancel disabled={deleting} data-testid="pkg-detail-delete-cancel">
          {t('engine.cancel', locale)}
        </AlertDialogCancel>
        <AlertDialogAction
          className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
          disabled={!armed || deleting}
          data-testid="pkg-detail-delete-confirm"
          onClick={(e) => {
            // Stay open while the DELETE runs; the surface closes it.
            e.preventDefault();
            if (armed) onDelete(mode);
          }}
        >
          {deleting ? t('engine.packages.detail.deleting', locale) : t('engine.packages.detail.deletePackage', locale)}
        </AlertDialogAction>
      </AlertDialogFooter>
    </>
  );
}

/**
 * The Delete confirmation (ADR-0033; objectui#11784; objectstack#31025): ONE
 * in-app dialog. The author picks *structure only* or *structure and data*
 * explicitly (no default), reads what the package holds — each object with
 * its record count, every other item by type, the drafts that go too — types
 * the package's name, and only then is the delete armed. Its Cancel deletes
 * nothing. It asks; `onDelete` sends ({@link deletePackage}) with the chosen
 * mode, and the surface closes the dialog and shows the answer. While
 * `deleting`, the dialog stays open and cannot be dismissed.
 */
export function DeletePackageDialog({
  packageId,
  displayName,
  open,
  onOpenChange,
  deleting,
  onDelete,
}: {
  /** The package the confirmation asks about. */
  packageId: string;
  /** The name its title shows, and the one the author types to arm the delete. */
  displayName: string;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  /** The surface's DELETE is in flight. */
  deleting: boolean;
  /** The author chose a mode and typed the name: the surface sends the delete. */
  onDelete: (mode: PackageDeleteMode) => void;
}) {
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        // Not dismissable while the DELETE is in flight.
        if (deleting) return;
        onOpenChange(next);
      }}
    >
      <AlertDialogContent data-testid="pkg-detail-delete-dialog">
        <DeletePackageDialogBody packageId={packageId} displayName={displayName} deleting={deleting} onDelete={onDelete} />
      </AlertDialogContent>
    </AlertDialog>
  );
}
