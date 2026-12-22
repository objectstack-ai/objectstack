// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#25576] The administrators' routing note: one English source, the reader's
 * language from the same catalog, and a strict read of the stored shape.
 * The end-to-end half (the snapshot an opened request stores, and the door a
 * zh-CN reader reads it through) is `admin-rescue-named-slate.integration.test.ts`.
 */

import { describe, it, expect } from 'vitest';
import {
  adminRescueNoteOf, adminRescueNoteText, adminRescuePositions, adminRescueReason, type ApprovalSentenceRender,
  waitsOnAdministratorsOnly,
} from './admin-rescue-note.js';
import { approvalMessages } from './translations/messages.js';

/** A render over one shipped locale of the catalog, `{{hole}}` filled the `t()` way. */
const renderIn = (locale: keyof typeof approvalMessages, drop: string[] = []): ApprovalSentenceRender =>
  (key, params) => {
    const id = key.replace(/^messages\./, '');
    if (drop.includes(id)) return undefined;
    const template = (approvalMessages[locale] as Record<string, string>)[id];
    return template?.replace(/\{\{(\w+)\}\}/g, (hole, name: string) => params[name] ?? hole);
  };

describe('[#25576] the admin_rescue note', () => {
  it('the English is the sentence the row has always stored', () => {
    expect(adminRescueNoteText({ abandoned: ['position:sales_manager', 'team:ops'] })).toBe(
      "Routed to this organization's administrators because the approver slate named no one: "
      + "position 'sales_manager' has no holder; team 'ops' resolved to no one.",
    );
    expect(adminRescueReason([], 'not_declared')).toBe(
      "no approver on the node resolved to a person; the step hands such a request to its fallback approvers, but none are set",
    );
  });

  it('a reader\'s language renders every clause and the separator from its own pack', () => {
    const note = { abandoned: ['position:sales_manager', 'team:ops'], fallback: 'resolved_to_no_one' as const };
    expect(adminRescueNoteText(note, renderIn('zh-CN'))).toBe(
      '审批人名单未指向任何人，因此已转交本组织管理员处理：岗位「sales_manager」无人任职；'
      + '团队「ops」未解析到任何人；本步骤的备用审批人也未解析到任何人。',
    );
    expect(adminRescueNoteText(note, renderIn('ja-JP'))).toContain('役職「sales_manager」に就いている人がいません');
  });

  it('a clause the pack lacks falls back to its English; a missing note sentence renders nothing', () => {
    const note = { abandoned: ['position:sales_manager'] };
    expect(adminRescueNoteText(note, renderIn('zh-CN', ['approvalAdminRescuePositionUnheld']))).toBe(
      "审批人名单未指向任何人，因此已转交本组织管理员处理：position 'sales_manager' has no holder。",
    );
    expect(adminRescueNoteText(note, renderIn('zh-CN', ['approvalAdminRescueNote']))).toBeUndefined();
  });

  it('[#35418] names an unheld position by the label the reader is given, and only a position', () => {
    const note = { abandoned: ['position:crm_sales_manager', 'position:crm_sales_director', 'team:crm_sales_manager'] };
    const label = (name: string) => (name === 'crm_sales_manager' ? '销售经理' : undefined);
    expect(adminRescueNoteText(note, renderIn('zh-CN'), label)).toBe(
      '审批人名单未指向任何人，因此已转交本组织管理员处理：岗位「销售经理」无人任职；'
      + '岗位「crm_sales_director」无人任职；团队「crm_sales_manager」未解析到任何人。',
    );
    // A clause the pack lacks falls back to its English, labelled the same way.
    expect(adminRescueNoteText({ abandoned: ['position:crm_sales_manager'] }, renderIn('zh-CN', ['approvalAdminRescuePositionUnheld']), label))
      .toBe("审批人名单未指向任何人，因此已转交本组织管理员处理：position '销售经理' has no holder。");
    // The stored English keeps the name.
    expect(adminRescueNoteText(note)).toContain("position 'crm_sales_manager' has no holder");
    expect(adminRescuePositions({ abandoned: ['position:a', 'team:b', 'position:a', 'position:', 'u_1', 'position:c'] }))
      .toEqual(['a', 'c']);
  });

  it('names every approver type by its word in every shipped pack, and stores its token', () => {
    const note = { abandoned: ['position:p_1', 'team:t_1', 'department:d_1', 'org_membership_level:o_1'] };
    const locales = Object.keys(approvalMessages) as Array<keyof typeof approvalMessages>;
    expect(locales.length).toBeGreaterThan(1);
    for (const locale of locales) {
      const text = adminRescueNoteText(note, renderIn(locale));
      for (const value of ['p_1', 't_1', 'd_1', 'o_1']) expect(text, locale).toContain(value);
      // `position`, `team` and `department` are the English words too; the fourth token is no language's word.
      expect(text, locale).not.toMatch(locale === 'en' ? /org_membership_level/ : /position|team|department|org_membership_level/);
    }
    expect(adminRescueNoteText(note, renderIn('en'))).toContain("organization membership level 'o_1' resolved to no one");
    expect(adminRescueNoteText(note)).toContain("org_membership_level 'o_1' resolved to no one");
  });

  it('a type with no word is named by its token; a word the pack lacks leaves the whole clause in English', () => {
    expect(adminRescueNoteText({ abandoned: ['role:admin'] }, renderIn('zh-CN'))).toContain('：role「admin」未解析到任何人。');
    expect(adminRescueNoteText({ abandoned: ['team:ops'] }, renderIn('zh-CN', ['approvalApproverTypeTeam'])))
      .toContain("：team 'ops' resolved to no one。");
  });

  it('reads only the shape it writes', () => {
    const good = { action_id: 'aact_1', abandoned: ['position:p'], fallback: 'not_declared' };
    expect(adminRescueNoteOf({ __adminRescueNote: good })).toEqual(good);
    expect(adminRescueNoteOf({ __adminRescueNote: { action_id: 'aact_1', abandoned: [] } }))
      .toEqual({ action_id: 'aact_1', abandoned: [] });
    for (const bad of [
      undefined,
      {},
      { __adminRescueNote: 'Routed to …' },
      { __adminRescueNote: { abandoned: [] } },
      { __adminRescueNote: { action_id: 'aact_1', abandoned: [1] } },
      { __adminRescueNote: { action_id: 'aact_1', abandoned: [], fallback: 'nope' } },
    ]) {
      expect(adminRescueNoteOf(bad), JSON.stringify(bad)).toBeUndefined();
    }
  });
});

describe('[#39801] a request waiting only on the administrators its rescue opened on', () => {
  const snapshot = (note: Record<string, unknown>) => ({ __adminRescueNote: { action_id: 'aact_1', abandoned: [], ...note } });
  const opened = snapshot({ opened_on: ['u_owner', 'u_admin'] });

  it('reads the slate it opened on, and a malformed slate costs only the slate', () => {
    expect(adminRescueNoteOf(opened)?.opened_on).toEqual(['u_owner', 'u_admin']);
    for (const bad of ['u_owner', [1], { 0: 'u_owner' }]) {
      const note = adminRescueNoteOf(snapshot({ opened_on: bad }));
      expect(note, JSON.stringify(bad)).toEqual({ action_id: 'aact_1', abandoned: [] });
    }
  });

  it('is pending with every slot still pending on that slate, part of it included', () => {
    expect(waitsOnAdministratorsOnly(opened, 'pending', ['u_owner', 'u_admin'])).toBe(true);
    expect(waitsOnAdministratorsOnly(opened, 'pending', ['u_admin'])).toBe(true);
  });

  it('is not, once a slot still pending is anyone else', () => {
    expect(waitsOnAdministratorsOnly(opened, 'pending', ['u_member', 'u_admin'])).toBe(false);
    expect(waitsOnAdministratorsOnly(opened, 'pending', ['u_member'])).toBe(false);
  });

  it('is not on a decided request, or one with no pending slot', () => {
    for (const status of ['approved', 'rejected', 'recalled', 'returned', 'cancelled', undefined]) {
      expect(waitsOnAdministratorsOnly(opened, status, ['u_owner']), String(status)).toBe(false);
    }
    expect(waitsOnAdministratorsOnly(opened, 'pending', [])).toBe(false);
  });

  it('is never guessed: no note, or a note written before the slate was recorded, answers no', () => {
    expect(waitsOnAdministratorsOnly({}, 'pending', ['u_owner'])).toBe(false);
    expect(waitsOnAdministratorsOnly(undefined, 'pending', ['u_owner'])).toBe(false);
    expect(waitsOnAdministratorsOnly(snapshot({}), 'pending', ['u_owner'])).toBe(false);
    expect(waitsOnAdministratorsOnly(snapshot({ opened_on: [] }), 'pending', ['u_owner'])).toBe(false);
  });
});
