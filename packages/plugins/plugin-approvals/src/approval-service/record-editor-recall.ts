// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// [#46496] `recallBy: 'record_editors'`: whoever may edit the record may take
// its waiting request back.
//
// The step's author says it, for the case where the submitter is away and a
// colleague needs the record. The rule is asked in three places and written
// here once, so the button, the read and the door cannot disagree:
//
//  - the recall door admits the colleague (`ApprovalService.recall`);
//  - the request, read by id or in the list of ONE record, is served to them,
//    as its row alone ({@link requestRowAlone}): they must see that there is a
//    request to take back, and nothing it holds of the record;
//  - `viewer.can_recall_as_editor` draws the button ({@link attachCanRecallAsEditor}).
//
// ⛔ The colleague joins none of these by `visibleRequestIds`: every door that
// acts on a request, its history, its files and the generic data door read
// through that set, and they answer the colleague as a stranger.
//
// "May edit the record" is the security service's own judgement of an update
// of it by this person (`ISecurityService.explain`), never a second copy of
// the rule. The answer is no wherever it cannot be had: no security service,
// a refusal, an error.
//
// A leaf module: it imports nothing from `../approval-service.ts`.

import { admitsOrganizationRecord, isExternalAudienceContext, withoutOperationPrivateKeys } from '@objectstack/core';
import type { ApprovalRequestRow, SecurityContext } from '@objectstack/spec/contracts';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { APPROVAL_REQUEST_CHILD_OBJECTS } from '../request-read-gate.js';
import type { ApprovalEngine, ObjectReadAdmissionSource } from './options.js';
import { parseJson } from './parse-json.js';

/** May this caller take the stored request `raw` back because they may edit its record? One caller, one call. */
export type RecordEditorQuestion = (raw: any) => Promise<boolean>;

interface QuestionHost {
  readonly security: ObjectReadAdmissionSource | undefined;
  readonly logger?: { debug?(message: string, meta?: Record<string, unknown>): void };
}

/**
 * Is the stored request `raw` one its step opens to the people who may edit
 * the record? A `pending` request alone (a returned one stays with its
 * submitter), by the opening's own config snapshot, and only by the literal
 * `record_editors`. ⛔ Never a request about an approvals table: its record is
 * read through this service, which would ask the question again.
 */
export function opensRecallToRecordEditors(raw: any): boolean {
  if (raw?.status !== 'pending' || !raw.object_name || !raw.record_id) return false;
  const object = String(raw.object_name);
  if (object === 'sys_approval_request' || APPROVAL_REQUEST_CHILD_OBJECTS.includes(object)) return false;
  return parseJson<{ recallBy?: unknown }>(raw.node_config_json, {})?.recallBy === 'record_editors';
}

/**
 * Is `context` a person of the organization, acting for themselves? A test of
 * what the caller IS, so a kind of principal it does not name is refused: an
 * agent, a service principal, a guest, a system context, whoever acts on
 * behalf of another, and an external member.
 */
function isColleague(context: ExecutionContext | undefined): boolean {
  if (!context?.userId || context.isSystem) return false;
  if (context.principalKind !== undefined && context.principalKind !== 'human') return false;
  return !context.onBehalfOf && !isExternalAudienceContext(context);
}

/**
 * The question for one caller and one call of the service. A record is judged
 * once, however many of its requests are asked about; ⛔ never keep it for a
 * second call, since the right is the one held at that moment.
 */
export function recordEditorQuestion(host: QuestionHost, context: ExecutionContext): RecordEditorQuestion {
  const judged = new Map<string, Promise<boolean>>();
  return async (raw) => {
    if (!isColleague(context) || !opensRecallToRecordEditors(raw)) return false;
    if (!admitsOrganizationRecord(context, raw.organization_id)) return false;
    const object = String(raw.object_name);
    const recordId = String(raw.record_id);
    const key = JSON.stringify([object, recordId]);
    let answer = judged.get(key);
    if (!answer) judged.set(key, answer = mayEditRecord(host, object, recordId, context));
    return answer;
  };
}

/**
 * The platform's judgement of an update of the record by this person: the
 * object level (`allowed`) and this record (`record.visible`), both. The
 * approval's own lock is no part of it, and it covers no single field and no
 * validation rule.
 */
async function mayEditRecord(
  { security, logger }: QuestionHost,
  object: string,
  recordId: string,
  context: ExecutionContext,
): Promise<boolean> {
  try {
    const service = security?.();
    if (typeof service?.explain !== 'function') return false;
    const decision = await service.explain(
      { object, operation: 'update', recordId },
      withoutOperationPrivateKeys(context as unknown as Record<string, unknown>) as SecurityContext,
    );
    return decision?.allowed === true && decision.record?.visible === true;
  } catch (err) {
    logger?.debug?.('[approvals] could not judge whether the caller may edit the record; answered as no', {
      object, error: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}

/**
 * The requests of one record the caller sees ONLY because they may take them
 * back: for the list and the count of that record. `visible` is what the
 * caller sees by every other rule, `null` for everything. A list that names no
 * record is not asked (the inbox is a work queue, not a place to browse), nor
 * one with a free-text search, which matches on values the row does not serve.
 */
export async function requestsSeenAsRecordEditor(
  engine: Pick<ApprovalEngine, 'find'>,
  filter: { object?: string; recordId?: string; q?: string } | undefined,
  visible: ReadonlySet<string> | null,
  mayRecall: RecordEditorQuestion,
  read: { organization: Readonly<Record<string, unknown>>; limit: number; context: unknown },
): Promise<Set<string>> {
  const seen = new Set<string>();
  if (!visible || !filter?.object || !filter.recordId || filter.q?.trim()) return seen;
  const rows = await engine.find('sys_approval_request', {
    where: { object_name: filter.object, record_id: filter.recordId, status: 'pending', ...read.organization },
    fields: ['id', 'organization_id', 'object_name', 'record_id', 'status', 'node_config_json'],
    limit: read.limit,
    context: read.context,
  });
  for (const raw of Array.isArray(rows) ? rows : []) {
    if (!visible.has(String(raw.id)) && await mayRecall(raw)) seen.add(String(raw.id));
  }
  return seen;
}

/** What {@link requestRowAlone} keeps: the row, whom it waits on, and the names that go with them. */
const ROW_ALONE = [
  'id', 'organization_id', 'organization_name', 'object_name', 'object_label', 'record_id', 'status',
  'process_name', 'process_label', 'current_step', 'current_step_index', 'step_label', 'current_step_label',
  'submitter_id', 'submitter_name', 'pending_approvers', 'pending_approver_names',
  'created_at', 'submitted_at', 'updated_at', 'lock_record',
] as const;

/**
 * The request as it is served to a caller who sees it only through the rule
 * above. ⚠️ An allow-list: a member the row gains later is not served until it
 * is named here. What the request holds of its record is said to be withheld
 * (`payload_withheld`), so a client does not draw an empty record.
 */
export function requestRowAlone(row: ApprovalRequestRow): ApprovalRequestRow {
  const source = row as unknown as Record<string, unknown>;
  const alone: Record<string, unknown> = { payload_withheld: true };
  for (const key of ROW_ALONE) if (source[key] !== undefined) alone[key] = source[key];
  return alone as unknown as ApprovalRequestRow;
}

/**
 * Serve `viewer.can_recall_as_editor` on rows `attachViewers` has already
 * decorated: `rows[i]` was served from the stored `raws[i]`. It is the door's
 * own question, so the button is drawn where the door admits. The submitter is
 * not asked about: they take it back as the submitter. Without `mayRecall`
 * (a list that names no record) every row says `false`.
 */
export async function attachCanRecallAsEditor(
  rows: readonly any[],
  raws: readonly any[],
  mayRecall: RecordEditorQuestion | undefined,
): Promise<void> {
  for (const [i, row] of rows.entries()) {
    const viewer = row?.viewer;
    if (!viewer || typeof viewer !== 'object') continue;
    viewer.can_recall_as_editor = !!mayRecall && viewer.is_submitter !== true && await mayRecall(raws[i]);
  }
}
