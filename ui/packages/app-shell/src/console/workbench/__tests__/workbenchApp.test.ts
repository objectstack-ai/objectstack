// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { workbenchRailApps, workbenchServesApprovals } from '../workbenchApp';
import { WORKBENCH_APP_PACKAGE_ID, appSwitcherOrder } from '../../workbenchApp';

const WORKBENCH = { name: 'workbench', _packageId: WORKBENCH_APP_PACKAGE_ID };
const SETUP = { name: 'setup', _packageId: 'com.objectstack.setup' };
const CRM = { name: 'crm', _packageId: 'com.acme.crm' };
const HR = { name: 'hr', _packageId: 'com.acme.hr' };

describe('workbenchApp', () => {
  it('leaves the workbench out by its package id, not its name', () => {
    const namedWorkbench = { name: 'workbench', _packageId: 'com.acme.workbench' };
    expect(workbenchRailApps([WORKBENCH, namedWorkbench, CRM])).toEqual([namedWorkbench, CRM]);
  });

  it('lists the other apps in the switcher order, less the workbench, with Setup last', () => {
    expect(workbenchRailApps([SETUP, WORKBENCH, CRM, HR]).map((a) => a.name)).toEqual(['crm', 'hr', 'setup']);
  });

  it('lists nothing when the workbench is the only app', () => {
    expect(workbenchRailApps([WORKBENCH])).toEqual([]);
  });
});

describe('appSwitcherOrder: the switchers\' one order (objectstack#39886)', () => {
  const WB = { name: 'workbench', _packageId: WORKBENCH_APP_PACKAGE_ID };
  const SETUP = { name: 'setup', _packageId: 'com.objectstack.setup' };
  const CRM = { name: 'crm', _packageId: 'com.acme.crm' };
  const HR = { name: 'hr', _packageId: 'com.acme.hr' };

  it('puts the workbench first and Setup last; the rest keep their order', () => {
    expect(appSwitcherOrder([SETUP, HR, WB, CRM]).map((a) => a.name)).toEqual(['workbench', 'hr', 'crm', 'setup']);
  });

  it('CONTROL — a list with neither comes back in its own order', () => {
    expect(appSwitcherOrder([HR, CRM]).map((a) => a.name)).toEqual(['hr', 'crm']);
  });
});

describe('workbenchServesApprovals (objectstack#40264)', () => {
  const approvalsEntry = { id: 'nav_workbench_approvals', componentRef: 'approvals:inbox', requiresService: 'approvals' };
  const homeEntry = { id: 'nav_workbench_home', componentRef: 'workbench:home' };

  it('is true when the served workbench menu still carries the entry gated on approvals', () => {
    expect(workbenchServesApprovals([CRM, { ...WORKBENCH, navigation: [homeEntry, approvalsEntry] }])).toBe(true);
  });

  it('finds the entry inside an area or a group too', () => {
    const app = { ...WORKBENCH, areas: [{ id: 'a', navigation: [{ id: 'g', children: [approvalsEntry] }] }] };
    expect(workbenchServesApprovals([app])).toBe(true);
  });

  it('is false when the server dropped it (no approvals service)', () => {
    expect(workbenchServesApprovals([{ ...WORKBENCH, navigation: [homeEntry] }])).toBe(false);
  });

  it('reads only the workbench, by package id', () => {
    const other = { name: 'workbench', _packageId: 'com.acme.workbench', navigation: [approvalsEntry] };
    expect(workbenchServesApprovals([other, { ...WORKBENCH, navigation: [homeEntry] }])).toBe(false);
  });

  it('reads unknown as served: no workbench app, or one without a menu', () => {
    expect(workbenchServesApprovals(undefined)).toBe(true);
    expect(workbenchServesApprovals([CRM])).toBe(true);
    expect(workbenchServesApprovals([WORKBENCH])).toBe(true);
  });
});
