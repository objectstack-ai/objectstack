/**
 * Approvals Inbox
 *
 * Front-end for `@objectstack/plugin-approvals` (M11.C15 / ADR-0019).
 *
 * Tabs:
 *   • My Pending      — requests where the signed-in user is in
 *                       `pending_approvers` (matched by id, email,
 *                       `position:<name>` for each assigned position, or
 *                       `role:<name>` for the better-auth role scalar —
 *                       see `buildApproverIdentities`).
 *   • Submitted by me — requests where `submitter_id` is the user.
 *   • All             — every request (any status).
 *
 * Business-first information architecture: rows lead with the flow's display
 * label and the target record's title (server-enriched `process_label` /
 * `record_title` / `submitter_name`), not machine names and opaque ids.
 *
 * Opening a request (a row, a mobile card, Enter, or the notification deep
 * link `?request=<id>`) navigates to the page objectstack serves for it,
 * `sys_approval_request_detail`, on the console's standard record route
 * (`RecordDetailView`, reading through `ApprovalRecordReads`). The inbox
 * draws no request view of its own: its side sheet was deleted when that
 * page carried every face the sheet's tests pinned (objectui#12484, ruling C
 * on objectui#12438).
 *
 * Keyboard: j/k move row focus · Enter opens · x toggles selection ·
 * a approves · r rejects (with confirm). Disabled while a dialog is open or
 * an input is focused.
 */

import { useCallback, useDeferredValue, useEffect, useImperativeHandle, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Link, Navigate, useLocation, useNavigate, useNavigationType, useParams, useSearchParams } from 'react-router-dom';
import { ConsolePageHeader, approvalQueueState, objectHostAppSegment, useMetadata } from '@object-ui/app-shell';
import {
  Button,
  buttonVariants,
  Badge,
  Card,
  CardContent,
  Tabs,
  TabsList,
  TabsTrigger,
  TabsContent,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Skeleton,
  Empty,
  EmptyTitle,
  EmptyDescription,
  Alert,
  AlertDescription,
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
  Input,
  Textarea,
  Checkbox,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  cn,
  useIsMobile,
  HorizontalOverflowBox,
  PINNED_RIGHT_SEAM_SHADOW_CLASSES,
} from '@object-ui/components';
import { toast } from 'sonner';
import { useAuth } from '@object-ui/auth';
import { formatDate, formatDateTimeStamp, getDisplayTimeZone, subscribeDisplayTimeZone } from '@object-ui/core';
import { declaredUserMessage, notifyDataChanged } from '@object-ui/react';
import { useDisplayLocale, useObjectTranslation } from '@object-ui/i18n';
import { APPROVAL_STATUSES, APPROVAL_STATUS_LABELS } from '@objectstack/spec/contracts';
import {
  CheckCircle2,
  UserPlus, XCircle,
  Clock,
  AlertCircle,
  CheckSquare,
  Search,
  ArrowUpDown,
  X,
  ExternalLink,
  User as UserIcon,
  Workflow,
  Trash2,
  Link2Off,
} from 'lucide-react';
import {
  approvalsApi,
  buildApproverIdentities,
  type ApprovalRequestRow,
} from '../../services/approvalsApi';
import { APPROVAL_REQUEST_OBJECT } from '../../services/approvalRequestsDataSource';
import { useRecordReadability } from './recordReadability';
import { isDeletedRecordReference, useDeadRecordReferenceLabel } from './deadRecordReference';
import {
  isUnresolvableRecordReference,
  useUnresolvableRecordReferenceLabel,
} from './unresolvableRecordReference';
import { useInboxFigureFieldByObject } from './hiddenFields';
import { applyInboxUrlState, parseInboxUrlState, type InboxSort, type InboxUrlState } from './approvalsInboxUrlState';

type TabKey = InboxUrlState['tab'];

/** Server page size for the paginated tabs (submitted / all). */
const PAGE_SIZE = 50;

/** One row a bulk approve / reject could not decide, and the refusal's reason. */
interface BulkFailure {
  id: string;
  title: string;
  reason: string;
}

/**
 * How many failed rows a bulk run's toast lists before the rest move behind
 * its "Show all" action (the dialog lists every one).
 */
const BULK_FAILURES_IN_TOAST = 3;

/**
 * The history-state key a bulk run that settled after the inbox unmounted
 * hands its failed rows back under. The run's toast outlives the page, so its
 * "Show all" cannot open the old page's dialog; it navigates back to the inbox
 * the run started on with the rows in this key, and the inbox opens its
 * dialog on them.
 */
const BULK_FAILURES_STATE_KEY = 'approvalsBulkFailures';

/**
 * Every mounted inbox's "reload my list and badge" (objectstack#37548). A
 * bulk run outlives the inbox it started on: when it settles it tells every
 * inbox mounted then — itself if the user stayed, a fresh one if they left
 * and came back — and an inbox mounted at no point sees nothing reloaded.
 */
const bulkRunSettledListeners = new Set<() => void>();

/** A decision taken here: the bell's and the navigation's counts of waiting approvals read again (objectstack#47919). */
function announceRequestsDecided(): void {
  notifyDataChanged({ objectName: 'sys_approval_request' });
}

/** A bulk run settled: every mounted inbox reloads its list and badge once. */
function announceBulkRunSettled(): void {
  announceRequestsDecided();
  for (const listener of [...bulkRunSettledListeners]) listener();
}

/** The failed rows a navigation handed this inbox, or `null` when it handed none. */
function handedBulkFailures(state: unknown): BulkFailure[] | null {
  if (!state || typeof state !== 'object') return null;
  const list = (state as Record<string, unknown>)[BULK_FAILURES_STATE_KEY];
  if (!Array.isArray(list) || list.length === 0) return null;
  const rows = list.filter((f): f is BulkFailure =>
    !!f && typeof f === 'object'
    && typeof (f as BulkFailure).id === 'string'
    && typeof (f as BulkFailure).title === 'string'
    && typeof (f as BulkFailure).reason === 'string');
  return rows.length > 0 ? rows : null;
}

/**
 * Semantic status colors (green = approved, amber = waiting, red = rejected,
 * slate = recalled, violet = returned for revision) — variant-based Badge
 * colors read as monochrome chrome, not as state.
 */
const STATUS_CLASSES: Record<string, string> = {
  pending:  'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-400',
  approved: 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-400',
  rejected: 'border-red-200 bg-red-50 text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-400',
  recalled: 'border-border bg-muted text-muted-foreground',
  returned: 'border-violet-200 bg-violet-50 text-violet-700 dark:border-violet-500/30 dark:bg-violet-500/10 dark:text-violet-400',
  // objectstack#13568's terminal state: the platform voided the request, nobody
  // decided it. Muted like `recalled` — the other exit that records no decision.
  cancelled: 'border-border bg-muted text-muted-foreground',
};

/**
 * Status chip. Module scope on purpose: declared inside `ApprovalsInboxPage`
 * it was a brand-new component type on every render, so React unmounted and
 * remounted every badge in the table each time the page re-rendered
 * (`react-hooks/static-components`). The translated label is passed in
 * because `statusLabel` closes over the page's `t`.
 */
function StatusBadge({ status, label }: { status: string; label: string }) {
  return (
    <Badge variant="outline" className={cn('font-medium', STATUS_CLASSES[status] ?? '')}>
      {label}
    </Badge>
  );
}

/**
 * The tombstone that replaces a dead record reference (objectui#7108).
 *
 * Module scope for the same reason `StatusBadge` is, and the label is a prop
 * for the same reason its label is: the copy is resolved once by the page from
 * the platform's own `cancel_reason` option label (see `deadRecordReference`),
 * never authored here.
 *
 * It renders the tombstone TEXT, not merely the absence of a link: a row that
 * silently drops its record reference is worse than the bare id it replaces,
 * because the approver loses the fact that an approval exists at all.
 */
function DeadRecordReference({ label, className }: { label: string; className?: string }) {
  return (
    <div className={cn('flex items-center gap-1.5 text-muted-foreground min-w-0', className)} title={label}>
      <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span className="truncate italic">{label}</span>
    </div>
  );
}

/**
 * The cause-free affordance for a reference that neither resolves nor carries a
 * snapshot title (objectui#8631) — never the opaque record id it replaces.
 *
 * ⛔ Visually distinct from the tombstone above ON PURPOSE, in the direction
 * that claims LESS: a broken-link glyph rather than a wastebasket, because this
 * row carries no server assertion that anything was deleted. The same reason
 * governs the copy, which is resolved once by the page — see
 * `unresolvableRecordReference` for why this one string is console-authored
 * while the tombstone's deliberately is not.
 *
 * Like the tombstone it renders TEXT rather than an absence: a row that drops
 * its reference silently costs the approver the fact that an approval exists.
 */
function UnresolvableRecordReference({ label, className }: { label: string; className?: string }) {
  return (
    <div className={cn('flex items-center gap-1.5 text-muted-foreground min-w-0', className)} title={label}>
      <Link2Off className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span className="truncate italic">{label}</span>
    </div>
  );
}

/**
 * The page's date helpers take the session's DISPLAY locale as a REQUIRED
 * argument (`useDisplayLocale()` in the components below). Every one of them
 * used to format with no tag, i.e. in the MACHINE's locale (objectui#9909).
 * The zone is the workspace's, which the shared formatters read
 * (objectstack#43356). A value that is not a time is shown as it came.
 */
function formatStamp(s: string | null | undefined, locale: string): string {
  if (!s) return '—';
  return Number.isNaN(Date.parse(s)) ? s : formatDateTimeStamp(s, { locale });
}

/** The approver prefix whose value is a position's machine NAME (ADR-0090 D3). */
const POSITION_REF_PREFIX = 'position:';

/**
 * Render an actor identifier in a friendly form.
 *  - emails → shown as-is
 *  - `role:<name>` → shown as "Role: name"
 *  - `position:<name>` → the prettified position name
 *  - opaque 16+ char IDs → truncated middle (e.g. `5aF9BX3J…wTk`)
 *
 * The position arm is finding C-18 of the HotCRM browser pass: a position
 * reference carries a machine NAME, not an opaque id, yet the truncation arm
 * below cut `position:sales_manager` to `positi…ager`. A name has prose to
 * recover, so it is never truncated.
 */
function formatIdentity(id: string | null | undefined): string {
  if (!id) return '—';
  if (id.includes('@')) return id;
  if (id.startsWith('role:')) return `Role: ${id.slice(5)}`;
  if (id.startsWith(POSITION_REF_PREFIX) && id.length > POSITION_REF_PREFIX.length) {
    return prettifyMachineName(id.slice(POSITION_REF_PREFIX.length));
  }
  if (id.length > 14) return `${id.slice(0, 6)}…${id.slice(-4)}`;
  return id;
}

/** `manager_review` → "Manager Review" (display fallback for legacy rows). */
function prettifyMachineName(raw: string | null | undefined): string {
  if (!raw) return '—';
  const base = String(raw).replace(/^flow:/, '').trim();
  return base.split(/[_\-\s]+/).filter(Boolean)
    .map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ') || '—';
}

function processLabel(r: ApprovalRequestRow): string {
  return r.process_label || prettifyMachineName(r.process_name);
}
function stepLabel(r: ApprovalRequestRow): string | null {
  if (r.step_label) return r.step_label;
  return r.current_step ? prettifyMachineName(r.current_step) : null;
}
function submitterDisplay(r: ApprovalRequestRow): string {
  return r.submitter_name || formatIdentity(r.submitter_id);
}
/**
 * A request with no human submitter — flow- or system-initiated (#2762 P1-4).
 * These rows have an empty `submitter_id` or a synthetic `flow:` / `system:`
 * actor, and rendering a bare person icon + "—" reads as missing data.
 */
function isSystemSubmitter(r: ApprovalRequestRow): boolean {
  if (r.submitter_name) return false;
  const id = (r.submitter_id || '').trim();
  return !id || id.startsWith('flow:') || id.startsWith('system:');
}
/** Object subtitle: schema label when resolved, else the machine name. */
function objectDisplay(r: ApprovalRequestRow): string {
  return r.object_label || r.object_name;
}
function submittedAt(r: ApprovalRequestRow): string | undefined {
  return r.submitted_at || r.created_at || undefined;
}

/**
 * Hours a pending request has been waiting at instant `now`; null when no
 * timestamp. `now` is a parameter rather than a `Date.now()` read so callers
 * on the render path stay pure (`react-hooks/purity`) — see the `now` state in
 * {@link ApprovalsInboxPage}.
 */
function waitingHours(r: ApprovalRequestRow, now: number): number | null {
  const s = submittedAt(r);
  if (!s) return null;
  const t = Date.parse(s);
  if (Number.isNaN(t)) return null;
  return (now - t) / 36e5;
}

/** Aging tint: quiet under a day, amber 1–3 days, red beyond 3 days. */
function agingClass(r: ApprovalRequestRow, now: number): string {
  if (r.status !== 'pending') return 'text-muted-foreground';
  const h = waitingHours(r, now);
  if (h == null) return 'text-muted-foreground';
  if (h > 72) return 'text-red-600 dark:text-red-400 font-medium';
  if (h > 24) return 'text-amber-600 dark:text-amber-400';
  return 'text-muted-foreground';
}

/** Compact duration for SLA chips: "36h" under 2 days, else "3d". */
function compactDuration(ms: number): string {
  const h = Math.max(1, Math.round(Math.abs(ms) / 36e5));
  return h < 48 ? `${h}h` : `${Math.round(h / 24)}d`;
}

/**
 * SLA position at instant `now`, or null when there is nothing to show — no
 * due date, or one the backend sent in a shape `Date.parse` can't read (which
 * previously rendered as "SLA NaNh left"). Takes `now` for the same purity
 * reason as {@link waitingHours}.
 */
function slaState(dueAt: string | null | undefined, now: number): { overdue: boolean; ms: number } | null {
  if (!dueAt) return null;
  const due = Date.parse(dueAt);
  if (Number.isNaN(due)) return null;
  return { overdue: due < now, ms: Math.abs(now - due) };
}

function prettifyKey(k: string): string {
  const tokens = k.split('_').filter(Boolean);
  // Drop a trailing `id` token so a resolved lookup key reads as its subject —
  // `owner_id` → "Owner", not the awkward "Owner Id" (#2762 P2). Keep at least
  // one token (a bare `id` is already dropped as a system key upstream).
  if (tokens.length > 1 && tokens[tokens.length - 1].toLowerCase() === 'id') tokens.pop();
  return tokens.map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

/**
 * The row's figure: the value of the field its object declares as its inbox
 * figure (`figureField`, the first numeric `highlightFields` entry the author
 * did not declare `hidden: true` — see `hiddenFields.ts`), for the inline
 * queue display and the amount sort. Prefers the server-formatted
 * `payload_display` value (currency, etc.) but always keeps the raw number for
 * ordering.
 *
 * The value is the one THIS request was submitted with (objectstack#40819):
 * the request's `opening_reading` where it holds the field, else the snapshot
 * (`payload`, the run's start copy, which at a later step or a later round
 * still holds the first submission's values). `payload_display` is resolved
 * from the snapshot, so it is used only while it names the drawn value.
 *
 * Null when the object declares no figure, or when neither holds a number
 * for it. ⛔ Never chosen by a field's NAME: an object that declares no
 * numeric highlight shows no figure (ADR-0085 — one curated list, every
 * surface).
 *
 * A declared figure of 0 is shown: it is the value of the field the author
 * chose, not a guess.
 *
 * `figureField` is **required** on purpose: the queue spans many objects, and
 * the compiler asks at every call site *whose* figure field.
 */
function declaredFigureEntry(
  r: ApprovalRequestRow,
  figureField: string | null,
  locale: string,
): { key: string; label: string; value: number; display: string } | null {
  if (figureField === null) return null;
  const asNumber = (v: unknown): number | null => {
    const n = typeof v === 'number'
      ? v
      : (typeof v === 'string' && v.trim() !== '' ? Number(v) : null);
    return n != null && Number.isFinite(n) ? n : null;
  };
  const isRow = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
  const payload = isRow(r.payload) ? r.payload : null;
  const opening = isRow(r.opening_reading) && Object.prototype.hasOwnProperty.call(r.opening_reading, figureField)
    ? r.opening_reading
    : null;
  const source = opening ?? payload;
  if (source === null) return null;
  const num = asNumber(source[figureField]);
  if (num == null) return null;
  // The service's display text names the snapshot's value: keep it only while that is the drawn one.
  const named = payload !== null && asNumber(payload[figureField]) === num ? r.payload_display?.[figureField] : undefined;
  return {
    key: figureField,
    label: r.payload_labels?.[figureField] ?? prettifyKey(figureField),
    value: num,
    display: named ?? num.toLocaleString(locale),
  };
}

/** The page's scoped translator, as the row cells receive it. */
type Translate = (key: string, defaultValue: string, opts?: Record<string, unknown>) => string;

/*
 * ── Shared row fragments ──────────────────────────────────────────────────
 *
 * Module scope on purpose, for the same reason `StatusBadge` above sits here
 * (objectui#5348). Declared inside `ApprovalsInboxPage` these were a brand-new
 * component *type* on every render, so React unmounted and remounted every
 * row's cells instead of updating them — on a page that re-renders on a 60s
 * clock whether or not anyone is touching it. Two consequences were measured:
 * transient subtree state (focus, hover) was discarded on each tick, and a
 * click whose pointer sequence spanned a re-render was delivered to a
 * detached node and silently swallowed (objectui#5211 hit this and worked
 * around it at the call site).
 *
 * Everything they used to close over is passed in. Do not move them back, and
 * do not add a fourth cell inside the page body:
 * `ApprovalsInboxPage.cellIdentity.test.tsx` pins the DOM-node identity of all
 * three across a clock tick, so a reintroduction fails there. It will NOT fail
 * lint — `react-hooks/static-components` is `error` in this repo but its
 * analysis bails out on this component (measured: an arrow-form inner
 * component injected here and used in JSX produces zero reports).
 */

function RequestCell({ r, tr }: { r: ApprovalRequestRow; tr: Translate }) {
  // The label and step wrap rather than truncate: a one-line label's
  // unbreakable width would size this column and push the table past its card.
  // The column head's minimum width keeps the wrapping readable
  // (see the column heads in the page body).
  return (
    <div className="min-w-0">
      <div className="font-medium break-words">{processLabel(r)}</div>
      <div className="text-xs text-muted-foreground break-words">
        {stepLabel(r) || '—'}
        {(r.round ?? 1) > 1 && (
          <span className="ms-1.5 [unicode-bidi:isolate] text-violet-600 dark:text-violet-400">
            {tr('roundChip', 'Round {{n}}', { n: r.round })}
          </span>
        )}
      </div>
    </div>
  );
}

/**
 * The `comment` member of a decision body: the trimmed reason, or nothing when
 * there is none. A reject always has one — its confirmation stays disabled
 * until the reason is non-blank, and the approvals door refuses a reject
 * without it; an approve may leave it out.
 */
function decisionComment(comment: string | undefined): { comment?: string } {
  const text = (comment ?? '').trim();
  return text ? { comment: text } : {};
}

/** The reason box a Reject confirmation carries; the reject waits on it. */
function RejectCommentField({ id, label, value, onChange }: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="text-sm font-medium">{label}</label>
      <Textarea id={id} rows={3} required value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

/** How the page opens the shared inline confirmations for one row. */
interface InlineDecisionDialogsHandle {
  openApprove: (r: ApprovalRequestRow) => void;
  openReject: (r: ApprovalRequestRow) => void;
}

/**
 * The shared inline approve / reject confirmations (#2762 P0-2) — opened from
 * a row's quick buttons, a phone card, or the a / r keys — and the state they
 * hold: which row, and the Reject reason.
 *
 * objectstack#29070: that state lives HERE, not on the page. On the page,
 * opening a confirmation or typing one character of the reason re-rendered the
 * whole inbox — both faces of every row — so on a phone at 4× CPU with 200
 * pending requests a tap on Approve took about a second to show the dialog and
 * each keystroke of the reason blocked for about 400 ms. Here only these two
 * dialogs re-render. The page learns the decision through `onApprove` /
 * `onReject` once it is confirmed.
 *
 * On a phone (`useIsMobile`) the footer buttons take the `lg` size, 44 px.
 */
function InlineDecisionDialogs({ ref, tr, isMobile, onApprove, onReject }: {
  ref: React.Ref<InlineDecisionDialogsHandle>;
  tr: Translate;
  isMobile: boolean;
  onApprove: (r: ApprovalRequestRow) => void;
  onReject: (r: ApprovalRequestRow, comment: string) => void;
}) {
  const [approveTarget, setApproveTarget] = useState<ApprovalRequestRow | null>(null);
  const [rejectTarget, setRejectTarget] = useState<ApprovalRequestRow | null>(null);
  // The reason a Reject confirmation collects, sent as the reject call's
  // `comment` (the approvals door requires it and records it on the
  // timeline). Each dialog starts empty: closing one clears what it held.
  const [rejectComment, setRejectComment] = useState('');
  useImperativeHandle(ref, () => ({ openApprove: setApproveTarget, openReject: setRejectTarget }), []);
  // The size alone (`variant: null`): each button keeps its own variant.
  const footerButton = isMobile ? buttonVariants({ variant: null, size: 'lg' }) : undefined;
  const titleOf = (r: ApprovalRequestRow | null) => (r ? (r.record_title || formatIdentity(r.record_id)) : '');

  return (
    <>
      <AlertDialog open={!!approveTarget} onOpenChange={(open) => !open && setApproveTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {tr('approveOneTitle', 'Approve "{{title}}"?', { title: titleOf(approveTarget) })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {tr('approveOneBody', 'This approves the request with your identity. To add a comment or attachment, open the request instead.')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className={footerButton}>{tr('cancel', 'Cancel')}</AlertDialogCancel>
            <AlertDialogAction
              className={footerButton}
              onClick={() => {
                const r = approveTarget;
                setApproveTarget(null);
                if (r) onApprove(r);
              }}
            >
              {tr('approve', 'Approve')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={!!rejectTarget}
        onOpenChange={(open) => { if (!open) { setRejectTarget(null); setRejectComment(''); } }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {tr('rejectOneTitle', 'Reject "{{title}}"?', { title: titleOf(rejectTarget) })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {tr('rejectOneBody', 'This rejects the request and notifies the submitter.')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <RejectCommentField
            id="approvals-reject-comment"
            label={tr('comment', 'Comment')}
            value={rejectComment}
            onChange={setRejectComment}
          />
          <AlertDialogFooter>
            <AlertDialogCancel className={footerButton}>{tr('cancel', 'Cancel')}</AlertDialogCancel>
            <AlertDialogAction
              disabled={!rejectComment.trim()}
              onClick={() => {
                const r = rejectTarget;
                const comment = rejectComment;
                setRejectTarget(null);
                setRejectComment('');
                if (r) onReject(r, comment);
              }}
              className={cn(footerButton, 'bg-destructive text-destructive-foreground hover:bg-destructive/90')}
            >
              {tr('reject', 'Reject')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/**
 * Beside the requester of a request the viewer submitted, read from the
 * server's `viewer.is_submitter`. It informs the decision; it gates nothing.
 */
function SelfSubmittedBadge({ label }: { label: string }) {
  return (
    <Badge variant="outline" className="shrink-0 whitespace-nowrap px-1.5 py-0 text-xs font-normal">
      {label}
    </Badge>
  );
}

/**
 * `href` is `null` for a record this viewer cannot open (objectui#5211) — the
 * readable/unreadable decision and the URL are ONE prop so the two cannot be
 * handed in disagreeing with each other.
 *
 * `figureField` belongs to THIS row's object. The queue spans many objects, so
 * it is a per-row prop and not something this cell could resolve for itself —
 * see the page body, which drives it off one lookup.
 */
function RecordCell({ r, href, linkState, figureField, deadLabel, unresolvableLabel }: {
  r: ApprovalRequestRow;
  href: string | null;
  /**
   * The history-state origin the record page's crumb row draws its way back
   * from (`state.from`, the shape a list row hands it), so a record opened in
   * an app whose navigation does not list its object still leads back here.
   */
  linkState: { from: { pathname: string; label: string } };
  figureField: string | null;
  deadLabel: string | null;
  unresolvableLabel: string | null;
}) {
  const displayLocale = useDisplayLocale();
  // Surface the object's declared figure inline so a reviewer can triage the
  // queue without opening each request.
  const amount = declaredFigureEntry(r, figureField, displayLocale);
  // objectui#5211: no link into a record this viewer cannot open. The title
  // still shows — it comes from the request's own payload snapshot, which the
  // approver was already given — it just stops being an anchor.
  const title = r.record_title || formatIdentity(r.record_id);
  return (
    <div className="min-w-0">
      {/* objectui#7108: the record is GONE (the platform said so), so the
          reference slot becomes the tombstone rather than degrading to the
          bare record id. The snapshot's business identifier is not lost —
          it moves to the meta line below, where it stays readable as history
          without pretending to address anything. */}
      {/* objectui#8631: no server assertion, no resolvable reference and no
          snapshot title — so the slot says the one true thing left (it cannot
          be opened) instead of degrading to the opaque id. ⛔ Ordered AFTER the
          tombstone: a row the platform DID flag keeps the platform's stronger
          sentence. */}
      {deadLabel !== null ? (
        <DeadRecordReference label={deadLabel} className="text-sm max-w-full" />
      ) : unresolvableLabel !== null ? (
        <UnresolvableRecordReference label={unresolvableLabel} className="text-sm max-w-full" />
      ) : href === null ? (
        <div className="text-sm line-clamp-2 break-words max-w-full" title={title}>{title}</div>
      ) : (
      <Link
        to={href}
        state={linkState}
        onClick={(e) => e.stopPropagation()}
        className="inline-flex items-start gap-1 text-sm hover:underline max-w-full"
        title={title}
      >
        <span className="line-clamp-2 break-words">{title}</span>
        <ExternalLink className="h-3 w-3 mt-1 shrink-0 text-muted-foreground" />
      </Link>
      )}
      <div className="text-xs text-muted-foreground truncate">
        {objectDisplay(r)}
        {deadLabel !== null && r.record_title && (
          <span className="ms-1.5 [unicode-bidi:isolate]">· {r.record_title}</span>
        )}
        {amount && (
          <span className="ms-1.5 [unicode-bidi:isolate] font-medium text-foreground" title={`${amount.label}: ${amount.display}`}>
            · {amount.display}
          </span>
        )}
      </div>
    </div>
  );
}

/**
 * objectui#12816 — the inline Approve / Reject column is pinned to the table's
 * end edge, the way the console's lists pin their Actions column: inside the
 * `seam="pinned"` overflow box the pinned cells draw the shared seam shadow on
 * their own start edge while columns scroll under them. The cell's fill is the
 * card's, so a table that does not scroll looks as before; the row's hover and
 * keyboard-focus tints are layered back over that fill by an `::after` behind
 * the cell's content (the sticky cell is its own stacking context, so `-z-10`
 * stays inside it).
 */
const PINNED_ACTIONS_CLASSES = `sticky end-0 z-10 bg-card after:pointer-events-none after:absolute after:inset-0 after:-z-10 after:opacity-0 in-[tr:hover]:after:opacity-100 ${PINNED_RIGHT_SEAM_SHADOW_CLASSES}`;

/**
 * objectstack#47665 — an administrator asked because a step left to the
 * approvers it names found nobody: they hand the request on, on its page, and
 * do not decide it. The server's `viewer` block says so.
 */
function mayOnlyHandOn(r: ApprovalRequestRow): boolean {
  return r.status === 'pending' && r.viewer?.can_act === false && r.viewer.can_override_reassign === true;
}

function InlineActions({
  r,
  actionable,
  busy,
  needsInputs,
  tr,
  onApprove,
  onReject,
  onHandOn,
}: {
  r: ApprovalRequestRow;
  actionable: boolean;
  busy: boolean;
  needsInputs: boolean;
  tr: Translate;
  onApprove: (r: ApprovalRequestRow) => void;
  onReject: (r: ApprovalRequestRow) => void;
  onHandOn: (r: ApprovalRequestRow) => void;
}) {
  const handsOn = mayOnlyHandOn(r);
  if (!actionable && !handsOn) return null;
  // #2829: a request whose node declares decision outputs must go through
  // its page's decision dialog (the only place those fields are collected) —
  // render the quick buttons disabled with an explanation instead of hiding them.
  const needsInputsHint = tr(
    'needsDecisionInputs',
    'This approval collects decision outputs — open it to decide.',
  );
  const approveLabel = tr('approve', 'Approve');
  const rejectLabel = tr('reject', 'Reject');
  const handOnLabel = tr('reassignBtn', 'Reassign');
  // objectstack#34587: the buttons are always shown, each with its word next
  // to its icon — they used to appear only on row hover or keyboard focus, so
  // a reviewer scanning the inbox saw no way to decide from the list. The
  // accessible name is the visible word; a disabled button carries the reason
  // as its title (read as its description), and the wrapper repeats it so the
  // hover tooltip shows even where a disabled button swallows pointer events.
  return (
    <div
      className="flex items-center justify-end gap-1 whitespace-nowrap"
      onClick={(e) => e.stopPropagation()}
      title={needsInputs && !handsOn ? needsInputsHint : undefined}
    >
      {handsOn ? (
        <Button size="sm" variant="ghost" className="h-7 gap-1 px-2 text-xs" onClick={() => onHandOn(r)} aria-label={handOnLabel}>
          <UserPlus className="h-4 w-4" aria-hidden="true" />
          {handOnLabel}
        </Button>
      ) : (
        <>
          <Button
            size="sm"
            variant="ghost"
            className="h-7 gap-1 px-2 text-xs text-emerald-700 hover:text-emerald-800 hover:bg-emerald-50 dark:text-emerald-400"
            disabled={busy || needsInputs}
            onClick={() => onApprove(r)}
            aria-label={approveLabel}
            title={needsInputs ? needsInputsHint : undefined}
          >
            <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
            {approveLabel}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="h-7 gap-1 px-2 text-xs text-red-600 hover:text-red-700 hover:bg-red-50 dark:text-red-400"
            disabled={busy || needsInputs}
            onClick={() => onReject(r)}
            aria-label={rejectLabel}
            title={needsInputs ? needsInputsHint : undefined}
          >
            <XCircle className="h-4 w-4" aria-hidden="true" />
            {rejectLabel}
          </Button>
        </>
      )}
    </div>
  );
}

/**
 * The router path of a request's page: the console's standard record route for
 * `sys_approval_request`, where `RecordDetailView` mounts the page objectstack
 * serves for it (`sys_approval_request_detail`).
 *
 * The app segment is the app that owns the request's RECORD when one does: the
 * app it is asked from when that app lists the record's object, else the first
 * app that does (`objectHostAppSegment` without its Setup step). When no app
 * lists the object the request stays in the app it is asked from, which for an
 * open with no source app is the current, last used or first app
 * (`resolveApprovalsHostSegment`, objectstack#35505): Setup only when it is
 * that app. An inbox with no app segment (the zero-app route set) keeps `setup`.
 */
function requestPagePath(
  apps: readonly Record<string, unknown>[] | undefined,
  objectName: string | null | undefined,
  appName: string | undefined,
  requestId: string,
): string {
  return `/apps/${requestPageSegment(apps, objectName, appName)}/${APPROVAL_REQUEST_OBJECT}/record/${encodeURIComponent(requestId)}`;
}

function requestPageSegment(
  apps: readonly Record<string, unknown>[] | undefined,
  objectName: string | null | undefined,
  appName: string | undefined,
): string {
  return objectHostAppSegment(apps, objectName, appName, { orSetup: false }) ?? (appName || 'setup');
}

/**
 * The history state a deep link opens the request page with: the way back is
 * the approvals inbox of the app the page opens in, never the object's raw
 * `sys_approval_request` list (objectstack#35505). The page's ✕ and the phone's
 * ‹ follow `from.pathname`. A queue handed in by the opener (Home's 我的工作,
 * the bell: `approvalQueueState`) rides along, so 「处理后打开下一条」 moves on
 * through it; an open that hands none (a notification, the e-mail link) carries
 * the way back alone.
 */
function deepLinkRequestState(incoming: unknown, inboxPath: string, inboxLabel: string): Record<string, unknown> {
  const base = incoming && typeof incoming === 'object' ? (incoming as Record<string, unknown>) : {};
  const from = base.from && typeof base.from === 'object' ? (base.from as Record<string, unknown>) : {};
  const label = typeof from.label === 'string' && from.label ? from.label : inboxLabel;
  return { ...base, from: { ...from, pathname: inboxPath, label } };
}

/**
 * The inbox route. A notification deep link (#2678 P1.5) carries
 * `/system/approvals?request=<id>`; it opens that request on its page, in place
 * of the deep link in history, so Back leaves the way the reader came. Without
 * one, the route draws the queue.
 */
export function ApprovalsInboxPage() {
  const [searchParams] = useSearchParams();
  const request = searchParams.get('request');
  if (request) return <RequestDeepLink requestId={request} />;
  return <ApprovalsQueue />;
}

/**
 * The deep link's redirect. The link names the request alone, and the app its
 * page opens under is the one that owns the request's record
 * (`requestPagePath`), so the request is read first, once, for its
 * `object_name`. A read that fails leaves the object unknown, and the page
 * opens where it was asked from, where the record page says why it cannot load.
 *
 * With no app in the catalog there is no app to choose between, so nothing is
 * read: the answer cannot depend on the record.
 */
function RequestDeepLink({ requestId }: { requestId: string }) {
  const { appName } = useParams<{ appName?: string }>();
  const location = useLocation();
  const { t } = useObjectTranslation();
  const { apps, loading } = useMetadata();
  const catalog = Array.isArray(apps) ? (apps as Record<string, unknown>[]) : undefined;
  const choose = !loading && !!catalog && catalog.length > 0;
  /** `undefined` while the read is in flight; `null` when it named no object. */
  const [answer, setAnswer] = useState<{ requestId: string; objectName: string | null } | undefined>(undefined);

  useEffect(() => {
    if (!choose) return;
    let cancelled = false;
    approvalsApi.getRequest(requestId).then(
      (out) => {
        const objectName = out?.data?.object_name;
        if (!cancelled) setAnswer({ requestId, objectName: typeof objectName === 'string' ? objectName : null });
      },
      () => {
        if (!cancelled) setAnswer({ requestId, objectName: null });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [choose, requestId]);

  if (loading) return null;
  if (choose && answer?.requestId !== requestId) return null;
  const objectName = choose ? (answer?.objectName ?? null) : null;
  const segment = requestPageSegment(catalog, objectName, appName);
  const state = deepLinkRequestState(
    location.state,
    `/apps/${segment}/system/approvals`,
    String(t('approvalsInbox.title', { defaultValue: 'Approvals Inbox' })),
  );
  return <Navigate to={requestPagePath(catalog, objectName, appName, requestId)} replace state={state} />;
}

function ApprovalsQueue() {
  const { t } = useObjectTranslation();
  // Every date and number face on this page is formatted in the display
  // locale; the module helpers above take it as a required argument.
  const displayLocale = useDisplayLocale();
  const displayTimeZone = useSyncExternalStore(subscribeDisplayTimeZone, getDisplayTimeZone, getDisplayTimeZone);
  const { user } = useAuth();
  const { appName } = useParams<{ appName?: string }>();
  const { apps: metadataApps } = useMetadata();
  const navigate = useNavigate();
  const identities = useMemo(() => buildApproverIdentities(user as any), [user]);

  const tr = useCallback(
    (key: string, defaultValue: string, opts?: Record<string, unknown>) =>
      String(t(`approvalsInbox.${key}`, { defaultValue, ...opts })),
    [t],
  );

  /**
   * The one clock this page renders against.
   *
   * Every age/SLA figure below used to call `Date.now()` mid-render, which is
   * impure (`react-hooks/purity`): the output depended on when React happened
   * to render, so it disagreed with itself under StrictMode's double render and
   * froze between renders — an inbox left open showed "just now" indefinitely.
   * Holding the instant in state and advancing it on a timer makes render a
   * pure function of props+state *and* makes the countdowns actually tick.
   *
   * A minute is the finest granularity anything here displays ("5m ago",
   * "36h", "3d"), so that is the tick rate.
   */
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);

  /** Localized relative time, e.g. "5m ago" / "5 分钟前". */
  const formatRelative = useCallback((s: string | null | undefined): string => {
    if (!s) return '—';
    const ts = Date.parse(s);
    if (Number.isNaN(ts)) return s;
    const sec = Math.round((now - ts) / 1000);
    if (sec < 45) return tr('justNow', 'just now');
    const min = Math.round(sec / 60);
    if (min < 60) return tr('minutesAgo', '{{count}}m ago', { count: min });
    const hr = Math.round(min / 60);
    if (hr < 24) return tr('hoursAgo', '{{count}}h ago', { count: hr });
    const day = Math.round(hr / 24);
    if (day < 30) return tr('daysAgo', '{{count}}d ago', { count: day });
    // Past 30 days the face is a DATE, not words, so it takes the display
    // locale, never the UI language `tr` speaks: a regional locale (`de-CH`
    // under an English UI) must reach it (objectui#10375).
    return formatDate(s, undefined, { locale: displayLocale, alwaysShowYear: true });
    // The date and `formatStamp` read the display zone, which can arrive after
    // the queue is on screen (objectstack#43356).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tr, displayLocale, displayTimeZone, now]);

  const statusLabel = useCallback((status: string): string => {
    switch (status) {
      case 'pending': return tr('statusPending', 'Pending');
      case 'approved': return tr('statusApproved', 'Approved');
      case 'rejected': return tr('statusRejected', 'Rejected');
      case 'recalled': return tr('statusRecalled', 'Recalled');
      case 'returned': return tr('statusReturned', 'Returned for revision');
      // objectstack#13568 added this terminal state; without a case the badge
      // rendered the raw wire token `cancelled`. The default is the CONTRACT's
      // own authored label rather than a fresh English string here — same
      // discipline as the tombstone's copy (see `deadRecordReference`).
      case 'cancelled': return tr('statusCancelled', APPROVAL_STATUS_LABELS.cancelled);
      default: return status;
    }
  }, [tr]);

  /** Map raw API errors to business-readable toasts (no `HTTP_404: Not found`). */
  const humanizeError = useCallback((err: any, fallback: string): string => {
    // A refusal the server marked for the end user (`userMessage`, already in
    // the request's language) is shown as written, before any generic line:
    // the decide refusal of a submitter's own approval names what to do
    // instead (objectstack#36463). `call` parks the body on `err.details`.
    const marked = declaredUserMessage(err);
    if (marked) return marked;
    const code = err?.code ?? '';
    const status = err?.status ?? 0;
    if (code === 'NOT_IMPLEMENTED' || status === 501) {
      return tr('recallUnavailable', 'Recall is not available on this deployment.');
    }
    if (code === 'THROTTLED' || status === 429) {
      return tr('remindThrottled', 'A reminder was sent recently — try again later.');
    }
    if (status === 404) return tr('requestGone', 'This request no longer exists. Refresh the list.');
    if (code === 'FORBIDDEN' || status === 403) return tr('notAllowed', 'You are not allowed to perform this action.');
    if (code === 'INVALID_STATE' || status === 409) return tr('alreadyDecided', 'This request was already decided. Refresh the list.');
    return err?.message || fallback;
  }, [tr]);

  /** SLA chip copy for a {@link slaState} result. */
  const slaLabel = useCallback(
    (sla: { overdue: boolean; ms: number }): string =>
      sla.overdue
        ? tr('slaOverdue', 'SLA overdue {{dur}}', { dur: compactDuration(sla.ms) })
        : tr('slaRemaining', 'SLA {{dur}} left', { dur: compactDuration(sla.ms) }),
    [tr],
  );

  /**
   * Why the SLA has no due time (ADR-0157 D9): 「日历算不出」 and the reason,
   * from the refusal's code. A code or reason this page does not know reads as
   * a calendar to fix, never as no SLA.
   */
  const slaRefusalLabel = useCallback(
    (refusal: NonNullable<ApprovalRequestRow['sla_due_refusal']>): string => {
      if (refusal.code === 'ERR_WORK_CALENDAR_NOT_MAINTAINED' && refusal.date) {
        return tr('slaCalendarNotMaintained', 'Calendar can\'t compute: not maintained for {{date}}', { date: refusal.date });
      }
      if (refusal.code === 'ERR_WORK_CALENDAR_UNRESOLVED' && refusal.reason === 'not_found' && refusal.calendar) {
        return tr('slaCalendarNotFound', 'Calendar can\'t compute: no calendar "{{calendar}}"', { calendar: refusal.calendar });
      }
      if (refusal.code === 'ERR_WORK_CALENDAR_UNRESOLVED' && refusal.reason === 'no_default') {
        return tr('slaCalendarNoDefault', 'Calendar can\'t compute: no default calendar');
      }
      return tr('slaCalendarUnusable', 'Calendar can\'t compute: fix the calendar in Setup');
    },
    [tr],
  );

  const recordHref = useCallback((r: ApprovalRequestRow): string => {
    const app = appName || 'setup';
    return `/apps/${app}/${encodeURIComponent(r.object_name)}/record/${encodeURIComponent(r.record_id)}`;
  }, [appName]);

  /**
   * The way back a record link carries: this inbox, named as its header names
   * it. The target app stays the inbox's own (`recordHref`); an app whose
   * navigation does not list the record's object (the Account app lists the
   * inbox) otherwise leaves the record page with no way back here.
   */
  const location = useLocation();
  const inboxTitle = tr('title', 'Approvals Inbox');
  const recordLinkState = useMemo(
    () => ({ from: { pathname: `${location.pathname}${location.search}`, label: inboxTitle } }),
    [location.pathname, location.search, inboxTitle],
  );

  /**
   * [objectui#7108] The tombstone copy, resolved once for the whole page from
   * the platform's own `cancel_reason` option label.
   *
   * `deadLabelFor` answers non-null ONLY for a row the platform itself marked
   * `cancelled` + `record_deleted`. ⛔ It must never be widened to a failed
   * lookup: `readability.isUnreadable` (objectui#5211) reports that this viewer
   * cannot read the target and deliberately says nothing about why — the read
   * path fuses "deleted" and "hidden by permissions" on purpose (existence
   * non-disclosure). Rendering a deletion off that answer would tell a viewer
   * their permissions problem is a deletion (objectstack#7345's case), which is
   * a worse claim than the bare id it replaces. The two causes stay separate
   * here exactly as the ruling requires.
   */
  const deadReferenceLabel = useDeadRecordReferenceLabel();
  const deadLabelFor = useCallback(
    (r: ApprovalRequestRow | null | undefined): string | null =>
      (isDeletedRecordReference(r) ? deadReferenceLabel : null),
    [deadReferenceLabel],
  );

  /**
   * [objectui#8631] The cause-free affordance's copy, resolved once for the
   * page, and the predicate that decides which rows get it.
   *
   * It answers non-null only for a reference this viewer's own probe could not
   * resolve AND that carries no snapshot title — the rows that used to degrade
   * to the opaque record id. ⛔ It asserts nothing about WHY: the probe fuses
   * "deleted" and "hidden by permissions" by design, which is exactly what
   * makes it safe to drive cause-free copy off and exactly why it may never
   * drive `deadLabelFor`, whose sentence is the platform's own assertion.
   *
   * `unresolvableLabelFor` is defined below the probe it reads — see
   * `readability`, whose answer it takes verbatim and never widens.
   */
  const unresolvableReferenceLabel = useUnresolvableRecordReferenceLabel();

  // objectstack#36966 — the tab, the filters, the search and the sort live in
  // the address (`approvalsInboxUrlState.ts`), so Back from a request's page,
  // a reload and a copied link reopen the inbox as the reader left it. Every
  // write replaces the history entry: Back leaves the inbox, it never pages
  // through filter flips.
  const [searchParams, setSearchParams] = useSearchParams();
  const search = searchParams.toString();
  const urlState = useMemo(() => parseInboxUrlState(new URLSearchParams(search)), [search]);
  const { tab, status: statusFilter, process: processFilter, object: objectFilter, sort: sortKey } = urlState;
  const writeUrlState = useCallback(
    (patch: Partial<InboxUrlState>) =>
      setSearchParams((prev) => applyInboxUrlState(prev, patch), { replace: true }),
    [setSearchParams],
  );
  const [rows, setRows] = useState<ApprovalRequestRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  /** Unwindowed total on the paginated tabs (null = unpaginated tab). */
  const [total, setTotal] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** "My pending" count, independent of the active tab (badge + bell parity). */
  const [myPendingCount, setMyPendingCount] = useState(0);
  /**
   * objectui#12608 — the pending requests this caller can see in the
   * environment, read only while the "pending" tab is empty: the empty state
   * then says how many are waiting on other approvers. `null` = not read, or
   * the read failed or answered no total; the line is then not drawn.
   */
  const [environmentPendingCount, setEnvironmentPendingCount] = useState<number | null>(null);

  /**
   * objectui#5211 — an approver can be routed a request about a record they
   * cannot read (approver routing goes by position; record visibility is a
   * separate gate). The link below then dead-ends on the record page's
   * "may have been deleted", so it is suppressed for exactly those rows.
   * objectui#11878 adds the approver with no read of the object at all, whose
   * probe the server refuses (403): same link, same suppression.
   *
   * One batched list read per distinct object covers the whole page — see
   * `recordReadability.ts` for the cost model, the fail-open rule, and why
   * nothing here says anything about WHY a target is unreadable.
   */
  const readability = useRecordReadability(rows);

  /**
   * objectui#8631 — the cause-free branch, wired to that same probe.
   *
   * ⛔ The probe's answer is taken exactly as it is reported: `isOutsideRowSet`
   * is true only once the probe has ANSWERED "not in this viewer's row set",
   * and an unknown (unprobed, failed, no data source) target keeps today's
   * rendering because the probe fails open. Nothing here re-asks, re-derives,
   * or narrows what that answer means.
   *
   * objectui#11878: a REFUSED read (403) withholds the link through
   * `isUnreadable` and deliberately not this label — the ruling moves the
   * link alone, so a refused row keeps the reference text it always had.
   */
  const unresolvableLabelFor = useCallback(
    (r: ApprovalRequestRow | null | undefined): string | null =>
      (isUnresolvableRecordReference(r, !!r && readability.isOutsideRowSet(r))
        ? unresolvableReferenceLabel
        : null),
    [readability, unresolvableReferenceLabel],
  );

  /**
   * The figure field each object on screen declares — the first numeric
   * `highlightFields` entry it did not declare `hidden: true` (ADR-0085; see
   * `hiddenFields.ts`). The queue rows, the mobile cards and the amount sort
   * all read it.
   *
   * ⛔ It is keyed BY OBJECT. The queue is N rows spanning K objects, each with
   * its own declarations; every consumer asks with its OWN `object_name`.
   *
   * One cached metadata read per distinct object per mount, `null` (no
   * figure) until it answers.
   */
  const figureObjects = useMemo(
    () => rows.map((t) => t.object_name),
    [rows],
  );
  const figureFields = useInboxFigureFieldByObject(figureObjects);

  // Search + filters. The box keeps its own draft, so a keystroke never waits
  // on the router; the draft reaches the address debounced (`q`). On the
  // paginated tabs (submitted/all) the address's query is the one the server
  // is asked; the pending tab keeps instant client-side matching over its
  // (bounded) personal queue, from the draft. The draft follows the address
  // only on a navigation this page did not write (a link here, Back /
  // Forward), never on a REPLACE, which is this page's own write.
  const [query, setQuery] = useState(urlState.q);
  const navigationType = useNavigationType();
  const [draftLocationKey, setDraftLocationKey] = useState(location.key);
  if (draftLocationKey !== location.key) {
    setDraftLocationKey(location.key);
    if (navigationType !== 'REPLACE') setQuery(urlState.q);
  }
  const serverQuery = tab === 'pending' ? '' : urlState.q;
  // Client-side ordering of the visible rows (#2762 P1-3), `sortKey` above.
  // Default keeps the server's newest-first; the others let a reviewer triage
  // by wait time or by the decision-relevant amount.
  const setStatusFilter = useCallback((v: string) => writeUrlState({ status: v }), [writeUrlState]);
  const setProcessFilter = useCallback((v: string) => writeUrlState({ process: v }), [writeUrlState]);
  const setObjectFilter = useCallback((v: string) => writeUrlState({ object: v }), [writeUrlState]);
  const setSortKey = useCallback((v: InboxSort) => writeUrlState({ sort: v }), [writeUrlState]);

  // Bulk selection (only meaningful on "pending" tab where the user can act)
  const [selectedRowIds, setSelectedRowIds] = useState<Set<string>>(new Set());
  const [bulkRunning, setBulkRunning] = useState(false);
  /**
   * The failed rows the "Show all" dialog lists, each with the refusal's
   * reason. A toast carries the first few; its "Show all" action puts ITS OWN
   * run's list here and opens the dialog, so a toast still on screen after a
   * later run never shows that later run's rows (or an empty list).
   */
  const [bulkFailures, setBulkFailures] = useState<BulkFailure[]>([]);
  const [bulkFailuresOpen, setBulkFailuresOpen] = useState(false);
  /**
   * The partial-failure toasts this page raised and has not seen dismissed.
   * They stay until dismissed, and their action opens this page's dialog, so
   * they leave with the page.
   */
  const bulkFailureToasts = useRef(new Set<string | number>());
  /**
   * Whether this page is still mounted. A bulk run keeps going after the user
   * leaves; when it settles it must not touch this page's state, and its
   * toast's action must not open this page's dialog — nothing would show.
   */
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    const raised = bulkFailureToasts.current;
    return () => {
      mounted.current = false;
      for (const id of raised) toast.dismiss(id);
    };
  }, []);
  // A bulk run, this page's or one an earlier inbox started, settled while
  // this page is mounted: reload its list and badge (objectstack#37548).
  const reloadAfterBulkRun = useRef<() => void>(() => {});
  useEffect(() => {
    const listener = () => reloadAfterBulkRun.current();
    bulkRunSettledListeners.add(listener);
    return () => { bulkRunSettledListeners.delete(listener); };
  }, []);
  // A run that settled after the inbox unmounted handed its failed rows back
  // through the navigation its toast's "Show all" made: open the dialog on
  // them once per navigation, then drop them from the history entry so a
  // reload or Back does not open it again.
  const handedFailures = handedBulkFailures(location.state);
  const [handedKey, setHandedKey] = useState<string | null>(null);
  if (handedFailures && handedKey !== location.key) {
    setHandedKey(location.key);
    setBulkFailures(handedFailures);
    setBulkFailuresOpen(true);
  }
  const handedRows = handedFailures !== null;
  useEffect(() => {
    if (!handedRows) return;
    const rest = { ...(location.state as Record<string, unknown>) };
    delete rest[BULK_FAILURES_STATE_KEY];
    navigate(
      { pathname: location.pathname, search: location.search, hash: location.hash },
      { replace: true, state: Object.keys(rest).length > 0 ? rest : null },
    );
  }, [handedRows, location, navigate]);

  // Inline decision confirmations (row-level quick action / mobile card /
  // keyboard). BOTH decisions confirm before executing (#2762 P0-2): the
  // right-edge icons are small, easy to misclick, and a decision is
  // irreversible — one stray click must never finalize a request. Which row a
  // confirmation is for, and the Reject reason, live in `InlineDecisionDialogs`
  // (objectstack#29070), so opening one does not re-render the list.
  const decisionDialogs = useRef<InlineDecisionDialogsHandle>(null);
  const openApprove = useCallback((r: ApprovalRequestRow) => decisionDialogs.current?.openApprove(r), []);
  const openReject = useCallback((r: ApprovalRequestRow) => decisionDialogs.current?.openReject(r), []);
  const [inlineActing, setInlineActing] = useState<string | null>(null);
  // Phone sizing (objectstack#29070): below 768 px the inbox's own controls
  // take the 44 px touch height — Button's `lg` size, and `h-11` on the
  // controls that have no size prop.
  const isMobile = useIsMobile();
  const controlHeight = isMobile ? 'h-11' : 'h-8';
  const tabTouch = cn(isMobile && 'min-h-11 min-w-11');
  const [bulkRejectComment, setBulkRejectComment] = useState('');

  // Keyboard row focus
  const [focusIndex, setFocusIndex] = useState<number>(-1);

  useEffect(() => {
    if (query === urlState.q) return;
    const t = window.setTimeout(() => writeUrlState({ q: query }), 350);
    return () => window.clearTimeout(t);
  }, [query, urlState.q, writeUrlState]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      let requests: ApprovalRequestRow[] = [];
      if (tab === 'pending') {
        // ONE request with every identity — the server matches ANY of them.
        requests = identities.length
          ? (await approvalsApi.listRequests({ status: 'pending', approverId: identities })).data
          : [];
        setMyPendingCount(requests.length);
        setTotal(null);
        // objectui#12608 — the caller's pending list is empty, so ONE count
        // query asks how many pending requests the environment holds. Paged
        // (`limit`), so the server answers `total`; it counts under the same
        // visibility as the "all" tab's own read, so the number never names a
        // request the caller cannot open from there, and every request it
        // counts waits on someone else. A failed read draws no line.
        setEnvironmentPendingCount(null);
        if (requests.length === 0) {
          approvalsApi.listRequests({ status: 'pending', limit: 1, offset: 0 })
            .then(res => setEnvironmentPendingCount(typeof res.total === 'number' ? res.total : null))
            .catch(() => { /* the line is best-effort: no count, no line */ });
        }
      } else {
        const pageParams = {
          q: serverQuery || undefined,
          status: statusFilter !== 'all' ? statusFilter : undefined,
          limit: PAGE_SIZE,
          offset: 0,
        };
        if (tab === 'submitted') {
          const submitterId = user?.id;
          if (submitterId) {
            const res = await approvalsApi.listRequests({ submitterId, ...pageParams });
            requests = res.data;
            setTotal(res.total ?? res.data.length);
          } else {
            requests = [];
            setTotal(0);
          }
        } else {
          const res = await approvalsApi.listRequests(pageParams);
          requests = res.data;
          setTotal(res.total ?? res.data.length);
        }
        // Keep the badge honest while browsing other tabs.
        if (identities.length) {
          approvalsApi.listRequests({ status: 'pending', approverId: identities })
            .then(res => setMyPendingCount(res.data.length))
            .catch(() => { /* badge refresh is best-effort */ });
        }
      }
      // Newest first — submitted_at falls back to created_at for legacy rows.
      requests.sort((a, b) => (submittedAt(b) || '').localeCompare(submittedAt(a) || ''));
      setRows(requests);
    } catch (err: any) {
      setError(err?.message || String(err));
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [tab, identities, user?.id, serverQuery, statusFilter]);

  useEffect(() => { void load(); }, [load]);

  /** Append the next server page (paginated tabs only). */
  const loadMore = useCallback(async () => {
    if (tab === 'pending' || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await approvalsApi.listRequests({
        submitterId: tab === 'submitted' ? user?.id ?? undefined : undefined,
        q: serverQuery || undefined,
        status: statusFilter !== 'all' ? statusFilter : undefined,
        limit: PAGE_SIZE,
        offset: rows.length,
      });
      setRows(prev => {
        const seen = new Set(prev.map(r => r.id));
        return [...prev, ...res.data.filter(r => !seen.has(r.id))];
      });
      if (res.total != null) setTotal(res.total);
    } catch (err: any) {
      toast.error(humanizeError(err, tr('loadFailed', 'Failed to load request')));
    } finally {
      setLoadingMore(false);
    }
  }, [tab, loadingMore, user?.id, serverQuery, statusFilter, rows.length, humanizeError, tr]);

  /**
   * Pick the actor id to send with approve/reject.
   *   1. Manual override (admin-only textbox), useful when acting as a
   *      position like `position:sales_manager`.
   *   2. First identity that intersects `pending_approvers`.
   *   3. User id fallback.
   */
  const refreshBadge = useCallback(() => {
    if (!identities.length) return;
    approvalsApi.listRequests({ status: 'pending', approverId: identities })
      .then(res => setMyPendingCount(res.data.length))
      .catch(() => { /* best-effort */ });
  }, [identities]);
  useEffect(() => {
    reloadAfterBulkRun.current = () => {
      void load();
      refreshBadge();
    };
  }, [load, refreshBadge]);

  /** Unique process labels present in current rows. */
  const rowProcesses = useMemo(() => {
    const set = new Set<string>();
    for (const r of rows) set.add(processLabel(r));
    return Array.from(set).sort();
  }, [rows]);

  /**
   * Unique objects present in current rows: filtered by machine name, shown by
   * the label the row serves, which the approvals door picks in the reader's
   * language (objectstack#26883).
   */
  const rowObjects = useMemo(() => {
    const byName = new Map<string, string>();
    for (const r of rows) if (r.object_name && !byName.has(r.object_name)) byName.set(r.object_name, objectDisplay(r));
    return Array.from(byName, ([value, label]) => ({ value, label }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [rows]);

  /**
   * The filter dropdowns: the rows' own values, and the filter in force when no
   * loaded row carries it (objectstack#36966). On the paginated tabs the rows
   * are the pages loaded so far, so a filter the address names can sit past
   * them; the dropdown still shows it, and the reader can see and clear it.
   * An object no loaded row labels is shown by its machine name.
   */
  const processOptions = useMemo(
    () => (processFilter !== 'all' && !rowProcesses.includes(processFilter)
      ? [...rowProcesses, processFilter].sort()
      : rowProcesses),
    [rowProcesses, processFilter],
  );
  const objectOptions = useMemo(
    () => (objectFilter !== 'all' && !rowObjects.some((o) => o.value === objectFilter)
      ? [...rowObjects, { value: objectFilter, label: objectFilter }].sort((a, b) => a.label.localeCompare(b.label))
      : rowObjects),
    [rowObjects, objectFilter],
  );

  /**
   * objectstack#36966 — a process or object the address names (Back, a
   * reload, a copied link) is data, not a fixed vocabulary, so it is checked
   * against the rows: once, at the first load that answers rows. Only when
   * those rows are the WHOLE answer — the pending tab, which is unpaginated,
   * or a paginated tab whose first load holds every row (`total`) — does a
   * value none of them carries read as "all" and leave the address. A value
   * past the first page of a paginated tab is kept (see the dropdowns above).
   * A filter picked from the dropdowns is never second-guessed.
   */
  const seedFiltersChecked = useRef(false);
  useEffect(() => {
    if (seedFiltersChecked.current || loading || error || rows.length === 0) return;
    seedFiltersChecked.current = true;
    const wholeAnswer = tab === 'pending' || total === null || rows.length >= total;
    if (!wholeAnswer) return;
    const patch: Partial<InboxUrlState> = {};
    if (processFilter !== 'all' && !rowProcesses.includes(processFilter)) patch.process = 'all';
    if (objectFilter !== 'all' && !rowObjects.some((o) => o.value === objectFilter)) patch.object = 'all';
    if (patch.process || patch.object) writeUrlState(patch);
  }, [loading, error, rows.length, tab, total, processFilter, rowProcesses, objectFilter, rowObjects, writeUrlState]);

  // objectstack#29070: the list follows the search box at a deferred
  // priority, so a keystroke repaints the box first and the rows after,
  // interruptibly. With the rows memoised below (`rowFaces`), a keystroke on
  // a phone at 4× CPU no longer blocks for the whole list's render.
  const deferredQuery = useDeferredValue(query);

  /** Client-side filtered + sorted rows shown in table. */
  const filteredRows = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    const matched = rows.filter(r => {
      if (processFilter !== 'all' && processLabel(r) !== processFilter) return false;
      if (objectFilter !== 'all' && r.object_name !== objectFilter) return false;
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      // Paginated tabs: the server already applied the free-text query
      // (incl. record titles via the payload snapshot) — re-filtering here
      // against a narrower client haystack would drop valid matches.
      if (tab !== 'pending') return true;
      if (!q) return true;
      const hay = [
        r.process_name, r.process_label, r.step_label, r.object_name, r.object_label,
        r.record_id, r.record_title, r.submitter_id, r.submitter_name,
        ...(r.pending_approvers || []),
      ].filter(Boolean).join(' ').toLowerCase();
      return hay.includes(q);
    });
    if (sortKey === 'recent') return matched; // server order is already newest-first
    const sorted = [...matched];
    if (sortKey === 'amount') {
      // Highest figure first; rows without a figure sink to the bottom
      // (keeping their relative newest-first order).
      //
      // The queue orders on exactly the figure it renders: an object that
      // declares no figure, or whose figure would be a field it declares
      // `hidden: true`, has none HERE either — an ordering IS a disclosure of
      // relative magnitude. Each row is asked about its own object.
      sorted.sort((a, b) => {
        const av = declaredFigureEntry(a, figureFields.forObject(a.object_name), displayLocale)?.value;
        const bv = declaredFigureEntry(b, figureFields.forObject(b.object_name), displayLocale)?.value;
        if (av == null && bv == null) return 0;
        if (av == null) return 1;
        if (bv == null) return -1;
        return bv - av;
      });
    } else {
      // Oldest first — flip the newest-first submitted timestamp.
      sorted.sort((a, b) => (submittedAt(a) || '').localeCompare(submittedAt(b) || ''));
    }
    return sorted;
  }, [rows, deferredQuery, processFilter, objectFilter, statusFilter, tab, sortKey, figureFields, displayLocale]);

  /**
   * Open a request on its page (objectui#12484): the page objectstack serves
   * for it, on the standard record route. A navigation, so Back returns to the
   * queue with its tab, filters and scroll as they were.
   *
   * objectstack#35412 — a row opens in the app the inbox is mounted in: the
   * inbox an app's navigation draws is that app's, and the reader stays in it
   * (its name, its sidebar, its path). The record card on the request page
   * still links the record under the app that owns it. Only an inbox with no
   * app segment asks `requestPagePath`, as the deep link does for the opens
   * that come from no app (Home, a notification, an email).
   *
   * objectstack#34586 — from 「待我审批」 the page is handed the queue as this
   * list shows it, filtered and sorted (`approvalQueueState`): its top bar
   * draws 「第 N 条，共 M 条」 with ↓ ↑ and `j` / `k` over it, and a decision
   * that takes the request out of the queue opens the next one. The other
   * tabs list requests the reader is not deciding, so they hand no queue.
   *
   * objectstack#36966 — a search typed and not yet written to the address
   * (the write is debounced) is written first, into the inbox's own entry, so
   * Back returns to it too.
   */
  const openRequest = useCallback(
    (r: ApprovalRequestRow) => {
      let inboxSearch = location.search;
      if (query !== urlState.q) {
        const next = applyInboxUrlState(searchParams, { q: query });
        setSearchParams(next, { replace: true });
        const flushed = next.toString();
        inboxSearch = flushed ? `?${flushed}` : '';
      }
      navigate(
        appName
          ? `/apps/${appName}/${APPROVAL_REQUEST_OBJECT}/record/${encodeURIComponent(r.id)}`
          : requestPagePath(
              Array.isArray(metadataApps) ? (metadataApps as Record<string, unknown>[]) : undefined,
              r.object_name,
              appName,
              r.id,
            ),
        tab === 'pending'
          ? {
              state: approvalQueueState(
                { pathname: `${location.pathname}${inboxSearch}`, label: inboxTitle },
                filteredRows.map((row) => row.id),
              ),
            }
          : undefined,
      );
    },
    [
      navigate, appName, metadataApps, tab, location.pathname, location.search, inboxTitle, filteredRows,
      query, urlState.q, searchParams, setSearchParams,
    ],
  );

  // Reset selection when underlying filtered list changes (avoid acting on hidden rows).
  useEffect(() => {
    if (selectedRowIds.size === 0) return;
    const visible = new Set(filteredRows.map(r => r.id));
    let changed = false;
    const next = new Set<string>();
    for (const id of selectedRowIds) {
      if (visible.has(id)) next.add(id);
      else changed = true;
    }
    if (changed) setSelectedRowIds(next);
  }, [filteredRows, selectedRowIds]);

  // Clamp keyboard focus to the visible list.
  useEffect(() => {
    if (focusIndex >= filteredRows.length) setFocusIndex(filteredRows.length - 1);
  }, [filteredRows.length, focusIndex]);

  const isActionable = useCallback((r: ApprovalRequestRow): boolean => {
    if (r.status !== 'pending') return false;
    // objectstack#47665 — on a step left to the approvers it names, somebody it waits on may have only to hand it on.
    if (r.viewer?.named_approvers_only === true && r.viewer.can_act === false) return false;
    const idSet = new Set(identities);
    return (r.pending_approvers || []).some(a => idSet.has(a));
  }, [identities]);

  /**
   * #2829 / framework#3447: a node that declares decision outputs expects the
   * approver to fill them — only the declared-action dialog on the request's
   * page (its decision panel's `DeclaredActionsBar`) collects them, so the
   * quick paths (inline a/r, hover buttons, bulk) must not decide
   * such a request: a quick approve would silently hand the flow nothing and
   * the next stage's expression approver would resolve an empty slate.
   */
  const needsDecisionInputs = useCallback((r: ApprovalRequestRow): boolean =>
    Array.isArray(r.decision_outputs) && r.decision_outputs.length > 0, []);

  /** Quick-decidable = actionable AND no declared decision outputs (#2829). */
  const quickDecidable = useCallback((r: ApprovalRequestRow): boolean =>
    isActionable(r) && !needsDecisionInputs(r), [isActionable, needsDecisionInputs]);

  /**
   * Rows the user is actually allowed to bulk-act on:
   * status=pending AND one of the user's identities is in pending_approvers
   * AND the node declares no decision outputs (#2829 — those need the request
   * page's dialog; they surface in the bulk bar as skipped).
   */
  const actionableSelectedRows = useMemo(
    () => filteredRows.filter(r => selectedRowIds.has(r.id) && quickDecidable(r)),
    [filteredRows, selectedRowIds, quickDecidable],
  );

  const allFilteredSelectable = useMemo(() => filteredRows.filter(r => r.status === 'pending'), [filteredRows]);
  const allSelected =
    allFilteredSelectable.length > 0 &&
    allFilteredSelectable.every(r => selectedRowIds.has(r.id));

  const toggleAll = useCallback(() => {
    setSelectedRowIds(prev => {
      if (allSelected) return new Set();
      const next = new Set(prev);
      for (const r of allFilteredSelectable) next.add(r.id);
      return next;
    });
  }, [allSelected, allFilteredSelectable]);

  const toggleRow = useCallback((id: string) => {
    setSelectedRowIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }, []);

  /**
   * Bulk approve / reject the actionable selection. Runs sequentially for
   * clear progress; failures are reported per record, not just as a count.
   */
  const runBulk = useCallback(async (kind: 'approve' | 'reject', comment?: string) => {
    const targets = actionableSelectedRows;
    if (targets.length === 0) return;
    // Where this run started: a run that settles after the user left hands
    // its failed rows back to this inbox from here.
    const inboxPath = `${location.pathname}${location.search}`;
    setBulkRunning(true);
    let ok = 0;
    const failures: BulkFailure[] = [];
    for (const r of targets) {
      const pending = new Set(r.pending_approvers || []);
      const actor = identities.find(i => pending.has(i)) || user?.id || '';
      try {
        const fn = kind === 'approve' ? approvalsApi.approve : approvalsApi.reject;
        await fn(r.id, { actor_id: actor, ...decisionComment(comment) });
        ok++;
      } catch (err: any) {
        // Each failure keeps its refusal's own text, read the way the
        // single-row Approve reads it (`userMessage` first, else the page's
        // generic line) — a bare title says which row, never why.
        failures.push({
          id: r.id,
          title: r.record_title || formatIdentity(r.record_id),
          reason: humanizeError(err, tr('actionFailed', 'Action failed')),
        });
      }
    }
    // The user may have left while the run was going: an unmounted page's
    // state is not touched. The list and badge reload in whichever inbox is
    // mounted now (`announceBulkRunSettled`), this one or a fresh one.
    const live = mounted.current;
    if (live) {
      setBulkRunning(false);
      setSelectedRowIds(new Set());
    }
    if (failures.length === 0) {
      toast.success(kind === 'approve'
        ? tr('bulkApproved', 'Approved {{count}} requests', { count: ok })
        : tr('bulkRejected', 'Rejected {{count}} requests', { count: ok }));
    } else {
      const lines = failures.slice(0, BULK_FAILURES_IN_TOAST).map(f =>
        tr('bulkFailureLine', '{{title}}: {{reason}}', { title: f.title, reason: f.reason }));
      const overflow = failures.length > BULK_FAILURES_IN_TOAST;
      // The toast stays until dismissed: a row per line with its reason is
      // more than a few seconds' reading, and the overflow's "Show all" must
      // not time out.
      const toastId = toast.error(tr('bulkPartialSummary', '{{ok}} succeeded, {{fail}} failed', { ok, fail: failures.length }), {
        description: lines.join('\n'),
        classNames: { description: 'whitespace-pre-line' },
        duration: Infinity,
        closeButton: true,
        onDismiss: () => { bulkFailureToasts.current.delete(toastId); },
        // More failures than the toast shows: the rest are one click away.
        // The action closes over THIS run's list, never the page's latest.
        // A run that settled after the page unmounted raises a toast the
        // page never sees dismissed, so its action cannot open the gone
        // page's dialog: it goes back to the inbox the run started on and
        // hands the list over (`BULK_FAILURES_STATE_KEY`).
        ...(overflow
          ? {
              action: {
                label: tr('bulkFailuresShowAll', 'Show all ({{n}})', { n: failures.length }),
                onClick: live
                  ? () => {
                      setBulkFailures(failures);
                      setBulkFailuresOpen(true);
                    }
                  : () => {
                      navigate(inboxPath, { state: { [BULK_FAILURES_STATE_KEY]: failures } });
                    },
              },
            }
          : {}),
      });
      if (live && toastId != null) bulkFailureToasts.current.add(toastId);
    }
    announceBulkRunSettled();
  }, [
    actionableSelectedRows, identities, user?.id, humanizeError, tr,
    location.pathname, location.search, navigate,
  ]);

  /** Confirmed row-level approve (from the shared dialog). */
  const inlineApprove = useCallback(async (r: ApprovalRequestRow) => {
    const pending = new Set(r.pending_approvers || []);
    const actor = identities.find(i => pending.has(i)) || user?.id || '';
    setInlineActing(r.id);
    try {
      const res = await approvalsApi.approve(r.id, { actor_id: actor });
      toast.success(res.finalized
        ? tr('inlineApproved', 'Approved "{{title}}"', { title: r.record_title || formatIdentity(r.record_id) })
        : tr('approvedWaiting', 'Approved — waiting on the remaining approvers'));
      void load();
      refreshBadge();
      announceRequestsDecided();
    } catch (err: any) {
      toast.error(humanizeError(err, tr('actionFailed', 'Action failed')));
    } finally {
      setInlineActing(null);
    }
  }, [identities, user?.id, load, refreshBadge, humanizeError, tr]);

  /** Confirmed row-level reject (from the shared dialog). */
  const inlineReject = useCallback(async (r: ApprovalRequestRow, comment: string) => {
    const pending = new Set(r.pending_approvers || []);
    const actor = identities.find(i => pending.has(i)) || user?.id || '';
    setInlineActing(r.id);
    try {
      await approvalsApi.reject(r.id, { actor_id: actor, ...decisionComment(comment) });
      toast.success(tr('inlineRejected', 'Rejected "{{title}}"', { title: r.record_title || formatIdentity(r.record_id) }));
      void load();
      refreshBadge();
      announceRequestsDecided();
    } catch (err: any) {
      toast.error(humanizeError(err, tr('actionFailed', 'Action failed')));
    } finally {
      setInlineActing(null);
    }
  }, [identities, user?.id, load, refreshBadge, humanizeError, tr]);

  // ── Keyboard flow: j/k move · Enter open · x select · a approve · r reject ──
  const filteredRef = useRef(filteredRows);
  filteredRef.current = filteredRows;
  const focusRef = useRef(focusIndex);
  focusRef.current = focusIndex;

  const pageRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // objectstack#46474 — held whole in the app's Design mode: no key decides either.
      if (pageRef.current?.closest('[inert]')) return;
      const el = e.target as HTMLElement | null;
      const tag = el?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el?.isContentEditable) return;
      if (document.querySelector('[role="alertdialog"]')) return; // a dialog owns the keyboard
      const list = filteredRef.current;
      if (!list.length) return;
      const idx = focusRef.current;

      if (e.key === 'j' || e.key === 'ArrowDown') {
        e.preventDefault();
        setFocusIndex(Math.min(idx + 1, list.length - 1));
      } else if (e.key === 'k' || e.key === 'ArrowUp') {
        e.preventDefault();
        setFocusIndex(Math.max(idx - 1, 0));
      } else if (e.key === 'Enter' && idx >= 0 && list[idx]) {
        e.preventDefault();
        openRequest(list[idx]);
      } else if ((e.key === 'x' || e.key === ' ') && idx >= 0 && list[idx] && tab === 'pending') {
        e.preventDefault();
        toggleRow(list[idx].id);
      } else if (e.key === 'a' && idx >= 0 && list[idx] && quickDecidable(list[idx])) {
        e.preventDefault();
        openApprove(list[idx]);
      } else if (e.key === 'r' && idx >= 0 && list[idx] && quickDecidable(list[idx])) {
        e.preventDefault();
        openReject(list[idx]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [tab, openRequest, toggleRow, quickDecidable, openApprove, openReject]);

  /**
   * The rows, both faces: the desktop table and the phone cards.
   *
   * objectstack#29070: memoised on what the rows read, so a render the rows
   * do not depend on — a keystroke in the search box before the deferred
   * filter catches up, a filter popover opening, a toast — reuses them instead
   * of re-rendering every row. At 200 rows on a phone at 4× CPU that render
   * was a 300–500 ms long task per keystroke.
   */
  const rowFaces = useMemo(() => (
    <>
      {/* Desktop table */}
      <Card className="hidden md:block">
        <CardContent className="p-0">
          {/* objectui#12708 — wider than the panel, the table scrolls
              in the shared overflow box: a right-edge shadow while
              columns remain to the right, its scrollbar on hover. */}
          {/* objectui#12816 — `seam="pinned"`: the shadow moves from
              the box's edge to the pinned Approve / Reject cells. */}
          <HorizontalOverflowBox seam="pinned" outerClassName="rounded-lg overflow-hidden" data-testid="approvals-inbox-table-scroller">
          <Table containerClassName="overflow-visible">
            <TableHeader>
              <TableRow>
                {tab === 'pending' && (
                  <TableHead className="w-10">
                    <Checkbox
                      checked={allSelected}
                      onCheckedChange={toggleAll}
                      aria-label={tr('selectAll', 'Select all')}
                      disabled={allFilteredSelectable.length === 0}
                    />
                  </TableHead>
                )}
                {/* Column widths rebalanced (#2762 P2): the Record is the
                    primary content so it gets the widest share, the
                    Request a moderate one, and Status/Submitted fixed
                    widths so they never crowd — instead of the browser
                    spreading five auto columns evenly and leaving 审批事项
                    over-wide next to a cramped 状态. */}
                {/* objectstack#37534 — the three text columns (Request,
                    Record, Requester) WRAP instead of holding one line, and
                    the minimum widths below add up to less than a 928 px
                    card: from there up the table fits, and the pinned
                    Approve / Reject column covers no other column at rest.
                    Narrower, the table scrolls under the pin (#12708).
                    objectstack#44743 — each text column carries a minimum:
                    Chinese text can break between any two characters, so
                    without one a narrow card shrinks the column to a single
                    character per line instead of scrolling.
                    `e2e/approvals-inbox-desktop-columns-37534.spec.ts`
                    measures both in Chromium. */}
                <TableHead className="w-[22%] min-w-48">{tr('colRequest', 'Request')}</TableHead>
                {/* objectui#12816 — the Record cells are `max-w-0` (below),
                    so this floor is the column's only minimum: enough to
                    tell one record from the next at 1024 px, however long
                    the titles are. */}
                <TableHead className="w-[30%] min-w-40">{tr('colRecord', 'Record')}</TableHead>
                <TableHead className="w-[16%] min-w-28">{tr('colRequester', 'Requester')}</TableHead>
                <TableHead className="w-[110px] min-w-[96px] whitespace-nowrap">{tr('colStatus', 'Status')}</TableHead>
                <TableHead className="w-[132px]">{tr('colWaiting', 'Submitted')}</TableHead>
                <TableHead className={cn('w-px whitespace-nowrap', PINNED_ACTIONS_CLASSES, 'after:bg-muted/50')} aria-label={tr('colActions', 'Actions')} />
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredRows.map((r, i) => (
                <TableRow
                  key={r.id}
                  className={cn(
                    'group cursor-pointer hover:bg-accent/50',
                    focusIndex === i && 'ring-2 ring-inset ring-ring bg-accent/30',
                  )}
                  onClick={() => { setFocusIndex(i); openRequest(r); }}
                >
                  {tab === 'pending' && (
                    <TableCell className="w-10" onClick={(e) => e.stopPropagation()}>
                      <Checkbox
                        checked={selectedRowIds.has(r.id)}
                        onCheckedChange={() => toggleRow(r.id)}
                        disabled={r.status !== 'pending'}
                        aria-label={tr('selectRow', 'Select request')}
                      />
                    </TableCell>
                  )}
                  <TableCell><RequestCell r={r} tr={tr} /></TableCell>
                  {/* objectui#12816 — `max-w-0` takes the record title's
                      width out of the auto-layout table's column sizing,
                      so a long title wraps to two lines and is then
                      clamped (full text in its `title`, objectstack#37534)
                      instead of widening the table. */}
                  <TableCell className="max-w-0">
                    <RecordCell
                      r={r}
                      // A known-dead reference needs no probe: there is
                      // nothing to link to, and the probe is async and
                      // fails open, so leaving it to answer would render
                      // a live-looking link for the first paint.
                      href={deadLabelFor(r) !== null || readability.isUnreadable(r) ? null : recordHref(r)}
                      linkState={recordLinkState}
                      figureField={figureFields.forObject(r.object_name)}
                      deadLabel={deadLabelFor(r)}
                      unresolvableLabel={unresolvableLabelFor(r)}
                    />
                  </TableCell>
                  <TableCell>
                    {isSystemSubmitter(r) ? (
                      // Flow-/system-initiated: name the origin instead of a
                      // bare person icon + "—" (#2762 P1-4).
                      <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
                        <Workflow className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate italic">{tr('flowOrigin', 'Flow-initiated')}</span>
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center gap-1.5 text-sm">
                        <UserIcon className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                        <span className="min-w-0 break-words" title={r.submitter_name ? undefined : r.submitter_id || undefined}>{submitterDisplay(r)}</span>
                        {tab !== 'submitted' && r.viewer?.is_submitter === true && (
                          <SelfSubmittedBadge label={tr('submittedByYou', 'You submitted this')} />
                        )}
                      </div>
                    )}
                  </TableCell>
                  <TableCell><StatusBadge status={r.status} label={statusLabel(r.status)} /></TableCell>
                  <TableCell
                    className={cn('text-xs whitespace-nowrap', agingClass(r, now))}
                    title={formatStamp(submittedAt(r), displayLocale)}
                  >
                    <Clock className="h-3 w-3 inline me-1" />
                    {formatRelative(submittedAt(r))}
                    {r.status === 'pending' && (() => {
                      const sla = slaState(r.sla_due_at, now);
                      if (!sla && r.sla_due_refusal) {
                        // ADR-0157 D9: the working calendar cannot count the
                        // deadline, so the request waits; say why in its place.
                        return (
                          <div className="mt-0.5 text-xs font-medium text-amber-700 dark:text-amber-400">
                            {slaRefusalLabel(r.sla_due_refusal)}
                          </div>
                        );
                      }
                      return sla ? (
                        <div className={cn(
                          'mt-0.5 text-xs font-medium',
                          sla.overdue ? 'text-red-600 dark:text-red-400' : 'text-muted-foreground',
                        )}>
                          {slaLabel(sla)}
                        </div>
                      ) : null;
                    })()}
                  </TableCell>
                  <TableCell
                    className={cn(
                      'w-px whitespace-nowrap',
                      PINNED_ACTIONS_CLASSES,
                      // The focused row's inset ring is drawn by the row,
                      // under this opaque cell: the cell redraws the ring's
                      // top, end and bottom edges itself.
                      focusIndex === i
                        ? 'after:bg-accent/30 after:opacity-100 in-[tr:hover]:after:bg-accent/50 shadow-[inset_0_2px_0_var(--color-ring),inset_-2px_0_0_var(--color-ring),inset_0_-2px_0_var(--color-ring)] rtl:shadow-[inset_0_2px_0_var(--color-ring),inset_2px_0_0_var(--color-ring),inset_0_-2px_0_var(--color-ring)]'
                        : 'after:bg-accent/50',
                    )}
                  >
                    <InlineActions
                      r={r}
                      actionable={isActionable(r)}
                      busy={inlineActing === r.id}
                      needsInputs={needsDecisionInputs(r)}
                      tr={tr}
                      onApprove={openApprove}
                      onReject={openReject}
                      onHandOn={openRequest}
                    />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          </HorizontalOverflowBox>
        </CardContent>
      </Card>

      {/* Mobile cards */}
      <div className="md:hidden space-y-2">
        {filteredRows.map((r) => (
          <Card key={r.id} className="cursor-pointer active:bg-accent/50 [content-visibility:auto] [contain-intrinsic-size:auto_9rem]" onClick={() => openRequest(r)}>
            <CardContent className="p-3 space-y-1.5">
              <div className="flex items-start justify-between gap-2">
                <div className="font-medium text-sm truncate">{processLabel(r)}</div>
                <StatusBadge status={r.status} label={statusLabel(r.status)} />
              </div>
              {/* objectui#7108: same tombstone as the desktop row —
                  the mobile card renders the SAME reference for the
                  same request, so fixing only the table would leave
                  the bare id on every phone. */}
              {/* objectui#8631: and the same cause-free affordance as
                  the desktop row. This card used to consult NO probe at
                  all, so a phone kept the opaque id after the table had
                  stopped showing it — the dead end moved viewport, not
                  away. */}
              {(() => {
                const deadLabel = deadLabelFor(r);
                const unresolvableLabel = unresolvableLabelFor(r);
                return (
                  <div className="text-sm truncate">
                    {deadLabel !== null ? (
                      <span className="italic text-muted-foreground">{deadLabel}</span>
                    ) : unresolvableLabel !== null ? (
                      <span className="italic text-muted-foreground">{unresolvableLabel}</span>
                    ) : (
                      r.record_title || formatIdentity(r.record_id)
                    )}
                    <span className="text-muted-foreground text-xs ms-1.5 [unicode-bidi:isolate]">{objectDisplay(r)}</span>
                    {deadLabel !== null && r.record_title && (
                      <span className="text-muted-foreground text-xs ms-1.5 [unicode-bidi:isolate]">· {r.record_title}</span>
                    )}
                    {(() => {
                      // This row's OWN object decides.
                      const amount = declaredFigureEntry(r, figureFields.forObject(r.object_name), displayLocale);
                      return amount ? (
                        <span className="text-xs ms-1.5 [unicode-bidi:isolate] font-medium" title={amount.label}>· {amount.display}</span>
                      ) : null;
                    })()}
                  </div>
                );
              })()}
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                {isSystemSubmitter(r) ? (
                  <span className="inline-flex items-center gap-1 truncate italic">
                    <Workflow className="h-3 w-3" />{tr('flowOrigin', 'Flow-initiated')}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 truncate">
                    <UserIcon className="h-3 w-3" />{submitterDisplay(r)}
                    {tab !== 'submitted' && r.viewer?.is_submitter === true && (
                      <SelfSubmittedBadge label={tr('submittedByYou', 'You submitted this')} />
                    )}
                  </span>
                )}
                <span className={cn('inline-flex items-center gap-1 whitespace-nowrap', agingClass(r, now))}>
                  <Clock className="h-3 w-3" />{formatRelative(submittedAt(r))}
                </span>
              </div>
              {(isActionable(r) || mayOnlyHandOn(r)) && (
                // #2829: outputs-declaring requests decide only via the
                // request page's dialog — quick buttons disable with the hint.
                <div
                  className="flex gap-2 pt-1"
                  onClick={(e) => e.stopPropagation()}
                  title={isActionable(r) && needsDecisionInputs(r)
                    ? tr('needsDecisionInputs', 'This approval collects decision outputs — open it to decide.')
                    : undefined}
                >
                  {/* objectstack#29070: the phone card's decision
                      buttons take the 44 px `lg` size (they were
                      28 px); `px-3` keeps two side by side. */}
                  {isActionable(r) ? (
                    <>
                      <Button size="lg" className="flex-1 px-3" disabled={inlineActing === r.id || needsDecisionInputs(r)} onClick={() => openApprove(r)}>
                        <CheckCircle2 className="h-3.5 w-3.5 me-1" />{tr('approve', 'Approve')}
                      </Button>
                      <Button
                        size="lg" variant="outline" className="flex-1 px-3 border-destructive text-destructive"
                        disabled={inlineActing === r.id || needsDecisionInputs(r)} onClick={() => openReject(r)}
                      >
                        <XCircle className="h-3.5 w-3.5 me-1" />{tr('reject', 'Reject')}
                      </Button>
                    </>
                  ) : (
                    <Button size="lg" variant="outline" className="w-full px-3" onClick={() => openRequest(r)}>
                      <UserPlus className="h-3.5 w-3.5 me-1" />{tr('reassignBtn', 'Reassign')}
                    </Button>
                  )}
                </div>
              )}
            </CardContent>
          </Card>
        ))}
      </div>
    </>
  ), [
    tab, allSelected, toggleAll, allFilteredSelectable, tr, filteredRows, focusIndex, openRequest,
    selectedRowIds, toggleRow, deadLabelFor, readability, recordHref, recordLinkState, figureFields,
    unresolvableLabelFor, statusLabel, now, displayLocale, formatRelative, isActionable, inlineActing,
    needsDecisionInputs, openApprove, openReject, slaLabel, slaRefusalLabel,
  ]);

  const hasFilters = !!query || processFilter !== 'all' || objectFilter !== 'all' || statusFilter !== 'all';

  const onTabChange = (v: string) => {
    writeUrlState({ tab: v as TabKey, status: 'all', process: 'all', object: 'all', q: '', sort: 'recent' });
    setQuery('');
    setFocusIndex(-1);
  };

  return (
    <div ref={pageRef}>
    {/* The console's one page header, the one an object list and a dashboard
        draw (objectui#12526, objectstack#43766): icon, title, the subtitle
        behind the info icon, and Refresh at the right, in one row across the
        page's full width, above the padded body. It stays below `sm`, as this
        page's header always has: on the component route the phone bar names
        the app, not this page. On a phone the header draws the icon, title and
        Refresh, and the subtitle on a line under them (objectstack#44686). */}
    <ConsolePageHeader
      title={tr('title', 'Approvals Inbox')}
      subtitle={tr('subtitle', 'Review and act on approval requests.')}
      icon={<CheckSquare className="h-4 w-4" />}
      // The header's own Refresh icon button (objectui#12606).
      refresh={{ onRefresh: load, label: tr('refresh', 'Refresh'), busy: loading }}
    />
    <div className="flex flex-col gap-4 sm:gap-6 p-4 sm:p-6 max-w-6xl">
      {error && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <Tabs value={tab} onValueChange={onTabChange}>
        {/* Phone (objectstack#29070): 44 px triggers, so the list grows to hold them. */}
        <TabsList className={cn(isMobile && 'h-auto')}>
          <TabsTrigger value="pending" className={tabTouch}>
            {tr('tabMyPending', 'My Pending')}
            {myPendingCount > 0 && (
              <Badge variant="secondary" className="ms-2">{myPendingCount}</Badge>
            )}
          </TabsTrigger>
          <TabsTrigger value="submitted" className={tabTouch}>{tr('tabSubmitted', 'Submitted by me')}</TabsTrigger>
          <TabsTrigger value="all" className={tabTouch}>{tr('tabAll', 'All')}</TabsTrigger>
        </TabsList>

        <TabsContent value={tab} className="mt-4 space-y-3">
          {/* Toolbar: search + filters */}
          {!loading && (rows.length > 0 || (tab !== 'pending' && (serverQuery || statusFilter !== 'all'))) && (
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[200px] max-w-sm">
                <Search className="absolute start-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                <Input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={tr('searchPlaceholder', 'Search record, process, requester…')}
                  // On a phone: 44 px, and Input's own 16 px text — a smaller
                  // focused field makes iOS zoom the page (objectstack#29070).
                  className={cn('ps-8', isMobile ? 'h-11' : 'h-8 text-sm')}
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery('')}
                    className={cn(
                      'absolute top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground',
                      isMobile ? 'end-0 inline-flex h-11 w-11 items-center justify-center' : 'end-2',
                    )}
                    aria-label={tr('clearSearch', 'Clear search')}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              {tab !== 'pending' && (
                <Select value={statusFilter} onValueChange={setStatusFilter}>
                  <SelectTrigger className={cn(controlHeight, 'w-auto min-w-[130px] text-sm')}>
                    <SelectValue placeholder={tr('statusFilter', 'Status')} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">{tr('allStatuses', 'All statuses')}</SelectItem>
                    {/* One option per status the CONTRACT declares, so a state the
                        platform adds is offered the day it ships (a hand-typed list
                        missed `cancelled` while its rows already showed here). */}
                    {APPROVAL_STATUSES.map((s) => (
                      <SelectItem key={s} value={s}>{statusLabel(s)}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              {processOptions.length > 1 && (
                <Select value={processFilter} onValueChange={setProcessFilter}>
                  <SelectTrigger className={cn(controlHeight, 'w-auto min-w-[140px] text-sm')}>
                    <SelectValue placeholder={tr('processFilter', 'Process')} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">{tr('allProcesses', 'All processes')}</SelectItem>
                    {processOptions.map((p) => (
                      <SelectItem key={p} value={p}>{p}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              {objectOptions.length > 1 && (
                <Select value={objectFilter} onValueChange={setObjectFilter}>
                  <SelectTrigger className={cn(controlHeight, 'w-auto min-w-[140px] text-sm')}>
                    <SelectValue placeholder={tr('objectFilter', 'Object')} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">{tr('allObjects', 'All objects')}</SelectItem>
                    {objectOptions.map((o) => (
                      <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              {/* Triage ordering (#2762 P1-3): newest by default, or by wait
                  time / decision amount. */}
              <Select value={sortKey} onValueChange={(v) => setSortKey(v as InboxSort)}>
                <SelectTrigger className={cn(controlHeight, 'w-auto min-w-[120px] text-sm')}>
                  <ArrowUpDown className="h-3.5 w-3.5 me-1 text-muted-foreground" />
                  <SelectValue placeholder={tr('sortBy', 'Sort')} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="recent">{tr('sortRecent', 'Newest first')}</SelectItem>
                  <SelectItem value="oldest">{tr('sortOldest', 'Oldest first')}</SelectItem>
                  <SelectItem value="amount">{tr('sortAmount', 'Amount (high→low)')}</SelectItem>
                </SelectContent>
              </Select>
              {hasFilters && (
                <span className="text-xs text-muted-foreground">
                  {tr('filterCount', '{{shown}} of {{total}}', { shown: filteredRows.length, total: rows.length })}
                </span>
              )}
            </div>
          )}

          {/* Bulk action bar (visible when ≥1 row selected on pending tab) */}
          {tab === 'pending' && selectedRowIds.size > 0 && (
            <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-md border bg-accent/30 text-sm">
              <span>
                <strong>{selectedRowIds.size}</strong> {tr('selected', 'selected')}
                {actionableSelectedRows.length !== selectedRowIds.size && (
                  <span className="text-muted-foreground ms-1 [unicode-bidi:isolate]">
                    {tr('actionableCount', '({{count}} actionable)', { count: actionableSelectedRows.length })}
                  </span>
                )}
              </span>
              <div className="flex items-center gap-2">
                <AlertDialog>
                  <AlertDialogTrigger asChild>
                    <Button size="sm" disabled={bulkRunning || actionableSelectedRows.length === 0}>
                      <CheckCircle2 className="h-3.5 w-3.5 me-1" />
                      {tr('approveN', 'Approve {{count}}', { count: actionableSelectedRows.length || '' })}
                    </Button>
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>
                        {tr('bulkApproveTitle', 'Approve {{count}} requests?', { count: actionableSelectedRows.length })}
                      </AlertDialogTitle>
                      <AlertDialogDescription>
                        {tr('bulkApproveBody', 'Each request is approved with your identity and its flow continues down the approve branch.')}
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>{tr('cancel', 'Cancel')}</AlertDialogCancel>
                      <AlertDialogAction onClick={() => runBulk('approve')}>
                        {tr('approveN', 'Approve {{count}}', { count: actionableSelectedRows.length })}
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
                <AlertDialog onOpenChange={(open) => { if (!open) setBulkRejectComment(''); }}>
                  <AlertDialogTrigger asChild>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={bulkRunning || actionableSelectedRows.length === 0}
                      className="border-destructive text-destructive hover:bg-destructive hover:text-destructive-foreground"
                    >
                      <XCircle className="h-3.5 w-3.5 me-1" />
                      {tr('rejectN', 'Reject {{count}}', { count: actionableSelectedRows.length || '' })}
                    </Button>
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>
                        {tr('bulkRejectTitle', 'Reject {{count}} requests?', { count: actionableSelectedRows.length })}
                      </AlertDialogTitle>
                      <AlertDialogDescription>
                        {tr('bulkRejectBody', 'This rejects the selected requests and notifies their submitters.')}
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <RejectCommentField
                      id="approvals-bulk-reject-comment"
                      label={tr('comment', 'Comment')}
                      value={bulkRejectComment}
                      onChange={setBulkRejectComment}
                    />
                    <AlertDialogFooter>
                      <AlertDialogCancel>{tr('cancel', 'Cancel')}</AlertDialogCancel>
                      <AlertDialogAction
                        disabled={!bulkRejectComment.trim()}
                        onClick={() => runBulk('reject', bulkRejectComment)}
                        className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                      >
                        {tr('rejectN', 'Reject {{count}}', { count: actionableSelectedRows.length })}
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setSelectedRowIds(new Set())}
                  disabled={bulkRunning}
                >
                  {tr('clear', 'Clear')}
                </Button>
              </div>
            </div>
          )}

          {/* Every failed row of the last bulk run, with its reason — the
              toast's "Show all" opens it when the failures overflow the toast. */}
          <AlertDialog open={bulkFailuresOpen} onOpenChange={setBulkFailuresOpen}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>
                  {tr('bulkFailuresTitle', 'Not decided: {{n}}', { n: bulkFailures.length })}
                </AlertDialogTitle>
                <AlertDialogDescription>
                  {tr('bulkFailuresBody', 'These requests were left as they were. Each one says why.')}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <ul data-testid="approvals-bulk-failures" className="max-h-[50vh] overflow-y-auto space-y-2 text-sm">
                {bulkFailures.map(f => (
                  <li key={f.id}>
                    <span className="font-medium">{f.title}</span>
                    <span className="block text-muted-foreground">{f.reason}</span>
                  </li>
                ))}
              </ul>
              <AlertDialogFooter>
                <AlertDialogCancel>{tr('close', 'Close')}</AlertDialogCancel>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>

          {loading ? (
            <div className="space-y-2">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : rows.length === 0 ? (
            <div className="flex items-center justify-center min-h-[240px] rounded-md border border-dashed">
              <Empty>
                <EmptyTitle>{tr('emptyTitle', 'No requests')}</EmptyTitle>
                <EmptyDescription>
                  {tab === 'pending'
                    ? tr('emptyPending', "You're all caught up — nothing is waiting on you.")
                    : tr('emptyOther', 'Nothing here yet.')}
                </EmptyDescription>
                {tab === 'pending' && (environmentPendingCount ?? 0) > 0 ? (
                  <p
                    className="mt-1 text-sm text-muted-foreground"
                    data-testid="approvals-inbox-waiting-on-others"
                  >
                    {tr('waitingOnOthers', '{{count}} requests are waiting on other approvers', {
                      count: environmentPendingCount,
                    })}
                    {' · '}
                    <Button variant="link" size="sm" className="h-auto p-0" onClick={() => onTabChange('all')}>
                      {tr('emptyViewAll', 'Browse all requests')}
                    </Button>
                  </p>
                ) : tab === 'pending' && (
                  <Button variant="link" size={isMobile ? 'lg' : 'sm'} className="mt-1" onClick={() => onTabChange('all')}>
                    {tr('emptyViewAll', 'Browse all requests')}
                  </Button>
                )}
              </Empty>
            </div>
          ) : filteredRows.length === 0 ? (
            <div className="flex items-center justify-center min-h-[160px] rounded-md border border-dashed text-sm text-muted-foreground">
              {tr('noMatches', 'No matches for current filters.')}
            </div>
          ) : (
            <>
              {rowFaces}

              {tab !== 'pending' && total != null && (
                <div className="flex items-center justify-center gap-3 py-1">
                  <span className="text-xs text-muted-foreground">
                    {tr('loadedOf', 'Loaded {{loaded}} of {{total}}', { loaded: rows.length, total })}
                  </span>
                  {rows.length < total && (
                    <Button size={isMobile ? 'lg' : 'sm'} variant="outline" disabled={loadingMore} onClick={() => void loadMore()}>
                      {loadingMore ? tr('loadingMore', 'Loading…') : tr('loadMore', 'Load more')}
                    </Button>
                  )}
                </div>
              )}

              <div className="hidden md:block text-xs text-muted-foreground">
                {tr('keyboardHint', 'Keyboard: j/k move · Enter open · x select · a approve · r reject')}
              </div>
            </>
          )}
        </TabsContent>
      </Tabs>

      {/* Shared inline approve / reject confirmations (#2762 P0-2) */}
      <InlineDecisionDialogs
        ref={decisionDialogs}
        tr={tr}
        isMobile={isMobile}
        onApprove={(r) => void inlineApprove(r)}
        onReject={(r, comment) => void inlineReject(r, comment)}
      />
    </div>
    </div>
  );
}
