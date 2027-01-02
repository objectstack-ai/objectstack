// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { checkPlatformRelease, DEPENDENCY_RANGE_GRAMMAR } from '@objectstack/metadata-core';

/**
 * The `engines.platform` ranges no install can read, said at `os validate` and
 * `os build`. An install admits such a package unchecked, so without this the
 * author believes the app states the release it needs while nothing enforces it.
 *
 * ⛔ One reader: the verdict is `checkPlatformRelease`'s, the check every
 * install door runs. Whether a readable range admits some release is a question
 * for the system that installs the app, and is not asked here.
 */
export interface PlatformRangeDiagnostic {
  /** An author-time diagnostic code (ADR-0112 D6c), not a wire error code. */
  readonly code: 'platform-range-unreadable';
  readonly severity: 'warning';
  readonly packageId: string;
  readonly range: string;
  /** Where the range sits in the authored stack. */
  readonly path: string;
  readonly message: string;
  readonly fix: string;
}

/** Any release: an unreadable range is unreadable against all of them. */
const ANY_RELEASE = '0.0.0';

export function checkPlatformRanges(stack: unknown): PlatformRangeDiagnostic[] {
  if (!stack || typeof stack !== 'object') return [];
  const { manifest, packages } = stack as { manifest?: unknown; packages?: unknown };
  const declaring = [
    { body: manifest, at: 'manifest' },
    ...(Array.isArray(packages) ? packages : []).map((entry, i) => (
      { body: (entry as { manifest?: unknown } | null)?.manifest, at: `packages[${i}].manifest` }
    )),
  ];
  const found = declaring.flatMap(({ body, at }) => checkPlatformRelease(body, ANY_RELEASE).unread.map((r) => ({
    code: 'platform-range-unreadable' as const,
    severity: 'warning' as const,
    packageId: r.packageId,
    range: r.requiredRange,
    path: `${at}.engines.platform`,
    message: `Package '${r.packageId}' states the ObjectStack release it needs as '${r.requiredRange}', which is not a `
      + 'readable version range, so no install checks it.',
    fix: `Rewrite the range in the supported grammar: ${DEPENDENCY_RANGE_GRAMMAR}.`,
  })));
  // A composed stack carries one package's manifest at the top too: said once, where the package sits.
  return found.filter((d) => d.path !== 'manifest.engines.platform'
    || !found.some((other) => other !== d && other.packageId === d.packageId && other.range === d.range));
}

/** One diagnostic as a printed line: `[code] path: message Fix: fix`. */
export function formatPlatformRangeDiagnostic(d: PlatformRangeDiagnostic): string {
  return `[${d.code}] ${d.path}: ${d.message} Fix: ${d.fix}`;
}
