// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #38649 — a `translation` write judges its `apps` keys against the SERVED apps.
 *
 * #38623 put the translation rule on the save door with the families the
 * per-write snapshot could answer; `apps` and their navigation were left
 * unjudged, because the snapshot carried no apps and the rule run on it read
 * every app key as an orphan. So a translation item naming a removed
 * `apps.APP.navigation.ID` key saved and published `valid` while `os validate`
 * refused the same key.
 *
 * Now the host states the apps it serves (navigation contributions folded in)
 * as `servedApps`, the gate carries them into that write's snapshots as
 * `apps`, and the rule judges the family, at `warning`: an advisory, never a
 * 422. Without `servedApps` nothing changes.
 *
 * These pins go through the gate's own entry (`runRuntimeAuthoringRules`), the
 * function the metadata door calls, never a mirror of its snapshot.
 */
import { describe, expect, it } from 'vitest';

import { runRuntimeAuthoringRules } from './runtime-gate.js';
import { TRANSLATION_TARGET_UNKNOWN } from './validate-translation-references.js';

type AnyRec = Record<string, any>;

const CONTEXT = {
  objects: [{ name: 'crm_lead', fields: { name: { type: 'text' } } }],
  permissions: [{ name: 'sales_rep', label: 'Sales Rep' }],
  books: [],
  datasets: [],
};

/**
 * One served app, as `GET /meta/app` answers it: its own navigation (nested
 * children and an area included) and an item another package contributed,
 * already folded in by the host.
 */
const SERVED_APPS = [
  {
    name: 'crm',
    label: 'CRM',
    navigation: [
      { id: 'nav_leads', type: 'object', objectName: 'crm_lead', label: 'Leads' },
      {
        id: 'grp_reports',
        type: 'group',
        label: 'Reports',
        children: [{ id: 'nav_pipeline', type: 'url', url: '/pipeline', label: 'Pipeline' }],
      },
      { id: 'nav_contributed', type: 'url', url: '/x', label: 'Contributed' },
    ],
    areas: [{ id: 'area_sales', label: 'Sales', navigation: [{ id: 'nav_area_item', type: 'url', url: '/a', label: 'A' }] }],
  },
];

const item = (over: AnyRec) => ({ name: 'zh_cn', locale: 'zh-CN', ...over });

const publish = (body: unknown, servedApps?: readonly unknown[]) =>
  runRuntimeAuthoringRules({
    type: 'translation',
    item: body,
    context: CONTEXT,
    ...(servedApps !== undefined ? { servedApps } : {}),
  });

const orphanPaths = (fs: Array<{ rule: string; path: string }>) =>
  fs.filter((f) => f.rule === TRANSLATION_TARGET_UNKNOWN).map((f) => f.path);

describe('a translation write judges its apps keys against the served apps (#38649)', () => {
  it('⭐ LIT — a removed navigation key is one advisory, never a refusal', () => {
    const result = publish(
      item({ apps: { crm: { navigation: { nav_leads: { label: '线索' }, nav_zzz_gone: { label: '旧菜单' } } } } }),
      SERVED_APPS,
    );

    expect(result.errors).toEqual([]);
    expect(orphanPaths(result.advisories)).toEqual(['translations[0].apps.crm.navigation.nav_zzz_gone']);
    expect(result.advisories[0]!.severity).toBe('warning');
  });

  it('⭐ LIT — an app the environment does not serve is one advisory', () => {
    const result = publish(item({ apps: { zzz_gone_app: { label: '旧应用' } } }), SERVED_APPS);

    expect(result.errors).toEqual([]);
    expect(orphanPaths(result.advisories)).toEqual(['translations[0].apps.zzz_gone_app']);
  });

  it('DARK — live keys, nested, area and contributed items included, answer with none', () => {
    const result = publish(
      item({
        apps: {
          crm: {
            label: '客户关系',
            description: '销售',
            navigation: {
              nav_leads: { label: '线索' },
              grp_reports: { label: '报表' },
              nav_pipeline: { label: '管道' },
              nav_contributed: { label: '贡献' },
              area_sales: { label: '销售区' },
              nav_area_item: { label: '甲' },
            },
          },
        },
      }),
      SERVED_APPS,
    );

    expect(result.errors).toEqual([]);
    expect(result.advisories).toEqual([]);
  });

  it('DARK — without served apps stated, the family stays unjudged (the #38623 reading)', () => {
    const result = publish(item({ apps: { zzz_gone_app: { navigation: { nav_x: { label: 'x' } } } } }));

    expect(result.errors).toEqual([]);
    expect(result.advisories).toEqual([]);
  });

  it('the served apps ride a translation write only: another write type is judged exactly as before', () => {
    // An app write whose label reads `role` draws the vocabulary freeze's
    // finding at `apps[0]` — the wire spelling a context row would have
    // name-keyed. Handed `servedApps`, the verdict is byte-identical.
    const appWrite = { type: 'app', item: { name: 'role', label: 'Role', navigation: [] }, context: CONTEXT };
    const objectWrite = {
      type: 'object',
      item: { name: 'crm_lead', fields: { name: { type: 'text' }, role: { type: 'text' } } },
      context: CONTEXT,
    };

    for (const write of [appWrite, objectWrite]) {
      expect(runRuntimeAuthoringRules({ ...write, servedApps: SERVED_APPS })).toEqual(runRuntimeAuthoringRules(write));
    }
  });
});
