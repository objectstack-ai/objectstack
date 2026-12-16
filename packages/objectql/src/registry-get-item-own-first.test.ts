// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { SchemaRegistry } from './registry.js';

/**
 * [#41194, ruling 7766357944, ADR-0048 §3.3] `getItem(type, name, A)` answers
 * A's own item before another package's stored row of the name. FROM: the
 * stored-row tier (any package's overlay slot) was read before A's composite,
 * so a row hr saved of a name crm also ships answered a read naming crm. The
 * bare slot still answers first, A's own stored rows still answer before A's
 * composite, and with no item of A the fallback reads as it did.
 */
const CRM = 'com.acme.crm';
const HR = 'com.acme.hr';
const X = 'shared_name';

const registryWith = (type: string, steps: ReadonlyArray<'crm' | 'hr-row' | 'crm-row' | 'bare'>, member?: string) => {
  const reg = new SchemaRegistry({ multiTenant: false });
  const extra = member === undefined ? {} : { locale: member };
  for (const step of steps) {
    if (step === 'crm') reg.registerItem(type, { name: X, label: 'CRM-SHIPPED', ...extra } as never, 'name' as never, CRM);
    if (step === 'hr-row') reg.registerItem(type, { name: X, label: 'HR-OWN', _packageId: HR, ...extra } as never, 'name' as never, undefined, { storedRowPackage: HR });
    if (step === 'crm-row') reg.registerItem(type, { name: X, label: 'CRM-CUSTOMIZED', _packageId: CRM, ...extra } as never, 'name' as never, undefined, { storedRowPackage: CRM });
    if (step === 'bare') reg.registerItem(type, { name: X, label: 'ENV', ...extra } as never, 'name' as never);
  }
  return reg;
};
const labelOf = (item: unknown) => (item as { label?: string } | undefined)?.label ?? 'null';

describe('SchemaRegistry#getItem answers the named package\'s own item before another package\'s stored row (#41194)', () => {
  for (const type of ['page', 'email_template']) {
    for (const order of [['crm', 'hr-row'], ['hr-row', 'crm']] as const) {
      it(`${type}, ${order.join(' then ')}: naming crm answers crm's item, naming hr or nothing answers hr's row`, () => {
        const reg = registryWith(type, order);
        expect(labelOf(reg.getItem(type, X, CRM))).toBe('CRM-SHIPPED');
        expect(labelOf(reg.getItem(type, X, HR))).toBe('HR-OWN');
        // No package named: the stored-row tier still reads before the composites, as it did.
        expect(labelOf(reg.getItem(type, X))).toBe('HR-OWN');
      });
    }

    it(`${type}: crm's own stored row (its customization) still answers before crm's composite`, () => {
      const reg = registryWith(type, ['crm', 'hr-row', 'crm-row']);
      expect(labelOf(reg.getItem(type, X, CRM))).toBe('CRM-CUSTOMIZED');
      expect(labelOf(reg.getItem(type, X, HR))).toBe('HR-OWN');
    });

    it(`${type}: the bare slot still answers first, whichever package is named`, () => {
      const reg = registryWith(type, ['crm', 'hr-row', 'bare']);
      expect(labelOf(reg.getItem(type, X, CRM))).toBe('ENV');
      expect(labelOf(reg.getItem(type, X, HR))).toBe('ENV');
    });

    it(`${type}: a package holding no item of the name falls back as before`, () => {
      const reg = registryWith(type, ['crm', 'hr-row']);
      expect(labelOf(reg.getItem(type, X, 'com.acme.other'))).toBe('HR-OWN');
      const crmOnly = registryWith(type, ['crm']);
      expect(labelOf(crmOnly.getItem(type, X, 'com.acme.other'))).toBe('CRM-SHIPPED');
    });
  }

  it('email_template: a named member answers crm\'s member before hr\'s row of it', () => {
    const reg = registryWith('email_template', ['crm', 'hr-row'], 'zh-CN');
    expect(labelOf(reg.getItem('email_template', X, CRM, 'zh-CN'))).toBe('CRM-SHIPPED');
    expect(labelOf(reg.getItem('email_template', X, HR, 'zh-CN'))).toBe('HR-OWN');
  });

  it('page: crm\'s unstamped stored row answers before crm\'s item though another package\'s bound row sorts first', () => {
    const reg = new SchemaRegistry({ multiTenant: false });
    reg.registerItem('page', { name: X, label: 'CRM-SHIPPED' } as never, 'name' as never, CRM);
    reg.registerItem('page', { name: X, label: 'HR-SHIPPED' } as never, 'name' as never, HR);
    reg.registerItem('page', { name: X, label: 'HR-CUSTOMIZED', _packageId: HR } as never, 'name' as never, undefined, { storedRowPackage: HR });
    reg.registerItem('page', { name: X, label: 'CRM-UNSTAMPED' } as never, 'name' as never, undefined, { storedRowPackage: CRM });
    expect(labelOf(reg.getItem('page', X, CRM))).toBe('CRM-UNSTAMPED');
    expect(labelOf(reg.getItem('page', X, HR))).toBe('HR-CUSTOMIZED');
  });
});
