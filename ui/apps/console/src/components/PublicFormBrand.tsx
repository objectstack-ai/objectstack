// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { useState } from 'react';
import { getRuntimeConfig } from '@object-ui/app-shell';

/** A parent that refuses access is another site, so it means framed too. */
function isFramed(): boolean {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

/**
 * Whose form this is: the product name and the logo of the Branding settings,
 * above a public form opened by its own link (objectstack#44786).
 *
 * Each is drawn only when an administrator saved it. The runtime serves the
 * deployment's own value for one nobody saved, and that name does not belong
 * on a customer's form. In a frame nothing is drawn: the page around it
 * already says whose it is.
 *
 * The logo has an empty text alternative: beside the name it would repeat it,
 * and alone there is no saved name to give it.
 */
export function PublicFormBrand() {
  const [failedLogo, setFailedLogo] = useState<string | null>(null);
  const { productName, logoUrl, saved } = getRuntimeConfig().branding;
  const name = saved?.productName ? productName : null;
  const logo = saved?.logoUrl && logoUrl !== failedLogo ? logoUrl : null;
  if ((!name && !logo) || isFramed()) return null;
  return (
    <div className="mb-6 flex items-center gap-2.5" data-testid="public-form-brand">
      {logo && (
        <img
          src={logo}
          alt=""
          className="h-9 w-auto max-w-40 shrink-0 object-contain"
          onError={() => setFailedLogo(logo)}
        />
      )}
      {name && <span dir="auto" className="min-w-0 break-words text-base font-semibold">{name}</span>}
    </div>
  );
}
