// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** objectstack#47493 — the Setup page of each type Setup administers, and who is led there. */

import { describe, expect, it } from 'vitest';
import { isSetupCounterpartType, readSetupArrival, setupArrival, setupCounterpartObject, setupCounterpartPath } from './setupCounterpart';
import { readStudioReturn } from './studioAddress';

const ADMIN = ['setup.access', 'manage_platform_settings', 'studio.access'];
const FROM = '/studio/com.example.crm/metadata/flow?q=a%20b';

describe('setupCounterpartPath', () => {
  it.each([
    ['form', '/apps/setup/component/forms/public-forms'],
    ['flow', '/apps/setup/sys_approval_request/view/all_requests'],
    ['assignment_rule', '/apps/setup/sys_assignment_rule'],
  ] as const)('%s opens %s and carries the Studio address to come back to', (type, page) => {
    const [path, search] = setupCounterpartPath(type, ADMIN, FROM)!.split('?');
    expect(path).toBe(page);
    expect(readStudioReturn(`?${search}`)).toBe(FROM);
  });

  it.each([[['setup.access']], [['manage_platform_settings']], [[]], [undefined]])('answers no page for a reader who holds %j', (held) => {
    expect(setupCounterpartPath('form', held, FROM)).toBeNull();
  });
});

describe('the types with a counterpart', () => {
  it('are the three, and no other', () => {
    expect(['form', 'flow', 'assignment_rule'].every(isSetupCounterpartType)).toBe(true);
    expect(['object', 'queue', 'toString', '', null, undefined].some(isSetupCounterpartType)).toBe(false);
  });

  it('name the object a page lists, so that a deployment without it offers no link', () => {
    expect(setupCounterpartObject('flow')).toBe('sys_approval_request');
    expect(setupCounterpartObject('form')).toBeUndefined();
  });
});

describe('the way back to Setup', () => {
  it.each(['/apps/setup/sys_assignment_rule', '/apps/com.objectstack.setup/component/forms/public-forms?x=1'])('is the page the link left: %s', (page) => {
    expect(readSetupArrival(setupArrival(page))).toBe(page);
  });

  it.each([[null], [undefined], [{}], [{ setupReturn: 3 }], [setupArrival('/apps/crm/lead')], [setupArrival('/apps/setup-x')], [setupArrival('//evil.example/apps/setup')], [setupArrival('/studio')]])(
    'is none for %j',
    (state) => expect(readSetupArrival(state)).toBeNull(),
  );
});
