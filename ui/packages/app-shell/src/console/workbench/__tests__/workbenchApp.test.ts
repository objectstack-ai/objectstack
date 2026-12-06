// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { workbenchRailApps } from '../workbenchApp';
import { WORKBENCH_APP_PACKAGE_ID } from '../../workbenchApp';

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
