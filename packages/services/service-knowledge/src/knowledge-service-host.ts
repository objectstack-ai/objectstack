// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38660] The one host per `KnowledgeService` that its facets
 * (`knowledge-service-sources.ts`, `-indexing.ts`, `-record-sync.ts`,
 * `-search.ts` and `-admission.ts`) are handed as `this`.
 *
 * {@link KnowledgeServiceHost} is every facet's host at once: each facet declares,
 * in its own module, the members its bodies read (its `...Host` interface,
 * each member typed AS the class member), and each facet method types its
 * `this` as the `Pick` of that interface it reads.
 *
 * The host is filled by the factory `KnowledgeService`'s static block installs,
 * the one place that can read the class's private members; it is built on the
 * first call that needs it and kept for the service's life. A method goes as a
 * closure that calls it on the service at call time, so an instance spy or a
 * subclass override is still the one reached; a field goes as a getter (and a
 * setter when a body assigns it), so a body reads and writes the service's own
 * state. This module imports the class and the facets for types only, so it
 * forms no evaluation cycle. `index.ts` re-exports nothing from it.
 */

import type { KnowledgeService } from './knowledge-service.js';
import type { KnowledgeSourcesHost } from './knowledge-service-sources.js';
import type { KnowledgeIndexingHost } from './knowledge-service-indexing.js';
import type { KnowledgeRecordSyncHost } from './knowledge-service-record-sync.js';
import type { KnowledgeSearchHost } from './knowledge-service-search.js';
import type { KnowledgeAdmissionHost } from './knowledge-service-admission.js';

/** What every facet reads of the service: the one host the static block builds. */
export type KnowledgeServiceHost = KnowledgeSourcesHost &
  KnowledgeIndexingHost &
  KnowledgeRecordSyncHost &
  KnowledgeSearchHost &
  KnowledgeAdmissionHost;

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
