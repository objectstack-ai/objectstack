// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#41797, ADR-0168 R1, permission-set half] Nothing outside the security
 * catalog module reads a registry `permission` item's CONTENT to decide what
 * the set grants.
 *
 * Since a customer can adjust an app's permission set (`permission_extension`,
 * ADR-0168 D3.3), the set authorization enforces is the app's definition as
 * its pair's row changes it — composed in one place, the catalog
 * (`createSecurityCatalogReader`, `@objectstack/core`). A reader left on the
 * registry's raw item enforces, or shows, a set authorization does not.
 *
 * The scan reads every non-test source file of the packages that read the
 * security catalog, for a registry read of a `permission` item
 * (`getItem` / `listItems` / `getPackageScopedItem` / `getArtifactItem` /
 * `getEnvironmentScopedItem` with the literal type). Each remaining hit is
 * listed below with why it is not an authorization read of the set's
 * content; a new hit reddens here until it reads through the catalog or is
 * listed with its reason.
 */

import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SECURITY_CATALOG_ECHO_TYPES } from './security-catalog-echo.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '../../../..');
/** The walked roots, each declared for this package's tests in the cross-package input roster. */
const CORE_SRC = resolve(HERE, '../../../core/src');
const REST_SRC = resolve(HERE, '../../../rest/src');
const RUNTIME_SRC = resolve(HERE, '../../../runtime/src');
const METADATA_PROTOCOL_SRC = resolve(HERE, '../../../metadata-protocol/src');
const PLUGINS = resolve(HERE, '../..');
const ROOTS = [CORE_SRC, REST_SRC, RUNTIME_SRC, METADATA_PROTOCOL_SRC, PLUGINS];

const REGISTRY_PERMISSION_READ =
  /\b(getItem|listItems|getPackageScopedItem|getArtifactItem|getEnvironmentScopedItem)\(\s*['"]permission['"]/;

/** Each remaining reader, and why it is not an authorization read of a set's content. */
const NOT_A_CONTENT_READING: Record<string, string> = {
  'packages/core/src/security/security-catalog.ts':
    'the catalog itself: the one module that composes the app\'s set with its pair\'s permission_extension',
  'packages/metadata-protocol/src/protocol-permission-extension-item.ts':
    'the permission_extension item door asking whether the base package ships the target set, and whether the body '
    + 'composed with it holds the set\'s own shape (a write refused before it is stored; nothing is served or enforced)',
  'packages/runtime/src/domains/permission-set-adjustment.ts':
    'the permission-set adjustment door reading the set as its app ships it, the base the stored difference is '
    + 'worked out against (#41798 scope 2: never the served read); the row it derives is written through the '
    + 'permission_extension item doors, and nothing is served or enforced from this read',
  'packages/runtime/src/domains/package-access-census.ts':
    'the package access census door (#41806) reading which package holds a set name and the set\'s label, to name '
    + 'the app\'s sets an outside position references before a disable or uninstall; the adjustments themselves are '
    + 'classified from the pair\'s rows, and nothing is served as the set\'s content or enforced from this read',
  'packages/plugins/plugin-security/src/stored-permission-set-package-backfill.ts':
    'which package HOLDS a name, to stamp a stored grant\'s package column (ADR-0150 D8); no content is read',
  'packages/plugins/plugin-security/src/packaged-permission-set-lock.ts':
    'which package DECLARES a name, for the packaged-set write lock; no content is read',
  'packages/plugins/plugin-security/src/stored-permission-set-package-stamp.ts':
    'whether an environment holder of the name exists, for a grant\'s package stamp; no content is read',
};

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist' || name === '__tests__') continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) sourceFiles(path, out);
    else if (/\.tsx?$/.test(name) && !/\.(test|spec)\.tsx?$/.test(name) && !/\.testkit\.ts$/.test(name)) out.push(path);
  }
  return out;
}

/** Hit lines of `file`, comments left out. */
function hits(file: string): string[] {
  return readFileSync(file, 'utf8').split('\n')
    .filter((line) => !/^\s*(\*|\/\/|\/\*)/.test(line))
    .filter((line) => REGISTRY_PERMISSION_READ.test(line));
}

describe('ADR-0168 R1 — a permission set\'s content is read for authorization through the security catalog only', () => {
  const found = new Map<string, string[]>();
  for (const dir of ROOTS) {
    for (const file of sourceFiles(dir)) {
      const lines = hits(file);
      if (lines.length > 0) found.set(relative(REPO, file).split('\\').join('/'), lines);
    }
  }

  it('every registry read of a `permission` item is listed with its reason', () => {
    const unlisted = [...found.keys()].filter((f) => !(f in NOT_A_CONTENT_READING));
    expect(unlisted, 'read the set through the security catalog (@objectstack/core), or list the file with why it is not a content reading')
      .toEqual([]);
  });

  it('every listed reader still reads it (the list shrinks when one moves)', () => {
    expect(Object.keys(NOT_A_CONTENT_READING).filter((f) => !found.has(f))).toEqual([]);
  });

  it('the scan sees the readers it must (positive control)', () => {
    expect(found.has('packages/core/src/security/security-catalog.ts')).toBe(true);
    expect(REGISTRY_PERMISSION_READ.test("const set = registry.getItem('permission', name);")).toBe(true);
    expect(REGISTRY_PERMISSION_READ.test("registry.listItems('permission_extension')")).toBe(false);
  });

  it('[design §6.2 row 21] the catalog echo echoes stored overlays of its two types only, never a permission_extension row', () => {
    expect([...SECURITY_CATALOG_ECHO_TYPES]).toEqual(['permission', 'position']);
  });
});
