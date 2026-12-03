// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [cloud ADR-0118 D5] The metadata save door's half of the app skill text cap:
 * a `skill` save that would put the app (package) it lands in over
 * `PACKAGE_SKILL_TEXT_CAP` characters of `ask` skill text is refused
 * `422 INVALID_METADATA`, and the refusal names the app, its total after the
 * save and the cap. Every writer reaches it — Studio, the REST metadata API,
 * an MCP draft save — because they all write through `saveMetaItem`.
 *
 * ## One measure, not a second rule
 *
 * The cap, the measure and the sentence are `@objectstack/spec`'s — the exports
 * `os validate` / `os build` and Studio's Skills page read, and the measure the
 * hosted `ask` runtime counts. What this module owns is the READ: which skills
 * the app holds beside the one being saved.
 *
 * ## The read
 *
 * The app is the package the save LANDS IN (the save door's landing binding,
 * the one the permission-set name refusal judges against). Its skills are the
 * served list of that package (`getMetaItems`), with pending drafts shown for a
 * draft save (`previewDrafts`) — the set the draft is reviewed and published
 * into. The saved body replaces the skill of its name, or joins the set.
 *
 * ## What is refused
 *
 * A save after which the app's total is over the cap AND higher than before.
 * An app already over the cap (shipped that way, or stored before this door
 * judged it) can still be brought down one skill at a time: a save that lowers
 * the total is accepted even while the total stays over. A package-less skill
 * belongs to no app and is not judged.
 */

import {
    PACKAGE_SKILL_TEXT_CAP,
    packageSkillTextCapMessage,
    packageSkillTextTotal,
    type PackageSkillTextSource,
} from '@objectstack/spec/ai';
import type { MetadataIssueEntry } from './protocol-metadata-issues.js';
import type { ProtocolHost } from './protocol-host.js';

export type PackageSkillTextCapRefusal = Error & {
    code: 'INVALID_METADATA';
    status: 422;
    issues: MetadataIssueEntry[];
};

/**
 * The refusal of a `skill` save that would put the app it lands in over the
 * skill text cap, or `undefined` when the save is within it (or not a skill
 * save, or lands in no package).
 */
export async function packageSkillTextCapRefusal(
    host: Pick<ProtocolHost, 'getMetaItems'>,
    item: unknown,
    name: string,
    landsIn: string | null,
    mode: string | undefined,
): Promise<PackageSkillTextCapRefusal | undefined> {
    if (landsIn === null || landsIn === '') return undefined;
    if (!item || typeof item !== 'object' || Array.isArray(item)) return undefined;
    const listed = ((await host.getMetaItems({ type: 'skill', packageId: landsIn, previewDrafts: mode === 'draft' }))?.items
        ?? []) as Array<PackageSkillTextSource & { _packageId?: unknown }>;
    const held = listed.filter((s) => s && (s._packageId === undefined || s._packageId === landsIn));
    const others = held.filter((s) => s.name !== name);
    const before = packageSkillTextTotal(held);
    const total = packageSkillTextTotal([...others, item as PackageSkillTextSource]);
    if (total <= PACKAGE_SKILL_TEXT_CAP || total <= before) return undefined;
    const sentence = packageSkillTextCapMessage(landsIn, total);
    const err = new Error(`skill/${name}: ${sentence} Nothing was saved.`) as PackageSkillTextCapRefusal;
    err.code = 'INVALID_METADATA';
    err.status = 422;
    err.issues = [{ path: '', message: sentence, code: 'custom' }];
    return err;
}
