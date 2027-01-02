// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
// The contract the object branch's coverage is pinned against (#13835) — see
// the coverage describe block at the foot of this file. `@objectstack/spec` is
// already a runtime dependency of this package, so the pin adds no edge.
import { FLOW_TERMINAL_MESSAGE_KEYS, ObjectTranslationDataSchema, TranslationDataSchema, deriveImplicitPackageBook } from '@objectstack/spec/system';
// The schema the #18441 fold is SIZED against — see the surface pin in that
// block. Same package, already a runtime dependency, so no new edge either.
import { ObjectExtensionSchema } from '@objectstack/spec/data';
import {
  validateTranslationReferences as validateTranslationReferencesUnrecorded,
  TRANSLATION_TARGET_UNKNOWN,
  TRANSLATION_OPTION_KEY_UNKNOWN,
} from './validate-translation-references.js';
import { explainRule } from './rule-explanations.js';
// Real shipped metadata — see the `#5415` describe block for why this is
// imported rather than reduced by hand.
import { Contact } from '../../../examples/app-showcase/src/data/objects/contact.object.js';
import { ContactViews } from '../../../examples/app-showcase/src/ui/views/contact.view.js';
// …and the frozen snapshot of it (#8515), for the one case whose control needs
// a section that has no name.
import { SnapshotContact, SnapshotContactViews } from './showcase-shape.fixtures.js';

// [#22161] Each finding of the two ids is one verdict sentence (plus the
// nearest declared name, when there is one); the reasoning it used to carry is
// the id's `os explain` entry. Every direct call below records what it fired,
// and the last cases in this file hold each recorded verdict to one line of at
// most 200 characters — every firing variant this suite exercises, not a
// chosen few. Run the whole file: those cases read what the cases above fired.
const fired: Array<{ rule: string; message: string; hint: string }> = [];
const validateTranslationReferences: typeof validateTranslationReferencesUnrecorded = (...args) => {
  const findings = validateTranslationReferencesUnrecorded(...args);
  fired.push(...findings);
  return findings;
};

/**
 * ⭐ Severity, re-judged in place (#16310) — ⛔ not deleted.
 *
 * Eight assertions in this file pinned `severity: 'warning'` on
 * `translation-target-unknown`, and that silence was deliberate: the rule's
 * Severity note AS IT THEN STOOD argued that an orphan key was inert — a few
 * bytes and one untranslated string, nothing crashes — so gating on it would
 * have been the over-statement ADR-0072 D1 forbids. ⛔ Do not go looking for
 * that argument in the rule: the same change rewrote the note, which now says
 * the opposite.
 *
 * The reading was measured wrong in the one direction that matters. An orphan
 * key is not inert; it is a confident-looking grep hit, in every locale, for a
 * surface that was deleted — which reads as "this exists and is translated" to
 * the next author, human or AI. Reported-but-unfailable meant a PR that deletes
 * a navigation entry, a form section or a view and leaves its locale keys behind
 * was green on every pipeline on the platform (measured: eight planted orphans
 * moved `os lint --json` from 12/10 to 20/18 findings, `passed: true`, exit 0).
 *
 * So every one of those eight now pins `error`. They are the SAME assertions
 * making the same statement one severity later, and they stay because the
 * severity is exactly what is worth pinning here.
 *
 * ⚠️ The neighbours are untouched on purpose: `translation-option-key-unknown`
 * still pins `warning` (see the "option keys" and "severity is narrow" blocks) —
 * a mis-keyed option names something real and its remedy is a rename, not a
 * deletion.
 */

/** A stack shaped like the HotCRM lead surface: fields, options, a view, an action. */
const leadStack = (translations: unknown[]) => ({
  objects: [
    {
      name: 'crm_lead',
      label: 'Lead',
      fields: {
        name: { type: 'text', label: 'Name' },
        status: {
          type: 'select',
          label: 'Status',
          options: [
            { value: 'planning', label: 'Planning' },
            { value: 'working', label: 'Working' },
          ],
        },
        source: {
          type: 'select',
          label: 'Source',
          options: [
            { value: 'direct_mail', label: 'Direct Mail' },
            { value: 'web', label: 'Web' },
          ],
        },
      },
      fieldGroups: [{ key: 'basics', label: 'Basics' }],
      actions: [{ name: 'convert_lead', label: 'Convert', params: [{ name: 'owner', type: 'lookup' }] }],
    },
  ],
  views: [{ name: 'open_leads', objectName: 'crm_lead', label: 'Open Leads' }],
  translations,
});

describe('validateTranslationReferences — orphan keys', () => {
  it('flags a bundle keyed to a field the object does not declare', () => {
    // The HotCRM instance: `assigned_to`, `budget`, `image_url` outlived the
    // fields they were written for.
    const findings = validateTranslationReferences(
      leadStack([
        {
          'zh-CN': {
            objects: {
              crm_lead: { label: '线索', fields: { assigned_to: { label: '负责人' } } },
            },
          },
        },
      ]),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('error');
    expect(findings[0].rule).toBe(TRANSLATION_TARGET_UNKNOWN);
    expect(findings[0].path).toBe('translations[0]["zh-CN"].objects.crm_lead.fields.assigned_to');
    // [#22161] One remedy line: the verdict's "Did you mean" replaced the declared-field list.
    expect(findings[0].hint).toBe('Point the key at a declared field, or drop it if the field was removed or renamed.');
  });

  it('accepts every key that resolves — fields, options, views, actions, sections', () => {
    const findings = validateTranslationReferences(
      leadStack([
        {
          'zh-CN': {
            objects: {
              crm_lead: {
                label: '线索',
                fields: {
                  name: { label: '名称' },
                  status: { label: '状态', options: { planning: '计划中', working: '进行中' } },
                },
                _views: { open_leads: { label: '未关闭线索' } },
                _actions: { convert_lead: { label: '转换', params: { owner: { label: '负责人' } } } },
                _sections: { basics: { label: '基础信息' } },
              },
            },
          },
        },
      ]),
    );
    expect(findings).toEqual([]);
  });

  it('accepts a form section entry\'s copy keyed by its `field`, and flags an entry no section of that name declares', () => {
    const stack = (sections: unknown) => ({
      ...leadStack([
        {
          'zh-CN': {
            objects: {
              crm_lead: {
                label: '线索',
                _sections: {
                  contact: { label: '联系方式', fields: { name: { label: '您的姓名', placeholder: '张三', helpText: '全名' } } },
                  basics: { fields: { name: { label: 'x' } } },
                },
              },
            },
          },
        },
      ]),
      forms: [{ name: 'crm_lead.web', object: 'crm_lead', type: 'simple', sections }],
    });
    const findings = validateTranslationReferences(stack([
      { name: 'contact', label: 'Contact', fields: [{ field: 'name', label: 'Your name', placeholder: 'Jane', helpText: 'Full' }, 'status'] },
    ]));
    // `contact.fields.name` resolves; `basics` is a `fieldGroups` group, which has no entries.
    expect(findings.map((f) => f.path)).toEqual([
      'translations[0]["zh-CN"].objects.crm_lead._sections.basics.fields.name',
    ]);
    expect(findings[0].severity).toBe('error');
    // A bare field-name entry authors no copy, so its `field` addresses nothing.
    const bare = validateTranslationReferences(stack([{ name: 'contact', label: 'Contact', fields: ['name'] }]));
    expect(bare.map((f) => f.path)).toContain('translations[0]["zh-CN"].objects.crm_lead._sections.contact.fields.name');
  });

  it('does not flag implicit audit/system fields', () => {
    const findings = validateTranslationReferences(
      leadStack([
        { en: { objects: { crm_lead: { label: 'Lead', fields: { created_at: { label: 'Created' } } } } } },
      ]),
    );
    expect(findings).toEqual([]);
  });

  it('[ADR-0159 card ②] a `form` item\'s named section is a `_sections` anchor of the object it binds to', () => {
    // `translateForm` reads a form item's section headings at
    // `objects.<object>._sections.<name>`, as it reads a form view's.
    const stackWithForm = (sectionKey: string) => ({
      ...leadStack([{ 'zh-CN': { objects: { crm_lead: { label: '线索', _sections: { [sectionKey]: { label: '反馈', fields: { name: { label: '称呼' } } } } } } } }]),
      forms: [{ name: 'crm_lead.feedback', object: 'crm_lead', type: 'simple', sections: [{ name: 'feedback', fields: [{ field: 'name' }] }] }],
    });
    expect(validateTranslationReferences(stackWithForm('feedback'))).toEqual([]);
    // CONTROL: the same stack keyed to a section nothing declares is still reported.
    expect(validateTranslationReferences(stackWithForm('feedbacks')).map((f) => f.path)).toEqual([
      'translations[0]["zh-CN"].objects.crm_lead._sections.feedbacks',
    ]);
  });

  it('[ADR-0159 D8] a `form` item\'s own `forms.<name>.sections` node is judged against the sections it names and their entries', () => {
    const FORM = 'crm_lead.feedback';
    const stackWithFormNode = (formKey: string, sectionKey: string, fieldKey: string) => ({
      ...leadStack([{ 'zh-CN': {
        objects: { crm_lead: { label: '线索' } },
        forms: { [formKey]: { label: '反馈', sections: { [sectionKey]: { label: '反馈', fields: { [fieldKey]: { label: '称呼' } } } } } },
      } }]),
      forms: [{ name: FORM, object: 'crm_lead', type: 'simple', sections: [{ name: 'feedback', fields: [{ field: 'name' }, 'status'] }] }],
    });
    const paths = (stack: unknown) => validateTranslationReferences(stack as any).map((f) => [f.rule, f.path]);
    expect(paths(stackWithFormNode(FORM, 'feedback', 'name'))).toEqual([]);
    expect(paths(stackWithFormNode(FORM, 'feedbacks', 'name'))).toEqual([
      [TRANSLATION_TARGET_UNKNOWN, `translations[0]["zh-CN"].forms["${FORM}"].sections.feedbacks`],
    ]);
    // An entry the section does not declare as an entry object: a bare field name authors no copy.
    expect(paths(stackWithFormNode(FORM, 'feedback', 'status'))).toEqual([
      [TRANSLATION_TARGET_UNKNOWN, `translations[0]["zh-CN"].forms["${FORM}"].sections.feedback.fields.status`],
    ]);
    // CONTROL: the node of a form the stack does not author is not judged here.
    expect(paths(stackWithFormNode('crm_lead.elsewhere', 'feedbacks', 'status'))).toEqual([]);
  });

  it('flags an unresolved view / action / section by name', () => {
    const findings = validateTranslationReferences(
      leadStack([
        {
          en: {
            objects: {
              crm_lead: {
                label: 'Lead',
                _views: { all_leads: { label: 'All Leads' } },
                _actions: { mass_update: { label: 'Mass Update' } },
                _sections: { deal_info: { label: 'Deal Information' } },
              },
            },
          },
        },
      ]),
    );
    expect(findings.map((f) => f.path)).toEqual([
      'translations[0].en.objects.crm_lead._views.all_leads',
      'translations[0].en.objects.crm_lead._sections.deal_info',
      'translations[0].en.objects.crm_lead._actions.mass_update',
    ]);
    expect(findings.every((f) => f.severity === 'error')).toBe(true);
  });

  it('flags an action parameter the action does not declare', () => {
    const findings = validateTranslationReferences(
      leadStack([
        {
          en: {
            objects: {
              crm_lead: {
                label: 'Lead',
                _actions: { convert_lead: { label: 'Convert', params: { assignee: { label: 'Assignee' } } } },
              },
            },
          },
        },
      ]),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].path).toBe('translations[0].en.objects.crm_lead._actions.convert_lead.params.assignee');
    expect(findings[0].hint).toBe('Match the key to a declared param `name`, or drop it.');
  });
});

describe('validateTranslationReferences — nested conditional validation branches (#14700)', () => {
  // Mirrors the card's own fixture: `demo_account` with one `conditional`
  // rule whose `then` / `otherwise` are each a full, named rule.
  const conditionalStack = (validations: unknown[], objectNode: Record<string, unknown>) => ({
    objects: [
      {
        name: 'demo_account',
        label: 'Account',
        fields: {
          status: { type: 'select', label: 'Status' },
          churn_reason: { type: 'text', label: 'Churn reason' },
        },
        validations,
      },
    ],
    translations: [{ 'zh-CN': { objects: { demo_account: objectNode } } }],
  });

  const churnConsistencyRule = {
    type: 'conditional',
    name: 'churn_reason_consistency',
    message: 'Churn reason must match the account state.',
    when: "record.status == 'churned'",
    then: {
      type: 'script',
      name: 'churn_reason_present',
      message: 'A churned account needs a churn reason.',
      condition: 'record.churn_reason == null',
    },
    otherwise: {
      type: 'script',
      name: 'churn_reason_absent',
      message: 'A non-churned account must not carry a churn reason.',
      condition: 'record.churn_reason != null',
    },
  };

  it('accepts bundle entries for both branch names and the wrapper name at once', () => {
    // Before the fix, this reported `translation-target-unknown` on BOTH
    // branch keys — the card's own measurement — because the flat walk over
    // `obj.validations` never descended into `then` / `otherwise`, even
    // though `checkConditional` / `authoredRuleMessage` address the branch by
    // exactly this name at runtime.
    const findings = validateTranslationReferences(
      conditionalStack([churnConsistencyRule], {
        _validations: {
          // The wrapper's own message is never rendered by `checkConditional`
          // (#14518 keeps a bundle entry for it anyway, deliberately, so the
          // bundle mirrors the declared rule set 1:1).
          churn_reason_consistency: { message: 'Wrapper message (never rendered)' },
          churn_reason_present: { message: '流失账户需要填写流失原因。' },
          churn_reason_absent: { message: '未流失账户不应填写流失原因。' },
        },
      }),
    );
    expect(findings).toEqual([]);
  });

  it('still flags a bundle entry naming no rule at any depth — real orphans stay caught', () => {
    const findings = validateTranslationReferences(
      conditionalStack([churnConsistencyRule], {
        _validations: {
          churn_reason_present: { message: '流失账户需要填写流失原因。' },
          churn_reason_absent: { message: '未流失账户不应填写流失原因。' },
          churn_reason_ghost: { message: 'Nothing declares this.' },
        },
      }),
    );
    expect(findings.map((f) => f.path)).toEqual([
      'translations[0]["zh-CN"].objects.demo_account._validations.churn_reason_ghost',
    ]);
    expect(findings[0].rule).toBe(TRANSLATION_TARGET_UNKNOWN);
  });

  it('descends through a branch that is itself a nested conditional', () => {
    const outerGate = {
      type: 'conditional',
      name: 'outer_gate',
      message: 'outer',
      when: "record.status == 'churned'",
      then: {
        type: 'conditional',
        name: 'inner_gate',
        message: 'inner',
        when: 'record.churn_reason != null',
        then: {
          type: 'script',
          name: 'innermost_rule',
          message: 'deepest branch of all',
          condition: 'true',
        },
      },
    };
    const findings = validateTranslationReferences(
      conditionalStack([outerGate], { _validations: { innermost_rule: { message: '最深层的分支。' } } }),
    );
    expect(findings).toEqual([]);
  });

  it('skips an unnamed branch, same as an unnamed top-level rule already was (#14253)', () => {
    const gateWithUnnamedBranch = {
      type: 'conditional',
      name: 'gate',
      message: 'gate',
      when: "record.status == 'churned'",
      then: { type: 'script', message: 'has no name', condition: 'true' },
    };
    const findings = validateTranslationReferences(
      conditionalStack([gateWithUnnamedBranch], { _validations: { gate: { message: '门。' } } }),
    );
    expect(findings).toEqual([]);
  });
});

describe('validateTranslationReferences — the severity split is narrow (#16310)', () => {
  /**
   * The gating claim, pinned from the consumer's side rather than from the
   * rule's: a consumer selects this rule by its EXACT id, because the id is the
   * bare string the registry publishes — no namespace, and none added here (the
   * id shape was ruled out of scope: a namespace for this one rule would make it
   * the sixth prefixed id among 200 exported rule-id constants, or a migration
   * across two producers). So the two things a gate needs are the id string and
   * the severity, and both are asserted here together.
   */
  it('raises `translation-target-unknown` at `error`, selectable by its exact id', () => {
    const findings = validateTranslationReferences(
      leadStack([
        { 'zh-CN': { objects: { crm_lead: { fields: { assigned_to: { label: '负责人' } } } } } },
      ]),
    );
    const selected = findings.filter((f) => f.rule === 'translation-target-unknown');
    expect(selected).toHaveLength(1);
    expect(selected[0].severity).toBe('error');
    // The id is the literal a consumer's filter can be written against — the
    // constant and the wire string are the same value, asserted both ways so a
    // rename cannot pass this test by moving the constant alone.
    expect(TRANSLATION_TARGET_UNKNOWN).toBe('translation-target-unknown');
  });

  /**
   * ⛔ The promotion is ONE rule's, not "every warning becomes an error". The
   * sibling raised by the very same function keeps `warning`, so a tree whose
   * only translation defect is a mis-keyed option is unchanged — same finding,
   * same severity, same exit code as before.
   */
  it('leaves `translation-option-key-unknown` at `warning`', () => {
    const findings = validateTranslationReferences(
      leadStack([
        {
          'zh-CN': {
            objects: {
              crm_lead: { fields: { source: { label: '来源', options: { 'direct-mail': '直邮' } } } },
            },
          },
        },
      ]),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(TRANSLATION_OPTION_KEY_UNKNOWN);
    expect(findings[0].severity).toBe('warning');
  });

  /** The negative control: a clean bundle still reports nothing, of any severity. */
  it('reports nothing on a bundle whose every key resolves', () => {
    const findings = validateTranslationReferences(
      leadStack([
        {
          'zh-CN': {
            objects: {
              crm_lead: { label: '线索', fields: { name: { label: '名称' } } },
            },
          },
        },
      ]),
    );
    expect(findings).toEqual([]);
  });
});

describe('validateTranslationReferences — option keys', () => {
  it('flags an option key that is a near-miss of the stored value', () => {
    // The HotCRM instance: `direct-mail` for the value `direct_mail`.
    const findings = validateTranslationReferences(
      leadStack([
        {
          'zh-CN': {
            objects: {
              crm_lead: {
                label: '线索',
                fields: { source: { label: '来源', options: { 'direct-mail': '直邮' } } },
              },
            },
          },
        },
      ]),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(TRANSLATION_OPTION_KEY_UNKNOWN);
    expect(findings[0].path).toBe(
      'translations[0]["zh-CN"].objects.crm_lead.fields.source.options.direct-mail',
    );
    expect(findings[0].message).toContain('Did you mean "direct_mail"?');
    expect(findings[0].hint).toContain('Declared values: direct_mail, web.');
  });

  it('flags an option key that is a value from a different vocabulary', () => {
    // The other HotCRM instance: `planned` where the field's value is `planning`.
    const findings = validateTranslationReferences(
      leadStack([
        {
          'zh-CN': {
            objects: {
              crm_lead: { label: '线索', fields: { status: { label: '状态', options: { planned: '计划中' } } } },
            },
          },
        },
      ]),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(TRANSLATION_OPTION_KEY_UNKNOWN);
    expect(findings[0].hint).toContain('Declared values: planning, working.');
  });

  it('names the value when the key is the display label', () => {
    const findings = validateTranslationReferences(
      leadStack([
        {
          'zh-CN': {
            objects: {
              crm_lead: { label: '线索', fields: { source: { label: '来源', options: { 'Direct Mail': '直邮' } } } },
            },
          },
        },
      ]),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].message).toContain('keyed by the DISPLAY LABEL');
    expect(findings[0].hint).toBe('Rename the key to "direct_mail".');
  });

  it('flags an option map on a field that declares no options', () => {
    const findings = validateTranslationReferences(
      leadStack([
        {
          en: {
            objects: {
              crm_lead: { label: 'Lead', fields: { name: { label: 'Name', options: { a: 'A' } } } },
            },
          },
        },
      ]),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(TRANSLATION_OPTION_KEY_UNKNOWN);
    expect(findings[0].message).toContain('declares no `options` at all');
  });

  it('accepts the legacy option shapes the extractor also tolerates', () => {
    const stack = {
      objects: [
        {
          name: 'crm_lead',
          fields: {
            record_map: { type: 'select', options: { open: 'Open', closed: 'Closed' } },
            bare_values: { type: 'select', options: ['open', 'closed'] },
          },
        },
      ],
      translations: [
        {
          en: {
            objects: {
              crm_lead: {
                label: 'Lead',
                fields: {
                  record_map: { options: { open: 'Open' } },
                  bare_values: { options: { closed: 'Closed' } },
                },
              },
            },
          },
        },
      ],
    };
    expect(validateTranslationReferences(stack)).toEqual([]);
  });
});

describe('validateTranslationReferences — cross-package objects (§4 ladder)', () => {
  const bundleFor = (objectName: string) => [
    {
      'zh-CN': {
        objects: {
          [objectName]: { label: '用户', fields: { some_field_we_cannot_see: { label: '字段' } } },
        },
      },
    },
  ];

  it('skips a registered platform object wholly — its fields are not visible from here', () => {
    expect(
      validateTranslationReferences({ objects: [], translations: bundleFor('sys_user') }),
    ).toEqual([]);
  });

  it('warns on a platform-prefixed name no package registers', () => {
    const findings = validateTranslationReferences({
      objects: [],
      translations: bundleFor('sys_approval_process'),
    });
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('error');
    expect(findings[0].message).toContain('platform namespace');
    // The object key is reported once; its subtree is not half-checked.
    expect(findings[0].path).toBe('translations[0]["zh-CN"].objects.sys_approval_process');
  });

  it('warns once on an unprefixed unknown object, without walking its subtree', () => {
    const findings = validateTranslationReferences({
      objects: [{ name: 'todo_task', fields: { title: { type: 'text' } } }],
      translations: bundleFor('task'),
    });
    expect(findings).toHaveLength(1);
    expect(findings[0].path).toBe('translations[0]["zh-CN"].objects.task');
    expect(findings[0].message).toContain('Did you mean "todo_task"?');
  });

  // #14577 — the namespace-segment pre-pass stays rule-local (it is knowledge
  // about how this stack prefixes object names, not the shared helper's
  // business), but a miss now falls through to `suggestName` (#14268) instead
  // of a private Levenshtein copy. "amountsummary" is not a `_`-segment match
  // for "amount" (no underscore boundary), so the segment pre-pass misses;
  // `suggestName`'s containment scan still catches it — 7 edits apart, far
  // outside the `max(2, floor(len/3))` budget the private copy was bound by.
  it('falls through to suggestName (containment) when the namespace-segment pre-pass misses', () => {
    const findings = validateTranslationReferences({
      objects: [{ name: 'amountsummary', fields: { total: { type: 'number' } } }],
      translations: bundleFor('amount'),
    });
    expect(findings).toHaveLength(1);
    expect(findings[0].message).toContain('Did you mean "amountsummary"?');
  });
});

describe('validateTranslationReferences — a PRESENT non-array `packages` (#20206, ruling A on #15293 `5634034754`)', () => {
  // `packages` is declared array-or-absent (ADR-0130 D4), never map-or-array.
  // This rule reads it through the three internal carriers `object-graph.ts`'s
  // `packagesOf` now serves (contributed nav, object extensions, and every
  // artifact-provided collection) — all three now refuse instead of silently
  // reading the malformed value as "no packages". `artifactProvidedRecords`
  // ('objects') runs first inside `buildUniverse`, so that is the carrier this
  // pin observes throwing; the read itself is pinned exhaustively, once, in
  // `object-graph.test.ts` (the shared function all three now call).
  // A bundle is required — `validateTranslationReferences` returns before ever
  // calling `buildUniverse` (and therefore before reading `packages` at all)
  // when `stack.translations` is empty, exactly like the exemptions below.
  const oneBundle = [{ 'zh-CN': { objects: {} } }];

  it('refuses instead of silently treating it as absent', () => {
    for (const packages of [{}, 0, 'x', { a: { manifest: {} } }, null]) {
      expect(() => validateTranslationReferences({ objects: [], translations: oneBundle, packages })).toThrow(
        expect.objectContaining({ code: 'INVALID_ARTIFACT_PACKAGES', status: 422 }),
      );
    }
  });

  // [ruling A on #19926, `5805260775`] `null` moved from the control above
  // into the refusal set in rework round 1: it is present, not absent.
  it('CONTROL — only an absent (`undefined`) `packages` stays silent', () => {
    expect(validateTranslationReferences({ objects: [], translations: oneBundle })).toEqual([]);
    expect(validateTranslationReferences({ objects: [], translations: oneBundle, packages: undefined })).toEqual([]);
  });
});

describe('validateTranslationReferences — apps, dashboards, global actions', () => {
  const stack = {
    objects: [{ name: 'crm_lead', fields: { name: { type: 'text' } } }],
    actions: [
      { name: 'export_csv', label: 'Export' },
      { name: 'convert_lead', label: 'Convert', objectName: 'crm_lead' },
    ],
    apps: [
      {
        name: 'crm_app',
        navigation: [
          { id: 'group_sales', type: 'group', children: [{ id: 'nav_leads', type: 'object', objectName: 'crm_lead' }] },
        ],
      },
    ],
    dashboards: [
      {
        name: 'pipeline_dashboard',
        widgets: [{ id: 'pipeline_by_stage' }],
        header: { actions: [{ label: 'Refresh', actionUrl: '/refresh' }] },
      },
    ],
  };

  it('accepts app / navigation / dashboard / widget / header-action keys that resolve', () => {
    const findings = validateTranslationReferences({
      ...stack,
      translations: [
        {
          en: {
            apps: { crm_app: { label: 'CRM', navigation: { group_sales: { label: 'Sales' } } } },
            dashboards: {
              pipeline_dashboard: {
                label: 'Pipeline',
                widgets: { pipeline_by_stage: { title: 'By Stage' } },
                actions: { '/refresh': { label: 'Refresh' } },
              },
            },
            globalActions: { export_csv: { label: 'Export' } },
          },
        },
      ],
    });
    expect(findings).toEqual([]);
  });

  it('flags an app name, a navigation id, and a widget id that do not resolve', () => {
    const findings = validateTranslationReferences({
      ...stack,
      translations: [
        {
          en: {
            apps: { crm: { label: 'CRM' } },
            dashboards: { pipeline_dashboard: { widgets: { revenue_gauge: { title: 'Revenue' } } } },
          },
        },
      ],
    });
    expect(findings.map((f) => f.path)).toEqual([
      'translations[0].en.apps.crm',
      'translations[0].en.dashboards.pipeline_dashboard.widgets.revenue_gauge',
    ]);
    expect(findings[0].message).toContain('Did you mean "crm_app"?');
  });

  it('tells an object-bound action filed under globalActions where it belongs', () => {
    const findings = validateTranslationReferences({
      ...stack,
      translations: [{ en: { globalActions: { convert_lead: { label: 'Convert' } } } }],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0].message).toContain('objects.crm_lead._actions.convert_lead');
    expect(findings[0].hint).toContain('Move these keys under');
  });
});

/**
 * Navigation CONTRIBUTED into an app by another package (#18203).
 *
 * `manifest.navigationContributions` (ADR-0029 D7) injects nav items into an
 * app the contributing package does not own. Those items are NOT in the target
 * app's `navigation` array, so a universe built from that array alone reports
 * every locale key for them as naming an item "which app X does not declare" —
 * with the advice *"Match the key to the navigation item's `id`, or drop it"*.
 *
 * ⚠️ That advice DELETES a translation the runtime honours. Measured downstream
 * on `objectstack-ai/hotcrm` `be11c07`: five contributed items, 15 findings
 * (5 × 3 non-default locales), while `GET /api/v1/meta/app?id=crm_enterprise`
 * returns all five WITH their `zh-CN` labels resolved from the app's own pack.
 *
 * The three `group` cases below are the load-bearing ones, and they are why the
 * universe can be a union rather than a re-implementation of the runtime fold:
 * `SchemaRegistry.applyNavContributions` PUSHES the items in every branch — into
 * the resolved group, or at the app top level when the group id names nothing
 * (which is a diagnostic, never a refusal; see `NavigationContributionSchema`'s
 * header). The fold chooses WHERE an item lands, never WHETHER. So a rule that
 * only asks "is this id addressable?" cannot diverge from the fold, and pinning
 * all three placements here is what keeps that true.
 */
describe('validateTranslationReferences — contributed navigation (#18203)', () => {
  /** Package `com.example.crm-core` owns the app; package `com.example.crm-service` contributes into it. */
  const contributedArtifact = (contributions: unknown[]) => ({
    packages: [
      {
        manifest: {
          id: 'com.example.crm-core',
          apps: [
            {
              name: 'crm_enterprise',
              navigation: [
                { id: 'group_sales', type: 'group', children: [{ id: 'nav_leads', type: 'object', objectName: 'crm_lead' }] },
                { id: 'group_service', type: 'group', children: [] },
              ],
            },
          ],
        },
      },
      { manifest: { id: 'com.example.crm-service', navigationContributions: contributions } },
    ],
    objects: [{ name: 'crm_lead', fields: { name: { type: 'text' } } }],
    apps: [
      {
        name: 'crm_enterprise',
        navigation: [
          { id: 'group_sales', type: 'group', children: [{ id: 'nav_leads', type: 'object', objectName: 'crm_lead' }] },
          { id: 'group_service', type: 'group', children: [] },
        ],
      },
    ],
  });

  const localeKeys = (...navIds: string[]) => [
    {
      'zh-CN': {
        apps: {
          crm_enterprise: {
            label: '企业版 CRM',
            navigation: Object.fromEntries(navIds.map((id) => [id, { label: id }])),
          },
        },
      },
    },
  ];

  it('accepts a locale key for an item contributed into a group the app DOES declare', () => {
    const findings = validateTranslationReferences({
      ...contributedArtifact([
        { app: 'crm_enterprise', group: 'group_service', priority: 100, items: [{ id: 'nav_case', type: 'object', objectName: 'crm_case' }] },
      ]),
      translations: localeKeys('nav_case'),
    });
    expect(findings).toEqual([]);
  });

  it('accepts one contributed into a group the app does NOT declare — the fold relocates, it does not drop', () => {
    const findings = validateTranslationReferences({
      ...contributedArtifact([
        { app: 'crm_enterprise', group: 'group_nonexistent', items: [{ id: 'nav_knowledge', type: 'object', objectName: 'crm_kb' }] },
      ]),
      translations: localeKeys('nav_knowledge'),
    });
    expect(findings).toEqual([]);
  });

  it('accepts one contributed with no `group` at all — appended at the app top level', () => {
    const findings = validateTranslationReferences({
      ...contributedArtifact([
        { app: 'crm_enterprise', items: [{ id: 'nav_service_dashboard', type: 'dashboard' }] },
      ]),
      translations: localeKeys('nav_service_dashboard'),
    });
    expect(findings).toEqual([]);
  });

  it('accepts a CHILD of a contributed group — contributed items carry subtrees', () => {
    const findings = validateTranslationReferences({
      ...contributedArtifact([
        {
          app: 'crm_enterprise',
          group: 'group_service',
          items: [{ id: 'nav_reports', type: 'group', children: [{ id: 'nav_report_sla', type: 'report' }] }],
        },
      ]),
      translations: localeKeys('nav_reports', 'nav_report_sla'),
    });
    expect(findings).toEqual([]);
  });

  it('accepts the whole HotCRM set — the five items #18203 measured as 15 findings', () => {
    const items = ['nav_case', 'nav_knowledge', 'nav_service_dashboard', 'nav_my_cases', 'nav_report_sla'];
    const findings = validateTranslationReferences({
      ...contributedArtifact([
        { app: 'crm_enterprise', group: 'group_service', priority: 100, items: items.map((id) => ({ id, type: 'object' })) },
      ]),
      translations: localeKeys(...items),
    });
    expect(findings).toEqual([]);
  });

  /**
   * ⭐ The control. Widening a universe trades a false positive for a blind spot
   * unless the genuine orphan still reports — so the same stack, one key that
   * NOTHING contributes, has to stay an error with its id and severity intact.
   */
  it('still reports a genuinely unknown navigation id, at `error`, with the rule id', () => {
    const findings = validateTranslationReferences({
      ...contributedArtifact([
        { app: 'crm_enterprise', group: 'group_service', items: [{ id: 'nav_case', type: 'object' }] },
      ]),
      translations: localeKeys('nav_case', 'nav_deleted_surface'),
    });
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      rule: TRANSLATION_TARGET_UNKNOWN,
      severity: 'error',
      path: 'translations[0]["zh-CN"].apps.crm_enterprise.navigation.nav_deleted_surface',
    });
    expect(findings[0].message).toContain('which app "crm_enterprise" does not declare');
    // The contributed id joins the population that resolves: `nav_case` drew
    // no finding beside the orphan. [#22161] The fix line no longer lists it.
    expect(findings[0].hint).toBe("Match the key to the navigation item's `id`, or drop it.");
  });

  /**
   * A contribution is aimed at ONE app (`NavigationContributionSchema.app`), so
   * it may not make its ids addressable under a different one — otherwise the
   * widening would silence every app in an artifact at once.
   */
  it('does NOT accept a key under app A for an item contributed into app B', () => {
    const findings = validateTranslationReferences({
      ...contributedArtifact([
        { app: 'other_app', group: 'group_service', items: [{ id: 'nav_case', type: 'object' }] },
      ]),
      translations: localeKeys('nav_case'),
    });
    expect(findings).toHaveLength(1);
    expect(findings[0].path).toBe('translations[0]["zh-CN"].apps.crm_enterprise.navigation.nav_case');
  });

  /**
   * The single-package shape. A project that is one `defineStack` carries no
   * `packages[]`; its contributions sit on the stack's own top-level
   * `manifest` (`StackSchema.manifest`). `os validate` judges exactly this
   * shape, so reading only the artifact form would leave the fast inner-loop
   * command reporting the false positive the build no longer does.
   */
  it('reads contributions off the stack\'s own top-level `manifest` when there is no `packages[]`', () => {
    const findings = validateTranslationReferences({
      manifest: {
        id: 'com.example.crm-service',
        navigationContributions: [
          { app: 'crm_enterprise', group: 'group_service', items: [{ id: 'nav_case', type: 'object' }] },
        ],
      },
      apps: [{ name: 'crm_enterprise', navigation: [{ id: 'group_service', type: 'group', children: [] }] }],
      translations: localeKeys('nav_case'),
    });
    expect(findings).toEqual([]);
  });

  /**
   * The per-PACKAGE leg of `os build` (`compile.ts` step 3b-ii) hands each
   * package its OWN body as the stack and the artifact's `packages[]` as
   * resolution context (`packageBodyAsStack`, #16611). The app-owning package
   * carries the translations and none of the contributions, so this is the
   * shape in which the false positive actually reached the HotCRM author —
   * the union run above it de-duplicates, so a fix that only worked on the
   * union would leave this leg reporting it alone.
   */
  it('accepts the key in the per-package leg, where the app owner declares no contribution itself', () => {
    const artifactPackages = [
      { manifest: { id: 'com.example.crm-core', apps: [{ name: 'crm_enterprise', navigation: [{ id: 'group_service', type: 'group', children: [] }] }] } },
      {
        manifest: {
          id: 'com.example.crm-service',
          navigationContributions: [
            { app: 'crm_enterprise', group: 'group_service', items: [{ id: 'nav_case', type: 'object' }] },
          ],
        },
      },
    ];
    const ownerBody = {
      id: 'com.example.crm-core',
      apps: [{ name: 'crm_enterprise', navigation: [{ id: 'group_service', type: 'group', children: [] }] }],
      translations: localeKeys('nav_case'),
    };
    // `packageBodyAsStack(body, entries)` — the body IS its own manifest.
    const findings = validateTranslationReferences({ ...ownerBody, manifest: ownerBody, packages: artifactPackages });
    expect(findings).toEqual([]);
  });
});

/**
 * ⭐ #18441 — the same class as the contributed-navigation block above, one
 * collection over: `objectExtensions[]` is the DECLARED cross-package
 * field-injection surface (canonical target key `extend`), and the fields it
 * carries never enter the target object's own `fields` declaration —
 * `ObjectQL.registerApp` registers the extension as its own `'extend'` layer
 * and the registry merges the layers on read.
 *
 * So a universe built from `stack.objects` alone reported the locale key for a
 * CORRECTLY injected field as an orphan, at `error`, in the same words as a
 * real typo. That indistinguishability is the defect, not the count: measured
 * on the probe stack below, the correct key and a `zzz_gone` typo each produced
 * exactly one finding whose rule, severity, message and remedy ("Point the key
 * at a declared field, or drop it") differed only in the field name — so the
 * author who extended the object correctly was told their correct key was
 * wrong, and the run FAILED on it.
 *
 * Both halves are pinned here: the injected names resolve, and every control
 * still fires. ⛔ The fold is exactly two rungs wide because the schema is —
 * see the last case in this block, which pins that surface against drift.
 */
describe('validateTranslationReferences — objectExtensions-injected surfaces (#18441)', () => {
  /**
   * The #18441 probe stack: `crm_lead` declares `name`; `sla_tier` and the
   * `sla_required` rule arrive through an extension aimed at it.
   */
  const extendedLead = (objectNode: Record<string, unknown>) => ({
    objects: [{ name: 'crm_lead', label: 'Lead', fields: { name: { type: 'text', label: 'Name' } } }],
    objectExtensions: [
      {
        extend: 'crm_lead',
        fields: { sla_tier: { type: 'text', label: 'SLA Tier' } },
        validations: [
          {
            name: 'sla_required',
            type: 'cross_field',
            message: 'An SLA tier is required once a due date is set',
            condition: 'record.sla_tier != null',
            fields: ['sla_tier'],
          },
        ],
      },
    ],
    translations: [{ 'zh-CN': { objects: { crm_lead: objectNode } } }],
  });

  it('accepts a locale key for a field an extension injects', () => {
    const findings = validateTranslationReferences(
      extendedLead({ label: '线索', fields: { sla_tier: { label: 'SLA 等级' } } }),
    );
    expect(findings).toEqual([]);
  });

  /**
   * ⭐ The control — and the reading that graded this card a bug. Widening a
   * universe trades a false positive for a blind spot unless the genuine
   * orphan still reports, so the same stack with one key nothing declares has
   * to stay an `error` with its rule id intact.
   */
  it('still reports a genuinely undeclared field on the same stack, at `error`', () => {
    const findings = validateTranslationReferences(extendedLead({ fields: { zzz_gone: { label: '没了' } } }));
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      rule: TRANSLATION_TARGET_UNKNOWN,
      severity: 'error',
      path: 'translations[0]["zh-CN"].objects.crm_lead.fields.zzz_gone',
    });
    // [#22161] The fix line no longer enumerates the population; that the
    // injected name resolves is the next case's silent half.
    expect(findings[0].hint).toBe('Point the key at a declared field, or drop it if the field was removed or renamed.');
  });

  it('separates the two directions on ONE bundle — the injected key is silent, the typo is not', () => {
    const findings = validateTranslationReferences(
      extendedLead({ fields: { sla_tier: { label: 'SLA 等级' }, zzz_gone: { label: '没了' } } }),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].path).toBe('translations[0]["zh-CN"].objects.crm_lead.fields.zzz_gone');
  });

  it('accepts a `_validations` key for a rule an extension merges in', () => {
    const findings = validateTranslationReferences(
      extendedLead({ _validations: { sla_required: { message: 'SLA 等级为必填' } } }),
    );
    expect(findings).toEqual([]);
  });

  it('still reports a `_validations` key naming no rule at any layer', () => {
    const findings = validateTranslationReferences(
      extendedLead({ _validations: { zzz_rule: { message: '没了' } } }),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      severity: 'error',
      path: 'translations[0]["zh-CN"].objects.crm_lead._validations.zzz_rule',
    });
    expect(findings[0].hint).toBe("Match the key to the rule's `name`, or drop it if the rule was renamed or removed.");
  });

  /**
   * The per-PACKAGE leg (`packageBodyAsStack`, #16611). Here the package that
   * OWNS the object carries the translations and declares no extension itself,
   * so the injected name is only readable through the artifact's own
   * `packages[]`. Without that carrier the union leg would accept this key and
   * the per-package leg would report it alone — one key, two verdicts.
   */
  it('reads an extension declared by a SIBLING package of the same artifact', () => {
    const ownerBody = {
      id: 'com.example.crm-core',
      objects: [{ name: 'crm_lead', fields: { name: { type: 'text' } } }],
      translations: [{ 'zh-CN': { objects: { crm_lead: { fields: { sla_tier: { label: 'SLA 等级' } } } } } }],
    };
    const artifactPackages = [
      { manifest: ownerBody },
      {
        manifest: {
          id: 'com.example.crm-service',
          objectExtensions: [{ extend: 'crm_lead', fields: { sla_tier: { type: 'text' } } }],
        },
      },
    ];
    const findings = validateTranslationReferences({
      ...ownerBody,
      manifest: ownerBody,
      packages: artifactPackages,
    });
    expect(findings).toEqual([]);
  });

  /**
   * Rung 2b of the §4 ladder. An extension exists to reach an object ANOTHER
   * package owns, so the target is routinely one this stack does not define —
   * and then the owner's field set is no more visible here than a platform
   * object's. The object key resolves (the extension is proof the stack means
   * that name) and the subtree is skipped WHOLLY, for rung 2's reason.
   */
  describe('rung 2b — an extension target this stack does not define', () => {
    const contributorStack = (bundleObjects: Record<string, unknown>) => ({
      objects: [{ name: 'svc_ticket', fields: { name: { type: 'text' } } }],
      objectExtensions: [{ extend: 'crm_lead', fields: { sla_tier: { type: 'text' } } }],
      translations: [{ 'zh-CN': { objects: bundleObjects } }],
    });

    it('accepts the object key, and judges nothing under it', () => {
      const findings = validateTranslationReferences(
        contributorStack({
          // `name` is the OWNER's field and `sla_tier` the injected one: from
          // here the two are indistinguishable, which is why neither is judged.
          crm_lead: { label: '线索', fields: { sla_tier: { label: 'SLA 等级' }, name: { label: '名称' } } },
        }),
      );
      expect(findings).toEqual([]);
    });

    /** ⭐ The control: 2b resolves the names an extension NAMES, not a path. */
    it('still reports an object neither defined nor extended, on the same stack', () => {
      const findings = validateTranslationReferences(
        contributorStack({
          crm_lead: { fields: { sla_tier: { label: 'SLA 等级' } } },
          zzz_nothing: { label: '没了' },
        }),
      );
      expect(findings).toHaveLength(1);
      expect(findings[0]).toMatchObject({
        rule: TRANSLATION_TARGET_UNKNOWN,
        severity: 'error',
        path: 'translations[0]["zh-CN"].objects.zzz_nothing',
      });
    });

    it('an extension entry with no `extend` makes nothing addressable', () => {
      const findings = validateTranslationReferences({
        objects: [{ name: 'svc_ticket', fields: { name: { type: 'text' } } }],
        objectExtensions: [{ fields: { sla_tier: { type: 'text' } } }],
        translations: [{ 'zh-CN': { objects: { crm_lead: { fields: { sla_tier: { label: 'x' } } } } } }],
      });
      expect(findings).toHaveLength(1);
      expect(findings[0].path).toBe('translations[0]["zh-CN"].objects.crm_lead');
    });
  });

  /**
   * [ADR-0146 D10] The third rung an extension reaches: the base's paired
   * `.custom` package declares the target's whole field arrangement
   * (`fieldGroups`), and `fieldGroups[].key` is the `_sections` anchor
   * (ADR-0085), so a group that arrangement brings is addressable. A section
   * no group of the object or of an extension declares is still an orphan.
   */
  it('accepts a `_sections` key for a group an extension\'s `fieldGroups` brings, and still reports one nobody declares', () => {
    const stack = (sections: Record<string, unknown>) => ({
      objects: [{ name: 'crm_lead', label: 'Lead', fields: { name: { type: 'text', label: 'Name' } } }],
      objectExtensions: [
        { extend: 'crm_lead', fieldGroups: [{ key: 'reach', label: 'Reach', fields: ['name'] }] },
      ],
      translations: [{ 'zh-CN': { objects: { crm_lead: { _sections: sections } } } }],
    });
    expect(validateTranslationReferences(stack({ reach: { label: '联系方式' } }))).toEqual([]);
    expect(validateTranslationReferences(stack({ zzz_gone: { label: 'x' } })).map((f) => f.path)).toEqual([
      'translations[0]["zh-CN"].objects.crm_lead._sections.zzz_gone',
    ]);
  });

  /**
   * [#40925] A group a `place` entry adds is a section anchor too: the
   * registry splices it into the target's served `fieldGroups` and the console
   * titles it from `_sections.<key>.label`. Read with `packages[]` (an app
   * extending another package's object, the case the card names) and at the
   * stack's top level; a placement on a target that declares no `fieldGroups`
   * keeps its key accepted, as a list placement's does. The control: a
   * section neither the target nor any placement declares is still reported.
   */
  describe('a group an extension places (`place[].group.key`)', () => {
    const target = {
      name: 'crm_lead',
      label: 'Lead',
      fields: { name: { type: 'text', label: 'Name' } },
      fieldGroups: [{ key: 'basics', label: 'Basics' }],
    };
    const extension = {
      extend: 'crm_lead',
      fields: { sla_tier: { type: 'text', label: 'SLA tier' } },
      place: [{ group: { key: 'placed_g', label: 'Service level', fields: ['sla_tier'] }, after: 'basics' }],
    };
    const sections = (keys: string[]) => Object.fromEntries(keys.map((key) => [key, { label: 'x' }]));
    const topLevel = (keys: string[], obj: Record<string, unknown> = target) => ({
      objects: [obj],
      objectExtensions: [extension],
      translations: [{ 'zh-CN': { objects: { crm_lead: { _sections: sections(keys) } } } }],
    });
    const packaged = (keys: string[]) => ({
      objects: [target],
      packages: [
        { manifest: { id: 'com.acme.crm', objects: [target] } },
        { manifest: { id: 'com.acme.sla', objectExtensions: [extension] } },
      ],
      translations: [{ 'zh-CN': { objects: { crm_lead: { _sections: sections(keys) } } } }],
    });

    it('accepts it at the stack top level, and still reports a section nobody declares', () => {
      expect(validateTranslationReferences(topLevel(['basics', 'placed_g']))).toEqual([]);
      expect(validateTranslationReferences(topLevel(['placed_g', 'zzz_gone'])).map((f) => f.path)).toEqual([
        'translations[0]["zh-CN"].objects.crm_lead._sections.zzz_gone',
      ]);
    });

    it('accepts it when the extension comes from another entry of `packages[]`', () => {
      expect(validateTranslationReferences(packaged(['placed_g']))).toEqual([]);
      expect(validateTranslationReferences(packaged(['placed_g', 'zzz_gone'])).map((f) => f.path)).toEqual([
        'translations[0]["zh-CN"].objects.crm_lead._sections.zzz_gone',
      ]);
    });

    it('accepts it on a target that declares no `fieldGroups`, as a list placement\'s key is', () => {
      const { fieldGroups: _omitted, ...bare } = target;
      expect(validateTranslationReferences(topLevel(['placed_g'], bare))).toEqual([]);
    });
  });

  /**
   * ⛔ The fold reaches `fields.*`, `_validations.*` and the `_sections` of a
   * `fieldGroups` arrangement or of a group a `place` entry adds (#40925),
   * and no other rung, because `ObjectExtensionSchema` reaches no further: an
   * author cannot contribute a view, a filter-preset tab or an action through
   * an extension at all, and a section that neither its `fieldGroups` nor its
   * `place` groups declare is not one either, so a key for one is an orphan
   * exactly as it was.
   */
  it('folds no other rung — an extended object still reports its ghost view, section, tab and action', () => {
    const findings = validateTranslationReferences(
      extendedLead({
        _views: { zzz_board: { label: 'x' } },
        _sections: { zzz_sla: { label: 'x' } },
        _tabs: { zzz_breached: { label: 'x' } },
        _actions: { zzz_escalate: { label: 'x' } },
      }),
    );
    expect(findings.map((f) => f.path)).toEqual([
      'translations[0]["zh-CN"].objects.crm_lead._views.zzz_board',
      'translations[0]["zh-CN"].objects.crm_lead._sections.zzz_sla',
      'translations[0]["zh-CN"].objects.crm_lead._tabs.zzz_breached',
      'translations[0]["zh-CN"].objects.crm_lead._actions.zzz_escalate',
    ]);
  });

  /**
   * …and the pin that keeps the sentence above true. The fold is sized against
   * the SCHEMA, so if `ObjectExtensionSchema` ever accepts one of these keys,
   * this fails here rather than leaving the rule reporting correct keys for a
   * surface that has started to exist. Both arms are asserted, so the refusal
   * reading is not a dead instrument: the keys the fold DOES read parse.
   */
  it('pins the extension key surface the fold is sized against', () => {
    const refusedByName = (key: string): boolean => {
      const parsed = ObjectExtensionSchema.safeParse({ extend: 'crm_lead', [key]: [] } as unknown);
      if (parsed.success) return false;
      return parsed.error.issues.some(
        (issue) => issue.code === 'unrecognized_keys' && (issue.path ?? []).length === 0,
      );
    };
    const surface = ['views', 'listViews', 'actions', 'fieldGroups', 'sections', 'tabs', 'hooks'];
    expect(surface.map((key) => `${key}:${refusedByName(key) ? 'refused' : 'accepted'}`)).toEqual([
      'views:refused',
      'listViews:refused',
      'actions:refused',
      // [ADR-0146 D10] The paired `.custom` package's arrangement: accepted by
      // the schema, and its group keys are folded into `_sections` (above).
      'fieldGroups:accepted',
      'sections:refused',
      'tabs:refused',
      'hooks:refused',
    ]);
    expect(
      ObjectExtensionSchema.safeParse({ extend: 'crm_lead', fields: { sla_tier: { type: 'text' } } } as unknown).success,
    ).toBe(true);
    expect(
      ObjectExtensionSchema.safeParse({
        extend: 'crm_lead',
        validations: [
          {
            name: 'sla_required',
            type: 'cross_field',
            message: 'An SLA tier is required',
            condition: 'record.sla_tier != null',
            fields: ['sla_tier'],
          },
        ],
      } as unknown).success,
    ).toBe(true);
  });
});

/**
 * A platform app a stock runtime serves beside the stack (Setup, Account) is a
 * known `apps.<name>` target: the runtime folds the stack's key over the served
 * app and the stack's label wins, so the author-time rule must not refuse what
 * the server boots and applies. Its navigation comes from the capability plugins
 * the deployment composes, which this rule cannot see, so the subtree under it
 * is skipped wholly, as a platform object's is. Studio is not served by a stock
 * boot and stays an orphan.
 */
describe('validateTranslationReferences — a platform app the runtime serves beside the stack', () => {
  it('accepts a key for a platform app\'s navigation item and its title', () => {
    const findings = validateTranslationReferences({
      apps: [{ name: 'crm', navigation: [{ id: 'nav_leads', type: 'url', url: '/l' }] }],
      translations: [
        {
          'zh-CN': {
            apps: {
              setup: { label: '设置', navigation: { nav_teams: { label: '项目团队' } } },
              account: { navigation: { nav_any_id: { label: '我的' } } },
            },
          },
        },
      ],
    });
    expect(findings).toEqual([]);
  });

  it('accepts it when the stack also contributes into the platform app', () => {
    const findings = validateTranslationReferences({
      manifest: {
        id: 'com.example.crm',
        navigationContributions: [{ app: 'setup', items: [{ id: 'nav_crm_settings', type: 'url', url: '/s' }] }],
      },
      translations: [
        {
          'zh-CN': {
            apps: { setup: { navigation: { nav_crm_settings: { label: 'CRM 设置' }, nav_teams: { label: '团队' } } } },
          },
        },
      ],
    });
    expect(findings).toEqual([]);
  });

  it('control: an app no stock boot serves is still an orphan, at `error`', () => {
    const findings = validateTranslationReferences({
      translations: [{ 'zh-CN': { apps: { studio: { label: '工作室' } } } }],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      rule: TRANSLATION_TARGET_UNKNOWN,
      severity: 'error',
      path: 'translations[0]["zh-CN"].apps.studio',
    });
  });

  it('control: an app the stack declares under a platform name is judged as its own', () => {
    const findings = validateTranslationReferences({
      apps: [{ name: 'setup', navigation: [{ id: 'nav_mine', type: 'url', url: '/m' }] }],
      translations: [{ 'zh-CN': { apps: { setup: { navigation: { nav_gone: { label: '没了' } } } } } }],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0].path).toBe('translations[0]["zh-CN"].apps.setup.navigation.nav_gone');
  });

  it('at the save door the served apps decide: a platform app the environment does not serve is reported', () => {
    const findings = validateTranslationReferences(
      { apps: [{ name: 'crm', navigation: [] }], translations: [{ locale: 'zh-CN', apps: { setup: { label: '设置' } } }] },
      { runtimeWriteType: 'translation' },
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ rule: TRANSLATION_TARGET_UNKNOWN, path: 'translations[0].apps.setup' });
  });
});

/**
 * ⭐ #18442 — the app-name rung of the same rule. A package contributes items
 * into an app it does not own and ships the labels for the items it
 * contributed; declaring that app is the OTHER package's job. The rule told it
 * the app is one "which this stack does not define", at `error`, with the
 * remedy "Match the key to an app's `name`, or drop it" — and because the app
 * rung `continue`s, the whole subtree went with it.
 *
 * ⛔ Accepting it is not a new resolution-context decision. The runtime's own
 * contribution diagnostic already took that decision, in the opposite
 * direction of severity and one field over: `checkNavContributionGroups`
 * yields NOTHING for a contribution whose target app is absent, because "a
 * package may legally contribute into an app shipped by a DIFFERENT artifact
 * installed separately" — reporting the absent-app case there "would refuse the
 * supported cross-artifact case at build time". Both worlds are pinned below,
 * owner inside the artifact and owner outside it, because the false positive
 * was measured in both.
 */
describe('validateTranslationReferences — an app a package contributes into without declaring (#18442)', () => {
  const contribution = {
    app: 'crm_enterprise',
    group: 'group_service',
    priority: 100,
    items: [{ id: 'nav_case', type: 'object', objectName: 'crm_case' }],
  };
  /** The contributor package's own assembled body: contributions, translations, no apps. */
  const contributorBody = (bundleApps: Record<string, unknown>) => ({
    id: 'com.example.crm-service',
    navigationContributions: [contribution],
    translations: [{ 'zh-CN': { apps: bundleApps } }],
  });
  /** `packageBodyAsStack(body, entries)` — the body IS its own manifest. */
  const asPerPackageLeg = (body: Record<string, unknown>, entries: unknown[]) => ({
    ...body,
    manifest: body,
    packages: entries,
  });
  const ownerEntry = {
    manifest: {
      id: 'com.example.crm-core',
      apps: [{ name: 'crm_enterprise', navigation: [{ id: 'group_service', type: 'group', children: [] }] }],
    },
  };

  it('accepts the label the contributor ships for the item it contributed', () => {
    const body = contributorBody({ crm_enterprise: { navigation: { nav_case: { label: '个案' } } } });
    expect(validateTranslationReferences(asPerPackageLeg(body, [ownerEntry, { manifest: body }]))).toEqual([]);
  });

  it('accepts it with the app owner OUTSIDE the artifact too — the separately installed app', () => {
    const body = contributorBody({ crm_enterprise: { navigation: { nav_case: { label: '个案' } } } });
    expect(validateTranslationReferences(asPerPackageLeg(body, [{ manifest: body }]))).toEqual([]);
  });

  it('accepts it on the single-`defineStack` shape, contributions on the stack\'s own `manifest`', () => {
    const findings = validateTranslationReferences({
      manifest: { id: 'com.example.crm-service', navigationContributions: [contribution] },
      translations: [{ 'zh-CN': { apps: { crm_enterprise: { navigation: { nav_case: { label: '个案' } } } } } }],
    });
    expect(findings).toEqual([]);
  });

  /**
   * Leaf copy under a contribution target resolves too: `stack.translations`
   * merge across the packages of a composition, so the app title a contributor
   * ships is read by the same resolver that reads the owner's. ⛔ This rule
   * judges whether a key RESOLVES, never which package ought to have written
   * it — from a per-package leg it cannot see who owns the app, and an
   * ownership verdict drawn from that blindness is the finding being removed.
   */
  it('accepts leaf copy under a contribution target', () => {
    const body = contributorBody({ crm_enterprise: { label: '企业版 CRM' } });
    expect(validateTranslationReferences(asPerPackageLeg(body, [{ manifest: body }]))).toEqual([]);
  });

  /**
   * ⭐ The control. The nav rung stays judged under a contribution target — the
   * ids contributed from here are a complete universe for what this package may
   * address — and the diagnosis says which question it answered.
   */
  it('still reports an id nothing contributes, at `error`, with the contribution diagnosis', () => {
    const body = contributorBody({
      crm_enterprise: { navigation: { nav_case: { label: '个案' }, nav_deleted: { label: '没了' } } },
    });
    const findings = validateTranslationReferences(asPerPackageLeg(body, [{ manifest: body }]));
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      rule: TRANSLATION_TARGET_UNKNOWN,
      severity: 'error',
      path: 'translations[0]["zh-CN"].apps.crm_enterprise.navigation.nav_deleted',
    });
    expect(findings[0].message).toContain('which this stack contributes into');
    expect(findings[0].hint).toBe(
      "Match the key to a contributed item's `id`, or move it to the package that owns app \"crm_enterprise\".",
    );
  });

  /** ⭐ The other control: the widening is per contributed app, not per key. */
  it('still reports an app this stack neither defines nor contributes into', () => {
    const body = contributorBody({ zzz_not_an_app: { label: '没了' } });
    const findings = validateTranslationReferences(asPerPackageLeg(body, [{ manifest: body }]));
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      rule: TRANSLATION_TARGET_UNKNOWN,
      severity: 'error',
      path: 'translations[0]["zh-CN"].apps.zzz_not_an_app',
    });
    expect(findings[0].hint).toBe("Match the key to an app's `name`, or drop it.");
  });

  /**
   * A contribution names ONE target app, and that stays true when the target
   * is resolvable only BECAUSE of the contribution — otherwise one widening
   * would make every contributed id addressable under every contributed app.
   */
  it('keeps contributed ids per app', () => {
    const body = {
      id: 'com.example.crm-service',
      navigationContributions: [contribution, { app: 'ops_console', items: [{ id: 'nav_ops', type: 'dashboard' }] }],
      translations: [{ 'zh-CN': { apps: { ops_console: { navigation: { nav_case: { label: '个案' } } } } } }],
    };
    const findings = validateTranslationReferences(asPerPackageLeg(body, [{ manifest: body }]));
    expect(findings).toHaveLength(1);
    expect(findings[0].path).toBe('translations[0]["zh-CN"].apps.ops_console.navigation.nav_case');
    // [#22161] The fix line no longer lists the contributed ids; `ops_console`'s
    // own id resolves under it.
    const own = { ...body, translations: [{ 'zh-CN': { apps: { ops_console: { navigation: { nav_ops: { label: '运维' } } } } } }] };
    expect(validateTranslationReferences(asPerPackageLeg(own, [{ manifest: own }]))).toEqual([]);
  });

  it('resolves the app even when no contributed item carries an id, and says so', () => {
    const body = {
      id: 'com.example.crm-service',
      navigationContributions: [{ app: 'crm_enterprise', items: [{ type: 'object', objectName: 'crm_case' }] }],
      translations: [{ 'zh-CN': { apps: { crm_enterprise: { navigation: { nav_case: { label: '个案' } } } } } }],
    };
    const findings = validateTranslationReferences(asPerPackageLeg(body, [{ manifest: body }]));
    expect(findings).toHaveLength(1);
    expect(findings[0].path).toBe('translations[0]["zh-CN"].apps.crm_enterprise.navigation.nav_case');
    // [#22161] The verdict says so; the fix line names the remedy alone.
    expect(findings[0].message).toContain('which this stack contributes into without declaring');
    expect(findings[0].hint).toBe(
      "Match the key to a contributed item's `id`, or move it to the package that owns app \"crm_enterprise\".",
    );
  });

  /**
   * ⛔ The contribution wording is for contribution targets only: an app this
   * stack DECLARES keeps the diagnosis it had, so the new branch cannot leak
   * into the population #18203 already covers.
   */
  it('leaves the declared-app diagnosis alone', () => {
    const findings = validateTranslationReferences({
      apps: [{ name: 'crm_enterprise', navigation: [{ id: 'group_service', type: 'group', children: [] }] }],
      translations: [{ 'zh-CN': { apps: { crm_enterprise: { navigation: { nav_zzz: { label: '没了' } } } } } }],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0].message).toContain('which app "crm_enterprise" does not declare');
    expect(findings[0].hint).toBe("Match the key to the navigation item's `id`, or drop it.");
  });
});

/**
 * ⭐ #19064 — the OBJECT rung of the same rule, on the same per-package leg.
 *
 * `os build` judges each package body as its own stack
 * (`packageBodyAsStack(body, entries)`, `compile.ts` step 3b-ii), where the
 * universe's object collection holds what THIS package declares and nothing
 * else. So a package that translates an object a SIBLING package of the same
 * artifact declares had its object key reported `translation-target-unknown`
 * at `error` — "which no object in this stack defines", remedy "Rename the key
 * to the object it was written for, drop it" — in the same words a genuine
 * typo gets, and the run FAILS on it.
 *
 * ⛔ Not a new resolution-context decision. `validateObjectReferences` took it
 * on this exact carrier for object NAMES (#16611 — `artifactProvidedObjectNames`
 * folded into its `resolvable` set), ADR-0130 makes the release artifact the
 * co-ownership boundary, and this rule's own docblock already declared the same
 * reach for this rung while the rung read `stack.objects` alone.
 *
 * What differs from the precedent is the RETURN, and two cases below are what
 * pin it: this universe is keyed by FACTS, not names, so the sibling's fields,
 * options, views, sections and rules are folded WITH the name. A name-only fold
 * would resolve the object key and then judge the owner's own field keys
 * against an empty fact set — the trap `objectExtensionsByTarget` records one
 * level up — and a wholesale subtree SKIP (rung 2b's answer, for a target whose
 * declaration is genuinely invisible from here) would leave this leg unable to
 * see a typo the union leg reports.
 */
describe('validateTranslationReferences — an object a SIBLING package of the artifact declares (#19064)', () => {
  /**
   * `examples/app-multi-package`'s shape — the same corpus
   * `validateObjectReferences`' #16611 block models: `core` owns `crm_account`
   * and `orders` reads it, and here `orders` also TRANSLATES it.
   */
  const CORE_BODY = {
    id: 'com.example.multi.core',
    objects: [
      {
        name: 'crm_account',
        label: 'Account',
        fields: {
          name: { type: 'text', label: 'Name' },
          industry: { type: 'select', label: 'Industry', options: [{ value: 'tech', label: 'Tech' }] },
        },
        validations: [
          {
            name: 'industry_required',
            type: 'cross_field',
            message: 'An industry is required',
            condition: 'record.industry != null',
            fields: ['industry'],
          },
        ],
      },
    ],
  };
  const ordersBody = (bundleObjects: Record<string, unknown>) => ({
    id: 'com.example.multi.orders',
    objects: [{ name: 'crm_order', fields: { number: { type: 'text' } } }],
    translations: [{ 'zh-CN': { objects: bundleObjects } }],
  });
  /** `packageBodyAsStack(body, entries)` — the body IS its own manifest. */
  const asPerPackageLeg = (body: Record<string, unknown>, entries: unknown[]) => ({
    ...body,
    manifest: body,
    packages: entries,
  });
  const perPackageLeg = (bundleObjects: Record<string, unknown>) => {
    const body = ordersBody(bundleObjects);
    return validateTranslationReferences(asPerPackageLeg(body, [{ manifest: body }, { manifest: CORE_BODY }]));
  };

  /**
   * ⭐ The reproduction, kept as the control: judged with its own entry alone,
   * the very same bundle still errors. Without this leg "no findings" above is
   * indistinguishable from the rung having gone quiet.
   */
  it('CONTROL — the same package judged ALONE still errors, so the context is what does the work', () => {
    const body = ordersBody({ crm_account: { label: '客户' } });
    const findings = validateTranslationReferences(asPerPackageLeg(body, [{ manifest: body }]));
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      rule: TRANSLATION_TARGET_UNKNOWN,
      severity: 'error',
      path: 'translations[0]["zh-CN"].objects.crm_account',
    });
  });

  it('accepts the object key when a sibling package of the same artifact declares it', () => {
    expect(perPackageLeg({ crm_account: { label: '客户' } })).toEqual([]);
  });

  it("judges the subtree against the SIBLING's declaration — its field, option and rule keys resolve", () => {
    expect(
      perPackageLeg({
        crm_account: {
          label: '客户',
          fields: { industry: { label: '行业', options: { tech: '科技' } } },
          _validations: { industry_required: { message: '行业为必填' } },
        },
      }),
    ).toEqual([]);
  });

  /**
   * ⭐ The false-NEGATIVE control. Widening a universe trades a false positive
   * for a blind spot unless every genuine orphan still reports, so a name no
   * entry of the artifact declares stays an `error` with its rule id intact.
   */
  it('NON-DEGENERACY — a name NO package of the artifact declares still errors', () => {
    const findings = perPackageLeg({ zzz_not_an_object: { label: '没了' } });
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      rule: TRANSLATION_TARGET_UNKNOWN,
      severity: 'error',
      path: 'translations[0]["zh-CN"].objects.zzz_not_an_object',
    });
    // [#22161] The fix line no longer enumerates what the ARTIFACT provides;
    // that the fold reached this run is the sibling-key cases' silence.
    expect(findings[0].hint).toBe(
      'Rename the key to the object it was written for, drop it, or ignore this if the object is ' +
        'contributed by another installed package.',
    );
  });

  /** ⭐ The second false-negative control, one rung down: the subtree stays judged. */
  it('NON-DEGENERACY — a field the sibling does not declare is still an `error` under the resolved object', () => {
    const findings = perPackageLeg({ crm_account: { fields: { zzz_gone: { label: '没了' } } } });
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      rule: TRANSLATION_TARGET_UNKNOWN,
      severity: 'error',
      path: 'translations[0]["zh-CN"].objects.crm_account.fields.zzz_gone',
    });
    expect(findings[0].hint).toBe('Point the key at a declared field, or drop it if the field was removed or renamed.');
  });

  it('separates the two directions on ONE bundle — the sibling key is silent, the typo is not', () => {
    const findings = perPackageLeg({
      crm_account: { fields: { industry: { label: '行业' }, zzz_gone: { label: '没了' } } },
      zzz_not_an_object: { label: '没了' },
    });
    expect(findings.map((f) => f.path)).toEqual([
      'translations[0]["zh-CN"].objects.crm_account.fields.zzz_gone',
      'translations[0]["zh-CN"].objects.zzz_not_an_object',
    ]);
  });

  /**
   * ⛔ Only the ADR-0130 D4 entry shape is read. A segment reference carries no
   * manifest content, and inventing a name for one would be the one mistake
   * this context must not make — a name in here SILENCES the ladder.
   */
  it('an entry with no readable body makes nothing addressable', () => {
    const body = ordersBody({ crm_account: { label: '客户' } });
    const findings = validateTranslationReferences(
      asPerPackageLeg(body, [{ manifest: body }, { ref: 'com.example.multi.core@1.0.0', integrity: 'sha512-zzz' }]),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].path).toBe('translations[0]["zh-CN"].objects.crm_account');
  });

  /**
   * Which layer's `options` a merged field ends up carrying is the registry's
   * precedence question, and `checkOptionKeys` is the only consumer of the
   * stored definition here — so the declaration this leg is JUDGING keeps the
   * slot, exactly as the `objectExtensions` fold decided one collection over.
   */
  it("keeps the stack's OWN declaration when a sibling declares the same object name", () => {
    const body = {
      id: 'com.example.multi.orders',
      objects: [{ name: 'crm_account', fields: { industry: { type: 'select', options: [{ value: 'retail' }] } } }],
      translations: [
        { 'zh-CN': { objects: { crm_account: { fields: { industry: { options: { retail: '零售' } } } } } } },
      ],
    };
    expect(
      validateTranslationReferences(asPerPackageLeg(body, [{ manifest: body }, { manifest: CORE_BODY }])),
    ).toEqual([]);
  });

  /**
   * The single-`defineStack` shape is untouched: `objects` is a STACK
   * collection, not a manifest key, so there is no `stack.manifest.objects`
   * form to read and a bundle keyed to a name nothing declares still errors.
   */
  it('leaves the single-stack shape alone — no `packages[]`, no widening', () => {
    const findings = validateTranslationReferences({
      objects: [{ name: 'crm_order', fields: { number: { type: 'text' } } }],
      translations: [{ 'zh-CN': { objects: { crm_account: { label: '客户' } } } }],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0].path).toBe('translations[0]["zh-CN"].objects.crm_account');
  });
});

/**
 * ⭐ #19349 — the remaining COLLECTION rungs of the same rule, on the same
 * per-package leg, closed by the same carrier #19064 closed the object rung on.
 *
 * `os build` judges each package body as its own stack
 * (`packageBodyAsStack(body, entries)`, `compile.ts` step 3b-ii). On that leg
 * `stack.views` / `.pages` / `.actions` / `.apps` / `.dashboards` / `.flows`
 * each hold ONE package's declarations, so a package translating something a
 * SIBLING package of the same artifact declares had the key reported
 * `translation-target-unknown` at `error` — the remedy advising a deletion the
 * runtime honours. Measured on a throwaway probe before anything was touched:
 * one `error` per level, at `translations[0]["zh-CN"].dashboards.crm_overview`,
 * `….flows.lead_conversion`, `….globalActions.export_all`,
 * `….objects.crm_order._views.board`, `….objects.crm_order._tabs.mine` and
 * `….apps.crm_app`.
 *
 * ⛔ Not a new resolution-context decision, and not a new carrier: every one of
 * these six keys carries disposition `concat` in `COMPOSE_KEY_DISPOSITIONS`,
 * which is what puts it inside `ASSEMBLED_PACKAGE_BODY_DISPOSITIONS` and so
 * inside an ADR-0130 D4 entry's assembled body — the same proof
 * `objectExtensionsByTarget` (#18441) and `artifactProvidedRecords` (#19064)
 * rest on. ADR-0130 makes the release artifact the co-ownership boundary.
 *
 * ## Why every one of these folds RECORDS, and ⛔ never names
 *
 * The judgement #19064 asked the taker to make per level, made per level:
 *
 *  - `dashboards`, `flows`, `apps` are keyed by their own name and carry a
 *    SUB-RUNG derived from the record (widget ids and header `actionUrl`s,
 *    screen node ids and their `config.fields[].name`, navigation ids). A
 *    name-only fold would resolve the top key and then judge that sub-rung
 *    against an EMPTY set, reporting every child key as an orphan — the trap
 *    #19064 recorded one rung up, moved one rung down.
 *  - `actions` is keyed by name, but the stored RECORD is itself read
 *    downstream: `checkActionParams` judges `params.<name>` off it. Folding a
 *    bare name would have nothing to give it.
 *  - `views` and `pages` have no top-level bundle rung at ALL — they are pure
 *    fact contributors into `objects.<name>` (`_views`, `_sections`, `_tabs`).
 *    There is no name to fold: the record is the only thing that carries both
 *    the fact and the object it binds to.
 *
 * ⇒ all six fold records, for three different reasons — ⛔ not one assumption
 * applied six times.
 */
describe('validateTranslationReferences — collection rungs a SIBLING package of the artifact declares (#19349)', () => {
  /**
   * `examples/app-multi-package`'s shape: `core` declares, `orders` translates.
   *
   * ⚠️ `views` and `pages` here are bound to `crm_order` — the object the
   * TRANSLATING package declares — deliberately. That isolates these rungs from
   * #19064's object fold: if the object rung regressed, these cases would fail
   * for the wrong reason and the `_views` / `_tabs` reading would be worthless.
   */
  const SIBLING_BODY = {
    id: 'com.example.multi.core',
    views: [{ name: 'board', object: 'crm_order' }],
    pages: [
      { name: 'order_console', object: 'crm_order', interfaceConfig: { userFilters: { tabs: [{ name: 'mine' }] } } },
    ],
    // Two actions: one object-less (the `globalActions` rung) and one bound to
    // the translating package's own object (the routing control below).
    actions: [
      { name: 'export_all', label: 'Export all' },
      { name: 'recalc_totals', label: 'Recalculate', objectName: 'crm_order' },
    ],
    apps: [{ name: 'crm_app', navigation: [{ id: 'leads' }] }],
    dashboards: [
      { name: 'crm_overview', widgets: [{ id: 'pipeline' }], actions: [{ actionUrl: '/orders/new' }] },
    ],
    flows: [
      { name: 'lead_conversion', nodes: [{ id: 'qualify', type: 'screen', config: { fields: [{ name: 'amount' }] } }] },
    ],
  };

  const ownBody = (data: Record<string, unknown>) => ({
    id: 'com.example.multi.orders',
    objects: [{ name: 'crm_order', fields: { number: { type: 'text' } } }],
    translations: [{ 'zh-CN': data }],
  });
  /** `packageBodyAsStack(body, entries)` — the body IS its own manifest. */
  const asPerPackageLeg = (body: Record<string, unknown>, entries: unknown[]) => ({
    ...body,
    manifest: body,
    packages: entries,
  });
  /** The artifact leg: this package beside the sibling that declares. */
  const perPackageLeg = (data: Record<string, unknown>) => {
    const body = ownBody(data);
    return validateTranslationReferences(asPerPackageLeg(body, [{ manifest: body }, { manifest: SIBLING_BODY }]));
  };
  /** ⭐ The reproduction, kept as the control: the same bundle, judged ALONE. */
  const aloneLeg = (data: Record<string, unknown>) => {
    const body = ownBody(data);
    return validateTranslationReferences(asPerPackageLeg(body, [{ manifest: body }]));
  };
  const onlyPath = (findings: ReturnType<typeof perPackageLeg>) => findings.map((f) => f.path);

  describe('dashboards', () => {
    const KEY = { dashboards: { crm_overview: { widgets: { pipeline: '管道' } } } };

    it('CONTROL — judged ALONE the very same bundle still errors', () => {
      const findings = aloneLeg(KEY);
      expect(findings).toHaveLength(1);
      expect(findings[0]).toMatchObject({
        rule: TRANSLATION_TARGET_UNKNOWN,
        severity: 'error',
        path: 'translations[0]["zh-CN"].dashboards.crm_overview',
      });
    });

    it('accepts the dashboard key, its widget ids and its header actions', () => {
      expect(perPackageLeg(KEY)).toEqual([]);
      expect(perPackageLeg({ dashboards: { crm_overview: { actions: { '/orders/new': '新建' } } } })).toEqual([]);
    });

    it('NON-DEGENERACY — a dashboard NO package of the artifact declares still errors', () => {
      const findings = perPackageLeg({ dashboards: { zzz_no_dashboard: { widgets: { a: 'x' } } } });
      expect(findings).toHaveLength(1);
      expect(findings[0]).toMatchObject({
        rule: TRANSLATION_TARGET_UNKNOWN,
        severity: 'error',
        path: 'translations[0]["zh-CN"].dashboards.zzz_no_dashboard',
      });
      // [#22161] The fix line no longer enumerates what the ARTIFACT provides;
      // that the fold reached this run is the accepting case above.
      expect(findings[0].hint).toBe("Match the key to a dashboard's `name`, or drop it.");
    });

    it('NON-DEGENERACY — the sub-rung stays judged against the SIBLING declaration', () => {
      const widget = perPackageLeg({ dashboards: { crm_overview: { widgets: { zzz_gone: 'x' } } } });
      expect(onlyPath(widget)).toEqual(['translations[0]["zh-CN"].dashboards.crm_overview.widgets.zzz_gone']);
      expect(widget[0].hint).toBe("Match the key to the widget's `id`, or drop it.");
      const action = perPackageLeg({ dashboards: { crm_overview: { actions: { '/zzz/gone': 'x' } } } });
      expect(onlyPath(action)).toEqual(['translations[0]["zh-CN"].dashboards.crm_overview.actions./zzz/gone']);
      expect(action[0].hint).toBe("Header-action translations are keyed by the action's `actionUrl`, not its label.");
    });

    /**
     * ⭐ The precedence pin, and a false-negative control in its own right: the
     * declaration this leg is JUDGING keeps the slot, exactly as #19064 decided
     * for objects and #18441 one collection over. A sibling's same-named
     * dashboard must not make the sibling's widget ids addressable here.
     */
    it("keeps the stack's OWN declaration when a sibling declares the same dashboard name", () => {
      const body = {
        id: 'com.example.multi.orders',
        dashboards: [{ name: 'crm_overview', widgets: [{ id: 'own_widget' }] }],
        translations: [
          { 'zh-CN': { dashboards: { crm_overview: { widgets: { own_widget: '本包', pipeline: '兄弟包' } } } } },
        ],
      };
      const findings = validateTranslationReferences(
        asPerPackageLeg(body, [{ manifest: body }, { manifest: SIBLING_BODY }]),
      );
      expect(onlyPath(findings)).toEqual([
        'translations[0]["zh-CN"].dashboards.crm_overview.widgets.pipeline',
      ]);
    });
  });

  describe('flows', () => {
    const KEY = { flows: { lead_conversion: { screens: { qualify: { fields: { amount: '金额' } } } } } };

    it('CONTROL — judged ALONE the very same bundle still errors', () => {
      const findings = aloneLeg(KEY);
      expect(findings).toHaveLength(1);
      expect(findings[0]).toMatchObject({
        rule: TRANSLATION_TARGET_UNKNOWN,
        severity: 'error',
        path: 'translations[0]["zh-CN"].flows.lead_conversion',
      });
    });

    it('accepts the flow key, its screen node ids and their field names', () => {
      expect(perPackageLeg(KEY)).toEqual([]);
    });

    it('NON-DEGENERACY — a flow NO package of the artifact declares still errors', () => {
      const findings = perPackageLeg({ flows: { zzz_no_flow: {} } });
      expect(onlyPath(findings)).toEqual(['translations[0]["zh-CN"].flows.zzz_no_flow']);
      expect(findings[0].hint).toBe("Match the key to a flow's `name` (the machine name, not its label), or drop it.");
    });

    it('NON-DEGENERACY — both sub-rungs stay judged against the SIBLING declaration', () => {
      const screen = perPackageLeg({ flows: { lead_conversion: { screens: { zzz_gone: {} } } } });
      expect(onlyPath(screen)).toEqual(['translations[0]["zh-CN"].flows.lead_conversion.screens.zzz_gone']);
      expect(screen[0].hint).toBe("Screen translations are keyed by the node's `id` (the client's `ScreenSpec.nodeId`), not its `label`.");
      const field = perPackageLeg({
        flows: { lead_conversion: { screens: { qualify: { fields: { zzz_gone: 'x' } } } } },
      });
      expect(onlyPath(field)).toEqual([
        'translations[0]["zh-CN"].flows.lead_conversion.screens.qualify.fields.zzz_gone',
      ]);
      expect(field[0].hint).toBe('Match the key to a `config.fields[].name` on that screen, or drop it.');
    });
  });

  describe('globalActions (the `actions` collection)', () => {
    const KEY = { globalActions: { export_all: { label: '全部导出' } } };

    it('CONTROL — judged ALONE the very same bundle still errors', () => {
      const findings = aloneLeg(KEY);
      expect(findings).toHaveLength(1);
      expect(findings[0]).toMatchObject({
        rule: TRANSLATION_TARGET_UNKNOWN,
        severity: 'error',
        path: 'translations[0]["zh-CN"].globalActions.export_all',
      });
    });

    it('accepts an object-less action a sibling package declares', () => {
      expect(perPackageLeg(KEY)).toEqual([]);
    });

    it('NON-DEGENERACY — an action NO package of the artifact declares still errors', () => {
      const findings = perPackageLeg({ globalActions: { zzz_no_action: { label: 'x' } } });
      expect(onlyPath(findings)).toEqual(['translations[0]["zh-CN"].globalActions.zzz_no_action']);
      expect(findings[0].hint).toBe("Match the key to an object-less action's name, or drop it.");
    });

    /**
     * ⭐ The ROUTING control — the one false negative this rung can produce that
     * the others cannot. A sibling action BOUND to an object resolves under
     * `objects.<obj>._actions.<name>` and never under `globalActions`, so the
     * fold must place it by its owner rather than make it globally addressable.
     * Widening the `globalActions` map instead would accept a key the resolver
     * never reads, which is the mirror image of the orphan this rule reports.
     */
    it('routes an object-BOUND sibling action to its owner, not to `globalActions`', () => {
      expect(perPackageLeg({ objects: { crm_order: { _actions: { recalc_totals: { label: '重算' } } } } })).toEqual([]);
      const findings = perPackageLeg({ globalActions: { recalc_totals: { label: '重算' } } });
      expect(onlyPath(findings)).toEqual(['translations[0]["zh-CN"].globalActions.recalc_totals']);
      expect(findings[0].message).toContain('is bound to object "crm_order"');
      expect(findings[0].hint).toContain('Move these keys under `objects.crm_order._actions.recalc_totals`.');
    });

    /** The stored RECORD is what `checkActionParams` reads — so it is folded. */
    it('judges `params` off the SIBLING record rather than an empty set', () => {
      const body = {
        id: 'com.example.multi.orders',
        translations: [{ 'zh-CN': { globalActions: { export_all: { params: { zzz_gone: { label: 'x' } } } } } }],
      };
      const sibling = {
        id: 'com.example.multi.core',
        actions: [{ name: 'export_all', params: [{ name: 'format' }] }],
      };
      const findings = validateTranslationReferences(
        asPerPackageLeg(body, [{ manifest: body }, { manifest: sibling }]),
      );
      expect(findings).toHaveLength(1);
      expect(findings[0].path).toBe('translations[0]["zh-CN"].globalActions.export_all.params.zzz_gone');
      const ok = {
        id: 'com.example.multi.orders',
        translations: [{ 'zh-CN': { globalActions: { export_all: { params: { format: { label: '格式' } } } } } }],
      };
      expect(
        validateTranslationReferences(asPerPackageLeg(ok, [{ manifest: ok }, { manifest: sibling }])),
      ).toEqual([]);
    });
  });

  describe('views and pages — pure fact contributors under an object', () => {
    it('CONTROL — judged ALONE both rungs still error', () => {
      expect(onlyPath(aloneLeg({ objects: { crm_order: { _views: { board: { label: '看板' } } } } }))).toEqual([
        'translations[0]["zh-CN"].objects.crm_order._views.board',
      ]);
      expect(onlyPath(aloneLeg({ objects: { crm_order: { _tabs: { mine: { label: '我的' } } } } }))).toEqual([
        'translations[0]["zh-CN"].objects.crm_order._tabs.mine',
      ]);
    });

    it("accepts a view a sibling declares at the stack level over THIS package's object", () => {
      expect(perPackageLeg({ objects: { crm_order: { _views: { board: { label: '看板' } } } } })).toEqual([]);
    });

    it("accepts a filter-preset tab a sibling's page declares over THIS package's object", () => {
      expect(perPackageLeg({ objects: { crm_order: { _tabs: { mine: { label: '我的' } } } } })).toEqual([]);
    });

    it('NON-DEGENERACY — a view and a tab neither package declares still error', () => {
      const view = perPackageLeg({ objects: { crm_order: { _views: { zzz_gone: { label: 'x' } } } } });
      expect(onlyPath(view)).toEqual(['translations[0]["zh-CN"].objects.crm_order._views.zzz_gone']);
      expect(view[0].hint).toBe(
        "Match the key to the view's `name` (not its label; a nameless default `list` is `default`), or drop it.",
      );
      const tab = perPackageLeg({ objects: { crm_order: { _tabs: { zzz_gone: { label: 'x' } } } } });
      expect(onlyPath(tab)).toEqual(['translations[0]["zh-CN"].objects.crm_order._tabs.zzz_gone']);
      expect(tab[0].hint).toBe("Match the key to the tab's `name` (not its label), or drop it if the preset was renamed or removed.");
    });

    /**
     * A sibling's page contributes `_sections` through the SAME component walk
     * the stack's own pages go through — one collector, so the two cannot
     * disagree about which anchors register a section name.
     */
    it("accepts a `record:details` section a sibling's page declares", () => {
      const sibling = {
        id: 'com.example.multi.core',
        pages: [
          {
            name: 'order_detail',
            object: 'crm_order',
            regions: [
              { components: [{ type: 'record:details', properties: { sections: [{ name: 'billing' }] } }] },
            ],
          },
        ],
      };
      const body = ownBody({ objects: { crm_order: { _sections: { billing: { label: '账单' } } } } });
      expect(
        validateTranslationReferences(asPerPackageLeg(body, [{ manifest: body }, { manifest: sibling }])),
      ).toEqual([]);
      // …and the same bundle judged ALONE still errors.
      expect(
        onlyPath(validateTranslationReferences(asPerPackageLeg(body, [{ manifest: body }]))),
      ).toEqual(['translations[0]["zh-CN"].objects.crm_order._sections.billing']);
    });
  });

  describe('apps — the half #18442 did NOT cover', () => {
    /**
     * ⚠️ #18442 closed the CONTRIBUTED-app level: an app becomes addressable
     * when THIS package contributes into it through
     * `manifest.navigationContributions`. That reads contributions, never
     * declarations — so a sibling's `apps[]` entry was invisible on both
     * halves, measured rather than assumed:
     *
     *   1. contributing nothing, the app NAME itself was the orphan;
     *   2. contributing something, the name resolved through #18442 but the
     *      sibling's own navigation ids were orphans — and were diagnosed
     *      "this stack contributes no such item", advising a move to a package
     *      that is right here in the artifact.
     *
     * Both are closed by folding the sibling's app RECORDS, which also lands
     * them in `apps` BEFORE the contributed-only pass, so such an app is no
     * longer flagged `contributedOnly` and gets the declared-app diagnosis.
     */
    const KEY = { apps: { crm_app: { navigation: { leads: '线索' } } } };

    it('CONTROL — judged ALONE the very same bundle still errors, at the APP rung', () => {
      const findings = aloneLeg(KEY);
      expect(findings).toHaveLength(1);
      expect(findings[0]).toMatchObject({
        rule: TRANSLATION_TARGET_UNKNOWN,
        severity: 'error',
        path: 'translations[0]["zh-CN"].apps.crm_app',
      });
    });

    it('half 1 — accepts an app a sibling declares while this package contributes nothing', () => {
      expect(perPackageLeg(KEY)).toEqual([]);
    });

    it('half 2 — a contributor sees the OWNER declaration beside its own contribution', () => {
      const body = {
        id: 'com.example.multi.orders',
        navigationContributions: [{ app: 'crm_app', items: [{ id: 'orders' }] }],
        translations: [{ 'zh-CN': { apps: { crm_app: { navigation: { leads: '线索', orders: '订单' } } } } }],
      };
      expect(
        validateTranslationReferences(asPerPackageLeg(body, [{ manifest: body }, { manifest: SIBLING_BODY }])),
      ).toEqual([]);
    });

    it('NON-DEGENERACY — an app NO package of the artifact declares or is contributed into still errors', () => {
      const findings = perPackageLeg({ apps: { zzz_no_app: { navigation: { a: 'x' } } } });
      expect(onlyPath(findings)).toEqual(['translations[0]["zh-CN"].apps.zzz_no_app']);
      expect(findings[0].hint).toBe("Match the key to an app's `name`, or drop it.");
    });

    /**
     * ⭐ Both the false-negative control for the nav rung AND the pin on the
     * DIAGNOSIS: the sibling's declaration is readable here, so an unresolved
     * id gets the declared-app wording, ⛔ never the contributed-only wording
     * that would send the author to a package sitting in the same artifact.
     */
    it('NON-DEGENERACY — a nav id nothing declares still errors, with the DECLARED-app diagnosis', () => {
      const findings = perPackageLeg({ apps: { crm_app: { navigation: { zzz_gone: 'x' } } } });
      expect(onlyPath(findings)).toEqual(['translations[0]["zh-CN"].apps.crm_app.navigation.zzz_gone']);
      expect(findings[0].hint).toBe("Match the key to the navigation item's `id`, or drop it.");
      expect(findings[0].message).toContain('does not declare');
      expect(findings[0].message).not.toContain('contributes into');
    });

    /**
     * ⛔ …and the #18442 contributed-only path is NOT collaterally removed: an
     * app whose owner is outside this artifact keeps its own diagnosis.
     */
    it('leaves #18442 intact — an app contributed into but owned OUTSIDE the artifact keeps its wording', () => {
      const body = {
        id: 'com.example.multi.orders',
        navigationContributions: [{ app: 'other_app', items: [{ id: 'orders' }] }],
        translations: [{ 'zh-CN': { apps: { other_app: { navigation: { orders: '订单', zzz_gone: 'x' } } } } }],
      };
      const findings = validateTranslationReferences(
        asPerPackageLeg(body, [{ manifest: body }, { manifest: SIBLING_BODY }]),
      );
      expect(onlyPath(findings)).toEqual(['translations[0]["zh-CN"].apps.other_app.navigation.zzz_gone']);
      expect(findings[0].message).toContain('contributes into');
    });
  });

  describe('the widening is not a path', () => {
    /**
     * ⛔ Only the ADR-0130 D4 entry shape is read. A segment reference carries
     * no manifest content, and inventing a name for one would be the mistake
     * this context must not make — a name in here SILENCES the ladder.
     */
    it('an entry with no readable body makes nothing addressable, on every rung', () => {
      const body = ownBody({
        dashboards: { crm_overview: {} },
        flows: { lead_conversion: {} },
        globalActions: { export_all: {} },
        apps: { crm_app: {} },
        objects: { crm_order: { _views: { board: {} }, _tabs: { mine: {} } } },
      });
      const findings = validateTranslationReferences(
        asPerPackageLeg(body, [{ manifest: body }, { ref: 'com.example.multi.core@1.0.0', integrity: 'sha512-zzz' }]),
      );
      expect(onlyPath(findings).sort()).toEqual(
        [
          'translations[0]["zh-CN"].apps.crm_app',
          'translations[0]["zh-CN"].dashboards.crm_overview',
          'translations[0]["zh-CN"].flows.lead_conversion',
          'translations[0]["zh-CN"].globalActions.export_all',
          'translations[0]["zh-CN"].objects.crm_order._tabs.mine',
          'translations[0]["zh-CN"].objects.crm_order._views.board',
        ].sort(),
      );
    });

    /**
     * The single-`defineStack` shape is untouched: all six are STACK
     * collections, not manifest keys, so there is no `stack.manifest.<key>`
     * form to read and a bundle keyed to a name nothing declares still errors.
     */
    it('leaves the single-stack shape alone — no `packages[]`, no widening', () => {
      const findings = validateTranslationReferences({
        objects: [{ name: 'crm_order', fields: { number: { type: 'text' } } }],
        translations: [
          {
            'zh-CN': {
              dashboards: { crm_overview: {} },
              flows: { lead_conversion: {} },
              globalActions: { export_all: {} },
              apps: { crm_app: {} },
              objects: { crm_order: { _views: { board: {} }, _tabs: { mine: {} } } },
            },
          },
        ],
      });
      expect(findings).toHaveLength(6);
      expect(findings.every((f) => f.rule === TRANSLATION_TARGET_UNKNOWN && f.severity === 'error')).toBe(true);
    });
  });
});

describe('validateTranslationReferences — flows (#7646 / #11287)', () => {
  /**
   * One stack, shared by every case below — the clean run and the three
   * orphan runs differ ONLY in the bundle, so "no findings" is a verdict about
   * this metadata rather than a rule that never reached it.
   */
  const flowStack = {
    objects: [{ name: 'crm_lead', fields: { name: { type: 'text' }, owner: { type: 'lookup' } } }],
    flows: [
      {
        name: 'lead_conversion',
        type: 'screen',
        nodes: [
          { id: 'start', type: 'start', label: 'Start' },
          { id: 'gate', type: 'decision', label: 'Qualified?' },
          {
            id: 'details',
            type: 'screen',
            label: 'Details',
            config: {
              title: 'Conversion Details',
              fields: [
                { name: 'opportunity_name', label: 'Opportunity Name' },
                { name: 'close_date', label: 'Close Date' },
              ],
            },
          },
        ],
        edges: [
          { id: 'e1', source: 'start', target: 'gate' },
          { id: 'e2', source: 'gate', target: 'details' },
        ],
      },
    ],
  };

  const bundle = (flows: unknown) => ({ ...flowStack, translations: [{ 'zh-CN': { flows } }] });

  // The universe the collector actually reached, read back through the
  // production code path: the verdict's "Did you mean" can only offer a name
  // the collector reached, and the all-resolve case below can only stay
  // silent if it reached every name it keys. This is the assertion the leg
  // exists for — a collector that silently reaches nothing reports nothing,
  // indistinguishable from a leg that looked and found no orphans. [#22161]
  // The fix line's declared-name list, which used to carry this read-back, is
  // gone; the verdict's suggestion carries it.

  it('reports nothing when the flow, the screen node and the field all resolve', () => {
    const findings = validateTranslationReferences(
      bundle({
        lead_conversion: {
          label: '线索转换',
          screens: {
            details: {
              title: '转换详情',
              fields: {
                opportunity_name: { label: '商机名称', placeholder: '请输入' },
                close_date: { label: '预计成交日期' },
              },
            },
          },
        },
      }),
    );
    expect(findings).toEqual([]);
  });

  it('fires on an orphan at level 1 — the flow name — and reads back a non-empty flow universe', () => {
    const findings = validateTranslationReferences(
      bundle({ lead_conversions: { label: 'x', screens: { details: { title: 'y' } } } }),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('error');
    expect(findings[0].rule).toBe(TRANSLATION_TARGET_UNKNOWN);
    expect(findings[0].path).toBe('translations[0]["zh-CN"].flows.lead_conversions');
    expect(findings[0].message).toContain('Did you mean "lead_conversion"?');
    // ⭐ the collector reached a real flow (the suggestion above), so the zero above is a reading.
  });

  it('fires on an orphan at level 2 — the screen node id — and reads back a non-empty screen universe', () => {
    const findings = validateTranslationReferences(
      bundle({ lead_conversion: { label: '线索转换', screens: { detail: { title: 'y' } } } }),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('error');
    expect(findings[0].path).toBe('translations[0]["zh-CN"].flows.lead_conversion.screens.detail');
    expect(findings[0].message).toContain('Did you mean "details"?');
    expect(findings[0].hint).toContain('ScreenSpec.nodeId');
  });

  it('fires on an orphan at level 3 — the screen field name — and reads back a non-empty field universe', () => {
    const findings = validateTranslationReferences(
      bundle({
        lead_conversion: {
          screens: { details: { title: '转换详情', fields: { opportunity: { label: 'x' } } } },
        },
      }),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('error');
    expect(findings[0].path).toBe(
      'translations[0]["zh-CN"].flows.lead_conversion.screens.details.fields.opportunity',
    );
    expect(findings[0].message).toContain('Did you mean "opportunity_name"?');
  });

  it('diagnoses a key on a real node of the wrong type as such, not as a missing node', () => {
    const findings = validateTranslationReferences(
      bundle({ lead_conversion: { screens: { gate: { title: 'x' } } } }),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].message).toContain('declares as a `decision` node, not a `screen`');
  });

  it('resolves a screen nested in an ADR-0031 region — the runner pauses on it, so its keys are not orphans', () => {
    const nestedStack = {
      flows: [
        {
          name: 'lead_conversion',
          type: 'screen',
          nodes: [
            {
              id: 'per_lead',
              type: 'loop',
              label: 'Each Lead',
              config: {
                collection: { dialect: 'cel', source: 'leads' },
                body: {
                  nodes: [
                    {
                      id: 'nested_screen',
                      type: 'screen',
                      label: 'Confirm',
                      config: { fields: [{ name: 'confirmed', label: 'Confirmed' }] },
                    },
                  ],
                },
              },
            },
          ],
        },
      ],
    };
    const nestedBundle = (screens: unknown) => ({
      ...nestedStack,
      translations: [{ 'zh-CN': { flows: { lead_conversion: { screens } } } }],
    });

    expect(
      validateTranslationReferences(
        nestedBundle({ nested_screen: { title: '确认', fields: { confirmed: { label: '已确认' } } } }),
      ),
    ).toEqual([]);

    // …and the same nested universe still judges: one letter off and it fires,
    // so the green above is a resolution rather than an unreached subtree.
    const findings = validateTranslationReferences(
      nestedBundle({ nested_screen: { fields: { confirme: { label: '已确认' } } } }),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].message).toContain('Did you mean "confirmed"?');
  });

  it('redirects a field key on an object-form screen to the objects group', () => {
    const findings = validateTranslationReferences({
      ...flowStack,
      flows: [
        {
          name: 'lead_conversion',
          type: 'screen',
          nodes: [
            { id: 'edit_lead', type: 'screen', label: 'Edit', config: { objectName: 'crm_lead', mode: 'edit' } },
          ],
        },
      ],
      translations: [
        {
          'zh-CN': {
            flows: { lead_conversion: { screens: { edit_lead: { title: '编辑', fields: { owner: { label: '负责人' } } } } } },
          },
        },
      ],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('error');
    expect(findings[0].message).toContain('OBJECT-FORM screen');
    expect(findings[0].hint).toContain('objects.crm_lead.fields.owner');
  });

  it('accepts a flow map keyed by name, the normalized stack shape', () => {
    const findings = validateTranslationReferences({
      flows: {
        lead_conversion: {
          type: 'screen',
          nodes: [{ id: 'details', type: 'screen', label: 'D', config: { fields: [{ name: 'opportunity_name' }] } }],
        },
      },
      translations: [
        { 'zh-CN': { flows: { lead_conversion: { screens: { details: { fields: { opportunity_name: { label: 'x' } } } } } } } },
      ],
    });
    expect(findings).toEqual([]);
  });
});

describe('validateTranslationReferences — flow refusals (#22450)', () => {
  /**
   * hotcrm's measured shape: a refusal on the START leg (`get_held →
   * refuse_held`), ahead of the first screen, beside a completing `end` and a
   * `decision` — so each orphan diagnosis below is judged against the same
   * metadata as the clean run, and differs only in the bundle.
   */
  const quoteStack = {
    flows: [
      {
        name: 'quote_generation',
        type: 'screen',
        nodes: [
          { id: 'start', type: 'start', label: 'Start' },
          { id: 'get_held', type: 'decision', label: 'Held?' },
          {
            id: 'refuse_held',
            type: 'end',
            label: 'Quote Refused',
            config: { outcome: 'refused', message: 'Qualification approval comes first: {{ record.name }}.' },
          },
          { id: 'screen_1', type: 'screen', label: 'Quote', config: { fields: [{ name: 'quoteName' }] } },
          { id: 'done', type: 'end', label: 'Done', config: { outcome: 'completed' } },
        ],
      },
    ],
  };
  const bundle = (flows: unknown) => ({ ...quoteStack, translations: [{ 'zh-CN': { flows } }] });
  const firstSentence = (message: string) => message.slice(0, message.indexOf('. ') + 1);

  it('reports nothing for the message of an `end` declaring `outcome: \'refused\'`', () => {
    expect(
      validateTranslationReferences(
        bundle({ quote_generation: { refusals: { refuse_held: { message: '须先完成资格审批:{{ record.name }}。' } } } }),
      ),
    ).toEqual([]);
  });

  it('refuses a refusal key on a COMPLETED `end` node', () => {
    const findings = validateTranslationReferences(
      bundle({ quote_generation: { refusals: { done: { message: '完成' } } } }),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(TRANSLATION_TARGET_UNKNOWN);
    expect(findings[0].severity).toBe('error');
    expect(findings[0].path).toBe('translations[0]["zh-CN"].flows.quote_generation.refusals.done');
    expect(findings[0].message).toBe(
      'Translations are keyed to refusal "done", which flow "quote_generation" declares as an `end` node ' +
        "that completes, not one declaring `outcome: 'refused'`, so nothing resolves this key.",
    );
    expect(findings[0].hint).toBe("Refusal translations are keyed by the `id` of an `end` node declaring `outcome: 'refused'`.");
  });

  it('refuses a refusal key over an UNKNOWN node, with the nearest refusing node offered', () => {
    const findings = validateTranslationReferences(
      bundle({ quote_generation: { refusals: { refuse_hold: { message: 'x' } } } }),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(TRANSLATION_TARGET_UNKNOWN);
    expect(findings[0].severity).toBe('error');
    expect(findings[0].path).toBe('translations[0]["zh-CN"].flows.quote_generation.refusals.refuse_hold');
    expect(firstSentence(findings[0].message)).toBe(
      'Translations are keyed to refusal "refuse_hold", a node id flow "quote_generation" does not ' +
        'declare, so the refusal keeps its source-locale message.',
    );
    expect(findings[0].message).toContain('Did you mean "refuse_held"?');
  });

  it('refuses a refusal key over an UNKNOWN flow, at the flow level', () => {
    const findings = validateTranslationReferences(
      bundle({ quote_generations: { refusals: { refuse_held: { message: 'x' } } } }),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(TRANSLATION_TARGET_UNKNOWN);
    expect(findings[0].severity).toBe('error');
    expect(findings[0].path).toBe('translations[0]["zh-CN"].flows.quote_generations');
    expect(firstSentence(findings[0].message)).toBe(
      'Translations are keyed to flow "quote_generations", which this stack does not define, so the ' +
        'wizard renders its source-locale label and headings.',
    );
  });

  it('diagnoses a refusal key on a node of another type as such', () => {
    for (const [nodeId, type] of [['get_held', 'decision'], ['screen_1', 'screen']] as const) {
      const findings = validateTranslationReferences(
        bundle({ quote_generation: { refusals: { [nodeId]: { message: 'x' } } } }),
      );
      expect(findings).toHaveLength(1);
      expect(findings[0].path).toBe(`translations[0]["zh-CN"].flows.quote_generation.refusals.${nodeId}`);
      expect(findings[0].message).toBe(
        `Translations are keyed to refusal "${nodeId}", which flow "quote_generation" declares as a ` +
          `\`${type}\` node, not a refusing \`end\`, so nothing resolves this key.`,
      );
    }
  });
});

describe('validateTranslationReferences — flow save notices (#28251)', () => {
  /** HotCRM's measured shape: the notice ahead of the approval that suspends the run. */
  const dealStack = {
    flows: [
      {
        name: 'deal_submit',
        type: 'record_change',
        nodes: [
          { id: 'start', type: 'start', label: 'Start', config: { objectName: 'deal', triggerType: 'record-after-update' } },
          { id: 'tell', type: 'save_notice', label: 'Tell', config: { message: 'Sent {{ record.name }} for approval' } },
          { id: 'approve', type: 'approval', label: 'Manager approval', config: { approvers: [{ type: 'manager' }] } },
        ],
      },
    ],
  };
  const bundle = (flows: unknown) => ({ ...dealStack, translations: [{ 'zh-CN': { flows } }] });
  const firstSentence = (message: string) => message.slice(0, message.indexOf('. ') + 1);

  it('reports nothing for the message of a `save_notice` node', () => {
    expect(
      validateTranslationReferences(bundle({ deal_submit: { notices: { tell: { message: '已将 {{ record.name }} 提交审批' } } } })),
    ).toEqual([]);
  });

  it('refuses a notice key over an UNKNOWN node, with the nearest notice offered', () => {
    const findings = validateTranslationReferences(bundle({ deal_submit: { notices: { tel: { message: 'x' } } } }));
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(TRANSLATION_TARGET_UNKNOWN);
    expect(findings[0].severity).toBe('error');
    expect(findings[0].path).toBe('translations[0]["zh-CN"].flows.deal_submit.notices.tel');
    expect(firstSentence(findings[0].message)).toBe(
      'Translations are keyed to save notice "tel", a node id flow "deal_submit" does not declare, so the ' +
        'notice keeps its source-locale message.',
    );
    expect(findings[0].message).toContain('Did you mean "tell"?');
    expect(findings[0].hint).toBe('Save-notice translations are keyed by the `id` of a `save_notice` node.');
  });

  it('diagnoses a notice key on a node of another type as such', () => {
    const findings = validateTranslationReferences(bundle({ deal_submit: { notices: { approve: { message: 'x' } } } }));
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(TRANSLATION_TARGET_UNKNOWN);
    expect(findings[0].path).toBe('translations[0]["zh-CN"].flows.deal_submit.notices.approve');
    expect(findings[0].message).toBe(
      'Translations are keyed to save notice "approve", which flow "deal_submit" declares as an `approval` ' +
        'node, not a `save_notice`, so nothing resolves this key.',
    );
  });
});

describe('validateTranslationReferences — flow approval steps (`approvals.<node_id>.label`)', () => {
  /**
   * HotCRM's measured shape: an approval flow whose step is an `approval`
   * node, beside a screen, a refusing `end` and a `decision`, so each verdict
   * below is judged against the same metadata as the clean run and differs
   * only in the bundle.
   */
  const approvalStack = {
    flows: [
      {
        name: 'opportunity_approval',
        type: 'autolaunched',
        nodes: [
          { id: 'start', type: 'start', label: 'Start' },
          { id: 'gate', type: 'decision', label: 'Large deal?' },
          { id: 'collect', type: 'screen', label: 'Collect', config: { fields: [{ name: 'note' }] } },
          {
            id: 'manager_review',
            type: 'approval',
            label: 'Sales Manager Review',
            config: { approvers: [{ type: 'manager' }] },
          },
          { id: 'refuse', type: 'end', label: 'Refused', config: { outcome: 'refused', message: 'Refused.' } },
        ],
      },
    ],
  };
  const bundle = (flows: unknown) => ({ ...approvalStack, translations: [{ 'zh-CN': { flows } }] });

  it('reports nothing for the label of an `approval` node — the key the step has no other home for', () => {
    expect(
      validateTranslationReferences(bundle({ opportunity_approval: { approvals: { manager_review: { label: '销售经理审批' } } } })),
    ).toEqual([]);
  });

  it('controls: the screen and refusal keys of the same flow still resolve beside it', () => {
    expect(
      validateTranslationReferences(
        bundle({
          opportunity_approval: {
            screens: { collect: { title: '收集', fields: { note: { label: '备注' } } } },
            refusals: { refuse: { message: '已拒绝。' } },
            approvals: { manager_review: { label: '销售经理审批' } },
          },
        }),
      ),
    ).toEqual([]);
  });

  it('refuses an approval key on a node of another type, by name', () => {
    const findings = validateTranslationReferences(bundle({ opportunity_approval: { approvals: { gate: { label: 'x' } } } }));
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(TRANSLATION_TARGET_UNKNOWN);
    expect(findings[0].severity).toBe('error');
    expect(findings[0].path).toBe('translations[0]["zh-CN"].flows.opportunity_approval.approvals.gate');
    expect(findings[0].message).toBe(
      'Translations are keyed to approval step "gate", which flow "opportunity_approval" declares as a ' +
        '`decision` node, not an `approval`; its label is keyed `nodes.gate.label`.',
    );
    expect(findings[0].hint).toBe('Approval-step translations are keyed by the `id` of an `approval` node.');
  });

  it('refuses an approval key on a screen node, pointing at the screen group', () => {
    const findings = validateTranslationReferences(bundle({ opportunity_approval: { approvals: { collect: { label: 'x' } } } }));
    expect(findings).toHaveLength(1);
    expect(findings[0].path).toBe('translations[0]["zh-CN"].flows.opportunity_approval.approvals.collect');
    expect(findings[0].message).toBe(
      'Translations are keyed to approval step "collect", which flow "opportunity_approval" declares as a ' +
        '`screen` node; its heading is keyed `screens.collect.title`.',
    );
  });

  it('refuses an approval key over an UNKNOWN node, with the nearest approval node offered', () => {
    const findings = validateTranslationReferences(
      bundle({ opportunity_approval: { approvals: { manager_reveiw: { label: 'x' } } } }),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(TRANSLATION_TARGET_UNKNOWN);
    expect(findings[0].path).toBe('translations[0]["zh-CN"].flows.opportunity_approval.approvals.manager_reveiw');
    expect(findings[0].message).toContain(
      'Translations are keyed to approval step "manager_reveiw", which flow "opportunity_approval" declares no ' +
        'node for, so the step keeps its source-locale label.',
    );
    expect(findings[0].message).toContain('Did you mean "manager_review"?');
  });

  describe('`groups.<group>` names a group one of the step\'s approvers carries', () => {
    const grouped = (groups: Record<string, string>, config: Record<string, unknown> = {}) => ({
      flows: [
        {
          name: 'expense',
          type: 'autolaunched',
          nodes: [
            {
              id: 'signoff',
              type: 'approval',
              label: 'Sign-off',
              config: {
                behavior: 'per_group',
                approvers: [
                  { type: 'position', value: 'cfo', group: 'finance' },
                  { type: 'position', value: 'counsel', group: 'legal' },
                ],
                ...config,
              },
            },
          ],
        },
      ],
      translations: [{ 'zh-CN': { flows: { expense: { approvals: { signoff: { groups } } } } } }],
    });

    it('accepts the groups the approvers carry', () => {
      expect(validateTranslationReferences(grouped({ finance: '财务', legal: '法务' }))).toEqual([]);
    });

    it('refuses a group no approver carries, with the nearest one offered', () => {
      const findings = validateTranslationReferences(grouped({ finanse: '财务' }));
      expect(findings).toHaveLength(1);
      expect(findings[0].rule).toBe(TRANSLATION_TARGET_UNKNOWN);
      expect(findings[0].path).toBe('translations[0]["zh-CN"].flows.expense.approvals.signoff.groups.finanse');
      expect(findings[0].message).toContain('Did you mean "finance"?');
    });

    it('accepts a group only the fallback approvers carry', () => {
      const config = {
        onEmptyApprovers: 'fallback',
        fallbackApprovers: [{ type: 'position', value: 'coo', group: 'backstop' }],
      };
      expect(validateTranslationReferences(grouped({ finance: '财务', backstop: '后备' }, config))).toEqual([]);
    });

    it.each(['department', 'position', 'team'])('refuses the group of an expression expanded to a %s, which the request keys per result', (resolveAs) => {
      const approvers = [{ type: 'expression', value: 'current.units', resolveAs, group: 'units' }];
      const findings = validateTranslationReferences(grouped({ units: '部门' }, { approvers }));
      expect(findings.map((f) => f.path)).toEqual(['translations[0]["zh-CN"].flows.expense.approvals.signoff.groups.units']);
      expect(findings[0].hint).toContain('a `resolveAs` expression forms have no key');
    });

    it.each([undefined, 'user'])('accepts the group of an expression that names people (resolveAs: %s)', (resolveAs) => {
      const approvers = [{ type: 'expression', value: 'current.reviewers', resolveAs, group: 'reviewers' }];
      expect(validateTranslationReferences(grouped({ reviewers: '评审' }, { approvers }))).toEqual([]);
    });
  });

  it('points a `screens` key written over an approval node at the `approvals` group (the measured HotCRM key)', () => {
    const findings = validateTranslationReferences(
      bundle({ opportunity_approval: { screens: { manager_review: { title: '销售经理审批' } } } }),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(TRANSLATION_TARGET_UNKNOWN);
    expect(findings[0].path).toBe('translations[0]["zh-CN"].flows.opportunity_approval.screens.manager_review');
    expect(findings[0].message).toBe(
      'Translations are keyed to screen "manager_review", which flow "opportunity_approval" declares as an ' +
        '`approval` node; its step label is keyed `approvals.manager_review.label`.',
    );
  });

  it('points a `refusals` key written over an approval node at the `approvals` group', () => {
    const findings = validateTranslationReferences(
      bundle({ opportunity_approval: { refusals: { manager_review: { message: 'x' } } } }),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].message).toBe(
      'Translations are keyed to refusal "manager_review", which flow "opportunity_approval" declares as an ' +
        '`approval` node; its step label is keyed `approvals.manager_review.label`.',
    );
  });

  it('a `screens` key over a non-approval, non-screen node keeps its own diagnosis, pointed at `nodes`', () => {
    const findings = validateTranslationReferences(bundle({ opportunity_approval: { screens: { gate: { title: 'x' } } } }));
    expect(findings).toHaveLength(1);
    expect(findings[0].message).toBe(
      'Translations are keyed to screen "gate", which flow "opportunity_approval" declares as a `decision` node, ' +
        'not a `screen`; its label is keyed `nodes.gate.label`.',
    );
  });
});

describe('validateTranslationReferences — flow node labels (`nodes.<node_id>.label`, ruling 7076440876)', () => {
  /**
   * The same measured HotCRM shape as the approval steps above: a start, a
   * decision, a screen, an approval and a refusing end, plus a notify nested
   * in a loop body (an ADR-0031 region), so every verdict below is judged
   * against the same metadata and differs only in the bundle.
   */
  const nodeStack = {
    flows: [
      {
        name: 'opportunity_approval',
        type: 'autolaunched',
        nodes: [
          { id: 'start', type: 'start', label: 'Start' },
          { id: 'gate', type: 'decision', label: 'High Value (> $500K)?' },
          { id: 'collect', type: 'screen', label: 'Collect', config: { fields: [{ name: 'note' }] } },
          { id: 'greet', type: 'screen', label: 'Greeting', config: { title: 'Hello {{ vars.name }}' } },
          {
            id: 'manager_review',
            type: 'approval',
            label: 'Sales Manager Review',
            config: { approvers: [{ type: 'manager' }] },
          },
          {
            id: 'each_line',
            type: 'loop',
            label: 'Each line',
            config: { collection: '{lines}', body: { nodes: [{ id: 'tell_owner', type: 'notify', label: 'Tell owner' }] } },
          },
          { id: 'refuse', type: 'end', label: 'Refused', config: { outcome: 'refused', message: 'Refused.' } },
        ],
      },
    ],
  };
  const bundle = (flows: unknown) => ({ ...nodeStack, translations: [{ 'zh-CN': { flows } }] });

  it('reports nothing for the label of a start, decision, end or nested node — and the other groups beside it', () => {
    expect(
      validateTranslationReferences(
        bundle({
          opportunity_approval: {
            nodes: {
              start: { label: '开始' },
              gate: { label: '大额（> 50 万美元）？' },
              each_line: { label: '逐行' },
              tell_owner: { label: '通知负责人' },
              refuse: { label: '已拒绝' },
            },
            screens: { collect: { title: '收集' } },
            approvals: { manager_review: { label: '销售经理审核' } },
            refusals: { refuse: { message: '已拒绝。' } },
          },
        }),
      ),
    ).toEqual([]);
  });

  it('points a `nodes` key over an `approval` node at its step label', () => {
    const findings = validateTranslationReferences(bundle({ opportunity_approval: { nodes: { manager_review: { label: 'x' } } } }));
    expect(findings.map((f) => [f.rule, f.severity, f.path])).toEqual([
      [TRANSLATION_TARGET_UNKNOWN, 'error', 'translations[0]["zh-CN"].flows.opportunity_approval.nodes.manager_review'],
    ]);
    expect(findings[0].message).toBe(
      'Translations are keyed to node "manager_review", which flow "opportunity_approval" declares as an ' +
        '`approval` node; its step label is keyed `approvals.manager_review.label`.',
    );
  });

  it('points a `nodes` key over an untitled `screen` node at its heading', () => {
    const findings = validateTranslationReferences(bundle({ opportunity_approval: { nodes: { collect: { label: 'x' } } } }));
    expect(findings.map((f) => [f.rule, f.severity, f.path])).toEqual([
      [TRANSLATION_TARGET_UNKNOWN, 'error', 'translations[0]["zh-CN"].flows.opportunity_approval.nodes.collect'],
    ]);
    expect(findings[0].message).toContain('`screens.collect.title`');
  });

  it('accepts a `nodes` key over a screen that authors its own `config.title`, beside that screen\'s heading key', () => {
    expect(
      validateTranslationReferences(
        bundle({
          opportunity_approval: {
            nodes: { greet: { label: '问候' } },
            screens: { greet: { title: '你好 {{ vars.name }}' } },
          },
        }),
      ),
    ).toEqual([]);
  });

  it('offers a titled screen as the nearest node for a misspelt `nodes` key', () => {
    const findings = validateTranslationReferences(bundle({ opportunity_approval: { nodes: { gret: { label: 'x' } } } }));
    expect(findings.map((f) => f.rule)).toEqual([TRANSLATION_TARGET_UNKNOWN]);
    expect(findings[0].message).toContain('Did you mean "greet"?');
  });

  it('refuses a `nodes` key over an UNKNOWN node, with the nearest labelled node offered', () => {
    const findings = validateTranslationReferences(bundle({ opportunity_approval: { nodes: { gaet: { label: 'x' } } } }));
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(TRANSLATION_TARGET_UNKNOWN);
    expect(findings[0].path).toBe('translations[0]["zh-CN"].flows.opportunity_approval.nodes.gaet');
    expect(findings[0].message).toContain(
      'Translations are keyed to node "gaet", which flow "opportunity_approval" does not declare, so its drawn ' +
        'step keeps its authored label.',
    );
    expect(findings[0].message).toContain('Did you mean "gate"?');
    expect(findings[0].hint).toBe("Node-label translations are keyed by a node's `id`, not its `label`.");
  });
});

describe('validateTranslationReferences — `page:tabs` item labels (`components.<tabsId>.items.<value>.label`)', () => {
  /**
   * HotCRM's measured shape: a home page whose `page:tabs` holds the three
   * tabs, beside an accordion and a related list, so each verdict below is
   * judged against the same metadata as the clean run and differs only in
   * the bundle.
   */
  const homeStack = {
    pages: [
      {
        name: 'sales_home_page',
        label: 'Sales Home',
        regions: [{
          name: 'main',
          components: [
            {
              type: 'page:tabs',
              id: 'home_tabs',
              properties: {
                items: [
                  { label: 'My Leads', value: 'my_leads', children: [{ type: 'record:related_list', id: 'home_my_leads', properties: { title: 'Leads' } }] },
                  { label: 'My Open Deals', value: 'my_deals', children: [] },
                  { label: 'My Open Tasks', children: [] },
                ],
              },
            },
            { type: 'page:accordion', id: 'faq', properties: { items: [{ label: 'Pricing', children: [] }] } },
          ],
        }],
      },
    ],
  };
  const bundle = (pages: unknown) => ({ ...homeStack, translations: [{ 'zh-CN': { pages } }] });
  const tabs = (items: unknown, extra: Record<string, unknown> = {}) =>
    bundle({ sales_home_page: { components: { home_tabs: { items }, ...extra } } });

  it('reports nothing for the label of a valued tab item', () => {
    expect(validateTranslationReferences(tabs({ my_leads: { label: '我的线索' }, my_deals: { label: '我的商机' } }))).toEqual([]);
  });

  it('controls: the component keys of the same page still resolve beside it, judged by nothing new', () => {
    expect(
      validateTranslationReferences(
        tabs({ my_leads: { label: '我的线索' } }, { home_my_leads: { title: '线索' }, faq: { label: '常见问题' } }),
      ),
    ).toEqual([]);
  });

  it('refuses an item key over an UNKNOWN value, with the nearest tab value offered', () => {
    const findings = validateTranslationReferences(tabs({ my_lead: { label: 'x' } }));
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(TRANSLATION_TARGET_UNKNOWN);
    expect(findings[0].severity).toBe('error');
    expect(findings[0].path).toBe('translations[0]["zh-CN"].pages.sales_home_page.components.home_tabs.items.my_lead');
    expect(findings[0].message).toBe(
      'Translations are keyed to tab "my_lead", which `page:tabs` "home_tabs" on page "sales_home_page" gives ' +
        'no item as its `value`, so the tab keeps its source-locale label. Did you mean "my_leads"?',
    );
    expect(findings[0].hint).toBe(
      "Tab-item translations are keyed by the item's `value`; give the item a `value` if it has none.",
    );
  });

  it('refuses an item key over an index token, which no key ever reaches', () => {
    const findings = validateTranslationReferences(tabs({ 'tab-2': { label: 'x' } }));
    expect(findings).toHaveLength(1);
    expect(findings[0].path).toBe('translations[0]["zh-CN"].pages.sales_home_page.components.home_tabs.items.tab-2');
  });

  it('refuses `items` on a `page:accordion`, pointing at the inline locale map', () => {
    const findings = validateTranslationReferences(bundle({ sales_home_page: { components: { faq: { items: { pricing: { label: 'x' } } } } } }));
    expect(findings).toHaveLength(1);
    expect(findings[0].path).toBe('translations[0]["zh-CN"].pages.sales_home_page.components.faq.items');
    expect(findings[0].message).toBe(
      'Translations carry tab items for "faq", which page "sales_home_page" declares as a `page:accordion`, ' +
        'whose panels have no stable key, so nothing resolves them.',
    );
    expect(findings[0].hint).toBe('Localize an accordion panel label in place, as an inline locale map on `items[].label`.');
  });

  it('refuses `items` on a component of another type, by name', () => {
    const findings = validateTranslationReferences(
      bundle({ sales_home_page: { components: { home_my_leads: { items: { leads: { label: 'x' } } } } } }),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].message).toBe(
      'Translations carry tab items for "home_my_leads", which page "sales_home_page" declares as a ' +
        '`record:related_list`, not a `page:tabs`, so nothing resolves them.',
    );
    expect(findings[0].hint).toBe('Tab-item translations go under the `id` of a `page:tabs` component.');
  });

  it('refuses `items` under a component id the page does not declare', () => {
    const findings = validateTranslationReferences(bundle({ sales_home_page: { components: { home_tab: { items: { my_leads: { label: 'x' } } } } } }));
    expect(findings).toHaveLength(1);
    expect(findings[0].path).toBe('translations[0]["zh-CN"].pages.sales_home_page.components.home_tab.items');
    expect(findings[0].message).toBe(
      'Translations carry tab items for "home_tab", a component id page "sales_home_page" does not declare, ' +
        'so nothing resolves them. Did you mean "home_tabs"?',
    );
  });

  it('control: a page this stack does not declare is not judged by this check', () => {
    expect(validateTranslationReferences(bundle({ other_page: { components: { t: { items: { a: { label: 'x' } } } } } }))).toEqual([]);
  });
});

describe("validateTranslationReferences — an `object-form`'s thank-you panel (`components.<formId>.submitBehavior`)", () => {
  /**
   * The showcase wizard's shape: a page whose `object-form` authors a
   * thank-you panel, beside a card that nests a second form, so each verdict
   * below is judged against the same metadata as the clean run and differs
   * only in the bundle.
   */
  const wizardStack = {
    pages: [
      {
        name: 'project_wizard',
        label: 'New Project',
        regions: [{
          name: 'main',
          components: [
            {
              type: 'object-form',
              id: 'project_form',
              properties: { objectName: 'project', submitBehavior: { kind: 'thank-you', title: 'Project created' } },
            },
            {
              type: 'page:card',
              id: 'side_card',
              properties: {
                title: 'Quick add',
                children: [{ type: 'object-form', id: 'quick_form', properties: { objectName: 'project' } }],
              },
            },
          ],
        }],
      },
    ],
  };
  const bundle = (components: unknown) =>
    ({ ...wizardStack, translations: [{ 'zh-CN': { pages: { project_wizard: { components } } } }] });

  it('reports nothing for a panel over a declared `object-form`, nested ones included', () => {
    expect(validateTranslationReferences(bundle({
      project_form: { title: '创建项目', submitBehavior: { title: '项目已创建' } },
      quick_form: { submitBehavior: { message: '已添加。' } },
    }))).toEqual([]);
  });

  it('refuses a panel on a component of another type, by name', () => {
    const findings = validateTranslationReferences(bundle({ side_card: { submitBehavior: { title: 'x' } } }));
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(TRANSLATION_TARGET_UNKNOWN);
    expect(findings[0].severity).toBe('error');
    expect(findings[0].path).toBe('translations[0]["zh-CN"].pages.project_wizard.components.side_card.submitBehavior');
    expect(findings[0].message).toBe(
      'Translations carry a thank-you panel for "side_card", which page "project_wizard" declares as a ' +
        '`page:card`, not an `object-form`, so nothing resolves it.',
    );
    expect(findings[0].hint).toBe('Thank-you panel translations go under the `id` of an `object-form` component.');
  });

  it('refuses a panel under a component id the page does not declare, with the nearest form id offered', () => {
    const findings = validateTranslationReferences(bundle({ project: { submitBehavior: { title: 'x' } } }));
    expect(findings).toHaveLength(1);
    expect(findings[0].path).toBe('translations[0]["zh-CN"].pages.project_wizard.components.project.submitBehavior');
    expect(findings[0].message).toBe(
      'Translations carry a thank-you panel for "project", a component id page "project_wizard" does not declare, ' +
        'so nothing resolves it. Did you mean "project_form"?',
    );
  });

  it('control: a page this stack does not declare is not judged by this check', () => {
    expect(validateTranslationReferences({
      ...wizardStack,
      translations: [{ 'zh-CN': { pages: { other_page: { components: { f: { submitBehavior: { title: 'x' } } } } } } }],
    })).toEqual([]);
  });
});

describe('validateTranslationReferences — flow toasts and screen-field options (#22507)', () => {
  /**
   * hotclm's measured shape, trimmed: a screen flow that authors a completion
   * toast and no failure toast, with a select whose values are strings and a
   * second whose values are a number and a boolean — so each finding below is
   * judged against the same metadata as the clean run.
   */
  const intakeStack = {
    flows: [
      {
        name: 'contract_intake',
        type: 'screen',
        successMessage: 'Contract launched.',
        nodes: [
          { id: 'start', type: 'start', label: 'Start' },
          {
            id: 'details',
            type: 'screen',
            label: 'Contract details',
            config: {
              fields: [
                {
                  name: 'our_entity', type: 'select',
                  options: [{ value: 'hq', label: 'Head office' }, { value: 'apac', label: 'APAC subsidiary' }],
                },
                { name: 'tier', type: 'select', options: [{ value: 1, label: 'Tier 1' }, { value: true, label: 'Yes' }] },
                { name: 'notes', type: 'textarea' },
              ],
            },
          },
        ],
      },
    ],
  };
  const bundle = (flows: unknown) => ({ ...intakeStack, translations: [{ 'zh-CN': { flows } }] });
  const firstSentence = (message: string) => message.slice(0, message.indexOf('. ') + 1);
  const fieldsOf = (fields: unknown) => ({ contract_intake: { screens: { details: { fields } } } });

  it('reports nothing for an authored toast and options keyed by their values read as text', () => {
    expect(
      validateTranslationReferences(bundle({
        contract_intake: {
          successMessage: '合同已发起。',
          screens: {
            details: {
              fields: {
                our_entity: { options: { hq: '总部', apac: '亚太子公司' } },
                tier: { options: { '1': '一级', true: '是' } },
              },
            },
          },
        },
      })),
    ).toEqual([]);
  });

  it('refuses a toast the flow does not author — a bundle cannot add one', () => {
    const findings = validateTranslationReferences(bundle({ contract_intake: { errorMessage: '发起失败。' } }));
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(TRANSLATION_TARGET_UNKNOWN);
    expect(findings[0].severity).toBe('error');
    expect(findings[0].path).toBe('translations[0]["zh-CN"].flows.contract_intake.errorMessage');
    expect(findings[0].message).toBe(
      'Translations carry `errorMessage` for flow "contract_intake", which declares no `errorMessage`, so ' +
        'nothing resolves this key and the runner keeps its own sentence.',
    );
  });

  it('warns on an option key that names no declared value, with the nearest value offered', () => {
    const findings = validateTranslationReferences(bundle(fieldsOf({ our_entity: { options: { hk: '香港' } } })));
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(TRANSLATION_OPTION_KEY_UNKNOWN);
    expect(findings[0].severity).toBe('warning');
    expect(findings[0].path).toBe('translations[0]["zh-CN"].flows.contract_intake.screens.details.fields.our_entity.options.hk');
    expect(firstSentence(findings[0].message)).toBe(
      'Option translation is keyed by "hk", which is not a value declared by screen field "our_entity" of ' +
        'screen "details" in flow "contract_intake", so the option renders untranslated.',
    );
    expect(findings[0].message).toContain('Did you mean "hq"?');
  });

  it('diagnoses an option keyed by its display label, naming the value to rename it to', () => {
    const findings = validateTranslationReferences(bundle(fieldsOf({ our_entity: { options: { 'Head office': '总部' } } })));
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(TRANSLATION_OPTION_KEY_UNKNOWN);
    expect(findings[0].message).toBe(
      'Option translation is keyed by the DISPLAY LABEL "Head office" instead of the stored value "hq", so ' +
        'the resolver never finds it and the option renders untranslated.',
    );
    expect(findings[0].hint).toBe('Rename the key to "hq".');
  });

  it('warns on an options map under a screen field that declares no options', () => {
    const findings = validateTranslationReferences(bundle(fieldsOf({ notes: { options: { a: 'x' } } })));
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(TRANSLATION_OPTION_KEY_UNKNOWN);
    expect(findings[0].path).toBe('translations[0]["zh-CN"].flows.contract_intake.screens.details.fields.notes.options');
    expect(findings[0].message).toBe(
      'Option translations are keyed under screen field "notes" of screen "details" in flow ' +
        '"contract_intake", which declares no `options`, so nothing reads this map.',
    );
  });

  it('reports nothing for a translated `description` over a screen that authors one (#22507)', () => {
    const flow = structuredClone(intakeStack.flows[0]!) as { nodes: Array<{ id: string; config?: Record<string, unknown> }> };
    flow.nodes.find((n) => n.id === 'details')!.config!.description = 'Review {{ record.name }}.';
    const withBody = {
      flows: [flow],
      translations: [{ 'zh-CN': { flows: { contract_intake: { screens: { details: { description: '请核对 {{ record.name }}。' } } } } } }],
    };
    expect(validateTranslationReferences(withBody)).toEqual([]);
  });

  it('refuses a translated `description` over a screen that authors none — a bundle cannot add body text (#22507)', () => {
    const findings = validateTranslationReferences(bundle({ contract_intake: { screens: { details: { description: '请核对。' } } } }));
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(TRANSLATION_TARGET_UNKNOWN);
    expect(findings[0].severity).toBe('error');
    expect(findings[0].path).toBe('translations[0]["zh-CN"].flows.contract_intake.screens.details.description');
    expect(findings[0].message).toBe(
      'Translations carry `description` for screen "details" of flow "contract_intake", which declares no ' +
        '`config.description`, so nothing resolves this key.',
    );
  });
});

describe('validateTranslationReferences — namespaces deliberately not judged', () => {
  it('ignores messages, validationMessages, settings, metadataForms and settingsCommon', () => {
    const findings = validateTranslationReferences({
      objects: [{ name: 'crm_lead', fields: { name: { type: 'text' } } }],
      translations: [
        {
          en: {
            messages: { 'crm.lead.convert.success': 'Converted.' },
            validationMessages: { discount_limit: 'Too much.' },
            settings: { mail: { title: 'Mail', keys: { from: { label: 'From' } } } },
            metadataForms: { object: { label: 'Object' } },
            settingsCommon: { sourceLabels: { env: 'Environment' } },
          },
        },
      ],
    });
    expect(findings).toEqual([]);
  });

  it('ignores an object-first bundle shape rather than reporting its keys', () => {
    // `o.<object>` is the `translation` METADATA TYPE, not `stack.translations`.
    const findings = validateTranslationReferences({
      objects: [{ name: 'crm_lead', fields: { name: { type: 'text' } } }],
      translations: [{ o: { crm_ghost: { label: 'Ghost' } }, _globalOptions: { currency: { usd: 'USD' } } }],
    });
    expect(findings).toEqual([]);
  });

  it('returns nothing for a stack with no translations at all', () => {
    expect(validateTranslationReferences({ objects: [{ name: 'crm_lead' }] })).toEqual([]);
    expect(validateTranslationReferences({})).toEqual([]);
    expect(validateTranslationReferences(null as unknown as Record<string, unknown>)).toEqual([]);
  });
});

describe('validateTranslationReferences — the canonical view-record shape', () => {
  // Reduced from HotCRM: a view record is a CONTAINER whose object binding
  // lives inside `list.data.object`, with the named tabs under `listViews`.
  // Reading `view.name` / `view.data.object` at the record root resolves
  // nothing here, drops the record, and reports every view key the app ships —
  // ~40 correct keys on the real corpus.
  //
  // The default list carries a `label` (#6038): without one it restates
  // `listViews.my_leads` key for key (each view's own `name` aside), the
  // composer collapses the two, and `all_leads` is not a runtime
  // view name at all — so the fixture would be asserting that a key nothing
  // resolves is legal. The label makes it the distinct default list this test
  // says it is. The collapse itself is pinned separately below.
  const leadViews = {
    objects: [{ name: 'crm_lead', fields: { name: { type: 'text' } } }],
    views: [
      {
        list: {
          type: 'grid',
          name: 'all_leads',
          label: 'All Leads',
          data: { provider: 'object', object: 'crm_lead' },
        },
        listViews: {
          my_leads: { name: 'my_leads', type: 'grid', data: { provider: 'object', object: 'crm_lead' } },
          kanban_by_status: { name: 'kanban_by_status', type: 'kanban' },
        },
      },
    ],
    // [ADR-0159 D9] The form is a `forms[]` item from protocol 19; the
    // container above holds its lists alone.
    forms: [
      {
        name: 'crm_lead.default',
        object: 'crm_lead',
        type: 'simple',
        sections: [{ name: 'contact_info', label: 'Contact Info' }],
      },
    ],
  };

  it('a form item is no `_views` name: its label is keyed at `forms.<name>`, and the key it had under a view is reported', () => {
    const bundle = (views: Record<string, unknown>) => ({
      ...leadViews,
      translations: [
        {
          en: {
            objects: { crm_lead: { label: 'Lead', _views: views } },
            forms: { 'crm_lead.default': { label: 'Default Form' } },
          },
        },
      ],
    });
    expect(validateTranslationReferences(bundle({ all_leads: { label: 'All Leads' } }))).toEqual([]);
    const findings = validateTranslationReferences(bundle({ all_leads: { label: 'All Leads' }, default: { label: 'Default Form' } }));
    expect(findings.map((f) => f.path)).toEqual(['translations[0].en.objects.crm_lead._views.default']);
  });

  it('resolves the default list, every named tab, and a form section', () => {
    const findings = validateTranslationReferences({
      ...leadViews,
      translations: [
        {
          en: {
            objects: {
              crm_lead: {
                label: 'Lead',
                _views: {
                  all_leads: { label: 'All Leads' },
                  my_leads: { label: 'My Leads' },
                  kanban_by_status: { label: 'By Status' },
                },
                _sections: { contact_info: { label: 'Contact' } },
              },
            },
          },
        },
      ],
    });
    expect(findings).toEqual([]);
  });

  it('still flags a view key no container declares', () => {
    const findings = validateTranslationReferences({
      ...leadViews,
      translations: [
        { en: { objects: { crm_lead: { label: 'Lead', _views: { hot_leads: { label: 'Hot' } } } } } },
      ],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0].path).toBe('translations[0].en.objects.crm_lead._views.hot_leads');
    // [#22161] The fix line no longer lists the declared views (`all_leads`); the case above keys it silently.
    expect(findings[0].hint).toBe(
      "Match the key to the view's `name` (not its label; a nameless default `list` is `default`), or drop it.",
    );
  });

  // ── #6038 / #5164 leg 2: the default list's key is the RUNTIME's ─────────
  //
  // The composer (`expandViewContainer`) is the single producer of a view's
  // runtime identity, and these pin that this rule reads the key from it
  // instead of re-deriving one. Every fixture below is driven through the real
  // `validateTranslationReferences`, and every "legal" assertion is paired with
  // a planted bad key on the SAME fixture — a `toEqual([])` that passes because
  // the rule produced nothing at all would prove nothing.
  describe('the default list is keyed by the runtime identity, single spelling', () => {
    /** The showcase shape: a container declaring ONLY a nameless default list. */
    const namelessDefaultList = {
      objects: [{ name: 'crm_lead', fields: { name: { type: 'text' } } }],
      views: [
        {
          list: { type: 'grid', label: 'All Leads', data: { provider: 'object', object: 'crm_lead' } },
        },
      ],
    };

    const bundle = (views: Record<string, unknown>) => ({
      translations: [{ en: { objects: { crm_lead: { label: 'Lead', _views: views } } } }],
    });

    it('accepts `default` for a nameless default list — the key the registry holds', () => {
      const findings = validateTranslationReferences({
        ...namelessDefaultList,
        ...bundle({ default: { label: '全部线索' } }),
      });
      expect(findings).toEqual([]);
    });

    it('the same fixture still reports a key nothing declares (the green above is not an empty run)', () => {
      const findings = validateTranslationReferences({
        ...namelessDefaultList,
        ...bundle({ default: { label: '全部线索' }, hot_leads: { label: 'Hot' } }),
      });
      expect(findings).toHaveLength(1);
      expect(findings[0].path).toBe('translations[0].en.objects.crm_lead._views.hot_leads');
    });

    it('rejects the old `list` spelling — one key per view, and it is the runtime one', () => {
      const findings = validateTranslationReferences({
        ...namelessDefaultList,
        ...bundle({ list: { label: '全部线索' } }),
      });
      expect(findings).toHaveLength(1);
      expect(findings[0].path).toBe('translations[0].en.objects.crm_lead._views.list');
      expect(findings[0].hint).toContain('default');
    });

    it('a named default list keeps the author\'s `name`', () => {
      const stack = {
        objects: [{ name: 'crm_lead', fields: { name: { type: 'text' } } }],
        views: [
          {
            list: {
              type: 'grid',
              name: 'all_leads',
              label: 'All Leads',
              data: { provider: 'object', object: 'crm_lead' },
            },
            listViews: { my_leads: { type: 'grid', data: { provider: 'object', object: 'crm_lead' } } },
          },
        ],
      };
      expect(
        validateTranslationReferences({ ...stack, ...bundle({ all_leads: { label: 'A' }, my_leads: { label: 'M' } }) }),
      ).toEqual([]);
      // …and `default` is NOT legal here: the author named the view, so the
      // composer never falls back to `default`.
      const planted = validateTranslationReferences({ ...stack, ...bundle({ default: { label: 'D' } }) });
      expect(planted).toHaveLength(1);
      expect(planted[0].path).toBe('translations[0].en.objects.crm_lead._views.default');
    });

    it('a default list collapsed into a `listViews` entry contributes that entry\'s key, not its own `name`', () => {
      // Composer fact 2 — the `examples/app-crm` shape: `list` restates
      // `listViews.all` key for key (its own `name` is identity, not body), so
      // the two are ONE registry entry named `all`. `list.name` resolves to
      // nothing and must not be a legal bundle key.
      const collapsed = {
        objects: [{ name: 'crm_lead', fields: { name: { type: 'text' } } }],
        views: [
          {
            list: { type: 'grid', name: 'all_leads', data: { provider: 'object', object: 'crm_lead' } },
            listViews: { all: { type: 'grid', data: { provider: 'object', object: 'crm_lead' } } },
          },
        ],
      };
      expect(validateTranslationReferences({ ...collapsed, ...bundle({ all: { label: '全部' } }) })).toEqual([]);
      const findings = validateTranslationReferences({ ...collapsed, ...bundle({ all_leads: { label: '全部' } }) });
      expect(findings).toHaveLength(1);
      expect(findings[0].path).toBe('translations[0].en.objects.crm_lead._views.all_leads');
    });

    it('a collision-renamed default list is legal under the renamed key', () => {
      // Composer fact 3: `listViews.default` claims `crm_lead.default` first,
      // so the nameless default list is renamed `crm_lead.default_2` — and the
      // rename IS the registry key, so it is what a bundle must spell.
      const collided = {
        objects: [{ name: 'crm_lead', fields: { name: { type: 'text' } } }],
        views: [
          {
            list: { type: 'grid', data: { provider: 'object', object: 'crm_lead' } },
            listViews: { default: { type: 'kanban', data: { provider: 'object', object: 'crm_lead' } } },
          },
        ],
      };
      expect(
        validateTranslationReferences({ ...collided, ...bundle({ default: { label: 'D' }, default_2: { label: 'D2' } }) }),
      ).toEqual([]);
      const findings = validateTranslationReferences({ ...collided, ...bundle({ default_3: { label: 'D3' } }) });
      expect(findings).toHaveLength(1);
      expect(findings[0].path).toBe('translations[0].en.objects.crm_lead._views.default_3');
    });

    it('a form item contributes sections but no `_views` name — `_views.*` is a list convention', () => {
      // A form is its own item, served under its own `name`; a `_views.form`
      // key would be one nothing reads. Its `_sections` still resolve (#5415).
      const withForm = {
        objects: [{ name: 'crm_lead', fields: { name: { type: 'text' } } }],
        views: [
          {
            list: { type: 'grid', label: 'All', data: { provider: 'object', object: 'crm_lead' } },
          },
        ],
        forms: [
          {
            name: 'crm_lead.form',
            object: 'crm_lead',
            type: 'simple',
            sections: [{ name: 'contact_info', label: 'Contact Info' }],
          },
        ],
      };
      expect(
        validateTranslationReferences({
          ...withForm,
          translations: [
            {
              en: {
                objects: {
                  crm_lead: { label: 'Lead', _views: { default: { label: 'All' } }, _sections: { contact_info: { label: '联系方式' } } },
                },
              },
            },
          ],
        }),
      ).toEqual([]);
      const findings = validateTranslationReferences({ ...withForm, ...bundle({ form: { label: 'Form' } }) });
      expect(findings).toHaveLength(1);
      expect(findings[0].path).toBe('translations[0].en.objects.crm_lead._views.form');
    });
  });

  // ── #6422 / #5164 leg 3: the NAMED entries' keys are the RUNTIME's too ────
  //
  // The composer constructs every `listViews.<key>` / `formViews.<key>`
  // identity from the MAP KEY alone — the inner `name` is ignored — and
  // renames on collision. This rule therefore reads the named entries' keys
  // from the composer (`namedViewKeys`), exactly as it reads the default
  // list's (`defaultListViewKey`). Same discipline as the #6038 block above:
  // every "legal" assertion is paired with a planted bad key on the SAME
  // fixture, so a green run is never an empty run.
  describe('named entries are keyed by the runtime identity, single spelling', () => {
    const bundle = (views: Record<string, unknown>) => ({
      translations: [{ en: { objects: { crm_lead: { label: 'Lead', _views: views } } } }],
    });

    it('an inner `name` diverging from its map key is not a legal `_views` key — the runtime never resolves it', () => {
      const stack = {
        objects: [{ name: 'crm_lead', fields: { name: { type: 'text' } } }],
        views: [
          {
            listViews: {
              my_leads: {
                name: 'open_leads',
                type: 'grid',
                data: { provider: 'object', object: 'crm_lead' },
              },
            },
          },
        ],
      };
      // The map key is the registry key…
      expect(
        validateTranslationReferences({ ...stack, ...bundle({ my_leads: { label: 'My Leads' } }) }),
      ).toEqual([]);
      // …and the inner `name` is a key nothing resolves. This spelling used to
      // be accepted ("authors write either", HotCRM); #5164's ruling — canonical
      // = the runtime identity's bare key — retires it on the named branches.
      const findings = validateTranslationReferences({
        ...stack,
        ...bundle({ open_leads: { label: 'Open Leads' } }),
      });
      expect(findings).toHaveLength(1);
      expect(findings[0].path).toBe('translations[0].en.objects.crm_lead._views.open_leads');
    });

    it('a form item is a `_views` name under NEITHER spelling — the branch the narrowing held on is retired', () => {
      // Under protocol 18 a `formViews.<key>` entry was keyed by its map key,
      // like a `listViews.<key>` entry. A form is its own item from protocol
      // 19, so neither its key nor any inner name is a view name; its copy is
      // keyed at `forms.<name>`.
      const stack = {
        objects: [{ name: 'crm_lead', fields: { name: { type: 'text' } } }],
        views: [
          {
            listViews: {
              open: { name: 'open_leads', type: 'grid', data: { provider: 'object', object: 'crm_lead' } },
            },
          },
        ],
        forms: [{ name: 'crm_lead.quick', object: 'crm_lead', type: 'simple' }],
      };
      // Lit control on the same fixture: the list entry's map key resolves.
      expect(
        validateTranslationReferences({ ...stack, ...bundle({ open: { label: 'Open' } }) }),
      ).toEqual([]);
      for (const spelling of ['quick', 'quick_form']) {
        const findings = validateTranslationReferences({
          ...stack,
          ...bundle({ open: { label: 'Open' }, [spelling]: { label: 'Quick' } }),
        });
        expect(findings.map((f) => f.path), spelling).toEqual([
          `translations[0].en.objects.crm_lead._views.${spelling}`,
        ]);
      }
      expect(
        validateTranslationReferences({
          ...stack,
          translations: [{ en: { objects: { crm_lead: { label: 'Lead' } }, forms: { 'crm_lead.quick': { label: 'Quick' } } } }],
        }),
      ).toEqual([]);
    });

    it('a form named like the default list does not rename either — the collision the registry key answered is retired', () => {
      // The #6422 sharp case, at protocol 19. Under protocol 18 the nameless
      // default `list` claimed `crm_lead.default` first, so a
      // `formViews.default` beside it was renamed `crm_lead.default_2`, and
      // the rename WAS the registry key a bundle had to spell. A form is its
      // own item now and never enters the view names this rule asks the
      // composer for: `default` resolves the list, and nothing resolves
      // `default_2`.
      const collided = {
        objects: [{ name: 'crm_lead', fields: { name: { type: 'text' } } }],
        views: [
          {
            list: { type: 'grid', data: { provider: 'object', object: 'crm_lead' } },
          },
        ],
        forms: [{ name: 'crm_lead.default', object: 'crm_lead', type: 'simple' }],
      };
      expect(
        validateTranslationReferences({
          ...collided,
          ...bundle({ default: { label: 'All' } }),
        }),
      ).toEqual([]);
      // The key the renamed form used to resolve under is an orphan now.
      const renamed = validateTranslationReferences({
        ...collided,
        ...bundle({ default: { label: 'All' }, default_2: { label: 'Form' } }),
      });
      expect(renamed.map((f) => f.path)).toEqual(['translations[0].en.objects.crm_lead._views.default_2']);
      // Planted bad key on the SAME fixture: the green above is not an empty run.
      const findings = validateTranslationReferences({
        ...collided,
        ...bundle({ default_3: { label: 'Ghost' } }),
      });
      expect(findings).toHaveLength(1);
      expect(findings[0].path).toBe('translations[0].en.objects.crm_lead._views.default_3');
    });

    it('an inner `name` that MATCHES its map key stays legal — the narrowing removes a spelling, not a view', () => {
      // The overwhelmingly common authored shape (every in-repo config): the
      // author restates the map key as `name`. One key, one spelling — the
      // map key — and it still resolves.
      const stack = {
        objects: [{ name: 'crm_lead', fields: { name: { type: 'text' } } }],
        views: [
          {
            listViews: {
              recent: { name: 'recent', type: 'grid', data: { provider: 'object', object: 'crm_lead' } },
            },
          },
        ],
      };
      expect(
        validateTranslationReferences({ ...stack, ...bundle({ recent: { label: 'Recent' } }) }),
      ).toEqual([]);
      const findings = validateTranslationReferences({
        ...stack,
        ...bundle({ recent: { label: 'Recent' }, stale: { label: 'Stale' } }),
      });
      expect(findings).toHaveLength(1);
      expect(findings[0].path).toBe('translations[0].en.objects.crm_lead._views.stale');
    });
  });

  it('resolves views embedded on the object itself', () => {
    const findings = validateTranslationReferences({
      objects: [
        {
          name: 'crm_lead',
          fields: { name: { type: 'text' } },
          listViews: { recent: { name: 'recent', type: 'grid' } },
        },
      ],
      translations: [{ en: { objects: { crm_lead: { label: 'Lead', _views: { recent: { label: 'Recent' } } } } } }],
    });
    expect(findings).toEqual([]);
  });
});

/**
 * A form's heading. Under protocol 18 it was keyed `_views.<view>.title`, by
 * the runtime identity of a form held in a view. [ADR-0159 D8] A view holds
 * lists only from protocol 19 and a form is its own item, so the heading is
 * keyed at the form's own node, `forms.<form name>.title`, and the `_views`
 * tail resolves nothing — refused, on a list view and on the key a form in a
 * view used to be translated under alike.
 */
describe('validateTranslationReferences — a form view\'s title (`_views.<view>.title`)', () => {
  const stack = (views: Record<string, unknown>, forms: Record<string, unknown> = {}) => ({
    objects: [{ name: 'crm_lead', fields: { name: { type: 'text' } } }],
    views: [
      {
        list: { type: 'grid', name: 'all_leads', label: 'All Leads', data: { provider: 'object', object: 'crm_lead' } },
      },
    ],
    forms: [
      { name: 'crm_lead.form', object: 'crm_lead', type: 'simple', title: 'New lead' },
      { name: 'crm_lead.web_to_lead', object: 'crm_lead', type: 'simple', title: 'Contact us', sections: [{ name: 'contact', fields: ['name'] }] },
      { name: 'crm_lead.quick_lead', object: 'crm_lead', type: 'simple', title: 'Quick lead' },
    ],
    translations: [{ 'zh-CN': { objects: { crm_lead: { label: '线索', _views: views } }, forms } }],
  });
  const HEADING = 'No view of object "crm_lead" carries a heading, so no title resolves this key: a view holds lists only, and a form is its own item.';

  it('accepts a title at each form item\'s own `forms.<name>` node', () => {
    const findings = validateTranslationReferences(stack({}, {
      'crm_lead.web_to_lead': { title: '联系我们' },
      'crm_lead.form': { title: '新建线索' },
      'crm_lead.quick_lead': { title: '快速线索' },
    }));
    expect(findings).toEqual([]);
  });

  it('refuses the same titles under `_views`, the key a form held in a view was translated under', () => {
    const findings = validateTranslationReferences(stack({
      web_to_lead: { title: '联系我们' },
      form: { title: '新建线索' },
      quick_lead: { title: '快速线索' },
    }));
    expect(findings.map((f) => [f.rule, f.severity, f.path])).toEqual([
      [TRANSLATION_TARGET_UNKNOWN, 'error', 'translations[0]["zh-CN"].objects.crm_lead._views.web_to_lead.title'],
      [TRANSLATION_TARGET_UNKNOWN, 'error', 'translations[0]["zh-CN"].objects.crm_lead._views.form.title'],
      [TRANSLATION_TARGET_UNKNOWN, 'error', 'translations[0]["zh-CN"].objects.crm_lead._views.quick_lead.title'],
    ]);
    expect(findings.map((f) => f.message)).toEqual([HEADING, HEADING, HEADING]);
    expect(findings[0].hint).toContain('`forms.<form name>.title`');
    expect(findings[0].hint).toContain('"crm_lead.web_to_lead"');
  });

  it('the same fixture still reports a key nothing declares (the green above is not an empty run)', () => {
    const findings = validateTranslationReferences(stack(
      { ghost_view: { label: 'x' } },
      { 'crm_lead.web_to_lead': { title: '联系我们', sections: { ghost_section: { label: 'x' } } } },
    ));
    expect(findings.map((f) => f.path).sort()).toEqual([
      'translations[0]["zh-CN"].forms["crm_lead.web_to_lead"].sections.ghost_section',
      'translations[0]["zh-CN"].objects.crm_lead._views.ghost_view',
    ]);
  });

  it('refuses a title over a LIST view by name, pointing at its `label`', () => {
    const findings = validateTranslationReferences(stack({ all_leads: { title: '全部线索' } }));
    expect(findings.map((f) => [f.rule, f.severity, f.path])).toEqual([
      [TRANSLATION_TARGET_UNKNOWN, 'error', 'translations[0]["zh-CN"].objects.crm_lead._views.all_leads.title'],
    ]);
    expect(findings[0].message).toBe(HEADING);
    expect(findings[0].hint).toContain('`_views.all_leads.label`');
  });

  it('CONTROL: a list view\'s `label` key is accepted as before', () => {
    expect(validateTranslationReferences(stack({ all_leads: { label: '全部线索' } }))).toEqual([]);
  });

  it('the key a form in a view was translated under is a non-key for every tail, `title` included', () => {
    const label = validateTranslationReferences(stack({ form: { label: '表单' } }));
    expect(label.map((f) => f.path)).toEqual(['translations[0]["zh-CN"].objects.crm_lead._views.form']);
    const title = validateTranslationReferences(stack({ form: { title: '新建线索' } }));
    expect(title.map((f) => f.path)).toEqual(['translations[0]["zh-CN"].objects.crm_lead._views.form.title']);
  });
});

/**
 * A form's thank-you panel is keyed where its heading is: at the form's own
 * node, `forms.<form name>.submitBehavior` (ADR-0159 D8). The
 * `_views.<view>.submitBehavior` tail it had under protocol 18 resolves
 * nothing: a view holds lists only and a list submits nothing.
 */
describe('validateTranslationReferences — a form view\'s thank-you panel (`_views.<view>.submitBehavior`)', () => {
  const data = { provider: 'object', object: 'crm_lead' };
  const panel = { kind: 'thank-you', title: 'Thanks!', message: 'We will reach out.' };
  const stack = (views: Record<string, unknown>, forms: Record<string, unknown> = {}) => ({
    objects: [{ name: 'crm_lead', fields: { name: { type: 'text' } } }],
    views: [
      {
        list: { type: 'grid', name: 'all_leads', label: 'All Leads', data },
      },
    ],
    forms: [
      { name: 'crm_lead.form', object: 'crm_lead', type: 'simple', submitBehavior: panel },
      { name: 'crm_lead.web_to_lead', object: 'crm_lead', type: 'simple', submitBehavior: panel },
      { name: 'crm_lead.quick_lead', object: 'crm_lead', type: 'simple', submitBehavior: panel },
    ],
    translations: [{ 'zh-CN': { objects: { crm_lead: { label: '线索', _views: views } }, forms } }],
  });
  const zh = { title: '感谢您！', message: '我们会联系您。' };
  const PANEL = 'No view of object "crm_lead" submits anything, so no thank-you panel resolves this key: a view holds lists only, and a form is its own item.';

  it('accepts a panel at each form item\'s own `forms.<name>` node', () => {
    const findings = validateTranslationReferences(stack({}, {
      'crm_lead.web_to_lead': { submitBehavior: zh },
      'crm_lead.form': { title: '新建线索', submitBehavior: zh },
      'crm_lead.quick_lead': { submitBehavior: zh },
    }));
    expect(findings).toEqual([]);
  });

  it('refuses the same panels under `_views`, the key a form held in a view was translated under', () => {
    const findings = validateTranslationReferences(stack({
      web_to_lead: { submitBehavior: zh },
      quick_lead: { submitBehavior: zh },
    }));
    expect(findings.map((f) => [f.rule, f.severity, f.path])).toEqual([
      [TRANSLATION_TARGET_UNKNOWN, 'error', 'translations[0]["zh-CN"].objects.crm_lead._views.web_to_lead.submitBehavior'],
      [TRANSLATION_TARGET_UNKNOWN, 'error', 'translations[0]["zh-CN"].objects.crm_lead._views.quick_lead.submitBehavior'],
    ]);
    expect(findings.map((f) => f.message)).toEqual([PANEL, PANEL]);
    expect(findings[0].hint).toContain('`forms.<form name>.submitBehavior`');
  });

  it('refuses a panel over a LIST view by name', () => {
    const findings = validateTranslationReferences(stack({ all_leads: { label: '全部线索', submitBehavior: zh } }));
    expect(findings.map((f) => [f.rule, f.severity, f.path])).toEqual([
      [TRANSLATION_TARGET_UNKNOWN, 'error', 'translations[0]["zh-CN"].objects.crm_lead._views.all_leads.submitBehavior'],
    ]);
    expect(findings[0].message).toBe(PANEL);
  });

  it('CONTROL: the default form\'s key stays a non-key for a tail beside the panel', () => {
    const findings = validateTranslationReferences(stack({ form: { label: '表单', submitBehavior: zh } }));
    expect(findings.map((f) => f.path)).toEqual(['translations[0]["zh-CN"].objects.crm_lead._views.form']);
  });
});

describe('validateTranslationReferences — section anchors', () => {
  it('resolves a section named on a form or a record:details page', () => {
    const stack = {
      objects: [{ name: 'crm_lead', fields: { name: { type: 'text' } } }],
      views: [
        { name: 'lead_lists', objectName: 'crm_lead', list: { type: 'grid' } },
      ],
      forms: [
        { name: 'crm_lead.intake', object: 'crm_lead', sections: [{ name: 'contact_info', label: 'Contact Info' }] },
      ],
      pages: [
        {
          name: 'lead_detail',
          object: 'crm_lead',
          regions: [
            {
              components: [
                { type: 'record:details', properties: { sections: [{ name: 'timeline', label: 'Timeline' }] } },
              ],
            },
          ],
        },
      ],
      translations: [
        {
          en: {
            objects: {
              crm_lead: {
                label: 'Lead',
                _sections: { contact_info: { label: 'Contact' }, timeline: { label: 'Timeline' } },
              },
            },
          },
        },
      ],
    };
    expect(validateTranslationReferences(stack)).toEqual([]);
  });

  it('explains that an unnamed section cannot be translated at all', () => {
    const findings = validateTranslationReferences({
      objects: [{ name: 'crm_lead', fields: { name: { type: 'text' } } }],
      forms: [{ name: 'crm_lead.intake', object: 'crm_lead', sections: [{ label: 'Deal' }] }],
      translations: [{ en: { objects: { crm_lead: { label: 'Lead', _sections: { deal_info: { label: 'Deal' } } } } } }],
    });
    expect(findings).toHaveLength(1);
    // [#22161] The remedy says why: a section is translatable only through a stable name.
    expect(findings[0].hint).toBe(
      'Sections are translatable only through a STABLE NAME: give the group/section a `key`/`name` and ' +
        'use it here, or drop the translation.',
    );
  });

  // #5415. A form's named sections are `_sections` anchors of the object it
  // binds to, wherever the list of that object sits: a correct translation of
  // a heading that DOES render must not be reported as an unknown target.
  // [ADR-0159 D9] The form is a `forms[]` item from protocol 19; under 18 it
  // was the container's default `form`, which this rule had once missed.
  it('resolves a section named on a form beside the container of its object', () => {
    const stack = {
      objects: [{ name: 'crm_lead', fields: { name: { type: 'text' } } }],
      views: [
        {
          list: { type: 'grid', name: 'all_leads', data: { provider: 'object', object: 'crm_lead' } },
        },
      ],
      forms: [
        {
          name: 'crm_lead.intake',
          object: 'crm_lead',
          type: 'simple',
          sections: [{ name: 'contact_info', label: 'Contact Info' }],
        },
      ],
      translations: [
        { en: { objects: { crm_lead: { label: 'Lead', _sections: { contact_info: { label: 'Contact' } } } } } },
      ],
    };
    expect(validateTranslationReferences(stack)).toEqual([]);
    // The retired slot is no anchor: the same section held in the container's
    // `form` resolves nothing, so the key over it is reported.
    const held = {
      ...stack,
      forms: [],
      views: [{ ...stack.views[0], form: { type: 'simple', sections: stack.forms[0].sections } }],
    };
    expect(validateTranslationReferences(held).map((f) => f.path)).toEqual([
      'translations[0].en.objects.crm_lead._sections.contact_info',
    ]);
  });

  it('binds a form by its OWN `object`, not by the list beside it', () => {
    // Two objects in one stack: the list shows leads, the form edits contacts.
    // The section belongs to whatever the form's `object` says.
    //
    // Both directions are asserted in ONE stack on purpose. "crm_lead is still
    // reported" alone would pass just as well if the form contributed NOTHING
    // (the pre-#5415 behaviour) — it is the `crm_contact` half, which resolves
    // only once the form is collected under its own binding, that makes the
    // pair falsifiable.
    const stack = (objectName: string) => ({
      objects: [
        { name: 'crm_lead', fields: { name: { type: 'text' } } },
        { name: 'crm_contact', fields: { name: { type: 'text' } } },
      ],
      views: [
        {
          list: { type: 'grid', name: 'all_leads', data: { provider: 'object', object: 'crm_lead' } },
        },
      ],
      forms: [
        {
          name: 'crm_contact.intake',
          object: 'crm_contact',
          type: 'simple',
          sections: [{ name: 'contact_info', label: 'Contact Info' }],
        },
      ],
      translations: [
        { en: { objects: { [objectName]: { label: 'X', _sections: { contact_info: { label: 'Contact' } } } } } },
      ],
    });

    expect(validateTranslationReferences(stack('crm_contact'))).toEqual([]);

    const findings = validateTranslationReferences(stack('crm_lead'));
    expect(findings).toHaveLength(1);
    expect(findings[0].path).toBe('translations[0].en.objects.crm_lead._sections.contact_info');
  });
});

/**
 * #13835 — the `_tabs` leg, the `flows` leg of #11608 one group over.
 *
 * The asymmetry it closes: `collectExpectedEntries` already emits
 * `objects.<obj>._tabs.<tab>.label` and `os i18n check` DEMANDS a translation
 * for it, while this rule walked `fields` / `options` / `_views` / `_sections` /
 * `_actions` and never `_tabs` — so a key naming a preset that had been renamed
 * away warned nobody, and the tab bar rendered in the source locale above a
 * fully localized grid with every gate green.
 *
 * A list page carrying `interfaceConfig.userFilters.tabs` is the fixture shape
 * throughout, because it is the only carrier of `ViewTabSchema` that anything
 * renders (`translateInterfaceTabs`).
 */
describe('validateTranslationReferences — filter-preset tabs (#13835)', () => {
  /** A lead list page whose preset bar declares `urgent` and `mine`. */
  const tabStack = (translations: unknown[], page?: Record<string, unknown>) => ({
    objects: [{ name: 'crm_lead', fields: { name: { type: 'text' } } }],
    pages: [
      page ?? {
        name: 'lead_list',
        object: 'crm_lead',
        interfaceConfig: {
          userFilters: {
            element: 'tabs',
            tabs: [
              { name: 'urgent', label: 'Urgent', filter: [] },
              { name: 'mine', label: 'Mine', filter: [] },
            ],
          },
        },
      },
    ],
    translations,
  });

  it('flags a `_tabs` key naming a preset no page declares', () => {
    const findings = validateTranslationReferences(
      tabStack([
        { 'zh-CN': { objects: { crm_lead: { _tabs: { overdue: { label: '逾期' } } } } } },
      ]),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('error');
    expect(findings[0].rule).toBe(TRANSLATION_TARGET_UNKNOWN);
    expect(findings[0].path).toBe('translations[0]["zh-CN"].objects.crm_lead._tabs.overdue');
    expect(findings[0].hint).toBe("Match the key to the tab's `name` (not its label), or drop it if the preset was renamed or removed.");
  });

  it('accepts a `_tabs` key naming a declared preset', () => {
    const findings = validateTranslationReferences(
      tabStack([
        { 'zh-CN': { objects: { crm_lead: { _tabs: { urgent: { label: '紧急' }, mine: { label: '我的' } } } } } },
      ]),
    );
    expect(findings).toEqual([]);
  });

  // The false-negative direction, stated as one falsifiable pair: without the
  // leg BOTH bundles above are silent, so "orphan reported" alone does not
  // distinguish this rule from one that reports every `_tabs` key. The valid
  // half is what makes the orphan half mean something.
  it('separates the two directions on ONE stack', () => {
    const findings = validateTranslationReferences(
      tabStack([
        {
          en: {
            objects: {
              crm_lead: { _tabs: { urgent: { label: 'Urgent' }, overdue: { label: 'Overdue' } } },
            },
          },
        },
      ]),
    );
    expect(findings.map((f) => f.path)).toEqual([
      'translations[0].en.objects.crm_lead._tabs.overdue',
    ]);
  });

  it('binds tabs by `interfaceConfig.source` over the page-level `object`', () => {
    // The resolver's own order (`translateInterfaceTabs`): the preset bar
    // filters the records `interfaceConfig.source` names, which need not be the
    // page's record binding. Both directions in one fixture — "crm_lead is
    // still reported" alone would pass just as well if the page contributed
    // nothing at all, and it is the `crm_contact` half that falsifies that.
    const stack = (objectName: string) => ({
      objects: [
        { name: 'crm_lead', fields: { name: { type: 'text' } } },
        { name: 'crm_contact', fields: { name: { type: 'text' } } },
      ],
      pages: [
        {
          name: 'mixed',
          object: 'crm_lead',
          interfaceConfig: {
            source: 'crm_contact',
            userFilters: { element: 'tabs', tabs: [{ name: 'urgent', filter: [] }] },
          },
        },
      ],
      translations: [{ en: { objects: { [objectName]: { _tabs: { urgent: { label: 'Urgent' } } } } } }],
    });

    expect(validateTranslationReferences(stack('crm_contact'))).toEqual([]);

    const findings = validateTranslationReferences(stack('crm_lead'));
    expect(findings).toHaveLength(1);
    expect(findings[0].path).toBe('translations[0].en.objects.crm_lead._tabs.urgent');
  });

  it('reads one preset name authored on several pages over the same object as one tab', () => {
    // `walkObjectTabs` de-duplicates through an index so it emits each key
    // once; the universe is a Set, which is the same fact with nothing to
    // choose between two authorings. [#22161] The de-duplication was visible
    // only in the declared-tab list the fix line used to print; what stays
    // observable is that both pages' presets resolve and the ghost still fires.
    const findings = validateTranslationReferences({
      objects: [{ name: 'crm_lead', fields: { name: { type: 'text' } } }],
      pages: [
        {
          name: 'lead_list',
          object: 'crm_lead',
          interfaceConfig: { userFilters: { tabs: [{ name: 'urgent', filter: [] }] } },
        },
        {
          name: 'lead_board',
          object: 'crm_lead',
          interfaceConfig: { userFilters: { tabs: [{ name: 'urgent', filter: [] }, { name: 'mine', filter: [] }] } },
        },
      ],
      translations: [{ en: { objects: { crm_lead: { _tabs: { ghost: { label: 'Ghost' }, urgent: { label: 'Urgent' }, mine: { label: 'Mine' } } } } } }],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0].path).toBe('translations[0].en.objects.crm_lead._tabs.ghost');
  });

  it('says so when the object declares no preset bar at all, and names the dead carrier', () => {
    // `ListViewSchema.tabs` is `ViewTabSchema`'s other carrier and has no
    // renderer in either repo, so a `_tabs` key written for one resolves
    // nowhere. The hint has to say that, or an author reads the finding as a
    // bug in the rule and "fixes" it by moving the tab to a list view. [#22161]
    // It says it as its one remedy line: declare the tab where it resolves.
    const findings = validateTranslationReferences({
      objects: [{ name: 'crm_lead', fields: { name: { type: 'text' } } }],
      views: [
        {
          name: 'lead_list',
          objectName: 'crm_lead',
          tabs: [{ name: 'urgent', label: 'Urgent' }],
        },
      ],
      translations: [{ en: { objects: { crm_lead: { _tabs: { urgent: { label: 'Urgent' } } } } } }],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0].path).toBe('translations[0].en.objects.crm_lead._tabs.urgent');
    expect(findings[0].hint).toBe(
      "Declare the tab in a page's `interfaceConfig.userFilters.tabs` (a list view's own `tabs` has no " +
        'renderer), or drop the key.',
    );
  });

  it('reads the preset bar on a source-authored page, which the component walk skips', () => {
    // `walkPageComponents` skips `kind: 'html' | 'react' | 'jsx'` because their
    // `regions` are a derived cache. `interfaceConfig` is authored metadata at
    // the page root, and neither `translateInterfaceTabs` nor `walkObjectTabs`
    // consults `kind` — so skipping it here would report a key the runtime
    // resolves.
    const findings = validateTranslationReferences(
      tabStack(
        [{ en: { objects: { crm_lead: { _tabs: { urgent: { label: 'Urgent' } } } } } }],
        {
          name: 'lead_list',
          kind: 'react',
          object: 'crm_lead',
          source: 'export default () => null;',
          interfaceConfig: { userFilters: { tabs: [{ name: 'urgent', filter: [] }] } },
        },
      ),
    );
    expect(findings).toEqual([]);
  });

  it('suggests the near-miss spelling of a real preset', () => {
    const findings = validateTranslationReferences(
      tabStack([{ en: { objects: { crm_lead: { _tabs: { urgnt: { label: 'Urgent' } } } } } }]),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].message).toContain('Did you mean "urgent"?');
  });
});

/**
 * #5415, pinned against the metadata the repo actually ships.
 *
 * `examples/app-showcase` is imported here rather than reduced by hand on
 * purpose: the defect was an anchor MISSING from a list, and a hand-written
 * fixture can only pin the anchors whoever wrote it remembered. The showcase
 * contact surface is the exact shape that exposed it —
 *
 *   - the object declares `field.group` and NO `fieldGroups[]`, so the object
 *     side contributes no section anchor at all;
 *   - the container's default `form` names all four sections;
 *   - `formViews.create` names none of its own (a sparse create override with
 *     one unnamed section) — which is what keeps the "still reports a real
 *     unknown" control below honest.
 *
 * So every `_sections` key this surface legitimately carries comes from
 * `view.form.sections[].name`, and nothing else.
 */
describe('validateTranslationReferences — the showcase contact surface (#5415)', () => {
  const showcaseContactStack = (translations: unknown[]) => ({
    objects: [Contact],
    views: [ContactViews],
    translations,
  });

  /**
   * The same surface, read from the frozen snapshot instead of `examples/**`
   * (#8515). Used by the ONE case here whose control depends on
   * `formViews.create`'s section having no name: that namelessness is the defect
   * #8231 is fixing, and pinning it live made this rule's coverage require the
   * shipped app to stay broken. The cases above keep reading the live app,
   * because what they pin — the four named sections, and `_views.default` — is
   * what it gets right.
   */
  const snapshotContactStack = (translations: unknown[]) => ({
    objects: [SnapshotContact],
    views: [SnapshotContactViews],
    translations,
  });

  const sectionBundle = (sections: Record<string, unknown>) => [
    { 'zh-CN': { objects: { showcase_contact: { _sections: sections } } } },
  ];

  it('accepts every section the default form names', () => {
    // `ObjectForm` renders these four headings and resolves each through
    // `sectionLabel(object, section.name, …)` — translating them is correct.
    const findings = validateTranslationReferences(
      showcaseContactStack(
        sectionBundle({
          contact: { label: '联系方式' },
          work: { label: '工作' },
          status: { label: '状态' },
          notes: { label: '备注' },
        }),
      ),
    );
    expect(findings).toEqual([]);
  }, 60_000);

  it('accepts `_views.default` — the key this very surface ships, and the one it was told to ship (#6038)', () => {
    // The specimen behind #5164/#6038, on the real metadata rather than a
    // reduction: `ContactViews` declares a nameless default `list`, the CLI
    // i18n walker demands `objects.showcase_contact._views.default.label`
    // (#6124), and `examples/app-showcase` ships exactly that key. Before this
    // rule read the key from the composer it answered "no view of object
    // showcase_contact declares `default`" — one `os lint` run, two rules, no
    // author action that satisfied both. The control below keeps this honest:
    // `list`, the spelling the walker used to demand, is NOT legal.
    expect(
      validateTranslationReferences(
        showcaseContactStack([
          { 'zh-CN': { objects: { showcase_contact: { _views: { default: { label: '联系人' } } } } } },
        ]),
      ),
    ).toEqual([]);

    const stale = validateTranslationReferences(
      showcaseContactStack([
        { 'zh-CN': { objects: { showcase_contact: { _views: { list: { label: '联系人' } } } } } },
      ]),
    );
    expect(stale).toHaveLength(1);
    expect(stale[0].path).toBe('translations[0]["zh-CN"].objects.showcase_contact._views.list');
    expect(stale[0].hint).toContain('default');
  }, 60_000);

  it('still reports a section name nothing declares, and names the real ones', () => {
    // The over-widening control: `contract` is a typo of `contact`, and
    // `who_is_this` is the LABEL of `formViews.create`'s unnamed section — an
    // unnamed section is not translatable, so neither key may resolve.
    const findings = validateTranslationReferences(
      snapshotContactStack(sectionBundle({ contract: { label: '合同' }, who_is_this: { label: '这是谁' } })),
    );
    expect(findings).toHaveLength(2);
    expect(findings.map((f) => f.rule)).toEqual([TRANSLATION_TARGET_UNKNOWN, TRANSLATION_TARGET_UNKNOWN]);
    expect(findings.map((f) => f.path)).toEqual([
      'translations[0]["zh-CN"].objects.showcase_contact._sections.contract',
      'translations[0]["zh-CN"].objects.showcase_contact._sections.who_is_this',
    ]);
    // The real anchors resolve (the case above); the typo is offered its
    // nearest. [#22161] The fix line no longer enumerates the anchors.
    expect(findings[0].message).toContain('Did you mean "contact"?');
    for (const finding of findings) {
      expect(finding.hint).not.toContain('Declared sections');
      expect(finding.hint).not.toContain('declares no named section at all');
    }
  }, 60_000);
});

/**
 * #13835 — the coverage pin: the object branch's legs, held equal to
 * `ObjectTranslationDataSchema`'s key set.
 *
 * **Why a pin rather than a comment.** `_tabs` was not skipped by anyone's
 * decision — it arrived after the object branch was written, and the branch had
 * no way to notice. That is a defect of the CLASS "a group joined the shape and
 * no leg followed", and the same silence is available to the next group. This
 * ledger is the mechanical answer: it names every key the schema declares and
 * what this rule does about it, and the first assertion holds the two sets
 * equal, so a new group fails HERE — at a test whose name says what is missing
 * — rather than shipping a demanded-but-unchecked key.
 *
 * **The classification is not self-certifying.** A ledger of names alone would
 * let a new group be waved through by writing one line, which is the same
 * silence one layer up. So every `reference-checked` entry carries a bundle
 * whose key names something the stack does not declare, and the second
 * assertion requires that bundle to actually produce a finding. Claiming
 * coverage therefore costs a working leg; the only cheap route is
 * `leaf-copy`, which has to state a reason and is a deliberate, reviewable act.
 */
describe('validateTranslationReferences — object-branch coverage vs the schema (#13835)', () => {
  /** A stack declaring one real instance of every referenceable group. */
  const coverageStack = (objectNode: Record<string, unknown>) => ({
    objects: [
      {
        name: 'crm_lead',
        fields: { name: { type: 'text', label: 'Name' } },
        fieldGroups: [{ key: 'basics', label: 'Basics' }],
        actions: [{ name: 'convert_lead', label: 'Convert' }],
        validations: [{ name: 'lead_needs_name', type: 'script', message: 'Name is required' }],
        activityMilestones: [{ field: 'name', value: 'won', summary: 'Lead won: {name}' }],
      },
    ],
    views: [{ name: 'open_leads', objectName: 'crm_lead', label: 'Open Leads' }],
    pages: [
      {
        name: 'lead_list',
        object: 'crm_lead',
        interfaceConfig: { userFilters: { tabs: [{ name: 'urgent', filter: [] }] } },
      },
    ],
    translations: [{ en: { objects: { crm_lead: objectNode } } }],
  });

  type Coverage =
    | { kind: 'reference-checked'; ghost: Record<string, unknown>; path: string }
    | { kind: 'leaf-copy'; why: string };

  /**
   * Every key of `ObjectTranslationDataSchema`, and this rule's disposition.
   *
   * `leaf-copy` is the honest classification for a key whose VALUE is prose:
   * there is no identifier in it to resolve, so there is no reference to check
   * and a leg would have nothing to say. Group keys are the opposite — each is
   * a record keyed by a machine name that either exists in this stack or does
   * not.
   */
  const COVERAGE: Record<string, Coverage> = {
    label: { kind: 'leaf-copy', why: "the object's own translated label — prose, no identifier to resolve" },
    pluralLabel: { kind: 'leaf-copy', why: 'prose' },
    description: { kind: 'leaf-copy', why: 'prose' },
    fields: {
      kind: 'reference-checked',
      ghost: { fields: { ghost_field: { label: 'Ghost' } } },
      path: 'translations[0].en.objects.crm_lead.fields.ghost_field',
    },
    _views: {
      kind: 'reference-checked',
      ghost: { _views: { ghost_view: { label: 'Ghost' } } },
      path: 'translations[0].en.objects.crm_lead._views.ghost_view',
    },
    _sections: {
      kind: 'reference-checked',
      ghost: { _sections: { ghost_section: { label: 'Ghost' } } },
      path: 'translations[0].en.objects.crm_lead._sections.ghost_section',
    },
    _actions: {
      kind: 'reference-checked',
      ghost: { _actions: { ghost_action: { label: 'Ghost' } } },
      path: 'translations[0].en.objects.crm_lead._actions.ghost_action',
    },
    _tabs: {
      kind: 'reference-checked',
      ghost: { _tabs: { ghost_tab: { label: 'Ghost' } } },
      path: 'translations[0].en.objects.crm_lead._tabs.ghost_tab',
    },
    _relatedLists: {
      kind: 'reference-checked',
      ghost: { _relatedLists: { ghost_list: { label: 'Ghost' } } },
      path: 'translations[0].en.objects.crm_lead._relatedLists.ghost_list',
    },
    _validations: {
      kind: 'reference-checked',
      ghost: { _validations: { ghost_rule: { message: 'Ghost' } } },
      path: 'translations[0].en.objects.crm_lead._validations.ghost_rule',
    },
    _milestones: {
      kind: 'reference-checked',
      ghost: { _milestones: { name: { ghost_value: { summary: 'Ghost' } } } },
      path: 'translations[0].en.objects.crm_lead._milestones.name.ghost_value',
    },
  };

  it('classifies every key `ObjectTranslationDataSchema` declares, and no key it does not', () => {
    // Read off the schema itself, so the pin tracks the contract rather than a
    // transcription of it that can drift.
    const declared = Object.keys(
      (ObjectTranslationDataSchema as unknown as { shape: Record<string, unknown> }).shape,
    ).sort();
    expect(Object.keys(COVERAGE).sort()).toEqual(declared);
  });

  it('backs every `reference-checked` claim with a leg that actually reports', () => {
    for (const [key, coverage] of Object.entries(COVERAGE)) {
      if (coverage.kind !== 'reference-checked') continue;
      const findings = validateTranslationReferences(coverageStack(coverage.ghost));
      expect(findings.map((f) => f.path), `group "${key}" has no working leg`).toEqual([coverage.path]);
      expect(findings[0].rule).toBe(TRANSLATION_TARGET_UNKNOWN);
    }
  });

  it('accepts a bundle that names the real instance of every group at once', () => {
    // The over-reporting control for the assertion above: the same eight-key
    // shape, spelled correctly, must be silent — otherwise "one finding per
    // ghost" could be a rule that reports everything.
    const findings = validateTranslationReferences(
      coverageStack({
        label: 'Lead',
        pluralLabel: 'Leads',
        description: 'A sales lead',
        fields: { name: { label: 'Name' } },
        _views: { open_leads: { label: 'Open' } },
        _sections: { basics: { label: 'Basics' } },
        _actions: { convert_lead: { label: 'Convert' } },
        _tabs: { urgent: { label: 'Urgent' } },
        _validations: { lead_needs_name: { message: 'A name is required' } },
        _milestones: { name: { won: { summary: 'Lead won: {name}' } } },
      }),
    );
    expect(findings).toEqual([]);
  });
});

/**
 * #21216 — every KEYED child of an action's translation entry, judged against
 * the declaration `translateAction` reads it through, at both addresses
 * (`objects.<obj>._actions.<name>` and `globalActions.<name>`).
 *
 * `params.<name>` was the only one judged; `outcomeMessages.<outcome>` (#21095)
 * and `resultDialog.fields.<path>` joined the shape with no leg following, so a
 * key the action does not declare parsed, linted clean and was read by nothing.
 * The dialog's prose leaves followed in #21264: under an action with no
 * `resultDialog` they are read by nothing either.
 */
describe('validateTranslationReferences — keyed children of an action entry (#21216)', () => {
  /**
   * Spec-legal actions, one per keyed group, bound and object-less. Kept apart
   * because `outcomeMessages` is refused beside `resultDialog`.
   */
  const actionStack = (bundle: Record<string, unknown>) => ({
    objects: [{ name: 'crm_env', label: 'Env', fields: { name: { type: 'text', label: 'Name' } } }],
    actions: [
      {
        name: 'archive_env',
        label: 'Archive',
        objectName: 'crm_env',
        type: 'script',
        target: 'archiveEnv',
        outcomeMessages: { archived: 'Archived.', already_archived: 'Already archived.' },
        params: [
          {
            name: 'mode',
            label: 'Mode',
            type: 'select',
            options: [
              { value: 'soft', label: 'Soft' },
              { value: 'hard', label: 'Hard delete' },
            ],
          },
          { field: 'name' },
          { name: 'reason', label: 'Reason', type: 'text' },
        ],
      },
      {
        name: 'rotate_secret',
        label: 'Rotate',
        objectName: 'crm_env',
        type: 'api',
        target: '/api/v1/rotate',
        resultDialog: {
          title: 'Secret',
          fields: [
            { path: 'client.secret', label: 'Secret' },
            { path: 'token' },
            // [#34652] A table field: its columns' headers are keyed under `resultDialog.columns`.
            { path: 'rows', format: 'table', columns: [{ path: 'id', label: 'ID' }, { path: 'error.message', label: 'Why' }] },
          ],
        },
      },
      { name: 'plain_env', label: 'Plain', objectName: 'crm_env', type: 'script', target: 'plainEnv' },
      // [#39182] A dialog host with a notice, bound and object-less.
      {
        name: 'invite_env',
        label: 'Invite',
        objectName: 'crm_env',
        type: 'api',
        target: '/api/v1/invite',
        params: [{ name: 'email', label: 'Email', type: 'email' }],
        notices: { mail_not_delivered: { severity: 'warning', title: 'No email', body: 'No email will be sent.', visible: 'features.emailDelivery != true' } },
      },
      {
        name: 'invite_org',
        label: 'Invite (org)',
        type: 'api',
        target: '/api/v1/invite',
        confirmText: 'Invite?',
        notices: { mail_not_delivered: { title: 'No email' } },
      },
      {
        name: 'check_updates',
        label: 'Check',
        type: 'api',
        target: '/api/v1/updates',
        outcomeMessages: { up_to_date: 'Up to date.' },
      },
      {
        name: 'mint_token',
        label: 'Mint',
        type: 'api',
        target: '/api/v1/mint',
        resultDialog: { fields: [{ path: 'token' }, { path: 'rows', format: 'table', columns: [{ path: 'id' }] }] },
      },
      // [#31885] A preflight panel with declared fields, bound and object-less,
      // and a bound one that declares none (its panel shows the answer as JSON).
      {
        name: 'upgrade_env',
        label: 'Upgrade',
        objectName: 'crm_env',
        type: 'api',
        target: '/api/v1/upgrade',
        params: [{ name: 'version', label: 'Version', type: 'text' }],
        preflight: {
          read: { url: '/api/v1/upgrade-plan?version=${param.version}' },
          fields: [
            { path: 'verdict.summary', label: 'Verdict' },
            { path: 'findings' },
            { path: 'steps', format: 'table', columns: [{ path: 'step.name', label: 'Step' }] },
          ],
        },
      },
      {
        name: 'bare_upgrade_env',
        label: 'Upgrade (bare)',
        objectName: 'crm_env',
        type: 'api',
        target: '/api/v1/upgrade',
        params: [{ name: 'version', label: 'Version', type: 'text' }],
        preflight: { read: { url: '/api/v1/upgrade-plan?version=${param.version}' } },
      },
      {
        name: 'upgrade_pkg',
        label: 'Upgrade package',
        type: 'api',
        target: '/api/v1/upgrade',
        params: [{ name: 'version', label: 'Version', type: 'text' }],
        preflight: {
          read: { url: '/api/v1/upgrade-plan?version=${param.version}' },
          fields: [{ path: 'findings', label: 'Findings' }, { path: 'steps', format: 'table', columns: [{ path: 'step.name' }] }],
        },
      },
    ],
    translations: [{ 'zh-CN': bundle }],
  });
  const onEnv = (actions: Record<string, unknown>) => ({ objects: { crm_env: { _actions: actions } } });
  const ENV = 'translations[0]["zh-CN"].objects.crm_env._actions';
  const GLOBAL = 'translations[0]["zh-CN"].globalActions';

  describe('outcomeMessages.<outcome>', () => {
    it('refuses an outcome `_actions.<name>` does not declare, at the code and level `params` uses', () => {
      const findings = validateTranslationReferences(
        actionStack(onEnv({ archive_env: { outcomeMessages: { archived: '已归档。', restored: '已恢复。' } } })),
      );
      expect(findings.map((f) => [f.rule, f.severity, f.path])).toEqual([
        [TRANSLATION_TARGET_UNKNOWN, 'error', `${ENV}.archive_env.outcomeMessages.restored`],
      ]);
    });

    it('refuses an outcome `globalActions.<name>` does not declare', () => {
      const findings = validateTranslationReferences(
        actionStack({ globalActions: { check_updates: { outcomeMessages: { up_to_date: '已是最新。', stale: '已过期。' } } } }),
      );
      expect(findings.map((f) => [f.rule, f.severity, f.path])).toEqual([
        [TRANSLATION_TARGET_UNKNOWN, 'error', `${GLOBAL}.check_updates.outcomeMessages.stale`],
      ]);
    });

    it('accepts every outcome the action declares, at both addresses (the control)', () => {
      expect(
        validateTranslationReferences(
          actionStack({
            ...onEnv({ archive_env: { outcomeMessages: { archived: '已归档。', already_archived: '早已归档。' } } }),
            globalActions: { check_updates: { outcomeMessages: { up_to_date: '已是最新。' } } },
          }),
        ),
      ).toEqual([]);
    });

    it('refuses every outcome on an action that declares no `outcomeMessages` — nothing reads the map', () => {
      const findings = validateTranslationReferences(
        actionStack(onEnv({ plain_env: { outcomeMessages: { archived: '已归档。' } } })),
      );
      expect(findings.map((f) => [f.rule, f.severity, f.path])).toEqual([
        [TRANSLATION_TARGET_UNKNOWN, 'error', `${ENV}.plain_env.outcomeMessages.archived`],
      ]);
    });
  });

  describe('notices.<notice> (#39182)', () => {
    it('refuses a notice `_actions.<name>` does not declare', () => {
      const findings = validateTranslationReferences(
        actionStack(onEnv({ invite_env: { notices: { mail_not_delivered: { body: '不会发送邮件。' }, mail_not_deliverd: { body: '拼错' } } } })),
      );
      expect(findings.map((f) => [f.rule, f.severity, f.path])).toEqual([
        [TRANSLATION_TARGET_UNKNOWN, 'error', `${ENV}.invite_env.notices.mail_not_deliverd`],
      ]);
      expect(findings[0]?.message).toContain('mail_not_delivered');
    });

    it('refuses a notice `globalActions.<name>` does not declare', () => {
      const findings = validateTranslationReferences(
        actionStack({ globalActions: { invite_org: { notices: { ghost: { title: '幽灵' } } } } }),
      );
      expect(findings.map((f) => [f.rule, f.severity, f.path])).toEqual([
        [TRANSLATION_TARGET_UNKNOWN, 'error', `${GLOBAL}.invite_org.notices.ghost`],
      ]);
    });

    it('accepts every notice the action declares, at both addresses (the control)', () => {
      expect(
        validateTranslationReferences(
          actionStack({
            ...onEnv({ invite_env: { notices: { mail_not_delivered: { title: '不会发送邮件', body: '此部署不投递邮件。' } } } }),
            globalActions: { invite_org: { notices: { mail_not_delivered: { title: '不发邮件' } } } },
          }),
        ),
      ).toEqual([]);
    });

    it('refuses a leaf the declared notice does not author: the bundle translates text, it does not add it', () => {
      const findings = validateTranslationReferences(
        actionStack({ globalActions: { invite_org: { notices: { mail_not_delivered: { title: '不发邮件', body: '多出来的正文' } } } } }),
      );
      expect(findings.map((f) => [f.rule, f.severity, f.path])).toEqual([
        [TRANSLATION_TARGET_UNKNOWN, 'error', `${GLOBAL}.invite_org.notices.mail_not_delivered.body`],
      ]);
    });

    it('refuses every notice on an action that declares no `notices`', () => {
      const findings = validateTranslationReferences(
        actionStack(onEnv({ plain_env: { notices: { mail_not_delivered: { body: '不会发送邮件。' } } } })),
      );
      expect(findings.map((f) => [f.rule, f.severity, f.path])).toEqual([
        [TRANSLATION_TARGET_UNKNOWN, 'error', `${ENV}.plain_env.notices.mail_not_delivered`],
      ]);
    });
  });

  describe('resultDialog.fields.<path>', () => {
    it('refuses a result field `_actions.<name>` does not declare, quoting a dotted path as ONE key', () => {
      const findings = validateTranslationReferences(
        actionStack(
          onEnv({
            rotate_secret: {
              resultDialog: { title: '密钥', fields: { 'client.secret': '密钥', token: '令牌', 'client.ghost': '幽灵' } },
            },
          }),
        ),
      );
      expect(findings.map((f) => [f.rule, f.severity, f.path])).toEqual([
        [TRANSLATION_TARGET_UNKNOWN, 'error', `${ENV}.rotate_secret.resultDialog.fields["client.ghost"]`],
      ]);
    });

    it('refuses a result field `globalActions.<name>` does not declare', () => {
      const findings = validateTranslationReferences(
        actionStack({ globalActions: { mint_token: { resultDialog: { fields: { token: '令牌', ghost_token: '幽灵' } } } } }),
      );
      expect(findings.map((f) => [f.rule, f.severity, f.path])).toEqual([
        [TRANSLATION_TARGET_UNKNOWN, 'error', `${GLOBAL}.mint_token.resultDialog.fields.ghost_token`],
      ]);
    });

    it('accepts every declared path, at both addresses (the control)', () => {
      expect(
        validateTranslationReferences(
          actionStack({
            ...onEnv({ rotate_secret: { resultDialog: { fields: { 'client.secret': '密钥', token: '令牌' } } } }),
            globalActions: { mint_token: { resultDialog: { title: '令牌', fields: { token: '令牌' } } } },
          }),
        ),
      ).toEqual([]);
    });

    it('refuses a result field on an action that declares no `resultDialog`', () => {
      const findings = validateTranslationReferences(
        actionStack(onEnv({ plain_env: { resultDialog: { fields: { token: '令牌' } } } })),
      );
      expect(findings.map((f) => [f.rule, f.severity, f.path])).toEqual([
        [TRANSLATION_TARGET_UNKNOWN, 'error', `${ENV}.plain_env.resultDialog.fields.token`],
      ]);
    });
  });

  /**
   * #21264 — the dialog's prose leaves. `resolveActionResultDialog` returns
   * before any lookup when the action declares no `resultDialog`, so these are
   * judged on that one fact; under a declared dialog every leaf is read, even
   * one the dialog does not author itself (`mint_token` declares no `title`).
   */
  describe('resultDialog.title / .description / .acknowledge', () => {
    it('refuses each leaf under `_actions.<name>` when the action declares no `resultDialog`, at the code and level `params` uses', () => {
      const findings = validateTranslationReferences(
        actionStack(
          onEnv({
            plain_env: {
              label: '普通',
              resultDialog: { title: '无对话框', description: '无说明', acknowledge: '知道了', fields: { token: '令牌' } },
            },
          }),
        ),
      );
      expect(findings.map((f) => [f.rule, f.severity, f.path])).toEqual([
        [TRANSLATION_TARGET_UNKNOWN, 'error', `${ENV}.plain_env.resultDialog.title`],
        [TRANSLATION_TARGET_UNKNOWN, 'error', `${ENV}.plain_env.resultDialog.description`],
        [TRANSLATION_TARGET_UNKNOWN, 'error', `${ENV}.plain_env.resultDialog.acknowledge`],
        [TRANSLATION_TARGET_UNKNOWN, 'error', `${ENV}.plain_env.resultDialog.fields.token`],
      ]);
    });

    it('refuses a leaf under `globalActions.<name>` when the object-less action declares no `resultDialog`', () => {
      const findings = validateTranslationReferences(
        actionStack({ globalActions: { check_updates: { resultDialog: { acknowledge: '好的' } } } }),
      );
      expect(findings.map((f) => [f.rule, f.severity, f.path])).toEqual([
        [TRANSLATION_TARGET_UNKNOWN, 'error', `${GLOBAL}.check_updates.resultDialog.acknowledge`],
      ]);
    });

    it('accepts every leaf under a declared dialog at both addresses, one the dialog does not author included (the control)', () => {
      expect(
        validateTranslationReferences(
          actionStack({
            ...onEnv({ rotate_secret: { resultDialog: { title: '密钥', description: '请保存', acknowledge: '已保存' } } }),
            globalActions: { mint_token: { resultDialog: { title: '令牌', description: '请保存', acknowledge: '已保存' } } },
          }),
        ),
      ).toEqual([]);
    });
  });

  describe('submitText — the param dialog\'s button (#27944)', () => {
    it('errors on a `submitText` under an action that declares no params, at both addresses', () => {
      const findings = validateTranslationReferences(
        actionStack({ ...onEnv({ plain_env: { submitText: '发送' } }), globalActions: { mint_token: { submitText: '生成' } } }),
      );
      expect(findings.map((f) => [f.rule, f.severity, f.path])).toEqual([
        [TRANSLATION_TARGET_UNKNOWN, 'error', `${ENV}.plain_env.submitText`],
        [TRANSLATION_TARGET_UNKNOWN, 'error', `${GLOBAL}.mint_token.submitText`],
      ]);
      expect(findings[0].message).toMatch(/^Translations carry a param dialog `submitText`, but action "plain_env" declares no `params`/);
    });

    it('accepts it under an action that collects params (the control)', () => {
      expect(validateTranslationReferences(actionStack(onEnv({ archive_env: { submitText: '归档' } })))).toEqual([]);
    });
  });

  describe('cancelText — the dismiss button of either pre-run dialog (#28519)', () => {
    // `actionStack` declares no `confirmText` anywhere, so the confirm
    // dialog's host is added here: a param-less action that asks first.
    const withConfirmHost = (bundle: Record<string, unknown>) => {
      const stack = actionStack(bundle);
      (stack.actions as Array<Record<string, unknown>>).push({
        name: 'retire_env',
        label: 'Retire',
        objectName: 'crm_env',
        type: 'script',
        target: 'retireEnv',
        confirmText: 'Retire this environment?',
      });
      return stack;
    };

    it('errors on a `cancelText` under an action that declares neither confirmText nor params, at both addresses', () => {
      const findings = validateTranslationReferences(
        withConfirmHost({ ...onEnv({ plain_env: { cancelText: '保留' } }), globalActions: { mint_token: { cancelText: '保留' } } }),
      );
      expect(findings.map((f) => [f.rule, f.severity, f.path])).toEqual([
        [TRANSLATION_TARGET_UNKNOWN, 'error', `${ENV}.plain_env.cancelText`],
        [TRANSLATION_TARGET_UNKNOWN, 'error', `${GLOBAL}.mint_token.cancelText`],
      ]);
      expect(findings[0].message).toMatch(/^Translations carry a dialog `cancelText`, but action "plain_env" declares neither `confirmText` nor `params`/);
    });

    it('accepts it under the confirm dialog\'s host and under the param dialog\'s host (the controls)', () => {
      expect(
        validateTranslationReferences(withConfirmHost(onEnv({ retire_env: { cancelText: '保留' }, archive_env: { cancelText: '不归档' } }))),
      ).toEqual([]);
    });
  });

  describe('params.<name>.options.<value>', () => {
    it('warns on an option key a declared param does not declare, as the field `options` leg does', () => {
      const findings = validateTranslationReferences(
        actionStack(
          onEnv({
            archive_env: { params: { mode: { options: { soft: '软', hard: '硬', 'Hard delete': '彻底删除', purge: '清除' } } } },
          }),
        ),
      );
      expect(findings.map((f) => [f.rule, f.severity, f.path])).toEqual([
        [TRANSLATION_OPTION_KEY_UNKNOWN, 'warning', `${ENV}.archive_env.params.mode.options.Hard delete`],
        [TRANSLATION_OPTION_KEY_UNKNOWN, 'warning', `${ENV}.archive_env.params.mode.options.purge`],
      ]);
    });

    it('warns once on an options map under a param that declares no options and references no field', () => {
      const findings = validateTranslationReferences(
        actionStack(onEnv({ archive_env: { params: { reason: { label: '原因', options: { a: 'A' } } } } })),
      );
      expect(findings.map((f) => [f.rule, f.severity, f.path])).toEqual([
        [TRANSLATION_OPTION_KEY_UNKNOWN, 'warning', `${ENV}.archive_env.params.reason.options`],
      ]);
    });

    it('leaves a FIELD-BACKED param with no inline options unjudged — its list is inherited at render time', () => {
      expect(
        validateTranslationReferences(
          actionStack(onEnv({ archive_env: { params: { name: { label: '名称', options: { anything: '任意' } } } } })),
        ),
      ).toEqual([]);
    });

    it('judges an undeclared param once, as the param — never its option keys as well', () => {
      const findings = validateTranslationReferences(
        actionStack(onEnv({ archive_env: { params: { ghost: { options: { soft: '软' } } } } })),
      );
      expect(findings.map((f) => [f.rule, f.severity, f.path])).toEqual([
        [TRANSLATION_TARGET_UNKNOWN, 'error', `${ENV}.archive_env.params.ghost`],
      ]);
    });
  });

  /**
   * [#31885] `preflight.fields.<path>` — the `resultDialog.fields` rule on the
   * preflight panel: keyed by a declared field's literal `path`, read by
   * `resolveActionPreflight` for those fields only.
   */
  describe('preflight.fields.<path>', () => {
    it('refuses a preflight field `_actions.<name>` does not declare, quoting a dotted path as ONE key', () => {
      const findings = validateTranslationReferences(
        actionStack(
          onEnv({
            upgrade_env: { preflight: { fields: { 'verdict.summary': '结论', findings: '变更', 'verdict.ghost': '幽灵' } } },
          }),
        ),
      );
      expect(findings.map((f) => [f.rule, f.severity, f.path])).toEqual([
        [TRANSLATION_TARGET_UNKNOWN, 'error', `${ENV}.upgrade_env.preflight.fields["verdict.ghost"]`],
      ]);
    });

    it('refuses a preflight field `globalActions.<name>` does not declare', () => {
      const findings = validateTranslationReferences(
        actionStack({ globalActions: { upgrade_pkg: { preflight: { fields: { findings: '变更', ghost_path: '幽灵' } } } } }),
      );
      expect(findings.map((f) => [f.rule, f.severity, f.path])).toEqual([
        [TRANSLATION_TARGET_UNKNOWN, 'error', `${GLOBAL}.upgrade_pkg.preflight.fields.ghost_path`],
      ]);
    });

    it('accepts every declared preflight field at both addresses (the control)', () => {
      expect(
        validateTranslationReferences(
          actionStack({
            ...onEnv({ upgrade_env: { preflight: { fields: { 'verdict.summary': '结论', findings: '变更' } } } }),
            globalActions: { upgrade_pkg: { preflight: { fields: { findings: '变更' } } } },
          }),
        ),
      ).toEqual([]);
    });

    it('refuses a preflight field on an action with no `preflight`, and on a preflight with no `fields`', () => {
      const findings = validateTranslationReferences(
        actionStack(
          onEnv({
            plain_env: { preflight: { fields: { findings: '变更' } } },
            bare_upgrade_env: { preflight: { fields: { findings: '变更' } } },
          }),
        ),
      );
      expect(findings.map((f) => [f.rule, f.severity, f.path])).toEqual([
        [TRANSLATION_TARGET_UNKNOWN, 'error', `${ENV}.plain_env.preflight.fields.findings`],
        [TRANSLATION_TARGET_UNKNOWN, 'error', `${ENV}.bare_upgrade_env.preflight.fields.findings`],
      ]);
      expect(findings[0].message).toContain('declares no `preflight`');
      expect(findings[1].message).toContain('declares no `fields`');
    });
  });

  /**
   * [#34652] `resultDialog.columns.<path>.<column_path>` and
   * `preflight.columns.<path>.<column_path>` — a table field's column headers,
   * read by the resolvers for the declared table fields and their declared
   * columns only.
   */
  describe('resultDialog.columns / preflight.columns', () => {
    it('refuses a column the table field does not list, quoting a dotted path as ONE key', () => {
      const findings = validateTranslationReferences(
        actionStack(
          onEnv({
            rotate_secret: { resultDialog: { columns: { rows: { id: '编号', 'error.message': '原因', 'error.code': '代码' } } } },
            upgrade_env: { preflight: { columns: { steps: { 'step.name': '步骤', 'step.ghost': '幽灵' } } } },
          }),
        ),
      );
      expect(findings.map((f) => [f.rule, f.severity, f.path])).toEqual([
        [TRANSLATION_TARGET_UNKNOWN, 'error', `${ENV}.rotate_secret.resultDialog.columns.rows["error.code"]`],
        [TRANSLATION_TARGET_UNKNOWN, 'error', `${ENV}.upgrade_env.preflight.columns.steps["step.ghost"]`],
      ]);
      expect(findings[0].message).toContain('does not list');
    });

    it('refuses headers keyed to a field that is not a table, a field no row declares, or a block the action lacks', () => {
      const findings = validateTranslationReferences(
        actionStack(
          onEnv({
            rotate_secret: { resultDialog: { columns: { 'client.secret': { id: '编号' }, ghost_rows: { id: '编号' } } } },
            plain_env: { preflight: { columns: { steps: { 'step.name': '步骤' } } } },
          }),
        ),
      );
      expect(findings.map((f) => [f.rule, f.severity, f.path])).toEqual([
        [TRANSLATION_TARGET_UNKNOWN, 'error', `${ENV}.rotate_secret.resultDialog.columns["client.secret"]`],
        [TRANSLATION_TARGET_UNKNOWN, 'error', `${ENV}.rotate_secret.resultDialog.columns.ghost_rows`],
        [TRANSLATION_TARGET_UNKNOWN, 'error', `${ENV}.plain_env.preflight.columns.steps`],
      ]);
      expect(findings[0].message).toContain("no `format: 'table'` field at that path");
      expect(findings[2].message).toContain('declares no `preflight`');
    });

    it('accepts every declared column at both addresses (the control)', () => {
      expect(
        validateTranslationReferences(
          actionStack({
            ...onEnv({
              rotate_secret: { resultDialog: { columns: { rows: { id: '编号', 'error.message': '原因' } } } },
              upgrade_env: { preflight: { columns: { steps: { 'step.name': '步骤' } } } },
            }),
            globalActions: {
              mint_token: { resultDialog: { columns: { rows: { id: '编号' } } } },
              upgrade_pkg: { preflight: { columns: { steps: { 'step.name': '步骤' } } } },
            },
          }),
        ),
      ).toEqual([]);
    });
  });

  /**
   * The action-entry twin of the #13835 object-branch pin above: every key the
   * action translation shape declares — down into `params.<name>.*` and
   * `resultDialog.*` — classified, and every `reference-checked` claim backed
   * by a ghost that must report at BOTH addresses. A keyed group that joins the
   * shape with no leg now fails here, which is how `outcomeMessages` went
   * unjudged.
   */
  describe('coverage vs the action translation shape', () => {
    type ShapeNode = {
      _zod: { def: { type: string; innerType?: ShapeNode; valueType?: ShapeNode } };
      shape?: Record<string, ShapeNode>;
    };
    /** Unwrap optional / record wrappers down to the object shape they hold. */
    const objectShapeOf = (schema: unknown): Record<string, ShapeNode> => {
      let node = schema as ShapeNode;
      while (!node.shape) {
        const def = node._zod.def;
        const next = def.type === 'record' ? def.valueType : def.innerType;
        if (!next) throw new Error(`no object shape under a "${def.type}" node`);
        node = next;
      }
      return node.shape;
    };
    const entryKeys = (address: unknown): string[] => {
      const entry = objectShapeOf(address);
      return [
        ...Object.keys(entry),
        ...Object.keys(objectShapeOf(entry.params)).map((k) => `params.*.${k}`),
        ...Object.keys(objectShapeOf(entry.resultDialog)).map((k) => `resultDialog.${k}`),
        ...Object.keys(objectShapeOf(entry.preflight)).map((k) => `preflight.${k}`),
      ].sort();
    };

    type Address = 'bound' | 'global';
    type Host = 'outcome' | 'dialog' | 'noDialog' | 'noParams' | 'noPreRunDialog' | 'preflight' | 'noRefusals' | 'noTexts' | 'noNotices';
    /**
     * Which declared action a ghost is written under, per address. `noDialog`
     * names an action that declares no `resultDialog`: the dialog's leaves
     * reference the declaration of the dialog itself (#21264).
     */
    const HOST: Record<Host, Record<Address, string>> = {
      outcome: { bound: 'archive_env', global: 'check_updates' },
      dialog: { bound: 'rotate_secret', global: 'mint_token' },
      noDialog: { bound: 'plain_env', global: 'check_updates' },
      // [#27944] An action with no `params` opens no param dialog, so its
      // `submitText` has no button to land on (`coverageStack` gives
      // `check_updates` params, so the global host is `mint_token`).
      noParams: { bound: 'plain_env', global: 'mint_token' },
      // [#28519] An action with neither `confirmText` nor `params` opens no
      // dialog before it runs, so its `cancelText` has no button to land on.
      noPreRunDialog: { bound: 'plain_env', global: 'mint_token' },
      // [#31885] An action whose `preflight` declares `fields`.
      preflight: { bound: 'upgrade_env', global: 'upgrade_pkg' },
      // [#34273] An action that declares no `refusals`, so a refusal key under
      // it is read by nothing (`coverageStack` gives the outcome hosts one).
      noRefusals: { bound: 'plain_env', global: 'mint_token' },
      // [#34374 PR2] An action that declares no `texts`, so a text key under
      // it is read by nothing (`coverageStack` gives the outcome hosts some).
      noTexts: { bound: 'plain_env', global: 'mint_token' },
      // [#39182] An action that declares no `notices`, so a notice key under
      // it is read by nothing (`coverageStack` gives the outcome hosts one).
      noNotices: { bound: 'plain_env', global: 'mint_token' },
    };
    type Coverage =
      | { kind: 'reference-checked'; host: Host; ghost: Record<string, unknown>; suffix: string; rule: string }
      | { kind: 'leaf-copy' | 'container'; why: string };

    const COVERAGE: Record<string, Coverage> = {
      label: { kind: 'leaf-copy', why: 'prose' },
      description: { kind: 'leaf-copy', why: 'prose' },
      confirmText: { kind: 'leaf-copy', why: 'prose' },
      successMessage: { kind: 'leaf-copy', why: 'prose' },
      disabledReason: { kind: 'leaf-copy', why: 'prose' },
      submitText: {
        kind: 'reference-checked',
        host: 'noParams',
        ghost: { submitText: 'x' },
        suffix: '.submitText',
        rule: TRANSLATION_TARGET_UNKNOWN,
      },
      cancelText: {
        kind: 'reference-checked',
        host: 'noPreRunDialog',
        ghost: { cancelText: 'x' },
        suffix: '.cancelText',
        rule: TRANSLATION_TARGET_UNKNOWN,
      },
      outcomeMessages: {
        kind: 'reference-checked',
        host: 'outcome',
        ghost: { outcomeMessages: { ghost_outcome: 'x' } },
        suffix: '.outcomeMessages.ghost_outcome',
        rule: TRANSLATION_TARGET_UNKNOWN,
      },
      params: {
        kind: 'reference-checked',
        host: 'outcome',
        ghost: { params: { ghost_param: { label: 'x' } } },
        suffix: '.params.ghost_param',
        rule: TRANSLATION_TARGET_UNKNOWN,
      },
      'params.*.label': { kind: 'leaf-copy', why: 'prose' },
      'params.*.helpText': { kind: 'leaf-copy', why: 'prose' },
      'params.*.placeholder': { kind: 'leaf-copy', why: 'prose' },
      'params.*.options': {
        kind: 'reference-checked',
        host: 'outcome',
        ghost: { params: { mode: { options: { ghost_value: 'x' } } } },
        suffix: '.params.mode.options.ghost_value',
        rule: TRANSLATION_OPTION_KEY_UNKNOWN,
      },
      resultDialog: {
        kind: 'container',
        why: 'a fixed-key node; its leaves and its keyed children `resultDialog.fields` and `resultDialog.columns` are each judged below',
      },
      'resultDialog.title': {
        kind: 'reference-checked',
        host: 'noDialog',
        ghost: { resultDialog: { title: 'x' } },
        suffix: '.resultDialog.title',
        rule: TRANSLATION_TARGET_UNKNOWN,
      },
      'resultDialog.description': {
        kind: 'reference-checked',
        host: 'noDialog',
        ghost: { resultDialog: { description: 'x' } },
        suffix: '.resultDialog.description',
        rule: TRANSLATION_TARGET_UNKNOWN,
      },
      'resultDialog.acknowledge': {
        kind: 'reference-checked',
        host: 'noDialog',
        ghost: { resultDialog: { acknowledge: 'x' } },
        suffix: '.resultDialog.acknowledge',
        rule: TRANSLATION_TARGET_UNKNOWN,
      },
      'resultDialog.fields': {
        kind: 'reference-checked',
        host: 'dialog',
        ghost: { resultDialog: { fields: { ghost_path: 'x' } } },
        suffix: '.resultDialog.fields.ghost_path',
        rule: TRANSLATION_TARGET_UNKNOWN,
      },
      'resultDialog.columns': {
        kind: 'reference-checked',
        host: 'dialog',
        ghost: { resultDialog: { columns: { rows: { ghost_column: 'x' } } } },
        suffix: '.resultDialog.columns.rows.ghost_column',
        rule: TRANSLATION_TARGET_UNKNOWN,
      },
      preflight: {
        kind: 'container',
        why: 'a fixed-key node; its keyed children `preflight.fields` and `preflight.columns` are judged below',
      },
      'preflight.fields': {
        kind: 'reference-checked',
        host: 'preflight',
        ghost: { preflight: { fields: { ghost_path: 'x' } } },
        suffix: '.preflight.fields.ghost_path',
        rule: TRANSLATION_TARGET_UNKNOWN,
      },
      'preflight.columns': {
        kind: 'reference-checked',
        host: 'preflight',
        ghost: { preflight: { columns: { ghost_path: { 'step.name': 'x' } } } },
        suffix: '.preflight.columns.ghost_path',
        rule: TRANSLATION_TARGET_UNKNOWN,
      },
      refusals: {
        kind: 'reference-checked',
        host: 'noRefusals',
        ghost: { refusals: { GHOST_CODE: { message: 'x' } } },
        suffix: '.refusals.GHOST_CODE',
        rule: TRANSLATION_TARGET_UNKNOWN,
      },
      texts: {
        kind: 'reference-checked',
        host: 'noTexts',
        ghost: { texts: { ghost_key: { message: 'x' } } },
        suffix: '.texts.ghost_key',
        rule: TRANSLATION_TARGET_UNKNOWN,
      },
      notices: {
        kind: 'reference-checked',
        host: 'noNotices',
        ghost: { notices: { ghost_notice: { body: 'x' } } },
        suffix: '.notices.ghost_notice',
        rule: TRANSLATION_TARGET_UNKNOWN,
      },
    };

    // The global action needs a param with inline options for the options ghost.
    const coverageStack = (bundle: Record<string, unknown>) => {
      const stack = actionStack(bundle);
      const check = stack.actions.find((a) => a.name === 'check_updates') as Record<string, unknown>;
      check.params = [{ name: 'mode', label: 'Mode', type: 'select', options: [{ value: 'soft', label: 'Soft' }] }];
      // [#34273] The outcome hosts declare a refusal catalogue, for the real instance below.
      for (const name of [HOST.outcome.bound, HOST.outcome.global]) {
        (stack.actions.find((a) => a.name === name) as Record<string, unknown>).refusals = {
          NOT_READY: { message: 'Not ready.', reasons: { stale: { message: 'Stale.' } } },
        };
        // [#34374 PR2] …and declared texts.
        (stack.actions.find((a) => a.name === name) as Record<string, unknown>).texts = {
          audit_line: { message: 'Done.' },
        };
        // [#39182] …and a notice (both hosts open a param dialog).
        (stack.actions.find((a) => a.name === name) as Record<string, unknown>).notices = {
          heads_up: { title: 'Heads up', body: 'Read this first.' },
        };
      }
      return stack;
    };
    const bundleAt = (address: Address, actionName: string, node: Record<string, unknown>) =>
      address === 'bound' ? onEnv({ [actionName]: node }) : { globalActions: { [actionName]: node } };

    it('classifies every key the action translation shape declares, at both addresses', () => {
      const bound = entryKeys((ObjectTranslationDataSchema as unknown as { shape: Record<string, unknown> }).shape._actions);
      const global = entryKeys((TranslationDataSchema as unknown as { shape: Record<string, unknown> }).shape.globalActions);
      expect(global).toEqual(bound);
      expect(Object.keys(COVERAGE).sort()).toEqual(bound);
    });

    it('backs every `reference-checked` claim with a leg that reports at both addresses', () => {
      for (const [key, coverage] of Object.entries(COVERAGE)) {
        if (coverage.kind !== 'reference-checked') continue;
        for (const address of ['bound', 'global'] as const) {
          const actionName = HOST[coverage.host][address];
          const findings = validateTranslationReferences(
            coverageStack(bundleAt(address, actionName, coverage.ghost)),
          );
          const prefix = address === 'bound' ? `${ENV}.${actionName}` : `${GLOBAL}.${actionName}`;
          expect(findings.map((f) => f.path), `"${key}" has no working leg at the ${address} address`).toEqual([
            `${prefix}${coverage.suffix}`,
          ]);
          expect(findings[0].rule).toBe(coverage.rule);
        }
      }
    });

    it('accepts the real instance of every keyed group at both addresses at once', () => {
      const real = (address: Address): Record<string, unknown> => {
        const outcome = HOST.outcome[address];
        const dialog = HOST.dialog[address];
        return {
          [outcome]: {
            label: 'x',
            description: 'x',
            confirmText: 'x',
            successMessage: 'x',
            submitText: 'x',
            cancelText: 'x',
            outcomeMessages: address === 'bound' ? { archived: 'x' } : { up_to_date: 'x' },
            params: { mode: { label: 'x', helpText: 'x', placeholder: 'x', options: { soft: 'x' } } },
            refusals: { NOT_READY: { message: 'x', reasons: { stale: { message: 'x' } } } },
            texts: { audit_line: { message: 'x' } },
            notices: { heads_up: { title: 'x', body: 'x' } },
          },
          [dialog]: {
            resultDialog: { title: 'x', description: 'x', acknowledge: 'x', fields: { token: 'x' }, columns: { rows: { id: 'x' } } },
          },
          [HOST.preflight[address]]: { preflight: { fields: { findings: 'x' }, columns: { steps: { 'step.name': 'x' } } } },
        };
      };
      expect(
        validateTranslationReferences(coverageStack({ ...onEnv(real('bound')), globalActions: real('global') })),
      ).toEqual([]);
    });
  });
});

/**
 * [#23566] The picklist face: `picklists.<name>` and
 * `picklists.<name>.options.<value>` (`TranslationDataSchema.picklists`), read
 * at runtime by `lookupPicklistOption` with the list's name and each served
 * option's value. The two legs the card measured on HotCRM, each pinned at its
 * field-level twin's severity, plus the controls that keep the face from
 * over-stating: a lit key, an extension's added value, a sibling package's list
 * and a list this stack only extends.
 */
describe('validateTranslationReferences — the picklist face (#23566)', () => {
  const salutation = {
    name: 'salutation',
    label: 'Salutation',
    options: [
      { value: 'mr', label: 'Mr.' },
      { value: 'ms', label: 'Ms.' },
    ],
  };
  const run = (picklists: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    validateTranslationReferences({ picklists: [salutation], ...extra, translations: [{ 'zh-CN': { picklists } }] });

  it('leg A: an option key that is not a value of the list is translation-option-key-unknown, at the field twin\'s warning', () => {
    const findings = run({ salutation: { label: '称谓', options: { mr: '先生', mister: '先生' } } });
    expect(findings.map((f) => [f.rule, f.severity, f.path, f.where])).toEqual([
      [
        TRANSLATION_OPTION_KEY_UNKNOWN,
        'warning',
        'translations[0]["zh-CN"].picklists.salutation.options.mister',
        'locale "zh-CN" · picklist "salutation"',
      ],
    ]);
    expect(findings[0].message).toBe(
      'Option translation is keyed by "mister", which is not a value declared by picklist "salutation", so ' +
        'the option renders untranslated.',
    );
    expect(findings[0].hint).toBe(
      'Option keys are the stored `value` of the list or of a `picklistExtensions` entry for it, not the ' +
        'label and not a variant spelling.',
    );
    // The field twin, same mistake, same rule and severity: the face is the twin's, not a stricter one.
    const twin = validateTranslationReferences({
      objects: [{ name: 'crm_contact', fields: { salutation: { type: 'select', options: salutation.options } } }],
      translations: [{ 'zh-CN': { objects: { crm_contact: { fields: { salutation: { options: { mister: '先生' } } } } } } }],
    });
    expect(twin.map((f) => [f.rule, f.severity])).toEqual([[findings[0].rule, findings[0].severity]]);
  });

  it('names the nearest declared value, and a key spelled as the label gets the value to rename it to', () => {
    expect(run({ salutation: { options: { mrs: 'x' } } }).map((f) => f.message)).toEqual([
      'Option translation is keyed by "mrs", which is not a value declared by picklist "salutation", so the ' +
        'option renders untranslated. Did you mean "mr"?',
    ]);
    expect(run({ salutation: { options: { 'Ms.': '女士' } } }).map((f) => [f.rule, f.message, f.hint])).toEqual([
      [
        TRANSLATION_OPTION_KEY_UNKNOWN,
        'Option translation is keyed by the DISPLAY LABEL "Ms." instead of the stored value "ms", so the ' +
          'resolver never finds it and the option renders untranslated.',
        'Rename the key to "ms".',
      ],
    ]);
  });

  it('leg B: a list no package declares is translation-target-unknown, at the field twin\'s error', () => {
    const findings = run({ not_a_list: { options: { mr: '先生' } }, salutaton: { label: '称谓', options: {} } });
    expect(findings.map((f) => [f.rule, f.severity, f.path, f.where, f.message, f.hint])).toEqual([
      [
        TRANSLATION_TARGET_UNKNOWN,
        'error',
        'translations[0]["zh-CN"].picklists.not_a_list',
        'locale "zh-CN" · picklist "not_a_list"',
        'Translations are keyed to picklist "not_a_list", which no package in this stack declares, so every ' +
          'option of it renders its source-locale label.',
        "Match the key to a picklist's `name`, or drop it.",
      ],
      [
        TRANSLATION_TARGET_UNKNOWN,
        'error',
        'translations[0]["zh-CN"].picklists.salutaton',
        'locale "zh-CN" · picklist "salutaton"',
        'Translations are keyed to picklist "salutaton", which no package in this stack declares, so every ' +
          'option of it renders its source-locale label. Did you mean "salutation"?',
        "Match the key to a picklist's `name`, or drop it.",
      ],
    ]);
    // The field twin's orphan carries the same severity.
    const twin = validateTranslationReferences({
      objects: [{ name: 'crm_contact', fields: { salutation: { type: 'select', options: salutation.options } } }],
      translations: [{ 'zh-CN': { objects: { crm_contact: { fields: { salutaton: { label: 'x' } } } } } }],
    });
    expect(twin.map((f) => [f.rule, f.severity])).toEqual([[TRANSLATION_TARGET_UNKNOWN, 'error']]);
  });

  it('lit control: every value of the list, and its label, resolve', () => {
    expect(run({ salutation: { label: '称谓', options: { mr: '先生', ms: '女士' } } })).toEqual([]);
  });

  it('a value a `picklistExtensions` entry adds is a key of the list, a value nobody adds is not', () => {
    const extensions = { picklistExtensions: [{ extend: 'salutation', options: [{ value: 'dr', label: 'Dr.' }] }] };
    expect(run({ salutation: { options: { dr: '博士' } } }, extensions)).toEqual([]);
    expect(run({ salutation: { options: { prof: '教授' } } }, extensions).map((f) => [f.rule, f.path])).toEqual([
      [TRANSLATION_OPTION_KEY_UNKNOWN, 'translations[0]["zh-CN"].picklists.salutation.options.prof'],
    ]);
    // The extension's label is diagnosed like the list's own.
    expect(run({ salutation: { options: { 'Dr.': '博士' } } }, extensions).map((f) => f.hint)).toEqual([
      'Rename the key to "dr".',
    ]);
  });

  it('a list a SIBLING package of the artifact declares resolves, and its options are judged', () => {
    const stack = {
      packages: [{ manifest: { id: 'com.example.core', picklists: [salutation] } }],
      translations: [{ 'zh-CN': { picklists: { salutation: { options: { mr: '先生', mister: '先生' } } } } }],
    };
    expect(validateTranslationReferences(stack).map((f) => [f.rule, f.path])).toEqual([
      [TRANSLATION_OPTION_KEY_UNKNOWN, 'translations[0]["zh-CN"].picklists.salutation.options.mister'],
    ]);
    // …and a sibling's extension adds its value too.
    const extended = {
      ...stack,
      packages: [
        ...stack.packages,
        { manifest: { id: 'com.example.addon', picklistExtensions: [{ extend: 'salutation', options: [{ value: 'mister', label: 'Mister' }] }] } },
      ],
    };
    expect(validateTranslationReferences(extended)).toEqual([]);
  });

  it('a list this stack only EXTENDS, declared by no package of it, is skipped wholly (rung 2b, for a list)', () => {
    expect(
      validateTranslationReferences({
        picklistExtensions: [{ extend: 'industry', options: [{ value: 'healthcare', label: 'Healthcare' }] }],
        translations: [{ 'zh-CN': { picklists: { industry: { options: { healthcare: '医疗', technology: '科技' } } } } }],
      }),
    ).toEqual([]);
  });
});

describe('[#22161] one-line verdicts — translation-target-unknown, translation-option-key-unknown', () => {
  const CONVERTED = [TRANSLATION_TARGET_UNKNOWN, TRANSLATION_OPTION_KEY_UNKNOWN];

  /** One fragment per message arm, each unique to its arm. */
  const TARGET_ARMS = [
    'which carries a platform namespace prefix',
    'which no object in this stack defines',
    'Translations are keyed to field "',
    'Translations are keyed to view "',
    'Translations are keyed to section "',
    'Translations are keyed to filter-preset tab "',
    'Translations are keyed to validation rule "',
    'Translations are keyed to action "',
    'is bound to object "',
    'Translations are keyed to global action "',
    'Translations are keyed to app "',
    'contributes into without declaring',
    'so the menu entry keeps its source-locale label',
    'Translations are keyed to dashboard "',
    'Translations are keyed to widget "',
    'Translations are keyed to header action "',
    'so the wizard renders its source-locale label',
    'Translations carry `errorMessage`',
    'node, not a `screen`',
    'declares no screen node for',
    'Translations carry `description`',
    'is an OBJECT-FORM screen over',
    'so the input keeps its source-locale label',
    '`end` node that completes',
    'node, not a refusing `end`',
    'a node id flow',
    'node, not an `approval`',
    '`screen` node; its heading is keyed',
    'declares no node for, so the step keeps',
    '`approval` node; its step label is keyed',
    '`decision` node, not a `screen`; its label is keyed',
    'not an `approval`; its label is keyed',
    'so its drawn step keeps its authored label',
    '`screen` node; its heading is keyed `screens.collect.title`',
    'carries a heading, so no title resolves this key',
    'submits anything, so no thank-you panel resolves this key',
    'Translations are keyed to parameter "',
    'does not declare in `outcomeMessages`',
    'declares no `outcomeMessages` at all',
    'Translations carry a result dialog',
    'declares no `resultDialog`, so nothing reads this label',
    '`resultDialog.fields` does not declare',
    'declares no `fields` (it renders the whole response as JSON)',
    'Translations are keyed to picklist "',
    'gives no item as its `value`',
    'whose panels have no stable key',
    'not a `page:tabs`, so nothing resolves them',
    'a component id page "',
  ];
  const OPTION_ARMS = [
    'which declares no `options` at all (field type',
    'keyed by the DISPLAY LABEL',
    'which is not a value declared by field "',
    'Option translations are keyed under parameter "',
    'which is not a value declared by parameter "',
    'Option translations are keyed under screen field "',
    'which is not a value declared by screen field "',
    'which is not a value declared by picklist "',
  ];

  it('refuses a result field under a dialog that declares no `fields` (the one arm no case above fires)', () => {
    // Runs before the bound case below, which reads what it fires.
    const findings = validateTranslationReferences({
      actions: [{ name: 'show_receipt', label: 'Receipt', type: 'api', target: '/api/v1/receipt', resultDialog: { title: 'Done' } }],
      translations: [{ 'zh-CN': { globalActions: { show_receipt: { resultDialog: { fields: { token: '令牌' } } } } } }],
    });
    expect(findings.map((f) => [f.rule, f.severity, f.path, f.message])).toEqual([
      [
        TRANSLATION_TARGET_UNKNOWN,
        'error',
        'translations[0]["zh-CN"].globalActions.show_receipt.resultDialog.fields.token',
        'Translations are keyed to result field "token", but action "show_receipt"\'s `resultDialog` declares ' +
          'no `fields` (it renders the whole response as JSON), so nothing reads this label.',
      ],
    ]);
  });

  it('every verdict the cases above fired is one line of at most 200 characters', () => {
    const converted = fired.filter((f) => CONVERTED.includes(f.rule));
    // The coverage control first: both ids fired, and every message arm of
    // each fired at least once.
    expect([...new Set(converted.map((f) => f.rule))].sort()).toEqual([...CONVERTED].sort());
    for (const [rule, arms] of [[TRANSLATION_TARGET_UNKNOWN, TARGET_ARMS], [TRANSLATION_OPTION_KEY_UNKNOWN, OPTION_ARMS]] as const) {
      const messages = converted.filter((f) => f.rule === rule).map((f) => f.message);
      for (const arm of arms) expect(messages.some((m) => m.includes(arm)), `${rule}: ${arm}`).toBe(true);
    }
    for (const f of converted) {
      expect(f.message, f.rule).not.toContain('\n');
      expect(f.message.length, `${f.rule}: ${f.message}`).toBeLessThanOrEqual(200);
    }
  });

  it('reads as one sentence, with the nearest declared name after it', () => {
    const lead = { name: 'crm_lead', fields: { status: { type: 'select', options: [{ value: 'open', label: 'Open' }] } } };
    const on = (objects: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
      validateTranslationReferences({ objects: [lead], ...extra, translations: [{ 'zh-CN': { objects } }] }).map(
        (f) => f.message,
      );
    expect(on({ crm_leed: { label: 'x' } })).toEqual([
      'Translations are keyed to "crm_leed", which no object in this stack defines, so nothing reads this ' +
        'subtree and every label in it renders untranslated. Did you mean "crm_lead"?',
    ]);
    expect(on({ crm_lead: { fields: { statuss: { label: 'x' } } } })).toEqual([
      'Translations are keyed to field "statuss", which object "crm_lead" does not declare, so its label ' +
        'renders untranslated in this locale. Did you mean "status"?',
    ]);
    expect(on({ crm_lead: { _tabs: { mine: { label: 'x' } } } })).toEqual([
      'Translations are keyed to filter-preset tab "mine", which no page over object "crm_lead" declares, ' +
        'so the tab keeps its source-locale label.',
    ]);
    expect(on({ crm_lead: { fields: { status: { options: { Open: 'x' } } } } })).toEqual([
      'Option translation is keyed by the DISPLAY LABEL "Open" instead of the stored value "open", so the ' +
        'resolver never finds it and the option renders untranslated.',
    ]);
  });

  it('`os explain` carries what the verdicts no longer say', () => {
    const facts: Record<string, string[]> = {
      [TRANSLATION_TARGET_UNKNOWN]: [
        'styling quirk',
        'confident-looking hit in every locale',
        '`fieldGroups[].key`',
        'named `record:details` section',
        '`interfaceConfig.userFilters.tabs`',
        "beside platform refusals in the caller's locale",
        'never from `globalActions`',
        '`manifest.navigationContributions`',
        'declared and translated by the package that owns it',
        'loop, parallel and try/catch regions included',
        'cannot add an outcome or a dialog',
        'dots included',
        '`objectExtensions[]`',
        'official plugin or cloud runtime object',
        '`metadataForms`',
        '`picklists.LIST`',
        'a picklist it only extends through `picklistExtensions[]`',
      ],
      [TRANSLATION_OPTION_KEY_UNKNOWN]: [
        'stored `value`',
        '`1` for a number value and `true` for a boolean',
        '`direct-mail`',
        'inline `options`',
        "screen field's own `options`",
        'its `picklistExtensions[]` entries add',
        'a rename, not a deletion',
      ],
    };
    for (const [rule, list] of Object.entries(facts)) {
      const entry = explainRule(rule);
      expect(entry, `no \`os explain ${rule}\` entry`).toBeDefined();
      const text = entry!.paragraphs.join('\n');
      for (const fact of list) expect(text, `${rule} explanation names ${fact}`).toContain(fact);
    }
    // How a bundle key is read at all is one text under both ids.
    const [target, option] = CONVERTED.map((rule) => explainRule(rule)!.paragraphs[0]);
    expect(target).toBe(option);
  });

  it('the explanation names every flow toast key the rule judges', () => {
    const text = explainRule(TRANSLATION_TARGET_UNKNOWN)!.paragraphs.join('\n');
    for (const key of FLOW_TERMINAL_MESSAGE_KEYS) expect(text, key).toContain(`\`.${key}\``);
  });
});

// [#22161] Slice 16: the `fix:` line. Each `translation-target-unknown` hint is
// one remedy line: the declared names it used to list are the verdict's "Did
// you mean" (the nearest one), and what each leg may name is the explanation's.
// The bound reads every finding the cases above fired.
describe('[#22161] one-line fixes — translation-target-unknown', () => {
  /** One fragment per hint arm, each unique to its arm. */
  const HINT_ARMS = [
    'Rename the key to the object it was written for',
    'Point the key at a declared field',
    "Match the key to the view's `name`",
    'Sections are translatable only through a STABLE NAME',
    "Match the key to the tab's `name`",
    "Declare the tab in a page's `interfaceConfig.userFilters.tabs`",
    "Match the key to the rule's `name`",
    'Match the key to a defined action name',
    'Move these keys under `objects.',
    "Match the key to an object-less action's name",
    "Match the key to an app's `name`",
    "Match the key to a contributed item's `id`",
    "Match the key to the navigation item's `id`",
    "Match the key to a dashboard's `name`",
    "Match the key to the widget's `id`",
    'Header-action translations are keyed by',
    "Match the key to a flow's `name`",
    'on the flow, or drop the key',
    "Screen translations are keyed by the node's `id`",
    'Declare `config.description` on the screen',
    'Move this copy under `objects.',
    'Match the key to a `config.fields[].name`',
    'Refusal translations are keyed by the `id`',
    'Match the key to a declared param `name`',
    "Match the key to an outcome the action's `outcomeMessages` declares",
    'Move the `resultDialog` translations under the action',
    "Match the key to a declared field's literal `path`",
    "Match the key to a picklist's `name`",
    "Tab-item translations are keyed by the item's `value`",
    'Localize an accordion panel label in place',
    'Tab-item translations go under the `id` of a `page:tabs` component',
  ];

  it('every `fix:` line the cases above fired is one line of at most 200 characters', () => {
    const converted = fired.filter((f) => f.rule === TRANSLATION_TARGET_UNKNOWN);
    // Coverage control: every hint arm fired at least once.
    for (const arm of HINT_ARMS) expect(converted.some((f) => f.hint.includes(arm)), arm).toBe(true);
    for (const f of converted) {
      expect(f.hint, f.rule).not.toContain('\n');
      expect(f.hint.length, `${f.rule}: ${f.hint}`).toBeLessThanOrEqual(200);
      // The declared names are the verdict's "Did you mean", never a list on the fix line.
      expect(f.hint, f.rule).not.toMatch(/(Declared|Defined|Contributed) [a-z ]+: /);
    }
  });

  it('`os explain` says where the declared names went', () => {
    const text = explainRule(TRANSLATION_TARGET_UNKNOWN)!.paragraphs.join('\n');
    expect(text).toContain('"Did you mean"');
    expect(text).toContain('without listing what is declared');
    expect(text).toContain("a list view's own `tabs` has no renderer");
  });
});

describe('validateTranslationReferences — the security catalog (positions, permissions)', () => {
  const stack = (data: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
    positions: [{ name: 'srm_legal_counsel', label: '法务顾问' }],
    permissions: [{ name: 'srm_contract_reviewer', label: '合同审核', objects: {} }],
    ...extra,
    translations: [{ en: data }],
  });

  it('a declared name is clean', () => {
    expect(validateTranslationReferences(stack({
      positions: { srm_legal_counsel: { label: 'Legal Counsel', description: 'Reviews contracts' } },
      permissions: { srm_contract_reviewer: { label: 'Contract Review' } },
    }))).toEqual([]);
  });

  it('a name no package declares is translation-target-unknown, at the picklist list face\'s error', () => {
    const findings = validateTranslationReferences(stack({
      positions: { srm_legal_counsle: { label: 'Legal Counsel' } },
      permissions: { srm_contract_reviewr: { label: 'Contract Review' } },
    }));
    expect(findings.map((f) => [f.rule, f.severity, f.path, f.where])).toEqual([
      [TRANSLATION_TARGET_UNKNOWN, 'error', 'translations[0].en.positions.srm_legal_counsle', 'locale "en" · position "srm_legal_counsle"'],
      [
        TRANSLATION_TARGET_UNKNOWN,
        'error',
        'translations[0].en.permissions.srm_contract_reviewr',
        'locale "en" · permission set "srm_contract_reviewr"',
      ],
    ]);
    expect(findings[0].message).toContain('Did you mean "srm_legal_counsel"?');
    expect(findings[1].message).toContain('Did you mean "srm_contract_reviewer"?');
  });

  it('judges each group against its own collection — a position name under `permissions` is an orphan', () => {
    const findings = validateTranslationReferences(stack({ permissions: { srm_legal_counsel: { label: 'x' } } }));
    expect(findings.map((f) => f.path)).toEqual(['translations[0].en.permissions.srm_legal_counsel']);
  });

  it('resolves a name a sibling package of the artifact declares', () => {
    const findings = validateTranslationReferences(stack(
      { positions: { srm_buyer: { label: 'Buyer' } }, permissions: { srm_buyer_access: { label: 'Buyer access' } } },
      { packages: [{ manifest: { positions: [{ name: 'srm_buyer', label: '采购员' }], permissions: [{ name: 'srm_buyer_access', objects: {} }] } }] },
    ));
    expect(findings).toEqual([]);
  });

  it('never reports a platform audience anchor', () => {
    expect(validateTranslationReferences(stack({ positions: { everyone: { label: 'Everyone' }, guest: { label: 'Guest' } } })))
      .toEqual([]);
  });
});

describe('validateTranslationReferences — declared queues', () => {
  const stack = (data: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
    positions: [{ name: 'srm_legal_counsel', label: 'Legal Counsel' }],
    queues: [{ name: 'srm_legal_intake', label: 'Legal Intake', members: [{ type: 'position', value: 'srm_legal_counsel' }] }],
    ...extra,
    translations: [{ zh: data }],
  });

  it('a declared name is clean, in this package or a sibling of the artifact', () => {
    expect(validateTranslationReferences(stack({ queues: { srm_legal_intake: { label: '法务受理' } } }))).toEqual([]);
    expect(validateTranslationReferences(stack(
      { queues: { srm_returns: { label: '退货' } } },
      { packages: [{ manifest: { queues: [{ name: 'srm_returns', label: 'Returns', members: [] }] } }] },
    ))).toEqual([]);
  });

  it('a name no package declares answers as a position does', () => {
    const findings = validateTranslationReferences(stack({
      positions: { srm_legal_counsle: { label: 'x' } },
      queues: { srm_legal_intaek: { label: 'x' } },
    }));
    expect(findings.map((f) => [f.rule, f.severity, f.path])).toEqual([
      [TRANSLATION_TARGET_UNKNOWN, 'error', 'translations[0].zh.positions.srm_legal_counsle'],
      [TRANSLATION_TARGET_UNKNOWN, 'error', 'translations[0].zh.queues.srm_legal_intaek'],
    ]);
    expect(findings[1].message).toContain('Did you mean "srm_legal_intake"?');
  });

  it('a position name under `queues` is an orphan', () => {
    expect(validateTranslationReferences(stack({ queues: { srm_legal_counsel: { label: 'x' } } })).map((f) => f.path))
      .toEqual(['translations[0].zh.queues.srm_legal_counsel']);
  });
});

describe('validateTranslationReferences — capabilities', () => {
  const stack = (data: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
    capabilities: [{ name: 'billing.refund', label: 'Refund Payments' }],
    ...extra,
    translations: [{ zh: data }],
  });

  it('a declared name is clean, in this package or a sibling of the artifact', () => {
    expect(validateTranslationReferences(stack({ capabilities: { 'billing.refund': { label: '退款' } } }))).toEqual([]);
    expect(validateTranslationReferences(stack(
      { capabilities: { 'stock.adjust': { label: '调整库存' } } },
      { packages: [{ manifest: { capabilities: [{ name: 'stock.adjust', label: 'Adjust Stock' }] } }] },
    ))).toEqual([]);
  });

  it('refuses a name no package declares, and one of the platform\'s own', () => {
    const findings = validateTranslationReferences(stack({
      capabilities: { 'billing.refnud': { label: 'x' }, manage_users: { label: 'x' } },
    }));
    expect(findings.map((f) => [f.rule, f.severity, f.path])).toEqual([
      [TRANSLATION_TARGET_UNKNOWN, 'error', 'translations[0].zh.capabilities.billing.refnud'],
      [TRANSLATION_TARGET_UNKNOWN, 'error', 'translations[0].zh.capabilities.manage_users'],
    ]);
    expect(findings[0].message).toContain('Did you mean "billing.refund"?');
  });
});

describe('validateTranslationReferences — sharing rules', () => {
  const stack = (data: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
    sharingRules: [{ name: 'crm_hot_leads', label: 'Hot leads' }],
    ...extra,
    translations: [{ zh: data }],
  });

  it('a declared name is clean, in this package or a sibling of the artifact', () => {
    expect(validateTranslationReferences(stack({ sharingRules: { crm_hot_leads: { label: '热门线索' } } }))).toEqual([]);
    expect(validateTranslationReferences(stack(
      { sharingRules: { hr_open_leave: { label: '待批假期' } } },
      { packages: [{ manifest: { sharingRules: [{ name: 'hr_open_leave', label: 'Open leave' }] } }] },
    ))).toEqual([]);
  });

  it('refuses a rule this stack does not declare: a typo, another package\'s, and the platform\'s own', () => {
    const findings = validateTranslationReferences(stack({
      sharingRules: { crm_hot_laeds: { label: 'x' }, other_app_rule: { label: 'x' }, sys_task_assignee: { label: 'x' } },
    }));
    expect(findings.map((f) => [f.rule, f.severity, f.path])).toEqual([
      [TRANSLATION_TARGET_UNKNOWN, 'error', 'translations[0].zh.sharingRules.crm_hot_laeds'],
      [TRANSLATION_TARGET_UNKNOWN, 'error', 'translations[0].zh.sharingRules.other_app_rule'],
      [TRANSLATION_TARGET_UNKNOWN, 'error', 'translations[0].zh.sharingRules.sys_task_assignee'],
    ]);
    expect(findings[0].message).toContain('Did you mean "crm_hot_leads"?');
  });
});

describe('validateTranslationReferences — knowledge sources', () => {
  const stack = (data: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
    knowledgeSources: [{ name: 'kb_articles', label: 'Help articles' }],
    ...extra,
    translations: [{ zh: data }],
  });

  it('a declared name is clean, in this package or a sibling of the artifact', () => {
    expect(validateTranslationReferences(stack({ knowledgeSources: { kb_articles: { label: '知识文章' } } }))).toEqual([]);
    expect(validateTranslationReferences(stack(
      { knowledgeSources: { kb_policies: { label: '制度' } } },
      { packages: [{ manifest: { knowledgeSources: [{ name: 'kb_policies', label: 'Policies' }] } }] },
    ))).toEqual([]);
  });

  it('a name no package declares answers as a queue does', () => {
    const findings = validateTranslationReferences(stack({ knowledgeSources: { kb_artilces: { label: 'x' } } }));
    expect(findings.map((f) => [f.rule, f.severity, f.path])).toEqual([
      [TRANSLATION_TARGET_UNKNOWN, 'error', 'translations[0].zh.knowledgeSources.kb_artilces'],
    ]);
    expect(findings[0].message).toContain('Did you mean "kb_articles"?');
  });
});

describe('validateTranslationReferences — reports', () => {
  const stack = (data: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
    reports: [{ name: 'opps_by_stage', label: 'Opportunities by Stage', type: 'summary', dataset: 'pipeline', values: ['amount'] }],
    ...extra,
    translations: [{ en: data }],
  });

  it('a declared name is clean', () => {
    expect(validateTranslationReferences(stack({
      reports: { opps_by_stage: { label: 'Opportunities by Stage', description: 'Pipeline grouped by stage' } },
    }))).toEqual([]);
  });

  it('a name no package declares is translation-target-unknown, at the named-item groups\' error', () => {
    const findings = validateTranslationReferences(stack({ reports: { opps_by_stgae: { label: 'x' } } }));
    expect(findings.map((f) => [f.rule, f.severity, f.path, f.where])).toEqual([
      [TRANSLATION_TARGET_UNKNOWN, 'error', 'translations[0].en.reports.opps_by_stgae', 'locale "en" · report "opps_by_stgae"'],
    ]);
    expect(findings[0].message).toContain('Did you mean "opps_by_stage"?');
  });

  it('judges the group against its own collection — a dashboard name under `reports` is an orphan', () => {
    const findings = validateTranslationReferences(stack(
      { reports: { ops: { label: 'x' } } },
      { dashboards: [{ name: 'ops', label: 'Operations', widgets: [] }] },
    ));
    expect(findings.map((f) => f.path)).toEqual(['translations[0].en.reports.ops']);
  });

  it('resolves a name a sibling package of the artifact declares', () => {
    const findings = validateTranslationReferences(stack(
      { reports: { leads_by_source: { label: 'Leads by Source' } } },
      { packages: [{ manifest: { reports: [{ name: 'leads_by_source', label: '线索来源', type: 'summary', dataset: 'leads', values: ['n'] }] } }] },
    ));
    expect(findings).toEqual([]);
  });
});

describe('validateTranslationReferences — import mappings', () => {
  const stack = (data: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
    mappings: [{ name: 'lead_feed', label: 'Lead feed', targetObject: 'lead', fieldMapping: [{ source: 'Company', target: 'company' }] }],
    ...extra,
    translations: [{ en: data }],
  });

  it('a declared name is clean', () => {
    expect(validateTranslationReferences(stack({ mappings: { lead_feed: { label: 'Lead feed' } } }))).toEqual([]);
  });

  it('a name no package declares is translation-target-unknown, at the named-item groups\' error', () => {
    const findings = validateTranslationReferences(stack({ mappings: { lead_fede: { label: 'x' } } }));
    expect(findings.map((f) => [f.rule, f.severity, f.path, f.where])).toEqual([
      [TRANSLATION_TARGET_UNKNOWN, 'error', 'translations[0].en.mappings.lead_fede', 'locale "en" · import mapping "lead_fede"'],
    ]);
    expect(findings[0].message).toContain('Did you mean "lead_feed"?');
  });

  it('judges the group against its own collection — a report name under `mappings` is an orphan', () => {
    const findings = validateTranslationReferences(stack(
      { mappings: { opps_by_stage: { label: 'x' } } },
      { reports: [{ name: 'opps_by_stage', label: 'Opportunities by Stage', type: 'summary', dataset: 'pipeline', values: ['amount'] }] },
    ));
    expect(findings.map((f) => f.path)).toEqual(['translations[0].en.mappings.opps_by_stage']);
  });

  it('resolves a name a sibling package of the artifact declares', () => {
    const findings = validateTranslationReferences(stack(
      { mappings: { contact_feed: { label: 'Contact feed' } } },
      { packages: [{ manifest: { mappings: [{ name: 'contact_feed', targetObject: 'contact', fieldMapping: [] }] } }] },
    ));
    expect(findings).toEqual([]);
  });
});

describe('validateTranslationReferences — hook refusals (#26170)', () => {
  const creditStack = {
    hooks: [
      {
        name: 'credit_guard',
        object: 'order',
        events: ['beforeInsert'],
        body: { language: 'js', source: "throw Object.assign(new Error('x'), { code: 'CREDIT_LIMIT' });" },
        refusals: { CREDIT_LIMIT: { message: 'Over the credit limit.' } },
      },
      { name: 'stamp', object: 'order', events: ['beforeInsert'], handler: 'stamp' },
    ],
  };
  const bundle = (hooks: unknown) => ({ ...creditStack, translations: [{ 'zh-CN': { hooks } }] });

  it('reports nothing for a translation of a declared code', () => {
    expect(
      validateTranslationReferences(bundle({ credit_guard: { refusals: { CREDIT_LIMIT: { message: '超出信用额度。' } } } })),
    ).toEqual([]);
  });

  it('refuses a code the hook does not declare, with the nearest declared code offered', () => {
    const findings = validateTranslationReferences(bundle({ credit_guard: { refusals: { CREDIT_LIMT: { message: 'x' } } } }));
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(TRANSLATION_TARGET_UNKNOWN);
    expect(findings[0].severity).toBe('error');
    expect(findings[0].path).toBe('translations[0]["zh-CN"].hooks.credit_guard.refusals.CREDIT_LIMT');
    expect(findings[0].message).toContain('a code hook "credit_guard" does not declare under `refusals`');
    expect(findings[0].message).toContain('Did you mean "CREDIT_LIMIT"?');
  });

  it('refuses a refusal key on a hook that declares no catalogue', () => {
    const findings = validateTranslationReferences(bundle({ stamp: { refusals: { ANY: { message: 'x' } } } }));
    expect(findings).toHaveLength(1);
    expect(findings[0].path).toBe('translations[0]["zh-CN"].hooks.stamp.refusals.ANY');
    expect(findings[0].message).toContain('hook "stamp" declares no `refusals`');
  });

  it('refuses a hook the stack does not define, at the hook level', () => {
    const findings = validateTranslationReferences(bundle({ credit_gaurd: { refusals: { CREDIT_LIMIT: { message: 'x' } } } }));
    expect(findings).toHaveLength(1);
    expect(findings[0].path).toBe('translations[0]["zh-CN"].hooks.credit_gaurd');
    expect(findings[0].message).toContain('hook "credit_gaurd", which this stack does not define');
    expect(findings[0].message).toContain('Did you mean "credit_guard"?');
  });

  it('reads a sibling package\'s hooks through the artifact carrier', () => {
    const { hooks: _own, ...rest } = creditStack;
    const findings = validateTranslationReferences({
      ...rest,
      packages: [{ manifest: { hooks: creditStack.hooks } }],
      translations: [{ 'zh-CN': { hooks: { credit_guard: { refusals: { CREDIT_LIMIT: { message: '超出信用额度。' } } } } } }],
    });
    expect(findings).toEqual([]);
  });
});

describe('validateTranslationReferences — hook texts (#34374)', () => {
  const textStack = {
    hooks: [
      {
        name: 'lead_follow_up',
        object: 'lead',
        events: ['afterUpdate'],
        body: { language: 'js', source: "await ctx.text('follow_up_subject', { lead: ctx.input.name });" },
        texts: { follow_up_subject: { message: 'Follow up with qualified lead: {{ lead }}', params: ['lead'] } },
      },
      { name: 'stamp', object: 'lead', events: ['beforeInsert'], handler: 'stamp' },
    ],
  };
  const bundle = (hooks: unknown) => ({ ...textStack, translations: [{ 'zh-CN': { hooks } }] });

  it('reports nothing for a translation of a declared text', () => {
    expect(validateTranslationReferences(
      bundle({ lead_follow_up: { texts: { follow_up_subject: { message: '跟进已认定线索：{{ lead }}' } } } }),
    )).toEqual([]);
  });

  it('refuses a text key the hook does not declare, with the nearest declared key offered', () => {
    const findings = validateTranslationReferences(
      bundle({ lead_follow_up: { texts: { follow_up_subjct: { message: 'x' } } } }),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(TRANSLATION_TARGET_UNKNOWN);
    expect(findings[0].severity).toBe('error');
    expect(findings[0].path).toBe('translations[0]["zh-CN"].hooks.lead_follow_up.texts.follow_up_subjct');
    expect(findings[0].message).toContain('a key hook "lead_follow_up" does not declare under `texts`');
    expect(findings[0].message).toContain('Did you mean "follow_up_subject"?');
  });

  it('refuses a text key on a hook that declares no texts', () => {
    const findings = validateTranslationReferences(bundle({ stamp: { texts: { anything: { message: 'x' } } } }));
    expect(findings).toHaveLength(1);
    expect(findings[0].path).toBe('translations[0]["zh-CN"].hooks.stamp.texts.anything');
    expect(findings[0].message).toContain('hook "stamp" declares no `texts`');
  });
});

describe('validateTranslationReferences — hook refusal reasons (#33214)', () => {
  const planStack = {
    hooks: [
      {
        name: 'plan_gate',
        object: 'plan',
        events: ['beforeUpdate'],
        handler: 'planGate',
        refusals: {
          VALIDATION_FAILED: { message: 'Cannot submit.', reasons: { plan_locked: { message: 'Locked.' } } },
          CREDIT_LIMIT: { message: 'Over.' },
        },
      },
    ],
  };
  const bundle = (refusals: unknown) => ({ ...planStack, translations: [{ 'zh-CN': { hooks: { plan_gate: { refusals } } } }] });

  it('reports nothing for a translation of a declared reason', () => {
    expect(validateTranslationReferences(bundle({
      VALIDATION_FAILED: { message: '不能提交。', reasons: { plan_locked: { message: '已锁定。' } } },
    }))).toEqual([]);
  });

  it('refuses a reason the code does not declare, with the nearest declared reason offered', () => {
    const findings = validateTranslationReferences(bundle({ VALIDATION_FAILED: { reasons: { plan_lockd: { message: 'x' } } } }));
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(TRANSLATION_TARGET_UNKNOWN);
    expect(findings[0].severity).toBe('error');
    expect(findings[0].path).toBe('translations[0]["zh-CN"].hooks.plan_gate.refusals.VALIDATION_FAILED.reasons.plan_lockd');
    expect(findings[0].message).toContain('a reason refusal "VALIDATION_FAILED" of hook "plan_gate" does not declare');
    expect(findings[0].message).toContain('Did you mean "plan_locked"?');
  });

  it('refuses a reason key under a code that declares no reasons', () => {
    const findings = validateTranslationReferences(bundle({ CREDIT_LIMIT: { reasons: { any: { message: 'x' } } } }));
    expect(findings).toHaveLength(1);
    expect(findings[0].path).toBe('translations[0]["zh-CN"].hooks.plan_gate.refusals.CREDIT_LIMIT.reasons.any');
    expect(findings[0].message).toContain('declares no `reasons` under that code');
  });

  it('a reason under an undeclared code is reported once, at the code', () => {
    const findings = validateTranslationReferences(bundle({ NOPE: { reasons: { any: { message: 'x' } } } }));
    expect(findings).toHaveLength(1);
    expect(findings[0].path).toBe('translations[0]["zh-CN"].hooks.plan_gate.refusals.NOPE');
  });
});

describe('validateTranslationReferences — doc books (#26690)', () => {
  const stack = (data: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
    books: [{
      name: 'crm_manual',
      label: 'User Manual',
      groups: [
        { key: 'start', label: 'Getting started', include: 'crm_start_*' },
        { key: 'pipeline', label: 'Pipeline', include: 'crm_pipe_*' },
      ],
    }],
    ...extra,
    translations: [{ en: data }],
  });

  it('a declared book and its declared group keys are clean', () => {
    expect(validateTranslationReferences(stack({
      books: { crm_manual: { label: '使用手册', description: '说明', groups: { start: { label: '快速上手' }, pipeline: { label: '销售管道' } } } },
    }))).toEqual([]);
  });

  it('a book name no package declares is translation-target-unknown, at error', () => {
    const findings = validateTranslationReferences(stack({ books: { crm_manaul: { label: 'x' } } }));
    expect(findings.map((f) => [f.rule, f.severity, f.path, f.where])).toEqual([
      [TRANSLATION_TARGET_UNKNOWN, 'error', 'translations[0].en.books.crm_manaul', 'locale "en" · book "crm_manaul"'],
    ]);
    expect(findings[0].message).toContain('Did you mean "crm_manual"?');
  });

  it('a group key the book does not declare is translation-target-unknown, even when it is a group LABEL', () => {
    const findings = validateTranslationReferences(stack({
      books: { crm_manual: { groups: { start: { label: 'ok' }, strat: { label: 'x' }, Pipeline: { label: 'y' } } } },
    }));
    expect(findings.map((f) => [f.rule, f.severity, f.path])).toEqual([
      [TRANSLATION_TARGET_UNKNOWN, 'error', 'translations[0].en.books.crm_manual.groups.strat'],
      [TRANSLATION_TARGET_UNKNOWN, 'error', 'translations[0].en.books.crm_manual.groups.Pipeline'],
    ]);
    expect(findings[0].message).toContain('Did you mean "start"?');
  });

  it('resolves a book a sibling package of the artifact declares, with its group keys', () => {
    expect(validateTranslationReferences(stack(
      { books: { ops_guide: { label: '运维指南', groups: { deploy: { label: '部署' } } } } },
      { packages: [{ manifest: { id: 'com.example.ops', books: [{ name: 'ops_guide', groups: [{ key: 'deploy', label: 'Deploy', include: '*' }] }] } }] },
    ))).toEqual([]);
  });

  it("resolves the implicit per-package book: the package id, and its one group's key", () => {
    const implicitKey = deriveImplicitPackageBook('com.example.crm').groups[0].key;
    expect(validateTranslationReferences(stack(
      { books: { 'com.example.crm': { label: '帮助', groups: { [implicitKey]: { label: '全部文档' } } } } },
      { manifest: { id: 'com.example.crm' } },
    ))).toEqual([]);
    // … and a group key the implicit book does not carry is still an orphan.
    expect(validateTranslationReferences(stack(
      { books: { 'com.example.crm': { groups: { start: { label: 'x' } } } } },
      { manifest: { id: 'com.example.crm' } },
    )).map((f) => f.path)).toEqual(['translations[0].en.books.com.example.crm.groups.start']);
  });
});

describe('validateTranslationReferences — text a flow writes into a record (ruling 6913660232)', () => {
  const caseStack = {
    flows: [
      {
        name: 'case_escalation',
        type: 'record_change',
        nodes: [
          { id: 'start', type: 'start', label: 'Start', config: { objectName: 'crm_case', triggerType: 'record-after-update' } },
          {
            id: 'set_reason', type: 'update_record', label: 'Set reason',
            config: {
              objectName: 'crm_case',
              filter: { id: { dialect: 'cel', source: 'record.id' } },
              fields: {
                escalation_reason: { dialect: 'template', source: 'Auto-escalated: {{ record.priority }} priority' },
                status: 'escalated',
              },
            },
          },
          { id: 'tell', type: 'save_notice', label: 'Tell', config: { message: 'Escalated' } },
        ],
      },
    ],
  };
  const bundle = (flows: unknown) => ({ ...caseStack, translations: [{ 'zh-CN': { flows } }] });
  const keyed = (fields: Record<string, string>, nodeId = 'set_reason') =>
    bundle({ case_escalation: { records: { [nodeId]: { fields } } } });

  it('reports nothing for a field the node marks as text', () => {
    expect(validateTranslationReferences(keyed({ escalation_reason: '自动升级：{{ record.priority }} 优先级' }))).toEqual([]);
  });

  it('refuses a key over a field whose value is a bare string — a literal is never translated', () => {
    const findings = validateTranslationReferences(keyed({ status: '已升级' }));
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(TRANSLATION_TARGET_UNKNOWN);
    expect(findings[0].severity).toBe('error');
    expect(findings[0].path).toBe('translations[0]["zh-CN"].flows.case_escalation.records.set_reason.fields.status');
  });

  it('refuses a key over an UNKNOWN node, and one over a node that is not a record write', () => {
    const unknown = validateTranslationReferences(keyed({ escalation_reason: 'x' }, 'set_reasn'));
    expect(unknown.map((f) => f.path)).toEqual(['translations[0]["zh-CN"].flows.case_escalation.records.set_reasn']);
    expect(unknown[0].message).toContain('Did you mean "set_reason"?');

    const otherType = validateTranslationReferences(keyed({ message: 'x' }, 'tell'));
    expect(otherType.map((f) => f.path)).toEqual(['translations[0]["zh-CN"].flows.case_escalation.records.tell']);
    expect(otherType[0].message).toContain('`save_notice` node');
  });
});

describe('validateTranslationReferences — action refusals (#34273)', () => {
  const refusals = {
    NOT_DRAFT: { message: 'Only a draft invoice can be signed off.' },
    STAGE_LOCKED: { message: 'Locked.', reasons: { closed: { message: 'Closed.' } } },
  };
  const refusalStack = (bundle: Record<string, unknown>) => ({
    objects: [{ name: 'crm_invoice', label: 'Invoice', fields: { name: { type: 'text', label: 'Name' } } }],
    actions: [
      {
        name: 'submit_signoff',
        label: 'Submit',
        objectName: 'crm_invoice',
        type: 'script',
        body: { language: 'js', source: "throw { code: 'NOT_DRAFT' };" },
        refusals,
      },
      {
        name: 'export_all',
        label: 'Export',
        type: 'script',
        body: { language: 'js', source: "throw { code: 'NOT_DRAFT' };" },
        refusals,
      },
      { name: 'plain_invoice', label: 'Plain', objectName: 'crm_invoice', type: 'script', target: 'plainInvoice' },
    ],
    translations: [{ 'zh-CN': bundle }],
  });
  const ON = 'translations[0]["zh-CN"].objects.crm_invoice._actions';
  const GLOBAL = 'translations[0]["zh-CN"].globalActions';

  it('CONTROL: reports nothing for declared codes and reasons, bound and object-less', () => {
    expect(validateTranslationReferences(refusalStack({
      objects: {
        crm_invoice: {
          _actions: {
            submit_signoff: {
              refusals: {
                NOT_DRAFT: { message: '只有草稿发票可以签核。' },
                STAGE_LOCKED: { message: '已锁定。', reasons: { closed: { message: '已关闭。' } } },
              },
            },
          },
        },
      },
      globalActions: { export_all: { refusals: { NOT_DRAFT: { message: '只有草稿可以导出。' } } } },
    }))).toEqual([]);
  });

  it('refuses a code the action does not declare, with the nearest declared code offered', () => {
    const findings = validateTranslationReferences(refusalStack({
      objects: { crm_invoice: { _actions: { submit_signoff: { refusals: { NOT_DRAFTT: { message: 'x' } } } } } },
    }));
    expect(findings.map((f) => [f.rule, f.severity, f.path])).toEqual([
      [TRANSLATION_TARGET_UNKNOWN, 'error', `${ON}.submit_signoff.refusals.NOT_DRAFTT`],
    ]);
    expect(findings[0].message).toContain('a code action "submit_signoff" does not declare under `refusals`');
    expect(findings[0].message).toContain('Did you mean "NOT_DRAFT"?');
  });

  it('refuses a refusal key on an action that declares no `refusals`', () => {
    const findings = validateTranslationReferences(refusalStack({
      objects: { crm_invoice: { _actions: { plain_invoice: { refusals: { ANY: { message: 'x' } } } } } },
    }));
    expect(findings.map((f) => f.path)).toEqual([`${ON}.plain_invoice.refusals.ANY`]);
    expect(findings[0].message).toContain('action "plain_invoice" declares no `refusals`');
  });

  it('refuses a reason the code does not declare, and a reason under a code that declares none', () => {
    const findings = validateTranslationReferences(refusalStack({
      globalActions: {
        export_all: {
          refusals: {
            STAGE_LOCKED: { reasons: { clsoed: { message: 'x' } } },
            NOT_DRAFT: { reasons: { any: { message: 'x' } } },
          },
        },
      },
    }));
    expect(findings.map((f) => [f.rule, f.path])).toEqual([
      [TRANSLATION_TARGET_UNKNOWN, `${GLOBAL}.export_all.refusals.STAGE_LOCKED.reasons.clsoed`],
      [TRANSLATION_TARGET_UNKNOWN, `${GLOBAL}.export_all.refusals.NOT_DRAFT.reasons.any`],
    ]);
    expect(findings[0].message).toContain('Did you mean "closed"?');
    expect(findings[1].message).toContain('declares no `reasons` under that code');
  });
});

describe('validateTranslationReferences — action texts (#34374 PR2)', () => {
  const texts = { email_subject: { message: 'Email: {{ subject }}', params: ['subject'] } };
  const body = { language: 'js', source: "await ctx.text('email_subject', { subject: input.subject });" };
  const textStack = (bundle: Record<string, unknown>) => ({
    objects: [{ name: 'crm_contact', label: 'Contact', fields: { name: { type: 'text', label: 'Name' } } }],
    actions: [
      { name: 'send_email', label: 'Send email', objectName: 'crm_contact', type: 'script', body, texts },
      { name: 'send_digest', label: 'Send digest', type: 'script', body, texts },
      { name: 'plain_contact', label: 'Plain', objectName: 'crm_contact', type: 'script', target: 'plainContact' },
    ],
    translations: [{ 'zh-CN': bundle }],
  });
  const ON = 'translations[0]["zh-CN"].objects.crm_contact._actions';
  const GLOBAL = 'translations[0]["zh-CN"].globalActions';

  it('CONTROL: reports nothing for declared text keys, bound and object-less', () => {
    expect(validateTranslationReferences(textStack({
      objects: { crm_contact: { _actions: { send_email: { texts: { email_subject: { message: '邮件：{{ subject }}' } } } } } },
      globalActions: { send_digest: { texts: { email_subject: { message: '邮件：{{ subject }}' } } } },
    }))).toEqual([]);
  });

  it('refuses a key the action does not declare, with the nearest declared key offered, at both addresses', () => {
    const findings = validateTranslationReferences(textStack({
      objects: { crm_contact: { _actions: { send_email: { texts: { email_subjct: { message: 'x' } } } } } },
      globalActions: { send_digest: { texts: { email_subjct: { message: 'x' } } } },
    }));
    expect(findings.map((f) => [f.rule, f.severity, f.path])).toEqual([
      [TRANSLATION_TARGET_UNKNOWN, 'error', `${ON}.send_email.texts.email_subjct`],
      [TRANSLATION_TARGET_UNKNOWN, 'error', `${GLOBAL}.send_digest.texts.email_subjct`],
    ]);
    expect(findings[0].message).toContain('a key action "send_email" does not declare under `texts`');
    expect(findings[0].message).toContain('Did you mean "email_subject"?');
  });

  it('refuses a text key on an action that declares no `texts`', () => {
    const findings = validateTranslationReferences(textStack({
      objects: { crm_contact: { _actions: { plain_contact: { texts: { any: { message: 'x' } } } } } },
    }));
    expect(findings.map((f) => f.path)).toEqual([`${ON}.plain_contact.texts.any`]);
    expect(findings[0].message).toContain('action "plain_contact" declares no `texts`');
  });
});
