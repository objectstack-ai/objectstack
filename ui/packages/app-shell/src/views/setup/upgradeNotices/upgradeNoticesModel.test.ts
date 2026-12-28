// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41804 — the upgrade notices' grouping and order (the two
 * fail-open classes of every app at the top of the page, then each app's
 * others), what each class offers and which action asks to confirm, and the
 * sentence each notice class says (the design's S8, S9, S32, S34, S35, S36).
 */

import { beforeAll, describe, expect, it } from 'vitest';
import { CUSTOM_SHARING_MODELS } from '@objectstack/spec/data';
// The server's rule itself, read from its source: the console has no dependency on this server package.
import {
  ACCESS_ADJUSTMENT_CLASSES,
  isOwedAccessAdjustment,
  type AccessAdjustmentStanding,
} from '../../../../../../../packages/core/src/security/access-adjustment-findings.js';
import {
  UPGRADE_NOTICE_CLASSES,
  asksConfirmation,
  findingsFor,
  groupNotices,
  isOpenNotice,
  keepsRow,
  lostToRename,
  movedLists,
  noticeActionsOf,
  positionCellOf,
  positionListsWithout,
  noticeRowsOf,
  openNotices,
  readFindingsAnswer,
  rowNotices,
  setCellOf,
  type UpgradeFinding,
} from './upgradeNoticesModel.js';
import { upgradeNoticesCopy, type UpgradeNoticesC } from './upgradeNoticesCopy.js';
import { noticeSentence, type NoticeLabels } from './upgradeNoticesText.js';
import { fill } from '../positions/positionsCopy.js';
import { fillAccessWord, isAccessWordKey, readAccessWords, type AccessWords } from '../accessVocabularyWords.js';
import { i18nWithServedMessages, loadServedVocabulary } from '../__tests__/accessVocabularyServed.js';

const CRM = 'com.example.crm';
const SHOWCASE = 'com.example.showcase';

const f = (over: Partial<UpgradeFinding> & Pick<UpgradeFinding, 'class' | 'type' | 'name'>): UpgradeFinding => ({
  package: CRM,
  requiresAcknowledgement: over.class === 'orphan_tightening_lost' || over.class === 'in_force_wider_than_app',
  ...over,
});

describe('[#41804] the door answer is read defensively', () => {
  it('keeps the findings, apps and plan-only list; keeps a class it does not know; drops an entry of no class or no known type', () => {
    const answer = readFindingsAnswer({
      success: true,
      data: {
        findings: [
          { class: 'equal_to_app', type: 'permission_extension', name: 's', package: CRM, cell: 'objects.a.allowRead', value: true, appValue: true, requiresAcknowledgement: false },
          { class: 'made_up', type: 'permission_extension', name: 's', package: CRM },
          { type: 'permission_extension', name: 's', package: CRM },
          { class: 'equal_to_app', type: 'view', name: 's', package: CRM },
        ],
        apps: [{ package: CRM, customizationPackage: `${CRM}.custom`, version: '4.1.0' }],
        planOnlyVendorAddedSets: [SHOWCASE],
      },
    });
    expect(answer?.findings.map((x) => x.class)).toEqual(['equal_to_app', 'made_up']);
    expect(answer?.apps).toEqual([{ package: CRM, customizationPackage: `${CRM}.custom`, version: '4.1.0' }]);
    expect(answer?.planOnlyVendorAddedSets).toEqual([SHOWCASE]);
    expect(readFindingsAnswer({ data: { nothing: true } })).toBeNull();
  });
});

describe('[#41804] grouping and order: the fail-open classes are at the top of the page', () => {
  it('fail-open findings of every app come first, in class order; then one group per app', () => {
    const answer = {
      apps: [{ package: CRM, customizationPackage: `${CRM}.custom` }, { package: SHOWCASE, customizationPackage: `${SHOWCASE}.custom` }],
      planOnlyVendorAddedSets: [],
      findings: [
        f({ class: 'equal_to_app', type: 'permission_extension', name: 'crm_sales_user', cell: 'objects.crm_account.allowExport' }),
        f({ class: 'in_force_wider_than_app', type: 'object_extension', name: 'crm_account', cell: 'sharingModel' }),
        f({ class: 'vendor_added_set', type: 'position_extension', name: 'crm_sales_rep', set: 'crm_quote_user', package: SHOWCASE }),
        f({ class: 'orphan_tightening_lost', type: 'position_extension', name: 'showcase_rep', package: SHOWCASE, renamedTo: 'showcase_agent' }),
        f({ class: 'unreadable', type: 'permission_extension', name: 'crm_broken' }),
      ],
    };
    const groups = groupNotices(answer);
    expect(groups.map((g) => [g.kind, g.package ?? '', g.findings.map((x) => x.class)])).toEqual([
      ['attention', '', ['orphan_tightening_lost', 'in_force_wider_than_app', 'unreadable']],
      ['app', CRM, ['equal_to_app']],
      ['app', SHOWCASE, ['vendor_added_set']],
    ]);
    expect(groupNotices({ apps: [], findings: [], planOnlyVendorAddedSets: [] })).toEqual([]);
  });
});

describe('[#41804] what each class offers, and which action asks to confirm', () => {
  it('offers per class', () => {
    expect(noticeActionsOf(f({ class: 'in_force_wider_than_app', type: 'object_extension', name: 'o', cell: 'sharingModel' }))).toEqual(['adopt']);
    expect(noticeActionsOf(f({ class: 'in_force_narrower_than_app', type: 'object_extension', name: 'o', cell: 'sharingModel' }))).toEqual(['adopt']);
    expect(noticeActionsOf(f({ class: 'equal_to_app', type: 'permission_extension', name: 's', cell: 'objects.a.allowRead' }))).toEqual(['cleanup']);
    expect(noticeActionsOf(f({ class: 'orphan_harmless', type: 'permission_extension', name: 's' }))).toEqual(['cleanup']);
    expect(noticeActionsOf(f({ class: 'orphan_tightening_lost', type: 'permission_extension', name: 's' }))).toEqual(['cleanup']);
    // S34: a position renamed with renamedFrom moves; one that was only deleted is cleaned.
    expect(noticeActionsOf(f({ class: 'orphan_tightening_lost', type: 'position_extension', name: 'p', renamedTo: 'q' }))).toEqual(['moveToNewName', 'cleanup']);
    expect(noticeActionsOf(f({ class: 'orphan_tightening_lost', type: 'position_extension', name: 'p' }))).toEqual(['cleanup']);
    // scope 4: an unreadable adjustment has one way out.
    expect(noticeActionsOf(f({ class: 'unreadable', type: 'position_extension', name: 'p' }))).toEqual(['deleteAdjustment']);
    // S32 is information.
    expect(noticeActionsOf(f({ class: 'vendor_added_set', type: 'position_extension', name: 'p', set: 's' }))).toEqual([]);
  });

  it('adopting a wider app value asks to confirm; a narrower one does not; moving asks once', () => {
    const narrowerMine = f({ class: 'in_force_narrower_than_app', type: 'object_extension', name: 'o', cell: 'sharingModel' });
    const widerMine = f({ class: 'in_force_wider_than_app', type: 'object_extension', name: 'o', cell: 'sharingModel' });
    expect(asksConfirmation(narrowerMine, 'adopt')).toBe(true);
    expect(asksConfirmation(widerMine, 'adopt')).toBe(false);
    expect(asksConfirmation(widerMine, 'cleanup')).toBe(false);
    expect(asksConfirmation(f({ class: 'orphan_tightening_lost', type: 'position_extension', name: 'p', renamedTo: 'q' }), 'moveToNewName')).toBe(true);
  });
});

describe('[#41804] cells as the writes address them', () => {
  it('reads set and position cells', () => {
    expect(setCellOf('objects.crm_lead.allowDelete')).toEqual({ kind: 'object', target: 'crm_lead', cell: 'allowDelete' });
    expect(setCellOf('fields.crm_account.annual_revenue.readable')).toEqual({ kind: 'field', target: 'crm_account.annual_revenue', cell: 'readable' });
    expect(setCellOf('systemPermissions.crm.forecast')).toEqual({ kind: 'systemPermission', target: 'crm.forecast' });
    expect(setCellOf('tabPermissions.crm')).toEqual({ kind: 'tab', target: 'crm' });
    expect(setCellOf(undefined)).toBeNull();
    expect(positionCellOf('addSets.crm_member')).toEqual({ list: 'addSets', set: 'crm_member' });
    expect(positionCellOf('removeSets.crm_sales_user')).toEqual({ list: 'removeSets', set: 'crm_sales_user' });
    expect(positionCellOf('sharingModel')).toBeNull();
  });

  it('a position cell put back, and S34: the moved row keeps every entry once', () => {
    const lists = { addSets: [{ name: 'crm_member', package: CRM }], removeSets: ['crm_sales_user'] };
    expect(positionListsWithout(lists, { list: 'addSets', set: 'crm_member' })).toEqual({ addSets: [], removeSets: ['crm_sales_user'] });
    expect(positionListsWithout(lists, { list: 'removeSets', set: 'crm_sales_user' })).toEqual({ addSets: [{ name: 'crm_member', package: CRM }], removeSets: [] });
    expect(movedLists({ addSets: [], removeSets: ['crm_sales_user'] }, null)).toEqual({ addSets: [], removeSets: ['crm_sales_user'] });
    expect(movedLists(lists, { addSets: [{ name: 'crm_member' }], removeSets: [] })).toEqual({
      addSets: [{ name: 'crm_member' }],
      removeSets: ['crm_sales_user'],
    });
  });
});

describe('[#41804] each notice class says its sentence (zh, the design\'s words)', () => {
  const table = upgradeNoticesCopy('zh-CN');
  // The cell, operation and value words are the served zh catalog's (objectstack#42617).
  let words: AccessWords;
  beforeAll(async () => {
    words = readAccessWords(i18nWithServedMessages('zh-CN', (await loadServedVocabulary()).zhCNAccessVocabularyMessages));
  });
  const c: UpgradeNoticesC = (key, values) =>
    isAccessWordKey(key) ? fillAccessWord(words[key], values) : values ? fill(table[key], values) : table[key];
  const labels: NoticeLabels = {
    object: (n) => ({ crm_account: '客户', crm_opportunity: '商机', crm_lead: '线索' })[n] ?? n,
    set: (n) => ({ crm_quote_user: '报价用户', crm_sales_user: '销售用户' })[n] ?? n,
    position: (n) => ({ crm_sales_rep: '销售代表', crm_finance_approver: '财务审批' })[n] ?? n,
    version: (pkg) => (pkg === CRM ? '4.1.0' : undefined),
  };
  const say = (x: UpgradeFinding) => noticeSentence(x, c, labels);

  it('S8: the app tightened the default visibility; the customer\'s wider value stays', () => {
    expect(say(f({ class: 'in_force_wider_than_app', type: 'object_extension', name: 'crm_account', cell: 'sharingModel', value: 'public_read', appValue: 'private' })))
      .toBe('「客户」的默认可见范围：应用 4.1.0 的默认是「仅负责人」。你的设置是「所有人可查看」，仍在生效，比应用默认更宽。');
  });

  it('every value of a default visibility is said in words, none as it is stored', () => {
    for (const value of CUSTOM_SHARING_MODELS) {
      const said = say(f({ class: 'in_force_wider_than_app', type: 'object_extension', name: 'crm_account', cell: 'sharingModel', value, appValue: 'private' }));
      expect(said, value).not.toContain(value);
    }
  });

  it('S9: the app widened it; the customer\'s narrower value stays', () => {
    expect(say(f({ class: 'in_force_narrower_than_app', type: 'object_extension', name: 'crm_opportunity', cell: 'sharingModel', value: 'private', appValue: 'public_read' })))
      .toBe('「商机」的默认可见范围：应用的默认是「所有人可查看」。你的设置是「仅负责人」，仍在生效。');
  });

  it('S35 case 1: 线索 × 删除', () => {
    const s35 = say(f({ class: 'in_force_wider_than_app', type: 'permission_extension', name: 'crm_sales_user', cell: 'objects.crm_lead.allowDelete', value: true, appValue: false }));
    expect(s35).toContain('「线索 × 删除」：应用 4.1.0 的默认是「不允许」。你的设置是「允许」，仍在生效，比应用默认更宽。');
  });

  it('S32: information', () => {
    expect(say(f({ class: 'vendor_added_set', type: 'position_extension', name: 'crm_sales_rep', set: 'crm_quote_user' })))
      .toBe('应用给「销售代表」新增了权限集「报价用户」，已生效。');
  });

  it('S34: harmless and lost orphans, the rename named', () => {
    expect(say(f({ class: 'orphan_harmless', type: 'permission_extension', name: 'crm_sales_user' }))).toContain('这处调整不再起作用');
    const lost = say(f({ class: 'orphan_tightening_lost', type: 'position_extension', name: 'crm_sales_rep', renamedTo: 'crm_finance_approver' }));
    expect(lost).toContain('这处收紧在新版本里不再生效，请重新设置');
    expect(lost).toContain('「财务审批」');
  });

  it('S36 second version: equal to the app', () => {
    expect(say(f({ class: 'equal_to_app', type: 'permission_extension', name: 'crm_sales_user', cell: 'objects.crm_account.allowExport', value: false, appValue: false })))
      .toContain('与应用默认相同，可以清理');
  });

  it('an unreadable adjustment says why', () => {
    expect(say(f({ class: 'unreadable', type: 'permission_extension', name: 'crm_sales_user', reason: 'bad json' }))).toContain('（bad json）');
  });

  it.each([
    ['permission_extension', 'crm_sales_user', '不授予任何权限'],
    ['position_extension', 'crm_sales_rep', '不发任何权限集'],
    ['object_extension', 'crm_account', '仅负责人'],
  ] as const)('an unreadable %s says what follows from it, and until when', (type, name, consequence) => {
    const said = say(f({ class: 'unreadable', type, name, reason: 'bad json' }));
    expect(said).toContain(consequence);
    expect(said).toContain('删除或修复');
  });

  it('[#44321] a class with no sentence names the setting and claims nothing about it; it offers no action', () => {
    const made = f({ class: 'made_up', type: 'permission_extension', name: 'crm_sales_user', cell: 'objects.crm_lead.allowDelete' });
    expect(say(made)).toBe('「销售用户」·「线索 × 删除」');
    expect(noticeActionsOf(made)).toEqual([]);
  });

  it('[#42617] the three operations the set page does not show have words; a field cell, a scope and an app value read in words', () => {
    const cell = (address: string) =>
      say(f({ class: 'equal_to_app', type: 'permission_extension', name: 'crm_sales_user', cell: address, value: false, appValue: false }));
    expect(cell('objects.crm_lead.allowRestoreOwnDeleted')).toContain('「线索 × 恢复自己删除的记录」');
    expect(cell('objects.crm_lead.manageRecycleBin')).toContain('「线索 × 管理回收站」');
    expect(cell('objects.crm_lead.viewAllFields')).toContain('「线索 × 查看全部字段」');
    expect(cell('fields.crm_lead.amount.readable')).toContain('「线索.amount × 可读」');
    expect(say(f({ class: 'in_force_narrower_than_app', type: 'permission_extension', name: 'crm_sales_user', cell: 'objects.crm_lead.readScope', value: 'own', appValue: 'unit_and_below' })))
      .toContain('「线索 × 记录范围（看）」：应用的默认是「本部门及下级」。你的设置是「本人」');
    expect(say(f({ class: 'in_force_narrower_than_app', type: 'permission_extension', name: 'crm_sales_user', cell: 'tabPermissions.crm', value: 'hidden', appValue: 'default_on' })))
      .toContain('「应用「crm」的可见」：应用的默认是「显示，并在首次登录时打开」。你的设置是「隐藏」');
    // CONTROL: an operation and a value the vocabulary has no word for are said as stored.
    expect(cell('objects.crm_lead.allowTeleport')).toContain('「线索 × allowTeleport」');
    expect(say(f({ class: 'in_force_narrower_than_app', type: 'permission_extension', name: 'crm_sales_user', cell: 'objects.crm_lead.readScope', value: 'galaxy', appValue: 'org' })))
      .toContain('你的设置是「galaxy」');
  });
});

describe('[#41804] 「保持」 (ruling 7910347415): a row kept under the installed version leaves the page', () => {
  const apps = [{ package: CRM, customizationPackage: `${CRM}.custom`, version: '4.1.0' }];
  const kept = f({ class: 'in_force_wider_than_app', type: 'object_extension', name: 'crm_account', cell: 'sharingModel', basedOn: '4.1.0' });
  const earlier = f({ class: 'in_force_narrower_than_app', type: 'permission_extension', name: 'crm_sales_user', cell: 'objects.crm_lead.allowRead', basedOn: '4.0.0' });
  const unstamped = f({ class: 'equal_to_app', type: 'permission_extension', name: 'crm_sales_user', cell: 'objects.crm_account.allowExport' });

  it('reads `basedOn`; lists a finding whose row records none or another version; the banners count the same', () => {
    const read = readFindingsAnswer({ findings: [{ ...kept, requiresAcknowledgement: true }], apps });
    expect(read?.findings[0]?.basedOn).toBe('4.1.0');
    const answer = { apps, planOnlyVendorAddedSets: [], findings: [kept, earlier, unstamped] };
    expect(groupNotices(answer).flatMap((g) => g.findings)).toEqual([earlier, unstamped]);
    expect(findingsFor(answer, 'object_extension', 'crm_account')).toEqual([]);
    expect(findingsFor(answer, 'permission_extension', 'crm_sales_user')).toHaveLength(2);
    // The app's version unknown: nothing can be judged kept, everything is listed.
    const noVersion = { apps: [{ package: CRM, customizationPackage: `${CRM}.custom` }], planOnlyVendorAddedSets: [], findings: [kept] };
    expect(groupNotices(noVersion).flatMap((g) => g.findings)).toEqual([kept]);
  });

  it('a cell the app\'s upgrades left as it was is not listed, on the page or in a banner; the row\'s changed cell still is', () => {
    const own = f({ class: 'in_force_wider_than_app', type: 'position_extension', name: 'crm_sales_rep', cell: 'addSets.showcase_contributor', basedOn: '4.0.0' });
    const changed = f({ class: 'in_force_narrower_than_app', type: 'position_extension', name: 'crm_sales_rep', cell: 'removeSets.crm_sales_user', basedOn: '4.0.0' });
    const answer = readFindingsAnswer({ findings: [{ ...own, requiresAcknowledgement: true, unchanged: true }, changed], apps })!;
    expect(groupNotices(answer).flatMap((g) => g.findings)).toEqual([changed]);
    expect(findingsFor(answer, 'position_extension', 'crm_sales_rep')).toEqual([changed]);
    expect(keepsRow(answer, { type: 'position_extension', name: 'crm_sales_rep', package: CRM })).toBe(true);
    // Not marked (no install record): listed, as an app loaded from code is.
    expect(groupNotices({ ...answer, findings: [own] }).flatMap((g) => g.findings)).toEqual([own]);
  });

  it('one block per row in a group; 保持 offered only when every open notice of the row is about a value in force', () => {
    const lost = f({ class: 'orphan_tightening_lost', type: 'permission_extension', name: 'crm_old_set' });
    const wider = f({ class: 'in_force_wider_than_app', type: 'permission_extension', name: 'crm_sales_user', cell: 'objects.crm_lead.allowDelete' });
    const answer = { apps, planOnlyVendorAddedSets: [], findings: [wider, earlier, unstamped, lost] };
    const blocks = noticeRowsOf(groupNotices(answer)[1]!.findings);
    expect(blocks.map((b) => [b.row.name, b.findings.length])).toEqual([['crm_sales_user', 2]]);
    // The row stands in two groups: keeping counts all of its notices.
    expect(rowNotices(answer, blocks[0]!.row)).toHaveLength(3);
    expect(keepsRow(answer, blocks[0]!.row)).toBe(true);
    expect(keepsRow(answer, { type: 'permission_extension', name: 'crm_old_set', package: CRM })).toBe(false);
    const broken = { ...answer, findings: [...answer.findings, f({ class: 'unreadable', type: 'permission_extension', name: 'crm_sales_user' })] };
    expect(keepsRow(broken, blocks[0]!.row)).toBe(false);
    expect(keepsRow({ ...answer, apps: [{ package: CRM, customizationPackage: `${CRM}.custom` }] }, blocks[0]!.row)).toBe(false);
  });
});

describe('[#44321] what a save on the installed version settles: values in force, nothing else', () => {
  const V = '4.1.0';
  const apps = [{ package: CRM, customizationPackage: `${CRM}.custom`, version: V }];
  const answerOf = (findings: UpgradeFinding[]) => ({ apps, planOnlyVendorAddedSets: [], findings });
  const at = (cls: string, over: Partial<UpgradeFinding> = {}): UpgradeFinding =>
    f({ class: cls, type: 'permission_extension', name: 'crm_sales_user', cell: 'fields.crm_account.phone.editable', ...over });

  it.each([
    ['orphan_tightening_lost', true],
    ['in_force_wider_than_app', false],
    ['unreadable', true],
    ['in_force_narrower_than_app', false],
    ['equal_to_app', false],
    ['orphan_harmless', true],
    ['vendor_added_set', false],
    ['made_up', true],
  ])('%s: listed on a row stamped with the installed version: %s', (cls, onInstalled) => {
    const listed = (x: UpgradeFinding) => isOpenNotice(x, answerOf([x]));
    expect(listed(at(cls, { basedOn: V }))).toBe(onInstalled);
    expect(listed(at(cls, { basedOn: '4.0.0' }))).toBe(true);
    expect(listed(at(cls))).toBe(true);
    // The installed version not known: nothing is settled.
    const x = at(cls, { basedOn: V });
    expect(isOpenNotice(x, { ...answerOf([x]), apps: [{ package: CRM, customizationPackage: `${CRM}.custom` }] })).toBe(true);
    expect(isOpenNotice(x, { ...answerOf([x]), apps: [] })).toBe(true);
    // Left as it was by the app's upgrades: off the page, whatever the row says.
    for (const basedOn of [V, '4.0.0', undefined]) expect(listed(at(cls, { unchanged: true, ...(basedOn ? { basedOn } : {}) }))).toBe(false);
  });

  it('is the server\'s rule (`isOwedAccessAdjustment`), over every class the server has', () => {
    expect(UPGRADE_NOTICE_CLASSES).toEqual(ACCESS_ADJUSTMENT_CLASSES);
    for (const cls of [...ACCESS_ADJUSTMENT_CLASSES, 'made_up']) {
      for (const basedOn of [V, '4.0.0', undefined]) {
        for (const unchanged of [true, undefined]) {
          for (const version of [V, undefined]) {
            const x = at(cls, { ...(basedOn ? { basedOn } : {}), ...(unchanged ? { unchanged } : {}) });
            const answer = { ...answerOf([x]), apps: [{ package: CRM, customizationPackage: `${CRM}.custom`, ...(version ? { version } : {}) }] };
            expect([cls, basedOn, unchanged, version, isOpenNotice(x, answer)])
              .toEqual([cls, basedOn, unchanged, version, isOwedAccessAdjustment(x as AccessAdjustmentStanding, version)]);
          }
        }
      }
    }
  });

  it('a set closed before the last upgrade still needs attention, whatever version its row is stamped with', () => {
    for (const basedOn of [V, '4.0.0', undefined]) {
      const closed = at('unreadable', { cell: undefined, ...(basedOn ? { basedOn } : {}) });
      expect(groupNotices(answerOf([closed]))).toEqual([{ kind: 'attention', findings: [closed] }]);
    }
  });

  it('a renamed field\'s lost tightening stays on the page and in the banner after another cell is saved, without 保持; cleaned, it is gone', () => {
    const lost = at('orphan_tightening_lost', { basedOn: V, renamedTo: 'crm_account.mobile' });
    const other = at('in_force_narrower_than_app', { basedOn: V, cell: 'objects.crm_lead.allowCreate' });
    const saved = answerOf([lost, other]);
    expect(groupNotices(saved)).toEqual([{ kind: 'attention', findings: [lost] }]);
    expect(findingsFor(saved, 'permission_extension', 'crm_sales_user')).toEqual([lost]);
    expect(noticeRowsOf(openNotices(saved)).map((b) => b.findings)).toEqual([[lost]]);
    expect(keepsRow(saved, { type: 'permission_extension', name: 'crm_sales_user', package: CRM })).toBe(false);
    const cleaned = answerOf([other]);
    expect(groupNotices(cleaned)).toEqual([]);
    expect(findingsFor(cleaned, 'permission_extension', 'crm_sales_user')).toEqual([]);
  });

  it('a renamed position\'s page still says its tightening was lost when the old row was saved on the installed version', () => {
    const lost = f({ class: 'orphan_tightening_lost', type: 'position_extension', name: 'crm_sales_rep', renamedTo: 'crm_account_rep', basedOn: V });
    expect(lostToRename(answerOf([lost]), 'crm_account_rep')).toEqual([lost]);
  });

  it('a class the page does not know is listed last in its group, and the row offers no 保持', () => {
    const made = at('made_up', { basedOn: '4.0.0', cell: 'objects.crm_lead.allowRead' });
    const equal = at('equal_to_app', { basedOn: '4.0.0' });
    const answer = answerOf([made, equal]);
    expect(groupNotices(answer).flatMap((g) => g.findings)).toEqual([equal, made]);
    expect(keepsRow(answer, { type: 'permission_extension', name: 'crm_sales_user', package: CRM })).toBe(false);
    expect(keepsRow(answerOf([equal]), { type: 'permission_extension', name: 'crm_sales_user', package: CRM })).toBe(true);
  });
});
