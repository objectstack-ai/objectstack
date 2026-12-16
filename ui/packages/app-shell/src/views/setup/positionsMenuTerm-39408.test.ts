// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39408, objectstack#41584 — the Setup page a Chinese admin
 * reaches from a navigation entry is titled with that entry's own term.
 *
 * Access & Sharing names its entries 访问总览 / 岗位 / 权限集 / 共享规则 /
 * 共享明细 (the approved mockup's phase-1 menu). 岗位 and 权限集 open the
 * positions list and the permission-set list, whose titles are the pages' own
 * copy (`positionsCopy`, `permissionSetsCopy`). The former entries 岗位成员 and
 * 权限集授权 are gone: a position's members are a tab of the position, a set's
 * people a tab of the set.
 *
 * The labels are written out below rather than read from the platform pack,
 * because a Console test that reads a file under `packages/` must also be
 * named in the Test UI path filter, and this pin is not worth widening that
 * filter for. A rename of a menu label changes {@link MENU_LABELS} in the same
 * edit; `setup-platform-items-39057.test.ts` holds the platform pack to the
 * same words.
 */
import { describe, expect, it } from 'vitest';
import { positionsCopy } from './positions/positionsCopy';
import { permissionSetsCopy } from './permission-sets/permissionSetsCopy';

/** The navigation entries' zh-CN labels (`nav_access_positions`, `nav_access_permission_sets`). */
const MENU_LABELS = { positions: '岗位', permissionSets: '权限集' } as const;

/** The term the navigation retired for a position's people; it names no page title. */
const RETIRED_TERM = '持有人';

describe('the Setup access pages are titled with their navigation labels (objectstack#41584)', () => {
  it('the positions list reads as its menu entry', () => {
    expect(positionsCopy('zh-CN')['list.title']).toBe(MENU_LABELS.positions);
  });

  it('the permission-set list reads as its menu entry', () => {
    expect(permissionSetsCopy('zh-CN')['list.title']).toBe(MENU_LABELS.permissionSets);
  });

  it('the positions pages use no retired term', () => {
    const copy = positionsCopy('zh-CN');
    // Control: the table is the Chinese one.
    expect(copy['list.title']).toBe('岗位');
    expect(Object.entries(copy).filter(([, text]) => String(text).includes(RETIRED_TERM))).toEqual([]);
  });
});
