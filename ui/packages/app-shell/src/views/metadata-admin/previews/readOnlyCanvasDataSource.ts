// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46167 — the data source a page's blocks read through on the
 * Design canvas and in Preview: the canvas's own ({@link useCanvasDataSource})
 * with every write taken away.
 *
 * A record page's blocks read through the data source their record context
 * carries, so the canvas has to carry one for a related list to show the sample
 * record's rows. The same data source is what those blocks write through, and
 * the sample is a real record. Preview has no click-trap, so the data source is
 * where the canvas stops a write:
 *
 * - a member that reads is the canvas source's own;
 * - an OPTIONAL member that writes is absent. Its presence is the capability
 *   (`DataSource`'s own reading), so a block that asks first (a related list's
 *   Add, an approval's Recall) offers no control it could not honour;
 * - `create`, `update` and `delete`, which the contract requires, reject with
 *   {@link CanvasWriteRefusedError} and send nothing;
 * - a member of the adapter that the contract does not name and
 *   {@link ADAPTER_READS} does not list is absent. `getClient()` is one: the
 *   client it hands out writes.
 *
 * So a member added to the adapter is out of the canvas's reach until it is
 * listed here, and one added to `DataSource` does not compile until
 * {@link CONTRACT_MEMBERS} says which kind it is.
 *
 * ⚠️ It covers a page composed of blocks, and only that. An html or react page
 * (`SourcePageEditor`) and an interface list page (`InterfaceListPage`) are
 * drawn by `PagePreview` without it, and still write through the shell's
 * adapter.
 *
 * ⚠️ What this cannot stop is a block that writes past the data source, with a
 * fetch of its own or through the host's action runner.
 * `RecordAttachmentsPanel` (the storage routes) is one, and withholds its own
 * controls in preview mode.
 *
 * Internal to app-shell: not exported from the package root.
 */

import type { DataSource } from '@object-ui/types';
import { t as tr } from '../i18n.js';
import { useCanvasDataSource } from './canvasDataSource.js';

/** What each member of the contract does, every one named. Exported for its test. */
export const CONTRACT_MEMBERS: { readonly [K in keyof DataSource]-?: 'read' | 'write' } = {
  find: 'read',
  findOne: 'read',
  searchAll: 'read',
  aggregate: 'read',
  queryGroupHeaders: 'read',
  queryCommentThreads: 'read',
  getObjectSchema: 'read',
  peekObjectSchema: 'read',
  getObjects: 'read',
  listMetadataItems: 'read',
  listCapabilityCarriers: 'read',
  getView: 'read',
  listViews: 'read',
  listViewOverrides: 'read',
  getApp: 'read',
  getPage: 'read',
  getDataset: 'read',
  getRecordFieldAccess: 'read',
  getRecordPage: 'read',
  prefetchRecordPage: 'read',
  // The browser's own memory of list answers.
  heldListReads: 'read',
  // Hears of writes; makes none.
  onMutation: 'read',
  exportDownload: 'read',
  downloadImportTemplate: 'read',
  getImportJobProgress: 'read',
  getImportJobResults: 'read',
  listImportJobs: 'read',

  create: 'write',
  update: 'write',
  delete: 'write',
  bulk: 'write',
  bulkUpdate: 'write',
  bulkDelete: 'write',
  updateRecords: 'write',
  batchTransaction: 'write',
  // Runs a caller's writes as one announcement.
  batchMutationEvents: 'write',
  restoreRecycleBinEntry: 'write',
  cancelPendingApproval: 'write',
  createView: 'write',
  updateView: 'write',
  deleteView: 'write',
  uploadFile: 'write',
  uploadFiles: 'write',
  importRecords: 'write',
  createImportJob: 'write',
  cancelImportJob: 'write',
  undoImportJob: 'write',
};

/**
 * Reads the adapter offers beside the contract and a page's blocks ask for.
 * Exported for its test.
 */
export const ADAPTER_READS: ReadonlySet<string> = new Set([
  'queryDataset',
  'queryDatasetBatch',
  'getDiscovery',
  'listImportMappings',
]);

/** The writes `DataSource` requires: present, and refused. */
const REFUSED_WRITES: ReadonlySet<string> = new Set(['create', 'update', 'delete']);

/**
 * A write asked for on the canvas. `userMessage` is the sentence the blocks
 * already draw for a refusal marked for people (`declaredUserMessage`).
 */
export class CanvasWriteRefusedError extends Error {
  readonly userMessage: string;

  constructor(sentence: string) {
    super(sentence);
    this.name = 'CanvasWriteRefusedError';
    this.userMessage = sentence;
  }
}

/**
 * One read-only source per source and sentence, kept outside React so its
 * identity follows the source it wraps (ui/AGENTS.md #10): the blocks key their
 * reads on the data source they are handed.
 */
const readOnlySources = new WeakMap<object, Map<string, DataSource>>();

/** `source` with its writes taken away; a refused one says `sentence`. */
export function readOnlyCanvasSource(source: object, sentence: string): DataSource {
  let bySentence = readOnlySources.get(source);
  if (!bySentence) {
    bySentence = new Map();
    readOnlySources.set(source, bySentence);
  }
  const held = bySentence.get(sentence);
  if (held) return held;

  const refuse = () => Promise.reject(new CanvasWriteRefusedError(sentence));
  // Bound once per member, so a reader that keys an effect on a method sees the
  // same function on every access.
  const reads = new Map<string, unknown>();
  const readOnly = new Proxy(Object.create(null) as object, {
    get(_target, prop) {
      if (typeof prop !== 'string') return undefined;
      if (REFUSED_WRITES.has(prop)) return refuse;
      const readable = Object.prototype.hasOwnProperty.call(CONTRACT_MEMBERS, prop)
        ? CONTRACT_MEMBERS[prop as keyof DataSource] === 'read'
        : ADAPTER_READS.has(prop);
      if (!readable) return undefined;
      if (reads.has(prop)) return reads.get(prop);
      const value: unknown = Reflect.get(source, prop, source);
      if (typeof value !== 'function') return value;
      const read = (value as (...args: unknown[]) => unknown).bind(source);
      reads.set(prop, read);
      return read;
    },
  }) as DataSource;
  bySentence.set(sentence, readOnly);
  return readOnly;
}

/**
 * The data source of a page's Design canvas and Preview (see the file header).
 * `undefined` with no adapter mounted, where the blocks draw what they draw
 * without one.
 */
export function useReadOnlyCanvasDataSource(locale: string | undefined): DataSource | undefined {
  const source = useCanvasDataSource();
  if (!source || typeof source !== 'object') return undefined;
  // The Studio form preview's own sentence: the draft is what is drawn, and
  // nothing is saved from it.
  return readOnlyCanvasSource(source, tr('engine.studio.data.form.draftChipTitle', locale));
}
