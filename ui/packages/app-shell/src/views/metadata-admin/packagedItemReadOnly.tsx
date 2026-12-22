// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#42831 (ADR-0146 D2, D11) — a package's item, open on the item
 * page with no package named (`/studio/~all/metadata/<type>/<name>`).
 *
 * A save of such an item that names no package is refused
 * (`403 NOT_OVERRIDABLE`): a customization is a row of the package's
 * customization package, written there declaring what it overrides. The
 * layered read still says `editable`, deliberately: that flag is about the
 * item, which the customization package's write does change
 * (`ProtocolWriteGatesFacet.packagelessOverlayWriteRefusal`). Whether a write
 * can start from THIS page is the page's own question: with no package bound
 * it offered an enabled Save and a "Reset overlay" that came back 403.
 *
 * So the page is read-only there, as it is on the package's own leg when that
 * package is read-only: the rule this editor already states for a
 * code-defined package ("read-only; customize in a writable package"). It
 * names the package that ships the item and links to it, where a change is
 * saved as a customization; an item already customized carries the mark, whose
 * Restore names the customization package.
 *
 * ## The package-less saves the server still takes
 *
 * The server closes a package-less write exactly where its row can move into
 * the customization package (`packagelessCloseSubject`), so some stay open.
 * Two of them the page can tell, and it keeps its Save there
 * ({@link packagedItemReadOnlyOwner}):
 *
 *  - a view CONTAINER (`list` / `listViews` / `form` / `formViews`), whose
 *    shape cannot declare an override, so this is the only door it has;
 *  - an item of a package that has no customization package by its id.
 *
 * What the page cannot tell, or could save only by dropping a key first, reads
 * read-only here though the server would take some write of it: a name that
 * two packages ship, a member package of no single app, a package that
 * records no version, and a package-less row stored before the close whose
 * `overrides` names another package or whose item the customization package
 * holds too. The last two are refused as the page would send them (the
 * served `overrides` travels in the body).
 */

import * as React from 'react';
import { Link } from 'react-router-dom';
import { Lock } from 'lucide-react';
import { customizationPackageId } from '@objectstack/spec/browser-safe';
import { useListedPackage } from '../PackagedItemCustomizationMark.js';
import { studioMetadataItemAddress } from '../studio-design/studioAddress.js';
import { t, tFormat } from './i18n.js';
import { BUNDLE_MEMBER_PARAM } from './registry.js';
import { isAggregatedViewContainer } from './view-item-normalize.js';

/** The command that moves a customization stored under no package into its customization package. */
const MIGRATE_COMMAND = 'os migrate packageless-overlays --apply';

/** The layers of the item, as `GET /meta/:type/:name/layers` answers them. */
type ItemLayers = { packageId?: string | null; code?: unknown; overlay?: unknown } | null | undefined;

/** The facts the verdict reads, all of them this page's own. */
export interface PackagedItemReadOnlyInput {
  /** The item's code layer is a package's, not a stored row's (`isArtifactItem`). */
  packaged: boolean;
  /** The package every write of this page would name, `undefined` for none. */
  binding: string | undefined;
  layered: ItemLayers;
}

/**
 * The package that ships the item, when the page's writes would name none and
 * be refused for it; else `null`, and the page's own verdict stands: no
 * package is named, or the server takes the package-less save (module header).
 */
export function packagedItemReadOnlyOwner({ packaged, binding, layered }: PackagedItemReadOnlyInput): string | null {
  if (!packaged || binding) return null;
  const owner = layered?.packageId ?? (layered?.code as { _packageId?: unknown } | null | undefined)?._packageId;
  if (typeof owner !== 'string' || !owner) return null;
  if (isAggregatedViewContainer(layered?.code) || !customizationPackageId(owner).ok) return null;
  return owner;
}

/**
 * This deployment's change to the item is a row stored before customizations
 * had a package: it is served, and nothing in Studio edits it until the
 * command has moved it. A row of the customization package declares its
 * `overrides`. A container row behind an expanded view is the container's own
 * item, which the command leaves.
 */
function isUnmigratedOverlay(layered: ItemLayers): boolean {
  const overlay = layered?.overlay as { overrides?: unknown } | null | undefined;
  return overlay != null && overlay.overrides == null && !isAggregatedViewContainer(overlay);
}

/**
 * Why the page saves nothing, as the sentence the notice and the panels give.
 * The way to change the item follows only once the package list says the
 * package can be customized: a kernel package cannot (the ensure door answers
 * `409`). The package is called by its name, as the mark calls it; by its id
 * while the list has not said.
 */
export function usePackagedItemReadOnlyReason(owner: string | null, layered: ItemLayers, locale: string): string {
  const listed = useListedPackage(owner);
  if (owner === null) return '';
  const hint = tFormat('engine.edit.packagedReadOnlyHint', locale, { package: listed?.name ?? owner });
  const scope = listed?.manifest.scope;
  if (listed === null || scope === 'system' || scope === 'cloud') return hint;
  return `${hint} ${
    isUnmigratedOverlay(layered)
      ? tFormat('engine.edit.packagedReadOnlyMigrate', locale, { command: MIGRATE_COMMAND })
      : t('engine.edit.packagedReadOnlyCustomize', locale)
  }`;
}

/**
 * The notice: why nothing is saved here, and the way to the item's page in
 * the package that ships it, at the same bundle member.
 */
export function PackagedItemReadOnlyBanner({
  type,
  name,
  member,
  packageId,
  reason,
  locale,
}: {
  type: string;
  name: string;
  /** The bundle member on screen (an email template's locale). */
  member?: string;
  packageId: string;
  /** {@link usePackagedItemReadOnlyReason}. */
  reason: string;
  locale: string;
}): React.ReactElement {
  const query = member ? new URLSearchParams({ [BUNDLE_MEMBER_PARAM]: member }) : null;
  return (
    <div
      data-testid="packaged-item-readonly-banner"
      className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning-subtle px-3 py-2.5 text-xs text-warning-subtle-foreground"
    >
      <Lock className="h-3.5 w-3.5 mt-0.5 shrink-0" aria-hidden="true" />
      <span className="min-w-0 flex-1">{reason}</span>
      <Link
        to={studioMetadataItemAddress(packageId, type, name, { query })}
        data-testid="packaged-item-open-package"
        className="shrink-0 font-medium underline underline-offset-2 hover:no-underline"
      >
        {t('engine.edit.packagedReadOnlyOpen', locale)}
      </Link>
    </div>
  );
}
