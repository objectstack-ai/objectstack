// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * One sync command at a time in a project: two of them would write the same
 * files and the same record of the last sync. An AI agent and a person, or two
 * agents, start them without knowing of each other.
 */

import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { makeDirectorySync } from '../utils/make-directory.js';
import { processAlive } from '../utils/process-alive.js';
import { SyncStop } from './session.js';

/** How long a command waits for the one before it, in milliseconds. */
const PATIENCE = 60_000;

/** Waits until no other sync command runs in the project. Resolves what ends this one's turn. */
export async function lockProject(projectRoot: string, say: (line: string) => void, patience = PATIENCE): Promise<() => void> {
  const file = join(projectRoot, '.objectstack', 'sync', '.lock');
  makeDirectorySync(dirname(file));
  let since: number | undefined;
  for (;;) {
    try {
      writeFileSync(file, String(process.pid), { flag: 'wx' });
      return () => rmSync(file, { force: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
    const holder = holderOf(file);
    if (holder === undefined) continue;
    if (!processAlive(holder)) {
      // It was stopped before it could take the file away.
      rmSync(file, { force: true });
      continue;
    }
    if (since === undefined) {
      since = Date.now();
      say(`Another sync of this project is running (process ${holder}). This one starts when it has ended.`);
    }
    if (Date.now() - since >= patience) {
      throw new SyncStop(`Another sync of this project is still running (process ${holder}).`, [
        `Run this again when it has ended. If that process is something else, delete ${relative(projectRoot, file)}.`,
      ]);
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

/** The process a lock names, or undefined when the lock is gone by now. */
function holderOf(file: string): number | undefined {
  try {
    return Number(readFileSync(file, 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}
