// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `security:position-holders` and `security:permission-set-assignment` — the
 * component-registry keys of the two retired ADR-0146 D7 assignment pages.
 * Their Setup entries are gone (objectstack#41584); the refs stay registered
 * so every stored link still opens and is sent on:
 *
 *   1. each key is registered by the production registration module, imported
 *      the way `index.ts` does;
 *   2. each addresses `component/security/<name>`, the URL its entry opened,
 *      built from the ref by the same helper;
 *   3. each page mounts through that route and lands on its replacement — the
 *      position's Members tab, the permission set's Usage tab — never on
 *      "Component not registered".
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import React from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

// builtinComponents reaches dynamic `import('@objectstack/lint')` and
// `import('@objectstack/metadata-core')`: paid at collection, never inside a
// clocked case (`pnpm check:test-source-alias`).
import '@objectstack/lint';
import '@objectstack/metadata-core';
// Side effect: the production registration, imported the way `index.ts` does.
import '../../services/builtinComponents.js';
import {
  componentRefToUrlSegments,
  getAppComponent,
} from '../../services/componentRegistry.js';
import { ComponentNavView } from '../ComponentNavView.js';
import {
  PERMISSION_SET_ASSIGNMENT_REF,
  POSITION_HOLDERS_REF,
  permissionSetAssignmentPagePath,
  positionHoldersPagePath,
} from './peopleAssignments.js';

afterEach(cleanup);

function Landed() {
  const { pathname, search } = useLocation();
  return <output data-testid="landed">{`${pathname}${search}`}</output>;
}

function mount(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/apps/:appName/component/security/access-directory/*" element={<Landed />} />
        <Route path="/apps/:appName/component/:ns/:name/*" element={<ComponentNavView />} />
      </Routes>
    </MemoryRouter>,
  );
}

const DIRECTORY = '/apps/setup/component/security/access-directory';

describe('the retired assignment pages keep their refs, and their addresses land on the replacements', () => {
  it('registers both refs, owned by app-shell', () => {
    expect(POSITION_HOLDERS_REF).toBe('security:position-holders');
    expect(PERMISSION_SET_ASSIGNMENT_REF).toBe('security:permission-set-assignment');
    for (const ref of [POSITION_HOLDERS_REF, PERMISSION_SET_ASSIGNMENT_REF]) {
      expect(getAppComponent(ref)?.source).toBe('@object-ui/app-shell');
    }
  });

  it('addresses component/security/<name>, and the item rides the page-scoped param', () => {
    expect(componentRefToUrlSegments(POSITION_HOLDERS_REF)).toEqual(['security', 'position-holders']);
    expect(componentRefToUrlSegments(PERMISSION_SET_ASSIGNMENT_REF)).toEqual(['security', 'permission-set-assignment']);
    expect(positionHoldersPagePath('sales rep')).toBe('/apps/setup/component/security/position-holders?position=sales%20rep');
    expect(permissionSetAssignmentPagePath()).toBe('/apps/setup/component/security/permission-set-assignment');
  });

  it("a stored Position Members link lands on the position's Members tab", async () => {
    mount(positionHoldersPagePath('sales rep'));
    expect(await screen.findByTestId('landed')).toHaveTextContent(`${DIRECTORY}/position/sales%20rep/members`);
    expect(screen.queryByText('Component not registered')).toBeNull();
  });

  it("a stored Permission Set Grants link lands on the set's Usage tab, its package carried", async () => {
    mount(permissionSetAssignmentPagePath('sales_user', 'com.acme.crm'));
    expect(await screen.findByTestId('landed')).toHaveTextContent(`${DIRECTORY}/permission/sales_user/usage?package=com.acme.crm`);
    expect(screen.queryByText('Component not registered')).toBeNull();
  });
});
