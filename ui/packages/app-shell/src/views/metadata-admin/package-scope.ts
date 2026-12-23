// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import * as React from 'react';
import { fetchPackageSummaries } from '../studio-design/packageSummaryRead.js';
import type { PkgEntry } from '../studio-design/packages-io.js';

/** One package a Setup metadata list can be scoped to. */
export interface PackageScopeOption {
  id: string;
  name: string;
}

/**
 * Build the package-scope options from the package summary's rows: the
 * project-scoped packages only, by name. The kernel packages (scope `system` /
 * `cloud`) are left out: `parsePackages`, which reads the rows, drops them or
 * tags them `kernel`.
 *
 * There is no package-less "Local / Custom" scope, so the selector never
 * offers an orphan bucket. A create in the console names its package: where
 * none is named, the person is asked to pick one or create one
 * (`PackageCreateAsk.tsx`, objectstack#38149, ADR-0070 D3). The kernel does
 * NOT yet refuse a create that names no package — the metadata door still
 * accepts a `null` package and stores the row package-less (a loose item,
 * which Packages → Adopt loose items moves into a base); that refusal is the
 * kernel-close card's of topic objectstack#37424. Until it lands, the ask is
 * the console's only guard.
 *
 * These options carry no writability: the server's `writable` verdict is read
 * where a create's package is chosen (the ask), not here.
 */
export function buildPackageScopeOptions(entries: readonly PkgEntry[]): PackageScopeOption[] {
  return entries
    .filter((p) => !p.kernel)
    .map(({ id, name }) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * The packages Setup's metadata pages (the directory and a type's list) can be
 * scoped to: `null` until they are read, `[]` when the read failed or lists
 * none.
 *
 * objectstack#43259 — read only while `needed`, and from the package summary.
 * Under Studio's area the package is the route's, and the environment scope
 * lists every package's items: neither picks a package, so neither sends a
 * read, and the answer stays `null`. The pages used to ask for the whole
 * `package` collection on every mount, every manifest included, to keep an id
 * and a name per row.
 */
export function useProjectPackages(needed: boolean): PackageScopeOption[] | null {
  const [options, setOptions] = React.useState<PackageScopeOption[] | null>(null);
  React.useEffect(() => {
    if (!needed) return;
    let cancelled = false;
    fetchPackageSummaries().then(
      (entries) => {
        if (!cancelled) setOptions(buildPackageScopeOptions(entries));
      },
      () => {
        if (!cancelled) setOptions([]);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [needed]);
  return options;
}
