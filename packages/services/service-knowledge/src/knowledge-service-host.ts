// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38660] What the facets of `KnowledgeService` (`knowledge-service-*.ts`)
 * read of the service, and the one host per service that hands it to them.
 *
 * {@link KnowledgeServiceHost} names every member a moved body reads through `this`,
 * each typed AS the class member (an indexed access on the class), so a change
 * to a member's type on the class is a change here too, and a name the class
 * does not have does not compile. `readonly` entries are methods and fields no
 * body assigns; the others are fields a body assigns. Each facet method types
 * its `this` as the `Pick` of this interface it reads.
 *
 * The host is filled by the factory `KnowledgeService`'s static block installs,
 * the one place that can read the class's private members; it is built on the
 * first call that needs it and kept for the service's life. A method goes as a
 * closure that calls it on the service at call time, so an instance spy or a
 * subclass override is still the one reached; a field goes as a getter (and a
 * setter when a body assigns it), so a body reads and writes the service's own
 * state. This module imports the class for types only, so it forms no
 * evaluation cycle. `index.ts` re-exports nothing from it.
 */

import type { KnowledgeService } from './knowledge-service.js';

/** Every `KnowledgeService` member a moved body reads, typed as the class member. */
export interface KnowledgeServiceHost {
  readonly adapterFor: KnowledgeService['adapterFor'];
  readonly adapterIdFor: KnowledgeService['adapterIdFor'];
  readonly adapterLabel: KnowledgeService['adapterLabel'];
  readonly adapters: KnowledgeService['adapters'];
  readonly admissionDeps: KnowledgeService['admissionDeps'];
  readonly admitSources: KnowledgeService['admitSources'];
  readonly affinityFactsOf: KnowledgeService['affinityFactsOf'];
  readonly affinityOrderFor: KnowledgeService['affinityOrderFor'];
  readonly answerByRecord: KnowledgeService['answerByRecord'];
  readonly applyPermissionFilter: KnowledgeService['applyPermissionFilter'];
  readonly armReconcile: KnowledgeService['armReconcile'];
  readonly backlogReconciles: KnowledgeService['backlogReconciles'];
  readonly boundAdapterId: KnowledgeService['boundAdapterId'];
  readonly buildIfDue: KnowledgeService['buildIfDue'];
  readonly buildUnderLease: KnowledgeService['buildUnderLease'];
  readonly builds: KnowledgeService['builds'];
  buildsStopped: KnowledgeService['buildsStopped'];
  readonly cancelPendingReconcile: KnowledgeService['cancelPendingReconcile'];
  readonly checkFreshness: KnowledgeService['checkFreshness'];
  readonly checkScope: KnowledgeService['checkScope'];
  readonly clearRepairedFailures: KnowledgeService['clearRepairedFailures'];
  readonly closeStaleBuild: KnowledgeService['closeStaleBuild'];
  readonly completeBuild: KnowledgeService['completeBuild'];
  readonly considerBacklogReconcile: KnowledgeService['considerBacklogReconcile'];
  readonly coveredByBuild: KnowledgeService['coveredByBuild'];
  readonly deadLettersOf: KnowledgeService['deadLettersOf'];
  readonly defaultTopK: KnowledgeService['defaultTopK'];
  readonly describeSources: KnowledgeService['describeSources'];
  readonly dropUnverifiedHits: KnowledgeService['dropUnverifiedHits'];
  enablementPending: KnowledgeService['enablementPending'];
  readonly enqueueReconcile: KnowledgeService['enqueueReconcile'];
  readonly faceOfKey: KnowledgeService['faceOfKey'];
  readonly facedRefusals: KnowledgeService['facedRefusals'];
  readonly forget: KnowledgeService['forget'];
  readonly freshnessRepairs: KnowledgeService['freshnessRepairs'];
  readonly getAdapter: KnowledgeService['getAdapter'];
  readonly groupKeyOf: KnowledgeService['groupKeyOf'];
  readonly handed: KnowledgeService['handed'];
  readonly handedSources: KnowledgeService['handedSources'];
  held: KnowledgeService['held'];
  readonly label: KnowledgeService['label'];
  readonly listAdapters: KnowledgeService['listAdapters'];
  readonly options: KnowledgeService['options'];
  readonly pendingReconciles: KnowledgeService['pendingReconciles'];
  readonly pendingRecordSyncs: KnowledgeService['pendingRecordSyncs'];
  readonly planIndex: KnowledgeService['planIndex'];
  readonly planSearches: KnowledgeService['planSearches'];
  readonly prepareDocuments: KnowledgeService['prepareDocuments'];
  readonly publishRecordSyncs: KnowledgeService['publishRecordSyncs'];
  readonly readChunkTarget: KnowledgeService['readChunkTarget'];
  readonly readIndexStateOf: KnowledgeService['readIndexStateOf'];
  readonly readTenancyPosture: KnowledgeService['readTenancyPosture'];
  readonly readVisibleIds: KnowledgeService['readVisibleIds'];
  readonly rebuildOf: KnowledgeService['rebuildOf'];
  readonly reconcileExclusion: KnowledgeService['reconcileExclusion'];
  readonly reconcileOf: KnowledgeService['reconcileOf'];
  readonly reconcilePass: KnowledgeService['reconcilePass'];
  reconcileTail: KnowledgeService['reconcileTail'];
  readonly reconcileUnlistedReported: KnowledgeService['reconcileUnlistedReported'];
  readonly recordBuildEnd: KnowledgeService['recordBuildEnd'];
  readonly recordBuildProgress: KnowledgeService['recordBuildProgress'];
  readonly recordBuildStart: KnowledgeService['recordBuildStart'];
  recordSyncBacklog: KnowledgeService['recordSyncBacklog'];
  readonly recordSyncPublisher: KnowledgeService['recordSyncPublisher'];
  readonly recordSyncQueueView: KnowledgeService['recordSyncQueueView'];
  readonly recordSyncTails: KnowledgeService['recordSyncTails'];
  readonly recordSyncWaiting: KnowledgeService['recordSyncWaiting'];
  readonly refuseUnplacedSource: KnowledgeService['refuseUnplacedSource'];
  readonly registry: KnowledgeService['registry'];
  readonly reindexTails: KnowledgeService['reindexTails'];
  readonly reindexWith: KnowledgeService['reindexWith'];
  readonly repairStale: KnowledgeService['repairStale'];
  readonly reportGateFailure: KnowledgeService['reportGateFailure'];
  readonly reportUnindexable: KnowledgeService['reportUnindexable'];
  readonly reportWhereUnenforceable: KnowledgeService['reportWhereUnenforceable'];
  readonly requestSourceReconcile: KnowledgeService['requestSourceReconcile'];
  readonly requireEntry: KnowledgeService['requireEntry'];
  readonly resolveRecordSync: KnowledgeService['resolveRecordSync'];
  readonly resolveSearchTargets: KnowledgeService['resolveSearchTargets'];
  readonly runningBuildIds: KnowledgeService['runningBuildIds'];
  readonly schemaFor: KnowledgeService['schemaFor'];
  readonly scopeAmbiguousReported: KnowledgeService['scopeAmbiguousReported'];
  readonly scopeByOrganization: KnowledgeService['scopeByOrganization'];
  readonly scopeIgnoredReported: KnowledgeService['scopeIgnoredReported'];
  readonly searchByKey: KnowledgeService['searchByKey'];
  readonly searchRound: KnowledgeService['searchRound'];
  readonly searchWithRefusals: KnowledgeService['searchWithRefusals'];
  readonly serializeRecordSync: KnowledgeService['serializeRecordSync'];
  readonly sourceListeners: KnowledgeService['sourceListeners'];
  readonly sourceRowCount: KnowledgeService['sourceRowCount'];
  readonly sourceRows: KnowledgeService['sourceRows'];
  readonly sourcesChanged: KnowledgeService['sourcesChanged'];
  readonly sourcesForObject: KnowledgeService['sourcesForObject'];
  readonly sourcesGroupableBy: KnowledgeService['sourcesGroupableBy'];
  readonly sourcesInScope: KnowledgeService['sourcesInScope'];
  readonly sourcesNarrowedToVisible: KnowledgeService['sourcesNarrowedToVisible'];
  readonly storedCounts: KnowledgeService['storedCounts'];
  readonly syncRecord: KnowledgeService['syncRecord'];
  readonly syncRecordGroup: KnowledgeService['syncRecordGroup'];
  readonly syncRow: KnowledgeService['syncRow'];
  readonly syncRows: KnowledgeService['syncRows'];
  readonly syncStateIdentity: KnowledgeService['syncStateIdentity'];
  readonly syncStateRecorded: KnowledgeService['syncStateRecorded'];
  readonly syncStateWriteFailed: KnowledgeService['syncStateWriteFailed'];
  syncStateWriteReported: KnowledgeService['syncStateWriteReported'];
  readonly unmountedAdapterSaveText: KnowledgeService['unmountedAdapterSaveText'];
  readonly unprovenIndex: KnowledgeService['unprovenIndex'];
  readonly walkObjectSource: KnowledgeService['walkObjectSource'];
  readonly whereUnenforceableReported: KnowledgeService['whereUnenforceableReported'];
  readonly writeSynced: KnowledgeService['writeSynced'];
}

/** The host of each service: built on first use, kept for the service's life. */
class KnowledgeServiceHostHolder {
  private readonly hosts = new WeakMap<KnowledgeService, KnowledgeServiceHost>();
  private build: ((service: KnowledgeService) => KnowledgeServiceHost) | undefined;

  /** Called once, from `KnowledgeService`'s static block. */
  install(build: (service: KnowledgeService) => KnowledgeServiceHost): void {
    this.build = build;
  }

  /** The host of `service`, built on first use. */
  of(service: KnowledgeService): KnowledgeServiceHost {
    let host = this.hosts.get(service);
    if (host === undefined) {
      if (this.build === undefined) {
        throw new Error('KnowledgeService has not installed its host factory');
      }
      host = this.build(service);
      this.hosts.set(service, host);
    }
    return host;
  }
}

/** The one holder; `KnowledgeService`'s static block installs its factory. */
export const knowledgeServiceHost = new KnowledgeServiceHostHolder();
