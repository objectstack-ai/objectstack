// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';

import { approvalMessages } from './messages.js';

/**
 * A person may submit a record on behalf of somebody else, so a notice to the
 * submitter names the record and never calls it theirs: "Expense Report ER-1
 * was approved", not "Your Expense Report ER-1 was approved".
 */
const SUBMITTER_NOTICES = [
  'approvalApprovedBody',
  'approvalApprovedWithCommentBody',
  'approvalRejectedBody',
  'approvalRejectedWithCommentBody',
  'approvalAutoRejectedBody',
  'approvalAbandonedBody',
  'approvalAbandonedStatusLeftBody',
  'approvalReturnedBody',
  'approvalNoApproverTitle',
] as const;

/** How each language says "your" to the reader. */
const YOUR: Record<keyof typeof approvalMessages, RegExp> = {
  en: /\byour\b/i,
  'zh-CN': /[您你]的/,
  'zh-Hant': /[您你]的/,
  'ja-JP': /あなたの/,
  'es-ES': /(?<!\p{L})sus?(?!\p{L})/iu,
  ar: /طلبك|الخاص بك/,
  fr: /(?<!\p{L})(?:votre|vos)(?!\p{L})/iu,
  'pt-BR': /(?<!\p{L})(?:seus?|suas?)(?!\p{L})/iu,
  ru: /(?<!\p{L})ваш/iu,
  // Capitalised: `ihrer` is also "its".
  de: /(?<!\p{L})Ihr(?:e[mnrs]?)?(?!\p{L})/u,
  ko: /회원님의|귀하의/,
};

/** The one "its" that Spanish and Portuguese spell like "your". */
const ITS = ['dos de sus pasos', 'duas de suas etapas', 'y su estado depende de ella'];

describe('a notice to the submitter never calls the record theirs', () => {
  it.each(Object.keys(YOUR) as (keyof typeof YOUR)[])('%s', (locale) => {
    const messages = approvalMessages[locale];
    // The control: this title is about the request, which is the submitter's
    // (Korean leaves the possessive out of it).
    if (locale !== 'ko') expect(messages.approvalSlaBreachedSubmitterTitle).toMatch(YOUR[locale]);

    const saying = SUBMITTER_NOTICES.filter((id) =>
      YOUR[locale].test(ITS.reduce((text, its) => text.replace(its, ''), messages[id])));
    expect(saying).toEqual([]);
  });
});
