/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import * as React from 'react';
import { cn, Badge, Button, useIsMobile } from '@object-ui/components';
import { Stamp, Loader2, Send, UserRoundX } from 'lucide-react';
import { toast } from 'sonner';
import { useObjectTranslation, usePreviewMode } from '@object-ui/react';
import { getCellRenderer } from '@object-ui/fields';
import type { FieldMetadata } from '@object-ui/types';
import {
  isSubmitterOf,
  listApprovalActions,
  remindApprovalRequest,
  type ApprovalActionLite,
  type ApprovalRequestLite,
} from '../hooks/useRecordApprovals.js';
import { isActingApprover } from '../utils/approvalDecisionFold.js';
import { reminderReachesSomeone, waitsOnNoOne } from '../utils/approvalOverride.js';
import {
  approverCopyFrom,
  approverDisplay,
  approverOriginRefs,
  approverOriginText,
  formatIdentity,
  prettifyMachineName,
  unresolvedApproverRefs,
  DEFAULT_APPROVER_COPY,
  type ApproverDisplayCopy,
} from '../utils/approverIdentity.js';
import {
  useApproverDirectory,
  useNamesakeEmails,
  type ApproverDirectory,
} from '../hooks/useApproverDirectory.js';
import { ApprovalStepLine } from './approval-progress/ApprovalStepLine.js';
import { DecisionProgressIndicator } from './approval-progress/DecisionProgressIndicator.js';
import { eligibleApproverCount } from './approval-progress/eligibleApprovers.js';
import { ApprovalActionTimeline } from './approval-progress/ApprovalActionTimeline.js';
import { useDesignModeActive } from '../layout/designMode.js';

/**
 * RecordApprovalsPanel — the record page's read-only approval surface
 * (objectui#3461).
 *
 * Visibility is READ-gated, not approver-gated: anyone who can open the
 * record sees which step its approval sits at, who it is waiting on, and
 * what has been decided so far. Before this panel, the record page consumed
 * the approvals API solely to decide whether the CURRENT user gets
 * Approve/Reject buttons — the pending-approver list and the action thread
 * existed only in the Approval Center, which business-app roles cannot even
 * navigate to (its nav lives under the `setup` app), and granting them
 * `sys_approval_request` list access would expose every tenant record's
 * requests. "Who is my record waiting on" belongs on the record.
 *
 * Data comes from the SAME reads the header actions already use
 * (`useRecordApprovals` — the hook's `requests` array), plus the per-request
 * action thread (`GET /approvals/requests/:id/actions`, i.e.
 * `sys_approval_action`) that the record's own audit history never sees:
 * the engine writes business-field mirrors as `runAs:'system'`, so record
 * history shows "System updated stage" and nothing else. Copy reuses the
 * Approval Center's `approvalsInbox.*` i18n keys verbatim so the two
 * surfaces cannot drift.
 *
 * A multi-level flow opens ONE request per approval node (and per ADR-0044
 * revision round), so the timeline here merges the action threads of every
 * request on the record into a single chronological story — the "who
 * approved level 1 and when" a per-request drawer can't show at a glance.
 *
 * Renders nothing when the approvals plugin is absent or the record has no
 * requests — a record that never entered an approval gets no empty chrome.
 */

export interface RecordApprovalsPanelProps {
  /**
   * The record's approval state, threaded from the host's ONE
   * `useRecordApprovals()` call — the panel deliberately takes the hook's
   * result instead of calling the hook itself so the record page keeps a
   * single approvals read (the header decision buttons consume the same).
   */
  approvals: {
    available: boolean;
    requests: ApprovalRequestLite[];
    pendingRequest: ApprovalRequestLite | null;
  };
  /** Signed-in user id — remind fallback gate for pre-`viewer` backends. */
  currentUserId?: string | null;
  className?: string;
}

/**
 * Semantic status colors — mirrors the Approval Center's STATUS_CLASSES
 * (green = approved, amber = waiting, red = rejected, slate = recalled,
 * violet = returned for revision).
 */
const STATUS_CLASSES: Record<string, string> = {
  pending:  'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-400',
  approved: 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-400',
  rejected: 'border-red-200 bg-red-50 text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-400',
  recalled: 'border-border bg-muted text-muted-foreground',
  returned: 'border-violet-200 bg-violet-50 text-violet-700 dark:border-violet-500/30 dark:bg-violet-500/10 dark:text-violet-400',
};

/**
 * Identity formatting moved to `utils/approverIdentity` in `77f846a8b` — the
 * panel, the merged timeline and the admin-override dialog must not each own a
 * copy. Re-exported here because this module is where it was published.
 */
export { formatIdentity };

/**
 * Collapse the pending-approver chips, keyed by (person, name, group) so 会签
 * comprehension survives: the same person filling two different groups stays
 * two labeled chips, a person filling one group twice collapses to one chip
 * with a count, and two people of one name stay two chips, told apart by
 * `opts.emails` ({@link useNamesakeEmails}, objectstack#47141). Mirrors the Approval Center's `approverChips` (#2762 P1-2 /
 * objectui#2807); the tooltip keeps the underlying ids inspectable.
 */
export interface ApproverChip {
  label: string;
  group?: string;
  /**
   * The queue or position the person was expanded from when the step opened
   * (`pending_approver_origins`), already labelled for display. Absent when the
   * slot has none — a person named outright, or a seat that names itself.
   */
  origin?: string;
  /**
   * How many of the step's slots this chip stands for. Above one, both panels
   * draw it in words (`approvalsInbox.approverSlots`, "holds 3 approver
   * slots"), so it reads with the eligible-approver count beside the tally,
   * which counts that person once (objectui#12781).
   */
  count: number;
  /** The raw slot for the hover text. Set only when neither the server nor the directory named it. */
  title?: string;
  /**
   * The people filling the seat, already joined for display. Absent (rather
   * than empty) when there is nothing to add, so a caller comparing chips with
   * `toEqual` sees the same shape it always did.
   */
  detail?: string;
  /** Probed AND empty — set only when the seat is genuinely unstaffed. */
  unstaffed?: boolean;
  /**
   * The one person this chip names, by `sys_user` id, with the name the server
   * served for it (absent when it served none). Set only for a person slot
   * ({@link personSlotId}).
   */
  person?: { id: string; name?: string };
  /** The person's email, set only where someone else here has the same name. */
  email?: string;
}

/**
 * The `sys_user` id a pending slot names, or `undefined` for every other slot.
 *
 * The server's own person/literal split: a slot with no `kind:` prefix is a
 * person, as `enrichRows` reads it when it names `pending_approver_names`.
 * An email slot is a person too, but it is no record id, so it names no
 * record to link to and stays a plain label.
 */
export function personSlotId(slot: string | null | undefined): string | undefined {
  if (!slot || typeof slot !== 'string') return undefined;
  if (slot.includes(':') || slot.includes('@')) return undefined;
  return slot;
}

export function approverChips(
  r: ApprovalRequestLite,
  opts?: { directory?: ApproverDirectory; copy?: ApproverDisplayCopy; emails?: Record<string, string> },
): ApproverChip[] {
  const copy = opts?.copy ?? DEFAULT_APPROVER_COPY;
  const directory = opts?.directory ?? {};
  const groupNames = new Map((r.decision_progress?.groups ?? []).map((g) => [g.group, g.label || g.group]));
  const order: string[] = [];
  const byKey = new Map<string, ApproverChip>();
  for (const a of r.pending_approvers || []) {
    const shown = approverDisplay(a, {
      serverName: r.pending_approver_names?.[a],
      resolved: directory[a],
      copy,
    });
    const label = shown.label;
    const gs = r.pending_approver_groups?.[a];
    const group = gs && gs.length ? gs.map((g) => groupNames.get(g) ?? g).join(' / ') : undefined;
    const origin = approverOriginText(r.pending_approver_origins?.[a], {
      directory, copy, servedLabels: r.pending_approver_origin_labels,
    }) || undefined;
    // The seat's people are part of its identity: two positions can share a
    // label, and collapsing them would merge two different slates into one chip.
    // So is the person: two people can share a name. An id slot and an email
    // slot of one person share the email, and stay one chip.
    const email = opts?.emails?.[a];
    const person = a.includes(':') ? undefined : email?.toLowerCase() ?? a;
    const key = [person, label, shown.detail, origin, group].filter(Boolean).join(' ');
    const personId = personSlotId(a);
    // The raw slot, only where nothing named it. A person chip is drawn by the
    // user cell, which names the person or marks the id as unresolved itself.
    const unnamed = !shown.named && !personId && a ? a : undefined;
    const seen = byKey.get(key);
    if (seen) {
      seen.count += 1;
      if (unnamed && !seen.title?.split(', ').includes(unnamed)) seen.title = seen.title ? `${seen.title}, ${unnamed}` : unnamed;
    } else {
      const serverName = r.pending_approver_names?.[a];
      byKey.set(key, {
        label,
        group,
        ...(origin ? { origin } : {}),
        count: 1,
        ...(unnamed ? { title: unnamed } : {}),
        ...(shown.detail ? { detail: shown.detail } : {}),
        ...(shown.unstaffed ? { unstaffed: true } : {}),
        ...(personId
          ? { person: { id: personId, ...(typeof serverName === 'string' && serverName.trim() ? { name: serverName.trim() } : {}) } }
          : {}),
        ...(email ? { email } : {}),
      });
      order.push(key);
    }
  }
  return order.map((k) => byKey.get(k)!);
}

/**
 * The `user`-reference field a person chip is drawn as: a lookup to
 * `sys_user`, the shape of the record page's owner field.
 */
const PERSON_REFERENCE_FIELD = {
  name: 'pending_approver',
  type: 'lookup',
  reference: 'sys_user',
} as unknown as FieldMetadata;

/**
 * One pending person, drawn by the cell renderer the record page draws its
 * owner field with, so the approver reads, links and hovers like every other
 * user reference on the page.
 *
 * With the server's name the renderer gets the expanded `{ id, name }` it gets
 * from `$expand`, so it draws that name as a link to the user and reads
 * nothing. Without one it gets the bare id, and the renderer's own lookup
 * names it, says the reader's read was refused, or marks the id as
 * unresolved; the id shows only in that last case.
 */
function ApproverPersonReference({ person }: { person: { id: string; name?: string } }) {
  const Cell = getCellRenderer('lookup');
  const value = person.name ? { id: person.id, name: person.name } : person.id;
  // eslint-disable-next-line react-hooks/static-components -- getCellRenderer returns the registry's module-level renderer for the type, not a component created during render
  return <Cell value={value} field={PERSON_REFERENCE_FIELD} />;
}

/**
 * The step a request or a timeline row names, as a reader should see it: the
 * authored step label when there is one, else the node's machine name
 * prettified, else nothing. The headline and every timeline row draw their
 * step through this one rule, so the two cannot drift (objectui#13248); so
 * does the record header's 「审批中 · 当前步骤」 tag (objectstack#35890).
 */
export function stepDisplayText(
  label: string | null | undefined,
  machineName: string | null | undefined,
): string | null {
  return label || (machineName ? prettifyMachineName(machineName) : null);
}

/**
 * Does this pending request wait only on the organization's administrators
 * because its step's approvers named no one (a position nobody holds, for
 * one)? The server's `admin_rescue` and nothing else, on a pending request:
 * the record header's tag and this panel's notice both read it here, so the
 * two cannot disagree about it.
 */
export function waitsOnAdministratorsOnly(request: ApprovalRequestLite | null | undefined): boolean {
  return request?.status === 'pending' && request.admin_rescue === true;
}

/**
 * May this viewer hand the request on: one of its approvers (an administrator
 * the empty step opened it on), or an administrator the server lets override
 * it (the only one who can when it waits on no one). The server's `viewer` block decides, strictly; the levers themselves are
 * the server-declared actions, authorized server-side.
 */
function mayHandOn(request: ApprovalRequestLite): boolean {
  return isActingApprover(request) || request.viewer?.can_override === true || request.viewer?.can_override_reassign === true;
}

/** An administrator of a step left to the approvers it names: they hand the request on and do not decide it. */
function handsOnOnly(request: ApprovalRequestLite): boolean {
  return !isActingApprover(request) && request.viewer?.can_override_reassign === true;
}

type TagTranslate = (key: string, opts: Record<string, unknown>) => unknown;

/**
 * The record header's approval tag on a request that waits on no one
 * (`waitsOnNoOne`, objectstack#42901): that no one can approve it, and the one
 * next step this viewer has. An administrator who may hand it on reads to
 * reassign it, the submitter reads whom to ask, and any other reader reads the
 * fact alone.
 */
function noApproverTagText(t: TagTranslate, request: ApprovalRequestLite): string {
  if (mayHandOn(request)) {
    return String(t('detail.approvalNoApproverHandOn', { defaultValue: 'No approver · reassign it' }));
  }
  return request.viewer?.is_submitter === true
    ? String(t('detail.approvalNoApproverAsk', { defaultValue: 'No approver · ask an administrator' }))
    : String(t('detail.approvalNoApprover', { defaultValue: 'No approver yet' }));
}

/**
 * The record header's approval tag on a request whose step has no approver of
 * its own, or `undefined` for any other request (the header keeps its own
 * tag). One that waits on no one reads {@link noApproverTagText}; the rest of
 * this is a request {@link waitsOnAdministratorsOnly} flags.
 * The acting administrator reads that the step's approvers were not found; every
 * other reader, the submitter included, reads that the request went to the
 * administrators, after the step it waits at when there is one.
 */
export function adminRescueTagText(
  t: TagTranslate,
  request: ApprovalRequestLite | null | undefined,
  step: string,
): string | undefined {
  if (!request) return undefined;
  if (waitsOnNoOne(request)) return noApproverTagText(t, request);
  if (!waitsOnAdministratorsOnly(request)) return undefined;
  if (handsOnOnly(request)) return noApproverTagText(t, request);
  if (isActingApprover(request)) {
    return String(t('detail.approvalAdminRescueYours', { defaultValue: 'Awaiting your approval · approvers not found' }));
  }
  return step
    ? String(t('detail.approvalAdminRescueStep', { step, defaultValue: 'In approval · {{step}} · passed to administrators' }))
    : String(t('detail.approvalAdminRescue', { defaultValue: 'In approval · passed to administrators' }));
}

/** Stands in for the step while the tag's translated sentence is split around it. */
const STEP_SLOT = '__os_approval_step__';

/**
 * The submitter's tag of {@link adminRescueTagText} cut around its step: the
 * text before the step, the step, and the text after it. The header draws the
 * step as the one part that truncates, so on a narrow screen a long step name
 * gives way and 「· passed to administrators」 stays in view. `undefined` where
 * the tag names no step (the acting administrator's, or a step-less one), or
 * where a translation dropped the step.
 */
export function adminRescueTagParts(
  t: TagTranslate,
  request: ApprovalRequestLite | null | undefined,
  step: string,
): { lead: string; step: string; tail: string } | undefined {
  if (!step || !request || !waitsOnAdministratorsOnly(request) || isActingApprover(request) || handsOnOnly(request)) return undefined;
  const sentence = String(t('detail.approvalAdminRescueStep', { step: STEP_SLOT, defaultValue: 'In approval · {{step}} · passed to administrators' }));
  const at = sentence.indexOf(STEP_SLOT);
  if (at < 0) return undefined;
  return { lead: sentence.slice(0, at), step, tail: sentence.slice(at + STEP_SLOT.length) };
}

/**
 * Merge the per-request action threads into one chronological (oldest-first)
 * timeline. Explicit sort — the panel must not depend on per-request server
 * order once several requests' rows are concatenated.
 */
export function mergeActionTimelines(threads: ApprovalActionLite[][]): ApprovalActionLite[] {
  return threads
    .flat()
    .sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')));
}

export const RecordApprovalsPanel: React.FC<RecordApprovalsPanelProps> = ({
  approvals,
  currentUserId,
  className,
}) => {
  const { t } = useObjectTranslation();
  // objectstack#29070: on a phone Send reminder is a 44 px target (`lg`), not
  // the 24 px chip it is beside the approver chips on a desktop.
  const isMobile = useIsMobile();
  const tr = React.useCallback(
    (key: string, defaultValue: string, opts?: Record<string, unknown>) =>
      String(t(`approvalsInbox.${key}`, { defaultValue, ...opts })),
    [t],
  );

  const { available, requests, pendingRequest } = approvals;
  // Newest-first from the hook; the pending row (at most one) leads the header.
  const headline = pendingRequest ?? requests[0] ?? null;

  const [actions, setActions] = React.useState<ApprovalActionLite[]>([]);
  const [actionsLoading, setActionsLoading] = React.useState(false);
  // objectstack#46496 — a colleague who may take the request back because they
  // may edit the record is served no history of it. An empty timeline would tell
  // them that nothing happened, so the part is left out until they are served one.
  const historyWithheld = pendingRequest?.viewer?.can_recall_as_editor === true && actions.length === 0;
  const [reminding, setReminding] = React.useState(false);
  const previewing = usePreviewMode();
  const inDesignMode = useDesignModeActive();

  /**
   * Resolve the pending approvers the SERVER could not name (`77f846a8b`).
   *
   * `positi…ager` was `formatIdentity('position:sales_manager')` — the raw
   * engine reference, middle-truncated to fit its chip. The gate below keeps
   * this free on a backend that resolves its own slate: a request whose
   * `pending_approver_names` covers every id yields an empty list, and the
   * hook never touches the adapter. The queue / position references the
   * pending slots were expanded from (`pending_approver_origins`) load with
   * them, so each person's chip can name where they came from.
   */
  const approverRefs = React.useMemo(
    () => [...unresolvedApproverRefs(pendingRequest), ...approverOriginRefs(pendingRequest)],
    [pendingRequest],
  );
  const approverDirectory = useApproverDirectory(approverRefs);
  const namesakeEmails = useNamesakeEmails(pendingRequest, actions);
  const approverCopy = React.useMemo<ApproverDisplayCopy>(
    () => approverCopyFrom(t as unknown as Parameters<typeof approverCopyFrom>[0]),
    [t],
  );

  // Reload key: the id set plus each request's decision state, as a stable
  // string — so the timeline refetches when a decision lands (the host's
  // hook refresh flips `status` or bumps the enriched `decision_progress`
  // tally), but NOT on every refresh returning identical data in new arrays.
  const requestIdsKey = requests
    .map((r) => `${r.id} ${r.status} ${r.decision_progress?.got ?? ''}`)
    .join(',');

  const reloadActions = React.useCallback(async () => {
    const ids = requestIdsKey
      ? requestIdsKey.split(',').map((k) => k.split(' ')[0])
      : [];
    if (ids.length === 0) {
      setActions([]);
      return;
    }
    setActionsLoading(true);
    try {
      const threads = await Promise.all(
        ids.map((id) => listApprovalActions(id).catch(() => [] as ApprovalActionLite[])),
      );
      setActions(mergeActionTimelines(threads));
    } finally {
      setActionsLoading(false);
    }
  }, [requestIdsKey]);

  React.useEffect(() => {
    void reloadActions();
  }, [reloadActions]);

  /**
   * Remind is the submitter's lever (server-authorized): prefer the
   * server-resolved `viewer.is_submitter` from the enriched pending row and
   * fall back to a plain id match for backends predating framework#3310.
   *
   * The derivation moved to `isSubmitterOf` unchanged (`830ed5803`) so the
   * record band's Recall gate reads the SAME answer — two copies of it would be
   * two definitions of who submitted. `?? false` restates this call site's own
   * reading of "no pending request": there is nothing to remind about, so the
   * button is gone either way.
   */
  const isSubmitter = isSubmitterOf(pendingRequest, currentUserId) ?? false;

  const handleRemind = React.useCallback(async () => {
    if (!pendingRequest) return;
    // A preview draws a real record's request, and the reminder does not go
    // through the action runner a preview holds, so it is held here
    // (objectstack#46307).
    if (previewing) {
      toast.info(String(t('actions.notRunInPreview', {
        defaultValue: 'Actions run only on the real page, not in this preview.',
      })));
      return;
    }
    // Nor in the app's Design mode (objectstack#46438).
    if (inDesignMode) {
      toast.info(String(t('actions.notRunInDesignMode')));
      return;
    }
    setReminding(true);
    try {
      const out = await remindApprovalRequest(pendingRequest.id);
      toast.success(tr('remindSuccess', 'Reminder sent to {{count}} approver(s)', {
        count: out?.notified ?? 0,
      }));
      await reloadActions();
    } catch (err: any) {
      toast.error(
        err?.code === 'THROTTLED' || err?.status === 429
          // The server's localized wait when it sent one (objectstack#40392), else the static line.
          ? err?.userMessage || tr('remindThrottled', 'A reminder was sent recently — try again later.')
          : err?.message || tr('loadFailed', 'Failed to load request'),
      );
    } finally {
      setReminding(false);
    }
  }, [pendingRequest, previewing, inDesignMode, reloadActions, t, tr]);

  // After all hooks: an unavailable plugin or a record with no requests
  // renders no chrome at all.
  if (!available || requests.length === 0 || !headline) return null;

  const statusLabel = (status: string): string => {
    switch (status) {
      case 'pending': return tr('statusPending', 'Pending');
      case 'approved': return tr('statusApproved', 'Approved');
      case 'rejected': return tr('statusRejected', 'Rejected');
      case 'recalled': return tr('statusRecalled', 'Recalled');
      case 'returned': return tr('statusReturned', 'Returned for revision');
      default: return status;
    }
  };

  /**
   * A timeline row's step label is its request's (objectui#13248). The server
   * writes `sys_approval_action.step_label` as a copy of the owning request's
   * step label, but `GET /approvals/requests/:id/actions` does not serve that
   * column: `rowFromAction`, like the spec's `ApprovalActionRow`, names only
   * `step_name`. The request rows this panel already holds serve `step_label`
   * from the same chain, and every row in the timeline belongs to one of them
   * (the threads are read per request id), so the row reads it there. Without
   * this the row drew the prettified node id ("Manager Review") where the flow
   * author wrote "Sales Manager Review".
   */
  const stepLabelByRequest = new Map(requests.map((r) => [r.id, r.step_label]));
  const actionStepText = (a: ApprovalActionLite): string | null =>
    stepDisplayText(stepLabelByRequest.get(a.request_id), a.step_name);

  const dp = pendingRequest?.decision_progress;
  const eligible = eligibleApproverCount(pendingRequest);
  const stepText = headline.status === 'pending'
    ? stepDisplayText(headline.step_label, headline.current_step)
    : null;

  return (
    <div className={cn('rounded-lg border bg-card', className)} data-testid="record-approvals-panel">
      <div className="flex items-center justify-between gap-2 px-4 py-3 border-b">
        <div className="flex items-center gap-2 min-w-0 text-sm font-medium">
          <Stamp className="h-4 w-4 shrink-0 text-muted-foreground" />
          <span>{t('detail.approvalsPanelTitle', { defaultValue: 'Approvals' })}</span>
          <span className="truncate text-xs font-normal text-muted-foreground">
            {headline.process_label || prettifyMachineName(headline.process_name)}
            {stepText ? ` · ${stepText}` : ''}
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {(headline.round ?? 1) > 1 && (
            <Badge variant="outline" className="text-xs text-muted-foreground">
              {tr('roundChip', 'Round {{n}}', { n: headline.round })}
            </Badge>
          )}
          <Badge variant="outline" className={cn('font-medium', STATUS_CLASSES[headline.status] ?? '')}>
            {statusLabel(headline.status)}
          </Badge>
        </div>
      </div>

      <div className="px-4 py-3 space-y-3">
        {/* Flow-level step line — the pending request's own route, as the
            approvals get serves it (`flow_route`, objectstack#26668): the
            steps its run passed, the pending one, and the steps ahead the
            flow's graph decides. Never the graph's trunk (`flow_steps`,
            objectstack#26563). Vertical at every step count (objectui#5554);
            it draws nothing under two steps. */}
        <ApprovalStepLine steps={pendingRequest?.flow_route?.steps} />

        {/* Aggregation progress — the pending node's server-computed tally
            (unanimous / quorum approvals, per-group countersign), drawn by
            the shared indicator and never re-derived client-side. */}
        {dp && <DecisionProgressIndicator progress={dp} eligibleApprovers={eligible} />}

        {/* The step's approvers named no one, so the request waits on the
            organization's administrators: said to every reader where the
            panel says who it waits on, with the administrators' next step for
            a reader who may hand it on. Why is the timeline's own note. */}
        {pendingRequest && waitsOnAdministratorsOnly(pendingRequest) && (
          <div
            role="status"
            data-testid="approval-admin-rescue-notice"
            className="flex gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300"
          >
            <UserRoundX className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <div className="min-w-0 space-y-1">
              <p>
                {tr(
                  'adminRescueNotice',
                  "No approver this step names could be found, so the request went to the organization's administrators. The activity below says why.",
                )}
              </p>
              {mayHandOn(pendingRequest) && (
                <p data-testid="approval-admin-rescue-hint">
                  {tr(
                    'adminRescueHint',
                    'Give the step its approvers (a holder for a position, for one) so later requests reach them, and hand this one to the right person with Reassign.',
                  )}
                </p>
              )}
            </div>
          </div>
        )}

        {/* objectstack#42901 — no one is on the step's slate, so no reminder
            is offered: the notice says so to every reader, then the one next
            step this reader has. An administrator hands the request on (the
            record header leads with Reassign); the submitter reads whom to
            ask. */}
        {pendingRequest && waitsOnNoOne(pendingRequest) && (
          <div
            role="status"
            data-testid="approval-no-approver-notice"
            className="flex gap-2 rounded-md border border-warning/40 bg-warning-subtle px-3 py-2 text-xs text-warning-subtle-foreground"
          >
            <UserRoundX className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <div className="min-w-0 space-y-1">
              <p>{tr('noApproverNotice', 'No one can approve this request yet.')}</p>
              {mayHandOn(pendingRequest) ? (
                <p data-testid="approval-no-approver-next">
                  {tr(
                    'noApproverHandOn',
                    'Hand it to someone who can approve it with Reassign. If no member can, add one to the organization first.',
                  )}
                </p>
              ) : isSubmitter ? (
                <p data-testid="approval-no-approver-next">
                  {tr(
                    'noApproverAsk',
                    'Ask an administrator of your organization to reassign it to someone who can approve it.',
                  )}
                </p>
              ) : null}
            </div>
          </div>
        )}

        {/* Who the pending step waits on — THE read this panel exists for:
            server-resolved names (group approvers labeled with their group),
            visible to every record reader, not just approvers. */}
        {pendingRequest && (pendingRequest.pending_approvers || []).length > 0 && (
          <div>
            <div className="text-xs text-muted-foreground mb-1">
              {tr('waitingOn', 'Waiting on')}
            </div>
            <div className="flex flex-wrap gap-1">
              {approverChips(pendingRequest, { directory: approverDirectory, copy: approverCopy, emails: namesakeEmails }).map((chip, i) => (
                <Badge
                  key={`${chip.label}-${chip.group ?? ''}-${i}`}
                  variant="outline"
                  className="text-xs"
                  /* The raw reference, only where no name answered for it. */
                  title={chip.title}
                  data-testid="approver-chip"
                  data-unstaffed={chip.unstaffed ? 'true' : undefined}
                >
                  {chip.person ? <ApproverPersonReference person={chip.person} /> : chip.label}
                  {chip.email && (
                    <span className="ms-1 [unicode-bidi:isolate] text-muted-foreground" data-testid="approver-email">· {chip.email}</span>
                  )}
                  {chip.detail && <span className="ms-1 [unicode-bidi:isolate] text-muted-foreground">· {chip.detail}</span>}
                  {chip.origin && (
                    <span className="ms-1 [unicode-bidi:isolate] text-muted-foreground" data-testid="approver-origin">· {chip.origin}</span>
                  )}
                  {chip.group && <span className="ms-1 [unicode-bidi:isolate] text-muted-foreground">· {chip.group}</span>}
                  {chip.count > 1 && (
                    <span className="ms-1 [unicode-bidi:isolate] text-muted-foreground">
                      · {String(t('approvalsInbox.approverSlots', {
                        defaultValue: 'holds {{count}} approver slot(s)',
                        count: chip.count,
                      }))}
                    </span>
                  )}
                </Badge>
              ))}
              {isSubmitter && reminderReachesSomeone(pendingRequest) && (
                <Button
                  variant="outline"
                  size={isMobile ? 'lg' : 'sm'}
                  className={isMobile ? 'gap-1.5 px-4' : 'h-6 gap-1 px-2 text-xs'}
                  disabled={reminding}
                  onClick={() => void handleRemind()}
                >
                  {reminding ? <Loader2 className="h-3 w-3 animate-spin" /> : <Send className="h-3 w-3" />}
                  {tr('remindBtn', 'Send reminder')}
                </Button>
              )}
            </div>
          </div>
        )}

        {/* Merged action timeline — the approval story the record's own audit
            history cannot tell (the engine mirrors fields as `runAs:'system'`,
            and decisions live in sys_approval_action, not record history). */}
        {!historyWithheld && (
          <div>
            <div className="text-xs text-muted-foreground mb-2">
              {tr('history', 'Activity')}
            </div>
            <ApprovalActionTimeline actions={actions} loading={actionsLoading} stepText={actionStepText} actorEmails={namesakeEmails} />
          </div>
        )}
      </div>
    </div>
  );
};

export default RecordApprovalsPanel;
