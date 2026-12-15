// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0164 D1, point 1 「三处都拦」] Step 1c-agent-bounds of
 * `POST /api/v1/marketplace/install-local`
 * (`MarketplaceInstallLocalPlugin.handleInstall`): every agent the install
 * would register is judged against the customer-agent bounds, with the one
 * judgement the package build and the publish gate run
 * (`customerAgentBoundViolations`, `@objectstack/lint/runtime`).
 *
 * WHICH agents is the registration's answer, read off the code that registers
 * them (the engine's `manifest` service, `@objectstack/objectql`), never a
 * narrower walk of its own — an agent this step does not see is an agent the
 * install registers unjudged:
 *
 *  - the flat body of a single-package artifact: its `agents`, and the
 *    `agents` of each entry of its `plugins` (`registerApp` → step 7,
 *    `registerPlugin`, which does not recurse into a plugin's own `plugins`);
 *  - each `packages[]` entry's `manifest`: the same two collections, under
 *    that entry's package id;
 *  - the residual top level of a multi-package artifact — the top-level
 *    agents no package body declares — as the residual rule answers it
 *    (`unclaimedTopLevel`, `@objectstack/metadata`, the one copy both boot
 *    doors and the engine read; ⛔ never re-derived here). The top level's
 *    `plugins` are not a residual collection, so nothing of them registers.
 *
 * Each agent is judged under the name it registers under: the body
 * collections take `name`, else `id` (`resolveMetadataItemName`); the residual
 * keys on `name` alone. So an agent written with `id` and no `name` is judged
 * under its `id`, platform names included, and its name row points at `id`.
 *
 * The skills an agent may name are every skill the install delivers (each
 * body's and each of its plugins', and the residual's) and the deployment's,
 * as the protocol's listing answers them. A listed skill stamped with the id
 * of a package this install delivers is the installed version's: the
 * delivered version replaces it, so it does not count. A skill in neither is
 * refused only when that listing answered.
 *
 * [#40906] The body judged is the one the registration reads: the door hands
 * this step the artifact CONVERTED forward (ADR-0087 D2), never the body as
 * posted. An older package's agent that carries the retired `access` /
 * `permissions` arrives with both keys deleted and is judged like any other,
 * an agent inside a composed artifact's `packages[i].manifest` included: the
 * conversion reaches each entry's body, and [#41203] the steps that read the
 * entries through the artifact resolver (1d, 2a, 2b) read that converted
 * body too, so the entry installs. One shape is refused at an older floor
 * too: an agent under a body's `plugins[].agents` (the conversion does not
 * reach `plugins[]`, so the keys survive to the rows below, 422
 * `VALIDATION_ERROR`).
 * An agent that still carries one after the conversion (a body whose declared
 * floor postdates the retirement, or one that declares no range, which the
 * registration does not convert) is refused here with the agent schema's own
 * tombstone prescription ({@link retiredAgentKeyInstallRefusals}): the
 * registration does not parse an agent body, and the unmanaged copy converts
 * each item floor-blind, so neither branch would otherwise refuse it. The
 * keys are not bounds of `agent-authoring-withdrawn` any more; the row carries
 * no rule, only the tombstone's words, so each key keeps one prescription.
 *
 * [#41204] On the managed branch, an agent that passes both judgements above
 * is then parsed whole by the schema the save door judges an agent by
 * ({@link agentSpecInstallRefusal}): the registration stores an agent body
 * unparsed, so without this a key the strict agent shape refuses (`tenantId`,
 * `knowledge`, any unknown key) or a value it refuses registered intact,
 * while the unmanaged copy writes each agent through the save door and is
 * refused `422 INVALID_METADATA`. The managed refusal takes that code and
 * status. The unmanaged branch is not judged here: the save door answers it.
 *
 * Pure: it reads what it is handed and writes nothing.
 */

import { artifactPackageId } from '@objectstack/core';
import { unclaimedTopLevel } from '@objectstack/metadata';
import { AGENT_AUTHORING_WITHDRAWN, customerAgentBoundViolations } from '@objectstack/lint/runtime';
import { AgentSchema } from '@objectstack/spec/ai';
import { getMetadataTypeSchema } from '@objectstack/spec/kernel';

type Rec = Record<string, any>;

const isRec = (v: unknown): v is Rec => v !== null && typeof v === 'object' && !Array.isArray(v);
const arrayOf = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** One agent the install would register, with where it sits in the posted artifact. */
export interface DeliveredAgent {
    /** The agent as the artifact carries it. */
    readonly agent: unknown;
    /** The name it registers under (`name`, else `id`); `undefined` when it has neither. */
    readonly name: string | undefined;
    /** Which key that name was read from — where a platform-name row points. */
    readonly nameKey: 'name' | 'id';
    /** Its path in the posted artifact, e.g. `packages[1].manifest.plugins[0].agents[2]`. */
    readonly path: string;
    /** The package it registers under — on a multi-package artifact only. */
    readonly packageId?: string;
}

/** What the install delivers that the bounds read. */
export interface DeliveredAgents {
    readonly agents: readonly DeliveredAgent[];
    /** Every skill the install delivers, to be registered beside the agents. */
    readonly skills: readonly unknown[];
    /** Every package id the install delivers (the residual's owner included). */
    readonly packageIds: readonly string[];
}

/** One refusal row of step 1c-agent-bounds. */
export interface AgentBoundsInstallRefusal {
    readonly rule: typeof AGENT_AUTHORING_WITHDRAWN;
    readonly agent: string;
    readonly path: string;
    readonly message: string;
    readonly hint: string;
    /** The delivered package the agent belongs to — on a multi-package artifact only. */
    readonly packageId?: string;
}

/**
 * [#40906] One retired agent key a delivered agent still carries after the
 * forward conversion. No `rule` and no `hint`: `message` is the agent
 * schema's own tombstone prescription, which says what to do.
 */
export interface RetiredAgentKeyInstallRefusal {
    readonly agent: string;
    readonly path: string;
    readonly message: string;
    /** The delivered package the agent belongs to — on a multi-package artifact only. */
    readonly packageId?: string;
}

/** [#41204] The first delivered agent the save door's agent schema refuses. */
export interface AgentSpecInstallRefusal {
    readonly agent: string;
    /** Its path in the posted artifact, e.g. `agents[0]`. */
    readonly path: string;
    /** `agent 'NAME' failed spec validation: FINDINGS`, as the unmanaged copy words it. */
    readonly message: string;
    /** The delivered package the agent belongs to — on a multi-package artifact only. */
    readonly packageId?: string;
}

/**
 * The agent keys retired by tombstone that this step reads (#40906, ADR-0049).
 * The forward conversion `agent-access-permissions-removed` deletes both from
 * a body whose floor predates the retirement.
 */
const RETIRED_AGENT_KEYS = ['access', 'permissions'] as const;

/** The name a body collection registers an agent under — `resolveMetadataItemName`'s chain for a non-view item. */
function registeredName(agent: unknown): { name: string | undefined; nameKey: 'name' | 'id' } {
    if (!isRec(agent)) return { name: undefined, nameKey: 'name' };
    if (agent.name) return { name: typeof agent.name === 'string' ? agent.name : undefined, nameKey: 'name' };
    if (agent.id) return { name: typeof agent.id === 'string' ? agent.id : undefined, nameKey: 'id' };
    return { name: undefined, nameKey: 'name' };
}

/**
 * Where a collection of a single-package artifact sits: at the top level, or
 * — when the body is wrapped (`{ manifest: { … } }`) and the top level does
 * not carry it — under that `manifest`, which is where the flattened body
 * read it from.
 */
function flatPrefix(artifact: Rec, key: string): string {
    if (Array.isArray(artifact[key])) return '';
    return isRec(artifact.manifest) && Array.isArray(artifact.manifest[key]) ? 'manifest.' : '';
}

/** A body flat — its manifest fields beside its collections, the collections winning — as the install reads one. */
function flat(body: Rec): Rec {
    if (!isRec(body.manifest)) return body;
    const { manifest: meta, ...sections } = body;
    return { ...meta, ...sections };
}

/**
 * Every agent the install would register, every skill it delivers, and every
 * package id it delivers — read the way the registration reads the artifact.
 */
export function deliveredAgents(artifact: Rec): DeliveredAgents {
    const agents: DeliveredAgent[] = [];
    const skills: unknown[] = [];
    const packageIds: string[] = [];

    const push = (agent: unknown, path: string, packageId: string | undefined): void => {
        agents.push({ agent, ...registeredName(agent), path, ...(packageId !== undefined ? { packageId } : {}) });
    };
    // One body: its own agents and skills, then each nested plugin's.
    const walkBody = (
        body: Rec,
        prefixOf: (key: string) => string,
        packageId: string | undefined,
    ): void => {
        arrayOf(body.agents).forEach((agent, i) => push(agent, `${prefixOf('agents')}agents[${i}]`, packageId));
        skills.push(...arrayOf(body.skills));
        arrayOf(body.plugins).forEach((plugin, p) => {
            // `registerApp` step 7 takes any non-null object entry.
            if (plugin === null || typeof plugin !== 'object') return;
            const at = `${prefixOf('plugins')}plugins[${p}]`;
            arrayOf((plugin as Rec).agents).forEach((agent, i) => push(agent, `${at}.agents[${i}]`, packageId));
            skills.push(...arrayOf((plugin as Rec).skills));
        });
    };

    if (!Array.isArray(artifact.packages)) {
        const body = flat(artifact);
        const id = artifactPackageId(body);
        if (id !== undefined) packageIds.push(id);
        walkBody(body, (key) => flatPrefix(artifact, key), undefined);
        return { agents, skills, packageIds };
    }

    artifact.packages.forEach((entry: unknown, n: number) => {
        if (!isRec(entry) || !isRec(entry.manifest)) return;
        const body = flat(entry.manifest);
        const id = artifactPackageId(body);
        if (id !== undefined) packageIds.push(id);
        walkBody(body, () => `packages[${n}].manifest.`, id);
    });

    // The residual: the top-level items no body declares, as the residual rule
    // answers. An artifact that rule cannot read (a malformed `packages[]`
    // entry, which the registration refuses too) is judged on its whole top
    // level, so the step never judges fewer agents than may register.
    let residual: ReturnType<typeof unclaimedTopLevel>;
    try { residual = unclaimedTopLevel(artifact); } catch { residual = undefined; }
    const ownerId = residual !== undefined
        ? (typeof residual.ownerId === 'string' ? residual.ownerId : undefined)
        : artifactPackageId(isRec(artifact.manifest) ? artifact.manifest : artifact);
    if (ownerId !== undefined && !packageIds.includes(ownerId)) packageIds.push(ownerId);
    const residualAgents: Array<{ index: number; item: unknown }> = residual !== undefined
        ? residual.items.filter((r) => r.type === 'agent').map((r) => ({ index: r.index, item: r.item }))
        : arrayOf(artifact.agents).map((item, index) => ({ index, item }));
    for (const { index, item } of residualAgents) push(item, `agents[${index}]`, ownerId);
    skills.push(...(residual !== undefined
        ? residual.items.filter((r) => r.type === 'skill').map((r) => r.item)
        : arrayOf(artifact.skills)));
    return { agents, skills, packageIds };
}

/**
 * The refusal rows for the agents `delivered` carries, judged against the
 * delivered skills and the deployment's `listed` skills (`undefined` when no
 * listing answered: a skill named in no delivered package is then not judged).
 */
export function agentBoundsInstallRefusals(
    delivered: DeliveredAgents,
    listed: readonly unknown[] | undefined,
): AgentBoundsInstallRefusal[] {
    const delivering = new Set(delivered.packageIds);
    const deployment = (listed ?? []).filter((skill) => {
        if (!isRec(skill)) return true;
        const owner = skill._packageId ?? skill.packageId;
        return !(typeof owner === 'string' && delivering.has(owner));
    });
    const catalog = { skills: [...delivered.skills, ...deployment], complete: listed !== undefined };
    return delivered.agents.flatMap((d) => {
        const label = d.name ?? d.path;
        const judged = isRec(d.agent) && d.name !== undefined && d.nameKey === 'id' ? { ...d.agent, name: d.name } : d.agent;
        return customerAgentBoundViolations(judged, catalog).map((v) => ({
            ...(d.packageId !== undefined ? { packageId: d.packageId } : {}),
            rule: AGENT_AUTHORING_WITHDRAWN,
            agent: label,
            path: `${d.path}.${v.key === '' ? d.nameKey : v.key}`,
            message: `agent "${label}": ${v.message}`,
            hint: v.hint,
        }));
    });
}

/**
 * [#40906] A row for each retired agent key ({@link RETIRED_AGENT_KEYS}) an
 * agent of `delivered` — the CONVERTED artifact's — still carries, worded by
 * the agent schema's own tombstone for that key (read off the parse, never
 * restated here). Empty when no agent carries one.
 */
export function retiredAgentKeyInstallRefusals(delivered: DeliveredAgents): RetiredAgentKeyInstallRefusal[] {
    return delivered.agents.flatMap((d) => {
        if (!isRec(d.agent)) return [];
        const agent = d.agent;
        if (!RETIRED_AGENT_KEYS.some((key) => agent[key] !== undefined)) return [];
        const parsed = AgentSchema.safeParse(agent);
        if (parsed.success) return [];
        const label = d.name ?? d.path;
        return RETIRED_AGENT_KEYS.flatMap((key) => {
            const issue = parsed.error.issues.find((i) => i.path.length === 1 && i.path[0] === key);
            if (issue === undefined) return [];
            return [{
                ...(d.packageId !== undefined ? { packageId: d.packageId } : {}),
                agent: label,
                path: `${d.path}.${key}`,
                message: `agent "${label}": ${issue.message}`,
            }];
        });
    });
}

/**
 * [#41204] The first agent of `delivered` — the CONVERTED artifact's — that
 * the save door's schema for an agent (`getMetadataTypeSchema('agent')`, the
 * registry `resolveOverlaySchema` reads) refuses, with its findings rendered
 * the way the unmanaged copy's refusal renders them (the first three as
 * `path: message`, root issues at `<root>`, then a `(+N more)` tail), or
 * `undefined` when every agent parses. The first only, as the unmanaged
 * copy stops at its first refused item.
 */
export function agentSpecInstallRefusal(delivered: DeliveredAgents): AgentSpecInstallRefusal | undefined {
    const schema = getMetadataTypeSchema('agent') ?? AgentSchema;
    for (const d of delivered.agents) {
        const parsed = schema.safeParse(d.agent);
        if (parsed.success) continue;
        const issues = parsed.error.issues;
        const findings = issues.slice(0, 3)
            .map((i) => `${i.path.map(String).join('.') || '<root>'}: ${i.message}`)
            .join('; ')
            + (issues.length > 3 ? ` (+${issues.length - 3} more)` : '');
        const label = d.name ?? d.path;
        return {
            ...(d.packageId !== undefined ? { packageId: d.packageId } : {}),
            agent: label,
            path: d.path,
            message: `agent '${label}' failed spec validation: ${findings}`,
        };
    }
    return undefined;
}

