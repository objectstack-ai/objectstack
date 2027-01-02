// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43585 — the half of the extension door (`./extensionDoor.tsx`)
 * that is registered when the console starts: which types are made on another
 * item's page, and what their create address does.
 *
 * ⛔ No designer text here, and no import that reaches it (`./i18n.ts`).
 * `default-schemas.ts` is part of every page's first load, so such an import
 * puts Studio's whole English catalogue, about 100 KB, in front of every page
 * (objectstack#48101; `check:eager-closure` fails on it).
 */

import * as React from 'react';
import { Navigate, useLocation } from 'react-router-dom';

/** The types an extension of which is made on the extended item's page. */
export const EXTENSION_DOOR_TYPES = ['object_extension', 'picklist_extension'] as const;

export type ExtensionDoorType = (typeof EXTENSION_DOOR_TYPES)[number];

/** Whether an item of `type` is made on the page of the item it extends, never by New. */
export function isMadeOnExtendedItem(type: string): type is ExtensionDoorType {
  return (EXTENSION_DOOR_TYPES as readonly string[]).includes(type);
}

/** The create address (`…/<type>/new`) of such a type: its list, which says where one is made. The query is kept. */
export function ExtensionCreateRedirect(_props: { type: string }): React.ReactElement {
  const { pathname, search } = useLocation();
  return <Navigate to={{ pathname: pathname.replace(/\/new\/?$/, ''), search }} replace />;
}
