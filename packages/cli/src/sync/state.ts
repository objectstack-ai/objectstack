// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0171 D7] What a package was at its last sync, per server:
 * `.objectstack/sync/SERVER/ID.json`, which a project's `.gitignore` leaves
 * out. A sync tells a change by comparing against it, and a pull merges
 * from it. Beside it stands the push whose end nobody saw, when there is one.
 */

import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { makeDirectorySync } from '../utils/make-directory.js';
import type { FolderFiles } from './package-source.js';
import type { StoredItem, StoredItems } from './documents.js';

/** The manifest keys a sync carries both ways. The others are fixed when the package is created. */
export const SYNCED_MANIFEST_KEYS = ['name', 'description', 'version', 'dependencies'] as const;

/**
 * The {@link SYNCED_MANIFEST_KEYS} a manifest says something with. An empty
 * text or list says nothing, and is how a key is taken away on a server.
 */
export function syncedManifest(manifest: Record<string, unknown>): Record<string, unknown> {
  const says = (v: unknown): boolean => v !== undefined && v !== null && v !== '' && !(typeof v === 'object' && Object.keys(v).length === 0);
  return Object.fromEntries(SYNCED_MANIFEST_KEYS.filter((key) => says(manifest[key])).map((key) => [key, manifest[key]]));
}

export interface SyncState {
  /** The items as they were stored, each with the version it had, or null where a push sent it and nobody read it since. */
  items: StoredItems;
  /** The {@link SYNCED_MANIFEST_KEYS} the server held. */
  manifest: Record<string, unknown>;
  /** The whole folder at that sync. */
  files: FolderFiles;
  /**
   * The newest entry of the server's metadata history then, where it could be
   * read. A server that does not hold it has another database behind the same
   * address, or an older copy.
   */
  entry?: string;
}

/**
 * A push that nobody saw end: the server restarted under it, or the command was
 * stopped. It is written down before it sends anything, and taken away when
 * its end is known.
 */
export interface UnfinishedPush {
  /** The items it saves as drafts, to publish them in one batch. */
  sent: StoredItems;
  /** What the record says, beside those items, once it went through. Absent when a pull was recorded after it. */
  done?: SyncState;
}

const FORMAT = 1;

interface Written {
  format?: unknown;
  entry?: string;
  manifest: Record<string, unknown>;
  items: Record<string, StoredItem>;
  files: Record<string, string>;
}

const written = ({ entry, manifest, items, files }: SyncState): Written => ({ format: FORMAT, entry, manifest, items: Object.fromEntries(items), files: Object.fromEntries(files) });
const readBack = ({ entry, manifest, items, files }: Written): SyncState => ({ items: new Map(Object.entries(items)), manifest, files: new Map(Object.entries(files)), entry });

/** Puts the text in the file's place whole, so that a command that is stopped leaves the old one. */
function replaceFile(file: string, value: unknown): void {
  makeDirectorySync(dirname(file));
  const next = `${file}.next`;
  writeFileSync(next, `${JSON.stringify(value, null, 1)}\n`);
  renameSync(next, file);
}

/** The folder a server's states are kept in: its address, spelled as a file name. */
export function syncStateFile(projectRoot: string, server: string, id: string): string {
  const url = new URL(server);
  const place = `${url.host}${url.pathname.replace(/\/+$/, '')}`.replace(/[^A-Za-z0-9.-]+/g, '_');
  return join(projectRoot, '.objectstack', 'sync', place, `${id}.json`);
}

export function readSyncState(file: string): SyncState | null {
  if (!existsSync(file)) return null;
  const read = (): Written => {
    try {
      return JSON.parse(readFileSync(file, 'utf8'));
    } catch (error) {
      throw new Error(`The record of the last sync cannot be read (${file}: ${(error as Error).message}). Delete that file to start over.`);
    }
  };
  const state = read();
  if (state?.format !== FORMAT) throw new Error(`The record of the last sync was written by another version of this command (${file}). Delete that file to start over.`);
  return readBack(state);
}

export function writeSyncState(file: string, state: SyncState): void {
  replaceFile(file, written(state));
}

/** Beside the record, and not a record itself: a project that only began a push was not synced. */
const unfinishedFile = (stateFile: string): string => stateFile.replace(/\.json$/, '.unfinished');

/** The push whose end nobody saw, or null. One that cannot be read counts as none: a draft of it is then somebody's. */
export function readUnfinishedPush(stateFile: string): UnfinishedPush | null {
  const file = unfinishedFile(stateFile);
  if (!existsSync(file)) return null;
  try {
    const { format, sent, done } = JSON.parse(readFileSync(file, 'utf8')) as { format: unknown; sent: Record<string, StoredItem>; done?: Written };
    return format === FORMAT ? { sent: new Map(Object.entries(sent)), done: done && readBack(done) } : null;
  } catch {
    return null;
  }
}

/** Write down what a push is about to send, or, with null, that its end is known. */
export function noteUnfinishedPush(stateFile: string, push: UnfinishedPush | null): void {
  if (push) replaceFile(unfinishedFile(stateFile), { format: FORMAT, sent: Object.fromEntries(push.sent), done: push.done && written(push.done) });
  else rmSync(unfinishedFile(stateFile), { force: true });
}

/** Why a command cannot tell which side is newer. */
export const noCommonSync = (elsewhere: boolean): string => `The files and the server both hold this package, they differ, and ${elsewhere
  ? 'the server is not the one of the last sync: it has another database now, or an older copy of that one'
  : 'nobody can tell what changed on which side: no sync is recorded on this machine, and the server does not show its history to this key, which takes `studio.access`'}`;

/** Whose side counts is a person's to say. */
export const NO_COMMON_SYNC_REMEDY = '`os pull --replace` takes the server\'s side, `os push --replace` that of the files.';
