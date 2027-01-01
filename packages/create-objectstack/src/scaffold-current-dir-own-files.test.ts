// Copyright (c) 2026 ObjectStack contributors. Apache-2.0 license.
//
// Scaffolding into the current directory admits files the template does not
// write (scaffold-current-dir-collision.test.ts). The identity move that
// follows the copy — the template's namespace prefix (`biz_` for the Starter's
// app, `blank_` for the Blank) and its package id, onto the project's — must
// then touch only the files the scaffold itself wrote: a person's own source
// under `src/` is left byte-identical, whatever literals it carries, and the
// move's own stale-name check does not read it either (a `biz_` literal there
// is the person's, not a name the scaffold missed).
//
// Runs the real CLI through `tsx` (index.ts calls `program.parse()` on import,
// so it cannot be imported), the no-build pattern the collision test uses.

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PKG_ROOT = path.resolve(HERE, '..');
const REPO_ROOT = path.resolve(PKG_ROOT, '..', '..');
const TSX = path.join(REPO_ROOT, 'node_modules', '.bin', 'tsx');
const INDEX_TS = path.join(PKG_ROOT, 'src', 'index.ts');

// A person's own object, carrying every identity the move rewrites: both
// template namespaces, as a quoted name and as an unquoted key, and both
// template package ids as a key.
const MINE = [
  "export const mine = { name: 'biz_mine', label: 'Mine' };",
  "export const theirs = { name: 'blank_mine', label: 'Theirs' };",
  'export const keyed = { biz_mine: 1, blank_mine: 2 };',
  "export const packages = { 'com.example.starter': { name: 'Sample: Companies & Knowledge' }, 'com.example.blank': { name: 'Blank' } };",
  '',
].join('\n');
const MINE_REL = path.join('src', 'objects', 'mine.object.ts');

let tmp: string;
let projectDir: string;

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'create-objectstack-own-files-'));
  projectDir = path.join(tmp, 'my-app');
  fs.mkdirSync(path.join(projectDir, 'src', 'objects'), { recursive: true });
  fs.writeFileSync(path.join(projectDir, MINE_REL), MINE);
});

afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

function run(template: string) {
  const result = spawnSync(
    TSX,
    [INDEX_TS, '-t', template, '--skip-install', '--skip-skills'],
    { cwd: projectDir, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' } },
  );
  return { status: result.status, out: `${result.stdout}${result.stderr}` };
}

describe("the identity move leaves a person's own files alone", () => {
  for (const [template, ownName] of [
    ['starter', 'company'],
    ['blank', null],
  ] as const) {
    it(`-t ${template}: src/objects/mine.object.ts stays byte-identical`, () => {
      const { status, out } = run(template);

      expect(status, out).toBe(0);
      expect(out).toContain('Environment created!');
      expect(fs.readFileSync(path.join(projectDir, MINE_REL), 'utf8')).toBe(MINE);
      // The move still ran over what the scaffold wrote.
      const config = fs.readFileSync(path.join(projectDir, 'objectstack.config.ts'), 'utf8');
      expect(config).toMatch(/namespace:\s*'my_app'/);
      if (ownName) {
        const written = fs.readFileSync(path.join(projectDir, 'src', 'objects', `${ownName}.object.ts`), 'utf8');
        expect(written).toContain(`name: 'my_app_${ownName}'`);
        expect(written).not.toMatch(/\b(?:biz|blank)_[a-z]/);
      }
      // The Starter's app; a Blank project has none.
      const apps = fs.readdirSync(path.join(projectDir, 'src', 'apps')).filter((f) => f.endsWith('.app.ts'));
      expect(apps).toEqual(template === 'starter' ? ['starter.app.ts'] : []);
      for (const app of apps) {
        expect(fs.readFileSync(path.join(projectDir, 'src', 'apps', app), 'utf8')).not.toMatch(/['"`](?:biz|blank)_[a-z]/);
      }
    }, 30_000);
  }
});
