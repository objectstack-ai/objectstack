// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The integration half of `os build`'s local-customization notice: the read
// against a real SQLite file, the shape `os dev` leaves in
// `.objectstack/data/objectstack.db` (a `sys_metadata` row per stored item,
// keyed by `package_id`). The pure half is `local-customizations.test.ts`.

import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
// Loaded here, at module top, so no clocked test pays the runtime graph's first
// load inside its window: `readLocalCustomizations` imports it lazily.
import '@objectstack/runtime';
import { readCustomizationsFromSqlite, readLocalCustomizations } from './local-customizations.js';

const dirs: string[] = [];
function tempProject(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'os-local-customizations-db-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

function devDatabase(root: string, rows: Array<[type: string, name: string, packageId: string | null]>): string {
  const file = path.join(root, '.objectstack', 'data', 'objectstack.db');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.exec('CREATE TABLE sys_metadata (id TEXT PRIMARY KEY, type TEXT, name TEXT, package_id TEXT, state TEXT)');
  const insert = db.prepare('INSERT INTO sys_metadata (id, type, name, package_id, state) VALUES (?, ?, ?, ?, ?)');
  rows.forEach(([type, name, packageId], i) => insert.run(`m${i}`, type, name, packageId, 'active'));
  db.close();
  return file;
}

/** The artifact `os build` wrote for a project whose `src/` registers `com.example.app`. */
const ARTIFACT = { manifest: { id: 'com.example.app', name: 'app', version: '1.0.0' } };

describe('reading the stored packages of the dev database the build does not carry', () => {
  it('counts a package built in Studio beside the `.custom` pairs, per package', async () => {
    const root = tempProject();
    // The shape Studio's "new package" door leaves: an app and an object under
    // a package id of its own, with no `.custom` suffix.
    const file = devDatabase(root, [
      ['app', 'shebei_bao_xiu', 'com.default.shebei-bao-xiu'],
      ['object', 'shebei_bao_xiu_bao_xiu_gong_dan', 'com.default.shebei-bao-xiu'],
      ['view', 'asset_list', 'com.example.app.custom'],
      ['dashboard', 'ops', 'com.example.app.custom'],
      ['view', 'lead_list', 'com.vendor.crm.custom'],
    ]);

    const reading = await readLocalCustomizations({ projectRoot: root, artifact: ARTIFACT, env: {} });
    expect(reading).toEqual({
      status: 'found',
      filename: file,
      packages: [
        { id: 'com.default.shebei-bao-xiu', items: 2 },
        { id: 'com.example.app.custom', items: 2 },
        { id: 'com.vendor.crm.custom', items: 1 },
      ],
    });
  });

  it('leaves out every package the artifact carries, and rows bound to no package', async () => {
    const root = tempProject();
    const file = devDatabase(root, [
      ['view', 'carried', 'com.example.app'],
      ['view', 'carried_too', 'com.example.second'],
      ['view', 'packageless', null],
      ['view', 'blank', ''],
      ['view', 'left_behind', 'com.example.app.custom'],
    ]);
    const artifact = {
      manifest: { id: 'com.example.app', name: 'app', version: '1.0.0' },
      packages: [
        { manifest: { id: 'com.example.app', name: 'app', version: '1.0.0', type: 'app' } },
        { manifest: { id: 'com.example.second', name: 'second', version: '1.0.0', type: 'app' } },
      ],
    };
    const reading = await readLocalCustomizations({ projectRoot: root, artifact, env: {} });
    expect(reading).toEqual({ status: 'found', filename: file, packages: [{ id: 'com.example.app.custom', items: 1 }] });
  });

  it('answers unknown, never a list holding the build\'s own packages, when the artifact\'s packages cannot be read', async () => {
    const root = tempProject();
    const file = devDatabase(root, [['view', 'own', 'com.example.app']]);
    const reading = await readLocalCustomizations({ projectRoot: root, artifact: { packages: null }, env: {} });
    expect(reading).toMatchObject({ status: 'unknown', filename: file });
  });

  it('answers none for a database holding only what the artifact carries, or not yet booted into tables', async () => {
    const root = tempProject();
    const file = devDatabase(root, [['view', 'own', 'com.example.app'], ['view', 'packageless', null]]);
    expect(await readCustomizationsFromSqlite(file, ['com.example.app'])).toEqual({ status: 'none', filename: file });

    const empty = path.join(tempProject(), 'empty.db');
    new Database(empty).close();
    expect(await readCustomizationsFromSqlite(empty, [])).toEqual({ status: 'none', filename: empty });
  });

  it('opens the file read-only: it is byte-identical after the read', async () => {
    const root = tempProject();
    const file = devDatabase(root, [['view', 'asset_list', 'com.example.app.custom']]);
    const before = fs.readFileSync(file);
    await readCustomizationsFromSqlite(file, []);
    expect(fs.readFileSync(file).equals(before)).toBe(true);
  });

  it('answers unknown, with the reason, for a file that is not a database', async () => {
    const file = path.join(tempProject(), 'objectstack.db');
    fs.writeFileSync(file, 'not a sqlite database, just text that is long enough to have a header'.repeat(10));
    const reading = await readCustomizationsFromSqlite(file, []);
    expect(reading.status).toBe('unknown');
    expect(reading).toMatchObject({ filename: file });
  });

  it('follows OS_DATABASE_URL to the file `os dev` would open', async () => {
    const root = tempProject();
    const elsewhere = devDatabase(tempProject(), [['view', 'v', 'com.example.app.custom']]);
    const reading = await readLocalCustomizations({
      projectRoot: root,
      artifact: ARTIFACT,
      env: { OS_DATABASE_URL: `file:${elsewhere}` },
    });
    expect(reading).toMatchObject({ status: 'found', filename: elsewhere });
  });
});
