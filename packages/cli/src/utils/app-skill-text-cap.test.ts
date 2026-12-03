// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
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
      code: 'INVALID_METADATA',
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
        { manifest: { id: 'com.acme.one', skills: [skillOf('a', 5000)] } },
        { manifest: { id: 'com.acme.two', skills: [skillOf('b', 5000), skillOf('c', 5000)] } },
      ],
    });
    expect(rows.map((r) => [r.packageId, r.total])).toEqual([['com.acme.two', 10000]]);
  });
});
