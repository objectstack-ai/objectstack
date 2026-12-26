// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// objectstack#45009: an AI agent is 智能体 (zh-Hant 智慧體) in this plugin's
// Chinese catalogs, never 代理. The same check as platform-objects'
// `agent-term-44768.test.ts`, over this plugin's own catalogs. A new leaf that
// says 代理 fails here: reword it if it names an AI agent, else list its key.

import { describe, expect, it } from 'vitest';
import { SecurityTranslations } from './index.js';

/** The leaves that say 代理 for something other than an AI agent, by key. */
const OTHER_MEANINGS: Record<string, string> = {
  'objects.sys_user_position.fields.delegated_from.help': 'a person who stands in for another (职务代理)',
};

/** Every string leaf of a catalog, by its dot path. */
function leaves(node: unknown, path = ''): Array<[string, string]> {
  if (typeof node === 'string') return [[path, node]];
  if (!node || typeof node !== 'object') return [];
  return Object.entries(node).flatMap(([k, v]) => leaves(v, path ? `${path}.${k}` : k));
}

describe('objectstack#45009: 代理 never names an AI agent in the Chinese catalogs', () => {
  it.each(['zh-CN', 'zh-Hant'])('%s: the leaves that say 代理 are the listed other meanings', (locale) => {
    const saying = leaves(SecurityTranslations[locale]).filter(([, text]) => text.includes('代理'));
    expect(saying.map(([key]) => key).sort()).toEqual(Object.keys(OTHER_MEANINGS).sort());
  });
});
