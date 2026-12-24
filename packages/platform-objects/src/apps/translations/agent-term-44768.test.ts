// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// objectstack#44768: the Chinese catalogs named an AI agent 代理 in its own
// form while every other screen said 智能体, so one thing read as two. The word
// for the definition a builder edits is 智能体 (zh-Hant 智慧體); 「AI 员工」 names
// the roster an administrator manages (ADR-0164). 代理 stays the word for the
// other things it names: a user agent, a proxy, a person who stands in.
//
// A NEW leaf that says 代理 fails here. If it names an AI agent, write 智能体 /
// 智慧體; if it names one of the other things, add its key below.

import { describe, expect, it } from 'vitest';
import type { TranslationData } from '@objectstack/spec/system';
import { zhCN } from './zh-CN.js';
import { zhHant } from './zh-Hant.js';
import { zhCNMetadataForms } from './zh-CN.metadata-forms.generated.js';
import { zhHantMetadataForms } from './zh-Hant.metadata-forms.generated.js';
import { zhCNObjects } from './zh-CN.objects.generated.js';
import { zhHantObjects } from './zh-Hant.objects.generated.js';

/** The leaves that say 代理 for something other than an AI agent, by key. */
const OTHER_MEANINGS: ReadonlyArray<readonly [key: string, meaning: string]> = [
  ['objects.sys_user.fields.last_login_ip.help', 'a proxy (the forwarded-for header of a trusted one)'],
  ['objects.sys_session.fields.user_agent.label', 'a browser user agent'],
  ['objects.sys_session.fields.device.help', 'a browser user agent'],
];

/**
 * zh-Hant leaves of the objects catalog that say 智慧代理 for an AI agent:
 * objectstack#44831 holds that catalog and rewords them. Its change deletes
 * these rows; nothing here fails when it lands first.
 */
const PENDING: readonly string[] = [
  'objects.sys_user._actions.register_service_account.description',
  'objects.sys_user._actions.register_service_account.params.name.helpText',
];

/** Every string leaf of a catalog, by its dot path. */
function leaves(node: unknown, path = ''): Array<[string, string]> {
  if (typeof node === 'string') return [[path, node]];
  if (!node || typeof node !== 'object') return [];
  return Object.entries(node).flatMap(([k, v]) => leaves(v, path ? `${path}.${k}` : k));
}

const CATALOGS: Record<string, TranslationData> = {
  'zh-CN': { ...zhCN, metadataForms: zhCNMetadataForms, objects: zhCNObjects },
  'zh-Hant': { ...zhHant, metadataForms: zhHantMetadataForms, objects: zhHantObjects },
};

describe('objectstack#44768: 代理 never names an AI agent in the Chinese catalogs', () => {
  for (const [locale, catalog] of Object.entries(CATALOGS)) {
    it(`${locale}: every leaf that says 代理 is on the list of its other meanings`, () => {
      const saying = leaves(catalog).filter(([, text]) => text.includes('代理')).map(([key]) => key);
      const known = new Set([...OTHER_MEANINGS.map(([key]) => key), ...PENDING]);
      expect(saying.filter((key) => !known.has(key))).toEqual([]);
    });
  }

  it('the list of other meanings names no key that has stopped saying 代理', () => {
    const zh = new Map(leaves(CATALOGS['zh-CN']));
    for (const [key] of OTHER_MEANINGS) expect([key, zh.get(key)?.includes('代理')]).toEqual([key, true]);
  });

  it('the agent form and the Studio menu entry name it 智能体 / 智慧體', () => {
    expect(zhCNMetadataForms.agent?.label).toBe('AI 智能体');
    expect(zhHantMetadataForms.agent?.label).toBe('AI 智慧體');
    const menu = new Map(leaves(zhHant)).get('apps.studio.navigation.nav_agents.label');
    expect(menu).toBe('AI 智慧體');
  });
});
