// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Settings-translation coverage guard (every shipped non-English locale).
 *
 * Every built-in settings manifest ships English labels inline; the console
 * localizes them by resolving `settings.<namespace>.…` against the shipped
 * translation bundles (see `useSettingsLabel`). When a manifest gains a new
 * group or field but a locale bundle isn't updated, the setting silently
 * renders English under a translated UI (objectui#2851).
 *
 * This test pins each shipped non-English locale to full coverage of every
 * manifest's structural strings — namespace title/description, each group
 * title, each field label, each `info_banner`'s title and text (keyed by
 * the banner's `id` under `settings.<namespace>.banners`), each
 * `action_button`'s label (keyed by the button's `id` under
 * `settings.<namespace>.actions`), and each `map` setting's table headers
 * (`keys.<key>.keyColumn.label`, `keys.<key>.columns.<name>.label`), and each
 * field's help (`keys.<key>.help`) when the field declares a `description`.
 * A dropdown's *option* labels are held to the other languages rather than to
 * the manifest: an option one language names, every language names
 * (`optionsOthersName`). An option no language names is one that must not be
 * translated, such as each `locale` option, which names its language in that
 * language.
 */

import { describe, it, expect } from 'vitest';
import type { SettingsManifest } from '@objectstack/spec/system';
import { lifecycleSettingsManifest } from '@objectstack/objectql';
import * as manifestsModule from '../manifests/index.js';
import { AI_PROVIDERS, aiModelRuleRefusal } from '../manifests/ai-models.js';
import { en, zhCN, jaJP, esES, zhHant, ar, fr, ptBR, ru, de, ko, settingsBuiltinTranslations } from './index.js';

// The manifests barrel also exports action handlers and the aggregate array;
// keep only the manifest objects.
// The `ai` manifest is held here WITH its embedder section: since #33933
// `@objectstack/service-knowledge` adds that section when it is mounted, and
// its copy lives in this bundle beside the rest of the page.
const bundledManifests = Object.values(manifestsModule)
  .filter(
    (v): v is SettingsManifest =>
      !!v &&
      typeof v === 'object' &&
      'namespace' in v &&
      Array.isArray((v as SettingsManifest).specifiers),
  )
  .map((m) => (m.namespace === 'ai' ? manifestsModule.withAiEmbedderSection(m) : m));

/**
 * Platform manifests another package registers into the same settings hub,
 * whose copy this bundle carries because that package ships no translation
 * bundle of its own. `@objectstack/objectql` registers `lifecycle` (Data
 * Lifecycle) at `kernel:ready`. Each one listed here is held to the same full
 * coverage as a bundled manifest, and its namespace is a declared one for the
 * no-undeclared-copy check below.
 */
const hostedManifests: SettingsManifest[] = [lifecycleSettingsManifest];

/** Every manifest whose `settings.<namespace>.…` copy lives in this bundle. */
const manifests = [...bundledManifests, ...hostedManifests];

const LOCALES: Array<[string, { settings?: Record<string, any> }]> = [
  ['zh-CN', zhCN],
  ['ja-JP', jaJP],
  ['es-ES', esES],
  ['zh-Hant', zhHant],
  ['ar', ar],
  ['fr', fr],
  ['pt-BR', ptBR],
  ['ru', ru],
  ['de', de],
  ['ko', ko],
];

/**
 * Field help (`keys.<key>.help`, the copy of a specifier's `description`) that
 * is known to be untranslated in every locale, owed by its own card rather than
 * by the PR that started holding help to coverage. Shrink-only: an entry leaves
 * the moment its help is translated, and the test below reds while an entry
 * lists help that no locale is missing any more.
 */
const HELP_OWED: Record<string, readonly string[]> = {};

function missingFor(data: { settings?: Record<string, any> }, m: SettingsManifest): string[] {
  const tr = (data.settings ?? {})[m.namespace];
  const missing: string[] = [];
  if (tr?.title == null) missing.push('title');
  if (m.description && tr?.description == null) missing.push('description');
  for (const s of m.specifiers) {
    if (s.type === 'group') {
      if (s.id && tr?.groups?.[s.id]?.title == null) missing.push(`group:${s.id}`);
    } else if (s.type === 'info_banner') {
      // A banner without an `id` has no address in the bundle, so no locale
      // can ever translate it: that is a gap in the manifest, reported here.
      if (!s.id) {
        missing.push('banner without an id');
        continue;
      }
      if (tr?.banners?.[s.id]?.title == null) missing.push(`banner:${s.id}.title`);
      if (tr?.banners?.[s.id]?.text == null) missing.push(`banner:${s.id}.text`);
    } else if (s.type === 'action_button') {
      // Same as a banner: an action button is addressed by its `id`, and one
      // without an id has no place in the bundle for its label.
      if (!s.id) {
        missing.push('action without an id');
        continue;
      }
      if (tr?.actions?.[s.id]?.label == null) missing.push(`action:${s.id}`);
    } else if (s.key) {
      if (tr?.keys?.[s.key]?.label == null) missing.push(`key:${s.key}`);
      // A field's help is its `description`, rendered under the control: one
      // with no `help` copy shows that paragraph in English (objectstack#33834).
      if (s.description && !HELP_OWED[m.namespace]?.includes(s.key) && tr?.keys?.[s.key]?.help == null) {
        missing.push(`key:${s.key}.help`);
      }
      // A toggle's turn-off question is the toggle's own copy, so it is held to
      // the label's coverage: an untranslated one asks in English (#30418).
      if (s.confirmOffText !== undefined && tr?.keys?.[s.key]?.confirmOffText == null) {
        missing.push(`key:${s.key}.confirmOffText`);
      }
      // A map's table headers are the map's own copy, held to the label's
      // coverage: an untranslated one heads the table in English (#31453).
      if (s.type === 'map') {
        if (s.keyColumn && tr?.keys?.[s.key]?.keyColumn?.label == null) missing.push(`key:${s.key}.keyColumn`);
        for (const c of s.columns ?? []) {
          if (tr?.keys?.[s.key]?.columns?.[c.name]?.label == null) missing.push(`key:${s.key}.columns.${c.name}`);
        }
      }
    }
  }
  return missing;
}

/**
 * The options of `m`'s lists that some language names and `data` does not, so
 * the page shows them in English to that language's readers alone. An entry
 * spelled as in English ("UTC") is still an entry: it says the word was read.
 */
function optionsOthersName(data: { settings?: Record<string, any> }, m: SettingsManifest): string[] {
  const named = (d: { settings?: Record<string, any> }, key: string, value: string): boolean =>
    d.settings?.[m.namespace]?.keys?.[key]?.options?.[value] != null;
  const missing: string[] = [];
  for (const s of m.specifiers) {
    const key = s.key;
    if (!key) continue;
    for (const o of s.options ?? []) {
      const value = String(o.value);
      if (!named(data, key, value) && LOCALES.some(([, other]) => named(other, key, value))) missing.push(`${key}.${value}`);
    }
  }
  return missing;
}

/**
 * The other direction: copy for a group, key, banner or action no manifest declares.
 * Such an entry renders nowhere, so it survives every review as dead text. The four
 * Localization format keys retired by #21958 are the case that named it.
 */
function undeclaredIn(data: { settings?: Record<string, any> }): string[] {
  const byNamespace = new Map(manifests.map((m) => [m.namespace, m]));
  const extra: string[] = [];
  for (const [ns, tr] of Object.entries(data.settings ?? {})) {
    const m = byNamespace.get(ns);
    if (!m) {
      extra.push(`namespace:${ns}`);
      continue;
    }
    const groups = new Set<string>();
    const keys = new Set<string>();
    const confirmsOff = new Set<string>();
    const mapColumns = new Map<string, Set<string>>();
    const banners = new Set<string>();
    const actions = new Set<string>();
    for (const s of m.specifiers) {
      if (s.type === 'group') {
        if (s.id) groups.add(s.id);
      } else if (s.type === 'info_banner') {
        if (s.id) banners.add(s.id);
      } else if (s.type === 'action_button') {
        if (s.id) actions.add(s.id);
      } else if (s.key) {
        keys.add(s.key);
        if (s.confirmOffText !== undefined) confirmsOff.add(s.key);
        if (s.type === 'map') mapColumns.set(s.key, new Set((s.columns ?? []).map((c) => c.name)));
      }
    }
    for (const g of Object.keys(tr?.groups ?? {})) if (!groups.has(g)) extra.push(`${ns}.group:${g}`);
    for (const k of Object.keys(tr?.keys ?? {})) if (!keys.has(k)) extra.push(`${ns}.key:${k}`);
    for (const [k, v] of Object.entries(tr?.keys ?? {})) {
      if (keys.has(k) && (v as { confirmOffText?: unknown })?.confirmOffText != null && !confirmsOff.has(k)) {
        extra.push(`${ns}.key:${k}.confirmOffText`);
      }
      // Headers for a setting that is not a map, or for a column the map does
      // not declare, head no table.
      const entry = v as { keyColumn?: unknown; columns?: Record<string, unknown> };
      if (!keys.has(k)) continue;
      const declared = mapColumns.get(k);
      if (entry?.keyColumn != null && !declared) extra.push(`${ns}.key:${k}.keyColumn`);
      for (const c of Object.keys(entry?.columns ?? {})) {
        if (!declared?.has(c)) extra.push(`${ns}.key:${k}.columns.${c}`);
      }
    }
    for (const b of Object.keys(tr?.banners ?? {})) if (!banners.has(b)) extra.push(`${ns}.banner:${b}`);
    for (const a of Object.keys(tr?.actions ?? {})) if (!actions.has(a)) extra.push(`${ns}.action:${a}`);
  }
  return extra;
}

describe('settings translation coverage', () => {
  it('covers every built-in settings manifest', () => {
    expect(bundledManifests.length).toBeGreaterThanOrEqual(9);
  });

  it('covers the hosted platform manifests by namespace', () => {
    expect(manifests.map((m) => m.namespace)).toContain('lifecycle');
    const namespaces = manifests.map((m) => m.namespace);
    expect(new Set(namespaces).size, 'a namespace is declared twice').toBe(namespaces.length);
  });

  for (const [locale, data] of LOCALES) {
    for (const m of manifests) {
      it(`${locale} covers settings.${m.namespace} (title / groups / keys / banners / actions)`, () => {
        const missing = missingFor(data, m);
        expect(missing, `${locale} missing for ${m.namespace}: ${missing.join(', ')}`).toEqual([]);
      });
    }
  }

  for (const [locale, data] of LOCALES) {
    it(`${locale} names every list option another language names`, () => {
      const missing = manifests.flatMap((m) => optionsOthersName(data, m).map((o) => `${m.namespace}.${o}`));
      expect(missing, `${locale} shows these options in English: ${missing.join(', ')}`).toEqual([]);
    });
  }

  it('an option is missed only where another language names it', () => {
    const localization = bundledManifests.find((m) => m.namespace === 'localization')!;
    const bare = { settings: { localization: { keys: {} } } };
    const missed = optionsOthersName(bare, localization);
    expect(missed).toEqual(expect.arrayContaining(['timezone.UTC', 'currency.USD', 'fiscal_year_start.january']));
    // No language translates a language's own name, so none owes it.
    expect(missed.filter((o) => o.startsWith('locale.'))).toEqual([]);
  });

  it('every owed help entry is a described field that some locale still leaves untranslated', () => {
    const stale: string[] = [];
    for (const [ns, keys] of Object.entries(HELP_OWED)) {
      const m = manifests.find((x) => x.namespace === ns);
      for (const key of keys) {
        const s = m?.specifiers.find((x) => x.key === key);
        const stillMissing = LOCALES.some(([, data]) => (data.settings ?? {})[ns]?.keys?.[key]?.help == null);
        if (!s?.description || !stillMissing) stale.push(`${ns}.${key}`);
      }
    }
    expect(stale, `remove these from HELP_OWED: ${stale.join(', ')}`).toEqual([]);
  });

  for (const [locale, data] of [['en', en], ...LOCALES] as typeof LOCALES) {
    it(`${locale} carries no copy for a group, key, banner or action no manifest declares`, () => {
      const extra = undeclaredIn(data);
      expect(extra, `${locale} has undeclared settings copy: ${extra.join(', ')}`).toEqual([]);
    });
  }
});

/**
 * A warning reaches the admin as an `info_banner` row with
 * `bannerSeverity: 'warning'` — never as a hand-spelled warning glyph inside a
 * description or help string, where it reads as one more sentence of the
 * subtitle or the field's help. This sweeps every manifest's description, its
 * `helpText` and each specifier's help (`description`), and every locale's
 * copy of them (`description`, group `description`, key `help`).
 */
const WARNING_GLYPH = '⚠';

function manifestHelpStrings(m: SettingsManifest): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  if (m.description) out.push([`${m.namespace}.description`, m.description]);
  if (m.helpText) out.push([`${m.namespace}.helpText`, m.helpText]);
  for (const s of m.specifiers) {
    if (s.description) out.push([`${m.namespace}.${s.key ?? s.id ?? s.type}.description`, s.description]);
  }
  return out;
}

function bundleHelpStrings(data: { settings?: Record<string, any> }): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  for (const [ns, tr] of Object.entries(data.settings ?? {})) {
    if (typeof tr?.description === 'string') out.push([`${ns}.description`, tr.description]);
    for (const [g, gt] of Object.entries<any>(tr?.groups ?? {})) {
      if (typeof gt?.description === 'string') out.push([`${ns}.groups.${g}.description`, gt.description]);
    }
    for (const [k, kt] of Object.entries<any>(tr?.keys ?? {})) {
      if (typeof kt?.help === 'string') out.push([`${ns}.keys.${k}.help`, kt.help]);
    }
  }
  return out;
}

describe('warnings live in info_banner rows, not in description or help strings', () => {
  it('no manifest description, helpText or specifier help carries the warning glyph', () => {
    const strings = manifests.flatMap(manifestHelpStrings);
    // Non-vacuity: the sweep reads real strings, not an empty set.
    expect(strings.length).toBeGreaterThan(50);
    const hits = strings.filter(([, v]) => v.includes(WARNING_GLYPH)).map(([path]) => path);
    expect(hits, `warning glyph in manifest help strings: ${hits.join(', ')}`).toEqual([]);
  });

  for (const [locale, data] of [['en', en], ...LOCALES] as typeof LOCALES) {
    it(`${locale} carries the warning glyph in no description or help copy`, () => {
      const strings = bundleHelpStrings(data);
      expect(strings.length).toBeGreaterThan(50);
      const hits = strings.filter(([, v]) => v.includes(WARNING_GLYPH)).map(([path]) => path);
      expect(hits, `${locale} has the warning glyph in: ${hits.join(', ')}`).toEqual([]);
    });
  }
});

/**
 * Inside a Chinese sentence the punctuation is full-width: `，；：（）`, not the
 * ASCII `, ; : ( )`. The zh-CN `settings.auth` copy mixed the two, so an admin
 * read 「认证限流:最大请求数」 beside 「新用户的成员归属」 on one page.
 *
 * The rule is read off the characters around each mark, so ASCII stays where
 * it belongs: a mark whose nearest non-space neighbours are both non-CJK (the
 * `.` and `/` of `203.0.113.0/24`, a comma inside an English product name) is
 * left alone, and code spans and `{{placeholders}}` are not read at all. A
 * paren pair is Chinese when either side of it touches CJK or it encloses CJK.
 */
const CJK = /[　-〿㐀-鿿＀-￯—]/;
const HALF_WIDTH_MARKS = new Set([',', ';', ':', '(', ')']);

function nearestNonSpace(s: string, from: number, step: 1 | -1): string {
  for (let i = from + step; i >= 0 && i < s.length; i += step) if (s[i] !== ' ') return s[i];
  return '';
}

/** Each half-width mark inside Chinese prose in `text`, as `index:mark`. */
function halfWidthMarksInChinese(text: string): string[] {
  // Blank code spans and placeholders to spaces, keeping every other index.
  const s = text.replace(/`[^`]*`|\{\{[^}]*\}\}|\{[^}]*\}/g, (m) => ' '.repeat(m.length));
  const hits = new Set<number>();
  const open: number[] = [];
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (!HALF_WIDTH_MARKS.has(c)) continue;
    if (CJK.test(nearestNonSpace(s, i, -1)) || CJK.test(nearestNonSpace(s, i, 1))) hits.add(i);
    if (c === '(') open.push(i);
    if (c === ')' && open.length > 0) {
      const o = open.pop()!;
      if (CJK.test(s.slice(o + 1, i))) hits.add(o).add(i);
    }
  }
  return [...hits].sort((a, b) => a - b).map((i) => `${i}:${s[i]}`);
}

function stringsUnder(node: unknown, path: string, out: Array<[string, string]>): Array<[string, string]> {
  if (typeof node === 'string') out.push([path, node]);
  else if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) stringsUnder(v, `${path}.${k}`, out);
  }
  return out;
}

describe('zh-CN settings.auth uses full-width punctuation inside Chinese sentences', () => {
  it('the rule flags a half-width mark in Chinese prose and leaves codes, paths and placeholders', () => {
    expect(halfWidthMarksInChinese('认证限流:最大请求数')).toEqual(['4::']);
    expect(halfWidthMarksInChinese('要求成员使用身份验证器应用(TOTP)保护账户。')).toEqual(['13:(', '18:)']);
    expect(halfWidthMarksInChinese('裸域名,每行一个')).toEqual(['3:,']);
    expect(halfWidthMarksInChinese('例如 203.0.113.0/24。Auth Token')).toEqual([]);
    expect(halfWidthMarksInChinese('设置 `键:值` 与 {{名,称}} 共计')).toEqual([]);
    expect(halfWidthMarksInChinese('{{count}}, 共计')).toEqual(['9:,']);
  });

  it('no zh-CN settings.auth string carries a half-width , ; : ( ) inside Chinese prose', () => {
    const strings = stringsUnder(zhCN.settings?.auth, 'settings.auth', []);
    // Non-vacuity: the sweep reads the namespace, not an empty set.
    expect(strings.length).toBeGreaterThan(60);
    const hits = strings
      .map(([path, v]) => [path, halfWidthMarksInChinese(v)] as const)
      .filter(([, marks]) => marks.length > 0)
      .map(([path, marks]) => `${path} @ ${marks.join(' ')}`);
    expect(hits, `half-width punctuation in zh-CN Chinese copy:\n${hits.join('\n')}`).toEqual([]);
  });
});

/**
 * The AI page's 会话标题 toggle reads its help in the admin's language. Its
 * manifest description is the paragraph under the switch, and with no
 * `keys.title_generation_enabled.help` copy every locale showed it in English.
 */
describe('settings.ai title generation help is translated', () => {
  const source = bundledManifests
    .find((m) => m.namespace === 'ai')
    ?.specifiers.find((s) => s.key === 'title_generation_enabled')?.description;

  it('reads the real English source', () => {
    expect(source).toMatch(/^When on, the LLM is asked to produce a short title/);
  });

  it('zh-CN serves the help in Chinese, not the English source', () => {
    const help = zhCN.settings?.ai?.keys?.title_generation_enabled?.help;
    expect(help).toMatch(/[一-鿿]/);
    expect(help).not.toBe(source);
  });

  for (const [locale, data] of LOCALES) {
    it(`${locale} carries its own help copy, not the English source`, () => {
      const help = data.settings?.ai?.keys?.title_generation_enabled?.help;
      expect(typeof help).toBe('string');
      expect(help).not.toBe(source);
    });
  }
});

/**
 * Chinese characters belong to the Chinese bundles (and kanji to the Japanese
 * one). The AI and SMS pages wrote provider names as `阿里通义 DashScope` in the
 * source labels, and every other language copied them, so an administrator who
 * reads English met names they cannot read.
 */
describe('only the Chinese bundles write a name in Chinese', () => {
  const HAN = /\p{Script=Han}/u;
  /** Chinese spellings of the providers and terms; Japanese is held to these, since it writes kanji of its own. */
  const CHINESE_NAMES = /阿里|通义|通義|智谱|智譜|硅基|矽基|火山引擎|短信/;
  /** Source strings that keep Chinese characters: a language named in itself. */
  const ALLOWED: Record<string, string> = {
    'localization.locale.options.zh-CN': '简体中文',
    'localization.locale.options.ja-JP': '日本語',
  };

  const sourceStrings = (m: SettingsManifest): Array<[string, string]> => {
    const out: Array<[string, string]> = [];
    const add = (path: string, v: unknown) => {
      if (typeof v === 'string') out.push([`${m.namespace}.${path}`, v]);
    };
    add('label', m.label);
    add('description', m.description);
    add('helpText', m.helpText);
    for (const s of m.specifiers) {
      const at = s.key ?? s.id ?? s.type;
      add(`${at}.label`, s.label);
      add(`${at}.description`, s.description);
      for (const o of s.options ?? []) add(`${at}.options.${o.value}`, o.label);
    }
    return out;
  };

  it('no manifest label, option or help carries a Chinese character, except a language named in itself', () => {
    const hits = manifests.flatMap(sourceStrings).filter(([, v]) => HAN.test(v));
    expect(Object.fromEntries(hits)).toEqual(ALLOWED);
  });

  for (const [locale, data] of [['en', en], ...LOCALES] as typeof LOCALES) {
    if (locale === 'zh-CN' || locale === 'zh-Hant') continue;
    it(`${locale} carries none`, () => {
      const pattern = locale === 'ja-JP' ? CHINESE_NAMES : HAN;
      const strings = stringsUnder(data.settings, 'settings', []);
      expect(strings.length).toBeGreaterThan(50);
      expect(strings.filter(([, v]) => pattern.test(v))).toEqual([]);
    });
  }

  it('a refused save names the provider as its toggle on the page reads, in every language', () => {
    for (const [locale, data] of [['en', en], ...LOCALES] as typeof LOCALES) {
      for (const { id } of AI_PROVIDERS) {
        const { message } = aiModelRuleRefusal(
          { rule: 'structured_output_provider_off', keys: [], provider: id }, locale,
        );
        expect(message, `${locale} ${id}`).toContain(data.settings?.ai?.keys?.[`${id}_enabled`]?.label);
      }
    }
    const off = (locale: string) =>
      aiModelRuleRefusal({ rule: 'structured_output_provider_off', keys: [], provider: 'dashscope' }, locale).message;
    expect(off('zh-Hans')).toContain('阿里通义 DashScope');
    expect(off('en-US')).toContain('Alibaba Cloud DashScope');
  });
});

/**
 * The AI page asks for a provider twice: the default provider and the
 * structured-output provider. The second list had no translated rows, so it
 * kept an English remark beside a translated list, and Traditional Chinese
 * spelled one provider two ways.
 */
describe('the AI page names a provider one way in each language', () => {
  const ai = bundledManifests.find((m) => m.namespace === 'ai')!;
  const optionsOf = (key: string) => ai.specifiers.find((s) => s.key === key)?.options ?? [];
  const languages = Object.entries(settingsBuiltinTranslations) as typeof LOCALES;

  it('reads every language pack and every provider', () => {
    expect(languages.map(([locale]) => locale)).toEqual(expect.arrayContaining(['en', ...LOCALES.map(([l]) => l)]));
    expect(optionsOf('provider').map((o) => o.value)).toEqual(AI_PROVIDERS.map((p) => p.id));
    expect(optionsOf('structured_output_provider').map((o) => o.value)).toEqual(AI_PROVIDERS.map((p) => p.id));
  });

  for (const [locale, data] of languages) {
    it(`${locale}: both provider lists read the same, and each option begins with the name on its toggle`, () => {
      const keys = data.settings?.ai?.keys ?? {};
      /** The list as the page shows it: the pack's row, else the source label. */
      const shown = (key: string) =>
        Object.fromEntries(optionsOf(key).map((o) => [String(o.value), keys[key]?.options?.[String(o.value)] ?? o.label]));
      expect(shown('structured_output_provider')).toEqual(shown('provider'));
      for (const { id } of AI_PROVIDERS) {
        expect(shown('provider')[id].startsWith(keys[`${id}_enabled`]?.label), `${locale} ${id}`).toBe(true);
        // Two lists that both fall back to English also read the same.
        if (locale !== 'en') expect(keys.structured_output_provider?.options?.[id], `${locale} ${id}`).toBeTruthy();
      }
    });
  }
});
