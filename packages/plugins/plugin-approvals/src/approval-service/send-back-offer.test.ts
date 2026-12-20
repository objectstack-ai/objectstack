// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// [#42272] The send-back door's refusal of a step with no revise window, as
// the approver reads it, and the served `viewer.can_send_back` it pairs with.
// The door and the leaf against the real automation engine are pinned in
// `approval-revise.test.ts`; this file pins the sentence in every shipped
// pack, and the leaf's own rule over the door's check.

import { describe, it, expect } from 'vitest';
import type { ApprovalSentenceRender } from '../admin-rescue-note.js';
import { approvalMessages } from '../translations/messages.js';
import { attachCanSendBack, SEND_BACK_CHECKS_AT_ONCE, sendBackRefused, sendBackUnsupportedUserMessage } from './send-back-offer.js';

type Locale = keyof typeof approvalMessages;

const renderIn = (locale: Locale, drop: string[] = []): ApprovalSentenceRender =>
  (key) => {
    const id = key.replace(/^messages\./, '');
    if (drop.includes(id)) return undefined;
    return (approvalMessages[locale] as Record<string, string>)[id];
  };

const ENGLISH = 'This approval step cannot be sent back for revision. Approve or reject it instead.';

describe('sendBackUnsupportedUserMessage', () => {
  it('reads English with no reader language, and in the reader\'s language with one', () => {
    expect(sendBackUnsupportedUserMessage()).toBe(ENGLISH);
    expect(sendBackUnsupportedUserMessage(renderIn('zh-CN'))).toBe('此审批步骤不支持退回修改。请批准或驳回。');
  });

  it('every shipped pack words it, with no hole and no English in a translated pack', () => {
    for (const locale of Object.keys(approvalMessages) as Locale[]) {
      const text = sendBackUnsupportedUserMessage(renderIn(locale));
      expect(text, locale).not.toMatch(/\{\{/);
      if (locale !== 'en') expect(text, locale).not.toBe(ENGLISH);
    }
  });

  it('a pack that lacks the sentence answers it in English', () => {
    expect(sendBackUnsupportedUserMessage(renderIn('zh-CN', ['approvalSendBackUnsupported']))).toBe(ENGLISH);
  });

  it('the thrown refusal keeps the developer message and carries the sentence beside it', () => {
    const err = sendBackRefused('VALIDATION_FAILED: approval node \'review\' has no \'revise\' out-edge', renderIn('ja-JP'));
    expect(err.message).toBe('VALIDATION_FAILED: approval node \'review\' has no \'revise\' out-edge');
    expect(err.userMessage).toBe(approvalMessages['ja-JP'].approvalSendBackUnsupported);
  });
});

describe('attachCanSendBack', () => {
  const accepts = new Set(['node_ok']);
  const asked: Array<string | null> = [];
  const assertReviseEdge = async (_raw: any, nodeId: string | null) => {
    asked.push(nodeId);
    if (!accepts.has(String(nodeId))) throw new Error('VALIDATION_FAILED: no revise');
  };

  it('true only where the viewer can act AND the door\'s check accepts the step; the check is asked only for those', async () => {
    asked.length = 0;
    const rows = [
      { viewer: { can_act: true } },
      { viewer: { can_act: true } },
      { viewer: { can_act: false } },
      { viewer: { can_act: true } },
    ];
    const raws = [
      { flow_node_id: 'node_ok' },
      { flow_node_id: 'node_plain' },
      { flow_node_id: 'node_ok' },
      // No `flow_node_id`: the step is read from `current_step`, as the door reads it.
      { current_step: 'node_ok' },
    ];
    await attachCanSendBack(rows, raws, assertReviseEdge);
    expect(rows.map((r: any) => r.viewer.can_send_back)).toEqual([true, false, false, true]);
    expect(asked.sort()).toEqual(['node_ok', 'node_ok', 'node_plain']);
  });

  it(`a long list asks at most ${SEND_BACK_CHECKS_AT_ONCE} checks at once, and answers every row`, async () => {
    let inFlight = 0;
    let peak = 0;
    const slow = async (_raw: any, nodeId: string | null) => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 1));
      inFlight -= 1;
      if (nodeId !== 'node_ok') throw new Error('VALIDATION_FAILED: no revise');
    };
    const rows = Array.from({ length: 30 }, () => ({ viewer: { can_act: true } }));
    const raws = Array.from({ length: 30 }, (_, i) => ({ flow_node_id: i % 2 ? 'node_ok' : 'node_plain' }));
    await attachCanSendBack(rows, raws, slow);
    expect(peak).toBe(SEND_BACK_CHECKS_AT_ONCE);
    expect(rows.map((r: any) => r.viewer.can_send_back)).toEqual(raws.map((r) => r.flow_node_id === 'node_ok'));
  });

  it('a row with no viewer block gains none', async () => {
    const rows: any[] = [{}];
    await attachCanSendBack(rows, [{ flow_node_id: 'node_ok' }], assertReviseEdge);
    expect(rows[0]).not.toHaveProperty('viewer');
  });
});
