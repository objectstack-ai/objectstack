// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// #39768 sweep row: the zh-CN `invite_user` action params said 职位 while the
// rest of the bundle (sys_position, the create/add-member params) says 岗位.
// Pins the business-unit help and the positions label/help on every object
// that carries the invite action to the 岗位 term.

import { describe, it, expect } from 'vitest';
import { zhCNObjects } from './zh-CN.objects.generated.js';

const OBJECTS = ['sys_user', 'sys_organization', 'sys_member', 'sys_invitation'] as const;

describe('#39768 zh-CN invite_user position term is 岗位', () => {
  for (const obj of OBJECTS) {
    it(`${obj} invite_user params use 岗位, not 职位`, () => {
      const params = (zhCNObjects as Record<string, any>)[obj]?._actions?.invite_user?.params;
      expect(params, `${obj}._actions.invite_user.params`).toBeDefined();
      const leaves = [
        params.businessUnitId.helpText,
        params.positions.label,
        params.positions.helpText,
      ];
      for (const leaf of leaves) {
        expect(typeof leaf).toBe('string');
        expect(leaf).toContain('岗位');
        expect(leaf).not.toContain('职位');
      }
      expect(params.positions.label).toBe('岗位');
    });
  }
});
