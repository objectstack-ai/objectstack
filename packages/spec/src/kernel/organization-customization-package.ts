// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { MetadataType } from './metadata-plugin.zod';

/**
 * # The organization customization package (ADR-0146 D3, as amended 2026-12-09)
 *
 * The deployment has ONE fixed package that holds the positions and the
 * permission sets an administrator creates in Setup, shown as 「组织定制」.
 * The maintainer's rulings fix that it exists, that it is a dedicated package
 * taking those two types and no other (ruling record 7541385016, choices A and
 * B), and its id (ruling record 7549422592); its namespace and its English
 * name are the ADR's own choices (merge question 17). This module is the ONE
 * spelling of those constants, for the doors the ADR asks of the package:
 * its ensure door creates the package from them (merge question 20), its
 * lifecycle doors refuse disabling, uninstalling, duplicating it or editing
 * its manifest (merge question 21), and its type gate — at the save door, the
 * publish promotion, move-in, the local install of its export, an item
 * rollback and a commit revert — asks
 * {@link isOrganizationCustomizationMetadataType} (merge question 18). The
 * doors hold the package that carries this id AND declares
 * {@link ORGANIZATION_CUSTOMIZATION_NAMESPACE} (`@objectstack/metadata-core`'s
 * `isOrganizationCustomizationManifest`): {@link isOrganizationCustomizationPackage}
 * tests the id alone, a string, never which installed package is the one.
 * ⛔ None of them is to re-spell any of it, and ⛔ no client is to infer a
 * lifecycle verdict from the id: the package row serves the verdicts
 * (`writable`, `disableable`, `uninstallable`).
 *
 * - **Not a pair.** The id does not end in `.custom` and the namespace does not
 *   end in `_custom`, so the pair rules of `./customization-package` never read
 *   it as one, and it has no base.
 * - **One per deployment**, never one per organization (merge question 23).
 * - **The namespace is declared, never derived.** Derived from the id, it would
 *   be cut to twenty characters (`deriveNamespaceFromPackageId`); the package's
 *   manifest declares {@link ORGANIZATION_CUSTOMIZATION_NAMESPACE}, and the ADR
 *   admits an install of this id only with it (merge question 20).
 * - **Labels.** {@link ORGANIZATION_CUSTOMIZATION_PACKAGE_NAME} is the
 *   manifest's English `name`; 「组织定制」 and every other language are to come
 *   from the platform's translations of the package (`packages.<id>.name`),
 *   never from this module.
 *
 * Pure tests over strings, no I/O, no registry read: whether the package is
 * INSTALLED is the door's question, never this module's.
 */

/** The organization customization package's id — the maintainer's ruling, verbatim (merge question 17). */
export const ORGANIZATION_CUSTOMIZATION_PACKAGE_ID = 'com.objectstack.organization-customization';

/**
 * The package's namespace, declared by its manifest and never derived from its
 * id (merge question 17). Not a pair namespace (no `_custom` ending) and not a
 * platform-reserved one.
 */
export const ORGANIZATION_CUSTOMIZATION_NAMESPACE = 'org_customization';

/** The manifest's English `name` (merge question 17); other languages come from the platform's translations. */
export const ORGANIZATION_CUSTOMIZATION_PACKAGE_NAME = 'Organization customization';

/**
 * The metadata types the package takes: positions and permission sets, and no
 * other type (ruling record 7541385016, choice A; merge question 18). The
 * type gate refuses a save, a publish, a move-in, an install, an item
 * rollback or a commit revert that brings any other type into it. What a
 * create offers is decided by the types the
 * served package row says it takes (`admittedTypes`, merge question 18),
 * never by a client reading this constant.
 */
export const ORGANIZATION_CUSTOMIZATION_METADATA_TYPES = Object.freeze(
  ['position', 'permission'] as const satisfies readonly MetadataType[],
);

/** Whether `id` is the organization customization package's id. */
export function isOrganizationCustomizationPackage(id: unknown): boolean {
  return id === ORGANIZATION_CUSTOMIZATION_PACKAGE_ID;
}

/** Whether a metadata type is one the organization customization package takes (merge question 18). */
export function isOrganizationCustomizationMetadataType(type: unknown): boolean {
  return typeof type === 'string'
    && (ORGANIZATION_CUSTOMIZATION_METADATA_TYPES as readonly string[]).includes(type);
}
