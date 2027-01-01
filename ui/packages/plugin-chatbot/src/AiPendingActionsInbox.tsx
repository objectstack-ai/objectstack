/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * AiPendingActionsInbox — workspace UI for the AI HITL approval queue.
 *
 * Wires `usePendingActions` to a Card/Table layout with an in-place
 * detail drawer and approve / reject buttons. Designed to drop into both
 * Console (`system/ai/pending-actions`) and Studio (assistant builder
 * traces panel) without further glue — pass `apiBase` + `headers` and you
 * get the whole flow.
 *
 * Stays inside `@object-ui/plugin-chatbot` so the AI bundle (already
 * loaded when a chatbot mounts) holds the inbox too. No extra route-
 * level code-split needed.
 *
 * @module
 */

import * as React from 'react';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
  Button,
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
  Alert,
  AlertDescription,
  Separator,
  Tabs,
  TabsList,
  TabsTrigger,
  Textarea,
  Label,
  Empty,
  EmptyTitle,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyValue,
} from '@object-ui/components';
import {
  RefreshCw,
  CheckCircle2,
  XCircle,
  AlertCircle,
  Inbox,
  Eye,
  Clock,
  Bot,
} from 'lucide-react';
import { useDisplayLocale } from '@object-ui/i18n';
import {
  useAiApprovalsTranslation,
  type InboxTranslate,
} from './useAiApprovalsTranslation';
import {
  usePendingActions,
  type PendingActionRow,
  type PendingActionStatus,
  type UsePendingActionsOptions,
} from './usePendingActions';
import {
  isLapsedPendingAction,
  isPendingActionLapsedConflict,
  LAPSED_REJECTION_REASON,
  PENDING_ACTION_SESSION_REQUIRED_REASON,
} from './pendingActionLapse';
import { outcomeSentenceOf } from './approvalOutcome';
import { useActionName } from './chat/actionTitles';

export interface AiPendingActionsInboxProps {
  /**
   * AI service base URL, e.g. `http://localhost:3004/api/v1/ai`.
   * Defaults to same-origin `/api/v1/ai`.
   */
  apiBase?: string;
  /** Extra headers (`X-Environment-Id`, `Authorization`, ...). */
  headers?: Record<string, string>;
  /** Polling interval in ms. Default 5000; pass 0 to disable. */
  pollInterval?: number;
  /**
   * Forwarded to the AI service as `?conversationId=` — useful for
   * scoping the inbox to a single chat thread.
   */
  conversationId?: string;
  /** Visual style. `card` (default) wraps in a Card; `bare` renders without. */
  variant?: 'card' | 'bare';
  /**
   * Optional title shown in the card header. Defaults to the locale pack's
   * `aiApprovals.title` — a lookup, so it cannot be a default parameter value.
   */
  title?: string;
  /**
   * Optional description shown in the card header. Defaults to the locale
   * pack's `aiApprovals.description`; pass `''` to hide it.
   */
  description?: string;
  /** Class name applied to the outer wrapper. */
  className?: string;
}

type TabKey = 'pending' | 'decided' | 'all';


const STATUS_VARIANT: Record<string, 'default' | 'secondary' | 'destructive' | 'outline'> = {
  pending:  'secondary',
  approved: 'default',
  held:     'secondary',
  executed: 'default',
  failed:   'destructive',
  rejected: 'outline',
};

/**
 * The badge label for a lifecycle status.
 *
 * A `switch` over LITERAL keys, not `t(STATUS_BADGE[status].labelKey)` — the
 * lesson objectui#7149 paid for: a key visible only as a map VALUE has no call
 * site the i18n scanners can resolve, so it reads as unreferenced to
 * `check:i18n-keys` and `check:i18n-dead-keys` alike. Measured on this very
 * change: with the keys held in a map, the dead-key sweep listed
 * `aiApprovals.statusPending` and `aiApprovals.statusApproved` as
 * needs-review — the two whose only appearance was that map — while the three
 * that also had a literal call site elsewhere were seen. The variant table
 * above stays a map because a Badge variant is not copy.
 *
 * `null` for an unrecognised status: that is DATA, whatever the service sent,
 * and the caller renders it verbatim rather than through `t`, which would hand
 * the same string back as a missing key.
 */
function statusLabel(status: string, t: InboxTranslate): string | null {
  switch (status) {
    case 'pending':  return t('aiApprovals.statusPending');
    case 'approved': return t('aiApprovals.statusApproved');
    case 'held':     return t('aiApprovals.statusHeld');
    case 'executed': return t('aiApprovals.statusExecuted');
    case 'failed':   return t('aiApprovals.statusFailed');
    case 'rejected': return t('aiApprovals.statusRejected');
    default:         return null;
  }
}

/**
 * The badge for a ROW, not for a bare status: a lapsed row is stored
 * `rejected` (there is no `expired` status on the wire) and reads "Expired",
 * so the badge has to see the row's reason and decider too (objectstack#34255).
 * A row a person rejected keeps "Rejected".
 */
function StatusBadge({ row, t }: { row: PendingActionRow; t: InboxTranslate }) {
  if (isLapsedPendingAction(row)) {
    return <Badge variant="outline">{t('aiApprovals.statusExpired')}</Badge>;
  }
  const { status } = row;
  const label = statusLabel(status, t);
  if (label === null) return <Badge variant="outline">{status}</Badge>;
  return <Badge variant={STATUS_VARIANT[status] ?? 'outline'}>{label}</Badge>;
}

/**
 * Relative "time since proposed" for a row.
 *
 * ⛔ The arithmetic is deliberately UNCHANGED (objectui#7173): `Math.round`
 * (not floor), thresholds 45s / 60min / 24h / 30d (not 60s / 7d), and a
 * `toLocaleDateString()` tail. Four sibling helpers in `plugin-detail` round and
 * break differently; unifying them is a behaviour change that needs its own
 * card, so this translates the OUTPUT where it stands.
 *
 * Past 30 days the value is a DATE, not a relative phrase, so there is no
 * literal there to key — but it is formatted in the DISPLAY locale the caller
 * threads, never with a bare `toLocaleDateString`: the tail used to pass no
 * tag, which is the MACHINE's locale, so the 30-day-old row read its date in
 * neither of the repo's locale channels (objectui#9909). `plugin-detail`'s
 * sibling tails were repaired the same way by objectui#9786.
 */
function formatRelative(s: string | null | undefined, t: InboxTranslate, locale: string): string {
  if (!s) return '—';
  const parsed = Date.parse(s);
  if (Number.isNaN(parsed)) return s;
  const diffMs = Date.now() - parsed;
  const sec = Math.round(diffMs / 1000);
  if (sec < 45) return t('detail.justNow');
  const min = Math.round(sec / 60);
  if (min < 60) return t('detail.minutesAgo', { count: min });
  const hr = Math.round(min / 60);
  if (hr < 24) return t('detail.hoursAgo', { count: hr });
  const day = Math.round(hr / 24);
  if (day < 30) return t('detail.daysAgo', { count: day });
  try { return new Date(s).toLocaleDateString(locale); } catch { return s; }
}

function safeParseJson(input: string | null | undefined): unknown {
  if (!input) return null;
  try { return JSON.parse(input); } catch { return input; }
}

function JsonBlock({ value, max = 320 }: { value: unknown; max?: number }) {
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  if (text == null || text === '') return <EmptyValue className="text-xs" />;
  return (
    <pre dir="ltr"
      className="bg-muted/40 rounded text-xs p-2 overflow-auto whitespace-pre-wrap break-all"
      style={{ maxHeight: max }}
    >{text}</pre>
  );
}

/**
 * True when a decision failed because the item lapsed first: `call()` in
 * `usePendingActions` puts the HTTP status and the parsed body on the error.
 * The hook re-reads the list after every decision, so the row itself turns
 * "Expired" on the refresh that follows.
 */
function isLapsedConflict(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const { status, body } = err as Error & { status?: number; body?: unknown };
  return isPendingActionLapsedConflict(status, body);
}

/** The `error.details` of a refused decision's body, or `{}` when it carries none. */
function errorDetailsOf(err: unknown): { reason?: unknown; pendingAction?: unknown } {
  const { body } = (err ?? {}) as { body?: unknown };
  const error = body && typeof body === 'object' ? (body as { error?: unknown }).error : undefined;
  const details = error && typeof error === 'object' ? (error as { details?: unknown }).details : undefined;
  return details && typeof details === 'object' ? details : {};
}

/**
 * True when the item was approved and ran, and the execution failed: the
 * approval is spent (objectstack#32603). A refusal that decided nothing
 * carries no `pendingAction`.
 */
function isSpentApproval(err: unknown): boolean {
  const { pendingAction } = errorDetailsOf(err);
  return Boolean(pendingAction) && typeof pendingAction === 'object';
}

/**
 * The words for a refused decision: the localized sentence when the server
 * said why in `error.details.reason` and this inbox knows that reason, else
 * the server's own message as `usePendingActions` read it.
 */
function decisionErrorMessage(err: unknown, t: InboxTranslate): string {
  if (!(err instanceof Error)) return String(err);
  if (errorDetailsOf(err).reason === PENDING_ACTION_SESSION_REQUIRED_REASON) return t('aiApprovals.sessionRequired');
  // Say that it failed while running before the execution's own words, which
  // are server-authored data, passed through as-is.
  if (isSpentApproval(err)) return `${t('aiApprovals.outcomeExecuteFailed')}: ${err.message}`;
  return err.message;
}

/** What the server answered to the last decision made here, and the row it is about. */
interface DecisionOutcome {
  id: string;
  kind: 'approve' | 'reject';
  ok: boolean;
  held?: boolean;
  expired?: boolean;
  /** The decision was answered with an error: `message` is the whole line. */
  refused?: boolean;
  message: string;
}

/** What a decision made here left on its row, for as long as the list has not said it itself. */
type DecidedState = Pick<PendingActionRow, 'status' | 'rejection_reason'>;

/**
 * The outcome line for a decision that met a lapsed item: not an error to fix
 * and not a rejection, so it reads "Expired" and why, in the neutral style.
 */
function expiredOutcome(id: string, kind: 'approve' | 'reject', t: InboxTranslate): DecisionOutcome {
  return {
    id,
    kind,
    ok: false,
    expired: true,
    message: `${t('aiApprovals.statusExpired')} · ${t('aiApprovals.expiredDetail')}`,
  };
}

function statusesForTab(tab: TabKey): PendingActionStatus | 'all' {
  switch (tab) {
    case 'pending': return 'pending';
    case 'all':     return 'all';
    case 'decided': return 'all'; // filtered client-side below
  }
}

/**
 * Render the AI HITL inbox. Polls the framework's pending-actions queue,
 * renders rows in a table, and exposes Approve / Reject buttons plus a
 * detail drawer with raw `tool_input` / result / error.
 */
export function AiPendingActionsInbox({
  apiBase,
  headers,
  pollInterval = 5000,
  conversationId,
  variant = 'card',
  title,
  description,
  className,
}: AiPendingActionsInboxProps) {
  const { t } = useAiApprovalsTranslation();
  const displayLocale = useDisplayLocale();
  // `??`, not `||`: an explicit `description=''` still hides the line, which is
  // what the literal default used to allow.
  const resolvedTitle = title ?? t('aiApprovals.title');
  const resolvedDescription = description ?? t('aiApprovals.description');
  const [tab, setTab] = React.useState<TabKey>('pending');
  const [openId, setOpenId] = React.useState<string | null>(null);
  const [rejectFor, setRejectFor] = React.useState<string | null>(null);
  const [rejectReason, setRejectReason] = React.useState('');
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [lastOutcome, setLastOutcome] = React.useState<DecisionOutcome | null>(null);
  const [decided, setDecided] = React.useState<Record<string, DecidedState>>({});
  const markDecided = (id: string, state: DecidedState) => setDecided((all) => ({ ...all, [id]: state }));

  const hookOptions: UsePendingActionsOptions = {
    apiBase,
    headers,
    pollInterval,
    conversationId,
    status: statusesForTab(tab),
  };

  const { items, isLoading, error, refresh, approve, reject } = usePendingActions(hookOptions);

  // The action's own label, as the chat's approval card titles it.
  const actionNameOf = useActionName(items);

  const rows = React.useMemo(() => {
    if (tab !== 'decided') return items;
    return items.filter(r => r.status !== 'pending');
  }, [items, tab]);

  // A decided action never waits again, but the list can go on saying it does:
  // the read after the decision failed, or one that began before it answered
  // late. So a row decided here offers no decision, and its panel reads as
  // decided, until the list says how itself.
  const selected = React.useMemo<PendingActionRow | null>(() => {
    const row = openId ? items.find(r => r.id === openId) : undefined;
    if (!row) return null;
    return row.status === 'pending' ? { ...row, ...decided[row.id] } : row;
  }, [openId, items, decided]);
  // The panel lies over the outcome line, so it closes once its row has left
  // the list (decided here or by somebody else). A read in flight and a failed
  // one keep the rows, and the panel with them.
  if (openId && !selected) setOpenId(null);
  const selectedLapsed = selected ? isLapsedPendingAction(selected) : false;
  const selectedOutcome = selected ? outcomeSentenceOf(selected) : undefined;

  const handleApprove = React.useCallback(async (id: string) => {
    setBusyId(id);
    setLastOutcome(null);
    try {
      const out = await approve(id);
      markDecided(id, { status: out.status });
      // `held`: the approval was accepted, and a host policy holds the write
      // for an approver outside the conversation — nothing written yet, so
      // neither "Executed" nor a failure.
      if (out.status === 'held') {
        setLastOutcome({ id, kind: 'approve', ok: true, held: true, message: t('aiApprovals.statusHeld') });
        return;
      }
      // A 2xx answers `executed` or `held`; a failed execution is a non-2xx
      // and lands in the catch below (objectstack#32603). Any other status is
      // not a success this line can vouch for.
      const ok = out.status === 'executed';
      setLastOutcome({
        id,
        kind: 'approve',
        ok,
        message: ok
          ? (outcomeSentenceOf(out) ?? t('aiApprovals.statusExecuted'))
          : t('aiApprovals.outcomeExecuteFailed'),
      });
    } catch (err) {
      if (isLapsedConflict(err)) {
        markDecided(id, { status: 'rejected', rejection_reason: LAPSED_REJECTION_REASON });
        setLastOutcome(expiredOutcome(id, 'approve', t));
        return;
      }
      if (isSpentApproval(err)) markDecided(id, { status: 'failed' });
      setLastOutcome({ id, kind: 'approve', ok: false, refused: true, message: decisionErrorMessage(err, t) });
    } finally {
      setBusyId(null);
    }
  }, [approve, t]);

  const handleReject = React.useCallback(async (id: string, reason: string) => {
    setBusyId(id);
    setLastOutcome(null);
    try {
      await reject(id, reason.trim() || undefined);
      markDecided(id, { status: 'rejected' });
      setLastOutcome({ id, kind: 'reject', ok: true, message: t('aiApprovals.statusRejected') });
      setRejectFor(null);
      setRejectReason('');
    } catch (err) {
      if (isLapsedConflict(err)) {
        markDecided(id, { status: 'rejected', rejection_reason: LAPSED_REJECTION_REASON });
        setLastOutcome(expiredOutcome(id, 'reject', t));
        setRejectFor(null);
        setRejectReason('');
        return;
      }
      setLastOutcome({ id, kind: 'reject', ok: false, refused: true, message: decisionErrorMessage(err, t) });
    } finally {
      setBusyId(null);
    }
  }, [reject, t]);

  // One line for what the server answered, drawn in the layer the person looks
  // at: an open sheet hides everything below it, from assistive technology too.
  // A sheet shows only the line of its own row; the others stay on the page.
  let outcomeOver: 'page' | 'panel' | 'reject' = 'page';
  if (lastOutcome?.kind === 'reject' && lastOutcome.id === rejectFor) outcomeOver = 'reject';
  else if (lastOutcome && lastOutcome.id === selected?.id) outcomeOver = 'panel';

  const decisionOutcome = lastOutcome ? (
    <Alert variant={lastOutcome.ok || lastOutcome.expired ? 'default' : 'destructive'}>
      {lastOutcome.refused ? (
        <AlertCircle className="h-4 w-4" />
      ) : lastOutcome.held || lastOutcome.expired ? (
        <Clock className="h-4 w-4" />
      ) : lastOutcome.ok ? (
        <CheckCircle2 className="h-4 w-4" />
      ) : (
        <XCircle className="h-4 w-4" />
      )}
      {/* An action's own sentence may hold a word longer than a phone's line. */}
      <AlertDescription className="[overflow-wrap:anywhere]">
        {/*
          One key with `{{id}}` and `{{message}}` holes, not an English
          sentence assembled from fragments around a `<code>` element: word
          order differs per locale, so the fragments could not be reordered.
          The id keeps its truncation; it loses the monospace styling, which
          is the deliberate cost of making the sentence translatable.
        */}
        {lastOutcome.refused
          ? lastOutcome.message
          : t(
              lastOutcome.kind === 'approve'
                ? 'aiApprovals.outcomeApprove'
                : 'aiApprovals.outcomeReject',
              { id: `${lastOutcome.id.slice(0, 8)}…`, message: lastOutcome.message },
            )}
      </AlertDescription>
    </Alert>
  ) : null;

  const readFailure = error ? (
    <Alert variant="destructive">
      <AlertCircle className="h-4 w-4" />
      <AlertDescription>{error.message}</AlertDescription>
    </Alert>
  ) : null;

  const body = (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Tabs value={tab} onValueChange={(v) => setTab(v as TabKey)}>
          <TabsList>
            <TabsTrigger value="pending">{t('aiApprovals.tabPending')}</TabsTrigger>
            <TabsTrigger value="decided">{t('aiApprovals.tabDecided')}</TabsTrigger>
            <TabsTrigger value="all">{t('aiApprovals.tabAll')}</TabsTrigger>
          </TabsList>
        </Tabs>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void refresh()}
          disabled={isLoading}
          data-testid="ai-inbox-refresh"
        >
          <RefreshCw className={`h-3.5 w-3.5 me-1.5 ${isLoading ? 'animate-spin' : ''}`} />
          {t('common.refresh')}
        </Button>
      </div>

      {readFailure}
      {outcomeOver === 'page' ? decisionOutcome : null}

      {/*
        The empty state is an ANSWER ("nothing is waiting"), so it is shown
        only when the read answered (objectui#11736). If the read failed, the
        error alert above is the whole story. On a deployment with no AI
        service, an empty queue under the 501 alert read as a live approval
        queue that happened to be empty, which is a queue the deployment does
        not have.
      */}
      {isLoading && rows.length === 0 ? (
        <div className="space-y-2">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
      ) : rows.length === 0 && error ? null : rows.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyMedia>
              <Inbox className="h-8 w-8 text-muted-foreground" />
            </EmptyMedia>
            <EmptyTitle>{t('aiApprovals.emptyTitle')}</EmptyTitle>
            <EmptyDescription>{t('aiApprovals.emptyDescription')}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <>
        {/*
          Two faces of the same rows, the console's pattern for a table a
          phone cannot hold (the approvals inbox page draws its rows the same
          way): the desktop table from `md` up, one stacked card per action
          below it (objectstack#35449). The table's fixed columns are far
          wider than a phone, so there Approve / Reject sat off-screen in a
          sideways scroller and the first thing a row said was the internal
          tool name. The card leads with the action, keeps the tool name as
          the secondary line, and wraps its decision buttons inside the card.
          Viewport breakpoints, not a JS hook, so a phone never paints the
          table first.
        */}
        <div className="hidden md:block rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-[140px]">{t('aiApprovals.colTool')}</TableHead>
                <TableHead className="w-[140px]">{t('aiApprovals.colAction')}</TableHead>
                <TableHead className="w-[120px]">{t('aiApprovals.colObject')}</TableHead>
                <TableHead className="w-[110px]">{t('aiApprovals.colStatus')}</TableHead>
                <TableHead className="w-[110px]">{t('aiApprovals.colProposed')}</TableHead>
                <TableHead className="w-[260px] text-end">{t('aiApprovals.colDecision')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => {
                const isPending = row.status === 'pending' && !decided[row.id];
                const isBusy = busyId === row.id;
                return (
                  <TableRow key={row.id}>
                    <TableCell className="font-mono text-xs">{row.tool_name}</TableCell>
                    {/* `min-w`: a Chinese label breaks after any character, so
                        the column would shrink to two of them. */}
                    <TableCell className="min-w-32 text-sm">{actionNameOf(row)}</TableCell>
                    <TableCell className="text-sm">{row.object_name}</TableCell>
                    <TableCell><StatusBadge row={row} t={t} /></TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3 w-3" /> {formatRelative(row.proposed_at, t, displayLocale)}
                      </span>
                    </TableCell>
                    <TableCell className="text-end">
                      <div className="inline-flex gap-1.5">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setOpenId(row.id)}
                          data-testid={`ai-inbox-view-${row.id}`}
                        >
                          <Eye className="h-3.5 w-3.5 me-1" /> {t('aiApprovals.view')}
                        </Button>
                        {isPending ? (
                          <>
                            <Button
                              size="sm"
                              variant="default"
                              disabled={isBusy}
                              onClick={() => void handleApprove(row.id)}
                              data-testid={`ai-inbox-approve-${row.id}`}
                            >
                              <CheckCircle2 className="h-3.5 w-3.5 me-1" />
                              {isBusy ? t('aiApprovals.working') : t('aiApprovals.approve')}
                            </Button>
                            <Button
                              size="sm"
                              variant="destructive"
                              disabled={isBusy}
                              onClick={() => { setRejectFor(row.id); setRejectReason(''); }}
                              data-testid={`ai-inbox-reject-${row.id}`}
                            >
                              <XCircle className="h-3.5 w-3.5 me-1" />
                              {t('aiApprovals.reject')}
                            </Button>
                          </>
                        ) : null}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>

        <div className="md:hidden space-y-2" data-testid="ai-inbox-cards">
          {rows.map((row) => {
            const isPending = row.status === 'pending' && !decided[row.id];
            const isBusy = busyId === row.id;
            return (
              <div key={row.id} className="rounded-md border p-3 space-y-2" data-testid={`ai-inbox-card-${row.id}`}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 text-sm font-medium [overflow-wrap:anywhere]">{actionNameOf(row)}</div>
                  <div className="shrink-0"><StatusBadge row={row} t={t} /></div>
                </div>
                <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground">
                  <span className="min-w-0 [overflow-wrap:anywhere]">{row.object_name}</span>
                  <span aria-hidden="true">·</span>
                  <span className="min-w-0 font-mono [overflow-wrap:anywhere]">{row.tool_name}</span>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 whitespace-nowrap">
                    <Clock className="h-3 w-3" /> {formatRelative(row.proposed_at, t, displayLocale)}
                  </span>
                </div>
                <div className="flex flex-wrap gap-2 pt-1">
                  {isPending ? (
                    <>
                      <Button
                        size="lg"
                        variant="default"
                        className="flex-1 px-3"
                        disabled={isBusy}
                        onClick={() => void handleApprove(row.id)}
                        data-testid={`ai-inbox-card-approve-${row.id}`}
                      >
                        <CheckCircle2 className="h-3.5 w-3.5 me-1" />
                        {isBusy ? t('aiApprovals.working') : t('aiApprovals.approve')}
                      </Button>
                      <Button
                        size="lg"
                        variant="destructive"
                        className="flex-1 px-3"
                        disabled={isBusy}
                        onClick={() => { setRejectFor(row.id); setRejectReason(''); }}
                        data-testid={`ai-inbox-card-reject-${row.id}`}
                      >
                        <XCircle className="h-3.5 w-3.5 me-1" />
                        {t('aiApprovals.reject')}
                      </Button>
                    </>
                  ) : null}
                  <Button
                    size="lg"
                    variant="outline"
                    className="flex-1 px-3"
                    onClick={() => setOpenId(row.id)}
                    data-testid={`ai-inbox-card-view-${row.id}`}
                  >
                    <Eye className="h-3.5 w-3.5 me-1" /> {t('aiApprovals.view')}
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
        </>
      )}
    </div>
  );

  const wrapped = variant === 'card' ? (
    <Card className={className}>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2">
          <Bot className="h-4 w-4" /> {resolvedTitle}
        </CardTitle>
        {resolvedDescription ? <CardDescription>{resolvedDescription}</CardDescription> : null}
      </CardHeader>
      <CardContent>{body}</CardContent>
    </Card>
  ) : (
    <div className={className}>{body}</div>
  );

  return (
    <>
      {wrapped}

      {/* Detail drawer */}
      <Sheet open={!!openId} onOpenChange={(o) => { if (!o) setOpenId(null); }}>
        {/*
          `w-full`: below `sm` the drawer takes the whole width. The
          primitive's `w-3/4` left a 293 px drawer at 390 px, too narrow for
          its two decision buttons, and Reject ran past the screen's edge
          (objectstack#35449). From `sm` up `sm:max-w-[560px]` caps it as
          before.
        */}
        <SheetContent className="w-full sm:max-w-[560px] overflow-y-auto">
          <SheetHeader>
            {/*
              `[overflow-wrap:anywhere]`: an action or tool name is one
              snake_case word, and a long one would push the full-width
              drawer sideways on a phone; this lets it break anywhere.
            */}
            <SheetTitle className="flex items-center gap-2 [overflow-wrap:anywhere]">
              <Bot className="h-4 w-4 shrink-0" />
              {selected ? actionNameOf(selected) : t('aiApprovals.drawerFallbackTitle')}
            </SheetTitle>
            <SheetDescription className="[overflow-wrap:anywhere]">
              {/*
                One key with `{{tool}}` and `{{object}}` holes rather than an
                English sentence assembled around two `<code>` elements — the
                two nouns swap order in several locales, which fragments cannot
                express. The identifiers lose their monospace styling; that is
                the deliberate cost of making the sentence translatable.
              */}
              {selected
                ? t('aiApprovals.drawerSubtitle', {
                    tool: selected.tool_name,
                    object: selected.object_name,
                  })
                : t('common.loading')}
            </SheetDescription>
          </SheetHeader>

          {selected ? (
            <div className="px-4 space-y-4 mt-4">
              <div className="grid grid-cols-2 gap-3 text-sm">
                <div>
                  <Label className="text-xs text-muted-foreground">{t('aiApprovals.colStatus')}</Label>
                  <div className="mt-1"><StatusBadge row={selected} t={t} /></div>
                </div>
                <div>
                  <Label className="text-xs text-muted-foreground">{t('aiApprovals.colProposed')}</Label>
                  <div className="mt-1 text-xs">{formatRelative(selected.proposed_at, t, displayLocale)}</div>
                </div>
                <div>
                  <Label className="text-xs text-muted-foreground">{t('aiApprovals.fieldProposedBy')}</Label>
                  <div className="mt-1 text-xs font-mono break-all">{selected.proposed_by ?? <EmptyValue />}</div>
                </div>
                {/* A lapsed row has no decider to name: nobody rejected it. */}
                {selectedLapsed ? null : (
                  <div>
                    <Label className="text-xs text-muted-foreground">{t('aiApprovals.fieldDecidedBy')}</Label>
                    <div className="mt-1 text-xs font-mono break-all">{selected.decided_by ?? <EmptyValue />}</div>
                  </div>
                )}
                {selected.conversation_id ? (
                  <div className="col-span-2">
                    <Label className="text-xs text-muted-foreground">{t('aiApprovals.fieldConversation')}</Label>
                    <div className="mt-1 text-xs font-mono break-all">{selected.conversation_id}</div>
                  </div>
                ) : null}
              </div>

              <Separator />

              <div>
                <Label className="text-xs">{t('aiApprovals.fieldToolInput')}</Label>
                <div className="mt-1.5"><JsonBlock value={safeParseJson(selected.tool_input)} /></div>
              </div>

              {selected.result ? (
                <div>
                  <Label className="text-xs">{t('aiApprovals.fieldResult')}</Label>
                  {selectedOutcome ? (
                    <div className="mt-1.5 text-sm [overflow-wrap:anywhere]" data-testid="ai-inbox-outcome">
                      {selectedOutcome}
                    </div>
                  ) : null}
                  <div className="mt-1.5"><JsonBlock value={safeParseJson(selected.result)} /></div>
                </div>
              ) : null}

              {selected.error ? (
                <div>
                  <Label className="text-xs text-destructive">{t('aiApprovals.fieldError')}</Label>
                  <div className="mt-1.5"><JsonBlock value={selected.error} /></div>
                </div>
              ) : null}

              {selectedLapsed ? (
                <div data-testid="ai-inbox-expired-detail">
                  <Label className="text-xs">{t('aiApprovals.statusExpired')}</Label>
                  <div className="mt-1.5 text-sm">{t('aiApprovals.expiredDetail')}</div>
                </div>
              ) : selected.rejection_reason ? (
                <div>
                  <Label className="text-xs">{t('aiApprovals.fieldRejectionReason')}</Label>
                  <div className="mt-1.5 text-sm">{selected.rejection_reason}</div>
                </div>
              ) : null}

              {/* Right above the buttons the person pressed, so it is on screen; a
                  list that could not be read again is part of the same answer. */}
              {outcomeOver === 'panel' ? (
                <>
                  {decisionOutcome}
                  {readFailure}
                </>
              ) : null}

              {selected.status === 'pending' ? (
                <div className="pt-2 flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    onClick={() => void handleApprove(selected.id)}
                    disabled={busyId === selected.id}
                  >
                    <CheckCircle2 className="h-3.5 w-3.5 me-1" />
                    {t('aiApprovals.approveAndExecute')}
                  </Button>
                  <Button
                    size="sm"
                    variant="destructive"
                    onClick={() => { setRejectFor(selected.id); setRejectReason(''); }}
                    disabled={busyId === selected.id}
                  >
                    <XCircle className="h-3.5 w-3.5 me-1" />
                    {t('aiApprovals.reject')}
                  </Button>
                </div>
              ) : null}
            </div>
          ) : null}
        </SheetContent>
      </Sheet>

      {/* Reject reason dialog (re-uses Sheet for portability) */}
      <Sheet open={!!rejectFor} onOpenChange={(o) => { if (!o) { setRejectFor(null); setRejectReason(''); } }}>
        <SheetContent side="bottom" className="max-h-[80vh] overflow-y-auto">
          <SheetHeader>
            <SheetTitle>{t('aiApprovals.rejectTitle')}</SheetTitle>
            <SheetDescription>{t('aiApprovals.rejectBody')}</SheetDescription>
          </SheetHeader>
          <div className="px-4 mt-3 space-y-3">
            <Textarea
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder={t('aiApprovals.rejectPlaceholder')}
              rows={4}
              data-testid="ai-inbox-reject-reason"
            />
            {outcomeOver === 'reject' ? decisionOutcome : null}
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => { setRejectFor(null); setRejectReason(''); }}>
                {t('common.cancel')}
              </Button>
              <Button
                variant="destructive"
                size="sm"
                onClick={() => rejectFor && void handleReject(rejectFor, rejectReason)}
                disabled={!rejectFor || busyId === rejectFor}
                data-testid="ai-inbox-reject-confirm"
              >
                <XCircle className="h-3.5 w-3.5 me-1" />
                {t('aiApprovals.reject')}
              </Button>
            </div>
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}
