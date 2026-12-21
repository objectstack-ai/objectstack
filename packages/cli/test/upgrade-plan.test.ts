// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0151 D3; ruling 7880044818, option B] The upgrade plan printer's AI
 * ceiling class (`renderAgentCeilingClamps`, `src/utils/upgrade-plan.ts`):
 * each incoming set above the AI ceiling that AI service accounts hold prints
 * its set, package, items, accounts and remedy as advice; a reading the
 * runtime could not take prints that it could not; a runtime without the
 * reading prints nothing.
 */

import { describe, expect, it } from 'vitest';
import { renderAgentCeilingClamps, renderUpgradePlan } from '../src/utils/upgrade-plan.js';

const CLAMP = {
  set: 'acme_ai_reader',
  packageId: 'com.acme.crm',
  items: ['objects.acme_case.viewAllRecords', 'systemPermissions'],
  accounts: [
    { id: 'usr_bot', displayName: 'Field Assistant', direct: true, positions: [] },
    { id: 'usr_bot2', direct: false, positions: ['acme_ai_desk'] },
  ],
  remedy: { readScope: 'org' },
};

describe('the upgrade plan prints the incoming sets above the AI ceiling that AI accounts hold', () => {
  it('names the set, the package, the items, each account and how it holds the set, and the remedy, as advice', () => {
    const lines = renderUpgradePlan({ plan: {}, environment: { agentCeilingClamps: [CLAMP] } });
    const heading = lines.findIndex((l) => l.includes('Permission sets above the AI ceiling that AI service accounts hold'));
    expect(heading).toBeGreaterThan(-1);
    expect(lines[heading]).toContain('the upgrade installs either way');
    const line = lines[heading + 1];
    expect(line).toContain("Permission set 'acme_ai_reader' of package com.acme.crm");
    expect(line).toContain('objects.acme_case.viewAllRecords, systemPermissions');
    expect(line).toContain('Field Assistant (usr_bot), directly');
    expect(line).toContain("usr_bot2, through position 'acme_ai_desk'");
    expect(line).toContain("readScope to 'org'");
  });

  it('a reading that failed (null) prints that it could not be read, never nothing', () => {
    expect(renderAgentCeilingClamps(null)).toEqual([
      '  AI service accounts (advisory): the AI service accounts holding the incoming permission sets could not be read.',
    ]);
    expect(renderUpgradePlan({ plan: {}, environment: { agentCeilingClamps: null } }))
      .toContain('  AI service accounts (advisory): the AI service accounts holding the incoming permission sets could not be read.');
  });

  it('no finding, or a runtime without the reading, prints nothing', () => {
    expect(renderAgentCeilingClamps([])).toEqual([]);
    expect(renderAgentCeilingClamps(undefined)).toEqual([]);
    expect(renderUpgradePlan({ plan: {}, environment: {} })).toEqual(['  No change to objects, fields or seed datasets.']);
  });
});
