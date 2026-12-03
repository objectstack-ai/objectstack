// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { SkillSchema } from './skill.zod';
import {
  PACKAGE_SKILL_TEXT_CAP,
  composeSkillSection,
  countsTowardPackageSkillText,
  packageSkillTextCapMessage,
  packageSkillTextLength,
  packageSkillTextTotal,
} from './package-skill-text';

const caseSkill = {
  name: 'case_management',
  label: 'Case Management',
  description: 'Handles support case lifecycle',
  instructions: 'Use these tools to resolve cases.',
  tools: ['create_case', 'resolve_case'],
};

describe('app skill text cap (cloud ADR-0118 D5)', () => {
  it('declares the cap the hosted ask runtime enforces', () => {
    expect(PACKAGE_SKILL_TEXT_CAP).toBe(8_000);
  });

  // The exact string pinned, so a drift against cloud's
  // `SkillRegistry.composeSkillSection` shows up as a diff of this literal.
  it('composes the section cloud composes: heading, description, instructions, Tools line', () => {
    expect(composeSkillSection(caseSkill)).toBe(
      '\n### Case Management (case_management)\n'
      + 'Handles support case lifecycle\n'
      + 'Use these tools to resolve cases.\n'
      + 'Tools: create_case, resolve_case',
    );
    expect(packageSkillTextLength(caseSkill)).toBe(composeSkillSection(caseSkill).length);
  });

  it('leaves an absent or empty line out', () => {
    expect(composeSkillSection({ name: 'bare', label: 'Bare', description: '', tools: [] }))
      .toBe('\n### Bare (bare)');
    expect(composeSkillSection({ name: 'only_rules', label: 'Only', instructions: 'Do X.', tools: [] }))
      .toBe('\n### Only (only_rules)\nDo X.');
  });

  it('counts ask and both, and a skill with no surface (the schema default is ask); never build', () => {
    expect(SkillSchema.parse({ ...caseSkill }).surface).toBe('ask');
    expect(countsTowardPackageSkillText(caseSkill)).toBe(true);
    expect(countsTowardPackageSkillText({ ...caseSkill, surface: 'ask' })).toBe(true);
    expect(countsTowardPackageSkillText({ ...caseSkill, surface: 'both' })).toBe(true);
    expect(countsTowardPackageSkillText({ ...caseSkill, surface: 'build' })).toBe(false);
    expect(packageSkillTextLength({ ...caseSkill, surface: 'build' })).toBe(0);
  });

  it('never counts a skill with active: false (the cloud skill registry drops it before composing)', () => {
    expect(countsTowardPackageSkillText({ ...caseSkill, active: false })).toBe(false);
    expect(countsTowardPackageSkillText({ ...caseSkill, surface: 'both', active: false })).toBe(false);
    expect(countsTowardPackageSkillText({ ...caseSkill, active: true })).toBe(true);
    expect(packageSkillTextLength({ ...caseSkill, active: false })).toBe(0);
    expect(packageSkillTextTotal([caseSkill, { ...caseSkill, active: false }])).toBe(packageSkillTextLength(caseSkill));
  });

  it('sums one app', () => {
    const one = packageSkillTextLength(caseSkill);
    expect(packageSkillTextTotal([caseSkill, { ...caseSkill, surface: 'build' }, caseSkill])).toBe(2 * one);
  });

  it('words the refusal with the app, its total and the cap', () => {
    const message = packageSkillTextCapMessage('com.acme.crm', 8520);
    expect(message.startsWith('App "com.acme.crm" binds 8,520 characters of skill text on the ask surface; the cap is 8,000'))
      .toBe(true);
    expect(message).toContain('(8,520 / 8,000)');
    expect(message).toContain('or set active: false on a skill the app does not need.');
  });
});
