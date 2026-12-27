// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0092 D2 Amendment: whose field is it. Driven off the engine's real
 * registry, because the answer IS the registry's contributors: a fake would
 * only prove the fake.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { packageAddedFields } from './package-added-fields.js';

const APP = 'com.acme.people';
const text = (label: string, extra: Record<string, unknown> = {}) => ({ type: 'text', label, ...extra });

let engine: any;

const own = (name: string, fields: Record<string, unknown>) =>
  engine.registry.registerObject({ name, label: name, managedBy: 'better-auth', fields }, 'com.objectstack.platform-objects');
const extend = (name: string, fields: Record<string, unknown>, packageId = APP, extra: Record<string, unknown> = {}) =>
  engine.registry.registerObject({ name, fields, ...extra }, packageId, undefined, 'extend', 200);
const added = (object: string) => [...packageAddedFields(engine, object)].sort();

beforeEach(() => {
  engine = new ObjectQL();
  own('sys_user', { name: text('Name'), email: text('Email', { readonly: true }) });
  own('sys_organization', { name: text('Name', { readonly: true }) });
  own('sys_member', { role: text('Role', { readonly: true }) });
  engine.registry.installPackage({ id: APP, name: 'Acme people', version: '1.0.0', type: 'app' }, 'code');
});

describe('packageAddedFields (ADR-0092 D2 Amendment)', () => {
  it('answers nothing before a package adds a field', () => {
    expect(added('sys_user')).toEqual([]);
    expect(added('sys_organization')).toEqual([]);
  });

  it('answers the fields code packages add to Users and Organizations, from every package', () => {
    extend('sys_user', { acme_badge: text('Badge') });
    extend('sys_user', { beta_level: text('Level') }, 'com.beta.app');
    extend('sys_organization', { acme_code: text('Code') });
    expect(added('sys_user')).toEqual(['acme_badge', 'beta_level']);
    expect(added('sys_organization')).toEqual(['acme_code']);
  });

  it('answers nothing for any other identity table', () => {
    extend('sys_member', { acme_badge: text('Badge') });
    expect(engine.getSchema('sys_member').fields).toHaveProperty('acme_badge');
    expect(added('sys_member')).toEqual([]);
  });

  it('leaves out a field the owner declares, also when an extension declares it again', () => {
    extend('sys_user', { email: text('Contact email', { readonly: false }), acme_badge: text('Badge') });
    // The trap: the MERGED field is the extension's. The column is still the
    // platform's, and so is what protects it (ADR-0146 D10).
    expect(engine.getSchema('sys_user').fields.email).toMatchObject({ label: 'Contact email', readonly: true });
    expect(added('sys_user')).toEqual(['acme_badge']);
  });

  it('leaves out the platform column names, which no owner declares on these tables', () => {
    const platform = [
      'id', 'organization_id', 'tenant_id', 'owner_id', 'owning_company_id', 'user_id', 'queue',
      'created_at', 'created_by', 'updated_at', 'updated_by', 'is_deleted', 'deleted_at',
    ];
    const fields = Object.fromEntries(platform.map((name) => [name, text(name)]));
    extend('sys_user', { ...fields, acme_badge: text('Badge') });
    extend('sys_organization', { ...fields, acme_code: text('Code') });
    expect(added('sys_user')).toEqual(['acme_badge']);
    expect(added('sys_organization')).toEqual(['acme_code']);
  });

  it('answers `owning_business_unit_id` when an app adds one: the platform adds that column to no table', () => {
    extend('sys_user', { owning_business_unit_id: text('Unit') });
    expect(added('sys_user')).toEqual(['owning_business_unit_id']);
  });

  it('answers the fields an administrator adds: the stored extension of the organization customization package', () => {
    const ORG = 'com.objectstack.organization-customization';
    extend('sys_user', { acme_badge: text('Badge') });
    extend('sys_user', { number__c: text('Number'), email: text('Mail'), owner_id: text('Owner'), emailVerified: text('Verified') }, ORG, { _provenance: 'org' });
    extend('sys_organization', { region__c: text('Region') }, ORG, { _provenance: 'org' });
    extend('sys_member', { note__c: text('Note') }, ORG, { _provenance: 'org' });
    // `email` stays the owner's column, `owner_id` the platform's; no save admits a name without `__c`.
    expect(added('sys_user')).toEqual(['acme_badge', 'number__c']);
    expect(added('sys_organization')).toEqual(['region__c']);
    expect(added('sys_member')).toEqual([]);
    engine.registry.unregisterObjectsByPackage(ORG);
    expect(added('sys_user')).toEqual(['acme_badge']);
  });

  it('leaves out a stored extension\'s field in any other package', () => {
    extend('sys_user', { zz_stored: text('Stored') }, 'com.acme.people.custom', { _provenance: 'org' });
    expect(engine.getSchema('sys_user').fields).toHaveProperty('zz_stored');
    expect(added('sys_user')).toEqual([]);
  });

  it('follows disable, enable and uninstall on the next call', () => {
    extend('sys_user', { acme_badge: text('Badge') });
    expect(added('sys_user')).toEqual(['acme_badge']);
    engine.registry.disablePackage(APP);
    expect(added('sys_user')).toEqual([]);
    engine.registry.enablePackage(APP);
    expect(added('sys_user')).toEqual(['acme_badge']);
    engine.registry.unregisterObjectsByPackage(APP);
    expect(added('sys_user')).toEqual([]);
  });

  it('answers nothing on an engine without a registry', () => {
    expect([...packageAddedFields({}, 'sys_user')]).toEqual([]);
    expect([...packageAddedFields(undefined, 'sys_user')]).toEqual([]);
  });
});
