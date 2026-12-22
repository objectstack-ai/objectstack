// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * cloud#5879 — the agent form's `skills` row (`widget: 'ref-multi:skill'`)
 * offers only the skills that resolve for the agent's package, by the rule the
 * publish door and the hosted run share (`resolveAgentSkillName`, ADR-0150 D3;
 * ruling A: an own skill switched off still holds its name).
 *
 * ## What this file pins
 *
 *  - the catalog is the shared rule's answer, not a second copy of it: every
 *    listed name is offered exactly when the rule resolves it, and refused with
 *    the rule's reason otherwise (the agreement test);
 *  - the four cases of the card: a dependency's skill is offered, an
 *    undeclared package's is not, a name two dependencies hold is not, and a
 *    built-in skill beside a reachable package holder is not offered as the
 *    built-in one;
 *  - an offer says where the skill comes from;
 *  - a stored name that does not resolve stays listed, flagged with the reason
 *    the door refuses it, ⛔ never silently dropped;
 *  - with no catalog the row still takes typed names (the door judges them).
 */

import '@testing-library/jest-dom/vitest';
// The source under test reaches these through dynamic imports: their first
// load is paid here, at collection, never inside a case's clock.
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as rule from '@objectstack/metadata-core';
import { SchemaForm } from './SchemaForm';
import { WIDGET_LABELLING, type WidgetContext } from './widgets';
import { loaded } from './loadState';
import { t, tFormat } from './i18n';
import { agentSkillCatalogOf, loadAgentSkillCatalog } from './agentSkillCatalog';
import type { ListedPackageManifest } from '../studio-design/packages-io';
import { agentForm } from '@objectstack/spec/ai';
import { MetadataClient } from '@object-ui/data-objectstack';
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';

// The zh catalogue loads lazily: the first zh lookup would answer English.
await loadStudioCatalogue('zh');

afterEach(cleanup);

const APP = 'com.acme.crm';
const DEP = 'com.acme.base';
const DEP2 = 'com.acme.second';
const OTHER = 'com.acme.other';

function listed(id: string, name: string, dependencies?: Record<string, string>): [string, ListedPackageManifest] {
  return [id, { id, name, writable: false, manifest: { id, type: 'app', version: '1.0.0', ...(dependencies ? { dependencies } : {}) } }];
}

const MANIFESTS: ReadonlyMap<string, ListedPackageManifest> = new Map([
  listed(APP, 'Acme CRM', { [DEP]: '^1', [DEP2]: '^1' }),
  listed(DEP, 'Acme Base'),
  listed(DEP2, 'Acme Second'),
  listed(OTHER, 'Acme Other'),
]);

// Every row the REST list serves carries `_diagnostics`; the picker must read it as a skill all the same.
const skill = (name: string, extra: Record<string, unknown> = {}) => ({ name, label: name.replace(/_/g, ' '), instructions: 'x', tools: [], _diagnostics: { valid: true }, ...extra });

/** One row per case, as `GET /meta/skill` serves them. */
const ROWS = [
  skill('own_triage', { _packageId: APP }),
  skill('own_off', { _packageId: APP, active: false }),
  skill('dep_summary', { _packageId: DEP }),
  skill('undeclared', { _packageId: OTHER }),
  skill('dup', { _packageId: DEP }),
  skill('dup', { _packageId: DEP2 }),
  skill('beside', { _packageId: DEP }),
  skill('beside', { _provenance: 'platform' }),
  skill('builtin_only', { _provenance: 'platform' }),
  skill('build_only', { _provenance: 'platform', surface: 'build' }),
];

const CATALOG = agentSkillCatalogOf(rule, ROWS, MANIFESTS, APP);
const CTX: WidgetContext = { conditionScope: 'none', agentSkills: loaded(CATALOG) };

describe('the skill catalog is the shared rule\'s answer (cloud#5879)', () => {
  it('offers exactly the names the rule resolves, and refuses every other with the rule\'s reason', () => {
    const scope = rule.agentSkillCallerScope(APP, { getPackage: (id) => MANIFESTS.get(id), getAllPackages: () => [...MANIFESTS.values()] });
    const holdersOf = rule.agentSkillHoldersFromRows(ROWS);
    const names = [...new Set(ROWS.map((r) => r.name))];
    for (const name of names) {
      const r = rule.resolveAgentSkillName(name, holdersOf(name), scope);
      if (r.status === 'resolved') {
        expect(CATALOG.options.map((o) => o.name), name).toContain(name);
        expect(CATALOG.refused.has(name), name).toBe(false);
      } else {
        expect(CATALOG.options.map((o) => o.name), name).not.toContain(name);
        expect(CATALOG.refused.get(name), name).toBe(r.reason);
      }
    }
  });

  it('the four cases of the card, ruling A and the surface check', () => {
    expect(CATALOG.options.map((o) => o.name)).toEqual(['builtin_only', 'dep_summary', 'own_triage']);
    expect(Object.fromEntries(CATALOG.refused)).toEqual({
      beside: 'ambiguous-in-closure',
      build_only: 'wrong-surface',
      dup: 'ambiguous-in-closure',
      own_off: 'inactive',
      undeclared: 'outside-closure',
    });
  });

  it('says where each offer comes from', () => {
    expect(Object.fromEntries(CATALOG.sources)).toEqual({
      builtin_only: { kind: 'platform' },
      dep_summary: { kind: 'package', packageId: DEP, packageName: 'Acme Base' },
      own_triage: { kind: 'own' },
    });
  });

  it('an agent bound to no package is judged environment-wide: one active holder anywhere', () => {
    const c = agentSkillCatalogOf(rule, ROWS, MANIFESTS, undefined);
    expect(c.options.map((o) => o.name)).toEqual(['builtin_only', 'dep_summary', 'own_triage', 'undeclared']);
    expect(c.refused.get('own_off')).toBe('not-found');
    expect(c.refused.get('dup')).toBe('ambiguous-in-closure');
  });

  it('a built-in skill the served list folds into a package\'s slot still counts as built-in (M1 of the L2)', () => {
    // The served list keeps the platform's stamp on the package's slot it folds into.
    const rows = [
      skill('folded_dep', { _packageId: DEP, _provenance: 'platform' }),
      skill('folded_other', { _packageId: OTHER, _provenance: 'platform' }),
    ];
    const c = agentSkillCatalogOf(rule, rows, MANIFESTS, APP);
    expect(c.refused.get('folded_dep')).toBe('ambiguous-in-closure');
    expect(c.options.map((o) => o.name)).toEqual(['folded_other']);
    expect(c.sources.get('folded_other')).toEqual({ kind: 'platform' });
  });

  it('the loader reads the two lists and hands them to the rule', async () => {
    const c = await loadAgentSkillCatalog(async (packageId) => (packageId ? [] : ROWS), APP, {
      fetchManifests: async () => MANIFESTS,
      loadRule: async () => rule,
    });
    expect(c.options).toEqual(CATALOG.options);
  });
});

const LABEL = 'Skills';
const ADD = t('engine.form.addSkillPlain', 'en-US');

function renderRow(ctx: WidgetContext | undefined, skills: string[] = []) {
  const onChange = vi.fn<(next: Record<string, unknown>) => void>();
  render(
    <SchemaForm
      schema={{ type: 'object', properties: { skills: { type: 'array', items: { type: 'string' } } } } as never}
      form={{ type: 'simple', sections: [{ label: 'Capabilities', fields: [{ field: 'skills', label: LABEL, widget: 'ref-multi:skill' }] }] } as never}
      value={{ skills }}
      widgetContext={ctx}
      onChange={onChange}
    />,
  );
  return onChange;
}

describe('`ref-multi:skill` — the agent form offers only the skills its runs can use (cloud#5879)', () => {
  it('the agent form declares the picker on its skills row, labelled as a group', () => {
    const row = agentForm.sections?.flatMap((s) => s.fields ?? []).find((f) => typeof f === 'object' && f.field === 'skills');
    expect(row).toMatchObject({ widget: 'ref-multi:skill' });
    expect(WIDGET_LABELLING['ref-multi:skill']).toBe('group');
  });

  it('offers the resolving skills, each with where it comes from, and a pick appends the name', async () => {
    const onChange = renderRow(CTX);
    await userEvent.click(screen.getByRole('combobox', { name: ADD }));
    const options = (await screen.findAllByRole('option')).map((o) => o.textContent);
    expect(options).toEqual([
      `builtin onlybuiltin_only${t('engine.form.skillBuiltIn', 'en-US')}`,
      `dep summarydep_summary${tFormat('engine.form.skillFromPackage', 'en-US', { package: 'Acme Base' })}`,
      `own triageown_triage${t('engine.form.skillFromOwnPackage', 'en-US')}`,
    ]);
    await userEvent.click(screen.getByRole('option', { name: /dep_summary/ }));
    expect(onChange).toHaveBeenLastCalledWith({ skills: ['dep_summary'] });
  });

  it('a stored name the rule refuses stays listed, flagged with the door\'s reason', () => {
    renderRow(CTX, ['own_triage', 'own_off', 'undeclared', 'dup', 'gone']);
    const items = within(screen.getByRole('group', { name: LABEL })).getAllByRole('listitem');
    const flagOf = (i: number) => items[i].querySelector('[data-testid="ref-multi-skill-flag"]')?.textContent ?? null;
    expect(flagOf(0)).toBeNull();
    expect(flagOf(1)).toBe(t('engine.form.skillRefused.inactive', 'en-US'));
    expect(flagOf(2)).toBe(t('engine.form.skillRefused.outside-closure', 'en-US'));
    expect(flagOf(3)).toBe(t('engine.form.skillRefused.ambiguous-in-closure', 'en-US'));
    expect(flagOf(4)).toBe(t('engine.form.notFound', 'en-US'));
  });

  it('a flagged pick shows its label and, under the list, the reason in plain words with what to do', () => {
    renderRow(CTX, ['own_triage', 'own_off', 'undeclared', 'gone']);
    const items = within(screen.getByRole('group', { name: LABEL })).getAllByRole('listitem');
    expect(items[1]!.textContent).toContain('own off');
    const hints = within(screen.getByTestId('ref-multi-skill-hints')).getAllByRole('listitem').map((li) => li.textContent);
    expect(hints).toEqual([
      tFormat('engine.form.skillFlagged', 'en-US', { skill: 'own off', hint: t('engine.form.skillRefusedHint.inactive', 'en-US') }),
      tFormat('engine.form.skillFlagged', 'en-US', { skill: 'undeclared', hint: t('engine.form.skillRefusedHint.outside-closure', 'en-US') }),
      tFormat('engine.form.skillFlagged', 'en-US', { skill: 'gone', hint: t('engine.form.skillRefusedHint.not-found', 'en-US') }),
    ]);
  });

  it('no hint list when every pick resolves', () => {
    renderRow(CTX, ['own_triage', 'dep_summary']);
    expect(screen.queryByTestId('ref-multi-skill-hints')).toBeNull();
  });

  it('every refusal reason the rule can answer has its own flag, in both catalogues', () => {
    const reasons = ['not-found', 'inactive', 'outside-closure', 'ambiguous-in-closure', 'wrong-surface', 'unreadable'];
    for (const reason of reasons) {
      for (const key of [`engine.form.skillRefused.${reason}`, `engine.form.skillRefusedHint.${reason}`]) {
        expect(t(key, 'en-US'), key).not.toBe(key);
        expect(t(key, 'zh-CN'), key).not.toBe(t(key, 'en-US'));
      }
    }
  });

  it('with no catalog the row still takes typed names', async () => {
    const onChange = renderRow({ conditionScope: 'none' });
    const box = screen.getByRole('textbox', { name: ADD });
    await userEvent.type(box, 'triage{Enter}');
    expect(onChange).toHaveBeenLastCalledWith({ skills: ['triage'] });
  });
});

describe('the two-holders hint is true for an agent in no app as well (objectstack#42116)', () => {
  const NO_APP = agentSkillCatalogOf(rule, ROWS, MANIFESTS, undefined);

  it('measured: an agent in no app can be refused as two holders, never as outside its app', () => {
    expect(NO_APP.refused.get('dup')).toBe('ambiguous-in-closure');
    expect([...NO_APP.refused.values()]).not.toContain('outside-closure');
  });

  it('its hint names the reach of both kinds of agent, not "this app" alone, in en and zh', () => {
    renderRow({ conditionScope: 'none', agentSkills: loaded(NO_APP) }, ['dup']);
    const hint = t('engine.form.skillRefusedHint.ambiguous-in-closure', 'en-US');
    expect(within(screen.getByTestId('ref-multi-skill-hints')).getByRole('listitem').textContent).toBe(
      tFormat('engine.form.skillFlagged', 'en-US', { skill: 'dup', hint }),
    );
    expect(hint).not.toMatch(/this app's reach/);
    expect(hint).toMatch(/for an agent in no app, this environment/);
    const zh = t('engine.form.skillRefusedHint.ambiguous-in-closure', 'zh-CN');
    expect(zh).not.toContain('本应用能用的范围');
    expect(zh).toContain('不属于任何应用的智能体，则是本环境');
  });
});

/**
 * objectstack#41812: a package's own stored skill row hides the built-in skill
 * of its name from the served list, and the publish door counts both. The
 * loader reads the built-in skills beside the list, both through the page's
 * client, so the picker's state and hint are the door's verdict in both
 * directions. The real client is used, so the address is the one it sends.
 */
describe('a built-in skill hidden behind a package\'s own skill of its name (objectstack#41812)', () => {
  const NAME = 'case_digest';
  /** The served list: the package's row alone, the built-in one folded away. */
  const servedWith = (holder: string) => [skill('own_triage', { _packageId: APP }), skill(NAME, { label: 'Their digest', _packageId: holder })];
  const BUILT_IN = skill(NAME, { label: 'Case digest', _provenance: 'platform' });
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** Load the catalog the page loads, over a server that answers the built-in list with `answer`. */
  async function loadWith(holder: string, answer: () => Response) {
    const asked: string[] = [];
    const client = new MetadataClient({
      baseUrl: '',
      fetch: async (input: RequestInfo | URL) => {
        const url = String(input instanceof Request ? input.url : input);
        asked.push(url);
        return url.includes('?') ? answer() : json(200, { type: 'skill', items: servedWith(holder) });
      },
    });
    const catalog = await loadAgentSkillCatalog((packageId) => client.list('skill', packageId ? { packageId } : {}), APP, {
      fetchManifests: async () => MANIFESTS,
      loadRule: async () => rule,
    });
    return { catalog, asked };
  }
  const builtIn = () => json(200, { type: 'skill', items: [BUILT_IN] });

  it('a dependency holds it too: refused as two holders, not offered as the dependency\'s, with the two-holders hint', async () => {
    const { catalog, asked } = await loadWith(DEP, builtIn);
    expect(asked).toEqual(['/api/v1/meta/skill', '/api/v1/meta/skill?package=_platform']);
    expect(catalog.refused.get(NAME)).toBe('ambiguous-in-closure');
    expect(catalog.options.map((o) => o.name)).toEqual(['own_triage']);

    renderRow({ conditionScope: 'none', agentSkills: loaded(catalog) }, [NAME]);
    expect(screen.getByTestId('ref-multi-skill-flag').textContent).toBe(t('engine.form.skillRefused.ambiguous-in-closure', 'en-US'));
    const hint = t('engine.form.skillRefusedHint.ambiguous-in-closure', 'en-US');
    expect(within(screen.getByTestId('ref-multi-skill-hints')).getByRole('listitem').textContent).toBe(
      tFormat('engine.form.skillFlagged', 'en-US', { skill: 'Their digest', hint }),
    );
    // The reach the hint names holds the second skill: the built-in ones, in both catalogues.
    expect(hint).toMatch(/built-in skills/);
    expect(t('engine.form.skillRefusedHint.ambiguous-in-closure', 'zh-CN')).toContain('内置技能');
  });

  it('only a package the app does not depend on holds it: the built-in skill is offered, picked, and never flagged', async () => {
    const { catalog } = await loadWith(OTHER, builtIn);
    expect(catalog.refused.has(NAME)).toBe(false);
    expect(catalog.sources.get(NAME)).toEqual({ kind: 'platform' });

    const ctx: WidgetContext = { conditionScope: 'none', agentSkills: loaded(catalog) };
    const onChange = renderRow(ctx);
    await userEvent.click(screen.getByRole('combobox', { name: ADD }));
    await userEvent.click(await screen.findByRole('option', { name: /Case digest.*case_digest.*Built-in skill/ }));
    expect(onChange).toHaveBeenLastCalledWith({ skills: [NAME] });
    cleanup();
    renderRow(ctx, [NAME]);
    expect(screen.queryByTestId('ref-multi-skill-flag')).toBeNull();
    expect(screen.queryByTestId('ref-multi-skill-hints')).toBeNull();
  });

  it('a server without the read answers an empty list: the served list alone is judged, as before', async () => {
    const { catalog } = await loadWith(OTHER, () => json(200, { type: 'skill', items: [] }));
    expect(catalog.refused.get(NAME)).toBe('outside-closure');
    expect(catalog.options.map((o) => o.name)).toEqual(['own_triage']);
  });

  it('a server that refuses the read does not take the picker down', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { catalog } = await loadWith(OTHER, () => json(503, { error: { code: 'SERVICE_UNAVAILABLE', message: 'down' } }));
    expect(catalog.options.map((o) => o.name)).toEqual(['own_triage']);
    expect(warn).toHaveBeenCalled();
  });
});
