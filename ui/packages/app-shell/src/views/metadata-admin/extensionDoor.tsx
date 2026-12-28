// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43585 — the types whose items are made on another item's page.
 *
 * An `object_extension` and a `picklist_extension` name the item they extend
 * (`extend`), and the working doors know it: an installed object's own page
 * writes what is added there into the package's customization, and a shared
 * picklist's page has "Add option". The generic create form cannot ask it, so
 * Studio offers these types no New: their list says where one is made
 * ({@link ExtensionDoorHint}) and their create address opens that list
 * ({@link ExtensionCreateRedirect}, registered as their `CreatePage`).
 *
 * A position's and a permission set's adjustments are not here: Studio only
 * lists those, on any package, and Setup writes them
 * (`STUDIO_SETUP_WRITTEN_TYPES`).
 */

import * as React from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { customizationBasePackageId, isOrganizationCustomizationPackage } from '@objectstack/spec/browser-safe';
import { useCustomizeDoorWalled } from '../studio-design/customizeOverride.js';
import { STUDIO_ALL_PACKAGES_SEGMENT, studioMetadataTypePath } from '../studio-design/studioAddress.js';
import { t, tFormat } from './i18n.js';
import { useMetadataAreaHost, type MetadataAreaHost } from './metadataAreaHost.js';

interface ExtensionDoor {
  /** The type of the item extended, whose page makes the extension. */
  target: 'object' | 'picklist';
  /** The sentence; `{action}` is the control's own label on that page. */
  hintKey: string;
  actionKey: string;
  linkKey: string;
}

const EXTENSION_DOORS: Readonly<Record<string, ExtensionDoor>> = Object.freeze({
  object_extension: {
    target: 'object',
    hintKey: 'engine.list.extensionDoor.object',
    actionKey: 'engine.studio.data.addField',
    linkKey: 'engine.list.extensionDoor.objectLink',
  },
  picklist_extension: {
    target: 'picklist',
    hintKey: 'engine.list.extensionDoor.picklist',
    actionKey: 'engine.picklistPreview.addOption',
    linkKey: 'engine.list.extensionDoor.picklistLink',
  },
});

/** The types an extension of which is made on the extended item's page. */
export const EXTENSION_DOOR_TYPES: readonly string[] = Object.freeze(Object.keys(EXTENSION_DOORS));

/** Whether an item of `type` is made on the page of the item it extends, never by New. */
export function isMadeOnExtendedItem(type: string): boolean {
  return EXTENSION_DOOR_TYPES.includes(type);
}

/**
 * The list the door's link opens: the package's own objects or picklists,
 * its base's where the package is a `.custom` pair (the pair holds the
 * extensions, the base what they extend). The organization customization
 * package lists the platform objects it extends (objectstack#44452). A package
 * a person writes holds nothing to extend, so there, and where no package is open, the list across
 * every package.
 */
export function extensionTargetListPath(type: string, host: Pick<MetadataAreaHost, 'packageId' | 'readOnly'> | null): string | null {
  if (!isMadeOnExtendedItem(type)) return null;
  const base =
    customizationBasePackageId(host?.packageId) ??
    (host?.readOnly || (type === 'object_extension' && isOrganizationCustomizationPackage(host?.packageId))
      ? (host?.packageId ?? null)
      : null);
  return studioMetadataTypePath(base ?? STUDIO_ALL_PACKAGES_SEGMENT, EXTENSION_DOORS[type].target);
}

/**
 * Where an item of the type is made: one sentence, and the link to the items
 * it extends. Behind the customization wall those pages offer this caller no
 * change either, so it says who can instead.
 */
export function ExtensionDoorHint({ type, locale }: { type: string; locale: string }): React.ReactElement | null {
  const host = useMetadataAreaHost();
  const walled = useCustomizeDoorWalled();
  const to = extensionTargetListPath(type, host);
  if (to === null) return null;
  if (walled) return <>{t('engine.studio.customize.walled', locale)}</>;
  const door = EXTENSION_DOORS[type];
  return (
    <>
      {tFormat(door.hintKey, locale, { action: t(door.actionKey, locale) })}{' '}
      <Link
        to={to}
        data-testid="metadata-list-extension-door"
        className="whitespace-nowrap font-medium text-foreground underline underline-offset-4"
      >
        {t(door.linkKey, locale)}
      </Link>
    </>
  );
}

/** The create address (`…/<type>/new`) of such a type: its list, which says where one is made. The query is kept. */
export function ExtensionCreateRedirect(_props: { type: string }): React.ReactElement {
  const { pathname, search } = useLocation();
  return <Navigate to={{ pathname: pathname.replace(/\/new\/?$/, ''), search }} replace />;
}
