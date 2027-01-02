// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #38623 — a `translation` write at the runtime publish gate.
 *
 * A translation item saved over the metadata API naming a key nothing declares
 * was published `valid`, because no rule ran on a `translation` write, while
 * `os validate` refused the same key (`translation-target-unknown`). The gate
 * now dispatches `validateTranslationReferences` on that write, in its
 * save-door reading: only the families the per-write snapshot carries are
 * judged, and every finding is a `warning`, so it rides `advisories` and never
 * `errors` (a published item naming a key an upgrade removed must still load
 * and save).
 *
 * These pins go through the gate's own entry (`runRuntimeAuthoringRules`), the
 * function the metadata door calls, never a mirror of its snapshot.
 */
import { describe, expect, it } from 'vitest';

import {
  runRuntimeAuthoringRules,
  runtimeAuthoringRulesFor,
  stackKeyForType,
} from './runtime-gate.js';
import { REFERENCE_INTEGRITY_RULES } from './reference-integrity-suite.js';
import { validateTranslationReferences, TRANSLATION_TARGET_UNKNOWN } from './validate-translation-references.js';

const OBJECTS = [
  {
    name: 'crm_lead',
    fields: {
      name: { type: 'text' },
      stage: { type: 'select', options: [{ value: 'new', label: 'New' }, { value: 'won', label: 'Won' }] },
      region: { type: 'select', picklist: 'regions' },
    },
    validations: [{ name: 'name_required', type: 'script', condition: 'true', message: 'Name is required' }],
  },
];
const PERMISSIONS = [{ name: 'sales_rep', label: 'Sales Rep' }];
const CONTEXT = { objects: OBJECTS, permissions: PERMISSIONS, books: [], datasets: [] };

const item = (over: Record<string, unknown>) => ({ name: 'zh_cn', locale: 'zh-CN', ...over });

const publish = (body: unknown, extra: Record<string, unknown> = {}) =>
  runRuntimeAuthoringRules({ type: 'translation', item: body, context: CONTEXT, ...extra });

const rulesOf = (fs: Array<{ rule: string }>) => fs.map((f) => f.rule);

describe('a translation write reaches the translation rule at the door (#38623)', () => {
  it('the write type dispatches the suite, and the suite dispatches exactly the translation member', () => {
    expect(stackKeyForType('translation')).toBe('translations');
    // [#37909] The expression rule joins for one pass, the translated
    // validation-rule messages (`validate-rule-message-templates.test.ts`).
    // [#48237] The translated texts of a dataset's members join as a rule of their own.
    expect(runtimeAuthoringRulesFor('translation').map((r) => r.name)).toEqual([
      'validateStackExpressions',
      'validateDatasetMemberTranslations',
      'validateReferenceIntegrity',
    ]);
    const members = REFERENCE_INTEGRITY_RULES
      .filter((m) => (m.runtimeTypes ?? ['flow']).includes('translation'))
      .map((m) => m.name);
    expect(members).toEqual(['validateTranslationReferences']);
  });

  it('⭐ LIT — a removed field key answers with the advisory, never an error', () => {
    const result = publish(item({ objects: { crm_lead: { fields: { zzz_removed: { label: '旧字段' } } } } }));
    expect(result.errors).toEqual([]);
    expect(rulesOf(result.advisories)).toEqual([TRANSLATION_TARGET_UNKNOWN]);
    expect(result.advisories[0]!.severity).toBe('warning');
    expect(result.advisories[0]!.path).toBe('translations[0].objects.crm_lead.fields.zzz_removed');
    expect(result.rulesRun).toEqual(['validateStackExpressions', 'validateDatasetMemberTranslations', 'validateReferenceIntegrity']);
  });

  it('⭐ LIT — an object, a validation rule and a milestone nothing declares are advised too', () => {
    const result = publish(item({
      objects: {
        crm_gone: { label: '旧对象' },
        crm_lead: { _validations: { zzz_rule: { message: 'x' } }, _milestones: { stage: { won: 'x' } } },
      },
    }));
    expect(result.errors).toEqual([]);
    expect(result.advisories.map((f) => f.path).sort()).toEqual([
      'translations[0].objects.crm_gone',
      'translations[0].objects.crm_lead._milestones.stage.won',
      'translations[0].objects.crm_lead._validations.zzz_rule',
    ]);
  });

  it('⭐ LIT — a permission-set orphan answers with the advisory', () => {
    const result = publish(item({ permissions: { zzz_gone_set: { label: '旧权限集' } } }));
    expect(result.errors).toEqual([]);
    expect(result.advisories.map((f) => [f.rule, f.path])).toEqual([
      [TRANSLATION_TARGET_UNKNOWN, 'translations[0].permissions.zzz_gone_set'],
    ]);
  });

  it('DARK — live keys answer with none', () => {
    const result = publish(item({
      objects: {
        crm_lead: {
          label: '线索',
          fields: { name: { label: '名称' }, stage: { label: '阶段', options: { new: '新建', won: '赢单' } } },
          _validations: { name_required: { message: '名称必填' } },
        },
      },
      permissions: { sales_rep: { label: '销售' } },
    }));
    expect(result.errors).toEqual([]);
    expect(result.advisories).toEqual([]);
  });

  it('DARK — families the snapshot does not carry are not judged at the door', () => {
    // Apps and their navigation, views, sections, global actions, positions:
    // each resolves into a collection no per-write snapshot carries, so a key
    // there is never guessed unknown here (`os validate` still judges it).
    const result = publish(item({
      apps: { studio: { navigation: { nav_zzz_gone: { label: 'x' } } } },
      globalActions: { zzz_action: { label: 'x' } },
      positions: { zzz_position: { label: 'x' } },
      objects: { crm_lead: { _views: { zzz_view: { label: 'x' } }, _sections: { zzz_section: { label: 'x' } } } },
    }));
    expect(result.errors).toEqual([]);
    expect(result.advisories).toEqual([]);
  });

  it('DARK — a picklist-bound field\'s option keys are not judged (its served options are not in the snapshot)', () => {
    const result = publish(item({ objects: { crm_lead: { fields: { region: { options: { emea: '欧洲' } } } } } }));
    expect(result.advisories).toEqual([]);
  });

  it('DARK — under a package closure an object the snapshot lacks is not judged; its fields still are', () => {
    const scope = { packageId: 'com.acme.crm', dependencies: [] };
    const result = publish(
      item({ objects: { crm_other_pkg: { label: 'x' }, crm_lead: { fields: { zzz_removed: { label: 'x' } } } } }),
      { packageScope: scope, context: { ...CONTEXT, objects: OBJECTS.map((o) => ({ ...o, _packageId: 'com.acme.crm' })) } },
    );
    expect(result.errors).toEqual([]);
    expect(result.advisories.map((f) => f.path)).toEqual(['translations[0].objects.crm_lead.fields.zzz_removed']);
  });

  it('the CLI reading of the same key is unchanged: a bundle, at error', () => {
    const findings = validateTranslationReferences({
      objects: OBJECTS,
      translations: [{ 'zh-CN': { objects: { crm_lead: { fields: { zzz_removed: { label: 'x' } } } } } }],
    });
    expect(findings.map((f) => [f.severity, f.path])).toEqual([
      ['error', 'translations[0]["zh-CN"].objects.crm_lead.fields.zzz_removed'],
    ]);
  });
});
