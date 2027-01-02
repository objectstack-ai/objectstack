// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// `positions.<name>.…`, `permissions.<name>.…` and `queues.<name>.…` — the
// security catalog's translation groups, and the translators that overlay them
// on the served `position` / `permission` / `queue` documents.
//
// Before these groups existed, an app authored in one language shipped its
// positions and permission sets in that language to every workspace: the
// bundle had no key for them, so `os validate` refused one and `os i18n check`
// could not report the gap.

import { describe, it, expect } from 'vitest';
import {
  TranslationDataSchema,
  TranslationItemSchema,
  PlatformTranslationDataSchema,
  type TranslationBundle,
} from './translation.zod';
import {
  translateMetadataDocument,
  translatePosition,
  translatePermissionSet,
  translateQueue,
  translateCapability,
  translateSharingRule,
  translateKnowledgeSource,
  TRANSLATABLE_METADATA_TYPES,
} from './i18n-resolver';
// The fixtures are PARSED by the authoring schemas rather than hand-shaped, so
// a translator reading a member the schema does not carry cannot pass here.
import { PositionSchema } from '../identity/position.zod';
import { PermissionSetSchema } from '../security/permission.zod';
import { QueueSchema } from '../security/queue.zod';

const position = () => PositionSchema.parse({
  name: 'srm_legal_counsel',
  label: '法务顾问',
  description: '审核供应商合同',
  permissionSets: ['srm_contract_reviewer'],
}) as any;

const permissionSet = () => PermissionSetSchema.parse({
  name: 'srm_contract_reviewer',
  label: '合同审核',
  description: '读取并审批供应商合同',
  objects: {},
}) as any;

const queue = () => QueueSchema.parse({
  name: 'srm_legal_intake',
  label: 'Legal Intake',
  description: 'Contracts waiting for a reviewer',
  members: [{ type: 'position', value: 'srm_legal_counsel' }],
}) as any;

const queueBundle: TranslationBundle = {
  'zh-CN': { queues: { srm_legal_intake: { label: '法务受理队列', description: '等待审核人的合同' } } },
};

const bundle: TranslationBundle = {
  en: {
    positions: { srm_legal_counsel: { label: 'Legal Counsel', description: 'Reviews supplier contracts' } },
    permissions: { srm_contract_reviewer: { label: 'Contract Review' } },
  },
};

describe('TranslationDataSchema — positions and permissions', () => {
  it('accepts the bundle the card measured as refused', () => {
    // The exact entry `objectstack validate` refused with
    // "Unrecognized key(s) on this locale of the translation bundle: positions".
    const result = TranslationDataSchema.safeParse({ positions: { srm_legal_counsel: { label: 'Legal Counsel' } } });
    expect(result.success).toBe(true);
    expect(TranslationDataSchema.safeParse(bundle.en).success).toBe(true);
  });

  it('opens at all three doors — bundle entry, platform bundle and registered item', () => {
    expect(PlatformTranslationDataSchema.safeParse(bundle.en).success).toBe(true);
    expect(TranslationItemSchema.safeParse({ locale: 'en', ...bundle.en }).success).toBe(true);
  });

  it('closes the face at `label` and `description`', () => {
    for (const group of ['positions', 'permissions']) {
      const result = TranslationDataSchema.safeParse({ [group]: { x: { permissionSets: 'nope' } } });
      expect(result.success).toBe(false);
      expect(result.error!.issues.map((i) => i.code)).toContain('unrecognized_keys');
    }
  });

  it('renames the singular and collection spellings onto the group', () => {
    expect(() => TranslationDataSchema.parse({ position: { p: { label: 'x' } } })).toThrow(/positions/);
    expect(() => TranslationDataSchema.parse({ permission: { s: { label: 'x' } } })).toThrow(/permissions/);
    expect(() => TranslationDataSchema.parse({ permissionSets: { s: { label: 'x' } } })).toThrow(/permissions/);
    expect(() => TranslationDataSchema.parse({ positions: { p: { title: 'x' } } })).toThrow(/label/);
  });
});

describe('translatePosition / translatePermissionSet', () => {
  it('are registered in the dispatch table, so the REST boundary follows', () => {
    // `TRANSLATABLE_METADATA_TYPES` is DERIVED from the dispatch table and
    // `@objectstack/rest` reads it: `GET /meta/position` and
    // `GET /meta/permission` are localized with nothing else to remember.
    expect(TRANSLATABLE_METADATA_TYPES.has('position')).toBe(true);
    expect(TRANSLATABLE_METADATA_TYPES.has('permission')).toBe(true);
  });

  it('overlays a position label and description', () => {
    const out = translateMetadataDocument('position', position(), bundle, { locale: 'en' }) as any;
    expect(out.label).toBe('Legal Counsel');
    expect(out.description).toBe('Reviews supplier contracts');
    // Identity and the capability binding ride through untouched.
    expect(out.name).toBe('srm_legal_counsel');
    expect(out.permissionSets).toEqual(['srm_contract_reviewer']);
  });

  it('overlays a permission-set label and keeps an unaddressed description as authored', () => {
    const out = translateMetadataDocument('permission', permissionSet(), bundle, { locale: 'en' }) as any;
    expect(out.label).toBe('Contract Review');
    expect(out.description).toBe('读取并审批供应商合同');
  });

  it('reads each document from its own group only', () => {
    // A position and a permission set may share a name; the group decides.
    const shared: TranslationBundle = { en: { positions: { auditor: { label: 'Auditor (position)' } } } };
    const set = PermissionSetSchema.parse({ name: 'auditor', label: '审计', objects: {} }) as any;
    expect(translatePermissionSet(set, shared, { locale: 'en' })).toBe(set);
    const pos = PositionSchema.parse({ name: 'auditor', label: '审计' }) as any;
    expect(translatePosition(pos, shared, { locale: 'en' }).label).toBe('Auditor (position)');
  });

  it('applies the BCP-47 ladder and the fallback chain', () => {
    expect((translatePosition(position(), bundle, { locale: 'en-GB' }) as any).label).toBe('Legal Counsel');
    expect((translatePosition(position(), bundle, { locale: 'fr-FR', fallbackChain: ['en'] }) as any).label)
      .toBe('Legal Counsel');
  });

  it('does not mutate the input, and returns the same reference when nothing matched', () => {
    const doc = position();
    const before = JSON.parse(JSON.stringify(doc));
    translatePosition(doc, bundle, { locale: 'en' });
    expect(doc).toEqual(before);
    expect(translatePosition(doc, bundle, { locale: 'ja-JP' })).toBe(doc);
    expect(translatePosition(doc, undefined, { locale: 'en' })).toBe(doc);
    const anonymous = { label: 'x' } as any;
    expect(translatePosition(anonymous, bundle, { locale: 'en' })).toBe(anonymous);
  });
});

describe('queues', () => {
  it('opens at all three doors — bundle entry, platform bundle and registered item', () => {
    const data = queueBundle['zh-CN'];
    expect(TranslationDataSchema.safeParse(data).success).toBe(true);
    expect(PlatformTranslationDataSchema.safeParse(data).success).toBe(true);
    expect(TranslationItemSchema.safeParse({ locale: 'zh-CN', ...data }).success).toBe(true);
  });

  it('closes the face at `label` and `description`', () => {
    const result = TranslationDataSchema.safeParse({ queues: { x: { members: 'nope' } } });
    expect(result.success).toBe(false);
    expect(result.error!.issues.map((i) => i.code)).toContain('unrecognized_keys');
  });

  it('renames the singular group and the `title` spelling', () => {
    expect(() => TranslationDataSchema.parse({ queue: { q: { label: 'x' } } })).toThrow(/queues/);
    expect(() => TranslationDataSchema.parse({ queues: { q: { title: 'x' } } })).toThrow(/label/);
  });

  it('is registered in the dispatch table, so `GET /meta/queue` follows', () => {
    expect(TRANSLATABLE_METADATA_TYPES.has('queue')).toBe(true);
  });

  it('overlays label and description, and leaves the name and members alone', () => {
    const out = translateMetadataDocument('queue', queue(), queueBundle, { locale: 'zh-Hans' }) as any;
    expect(out).toEqual({ ...queue(), label: '法务受理队列', description: '等待审核人的合同' });
  });

  it('reads its own group only', () => {
    const shared: TranslationBundle = { en: { positions: { srm_legal_intake: { label: 'A position' } } } };
    const doc = queue();
    expect(translateQueue(doc, shared, { locale: 'en' })).toBe(doc);
  });

  it('returns the same document when nothing matched', () => {
    const doc = queue();
    expect(translateQueue(doc, bundle, { locale: 'zh-CN' })).toBe(doc);
    expect(translateQueue(doc, undefined, { locale: 'zh-CN' })).toBe(doc);
  });
});

describe('capabilities', () => {
  const capability = () => ({ name: 'billing.refund', label: 'Refund Payments', description: 'Send money back', scope: 'org' });
  const data = { capabilities: { 'billing.refund': { label: '退款', description: '把钱退回给客户' } } };
  const zh: TranslationBundle = { 'zh-CN': data };

  it('opens at all three doors — bundle entry, platform bundle and registered item', () => {
    expect(TranslationDataSchema.safeParse(data).success).toBe(true);
    expect(PlatformTranslationDataSchema.safeParse(data).success).toBe(true);
    expect(TranslationItemSchema.safeParse({ locale: 'zh-CN', ...data }).success).toBe(true);
  });

  it('closes the face at `label` and `description`', () => {
    const result = TranslationDataSchema.safeParse({ capabilities: { x: { scope: 'org' } } });
    expect(result.success).toBe(false);
    expect(result.error!.issues.map((i) => i.code)).toContain('unrecognized_keys');
  });

  it('renames the singular group and the `title` spelling', () => {
    expect(() => TranslationDataSchema.parse({ capability: { c: { label: 'x' } } })).toThrow(/capabilities/);
    expect(() => TranslationDataSchema.parse({ capabilities: { c: { title: 'x' } } })).toThrow(/label/);
  });

  it('is registered in the dispatch table, and a dotted name is one key', () => {
    expect(TRANSLATABLE_METADATA_TYPES.has('capability')).toBe(true);
    const out = translateMetadataDocument('capability', capability(), zh, { locale: 'zh-Hans' });
    expect(out).toEqual({ ...capability(), label: '退款', description: '把钱退回给客户' });
  });

  it('returns the same document when its own group has nothing for it', () => {
    const doc = capability();
    expect(translateCapability(doc, { en: { permissions: { 'billing.refund': { label: 'A set' } } } }, { locale: 'en' })).toBe(doc);
    expect(translateCapability(doc, undefined, { locale: 'zh-CN' })).toBe(doc);
  });
});

describe('sharingRules', () => {
  const rule = () => ({
    name: 'crm_hot_leads', label: 'Hot leads', description: 'Shares hot leads with managers', object: 'crm_lead',
    type: 'criteria', condition: 'record.hot == true', sharedWith: { type: 'position', value: 'manager' }, accessLevel: 'read',
  });
  const data = { sharingRules: { crm_hot_leads: { label: '热门线索', description: '把热门线索共享给经理' } } };
  const zh: TranslationBundle = { 'zh-CN': data };

  it('opens at all three doors — bundle entry, platform bundle and registered item', () => {
    expect(TranslationDataSchema.safeParse(data).success).toBe(true);
    expect(PlatformTranslationDataSchema.safeParse(data).success).toBe(true);
    expect(TranslationItemSchema.safeParse({ locale: 'zh-CN', ...data }).success).toBe(true);
  });

  it('closes the face at `label` and `description`', () => {
    const result = TranslationDataSchema.safeParse({ sharingRules: { x: { accessLevel: 'edit' } } });
    expect(result.success).toBe(false);
    expect(result.error!.issues.map((i) => i.code)).toContain('unrecognized_keys');
  });

  it('renames the singular group and the `title` spelling', () => {
    expect(() => TranslationDataSchema.parse({ sharingRule: { r: { label: 'x' } } })).toThrow(/sharingRules/);
    expect(() => TranslationDataSchema.parse({ sharingRules: { r: { title: 'x' } } })).toThrow(/label/);
  });

  it('is registered in the dispatch table, and only the two strings change', () => {
    expect(TRANSLATABLE_METADATA_TYPES.has('sharing_rule')).toBe(true);
    const out = translateMetadataDocument('sharing_rule', rule(), zh, { locale: 'zh-Hans' });
    expect(out).toEqual({ ...rule(), label: '热门线索', description: '把热门线索共享给经理' });
  });

  it('returns the same document when its own group has nothing for it', () => {
    const doc = rule();
    expect(translateSharingRule(doc, { en: { permissions: { crm_hot_leads: { label: 'A set' } } } }, { locale: 'en' })).toBe(doc);
    expect(translateSharingRule(doc, undefined, { locale: 'zh-CN' })).toBe(doc);
  });
});

describe('knowledgeSources', () => {
  const source = () => ({ name: 'kb_articles', label: 'Help articles', description: 'Published ones', source: { kind: 'object', object: 'kb_article' } });
  const data = { knowledgeSources: { kb_articles: { label: '知识文章', description: '已发布的文章' } } };
  const zh: TranslationBundle = { 'zh-CN': data };

  it('opens at all three doors — bundle entry, platform bundle and registered item', () => {
    expect(TranslationDataSchema.safeParse(data).success).toBe(true);
    expect(PlatformTranslationDataSchema.safeParse(data).success).toBe(true);
    expect(TranslationItemSchema.safeParse({ locale: 'zh-CN', ...data }).success).toBe(true);
  });

  it('closes the face at `label` and `description`', () => {
    const result = TranslationDataSchema.safeParse({ knowledgeSources: { x: { content: 'nope' } } });
    expect(result.success).toBe(false);
    expect(result.error!.issues.map((i) => i.code)).toContain('unrecognized_keys');
  });

  it('renames the singular group, the type name and the `title` spelling', () => {
    expect(() => TranslationDataSchema.parse({ knowledgeSource: { q: { label: 'x' } } })).toThrow(/knowledgeSources/);
    expect(() => TranslationDataSchema.parse({ knowledge_source: { q: { label: 'x' } } })).toThrow(/knowledgeSources/);
    expect(() => TranslationDataSchema.parse({ knowledgeSources: { q: { title: 'x' } } })).toThrow(/label/);
  });

  it('is registered in the dispatch table, so `GET /meta/knowledge_source` follows', () => {
    expect(TRANSLATABLE_METADATA_TYPES.has('knowledge_source')).toBe(true);
    const out = translateMetadataDocument('knowledge_source', source(), zh, { locale: 'zh-Hans' });
    expect(out).toEqual({ ...source(), label: '知识文章', description: '已发布的文章' });
  });

  it('returns the same document when its own group has nothing for it', () => {
    const doc = source();
    expect(translateKnowledgeSource(doc, { en: { queues: { kb_articles: { label: 'A queue' } } } }, { locale: 'en' })).toBe(doc);
    expect(translateKnowledgeSource(doc, undefined, { locale: 'zh-CN' })).toBe(doc);
  });
});
