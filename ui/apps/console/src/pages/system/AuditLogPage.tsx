/**
 * Audit Log Page (system route)
 *
 * Read-only browser for `sys_audit_log` records, served at the standalone
 * route `/system/audit-log` and registered as the `audit:log` component ref
 * that framework navigation can name (`registerSystemComponents.tsx`,
 * objectui#10520). Talks to the framework REST endpoint
 * `/api/v1/data/sys_audit_log` with standard ObjectQL filter params.
 *
 * Field shape mirrors `sys_audit_log` as objectstack declares it
 * (packages/plugins/plugin-audit/src/objects/sys-audit-log.object.ts,
 * snake_case columns).
 *
 * Scope (MVP):
 *  - Filter by action (the declared options of `sys_audit_log.action`,
 *    objectui#13175; see `actionFilterOptionsOf` in `auditLogActions.ts`) /
 *    object (picked from the served objects, objectui#13165; see
 *    `objectFilterOptionsOf` below) / actor (a `sys_user` lookup) / date range
 *  - Presets: the list views `sys_audit_log` SERVES (Writes, Auth, …), read
 *    from the console's object metadata, never copied here (objectui#12667).
 *    See `auditPresetsOf` below
 *  - "Open as list": the `sys_audit_log` object list, on the active preset's
 *    own view when one is chosen (objectui#12667)
 *  - The actor is named, not shown as a raw id (objectui#11701): see
 *    `actorOf` below. The drawer names the actor, the tenant and the record,
 *    each with its id to copy (`auditLogIdentity.tsx`, objectstack#47393)
 *  - The object is named by its served label in the Object column and the
 *    drawer: see `objectLabelOf` below
 *  - Paginated table (50/page); on a phone each row stacks (objectstack#45076)
 *  - Row click opens a side drawer with full event details + the changed
 *    fields, before → after, with the stored JSON behind a disclosure
 *    (`AuditRowChanges`, `auditLogChanges.tsx`); a record write whose
 *    values were not served says so instead, on its table row and in the
 *    drawer (`auditRowDetailsWithheld`, `@object-ui/core`), without naming why
 *  - The caller's address is drawn under the actor of a row that carries one,
 *    and in the drawer of a kind that records one (objectstack#44759). It has
 *    no column of its own: no data change records an address, so one would be
 *    a column of blanks
 *  - The drawer opens the row's own record page (`entryPageHref` below),
 *    which lists the other ledger rows about the same `record_id`
 *
 * Out of scope (future):
 *  - Cross-tenant filter (single-tenant view assumed)
 *  - CSV export / saved filter
 *  - Field-level redaction of old/new value payloads (handled server-side
 *    once FLS lands)
 */

import { Suspense, useCallback, useEffect, useId, useMemo, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { auditRowDetailsWithheld, formatDateTimeStamp, mergeFilterNodes, toFilterNodeSafely } from '@object-ui/core';
import { useDisplayLocale, useObjectTranslation } from '@object-ui/i18n';
import {
  Button,
  Card,
  CardContent,
  Label,
  Badge,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  Skeleton,
  Empty,
  EmptyTitle,
  EmptyDescription,
  Alert,
  AlertDescription,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Separator,
  Combobox,
  Switch,
  type ComboboxOption,
} from '@object-ui/components';
import { LookupField, getLazyFieldWidget, objectRefOptionLabel } from '@object-ui/fields';
import { RecordPointerCell, type RecordPointerSource } from '@object-ui/plugin-grid';
import { ConsolePageHeader, readEnvelopeFailureText, useAdapter, useMetadata } from '@object-ui/app-shell';
import { createAuthenticatedFetch } from '@object-ui/auth';
import { Search, X, AlertCircle, ScrollText, ExternalLink, Info } from 'lucide-react';
import { actionBadgeVariant, actionFilterOptionsOf, actionLabelOf } from './auditLogActions';
import { AuditIdentity } from './auditLogIdentity';
import { AuditAddressDetail, AuditAddressLine, AuditRowChanges, StoredJson } from './auditLogChanges';
import { useAuditSubjectWords } from './useAuditSubjectWords';

/**
 * objectstack#40300 — the ledger's own default view, `recent` (plugin-audit
 * declares it first: the view Setup's object list opens with). Its filter keeps
 * every act and leaves out the rows an act writes beside it: the settings
 * stores' mirror of a `config_change`, the settings and secrets trails, the
 * metadata storage and history rows of a metadata save, the sign-in stamp. The
 * browser opens with that filter applied, so one action reads as its own row;
 * "Show internal trail" drops it and lists every row. The one view named here,
 * by the key plugin-audit pins as the first declared view.
 */
const ACTS_VIEW_KEY = 'recent';

const SERVER_URL = (import.meta.env.VITE_SERVER_URL || '').replace(/\/$/, '');
const API_BASE = `${SERVER_URL}/api/v1`;

/**
 * The console's authenticated fetch: the stored bearer token beside the session
 * cookie, as every other console data read sends it; a `401` reaches the
 * console's session-ended check.
 */
function authFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  return createAuthenticatedFetch()(input, init);
}

interface AuditRow {
  id: string;
  created_at?: string;
  action?: string;
  /**
   * `sys_audit_log.user_id` is a lookup to `sys_user`. The list fetch asks for
   * `$expand=user_id`, so a resolved actor arrives as the user's record and an
   * unresolved one (the user is gone, or the viewer may not read them) as the
   * bare id. `null` means no user made the change.
   */
  user_id?: string | Record<string, unknown> | null;
  /** The principal that acted: a user id, `svc:NAME` for a service, or null for the system. */
  actor?: string | null;
  object_name?: string | null;
  record_id?: string | null;
  /** The file a `download` row is about; the row's record is the one that holds it. */
  file_name?: string | null;
  ip_address?: string | null;
  user_agent?: string | null;
  old_value?: string | null;
  new_value?: string | null;
  tenant_id?: string | null;
  metadata?: string | null;
  [extra: string]: unknown;
}

const PAGE_SIZE = 50;

/**
 * The platform date picker a record form's `date` field draws (objectui#12642):
 * a text box in the display locale's format with a calendar popover, through
 * the shared lazy widget registry, so it stays in its own chunk. It writes
 * `YYYY-MM-DD` and `''` on clear, the values the From / To filters send.
 * Resolved once at module scope, not in render (`react-hooks/static-components`).
 */
const DateFilterWidget = getLazyFieldWidget('date');

/** The object this page browses. */
const AUDIT_OBJECT = 'sys_audit_log';

/** The served `sys_audit_log` document among the console's served objects, if any. */
function auditObjectOf(objects: readonly unknown[]): unknown {
  return objects.find((o) => (o as { name?: unknown } | null)?.name === AUDIT_OBJECT);
}

/** The served label of the ledger's `file_name` field, in the viewer's language. */
function fileLabelOf(auditObject: unknown): string {
  const label = (auditObject as { fields?: { file_name?: { label?: unknown } } } | undefined)?.fields?.file_name?.label;
  return typeof label === 'string' && label ? label : 'file_name';
}

/**
 * One served list view of `sys_audit_log`, as this browser offers it
 * (objectui#12667).
 *
 * `applies: true` carries the view's own `filter`, lowered to the query AST by
 * `@object-ui/core`'s `toFilterNodeSafely` — the same lowering the object
 * list's grid runs on the same view, so a preset and its list ask the server
 * one question. `node` is `undefined` for a view that declares no filter (the
 * unfiltered `Recent` / `All`).
 *
 * `applies: false` is a view this browser cannot express. It is offered
 * disabled with its reason and a link to the view in the list, ⛔ never
 * dropped and never approximated: a preset that silently widened its filter
 * would show an auditor rows the view's name says are not there.
 *
 * Only the view's filter is taken. Columns, sort and page size stay the
 * browser's own.
 */
/** A lowered filter, as `@object-ui/core`'s filter lowering hands it back. */
type WhereNode = Exclude<ReturnType<typeof mergeFilterNodes>, undefined>;

/**
 * Why a preset is offered disabled. The page words it in the viewer's
 * language (objectui#13460); `message` is the lowering's own refusal.
 */
type PresetRefusal =
  | { kind: 'other-source' }
  | { kind: 'filter'; message: string };

type AuditPreset =
  | { key: string; label: string; applies: true; node: WhereNode | undefined }
  | { key: string; label: string; applies: false; reason: PresetRefusal };

/**
 * The presets for `sys_audit_log`'s object document as the console's metadata
 * serves it: one per `listViews` entry, in served order, keyed by the entry's
 * key — the same id the object list's view switcher and its
 * `…/view/:viewId` route use.
 *
 * Nothing here names a view: whatever the platform declares on the object is
 * what the browser offers. `listViews` is the only spelling read (#5362;
 * `@objectstack/spec` declares only camelCase).
 */
function auditPresetsOf(objectDef: unknown): AuditPreset[] {
  const listViews = (objectDef as { listViews?: unknown } | null | undefined)?.listViews;
  if (!listViews || typeof listViews !== 'object') return [];
  const presets: AuditPreset[] = [];
  for (const [key, raw] of Object.entries(listViews as Record<string, unknown>)) {
    if (!raw || typeof raw !== 'object') continue;
    const view = raw as { label?: unknown; filter?: unknown; data?: unknown };
    const label = typeof view.label === 'string' && view.label.trim() ? view.label : key;
    // A view bound to another source answers a different question than this
    // page's fetch of `sys_audit_log`.
    const data = view.data as { provider?: unknown; object?: unknown } | undefined;
    if (data && typeof data === 'object' && (data.provider !== 'object' || data.object !== AUDIT_OBJECT)) {
      presets.push({ key, label, applies: false, reason: { kind: 'other-source' } });
      continue;
    }
    const lowered = toFilterNodeSafely(view.filter);
    if (!lowered.ok) {
      presets.push({ key, label, applies: false, reason: { kind: 'filter', message: lowered.refusal.message } });
      continue;
    }
    presets.push({ key, label, applies: true, node: lowered.node });
  }
  return presets;
}

/**
 * The Object filter's choices (objectui#13165): one per object the console's
 * metadata serves, valued by its API name and labelled `Label (name)`, the
 * spelling the `object-ref` picker gives an object (`objectRefOptionLabel`),
 * sorted by that label in the display locale.
 *
 * The filter commits the chosen value, the API name, which is what
 * `sys_audit_log.object_name` stores and what the list fetch matches exactly.
 * It used to be a free-text box matched the same way under the placeholder
 * "e.g. account": in an app whose objects carry a prefix that example matched
 * no row (`crm_account` held them), and finding any object meant knowing its
 * API name. Picking it, as the actor filter picks a user (objectui#11701),
 * leaves nothing to guess.
 *
 * Nothing here names an object. The list is the served registry, the same
 * `useMetadata().objects` read the presets come from.
 */
function objectFilterOptionsOf(objects: readonly unknown[], locale: string): ComboboxOption[] {
  const options: ComboboxOption[] = [];
  for (const raw of objects) {
    const object = servedObjectOf(raw);
    if (!object) continue;
    options.push({ value: object.name, label: objectRefOptionLabel(object.name, object.label) });
  }
  return options.sort((a, b) => a.label.localeCompare(b.label, locale));
}

/**
 * The object a row names, as the Object column and the drawer's title show it:
 * the served label of the object whose API name
 * is `name`, read from the same `useMetadata().objects` as the Object filter's
 * choices (`objectFilterOptionsOf`), so a cell and the filter name an object
 * from one source. These sites show the label alone; the filter keeps its
 * `Label (name)` spelling, where the API name tells similar labels apart.
 *
 * An object the metadata does not serve, or serves without a label, shows its
 * stored `object_name`, so a row is never left unnamed. A missing or empty
 * name answers `undefined` and the page shows its own fallback.
 */
function objectLabelOf(objects: readonly unknown[], name: string | null | undefined): string | undefined {
  if (!name) return undefined;
  for (const raw of objects) {
    const object = servedObjectOf(raw);
    if (object?.name === name) return object.label ?? name;
  }
  return name;
}

/**
 * One entry of the served objects read as its API name and its trimmed label
 * (`undefined` when blank), or `undefined` for an entry that names no object.
 * The one reading behind `objectFilterOptionsOf` and `objectLabelOf`.
 */
function servedObjectOf(raw: unknown): { name: string; label?: string } | undefined {
  const object = raw as { name?: unknown; label?: unknown } | null | undefined;
  if (!object || typeof object.name !== 'string' || !object.name) return undefined;
  const label = typeof object.label === 'string' && object.label.trim() ? object.label.trim() : undefined;
  return { name: object.name, label };
}

/**
 * `locale` is REQUIRED: the log's timestamp column used to format with no
 * tag, i.e. in the MACHINE's locale (objectui#9909). The page passes
 * `useDisplayLocale()`. The face is the shared timestamp face, so one locale
 * reads one clock: the grid's 12-hour convention, to the second, in the
 * declared display zone (objectstack#32158).
 */
function formatDate(s: string | null | undefined, locale: string): string {
  if (!s) return '—';
  return formatDateTimeStamp(s, { locale });
}

/**
 * The router path of one audit row's own record page: the console's standard
 * record route for `sys_audit_log` under the list's app segment, where
 * `RecordDetailView` mounts the page the platform serves for the ledger
 * (`sys_audit_log_detail`, `plugin-audit`). That page lists every ledger row
 * with the same `record_id`, so a `config_change` row, which carries only a
 * digest, leads to the CRUD mirror's rows that hold the value.
 */
function entryPageHref(listBase: string, rowId: string): string {
  return `${listBase}/record/${encodeURIComponent(rowId)}`;
}

function truncate(s: string | null | undefined, n = 24): string {
  if (!s) return '—';
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

/** Who acted on one audit row, as the column and the drawer show it. */
type ActorFace =
  | {
      kind: 'user';
      /** The user's display name, when the expanded record carries one. */
      name: string | null;
      /** The user id, resolved or not. The drawer copies it; the column shows it only without a name. */
      id: string | null;
    }
  | {
      kind: 'system';
      /** The recorded principal (`svc:NAME`), if any. */
      principal: string | null;
    };

/**
 * The actor of an audit row (objectui#11701).
 *
 * The fetch expands `user_id`, and the engine replaces the id in place with
 * the `sys_user` record. It keeps the bare id when that record cannot be read
 * (the user is gone, or the viewer may not see them). Such a row shows the id,
 * never a blank. `name` is `sys_user`'s declared name field. A record whose
 * `name` the viewer may not read is shown by its id.
 *
 * A `null` `user_id` is a change no user made. The writer records the system
 * as `null` and a service as `svc:NAME` on `actor`. Both read "System", and
 * the principal stays on hover and in the drawer.
 */
function actorOf(row: AuditRow): ActorFace {
  const ref = row.user_id;
  if (ref && typeof ref === 'object') {
    const id = typeof ref.id === 'string' && ref.id ? ref.id : null;
    const name = typeof ref.name === 'string' && ref.name.trim() ? ref.name.trim() : null;
    return { kind: 'user', name, id };
  }
  if (typeof ref === 'string' && ref) return { kind: 'user', name: null, id: ref };
  const principal = typeof row.actor === 'string' && row.actor.trim() ? row.actor.trim() : null;
  return { kind: 'system', principal };
}

/** The actor column's face: the name, else the id (whole on hover), else "System". */
function ActorCell({ face }: { face: ActorFace }) {
  const { t } = useObjectTranslation();
  if (face.kind === 'system') {
    return (
      <span className="text-muted-foreground" title={face.principal ?? undefined}>
        {t('console.system.auditLog.system', { defaultValue: 'System' })}
      </span>
    );
  }
  if (face.name) return <span>{face.name}</span>;
  return <span className="font-mono text-xs" title={face.id ?? undefined}>{truncate(face.id, 18)}</span>;
}

/**
 * The drawer's actor: a user by name with the id to copy, or "System" with its
 * principal (`svc:NAME`, a service's own name, not an id).
 */
function ActorDetail({ caption, face, dataSource }: { caption: string; face: ActorFace; dataSource: RecordPointerSource | null | undefined }) {
  const { t } = useObjectTranslation();
  if (face.kind === 'user') {
    return <AuditIdentity caption={caption} objectName="sys_user" recordId={face.id} name={face.name ?? undefined} dataSource={dataSource} />;
  }
  return (
    <div>
      <div className="text-xs text-muted-foreground">{caption}</div>
      <div>{t('console.system.auditLog.system', { defaultValue: 'System' })}</div>
      {face.principal && <div className="font-mono text-xs break-all">{face.principal}</div>}
    </div>
  );
}

export function AuditLogPage() {
  const { t } = useObjectTranslation();
  const displayLocale = useDisplayLocale();
  // The actor filter's user lookup queries `sys_user` through the console's adapter.
  const adapter = useAdapter();
  const { appName } = useParams<{ appName?: string }>();
  // The served `sys_audit_log` document, read through the console's metadata
  // cache — the same read the object list's view switcher draws from.
  const { objects, getTypeStatus } = useMetadata();
  const presets = useMemo(() => auditPresetsOf(auditObjectOf(objects)), [objects]);
  // The Action filter offers what the same document declares for
  // `sys_audit_log.action` (objectui#13175), never a list kept here. The
  // Action column and the detail drawer label a row's action from the same
  // choices (`actionLabelOf`), so the badge reads as the filter does.
  const actionOptions = useMemo(() => actionFilterOptionsOf(auditObjectOf(objects)), [objects]);
  // The Object filter picks from the same served objects (objectui#13165).
  const objectOptions = useMemo(() => objectFilterOptionsOf(objects, displayLocale), [objects, displayLocale]);
  const objectsLoading = getTypeStatus?.('object') === 'loading';
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [loading, setLoading] = useState(false);
  /** The load's failure: its own message, or '' when it carried none (the page words that one). */
  const [error, setError] = useState<string | null>(null);

  // Filters. Each filter control is named by its visible label: the label's
  // `htmlFor` names the control's own `id` (objectui#13224).
  const [actionFilter, setActionFilter] = useState<string>('all');
  const actionFilterId = useId();
  /** The chosen object's API name, or '' for any object. */
  const [objectFilter, setObjectFilter] = useState<string>('');
  const objectFilterId = useId();
  /** The chosen user's id, or '' for any actor. */
  const [actorFilter, setActorFilter] = useState<string>('');
  const actorFilterId = useId();
  const [fromDate, setFromDate] = useState<string>('');  // YYYY-MM-DD
  const fromDateId = useId();
  const [toDate, setToDate] = useState<string>('');
  const toDateId = useId();
  /** The presets row is named by its visible caption. */
  const presetsCaptionId = useId();
  /** The chosen preset's view key, or null for none. */
  const [presetKey, setPresetKey] = useState<string | null>(null);
  const activePreset = presets.find((p) => p.key === presetKey && p.applies);
  // The effect below keys on the preset's filter as a STRING, never on the
  // memoised preset object (AGENTS.md #10).
  const presetWhere = JSON.stringify(activePreset && activePreset.applies ? activePreset.node ?? null : null);
  /** Whether the rows an action writes beside its own row are listed too (objectstack#40300). */
  const [showTrail, setShowTrail] = useState(false);
  const showTrailId = useId();
  const actsPreset = presets.find((p) => p.key === ACTS_VIEW_KEY && p.applies);
  // Keyed as a string, like the preset's filter (AGENTS.md #10).
  const actsWhere = JSON.stringify(
    !showTrail && actsPreset && actsPreset.applies ? actsPreset.node ?? null : null,
  );

  // Pagination
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);

  // Selection
  const [selected, setSelected] = useState<AuditRow | null>(null);
  // A record write served without its values: the drawer says so in place of
  // the Change payload. The sentence names no cause: the object may be gone,
  // or the reader's field answer may have failed, and the row cannot tell.
  const selectedDetailsWithheld = selected ? auditRowDetailsWithheld(selected) : false;

  // objectstack#40300 — the Record column's words for settings, grants and
  // members (`auditRecordWords.ts`); every other row keeps the pointer cell.
  const objectDefOf = useCallback(
    (name: string) => (objects as unknown[] | undefined)?.find((o) => (o as { name?: unknown })?.name === name),
    [objects],
  );
  const subjectWords = useAuditSubjectWords(rows, adapter as never, objectDefOf);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const filter: Record<string, unknown> = {};
      if (actionFilter && actionFilter !== 'all') filter.action = actionFilter;
      if (objectFilter) filter.object_name = objectFilter;
      if (actorFilter.trim()) filter.user_id = actorFilter.trim();
      if (fromDate) filter.created_at = { ...(filter.created_at as object || {}), $gte: fromDate };
      if (toDate) filter.created_at = { ...(filter.created_at as object || {}), $lte: `${toDate}T23:59:59` };

      const params = new URLSearchParams();
      // A preset's filter is sent as the view declares it, beside the bar's
      // filters under one `and` — each source its own child.
      const presetNode = JSON.parse(presetWhere) as WhereNode | null;
      const actsNode = JSON.parse(actsWhere) as WhereNode | null;
      // The acts filter joins as one more child, unless the chosen preset is that view itself.
      const children = [presetNode, presetKey === ACTS_VIEW_KEY ? null : actsNode].filter((n) => n !== null);
      const where = children.length > 0 ? mergeFilterNodes(filter, ...children) : filter;
      if (where !== undefined && (Array.isArray(where) || Object.keys(where).length > 0)) {
        params.set('$filter', JSON.stringify(where));
      }
      // Name the actor on this one read: the engine batch-loads the referenced
      // users and puts each record in place of its id (objectui#11701).
      params.set('$expand', 'user_id');
      params.set('$orderby', 'created_at desc');
      params.set('$top', String(PAGE_SIZE + 1));  // +1 to detect hasMore
      params.set('$skip', String(page * PAGE_SIZE));
      // objectstack#39270 — the page pages on the row past the window above and
      // never reads `total`, so it declines it: the server then skips the
      // `count(*)` over the whole filtered ledger it would otherwise run beside
      // every page (seconds on a grown ledger, the process stalled on SQLite).
      params.set('count', 'false');

      const res = await authFetch(`${API_BASE}/data/sys_audit_log?${params.toString()}`, {
        credentials: 'include',
      });
      if (!res.ok) {
        // The refusal's own sentence when the envelope carries one; otherwise
        // an empty message, which the alert draws as the page's own failure
        // text. Never the raw body or a bare machine code.
        const body = await res.json().catch(() => null);
        throw new Error(readEnvelopeFailureText(body) ?? '');
      }
      const json = await res.json();
      // REST envelope: { object, records, hasMore } (`total` declined above)
      const items: AuditRow[] = Array.isArray(json)
        ? json
        : Array.isArray(json?.records)
          ? json.records
          : Array.isArray(json?.data)
            ? json.data
            : [];
      setHasMore(items.length > PAGE_SIZE);
      setRows(items.slice(0, PAGE_SIZE));
    } catch (err: any) {
      console.warn('[AuditLogPage] load failed:', err);
      setError(typeof err?.message === 'string' ? err.message : '');
      setRows([]);
      setHasMore(false);
    } finally {
      setLoading(false);
    }
  }, [actionFilter, objectFilter, actorFilter, fromDate, toDate, presetWhere, actsWhere, presetKey, page]);

  useEffect(() => { load(); }, [load]);

  const resetFilters = useCallback(() => {
    setActionFilter('all');
    setObjectFilter('');
    setActorFilter('');
    setFromDate('');
    setToDate('');
    setPresetKey(null);
    setPage(0);
  }, []);

  const activeFilterCount = useMemo(() => {
    let n = 0;
    if (actionFilter !== 'all') n += 1;
    if (objectFilter) n += 1;
    if (actorFilter.trim()) n += 1;
    if (fromDate) n += 1;
    if (toDate) n += 1;
    if (activePreset) n += 1;
    return n;
  }, [actionFilter, objectFilter, actorFilter, fromDate, toDate, activePreset]);

  // The object list, on the active preset's own view when one is chosen.
  const listBase = `/apps/${encodeURIComponent(appName || 'setup')}/${AUDIT_OBJECT}`;
  const viewHref = (key: string) => `${listBase}/view/${encodeURIComponent(key)}`;
  const listHref = activePreset ? viewHref(activePreset.key) : listBase;
  // The way back the entry page's crumb row draws (`state.from`), so an app
  // whose navigation does not list `sys_audit_log` still leads back here.
  const location = useLocation();
  const pageTitle = t('console.system.auditLog.title', { defaultValue: 'Audit Log' });
  const entryLinkState = useMemo(
    () => ({ from: { pathname: `${location.pathname}${location.search}`, label: pageTitle } }),
    [location.pathname, location.search, pageTitle],
  );

  return (
    <div>
    {/* The console's one page header (objectui#12553), the one an object list,
        a dashboard and the Approvals Inbox draw: icon, title, the
        subtitle behind the info icon, and Refresh at the right, in one row
        across the page above the padded body. On a phone the header keeps the
        icon, title and Refresh in that row and draws the subtitle on a line
        under it (objectstack#44686). */}
    <ConsolePageHeader
      title={pageTitle}
      subtitle={t('console.system.auditLog.subtitle', {
        defaultValue: 'Read-only system activity and record changes. Newest first.',
      })}
      icon={<ScrollText className="h-4 w-4" />}
      // The header's own Refresh icon button (objectui#12606).
      refresh={{ onRefresh: load, label: t('common.refresh', { defaultValue: 'Refresh' }), busy: loading }}
      actions={
        <Button asChild variant="outline" size="sm">
          <Link to={listHref}>
            <ExternalLink className="h-4 w-4 me-1" />
            {t('console.system.auditLog.openAsList', { defaultValue: 'Open as list' })}
          </Link>
        </Button>
      }
    />
    <div className="p-6 space-y-4 max-w-screen-2xl mx-auto">
      {/* Filter bar */}
      <Card>
        <CardContent className="p-4 grid grid-cols-1 md:grid-cols-5 gap-3">
          {presets.length > 0 && (
            <div className="md:col-span-5 flex flex-wrap items-center gap-2" role="group" aria-labelledby={presetsCaptionId}>
              <span id={presetsCaptionId} className="text-xs text-muted-foreground me-1">
                {t('console.system.auditLog.presets', { defaultValue: 'Presets' })}
              </span>
              {presets.map((p) => {
                if (p.applies) {
                  return (
                    <Button
                      key={p.key}
                      size="sm"
                      variant={p.key === activePreset?.key ? 'default' : 'outline'}
                      aria-pressed={p.key === activePreset?.key}
                      onClick={() => { setPresetKey(p.key === activePreset?.key ? null : p.key); setPage(0); }}
                    >
                      {p.label}
                    </Button>
                  );
                }
                const reason = p.reason.kind === 'other-source'
                  ? t('console.system.auditLog.presetOtherSource', { defaultValue: 'This view reads another data source.' })
                  : t('console.system.auditLog.presetFilterUnsupported', {
                      defaultValue: "This view's filter cannot be applied here: {{message}}",
                      message: p.reason.message,
                    });
                return (
                  <span key={p.key} className="inline-flex items-center gap-1">
                    <Button size="sm" variant="outline" disabled aria-pressed={false} title={reason}>
                      {p.label}
                    </Button>
                    <Link
                      to={viewHref(p.key)}
                      className="text-muted-foreground hover:text-foreground"
                      aria-label={t('console.system.auditLog.openPresetAsList', {
                        defaultValue: 'Open {{label}} as list',
                        label: p.label,
                      })}
                      title={reason}
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                    </Link>
                  </span>
                );
              })}
            </div>
          )}
          {actsPreset && (
            // objectstack#40300 — one action reads as one row by default; the
            // rows the platform writes beside it are behind this switch.
            <div className="md:col-span-5 flex items-center gap-2">
              <Switch
                id={showTrailId}
                checked={showTrail}
                onCheckedChange={(on: boolean) => { setShowTrail(on); setPage(0); }}
              />
              <Label htmlFor={showTrailId} className="text-xs">
                {t('console.system.auditLog.showInternalTrail', { defaultValue: 'Show internal trail' })}
              </Label>
              <span className="text-xs text-muted-foreground">
                {t('console.system.auditLog.showInternalTrailHint', {
                  defaultValue: 'Also list the rows the platform writes beside each action: stored setting values, settings history, metadata storage and versions.',
                })}
              </span>
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor={actionFilterId} className="text-xs">{t('console.system.auditLog.action', { defaultValue: 'Action' })}</Label>
            <Select value={actionFilter} onValueChange={(v) => { setActionFilter(v); setPage(0); }}>
              <SelectTrigger id={actionFilterId} className="h-9"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t('console.system.auditLog.allActions', { defaultValue: 'All actions' })}</SelectItem>
                {actionOptions.map((a) => (
                  <SelectItem key={a.value} value={a.value}>{a.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={objectFilterId} className="text-xs">{t('console.system.auditLog.object', { defaultValue: 'Object' })}</Label>
            {/* Picked from the served objects, never typed (objectui#13165):
                it commits the object's API name, and choosing the chosen
                object again commits '' for any object. A combobox takes no
                name from its content, so the label names it. */}
            <Combobox
              id={objectFilterId}
              options={objectOptions}
              value={objectFilter}
              onValueChange={(v) => { setObjectFilter(v); setPage(0); }}
              placeholder={t('console.system.auditLog.anyObject', { defaultValue: 'Any object' })}
              searchPlaceholder={t('console.system.auditLog.searchObjects', { defaultValue: 'Search objects…' })}
              emptyText={objectsLoading
                ? t('console.system.auditLog.loadingObjects', { defaultValue: 'Loading objects…' })
                : t('console.system.auditLog.noObjects', { defaultValue: 'No objects found.' })}
              className="h-9 w-full"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={actorFilterId} className="text-xs">{t('console.system.auditLog.actor', { defaultValue: 'Actor' })}</Label>
            {/* The same lookup a `sys_user` reference field gets. It commits the
                chosen user's id, and removing the chip commits null. Its `id`
                reaches the lookup's trigger button, the control the label
                names. */}
            <LookupField
              id={actorFilterId}
              value={actorFilter || null}
              onChange={(v: unknown) => { setActorFilter(v == null ? '' : String(v)); setPage(0); }}
              dataSource={adapter}
              field={{
                type: 'lookup',
                name: 'user_id',
                label: t('console.system.auditLog.actor', { defaultValue: 'Actor' }),
                reference: 'sys_user',
                placeholder: t('console.system.auditLog.anyUser', { defaultValue: 'Any user' }),
              }}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={fromDateId} className="text-xs">{t('console.system.auditLog.from', { defaultValue: 'From' })}</Label>
            {/* The record form's date picker. Its `id` reaches the text box, the
                control the label names; typed text commits on blur or Enter. */}
            <Suspense fallback={<Skeleton className="h-9 w-full" />}>
              <DateFilterWidget
                id={fromDateId}
                value={fromDate}
                onChange={(v: unknown) => { setFromDate(v == null ? '' : String(v)); setPage(0); }}
                field={{ type: 'date', name: 'created_at_from', label: t('console.system.auditLog.from', { defaultValue: 'From' }) }}
              />
            </Suspense>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={toDateId} className="text-xs">{t('console.system.auditLog.to', { defaultValue: 'To' })}</Label>
            <Suspense fallback={<Skeleton className="h-9 w-full" />}>
              <DateFilterWidget
                id={toDateId}
                value={toDate}
                onChange={(v: unknown) => { setToDate(v == null ? '' : String(v)); setPage(0); }}
                field={{ type: 'date', name: 'created_at_to', label: t('console.system.auditLog.to', { defaultValue: 'To' }) }}
              />
            </Suspense>
          </div>
          {activeFilterCount > 0 && (
            <div className="md:col-span-5 flex justify-end">
              <Button variant="ghost" size="sm" onClick={resetFilters}>
                <X className="h-4 w-4 me-1" />
                {t('console.system.auditLog.clearFilters', { defaultValue: 'Clear filters ({{n}})', n: activeFilterCount })}
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      {error !== null && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>
            {error || t('console.system.auditLog.loadFailed', { defaultValue: 'Failed to load audit log' })}
          </AlertDescription>
        </Alert>
      )}

      {/* Table — a read that failed is not "no audit entries": the alert above
          says why, and the empty state is drawn only for a read that answered. */}
      {(error === null || loading || rows.length > 0) && (
      <Card>
        <CardContent className="p-0">
          {loading && rows.length === 0 ? (
            <div className="p-6 space-y-2">
              {Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-9 w-full" />)}
            </div>
          ) : rows.length === 0 ? (
            <div className="p-12">
              <Empty>
                <Search className="h-8 w-8 text-muted-foreground mb-3" />
                <EmptyTitle>{t('console.system.auditLog.emptyTitle', { defaultValue: 'No audit entries' })}</EmptyTitle>
                <EmptyDescription>
                  {activeFilterCount > 0
                    ? t('console.system.auditLog.emptyFiltered', {
                        defaultValue: 'Try clearing filters or widening the date range.',
                      })
                    : t('console.system.auditLog.emptyUnfiltered', {
                        defaultValue: 'Events will appear here once tracked objects are modified.',
                      })}
                </EmptyDescription>
              </Empty>
            </div>
          ) : (
            // objectstack#45076 — on a phone the row stacks into the Approvals
            // Inbox card's shape: object and action, the record, actor and time.
            // Five columns do not fit 390 px: the Object column broke after
            // every character. From `md` up the table is unchanged.
            <Table className="max-md:block">
              <TableHeader className="max-md:hidden">
                <TableRow>
                  <TableHead className="w-[180px]">{t('console.system.auditLog.timestamp', { defaultValue: 'Timestamp' })}</TableHead>
                  <TableHead className="w-[130px]">{t('console.system.auditLog.action', { defaultValue: 'Action' })}</TableHead>
                  <TableHead>{t('console.system.auditLog.object', { defaultValue: 'Object' })}</TableHead>
                  <TableHead>{t('common.record', { defaultValue: 'Record' })}</TableHead>
                  <TableHead>{t('console.system.auditLog.actor', { defaultValue: 'Actor' })}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody className="max-md:block">
                {rows.map((r) => {
                  const variant = actionBadgeVariant(r.action);
                  return (
                    <TableRow
                      key={r.id}
                      className="cursor-pointer max-md:grid max-md:grid-cols-[minmax(0,1fr)_5rem_auto] max-md:items-start max-md:gap-x-3 max-md:gap-y-1.5 max-md:p-4"
                      onClick={() => setSelected(r)}
                    >
                      <TableCell className="font-mono text-xs max-md:order-5 max-md:col-span-2 max-md:justify-self-end max-md:whitespace-nowrap max-md:p-0 max-md:text-muted-foreground">{formatDate(r.created_at, displayLocale)}</TableCell>
                      <TableCell className="max-md:order-2 max-md:justify-self-end max-md:p-0"><Badge variant={variant}>{actionLabelOf(actionOptions, r.action) ?? '—'}</Badge></TableCell>
                      <TableCell className="max-md:order-1 max-md:col-span-2 max-md:p-0 max-md:font-medium">
                        {objectLabelOf(objects, r.object_name) ?? '—'}
                        {auditRowDetailsWithheld(r) && (
                          <span className="mt-0.5 block text-xs text-muted-foreground" data-testid="audit-row-details-not-shown">
                            {t('common.detailsNotShown', { defaultValue: 'Details not shown for now' })}
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="max-w-[16rem] text-xs max-md:order-3 max-md:col-span-3 max-md:max-w-none max-md:p-0">
                        {/* The record by its display name, through the batched
                            pointer resolver the grid's `referenceVia` columns
                            use (`sys_audit_log.record_id` is the id half of the
                            pair `object_name` types). A download names its file
                            first, then the record that holds it (objectstack#46318). */}
                        {r.file_name && <span className="block break-words text-sm">{r.file_name}</span>}
                        {r.id && subjectWords.has(r.id) ? (
                          // The words the owner saw on the screen where the
                          // change was made (objectstack#40300); the id is
                          // copied from the drawer.
                          <span>{subjectWords.get(r.id)}</span>
                        ) : r.object_name && r.record_id ? (
                          <RecordPointerCell
                            pointer={{ objectName: r.object_name, recordId: r.record_id }}
                            dataSource={adapter}
                          />
                        ) : (
                          <span className="font-mono">{truncate(r.record_id, 18)}</span>
                        )}
                      </TableCell>
                      <TableCell className="max-md:order-4 max-md:p-0 max-md:text-xs">
                        <ActorCell face={actorOf(r)} />
                        <AuditAddressLine row={r} />
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
      )}

      {/* Pagination */}
      {(rows.length > 0 || page > 0) && (
        <div className="flex items-center justify-between text-sm text-muted-foreground">
          <span>
            {hasMore
              ? t('console.system.auditLog.page', { defaultValue: 'Page {{page}}', page: page + 1 })
              : t('console.system.auditLog.pageEnd', { defaultValue: 'Page {{page}} · end', page: page + 1 })}
          </span>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" disabled={page === 0 || loading} onClick={() => setPage((p) => Math.max(0, p - 1))}>
              {t('common.previous', { defaultValue: 'Previous' })}
            </Button>
            <Button variant="outline" size="sm" disabled={!hasMore || loading} onClick={() => setPage((p) => p + 1)}>
              {t('common.next', { defaultValue: 'Next' })}
            </Button>
          </div>
        </div>
      )}

      {/* Detail drawer */}
      <Sheet open={!!selected} onOpenChange={(open) => !open && setSelected(null)}>
        <SheetContent side="right" className="sm:max-w-2xl w-full overflow-y-auto">
          <SheetHeader>
            <SheetTitle className="flex items-center gap-2">
              <Badge variant={actionBadgeVariant(selected?.action)}>
                {actionLabelOf(actionOptions, selected?.action) ?? '—'}
              </Badge>
              {objectLabelOf(objects, selected?.object_name) ?? t('console.system.auditLog.eventFallback', { defaultValue: 'Audit Event' })}
            </SheetTitle>
            <SheetDescription>
              {selected?.id ? <span className="font-mono text-xs">{selected.id}</span> : null}
            </SheetDescription>
          </SheetHeader>

          {selected?.id && (
            <div className="mt-4 space-y-1.5">
              <Button asChild variant="outline" size="sm">
                <Link to={entryPageHref(listBase, selected.id)} state={entryLinkState}>
                  <ExternalLink className="h-4 w-4 me-1" />
                  {t('console.system.auditLog.openEntryPage', { defaultValue: 'Open entry page' })}
                </Link>
              </Button>
              {selected.record_id && (
                <p className="text-xs text-muted-foreground">
                  {t('console.system.auditLog.openEntryPageHint', {
                    defaultValue: 'The entry page lists every change to the same record, newest first.',
                  })}
                </p>
              )}
            </div>
          )}

          {selected && (
            <div className="mt-6 space-y-5">
              <div className="grid grid-cols-2 gap-3 text-sm">
                <div>
                  <div className="text-xs text-muted-foreground">{t('console.system.auditLog.timestamp', { defaultValue: 'Timestamp' })}</div>
                  <div className="font-mono">{formatDate(selected.created_at, displayLocale)}</div>
                </div>
                <ActorDetail
                  caption={t('console.system.auditLog.actor', { defaultValue: 'Actor' })}
                  face={actorOf(selected)}
                  dataSource={adapter}
                />
                <AuditIdentity
                  // The name is cut to one line; on a phone it has the whole one.
                  className="max-sm:col-span-2"
                  caption={t('console.system.auditLog.tenant', { defaultValue: 'Tenant' })}
                  objectName="sys_organization"
                  recordId={selected.tenant_id}
                  dataSource={adapter}
                />
                <AuditAddressDetail row={selected} />
                {/* The title above names the object; this names the record as its row does. */}
                <AuditIdentity
                  className="col-span-2"
                  caption={t('console.system.auditLog.targetRecord', { defaultValue: 'Target record' })}
                  objectName={selected.object_name}
                  recordId={selected.record_id}
                  name={subjectWords.get(selected.id)}
                  dataSource={adapter}
                />
                {selected.file_name && (
                  <div className="col-span-2">
                    <div className="text-xs text-muted-foreground">{fileLabelOf(auditObjectOf(objects))}</div>
                    <div className="break-words">{selected.file_name}</div>
                  </div>
                )}
                {selected.user_agent && (
                  <div className="col-span-2">
                    <div className="text-xs text-muted-foreground">{t('console.system.auditLog.userAgent', { defaultValue: 'User Agent' })}</div>
                    <div className="font-mono text-xs break-all">{selected.user_agent}</div>
                  </div>
                )}
              </div>

              {selectedDetailsWithheld ? (
                <>
                  <Separator />
                  <div className="space-y-3">
                    <div className="text-sm font-medium">{t('console.system.auditLog.changePayload', { defaultValue: 'Change payload' })}</div>
                    <p className="flex items-start gap-2 text-sm text-muted-foreground" data-testid="audit-values-not-shown">
                      <Info className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />
                      <span>
                        {t('console.system.auditLog.valuesNotShown', {
                          defaultValue: 'The values recorded on this row are not shown for now. They remain stored in the audit log.',
                        })}
                      </span>
                    </p>
                  </div>
                </>
              ) : (selected.old_value || selected.new_value) && (
                <>
                  <Separator />
                  <AuditRowChanges
                    key={selected.id}
                    oldValue={selected.old_value}
                    newValue={selected.new_value}
                    objectDef={objectDefOf(selected.object_name ?? '')}
                    dataSource={adapter}
                  />
                </>
              )}

              {selected.metadata && (
                <>
                  <Separator />
                  <div>
                    <div className="text-sm font-medium mb-2">{t('console.system.auditLog.metadata', { defaultValue: 'Metadata' })}</div>
                    <StoredJson text={selected.metadata} className="max-h-48" />
                  </div>
                </>
              )}
            </div>
          )}
        </SheetContent>
      </Sheet>
    </div>
    </div>
  );
}
