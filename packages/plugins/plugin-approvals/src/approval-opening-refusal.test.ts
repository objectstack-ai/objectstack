// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0162 Execution item 7] The lead of the refusal at an approval's first
 * request says the object closes on its approval field only where a gap is
 * about that field. The host's gap (`no_job_service`) and a flow that could
 * not be read (`unreadable_flow`) are raised on an object that declares
 * `closedStates` on any field, so where they are the only gaps the lead says
 * what is true in every case: the approval can act on an object that declares
 * `closedStates`.
 *
 * The expected sentences are read from the catalog, not written out here: what
 * these tests hold is WHICH lead is chosen, and in which pack; the wording is
 * the catalog's, and `approval-notification-keyed-text.integration.test.ts` holds every locale
 * to the same ids and holes.
 */

import { describe, expect, it } from 'vitest';
import { interpolate } from './approval-notification-text.js';
import type { OpeningGap } from './approval-opening-check.js';
import { openingRefusalText } from './approval-opening-refusal.js';
import { approvalMessages } from './translations/messages.js';

const subject = { object: 'crm_deal', record: 'd1' };
type Locale = keyof typeof approvalMessages;
const fieldLead = (locale: Locale) => interpolate(approvalMessages[locale].approvalOpeningRefusedLead, subject);
const neutralLead = (locale: Locale) => interpolate(approvalMessages[locale].approvalOpeningRefusedClosedStatesLead, subject);
const sentence = (gap: OpeningGap, id: 'approvalOpeningNoJobService' | 'approvalOpeningUnreadableFlow') => {
  const { kind: _kind, ...params } = gap;
  return interpolate(approvalMessages.en[id], params as Record<string, string>);
};

const host: OpeningGap = { kind: 'no_job_service', object: 'crm_deal' };
const unreadable: OpeningGap = { kind: 'unreadable_flow', flow: 'deal_sub' };
const pause: OpeningGap = { kind: 'pause_between_steps', flow: 'deal_flow', node: 'hold', type: 'wait', object: 'crm_deal' };

describe('the opening refusal: its lead', () => {
  it('the two leads are two sentences, in every pack', () => {
    for (const locale of Object.keys(approvalMessages) as Locale[]) {
      expect(neutralLead(locale), locale).not.toBe(fieldLead(locale));
    }
  });

  it('does not say the object closes on its approval field where the host\'s gap is the only one', () => {
    const text = openingRefusalText([host], subject, 'en');
    expect(text).toBe(`${neutralLead('en')} ${sentence(host, 'approvalOpeningNoJobService')}`);
  });

  it('does not say it where a flow that could not be read is the only gap', () => {
    const text = openingRefusalText([unreadable], subject, 'en');
    expect(text).toBe(`${neutralLead('en')} ${sentence(unreadable, 'approvalOpeningUnreadableFlow')}`);
  });

  it('does not say it where the host\'s gap and an unreadable flow are the only gaps', () => {
    const text = openingRefusalText([unreadable, host], subject, 'en');
    expect(text.startsWith(`${neutralLead('en')} `)).toBe(true);
    expect(text).not.toContain(fieldLead('en'));
  });

  it('says it where a gap is about the field, alone or beside the host\'s', () => {
    expect(openingRefusalText([pause], subject, 'en').startsWith(`${fieldLead('en')} `)).toBe(true);
    expect(openingRefusalText([pause, host], subject, 'en').startsWith(`${fieldLead('en')} `)).toBe(true);
    expect(openingRefusalText([host, pause], subject, 'en').startsWith(`${fieldLead('en')} `)).toBe(true);
  });

  it('words the lead that says nothing about the field in the run\'s locale', () => {
    const text = openingRefusalText([host], subject, 'zh-CN');
    expect(text.startsWith(`${neutralLead('zh-CN')} `)).toBe(true);
    expect(text).not.toContain(fieldLead('zh-CN'));
    expect(neutralLead('zh-CN')).not.toBe(neutralLead('en'));
  });
});
