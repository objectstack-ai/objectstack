// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38660] Adapters, sources and enablement: the bodies of `settleEnablement`,
 * `registerAdapter`, `getAdapter`, `adapterIdFor`, `boundAdapterId`,
 * `refuseUnplacedSource`, `reportUnmountedAdapters`, `listAdapters`,
 * `registerSource`, `registerMetadataSource`, `metadataSources`,
 * `onSourcesChanged`, `sourcesChanged`, `unregisterSource`, `dropMetadataSource`,
 * `forget`, `listSources`, `describeSources`, `getSource`, `describeSource`,
 * `handed`, `handedSources`, `adapterLabel`, `faceOfKey`, `requireEntry`, moved
 * out of `knowledge-service.ts` whole. `reportUnsupportedRetrieval`, `describeRetrieval` and
 * the registration refusal beside them were written here (#38692 phase 1a), the
 * retrieval-mode counterparts of `reportUnmountedAdapters` and
 * `refuseUnplacedSource`.
 *
 * A MOVE, not a redesign. Each function below is the body of the
 * `KnowledgeService` member of the same name as it stood, re-indented one
 * level and otherwise unedited (a line inside a string or template literal
 * keeps its bytes). The member stays on the class as a one-call stub with its
 * signature, so the published declaration, an instance spy and a subclass
 * override are what they were; the class imports this module as
 * `KnowledgeSourcesFacet`. A public member keeps its docblock on the class, the
 * contract; a private member's docblock moved here with its body. The state
 * stays on `KnowledgeService`.
 *
 * A body reaches the service through `this`, typed as the part of
 * {@link KnowledgeSourcesHost} it reads: the stub hands it the host the class's static
 * block builds once per service (`knowledge-service-host.ts`), whose methods call the
 * service at call time and whose fields are getters (and a setter for a field
 * a body assigns). A body that reads nothing of the service is called without
 * one. The module imports `knowledge-service.ts` for types only, so the two
 * form no evaluation cycle. `index.ts` re-exports nothing from this module.
 */

import type { IKnowledgeAdapter } from '@objectstack/spec/contracts';
import type { KnowledgeSource } from '@objectstack/spec/ai';
import {
  type KnowledgeSourceEntry,
  type KnowledgeSourceHolder,
  codedError,
  packageIdOfItem,
  parseKnowledgeSource,
} from './knowledge-source-registry.js';
import {
  type KnowledgeHeldReading,
  type KnowledgeSourceDescription,
  UNMOUNTED_ADAPTER_CODE,
  describeEntry,
  describeName,
  errorText,
  noAdapterMountedError,
  operatorText,
  unmountedAdapterError,
  unplacedSourceError,
} from './knowledge-service-top-level.js';
import type { KnowledgeService } from './knowledge-service.js';
import {
  type KnowledgeRetrievalReading,
  RETRIEVAL_UNSUPPORTED_CODE,
  readRetrieval,
  resolveRetrievalMode,
  retrievalRefusalText,
} from './knowledge-retrieval-mode.js';
import { syncStateLabelsOf } from './knowledge-sync-state-labels.js';

/**
 * The `KnowledgeService` members the bodies in this module read: every one
 * of them, and no other. Each is typed AS the class member (an indexed
 * access on the class), so a change to a member's type on the class is a change
 * here too, and a name the class does not have does not compile. `readonly`
 * members are methods and fields no body here assigns; the others are fields a
 * body here assigns.
 */
export interface KnowledgeSourcesHost {
  readonly adapterIdFor: KnowledgeService['adapterIdFor'];
  readonly adapterLabel: KnowledgeService['adapterLabel'];
  readonly adapters: KnowledgeService['adapters'];
  readonly boundAdapterId: KnowledgeService['boundAdapterId'];
  readonly builds: KnowledgeService['builds'];
  readonly cancelPendingReconcile: KnowledgeService['cancelPendingReconcile'];
  readonly describeSources: KnowledgeService['describeSources'];
  enablementPending: KnowledgeService['enablementPending'];
  readonly enablementWaiters: KnowledgeService['enablementWaiters'];
  readonly forget: KnowledgeService['forget'];
  held: KnowledgeService['held'];
  readonly label: KnowledgeService['label'];
  readonly listAdapters: KnowledgeService['listAdapters'];
  readonly options: KnowledgeService['options'];
  readonly pendingReconciles: KnowledgeService['pendingReconciles'];
  readonly reconcileUnlistedReported: KnowledgeService['reconcileUnlistedReported'];
  readonly refuseUnplacedSource: KnowledgeService['refuseUnplacedSource'];
  readonly registry: KnowledgeService['registry'];
  readonly sourceListeners: KnowledgeService['sourceListeners'];
  readonly sourcesChanged: KnowledgeService['sourcesChanged'];
  readonly syncStateWriteFailed: KnowledgeService['syncStateWriteFailed'];
  readonly whereUnenforceableReported: KnowledgeService['whereUnenforceableReported'];
}

/** The body of {@link KnowledgeService.settleEnablement}; the member's docblock there is its contract. */
export function settleEnablement(
  this: Pick<
    KnowledgeSourcesHost,
    'cancelPendingReconcile' | 'enablementPending' | 'enablementWaiters' | 'held' | 'pendingReconciles'
  >,
  held: KnowledgeHeldReading | undefined,
): void {
  this.enablementPending = false;
  this.held = held;
  // [#38479] The record syncs that waited for this reading go on now: held,
  // each completes without a sync; enabled, each runs.
  for (const wake of this.enablementWaiters.splice(0)) wake(true);
  if (!held) return;
  for (const key of [...this.pendingReconciles.keys()]) this.cancelPendingReconcile(key);
}

/** The body of {@link KnowledgeService.registerAdapter}; the member's docblock there is its contract. */
export function registerAdapter(
  this: Pick<KnowledgeSourcesHost, 'adapters' | 'options'>,
  id: string,
  adapter: IKnowledgeAdapter,
): void {
  this.adapters.set(id, adapter);
  this.options.logger?.info?.(`[knowledge] adapter registered: ${id}`);
}

/** The body of {@link KnowledgeService.getAdapter}; the member's docblock there is its contract. */
export function getAdapter(this: Pick<KnowledgeSourcesHost, 'adapters' | 'listAdapters'>, id: string): IKnowledgeAdapter {
  const adapter = this.adapters.get(id);
  if (!adapter) throw unmountedAdapterError(id, this.listAdapters());
  return adapter;
}

/** The body of {@link KnowledgeService.adapterIdFor}; the member's docblock there is its contract. */
export function adapterIdFor(
  this: Pick<KnowledgeSourcesHost, 'adapters' | 'label' | 'listAdapters' | 'options'>,
  source: KnowledgeSource,
): string {
  if (source.adapter !== undefined) return source.adapter;
  const deployment = this.options.deploymentAdapter;
  if (deployment !== undefined && this.adapters.has(deployment)) return deployment;
  const registered = this.listAdapters();
  if (registered.length === 1) return registered[0]!;
  if (registered.length === 0) throw noAdapterMountedError(this.label(source), deployment);
  throw unplacedSourceError(this.label(source), registered);
}

/** The body of {@link KnowledgeService.boundAdapterId}; the member's docblock there is its contract. */
export function boundAdapterId(
  this: Pick<KnowledgeSourcesHost, 'adapterIdFor'>,
  source: KnowledgeSource,
): string | undefined {
  try {
    return this.adapterIdFor(source);
  } catch {
    return undefined;
  }
}

/**
 * Refuse, at registration, a source that names no adapter where the answer
 * cannot become one: several adapters are registered and the runtime marked
 * none the deployment's (ADR-0161 K4 ◆). With a mark, or with one adapter
 * or none registered yet, the source is taken and placed where it is used:
 * a store registers in its own `start()`, after a source registered at
 * `init()`, so "none yet" is no verdict (AGENTS.md, startup registry reads).
 */
export function refuseUnplacedSource(
  this: Pick<KnowledgeSourcesHost, 'listAdapters' | 'options'>,
  source: KnowledgeSource,
  door: string,
): void {
  if (source.adapter !== undefined || this.options.deploymentAdapter !== undefined) return;
  const registered = this.listAdapters();
  if (registered.length < 2) return;
  throw unplacedSourceError(source.name, registered, ` ${door} did not register it.`);
}

/** The body of {@link KnowledgeService.reportUnmountedAdapters}; the member's docblock there is its contract. */
export function reportUnmountedAdapters(
  this: Pick<KnowledgeSourcesHost, 'adapterIdFor' | 'adapters' | 'describeSources' | 'listAdapters' | 'options'>,
): string[] {
  const mounted = this.listAdapters();
  const named: string[] = [];
  for (const { id, source } of this.describeSources()) {
    if (source.adapter === undefined) {
      // [ADR-0161 K4 ◆] A source that names no adapter, which this boot
      // cannot place: no adapter at all, or several and none the deployment's.
      try {
        this.adapterIdFor(source);
      } catch (err) {
        this.options.logger?.error?.(`${errorText(err)} Indexing and searching it answer that refusal.`);
        named.push(id);
      }
      continue;
    }
    if (this.adapters.has(source.adapter)) continue;
    this.options.logger?.error?.(
      `[knowledge] source '${id}' names adapter '${source.adapter}', which is not mounted ` +
        `(mounted: ${mounted.length === 0 ? 'none' : mounted.join(', ')}). Indexing and searching it answer ` +
        `${UNMOUNTED_ADAPTER_CODE} until its adapter is one of those, or the '${source.adapter}' store is mounted.`,
    );
    named.push(id);
  }
  return named;
}

/**
 * Refuse, at registration in code, a source that declares a retrieval mode its
 * adapter does not run (#38692 phase 1a, refusal point 2) — only when that
 * adapter already resolves: a store registers in its own `start()`, after a
 * source registered at `init()`, so "not registered yet" is no verdict
 * (AGENTS.md, startup registry reads). The boot's reading
 * ({@link reportUnsupportedRetrieval}) and every search hold the rest.
 *
 * The code door alone: a published `knowledge_source` item (a package
 * install, the stack's `knowledgeSources`, a peer's write) meets no save, and
 * the loader always runs after every store has started, so a refusal there
 * would drop the item whole. It is registered and indexed as any other, and
 * points 3 and 4 hold it: named at `error` after boot, refused on every
 * search.
 */
function refuseUnsupportedRetrieval(
  this: Pick<KnowledgeSourcesHost, 'adapters' | 'boundAdapterId'>,
  source: KnowledgeSource,
  door: string,
): void {
  if (source.source?.retrieval?.mode === undefined) return;
  const adapterId = this.boundAdapterId(source);
  const adapter = adapterId === undefined ? undefined : this.adapters.get(adapterId);
  if (adapterId === undefined || adapter === undefined) return;
  const resolved = resolveRetrievalMode(source, adapter);
  if (!resolved.refused) return;
  throw codedError(
    'VALIDATION_ERROR',
    400,
    `[knowledge] ${door} refused source '${source.name}': ${retrievalRefusalText(adapterId, resolved.declared, adapter)}`,
  );
}

/** The body of {@link KnowledgeService.reportUnsupportedRetrieval}; the member's docblock there is its contract. */
export function reportUnsupportedRetrieval(
  this: Pick<KnowledgeSourcesHost, 'adapters' | 'boundAdapterId' | 'describeSources' | 'options'>,
): string[] {
  const named: string[] = [];
  for (const { id, source } of this.describeSources()) {
    if (source.source?.retrieval?.mode === undefined) continue;
    // A source this boot cannot place, or whose adapter is not mounted, is
    // named by `reportUnmountedAdapters`; its mode has no adapter to read.
    const adapterId = this.boundAdapterId(source);
    const adapter = adapterId === undefined ? undefined : this.adapters.get(adapterId);
    if (adapterId === undefined || adapter === undefined) continue;
    const resolved = resolveRetrievalMode(source, adapter);
    if (!resolved.refused) continue;
    this.options.logger?.error?.(
      `[knowledge] source '${id}' is not searched: ${retrievalRefusalText(adapterId, resolved.declared, adapter)} ` +
        `Every search of it answers ${RETRIEVAL_UNSUPPORTED_CODE} until then; it is still indexed.`,
    );
    named.push(id);
  }
  return named;
}

/** The body of {@link KnowledgeService.describeRetrieval}; the member's docblock there is its contract. */
export function describeRetrieval(
  this: Pick<KnowledgeSourcesHost, 'adapters' | 'boundAdapterId'>,
  source: KnowledgeSource,
): KnowledgeRetrievalReading | undefined {
  const adapterId = this.boundAdapterId(source);
  const adapter = adapterId === undefined ? undefined : this.adapters.get(adapterId);
  return adapter === undefined ? undefined : readRetrieval(source, adapter);
}

/** The body of {@link KnowledgeService.listAdapters}; the member's docblock there is its contract. */
export function listAdapters(this: Pick<KnowledgeSourcesHost, 'adapters'>): string[] {
  return [...this.adapters.keys()];
}

/** The body of {@link KnowledgeService.registerSource}; the member's docblock there is its contract. */
export function registerSource(
  this: Pick<
    KnowledgeSourcesHost,
    'adapterLabel' | 'adapters' | 'boundAdapterId' | 'options' | 'refuseUnplacedSource' | 'registry' | 'sourcesChanged'
  >,
  source: KnowledgeSource,
): void {
  const parsed = parseKnowledgeSource(source);
  if (!parsed.ok) {
    throw codedError(
      'VALIDATION_ERROR',
      400,
      `[knowledge] registerSource refused the source${describeName(source)}: ${parsed.message}`,
    );
  }
  this.refuseUnplacedSource(parsed.source, 'registerSource');
  refuseUnsupportedRetrieval.call(this, parsed.source, 'registerSource');
  const packageId = packageIdOfItem(parsed.source);
  if (packageId !== undefined) {
    throw codedError(
      'VALIDATION_ERROR',
      400,
      `[knowledge] registerSource refused source '${parsed.source.name}': it names package "${packageId}" ` +
        '(`_packageId`), and a source registered in code belongs to no package. Ship the source in that ' +
        "package's `knowledgeSources` collection, or drop the key.",
    );
  }
  const { entry, replaced } = this.registry.register(parsed.source, 'code');
  if (replaced) this.options.logger?.warn?.(`[knowledge] source overwritten: ${entry.face}`);
  this.options.logger?.info?.(`[knowledge] source registered: ${entry.face} (adapter=${this.adapterLabel(entry.authored)})`);
  this.sourcesChanged();
}

/** The body of {@link KnowledgeService.registerMetadataSource}; the member's docblock there is its contract. */
export function registerMetadataSource(
  this: Pick<
    KnowledgeSourcesHost,
    'adapterLabel' | 'adapters' | 'boundAdapterId' | 'options' | 'refuseUnplacedSource' | 'registry' | 'sourcesChanged'
  >,
  source: KnowledgeSource,
  holder: KnowledgeSourceHolder = {},
): KnowledgeSourceEntry {
  this.refuseUnplacedSource(source, 'The knowledge_source loader');
  // A mode its store does not run is not refused here (see
  // refuseUnsupportedRetrieval): the item is registered and indexed, and the
  // boot's reading and every search refuse it.
  const { entry, replaced } = this.registry.register(source, 'metadata', holder);
  this.options.logger?.info?.(
    `[knowledge] source ${replaced ? 'reloaded' : 'registered'}: ${entry.face} (adapter=${this.adapterLabel(entry.authored)}` +
      `${entry.packageId === undefined ? '' : `, package=${entry.packageId}`})`,
  );
  this.sourcesChanged();
  return entry;
}

/** The body of {@link KnowledgeService.metadataSources}; the member's docblock there is its contract. */
export function metadataSources(this: Pick<KnowledgeSourcesHost, 'registry'>): KnowledgeSourceEntry[] {
  return this.registry.entries().filter((entry) => entry.door === 'metadata');
}

/** The body of {@link KnowledgeService.onSourcesChanged}; the member's docblock there is its contract. */
export function onSourcesChanged(this: Pick<KnowledgeSourcesHost, 'sourceListeners'>, listener: () => void): () => void {
  this.sourceListeners.add(listener);
  return () => {
    this.sourceListeners.delete(listener);
  };
}

/** The body of {@link KnowledgeService.sourcesChanged} (a private member with no docblock). */
export function sourcesChanged(this: Pick<KnowledgeSourcesHost, 'options' | 'sourceListeners'>): void {
  for (const listener of [...this.sourceListeners]) {
    try {
      listener();
    } catch (err) {
      this.options.logger?.warn?.(`[knowledge] a source-change listener failed (${errorText(err)}).`);
    }
  }
}

/** The body of {@link KnowledgeService.unregisterSource}; the member's docblock there is its contract. */
export function unregisterSource(this: Pick<KnowledgeSourcesHost, 'forget' | 'registry'>, sourceId: string): void {
  const entry = this.registry.resolve(sourceId);
  if (!entry) return;
  if (entry.door === 'metadata') {
    throw codedError(
      'RESOURCE_CONFLICT',
      409,
      `[knowledge] source '${entry.face}' is a knowledge_source metadata item, so unregisterSource does not remove ` +
        'it: delete the item (Studio, the metadata API, or its package), and the knowledge service unregisters it ' +
        'and drops its index.',
    );
  }
  this.forget(entry);
}

/** The body of {@link KnowledgeService.dropMetadataSource}; the member's docblock there is its contract. */
export async function dropMetadataSource(
  this: Pick<
    KnowledgeSourcesHost,
    'adapterLabel' | 'adapters' | 'boundAdapterId' | 'forget' | 'held' | 'options' | 'registry' |
    'syncStateWriteFailed'
  >,
  key: string,
): Promise<KnowledgeSourceEntry | undefined> {
  const entry = this.registry.byIndexKey(key);
  if (!entry || entry.door !== 'metadata') return undefined;
  // Placed before the entry is forgotten: an unnamed adapter is placed
  // among the adapters registered now, as every other use places it.
  const adapterId = this.boundAdapterId(entry.handed);
  this.forget(entry);
  // The source's sync-state row goes with it (whatever its index does).
  const store = this.options.syncState;
  if (store) {
    try {
      await store.remove(entry.key);
    } catch (err) {
      this.syncStateWriteFailed(`the sync-state row of removed source '${entry.face}' could not be removed`, err);
    }
  }
  const kept = (why: string): void => {
    this.options.logger?.warn?.(
      `[knowledge] source '${entry.face}' was removed, and its index was not dropped: ${why} ` +
        `What adapter '${adapterId ?? this.adapterLabel(entry.authored)}' holds under the key '${entry.key}' stays until it is removed there.`,
    );
  };
  if (this.held) {
    kept('the knowledge service is not enabled at this boot, so no store is called.');
    return entry;
  }
  const adapter = adapterId === undefined ? undefined : this.adapters.get(adapterId);
  if (!adapter) {
    kept(
      adapterId === undefined
        ? 'it names no adapter, and none could be placed for it.'
        : `adapter '${adapterId}' is not mounted.`,
    );
    return entry;
  }
  if (typeof adapter.dropSource !== 'function') {
    kept(`adapter '${adapterId}' has no dropSource.`);
    return entry;
  }
  try {
    await adapter.dropSource({ source: entry.handed, reason: 'manual' });
    this.options.logger?.info?.(`[knowledge] source '${entry.face}' was removed and its index dropped.`);
  } catch (err) {
    kept(`dropSource failed (${operatorText(err)}).`);
  }
  return entry;
}

/** Remove `entry` and what this node remembers of it. */
export function forget(
  this: Pick<
    KnowledgeSourcesHost,
    'builds' | 'cancelPendingReconcile' | 'reconcileUnlistedReported' | 'registry' | 'sourcesChanged' |
    'whereUnenforceableReported'
  >,
  entry: KnowledgeSourceEntry,
): void {
  this.registry.remove(entry.key);
  this.builds.delete(entry.key);
  syncStateLabelsOf(this).forget(entry.key);
  this.whereUnenforceableReported.delete(entry.key);
  this.reconcileUnlistedReported.delete(entry.key);
  this.cancelPendingReconcile(entry.key);
  this.sourcesChanged();
}

/** The body of {@link KnowledgeService.listSources}; the member's docblock there is its contract. */
export function listSources(this: Pick<KnowledgeSourcesHost, 'registry'>): KnowledgeSource[] {
  return this.registry.entries().map((entry) => entry.authored);
}

/** The body of {@link KnowledgeService.describeSources}; the member's docblock there is its contract. */
export function describeSources(this: Pick<KnowledgeSourcesHost, 'registry'>): KnowledgeSourceDescription[] {
  return this.registry.entries().map(describeEntry);
}

/** The body of {@link KnowledgeService.getSource}; the member's docblock there is its contract. */
export function getSource(this: Pick<KnowledgeSourcesHost, 'registry'>, sourceId: string): KnowledgeSource | undefined {
  return this.registry.resolve(sourceId)?.authored;
}

/** The body of {@link KnowledgeService.describeSource}; the member's docblock there is its contract. */
export function describeSource(
  this: Pick<KnowledgeSourcesHost, 'registry'>,
  sourceId: string,
): KnowledgeSourceDescription | undefined {
  const entry = this.registry.resolve(sourceId);
  return entry ? describeEntry(entry) : undefined;
}

/** The body of {@link KnowledgeService.describeIndexedSource}; the member's docblock there is its contract. */
export function describeIndexedSource(
  this: Pick<KnowledgeSourcesHost, 'registry'>,
  key: string,
): KnowledgeSourceDescription | undefined {
  const entry = this.registry.byIndexKey(key);
  return entry ? describeEntry(entry) : undefined;
}

/** The handed source held under an index key. */
export function handed(this: Pick<KnowledgeSourcesHost, 'registry'>, key: string): KnowledgeSource | undefined {
  return this.registry.byIndexKey(key)?.handed;
}

/** The body of {@link KnowledgeService.handedSources} (a private member with no docblock). */
export function handedSources(this: Pick<KnowledgeSourcesHost, 'registry'>): KnowledgeSource[] {
  return this.registry.entries().map((entry) => entry.handed);
}

/** How a log line names a source's adapter: the one it names, else the one it is placed on now. */
export function adapterLabel(this: Pick<KnowledgeSourcesHost, 'boundAdapterId'>, source: KnowledgeSource): string {
  if (source.adapter !== undefined) return source.adapter;
  const placed = this.boundAdapterId(source);
  return placed === undefined ? "the deployment's, not placed yet" : `${placed}, the deployment's`;
}

/** The body of {@link KnowledgeService.faceOfKey} (a private member with no docblock). */
export function faceOfKey(this: Pick<KnowledgeSourcesHost, 'registry'>, key: string): string {
  return this.registry.byIndexKey(key)?.face ?? key;
}

/**
 * The registered source `sourceId` names, read by the one rule
 * (`KnowledgeSourceRegistry.resolve`): its face, else a bare name by
 * ADR-0150 D3. Throws for a name no source has, listing the registered
 * faces, and `409 RESOURCE_CONFLICT` for one that names several.
 */
export function requireEntry(this: Pick<KnowledgeSourcesHost, 'registry'>, sourceId: string): KnowledgeSourceEntry {
  const entry = this.registry.resolve(sourceId);
  if (!entry) {
    throw new Error(
      `[knowledge] unknown source '${sourceId}'. Registered: [${this.registry.entries().map((e) => e.face).join(', ')}]`,
    );
  }
  return entry;
}
