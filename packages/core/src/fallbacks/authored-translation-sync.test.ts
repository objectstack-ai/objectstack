// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #19620 — the stored-row half of retiring `settings` from the `translation`
 * item door (ruling batch #210 item 2 letter B).
 *
 * Narrowing `TranslationItemSchema` refuses NEW items carrying `settings` at
 * the metadata door, but it cannot reach a row already stored: this sync reads
 * `sys_metadata` itself and used to merge the RAW payload into the authored
 * layer, which both i18n adapters read OVER the shipped bundles. So a row
 * written before the door closed kept overriding the platform's own Settings
 * copy on every boot. The sync is a rehydration seam and now replays the
 * ADR-0087 chain over each row before merging it, which is what drops the
 * group — loudly, once per row.
 *
 * `@objectstack/spec` resolves to its BUILT `dist/` here (no alias), and the
 * conversion that does the dropping lives there: rebuild spec before reading
 * a result from this file.
 */

import { describe, expect, it, vi } from 'vitest';
import type { II18nService } from '@objectstack/spec/contracts';

import { readAuthoredTranslationLayer, wireAuthoredTranslationSync } from './authored-translation-sync.js';
import { createMemoryI18n } from './memory-i18n.js';

type AnyRecord = Record<string, any>;

const row = (name: string, payload: AnyRecord) => ({
  type: 'translation',
  name,
  state: 'active',
  metadata: JSON.stringify(payload),
});

const engineOf = (rows: AnyRecord[]) => ({
  find: vi.fn(async (_object: string, q: AnyRecord) => (q?.where?.type === 'translation' ? rows : [])),
});

/** An item stored before the door closed: `settings` beside an app-owned group. */
const storedWithSettings = () => row('zh-CN', {
  locale: 'zh-CN',
  settings: { mail: { title: '应用改写的邮件标题', keys: { host: { label: '应用改写的主机' } } } },
  apps: { crm: { label: '客户关系管理' } },
});

describe('authored-translation sync replays the conversion chain over stored rows (#19620)', () => {
  it('drops a stored item\'s `settings` before the merge and keeps the rest of the item', async () => {
    const warn = vi.fn();
    const layer = await readAuthoredTranslationLayer(engineOf([storedWithSettings()]), { warn });

    expect(layer).not.toBeNull();
    expect(layer!['zh-CN']).not.toHaveProperty('settings');
    // The app-owned group on the same row still loads — the row is converted,
    // not skipped.
    expect(layer!['zh-CN']).toEqual({ apps: { crm: { label: '客户关系管理' } } });
  });

  it('says so, naming the row, the group and the conversion — never a silent strip', async () => {
    const warn = vi.fn();
    await readAuthoredTranslationLayer(engineOf([storedWithSettings()]), { warn });

    expect(warn).toHaveBeenCalledTimes(1);
    const line = String(warn.mock.calls[0]?.[0]);
    expect(line).toContain("authored translation 'zh-CN'");
    expect(line).toContain("'settings' → '(removed)'");
    expect(line).toContain("'translation-per-app-settings-removed'");
    expect(line).toContain('os migrate meta --stored --apply');
  });

  it.each([
    // Retired after 19.0.0, on the 19 line: the release that last accepted it.
    ['field-title-keys-to-parent', '19.0', {
      objects: { crm_invoice_line: { fields: { invoice: { inlineTitle: '明细' } } } },
    }],
    // Retired by 18.0.0: the major below.
    ['translation-per-app-settings-removed', '17', { settings: { mail: { title: '邮件' } } }],
  ] as const)('names the start `%s` is replayed from: %s', async (conversionId, start, groups) => {
    const warn = vi.fn();
    await readAuthoredTranslationLayer(engineOf([row('zh-CN', { locale: 'zh-CN', ...groups })]), { warn });

    const line = warn.mock.calls.map((c) => String(c[0])).find((l) => l.includes(`'${conversionId}'`));
    expect(line).toBeDefined();
    expect(/os migrate meta --from ([\d.]+)/.exec(line!)?.[1]).toBe(start);
  });

  it('warns once per row per wiring, not on every sync', async () => {
    const warn = vi.fn();
    const warnedConversions = new Set<string>();
    const engine = engineOf([storedWithSettings()]);
    await readAuthoredTranslationLayer(engine, { warn }, { warnedConversions });
    await readAuthoredTranslationLayer(engine, { warn }, { warnedConversions });

    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('CONTROL — a canonical row converts to itself and warns nothing', async () => {
    const warn = vi.fn();
    const layer = await readAuthoredTranslationLayer(
      engineOf([row('zh-CN', { locale: 'zh-CN', apps: { crm: { label: '客户关系管理' } } })]),
      { warn },
    );

    expect(layer!['zh-CN']).toEqual({ apps: { crm: { label: '客户关系管理' } } });
    expect(warn).not.toHaveBeenCalled();
  });

  it('end to end: the platform\'s own settings copy renders again, not the stored override', async () => {
    // The platform bundle as `SettingsServicePlugin` contributes it — static.
    const i18n = createMemoryI18n();
    i18n.loadTranslations('zh-CN', {
      settings: { mail: { title: '邮件投递', keys: { host: { label: 'SMTP 主机' } } } },
    });

    const hooks = new Map<string, Array<() => Promise<void> | void>>();
    const warn = vi.fn();
    const services: AnyRecord = { i18n, objectql: engineOf([storedWithSettings()]) };
    wireAuthoredTranslationSync({
      logger: { warn, info: vi.fn(), debug: vi.fn() },
      getService: (name: string) => {
        if (name in services) return services[name];
        throw new Error(`service '${name}' not registered`);
      },
      hook: (name, fn) => hooks.set(name, [...(hooks.get(name) ?? []), fn]),
    });
    for (const fn of hooks.get('kernel:ready') ?? []) await fn();
    for (const fn of hooks.get('metadata:reloaded') ?? []) await fn();

    // Before the seam replayed the chain, the authored layer (read OVER the
    // static bundle) answered these two with the stored row's strings.
    expect(i18n.t('settings.mail.title', 'zh-CN')).toBe('邮件投递');
    expect(i18n.t('settings.mail.keys.host.label', 'zh-CN')).toBe('SMTP 主机');
    expect(i18n.t('apps.crm.label', 'zh-CN')).toBe('客户关系管理');
    // Two syncs, one warning: the wiring owns its dedupe set.
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

// [#21911, ADR-0096] The boot / resync read is platform plumbing with no caller
// behind it: it carries the explicit system opt-in rather than reaching the
// engine as a principal-less context. No singular rows, so the legacy plural
// fallback issues too.
describe('authored-translation read carries the explicit system opt-in (#21911)', () => {
  it('passes isSystem on the singular read and on the plural fallback', async () => {
    const engine = engineOf([]);

    const layer = await readAuthoredTranslationLayer(engine);

    expect(layer).toEqual({});
    expect(engine.find.mock.calls.map(([obj, q]) => [obj, q?.where?.type])).toEqual([
      ['sys_metadata', 'translation'],
      ['sys_metadata', 'translations'],
    ]);
    for (const [, q] of engine.find.mock.calls) expect(q?.context).toEqual({ isSystem: true });
  });
});

// [#41419] The sync calls the DECLARED `II18nService.replaceAuthoredTranslations`
// on whatever engine holds the slot, and is a no-op on one without it.
describe('authored-translation sync drives the declared replaceAuthoredTranslations (#41419)', () => {
  const wire = async (i18n: II18nService, rows: AnyRecord[]) => {
    const hooks = new Map<string, Array<() => Promise<void> | void>>();
    const services: AnyRecord = { i18n, objectql: engineOf(rows) };
    wireAuthoredTranslationSync({
      logger: { warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
      getService: (name: string) => {
        if (name in services) return services[name];
        throw new Error(`service '${name}' not registered`);
      },
      hook: (name, fn) => hooks.set(name, [...(hooks.get(name) ?? []), fn]),
    });
    for (const fn of hooks.get('kernel:ready') ?? []) await fn();
  };
  const minimal = (): II18nService => ({
    t: (key) => key, getTranslations: () => ({}), loadTranslations: vi.fn(), getLocales: () => [],
  });

  it('a third-party engine that implements it receives the whole authored layer', async () => {
    const replaceAuthoredTranslations = vi.fn();
    const i18n: II18nService = { ...minimal(), replaceAuthoredTranslations };

    await wire(i18n, [row('zh-CN', { locale: 'zh-CN', apps: { crm: { label: '客户关系管理' } } })]);

    expect(replaceAuthoredTranslations).toHaveBeenCalledWith({ 'zh-CN': { apps: { crm: { label: '客户关系管理' } } } });
  });

  it('an engine without it is left alone: no call, no throw', async () => {
    const i18n = minimal();

    await expect(wire(i18n, [row('zh-CN', { locale: 'zh-CN', apps: { crm: { label: '客户关系管理' } } })])).resolves.toBeUndefined();
    expect(i18n.loadTranslations).not.toHaveBeenCalled();
  });
});

describe('one key two stored items translate (#46672)', () => {
  const users = (name: string, packageId: string | null, label: string) => ({
    ...row(name, { locale: 'zh-CN', objects: { sys_user: { fields: { name: { label } } } } }), package_id: packageId,
  });
  const labelOf = async (rows: AnyRecord[]) =>
    ((await readAuthoredTranslationLayer(engineOf(rows)))!['zh-CN'] as AnyRecord).objects.sys_user.fields.name.label;
  const ORG = 'com.objectstack.organization-customization';

  it('the later item name wins, whichever package holds it and in whatever order the store answers', async () => {
    const studio = users('sys_user_fields_zh_cn', ORG, '姓名甲');
    const earlier = users('people_zh_cn', 'com.zeta.words', '名称甲');
    const later = users('zh_cn', 'com.acme.words', '名称乙');
    for (const rows of [[studio, earlier], [earlier, studio]]) expect(await labelOf(rows)).toBe('姓名甲');
    for (const rows of [[studio, later], [later, studio]]) expect(await labelOf(rows)).toBe('名称乙');
  });

  it('two items of one name: the later package id wins, and a row of no package comes first', async () => {
    const acme = users('zh_cn', 'com.acme.words', '名称甲');
    const zeta = users('zh_cn', 'com.zeta.words', '名称乙');
    const loose = users('zh_cn', null, '名称丙');
    for (const rows of [[acme, zeta, loose], [zeta, loose, acme], [loose, zeta, acme]]) expect(await labelOf(rows)).toBe('名称乙');
    for (const rows of [[acme, loose], [loose, acme]]) expect(await labelOf(rows)).toBe('名称甲');
  });
});
