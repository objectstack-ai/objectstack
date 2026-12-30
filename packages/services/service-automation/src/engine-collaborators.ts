// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38905 item 6] What one `AutomationEngine` is handed from outside after it
 * is built: its logger, and the readers the host attaches late, after
 * construction, through the engine's setters (the named-function registry,
 * the object registry, the user-grants resolver, the record lookup expander,
 * the organization's default currency and language, the open-transaction probe,
 * and the `i18n` service reader).
 *
 * {@link EngineCollaborators} is a holder with no behaviour. The engine
 * builds one in its constructor and hands the same instance, by reference, to
 * every module that reads one of these, so a setter called after the modules
 * are built is seen by each of them at its next read. Each engine builds its
 * own, so two engines never share a resolver. The evaluation module
 * (`FlowEvaluation`, ./engine-evaluation.ts) is the one writer: the engine's
 * setters delegate to it.
 *
 * [#38708] It also carries the per-engine state two modules share by the same
 * reference: {@link EngineCollaborators.advancingRuns}, which the suspension
 * module's resume fills and the run module reads and clears (#40798: shared
 * with other processes through the cluster KV when attached), and
 * {@link EngineCollaborators.firstRuns}, which the run module fills and the
 * suspension module's up-bubble waits on, with
 * {@link EngineCollaborators.firstRunMarks}, which says the same to other processes.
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
    FlowTimezoneResolver,
    FlowOrganizationLocaleResolver,
    FlowRecordExpander,
    FlowItemRecordReader,
} from './engine-extension-contracts.js';
import type { RefusalI18nService } from './engine-signals.js';
import { AdvancingRuns, bindAdvancingRuns } from './advancing-run-registry.js';
import { ResumeGate } from './late-branch-watch.js';
import { ParentRunMarks } from './parent-run-mark.js';
import type { AutomationEngineOptions } from './engine-run-log.js';
import { resolveMaxRecordChangeChainDepth } from './record-change-chain.js';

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
    /** Bridge to a host data read of the rows a `map` step's items name, if wired. See {@link FlowItemRecordReader}. */
    itemRecordReader: FlowItemRecordReader | null = null;
    /** Bridge to the host's localization read so a run carries its organization's
     *  default currency, if wired. See {@link FlowTenantCurrencyResolver}. */
    tenantCurrencyResolver: FlowTenantCurrencyResolver | null = null;
    /** Bridge to the data engine's reading of a run's time zone, if wired. See {@link FlowTimezoneResolver}. */
    timezoneResolver: FlowTimezoneResolver | null = null;
    /** Does the running code stand in a transaction the data engine has open? If wired. See `FlowEvaluation#setOpenTransactionProbe`. */
    openTransactionProbe: (() => boolean) | null = null;
    /** The run organization's language for text a record write keeps, if wired. See {@link FlowOrganizationLocaleResolver}. */
    organizationLocaleResolver: FlowOrganizationLocaleResolver | null = null;
    /** [#22450] The lazy `i18n` service reader — see `AutomationEngine#setI18nServiceSource`. */
    i18nServiceSource?: () => RefusalI18nService | undefined;

    /**
     * [#38708] Runs this process is advancing: marked once a resume has claimed
     * the run's pause (`claimAdvance` answered `claimed` or `unguarded`,
     * `run-resume.ts`), and cleared at the run's next ring entry (it parked
     * again or ended, `RunModule.recordLog`) or when the resume returns,
     * whichever comes first. While a run is marked, `AutomationEngine.getRun`
     * answers `running` for it: its pause row is gone and it has not parked
     * again or ended, so the stored rows alone read it as paused with its
     * pause gone, or as no row (#37767, N30 of contract review 7270552441).
     *
     * [#40798] When the host shares the marks through the cluster KV
     * (`shareAdvancingRuns`, ./advancing-run-registry.ts), each mark is also an
     * entry there, with a time-to-live renewed while the mark stands, so
     * `getRun` in another process answers `running` too; an entry left by a
     * process that died mid-resume lapses on its own. Unshared (the in-process
     * cluster driver, or no cluster service), the mark is this process's
     * alone and nothing is written for it.
     */
    readonly advancingRuns: AdvancingRuns;

    /**
     * The runs this process has started and that have not stored their first
     * pause or ended yet. A run they called can end before that pause is
     * stored, and its result then waits here for it
     * (`SubflowBubbleModule#bubbleToParent`). A gate of its own, not the resume
     * gate: a resume of a run in its first run is answered as before.
     */
    readonly firstRuns: ResumeGate = new ResumeGate();

    /** The same runs with their marks in the store, for a nested run answered in another process (./parent-run-mark.ts). */
    readonly firstRunMarks: ParentRunMarks;

    /** The longest record-change chain a run may be part of; see {@link AutomationEngineOptions.maxRecordChangeChainDepth}. */
    readonly maxRecordChangeChainDepth: number;

    /**
     * @param logger the engine's logger, fixed for the engine's lifetime.
     * @param engine the engine these are for: [#40798] bound to its advancing
     *   marks, so the host can share them (`shareAdvancingRuns`) without a
     *   public member on the engine.
     * @param options the engine's construction options; `maxRecordChangeChainDepth` is read.
     */
    constructor(readonly logger: Logger, engine?: object, options?: Pick<AutomationEngineOptions, 'maxRecordChangeChainDepth'>) {
        this.maxRecordChangeChainDepth = resolveMaxRecordChangeChainDepth(options?.maxRecordChangeChainDepth);
        this.advancingRuns = new AdvancingRuns(logger);
        this.firstRunMarks = new ParentRunMarks(logger);
        if (engine) bindAdvancingRuns(engine, this.advancingRuns);
    }
}
