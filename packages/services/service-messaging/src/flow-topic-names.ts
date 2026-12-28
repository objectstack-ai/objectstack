// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The names of the topics an environment's flows send: a `notify` step names
 * its topic by a bare string, and the email template the step names carries
 * the words. The preference options read (`preference-options.ts`) serves the
 * answer as the `label` of a topic no platform feature registered.
 *
 * ## The rule
 *
 *  - A step's name is its template's `label`, from the bundle member (one
 *    template name, one item per locale) in the reader's language: the ladder
 *    the delivery picks a member by (the reader's locale folded against the
 *    bundle's tags, the stack's declared fallback locale, `en-US`), then the
 *    bundle's lowest tag, so a template the environment holds always names
 *    its step.
 *  - A topic is named only when EVERY step that sends it has a name. One step
 *    with an inline title, or whose template cannot be resolved, leaves the
 *    topic its key: a name taken from the other steps would leave out messages
 *    the same switch turns off.
 *  - Steps that send one topic under several templates name it by all of
 *    them, each distinct label once, ordered by template name and joined by
 *    ` / `. Nothing picks one, and the order depends on neither the flow list
 *    nor the language.
 *
 * ## Which template a name means
 *
 * The one the delivery renders (ADR-0150 D3): the name is resolved by the
 * package-scoped rule from the package the step's send names, which
 * `deferredNameCallerPackage` (`@objectstack/service-automation`) decides:
 *
 *  - a flow whose shipped body is armed resolves from the package shipping it;
 *  - any other flow resolves as a caller with no package, and only where that
 *    is refused, from the package that STORES it. An environment's edit of a
 *    packaged flow is not stored by that package, so it has no second try.
 *
 * A name two packages hold is read at the resolved holder's own address, as
 * the email service's template loader reads it. A refused name names nothing.
 *
 * ## What it reads
 *
 * Per request, the environment-wide template list once, and only when a step
 * names a template; and one list per package that answers a name two packages
 * hold. Never one read per topic. A list that cannot be read rejects, as the
 * flow list does (`PreferenceOptionsSources.readFlows`).
 */

import {
    isOverridableBaseline,
    packageResolutionClosure,
    resolvePackageScopedHolders,
    type PackageClosureRegistry,
} from '@objectstack/metadata-core';
import { EMAIL_TEMPLATE_FLOOR_LOCALE, resolveBundleLocale } from '@objectstack/spec/system';
import type { NotifyStep } from './preference-options.js';

const EMAIL_TEMPLATE_TYPE = 'email_template' as const;

/** Between the names of a topic sent under several templates. */
const NAME_SEPARATOR = ' / ';

/** The registry reads the package-scoped rule is asked over (`SchemaRegistry`, `@objectstack/objectql`). */
export interface TemplateNameRegistry extends PackageClosureRegistry {
    packageScopedHoldersOf(type: string, name: string, callerPackageId?: string | null): string[];
    getPackageScopedItem(type: string, name: string, packageId: string): unknown;
    getEnvironmentScopedItem(type: string, name: string): unknown;
}

/** What the automation engine says about whose body a flow name runs (`AutomationEngine`). */
export interface FlowPackageReader {
    /** The package whose OWN body is armed under a flow name, or under its `PACKAGE/NAME` slot. */
    armedFlowPackage(name: string): string | undefined;
    /** `packageId` when that package ships a flow of this name. */
    packagedFlowSlotOwner(name: string, packageId: string): string | undefined;
}

/** What the names are read from, each asked when a request arrives. */
export interface FlowTopicNameSources {
    /** The served `email_template` items: the environment's list, or one package's. */
    readTemplates(packageId?: string): Promise<readonly unknown[]>;
    /** The metadata registry; `undefined` when the kernel has none, and then every template name has one holder. */
    getRegistry(): TemplateNameRegistry | undefined;
    /** The automation engine; `undefined` when the kernel has none. */
    getFlowPackages(): FlowPackageReader | undefined;
    /** The stack's declared fallback locale (`i18n.fallbackLocale`, else `defaultLocale`). */
    getFallbackLocale(): string | undefined;
}

/**
 * {@link FlowTopicNameSources} over a kernel's services, each looked up when
 * it is asked (`service` answers `undefined` for one that is not registered).
 * The template list is the one the email service's loader reads
 * (`getMetaItemsForExecution`).
 */
export function flowTopicNameSources(service: <T>(name: string) => T | undefined): FlowTopicNameSources {
    return {
        readTemplates: async (packageId) => {
            const protocol = service<{
                getMetaItemsForExecution?(q: { type: string; packageId?: string }): Promise<{ items?: unknown[] }>;
            }>('protocol');
            if (typeof protocol?.getMetaItemsForExecution !== 'function') return [];
            const read = await protocol.getMetaItemsForExecution({
                type: EMAIL_TEMPLATE_TYPE,
                ...(packageId !== undefined ? { packageId } : {}),
            });
            return read?.items ?? [];
        },
        getRegistry: () => {
            const registry = service<{ registry?: Partial<TemplateNameRegistry> }>('objectql')?.registry;
            return typeof registry?.packageScopedHoldersOf === 'function'
                && typeof registry.getPackageScopedItem === 'function'
                && typeof registry.getEnvironmentScopedItem === 'function'
                ? (registry as TemplateNameRegistry)
                : undefined;
        },
        getFlowPackages: () => {
            const engine = service<Partial<FlowPackageReader>>('automation');
            return typeof engine?.armedFlowPackage === 'function' && typeof engine.packagedFlowSlotOwner === 'function'
                ? (engine as FlowPackageReader)
                : undefined;
        },
        getFallbackLocale: () => {
            try {
                return service<{ getFallbackLocale?(): string | undefined }>('i18n')?.getFallbackLocale?.();
            } catch {
                // A misbehaving i18n service costs a rung of the ladder, never the list.
                return undefined;
            }
        },
    };
}

/** The names of the topics `steps` send, in `locale`; a topic with no name is absent. */
export async function readFlowTopicNames(
    sources: FlowTopicNameSources,
    steps: readonly NotifyStep[],
    locale: string | undefined,
): Promise<Map<string, string>> {
    const byTopic = new Map<string, NotifyStep[]>();
    for (const step of steps) byTopic.set(step.topic, [...(byTopic.get(step.topic) ?? []), step]);

    const registry = sources.getRegistry();
    const flowPackages = sources.getFlowPackages();
    const locales = [locale, sources.getFallbackLocale(), EMAIL_TEMPLATE_FLOOR_LOCALE];
    const lists = new Map<string | undefined, Promise<readonly unknown[]>>();
    const listAt = (address: string | undefined): Promise<readonly unknown[]> => {
        let list = lists.get(address);
        if (!list) lists.set(address, (list = sources.readTemplates(address)));
        return list;
    };

    const names = new Map<string, string>();
    for (const [topic, sent] of byTopic) {
        if (sent.some((step) => step.template === undefined)) continue;
        const found: Array<{ template: string; label: string }> = [];
        for (const step of sent) {
            const template = step.template!;
            const at = registry ? templateAddress(registry, flowPackages, step, template) : { packageId: undefined };
            const label = at && templateLabel(await listAt(at.packageId), template, locales);
            if (!label) break;
            found.push({ template, label });
        }
        if (found.length < sent.length) continue;
        found.sort((a, b) => compare(a.template, b.template) || compare(a.label, b.label));
        names.set(topic, [...new Set(found.map((f) => f.label))].join(NAME_SEPARATOR));
    }
    return names;
}

/** By code unit, so the order is the same in every language. */
function compare(a: string, b: string): number {
    return a < b ? -1 : a > b ? 1 : 0;
}

/** Where a template's bundle is read: one package's list, or the environment's (`packageId` absent). */
interface TemplateAddress {
    packageId: string | undefined;
}

/** Where the template `step` sends is read, or `undefined` when its name is refused. */
function templateAddress(
    registry: TemplateNameRegistry,
    flowPackages: FlowPackageReader | undefined,
    step: NotifyStep,
    template: string,
): TemplateAddress | undefined {
    const { flow, packageId } = step;
    if (flow === undefined || packageId === undefined) return addressFor(registry, template, null);
    const shippedBodyArmed = [flow, `${packageId}/${flow}`].some((key) => flowPackages?.armedFlowPackage(key) === packageId);
    if (shippedBodyArmed) return addressFor(registry, template, packageId);
    // Refused for a caller with no package: the package storing the flow is
    // asked, never the one whose shipped flow the environment edited.
    return addressFor(registry, template, null)
        ?? (flowPackages?.packagedFlowSlotOwner(flow, packageId) === undefined
            ? addressFor(registry, template, packageId)
            : undefined);
}

/**
 * The address the email service's loader reads the bundle of `name` at, for a
 * send made from `callerPackageId`: the environment's list, unless two or
 * more packages hold the name (the built-in templates, which rank below any
 * of them, aside); then the resolved holder's own.
 */
function addressFor(registry: TemplateNameRegistry, name: string, callerPackageId: string | null): TemplateAddress | undefined {
    const resolveOver = (packageHolders: readonly string[]) =>
        resolvePackageScopedHolders(
            { type: EMAIL_TEMPLATE_TYPE, name, callerPackageId },
            {
                packageHolders,
                packageItem: (id) => registry.getPackageScopedItem(EMAIL_TEMPLATE_TYPE, name, id),
                environmentItem: () => registry.getEnvironmentScopedItem(EMAIL_TEMPLATE_TYPE, name),
            },
            (caller) => packageResolutionClosure(registry, caller),
        );
    const resolved = resolveOver(registry.packageScopedHoldersOf(EMAIL_TEMPLATE_TYPE, name, callerPackageId));
    if (resolved.status === 'refused') return undefined;
    const holders = registry.packageScopedHoldersOf(EMAIL_TEMPLATE_TYPE, name, null);
    const ranked = holders.filter((id) => !isOverridableBaseline(EMAIL_TEMPLATE_TYPE, id));
    if (ranked.length < 2) return { packageId: undefined };
    const holderOf = (r: ReturnType<typeof resolveOver>): string | undefined =>
        r.status === 'resolved' && r.holder.kind === 'package' && ranked.includes(r.holder.packageId) ? r.holder.packageId : undefined;
    // A caller holding only an ADDITION to another package's bundle (a locale
    // it does not ship) holds no name for anyone else, so it is no address:
    // the name is resolved again over the holders every other reader sees.
    const packageId = holderOf(resolved) ?? holderOf(resolveOver(holders));
    return packageId === undefined ? undefined : { packageId };
}

/** The label of `template` in the first of `locales` its bundle folds to, else its lowest tag's. */
function templateLabel(items: readonly unknown[], template: string, locales: ReadonlyArray<string | undefined>): string | undefined {
    const members = new Map<string, Record<string, unknown>>();
    for (const entry of items) {
        const item = entry as Record<string, unknown> | null;
        if (!item || typeof item !== 'object' || item.name !== template) continue;
        const tag = typeof item.locale === 'string' ? item.locale : EMAIL_TEMPLATE_FLOOR_LOCALE;
        const held = members.get(tag);
        // One locale twice: any other package's copy before the built-in one.
        if (!held || isOverridableBaseline(EMAIL_TEMPLATE_TYPE, held._packageId as string | undefined)) members.set(tag, item);
    }
    const tags = [...members.keys()].sort();
    const bundle: Record<string, true> = Object.fromEntries(tags.map((tag) => [tag, true] as const));
    let tag = tags[0];
    for (const requested of locales) {
        const folded = requested ? resolveBundleLocale(bundle, requested) : undefined;
        if (folded !== undefined) {
            tag = folded;
            break;
        }
    }
    const label = tag === undefined ? undefined : members.get(tag)?.label;
    return typeof label === 'string' && label.trim() ? label.trim() : undefined;
}
