// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import * as React from 'react';
import { useLocation } from 'react-router-dom';
import { tFormat, translateMetadataType } from '../metadata-admin/i18n.js';
import {
  STUDIO_ACCESS_POSITIONS_SECTION,
  STUDIO_ACCESS_POSITIONS_TYPE,
  STUDIO_ACCESS_SETS_SECTION,
  STUDIO_ACCESS_SETS_TYPE,
} from './access/studioAccessAddress.js';
import { STUDIO_METADATA_AREA, studioAddressParts } from './studioAddress.js';

/** The metadata type a Studio page lists, creates or edits, read off its address; `null` on a page of no one type. */
export function studioPageType(pathname: string): string | null {
  const { section, rest = '' } = studioAddressParts(pathname) ?? {};
  const [type] = rest.split('/');
  // A type is lower-case letters and underscores, so its segment needs no decoding; `_diagnostics` is a page of its own.
  if (section === STUDIO_METADATA_AREA) return type && !type.startsWith('_') ? type : null;
  if (section === STUDIO_ACCESS_SETS_SECTION) return STUDIO_ACCESS_SETS_TYPE;
  if (section === STUDIO_ACCESS_POSITIONS_SECTION) return STUDIO_ACCESS_POSITIONS_TYPE;
  return null;
}

/**
 * objectstack#46783 (ADR-0171 D2) — on the pages of a type a syncable package
 * cannot sync: an item of it is accepted, and stops `os pull` and `os push`
 * for whoever works on the package's files. Said before one is created, on the
 * type's list and its create page, and on the pages of one that is there.
 * `syncedTypes` is the package row's own list, ⛔ never a list kept here.
 */
export function StudioSyncedPackageNotice({
  syncedTypes,
  locale,
}: {
  syncedTypes: readonly string[];
  locale: string;
}): React.ReactElement | null {
  const type = studioPageType(useLocation().pathname);
  if (type === null || syncedTypes.includes(type)) return null;
  return (
    <p
      role="note"
      data-testid="studio-synced-package-notice"
      data-type={type}
      className="shrink-0 border-b bg-warning-subtle px-3 py-1.5 text-xs text-warning-subtle-foreground"
    >
      {tFormat('engine.studio.synced.otherType', locale, { type: translateMetadataType(type, locale) })}
    </p>
  );
}
