/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The approval action timeline: one entry per `sys_approval_action` row, its
 * kind, who acted, the step, when, a reassignment's from and to, the comment
 * and the attachments (each opened through its short-lived signed URL).
 *
 * One markup for both places that tell an approval's story, so the two cannot
 * drift: the business record's approvals panel (`RecordApprovalsPanel`, the
 * merged threads of every request on the record) and the approval request's
 * own page, whose right rail ends with it (objectstack#34588). Each caller
 * reads its rows and passes them in the order it draws them; the step each
 * row names is the caller's to resolve (`stepText`), because the actions
 * route does not serve a row's step label (objectui#13248).
 *
 * Copy is the Approval Center's `approvalsInbox.*` keys, verbatim.
 */

import * as React from 'react';
import { toast } from 'sonner';
import { Badge } from '@object-ui/components';
import { formatDateTime } from '@object-ui/core';
import { createAuthenticatedFetch } from '@object-ui/auth';
import { useDisplayLocale } from '@object-ui/i18n';
import { FilePreviewHostContext, isViewOnlyRefusal } from '@object-ui/fields';
import { useObjectTranslation } from '@object-ui/react';
import { Loader2, Paperclip, ShieldAlert } from 'lucide-react';
import type { ApprovalActionKind, ApprovalActionRow } from '@objectstack/spec/contracts';
import type { ApprovalActionAttachmentLite, ApprovalActionLite } from '../../hooks/useRecordApprovals.js';
import { isViaOverrideRow, isViaStandbyRow } from '../../utils/approvalOverride.js';
import { isSystemNote } from '../../utils/approvalSystemNote.js';
import { formatIdentity } from '../../utils/approverIdentity.js';
import { useApproverDirectory, type ApproverDirectory } from '../../hooks/useApproverDirectory.js';

/** Timeline dot color per action kind — same palette as the Approval Center. */
const ACTION_DOT: Record<string, string> = {
  approve: 'bg-emerald-500',
  reject: 'bg-destructive',
  submit: 'bg-blue-500',
  reassign: 'bg-indigo-500',
  remind: 'bg-amber-500',
  request_info: 'bg-amber-500',
  comment: 'bg-slate-400',
  escalate: 'bg-red-500',
  revise: 'bg-violet-500',
  resubmit: 'bg-blue-500',
  restore: 'bg-teal-500',
  cancel: 'bg-slate-500',
  ooo_substitute: 'bg-indigo-300',
};

/**
 * The label of every kind the server writes (`APPROVAL_ACTION_KINDS`), as an
 * `approvalsInbox.*` key and its English default. Exhaustive by type, so a
 * kind added to the contract does not compile here without its label; the
 * timeline's enumeration test renders each one. A `restore` row's refused and
 * nothing-put-back readings, and a system note, are told apart before this.
 */
const ACTION_LABEL = {
  submit: ['actSubmit', 'Submitted'],
  approve: ['actApprove', 'Approved'],
  reject: ['actReject', 'Rejected'],
  recall: ['actRecall', 'Recalled'],
  escalate: ['actEscalate', 'SLA escalated'],
  reassign: ['actReassign', 'Reassigned'],
  remind: ['actRemind', 'Reminder sent'],
  request_info: ['actRequestInfo', 'Requested more info'],
  comment: ['actComment', 'Commented'],
  revise: ['actRevise', 'Sent back for revision'],
  resubmit: ['actResubmit', 'Resubmitted'],
  // The platform voided the request (nobody decided or withdrew it); the
  // server's own activity-feed line for it, `approvalActivityCancelled`.
  cancel: ['actCancel', 'Approval request cancelled'],
  // An out-of-office approver's slot went to their cover; the row's note
  // names the two.
  ooo_substitute: ['actOooSubstitute', 'Routed to an out-of-office cover'],
  restore: ['actRestore', 'Restored to the values before submission'],
} as const satisfies Record<ApprovalActionKind, readonly [string, string]>;

type RestoreRefusedCause = NonNullable<ApprovalActionRow['restore_refused_cause']>;

/**
 * The line naming why a restore was refused, for each cause the server serves
 * (`restore_refused_cause`), worded as the server's own activity-feed and
 * notice sentences for the same causes.
 */
const RESTORE_REFUSED_CAUSE_LABEL = {
  app: ['restoreRefusedCauseApp', 'A rule or hook of the app refused the write'],
  unreadable: ['restoreRefusedCauseUnreadable', 'The record could not be read'],
  kept_changing: ['restoreRefusedCauseKeptChanging', 'The record kept changing'],
  unguarded: ['restoreRefusedCauseUnguarded', 'A value could not be written safely'],
} as const satisfies Record<RestoreRefusedCause, readonly [string, string]>;

/** The dot of a `restore` row whose write was refused: the record kept its values. */
const REFUSED_RESTORE_DOT = 'bg-orange-500';

/** The dot of a `restore` row that put back no field: the restore's own hue, lighter, as nothing changed. */
const UNCHANGED_RESTORE_DOT = 'bg-teal-300';

/**
 * A `restore` row whose write was refused. The platform writes the restore
 * row with no actor; a refused one, and only a refused one, carries the
 * server's fixed English sentence for its cause in `comment` (the same test
 * the server's own reader of that row applies). The timeline names it with
 * its own label and dot; below it, the cause in the reader's language where
 * the server serves it (`restore_refused_cause`), else the sentence as the
 * row's note.
 */
export function isRefusedRestore(a: Pick<ApprovalActionLite, 'action' | 'comment'>): boolean {
  return a.action === 'restore' && typeof a.comment === 'string' && a.comment.trim() !== '';
}

/**
 * A `restore` row that ran and put back no field: every field it held a prior
 * value for was skipped (moved, closed or not landed). The server writes it
 * with no note, as it writes one that put fields back; only its
 * `restore_unchanged` tells the two apart. Read {@link isRefusedRestore}
 * first: a refused restore puts back nothing too, and says why.
 */
export function isUnchangedRestore(a: Pick<ApprovalActionLite, 'action' | 'comment' | 'restore_unchanged'>): boolean {
  return a.action === 'restore' && !isRefusedRestore(a) && a.restore_unchanged === true;
}

/** The two people and the reason an `ooo_substitute` row's stored note names. */
export interface OooSubstituteNote {
  /** The out-of-office approver's user id. */
  from: string;
  /** The substitute's user id. */
  to: string;
  /** The reason the server recorded, or `null` when it wrote none. */
  reason: string | null;
}

/**
 * The stored note of an `ooo_substitute` row, read back into its parts.
 *
 * The approvals service writes that row's `comment` as the two user ids and,
 * when it has one, the reason: `FROM → TO` or `FROM → TO — REASON`. It keeps
 * the ids on purpose (the row is an audit trail of identities), so naming the
 * people is the reader's job. A note of any other shape, or on any other
 * kind, is `null`: the timeline then shows it as written.
 */
export function parseOooSubstituteNote(
  a: Pick<ApprovalActionLite, 'action' | 'comment'>,
): OooSubstituteNote | null {
  if (a.action !== 'ooo_substitute' || typeof a.comment !== 'string') return null;
  const m = /^(\S+) \u2192 (\S+)(?: \u2014 ([\s\S]*\S[\s\S]*))?$/u.exec(a.comment.trim());
  if (!m) return null;
  return { from: m[1], to: m[2], reason: m[3]?.trim() || null };
}

/** The directory reference a user id is looked up by (`useApproverDirectory`). */
const userRef = (id: string): string => `user:${id}`;

/**
 * Both people of an `ooo_substitute` row by name, from the console's directory
 * read of `sys_user`, and the reason; `null` when the note does not parse or
 * either person has no name the reader can read (no row, or the read was
 * refused). The row then keeps its stored note: half a sentence of names
 * beside an id would read as two different kinds of person.
 */
function oooSubstituteNames(
  a: ApprovalActionLite,
  directory: ApproverDirectory,
): { from: string; to: string; reason: string | null } | null {
  const note = parseOooSubstituteNote(a);
  if (!note) return null;
  const from = directory[userRef(note.from)]?.label;
  const to = directory[userRef(note.to)]?.label;
  return from && to ? { from, to, reason: note.reason } : null;
}

/**
 * An action's time in the record page's one datetime face: core's compact
 * face, the one the page's highlight chips and every `datetime` cell draw
 * (objectstack#35415), in the host's display zone. `locale` is REQUIRED: the
 * timeline's action times used to be formatted with no tag, i.e. in the
 * MACHINE's locale (objectui#9909). The timeline passes `useDisplayLocale()`.
 */
function formatDate(s: string | null | undefined, locale: string): string {
  if (!s) return '—';
  const text = formatDateTime(s, { locale, style: 'compact' });
  return text === '—' ? s : text;
}

export interface ApprovalActionTimelineProps {
  /** The rows, in the order they are drawn. */
  actions: readonly ApprovalActionLite[];
  /** True while the first read has not answered: a spinner instead of "No actions yet." */
  loading?: boolean;
  /** The step a row names, as a reader should see it; null names none. */
  stepText?: (action: ApprovalActionLite) => string | null;
  /** The email of an actor whose name someone else on the request also has, by `actor_id` (`useNamesakeEmails`). */
  actorEmails?: Record<string, string>;
}

export function ApprovalActionTimeline({ actions, loading = false, stepText, actorEmails }: ApprovalActionTimelineProps) {
  const { t } = useObjectTranslation();
  const displayLocale = useDisplayLocale();
  const tr = React.useCallback(
    (key: string, defaultValue: string, opts?: Record<string, unknown>) =>
      String(t(`approvalsInbox.${key}`, { defaultValue, ...opts })),
    [t],
  );

  /**
   * Open a timeline attachment via its short-lived signed URL — same
   * user-gesture-preserving dance as the Approval Center (framework#3266
   * follow-up): open the tab synchronously, then point it at the URL.
   */
  const authFetch = React.useMemo(() => createAuthenticatedFetch(), []);
  const host = React.useContext(FilePreviewHostContext);
  const openAttachment = React.useCallback(async (att: ApprovalActionAttachmentLite) => {
    // The console's own page for the file, where the screen is marked or this
    // person may view the file and not download it (objectstack#46121).
    const pageHref = host?.pageHref({ id: att.id, name: att.name || att.id, mimeType: att.mimeType, size: att.size });
    if (host?.marked && pageHref) {
      window.open(pageHref, '_blank', 'noopener');
      return;
    }
    const win = window.open('', '_blank', 'noopener');
    try {
      const base = String((import.meta as any).env?.VITE_SERVER_URL || '').replace(/\/$/, '');
      const res = await authFetch(`${base}/api/v1/storage/files/${encodeURIComponent(att.id)}/url?purpose=open`);
      if (!res.ok) {
        const refusal = await res.json().catch(() => null);
        if (pageHref && isViewOnlyRefusal(refusal?.error ?? refusal)) {
          if (win) win.location.href = pageHref;
          else window.open(pageHref, '_blank', 'noopener');
          return;
        }
        throw new Error(`HTTP_${res.status}`);
      }
      const body = await res.json().catch(() => null);
      const raw = body?.data?.url ?? body?.url;
      if (!raw) throw new Error('NO_URL');
      const url = /^https?:\/\//i.test(raw) ? raw : `${base}${raw}`;
      if (win) win.location.href = url;
      else window.open(url, '_blank', 'noopener');
    } catch {
      win?.close();
      toast.error(tr('attachmentOpenFailed', 'Could not open the attachment — please try again'));
    }
  }, [authFetch, host, tr]);

  const labelText = ([key, defaultValue]: readonly [string, string]): string => tr(key, defaultValue);

  const actionText = (a: ApprovalActionLite): string =>
    isSystemNote(a) ? tr('actSystemNote', 'System note')
      : isRefusedRestore(a) ? tr('actRestoreRefused', 'The values before submission were not put back')
      : isUnchangedRestore(a) ? tr('actRestoreUnchanged', 'No value was put back to before submission')
      : Object.prototype.hasOwnProperty.call(ACTION_LABEL, a.action)
        ? labelText(ACTION_LABEL[a.action as ApprovalActionKind])
        : a.action;

  /**
   * A refused restore's cause, in the reader's language, when the server
   * serves it; `null` otherwise, and the row's note shows as written. A
   * refusal by the app names its rule where the server serves one
   * (`restore_refused_rule`): the rule is what an administrator acts on.
   */
  const refusedCauseText = (a: ApprovalActionLite): string | null => {
    const cause = isRefusedRestore(a) ? a.restore_refused_cause : undefined;
    if (!cause || !Object.prototype.hasOwnProperty.call(RESTORE_REFUSED_CAUSE_LABEL, cause)) return null;
    const rule = cause === 'app' && typeof a.restore_refused_rule === 'string' ? a.restore_refused_rule.trim() : '';
    return rule
      ? tr('restoreRefusedCauseAppRule', "Rule '{{rule}}' of the app refused the write", { rule })
      : labelText(RESTORE_REFUSED_CAUSE_LABEL[cause]);
  };

  const actorName = (a: ApprovalActionLite): string =>
    a.actor_id === 'system:sla'
      ? tr('systemSlaActor', 'System (SLA)')
      : !a.actor_id
        ? tr('systemActor', 'System')
        : a.actor_name ?? formatIdentity(a.actor_id);

  /** The whole id on hover, only where the line itself has no name and shows the id shortened. */
  const unnamedActorId = (a: ApprovalActionLite): string | undefined =>
    a.actor_name || a.actor_id === 'system:sla' ? undefined : a.actor_id || undefined;

  const actionStepText = (a: ApprovalActionLite): string | null => stepText?.(a) ?? null;

  // The people an out-of-office substitution names, looked up by user id in
  // the same directory read that names approvers elsewhere on the page. Rows
  // of no other kind add nothing, so a timeline without one reads nothing.
  const oooRefs = React.useMemo(() => {
    const refs: string[] = [];
    for (const a of actions) {
      const note = parseOooSubstituteNote(a);
      if (note) refs.push(userRef(note.from), userRef(note.to));
    }
    return refs;
  }, [actions]);
  const directory = useApproverDirectory(oooRefs);

  return loading && actions.length === 0 ? (
    <div className="text-xs text-muted-foreground flex items-center gap-2">
      <Loader2 className="h-3.5 w-3.5 animate-spin" />
      {tr('loadingMore', 'Loading…')}
    </div>
  ) : actions.length === 0 ? (
    <div className="text-xs text-muted-foreground">{tr('noActions', 'No actions yet.')}</div>
  ) : (
    <ol className="relative space-y-3 ps-5 before:absolute before:start-[7px] before:top-1 before:bottom-1 before:w-px before:bg-border">
      {actions.map((a) => {
        const ooo = oooSubstituteNames(a, directory);
        return (
        <li key={a.id} className="relative text-xs">
          {/* objectui#5178 — an admin override does not wear the ordinary
              decision's dot. `approve` is emerald here, which is exactly
              the "byte-for-byte like an ordinary approval" the card
              reports; an override gets the amber attention dot instead,
              so the distinction survives a glance down the timeline. */}
          <span
            className={`absolute -start-[18px] top-1 h-3 w-3 rounded-full ring-2 ring-background ${
              isViaOverrideRow(a) ? 'bg-amber-500'
                : isRefusedRestore(a) ? REFUSED_RESTORE_DOT
                : isUnchangedRestore(a) ? UNCHANGED_RESTORE_DOT
                : ACTION_DOT[a.action] ?? 'bg-muted-foreground'
            }`}
            data-testid="approval-action-dot"
            aria-hidden
          />
          <div className="flex items-baseline gap-1.5 flex-wrap">
            <span className="font-medium">{actionText(a)}</span>
            <span className="text-muted-foreground">·</span>
            <span title={unnamedActorId(a)}>{actorName(a)}</span>
            {a.actor_id && actorEmails?.[a.actor_id] && (
              <span className="text-muted-foreground" data-testid="approval-action-actor-email">
                · {actorEmails[a.actor_id]}
              </span>
            )}
            {/* The marker framework#4466 wrote and nothing read. Only an
                explicit `via_override: true` earns it — see
                `isViaOverrideRow` for why "not recorded" must not
                render as either answer. */}
            {isViaOverrideRow(a) && (
              <Badge
                variant="outline"
                className="gap-1 border-amber-500/60 px-1.5 py-0 text-xs font-medium text-amber-700 dark:text-amber-400"
                title={tr('viaOverrideHint', 'The actor held no approver slot on this step — admitted by the admin-override path.')}
                data-testid="via-override-chip"
              >
                <ShieldAlert className="h-3 w-3" aria-hidden />
                {tr('viaOverrideChip', 'Admin override')}
              </Badge>
            )}
            {isViaStandbyRow(a) && (
              <Badge
                variant="outline"
                className="px-1.5 py-0 text-xs font-medium"
                title={tr('viaStandbyHint', 'They were not asked for this approval: the step names them as a stand-by approver, who may decide it in place of its approvers.')}
                data-testid="via-standby-chip"
              >
                {tr('viaStandbyChip', 'Stand-by approver')}
              </Badge>
            )}
            {actionStepText(a) && (
              <span className="text-muted-foreground" data-testid="approval-action-step">
                · {actionStepText(a)}
              </span>
            )}
            <span className="ms-auto text-muted-foreground text-xs">
              {formatDate(a.created_at, displayLocale)}
            </span>
          </div>
          {a.action === 'reassign' && (a.reassign_from || a.reassign_to) && (
            <div className="text-muted-foreground mt-0.5">
              {tr('reassignFromTo', 'from {{from}} to {{to}}', {
                from: a.reassign_from_name ?? formatIdentity(a.reassign_from),
                to: a.reassign_to_name ?? formatIdentity(a.reassign_to),
              })}
            </div>
          )}
          {ooo ? (
            // The line names the people and the reason reads as the row's note;
            // the stored note itself names them by id, so it is not drawn.
            <>
              <div className="text-muted-foreground mt-0.5" data-testid="ooo-substitute-people">
                {tr('reassignFromTo', 'from {{from}} to {{to}}', {
                  from: ooo.from,
                  to: ooo.to,
                })}
              </div>
              {ooo.reason && (
                <div className="text-muted-foreground italic mt-0.5">"{ooo.reason}"</div>
              )}
            </>
          ) : refusedCauseText(a) ? (
            // The cause line names the rule itself where one is served, so it
            // reads on touch and to a screen reader; the server's English
            // sentence is only an extra on hover.
            <div className="text-muted-foreground mt-0.5" title={a.comment ?? undefined} data-testid="restore-refused-cause">
              {refusedCauseText(a)}
            </div>
          ) : a.comment && (
            <div className="text-muted-foreground italic mt-0.5">"{a.comment}"</div>
          )}
          {Array.isArray(a.attachments) && a.attachments.length > 0 && (
            <div className="flex flex-wrap gap-1.5 mt-1">
              {a.attachments.map((att, i) => (
                <button
                  key={att.id || i}
                  type="button"
                  onClick={() => void openAttachment(att)}
                  className="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full border text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
                  title={att.name || att.id}
                >
                  <Paperclip className="h-3 w-3" />
                  {att.name
                    || `${tr('attachmentChip', 'Attachment')}${a.attachments!.length > 1 ? ` ${i + 1}` : ''}`}
                </button>
              ))}
            </div>
          )}
        </li>
        );
      })}
    </ol>
  );
}
