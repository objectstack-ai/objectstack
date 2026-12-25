// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { AlertTriangle, Globe } from 'lucide-react';
import { useObjectTranslation } from '@object-ui/i18n';
import type { OpenAddress } from './marketplaceApi.js';

/**
 * The addresses `source` (an install answer, or an installed app's listing
 * entry) carries as `openAddresses`: which ones the app opens to callers who
 * are not signed in, each marked when the upgrade just made opened it. Drawn
 * inside an install result as `ProtocolCheckSkippedNote` is, and in a frame of
 * its own (`framed`) on an installed app's page. `null` is the server saying
 * that it could not read them, drawn as a caution, because the app may open
 * some. With `pending`, `null` is an install the server answered before it ran
 * the app (objectstack#44070): nothing failed, so the caution says that the list
 * is not known yet and names no log. Nothing when there is none. An endpoint is
 * named by its method and path, a public form as a form, with the path of its
 * page.
 *
 * Its strings are the lazy `marketplace` namespace's: a page outside the
 * marketplace route draws it only once that namespace is ready.
 */
export function OpenAddressesNote({ source, framed, pending }: { source: unknown; framed?: boolean; pending?: boolean }) {
  const { t } = useObjectTranslation();
  const listed = (source as { openAddresses?: unknown } | null | undefined)?.openAddresses;
  if (listed === null) {
    return (
      <p
        data-testid="open-addresses-unread"
        className={`flex items-start gap-2 whitespace-normal rounded-md border border-warning/40 bg-warning-subtle p-3 text-sm text-warning-subtle-foreground${framed ? '' : ' mt-2'}`}
      >
        <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />
        <span className="min-w-0 flex-1">{t(pending ? 'marketplace.install.openAddresses.pending' : 'marketplace.install.openAddresses.unread')}</span>
      </p>
    );
  }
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
              {address.kind === 'form' ? <span className="text-xs">{t('marketplace.install.openAddresses.form')}</span> : null}
              <code dir="ltr" className="break-all font-mono text-xs">{address.kind === 'form' ? address.path : `${address.method} ${address.path}`}</code>
              {address.new ? <span className="text-xs font-medium">{t('marketplace.install.openAddresses.new')}</span> : null}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
