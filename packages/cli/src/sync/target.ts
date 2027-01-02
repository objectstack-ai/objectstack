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
 *
 * On a developer's machine that server is the project's own, which `os dev`
 * starts on the first free port. `own` marks it: the project then goes where
 * that server listens today, since another project may have the old port.
 */

import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { isSameControlPlane } from '../utils/active-environment.js';
import { readAuthConfig } from '../utils/auth-config.js';
import { makeDirectorySync } from '../utils/make-directory.js';
import { runningServerUrl } from '../utils/runtime-state-file.js';
import { runtimeInstallTarget } from '../utils/runtime-target.js';

/** Beside the records of each server. A project that commits this folder shares its server with everybody who clones it. */
const projectServerFile = (projectRoot: string): string => join(projectRoot, '.objectstack', 'sync', 'server.json');

interface KeptServer {
  url: string;
  /** Set when it is the project's own server, whose port may be another one today. */
  own?: boolean;
}

function keptServer(projectRoot: string): KeptServer | undefined {
  const file = projectServerFile(projectRoot);
  if (!existsSync(file)) return undefined;
  try {
    const { url, own } = JSON.parse(readFileSync(file, 'utf8')) as { url?: unknown; own?: unknown };
    return typeof url === 'string' && url !== '' ? { url, ...(own === true ? { own } : {}) } : undefined;
  } catch {
    return undefined;
  }
}

/** The server this project keeps, or undefined when it keeps none. */
export const projectServer = (projectRoot: string): string | undefined => keptServer(projectRoot)?.url;

/** Whether the project holds a record of a sync, with any server. A folder with a dot is the scratch of a run (`session.ts`). */
export function wasSynced(projectRoot: string): boolean {
  const dir = dirname(projectServerFile(projectRoot));
  return existsSync(dir) && readdirSync(dir, { withFileTypes: true })
    .some((place) => place.isDirectory() && place.name !== 'body-maps' && !place.name.startsWith('.') && readdirSync(join(dir, place.name)).some((name) => name.endsWith('.json')));
}

/** Keep `url` for the project when it keeps no server yet. Resolves what it keeps now, and whether that is new. */
export function keepProjectServer(projectRoot: string, url: string): { url: string; isNew: boolean } {
  const kept = keptServer(projectRoot);
  const next = kept?.url ?? url;
  const own = kept?.own === true || isSameControlPlane(runningServerUrl(projectRoot), next);
  if (!kept || own !== (kept.own === true)) {
    const file = projectServerFile(projectRoot);
    makeDirectorySync(dirname(file));
    writeFileSync(file, `${JSON.stringify({ url: next, ...(own ? { own } : {}) }, null, 2)}\n`);
  }
  return { url: next, isNew: !kept };
}

export interface SyncTarget {
  url: string;
  token: string | undefined;
  /** The address the records of this server are under: for the project's own one, that of the first sync. */
  address: string;
  /** What to say of a server that nobody named for this run. */
  note?: string;
}

/**
 * The server: the one named, else the one the project keeps, else its own when
 * it runs, else the one `os environments use-runtime` remembered, else the one
 * `os login` signed in to, else, for a key that is passed, the local default.
 * The key: the one passed, else `use-runtime`'s, else the session of `os
 * login`, each of the last two for its own server only. Resolves undefined
 * when it comes to the project's own server, and that does not run.
 */
export async function syncTarget(projectRoot: string, named: { url?: string; token?: string }): Promise<SyncTarget | undefined> {
  const given = named.url?.trim() || undefined;
  const kept = keptServer(projectRoot);
  const own = runningServerUrl(projectRoot);
  const known = given ?? (kept && !kept.own ? kept.url : own);
  const target = await runtimeInstallTarget({ url: known, token: named.token, useStoredToken: true });
  // A file that is not there, or cannot be read, is no sign-in.
  const login = await readAuthConfig().catch(() => undefined);
  if (known === undefined && (kept || !(target.rememberedUrl || login?.url || named.token))) return undefined;
  const url = known === undefined && !target.rememberedUrl && login?.url ? login.url.replace(/\/+$/, '') : target.url;
  const token = target.token ?? (isSameControlPlane(login?.url, url) ? login?.token : undefined);
  const machine = given === undefined && known !== undefined ? await runtimeInstallTarget({ useStoredToken: false }) : undefined;
  const note = machine?.rememberedUrl && !isSameControlPlane(machine.url, url)
    ? `This project goes to ${url}, not to ${machine.url}, which \`os environments use-runtime\` remembers. To use that one, name it with --url.`
    : undefined;
  return { url, token, address: kept?.own && isSameControlPlane(url, own) ? kept.url : url, ...(note ? { note } : {}) };
}
