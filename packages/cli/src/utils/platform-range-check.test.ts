// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { checkPlatformRanges, formatPlatformRangeDiagnostic } from './platform-range-check.js';

const manifest = (id: string, platform?: unknown) => ({ id, engines: { protocol: '^19', platform } });

describe('checkPlatformRanges', () => {
  it('names each package whose range no install can read, and where it sits', () => {
    const found = checkPlatformRanges({
      manifest: manifest('app', 'latest'),
      packages: [{ manifest: manifest('fits', '>=19.2.0') }, { manifest: manifest('inner', '>=19.2.0-next.3') }, null],
    });
    expect(found.map((d) => [d.code, d.packageId, d.path])).toEqual([
      ['platform-range-unreadable', 'app', 'manifest.engines.platform'],
      ['platform-range-unreadable', 'inner', 'packages[1].manifest.engines.platform'],
    ]);
    expect(formatPlatformRangeDiagnostic(found[0]!)).toContain("'latest'");
  });

  it('says it once for a package that is also the stack\'s own manifest', () => {
    const body = manifest('app', 'latest');
    expect(checkPlatformRanges({ manifest: body, packages: [{ manifest: body }] }).map((d) => d.path))
      .toEqual(['packages[0].manifest.engines.platform']);
  });

  it.each([[manifest('a', '>=99')], [manifest('a', '^18 || ^19')], [manifest('a')], [manifest('a', 19)], [undefined]])(
    'says nothing of a range it can read, or of none: %j', (m) => {
      expect(checkPlatformRanges({ manifest: m })).toEqual([]);
    },
  );
});
