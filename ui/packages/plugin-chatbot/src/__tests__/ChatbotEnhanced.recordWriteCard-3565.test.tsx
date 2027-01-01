/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 *
 * cloud#3565 — the record-write card: ONE record the chat proposes, drawn as
 * it will be written (old → new on an update), with the three buttons the
 * ruling names — 确认 / 打开完整表单 / 取消 — in place of the generic HITL
 * Approve / Deny strip and the raw payload. Fed through the real mapper so the
 * detector chain runs exactly as it does in the console.
 */
import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ChatbotEnhanced, type ToolDecisionState } from '../ChatbotEnhanced';
import { uiMessagesToChatMessages } from '../mapMessages';
import { useHitlInChat } from '../useHitlInChat';

const CREATE = {
  status: 'pending_approval',
  pendingActionId: 'pa_7',
  recordWrite: {
    operation: 'create',
    objectName: 'crm_lead',
    objectLabel: '线索',
    label: '张伟 · 某某制造',
    fields: [
      { name: 'name', label: '姓名', type: 'text', value: '张伟' },
      { name: 'tags', label: '标签', type: 'multiselect', value: ['打印机', '网络'] },
    ],
    dropped: [{ field: 'owner', reason: 'not_editable' }],
  },
};

const UPDATE = {
  status: 'pending_approval',
  pendingActionId: 'pa_8',
  recordWrite: {
    operation: 'update',
    objectName: 'crm_lead',
    objectLabel: '线索',
    recordId: 'lead_zhangwei',
    label: '张伟',
    reason: '改电话',
    fields: [{ name: 'phone', label: '电话', type: 'text', value: '13900001111', current: '13812345678' }],
    dropped: [],
  },
};

function transcript(result: unknown, toolName = 'create_record') {
  return uiMessagesToChatMessages([
    {
      id: 'a1',
      role: 'assistant',
      parts: [
        {
          type: `tool-${toolName}`,
          toolCallId: 'c1',
          state: 'output-available',
          input: { objectName: 'crm_lead', values: { name: '张伟' } },
          output: { type: 'text', value: JSON.stringify(result) },
        },
      ],
    },
  ]);
}

const LABELS = {
  recordWriteCreateTitle: (o: string) => `新建${o}`,
  recordWriteUpdateTitle: (o: string) => `修改${o}`,
  recordWriteConfirmLabel: '确认',
  recordWriteOpenFormLabel: '打开完整表单',
  recordWriteCancelLabel: '取消',
  recordWriteCancelReason: '已在卡片上取消',
  recordWriteOpenFormReason: '改为打开完整表单',
  recordWriteDroppedLabel: '未包含',
  recordWriteWrittenLabel: '已写入',
  recordWriteCancelledLabel: '已取消',
  toolApproveLabel: 'Approve and execute',
  toolDenyLabel: 'Reject',
};

describe('ChatbotEnhanced — the record-write card (cloud#3565)', () => {
  it('draws the record and the three buttons, and hides the generic approve/deny strip and the payload', () => {
    const onToolApprove = vi.fn();
    const onOpenRecordForm = vi.fn();
    render(
      <ChatbotEnhanced
        messages={transcript(CREATE)}
        onSendMessage={vi.fn()}
        onToolApprove={onToolApprove}
        onOpenRecordForm={onOpenRecordForm}
        {...LABELS}
      />,
    );
    const card = screen.getByTestId('record-write');
    expect(card).toHaveAttribute('data-operation', 'create');
    expect(card).toHaveTextContent('新建线索');
    expect(card).toHaveTextContent('张伟 · 某某制造');
    expect(screen.getByTestId('record-write-field-name')).toHaveTextContent('张伟');
    // A list value reads as a list, not as JSON.
    expect(screen.getByTestId('record-write-field-tags')).toHaveTextContent('打印机, 网络');
    expect(screen.getByTestId('record-write-dropped')).toHaveTextContent('未包含: owner (not editable)');

    expect(screen.getByTestId('record-write-confirm')).toHaveTextContent('确认');
    expect(screen.getByTestId('record-write-open-form')).toHaveTextContent('打开完整表单');
    expect(screen.getByTestId('record-write-cancel')).toHaveTextContent('取消');
    // Not the generic HITL strip — one set of buttons, the ruling's.
    expect(screen.queryByText('Approve and execute')).not.toBeInTheDocument();
    expect(screen.queryByText('Reject')).not.toBeInTheDocument();
    // The raw pending envelope is developer detail; the card already says it all.
    expect(card.closest('[data-testid]')?.textContent ?? '').not.toContain('pending_approval');
  });

  describe('labels in place of codes (objectstack#44812)', () => {
    const STATUS = { name: 'status', label: '状态', type: 'select', value: 'contacted', current: 'new' };
    const update = (field: object, dropped: object[]) => ({
      ...UPDATE,
      recordWrite: { ...UPDATE.recordWrite, fields: [field], dropped },
    });
    const reasonLabel = (reason: string) => ({ system_field: '由系统自动填写' })[reason];
    const draw = (result: unknown, onOpenRecordForm = vi.fn()) => {
      render(
        <ChatbotEnhanced
          messages={transcript(result, 'update_record')}
          onSendMessage={vi.fn()}
          onToolApprove={vi.fn()}
          onOpenRecordForm={onOpenRecordForm}
          recordWriteDropReasonLabel={reasonLabel}
          {...LABELS}
        />,
      );
      return onOpenRecordForm;
    };

    it("draws the option's label on both sides, the dropped field's label and the host's reason", () => {
      draw(
        update({ ...STATUS, valueLabel: '已联系', currentLabel: '新建' }, [
          { field: 'owner_id', label: '负责人', reason: 'system_field', detail: 'set by the server' },
        ]),
      );
      expect(screen.getByTestId('record-write-field-status').textContent).toBe('新建 → 已联系');
      expect(screen.getByTestId('record-write-dropped').textContent).toBe('未包含: 负责人 (由系统自动填写)');
    });

    it('draws the stored values and the API name when the server sends no labels', () => {
      draw(update(STATUS, [{ field: 'owner_id', reason: 'system_field' }]));
      expect(screen.getByTestId('record-write-field-status').textContent).toBe('new → contacted');
      expect(screen.getByTestId('record-write-dropped').textContent).toBe('未包含: owner_id (由系统自动填写)');
    });

    it("draws the server's own text for a reason code the host does not know, else the code", () => {
      draw(
        update(STATUS, [
          { field: 'a', reason: 'some_new_code', detail: 'explained by the server' },
          { field: 'b', reason: 'some_new_code' },
        ]),
      );
      expect(screen.getByTestId('record-write-dropped').textContent).toBe(
        '未包含: a (explained by the server), b (some new code)',
      );
    });

    it('hands the full form the stored value, not the label', () => {
      const onOpenRecordForm = draw(update({ ...STATUS, valueLabel: '已联系', currentLabel: '新建' }, []));
      fireEvent.click(screen.getByTestId('record-write-open-form'));
      expect(onOpenRecordForm.mock.calls[0][0].fields[0]).toMatchObject({ name: 'status', value: 'contacted' });
    });
  });

  it('确认 approves the pending action; 取消 rejects it with the cancel reason', () => {
    const onToolApprove = vi.fn();
    render(
      <ChatbotEnhanced
        messages={transcript(CREATE)}
        onSendMessage={vi.fn()}
        onToolApprove={onToolApprove}
        onOpenRecordForm={vi.fn()}
        {...LABELS}
      />,
    );
    fireEvent.click(screen.getByTestId('record-write-confirm'));
    expect(onToolApprove).toHaveBeenLastCalledWith('c1', true);
    fireEvent.click(screen.getByTestId('record-write-cancel'));
    expect(onToolApprove).toHaveBeenLastCalledWith('c1', false, '已在卡片上取消');
  });

  it('打开完整表单 cancels the pending write FIRST, then hands the host the card', () => {
    const calls: string[] = [];
    const onToolApprove = vi.fn(() => calls.push('reject'));
    const onOpenRecordForm = vi.fn(() => calls.push('open'));
    render(
      <ChatbotEnhanced
        messages={transcript({ ...CREATE, pendingActionId: 'pa_to_form' })}
        onSendMessage={vi.fn()}
        onToolApprove={onToolApprove}
        onOpenRecordForm={onOpenRecordForm}
        {...LABELS}
      />,
    );
    fireEvent.click(screen.getByTestId('record-write-open-form'));
    expect(onToolApprove).toHaveBeenCalledWith('c1', false, '改为打开完整表单');
    expect(onOpenRecordForm).toHaveBeenCalledWith(
      expect.objectContaining({ operation: 'create', objectName: 'crm_lead', label: '张伟 · 某某制造' }),
    );
    // A record saved in the form must never be written a second time from the card.
    expect(calls).toEqual(['reject', 'open']);
  });

  it('the open-form button is disabled where the host has no form to open', () => {
    render(
      <ChatbotEnhanced messages={transcript(CREATE)} onSendMessage={vi.fn()} onToolApprove={vi.fn()} {...LABELS} />,
    );
    expect(screen.getByTestId('record-write-open-form')).toBeDisabled();
    expect(screen.getByTestId('record-write-confirm')).toBeEnabled();
  });

  it('an update reads old → new per field', () => {
    render(
      <ChatbotEnhanced
        messages={transcript(UPDATE, 'update_record')}
        onSendMessage={vi.fn()}
        onToolApprove={vi.fn()}
        {...LABELS}
      />,
    );
    const card = screen.getByTestId('record-write');
    expect(card).toHaveAttribute('data-operation', 'update');
    expect(card).toHaveTextContent('修改线索');
    expect(card).toHaveTextContent('改电话');
    const phone = screen.getByTestId('record-write-field-phone');
    expect(phone).toHaveTextContent('13812345678');
    expect(phone).toHaveTextContent('→');
    expect(phone).toHaveTextContent('13900001111');
    expect(phone.querySelector('.line-through')).toHaveTextContent('13812345678');
  });

  it('after 确认 the card says written and links the record; after 取消 it says cancelled', () => {
    const onOpenRecord = vi.fn();
    const written: Record<string, ToolDecisionState> = {
      c1: {
        state: 'success',
        decision: 'approved',
        message: 'Approved — action executed.',
        result: { status: 'written', objectName: 'crm_lead', recordId: 'new_1', label: '张伟' },
      },
    };
    const { unmount } = render(
      <ChatbotEnhanced
        messages={transcript(CREATE)}
        onSendMessage={vi.fn()}
        onToolApprove={vi.fn()}
        onOpenRecord={onOpenRecord}
        toolDecisions={written}
        {...LABELS}
      />,
    );
    const decision = screen.getByTestId('record-write-decision');
    expect(decision).toHaveTextContent('已写入');
    // Not the hook's English line.
    expect(decision).not.toHaveTextContent('Approved');
    expect(screen.queryByTestId('record-write-confirm')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('record-write-open-written'));
    expect(onOpenRecord).toHaveBeenCalledWith({ objectName: 'crm_lead', recordId: 'new_1', label: '张伟' });
    unmount();

    render(
      <ChatbotEnhanced
        messages={transcript(CREATE)}
        onSendMessage={vi.fn()}
        onToolApprove={vi.fn()}
        toolDecisions={{ c1: { state: 'success', decision: 'rejected', message: 'Rejected.' } }}
        {...LABELS}
      />,
    );
    expect(screen.getByTestId('record-write-decision')).toHaveTextContent('已取消');
    expect(screen.queryByTestId('record-write-open-written')).not.toBeInTheDocument();
  });

  it('「清理示例数据」 lists the tables and counts, says the rows cannot be recovered, and keeps the generic Approve / Deny decision', () => {
    const onToolApprove = vi.fn();
    render(
      <ChatbotEnhanced
        messages={transcript(
          {
            status: 'pending_approval',
            pendingActionId: 'pa_9',
            sampleDataCleanup: {
              tables: [
                { objectName: 'crm_account', label: '客户', count: 12 },
                { objectName: 'crm_lead', label: '线索', count: 30 },
              ],
              total: 42,
              absent: 0,
            },
          },
          'remove_sample_data',
        )}
        onSendMessage={vi.fn()}
        onToolApprove={onToolApprove}
        sampleDataCleanupTitleLabel="清理示例数据"
        sampleDataCleanupIrreversibleLabel="删除后无法恢复。"
        {...LABELS}
      />,
    );
    const card = screen.getByTestId('sample-data-cleanup');
    expect(card).toHaveTextContent('清理示例数据');
    const rows = screen.getByTestId('sample-data-cleanup-tables').querySelectorAll('li');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('客户');
    expect(rows[0]).toHaveTextContent('12');
    expect(rows[1]).toHaveTextContent('线索');
    expect(rows[1]).toHaveTextContent('30');
    // The maintainer's note on cloud#3565: no recycle bin (objectstack#3146), so the card says it plainly, always.
    expect(screen.getByTestId('sample-data-cleanup-irreversible')).toHaveTextContent('删除后无法恢复。');
    // Nothing left out and nothing kept: neither line appears.
    expect(screen.queryByTestId('sample-data-cleanup-absent')).not.toBeInTheDocument();
    expect(screen.queryByTestId('sample-data-cleanup-edited')).not.toBeInTheDocument();
    // The decision is the generic strip; the raw payload stays hidden.
    fireEvent.click(screen.getByText('Approve and execute'));
    expect(onToolApprove).toHaveBeenCalledWith('c1', true);
    expect(screen.getByText('Reject')).toBeInTheDocument();
    expect(screen.queryByTestId('record-write')).not.toBeInTheDocument();
    expect(document.body.textContent ?? '').not.toContain('pending_approval');
  });

  it('「清理示例数据」 says how many recorded rows it does not list, and how many stay because someone edited them', () => {
    render(
      <ChatbotEnhanced
        messages={transcript(
          {
            status: 'pending_approval',
            pendingActionId: 'pa_10',
            sampleDataCleanup: {
              tables: [{ objectName: 'crm_account', label: '客户', count: 12 }],
              total: 12,
              absent: 3,
              edited: 2,
            },
          },
          'remove_sample_data',
        )}
        onSendMessage={vi.fn()}
        onToolApprove={vi.fn()}
        sampleDataCleanupTitleLabel="清理示例数据"
        sampleDataCleanupIrreversibleLabel="删除后无法恢复。"
        sampleDataCleanupAbsentLabel={(count) => `另有 ${count} 条未列出`}
        sampleDataCleanupEditedLabel={(count) => `${count} 条已修改，将保留`}
        {...LABELS}
      />,
    );
    expect(screen.getByTestId('sample-data-cleanup-irreversible')).toHaveTextContent('删除后无法恢复。');
    expect(screen.getByTestId('sample-data-cleanup-absent')).toHaveTextContent('另有 3 条未列出');
    expect(screen.getByTestId('sample-data-cleanup-edited')).toHaveTextContent('2 条已修改，将保留');
  });

  it('a refused write shows the server\'s reason on the card', () => {
    render(
      <ChatbotEnhanced
        messages={transcript(CREATE)}
        onSendMessage={vi.fn()}
        onToolApprove={vi.fn()}
        toolDecisions={{
          c1: { state: 'error', decision: 'approved', message: 'Not written: since the card was shown, these fields can no longer be set as proposed — status (not editable).' },
        }}
        {...LABELS}
      />,
    );
    const decision = screen.getByTestId('record-write-decision');
    expect(decision).toHaveAttribute('data-state', 'error');
    expect(decision).toHaveTextContent('status (not editable)');
  });
});

/*
 * A confirmed write a host policy holds for an approver outside the
 * conversation: the spec's `held` approve outcome, nothing written yet. Both
 * approval cards say "waiting for approval" and never success wording.
 */
describe('ChatbotEnhanced — a held decision reads as waiting for approval', () => {
  const held: Record<string, ToolDecisionState> = {
    c1: { state: 'held', decision: 'approved', result: { code: 'AI_WRITE_HELD' } },
  };

  it('the record-write card shows the held state, not 已写入', () => {
    render(
      <ChatbotEnhanced
        messages={transcript(CREATE)}
        onSendMessage={vi.fn()}
        onToolApprove={vi.fn()}
        onOpenRecord={vi.fn()}
        toolDecisions={held}
        {...LABELS}
      />,
    );
    const decision = screen.getByTestId('record-write-decision');
    expect(decision).toHaveAttribute('data-state', 'held');
    expect(decision).toHaveTextContent('Waiting for approval');
    expect(decision).not.toHaveTextContent('已写入');
    expect(screen.queryByTestId('record-write-open-written')).not.toBeInTheDocument();
    // The decision is made: the buttons are gone.
    expect(screen.queryByTestId('record-write-confirm')).not.toBeInTheDocument();
  });

  it('the generic approval strip shows the held state, not the executed line', () => {
    render(
      <ChatbotEnhanced
        messages={transcript({ status: 'pending_approval', pendingActionId: 'pa_9' }, 'action_delete_task')}
        onSendMessage={vi.fn()}
        onToolApprove={vi.fn()}
        toolDecisions={held}
        {...LABELS}
      />,
    );
    const decision = screen.getByTestId('tool-decision');
    expect(decision).toHaveAttribute('data-state', 'held');
    expect(decision).toHaveTextContent('Waiting for approval');
    expect(decision).not.toHaveTextContent('Action approved and executed.');
    expect(decision).not.toHaveTextContent('OK');
    expect(screen.queryByText('Approve and execute')).not.toBeInTheDocument();
  });
});

/*
 * objectstack#31025 — 「删除软件包」: the package-removal card lists each object
 * with its row count, the other items by type and the total, and says whether
 * the tables are dropped for good (not the recycle bin) or kept. A draft object
 * and an uncounted one never read as 0. The generic Approve / Deny strip stays
 * the decision, and an approved removal says removed or partial.
 */
describe('ChatbotEnhanced — the package-removal card (objectstack#31025)', () => {
  const plan = (over: Record<string, unknown> = {}) => ({
    success: true,
    status: 'pending_approval',
    pendingActionId: 'pa_31',
    packageRemoval: {
      packageId: 'app_helpdesk',
      label: 'Helpdesk',
      objects: [
        { name: 'hd_ticket', label: 'Ticket', rows: 120 },
        { name: 'hd_sla', label: 'SLA' },
        { name: 'hd_note', label: 'Note', draft: true },
      ],
      totalRows: 120,
      uncountedObjects: 1,
      items: { view: 3, app: 1 },
      data: 'dropped',
      recycleBin: false,
      ...over,
    },
    message: 'Queued as pa_31.',
  });

  const REMOVAL_LABELS = {
    packageRemovalTitleLabel: (label: string) => `删除软件包 ${label}`,
    packageRemovalRowsLabel: (count: number) => `${count} 条记录`,
    packageRemovalDraftLabel: '草稿，尚无数据表',
    packageRemovalRowsUnknownLabel: '无法获取记录数',
    packageRemovalItemTypeLabel: (type: string) => ({ view: '视图', app: '应用' })[type] ?? type,
    packageRemovalTotalLabel: (count: number) => `共 ${count} 条记录`,
    packageRemovalUncountedLabel: (count: number) => `总数未计入 ${count} 个对象`,
    packageRemovalPermanentLabel: '这些表会被永久删除，不会进入回收站。',
    packageRemovalKeptLabel: '数据库表及其中的记录均保留。',
    packageRemovalRemovedLabel: '软件包已删除。',
    packageRemovalPartialLabel: (failed: number) => `部分删除：${failed} 项未能移除。`,
  };

  function renderCard(result: unknown, extra: Record<string, unknown> = {}) {
    const onToolApprove = vi.fn();
    render(
      <ChatbotEnhanced
        messages={transcript(result, 'delete_package')}
        onSendMessage={vi.fn()}
        onToolApprove={onToolApprove}
        {...LABELS}
        {...REMOVAL_LABELS}
        {...extra}
      />,
    );
    return { onToolApprove };
  }

  it('lists each object with its row count, the other items by type and the total, and keeps the generic decision', () => {
    const { onToolApprove } = renderCard(plan());
    expect(screen.getByTestId('package-removal')).toHaveTextContent('删除软件包 Helpdesk');
    expect(screen.getByTestId('package-removal-object-hd_ticket')).toHaveTextContent('Ticket');
    expect(screen.getByTestId('package-removal-object-hd_ticket')).toHaveTextContent('120 条记录');
    expect(screen.getByTestId('package-removal-item-view')).toHaveTextContent('视图');
    expect(screen.getByTestId('package-removal-item-view')).toHaveTextContent('3');
    expect(screen.getByTestId('package-removal-item-app')).toHaveTextContent('应用');
    expect(screen.getByTestId('package-removal-total')).toHaveTextContent('共 120 条记录');
    fireEvent.click(screen.getByText('Approve and execute'));
    expect(onToolApprove).toHaveBeenCalledWith('c1', true);
    expect(screen.getByText('Reject')).toBeInTheDocument();
    expect(document.body.textContent ?? '').not.toContain('pending_approval');
  });

  it('a draft object says it has no table and an uncounted one says its rows could not be counted: neither draws a number', () => {
    renderCard(plan());
    const draft = screen.getByTestId('package-removal-object-hd_note');
    expect(draft).toHaveTextContent('草稿，尚无数据表');
    expect(draft.textContent ?? '').not.toMatch(/\d/);
    const uncounted = screen.getByTestId('package-removal-object-hd_sla');
    expect(uncounted).toHaveTextContent('无法获取记录数');
    expect(uncounted.textContent ?? '').not.toMatch(/\d/);
  });

  it('says the tables are dropped permanently only when they are dropped', () => {
    renderCard(plan());
    expect(screen.getByTestId('package-removal')).toHaveAttribute('data-data', 'dropped');
    expect(screen.getByTestId('package-removal-permanent')).toHaveTextContent('这些表会被永久删除，不会进入回收站。');
    expect(screen.queryByTestId('package-removal-kept')).not.toBeInTheDocument();
  });

  it('CONTROL: kept data draws the kept line and no permanent line', () => {
    renderCard(plan({ data: 'kept' }));
    expect(screen.getByTestId('package-removal')).toHaveAttribute('data-data', 'kept');
    expect(screen.getByTestId('package-removal-kept')).toHaveTextContent('数据库表及其中的记录均保留。');
    expect(screen.queryByTestId('package-removal-permanent')).not.toBeInTheDocument();
  });

  it('says the total is short only when some objects could not be counted', () => {
    renderCard(plan());
    expect(screen.getByTestId('package-removal-uncounted')).toHaveTextContent('总数未计入 1 个对象');
  });

  it('CONTROL: every object counted draws no short-total line', () => {
    renderCard(plan({ objects: [{ name: 'hd_ticket', label: 'Ticket', rows: 120 }], uncountedObjects: 0 }));
    expect(screen.queryByTestId('package-removal-uncounted')).not.toBeInTheDocument();
  });

  it('a refusal draws no card', () => {
    renderCard({ success: false, code: 'PACKAGE_SHIPPED_BY_CODE', error: 'This package ships with the code.' });
    expect(screen.queryByTestId('package-removal')).not.toBeInTheDocument();
  });

  it('after approval it says removed, or partial with how many items were left', () => {
    renderCard(plan(), {
      toolDecisions: {
        c1: { state: 'success', decision: 'approved', result: { status: 'removed', packageId: 'app_helpdesk', removed: { object: 3 }, failed: [], data: 'dropped', message: 'Removed.' } },
      } satisfies Record<string, ToolDecisionState>,
    });
    const outcome = screen.getByTestId('package-removal-outcome');
    expect(outcome).toHaveAttribute('data-state', 'removed');
    expect(outcome).toHaveTextContent('软件包已删除。');
  });

  it('a partial removal names the failed count', () => {
    renderCard(plan(), {
      toolDecisions: {
        c1: {
          state: 'success',
          decision: 'approved',
          result: { status: 'partial', packageId: 'app_helpdesk', removed: { object: 2 }, failed: [{ type: 'view', name: 'v1' }], data: 'dropped', message: 'Partly removed.' },
        },
      } satisfies Record<string, ToolDecisionState>,
    });
    const outcome = screen.getByTestId('package-removal-outcome');
    expect(outcome).toHaveAttribute('data-state', 'partial');
    expect(outcome).toHaveTextContent('部分删除：1 项未能移除。');
  });

  it('a rejection draws no outcome line', () => {
    renderCard(plan(), {
      toolDecisions: { c1: { state: 'success', decision: 'rejected', message: 'Rejected.' } } satisfies Record<string, ToolDecisionState>,
    });
    expect(screen.queryByTestId('package-removal-outcome')).not.toBeInTheDocument();
  });
});

describe('ChatbotEnhanced — a file or image field on the record-write card reads by file name', () => {
  // The measured shapes: the proposal carries bare sys_file ids, the stored
  // value of an update carries read-form file objects.
  const RECEIPT = '23d31698-5165-41c2-b9e0-d94daa7ac9fe';
  const TAXI = 'da3fd068-0b1e-4c1a-9a51-1f2e3d4c5b6a';
  const INVOICE = '9a03003c-7d6e-4f5a-8b9c-0a1b2c3d4e5f';
  const HOTEL = '55baa0fd-1a2b-4c3d-8e9f-a0b1c2d3e4f5';
  const readForm = (id: string, name: string) => ({ id, name, size: 4975, mimeType: 'image/png' });
  const filesOf = (field: string) =>
    Array.from(screen.getByTestId(`record-write-field-${field}`).querySelectorAll('[data-testid="record-write-file"]'));

  it('a create draws a fresh attachment by the neutral label, never the raw id', () => {
    render(
      <ChatbotEnhanced
        messages={transcript({
          ...CREATE,
          recordWrite: {
            ...CREATE.recordWrite,
            objectName: 'qa_claim',
            fields: [{ name: 'receipt', label: 'Receipt', type: 'image', value: RECEIPT }],
            dropped: [],
          },
        })}
        onSendMessage={vi.fn()}
        {...LABELS}
        recordWriteUnnamedFileLabel="已附文件"
      />,
    );
    const field = screen.getByTestId('record-write-field-receipt');
    expect(field).not.toHaveTextContent(RECEIPT);
    expect(filesOf('receipt').map((el) => [el.textContent, el.getAttribute('data-state')])).toEqual([
      ['+已附文件', 'added'],
    ]);
  });

  it('a create names a file the proposal already carries in read form', () => {
    render(
      <ChatbotEnhanced
        messages={transcript({
          ...CREATE,
          recordWrite: {
            ...CREATE.recordWrite,
            objectName: 'qa_claim',
            fields: [
              { name: 'receipt', label: 'Receipt', type: 'image', value: { id: RECEIPT, name: 'hotel-invoice.jpg' } },
            ],
            dropped: [],
          },
        })}
        onSendMessage={vi.fn()}
        {...LABELS}
      />,
    );
    expect(filesOf('receipt').map((el) => el.textContent)).toEqual(['+hotel-invoice.jpg']);
  });

  it('an update draws kept files by name on both sides, unstruck, and strikes through only a removed one', () => {
    render(
      <ChatbotEnhanced
        messages={transcript(
          {
            ...UPDATE,
            recordWrite: {
              ...UPDATE.recordWrite,
              objectName: 'qa_claim',
              fields: [
                {
                  name: 'docs',
                  label: 'Docs',
                  type: 'file',
                  value: [TAXI, INVOICE, HOTEL],
                  current: [readForm(TAXI, 'taxi-receipt.png'), readForm(INVOICE, 'invoice.pdf')],
                },
                {
                  name: 'receipt',
                  label: 'Receipt',
                  type: 'image',
                  value: HOTEL,
                  current: readForm(RECEIPT, 'hotel-invoice.jpg'),
                },
              ],
            },
          },
          'update_record',
        )}
        onSendMessage={vi.fn()}
        {...LABELS}
        recordWriteUnnamedFileLabel="已附文件"
      />,
    );
    const docs = screen.getByTestId('record-write-field-docs');
    // Never the read-form JSON, never a raw id.
    expect(docs).not.toHaveTextContent('{');
    expect(docs).not.toHaveTextContent(TAXI);
    expect(
      filesOf('docs').map((el) => [el.textContent, el.getAttribute('data-state'), el.classList.contains('line-through')]),
    ).toEqual([
      ['taxi-receipt.png', 'kept', false],
      ['invoice.pdf', 'kept', false],
      ['taxi-receipt.png', 'kept', false],
      ['invoice.pdf', 'kept', false],
      ['+已附文件', 'added', false],
    ]);
    // A replaced single file: the old one is the only struck-through entry.
    expect(
      filesOf('receipt').map((el) => [el.textContent, el.getAttribute('data-state'), el.classList.contains('line-through')]),
    ).toEqual([
      ['hotel-invoice.jpg', 'removed', true],
      ['+已附文件', 'added', false],
    ]);
  });

  it('a non-file field keeps old → new, struck through on the old side', () => {
    render(<ChatbotEnhanced messages={transcript(UPDATE, 'update_record')} onSendMessage={vi.fn()} {...LABELS} />);
    const phone = screen.getByTestId('record-write-field-phone');
    expect(phone.querySelector('[data-testid="record-write-file"]')).toBeNull();
    expect(phone.querySelector('.line-through')).toHaveTextContent('13812345678');
  });
});

/*
 * The card header's status badge says what the card body says about the
 * decision: the host's decision for the tool call is the one source both
 * read, so after a Confirm the header never still reads "Awaiting approval".
 * Driven by re-rendering one card through the decision states, no reload.
 */
describe('ChatbotEnhanced — the record-write card header badge follows the decision', () => {
  const BADGE_LABELS = { ...LABELS, recordWriteSubmittingLabel: '正在写入…' };
  // The card's header: the collapsible trigger, which holds the title and the badge.
  const header = () => {
    const trigger = document.querySelector('button[aria-expanded]');
    if (!trigger) throw new Error('no tool card header');
    return trigger as HTMLElement;
  };
  const card = (messages: ReturnType<typeof transcript>, toolDecisions?: Record<string, ToolDecisionState>) => (
    <ChatbotEnhanced
      messages={messages}
      onSendMessage={vi.fn()}
      onToolApprove={vi.fn()}
      onOpenRecord={vi.fn()}
      toolDecisions={toolDecisions}
      {...BADGE_LABELS}
    />
  );

  it.each([
    ['create', CREATE, 'create_record'],
    ['update', UPDATE, 'update_record'],
  ] as const)('%s: awaiting, then in flight, then written after 确认', (_op, result, toolName) => {
    const messages = transcript(result, toolName);
    const { rerender } = render(card(messages));
    // CONTROL: no decision yet, the badge follows the pending tool part.
    expect(header()).toHaveTextContent('Awaiting approval');

    rerender(card(messages, { c1: { state: 'pending', decision: 'approved' } }));
    expect(screen.getByTestId('record-write-decision')).toHaveTextContent('正在写入…');
    expect(header()).toHaveTextContent('正在写入…');
    expect(header()).not.toHaveTextContent('Awaiting approval');

    rerender(
      card(messages, {
        c1: {
          state: 'success',
          decision: 'approved',
          message: 'Approved — action executed.',
          result: { status: 'written', objectName: 'crm_lead', recordId: 'new_1', label: '张伟' },
        },
      }),
    );
    expect(screen.getByTestId('record-write-decision')).toHaveTextContent('已写入');
    expect(header()).toHaveTextContent('已写入');
    expect(header()).not.toHaveTextContent('Awaiting approval');
  });

  it('after 取消 the badge reads cancelled, as the body does', () => {
    const messages = transcript(CREATE);
    const { rerender } = render(card(messages));
    expect(header()).toHaveTextContent('Awaiting approval');

    rerender(card(messages, { c1: { state: 'pending', decision: 'rejected' } }));
    expect(header()).toHaveTextContent('正在写入…');

    rerender(card(messages, { c1: { state: 'success', decision: 'rejected', message: 'Rejected.' } }));
    expect(screen.getByTestId('record-write-decision')).toHaveTextContent('已取消');
    expect(header()).toHaveTextContent('已取消');
    expect(header()).not.toHaveTextContent('Awaiting approval');
    expect(header()).not.toHaveTextContent('已写入');
  });

  it('a held, lapsed or refused decision reads on the badge as it does in the body, never as written', () => {
    const messages = transcript(CREATE);
    const { rerender } = render(
      card(messages, { c1: { state: 'held', decision: 'approved', result: { code: 'AI_WRITE_HELD' } } }),
    );
    expect(header()).toHaveTextContent('Waiting for approval');

    rerender(card(messages, { c1: { state: 'expired', decision: 'approved' } }));
    expect(header()).toHaveTextContent('Expired');

    rerender(card(messages, { c1: { state: 'error', decision: 'approved', message: 'Not written.' } }));
    expect(screen.getByTestId('record-write-decision')).toHaveTextContent('Not written.');
    expect(header()).toHaveTextContent('Error');
    expect(header()).not.toHaveTextContent('已写入');
    expect(header()).not.toHaveTextContent('Awaiting approval');
  });
});

/**
 * The card and the real hook, when every press is answered 502 and the row
 * still reads `pending` (objectstack#46906).
 */
describe('ChatbotEnhanced — the record-write card after a failed press (objectstack#46906)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function Harness({ pendingActionId, onOpenRecordForm }: { pendingActionId: string; onOpenRecordForm: () => void }) {
    const messages = React.useMemo(() => transcript({ ...CREATE, pendingActionId }), [pendingActionId]);
    const hitl = useHitlInChat({ messages });
    return (
      <ChatbotEnhanced
        messages={messages}
        onSendMessage={vi.fn()}
        onToolApprove={hitl.decide}
        toolDecisions={hitl.decisions}
        onOpenRecordForm={onOpenRecordForm}
        {...LABELS}
      />
    );
  }

  /** Mounts the card, presses `button`, and waits until the failed press has settled. */
  async function press(pendingActionId: string, button: string) {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) =>
        init?.method === 'POST'
          ? new Response('', { status: 502 })
          : Response.json({ id: pendingActionId, status: 'pending' }),
      ),
    );
    const onOpenRecordForm = vi.fn();
    const view = render(<Harness pendingActionId={pendingActionId} onOpenRecordForm={onOpenRecordForm} />);
    fireEvent.click(screen.getByTestId(button));
    await waitFor(() => expect(screen.getByTestId('record-write-decision')).toHaveAttribute('data-state', 'error'));
    await waitFor(() => expect(screen.getByTestId('record-write-cancel')).toBeEnabled());
    return { onOpenRecordForm, view };
  }

  it.each(['record-write-confirm', 'record-write-cancel'])('%s: says why and keeps all three buttons', async (button) => {
    await press(`pa_${button}`, button);
    expect(screen.getByTestId('record-write-decision')).toHaveTextContent('HTTP 502');
    expect(screen.getByTestId('record-write-confirm')).toBeEnabled();
    expect(screen.getByTestId('record-write-open-form')).toBeEnabled();
  });

  it('打开完整表单 whose cancel failed offers no Confirm beside the open form, not even once the chat is opened again', async () => {
    const { onOpenRecordForm, view } = await press('pa_form_502', 'record-write-open-form');
    expect(onOpenRecordForm).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('record-write-confirm')).toBeNull();

    view.unmount();
    render(<Harness pendingActionId="pa_form_502" onOpenRecordForm={vi.fn()} />);
    expect(screen.getByTestId('record-write-cancel')).toBeEnabled();
    expect(screen.queryByTestId('record-write-confirm')).toBeNull();
  });
});
