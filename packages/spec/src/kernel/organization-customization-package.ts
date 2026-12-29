// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { isCustomizationPackage } from './customization-package';
import type { MetadataType } from './metadata-plugin.zod';
import { isExtensibleIdentityObject } from '../system/constants/system-names';

/**
 * # The organization customization package (ADR-0146 D3, as amended 2026-12-09)
 *
 * The deployment has ONE fixed package that holds the positions and the
 * permission sets an administrator creates in Setup, the shared views and
 * the added fields of the platform's own objects, and the translations of
 * Users and Organizations, shown as 「组织定制」. The maintainer's rulings
 * fix that it exists, that it is a dedicated package taking the types listed in
 * {@link ORGANIZATION_CUSTOMIZATION_METADATA_TYPES} and no other (ruling
 * records 7541385016, choices A and B, 8013899317 and 8170649865), and its id (ruling record 7549422592); its namespace and its English
 * name are the ADR's own choices (merge question 17). This module is the ONE
 * spelling of those constants, for the doors the ADR asks of the package:
 * its ensure door creates the package from them (merge question 20), its
 * lifecycle doors refuse disabling, uninstalling, duplicating it or editing
 * its manifest (merge question 21), and its type gate — at the save door, the
 * publish promotion, move-in, the local install of its export, an item
 * rollback and a commit revert — asks
 * {@link isOrganizationCustomizationMetadataType} (merge question 18), and of a
 * translation {@link strayOrganizationTranslationKeys}. The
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
 * The metadata types the package takes: positions, permission sets, views,
 * object extensions and translations, and no other type (ruling record 7541385016, choice A, and
 * merge question 18 for the first two; ruling record 8013899317 and ADR-0146
 * D3, "The interface stage", for a view and an extension; ruling record
 * 8170649865 and the note of 2026-12-29 there for a translation, which names
 * those same objects only: {@link strayOrganizationTranslationKeys}). An extension is
 * taken of the objects `EXTENSIBLE_IDENTITY_OBJECTS` lists
 * (`@objectstack/spec/system`), which the extension gate judges. No door judges
 * a view's object for this package: the dependency closure and the override
 * gate bind it as they bind any package's. The type gate refuses a save, a publish, a move-in, an install, an item
 * rollback or a commit revert that brings any other type into it. What a
 * create offers is decided by the types the
 * served package row says it takes (`admittedTypes`, merge question 18),
 * never by a client reading this constant.
 */
export const ORGANIZATION_CUSTOMIZATION_METADATA_TYPES = Object.freeze(
  ['position', 'permission', 'view', 'object_extension', 'translation'] as const satisfies readonly MetadataType[],
);

/**
 * The types whose create names the package ahead of the other writable ones
 * (ADR-0146 merge question 25). For a view, an extension or a translation it is
 * listed in its ordinary place: it is their home only when their object is the platform's.
 */
const NAMED_FIRST_TYPES: readonly MetadataType[] = Object.freeze(['position', 'permission']);

/** Whether `id` is the organization customization package's id. */
export function isOrganizationCustomizationPackage(id: unknown): boolean {
  return id === ORGANIZATION_CUSTOMIZATION_PACKAGE_ID;
}

/** Whether a metadata type is one the organization customization package takes (merge question 18). */
export function isOrganizationCustomizationMetadataType(type: unknown): boolean {
  return typeof type === 'string'
    && (ORGANIZATION_CUSTOMIZATION_METADATA_TYPES as readonly string[]).includes(type);
}

/** The keys of a `translation` item beside its `objects` that translate nothing: what it is, and what it declares of itself. */
const TRANSLATION_ITEM_OWN_KEYS: readonly string[] = Object.freeze(['locale', 'name', 'label', 'overrides']);

/**
 * [ADR-0146 D3, the note of 2026-12-29] The keys of the `translation` item
 * `body` that the organization customization package does not take: every one
 * but its own ({@link TRANSLATION_ITEM_OWN_KEYS}, and the `_` keys the platform
 * stamps) and `objects.<object>` of the objects `EXTENSIBLE_IDENTITY_OBJECTS`
 * lists. As paths (`apps`, `objects.crm_lead`), in the body's order; empty when
 * the package takes it. The one judge of a translation's keys: the type gate's
 * sentence is built on it, so every door that asks the gate with a body asks
 * this. A body that is no object, or whose `objects` is none, is left to the
 * type's own schema.
 */
export function strayOrganizationTranslationKeys(body: unknown): string[] {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return [];
  const stray: string[] = [];
  for (const [key, value] of Object.entries(body)) {
    if (key === 'objects') {
      if (value === null || typeof value !== 'object' || Array.isArray(value)) continue;
      for (const object of Object.keys(value)) {
        if (!isExtensibleIdentityObject(object)) stray.push(`objects.${object}`);
      }
    } else if (!key.startsWith('_') && !TRANSLATION_ITEM_OWN_KEYS.includes(key)) {
      stray.push(key);
    }
  }
  return stray;
}

/**
 * Whether a create of this metadata type names the organization customization
 * package ahead of the other writable packages (merge question 25). The one
 * reading for the refusal of a create that names no package, MCP's message and
 * the console's ask.
 */
export function isOrganizationCustomizationNamedFirst(type: unknown): boolean {
  return typeof type === 'string' && (NAMED_FIRST_TYPES as readonly string[]).includes(type);
}

/**
 * Whether what this package adds to another package's object is the customer's
 * own layer: a base's paired `.custom` package, or the organization
 * customization package, which is told by its id alone. The customer's names are kept apart from every
 * package's there: a field and a validation rule end in `__c`, and a rule
 * never replaces a package's rule. The one reading for the save gate and the
 * registry's fold.
 */
export function isCustomerLayerPackage(id: unknown): boolean {
  return isCustomizationPackage(id) || isOrganizationCustomizationPackage(id);
}
