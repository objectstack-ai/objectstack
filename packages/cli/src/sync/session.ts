// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0171 D3, D4] What a sync command settles before it does anything: which
 * package, where its files are, which server, and that both may be synced.
 */

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { Args, Flags } from '@oclif/core';
import { DEFAULT_RUNTIME_INSTALL_URL, runtimeInstallTarget } from '../utils/runtime-target.js';
import { askYesNo, canAskOnTerminal } from '../utils/terminal-confirm.js';
import { makeScripts, type MadeScripts } from './logic.js';
import {
  checkPackageSource, configImportOfPackage, readFolder, readPackageSource, storedSource, type FolderFiles, type PackageSource,
} from './package-source.js';
import { SyncServer, isLoopbackAddress, type ServedPackage } from './server.js';
import { PACKAGE_INDEX_FILE, sourceReader, type Finding, type SourceReader } from './source-file.js';
import { SYNCED_TYPES_IN_WORDS } from './synced-types.js';
import { readSyncState, syncStateFile, type SyncState } from './state.js';

/** A stop with its reason, and the lines that go under it. */
export class SyncStop extends Error {
  constructor(message: string, readonly details: readonly string[] = []) {
    super(message);
  }
}

export const syncArgs = {
  id: Args.string({ description: 'The id of the package, which is the name of its folder in `packages/`. Not needed when the project has one syncable package.' }),
};

export const syncFlags = {
  url: Flags.string({
    char: 'u',
    description: `Server URL (default: the runtime \`os environments use-runtime\` remembered, else ${DEFAULT_RUNTIME_INSTALL_URL})`,
    env: 'OS_RUNTIME_URL',
  }),
  token: Flags.string({
    char: 't',
    description: 'Authentication token issued by that server (an API key). Defaults to the key `os environments use-runtime` remembered, when the URL is that runtime',
    env: 'OS_RUNTIME_TOKEN',
  }),
  yes: Flags.boolean({ char: 'y', description: 'Do not ask before writing to a server that is not on this machine', default: false }),
};

export interface SyncSession {
  id: string;
  projectRoot: string;
  packageDir: string;
  reader: SourceReader;
  server: SyncServer;
  folder: FolderFiles | null;
  /** The folder's documents, checked; null when there is no folder. */
  source: PackageSource | null;
  /** The same documents as an environment stores them: each `handler` with the script made of it. */
  stored: PackageSource | null;
  made: MadeScripts | null;
  stateFile: string;
  state: SyncState | null;
  scratch: string;
}

export async function openSyncSession(projectRoot: string, input: { id?: string; url?: string; token?: string }): Promise<SyncSession> {
  const id = input.id ?? onlySyncablePackage(projectRoot);
  const { MANIFEST_ID_PATTERN, isCustomizationPackage } = await import('@objectstack/spec/kernel');
  if (!MANIFEST_ID_PATTERN.test(id) || id.includes('/') || id.includes('\\')) throw new SyncStop(`'${id}' is not a package id. An id looks like 'com.acme.leave'.`);
  if (isCustomizationPackage(id)) {
    throw new SyncStop(`'${id}' holds the changes made to an installed package, so it is not synced on its own.`);
  }
  const target = await runtimeInstallTarget({ url: input.url, token: input.token, useStoredToken: true });
  if (!/^https?:\/\//.test(target.url) || !URL.canParse(target.url)) throw new SyncStop(`'${target.url}' is not a server address. It starts with http:// or https://.`);
  if (!target.token) {
    throw new SyncStop(`No key for ${target.url}.`, ['Create an API key on that server, then pass it with --token or in OS_RUNTIME_TOKEN, or remember it with `os environments use-runtime`.']);
  }
  const reader = await sourceReader();
  const packageDir = join(projectRoot, 'packages', id);
  const imported = configImportOfPackage(reader, projectRoot, packageDir);
  if (imported) throw new SyncStop('The project loads this package as code.', findingLines([imported], '', projectRoot));

  const folder = readFolder(packageDir);
  const source = folder && readPackageSource(reader, id, folder);
  const made = source && await makeScripts(packageDir, source.docs);
  const stored = source && made && storedSource(source, made);
  if (stored) {
    const findings = await checkPackageSource(stored);
    if (findings.length > 0) {
      throw new SyncStop(`${findings.length === 1 ? 'One thing' : `${findings.length} things`} in packages/${id} cannot be synced:`, findingLines(findings, packageDir, projectRoot));
    }
  }
  const stateFile = syncStateFile(projectRoot, target.url, id);
  return {
    id, projectRoot, packageDir, reader, folder, source, stored, made, stateFile,
    server: new SyncServer(target.url, target.token),
    state: readSyncState(stateFile),
    scratch: join(projectRoot, '.objectstack', 'sync', `.work-${process.pid}`),
  };
}

/** What the server holds of the package, or a stop when it is not one that can be synced, or not all of it can be seen. */
export async function readServed({ id, server }: SyncSession, held: { manifest: Record<string, unknown>; writable: boolean }): Promise<ServedPackage> {
  if (!held.writable) {
    throw new SyncStop(`The server holds '${id}' as a package of its own code or an installed one, which is read-only there. Only a package made in the environment is synced.`);
  }
  if (await server.refusesChanges(id)) {
    throw new SyncStop('This key may not change metadata, so the server leaves out what its owner may not see.', [
      'Use the key of a person who may: one who holds the `manage_metadata` capability, and is the platform operator where several organizations share the server.',
    ]);
  }
  const served = await server.read(id, held.manifest);
  if (served.others.length > 0) {
    throw new SyncStop(`'${id}' also holds ${served.others.join(', ')}. A syncable package holds ${SYNCED_TYPES_IN_WORDS} only. Move the rest to another package first: a permission set, for one, gives its rights on this package's objects from there.`);
  }
  if (served.hidden.length > 0) {
    throw new SyncStop(`'${id}' holds things that the server does not show to you, so whether they changed cannot be told:`, [
      ...served.hidden, 'An item with `requiredPermissions` is shown only to a person who holds all of them: use the key of such a person.',
    ]);
  }
  return served;
}

/** `packages/ID/objects/ticket.object.ts:12  message`, a line each. */
export function findingLines(findings: readonly Finding[], dir: string, projectRoot: string): string[] {
  return findings.map(({ file, line, message }) => `${relative(projectRoot, join(dir, file))}${line === undefined ? '' : `:${line}`}  ${message}`);
}

/** The ids of the project's syncable packages. */
function syncablePackages(projectRoot: string): string[] {
  const dir = join(projectRoot, 'packages');
  return (existsSync(dir) ? readdirSync(dir) : []).filter((name) => {
    const index = join(dir, name, PACKAGE_INDEX_FILE);
    return existsSync(index) && /^\s*syncable:\s*true\b/m.test(readFileSync(index, 'utf8'));
  });
}

/** The objects of the project's syncable packages, for `os generate types`. What cannot be read is left out: `os push` says why. */
export async function objectsOfSyncablePackages(projectRoot: string): Promise<Array<Record<string, unknown>>> {
  const ids = syncablePackages(projectRoot);
  if (ids.length === 0) return [];
  const reader = await sourceReader();
  return ids.flatMap((id) => [...readPackageSource(reader, id, readFolder(join(projectRoot, 'packages', id))!).docs.values()])
    .filter(({ type }) => type === 'object').map(({ value }) => value);
}

/** The one package of the project whose `index.ts` declares the key. */
function onlySyncablePackage(projectRoot: string): string {
  const ids = syncablePackages(projectRoot);
  if (ids.length === 1) return ids[0]!;
  throw new SyncStop(ids.length === 0
    ? 'Which package? This project has no folder in `packages/` that declares `syncable: true`, so name the package by its id.'
    : `Which package? This project has ${ids.length}: ${ids.sort().join(', ')}. Name one by its id.`);
}

/**
 * The yes a command waits for. `always` is for a step that discards something:
 * neither `--yes` nor a local address answers it.
 */
export async function confirmed(question: string, server: SyncServer, { yes, always = false }: { yes: boolean; always?: boolean }): Promise<boolean> {
  if (!always && (yes || isLoopbackAddress(server.url))) return true;
  if (!canAskOnTerminal()) {
    throw new SyncStop(always
      ? 'This step discards something, so it needs a yes on a terminal.'
      : `This writes to ${server.url}, so it needs a yes: run it on a terminal, or pass --yes.`);
  }
  return askYesNo(`${question} [y/N] `);
}
