// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The stored notes of an approval action that name people by id, read back
 * into their parts.
 *
 * The approvals service writes the ids on purpose: the row is an audit trail
 * of identities, so naming the people is the reader's job. Two surfaces do it
 * for both notes: the timeline of one request (`ApprovalActionTimeline.tsx`)
 * and the comment of Setup's Approval History
 * (`../widget-ref-cells/SetupLogCellFaces.tsx`).
 * A note of any other shape, or on any other kind, is `null`: the reader then
 * shows it as written.
 */

import type { ApprovalActionLite } from '../../hooks/useRecordApprovals.js';

type NoteRow = Pick<ApprovalActionLite, 'action' | 'comment'>;

/** The two people and the reason an `ooo_substitute` row's stored note names. */
export interface OooSubstituteNote {
  /** The out-of-office approver's user id. */
  from: string;
  /** The substitute's user id. */
  to: string;
  /** The reason the server recorded, or `null` when it wrote none. */
  reason: string | null;
}

/** An `ooo_substitute` row's `FROM → TO` or `FROM → TO — REASON`. */
export function parseOooSubstituteNote(a: NoteRow): OooSubstituteNote | null {
  if (a.action !== 'ooo_substitute' || typeof a.comment !== 'string') return null;
  const m = /^(\S+) \u2192 (\S+)(?: \u2014 ([\s\S]*\S[\s\S]*))?$/u.exec(a.comment.trim());
  if (!m) return null;
  return { from: m[1], to: m[2], reason: m[3]?.trim() || null };
}

/** The actions an approval step's SLA escalation can be set to. */
export type EscalationAction = 'reassign' | 'auto_approve' | 'auto_reject' | 'notify';

/** What an `escalate` row's stored note says. */
export interface EscalationNote {
  /** The action the step is set to, which is not always the one taken: `detail` says when it was not. */
  does: EscalationAction;
  /** Whom the step names: a position's name, `position:` and that name, a user id or an email. */
  target: string | null;
  /** The sentence the server adds after the action, or `null`. */
  detail: string | null;
}

/** An `escalate` row's `ACTION`, `ACTION → TARGET`, and either with ` — SENTENCE` after it. */
export function parseEscalationNote(a: NoteRow): EscalationNote | null {
  if (a.action !== 'escalate' || typeof a.comment !== 'string') return null;
  const m = /^(reassign|auto_approve|auto_reject|notify)(?: \u2192 (\S+))?(?: \u2014 ([\s\S]*\S[\s\S]*))?$/u.exec(a.comment.trim());
  if (!m) return null;
  return { does: m[1] as EscalationAction, target: m[2] ?? null, detail: m[3]?.trim() || null };
}
