/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#33009 — the one reader of a flow answer's `droppedFields`, below
 * its three hosts (pinned end to end in
 * `useConsoleActionRuntime.flowDroppedFields-33009` and
 * `RecordDetailView.flowDroppedFields-33009`).
 *
 * What only this level can say cheaply: the parse is data-objectstack's own
 * (its skew arm reaches the toast), a run that wrote two objects is labelled
 * per object, an off-spec entry with no `object` is named by api name, and a
 * failed launch carrying the member says nothing beyond its failure.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { UNRECOGNIZED_DROP_REASON } from '@object-ui/data-objectstack';

const toasts = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() }));
vi.mock('sonner', () => ({ toast: toasts }));

import { announceFlowDroppedFields, flowAnswerDroppedFields, launchConsoleFlow, withAnnouncedUpdateDroppedFields } from '../flowLaunch';

const SCHEMAS: Record<string, { fields: Record<string, { label: string }> }> = {
  expense_report: { fields: { status: { label: 'Approval status' } } },
  expense_line: { fields: { status: { label: 'Line status' }, amount: { label: 'Amount' } } },
};
const dataSource = { getObjectSchema: vi.fn(async (name: string) => SCHEMAS[name]) };
const t = ((key: string, opts?: { fields?: string; defaultValue?: string }) =>
  (opts?.defaultValue ?? key).replace('{{fields}}', opts?.fields ?? '')) as never;
const fieldLabel = (_object: string, _field: string, fallback: string) => fallback;
const ctx = { t, fieldLabel, dataSource };

function sink() {
  return { warning: vi.fn(), info: vi.fn() };
}
const answer = (droppedFields: unknown) => ({ success: true, data: { success: true, status: 'completed', droppedFields } });

beforeEach(() => {
  dataSource.getObjectSchema.mockClear();
  for (const fn of Object.values(toasts)) fn.mockClear();
});

describe('flowAnswerDroppedFields — the wire through data-objectstack’s own parser', () => {
  it('parses the member, keeps the skew arm for a reason the pin cannot name, and drops an entry naming no field', () => {
    expect(
      flowAnswerDroppedFields(answer([
        { object: 'expense_report', fields: ['status'], reason: 'readonly' },
        { object: 'expense_report', fields: ['status'], reason: 'from_the_future' },
        { object: 'expense_report', fields: [42] },
      ])),
    ).toEqual([
      { object: 'expense_report', fields: ['status'], reason: 'readonly' },
      { object: 'expense_report', fields: ['status'], reason: UNRECOGNIZED_DROP_REASON, unrecognizedReason: 'from_the_future' },
    ]);
  });

  it('control: an answer without the member (or no answer) reads as none', () => {
    expect(flowAnswerDroppedFields({ success: true, data: { success: true, status: 'completed' } })).toEqual([]);
    expect(flowAnswerDroppedFields(null)).toEqual([]);
  });
});

describe('announceFlowDroppedFields', () => {
  it('labels each object’s fields on that object: one warning per object', async () => {
    const s = sink();
    await announceFlowDroppedFields(answer([
      { object: 'expense_report', fields: ['status'], reason: 'readonly' },
      { object: 'expense_line', fields: ['status', 'amount'], reason: 'readonly' },
    ]), ctx, s);

    expect(s.warning.mock.calls.map((c) => c[1].description)).toEqual([
      'Read-only, so it did not take effect: Approval status',
      'Read-only, so it did not take effect: Line status, Amount',
    ]);
    expect(dataSource.getObjectSchema.mock.calls.map((c) => c[0])).toEqual(['expense_report', 'expense_line']);
  });

  it('a reason from the future is named without claiming a cause', async () => {
    const s = sink();
    await announceFlowDroppedFields(answer([{ object: 'expense_report', fields: ['status'], reason: 'from_the_future' }]), ctx, s);
    expect(s.warning.mock.calls[0][1].description).toBe('Not applied by the server: Approval status');
  });

  it('an off-spec entry with no `object` is named by api name, never by a guessed object', async () => {
    const s = sink();
    await announceFlowDroppedFields(answer([{ fields: ['status'], reason: 'readonly' }]), ctx, s);
    expect(s.warning.mock.calls[0][1].description).toBe('Read-only, so it did not take effect: status');
    expect(dataSource.getObjectSchema).not.toHaveBeenCalled();
  });

  it('a data source without getObjectSchema still warns, by api name', async () => {
    const s = sink();
    await announceFlowDroppedFields(answer([{ object: 'expense_report', fields: ['status'], reason: 'readonly' }]), { ...ctx, dataSource: {} }, s);
    expect(s.warning.mock.calls[0][1].description).toBe('Read-only, so it did not take effect: status');
  });

  it('control: no member, no warning', async () => {
    const s = sink();
    await announceFlowDroppedFields({ success: true, data: { success: true, status: 'completed' } }, ctx, s);
    expect(s.warning).not.toHaveBeenCalled();
    expect(s.info).not.toHaveBeenCalled();
  });
});

describe('launchConsoleFlow — a failed run says only that it failed', () => {
  it('a failed answer carrying the member gets its error and no "saved, but" warning', async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({
      success: true,
      data: {
        success: false,
        status: 'failed',
        error: 'boom',
        droppedFields: [{ object: 'expense_report', fields: ['status'], reason: 'readonly' }],
      },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    const launch = await launchConsoleFlow({
      fetch,
      baseUrl: '',
      action: { name: 'expense_submit', type: 'flow', target: 'expense_submit' },
      objectName: 'expense_report',
      recordId: 'exp-7',
      triggerParams: {},
      objects: [],
      language: 'en',
      droppedFields: { ...ctx, objectLabel: (def) => def.label },
    });
    expect(launch.judged.result.success).toBe(false);
    await new Promise((r) => setTimeout(r, 0));
    expect(toasts.warning).not.toHaveBeenCalled();
  });
});

describe('withAnnouncedUpdateDroppedFields — a declarative update action\'s stripped fields (objectstack#38103)', () => {
  const UPDATE = { type: 'script', name: 'submit', objectName: 'expense_report', operation: 'update', patch: { status: 'submitted' } } as never;
  const STRIPPED = [{ object: 'expense_report', fields: ['status'], reason: 'readonly' }];
  /** A server-action handler answering `data`, with the member core's factory sets. */
  function handlerAnswering(result: unknown) {
    const refuseBeforeInput = vi.fn(() => undefined);
    return Object.assign(vi.fn(async () => result as never), { refuseBeforeInput });
  }
  /** The announcement is not awaited by the wrapper: let its label lookup settle. */
  const settle = () => new Promise((r) => setTimeout(r, 0));

  it('warns with the record save\'s own stripped-fields toast, labelled, and hands the result back unchanged', async () => {
    const result = { success: true, data: { operation: 'update', object: 'expense_report', id: 'r1', record: {}, droppedFields: STRIPPED } };
    const s = sink();
    const wrapped = withAnnouncedUpdateDroppedFields(handlerAnswering(result), () => ctx, s);

    expect(await wrapped(UPDATE)).toBe(result);
    await settle();
    expect(s.warning).toHaveBeenCalledTimes(1);
    expect(s.warning.mock.calls[0][0]).toBe('Saved — but some fields did not take effect');
    expect(s.warning.mock.calls[0][1].description).toBe('Read-only, so it did not take effect: Approval status');
  });

  it('keeps the handler\'s `refuseBeforeInput` member', () => {
    const inner = handlerAnswering({ success: true });
    expect(withAnnouncedUpdateDroppedFields(inner, () => ctx, sink()).refuseBeforeInput).toBe(inner.refuseBeforeInput);
  });

  it('control: an update answer without the member warns about nothing', async () => {
    const s = sink();
    await withAnnouncedUpdateDroppedFields(handlerAnswering({ success: true, data: { operation: 'update', record: {} } }), () => ctx, s)(UPDATE);
    await settle();
    expect(s.warning).not.toHaveBeenCalled();
  });

  it('a failed dispatch is not told "saved, but"', async () => {
    const s = sink();
    await withAnnouncedUpdateDroppedFields(handlerAnswering({ success: false, error: 'Refused', data: { droppedFields: STRIPPED } }), () => ctx, s)(UPDATE);
    await settle();
    expect(s.warning).not.toHaveBeenCalled();
  });

  it('reverse pin: an action WITHOUT `operation: \'update\'` never has its answer\'s `droppedFields` key read', async () => {
    const s = sink();
    const script = { type: 'script', name: 'recalc', objectName: 'expense_report', target: 'recalc' } as never;
    await withAnnouncedUpdateDroppedFields(handlerAnswering({ success: true, data: { droppedFields: STRIPPED } }), () => ctx, s)(script);
    await settle();
    expect(s.warning).not.toHaveBeenCalled();
  });
});
