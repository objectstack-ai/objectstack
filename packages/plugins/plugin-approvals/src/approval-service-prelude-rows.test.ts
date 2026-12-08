// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38665 step 0a-5] The request and action row mapping, the pending slate as
 * every door reads it, the SLA deadline and its calendar refusal, the
 * notification payload, the id minter, the organization readers and the
 * decision-output helpers moved out of `approval-service.ts` into
 * `approval-service/rows.ts`, `approval-service/sla-due.ts`,
 * `approval-service/notice.ts`, `approval-service/ids.ts` and
 * `approval-service/decision-outputs.ts`. These pins drive each moved helper
 * through its own module.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { PLATFORM_ADMIN_ADDRESS, readStoredSlate } from './approver-address.js';
import { approvalNotice, type ApprovalNoticeInput } from './approval-service/notice.js';
import { organizationNamed, teamOrganizationOf, uid } from './approval-service/ids.js';
import { DECISION_OUTPUT_VALUE_NOUN, isBlankDecisionOutput } from './approval-service/decision-outputs.js';
import {
  csvSplit,
  normalizeActionAttachment,
  PLATFORM_ADMIN_SLOT_SNAPSHOT_KEY,
  pendingSlateOf,
  platformAdminSlotOpened,
  rowFromAction,
  rowFromRequest,
} from './approval-service/rows.js';
import {
  escalationCountsWorkingTime,
  type SlaDeadline,
  slaDueAt,
  type SlaDueRefusal,
  slaDueRefusalOf,
} from './approval-service/sla-due.js';

const OPENED = '2026-03-06T17:00:00.000Z';

describe('notice.ts: approvalNotice', () => {
  const text = {
    title: 'Approval needed',
    body: 'Please review the invoice.',
    keyedText: { titleKey: 'approval.requested.title', bodyKey: 'approval.requested.body', params: { record: 'INV-1' } },
  };

  it('builds the payload from the literal text and points it at the approvals inbox', () => {
    const notice = approvalNotice(text);
    expect(notice.payload).toEqual({
      title: 'Approval needed',
      body: 'Please review the invoice.',
      actionUrl: '/system/approvals',
    });
    expect(Object.keys(notice.payload).sort()).toEqual(['actionUrl', 'body', 'title']);
  });

  it('hands the catalog keys through as they were built', () => {
    expect(approvalNotice(text).keyedText).toBe(text.keyedText);
  });

  it('is one arm of what notify() takes; the other names a record and a sentence per name', () => {
    const built: ApprovalNoticeInput = approvalNotice(text);
    const about: ApprovalNoticeInput = { about: { object: 'invoice', recordId: 'r1' }, text: () => text };
    expect('payload' in built && built.payload.title).toBe('Approval needed');
    expect('about' in about && about.about.recordId).toBe('r1');
  });
});

describe('ids.ts', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('uid prefixes a random UUID and never repeats', () => {
    const a = uid('req');
    const b = uid('req');
    expect(a).toMatch(/^req_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(a).not.toBe(b);
    expect(uid('act').startsWith('act_')).toBe(true);
  });

  it('uid falls back to a time and random suffix where randomUUID is absent', () => {
    vi.stubGlobal('crypto', undefined);
    const id = uid('req');
    expect(id).toMatch(/^req_[0-9a-z]+_[0-9a-z]{1,8}$/);
    expect(id).not.toMatch(/-/);
  });

  it('organizationNamed reads NULL, absent and blank as no organization', () => {
    expect(organizationNamed(null)).toBeNull();
    expect(organizationNamed(undefined)).toBeNull();
    expect(organizationNamed('')).toBeNull();
  });

  it('organizationNamed names any other value as text', () => {
    expect(organizationNamed('org_a')).toBe('org_a');
    expect(organizationNamed(0)).toBe('0');
    expect(organizationNamed(42)).toBe('42');
  });

  it('teamOrganizationOf answers the team row organization, else the empty text', () => {
    expect(teamOrganizationOf({ organization_id: 'org_a' })).toBe('org_a');
    expect(teamOrganizationOf({ organization_id: 7 })).toBe('7');
    expect(teamOrganizationOf({ organization_id: null })).toBe('');
    expect(teamOrganizationOf({})).toBe('');
    expect(teamOrganizationOf(undefined)).toBe('');
  });
});

describe('decision-outputs.ts', () => {
  it('isBlankDecisionOutput counts nothing, blank text and an empty pick as missing', () => {
    expect(isBlankDecisionOutput(undefined)).toBe(true);
    expect(isBlankDecisionOutput(null)).toBe(true);
    expect(isBlankDecisionOutput('')).toBe(true);
    expect(isBlankDecisionOutput('   ')).toBe(true);
    expect(isBlankDecisionOutput([])).toBe(true);
    expect(isBlankDecisionOutput([null, undefined, '  '])).toBe(true);
  });

  it('isBlankDecisionOutput keeps false, 0, text and a pick holding one value', () => {
    expect(isBlankDecisionOutput(false)).toBe(false);
    expect(isBlankDecisionOutput(0)).toBe(false);
    expect(isBlankDecisionOutput(' u1 ')).toBe(false);
    expect(isBlankDecisionOutput(['', 'u1'])).toBe(false);
    expect(isBlankDecisionOutput([0])).toBe(false);
    expect(isBlankDecisionOutput({})).toBe(false);
  });

  it('DECISION_OUTPUT_VALUE_NOUN names each picker kind and leaves text out', () => {
    expect(DECISION_OUTPUT_VALUE_NOUN).toEqual({
      user: 'user id',
      department: 'department id',
      team: 'team id',
      position: 'position machine name',
    });
    expect(DECISION_OUTPUT_VALUE_NOUN.text).toBeUndefined();
  });
});

describe('rows.ts: the pending slate', () => {
  it('csvSplit is the one stored-slate reading', () => {
    expect(csvSplit).toBe(readStoredSlate);
    expect(csvSplit(' u1, ,u2,')).toEqual(['u1', 'u2']);
    expect(csvSplit(['u1', '', 'u2'])).toEqual(['u1', 'u2']);
    expect(csvSplit(null)).toEqual([]);
  });

  it('keeps the snapshot key the open path writes', () => {
    expect(PLATFORM_ADMIN_SLOT_SNAPSHOT_KEY).toBe('__platformAdminSlotOpened');
  });

  it('platformAdminSlotOpened reads the key off a stored text or a parsed snapshot, true only', () => {
    expect(platformAdminSlotOpened(JSON.stringify({ [PLATFORM_ADMIN_SLOT_SNAPSHOT_KEY]: true }))).toBe(true);
    expect(platformAdminSlotOpened({ [PLATFORM_ADMIN_SLOT_SNAPSHOT_KEY]: true })).toBe(true);
    expect(platformAdminSlotOpened({ [PLATFORM_ADMIN_SLOT_SNAPSHOT_KEY]: 'true' })).toBe(false);
    expect(platformAdminSlotOpened({ [PLATFORM_ADMIN_SLOT_SNAPSHOT_KEY]: 1 })).toBe(false);
    expect(platformAdminSlotOpened({})).toBe(false);
    expect(platformAdminSlotOpened('{not json')).toBe(false);
    expect(platformAdminSlotOpened(null)).toBe(false);
    expect(platformAdminSlotOpened(undefined)).toBe(false);
  });

  it('pendingSlateOf keeps the platform administrators\' slot only on a request whose step opened it', () => {
    const stored = `u1,${PLATFORM_ADMIN_ADDRESS},u2`;
    expect(pendingSlateOf({
      pending_approvers: stored,
      node_config_json: JSON.stringify({ [PLATFORM_ADMIN_SLOT_SNAPSHOT_KEY]: true }),
    })).toEqual(['u1', PLATFORM_ADMIN_ADDRESS, 'u2']);
    expect(pendingSlateOf({ pending_approvers: stored, node_config_json: '{}' })).toEqual(['u1', 'u2']);
    expect(pendingSlateOf({ pending_approvers: stored })).toEqual(['u1', 'u2']);
  });

  it('pendingSlateOf reads no row as an empty slate', () => {
    expect(pendingSlateOf(null)).toEqual([]);
    expect(pendingSlateOf(undefined)).toEqual([]);
    expect(pendingSlateOf({})).toEqual([]);
  });
});

describe('rows.ts: rowFromRequest', () => {
  const stored = (over: Record<string, unknown> = {}) => ({
    id: 42,
    organization_id: 'org_a',
    process_name: 'invoice_signoff',
    object_name: 'invoice',
    record_id: 7,
    submitter_id: 'u0',
    status: 'pending',
    current_step: 'finance_review',
    current_step_index: 1,
    pending_approvers: 'u1,u2',
    payload_json: '{"amount":10}',
    flow_run_id: 'run_1',
    flow_node_id: 'node_1',
    created_at: OPENED,
    updated_at: '2026-03-07T09:00:00.000Z',
    node_config_json: JSON.stringify({ __flowLabel: 'Invoice sign-off', __nodeLabel: 'Finance review' }),
    ...over,
  });

  it('serves the stored columns under the contract names, ids as text', () => {
    const row = rowFromRequest(stored()) as any;
    expect(row.id).toBe('42');
    expect(row.record_id).toBe('7');
    expect(row.organization_id).toBe('org_a');
    expect(row.process_name).toBe('invoice_signoff');
    expect(row.object_name).toBe('invoice');
    expect(row.status).toBe('pending');
    expect(row.pending_approvers).toEqual(['u1', 'u2']);
    expect(row.payload).toEqual({ amount: 10 });
    expect(row.flow_run_id).toBe('run_1');
    expect(row.submitted_at).toBe(OPENED);
    expect(row.created_at).toBe(OPENED);
    expect(row.updated_at).toBe('2026-03-07T09:00:00.000Z');
  });

  it('defaults a missing status to pending and leaves NULL columns undefined', () => {
    const row = rowFromRequest(stored({ status: null, submitter_id: null, cancel_reason: null, process_name: null })) as any;
    expect(row.status).toBe('pending');
    expect(row.submitter_id).toBeUndefined();
    expect(row.cancel_reason).toBeUndefined();
    expect(row.process_name).toBe('');
  });

  it('serves the cancel reason of a cancelled row', () => {
    const row = rowFromRequest(stored({ status: 'cancelled', cancel_reason: 'record_deleted' })) as any;
    expect(row.cancel_reason).toBe('record_deleted');
  });

  it('labels the flow and the step by the snapshot chain, under both step-label names', () => {
    const row = rowFromRequest(stored()) as any;
    expect(row.process_label).toBe('Invoice sign-off');
    expect(row.step_label).toBe('Finance review');
    expect(row.current_step_label).toBe('Finance review');
  });

  it('drops the platform administrators\' slot unless the snapshot records it opened', () => {
    const slate = `u1,${PLATFORM_ADMIN_ADDRESS}`;
    expect((rowFromRequest(stored({ pending_approvers: slate })) as any).pending_approvers).toEqual(['u1']);
    const opened = rowFromRequest(stored({
      pending_approvers: slate,
      node_config_json: JSON.stringify({ [PLATFORM_ADMIN_SLOT_SNAPSHOT_KEY]: true }),
    })) as any;
    expect(opened.pending_approvers).toEqual(['u1', PLATFORM_ADMIN_ADDRESS]);
  });

  it('serves the wall-clock SLA deadline and the revision round off the snapshot', () => {
    const row = rowFromRequest(stored({
      node_config_json: JSON.stringify({ escalation: { timeoutHours: 4 }, __round: 3 }),
    })) as any;
    expect(row.sla_due_at).toBe('2026-03-06T21:00:00.000Z');
    expect(row.round).toBe(3);
    const plain = rowFromRequest(stored()) as any;
    expect(plain.sla_due_at).toBeUndefined();
    expect(plain.round).toBeUndefined();
  });

  it('serves the record lock as the server enforces it: locked unless the step says lockRecord false', () => {
    expect((rowFromRequest(stored()) as any).lock_record).toBe(true);
    expect((rowFromRequest(stored({ node_config_json: '{"lockRecord":false}' })) as any).lock_record).toBe(false);
  });

  it('serves the declared decision outputs in both shapes, and neither when none is declared', () => {
    const row = rowFromRequest(stored({
      node_config_json: JSON.stringify({ decisionOutputs: ['note', { key: 'next_reviewers', type: 'user', multiple: true }] }),
    })) as any;
    expect(row.decision_outputs).toEqual(['note', 'next_reviewers']);
    expect(row.decision_output_defs).toEqual([{ key: 'note' }, { key: 'next_reviewers', type: 'user', multiple: true }]);
    const none = rowFromRequest(stored()) as any;
    expect('decision_outputs' in none).toBe(false);
    expect('decision_output_defs' in none).toBe(false);
  });

  it('carries no origin keys when the snapshot recorded none', () => {
    const row = rowFromRequest(stored()) as any;
    expect('pending_approver_origins' in row).toBe(false);
    expect('pending_approver_origin_labels' in row).toBe(false);
  });
});

describe('sla-due.ts', () => {
  it('slaDueAt adds the declared hours as elapsed time', () => {
    expect(slaDueAt(OPENED, { escalation: { timeoutHours: 4 } })).toBe('2026-03-06T21:00:00.000Z');
    expect(slaDueAt(OPENED, { escalation: { timeoutHours: 168 } })).toBe('2026-03-13T17:00:00.000Z');
    expect(slaDueAt(OPENED, { escalation: { timeoutHours: 0.5, clock: 'wall_clock' } })).toBe('2026-03-06T17:30:00.000Z');
  });

  it('slaDueAt answers no wall-clock deadline for a working-time escalation', () => {
    expect(slaDueAt(OPENED, { escalation: { timeoutHours: 4, clock: 'working_time' } })).toBeUndefined();
  });

  it('slaDueAt answers nothing without positive hours or a readable creation time', () => {
    expect(slaDueAt(OPENED, undefined)).toBeUndefined();
    expect(slaDueAt(OPENED, { escalation: {} })).toBeUndefined();
    expect(slaDueAt(OPENED, { escalation: { timeoutHours: 0 } })).toBeUndefined();
    expect(slaDueAt(OPENED, { escalation: { timeoutHours: -2 } })).toBeUndefined();
    expect(slaDueAt(OPENED, { escalation: { timeoutHours: '4' } })).toBeUndefined();
    expect(slaDueAt(undefined, { escalation: { timeoutHours: 4 } })).toBeUndefined();
    expect(slaDueAt('not a date', { escalation: { timeoutHours: 4 } })).toBeUndefined();
  });

  it('escalationCountsWorkingTime is true only for an explicit working_time clock', () => {
    expect(escalationCountsWorkingTime({ escalation: { clock: 'working_time' } })).toBe(true);
    expect(escalationCountsWorkingTime({ escalation: { clock: 'wall_clock' } })).toBe(false);
    expect(escalationCountsWorkingTime({ escalation: {} })).toBe(false);
    expect(escalationCountsWorkingTime(undefined)).toBe(false);
  });

  it('slaDueRefusalOf serves the code, the message and the named facts that are text', () => {
    const err = Object.assign(new Error('the calendar cannot count it'), {
      code: 'ERR_WORK_CALENDAR_UNRESOLVED' as const,
      reason: 'not_found',
      calendar: 'cn_mainland',
      date: '2026-10-01',
    });
    expect(slaDueRefusalOf(err)).toEqual({
      code: 'ERR_WORK_CALENDAR_UNRESOLVED',
      reason: 'not_found',
      calendar: 'cn_mainland',
      date: '2026-10-01',
      message: 'the calendar cannot count it',
    });
  });

  it('slaDueRefusalOf drops a named fact that is not text', () => {
    const err = { code: 'ERR_WORK_CALENDAR_UNRESOLVED' as const, message: 'm', reason: 3, calendar: null, date: {} };
    const refusal: SlaDueRefusal = slaDueRefusalOf(err);
    expect(refusal).toEqual({ code: 'ERR_WORK_CALENDAR_UNRESOLVED', message: 'm' });
    expect(Object.keys(refusal).sort()).toEqual(['code', 'message']);
  });

  it('a deadline is a due time or a refusal', () => {
    const due: SlaDeadline = { due: '2026-03-06T21:00:00.000Z' };
    const refused: SlaDeadline = { refusal: { code: 'ERR_WORK_CALENDAR_NOT_MAINTAINED', message: 'm' } };
    expect('due' in due && due.due).toBe('2026-03-06T21:00:00.000Z');
    expect('refusal' in refused && refused.refusal.message).toBe('m');
  });
});

describe('rows.ts: normalizeActionAttachment', () => {
  it('reads a bare file id as the reference, and a URL as its own link', () => {
    expect(normalizeActionAttachment('file_123')).toEqual({ id: 'file_123' });
    expect(normalizeActionAttachment('  file_123  ')).toEqual({ id: 'file_123' });
    expect(normalizeActionAttachment('https://cdn.example/x.pdf')).toEqual({
      id: 'https://cdn.example/x.pdf',
      url: 'https://cdn.example/x.pdf',
    });
  });

  it('reads the expanded file and the legacy blob alike, mimeType in either casing', () => {
    expect(normalizeActionAttachment({ id: 'f1', name: 'a.pdf', size: 12, mimeType: 'application/pdf', url: '/f/f1' }))
      .toEqual({ id: 'f1', name: 'a.pdf', size: 12, mimeType: 'application/pdf', url: '/f/f1' });
    expect(normalizeActionAttachment({ file_id: 9, name: 'b.png', mime_type: 'image/png' }))
      .toEqual({ id: '9', name: 'b.png', url: undefined, mimeType: 'image/png', size: undefined });
  });

  it('drops wrongly typed descriptor fields rather than serving them', () => {
    expect(normalizeActionAttachment({ id: 'f1', name: 5, size: '12', mimeType: 1, url: {} }))
      .toEqual({ id: 'f1', name: undefined, url: undefined, mimeType: undefined, size: undefined });
  });

  it('reads nothing, a blank id and an entry with no id as no attachment', () => {
    expect(normalizeActionAttachment(null)).toBeUndefined();
    expect(normalizeActionAttachment(undefined)).toBeUndefined();
    expect(normalizeActionAttachment('   ')).toBeUndefined();
    expect(normalizeActionAttachment({ name: 'a.pdf' })).toBeUndefined();
    expect(normalizeActionAttachment({ id: '' })).toBeUndefined();
    expect(normalizeActionAttachment(7)).toBeUndefined();
  });
});

describe('rows.ts: rowFromAction', () => {
  const stored = (over: Record<string, unknown> = {}) => ({
    id: 5,
    request_id: 42,
    step_name: 'finance_review',
    step_index: 1,
    action: 'approve',
    actor_id: 'u1',
    comment: 'ok',
    created_at: OPENED,
    ...over,
  });

  it('serves the stored columns under the contract names, ids as text', () => {
    expect(rowFromAction(stored())).toEqual({
      id: '5',
      request_id: '42',
      step_name: 'finance_review',
      step_index: 1,
      action: 'approve',
      actor_id: 'u1',
      comment: 'ok',
      reassign_from: undefined,
      reassign_to: undefined,
      via_override: undefined,
      acted_as: undefined,
      attachments: undefined,
      created_at: OPENED,
    });
  });

  it('reads via_override true only, and a NULL column as not recorded', () => {
    expect(rowFromAction(stored({ via_override: true })).via_override).toBe(true);
    expect(rowFromAction(stored({ via_override: false })).via_override).toBe(false);
    expect(rowFromAction(stored({ via_override: 1 })).via_override).toBe(false);
    expect(rowFromAction(stored({ via_override: null })).via_override).toBeUndefined();
  });

  it('serves the slot the action was taken as, and an empty one as not recorded', () => {
    expect(rowFromAction(stored({ acted_as: 'position:finance' })).acted_as).toBe('position:finance');
    expect(rowFromAction(stored({ acted_as: '' })).acted_as).toBeUndefined();
    expect(rowFromAction(stored({ acted_as: 3 })).acted_as).toBeUndefined();
  });

  it('serves the reassign hand-off parties', () => {
    const row = rowFromAction(stored({ action: 'reassign', reassign_from: 'u1', reassign_to: 'u2' }));
    expect(row.reassign_from).toBe('u1');
    expect(row.reassign_to).toBe('u2');
  });

  it('normalizes each attachment and drops the unreadable ones', () => {
    const row = rowFromAction(stored({ attachments: ['file_1', null, { name: 'no id' }, { id: 'f2', name: 'b.pdf' }] }));
    expect(row.attachments).toEqual([
      { id: 'file_1' },
      { id: 'f2', name: 'b.pdf', url: undefined, mimeType: undefined, size: undefined },
    ]);
  });

  it('serves no attachments key value when none is readable or the column is not a list', () => {
    expect(rowFromAction(stored({ attachments: [null, ''] })).attachments).toBeUndefined();
    expect(rowFromAction(stored({ attachments: 'file_1' })).attachments).toBeUndefined();
  });
});
