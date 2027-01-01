// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47514] A refusal and a formula's `label()` name a platform object, field
 * and option in the reader's own language when the project does not declare it.
 */

import { describe, it, expect } from 'vitest';
import { createMemoryI18n } from '@objectstack/core';
import { ObjectQL } from './engine.js';
import { readerOptionLabels } from './formula-option-labels.js';

const PLATFORM = 'com.objectstack.platform';
const PROJECT = 'com.example.shop';
const TICKET = {
  name: 'rul_ticket',
  label: 'Ticket',
  fields: {
    id: { name: 'id', type: 'text' as const, primaryKey: true },
    amount: { name: 'amount', type: 'number' as const, label: 'Amount', min: 0 },
    stage: { name: 'stage', type: 'select' as const, label: 'Stage', options: [{ value: 'open', label: 'Open' }] },
  },
};
const pack = (amount: string, open: string, min?: string) => ({
  objects: { rul_ticket: { fields: { amount: { label: amount }, stage: { options: { open } } } } },
  ...(min ? { validation: { field: { min_value: min } } } : {}),
});
const PACKS: Record<string, Record<string, any>> = {
  en: pack('Amount', 'Open'),
  'zh-CN': pack('金额', '进行中'),
  'zh-Hant': pack('金額', '進行中'),
  de: pack('Betrag', 'Offen'),
};

/** A project that declares `declared` and falls back to English; the platform's packs arrive in every language, as at boot. */
function deployment(declared: string[]) {
  const i18n = createMemoryI18n();
  i18n.setDefaultLocale('en');
  i18n.setFallbackLocale('en');
  i18n.setSupportedLocales(declared);
  for (const [locale, data] of Object.entries(PACKS)) i18n.loadTranslations(locale, data);
  return Object.assign(i18n, { getFallbackLocale: () => 'en' });
}

/** Case A: the project declares no German. Case B: it declares Simplified Chinese, not Traditional. */
const CASES = [
  ['A, German', ['en'], 'de', 'Betrag', 'Offen'],
  ['B, Traditional Chinese', ['en', 'zh-Hans'], 'zh-Hant', '金額', '進行中'],
  ['CONTROL, Simplified Chinese', ['en', 'zh-Hans'], 'zh-CN', '金额', '进行中'],
] as const;

async function engineOver(i18n: ReturnType<typeof deployment>, owner: string) {
  const engine = new ObjectQL();
  engine.registerDriver({
    name: 'memory', version: '0.0.0', supports: {},
    async connect() {}, async disconnect() {}, async checkHealth() { return true; },
    async execute() { return null; }, async find() { return []; }, async findOne() { return null; },
    async create(_o: string, data: Record<string, unknown>) { return data; },
  } as any, true);
  await engine.init();
  engine.registry.registerObject(TICKET as any, owner);
  engine.setI18nService(i18n as any);
  return engine;
}

async function refusedLabel(i18n: ReturnType<typeof deployment>, owner: string, locale: string) {
  const engine = await engineOver(i18n, owner);
  const error: any = await engine.insert('rul_ticket', { amount: -1 }, { context: { locale } as any }).then(() => undefined, (e) => e);
  return error.fields[0] as { label: string; message: string };
}

describe('[#47514] a write refusal in a language the project does not declare', () => {
  it.each(CASES)('case %s: names the platform\'s field in it', async (_case, declared, locale, amount) => {
    const field = await refusedLabel(deployment([...declared]), PLATFORM, locale);
    expect(field.label).toBe(amount);
    expect(field.message).toContain(amount);
  });

  it('an override of the sentence the project wrote in Simplified alone still reaches a Traditional reader', async () => {
    const overridden = deployment(['en', 'zh-Hans']);
    overridden.loadTranslations('zh-CN', { validation: { field: { min_value: '{{label}}太小' } } });
    expect((await refusedLabel(overridden, PLATFORM, 'zh-Hant')).message).toBe('金額太小');
  });

  it('CONTROL: the object of a package that declares `i18n` is named in its declared languages', async () => {
    const declaring = (declared: string[]) => {
      const i18n = deployment(declared);
      i18n.setPackageSourceLocale(PROJECT, 'en');
      return i18n;
    };
    expect((await refusedLabel(declaring(['en']), PROJECT, 'de')).label).toBe('Amount');
    expect((await refusedLabel(declaring(['en', 'zh-Hans']), PROJECT, 'zh-Hant')).label).toBe('金额');
  });
});

describe('[#47514] a formula\'s label() in a language the project does not declare', () => {
  it.each(CASES)('case %s: prints the platform\'s option in it', async (_case, declared, locale, _amount, open) => {
    const engine = await engineOver(deployment([...declared]), PLATFORM);
    const plan = [{ expression: { dialect: 'cel', source: 'label(record.stage)' } }];
    const labels = readerOptionLabels(
      engine.registry.getObject('rul_ticket'), plan as any, locale, deployment([...declared]), engine.registry,
    );
    expect(labels?.stage).toMatchObject({ open });
  });
});
