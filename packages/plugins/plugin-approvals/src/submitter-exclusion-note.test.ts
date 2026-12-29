// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#25573] The submitter exclusion note: one English source, every shipped
 * language from the same catalog, and a strict read of the stored shape. The
 * end-to-end half (the note an opened request writes, and the door a zh-CN
 * reader reads it through) is `exclude-submitter.integration.test.ts`.
 */

import { describe, it, expect } from 'vitest';
import { submitterExclusionNoteOf, submitterExclusionNoteText, type SubmitterExclusionRoute } from './submitter-exclusion-note.js';
import { adminRescueNoteOf, adminRescueReason, type ApprovalSentenceRender } from './admin-rescue-note.js';
import { approvalMessages } from './translations/messages.js';

const renderIn = (locale: keyof typeof approvalMessages): ApprovalSentenceRender =>
  (key) => (approvalMessages[locale] as Record<string, string>)[key.replace(/^messages\./, '')];

const ROUTES: SubmitterExclusionRoute[] = ['remaining_approvers', 'fallback', 'administrators', 'no_one'];

describe('[#25573] the submitter exclusion note', () => {
  it('each route has its own English sentence, and every shipped language renders each one', () => {
    const english = ROUTES.map((route) => submitterExclusionNoteText({ route }));
    expect(new Set(english).size).toBe(ROUTES.length);
    for (const text of english) expect(text).toMatch(/^The request's submitter was removed from its approvers/);
    for (const locale of Object.keys(approvalMessages) as Array<keyof typeof approvalMessages>) {
      for (const route of ROUTES) {
        expect(submitterExclusionNoteText({ route }, renderIn(locale)), `${locale} ${route}`).toBeTruthy();
      }
    }
    expect(submitterExclusionNoteText({ route: 'fallback' }, () => undefined)).toBeUndefined();
  });

  // These notes are drawn on the record's approval timeline, where a submitter
  // reads them: a config key is an internal name in every language.
  it('names no approval node config key, in any shipped language', () => {
    const CONFIG_KEY = /excludeSubmitter|fallbackApprovers|onEmptyApprovers|'fallback'/;
    for (const locale of Object.keys(approvalMessages) as Array<keyof typeof approvalMessages>) {
      const render = renderIn(locale);
      for (const route of ROUTES) {
        expect(submitterExclusionNoteText({ route }, render), `${locale} ${route}`).not.toMatch(CONFIG_KEY);
      }
      for (const id of [
        'approvalAdminRescueSubmitterExcluded',
        'approvalAdminRescueFallbackUnresolved',
        'approvalAdminRescueFallbackUndeclared',
      ] as const) {
        expect(approvalMessages[locale][id], `${locale} ${id}`).not.toMatch(CONFIG_KEY);
      }
    }
    expect(submitterExclusionNoteText({ route: 'no_one' }, renderIn('zh-CN')))
      .toBe('本步骤不允许提交人审批自己的请求，提交人已从审批人中移除，且没有其他人可以处理。');
  });

  it('reads only the shape it writes', () => {
    const good = { action_id: 'aact_1', route: 'administrators' };
    expect(submitterExclusionNoteOf({ __submitterExclusionNote: good })).toEqual(good);
    for (const bad of [
      undefined,
      {},
      { __submitterExclusionNote: 'The request…' },
      { __submitterExclusionNote: { route: 'fallback' } },
      { __submitterExclusionNote: { action_id: 'aact_1', route: 'auto_approve' } },
    ]) {
      expect(submitterExclusionNoteOf(bad), JSON.stringify(bad)).toBeUndefined();
    }
  });

  it("the administrators' note names the exclusion instead of saying no approver resolved to a person", () => {
    expect(adminRescueReason([], undefined, 'submitter'))
      .toBe("the only approver it resolved to was the request's submitter, whom this step does not let approve their own request");
    expect(adminRescueReason([], undefined)).toBe('no approver on the node resolved to a person');
    expect(adminRescueNoteOf({ __adminRescueNote: { action_id: 'a', abandoned: [], submitter_excluded: true } }))
      .toEqual({ action_id: 'a', abandoned: [], submitter_excluded: true });
    expect(adminRescueNoteOf({ __adminRescueNote: { action_id: 'a', abandoned: [], submitter_excluded: 'yes' } }))
      .toBeUndefined();
  });

  // [#46497] The people an approval node's `excludeUsersInFields` took off.
  it('says each route in sentences of its own when people named by the record were taken off, in every shipped language', () => {
    const english = ROUTES.map((route) => submitterExclusionNoteText({ route, people: true }));
    expect(new Set(english).size).toBe(ROUTES.length);
    for (const text of english) expect(text).toMatch(/^People this step does not let approve were removed from its approvers/);
    for (const locale of Object.keys(approvalMessages) as Array<keyof typeof approvalMessages>) {
      for (const route of ROUTES) {
        const text = submitterExclusionNoteText({ route, people: true }, renderIn(locale));
        expect(text, `${locale} ${route}`).toBeTruthy();
        expect(text, `${locale} ${route}`).not.toMatch(/excludeUsersInFields|fallbackApprovers|onEmptyApprovers/);
        if (locale !== 'en') expect(english, `${locale} ${route}`).not.toContain(text);
      }
    }
    const note = { action_id: 'aact_1', route: 'fallback' as const, people: true as const };
    expect(submitterExclusionNoteOf({ __submitterExclusionNote: note })).toEqual(note);
    expect(submitterExclusionNoteOf({ __submitterExclusionNote: { ...note, people: 'yes' } })).toEqual({ action_id: 'aact_1', route: 'fallback' });
  });

  it("the administrators' note has a clause of its own for these people", () => {
    expect(adminRescueReason([], undefined, 'users')).toBe('people this step does not let approve were the only approvers it resolved to');
    const note = { action_id: 'a', abandoned: [], users_excluded: true };
    expect(adminRescueNoteOf({ __adminRescueNote: note })).toEqual(note);
    expect(adminRescueNoteOf({ __adminRescueNote: { ...note, users_excluded: 'yes' } })).toBeUndefined();
  });
});
