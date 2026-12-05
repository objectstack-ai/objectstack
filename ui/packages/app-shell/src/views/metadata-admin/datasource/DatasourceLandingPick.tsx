// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39398 (ADR-0070 D1) — the package a new datasource is saved in.
 *
 * `POST /api/v1/datasources` saves through the kernel save, so a create naming
 * no package is refused `422 WRITABLE_PACKAGE_REQUIRED`, nothing stored, with
 * the writable packages on the envelope's `details.writablePackages`. The
 * editor shows that refusal in the server's words with one button per package
 * the server named, and choosing one sends the create again with that package
 * as the body's `package` (the permission-set clone dialog's pick, objectstack#38174).
 * ⛔ Nothing is chosen for the administrator, and with no writable package the
 * server's sentence (which says to create one) stands alone.
 */

import * as React from 'react';
import { Button } from '@object-ui/components';
import { tFormat, type SupportedLocale } from '../i18n.js';

/** A create refused for want of a package: the server's sentence and the packages it named. */
export interface DatasourceLanding {
  message: string;
  packages: string[];
}

/** The landing refusal a failed create carries, or `undefined` for any other failure. */
export function datasourceLandingRefusal(err: unknown): DatasourceLanding | undefined {
  const e = err as { status?: unknown; code?: unknown; message?: unknown; details?: { writablePackages?: unknown } } | null | undefined;
  if (e?.status !== 422 || e.code !== 'WRITABLE_PACKAGE_REQUIRED') return undefined;
  const listed = e.details?.writablePackages;
  const packages = Array.isArray(listed) ? listed.filter((p): p is string => typeof p === 'string' && p !== '') : [];
  return { message: typeof e.message === 'string' ? e.message : '', packages: [...new Set(packages)].sort() };
}

/** The refusal's sentence, with one button per package the server named. */
export function DatasourceLandingPick({
  landing,
  locale,
  busy,
  onPick,
}: {
  landing: DatasourceLanding;
  locale: SupportedLocale;
  busy: boolean;
  onPick: (packageId: string) => void;
}) {
  return (
    <div role="group" data-testid="datasource-landing-pick" className="space-y-2 rounded-md border p-3 text-sm">
      <p role="alert" className="text-destructive">{landing.message}</p>
      {landing.packages.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {landing.packages.map((id) => (
            <Button
              key={id}
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => onPick(id)}
              data-testid={`datasource-landing-${id}`}
            >
              {tFormat('perm.holder.pick.package', locale, { package: id })}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}
