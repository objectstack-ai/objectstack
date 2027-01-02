// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** One sync command at a time in a project (#47779). */
import { afterAll, beforeEach, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lockProject } from './lock.js';

const root = mkdtempSync(join(tmpdir(), 'os-sync-lock-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

let project: string;
let lock: string;
let said: string[];
let made = 0;
beforeEach(() => {
  project = join(root, String(made++));
  lock = join(project, '.objectstack', 'sync', '.lock');
  mkdirSync(join(project, '.objectstack', 'sync'), { recursive: true });
  said = [];
});
const say = (line: string): void => void said.push(line);

it('waits for the one that runs, says so once, and has its turn when that ends', async () => {
  const end = await lockProject(project, say);
  setTimeout(end, 500);
  const began = Date.now();
  const endSecond = await lockProject(project, say);
  expect(Date.now() - began).toBeGreaterThanOrEqual(450);
  expect(said).toEqual([`Another sync of this project is running (process ${process.pid}). This one starts when it has ended.`]);
  endSecond();
  expect(existsSync(lock)).toBe(false);
});

it('takes the turn of one that was killed', async () => {
  const { pid } = spawnSync(process.execPath, ['-e', '']);
  writeFileSync(lock, String(pid));
  await lockProject(project, say);
  expect(readFileSync(lock, 'utf8')).toBe(String(process.pid));
  expect(said).toEqual([]);
});

it('gives up on one that does not end, and leaves its lock', async () => {
  await lockProject(project, say);
  await expect(lockProject(project, say, 300)).rejects.toMatchObject({
    message: `Another sync of this project is still running (process ${process.pid}).`,
    details: [`Run this again when it has ended. If that process is something else, delete ${join('.objectstack', 'sync', '.lock')}.`],
  });
  expect(existsSync(lock)).toBe(true);
});
