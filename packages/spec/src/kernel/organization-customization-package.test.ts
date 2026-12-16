// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0146 D3 as amended 2026-12-09 (merge questions 17, 18, 20) — the
 * organization customization package's fixed constants, and the request and
 * answer of its ensure door, as table tests.
 */

import { describe, expect, it } from 'vitest';
import {
  ORGANIZATION_CUSTOMIZATION_METADATA_TYPES,
  ORGANIZATION_CUSTOMIZATION_NAMESPACE,
  ORGANIZATION_CUSTOMIZATION_PACKAGE_ID,
  ORGANIZATION_CUSTOMIZATION_PACKAGE_NAME,
  isOrganizationCustomizationMetadataType,
  isOrganizationCustomizationPackage,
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
import { deriveNamespaceFromPackageId } from './namespace-prefix';
import { hasPlatformObjectPrefix } from '../system/constants/platform-object-names';
import {
  EnsureOrganizationCustomizationPackageRequestSchema,
  EnsureOrganizationCustomizationPackageResponseSchema,
} from '../api/package-lifecycle.zod';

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
  it('takes positions and permission sets, and no other type', () => {
    expect([...ORGANIZATION_CUSTOMIZATION_METADATA_TYPES]).toEqual(['position', 'permission']);
    expect(Object.isFrozen(ORGANIZATION_CUSTOMIZATION_METADATA_TYPES)).toBe(true);
  });

  it('each type is a registered, runtime-creatable security-catalog type', () => {
    for (const type of ORGANIZATION_CUSTOMIZATION_METADATA_TYPES) {
      const row = DEFAULT_METADATA_TYPE_REGISTRY.find((entry) => entry.type === type);
      expect(row, type).toBeDefined();
      expect(row?.allowRuntimeCreate, type).toBe(true);
      expect(OVERRIDE_TYPE_CLASSIFICATION[type].basis, type).toBe('adr_0146_d6_security_catalog');
    }
  });

  it.each([
    ['position', true],
    ['permission', true],
    ['permissions', false],
    ['capability', false],
    ['sharing_rule', false],
    ['queue', false],
    ['view', false],
    [undefined, false],
    [42, false],
  ])('isOrganizationCustomizationMetadataType(%s) is %s', (type, expected) => {
    expect(isOrganizationCustomizationMetadataType(type)).toBe(expected);
  });
});

describe('organization customization package — the ensure door (merge question 20)', () => {
  const answer = {
    packageId: ORGANIZATION_CUSTOMIZATION_PACKAGE_ID,
    namespace: ORGANIZATION_CUSTOMIZATION_NAMESPACE,
    created: true,
    writable: true,
  };

  it('the request takes no input and refuses any key', () => {
    expect(EnsureOrganizationCustomizationPackageRequestSchema.safeParse({}).success).toBe(true);
    for (const key of ['packageId', 'namespace', 'name', 'basePackageId']) {
      const parsed = EnsureOrganizationCustomizationPackageRequestSchema.safeParse({ [key]: 'x' });
      expect(parsed.success, key).toBe(false);
      expect(parsed.error?.issues[0]?.code, key).toBe('unrecognized_keys');
    }
  });

  it('the answer names the fixed package and requires every member', () => {
    expect(EnsureOrganizationCustomizationPackageResponseSchema.safeParse(answer).success).toBe(true);
    expect(EnsureOrganizationCustomizationPackageResponseSchema.safeParse({ ...answer, created: false, writable: true }).success).toBe(true);
    for (const key of Object.keys(answer)) {
      const { [key as keyof typeof answer]: _dropped, ...rest } = answer;
      expect(EnsureOrganizationCustomizationPackageResponseSchema.safeParse(rest).success, key).toBe(false);
    }
  });

  it('the answer refuses another package id or namespace', () => {
    expect(EnsureOrganizationCustomizationPackageResponseSchema.safeParse({ ...answer, packageId: 'com.acme.crm.custom' }).success).toBe(false);
    expect(EnsureOrganizationCustomizationPackageResponseSchema.safeParse({ ...answer, namespace: 'organization_customi' }).success).toBe(false);
  });
});
