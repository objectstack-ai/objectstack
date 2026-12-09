// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38905 item 6] What one `AutomationEngine` is handed from outside after it
 * is built: its logger, and the seven readers the host attaches late, after
 * construction, through the engine's setters (the named-function registry,
 * the object registry, the user-grants resolver, the record lookup expander,
 * the organization's default currency and language, and the `i18n` service
 * reader).
 *
 * {@link EngineCollaborators} is a holder with no behaviour. The engine
 * builds one in its constructor and hands the same instance, by reference, to
 * every module that reads one of these, so a setter called after the modules
 * are built is seen by each of them at its next read. Each engine builds its
 * own, so two engines never share a resolver. The evaluation module
 * (`FlowEvaluation`, ./engine-evaluation.ts) is the one writer: the engine's
 * setters delegate to it.
 *
 * The module imports nothing from `engine.ts`. `index.ts` re-exports nothing
 * from this module.
 */

import type { Logger } from '@objectstack/spec/contracts';
import type {
    FlowFunctionResolver,
    FlowObjectSchemaResolver,
    FlowUserGrantsResolver,
    FlowTenantCurrencyResolver,
    FlowOrganizationLocaleResolver,
    FlowRecordExpander,
} from './engine-extension-contracts.js';
import type { RefusalI18nService } from './engine-signals.js';

/** The logger and the late-set readers of one `AutomationEngine`. */
export class EngineCollaborators {
    /** Bridge to the host function registry for `script`-node calls (#1870), if wired. */
    functionResolver: FlowFunctionResolver | null = null;
    /** Bridge to the host object registry for schema-aware condition validation at
     *  registration (#1928), if wired. Advisory-only — see {@link FlowObjectSchemaResolver}. */
    objectSchemaResolver: FlowObjectSchemaResolver | null = null;
    /** Bridge to the host authz resolver so a `runAs:'user'` run enforces the
     *  triggering user's real grants (#3356), if wired. See {@link FlowUserGrantsResolver}. */
    userGrantsResolver: FlowUserGrantsResolver | null = null;
    /** Bridge to a host data read that expands declared lookup relations on the
     *  run record (#3475), if wired. See {@link FlowRecordExpander}. */
    recordExpander: FlowRecordExpander | null = null;
    /** Bridge to the host's localization read so a run carries its organization's
     *  default currency, if wired. See {@link FlowTenantCurrencyResolver}. */
    tenantCurrencyResolver: FlowTenantCurrencyResolver | null = null;
    /** The run organization's language for text a record write keeps, if wired. See {@link FlowOrganizationLocaleResolver}. */
    organizationLocaleResolver: FlowOrganizationLocaleResolver | null = null;
    /** [#22450] The lazy `i18n` service reader — see `AutomationEngine#setI18nServiceSource`. */
    i18nServiceSource?: () => RefusalI18nService | undefined;

    /** @param logger the engine's logger, fixed for the engine's lifetime. */
    constructor(readonly logger: Logger) {}
}
