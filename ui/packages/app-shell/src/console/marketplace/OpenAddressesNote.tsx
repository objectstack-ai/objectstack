// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { Globe } from 'lucide-react';
import { useObjectTranslation } from '@object-ui/i18n';

/** One address an installed app opens to callers who are not signed in, as the install door lists it (objectstack#43415). */
export interface OpenAddress {
  /** What answers at the address. Endpoints are the one kind today. */
  kind: 'endpoint';
  method: string;
  path: string;
  /** The endpoint's own name, and the package that ships it. */
  name: string;
  packageId: string;
  /** On the answer to an upgrade: the version it replaced had not opened this one. */
  new?: true;
}

/**
 * The addresses `source` (an install answer, or an installed app's listing
 * entry) carries as `openAddresses`: which ones the app opens to callers who
 * are not signed in, each marked when the upgrade just made opened it. Drawn
 * inside an install result as `ProtocolCheckSkippedNote` is, and in a frame of
 * its own (`framed`) on an installed app's page. Nothing when there is none.
 *
 * Its strings are resident (`marketplace.install.openAddresses.*` in the packs):
 * the packages page draws it outside the marketplace route.
 */
export function OpenAddressesNote({ source, framed }: { source: unknown; framed?: boolean }) {
  const { t } = useObjectTranslation();
  const listed = (source as { openAddresses?: unknown } | null | undefined)?.openAddresses;
  const addresses: OpenAddress[] = Array.isArray(listed) ? listed : [];
  if (addresses.length === 0) return null;
  return (
    <div
      data-testid="open-addresses"
      className={`flex items-start gap-2 whitespace-normal text-sm text-foreground ${framed ? 'rounded-md border p-3' : 'mt-2'}`}
    >
      <Globe className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p>{t('marketplace.install.openAddresses.opens', { count: addresses.length })}</p>
        <ul className="mt-1 space-y-1">
          {addresses.map((address) => (
            <li key={`${address.method} ${address.path}`} className="flex flex-wrap items-center gap-x-2">
              <code dir="ltr" className="break-all font-mono text-xs">{address.method} {address.path}</code>
              {address.new ? <span className="text-xs font-medium">{t('marketplace.install.openAddresses.new')}</span> : null}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
