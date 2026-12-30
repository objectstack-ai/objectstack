// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0171 D4] Which server a sync command talks to, with whose key, and the
 * server a project keeps.
 *
 * A project keeps the server of its first sync. Naming another one for a run
 * does not move it: a package that is pushed to production once is still
 * worked on where it was before. A project that was synced before servers were
 * kept has records and no such server: it takes the one its next run goes to
 * without being told. The record holds the address and no key.
 */

import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { isSameControlPlane } from '../utils/active-environment.js';
import { readAuthConfig } from '../utils/auth-config.js';
import { makeDirectorySync } from '../utils/make-directory.js';
import { runtimeInstallTarget } from '../utils/runtime-target.js';

/** Beside the records of each server. A project that commits this folder shares its server with everybody who clones it. */
const projectServerFile = (projectRoot: string): string => join(projectRoot, '.objectstack', 'sync', 'server.json');

/** The server this project keeps, or undefined when it keeps none. */
export function projectServer(projectRoot: string): string | undefined {
  const file = projectServerFile(projectRoot);
  if (!existsSync(file)) return undefined;
  try {
    const { url } = JSON.parse(readFileSync(file, 'utf8')) as { url?: unknown };
    return typeof url === 'string' && url !== '' ? url : undefined;
  } catch {
    return undefined;
  }
}

/** Whether the project holds a record of a sync, with any server. A folder with a dot is the scratch of a run (`session.ts`). */
export function wasSynced(projectRoot: string): boolean {
  const dir = dirname(projectServerFile(projectRoot));
  return existsSync(dir) && readdirSync(dir, { withFileTypes: true })
    .some((place) => place.isDirectory() && place.name !== 'body-maps' && !place.name.startsWith('.') && readdirSync(join(dir, place.name)).some((name) => name.endsWith('.json')));
}

/** Keep `url` for the project when it keeps no server yet. Resolves what it keeps now, and whether that is new. */
export function keepProjectServer(projectRoot: string, url: string): { url: string; isNew: boolean } {
  const kept = projectServer(projectRoot);
  if (kept !== undefined) return { url: kept, isNew: false };
  const file = projectServerFile(projectRoot);
  makeDirectorySync(dirname(file));
  writeFileSync(file, `${JSON.stringify({ url }, null, 2)}\n`);
  return { url, isNew: true };
}

/**
 * The server: the one named, else the project's, else the one `os environments
 * use-runtime` remembered, else the one `os login` signed in to, else the local
 * default. The key: the one passed, else `use-runtime`'s, else the session of
 * `os login`, each of the last two for its own server only. `passedOver` is the
 * server of `use-runtime` when the project's own comes before it.
 */
export async function syncTarget(projectRoot: string, named: { url?: string; token?: string }): Promise<{ url: string; token: string | undefined; passedOver?: string }> {
  const kept = named.url?.trim() ? undefined : projectServer(projectRoot);
  const known = named.url?.trim() || kept;
  const target = await runtimeInstallTarget({ url: known, token: named.token, useStoredToken: true });
  // A file that is not there, or cannot be read, is no sign-in.
  const login = await readAuthConfig().catch(() => undefined);
  const url = known === undefined && !target.rememberedUrl && login?.url ? login.url.replace(/\/+$/, '') : target.url;
  const token = target.token ?? (isSameControlPlane(login?.url, url) ? login?.token : undefined);
  const machine = kept === undefined ? undefined : await runtimeInstallTarget({ useStoredToken: false });
  return { url, token, ...(machine?.rememberedUrl && !isSameControlPlane(machine.url, url) ? { passedOver: machine.url } : {}) };
}
