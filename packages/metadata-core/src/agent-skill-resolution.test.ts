// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The customer agent skill rule (ADR-0150 D3 over an agent's package, ruling A
 * on an inactive own skill) as a pure function of served rows and a package
 * registry. The publish door (`@objectstack/lint`) and Studio's picker read it
 * through these same two entries; their own tests pin that they agree with it.
 */

import { describe, expect, it } from 'vitest';
import {
  agentSkillCallerScope,
  agentSkillHoldersFromRows,
  agentSkillUnresolvedSentence,
  resolveAgentSkillName,
  resolveAgentSkillNames,
} from './agent-skill-resolution.js';
import type { PackageClosureRegistry } from './package-closure.js';

/** A registry of installed packages, each `{ id, dependencies?, namespace?, type? }`. */
function registry(...manifests: Array<{ id: string; dependencies?: Record<string, string>; namespace?: string; type?: string }>): PackageClosureRegistry {
  const rows = manifests.map((m) => ({ manifest: { type: 'app', ...m } }));
  return {
    getPackage: (id: string) => rows.find((r) => r.manifest.id === id),
    getAllPackages: () => rows,
  } as PackageClosureRegistry;
}

const APP = 'com.acme.crm';
const DEP = 'com.acme.base';
const OTHER = 'com.acme.other';
const DEP2 = 'com.acme.second';
const REG = registry(
  { id: APP, dependencies: { [DEP]: '^1', [DEP2]: '^1' } },
  { id: DEP, type: 'module' },
  { id: DEP2, type: 'module' },
  { id: OTHER },
  { id: `${APP}.custom` },
);

const skill = (name: string, extra: Record<string, unknown> = {}) => ({ name, label: name, instructions: 'x', tools: [], ...extra });
const judge = (name: string, rows: unknown[], caller: string | null = APP, reg = REG) =>
  resolveAgentSkillName(name, agentSkillHoldersFromRows(rows)(name), agentSkillCallerScope(caller, reg));

describe('resolveAgentSkillName — the four agreement cases of the card', () => {
  it('admits a skill a declared dependency holds (step 3, closure)', () => {
    const r = judge('triage', [skill('triage', { _packageId: DEP })]);
    expect(r).toMatchObject({ status: 'resolved', via: 'closure', packageId: DEP });
  });

  it('refuses a skill only an undeclared package holds (outside-closure)', () => {
    const r = judge('triage', [skill('triage', { _packageId: OTHER })]);
    expect(r).toMatchObject({ status: 'unresolved', reason: 'outside-closure', candidates: [OTHER] });
  });

  it('refuses a skill two packages in reach hold (ambiguous-in-closure)', () => {
    const r = judge('triage', [skill('triage', { _packageId: DEP }), skill('triage', { _packageId: DEP2 })]);
    expect(r).toMatchObject({ status: 'unresolved', reason: 'ambiguous-in-closure', candidates: [DEP, DEP2] });
  });

  it('refuses a platform skill beside a reachable package holder', () => {
    const r = judge('triage', [skill('triage', { _provenance: 'platform' }), skill('triage', { _packageId: DEP })]);
    expect(r).toMatchObject({ status: 'unresolved', reason: 'ambiguous-in-closure', candidates: [DEP, 'platform'] });
  });
});

describe('resolveAgentSkillName — the other steps', () => {
  it("resolves the agent's own skill over a dependency's and the platform's", () => {
    const r = judge('triage', [
      skill('triage', { _provenance: 'platform' }),
      skill('triage', { _packageId: DEP }),
      skill('triage', { _packageId: APP }),
    ]);
    expect(r).toMatchObject({ status: 'resolved', via: 'own', packageId: APP });
  });

  it('resolves a platform skill no package in reach holds', () => {
    expect(judge('summarise', [skill('summarise', { _provenance: 'platform' })])).toMatchObject({ status: 'resolved', via: 'platform' });
  });

  it("resolves the customization pair's skill both ways", () => {
    const pairRow = skill('triage', { _packageId: `${APP}.custom` });
    expect(judge('triage', [pairRow])).toMatchObject({ status: 'resolved', via: 'pair', packageId: `${APP}.custom` });
    const baseRow = skill('triage', { _packageId: APP });
    expect(judge('triage', [baseRow], `${APP}.custom`)).toMatchObject({ status: 'resolved', via: 'pair', packageId: APP });
  });

  it('answers not-found for a name nothing holds', () => {
    expect(judge('nothing', [skill('triage', { _packageId: APP })])).toMatchObject({ status: 'unresolved', reason: 'not-found' });
  });

  it('refuses a build-surface skill (wrong-surface)', () => {
    expect(judge('triage', [skill('triage', { _packageId: APP, surface: 'build' })]))
      .toMatchObject({ status: 'unresolved', reason: 'wrong-surface', candidates: [APP] });
    expect(judge('triage', [skill('triage', { _packageId: APP, surface: 'both' })])).toMatchObject({ status: 'resolved' });
  });

  it('resolves environment-wide for an agent bound to no package', () => {
    expect(judge('triage', [skill('triage', { _packageId: OTHER })], null)).toMatchObject({ status: 'resolved', packageId: OTHER });
    expect(judge('triage', [skill('triage')], null)).toMatchObject({ status: 'resolved', via: 'environment' });
    expect(judge('triage', [skill('triage', { _packageId: 'sys_metadata' })], null)).toMatchObject({ status: 'resolved', via: 'environment' });
  });

  it('answers unreadable when the packages cannot be read for step 3', () => {
    const broken = { getPackage: () => { throw new Error('down'); }, getAllPackages: () => [] } as unknown as PackageClosureRegistry;
    expect(judge('triage', [skill('triage', { _packageId: DEP })], APP, broken)).toMatchObject({ status: 'unresolved', reason: 'unreadable' });
  });

  it('answers unreadable, not outside-closure, over a registry that cannot produce a package (S4 of the contract review)', () => {
    const listsOnly = { getAllPackages: () => [] } as unknown as PackageClosureRegistry;
    expect(judge('triage', [skill('triage', { _packageId: DEP })], APP, listsOnly)).toMatchObject({ status: 'unresolved', reason: 'unreadable' });
    // The own package needs no closure, so it still resolves.
    expect(judge('triage', [skill('triage', { _packageId: APP })], APP, listsOnly)).toMatchObject({ status: 'resolved', via: 'own' });
  });

  it('reads the runtime compatibility id as no package, as step 3 does (N2 of the contract review)', () => {
    expect(judge('triage', [skill('triage', { _packageId: OTHER })], '__runtime__')).toMatchObject({ status: 'resolved', packageId: OTHER });
    expect(judge('triage', [skill('triage', { _packageId: '__runtime__' })], null)).toMatchObject({ status: 'resolved', via: 'environment' });
  });
});

describe('resolveAgentSkillName — an inactive own skill still holds the name (ruling A)', () => {
  it("refuses the agent's own switched-off skill; the dependency's and the platform's do not take its place", () => {
    const rows = [
      skill('triage', { _packageId: APP, active: false }),
      skill('triage', { _packageId: DEP }),
      skill('triage', { _provenance: 'platform' }),
    ];
    const r = judge('triage', rows);
    expect(r).toMatchObject({ status: 'unresolved', reason: 'inactive', candidates: [APP] });
  });

  it("refuses the pair's one switched-off skill the same way", () => {
    const rows = [skill('triage', { _packageId: `${APP}.custom`, active: false }), skill('triage', { _provenance: 'platform' })];
    expect(judge('triage', rows)).toMatchObject({ status: 'unresolved', reason: 'inactive' });
  });

  it('for an agent bound to no package, the environment is its home: its switched-off skill holds the name (S1 of the contract review)', () => {
    const rows = [skill('triage', { active: false }), skill('triage', { _packageId: OTHER }), skill('triage', { _provenance: 'platform' })];
    const r = judge('triage', rows, null);
    expect(r).toMatchObject({ status: 'unresolved', reason: 'inactive', candidates: ['environment'] });
    if (r.status !== 'unresolved') throw new Error('expected unresolved');
    expect(agentSkillUnresolvedSentence(r)).toContain('switched off in this environment');
    // CONTROL: an agent in a package does not hold the environment's switched-off skill.
    expect(judge('triage', [skill('triage', { active: false }), skill('triage', { _packageId: DEP })])).toMatchObject({ status: 'resolved', packageId: DEP });
    // CONTROL: the environment's active row beside its off one still resolves.
    expect(judge('triage', [skill('triage', { active: false }), skill('triage')], null)).toMatchObject({ status: 'resolved', via: 'environment' });
  });

  it("a dependency's or the platform's switched-off skill holds nothing", () => {
    expect(judge('triage', [skill('triage', { _packageId: DEP, active: false })])).toMatchObject({ status: 'unresolved', reason: 'not-found' });
    expect(judge('triage', [skill('triage', { _packageId: DEP, active: false }), skill('triage', { _packageId: DEP2 })]))
      .toMatchObject({ status: 'resolved', packageId: DEP2 });
    expect(judge('triage', [skill('triage', { _provenance: 'platform', active: false })])).toMatchObject({ status: 'unresolved', reason: 'not-found' });
  });

  it('says so in the sentence an author reads', () => {
    const r = judge('triage', [skill('triage', { _packageId: APP, active: false })]);
    if (r.status !== 'unresolved') throw new Error('expected unresolved');
    expect(agentSkillUnresolvedSentence(r)).toContain('switched off');
  });
});

describe('resolveAgentSkillNames', () => {
  it('resolves each name once, in order', () => {
    const rows = [skill('a', { _packageId: APP }), skill('b', { _packageId: OTHER })];
    const out = resolveAgentSkillNames(['a', 'b', 'a'], agentSkillHoldersFromRows(rows), agentSkillCallerScope(APP, REG));
    expect(out.map((r) => [r.name, r.status])).toEqual([['a', 'resolved'], ['b', 'unresolved']]);
  });
});

describe('agentSkillHoldersFromRows — the holders the run reads (L2 of objectstack#41779)', () => {
  it("prefers a package's active row over its switched-off one, in either order (N1)", () => {
    for (const rows of [
      [skill('triage', { _packageId: APP, active: false }), skill('triage', { _packageId: APP })],
      [skill('triage', { _packageId: APP }), skill('triage', { _packageId: APP, active: false })],
    ]) {
      expect(judge('triage', rows)).toMatchObject({ status: 'resolved', via: 'own' });
    }
  });

  it('drops a row the skill schema does not parse, as the run does (N1)', () => {
    const broken = { name: 'triage', label: 'triage', _packageId: DEP }; // no `tools`
    expect(judge('triage', [broken])).toMatchObject({ status: 'unresolved', reason: 'not-found' });
    expect(judge('triage', [skill('triage', { _packageId: APP, active: false, unknown_key: 1 }), skill('triage', { _packageId: DEP })]))
      .toMatchObject({ status: 'resolved', packageId: DEP });
  });

  it('reads a served REST row, which carries `_diagnostics` and other read decorations, as its skill', () => {
    const served = skill('triage', { _packageId: APP, active: false, _diagnostics: { valid: true }, _draft: false });
    expect(judge('triage', [served])).toMatchObject({ status: 'unresolved', reason: 'inactive' });
    expect(judge('triage', [skill('triage', { _packageId: DEP, _diagnostics: { valid: true } })])).toMatchObject({ status: 'resolved', packageId: DEP });
  });

  it("reads a stored row's `package_id` column as its package, not as a key the schema refuses", () => {
    expect(judge('triage', [skill('triage', { package_id: DEP })])).toMatchObject({ status: 'resolved', packageId: DEP });
  });

  // The served list folds a package-less platform row into the slot of a
  // package that ships the name: the row keeps the platform's stamp under the
  // package's id. The run reads the package's slot from the list and the
  // platform's skill from its catalog, so the row holds the name for both (M1).
  it('a platform row folded into a declared dependency\'s slot is two holders in reach: refused (M1)', () => {
    const folded = skill('triage', { _packageId: DEP, _provenance: 'platform' });
    expect(judge('triage', [folded])).toMatchObject({ status: 'unresolved', reason: 'ambiguous-in-closure' });
  });

  it("a platform row folded into an undeclared package's slot resolves to the platform's skill (M1)", () => {
    const folded = skill('triage', { _packageId: OTHER, _provenance: 'platform' });
    expect(judge('triage', [folded])).toMatchObject({ status: 'resolved', via: 'platform' });
  });
});

describe('the pair group of an agent in a module package (ADR-0146 D3, M2 of the L2)', () => {
  // A module that depends on its App: its pair is the App's pair, `<App>.custom`.
  const APPX = 'com.acme.ops';
  const MOD = 'com.acme.opstasks';
  const reg = registry(
    { id: APPX, type: 'app' },
    { id: MOD, type: 'module', dependencies: { [APPX]: '^1' } },
    { id: `${APPX}.custom` },
  );
  const of = (rows: unknown[]) => resolveAgentSkillName('triage', agentSkillHoldersFromRows(rows)('triage'), agentSkillCallerScope(MOD, reg));

  it("the App's pair holds the name for the module's agent", () => {
    expect(of([skill('triage', { _packageId: `${APPX}.custom` })])).toMatchObject({ status: 'resolved', via: 'pair', packageId: `${APPX}.custom` });
  });

  it("the App's pair switched off still holds it (ruling A); the platform's does not take its place", () => {
    expect(of([skill('triage', { _packageId: `${APPX}.custom`, active: false }), skill('triage', { _provenance: 'platform' })]))
      .toMatchObject({ status: 'unresolved', reason: 'inactive', candidates: [`${APPX}.custom`] });
  });

  it('a legacy `<module>.custom` holder with no package record is outside the group and the closure', () => {
    expect(of([skill('triage', { _packageId: `${MOD}.custom` })])).toMatchObject({ status: 'unresolved', reason: 'outside-closure' });
  });
});
