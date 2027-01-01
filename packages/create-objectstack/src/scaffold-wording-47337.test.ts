// Copyright (c) 2026 ObjectStack contributors. Apache-2.0 license.
//
// What a newcomer reads from `npm create objectstack`: the folder it makes is
// a "project" everywhere ("environment" is a running one), a namespace cut to
// the cap says so on the next line, and the Blank names the list view among
// its first commands, without which `objectstack validate` warns.
//
// Runs the real CLI through `tsx`, as scaffold-description.test.ts does.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  SCAFFOLD_NAMESPACE_MAX_LENGTH,
  isNamespaceShortened,
  sanitizeNamespace,
} from './rewrite-identity.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PKG_ROOT = path.resolve(HERE, '..');
const REPO_ROOT = path.resolve(PKG_ROOT, '..', '..');
const TSX = path.join(REPO_ROOT, 'node_modules', '.bin', 'tsx');
const INDEX_TS = path.join(PKG_ROOT, 'src', 'index.ts');

let tmp: string;
/** `--help`, a Blank whose namespace is cut, and a Starter whose is not. */
let help: string;
let blank: string;
let starter: string;

const run = (...args: string[]) =>
  execFileSync(TSX, [INDEX_TS, ...args], {
    cwd: tmp,
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' },
  });
const readme = (name: string) => fs.readFileSync(path.join(tmp, name, 'README.md'), 'utf8');
/** The line printed right after `Namespace:`. */
const afterNamespace = (out: string) => {
  const lines = out.split('\n');
  return lines[lines.findIndex((l) => l.startsWith('  Namespace:')) + 1];
};

beforeAll(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'create-objectstack-wording-'));
  help = run('--help');
  blank = run('nu-interactive', '-t', 'blank', '--skip-install', '--skip-skills');
  starter = run('my-shop', '-t', 'starter', '--skip-install', '--skip-skills');
}, 60_000);

afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe('the folder is a project', () => {
  it('in the help and in the whole output of a run', () => {
    for (const out of [help, blank, starter]) {
      expect(out).toMatch(/project/i);
      expect(out).not.toMatch(/environment/i);
    }
  });

  it('in the README it writes', () => {
    for (const name of ['nu-interactive', 'my-shop']) {
      const text = readme(name);
      expect(text.slice(0, text.indexOf('\n## ')), name).not.toMatch(/environment/i);
      expect(text, name).not.toMatch(/environment manifest/i);
    }
  });
});

describe('a shortened namespace', () => {
  it('is explained on the next line, with the cap', () => {
    expect(blank).toContain(`  Namespace: ${sanitizeNamespace('nu-interactive')}\n`);
    expect(afterNamespace(blank)).toMatch(/^ {4}shortened: /);
    expect(afterNamespace(blank)).toContain(String(SCAFFOLD_NAMESPACE_MAX_LENGTH));
  });

  it('prints nothing extra when the name fits', () => {
    expect(starter).toContain('  Namespace: my_shop\n');
    expect(afterNamespace(starter)).toMatch(/^ {2}Template:/);
  });

  it.each([
    ['abcdefghijklm', false],
    ['abcdefghijklmn', true],
    // The cut lands on `_`, which is dropped too.
    ['abcdefghijkl-mnop', true],
    ['@acme/very-long-project-name', true],
    ['@a-very-long-scope/crm', false],
    // Lengthened or rewritten, not cut.
    ['sys', false],
    ['x', false],
    ['My-App', false],
  ])('%j: %j', (name, expected) => {
    expect(isNamespaceShortened(name)).toBe(expected);
  });
});

describe('the Blank\'s first commands', () => {
  const order = ['generate object', 'generate app', 'generate view'];

  it('end with the list view, in the README\'s block and in the closing summary', () => {
    const block = readme('nu-interactive').match(/```bash\n((?:npx objectstack generate .*\n)+)```/)?.[1];
    expect(block, 'the README has a block of generate commands').toBeDefined();
    for (const text of [block!, blank]) {
      expect(text.match(/generate (?:object|app|view)(?= )/g)).toEqual(order);
    }
  });
});
