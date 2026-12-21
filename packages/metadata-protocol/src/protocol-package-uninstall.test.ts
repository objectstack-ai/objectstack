// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 R8] How the pair uninstall's pass is bound
 * (`withPairUninstallPass`): only the uninstall of a pair, only on the item
 * delete naming that pair, only the pass of the row's own type. The HTTP
 * outcome is pinned in `@objectstack/runtime`
 * (`package-pair-uninstall-adjustments.http.pin.test.ts`).
 */

import { describe, it, expect } from 'vitest';
import { withPairUninstallPass } from './protocol-package-uninstall.js';
import { isObjectDefaultVisibilityWrite } from './protocol-object-default-visibility-judge.js';
import { isPositionAdjustmentWrite } from './protocol-position-adjustment-judge.js';
import { isPermissionSetAdjustmentWrite } from './protocol-permission-set-adjustment-judge.js';
// Paid during collection, not inside a clocked case: `protocol.ts` loads it lazily.
import '@objectstack/lint';

const PAIR = 'com.acme.crm.custom';
const passes = (request: unknown) => ({
  visibility: isObjectDefaultVisibilityWrite(request),
  position: isPositionAdjustmentWrite(request),
  permissionSet: isPermissionSetAdjustmentWrite(request),
});
const NONE = { visibility: false, position: false, permissionSet: false };

describe('withPairUninstallPass', () => {
  it('the pair\'s own row of each Setup-only type carries that type\'s pass and no other, with a note naming the uninstall', () => {
    const cases = [
      ['object_extension', { ...NONE, visibility: true }],
      ['position_extension', { ...NONE, position: true }],
      ['permission_extension', { ...NONE, permissionSet: true }],
    ] as const;
    for (const [type, expected] of cases) {
      const out = withPairUninstallPass(PAIR, { type, name: 'x', state: 'active', packageId: PAIR });
      expect(passes(out), type).toEqual(expected);
      expect(out.message).toBe(`Removed with the uninstall of package '${PAIR}'.`);
    }
  });

  it('a plural spelling of the type is read as its canonical type', () => {
    const out = withPairUninstallPass(PAIR, { type: 'position_extensions', name: 'x', packageId: PAIR });
    expect(passes(out)).toEqual({ ...NONE, position: true });
  });

  it('a package that is not a pair carries no pass, whatever the row type', () => {
    for (const type of ['object_extension', 'position_extension', 'permission_extension']) {
      const request = { type, name: 'x', packageId: 'com.acme.crm' };
      const out = withPairUninstallPass('com.acme.crm', request);
      expect(out).toBe(request);
      expect(passes(out)).toEqual(NONE);
    }
  });

  it('an item delete naming another package than the pair uninstalled carries no pass', () => {
    const request = { type: 'position_extension', name: 'x', packageId: 'com.other.custom' };
    const out = withPairUninstallPass(PAIR, request);
    expect(out).toBe(request);
    expect(passes(out)).toEqual(NONE);
  });

  it('a row of any other type of the pair carries no pass and is handed on unchanged', () => {
    for (const type of ['object', 'view', 'permission', 'position', 'constructor']) {
      const request = { type, name: 'x', packageId: PAIR };
      const out = withPairUninstallPass(PAIR, request);
      expect(out, type).toBe(request);
      expect(passes(out), type).toEqual(NONE);
    }
  });
});
