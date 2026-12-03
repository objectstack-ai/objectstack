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
//      the English labels of `translations/en.ts`.
//   2. Every `Setup → …` path in a location starts with a live group label, and
//      its second step starts with a live entry label. A retired group name
//      ("Diagnostics", "Configuration", …), the retired settings hub
//      ("Settings") or a removed entry name ("Localization", "SMS Delivery",
//      …) fails here.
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
const EN_BUNDLE = 'packages/platform-objects/src/apps/translations/en.ts';
const PLATFORM_NAV = 'packages/platform-objects/src/apps/setup-nav.contributions.ts';
const CONNECTOR_NAV = 'packages/services/service-automation/src/connector-credentials-ui.ts';

/** Where each entry named below is contributed from. */
const CONTRIBUTOR: Record<string, string> = {
  nav_settings_storage: PLATFORM_NAV,
  nav_settings_sms: PLATFORM_NAV,
  nav_settings_localization: PLATFORM_NAV,
  nav_settings_auth: PLATFORM_NAV,
  nav_connector_credentials: CONNECTOR_NAV,
};

/** Every location that names a Setup path, and the entries it must name. */
const LOCATIONS: ReadonlyArray<{ file: string; entries: string[] }> = [
  { file: 'packages/spec/src/stack.zod.ts', entries: ['nav_settings_storage', 'nav_settings_sms'] },
  { file: 'packages/spec/src/data/authoring-key-lint.ts', entries: ['nav_settings_storage'] },
  { file: 'packages/formula/src/template-engine.ts', entries: ['nav_settings_localization'] },
  { file: 'packages/objectql/src/validation/rule-message-render.ts', entries: ['nav_settings_localization'] },
  // The API-key lifetime policy is the "API keys" section of the auth settings
  // page, not the API Keys object list: the path ends "→ Sign-in Methods → API keys".
  { file: 'packages/platform-objects/src/identity/sys-api-key.object.ts', entries: ['nav_settings_auth'] },
  { file: 'packages/platform-objects/src/identity/sys-user.object.ts', entries: ['nav_settings_auth'] },
  { file: 'packages/platform-objects/src/apps/translations/en.objects.generated.ts', entries: ['nav_settings_auth'] },
  { file: 'packages/plugins/plugin-auth/src/auth-manager-email-sms-delivery.ts', entries: ['nav_settings_sms'] },
  { file: 'packages/plugins/organizations/src/membership-policy-gate.ts', entries: ['nav_settings_auth'] },
  { file: 'packages/lint/src/lint-connector-credential-literals.ts', entries: ['nav_connector_credentials'] },
  { file: 'packages/cli/src/commands/serve.ts', entries: ['nav_settings_storage'] },
  { file: 'packages/drivers/driver-odata/README.md', entries: ['nav_connector_credentials'] },
  { file: 'content/docs/deployment/validating-metadata.mdx', entries: ['nav_settings_storage'] },
];

/** English labels of the Setup groups and entries, keyed by id. */
function liveLabels(): Map<string, string> {
  const labels = new Map<string, string>();
  for (const m of read(EN_BUNDLE).matchAll(/\b((?:group|nav)_\w+): \{ label: '([^']+)'/g)) {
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

/** True when `segment` begins with `label` as a whole label. */
function startsWithLabel(segment: string, label: string): boolean {
  return segment.startsWith(label) && /^(?:\s*$|\s*[^\sA-Za-z0-9&-])/.test(segment.slice(label.length));
}

/** Every `Setup → …` path in `text` whose group or entry step is not live. */
function staleSetupPaths(text: string, groupLabels: string[], entryLabels: string[]): string[] {
  const stale: string[] = [];
  for (const m of text.matchAll(/Setup → ([^\n]*)/g)) {
    const [group = '', entry] = m[1].split('→').map((s) => s.trim());
    const groupOk = groupLabels.some((l) => startsWithLabel(group, l));
    const entryOk = entry === undefined || entryLabels.some((l) => startsWithLabel(entry, l));
    if (!groupOk || !entryOk) stale.push(m[0].trim());
  }
  return stale;
}

describe('runtime text names the Setup path Setup shows', () => {
  const labels = liveLabels();
  const groupLabels = [...labels].filter(([id]) => id.startsWith('group_')).map(([, l]) => l);
  const entryLabels = [...labels].filter(([id]) => id.startsWith('nav_')).map(([, l]) => l);

  it.each(LOCATIONS)('$file names the live group and entry', ({ file, entries }) => {
    const text = read(file);
    for (const entry of entries) {
      const group = groupOf(entry);
      const expected = `Setup → ${labels.get(group)} → ${labels.get(entry)}`;
      expect(text, `${file} must name ${expected}`).toContain(expected);
    }
    expect(staleSetupPaths(text, groupLabels, entryLabels), `${file} names a Setup path Setup does not show`).toEqual([]);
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
    ];
    for (const control of controls) {
      expect(staleSetupPaths(control, groupLabels, entryLabels), control).toHaveLength(1);
    }
    expect(staleSetupPaths('Setup → Audit & Data → File Storage (which', groupLabels, entryLabels)).toEqual([]);
  });
});
