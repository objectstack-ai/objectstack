// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Release notes at the two author doors (#47808): `os package publish` sends
 * the text of `--note`, or of the file `releaseNotesPath` names, exactly as
 * written, and refuses a broken one before any network call; `os validate`
 * judges the declared file the same way.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// The commands reach these through a dynamic import: their first load is paid
// here, during collection (`pnpm check:test-source-alias`).
import '@objectstack/objectql/core';
import '@objectstack/platform-objects/identity';
import '@objectstack/plugin-security';
import '@objectstack/spec/migrations';
import PackagePublish from '../src/commands/package/publish.js';
import Validate from '../src/commands/validate.js';
import { defineStackSourceFromLiteral, linkSpec } from './helpers/define-stack-fixture.js';

const GOOD = [
  '<!-- notes:administrators en -->', 'Contracts are approved first.', '',
  '<!-- notes:developers en -->', 'Run `os migrate plan`.', '',
  '<!-- notes:administrators zh-Hans', '合同先审批。', '-->', '',
].join('\n');
const EMPTY_PART = '<!-- notes:administrators en -->\n\n<!-- notes:developers en -->\nB\n';
const COMMAND = '<!-- notes:administrators en -->\nRun `os migrate plan`.\n';

describe('release notes at the author doors', () => {
  let dir = '';
  let out: string[] = [];
  let bodies: any[] = [];
  const prevCwd = process.cwd();
  const prevEnv = { url: process.env.OS_CLOUD_URL, key: process.env.OS_CLOUD_API_KEY };

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'release-notes-'));
    await writeFile(join(dir, 'objectstack.json'), JSON.stringify({
      manifest: { id: 'com.acme.crm', name: 'Acme CRM', version: '1.2.0' }, objects: [],
    }));
    linkSpec(dir);
    await writeFile(join(dir, 'objectstack.config.ts'), defineStackSourceFromLiteral(JSON.stringify({
      manifest: { id: 'com.acme.crm', name: 'Acme CRM', namespace: 'crm', version: '1.2.0', type: 'app' },
      objects: [{ name: 'crm_deal', label: 'Deal', sharingModel: 'private', fields: { title: { type: 'text', label: 'Title' } } }],
    })));
    process.chdir(dir);
    process.env.OS_CLOUD_URL = 'http://cloud.test';
    process.env.OS_CLOUD_API_KEY = 'tok_123';
    out = [];
    bodies = [];
    for (const channel of ['log', 'error', 'warn'] as const) {
      vi.spyOn(console, channel).mockImplementation((...args: unknown[]) => { out.push(args.map(String).join(' ')); });
    }
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: any) => {
      bodies.push(JSON.parse(init.body));
      return { ok: true, status: 200, statusText: 'OK', json: async () => ({ success: true, data: { id: 'x', version: '1.2.0', listing_status: 'draft' } }) } as any;
    }));
  });

  afterEach(async () => {
    process.chdir(prevCwd);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    for (const [name, value] of [['OS_CLOUD_URL', prevEnv.url], ['OS_CLOUD_API_KEY', prevEnv.key]] as const) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
    await rm(dir, { recursive: true, force: true });
  });

  async function project(manifest: Record<string, unknown>, files: Record<string, string> = {}) {
    await writeFile(join(dir, 'objectstack.manifest.json'), JSON.stringify(manifest));
    for (const [name, text] of Object.entries(files)) await writeFile(join(dir, name), text);
  }

  /** The exit code: 0 when the command returned. */
  async function exitOf(run: () => Promise<unknown>): Promise<number> {
    try {
      await run();
      return 0;
    } catch (err: any) {
      return err?.oclif?.exit ?? err?.exitCode ?? -1;
    }
  }
  const publish = (...flags: string[]) => exitOf(() => PackagePublish.run([join(dir, 'objectstack.json'), ...flags]));
  const sentNotes = () => bodies.at(-1)?.release_notes;

  describe('os package publish', () => {
    it('sends the file `releaseNotesPath` names, byte for byte', async () => {
      await project({ releaseNotesPath: 'NOTES.md' }, { 'NOTES.md': GOOD });
      expect(await publish()).toBe(0);
      expect(sentNotes()).toBe(GOOD);
    });

    it('`--note` wins over the file, which is then not read', async () => {
      await project({ releaseNotesPath: 'absent.md' });
      expect(await publish('--note', '  ## 6.0.0\n\n`npm i` ')).toBe(0);
      expect(sentNotes()).toBe('  ## 6.0.0\n\n`npm i` ');
    });

    it('sends no notes without the key and without `--note`', async () => {
      await project({});
      expect(await publish()).toBe(0);
      expect('release_notes' in bodies.at(-1)).toBe(false);
    });

    it.each([
      ['a missing file', { releaseNotesPath: 'absent.md' }, {}, 'Cannot read the file'],
      ['an empty file', { releaseNotesPath: 'NOTES.md' }, { 'NOTES.md': ' \n' }, 'The file is empty'],
      ['a path that is no text', { releaseNotesPath: 7 }, {}, 'must be the path of a Markdown file'],
      ['an empty part', { releaseNotesPath: 'NOTES.md' }, { 'NOTES.md': EMPTY_PART }, 'releaseNotesPath (NOTES.md), line 1: The part "administrators en" is empty'],
      ['an empty part behind a byte order mark', { releaseNotesPath: 'NOTES.md' }, { 'NOTES.md': `\uFEFF${EMPTY_PART}` }, 'line 1: The part "administrators en" is empty'],
    ])('refuses %s before any network call', async (_name, manifest, files, message) => {
      await project(manifest, files as Record<string, string>);
      expect(await publish()).toBe(1);
      expect(bodies).toEqual([]);
      expect(out.join('\n')).toContain(message);
    });

    it('judges the text of `--note` too', async () => {
      await project({});
      expect(await publish('--note', EMPTY_PART)).toBe(1);
      expect(bodies).toEqual([]);
      expect(out.join('\n')).toContain('--note, line 1');
    });

    it('warns of a command for administrators, and publishes the text unchanged', async () => {
      await project({ releaseNotesPath: 'NOTES.md' }, { 'NOTES.md': COMMAND });
      expect(await publish()).toBe(0);
      expect(sentNotes()).toBe(COMMAND);
      expect(out.join('\n')).toContain('line 2: The administrators part holds a command');
    });
  });

  describe('os validate', () => {
    async function validate() {
      let printed = '';
      vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: any, ...rest: any[]) => {
        printed += String(chunk);
        rest.find((arg) => typeof arg === 'function')?.();
        return true;
      }) as any);
      const code = await exitOf(() => Validate.run([join(dir, 'objectstack.config.ts'), '--json']));
      const text = printed.includes('{') ? printed : out.join('\n');
      return { code, answer: JSON.parse(text.slice(text.indexOf('{'))) };
    }

    it.each([
      ['no manifest file', null, {}],
      ['a manifest without the key', { readmePath: 'absent.md' }, {}],
      ['a good file', { releaseNotesPath: 'NOTES.md' }, { 'NOTES.md': GOOD }],
    ])('passes %s', async (_name, manifest, files) => {
      if (manifest) await project(manifest, files as Record<string, string>);
      const { code, answer } = await validate();
      expect(code).toBe(0);
      expect(answer.valid).toBe(true);
      expect(answer.warnings.filter((w: any) => String(w.path).startsWith('releaseNotesPath'))).toEqual([]);
    });

    it('refuses a broken file, naming it and the line', async () => {
      await project({ releaseNotesPath: 'NOTES.md' }, { 'NOTES.md': EMPTY_PART });
      const { code, answer } = await validate();
      expect(code).toBe(1);
      expect(answer.errors).toEqual([
        expect.objectContaining({ code: 'empty-part', severity: 'error', path: 'releaseNotesPath (NOTES.md)', line: 1 }),
      ]);
    });

    it('reports a command for administrators as a warning', async () => {
      await project({ releaseNotesPath: 'NOTES.md' }, { 'NOTES.md': COMMAND });
      const { code, answer } = await validate();
      expect(code).toBe(0);
      expect(answer.warnings).toContainEqual(expect.objectContaining({ code: 'command-for-administrators', line: 2 }));
    });
  });
});
