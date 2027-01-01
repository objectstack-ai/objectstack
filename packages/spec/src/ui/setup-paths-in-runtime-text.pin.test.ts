// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

// ─── Runtime text names the Setup path Setup shows ──────────────────────────
//
// Refusals, boot banners and help text send authors and administrators to a
// place in Setup ("Setup → Integrations & Developer → File Storage"). Setup was
// regrouped: groups were renamed and the settings hub left the nav, so a path written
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
//   3. A path that does not start with the app name is read too: a former
//      name (a retired group or entry name, the retired settings hub, the
//      Setup app's former name) on either side of an arrow fails, so
//      "Settings → Branding", "Einstellungen → Lokalisierung" and
//      "设置 → …" do not slip past rule 2.
//   4. Every place a location names one of its row's entries after an arrow
//      is the whole path: app, group, entry. One correct occurrence does not
//      cover a second one that drops the app or the group.
//
// The Account app's menu has one such text: the calendar subscription dialog
// sends a person to "Account → Calendar Subscriptions". Its own block at the
// end holds that path to the Account block of each locale's bundle (#43954).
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
const CALENDAR_DIALOG_PACK = (pack: string) => `ui/packages/i18n/src/namespaces/calendar-subscription/${pack}.ts`;
const PLATFORM_NAV = 'packages/platform-objects/src/apps/setup-nav.contributions.ts';
const CONNECTOR_NAV = 'packages/services/service-automation/src/connector-credentials-ui.ts';

/** Where each entry named below is contributed from. */
const CONTRIBUTOR: Record<string, string> = {
  nav_settings_storage: PLATFORM_NAV,
  nav_settings_sms: PLATFORM_NAV,
  nav_settings_mail: PLATFORM_NAV,
  nav_settings_localization: PLATFORM_NAV,
  nav_settings_auth: PLATFORM_NAV,
  nav_settings_access_policy: PLATFORM_NAV,
  nav_connector_credentials: CONNECTOR_NAV,
  nav_settings_branding: 'packages/services/service-settings/src/settings-service-plugin.ts',
  nav_users: PLATFORM_NAV,
  nav_settings_ai: PLATFORM_NAV,
  nav_settings_knowledge: 'packages/services/service-knowledge/src/knowledge-settings-contribution.ts',
  nav_search_terms: 'packages/services/service-segmenter/src/segmenter-service-plugin.ts',
  nav_knowledge_sync_states: 'packages/services/service-knowledge/src/knowledge-service-plugin.ts',
  nav_access_permission_sets: PLATFORM_NAV,
};

/**
 * Former names a locale's bundle does not carry as a `keywords` entry: the
 * retired settings hub, and the Setup app's former name. Each is read as a
 * former name only where no live label of that locale ends or starts with it
 * ("Company Settings", "系统设置").
 */
const FORMER_HUB_NAMES: Record<string, string[]> = {
  en: ['Settings'],
  de: ['Einstellungen'],
  'zh-CN': ['设置'],
};

/** The translated bundles: each carries the API-key, timezone and access-policy help in its own words. */
const TRANSLATED_LOCALES = ['ar', 'de', 'es-ES', 'fr', 'ja-JP', 'ko', 'pt-BR', 'ru', 'zh-CN', 'zh-Hant'];

/** The arrow a locale writes between steps: Arabic, read right to left, writes it pointing left. */
const arrowOf = (locale: string): string => (locale === 'ar' ? '←' : '→');

/** Entries the objects bundles name. es-ES and ja-JP keep a business-unit timezone help that names no path. */
const OBJECTS_BUNDLE_ENTRIES = [
  'nav_settings_auth',
  'nav_settings_localization',
  'nav_settings_access_policy',
  'nav_settings_branding',
];

/** Each ui pack, with the platform-objects bundle whose Setup labels it writes (`undefined`: the source `en.ts`). */
const UI_PACK_LOCALES: ReadonlyArray<readonly [string, string | undefined]> = [
  ['en', undefined], ['ar', 'ar'], ['de', 'de'], ['es', 'es-ES'], ['fr', 'fr'], ['ja', 'ja-JP'],
  ['ko', 'ko'], ['pt-BR', 'pt-BR'], ['ru', 'ru'], ['zh-Hans', 'zh-CN'], ['zh-Hant', 'zh-Hant'],
];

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
  // Mail errors, log hints and help name the mail settings page, which left
  // the retired settings hub ("Settings → Mail") for the Notifications group.
  ...[
    'packages/plugins/plugin-email/src/email-plugin.ts',
    'packages/plugins/plugin-email/src/email-service.ts',
    'packages/plugins/plugin-email/src/outbox-sweep.ts',
    'packages/plugins/plugin-email/src/transports/index.ts',
    'packages/plugins/plugin-email/src/transports/smtp.ts',
    'packages/plugins/plugin-auth/src/visitor-verification-resend.ts',
    'packages/services/service-settings/src/manifests/mail.manifest.ts',
    'packages/spec/src/contracts/email-service.ts',
    'packages/spec/src/system/email-config.zod.ts',
    'content/docs/deployment/environment-variables.mdx',
    // The caller-mail bound's refusal: message text only, no logic.
    'packages/core/src/security/caller-mail-bounds.ts',
  ].map((file) => ({
    file,
    entries: [
      'nav_settings_mail',
      // The same files name two other pages, held to their live paths too.
      ...(file.endsWith('email-plugin.ts') || file.endsWith('.mdx') ? ['nav_settings_branding'] : []),
      ...(file.endsWith('.mdx') ? ['nav_settings_ai'] : []),
    ],
  })),
  { file: 'packages/spec/src/integration/connector.zod.ts', entries: ['nav_connector_credentials'] },
  { file: 'packages/services/service-automation/src/connector-credentials.ts', entries: ['nav_connector_credentials'] },
  { file: 'packages/services/service-storage/src/multi-replica-local-root.ts', entries: ['nav_settings_storage'] },
  { file: 'packages/plugins/plugin-auth/src/auth-plugin.ts', entries: ['nav_settings_auth'] },
  { file: 'packages/plugins/plugin-auth/src/auth-settings-declared-defaults.ts', entries: ['nav_settings_auth'] },
  // The key-lifetime ceiling is the "API keys" section of the auth settings page, as on sys-api-key.
  { file: 'packages/core/src/security/api-key.ts', entries: ['nav_settings_auth'] },
  {
    file: 'packages/platform-objects/src/identity/sys-organization.object.ts',
    entries: ['nav_settings_localization', 'nav_settings_access_policy', 'nav_settings_branding'],
  },
  // The rate direction: the home currency is the localization page's Default currency.
  { file: 'packages/platform-objects/src/system/sys-exchange-rate.object.ts', entries: ['nav_settings_localization'] },
  // The boot refusal of a non-transport SMS provider names the SMS settings page.
  { file: 'packages/services/service-sms/src/capability-arg.ts', entries: ['nav_settings_sms'] },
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
  // The currency-unset refusal and the recompute remedy name the localization page's Default currency.
  { file: 'packages/objectql/src/home-amount-projection.ts', entries: ['nav_settings_localization'] },
  { file: 'packages/objectql/src/home-amount-recompute.ts', entries: ['nav_settings_localization'] },
  // The same refusal as the settings service words it for a person, in each
  // language of its copy (objectstack#46460): one `settingPath` line per language.
  { file: 'packages/services/service-settings/src/localization-currency-lock.ts', entries: ['nav_settings_localization'], only: "settingPath: 'Setup → Company Settings" },
  ...([
    ['zh-CN', '公司设置'],
    ['zh-Hant', '公司設定'],
    ['ja-JP', '会社設定'],
    ['ko', '회사 설정'],
    ['de', 'Unternehmenseinstellungen'],
    ['fr', 'Paramètres de l’entreprise'],
    ['es-ES', 'Configuración de la empresa'],
    ['pt-BR', 'Configurações da empresa'],
    ['ru', 'Настройки компании'],
    ['ar', 'إعدادات الشركة'],
  ] as const).map(([locale, group]) => ({
    file: 'packages/services/service-settings/src/localization-currency-lock.ts',
    entries: ['nav_settings_localization'],
    locale,
    only: group,
  })),
  { file: 'content/docs/data-modeling/currency.mdx', entries: ['nav_settings_localization'], only: 'ERR_HOME_CURRENCY_UNSET' },
  { file: 'content/docs/deployment/cli.mdx', entries: ['nav_settings_localization'], only: '`home_currency_unset`' },
  { file: 'content/docs/ui/apps.mdx', entries: ['nav_settings_localization'], only: 'Language & Region → Default' },
  { file: 'examples/app-showcase/.env', entries: ['nav_settings_localization'] },
  // A knowledge adapter or the knowledge service without an embedder names
  // where the embedder is configured, as does the embedder service token's doc.
  // The service plugin is read at that remedy only: a comment there splits a
  // path this table does not carry across two lines.
  { file: 'packages/plugins/knowledge-pgvector/src/pgvector-adapter.ts', entries: ['nav_settings_ai'] },
  { file: 'packages/plugins/knowledge-turso/src/turso-adapter.ts', entries: ['nav_settings_ai'] },
  {
    file: 'packages/services/service-knowledge/src/knowledge-service-plugin.ts',
    entries: ['nav_settings_ai'],
    only: 'AI Model Service',
  },
  { file: 'packages/spec/src/contracts/embedder.ts', entries: ['nav_settings_ai'] },
  // The knowledge guide names the embedder's page and the knowledge store's page.
  { file: 'content/docs/ai/knowledge-rag.mdx', entries: ['nav_settings_ai', 'nav_settings_knowledge'] },
  // The knowledge protocol page names where the search words are kept; the
  // service's README names where the sync state is read.
  { file: 'content/docs/protocol/knowledge.mdx', entries: ['nav_search_terms'] },
  { file: 'packages/services/service-knowledge/README.md', entries: ['nav_knowledge_sync_states'] },
  // The search words naming an unregistered source name where they are
  // corrected; the term preview and Add as Stop Word say where they are clicked.
  { file: 'packages/services/service-knowledge/src/knowledge-search-terms.ts', entries: ['nav_search_terms'] },
  { file: 'packages/services/service-knowledge/src/knowledge-term-preview.ts', entries: ['nav_search_terms'] },
  { file: 'packages/services/service-knowledge/src/knowledge-stop-word-add.ts', entries: ['nav_search_terms'] },
  {
    file: 'packages/services/service-knowledge/src/knowledge-service-plugin.ts',
    entries: ['nav_search_terms'],
    only: 'Search Terms → Preview Terms',
  },
  // The Studio access refusal names where a permission set is granted; the
  // forgot-password notice of a deployment without mail names where an
  // administrator sets a new password (#39381). Each pack, in its own words.
  // The first-run checklist's external-assistant row names where the built-in
  // AI is set up, and the cloud welcome page's timezone line where the
  // timezone changes. zh-Hant's pack is generated from zh-Hans, and its
  // converter words two of these groups and entries apart from the platform's
  // hand-written zh-Hant bundle (應用 / 應用程式, 區域 / 地區): those sentences
  // are held by the zh-Hans rows instead. Both write the access group
  // 訪問與共享, so the Studio refusal is held in zh-Hant too.
  ...UI_PACK_LOCALES.flatMap(([pack, locale]) => [
    { file: UI_PACK(pack), entries: ['nav_users'], locale, only: 'noDeliveryDescription:' },
    { file: UI_PACK(pack), entries: ['nav_access_permission_sets'], locale, only: 'accessRequired:' },
    ...(pack === 'zh-Hant' ? [] : [
      { file: UI_PACK(pack), entries: ['nav_settings_ai'], locale, only: pack === 'zh-Hans' ? '豆包' : 'Doubao' },
      { file: UI_PACK(pack), entries: ['nav_settings_localization'], locale, only: 'seeded:' },
    ]),
  ]),
];

/**
 * A locale's labels of one app (Setup unless named), its groups and its
 * entries, keyed by id (`app` for the app itself). Read from that app's block
 * only: the Account and Studio blocks beside Setup's carry groups such as
 * "Developer" and "AI" that are not Setup's.
 */
function liveLabels(locale = 'en', app = 'setup'): Map<string, string> {
  const bundle = read(`${BUNDLE_DIR}/${locale}.ts`);
  const start = bundle.indexOf(`\n    ${app}: {`);
  expect(start, `${locale}.ts must carry a ${app} app block`).toBeGreaterThan(-1);
  const next = bundle.slice(start + 1).search(/\n {4}\w+: \{/);
  const block = next === -1 ? bundle.slice(start) : bundle.slice(start, start + 1 + next);
  const labels = new Map<string, string>([['app', /label: '([^']+)'/.exec(block)![1]]]);
  for (const m of block.matchAll(/\b((?:group|nav)_\w+): \{ label: '([^']+)'/g)) {
    labels.set(m[1], m[2]);
  }
  return labels;
}

/**
 * A locale's former Setup names: the `keywords` its Setup app block keeps for
 * a renamed group or entry (and, for `en`, the source-language keywords of
 * `setup.app.ts`), with {@link FORMER_HUB_NAMES}, less every live label.
 */
function formerNames(locale = 'en'): string[] {
  const bundle = read(`${BUNDLE_DIR}/${locale}.ts`);
  const start = bundle.indexOf('\n    setup: {');
  const next = bundle.slice(start + 1).search(/\n {4}\w+: \{/);
  const block = next === -1 ? bundle.slice(start) : bundle.slice(start, start + 1 + next);
  const sources = locale === 'en' ? [block, read(SETUP_APP), read(PLATFORM_NAV)] : [block];
  const keywords = sources.flatMap((source) =>
    [...source.matchAll(/keywords: \[([^\]]*)\]/g)].flatMap((m) => [...m[1].matchAll(/'([^']+)'/g)].map((k) => k[1])),
  );
  const live = new Set(liveLabels(locale).values());
  return [...new Set([...keywords, ...(FORMER_HUB_NAMES[locale] ?? [])])].filter((name) => !live.has(name));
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
  // A contribution names its group before its items; a plugin that builds its
  // items first (service-settings' Branding) names it on the push that follows.
  const declared =
    [...source.slice(0, at).matchAll(/group: '(\w+)'/g)].at(-1)?.[1] ?? /group: '(group_\w+)'/.exec(source.slice(at))?.[1];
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

/**
 * Every `Setup → …` path in `text` (`app` and `arrow` localized) whose group or
 * entry step is not live. An app name that is the tail of a live group label
 * starts no path: Korean Setup is "설정" and Company Settings "회사 설정", so
 * "회사 설정 → 환율" is a group and its entry.
 */
function staleSetupPaths(
  text: string,
  groupLabels: string[],
  entryLabels: string[],
  app = 'Setup',
  arrow = '→',
): string[] {
  const stale: string[] = [];
  for (const m of text.matchAll(new RegExp(`${escapeRegExp(app)} ${arrow} ([^\\n]*)`, 'g'))) {
    const upToApp = text.slice(0, m.index + app.length);
    if (groupLabels.some((l) => l.length > app.length && l.endsWith(app) && endsWithLabel(upToApp, l))) continue;
    const [group = '', entry] = m[1].split(arrow).map((s) => s.trim());
    const groupOk = groupLabels.some((l) => startsWithLabel(group, l));
    const entryOk = entry === undefined || entryLabels.some((l) => startsWithLabel(entry, l));
    if (!groupOk || !entryOk) stale.push(m[0].trim());
  }
  return stale;
}

/** True when `text` ends with `label` as a whole label: no Latin letter or digit runs into it from the left. */
function endsWithLabel(text: string, label: string): boolean {
  return text.endsWith(label) && !/[A-Za-z0-9]$/.test(text.slice(0, text.length - label.length));
}

/**
 * Every arrow in `text` with a former name on either side of it, whether or
 * not the path starts with the app name (rule 3). A step that is, or ends or
 * starts with, a live label is not a former name: "Company Settings →" ends
 * with the live group, not the retired hub.
 */
function formerNamePaths(text: string, former: string[], live: string[], arrow = '→'): string[] {
  const stale: string[] = [];
  for (const line of text.split('\n')) {
    let at = line.indexOf(arrow);
    while (at !== -1) {
      const before = line.slice(0, at).trimEnd();
      const after = line.slice(at + arrow.length).trimStart();
      const beforeFormer = former.some((f) => endsWithLabel(before, f)) && !live.some((l) => endsWithLabel(before, l));
      const afterFormer = former.some((f) => startsWithLabel(after, f)) && !live.some((l) => startsWithLabel(after, l));
      if (beforeFormer || afterFormer) stale.push(line.trim());
      at = line.indexOf(arrow, at + arrow.length);
    }
  }
  return [...new Set(stale)];
}

/** Every place `text` names `entry` after an arrow without the whole `app → group → entry` before it (rule 4). */
function partialPaths(text: string, app: string, group: string, entry: string, arrow = '→'): string[] {
  const whole = `${app} ${arrow} ${group} ${arrow} `;
  const partial: string[] = [];
  for (const m of text.matchAll(new RegExp(`${escapeRegExp(arrow)}\\s*(?=${escapeRegExp(entry)})`, 'g'))) {
    const after = text.slice(m.index + m[0].length);
    if (!startsWithLabel(after, entry)) continue;
    // The group step of a whole path, where the group's label starts with the
    // entry's ("用户与组织 → 用户", "Пользователи и организация → Пользователи").
    if (after.startsWith(`${group} ${arrow} ${entry}`)) continue;
    if (!text.slice(0, m.index + m[0].length).endsWith(whole)) {
      partial.push(text.slice(Math.max(0, m.index - 40), m.index + m[0].length + entry.length).trim());
    }
  }
  return partial;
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
      expect(
        partialPaths(text, local.get('app')!, local.get(group)!, local.get(entry)!, arrow),
        `${file} names ${local.get(entry)} without the whole path ${expected}`,
      ).toEqual([]);
    }
    expect(
      formerNamePaths(text, formerNames(locale), [...local.values()], arrow),
      `${file} names a former Setup name in a path`,
    ).toEqual([]);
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
    expect(staleSetupPaths('Setup → Integrations & Developer → File Storage (which', groupLabels, entryLabels)).toEqual([]);
  });

  it('fails on a localized path that names the retired localization page or the settings hub', () => {
    const zh = liveLabels('zh-CN');
    const check = (text: string) => staleSetupPaths(text, groupLabelsOf(zh), entryLabelsOf(zh), zh.get('app'));
    expect(check('使用 系统设置 → 本地化 → 默认时区。')).toHaveLength(1);
    expect(check('在“系统设置 → 认证”中开启')).toHaveLength(1);
    expect(check('使用 系统设置 → 公司设置 → 语言与区域 → 默认时区。')).toEqual([]);
    // The app name as the tail of a live group label starts no path; alone it does.
    const ko = liveLabels('ko');
    const koCheck = (text: string) => staleSetupPaths(text, groupLabelsOf(ko), entryLabelsOf(ko), ko.get('app'));
    expect(koCheck('"회사 설정 → 환율"에서')).toEqual([]);
    expect(koCheck('"설정 → 환율"에서')).toHaveLength(1);
    const ar = liveLabels('ar');
    const arCheck = (text: string) => staleSetupPaths(text, groupLabelsOf(ar), entryLabelsOf(ar), ar.get('app'), '←');
    expect(arCheck('في الإعداد ← المصادقة ← مفاتيح API')).toHaveLength(1);
    expect(arCheck('في الإعداد ← تسجيل الدخول والأمان ← طرق تسجيل الدخول ← مفاتيح API')).toEqual([]);
  });

  it('reads a path without the app name: a former name on either side of an arrow fails (rule 3)', () => {
    const live = [...labels.values()];
    const former = formerNames();
    expect(former).toEqual(expect.arrayContaining(['Settings', 'Localization', 'SMS Delivery', 'Diagnostics']));
    for (const control of [
      'You can change it in Settings → Localization.',
      '(Settings → SMS Delivery → Provider)',
      "home currency (Localization → Default currency) = Rate",
      'Settings → Branding',
      '(Settings → Mail → Host, or OS_EMAIL_SMTP_HOST)',
    ]) {
      expect(formerNamePaths(control, former, live), control).toHaveLength(1);
    }
    for (const live of [
      'set in Setup → Company Settings → Branding.',
      '(Setup → Company Settings → Language & Region → Default currency)',
      'a flow runs A → B',
    ]) {
      expect(formerNamePaths(live, former, [...labels.values()]), live).toEqual([]);
    }
    const de = liveLabels('de');
    expect(formerNamePaths('Einstellungen → Lokalisierung', formerNames('de'), [...de.values()])).toHaveLength(1);
    expect(formerNamePaths('Setup → Unternehmenseinstellungen → Sprache und Region', formerNames('de'), [...de.values()])).toEqual([]);
    const zh = liveLabels('zh-CN');
    expect(formerNamePaths('在 设置 → 品牌 中设置', formerNames('zh-CN'), [...zh.values()])).toHaveLength(1);
    expect(formerNamePaths('在 系统设置 → 公司设置 → 品牌外观 中设置', formerNames('zh-CN'), [...zh.values()])).toEqual([]);
  });

  it('holds every occurrence of an entry to the whole path, not only one (rule 4)', () => {
    const whole = 'Setup → Company Settings → Branding';
    expect(partialPaths(`set in ${whole}.`, 'Setup', 'Company Settings', 'Branding')).toEqual([]);
    expect(partialPaths(`set in ${whole}. Or Company Settings → Branding.`, 'Setup', 'Company Settings', 'Branding')).toHaveLength(1);
    expect(partialPaths(`set in ${whole}. Or Setup → Branding.`, 'Setup', 'Company Settings', 'Branding')).toHaveLength(1);
    // A group whose label starts with the entry's is the group step, not a partial path.
    expect(partialPaths('在“系统设置 → 用户与组织 → 用户”中', '系统设置', '用户与组织', '用户')).toEqual([]);
    expect(partialPaths('在“设置 → 用户”中', '系统设置', '用户与组织', '用户')).toHaveLength(1);
    expect(partialPaths('в разделе «Пользователи и организация → Пользователи»', 'Настройка', 'Пользователи и организация', 'Пользователи')).toHaveLength(1);
  });
});

describe('the calendar subscription dialog names the Account page the menu shows (objectstack#43954)', () => {
  it.each(UI_PACK_LOCALES)('%s: the dialog and the menu say the same two names', (pack, locale = 'en') => {
    const menu = liveLabels(locale, 'account');
    const arrow = arrowOf(locale);
    const page = menu.get('nav_account_calendar_feeds');
    expect(page, `${locale} labels nav_account_calendar_feeds`).toBeTruthy();

    // The dialog's one sentence with a path, between the quotes or the words around it.
    const warning = read(CALENDAR_DIALOG_PACK(pack)).split('\n').filter((line) => line.includes(` ${arrow} `));
    expect(warning, `${pack} names one path`).toHaveLength(1);
    expect(warning[0]).toContain(`${menu.get('app')} ${arrow} ${page}`);
  });
});
