// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { parsePackages } from '../studio-design/packages-io';
import { buildPackageScopeOptions } from './package-scope';

/** Rows as `GET /api/v1/packages/summary` serves them, through the reader the page uses. */
const optionsOf = (packages: unknown[]) =>
  buildPackageScopeOptions(parsePackages({ success: true, data: { packages } }));

const ROWS = [
  { manifest: { id: 'app.acme.hr', name: 'HR', scope: 'project' }, writable: false },
  { manifest: { id: 'platform.core', name: 'Core', scope: 'system' }, writable: false },
  { manifest: { id: 'platform.hub', name: 'Hub', scope: 'cloud' }, writable: false },
  { manifest: { id: 'app.acme.crm', name: 'CRM', scope: 'project' }, writable: false },
  { manifest: { id: 'app.acme.base' }, writable: true },
];

describe('package-scope (ADR-0070)', () => {
  it('returns the project packages by name, with system/cloud filtered out', () => {
    expect(optionsOf(ROWS)).toEqual([
      // No declared name and no scope: a project package, shown by its id.
      { id: 'app.acme.base', name: 'app.acme.base' },
      { id: 'app.acme.crm', name: 'CRM' },
      { id: 'app.acme.hr', name: 'HR' },
    ]);
  });

  it('leaves out a kernel package the reader keeps and tags', () => {
    expect(
      buildPackageScopeOptions([{ id: 'platform.core', name: 'Core', writable: false, namespace: null, kernel: true }]),
    ).toEqual([]);
  });

  it('never offers a package-less "Local / Custom" scope (ADR-0070 D5 stopgap removed)', () => {
    const ids = optionsOf(ROWS).map((o) => o.id);
    expect(ids).not.toContain('sys_metadata');
    expect(ids.some((id) => !id)).toBe(false);
  });

  it('is empty when only kernel packages exist (no orphan fallback)', () => {
    expect(optionsOf([{ manifest: { id: 'platform.core', scope: 'system' }, writable: false }])).toEqual([]);
    expect(optionsOf([])).toEqual([]);
  });
});
