// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A finding's user-facing sentence in the request's language (ruling record
 * 6819749037): the locale ladder `finding-user-text.ts` applies, and the
 * security-posture rule's own catalog (`validate-security-posture.user-text.ts`)
 * rendered from the rule's REAL findings in every platform locale.
 */

import { describe, it, expect } from 'vitest';
import { RuntimeAuthoringIssueSchema } from '@objectstack/spec/api';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { PLATFORM_LOCALE_TAGS } from '@objectstack/spec/system';
import {
  FINDING_USER_TEXT_CATALOG,
  findingUserMessage,
  mergeUserTextCatalogs,
  renderUserText,
  userTextLocaleOf,
  type UserTextCatalog,
  type UserTextEntry,
} from './finding-user-text.js';
import { SECURITY_POSTURE_USER_TEXT } from './validate-security-posture.user-text.js';
import {
  SECURITY_BOOK_AUDIENCE_UNKNOWN_SET,
  SECURITY_CBP_MASTER_REFERENCE_HIDDEN,
  SECURITY_CBP_OWNER_POLICY_WITHOUT_OPT_IN,
  SECURITY_COMPANY_SCOPE_NO_COMPANY,
  SECURITY_CROSS_SET_FIELD_REOPEN,
  SECURITY_MASTER_DETAIL_UNGRANTED,
  SECURITY_PRIVATE_NO_READSCOPE,
  SECURITY_UPDATE_POLICY_NO_CHECK,
  validateSecurityPosture,
  type SecurityFinding,
} from './validate-security-posture.js';
import { runRuntimeAuthoringRules } from './runtime-gate.js';
import {
  APPROVAL_APPROVER_NOT_MEMBERSHIP_TIER,
  APPROVAL_APPROVER_TYPE_DEPRECATED,
  APPROVAL_APPROVER_TYPE_UNKNOWN,
  APPROVAL_APPROVER_TYPE_UNSUPPORTED,
  APPROVAL_APPROVERS_MAY_RESOLVE_EMPTY,
  APPROVAL_ESCALATION_REASSIGN_NO_TARGET,
  APPROVAL_EXCLUDE_FIELD_NOT_A_USER,
  APPROVAL_EXPRESSION_INVALID,
  APPROVAL_EXPRESSION_NO_EMPTY_POLICY,
  validateApprovalApprovers,
} from './validate-approval-approvers.js';
import { APPROVAL_APPROVERS_USER_TEXT } from './validate-approval-approvers.user-text.js';
import {
  FLOW_DRAFT_STATUS_AMBIGUOUS,
  FLOW_INPUT_OBJECT_LESS,
  FLOW_INPUT_RECORD_READ_AS_LIST,
  FLOW_INPUT_UNKNOWN_OBJECT,
  FLOW_TRIGGER_UNKNOWN_OBJECT,
  validateFlowTriggerReadiness,
} from './validate-flow-trigger-readiness.js';
import { FLOW_TRIGGER_READINESS_USER_TEXT } from './validate-flow-trigger-readiness.user-text.js';
import {
  FLOW_TEMPLATE_FIELD_UNPROVISIONED,
  FLOW_TEMPLATE_LOOKUP_TRAVERSAL,
  FLOW_TEMPLATE_UNKNOWN_FIELD,
  validateFlowTemplatePaths,
} from './validate-flow-template-paths.js';
import { FLOW_TEMPLATE_PATHS_USER_TEXT } from './validate-flow-template-paths.user-text.js';
import { FLOW_NODE_WRITE_UNPROVISIONED_ANCHOR, validateFlowNodeWrites } from './validate-flow-node-writes.js';
import { FLOW_NODE_WRITES_USER_TEXT } from './validate-flow-node-writes.user-text.js';
import { FLOW_READ_SORT_FIELD_UNPROVISIONED, validateFlowReadSorts } from './validate-flow-read-sorts.js';
import { FLOW_READ_SORTS_USER_TEXT } from './validate-flow-read-sorts.user-text.js';
import { FLOW_CALLED_INPUT_NOT_FOLLOWED, FLOW_CALLED_INPUT_OBJECT_MISSING, validateFlowCalledInputs } from './validate-flow-called-inputs.js';
import { FLOW_CALLED_INPUTS_USER_TEXT } from './validate-flow-called-inputs.user-text.js';
import { FLOW_UPDATE_READONLY_WHEN_FIELD, validateReadonlyFlowWrites } from './validate-readonly-flow-writes.js';
import { FLOW_DECIDER_WRITE_UNGRANTED, validateDeciderWriteUngranted } from './validate-decider-write-ungranted.js';
import { DECIDER_WRITE_UNGRANTED_USER_TEXT } from './validate-decider-write-ungranted.user-text.js';
import { FLOW_APPROVAL_OUTCOME_UNTOLD, validateApprovalOutcomeNotice } from './validate-approval-outcome-notice.js';
import { APPROVAL_OUTCOME_NOTICE_USER_TEXT } from './validate-approval-outcome-notice.user-text.js';
import { READONLY_FLOW_WRITES_USER_TEXT } from './validate-readonly-flow-writes.user-text.js';
import { FLOW_CREDENTIAL_LITERAL, lintFlowCredentialLiterals } from './lint-flow-credential-literals.js';
import { FLOW_CREDENTIAL_LITERALS_USER_TEXT } from './lint-flow-credential-literals.user-text.js';
import { FLOW_DECISION_UNCONDITIONAL_BRANCH, lintFlowPatterns } from './lint-flow-patterns.js';
import { FLOW_PATTERNS_USER_TEXT } from './lint-flow-patterns.user-text.js';

describe('finding user text · the locale ladder (request locale, then workspace default, then en)', () => {
  /** A synthetic entry with two sentences: English and Simplified Chinese. */
  const entry: UserTextEntry = {
    en: (p) => `object "${p.object}"`,
    'zh-Hans': (p) => `对象“${p.object}”`,
  };

  it('answers the request locale when the entry has a sentence for it, read through the table aliases', () => {
    expect(userTextLocaleOf(entry, ['zh-Hans'])).toBe('zh-Hans');
    expect(userTextLocaleOf(entry, ['zh-CN'])).toBe('zh-Hans');
    expect(userTextLocaleOf(entry, ['zh-cn'])).toBe('zh-Hans');
    expect(renderUserText(entry, { object: 'crm_deal' }, ['zh-CN'])).toBe('对象“crm_deal”');
  });

  it('falls to the workspace default when the request names no locale, one off the table, or one the entry lacks', () => {
    expect(userTextLocaleOf(entry, [undefined, 'zh-Hans'])).toBe('zh-Hans');
    expect(userTextLocaleOf(entry, ['vi-VN', 'zh-Hans'])).toBe('zh-Hans');
    expect(userTextLocaleOf(entry, ['ja', 'zh-CN'])).toBe('zh-Hans');
    // `pt-PT` names `pt-BR` (through `pt`), which this entry has no sentence for.
    expect(userTextLocaleOf(entry, ['pt-PT', 'zh-CN'])).toBe('zh-Hans');
  });

  it('reads a region or script code as its table language, one subtag shorter at a time, ahead of the default', () => {
    /** An entry with sentences in more languages, as a producer's catalog has. */
    const wide: UserTextEntry = {
      en: () => 'en',
      'zh-Hans': () => 'zh-Hans',
      'zh-Hant': () => 'zh-Hant',
      fr: () => 'fr',
      es: () => 'es',
      'pt-BR': () => 'pt-BR',
    };
    // A browser's region code reaches its own language, never the workspace default.
    expect(userTextLocaleOf(wide, ['fr-FR', 'zh-CN'])).toBe('fr');
    expect(userTextLocaleOf(wide, ['en-GB', 'zh-CN'])).toBe('en');
    expect(userTextLocaleOf(wide, ['es-MX', 'zh-CN'])).toBe('es');
    expect(userTextLocaleOf(wide, ['pt-PT', 'zh-CN'])).toBe('pt-BR');
    expect(userTextLocaleOf(wide, ['EN-gb', 'zh-CN'])).toBe('en');
    expect(userTextLocaleOf(wide, ['zh-Hant-US', 'zh-CN'])).toBe('zh-Hant');
    // The workspace default is read the same way.
    expect(userTextLocaleOf(wide, [undefined, 'fr-FR'])).toBe('fr');
    expect(userTextLocaleOf(wide, ['vi-VN', 'fr-CA'])).toBe('fr');
    // The first prefix the table names decides: a Traditional code whose
    // language the entry lacks takes the next rung, never `zh` → Simplified.
    expect(userTextLocaleOf(entry, ['zh-Hant-TW'])).toBe('en');
    expect(userTextLocaleOf(entry, ['zh-TW'])).toBe('en');
    expect(userTextLocaleOf(entry, ['zh-Hant-US', 'zh-CN'])).toBe('zh-Hans');
  });

  it('ends at en: an unknown locale, and a platform locale a rule has no sentence for, both render English', () => {
    expect(PLATFORM_LOCALE_TAGS).toContain('en');
    expect(userTextLocaleOf(entry, ['tlh'])).toBe('en');
    expect(userTextLocaleOf(entry, ['ja'])).toBe('en');
    expect(userTextLocaleOf(entry, ['ja', 'ko'])).toBe('en');
    expect(userTextLocaleOf(entry, [])).toBe('en');
    expect(renderUserText(entry, { object: 'crm_deal' }, ['ja'])).toBe('object "crm_deal"');
  });

  it('refuses two catalogs that claim the same rule id', () => {
    expect(() => mergeUserTextCatalogs({ r: entry }, { r: entry })).toThrow(/rule "r" has sentences in two catalogs/);
    expect(Object.keys(mergeUserTextCatalogs({ a: entry }, { b: entry }))).toEqual(['a', 'b']);
  });

  it('a finding without userTextParams, or whose rule has no catalog entry, has no user sentence', () => {
    expect(findingUserMessage({ rule: SECURITY_PRIVATE_NO_READSCOPE }, ['en'])).toBeUndefined();
    expect(findingUserMessage({ rule: 'flow-multi-write-unfiltered', userTextParams: {} }, ['en'])).toBeUndefined();
  });
});

// ── The security-posture rule's catalog, from the rule's real findings ──────

const ADVISORY_RULES = [
  SECURITY_PRIVATE_NO_READSCOPE,
  SECURITY_MASTER_DETAIL_UNGRANTED,
  SECURITY_BOOK_AUDIENCE_UNKNOWN_SET,
  SECURITY_CBP_MASTER_REFERENCE_HIDDEN,
  SECURITY_UPDATE_POLICY_NO_CHECK,
  SECURITY_CBP_OWNER_POLICY_WITHOUT_OPT_IN,
  SECURITY_COMPANY_SCOPE_NO_COMPANY,
  SECURITY_CROSS_SET_FIELD_REOPEN,
];

const TEXT = { name: { name: 'name', type: 'text', label: 'Name' } };
const OMD_MASTER = { name: 'omd_contract', label: 'Contract', sharingModel: 'private', fields: TEXT };
const OMD_DETAIL_FIELDS = {
  ...TEXT,
  contract: { name: 'contract', type: 'master_detail', label: 'Contract', reference: 'omd_contract', required: true },
};
const omdDetail = (extra: Record<string, unknown> = {}) => ({
  name: 'omd_obligation', label: 'Obligation', sharingModel: 'controlled_by_parent', fields: OMD_DETAIL_FIELDS, ...extra,
});
/** A field one set hides, and a second set whose `viewAllFields` re-opens it. */
const reopenStack = (hidingRow: Record<string, unknown>, otherDeal: Record<string, unknown>) => ({
  objects: [{ name: 'deal', label: 'Deal', sharingModel: 'private', fields: { margin: { type: 'number', label: 'Margin' } } }],
  permissions: [
    PermissionSetSchema.parse({ name: 'consultant', objects: { deal: { allowRead: true } }, fields: { 'deal.margin': hidingRow } }),
    PermissionSetSchema.parse({ name: 'deal_lead', objects: { deal: otherDeal } }),
  ],
});
const reopenParams = () => ({
  permissionSet: 'consultant', otherSet: 'deal_lead', field: 'Deal.Margin', object: 'Deal',
});

const omdStack = (detail: Record<string, unknown>, using: string) => ({
  objects: [OMD_MASTER, detail],
  permissions: [{
    name: 'omd_requester', label: 'Requester', objects: {},
    rowLevelSecurity: [{ name: 'omd_obligation_updates', object: 'omd_obligation', operation: 'update', using }],
  }],
});

/**
 * One stack per advisory push site, with the params each finding must carry
 * (the names its sentence interpolates). Every push site of the eight rule ids
 * is reached: the two owner-policy functions, and the second one in both of
 * its remedy states.
 */
const CASES: ReadonlyArray<{ label: string; rule: string; stack: Record<string, unknown>; params: Record<string, string> }> = [
  {
    label: 'private object read without a read scope',
    rule: SECURITY_PRIVATE_NO_READSCOPE,
    stack: {
      objects: [{ name: 'expense', sharingModel: 'private' }],
      permissions: [{ name: 'finance_user', objects: { expense: { allowRead: true } } }],
    },
    params: { permissionSet: 'finance_user', object: 'expense' },
  },
  {
    label: 'the record scope company on an object without an owner',
    rule: SECURITY_COMPANY_SCOPE_NO_COMPANY,
    stack: {
      objects: [{ name: 'rate', label: 'Rate', sharingModel: 'public_read', ownership: 'org' }],
      permissions: [{ name: 'finance_user', objects: { rate: { allowRead: true, readScope: 'company' } } }],
    },
    params: { permissionSet: 'finance_user', object: 'Rate' },
  },
  {
    label: 'detail object no set grants',
    rule: SECURITY_MASTER_DETAIL_UNGRANTED,
    stack: {
      objects: [
        { name: 'work_order', label: 'Work Order', sharingModel: 'private', fields: TEXT },
        {
          name: 'work_order_item', label: 'Work Order Item', sharingModel: 'controlled_by_parent',
          fields: { order: { name: 'order', type: 'master_detail', reference: 'work_order', required: true } },
        },
      ],
      permissions: [{ name: 'field_tech', objects: { work_order: { allowRead: true, readScope: 'org' } } }],
    },
    params: { object: 'Work Order Item', master: 'Work Order' },
  },
  {
    label: 'book gated on an undeclared set',
    rule: SECURITY_BOOK_AUDIENCE_UNKNOWN_SET,
    stack: {
      permissions: [{ name: 'crm_admin' }],
      books: [{ name: 'crm_admin_guide', audience: { permissionSet: 'crm_admn' }, groups: [] }],
    },
    params: { book: 'crm_admin_guide', permissionSet: 'crm_admn' },
  },
  {
    label: 'hidden master reference',
    rule: SECURITY_CBP_MASTER_REFERENCE_HIDDEN,
    stack: {
      objects: [
        { name: 'invoice', label: 'X', sharingModel: 'private', fields: TEXT },
        {
          name: 'line_item', label: 'X', sharingModel: 'controlled_by_parent',
          fields: { invoice: { type: 'master_detail', label: 'Invoice', reference: 'invoice', required: true } },
        },
      ],
      permissions: [PermissionSetSchema.parse({
        name: 'clerk',
        objects: { line_item: { allowRead: true, allowEdit: true }, invoice: { allowRead: true, allowEdit: true } },
        fields: { 'line_item.invoice': { readable: false, editable: true } },
      })],
    },
    params: { permissionSet: 'clerk', field: 'X.Invoice' },
  },
  {
    label: 'update policy with no check',
    rule: SECURITY_UPDATE_POLICY_NO_CHECK,
    stack: {
      permissions: [PermissionSetSchema.parse({
        name: 'sales_rep',
        objects: { deal: { allowRead: true, allowCreate: true, allowEdit: true } },
        rowLevelSecurity: [{ name: 'own_deals', object: 'deal', operation: 'update', using: 'owner_id == current_user.id' }],
      })],
    },
    params: { permissionSet: 'sales_rep', policy: 'own_deals' },
  },
  {
    label: 'owner_id policy on a detail that has not opted in',
    rule: SECURITY_CBP_OWNER_POLICY_WITHOUT_OPT_IN,
    stack: omdStack(omdDetail(), 'owner_id == current_user.id'),
    params: { permissionSet: 'Requester', policy: 'omd_obligation_updates', object: 'Obligation', remedy: 'allow-owner-edit' },
  },
  {
    label: 'policy keyed on another user field',
    rule: SECURITY_CBP_OWNER_POLICY_WITHOUT_OPT_IN,
    stack: omdStack(
      omdDetail({ fields: { ...OMD_DETAIL_FIELDS, owner: { name: 'owner', type: 'user', reference: 'sys_user', label: 'Owner' } } }),
      'owner == current_user.id',
    ),
    params: { permissionSet: 'Requester', policy: 'omd_obligation_updates', object: 'Obligation', remedy: 'key-owner-id' },
  },
  {
    label: 'owner_id policy on a detail with no owner column',
    rule: SECURITY_CBP_OWNER_POLICY_WITHOUT_OPT_IN,
    stack: omdStack(omdDetail({ ownership: 'org' }), 'owner_id == current_user.id'),
    params: { permissionSet: 'Requester', policy: 'omd_obligation_updates', object: 'Obligation', remedy: 'add-owner-id' },
  },
  {
    label: 'a hidden field another set\'s View All Fields re-opens',
    rule: SECURITY_CROSS_SET_FIELD_REOPEN,
    stack: reopenStack({ readable: false }, { allowRead: true, viewAllFields: true }),
    params: reopenParams(),
  },
];

/** The one finding of `rule` the case's stack produces. */
const findingOf = (c: (typeof CASES)[number]): SecurityFinding => {
  const found = validateSecurityPosture(c.stack).filter((f) => f.rule === c.rule);
  expect(found, `${c.label}: exactly one ${c.rule} finding`).toHaveLength(1);
  return found[0]!;
};

/** The params that are NAMES the sentence must show (not the variant selectors). */
const namesOf = (params: Record<string, string>): string[] =>
  Object.entries(params)
    .filter(([key, value]) => !['remedy'].includes(key) && value !== '')
    .map(([, value]) => value);

describe('security-posture user text · the catalog', () => {
  it('holds a sentence for exactly the rule\'s eight advisory ids, in every platform locale and no other', () => {
    expect(Object.keys(SECURITY_POSTURE_USER_TEXT).sort()).toEqual([...ADVISORY_RULES].sort());
    for (const [rule, entry] of Object.entries(SECURITY_POSTURE_USER_TEXT)) {
      expect(Object.keys(entry).sort(), rule).toEqual([...PLATFORM_LOCALE_TAGS].sort());
    }
  });

  it('is merged into the one finding catalog the door renders from', () => {
    for (const rule of ADVISORY_RULES) {
      expect(FINDING_USER_TEXT_CATALOG[rule], rule).toBe(SECURITY_POSTURE_USER_TEXT[rule]);
    }
  });

  it('keeps every rule id stable: the catalog is keyed by the ids the findings already carry', () => {
    expect(ADVISORY_RULES).toEqual([
      'security-private-no-readscope',
      'security-master-detail-ungranted',
      'security-book-audience-unknown-set',
      'security-controlled-by-parent-master-reference-hidden',
      'security-update-policy-no-check',
      'security-controlled-by-parent-owner-policy-without-opt-in',
      'security-company-scope-no-company',
      'security-cross-set-field-reopen',
    ]);
  });
});

describe('security-posture user text · rendered from the rule\'s real findings', () => {
  it.each(CASES.map((c) => [c.label, c] as const))('%s: carries its params and renders in every platform locale', (_label, c) => {
    const finding = findingOf(c);
    expect(finding.severity).not.toBe('error');
    expect(finding.userTextParams).toEqual(c.params);

    const english = findingUserMessage(finding, ['en'])!;
    for (const tag of PLATFORM_LOCALE_TAGS) {
      const text = findingUserMessage(finding, [tag]);
      expect(text, `${c.rule} · ${tag}`).toBeTruthy();
      expect(text, `${c.rule} · ${tag}`).not.toMatch(/undefined|\$\{/);
      for (const name of namesOf(c.params)) expect(text, `${c.rule} · ${tag} names ${name}`).toContain(name);
      // A real translation, not the English floor standing in for it.
      if (tag !== 'en') expect(text, `${c.rule} · ${tag}`).not.toBe(english);
    }
  });

  it('renders the private-object sentence in zh-Hans and en with the set and object names interpolated', () => {
    const finding = findingOf(CASES[0]!);
    const zh = findingUserMessage(finding, ['zh-CN'])!;
    const en = findingUserMessage(finding, ['en-US'])!;
    expect(zh).toContain('权限集“finance_user”');
    expect(zh).toContain('“expense”');
    expect(en).toContain('permission set "finance_user"');
    expect(en).toContain('"expense"');
    expect(finding.rule).toBe('security-private-no-readscope');
  });

  it('an unknown request locale falls back to the workspace default, then to en', () => {
    const finding = findingOf(CASES[0]!);
    expect(findingUserMessage(finding, ['tlh'])).toBe(findingUserMessage(finding, ['en']));
    expect(findingUserMessage(finding, ['tlh', 'ja-JP'])).toBe(findingUserMessage(finding, ['ja']));
    expect(findingUserMessage(finding, [undefined, undefined])).toBe(findingUserMessage(finding, ['en']));
  });

  it('a request in a region code of a catalog language answers in that language, not the workspace default', () => {
    const finding = findingOf(CASES[0]!);
    expect(findingUserMessage(finding, ['fr-FR', 'zh-CN'])).toBe(findingUserMessage(finding, ['fr']));
    expect(findingUserMessage(finding, ['en-GB', 'zh-CN'])).toBe(findingUserMessage(finding, ['en']));
    expect(findingUserMessage(finding, ['de-AT', 'zh-CN'])).toBe(findingUserMessage(finding, ['de']));
    expect(findingUserMessage(finding, ['ko-KR', 'zh-CN'])).toBe(findingUserMessage(finding, ['ko']));
    expect(findingUserMessage(finding, ['zh-Hant-HK', 'en'])).toBe(findingUserMessage(finding, ['zh-Hant']));
  });

  it('the owner-policy sentence prescribes the opt-in only where it admits, as the rule\'s hint does', () => {
    const [optIn, keyOwner, addOwner] = CASES.filter((c) => c.rule === SECURITY_CBP_OWNER_POLICY_WITHOUT_OPT_IN)
      .map((c) => findingUserMessage(findingOf(c), ['en'])!);
    expect(optIn).toContain('Allow record owners to edit "Obligation" in its sharing settings');
    for (const text of [keyOwner!, addOwner!]) expect(text).not.toContain('sharing settings');
    expect(keyOwner).toContain('Key the policy on the record owner (owner_id)');
    expect(addOwner).toContain('Give "Obligation" a record owner (owner_id)');
  });

  it('[v19 #36055] names only View All Fields as the re-opening bit, by its console label, in every locale', () => {
    const [finding] = CASES.filter((c) => c.rule === SECURITY_CROSS_SET_FIELD_REOPEN).map(findingOf);
    for (const tag of PLATFORM_LOCALE_TAGS) expect(findingUserMessage(finding!, [tag]), tag).toBeTruthy();
    const text = findingUserMessage(finding!, ['en'])!;
    expect(text).toContain('View All Fields');
    expect(text).not.toContain('View All Records');
    expect(text).not.toContain('Modify All Records');
    expect(text).not.toMatch(/viewAll|modifyAll/);
  });
});

// The admin reads each thing by the label they typed in Studio; the API name
// (generated pinyin, for a Chinese label) is the fallback, and it stays in the
// developer channel: `where`, `message`, `hint` (ruling of record on analysis
// 7397883558, option B).
describe('security-posture user text · names by stored label, falling back to the API name', () => {
  const labelled = {
    objects: [
      { name: 'shebei_bao_xiu_bao_xiu_dan', label: '报修单', sharingModel: 'private', fields: TEXT },
    ],
    permissions: [{
      name: 'fuwu_gongcheng_shi', label: '服务工程师',
      objects: { shebei_bao_xiu_bao_xiu_dan: { allowRead: true } },
      rowLevelSecurity: [{
        name: 'own_tickets', label: '自己的报修单', object: 'shebei_bao_xiu_bao_xiu_dan', operation: 'update',
        using: 'owner_id == current_user.id',
      }],
    }],
    books: [{ name: 'service_guide', label: '服务手册', audience: { permissionSet: 'fuwu_admin' }, groups: [] }],
  };
  const one = (stack: Record<string, unknown>, rule: string): SecurityFinding => {
    const found = validateSecurityPosture(stack).filter((f) => f.rule === rule);
    expect(found, rule).toHaveLength(1);
    return found[0]!;
  };

  it('the save warning of the card names the permission set and the object by their labels; message keeps the API names', () => {
    const finding = one(labelled, SECURITY_PRIVATE_NO_READSCOPE);
    expect(finding.userTextParams).toEqual({ permissionSet: '服务工程师', object: '报修单' });
    const zh = findingUserMessage(finding, ['zh-CN'])!;
    expect(zh).toContain('权限集“服务工程师”');
    expect(zh).toContain('“报修单”');
    expect(zh).not.toMatch(/fuwu_gongcheng_shi|shebei_bao_xiu_bao_xiu_dan/);
    expect(finding.where).toBe('permission set "fuwu_gongcheng_shi"');
    expect(finding.message).toContain('"shebei_bao_xiu_bao_xiu_dan"');
  });

  it('a policy and a book are named by their labels; a set the stack does not declare keeps its API name', () => {
    expect(one(labelled, SECURITY_UPDATE_POLICY_NO_CHECK).userTextParams).toEqual({
      permissionSet: '服务工程师', policy: '自己的报修单',
    });
    expect(one(labelled, SECURITY_BOOK_AUDIENCE_UNKNOWN_SET).userTextParams).toEqual({
      book: '服务手册', permissionSet: 'fuwu_admin',
    });
  });

  it('no label, a blank label or a label that is not a plain string shows the API name', () => {
    for (const label of [undefined, '', '   ', { key: 'tickets.label' }]) {
      const stack = {
        objects: [{ name: 'shebei_bao_xiu_bao_xiu_dan', label, sharingModel: 'private' }],
        permissions: [{ name: 'fuwu_gongcheng_shi', label, objects: { shebei_bao_xiu_bao_xiu_dan: { allowRead: true } } }],
      };
      expect(one(stack, SECURITY_PRIVATE_NO_READSCOPE).userTextParams, String(label)).toEqual({
        permissionSet: 'fuwu_gongcheng_shi', object: 'shebei_bao_xiu_bao_xiu_dan',
      });
    }
  });

  it('a qualified field reads OBJECT.FIELD by labels, each half falling back on its own', () => {
    const labelled = reopenStack({ readable: false }, { allowRead: true, viewAllFields: true });
    const stack = { ...labelled, objects: [{ ...labelled.objects[0]!, fields: { margin: { type: 'number' } } }] };
    expect(one(stack, SECURITY_CROSS_SET_FIELD_REOPEN).userTextParams).toMatchObject({ field: 'Deal.margin', object: 'Deal' });
  });
});

describe('security-posture user text · from the runtime gate to the wire field', () => {
  it('a permission-set write\'s advisory carries its params out of the gate and renders a valid userMessage', () => {
    const set = { name: 'finance_user', objects: { expense: { allowRead: true } } };
    const result = runRuntimeAuthoringRules({
      type: 'permission',
      item: set,
      context: { objects: [{ name: 'expense', sharingModel: 'private' }] },
    });
    const advisory = result.advisories.find((f) => f.rule === SECURITY_PRIVATE_NO_READSCOPE);
    expect(advisory, 'the gate returns the private-object advisory for this write').toBeDefined();
    expect(advisory!.userTextParams).toEqual({ permissionSet: 'finance_user', object: 'expense' });

    // The element the save door's `advisories[]` carries, with the sentence
    // the door renders for a zh-CN request beside the unchanged rule id.
    const userMessage = findingUserMessage(advisory!, ['zh-CN', 'en']);
    const issue = RuntimeAuthoringIssueSchema.parse({
      rule: advisory!.rule,
      path: advisory!.path,
      where: advisory!.where,
      message: advisory!.message,
      hint: advisory!.hint,
      severity: advisory!.severity,
      userMessage,
    });
    expect(issue.rule).toBe('security-private-no-readscope');
    expect(issue.userMessage).toContain('权限集“finance_user”');
    expect(issue.message).toBe(advisory!.message);
  });
});

// ── The automation writes: approval, flow trigger and flow node advisories ──
//
// Six rule files' catalogs, pinned the way the security-posture catalog is
// above: exact coverage, every push site rendered from the rule's REAL
// findings in every platform locale, and each finding's flow written through
// the runtime gate so the advisory the save door returns carries its params.
// The ids pinned are the ones that reach the save door; the other advisory ids
// of the automation family's write-body rules are judged on no runtime write.

/** A finding as every rule here returns it. */
type AutomationFinding = { rule: string; severity: string; userTextParams?: Readonly<Record<string, string>> };

/** One advisory push site: a stack whose rule run draws exactly one finding of `rule`, with these params. */
interface AdvisoryCase {
  label: string;
  rule: string;
  stack: Record<string, unknown>;
  params: Record<string, string>;
}

/** Params that pick a sentence's arm rather than name something the sentence must show. */
const ARM_PARAMS: ReadonlySet<string> = new Set(['slate', 'locked', 'trigger', 'root', 'position', 'shape', 'actor', 'verb', 'remedy']);

/** A list param carries one name per line; each name must show. */
const shownNamesOf = (params: Record<string, string>): string[] =>
  Object.entries(params)
    .filter(([key, value]) => !ARM_PARAMS.has(key) && value !== '')
    .flatMap(([, value]) => value.split('\n'));

/** The catalog holds exactly `ids`, each in exactly the platform locales, and is the one the door renders from. */
function pinCatalog(name: string, catalog: UserTextCatalog, ids: readonly string[]): void {
  describe(`${name} user text · the catalog`, () => {
    it('holds a sentence for exactly the rule\'s door-reaching advisory ids, in every platform locale and no other', () => {
      expect(Object.keys(catalog).sort()).toEqual([...ids].sort());
      for (const [rule, entry] of Object.entries(catalog)) {
        expect(Object.keys(entry).sort(), rule).toEqual([...PLATFORM_LOCALE_TAGS].sort());
      }
    });

    it('is merged into the one finding catalog the door renders from', () => {
      for (const rule of ids) expect(FINDING_USER_TEXT_CATALOG[rule], rule).toBe(catalog[rule]);
    });
  });
}

/**
 * Every case renders in every platform locale from the rule's real finding,
 * and its flow, written through the runtime gate, returns that advisory with
 * the same params and a `userMessage` the wire schema accepts.
 */
function pinCases(
  name: string,
  run: (stack: Record<string, unknown>) => readonly AutomationFinding[],
  cases: readonly AdvisoryCase[],
): void {
  const findingOf = (c: AdvisoryCase): AutomationFinding => {
    const found = run(c.stack).filter((f) => f.rule === c.rule);
    expect(found, `${c.label}: exactly one ${c.rule} finding`).toHaveLength(1);
    return found[0]!;
  };

  describe(`${name} user text · rendered from the rule's real findings`, () => {
    it.each(cases.map((c) => [c.label, c] as const))('%s: carries its params and renders in every platform locale', (_label, c) => {
      const finding = findingOf(c);
      expect(finding.severity).not.toBe('error');
      expect(finding.userTextParams).toEqual(c.params);

      const english = findingUserMessage(finding, ['en'])!;
      for (const tag of PLATFORM_LOCALE_TAGS) {
        const text = findingUserMessage(finding, [tag]);
        expect(text, `${c.rule} · ${tag}`).toBeTruthy();
        expect(text, `${c.rule} · ${tag}`).not.toMatch(/undefined|\$\{/);
        for (const shown of shownNamesOf(c.params)) expect(text, `${c.rule} · ${tag} names ${shown}`).toContain(shown);
        // A real translation, not the English floor standing in for it.
        if (tag !== 'en') expect(text, `${c.rule} · ${tag}`).not.toBe(english);
      }
    });

    it('renders each rule\'s arms apart in every platform locale', () => {
      const byRule = new Map<string, AdvisoryCase[]>();
      for (const c of cases) byRule.set(c.rule, [...(byRule.get(c.rule) ?? []), c]);
      for (const [rule, armCases] of byRule) {
        if (armCases.length < 2) continue;
        for (const tag of PLATFORM_LOCALE_TAGS) {
          const texts = armCases.map((c) => findingUserMessage(findingOf(c), [tag])!);
          expect(new Set(texts).size, `${rule} · ${tag}`).toBe(armCases.length);
        }
      }
    });
  });

  describe(`${name} user text · from the runtime gate to the wire field`, () => {
    it.each(cases.map((c) => [c.label, c] as const))('%s: the flow write returns the advisory with its params', (_label, c) => {
      const flows = c.stack.flows as unknown[];
      expect(flows, c.label).toHaveLength(1);
      const result = runRuntimeAuthoringRules({
        type: 'flow',
        item: flows[0],
        context: {
          objects: (c.stack.objects as unknown[] | undefined) ?? [],
          ...(c.stack.permissions !== undefined ? { permissions: c.stack.permissions as unknown[] } : {}),
        },
        ...(c.stack.positions !== undefined ? { servedPositions: c.stack.positions as unknown[] } : {}),
      });
      const advisory = result.advisories.find((f) => f.rule === c.rule);
      expect(advisory, `${c.label}: the gate returns the ${c.rule} advisory`).toBeDefined();
      expect(advisory!.userTextParams).toEqual(c.params);

      // The element the save door's `advisories[]` carries, with the sentence
      // the door renders for a zh-CN request beside the unchanged rule id.
      const userMessage = findingUserMessage(advisory!, ['zh-CN', 'en']);
      const issue = RuntimeAuthoringIssueSchema.parse({
        rule: advisory!.rule,
        path: advisory!.path,
        where: advisory!.where,
        message: advisory!.message,
        hint: advisory!.hint,
        severity: advisory!.severity,
        userMessage,
      });
      expect(issue.rule).toBe(c.rule);
      expect(issue.userMessage).toBe(findingUserMessage(advisory!, ['zh-Hans']));
      expect(issue.message).toBe(advisory!.message);
    });
  });
}

// ── validate-approval-approvers ─────────────────────────────────────────────

/** A one-node approval flow; `config` is merged into the approval node's. */
const approvalStack = (approvers: unknown[], config: Record<string, unknown> = {}) => ({
  flows: [{
    name: 'expense_approval',
    nodes: [
      { id: 'start', type: 'start', config: {} },
      { id: 'manager_review', type: 'approval', config: { approvers, ...config } },
    ],
    edges: [{ id: 'e1', source: 'start', target: 'manager_review' }],
  }],
});
const AT = { flow: 'expense_approval', node: 'manager_review' };

const APPROVAL_CASES: readonly AdvisoryCase[] = [
  {
    label: 'an off-spec approver type with a canonical fix',
    rule: APPROVAL_APPROVER_TYPE_UNKNOWN,
    stack: approvalStack([{ type: 'business_unit', value: 'sales' }]),
    params: { ...AT, type: 'business_unit', suggested: 'department' },
  },
  {
    label: 'an off-spec approver type with no fix',
    rule: APPROVAL_APPROVER_TYPE_UNKNOWN,
    stack: approvalStack([{ type: 'robot', value: 'r1' }]),
    params: { ...AT, type: 'robot', suggested: '' },
  },
  {
    label: 'resolveAs on a non-expression approver',
    rule: APPROVAL_EXPRESSION_INVALID,
    stack: approvalStack([{ type: 'user', value: 'u_finance_lead', resolveAs: 'users' }]),
    params: { ...AT, type: 'user' },
  },
  {
    label: 'a position name authored as a membership level',
    rule: APPROVAL_APPROVER_NOT_MEMBERSHIP_TIER,
    stack: approvalStack([{ type: 'org_membership_level', value: 'sales_manager' }]),
    params: { ...AT, value: 'sales_manager' },
  },
  {
    label: 'the deprecated role spelling',
    rule: APPROVAL_APPROVER_TYPE_DEPRECATED,
    stack: approvalStack([{ type: 'role', value: 'admin' }]),
    params: { ...AT, type: 'role', replacement: 'org_membership_level' },
  },
  {
    label: 'an all-position slate on a locking node',
    rule: APPROVAL_APPROVERS_MAY_RESOLVE_EMPTY,
    stack: approvalStack([{ type: 'position', value: 'finance_manager' }]),
    params: { ...AT, slate: 'group', locked: 'yes' },
  },
  {
    label: 'an all-position slate on a node that does not lock',
    rule: APPROVAL_APPROVERS_MAY_RESOLVE_EMPTY,
    stack: approvalStack([{ type: 'position', value: 'finance_manager' }], { lockRecord: false }),
    params: { ...AT, slate: 'group', locked: 'no' },
  },
  {
    label: 'an all-manager slate',
    rule: APPROVAL_APPROVERS_MAY_RESOLVE_EMPTY,
    stack: approvalStack([{ type: 'manager' }]),
    params: { ...AT, slate: 'manager', locked: 'yes' },
  },
  {
    label: 'an expression approver with no empty-slate policy',
    rule: APPROVAL_EXPRESSION_NO_EMPTY_POLICY,
    stack: approvalStack([{ type: 'expression', value: 'current.approvers_dynamic' }]),
    params: { ...AT },
  },
  {
    label: 'a reassign escalation with no target',
    rule: APPROVAL_ESCALATION_REASSIGN_NO_TARGET,
    stack: approvalStack([{ type: 'user', value: 'u_finance_lead' }], { escalation: { action: 'reassign' } }),
    params: { ...AT },
  },
  {
    label: 'an exclusion that names a field with no user in it',
    rule: APPROVAL_EXCLUDE_FIELD_NOT_A_USER,
    stack: {
      objects: [{ name: 'expense', label: 'Expense', fields: { name: { type: 'text', label: 'Name' } } }],
      flows: [{
        name: 'expense_approval',
        nodes: [
          { id: 'start', type: 'start', config: { objectName: 'expense' } },
          {
            id: 'manager_review', type: 'approval',
            config: { approvers: [{ type: 'user', value: 'u_finance_lead' }], excludeUsersInFields: ['name'] },
          },
        ],
        edges: [{ id: 'e1', source: 'start', target: 'manager_review' }],
      }],
    },
    params: { ...AT, field: 'name' },
  },
];

pinCatalog('approval approvers', APPROVAL_APPROVERS_USER_TEXT, [
  APPROVAL_APPROVER_TYPE_UNKNOWN,
  APPROVAL_EXPRESSION_INVALID,
  APPROVAL_APPROVER_NOT_MEMBERSHIP_TIER,
  APPROVAL_APPROVER_TYPE_DEPRECATED,
  APPROVAL_APPROVER_TYPE_UNSUPPORTED,
  APPROVAL_APPROVERS_MAY_RESOLVE_EMPTY,
  APPROVAL_EXPRESSION_NO_EMPTY_POLICY,
  APPROVAL_ESCALATION_REASSIGN_NO_TARGET,
  APPROVAL_EXCLUDE_FIELD_NOT_A_USER,
]);
pinCases('approval approvers', validateApprovalApprovers, APPROVAL_CASES);

describe('approval approvers user text · the arms say what the finding found', () => {
  const en = (label: string) => findingUserMessage(
    validateApprovalApprovers(APPROVAL_CASES.find((c) => c.label === label)!.stack)
      .find((f) => f.rule === APPROVAL_CASES.find((c) => c.label === label)!.rule)!,
    ['en'],
  )!;

  it('offers the canonical type only where the rule has one', () => {
    expect(en('an off-spec approver type with a canonical fix')).toContain('Change the type to "department"');
    expect(en('an off-spec approver type with no fix')).toContain('Choose one of the approver types');
  });

  it('says the record stays locked only on a locking node, and names the cause of each slate', () => {
    expect(en('an all-position slate on a locking node')).toContain('the record stays locked');
    expect(en('an all-position slate on a node that does not lock')).not.toContain('locked');
    expect(en('an all-manager slate')).toContain('has no manager set');
  });

  it('an expression-invalid refusal carries no params, so it never renders the advisory\'s sentence', () => {
    const refusal = validateApprovalApprovers(approvalStack([{ type: 'expression', value: '' }]))
      .find((f) => f.rule === APPROVAL_EXPRESSION_INVALID)!;
    expect(refusal.severity).toBe('error');
    expect(refusal.userTextParams).toBeUndefined();
    expect(findingUserMessage(refusal, ['zh-CN'])).toBeUndefined();
  });
});

// ── validate-flow-trigger-readiness ─────────────────────────────────────────

const CANDIDATE = { name: 'app_candidate', label: 'Candidate', fields: { name: { type: 'text', label: 'Name' } } };

/** A screen flow whose start input `variables` are declared; `nodes` follow its start node. */
const inputFlowStack = (variables: unknown[], nodes: unknown[] = [], objects: unknown[] = [CANDIDATE]) => ({
  objects,
  flows: [{
    name: 'review_candidates',
    type: 'screen',
    variables,
    nodes: [{ id: 'start', type: 'start', config: {} }, ...nodes],
    edges: [],
  }],
});

const FLOW_TRIGGER_CASES: readonly AdvisoryCase[] = [
  {
    label: 'a record trigger on an object the stack does not define',
    rule: FLOW_TRIGGER_UNKNOWN_OBJECT,
    stack: {
      objects: [CANDIDATE],
      flows: [{
        name: 'notify_on_hire',
        type: 'record_change',
        status: 'active',
        nodes: [{ id: 'start', type: 'start', config: { triggerType: 'record-after-update', objectName: 'candidate' } }],
        edges: [],
      }],
    },
    params: { flow: 'notify_on_hire', object: 'candidate', trigger: 'record' },
  },
  {
    label: 'a time-relative sweep of an object the stack does not define',
    rule: FLOW_TRIGGER_UNKNOWN_OBJECT,
    stack: {
      objects: [CANDIDATE],
      flows: [{
        name: 'remind_before_interview',
        type: 'schedule',
        status: 'active',
        nodes: [{
          id: 'start',
          type: 'start',
          config: { timeRelative: { object: 'interview', dateField: 'scheduled_at', offset: { value: -1, unit: 'days' } } },
        }],
        edges: [],
      }],
    },
    params: { flow: 'remind_before_interview', object: 'interview', trigger: 'schedule' },
  },
  {
    label: 'a start input declared a record of an undefined object',
    rule: FLOW_INPUT_UNKNOWN_OBJECT,
    stack: inputFlowStack([{ name: 'candidateId', type: 'text', isInput: true, objectName: 'app_candidat' }]),
    params: { flow: 'review_candidates', input: 'candidateId', object: 'app_candidat' },
  },
  {
    label: 'a start input declared a record of the object-less placeholder',
    rule: FLOW_INPUT_OBJECT_LESS,
    stack: inputFlowStack(
      [{ name: 'recordId', type: 'text', isInput: true, objectName: 'global' }],
      [],
      [CANDIDATE, { name: 'global', label: 'Global', fields: {} }],
    ),
    params: { flow: 'review_candidates', input: 'recordId' },
  },
  {
    label: 'one declared record id read as a list',
    rule: FLOW_INPUT_RECORD_READ_AS_LIST,
    stack: inputFlowStack(
      [{ name: 'candidateIds', type: 'text', isInput: true, objectName: 'app_candidate' }],
      [{
        id: 'load',
        type: 'get_record',
        label: 'Load candidates',
        config: { objectName: 'app_candidate', filter: { id: { $in: { dialect: 'cel', source: 'candidateIds' } } } },
      }],
    ),
    // CANDIDATE is labelled, so both objects show its label.
    params: {
      flow: 'review_candidates', input: 'candidateIds', object: 'Candidate', node: 'Load candidates',
      listObject: 'Candidate',
    },
  },
  {
    label: 'an auto-triggered flow left in draft',
    rule: FLOW_DRAFT_STATUS_AMBIGUOUS,
    stack: {
      objects: [CANDIDATE],
      flows: [{
        name: 'welcome_candidate',
        type: 'record_change',
        nodes: [{ id: 'start', type: 'start', config: { triggerType: 'record-after-create', objectName: 'app_candidate' } }],
        edges: [],
      }],
    },
    params: { flow: 'welcome_candidate' },
  },
];

pinCatalog('flow trigger readiness', FLOW_TRIGGER_READINESS_USER_TEXT, [
  FLOW_TRIGGER_UNKNOWN_OBJECT,
  FLOW_INPUT_UNKNOWN_OBJECT,
  FLOW_INPUT_OBJECT_LESS,
  FLOW_INPUT_RECORD_READ_AS_LIST,
  FLOW_DRAFT_STATUS_AMBIGUOUS,
]);
pinCases('flow trigger readiness', (stack) => validateFlowTriggerReadiness(stack), FLOW_TRIGGER_CASES);

// The flow and the objects these sentences name are the ones the admin's
// screen shows: each one's stored label, falling back to the API name where
// there is none or it is not a plain string; an object the app does not define
// keeps the name the sentence asks the reader to check (ruling of record on
// analysis 7397883558, option B). `where` and `message` keep the API names.
describe('flow trigger readiness user text · names by stored label, falling back to the API name', () => {
  const only = (stack: Record<string, unknown>, rule: string) => {
    const hits = validateFlowTriggerReadiness(stack).filter((f) => f.rule === rule);
    expect(hits, rule).toHaveLength(1);
    return hits[0]!;
  };
  const labelled = (c: AdvisoryCase, label: unknown) => {
    const stack = c.stack as { flows: Record<string, unknown>[] };
    return { ...stack, flows: [{ ...stack.flows[0], label }] };
  };

  it('every sentence names the flow by its label', () => {
    for (const c of FLOW_TRIGGER_CASES) {
      const finding = only(labelled(c, '候选人复核'), c.rule);
      expect(finding.userTextParams?.flow, c.label).toBe('候选人复核');
      expect(findingUserMessage(finding, ['zh-CN']), c.label).toContain('候选人复核');
      expect(finding.where, c.label).toContain(`flow "${(c.stack as { flows: { name: string }[] }).flows[0]!.name}"`);
    }
  });

  it('a blank or locale-map label falls back to the flow\'s API name', () => {
    for (const label of ['  ', { 'zh-CN': '候选人复核' }]) {
      const c = FLOW_TRIGGER_CASES.find((x) => x.rule === FLOW_DRAFT_STATUS_AMBIGUOUS)!;
      expect(only(labelled(c, label), c.rule).userTextParams?.flow, String(label)).toBe('welcome_candidate');
    }
  });

  it('one record id read as a list names both objects by their labels, an unlabelled one by its API name', () => {
    const stack = inputFlowStack(
      [{ name: 'candidateIds', type: 'text', isInput: true, objectName: 'app_candidate' }],
      [{
        id: 'load',
        type: 'get_record',
        label: 'Load candidates',
        config: { objectName: 'app_position', filter: { id: { $in: { dialect: 'cel', source: 'candidateIds' } } } },
      }],
      [{ ...CANDIDATE, label: '候选人' }, { name: 'app_position', fields: { name: { type: 'text' } } }],
    );
    const finding = only(stack, FLOW_INPUT_RECORD_READ_AS_LIST);
    expect(finding.userTextParams).toMatchObject({ object: '候选人', listObject: 'app_position' });
    expect(finding.message).toContain("'app_candidate'");
  });

  it('an object the app does not define keeps the API name the sentence asks the reader to check', () => {
    const c = FLOW_TRIGGER_CASES[0]!;
    expect(only(labelled(c, '录用通知'), c.rule).userTextParams).toEqual({ flow: '录用通知', object: 'candidate', trigger: 'record' });
  });
});

describe('flow trigger readiness user text · a refusal under a package closure renders no advisory sentence', () => {
  it('the closure\'s unknown-object refusal carries no params', () => {
    const refusal = validateFlowTriggerReadiness(FLOW_TRIGGER_CASES[0]!.stack, {
      packageScope: { packageId: 'app_recruiting', dependencies: [] },
    }).find((f) => f.rule === FLOW_TRIGGER_UNKNOWN_OBJECT)!;
    expect(refusal.severity).toBe('error');
    expect(refusal.userTextParams).toBeUndefined();
    expect(findingUserMessage(refusal, ['zh-CN'])).toBeUndefined();
  });
});

// ── validate-flow-template-paths ────────────────────────────────────────────

const LEAD = {
  name: 'crm_lead',
  fields: {
    company: { name: 'company', type: 'text' },
    crm_account: { name: 'crm_account', type: 'lookup', reference: 'crm_account' },
  },
};
const EXTERNAL_CUSTOMER = {
  name: 'ext_customer',
  external: { remoteName: 'customers' },
  fields: { email: { name: 'email', type: 'text' } },
};
/** A record-change flow on `object` with one notify node carrying `title`; `extra` nodes follow it. */
const templateStack = (object: { name: string }, title: string, extra: unknown[] = []) => ({
  objects: [object, ...(object === LEAD ? [] : [LEAD])],
  flows: [{
    name: 'notify_owner',
    type: 'record_change',
    status: 'active',
    nodes: [
      { id: 'start', type: 'start', config: { objectName: object.name, triggerType: 'record-after-create' } },
      ...extra,
      { id: 'n1', type: 'notify', notify: { title, body: 'x' } },
    ],
    edges: [],
  }],
});

const FLOW_TEMPLATE_CASES: readonly AdvisoryCase[] = [
  {
    label: 'a placeholder naming no field',
    rule: FLOW_TEMPLATE_UNKNOWN_FIELD,
    stack: templateStack(LEAD, 'New lead: {{ record.compnay }}'),
    params: { flow: 'notify_owner', reference: 'record.compnay', field: 'compnay', object: 'crm_lead' },
  },
  {
    label: 'a hop through the trigger record\'s lookup',
    rule: FLOW_TEMPLATE_LOOKUP_TRAVERSAL,
    stack: templateStack(LEAD, 'From {{ record.crm_account.name }}'),
    params: {
      flow: 'notify_owner', reference: 'record.crm_account.name', field: 'crm_account', object: 'crm_lead',
      root: 'trigger',
    },
  },
  {
    label: 'a hop through a bound variable\'s lookup',
    rule: FLOW_TEMPLATE_LOOKUP_TRAVERSAL,
    stack: templateStack(LEAD, 'Account {{ lead.crm_account.name }}', [{
      id: 'get_lead',
      type: 'get_record',
      config: { objectName: 'crm_lead', outputVariable: 'lead', filter: { id: { dialect: 'cel', source: 'record.id' } } },
    }]),
    params: {
      flow: 'notify_owner', reference: 'lead.crm_account.name', field: 'crm_account', object: 'crm_lead',
      root: 'variable',
    },
  },
  {
    label: 'a placeholder over an external object\'s unprovisioned anchor',
    rule: FLOW_TEMPLATE_FIELD_UNPROVISIONED,
    stack: templateStack(EXTERNAL_CUSTOMER, 'Owned by {{ record.owner_id }}'),
    params: { flow: 'notify_owner', reference: 'record.owner_id', field: 'owner_id', object: 'ext_customer' },
  },
];

pinCatalog('flow template paths', FLOW_TEMPLATE_PATHS_USER_TEXT, [
  FLOW_TEMPLATE_UNKNOWN_FIELD,
  FLOW_TEMPLATE_LOOKUP_TRAVERSAL,
  FLOW_TEMPLATE_FIELD_UNPROVISIONED,
]);
pinCases('flow template paths', validateFlowTemplatePaths, FLOW_TEMPLATE_CASES);

type Rec = Record<string, unknown>;

/**
 * `stack` with every flow given `flowLabel`, every object `objectLabel` and
 * every declared field `fieldLabel` (a field map stays a map).
 */
const relabelled = (stack: Rec, flowLabel: unknown, objectLabel: unknown, fieldLabel: unknown): Rec => ({
  ...stack,
  objects: ((stack.objects as Rec[] | undefined) ?? []).map((o) => ({
    ...o,
    label: objectLabel,
    fields: Object.fromEntries(Object.entries(o.fields as Rec).map(([k, f]) => [k, { ...(f as Rec), label: fieldLabel }])),
  })),
  flows: (stack.flows as Rec[]).map((f) => ({ ...f, label: flowLabel })),
});

/** A finding with the developer-facing fields the label change must leave alone. */
type ShownFinding = AutomationFinding & { where?: string; message?: string; hint?: string };

/** The one `rule` finding `run` reports on `stack`. */
const onlyFinding = (run: (stack: Rec) => readonly ShownFinding[], stack: Rec, rule: string): ShownFinding => {
  const hits = run(stack).filter((f) => f.rule === rule);
  expect(hits, rule).toHaveLength(1);
  return hits[0]!;
};

// The flow, the object and a field the object declares are named by their
// stored labels, falling back to the API name where there is none or it is not
// a plain string. A field the object does not declare (the unknown one the
// sentence asks the reader to check, an injected anchor the fix asks them to
// add) keeps its name, and so does the placeholder as written (ruling of record
// on analysis 7397883558, option B). `where`, `message` and `hint` keep the API
// names.
describe('flow template paths user text · names by stored label, falling back to the API name', () => {
  it('every sentence names the flow and the object by their labels, a declared field by its label', () => {
    for (const c of FLOW_TEMPLATE_CASES) {
      const plain = onlyFinding(validateFlowTemplatePaths, c.stack, c.rule);
      const finding = onlyFinding(validateFlowTemplatePaths, relabelled(c.stack, '通知负责人', '销售线索', '所属客户'), c.rule);
      expect(finding.userTextParams, c.label).toEqual({
        ...c.params,
        flow: '通知负责人',
        object: '销售线索',
        ...(c.rule === FLOW_TEMPLATE_LOOKUP_TRAVERSAL ? { field: '所属客户' } : {}),
      });
      expect(findingUserMessage(finding, ['zh-CN']), c.label).toContain('通知负责人');
      expect(findingUserMessage(finding, ['zh-CN']), c.label).toContain(`{{ ${c.params.reference} }}`);
      expect([finding.where, finding.message, finding.hint], c.label).toEqual([plain.where, plain.message, plain.hint]);
      expect(finding.where, c.label).toContain('flow "notify_owner"');
    }
  });

  it('a blank or locale-map label falls back to the API name', () => {
    for (const label of ['  ', { 'zh-CN': '通知负责人' }]) {
      for (const c of FLOW_TEMPLATE_CASES) {
        const finding = onlyFinding(validateFlowTemplatePaths, relabelled(c.stack, label, label, label), c.rule);
        expect(finding.userTextParams, `${c.label} · ${JSON.stringify(label)}`).toEqual(c.params);
      }
    }
  });
});

// ── validate-flow-node-writes · validate-readonly-flow-writes · lint-flow-credential-literals ──

const WH_ORDER = {
  name: 'wh_order',
  datasource: 'warehouse',
  external: { remoteName: 'fact_orders' },
  fields: { order_id: { type: 'text' }, amount: { type: 'currency' } },
};
const DEAL = {
  name: 'crm_deal',
  fields: {
    stage: { type: 'text' },
    discount: { type: 'percent', readonlyWhen: "record.stage == 'closed_won'" },
  },
};
/** A record-change flow whose second node is `node`. */
const oneNodeFlowStack = (name: string, objects: unknown[], node: Record<string, unknown>) => ({
  objects,
  flows: [{
    name,
    type: 'record_change',
    status: 'active',
    runAs: 'user',
    nodes: [{ id: 'start', type: 'start', config: {} }, node],
    edges: [],
  }],
});

const FLOW_NODE_WRITE_CASES: readonly AdvisoryCase[] = [
  {
    label: 'an update writing an external object\'s unprovisioned anchor',
    rule: FLOW_NODE_WRITE_UNPROVISIONED_ANCHOR,
    stack: oneNodeFlowStack('stamp_owner', [WH_ORDER], {
      id: 'mark',
      type: 'update_record',
      label: 'Stamp',
      config: { objectName: 'wh_order', filter: { id: { dialect: 'cel', source: 'recordId' } }, fields: { owner_id: '{user.id}' } },
    }),
    params: { flow: 'stamp_owner', node: 'Stamp', field: 'owner_id', object: 'wh_order' },
  },
];

const FLOW_READ_SORT_CASES: readonly AdvisoryCase[] = [
  {
    label: 'a read sorted by an external object\'s unprovisioned anchor',
    rule: FLOW_READ_SORT_FIELD_UNPROVISIONED,
    stack: oneNodeFlowStack('newest_order', [WH_ORDER], {
      id: 'latest',
      type: 'get_record',
      label: 'Latest order',
      config: { objectName: 'wh_order', sort: [{ field: 'created_at', order: 'desc' }] },
    }),
    params: { flow: 'newest_order', node: 'Latest order', field: 'created_at', object: 'wh_order' },
  },
];

const FLOW_CALLED_INPUT_CASES: readonly AdvisoryCase[] = [
  {
    label: 'a record id handed to a flow that names no object for it',
    rule: FLOW_CALLED_INPUT_OBJECT_MISSING,
    stack: {
      flows: [{
        name: 'close_orders', type: 'autolaunched', status: 'active', runAs: 'system',
        variables: [{ name: 'order', type: 'text', isInput: true }],
        nodes: [
          { id: 'start', type: 'start', label: 'Start' },
          { id: 'next', type: 'subflow', label: 'Close the next', config: { flowName: 'close_orders', input: { order: { dialect: 'cel', source: 'found.id' } } } },
        ],
        edges: [],
      }],
    },
    params: { flow: 'close_orders', node: 'Close the next', input: 'order', called: 'close_orders' },
  },
  {
    label: 'a flow called with a value it goes further into each time a loop runs',
    rule: FLOW_CALLED_INPUT_NOT_FOLLOWED,
    stack: {
      flows: [{
        name: 'close_orders', type: 'autolaunched', status: 'active', runAs: 'system',
        variables: [{ name: 'order', type: 'object', isInput: true }],
        nodes: [
          { id: 'start', type: 'start', label: 'Start' },
          {
            id: 'up', type: 'loop', label: 'Up',
            config: {
              collection: { dialect: 'cel', source: 'levels' }, iteratorVariable: 'level',
              body: { nodes: [{ id: 'parent', type: 'assignment', label: 'Parent', config: { assignments: { order: { dialect: 'cel', source: 'order.parent' } } } }], edges: [] },
            },
          },
          { id: 'close', type: 'update_record', label: 'Close', config: { objectName: 'wh_order', filter: { id: { dialect: 'cel', source: 'order.ref' } }, fields: { done: true } } },
          { id: 'next', type: 'subflow', label: 'Close the next', config: { flowName: 'close_orders', input: { order: { dialect: 'cel', source: 'found' } } } },
        ],
        edges: [],
      }],
    },
    params: { flow: 'close_orders', node: 'Close the next', input: 'order', called: 'close_orders' },
  },
];

const READONLY_FLOW_WRITE_CASES: readonly AdvisoryCase[] = [
  {
    label: 'an update writing a readonlyWhen field',
    rule: FLOW_UPDATE_READONLY_WHEN_FIELD,
    stack: oneNodeFlowStack('apply_discount', [DEAL], {
      id: 'set_discount',
      type: 'update_record',
      label: 'Set discount',
      config: { objectName: 'crm_deal', filter: { id: { dialect: 'cel', source: 'recordId' } }, fields: { discount: 10 } },
    }),
    params: { flow: 'apply_discount', node: 'Set discount', field: 'discount', object: 'crm_deal' },
  },
];

/** A flow with one credential-shaped literal at `position`. */
const credentialStack = (node: Record<string, unknown>) => ({
  flows: [{
    name: 'sync_invoices',
    type: 'autolaunched',
    status: 'active',
    nodes: [{ id: 'start', type: 'start', label: 'Start' }, node],
    edges: [],
  }],
});

const FLOW_CREDENTIAL_CASES: readonly AdvisoryCase[] = [
  {
    label: 'a credential in an http header',
    rule: FLOW_CREDENTIAL_LITERAL,
    stack: credentialStack({
      id: 'push_invoice', type: 'http',
      config: { url: 'https://billing.invalid/invoices', method: 'POST', headers: { Authorization: 'Bearer user-text-probe-1' } },
    }),
    params: { flow: 'sync_invoices', node: 'push_invoice', name: 'Authorization', position: 'header' },
  },
  {
    label: 'a credential in a url query parameter',
    rule: FLOW_CREDENTIAL_LITERAL,
    stack: credentialStack({
      id: 'push_invoice', type: 'http',
      config: { url: 'https://billing.invalid/invoices?api_key=user-text-probe-2', method: 'POST' },
    }),
    params: { flow: 'sync_invoices', node: 'push_invoice', name: 'api_key', position: 'query' },
  },
  {
    label: 'a credential in a connector input',
    rule: FLOW_CREDENTIAL_LITERAL,
    stack: credentialStack({
      id: 'push_invoice', type: 'connector_action',
      connectorConfig: { connectorId: 'rest', actionId: 'request', input: { token: 'user-text-probe-3', path: '/p' } },
    }),
    params: { flow: 'sync_invoices', node: 'push_invoice', name: 'token', position: 'input' },
  },
];

pinCatalog('flow node writes', FLOW_NODE_WRITES_USER_TEXT, [FLOW_NODE_WRITE_UNPROVISIONED_ANCHOR]);
pinCases('flow node writes', validateFlowNodeWrites, FLOW_NODE_WRITE_CASES);
pinCatalog('flow read sorts', FLOW_READ_SORTS_USER_TEXT, [FLOW_READ_SORT_FIELD_UNPROVISIONED]);
pinCases('flow read sorts', validateFlowReadSorts, FLOW_READ_SORT_CASES);
pinCatalog('flow called inputs', FLOW_CALLED_INPUTS_USER_TEXT, [FLOW_CALLED_INPUT_OBJECT_MISSING, FLOW_CALLED_INPUT_NOT_FOLLOWED]);
pinCases('flow called inputs', validateFlowCalledInputs, FLOW_CALLED_INPUT_CASES);

// As the trigger-readiness sentences: the flow and the external object by
// their stored labels, falling back to the API name; the injected column has
// no label and keeps its name (ruling of record on analysis 7397883558,
// option B). `where` and `message` keep the API names.
describe('flow node writes user text · names by stored label, falling back to the API name', () => {
  const anchorStack = (flowLabel: unknown, objectLabel: unknown) => {
    const stack = FLOW_NODE_WRITE_CASES[0]!.stack as { objects: Record<string, unknown>[]; flows: Record<string, unknown>[] };
    return {
      objects: [{ ...stack.objects[0], label: objectLabel }],
      flows: [{ ...stack.flows[0], label: flowLabel }],
    };
  };
  const only = (stack: Record<string, unknown>) => {
    const hits = validateFlowNodeWrites(stack).filter((f) => f.rule === FLOW_NODE_WRITE_UNPROVISIONED_ANCHOR);
    expect(hits).toHaveLength(1);
    return hits[0]!;
  };

  it('names the flow and the object by their labels; the injected column keeps its name', () => {
    const finding = only(anchorStack('盖章负责人', '仓库订单'));
    expect(finding.userTextParams).toEqual({ flow: '盖章负责人', node: 'Stamp', field: 'owner_id', object: '仓库订单' });
    expect(findingUserMessage(finding, ['zh-CN'])).toContain('仓库订单');
    expect(finding.where).toContain('flow "stamp_owner"');
    expect(finding.message).toContain("'wh_order'");
  });

  it('a blank or locale-map label falls back to the API name', () => {
    for (const label of ['  ', { 'zh-CN': '仓库订单' }]) {
      expect(only(anchorStack(label, label)).userTextParams, String(label))
        .toEqual({ flow: 'stamp_owner', node: 'Stamp', field: 'owner_id', object: 'wh_order' });
    }
  });
});

/** An approval flow over one object, whose step after (or before) the approval is `write`. */
const approvalFlowStack = (over: {
  write: Record<string, unknown>;
  before?: boolean;
  approver?: Record<string, unknown>;
  trigger?: string;
  permissions: readonly Record<string, unknown>[];
  positions?: readonly Record<string, unknown>[];
}) => {
  const step = { id: 'step', label: 'Write the status', ...over.write };
  const ask = {
    id: 'ask', type: 'approval', label: 'Finance approval',
    config: { approvers: [over.approver ?? { type: 'position', value: 'finance_lead' }] },
  };
  const nodes = [
    { id: 'start', type: 'start', label: 'Start', config: over.trigger === '' ? {} : { objectName: 'purchase', triggerType: 'record-after-create' } },
    ...(over.before ? [step, ask] : [ask, step]),
  ];
  return {
    objects: [{ name: 'purchase', label: 'Purchase', fields: { status: { type: 'text', label: 'Status' } } }],
    permissions: over.permissions,
    positions: over.positions ?? [{ name: 'finance_lead', label: 'Finance lead', permissionSets: ['reads'] }],
    flows: [{
      name: 'purchase_flow', label: 'Purchase flow', type: 'autolaunched', nodes,
      edges: nodes.slice(1).map((n, i) => ({ id: `e${i}`, source: nodes[i]!.id, target: n.id })),
    }],
  };
};
const UPDATES_STATUS = { type: 'update_record', config: { objectName: 'purchase', fields: { status: 'approved' } } };
const READS = { name: 'reads', label: 'Reads', objects: { purchase: { allowRead: true } } };
const STARTS = {
  name: 'starts', label: 'Requester', objects: { purchase: { allowRead: true, allowCreate: true, allowEdit: true } },
  fields: { 'purchase.status': { readable: true, editable: false } },
};
const DECIDER_PARAMS = {
  flow: 'Purchase flow', node: 'Write the status', object: 'Purchase', field: '', person: 'Finance lead',
  step: 'Finance approval', actor: 'approver-position', verb: 'edit', remedy: 'run-as',
};

const DECIDER_WRITE_CASES: readonly AdvisoryCase[] = [
  {
    label: 'an approver, by position, who may not edit the object',
    rule: FLOW_DECIDER_WRITE_UNGRANTED,
    stack: approvalFlowStack({ write: UPDATES_STATUS, permissions: [READS] }),
    params: DECIDER_PARAMS,
  },
  {
    label: 'the same, on a flow a person starts by hand',
    rule: FLOW_DECIDER_WRITE_UNGRANTED,
    stack: approvalFlowStack({ write: UPDATES_STATUS, permissions: [READS], trigger: '' }),
    params: { ...DECIDER_PARAMS, remedy: 'grant' },
  },
  {
    label: 'an approver the metadata does not resolve, whose step creates a record',
    rule: FLOW_DECIDER_WRITE_UNGRANTED,
    stack: approvalFlowStack({
      write: { type: 'create_record', config: { objectName: 'purchase', fields: { status: 'new' } } },
      approver: { type: 'user', value: 'u1' }, permissions: [READS],
    }),
    params: { ...DECIDER_PARAMS, person: '', actor: 'approver-anyone', verb: 'create' },
  },
  {
    label: 'an approver whose step deletes a record',
    rule: FLOW_DECIDER_WRITE_UNGRANTED,
    stack: approvalFlowStack({ write: { type: 'delete_record', config: { objectName: 'purchase' } }, permissions: [READS] }),
    params: { ...DECIDER_PARAMS, verb: 'delete' },
  },
  {
    label: 'a submitter, by permission set, who may not edit the field',
    rule: FLOW_DECIDER_WRITE_UNGRANTED,
    stack: approvalFlowStack({ write: UPDATES_STATUS, before: true, permissions: [READS, STARTS] }),
    params: { ...DECIDER_PARAMS, field: 'Status', person: 'Requester', step: '', actor: 'submitter-set' },
  },
  {
    label: 'a submitter, by position, who may not edit the field',
    rule: FLOW_DECIDER_WRITE_UNGRANTED,
    stack: approvalFlowStack({
      write: UPDATES_STATUS, before: true, permissions: [READS, STARTS],
      positions: [
        { name: 'finance_lead', label: 'Finance lead', permissionSets: ['reads'] },
        { name: 'member', label: 'Member', permissionSets: ['starts'] },
      ],
    }),
    params: { ...DECIDER_PARAMS, field: 'Status', person: 'Member', step: '', actor: 'submitter-position' },
  },
];
pinCatalog('decider write ungranted', DECIDER_WRITE_UNGRANTED_USER_TEXT, [FLOW_DECIDER_WRITE_UNGRANTED]);
pinCases('decider write ungranted', validateDeciderWriteUngranted, DECIDER_WRITE_CASES);

/** An approval step that leaves one outcome to a flow that sends nothing. */
const untoldStack = (outcomeNotice: string) => ({
  flows: [{
    name: 'expense_approval', label: 'Expense approval', type: 'autolaunched',
    nodes: [
      { id: 'start', type: 'start', label: 'Start' },
      { id: 'review', type: 'approval', label: 'Manager review', config: { approvers: [{ type: 'position', value: 'manager' }], outcomeNotice } },
      { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [
      { id: 'e1', source: 'start', target: 'review' },
      { id: 'e2', source: 'review', target: 'end', label: 'approve' },
      { id: 'e3', source: 'review', target: 'end', label: 'reject' },
    ],
  }],
});
pinCatalog('approval outcome notice', APPROVAL_OUTCOME_NOTICE_USER_TEXT, [FLOW_APPROVAL_OUTCOME_UNTOLD]);
pinCases('approval outcome notice', validateApprovalOutcomeNotice, [
  { label: 'an approval nobody tells', rule: FLOW_APPROVAL_OUTCOME_UNTOLD, stack: untoldStack('flow_on_approve'), params: { flow: 'Expense approval', node: 'Manager review', outcome: 'approve' } },
  { label: 'a rejection nobody tells', rule: FLOW_APPROVAL_OUTCOME_UNTOLD, stack: untoldStack('flow_on_reject'), params: { flow: 'Expense approval', node: 'Manager review', outcome: 'reject' } },
]);

pinCatalog('readonly flow writes', READONLY_FLOW_WRITES_USER_TEXT, [FLOW_UPDATE_READONLY_WHEN_FIELD]);
pinCases('readonly flow writes', validateReadonlyFlowWrites, READONLY_FLOW_WRITE_CASES);

// The flow, the object and the field by their stored labels, falling back to
// the API name; the node by its label, as `where` shows it (ruling of record on
// analysis 7397883558, option B). `where`, `message` and `hint` keep the API
// names.
describe('readonly flow writes user text · names by stored label, falling back to the API name', () => {
  const c = READONLY_FLOW_WRITE_CASES[0]!;

  it('names the flow, the field and the object by their labels', () => {
    const plain = onlyFinding(validateReadonlyFlowWrites, c.stack, c.rule);
    const finding = onlyFinding(validateReadonlyFlowWrites, relabelled(c.stack, '应用折扣', '商机', '折扣率'), c.rule);
    expect(finding.userTextParams).toEqual({ flow: '应用折扣', node: 'Set discount', field: '折扣率', object: '商机' });
    expect(findingUserMessage(finding, ['zh-CN'])).toContain('流程“应用折扣”的节点“Set discount”更新“商机”的字段“折扣率”');
    expect([finding.where, finding.message, finding.hint]).toEqual([plain.where, plain.message, plain.hint]);
    expect(finding.message).toContain("'discount' of object 'crm_deal'");
  });

  it('a blank or locale-map label falls back to the API name', () => {
    for (const label of ['  ', { 'zh-CN': '商机' }]) {
      const finding = onlyFinding(validateReadonlyFlowWrites, relabelled(c.stack, label, label, label), c.rule);
      expect(finding.userTextParams, JSON.stringify(label)).toEqual(c.params);
    }
  });
});

pinCatalog('flow credential literals', FLOW_CREDENTIAL_LITERALS_USER_TEXT, [FLOW_CREDENTIAL_LITERAL]);
pinCases('flow credential literals', lintFlowCredentialLiterals, FLOW_CREDENTIAL_CASES);

// The flow by its stored label and the node by its label, each falling back to
// its API name (the node's id) where there is none or it is not a plain string
// (ruling of record on analysis 7397883558, option B). `where`, `message` and
// `hint` keep the flow's name and the node's id.
describe('flow credential literals user text · names by stored label, falling back to the API name', () => {
  /** `stack` with its flow and its credential node (the second) labelled. */
  const labelled = (stack: Rec, flowLabel: unknown, nodeLabel: unknown): Rec => {
    const flow = (stack.flows as Rec[])[0]!;
    const [start, node] = flow.nodes as Rec[];
    return { ...stack, flows: [{ ...flow, label: flowLabel, nodes: [start, { ...node, label: nodeLabel }] }] };
  };

  it('every sentence names the flow and the node by their labels', () => {
    for (const c of FLOW_CREDENTIAL_CASES) {
      const plain = onlyFinding(lintFlowCredentialLiterals, c.stack, c.rule);
      const finding = onlyFinding(lintFlowCredentialLiterals, labelled(c.stack, '同步发票', '推送发票'), c.rule);
      expect(finding.userTextParams, c.label).toEqual({ ...c.params, flow: '同步发票', node: '推送发票' });
      expect(findingUserMessage(finding, ['zh-CN']), c.label).toContain('流程“同步发票”的节点“推送发票”');
      expect([finding.where, finding.message, finding.hint], c.label).toEqual([plain.where, plain.message, plain.hint]);
      expect(finding.where, c.label).toContain("flow 'sync_invoices' · node 'push_invoice'");
    }
  });

  it('a blank or locale-map label falls back to the flow\'s name and the node\'s id', () => {
    for (const label of ['  ', { 'zh-CN': '同步发票' }]) {
      for (const c of FLOW_CREDENTIAL_CASES) {
        const finding = onlyFinding(lintFlowCredentialLiterals, labelled(c.stack, label, label), c.rule);
        expect(finding.userTextParams, `${c.label} · ${JSON.stringify(label)}`).toEqual(c.params);
      }
    }
  });
});

describe('flow credential literals user text · never the value', () => {
  it('no sentence in any locale carries the credential, the save door\'s copy included', () => {
    for (const c of FLOW_CREDENTIAL_CASES) {
      const [finding] = lintFlowCredentialLiterals(c.stack);
      for (const tag of PLATFORM_LOCALE_TAGS) {
        expect(findingUserMessage(finding!, [tag]), `${c.label} · ${tag}`).not.toMatch(/user-text-probe/);
      }
    }
  });

  it('the registry entry\'s re-map keeps the params, so the door can render the sentence', () => {
    const result = runRuntimeAuthoringRules({ type: 'flow', item: (FLOW_CREDENTIAL_CASES[0]!.stack.flows as unknown[])[0] });
    const advisory = result.advisories.find((f) => f.rule === FLOW_CREDENTIAL_LITERAL)!;
    expect(result.rulesRun).toContain('lintFlowCredentialLiterals');
    expect(findingUserMessage(advisory, ['ja-JP'])).toContain('ヘッダー「Authorization」');
  });
});

// ── lint-flow-patterns (#34818) ────────────────────────────────────────────
//
// The flow designer's Problems tab shows the draft's check findings before
// publish, so the sentence names the flow and its steps by the labels the
// builder sees, never `node_2` or the rule id.

/** A labelled decision flow; `edges` are the decision's out-edges. */
const decisionStack = (edges: Array<Record<string, unknown>>) => ({
  flows: [{
    name: 'meeting_reminder',
    label: 'Meeting reminder',
    nodes: [
      { id: 'start', type: 'start', label: 'Start', config: {} },
      { id: 'node_2', type: 'decision', label: 'Check date', config: {} },
      { id: 'node_3', type: 'end', label: 'Remind owner', config: {} },
      { id: 'node_4', type: 'end', label: 'Skip', config: {} },
    ],
    edges: [{ id: 'e0', source: 'start', target: 'node_2' }, ...edges],
  }],
});

const FLOW_PATTERN_CASES: readonly AdvisoryCase[] = [
  {
    label: 'a decision that gates on nothing',
    rule: FLOW_DECISION_UNCONDITIONAL_BRANCH,
    stack: decisionStack([
      { id: 'e1', source: 'node_2', target: 'node_3' },
      { id: 'e2', source: 'node_2', target: 'node_4' },
    ]),
    params: { flow: 'Meeting reminder', node: 'Check date', shape: 'none', targets: 'Remind owner\nSkip' },
  },
  {
    label: 'a decision with an ungated path beside a guarded one',
    rule: FLOW_DECISION_UNCONDITIONAL_BRANCH,
    stack: decisionStack([
      { id: 'e1', source: 'node_2', target: 'node_3', condition: 'record.amount > 10' },
      { id: 'e2', source: 'node_2', target: 'node_4' },
    ]),
    params: { flow: 'Meeting reminder', node: 'Check date', shape: 'mixed', targets: 'Skip' },
  },
];

pinCatalog('flow patterns', FLOW_PATTERNS_USER_TEXT, [FLOW_DECISION_UNCONDITIONAL_BRANCH]);
// The rule leaves `severity` unset for a warning, as the registry row reads it.
pinCases('flow patterns', (stack) => lintFlowPatterns(stack).map((f) => ({ ...f, severity: f.severity ?? 'warning' })), FLOW_PATTERN_CASES);

describe('flow patterns user text · what the builder reads (#34818)', () => {
  it('places the finding on the decision node by its document path, so the draft verdict resolves onto it', () => {
    for (const c of FLOW_PATTERN_CASES) {
      const [finding] = lintFlowPatterns(c.stack).filter((f) => f.rule === c.rule);
      expect(finding!.path, c.label).toBe('flows[0].nodes[1]');
      const result = runRuntimeAuthoringRules({ type: 'flow', item: (c.stack.flows as unknown[])[0] });
      expect(result.advisories.find((f) => f.rule === c.rule)!.path, c.label).toBe('flows[0].nodes[1]');
    }
  });

  it('names no machine name and no rule id in any locale', () => {
    for (const c of FLOW_PATTERN_CASES) {
      const [finding] = lintFlowPatterns(c.stack).filter((f) => f.rule === c.rule);
      for (const tag of PLATFORM_LOCALE_TAGS) {
        const text = findingUserMessage(finding!, [tag])!;
        expect(text, `${c.label} · ${tag}`).not.toMatch(/node_\d|meeting_reminder|flow-decision|config\./);
      }
    }
  });

  it('falls back to the machine names for a flow and nodes that declare no label', () => {
    const stack = decisionStack([
      { id: 'e1', source: 'node_2', target: 'node_3' },
      { id: 'e2', source: 'node_2', target: 'node_4' },
    ]);
    const flow = (stack.flows as Array<Record<string, unknown>>)[0]!;
    delete flow.label;
    for (const node of flow.nodes as Array<Record<string, unknown>>) delete node.label;
    const [finding] = lintFlowPatterns(stack).filter((f) => f.rule === FLOW_DECISION_UNCONDITIONAL_BRANCH);
    expect(finding!.userTextParams).toEqual({ flow: 'meeting_reminder', node: 'node_2', shape: 'none', targets: 'node_3\nnode_4' });
  });

  it('names an approval node and its flow by their labels too', () => {
    const stack = approvalStack([{ type: 'position', value: 'finance_manager' }]);
    const flow = (stack.flows as Array<Record<string, unknown>>)[0]!;
    flow.label = 'Expense approval';
    (flow.nodes as Array<Record<string, unknown>>)[1]!.label = 'Manager review';
    const finding = validateApprovalApprovers(stack).find((f) => f.rule === APPROVAL_APPROVERS_MAY_RESOLVE_EMPTY)!;
    expect(finding.userTextParams).toEqual({ flow: 'Expense approval', node: 'Manager review', slate: 'group', locked: 'yes' });
    expect(findingUserMessage(finding, ['zh-CN'])).toContain('流程“Expense approval”的审批节点“Manager review”');
    // `where` keeps the machine names for `os validate` and logs.
    expect(finding.where).toBe('flow "expense_approval" · node "manager_review"');
  });
});
