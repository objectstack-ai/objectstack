// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0171 D4] What `os push`, `os pull` and `os sync` do alike: one of them
 * at a time in a project, the files read before a server is asked, and one way
 * to say why it stopped.
 */

import { printError, printHeader, printInfo } from '../utils/format.js';
import { lockProject } from './lock.js';
import { PushStop } from './push.js';
import { SyncStop, connect, openPackage, readLocalPackage, settleProjectServer, type Connection, type LocalPackage, type SyncSession } from './session.js';

export interface SyncCommandInput {
  title: string;
  /** The ids of the packages, for a project. */
  packages: (projectRoot: string) => string[];
  url?: string;
  token?: string;
}

/**
 * Runs one of the commands in the working directory. `work` opens the packages,
 * again when it starts over, and resolves whether it did what it was asked. So
 * does this, and a stop is said and resolves false.
 */
export async function runSyncCommand({ title, packages, url, token }: SyncCommandInput, work: (open: () => Promise<SyncSession[]>) => Promise<boolean>): Promise<boolean> {
  const projectRoot = process.cwd();
  let connection: Connection | undefined;
  let unlock: (() => void) | undefined;
  printHeader(title);
  try {
    const ids = packages(projectRoot);
    unlock = await lockProject(projectRoot, printInfo);
    const done = await work(async () => {
      // The files first: what is wrong with them is said without a key.
      const read: LocalPackage[] = [];
      for (const id of ids) read.push(await readLocalPackage(projectRoot, id));
      const there = connection ??= await connect(projectRoot, { url, token }, printInfo);
      return read.map((local) => openPackage(there, local));
    });
    const line = connection && settleProjectServer(projectRoot, connection);
    if (line) printInfo(line);
    return done;
  } catch (error) {
    printError((error as Error).message);
    const [under, remedy] = error instanceof SyncStop ? [error.details] : error instanceof PushStop ? [error.reasons, error.remedy] : [[]];
    for (const line of under) console.log(`    ${line}`);
    if (remedy) printInfo(remedy);
    return false;
  } finally {
    await connection?.server.signOut();
    unlock?.();
  }
}
