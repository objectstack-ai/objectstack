/**
 * objectstack#45009 — an AI agent is 智能体 (zh-Hant 智慧體) in the console's
 * Chinese strings, never 代理, which stays the word for a proxy, a user agent
 * and a person who stands in for another.
 *
 * A new leaf that says 代理 fails here: reword it if it names an AI agent, else
 * list its key. A `zh-Hant.ts` is generated: edit its `zh-Hans.ts` source.
 */
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const srcRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Every Chinese catalogue on disk: the packs, and each lazy namespace's. */
const CATALOGUES = readdirSync(srcRoot, { recursive: true, encoding: 'utf8' })
  .map((file) => file.split(path.sep).join('/'))
  .filter((file) => /^(locales|namespaces\/[^/]+)\/zh[^/]*\.ts$/.test(file))
  .sort();

/** The leaves that say 代理 for something other than an AI agent, by key. */
const OTHER_MEANINGS: Record<string, string> = {
  'console.settingsView.clientAddressDirect': 'a proxy',
  'console.settingsView.clientAddressViaProxy': 'a proxy',
  'console.system.auditLog.userAgent': 'a browser user agent',
  'approvalsInbox.actOooSubstitute': 'an out-of-office stand-in',
  'setupAccess.positions.form.delegatable': "a person who stands in for a position's holder",
  'setupAccess.members.filter.delegation': "a person who stands in for a position's holder",
  'setupAccess.members.delegation.tag': "a person who stands in for a position's holder",
  'setupAccess.members.footer.delegatable': "a person who stands in for a position's holder",
  'setupAccess.members.footer.notDelegatable': "a person who stands in for a position's holder",
  'setupAccess.members.remove.titleDelegation': "a person who stands in for a position's holder",
  'setupAccess.members.remove.doneDelegation': "a person who stands in for a position's holder",
};

/** Every string leaf of a catalogue, by its dot path. */
function leaves(node: unknown, prefix = ''): Array<[string, string]> {
  if (typeof node === 'string') return [[prefix, node]];
  if (!node || typeof node !== 'object') return [];
  return Object.entries(node).flatMap(([k, v]) => leaves(v, prefix ? `${prefix}.${k}` : k));
}

const saying = new Map<string, string[]>();
for (const file of CATALOGUES) {
  const { default: catalogue } = (await import(/* @vite-ignore */ path.join(srcRoot, file))) as { default: unknown };
  saying.set(file, leaves(catalogue).filter(([, text]) => text.includes('代理')).map(([key]) => key));
}

describe('代理 never names an AI agent in the Chinese catalogues (objectstack#45009)', () => {
  it('reads the packs, the Studio strings and the generated catalogues', () => {
    expect(CATALOGUES).toEqual(
      expect.arrayContaining([
        'locales/zh-Hans.ts',
        'locales/zh-Hant.ts',
        'namespaces/studio/zh.ts',
        'namespaces/setup-access/zh-Hant.ts',
      ]),
    );
  });

  it.each(CATALOGUES)('%s: every leaf that says 代理 is a listed other meaning', (file) => {
    expect(saying.get(file)?.filter((key) => !(key in OTHER_MEANINGS))).toEqual([]);
  });

  it('the list names no key that has stopped saying 代理', () => {
    const said = new Set([...saying.values()].flat());
    expect(Object.keys(OTHER_MEANINGS).filter((key) => !said.has(key))).toEqual([]);
  });
});
