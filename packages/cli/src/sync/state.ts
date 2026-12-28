// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0171 D7] What a package was at its last sync, per server:
 * `.objectstack/sync/SERVER/ID.json`, which a project's `.gitignore` leaves
 * out. Both commands tell a change by comparing against it, and a pull merges
 * from it.
 */

import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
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
  /** The items as they were stored, with the version each had. */
  items: StoredItems;
  /** The {@link SYNCED_MANIFEST_KEYS} the server held. */
  manifest: Record<string, unknown>;
  /** The whole folder at that sync. */
  files: FolderFiles;
}

const FORMAT = 1;

/** The folder a server's states are kept in: its address, spelled as a file name. */
export function syncStateFile(projectRoot: string, server: string, id: string): string {
  const url = new URL(server);
  const place = `${url.host}${url.pathname.replace(/\/+$/, '')}`.replace(/[^A-Za-z0-9.-]+/g, '_');
  return join(projectRoot, '.objectstack', 'sync', place, `${id}.json`);
}

export function readSyncState(file: string): SyncState | null {
  if (!existsSync(file)) return null;
  const read = (): { format?: unknown; items: Record<string, StoredItem>; manifest: Record<string, unknown>; files: Record<string, string> } => {
    try {
      return JSON.parse(readFileSync(file, 'utf8'));
    } catch (error) {
      throw new Error(`The record of the last sync cannot be read (${file}: ${(error as Error).message}). Delete that file to start over.`);
    }
  };
  const state = read();
  if (state?.format !== FORMAT) throw new Error(`The record of the last sync was written by another version of this command (${file}). Delete that file to start over.`);
  return { items: new Map(Object.entries(state.items)), manifest: state.manifest, files: new Map(Object.entries(state.files)) };
}

export function writeSyncState(file: string, state: SyncState): void {
  makeDirectorySync(dirname(file));
  const next = `${file}.next`;
  writeFileSync(next, `${JSON.stringify({ format: FORMAT, manifest: state.manifest, items: Object.fromEntries(state.items), files: Object.fromEntries(state.files) }, null, 1)}\n`);
  renameSync(next, file);
}
