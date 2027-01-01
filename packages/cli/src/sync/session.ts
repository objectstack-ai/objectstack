// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0171 D3, D4] What a sync command settles before it does anything: which
 * package, where its files are, which server, and that both may be synced.
 */

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { Args, Flags } from '@oclif/core';
import ts from 'typescript';
import { isSameControlPlane } from '../utils/active-environment.js';
import { DEFAULT_RUNTIME_INSTALL_URL } from '../utils/runtime-target.js';
import { askYesNo, canAskOnTerminal } from '../utils/terminal-confirm.js';
import { checkHandlerTypes } from '../utils/typecheck-handlers.js';
import { itemKey, sameItem, sameValue, type StoredItem } from './documents.js';
import { makeScripts, type MadeScripts } from './logic.js';
import {
  checkPackageSource, configImportOfPackage, readFolder, readPackageSource, storedSource, type FolderFiles, type PackageSource,
} from './package-source.js';
import { publishRefusals } from './publish-rules.js';
import { SyncServer, isLoopbackAddress, type ServedPackage } from './server.js';
import { PACKAGE_INDEX_FILE, sourceReader, type Finding, type SourceReader } from './source-file.js';
import { SYNCED_TYPES_IN_WORDS } from './synced-types.js';
import { noteUnfinishedPush, readSyncState, readUnfinishedPush, syncStateFile, syncedManifest, writeSyncState, type SyncState, type UnfinishedPush } from './state.js';
import { keepProjectServer, projectServer, syncTarget, wasSynced } from './target.js';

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
    description: `Server URL (default: the server this project keeps, which is the one of its first sync, else the one \`os environments use-runtime\` remembered, else the one \`os login\` signed in to, else ${DEFAULT_RUNTIME_INSTALL_URL})`,
    env: 'OS_RUNTIME_URL',
  }),
  token: Flags.string({
    char: 't',
    description: 'Authentication token issued by that server (an API key). Defaults to the key `os environments use-runtime` remembered or the session of `os login`, when it is of that server',
    env: 'OS_RUNTIME_TOKEN',
  }),
  yes: Flags.boolean({ char: 'y', description: 'Do not ask before writing to a server that is not on this machine', default: false }),
};

/** A package of the project as its files are, checked. */
export interface LocalPackage {
  id: string;
  projectRoot: string;
  packageDir: string;
  reader: SourceReader;
  folder: FolderFiles | null;
  /** The folder's documents, checked; null when there is no folder. */
  source: PackageSource | null;
  /** The same documents as an environment stores them: each `handler` with the script made of it. */
  stored: PackageSource | null;
  made: MadeScripts | null;
}

export interface SyncSession extends LocalPackage {
  server: SyncServer;
  stateFile: string;
  /** The record of the last sync with this address. What counts of it is for {@link lastSync} to say. */
  state: SyncState | null;
  /** A push to this address whose end nobody saw. */
  unfinished: UnfinishedPush | null;
  scratch: string;
  /** Whether this run may name the project's server: its first sync does, and later only a run that was told no server. */
  mayKeep: boolean;
  /** Set when the run has recorded a sync. */
  recorded: boolean;
  /** What to say before the run, when it does not go where `use-runtime` points. */
  passedOver?: string;
}

/** Record what the package was at this sync. */
export function recordSync(session: SyncSession, state: SyncState): void {
  writeSyncState(session.stateFile, state);
  session.recorded = true;
}

/**
 * The record of the last sync, as far as it counts for what the server holds.
 *
 * A push that nobody saw end comes first: when the server holds all that it
 * sent, it went through, and the record is brought up to it. Then a record
 * counts only on the database it was made with. Another one behind the same
 * address, or an older copy, holds older versions, which would pass for
 * changes made on the server: `elsewhere` is set, and there is no record.
 * `unfinished` is the push whose drafts may still be there.
 */
export async function lastSync(session: SyncSession, served: ServedPackage): Promise<{ state: SyncState | null; elsewhere: boolean; unfinished: UnfinishedPush | null }> {
  const { server, stateFile, unfinished } = session;
  const live = (sent: StoredItem): boolean => sameItem(sent.type, sent.body, served.items.get(itemKey(sent))?.body ?? {});
  const wentThrough = unfinished?.done && sameValue(syncedManifest(served.manifest), unfinished.done.manifest) && [...unfinished.sent.values()].every(live);
  const last = wentThrough ? unfinished.done! : session.state;
  if (last?.entry !== undefined && await server.holdsEntry(last.entry) === false) return { state: null, elsewhere: true, unfinished: null };
  if (!wentThrough) return { state: last, elsewhere: false, unfinished };
  const sent = [...unfinished.sent.keys()].map((key) => [key, served.items.get(key)!] as const);
  const state = { ...last!, items: new Map([...last!.items, ...sent]), entry: served.entry };
  recordSync(session, state);
  noteUnfinishedPush(stateFile, null);
  return { state, elsewhere: false, unfinished: null };
}

/** What stops both commands in the files of a package, by file and line. Files are relative to the project. */
export class PackageStop extends SyncStop {
  constructor(message: string, readonly findings: readonly Finding[], note?: string) {
    super(message, [...findings.map(({ file, line, message: said }) => `${file}${line === undefined ? '' : `:${line}`}  ${said}`), ...(note ? [note] : [])]);
  }
}

/** The package's files, read and checked. Needs no server; throws {@link PackageStop} with everything found. */
export async function readLocalPackage(projectRoot: string, id: string): Promise<LocalPackage> {
  const { MANIFEST_ID_PATTERN, isCustomizationPackage } = await import('@objectstack/spec/kernel');
  if (!MANIFEST_ID_PATTERN.test(id) || id.includes('/') || id.includes('\\')) throw new SyncStop(`'${id}' is not a package id. An id looks like 'com.acme.leave'.`);
  if (isCustomizationPackage(id)) {
    throw new SyncStop(`'${id}' holds the changes made to an installed package, so it is not synced on its own.`);
  }
  const reader = await sourceReader();
  const packageDir = join(projectRoot, 'packages', id);
  const fromProject = (file: string): string => relative(projectRoot, file).split('\\').join('/');
  const imported = configImportOfPackage(reader, projectRoot, packageDir);
  if (imported) throw new PackageStop('The project loads this package as code.', [{ ...imported, file: fromProject(imported.file) }]);

  const folder = readFolder(packageDir);
  const source = folder && readPackageSource(reader, id, folder);
  const made = source && await makeScripts(packageDir, source.docs);
  const stored = source && made && storedSource(source, made);
  const local = { id, projectRoot, packageDir, reader, folder, source, stored, made };
  if (stored) refuseFindings(local, await checkPackageSource(stored));
  return local;
}

function refuseFindings({ id }: LocalPackage, findings: readonly Finding[]): void {
  if (findings.length === 0) return;
  throw new PackageStop(`${findings.length === 1 ? 'One thing' : `${findings.length} things`} in packages/${id} cannot be synced:`,
    findings.map((finding) => ({ ...finding, file: `packages/${id}/${finding.file}` })));
}

/** The types of the functions in `logic/`, which bundling leaves unread. A push asks this, a pull does not. */
export function judgeLogicTypes({ id, projectRoot, made }: LocalPackage): void {
  if (!made || made.scripts.size === 0) return;
  const here = (file: string): string => `packages/${id}/${file}`;
  const { refusals, note } = checkHandlerTypes(join(projectRoot, 'objectstack.config.ts'),
    [...made.scripts.values()].map(({ bundled }) => ({ ...bundled, file: here(bundled.file), files: bundled.files.map(here) })));
  if (refusals.length === 0) return;
  // `FILE:LINE: ` is how a refusal of the type check begins.
  throw new PackageStop('The functions in `logic/` do not fit their types:', refusals.map(({ message }) => {
    const [, file, line, said] = /^([^:]+):(\d+): ([^]*)$/.exec(message) ?? [];
    return file === undefined ? { file: here('logic'), message } : { file, line: Number(line), message: said! };
  }), note);
}

/**
 * What `os validate` asks of a project: the files of every syncable package,
 * checked as a push checks them before it looks at a server, then what the
 * server's publish would refuse ({@link publishRefusals}). Resolves the ids it
 * read, and what stops a push, empty when nothing does. A stop on the files
 * themselves carries what is wrong by file and line.
 */
export async function judgeSyncablePackages(projectRoot: string): Promise<{ ids: string[]; stops: Array<{ id: string; stop: SyncStop; findings?: PackageStop['findings'] }> }> {
  const ids = syncablePackages(projectRoot).sort();
  const stops: Awaited<ReturnType<typeof judgeSyncablePackages>>['stops'] = [];
  for (const id of ids) {
    try {
      const local = await readLocalPackage(projectRoot, id);
      judgeLogicTypes(local);
      if (local.stored) refuseFindings(local, await publishRefusals(local.stored, projectRoot));
    } catch (error) {
      if (!(error instanceof SyncStop)) throw error;
      stops.push({ id, stop: error, ...(error instanceof PackageStop ? { findings: error.findings } : {}) });
    }
  }
  return { ids, stops };
}

export async function openSyncSession(projectRoot: string, input: { id?: string; url?: string; token?: string }): Promise<SyncSession> {
  const id = input.id ?? onlySyncablePackage(projectRoot);
  // The files first: what is wrong with them is said without a key.
  const local = await readLocalPackage(projectRoot, id);

  const target = await syncTarget(projectRoot, input);
  if (!/^https?:\/\//.test(target.url) || !URL.canParse(target.url)) throw new SyncStop(`'${target.url}' is not a server address. It starts with http:// or https://.`);
  if (!target.token) {
    throw new SyncStop(`No key for ${target.url}.`, [
      `Sign in with \`os login --url ${target.url} --force\`, or pass an API key of that server with --token or in OS_RUNTIME_TOKEN.`,
      ...(input.url || projectServer(projectRoot) !== target.url ? []
        : [`It is the server this project keeps${target.passedOver ? `, and it comes before ${target.passedOver}, which \`os environments use-runtime\` remembers` : ''}. To use another one, name it with --url.`]),
    ]);
  }
  const stateFile = syncStateFile(projectRoot, target.url, id);
  const passedOver = target.passedOver && `This project goes to ${target.url}, not to ${target.passedOver}, which \`os environments use-runtime\` remembers. To use that one, name it with --url.`;
  return {
    ...local, stateFile,
    server: new SyncServer(target.url, target.token),
    state: readSyncState(stateFile),
    unfinished: readUnfinishedPush(stateFile),
    scratch: join(projectRoot, '.objectstack', 'sync', `.work-${process.pid}`),
    mayKeep: !input.url?.trim() || !wasSynced(projectRoot),
    recorded: false,
    ...(passedOver ? { passedOver } : {}),
  };
}

/** After a run: the project keeps its first server, and a run on another one says so. Resolves the line to print, if any. */
export function settleProjectServer({ projectRoot, server, mayKeep, recorded }: SyncSession): string | undefined {
  // Nothing was synced, for example because somebody answered no.
  if (!recorded || (!mayKeep && projectServer(projectRoot) === undefined)) return undefined;
  const { url, isNew } = keepProjectServer(projectRoot, server.url);
  if (isNew) return `From now on \`os push\` and \`os pull\` of this project go to ${url}, unless --url names another server.`;
  return isSameControlPlane(url, server.url) ? undefined : `Without --url, this project still goes to ${url}.`;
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
    throw new SyncStop(`'${id}' also holds what cannot be synced:`, [
      ...served.others, `A syncable package holds ${SYNCED_TYPES_IN_WORDS} only. Move the rest to another package, or delete it on the server.`,
    ]);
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
export function syncablePackages(projectRoot: string): string[] {
  const dir = join(projectRoot, 'packages');
  return (existsSync(dir) ? readdirSync(dir) : []).filter((name) => {
    const index = join(dir, name, PACKAGE_INDEX_FILE);
    return existsSync(index) && declaresSyncable(readFileSync(index, 'utf8'));
  });
}

/**
 * Whether an `index.ts` holds the key `syncable: true`, however it is laid out.
 * It is read off the syntax tree, so the words in a comment or a string do not
 * count, and a file that is broken elsewhere still counts: the check of the
 * package then says what is wrong with it.
 */
function declaresSyncable(text: string): boolean {
  if (!text.includes('syncable')) return false;
  const declares = (node: ts.Node): boolean => (ts.isPropertyAssignment(node)
    && (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name)) && node.name.text === 'syncable' && node.initializer.kind === ts.SyntaxKind.TrueKeyword)
    || (ts.forEachChild(node, declares) ?? false);
  return declares(ts.createSourceFile(PACKAGE_INDEX_FILE, text, ts.ScriptTarget.Latest));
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
