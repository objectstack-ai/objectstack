// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { composeStacks, defineStack, type ObjectStackDefinition } from '@objectstack/spec';
import { PACKAGE_SKILL_TEXT_CAP, packageSkillTextCapMessage, packageSkillTextLength } from '@objectstack/spec/ai';
import { findAppSkillTextCapRefusals } from './app-skill-text-cap.js';

/** A skill whose composed section is `size` characters long. */
function skillOf(name: string, size: number, surface?: 'ask' | 'build' | 'both') {
  const base = { name, label: 'S', tools: [] as string[], ...(surface ? { surface } : {}) };
  const head = packageSkillTextLength({ ...base, surface: 'ask' });
  return { ...base, instructions: 'x'.repeat(size - head - 1) };
}

describe('findAppSkillTextCapRefusals (cloud ADR-0118 D5)', () => {
  it('the fixture measures what it says', () => {
    expect(packageSkillTextLength(skillOf('a', 5000))).toBe(5000);
  });

  it('refuses a one-app stack over the cap, naming the app, its total and the cap', () => {
    const rows = findAppSkillTextCapRefusals({
      manifest: { id: 'com.acme.crm' },
      skills: [skillOf('a', 5000), skillOf('b', 3520, 'both')],
    });
    expect(rows).toEqual([{
      packageId: 'com.acme.crm',
      total: 8520,
      cap: PACKAGE_SKILL_TEXT_CAP,
      message: packageSkillTextCapMessage('com.acme.crm', 8520),
    }]);
  });

  it('accepts exactly the cap, and never counts a build skill', () => {
    expect(findAppSkillTextCapRefusals({ manifest: { id: 'p' }, skills: [skillOf('a', 8000)] })).toEqual([]);
    expect(findAppSkillTextCapRefusals({
      manifest: { id: 'p' },
      skills: [skillOf('a', 5000), skillOf('b', 5000, 'build')],
    })).toEqual([]);
  });

  it('judges each package of an artifact as its own app', () => {
    const rows = findAppSkillTextCapRefusals({
      packages: [
        { manifest: { id: 'com.acme.one', name: 'one', version: '1.0.0', type: 'app', skills: [skillOf('a', 5000)] } },
        { manifest: { id: 'com.acme.two', name: 'two', version: '1.0.0', type: 'app', skills: [skillOf('b', 5000), skillOf('c', 5000)] } },
      ],
    });
    expect(rows.map((r) => [r.packageId, r.total])).toEqual([['com.acme.two', 10000]]);
  });

  it('never judges skills no package or manifest id owns (no app)', () => {
    expect(findAppSkillTextCapRefusals({ skills: [skillOf('a', 9000)] })).toEqual([]);
  });

  it('a skill with active: false counts nothing', () => {
    expect(findAppSkillTextCapRefusals({
      manifest: { id: 'p' },
      skills: [skillOf('a', 5000), { ...skillOf('b', 5000), active: false }],
    })).toEqual([]);
  });
});

/**
 * `composeStacks(…, { manifest: 'preserve' })` keeps every input's skills
 * flattened at the top level beside `packages[]` when a package binds an
 * action onto a SIBLING package's object (the flattened half may not be
 * dropped then). The boot registers under the stack's own id only the
 * top-level items no body declares (`unclaimedTopLevel`), so each app is
 * judged on its own skills, never on the flattened sum.
 */
describe('findAppSkillTextCapRefusals over a preserved composition that keeps the flattened half', () => {
  const crm = { id: 'com.example.crm', name: 'crm', version: '1.0.0', type: 'app' as const, namespace: 'crm' };
  const cpq = {
    id: 'com.example.crm.cpq', name: 'cpq', version: '1.0.0', type: 'module' as const, namespace: 'crm',
    dependencies: { 'com.example.crm': '^1.0.0' },
  };
  const raw = (o: Record<string, unknown>): ObjectStackDefinition => defineStack(o as never, { strict: false });
  const composed = (crmSize: number, cpqSize: number) => composeStacks([
    raw({
      manifest: crm,
      objects: [{ name: 'crm_account', label: 'Account', fields: { a: { type: 'text', label: 'a' } } }],
      skills: [skillOf('crm_skill', crmSize)],
    }),
    raw({
      manifest: cpq,
      actions: [{ name: 'quote_account', label: 'Quote', objectName: 'crm_account', type: 'script', body: { language: 'js', source: 'return 1;' } }],
      skills: [skillOf('cpq_skill', cpqSize)],
    }),
  ], { manifest: 'preserve' }) as unknown as Record<string, unknown>;

  it('premise: the composition carries packages[] AND both apps\' skills flattened at the top level', () => {
    const stack = composed(5000, 5000);
    expect(Array.isArray(stack.packages)).toBe(true);
    expect((stack.skills as Array<{ name: string }>).map((s) => s.name).sort()).toEqual(['cpq_skill', 'crm_skill']);
  });

  it('two apps of 5,000 each are ACCEPTED (not one app of 10,000 under the last package\'s id)', () => {
    expect(findAppSkillTextCapRefusals(composed(5000, 5000))).toEqual([]);
  });

  it('one app over the cap in the same shape is refused under its own id with its own total', () => {
    const rows = findAppSkillTextCapRefusals(composed(9000, 5000));
    expect(rows.map((r) => [r.packageId, r.total])).toEqual([['com.example.crm', 9000]]);
  });
});
