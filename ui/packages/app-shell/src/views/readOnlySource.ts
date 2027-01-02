// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A data source with every write taken away: what a design surface draws real
 * records over (objectstack#46167). The page and view previews of Studio read
 * through it (`metadata-admin/previews/readOnlyCanvasDataSource.ts`), and so
 * does a list of the running app in Design mode (`./designModeRecords.tsx`,
 * objectstack#46419).
 *
 * - a member that reads is the source's own;
 * - an OPTIONAL member that writes is absent. Its presence is the capability
 *   (`DataSource`'s own reading), so a block that asks first (a related list's
 *   Add, an approval's Recall) offers no control it could not honour;
 * - `create`, `update` and `delete`, which the contract requires, reject with
 *   {@link CanvasWriteRefusedError} and send nothing;
 * - `getClient()` hands out the client with only the calls {@link CLIENT_READS}
 *   lists; any other call on it is refused as the three writes are;
 * - any other member of the adapter that the contract does not name and
 *   {@link ADAPTER_READS} does not list is absent.
 *
 * So a member added to the adapter is out of a design surface's reach until it
 * is listed here, and one added to `DataSource` does not compile until
 * {@link CONTRACT_MEMBERS} says which kind it is.
 *
 * ⚠️ What this cannot stop is a block that writes past the data source, with a
 * fetch of its own or through the host's action runner.
 *
 * Apart from the Studio's own reader so that a list page does not load the
 * Studio's text catalog. Internal to app-shell: not exported from the package
 * root.
 */

import type { DataSource } from '@object-ui/types';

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
  'getAuthoredObjectSchema',
]);

/**
 * The client's calls that only read and that a page asks for: a block of the
 * console, a dialog of the record drawer, or a react page's own code. Named by
 * path. A call that is not here is refused, so a new one on the client is out
 * of the canvas's reach until it is listed.
 */
export const CLIENT_READS: ReadonlySet<string> = new Set([
  'data.find',
  'data.get',
  'data.query',
  'data.changeOwnerCascades',
  'data.defaultCompany',
  'data.previewMoveToCompany',
  'meta.getItem',
  'meta.getItems',
  'oauth.authorizedClients.list',
  'oauth.authorizedClients.listForUser',
  'security.describeCompanyCoverage',
  'security.describeEffectiveAccess',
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

type Refuse = () => Promise<never>;

/** `part` of the client at `path`, with only the calls {@link CLIENT_READS} lists. */
function readOnlyClient(part: object, path: string, refuse: Refuse): object {
  const members = new Map<string, unknown>();
  return new Proxy(Object.create(null) as object, {
    get(_target, prop) {
      if (typeof prop !== 'string') return undefined;
      if (members.has(prop)) return members.get(prop);
      const value: unknown = Reflect.get(part, prop, part);
      let member: unknown;
      if (typeof value === 'function') {
        member = CLIENT_READS.has(path + prop) ? (value as (...args: unknown[]) => unknown).bind(part) : refuse;
      } else if (value && typeof value === 'object') {
        member = readOnlyClient(value, `${path}${prop}.`, refuse);
      } else {
        return undefined;
      }
      members.set(prop, member);
      return member;
    },
  });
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

  const refuse: Refuse = () => Promise.reject(new CanvasWriteRefusedError(sentence));
  const clients = new WeakMap<object, object>();
  const getClient = () => {
    const client: unknown = (source as { getClient(): unknown }).getClient();
    if (!client || typeof client !== 'object') return client;
    let readOnly = clients.get(client);
    if (!readOnly) clients.set(client, (readOnly = readOnlyClient(client, '', refuse)));
    return readOnly;
  };
  // Bound once per member, so a reader that keys an effect on a method sees the
  // same function on every access.
  const reads = new Map<string, unknown>();
  const readOnly = new Proxy(Object.create(null) as object, {
    get(_target, prop) {
      if (typeof prop !== 'string') return undefined;
      if (REFUSED_WRITES.has(prop)) return refuse;
      if (prop === 'getClient') return typeof Reflect.get(source, prop, source) === 'function' ? getClient : undefined;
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
