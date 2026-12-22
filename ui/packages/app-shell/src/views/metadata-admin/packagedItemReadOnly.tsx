// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#42831 (ADR-0146 D2, D11) — a package's item, open on the item
 * page with no package named (`/studio/~all/metadata/<type>/<name>`).
 *
 * A write of such an item that names no package is refused
 * (`403 NOT_OVERRIDABLE`): a customization is a row of the package's
 * customization package, written there declaring what it overrides. The
 * layered read still says `editable`, deliberately: that flag is about the
 * item, which the customization package's write does change
 * (`ProtocolWriteGatesFacet.packagelessOverlayWriteRefusal`). Whether a write
 * can start from THIS page is the page's own question, and with no package
 * bound the answer is no: it offered an enabled Save and a "Reset overlay"
 * that always came back 403.
 *
 * So the page is read-only there, as it is on the package's own leg when that
 * package is read-only: the rule this editor already states for a
 * code-defined package ("read-only; customize in a writable package"). It
 * names the package that ships the item and links to it, where a change is
 * saved as a customization; an item already customized carries the mark, whose
 * Restore names the customization package.
 */

import * as React from 'react';
import { Link } from 'react-router-dom';
import { Lock } from 'lucide-react';
import { useListedPackageManifests } from '../PackagedItemCustomizationMark.js';
import { studioMetadataItemAddress } from '../studio-design/studioAddress.js';
import { t, tFormat } from './i18n.js';

/** The facts the verdict reads, all of them this page's own. */
export interface PackagedItemReadOnlyInput {
  /** The item's code layer is a package's, not a stored row's (`isArtifactItem`). */
  packaged: boolean;
  /** The package every write of this page would name, `undefined` for none. */
  binding: string | undefined;
  layered: { packageId?: string | null; code?: unknown } | null | undefined;
}

/**
 * The package that ships the item, when the page's writes would name none and
 * so be refused; else `null`. An item no package is named for keeps the
 * page's own verdict: there is no package to send anyone to.
 */
export function packagedItemReadOnlyOwner({ packaged, binding, layered }: PackagedItemReadOnlyInput): string | null {
  if (!packaged || binding) return null;
  const owner = layered?.packageId ?? (layered?.code as { _packageId?: unknown } | null | undefined)?._packageId;
  return typeof owner === 'string' && owner ? owner : null;
}

/** Why the page saves nothing, as the sentence the notice and the panels give. */
export function packagedItemReadOnlyReason(packageLabel: string, locale: string): string {
  return tFormat('engine.edit.packagedReadOnlyHint', locale, { package: packageLabel });
}

/** The package's name as the package list has it, its id until then; `listed` once the list holds it. */
export function useListedPackageLabel(packageId: string | null): { label: string; listed: boolean } {
  const manifest = useListedPackageManifests(packageId !== null)?.get(packageId ?? '');
  return { label: manifest?.name ?? packageId ?? '', listed: manifest !== undefined };
}

/**
 * The notice: the package that ships the item, and the way to its page in
 * that package. No link to a package Studio does not list: its page would not open.
 */
export function PackagedItemReadOnlyBanner({
  type,
  name,
  packageId,
  packageLabel,
  listed,
  locale,
}: {
  type: string;
  name: string;
  packageId: string;
  packageLabel: string;
  listed: boolean;
  locale: string;
}): React.ReactElement {
  return (
    <div
      data-testid="packaged-item-readonly-banner"
      className="text-xs text-amber-800 border border-amber-300/70 bg-amber-50/70 rounded-md px-3 py-2.5 dark:text-amber-200 dark:border-amber-700/40 dark:bg-amber-950/20 flex items-start gap-2"
    >
      <Lock className="h-3.5 w-3.5 mt-0.5 shrink-0" aria-hidden="true" />
      <span className="min-w-0 flex-1">{packagedItemReadOnlyReason(packageLabel, locale)}</span>
      {listed && (
        <Link
          to={studioMetadataItemAddress(packageId, type, name)}
          data-testid="packaged-item-open-package"
          className="shrink-0 font-medium underline underline-offset-2 hover:no-underline"
        >
          {t('engine.edit.packagedReadOnlyOpen', locale)}
        </Link>
      )}
    </div>
  );
}
