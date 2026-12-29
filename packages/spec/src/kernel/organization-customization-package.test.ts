// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0146 D3 as amended 2026-12-09 (merge questions 17 and 18) — the
 * organization customization package's fixed constants, as table tests. The
 * request and answer of its ensure door are pinned in
 * `../api/package-lifecycle.test.ts` beside the pairs' door.
 */

import { describe, expect, it } from 'vitest';
import {
  ORGANIZATION_CUSTOMIZATION_METADATA_TYPES,
  ORGANIZATION_CUSTOMIZATION_NAMESPACE,
  ORGANIZATION_CUSTOMIZATION_PACKAGE_ID,
  ORGANIZATION_CUSTOMIZATION_PACKAGE_NAME,
  isCustomerLayerPackage,
  isOrganizationCustomizationMetadataType,
  isOrganizationCustomizationNamedFirst,
  isOrganizationCustomizationPackage,
  strayOrganizationTranslationKeys,
} from './organization-customization-package';
import * as kernel from './index';
import {
  CUSTOMIZATION_NAMESPACE_SUFFIX,
  OVERRIDE_TYPE_CLASSIFICATION,
  customizationBasePackageId,
  isCustomizationPackage,
} from './customization-package';
import { MANIFEST_ID_PATTERN, NAMESPACE_PATTERN, validateNamespaceNotAddressLiteral } from './address-grammar';
import { ManifestSchema } from './manifest.zod';
import { DEFAULT_METADATA_TYPE_REGISTRY } from './metadata-plugin.zod';
import { entry as kernelObjectEntry } from '../migrations/entries/semantic/19.object-extension-kernel-object-refused';
import { EXTENSIBLE_IDENTITY_OBJECTS } from '../system/constants/system-names';
import { deriveNamespaceFromPackageId } from './namespace-prefix';
import { hasPlatformObjectPrefix } from '../system/constants/platform-object-names';

describe('organization customization package — identity (merge question 17)', () => {
  it('the id is the ruling verbatim and a valid manifest id', () => {
    expect(ORGANIZATION_CUSTOMIZATION_PACKAGE_ID).toBe('com.objectstack.organization-customization');
    expect(MANIFEST_ID_PATTERN.test(ORGANIZATION_CUSTOMIZATION_PACKAGE_ID)).toBe(true);
    expect(ManifestSchema.shape.id.safeParse(ORGANIZATION_CUSTOMIZATION_PACKAGE_ID).success).toBe(true);
  });

  it('the namespace is a valid, declared namespace — never the one derived from the id', () => {
    expect(ORGANIZATION_CUSTOMIZATION_NAMESPACE).toBe('org_customization');
    expect(NAMESPACE_PATTERN.test(ORGANIZATION_CUSTOMIZATION_NAMESPACE)).toBe(true);
    expect(ManifestSchema.shape.namespace.safeParse(ORGANIZATION_CUSTOMIZATION_NAMESPACE).success).toBe(true);
    expect(validateNamespaceNotAddressLiteral(ORGANIZATION_CUSTOMIZATION_NAMESPACE)).toBeNull();
    expect(deriveNamespaceFromPackageId(ORGANIZATION_CUSTOMIZATION_PACKAGE_ID)).not.toBe(ORGANIZATION_CUSTOMIZATION_NAMESPACE);
    expect(hasPlatformObjectPrefix(`${ORGANIZATION_CUSTOMIZATION_NAMESPACE}_x`)).toBe(false);
    expect(['base', 'system', 'sys']).not.toContain(ORGANIZATION_CUSTOMIZATION_NAMESPACE);
  });

  it('is not a `.custom` pair: it has no base, and its namespace has no pair ending', () => {
    expect(isCustomizationPackage(ORGANIZATION_CUSTOMIZATION_PACKAGE_ID)).toBe(false);
    expect(customizationBasePackageId(ORGANIZATION_CUSTOMIZATION_PACKAGE_ID)).toBeNull();
    expect(ORGANIZATION_CUSTOMIZATION_NAMESPACE.endsWith(CUSTOMIZATION_NAMESPACE_SUFFIX)).toBe(false);
  });

  it('carries an English name, and the kernel entry exports every constant', () => {
    expect(ORGANIZATION_CUSTOMIZATION_PACKAGE_NAME).toBe('Organization customization');
    expect(kernel.ORGANIZATION_CUSTOMIZATION_PACKAGE_ID).toBe(ORGANIZATION_CUSTOMIZATION_PACKAGE_ID);
    expect(kernel.ORGANIZATION_CUSTOMIZATION_NAMESPACE).toBe(ORGANIZATION_CUSTOMIZATION_NAMESPACE);
    expect(kernel.isOrganizationCustomizationPackage).toBe(isOrganizationCustomizationPackage);
  });

  it.each([
    [ORGANIZATION_CUSTOMIZATION_PACKAGE_ID, true],
    [`${ORGANIZATION_CUSTOMIZATION_PACKAGE_ID}.custom`, false],
    ['com.objectstack.kernel.custom', false],
    ['com.acme.organization-customization', false],
    [undefined, false],
    [42, false],
  ])('isOrganizationCustomizationPackage(%s) is %s', (id, expected) => {
    expect(isOrganizationCustomizationPackage(id)).toBe(expected);
  });
});

describe('organization customization package — the types it takes (merge question 18)', () => {
  it('takes positions, permission sets, views, object extensions and translations, and no other type', () => {
    expect([...ORGANIZATION_CUSTOMIZATION_METADATA_TYPES]).toEqual(['position', 'permission', 'view', 'object_extension', 'translation']);
    expect(Object.isFrozen(ORGANIZATION_CUSTOMIZATION_METADATA_TYPES)).toBe(true);
  });

  it('each type is registered and runtime-creatable; a position and a permission set are security-catalog types, a view and a translation are ordinary ones, an extension extends', () => {
    const basis = { position: 'adr_0146_d6_security_catalog', permission: 'adr_0146_d6_security_catalog', view: 'adr_0146_d2_listed', object_extension: 'adr_0146_d10_extended', translation: 'adr_0146_d2_listed' };
    for (const type of ORGANIZATION_CUSTOMIZATION_METADATA_TYPES) {
      const row = DEFAULT_METADATA_TYPE_REGISTRY.find((entry) => entry.type === type);
      expect(row, type).toBeDefined();
      expect(row?.allowRuntimeCreate, type).toBe(true);
      expect(OVERRIDE_TYPE_CLASSIFICATION[type].basis, type).toBe(basis[type]);
    }
  });

  it.each([
    ['position', true],
    ['permission', true],
    ['permissions', false],
    ['capability', false],
    ['sharing_rule', false],
    ['queue', false],
    ['view', true],
    ['views', false],
    ['object_extension', true],
    ['translation', true],
    ['translations', false],
    ['picklist_extension', false],
    ['report', false],
    ['dataset', false],
    ['mapping', false],
    ['form', false],
    ['page', false],
    ['flow', false],
    [undefined, false],
    [42, false],
  ])('isOrganizationCustomizationMetadataType(%s) is %s', (type, expected) => {
    expect(isOrganizationCustomizationMetadataType(type)).toBe(expected);
  });

  it.each([
    ['position', true],
    ['permission', true],
    ['view', false],
    ['object_extension', false],
    ['translation', false],
    ['dashboard', false],
    [undefined, false],
    [42, false],
  ])('[merge question 25] isOrganizationCustomizationNamedFirst(%s) is %s', (type, expected) => {
    expect(isOrganizationCustomizationNamedFirst(type)).toBe(expected);
  });

  it.each([
    ['both objects, with the item\'s own keys and what the platform stamps', {
      name: 'x', label: 'X', locale: 'zh-CN', overrides: {}, _packageId: 'p', _lock: 'none',
      objects: { sys_user: { label: '用户', fields: { name: { label: '姓名' } }, _views: {} }, sys_organization: { label: '组织' } },
    }, []],
    ['no objects at all', { locale: 'zh-CN' }, []],
    ['another object', { locale: 'zh-CN', objects: { sys_user: {}, crm_lead: {}, sys_team: {} } }, ['objects.crm_lead', 'objects.sys_team']],
    ['every other group', { apps: { crm: {} }, objects: { sys_user: {} }, messages: { a: 'b' }, pages: {} }, ['apps', 'messages', 'pages']],
    ['a key no translation declares', { object: { sys_user: {} } }, ['object']],
    ['a body that is no object', 'zh-CN', []],
    ['no body', undefined, []],
    ['`objects` of another shape, left to the schema', { objects: ['sys_user'] }, []],
  ])('[ADR-0146 D3, 2026-12-29] strayOrganizationTranslationKeys: %s', (_what, body, expected) => {
    expect(strayOrganizationTranslationKeys(body)).toEqual(expected);
  });

  it.each([
    [ORGANIZATION_CUSTOMIZATION_PACKAGE_ID, true],
    ['com.example.crm.custom', true],
    ['com.example.crm', false],
    [undefined, false],
  ])('isCustomerLayerPackage(%s) is %s: a pair or this package', (id, expected) => {
    expect(isCustomerLayerPackage(id)).toBe(expected);
  });

  it('[#44453] the upgrade entry, which spells the names out, names this package and every object it extends', () => {
    const names = EXTENSIBLE_IDENTITY_OBJECTS.map((name) => `\`${name}\``).join(' and ');
    expect(kernelObjectEntry.replacement).toContain(`For ${names}, save the extension into the organization customization package`);
    expect(kernelObjectEntry.replacement).toContain(ORGANIZATION_CUSTOMIZATION_PACKAGE_ID);
  });
});
