// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38667] The host of each facet of `AutomationEngine`, built ONCE per engine:
 * what every stub of a facet hands that facet's bodies as `this`. Each host
 * below is filled by the factory `AutomationEngine`'s static block installs,
 * the one place that can read the class's private members; it is built on the
 * first call that needs it and kept for the engine's life. A method goes as a
 * closure that calls it on the engine at call time, a field as a getter (and a
 * setter when a body assigns it), so a body reads and writes the engine as it
 * did on the class.
 *
 * It imports types only, so it forms no evaluation cycle and is evaluated
 * before the class whichever module loads first. `index.ts` re-exports nothing
 * from this module.
 */

import type { AutomationEngine } from './engine.js';
import type { DispatchHost } from './engine-dispatch-facet.js';
import type { ExtensionsHost } from './engine-extensions-facet.js';
import type { FlowSlotsHost } from './engine-flow-slots-facet.js';
import type { RegistrationHost } from './engine-registration-facet.js';
import type { ConnectorDoorsHost } from './engine-connector-doors-facet.js';
import type { EnablementHost } from './engine-enablement-facet.js';
import type { RunHost } from './engine-run-facet.js';
import type { ResumeHost } from './engine-resume-facet.js';

/** One facet's host for each engine: built on first use, kept for the engine's life. */
export class FacetHost<H> {
    private readonly hosts = new WeakMap<AutomationEngine, H>();
    private build: ((engine: AutomationEngine) => H) | undefined;

    constructor(private readonly facet: string) {}

    /** Called once, from `AutomationEngine`'s static block. */
    install(build: (engine: AutomationEngine) => H): void {
        this.build = build;
    }

    /** The host of `engine`, built on first use. */
    of(engine: AutomationEngine): H {
        let host = this.hosts.get(engine);
        if (host === undefined) {
            if (this.build === undefined) {
                throw new Error(`${this.facet}: AutomationEngine has not installed its host factory`);
            }
            host = this.build(engine);
            this.hosts.set(engine, host);
        }
        return host;
    }
}

export const dispatchHost = new FacetHost<DispatchHost>('DispatchFacet');
export const extensionsHost = new FacetHost<ExtensionsHost>('ExtensionsFacet');
export const flowSlotsHost = new FacetHost<FlowSlotsHost>('FlowSlotsFacet');
export const registrationHost = new FacetHost<RegistrationHost>('RegistrationFacet');
export const connectorDoorsHost = new FacetHost<ConnectorDoorsHost>('ConnectorDoorsFacet');
export const enablementHost = new FacetHost<EnablementHost>('EnablementFacet');
export const runHost = new FacetHost<RunHost>('RunFacet');
export const resumeHost = new FacetHost<ResumeHost>('ResumeFacet');
