// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `detectRecordWrite` — cloud#3565.
 *
 * The chat proposes ONE record (`create_record` / `update_record`) as a HITL
 * pending action in the user's name and answers the approval envelope plus
 * the record the card draws. The card's buttons act on the pending id, so an
 * envelope without one, or without a field to confirm, is not a card.
 *
 * Wrapper coverage is not optional (the replay-envelope lesson): persisted
 * tool outputs arrive as `{ type:'text', value:'<json-string>' }`, so a
 * detector that only reads the bare object goes blind exactly on reload.
 */

import { describe, it, expect } from 'vitest';
import {
  detectPackageRemoval,
  detectPackageRemovedResult,
  detectRecordWrite,
  detectSampleDataCleanup,
  uiMessagesToChatMessages,
} from '../mapMessages';
import { formatRecordWriteFile, recordWriteFileChange } from '../chat/toolRecordWrite';

const CREATE = {
  success: true,
  status: 'pending_approval',
  pendingActionId: 'pa_7',
  recordWrite: {
    operation: 'create',
    objectName: 'crm_lead',
    objectLabel: '线索',
    label: '张伟 · 某某制造',
    fields: [
      { name: 'name', label: '姓名', type: 'text', value: '张伟' },
      { name: 'company', label: '公司', type: 'text', value: '某某制造' },
      { name: 'source', label: '来源', type: 'select', value: 'wechat' },
    ],
    dropped: [{ field: 'owner', reason: 'not_editable', detail: '负责人 is not editable for you' }],
    fieldSecurity: 'write_projection',
  },
  message: 'Queued as pa_7; NOTHING is written until the user confirms it on the card above.',
};

const UPDATE = {
  success: true,
  status: 'pending_approval',
  pendingActionId: 'pa_8',
  recordWrite: {
    operation: 'update',
    objectName: 'crm_lead',
    objectLabel: '线索',
    recordId: 'lead_zhangwei',
    label: '张伟',
    reason: '改电话和状态',
    fields: [
      { name: 'phone', label: '电话', type: 'text', value: '13900001111', current: '13812345678' },
      { name: 'status', label: '状态', type: 'select', value: 'contacted', current: 'new' },
    ],
    dropped: [],
    fieldSecurity: 'record_projection',
  },
};

describe('detectRecordWrite', () => {
  it('lifts a create card (the live SSE shape), labels and drops included', () => {
    expect(detectRecordWrite(CREATE)).toEqual({
      operation: 'create',
      objectName: 'crm_lead',
      objectLabel: '线索',
      label: '张伟 · 某某制造',
      fields: [
        { name: 'name', label: '姓名', type: 'text', value: '张伟' },
        { name: 'company', label: '公司', type: 'text', value: '某某制造' },
        { name: 'source', label: '来源', type: 'select', value: 'wechat' },
      ],
      dropped: [{ field: 'owner', reason: 'not_editable', detail: '负责人 is not editable for you' }],
    });
  });

  it('lifts an update card with each field as stored beside the proposed value', () => {
    const out = detectRecordWrite(UPDATE);
    expect(out?.operation).toBe('update');
    expect(out?.recordId).toBe('lead_zhangwei');
    expect(out?.reason).toBe('改电话和状态');
    expect(out?.fields).toEqual([
      { name: 'phone', label: '电话', type: 'text', value: '13900001111', current: '13812345678' },
      { name: 'status', label: '状态', type: 'select', value: 'contacted', current: 'new' },
    ]);
  });

  it('lifts the labels the server sends beside the stored values and the dropped field (objectstack#44812)', () => {
    const out = detectRecordWrite({
      ...UPDATE,
      recordWrite: {
        ...UPDATE.recordWrite,
        fields: [
          { name: 'status', label: '状态', type: 'select', value: 'contacted', valueLabel: '已联系', current: 'new', currentLabel: '新建' },
        ],
        dropped: [{ field: 'owner_id', label: '负责人', reason: 'system_field' }],
      },
    });
    expect(out?.fields).toEqual([
      { name: 'status', label: '状态', type: 'select', value: 'contacted', valueLabel: '已联系', current: 'new', currentLabel: '新建' },
    ]);
    expect(out?.dropped).toEqual([{ field: 'owner_id', label: '负责人', reason: 'system_field' }]);
  });

  it('lifts the persisted wrapper — { type:"text", value:"<json>" } — and a JSON string', () => {
    expect(detectRecordWrite({ type: 'text', value: JSON.stringify(CREATE) })?.label).toBe('张伟 · 某某制造');
    expect(detectRecordWrite(JSON.stringify(UPDATE))?.recordId).toBe('lead_zhangwei');
  });

  it('is not a card without the pending id the buttons act on', () => {
    const { pendingActionId: _omit, ...noId } = CREATE;
    expect(detectRecordWrite(noId)).toBeUndefined();
    expect(detectRecordWrite({ ...CREATE, status: 'record_draft' })).toBeUndefined();
  });

  it('is not a card without a field to confirm, and an update needs its record', () => {
    expect(detectRecordWrite({ ...CREATE, recordWrite: { ...CREATE.recordWrite, fields: [] } })).toBeUndefined();
    const { recordId: _omit, ...noRecord } = UPDATE.recordWrite;
    expect(detectRecordWrite({ ...UPDATE, recordWrite: noRecord })).toBeUndefined();
  });

  it('keeps a plain pending approval (an action tool) off the record card', () => {
    expect(
      detectRecordWrite({ status: 'pending_approval', pendingActionId: 'pa_1', toolName: 'action_delete_task' }),
    ).toBeUndefined();
  });

  it('falls back to API names where the object says nothing', () => {
    const out = detectRecordWrite({
      status: 'pending_approval',
      pendingActionId: 'pa_2',
      recordWrite: { operation: 'create', objectName: 'x', fields: [{ name: 'f', value: 1 }] },
    });
    expect(out).toEqual({
      operation: 'create',
      objectName: 'x',
      objectLabel: 'x',
      fields: [{ name: 'f', label: 'f', type: 'text', value: 1 }],
      dropped: [],
    });
  });
});

describe('detectSampleDataCleanup — 「清理示例数据」 lists tables and counts', () => {
  const CLEANUP = {
    status: 'pending_approval',
    pendingActionId: 'pa_9',
    sampleDataCleanup: {
      tables: [
        { objectName: 'crm_account', label: '客户', count: 12 },
        { objectName: 'crm_lead', label: '线索', count: 30 },
      ],
      total: 42,
      absent: 0,
      edited: 0,
    },
  };

  it('lifts the tables, the total, the absent and the edited counts, from the bare and the wrapped shape', () => {
    expect(detectSampleDataCleanup(CLEANUP)).toEqual(CLEANUP.sampleDataCleanup);
    expect(detectSampleDataCleanup({ type: 'text', value: JSON.stringify(CLEANUP) })?.total).toBe(42);
  });

  it('is not a card without the pending id or without a table', () => {
    const { pendingActionId: _omit, ...noId } = CLEANUP;
    expect(detectSampleDataCleanup(noId)).toBeUndefined();
    expect(detectSampleDataCleanup({ ...CLEANUP, sampleDataCleanup: { tables: [], total: 0, absent: 0, edited: 0 } })).toBeUndefined();
    expect(detectSampleDataCleanup(CREATE)).toBeUndefined();
  });

  it('is lifted by the mapper beside the pending id, and is not a record-write card', () => {
    const [message] = uiMessagesToChatMessages([
      {
        id: 'a1',
        role: 'assistant',
        parts: [
          {
            type: 'tool-remove_sample_data',
            toolCallId: 'c2',
            state: 'output-available',
            output: { type: 'text', value: JSON.stringify(CLEANUP) },
          },
        ],
      },
    ]);
    const tool = message.toolInvocations?.[0];
    expect(tool?.state).toBe('approval-requested');
    expect(tool?.pendingActionId).toBe('pa_9');
    expect(tool?.sampleDataCleanup?.tables).toHaveLength(2);
    expect(tool?.recordWrite).toBeUndefined();
  });
});

describe('the live mapper lifts the card beside the approval it rides on', () => {
  it('a create_record result maps to approval-requested with the id and the card', () => {
    const [message] = uiMessagesToChatMessages([
      {
        id: 'a1',
        role: 'assistant',
        parts: [
          {
            type: 'tool-create_record',
            toolCallId: 'c1',
            state: 'output-available',
            input: { objectName: 'crm_lead', values: { name: '张伟' } },
            output: { type: 'text', value: JSON.stringify(CREATE) },
          },
          { type: 'text', text: '请在上方卡片确认。' },
        ],
      },
    ]);
    const tool = message.toolInvocations?.[0];
    expect(tool?.toolName).toBe('create_record');
    expect(tool?.state).toBe('approval-requested');
    expect(tool?.pendingActionId).toBe('pa_7');
    expect(tool?.recordWrite?.fields.map((f) => f.name)).toEqual(['name', 'company', 'source']);
    // Not the sibling card: a write proposal is not a hand-off.
    expect(tool?.recordHandoff).toBeUndefined();
  });
});

/*
 * objectstack#31025 — 「删除软件包」: cloud's `delete_package` answers the
 * pending envelope plus `packageRemoval`, the shape on objectstack#31025
 * (read at cloud `d6288d27`). A draft object has no table and an uncountable
 * one has no count: both arrive without `rows`, and must stay without it.
 */
describe('detectPackageRemoval — 「删除软件包」 lists what goes', () => {
  const REMOVAL = {
    success: true,
    status: 'pending_approval',
    pendingActionId: 'pa_31',
    packageRemoval: {
      packageId: 'app_helpdesk',
      label: 'Helpdesk',
      objects: [
        { name: 'hd_ticket', label: 'Ticket', rows: 120 },
        { name: 'hd_agent', label: 'Agent', rows: 0 },
        { name: 'hd_sla', label: 'SLA' },
        { name: 'hd_note', label: 'Note', draft: true },
      ],
      totalRows: 120,
      uncountedObjects: 1,
      items: { view: 3, app: 1 },
      data: 'dropped',
      recycleBin: false,
    },
    message: 'Queued as pa_31; nothing is removed until the user confirms it on the card.',
  };

  it('lifts the plan from the bare and the wrapped shape', () => {
    expect(detectPackageRemoval(REMOVAL)).toEqual({
      packageId: 'app_helpdesk',
      label: 'Helpdesk',
      objects: [
        { name: 'hd_ticket', label: 'Ticket', rows: 120 },
        { name: 'hd_agent', label: 'Agent', rows: 0 },
        { name: 'hd_sla', label: 'SLA' },
        { name: 'hd_note', label: 'Note', draft: true },
      ],
      totalRows: 120,
      uncountedObjects: 1,
      items: { view: 3, app: 1 },
      data: 'dropped',
    });
    expect(detectPackageRemoval({ type: 'text', value: JSON.stringify(REMOVAL) })?.packageId).toBe('app_helpdesk');
  });

  it('keeps an absent row count absent, never 0', () => {
    const plan = detectPackageRemoval(REMOVAL);
    const sla = plan?.objects.find((o) => o.name === 'hd_sla');
    const note = plan?.objects.find((o) => o.name === 'hd_note');
    expect(sla && 'rows' in sla).toBe(false);
    expect(note && 'rows' in note).toBe(false);
    // A real 0 stays a 0.
    expect(plan?.objects.find((o) => o.name === 'hd_agent')?.rows).toBe(0);
  });

  it('is not a card without the pending id, without the plan, or on a refusal', () => {
    const { pendingActionId: _omit, ...noId } = REMOVAL;
    expect(detectPackageRemoval(noId)).toBeUndefined();
    const { packageRemoval: _plan, ...noPlan } = REMOVAL;
    expect(detectPackageRemoval(noPlan)).toBeUndefined();
    expect(
      detectPackageRemoval({ success: false, code: 'PACKAGE_INSTALLED_FROM_MARKETPLACE', error: 'Installed from the marketplace.' }),
    ).toBeUndefined();
    // The MCP door's confirmation_required queues nothing, so it has no card.
    expect(
      detectPackageRemoval({ success: true, status: 'confirmation_required', packageRemoval: REMOVAL.packageRemoval }),
    ).toBeUndefined();
  });

  it('normalises counts defensively: negative or non-numeric rows read as uncounted, item counts as whole numbers', () => {
    const plan = detectPackageRemoval({
      ...REMOVAL,
      packageRemoval: {
        ...REMOVAL.packageRemoval,
        objects: [
          { name: 'a', label: 'A', rows: -4 },
          { name: 'b', label: 'B', rows: '7' },
          { name: 'c', label: 'C', rows: 2.9 },
        ],
        totalRows: -1,
        uncountedObjects: 'many',
        items: { view: 2.5, app: -1, page: 'x' },
      },
    });
    expect(plan?.objects).toEqual([
      { name: 'a', label: 'A' },
      { name: 'b', label: 'B' },
      { name: 'c', label: 'C', rows: 2 },
    ]);
    expect(plan?.totalRows).toBe(2);
    expect(plan?.uncountedObjects).toBe(0);
    expect(plan?.items).toEqual({ view: 2 });
  });

  it('is lifted by the mapper beside the pending id', () => {
    const [message] = uiMessagesToChatMessages([
      {
        id: 'a1',
        role: 'assistant',
        parts: [
          {
            type: 'tool-delete_package',
            toolCallId: 'c3',
            state: 'output-available',
            output: { type: 'text', value: JSON.stringify(REMOVAL) },
          },
        ],
      },
    ]);
    const tool = message.toolInvocations?.[0];
    expect(tool?.state).toBe('approval-requested');
    expect(tool?.pendingActionId).toBe('pa_31');
    expect(tool?.packageRemoval?.objects).toHaveLength(4);
    expect(tool?.sampleDataCleanup).toBeUndefined();
    expect(tool?.recordWrite).toBeUndefined();
  });
});

describe('detectPackageRemovedResult — the approved delete_package outcome', () => {
  it('reads removed, and partial with the failed count', () => {
    expect(
      detectPackageRemovedResult({ status: 'removed', packageId: 'app_helpdesk', removed: { object: 2 }, failed: [], data: 'dropped', message: 'Removed.' }),
    ).toEqual({ status: 'removed', failed: 0 });
    expect(
      detectPackageRemovedResult({
        status: 'partial',
        packageId: 'app_helpdesk',
        removed: { object: 1 },
        failed: [{ type: 'view', name: 'v1' }, { type: 'flow', name: 'f1', code: 'LOCKED' }],
        data: 'kept',
        message: 'Partly removed.',
      }),
    ).toEqual({ status: 'partial', failed: 2 });
  });

  it('is nothing for any other answer', () => {
    expect(detectPackageRemovedResult({ status: 'written', objectName: 'x', recordId: 'y' })).toBeUndefined();
    expect(detectPackageRemovedResult(undefined)).toBeUndefined();
    expect(detectPackageRemovedResult('removed')).toBeUndefined();
  });
});

describe('a file or image field reads by file name, on both sides, in one form', () => {
  // The measured shapes: the proposal carries bare sys_file ids, the stored
  // value of an update carries read-form file objects.
  const RECEIPT = '23d31698-5165-41c2-b9e0-d94daa7ac9fe';
  const TAXI = 'da3fd068-0b1e-4c1a-9a51-1f2e3d4c5b6a';
  const INVOICE = '9a03003c-7d6e-4f5a-8b9c-0a1b2c3d4e5f';
  const HOTEL = '55baa0fd-1a2b-4c3d-8e9f-a0b1c2d3e4f5';
  const readForm = (id: string, name: string, mimeType: string) => ({
    id,
    name,
    size: 4975,
    mimeType,
    url: `/api/v1/storage/files/${id}`,
  });

  it('a create names no file it cannot resolve, and never shows the raw id', () => {
    const change = recordWriteFileChange({ name: 'receipt', label: 'Receipt', type: 'image', value: RECEIPT });
    expect(change).toEqual({ value: [{ id: RECEIPT, state: 'added' }] });
    expect(formatRecordWriteFile(change!.value[0], 'New file')).toBe('New file');
  });

  it('an update keeps a file on both sides, names a bare id from its stored twin, and marks only the new one added', () => {
    const change = recordWriteFileChange({
      name: 'docs',
      label: 'Docs',
      type: 'file',
      value: [TAXI, INVOICE, HOTEL],
      current: [readForm(TAXI, 'taxi-receipt.png', 'image/png'), readForm(INVOICE, 'invoice.pdf', 'application/pdf')],
    });
    expect(change).toEqual({
      current: [
        { id: TAXI, name: 'taxi-receipt.png', state: 'kept' },
        { id: INVOICE, name: 'invoice.pdf', state: 'kept' },
      ],
      value: [
        { id: TAXI, name: 'taxi-receipt.png', state: 'kept' },
        { id: INVOICE, name: 'invoice.pdf', state: 'kept' },
        { id: HOTEL, state: 'added' },
      ],
    });
    expect(change!.value.map((f) => formatRecordWriteFile(f, 'New file'))).toEqual([
      'taxi-receipt.png',
      'invoice.pdf',
      'New file',
    ]);
  });

  it('a stored file the proposal leaves out is the only one marked removed', () => {
    const change = recordWriteFileChange({
      name: 'docs',
      label: 'Docs',
      type: 'file',
      value: [INVOICE],
      current: [readForm(TAXI, 'taxi-receipt.png', 'image/png'), readForm(INVOICE, 'invoice.pdf', 'application/pdf')],
    });
    expect(change?.current?.map((f) => [f.name, f.state])).toEqual([
      ['taxi-receipt.png', 'removed'],
      ['invoice.pdf', 'kept'],
    ]);
    expect(change?.value).toEqual([{ id: INVOICE, name: 'invoice.pdf', state: 'kept' }]);
  });

  it('a file the reader may not see stays unnamed rather than drawn as its id', () => {
    const change = recordWriteFileChange({
      name: 'receipt',
      label: 'Receipt',
      type: 'image',
      value: RECEIPT,
      current: { id: RECEIPT, metadataRefused: true },
    });
    expect(change).toEqual({
      current: [{ id: RECEIPT, state: 'kept' }],
      value: [{ id: RECEIPT, state: 'kept' }],
    });
  });

  it('a proposal that already carries a read-form file is named from it, with no stored twin', () => {
    const change = recordWriteFileChange({
      name: 'receipt',
      label: 'Receipt',
      type: 'image',
      value: { id: RECEIPT, name: 'hotel-invoice.jpg', mimeType: 'image/jpeg' },
    });
    expect(change).toEqual({ value: [{ id: RECEIPT, name: 'hotel-invoice.jpg', state: 'added' }] });
  });

  it('the field type decides, not the value shape: a text field holding an id-shaped string is no file', () => {
    expect(recordWriteFileChange({ name: 'ref', label: 'Ref', type: 'text', value: RECEIPT })).toBeUndefined();
    expect(
      recordWriteFileChange({ name: 'meta', label: 'Meta', type: 'json', value: { id: RECEIPT, name: 'x.png' } }),
    ).toBeUndefined();
  });
});
