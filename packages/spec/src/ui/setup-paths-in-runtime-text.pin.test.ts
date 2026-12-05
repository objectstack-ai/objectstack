// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

// ─── Runtime text names the Setup path Setup shows ──────────────────────────
//
// Refusals, boot banners and help text send authors and administrators to a
// place in Setup ("Setup → Audit & Data → File Storage"). Setup was regrouped:
// groups were renamed and the settings hub left the nav, so a path written
// before the regroup sends the reader somewhere that no longer exists.
//
// This pin lists every location that names a Setup path and holds two rules
// against the LIVE Setup tree, read as text from the packages that build it:
//
//   1. Each location names the path its table row expects: the group is the
//      one the entry's contributing package files it under (a retired group id
//      resolved through `renamedFrom` in `setup.app.ts`), and both labels are
//      the labels of the `setup:` app block of `translations/en.ts` — or, on a
//      row with a `locale`, of that locale's own bundle, led by that bundle's
//      own name for the Setup app ("系统设置", "セットアップ", …).
//   2. Every `Setup → …` path in a location (the localized app name and arrow
//      on a localized row) starts with a live group label, and its second step
//      starts with a live entry label. A retired group name ("Diagnostics",
//      "Configuration", …), the retired settings hub ("Settings") or a removed
//      entry name ("Localization", "SMS Delivery", …) fails here.
//
// A row with `only` is read at the lines that contain that text and nowhere
// else: the file names other Setup paths this table does not carry yet.
//
// Why `packages/spec`: the locations sit in nine packages and the docs tree,
// and spec's `repo` project already reads `packages/**` and `content/**` as
// text (scripts/cross-package-test-inputs.mjs), so the pin imports nothing and
// adds no dependency edge. A path split across two string literals is not one
// path to this reader: keep each path inside one literal, on one line.

const SPEC_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const REPO_ROOT = path.resolve(SPEC_ROOT, '../..');
const read = (rel: string): string => fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');

const SETUP_APP = 'packages/platform-objects/src/apps/setup.app.ts';
const BUNDLE_DIR = 'packages/platform-objects/src/apps/translations';
const OBJECTS_BUNDLE = (locale: string) => `${BUNDLE_DIR}/${locale}.objects.generated.ts`;
const UI_PACK = (pack: string) => `ui/packages/i18n/src/locales/${pack}.ts`;
const PLATFORM_NAV = 'packages/platform-objects/src/apps/setup-nav.contributions.ts';
const CONNECTOR_NAV = 'packages/services/service-automation/src/connector-credentials-ui.ts';

/** Where each entry named below is contributed from. */
const CONTRIBUTOR: Record<string, string> = {
  nav_settings_storage: PLATFORM_NAV,
  nav_settings_sms: PLATFORM_NAV,
  nav_settings_localization: PLATFORM_NAV,
  nav_settings_auth: PLATFORM_NAV,
  nav_settings_access_policy: PLATFORM_NAV,
  nav_connector_credentials: CONNECTOR_NAV,
};

/** The translated bundles: each carries the API-key, timezone and access-policy help in its own words. */
const TRANSLATED_LOCALES = ['ar', 'de', 'es-ES', 'fr', 'ja-JP', 'ko', 'pt-BR', 'ru', 'zh-CN', 'zh-Hant'];

/** The arrow a locale writes between steps: Arabic, read right to left, writes it pointing left. */
const arrowOf = (locale: string): string => (locale === 'ar' ? '←' : '→');

/** Entries the objects bundles name. es-ES and ja-JP keep a business-unit timezone help that names no path. */
const OBJECTS_BUNDLE_ENTRIES = ['nav_settings_auth', 'nav_settings_localization', 'nav_settings_access_policy'];

/** Every location that names a Setup path, and the entries it must name. */
const LOCATIONS: ReadonlyArray<{ file: string; entries: string[]; locale?: string; only?: string }> = [
  { file: 'packages/spec/src/stack.zod.ts', entries: ['nav_settings_storage', 'nav_settings_sms'] },
  { file: 'packages/spec/src/data/authoring-key-lint.ts', entries: ['nav_settings_storage'] },
  { file: 'packages/formula/src/template-engine.ts', entries: ['nav_settings_localization'] },
  { file: 'packages/objectql/src/validation/rule-message-render.ts', entries: ['nav_settings_localization'] },
  // The API-key lifetime policy is the "API keys" section of the auth settings
  // page, not the API Keys object list: the path ends "→ Sign-in Methods → API keys".
  { file: 'packages/platform-objects/src/identity/sys-api-key.object.ts', entries: ['nav_settings_auth'] },
  { file: 'packages/platform-objects/src/identity/sys-user.object.ts', entries: ['nav_settings_auth'] },
  { file: OBJECTS_BUNDLE('en'), entries: OBJECTS_BUNDLE_ENTRIES },
  ...TRANSLATED_LOCALES.map((locale) => ({ file: OBJECTS_BUNDLE(locale), entries: OBJECTS_BUNDLE_ENTRIES, locale })),
  { file: 'packages/plugins/plugin-auth/src/auth-manager-email-sms-delivery.ts', entries: ['nav_settings_sms'] },
  { file: 'packages/plugins/organizations/src/membership-policy-gate.ts', entries: ['nav_settings_auth'] },
  { file: 'packages/lint/src/lint-connector-credential-literals.ts', entries: ['nav_connector_credentials'] },
  { file: 'packages/cli/src/commands/serve.ts', entries: ['nav_settings_storage'] },
  { file: 'packages/drivers/driver-odata/README.md', entries: ['nav_connector_credentials'] },
  { file: 'content/docs/deployment/validating-metadata.mdx', entries: ['nav_settings_storage'] },
  { file: 'packages/spec/src/system/sms-config.zod.ts', entries: ['nav_settings_sms'] },
  { file: 'packages/spec/src/integration/connector.zod.ts', entries: ['nav_connector_credentials'] },
  { file: 'packages/services/service-automation/src/connector-credentials.ts', entries: ['nav_connector_credentials'] },
  { file: 'packages/services/service-storage/src/multi-replica-local-root.ts', entries: ['nav_settings_storage'] },
  { file: 'packages/plugins/plugin-auth/src/auth-plugin.ts', entries: ['nav_settings_auth'] },
  { file: 'packages/plugins/plugin-auth/src/auth-settings-declared-defaults.ts', entries: ['nav_settings_auth'] },
  { file: 'packages/plugins/plugin-auth/src/organization-default-currency.ts', entries: ['nav_settings_localization'] },
  // The key-lifetime ceiling is the "API keys" section of the auth settings page, as on sys-api-key.
  { file: 'packages/core/src/security/api-key.ts', entries: ['nav_settings_auth'] },
  {
    file: 'packages/platform-objects/src/identity/sys-organization.object.ts',
    entries: ['nav_settings_localization', 'nav_settings_access_policy'],
  },
  { file: 'packages/platform-objects/src/identity/sys-business-unit.object.ts', entries: ['nav_settings_localization'] },
  { file: 'packages/platform-objects/src/system/sys-work-calendar.object.ts', entries: ['nav_settings_localization'] },
  // Two-factor turns on with the auth settings page's multi-factor requirement.
  { file: UI_PACK('en'), entries: ['nav_settings_auth'], only: 'Two-factor authentication is turned off' },
  { file: UI_PACK('zh-Hans'), entries: ['nav_settings_auth'], locale: 'zh-CN', only: '此部署未开启双重验证' },
  { file: UI_PACK('zh-Hant'), entries: ['nav_settings_auth'], locale: 'zh-Hant', only: '此部署未開啟雙重驗證' },
  ...([
    ['es', 'es-ES', 'La autenticación de dos factores está desactivada'],
    ['ar', 'ar', 'المصادقة الثنائية متوقفة'],
    ['fr', 'fr', "L'authentification à deux facteurs est désactivée"],
    ['pt-BR', 'pt-BR', 'A autenticação de dois fatores está desativada'],
    ['ru', 'ru', 'Двухфакторная аутентификация в этом развёртывании отключена'],
    ['de', 'de', 'Die Zwei-Faktor-Authentifizierung ist in dieser Bereitstellung deaktiviert'],
    ['ja', 'ja-JP', 'このデプロイでは二要素認証がオフ'],
    ['ko', 'ko', '이 배포에서는 2단계 인증이 꺼져'],
  ] as const).map(([pack, locale, only]) => ({ file: UI_PACK(pack), entries: ['nav_settings_auth'], locale, only })),
];

/**
 * A locale's labels of the Setup app, its groups and its entries, keyed by id
 * (`app` for the app itself). Read from the `setup:` app block only: the
 * Account and Studio blocks beside it carry groups such as "Developer" and
 * "AI" that are not Setup's.
 */
function liveLabels(locale = 'en'): Map<string, string> {
  const bundle = read(`${BUNDLE_DIR}/${locale}.ts`);
  const start = bundle.indexOf('\n    setup: {');
  expect(start, `${locale}.ts must carry a setup app block`).toBeGreaterThan(-1);
  const next = bundle.slice(start + 1).search(/\n {4}\w+: \{/);
  const block = next === -1 ? bundle.slice(start) : bundle.slice(start, start + 1 + next);
  const labels = new Map<string, string>([['app', /label: '([^']+)'/.exec(block)![1]]]);
  for (const m of block.matchAll(/\b((?:group|nav)_\w+): \{ label: '([^']+)'/g)) {
    labels.set(m[1], m[2]);
  }
  return labels;
}

/** Each group node of `setup.app.ts`: its id, the ids it took over, and its former names. */
function setupGroups(): Array<{ id: string; renamedFrom: string[]; keywords: string[] }> {
  const strings = (list: string | undefined) => [...(list ?? '').matchAll(/'([^']+)'/g)].map((m) => m[1]);
  return read(SETUP_APP)
    .split(/id: '(?=group_)/)
    .slice(1)
    .map((chunk) => ({
      id: chunk.slice(0, chunk.indexOf("'")),
      renamedFrom: strings(/renamedFrom: \[([^\]]*)\]/.exec(chunk)?.[1]),
      keywords: strings(/keywords: \[([^\]]*)\]/.exec(chunk)?.[1]),
    }));
}

/** The group Setup files an entry under: its contribution's `group`, through `renamedFrom`. */
function groupOf(entry: string): string {
  const source = read(CONTRIBUTOR[entry]);
  const at = source.indexOf(`id: '${entry}'`);
  expect(at, `${entry} must be contributed by ${CONTRIBUTOR[entry]}`).toBeGreaterThan(-1);
  const declared = [...source.slice(0, at).matchAll(/group: '(\w+)'/g)].at(-1)?.[1];
  expect(declared, `${entry} must sit under a group in ${CONTRIBUTOR[entry]}`).toBeDefined();
  const group = setupGroups().find((g) => g.id === declared || g.renamedFrom.includes(declared!));
  expect(group, `${declared} must be a Setup group or a retired id one took over`).toBeDefined();
  return group!.id;
}

/**
 * True when `segment` begins with `label` as a whole label: the label is
 * followed by the end of the segment, or by a character that cannot continue
 * a Latin word or label — punctuation such as `.`, `)` or `」`, or a space
 * and then such a character. So "Users." and "File Storage (which" pass, and
 * "Users Admin" or "Usersx" do not. A label in a script without spaces between
 * words (Chinese, Japanese) has no word boundary to find: there the rule only
 * holds that the segment begins with the whole label.
 */
function startsWithLabel(segment: string, label: string): boolean {
  return segment.startsWith(label) && /^(?:\s*$|\s*[^\sA-Za-z0-9&-])/.test(segment.slice(label.length));
}

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Every `Setup → …` path in `text` (`app` and `arrow` localized) whose group or entry step is not live. */
function staleSetupPaths(
  text: string,
  groupLabels: string[],
  entryLabels: string[],
  app = 'Setup',
  arrow = '→',
): string[] {
  const stale: string[] = [];
  for (const m of text.matchAll(new RegExp(`${escapeRegExp(app)} ${arrow} ([^\\n]*)`, 'g'))) {
    const [group = '', entry] = m[1].split(arrow).map((s) => s.trim());
    const groupOk = groupLabels.some((l) => startsWithLabel(group, l));
    const entryOk = entry === undefined || entryLabels.some((l) => startsWithLabel(entry, l));
    if (!groupOk || !entryOk) stale.push(m[0].trim());
  }
  return stale;
}

const groupLabelsOf = (labels: Map<string, string>) =>
  [...labels].filter(([id]) => id.startsWith('group_')).map(([, l]) => l);
const entryLabelsOf = (labels: Map<string, string>) =>
  [...labels].filter(([id]) => id.startsWith('nav_')).map(([, l]) => l);

describe('runtime text names the Setup path Setup shows', () => {
  const labels = liveLabels();
  const groupLabels = groupLabelsOf(labels);
  const entryLabels = entryLabelsOf(labels);

  it('reads the Setup app block alone: groups of the Account and Studio apps are not Setup groups', () => {
    expect(groupLabels).toContain('Login & Security');
    expect(groupLabels).not.toContain('Developer');
    expect(groupLabels).not.toContain('AI');
  });

  it.each(LOCATIONS)('$file names the live group and entry', ({ file, entries, locale, only }) => {
    const all = read(file);
    const text = only === undefined ? all : all.split('\n').filter((line) => line.includes(only)).join('\n');
    expect(text, `${file} must still carry the line marked ${only}`).not.toBe('');
    const local = locale === undefined ? labels : liveLabels(locale);
    const arrow = arrowOf(locale ?? 'en');
    for (const entry of entries) {
      const group = groupOf(entry);
      const expected = [local.get('app'), local.get(group), local.get(entry)].join(` ${arrow} `);
      expect(local.get(group) && local.get(entry), `${locale ?? 'en'} labels ${group} and ${entry}`).toBeTruthy();
      expect(text, `${file} must name ${expected}`).toContain(expected);
    }
    expect(
      staleSetupPaths(text, groupLabelsOf(local), entryLabelsOf(local), local.get('app'), arrow),
      `${file} names a Setup path Setup does not show`,
    ).toEqual([]);
  });

  it('fails on every retired group name, the retired settings hub and a removed entry name', () => {
    const formerGroups = setupGroups().flatMap((g) => (g.renamedFrom.length > 0 ? g.keywords : []));
    expect(formerGroups.length).toBeGreaterThan(0);
    const formerEntries = [...read(PLATFORM_NAV).matchAll(/keywords: \[([^\]]*)\]/g)]
      .flatMap((m) => [...m[1].matchAll(/'([^']+)'/g)].map((k) => k[1]))
      .filter((name) => !entryLabels.includes(name));
    expect(formerEntries).toEqual(expect.arrayContaining(['Localization', 'SMS Delivery', 'Authentication']));
    const controls = [
      ...formerGroups.map((name) => `Setup → ${name} → Users`),
      ...formerEntries.map((name) => `Setup → Company Settings → ${name}.`),
      'Setup → Settings → Storage (which',
      'Setup → Settings).',
      'Setup → Localization, or',
      'Setup → Connector credentials)',
      'Setup → Login & Security →',
      '[auth] Setup → Authentication: the live status',
      'Setup → Developer → API Console',
    ];
    for (const control of controls) {
      expect(staleSetupPaths(control, groupLabels, entryLabels), control).toHaveLength(1);
    }
    expect(staleSetupPaths('Setup → Audit & Data → File Storage (which', groupLabels, entryLabels)).toEqual([]);
  });

  it('fails on a localized path that names the retired localization page or the settings hub', () => {
    const zh = liveLabels('zh-CN');
    const check = (text: string) => staleSetupPaths(text, groupLabelsOf(zh), entryLabelsOf(zh), zh.get('app'));
    expect(check('使用 系统设置 → 本地化 → 默认时区。')).toHaveLength(1);
    expect(check('在“系统设置 → 认证”中开启')).toHaveLength(1);
    expect(check('使用 系统设置 → 公司设置 → 语言与区域 → 默认时区。')).toEqual([]);
    const ar = liveLabels('ar');
    const arCheck = (text: string) => staleSetupPaths(text, groupLabelsOf(ar), entryLabelsOf(ar), ar.get('app'), '←');
    expect(arCheck('في الإعداد ← المصادقة ← مفاتيح API')).toHaveLength(1);
    expect(arCheck('في الإعداد ← تسجيل الدخول والأمان ← طرق تسجيل الدخول ← مفاتيح API')).toEqual([]);
  });
});

/**
 * A Setup entry that opens a component page lands on a page headed by the
 * entry's own name.
 *
 * Two access-control entries open Console components rather than object lists:
 * the menu label comes from this repo's `setup:` app bundle and the page
 * heading from the Console's locale pack, under the key the page component
 * passes as its `title`. The menu took 「权限集授权」 / 「權限集授權」 and
 * 「職位成員」 when Setup's navigation was regrouped while the pages kept
 * 「权限集分配」 / 「權限集分配」 and 「崗位成員」, so an admin clicked one name
 * and read another. Both Chinese locales are held here; English moves with the
 * English menu rename, and the other locale packs still read two names.
 */
describe('a Setup component page is headed by its menu entry\'s name', () => {
  const PAGES = [
    { entry: 'nav_position_holders', page: 'ui/packages/app-shell/src/views/setup/PositionHoldersPage.tsx' },
    { entry: 'nav_permission_set_assignment', page: 'ui/packages/app-shell/src/views/setup/PermissionSetAssignmentPage.tsx' },
  ];
  const PACKS = [
    { locale: 'zh-CN', pack: 'zh-Hans' },
    { locale: 'zh-Hant', pack: 'zh-Hant' },
  ];

  /** The `setupAssignments.*` key a page component passes as its `title`. */
  const titleKeyOf = (page: string): string => {
    const key = /\btitle: t\('setupAssignments\.(\w+)'/.exec(read(page))?.[1];
    expect(key, `${page} must title itself from setupAssignments`).toBeDefined();
    return key!;
  };

  /** A locale pack's value for `setupAssignments.<key>`, read from that block alone. */
  const packValue = (pack: string, key: string): string | undefined => {
    const text = read(UI_PACK(pack));
    const start = text.indexOf('\n  setupAssignments: {');
    expect(start, `${pack}.ts must carry a setupAssignments block`).toBeGreaterThan(-1);
    const block = text.slice(start, text.indexOf('\n  },', start));
    return new RegExp(`\\b${key}: '([^']+)'`).exec(block)?.[1];
  };

  for (const { locale, pack } of PACKS) {
    it.each(PAGES)(`${locale}: $entry opens a page headed by its menu label`, ({ entry, page }) => {
      const menu = liveLabels(locale).get(entry);
      expect(menu, `${locale} labels ${entry}`).toBeTruthy();
      expect({ entry, heading: packValue(pack, titleKeyOf(page)) }).toEqual({ entry, heading: menu });
    });
  }
});
