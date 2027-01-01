// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The node-level helpers of {@link AutomationEngine}'s DAG traversal: the
 * node-type vocabulary check a run makes, a failed node's error variable, and
 * the rendering of refusal messages, a flow's terminal text (#28054) and flow
 * text slots.
 *
 * [#25222] Slice 7 of the `engine.ts` split, move-only. Each function here is
 * the body of the `AutomationEngine` method of the same name, moved unedited.
 * The class keeps that method (its name, docblock and position are in the
 * published `.d.ts`) and calls the body with a {@link NodeTextRenderingHost}
 * literal holding exactly the members the body reads.
 *
 * [#38905 item 3] `unknownNodeTypes` is called by `ExtensionsModule`
 * (./engine-extensions.ts), and the body of
 * `warnIfNodeTypeVocabularyNeverSealed`, which writes that module's
 * once-per-engine flag, moved into it.
 *
 * [#38905 item 6] `renderFlowTerminalMessage`, `renderFlowTextSlot` and
 * `translatedFlowTemplate` are called by `FlowEvaluation`
 * (./engine-evaluation.ts); `setNodeError` and `renderRefusalMessage` are
 * still called by the engine.
 */

import type { AutomationContext } from '@objectstack/spec/contracts';
import type { FlowParsed } from '@objectstack/spec/automation';
import { collectFlowGraphs } from '@objectstack/spec/automation';
// [#15788] The refusing `end` node renders its `message` through the SAME
// interpolator a screen `description` gets — the ruling's own words, so a
// shared function rather than a second template engine. A value import from
// `./builtin/` is safe in this direction: `template.ts` imports only
// `../guard-refusal.js` and package-external contracts, so nothing it pulls in
// reaches back here.
import { closingTextOwes } from './continue-on-error.js';
import { renderTextSlot, FlowTextTemplateError } from './builtin/template.js';
import {
    flowRefusalMessageKey,
    flowTerminalMessageKey,
    itemOwnerPackageId,
    readItemTranslation,
    type FlowTerminalMessageKey,
} from '@objectstack/spec/system';
import { readerTextLocale } from '@objectstack/types';
// The value below (`negotiatedServiceLocale`) is read only inside the function
// bodies, at call time, never while a module is evaluating, so the import cycle
// with ./engine.js is safe under ESM live bindings; the tsup bundle is one file
// and has no cycle.
import {
    negotiatedServiceLocale,
    type FlowTextSlotTranslation,
    type RefusalI18nService,
} from './engine.js';
import type { FlowEvaluation } from './engine-evaluation.js';
import type { EngineCollaborators } from './engine-collaborators.js';
import type { FlowCatalogModule } from './engine-flow-catalog.js';

/**
 * The members the moved bodies read, each typed off its owner, so a renamed or
 * respelled member is a compile error: the text renderers off `FlowEvaluation`
 * and the logger and the `i18n` reader off the engine's collaborators holder
 * (#38905 item 6). Each function takes the `Pick` of the members its own body
 * reads, and its caller passes exactly those. Methods go as late-bound
 * closures, so a spy or test double set on the instance is still the one
 * called. A field its owner assigns only at its declaration or in its
 * constructor goes by value, so the value passed is the field. One field goes
 * through a getter, because a method reassigns it: `i18nServiceSource`
 * (`FlowEvaluation#setI18nServiceSource`). Each read in the body reads the
 * holder's current value, as it did through `this`.
 */
export interface NodeTextRenderingHost {
    readonly logger: EngineCollaborators['logger'];
    readonly renderFlowTextSlot: FlowEvaluation['renderFlowTextSlot'];
    readonly translatedFlowTemplate: FlowEvaluation['translatedFlowTemplate'];
    readonly i18nServiceSource: EngineCollaborators['i18nServiceSource'];
    readonly getRunFlow: FlowCatalogModule['getRunFlow'];
}

/** The body of `ExtensionsModule#unknownNodeTypes`, moved unedited; that method's docblock is its contract. */
export function unknownNodeTypes(flow: FlowParsed, known: Set<string>): string[] {
    return [...new Set(
        collectFlowGraphs(flow)
            .flatMap(g => g.nodes.map(n => n.type))
            .filter(t => !known.has(t)),
    )];
}

/** The body of {@link FlowCatalogModule.setNodeError}, moved unedited; that method's docblock is its contract. */
export function setNodeError(variables: Map<string, unknown>, nodeId: string, message: string): void {
    const prior = variables.get(nodeId);
    const base = prior && typeof prior === 'object' && !Array.isArray(prior)
        ? (prior as Record<string, unknown>)
        : {};
    variables.set(nodeId, { ...base, error: message });
}

/**
 * May `authored`, a text that says how a run ended, be shown? Not when it names
 * a value a failed step owed (./continue-on-error.ts): it is left off the
 * result, with a warning.
 */
function mayShowClosingText(
    logger: NodeTextRenderingHost['logger'], what: string, authored: string, variables: Map<string, unknown>,
): boolean {
    const owes = closingTextOwes(authored, variables);
    if (owes === undefined) return true;
    logger.warn(
        `[automation] ${what} is left off the run's result, because ${owes}. The run's own outcome is unaffected.`,
    );
    return false;
}

/** The body of {@link FlowCatalogModule.renderRefusalMessage}, moved unedited; that method's docblock is its contract. */
export function renderRefusalMessage(
    this: Pick<NodeTextRenderingHost, 'renderFlowTextSlot' | 'logger'>,
    flowName: string,
    nodeId: string,
    authored: string | undefined,
    variables: Map<string, unknown>,
    context: AutomationContext,
): string | undefined {
    const subject = `flow '${flowName}' refused at node '${nodeId}'`;
    if (authored !== undefined && !mayShowClosingText(this.logger, `${subject}: its message`, authored, variables)) return undefined;
    return this.renderFlowTextSlot(
        {
            key: flowRefusalMessageKey(flowName, nodeId),
            authored,
            subject,
            shownAs: 'the refusal',
        },
        variables,
        context,
    );
}

/** The body of {@link FlowEvaluation.renderFlowTerminalMessage}; that method's docblock is its contract. */
export function renderFlowTerminalMessage(
    this: Pick<NodeTextRenderingHost, 'renderFlowTextSlot' | 'logger'>,
    flowName: string,
    key: FlowTerminalMessageKey,
    authored: string | undefined,
    variables: Map<string, unknown>,
    context: AutomationContext,
): string | undefined {
    if (authored === undefined) return undefined;
    if (!mayShowClosingText(this.logger, `flow '${flowName}': its ${key}`, authored, variables)) return undefined;
    try {
        return this.renderFlowTextSlot(
            {
                key: flowTerminalMessageKey(flowName, key),
                authored,
                subject: `flow '${flowName}' ${key}`,
                shownAs: `the ${key}`,
            },
            variables,
            context,
        );
    } catch (err: unknown) {
        if (!(err instanceof FlowTextTemplateError)) throw err;
        // The run has already ended, and its verdict and history row stand: a
        // terminal text that cannot render is left off the result, so the
        // caller shows its own sentence, never the template's raw holes.
        this.logger.warn(
            `[automation] flow '${flowName}': its ${key} did not render (${err.message}), so the run's result ` +
            `carries no ${key} and the caller shows its own sentence. The run's own outcome is unaffected.`,
        );
        return undefined;
    }
}

/**
 * The body of {@link AutomationEngine.renderFlowTextSlot}; that method's
 * docblock is its contract. Every flow text slot renders here: a screen's
 * copy, a `save_notice` message, a refusal or terminal message, and a create /
 * update node's field value marked as text, asked as
 * `flows.<flow>.records.<node_id>.fields.<field>`.
 */
export function renderFlowTextSlot(
    this: Pick<NodeTextRenderingHost, 'translatedFlowTemplate' | 'getRunFlow' | 'logger'>,
    slot: FlowTextSlotTranslation,
    variables: Map<string, unknown>,
    context: AutomationContext,
): string | undefined {
    const translated = this.translatedFlowTemplate(slot, context.locale, itemOwnerPackageId(this.getRunFlow(context)));
    let translationRefusal: FlowTextTemplateError | undefined;
    if (translated !== undefined) {
        try {
            return renderTextSlot(translated.template, variables, context.currency);
        } catch (err: unknown) {
            if (!(err instanceof FlowTextTemplateError)) throw err;
            translationRefusal = err;
        }
    }
    // The authored text renders before the translation is blamed: when it
    // throws too (a `{{ amount | currency }}` hole that meets no tenant
    // default refuses both alike), its own refusal is the answer, and no line
    // tells anyone to fix a translation that is not at fault.
    const authored = renderTextSlot(slot.authored, variables, context.currency);
    if (translated !== undefined && translationRefusal !== undefined) {
        this.logger.warn(
            `[automation] ${slot.subject}: the '${translated.locale}' translation at '${slot.key}' does not ` +
            `compile (${translationRefusal.message}), so ${slot.shownAs} shows its authored text instead. Fix the ` +
            `translation's holes to match the authored text.`,
        );
    }
    return authored;
}

/** The body of {@link FlowEvaluation.translatedFlowTemplate}; that method's docblock is its contract. */
export function translatedFlowTemplate(
    this: Pick<NodeTextRenderingHost, 'i18nServiceSource' | 'logger'>,
    slot: FlowTextSlotTranslation,
    requested: string | undefined,
    ownerPackageId?: string,
): { template: string; locale: string } | undefined {
    if (typeof requested !== 'string' || requested.length === 0) return undefined;
    let service: RefusalI18nService | undefined;
    try {
        service = this.i18nServiceSource?.();
    } catch {
        return undefined;
    }
    if (!service || typeof service.t !== 'function') return undefined;
    const locale = negotiatedServiceLocale(service, requested);
    const { key } = slot;
    try {
        const template = readItemTranslation(service, key, readerTextLocale(service, key, locale, ownerPackageId), ownerPackageId);
        if (template !== undefined) return { template, locale };
    } catch (err: unknown) {
        this.logger.warn(
            `[automation] ${slot.subject}: the i18n service threw reading '${key}' ` +
            `(${err instanceof Error ? err.message : String(err)}), so ${slot.shownAs} shows its authored text.`,
        );
    }
    return undefined;
}
