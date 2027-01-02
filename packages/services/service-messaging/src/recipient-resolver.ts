// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { USER_BAN_FIELDS, accountIdsByAddress, hasPlatformAdminStanding, isGrantActive, isUserBanInForce } from '@objectstack/core';
import type { IDataEngine, IOwnershipQueueService, IPositionCompanyHoldersService } from '@objectstack/spec/contracts';
import { resolveInjectedColumnProvenance } from '@objectstack/spec/data';
import { createRecordWallOrganizationResolver, type PackageScopedRefusal, type RecordOrganizationResolver } from '@objectstack/metadata-core';
import { isObjectAbsentError } from '@objectstack/types';
import type { Audience, AudienceSpec } from './messaging-service.js';
import { FAN_OUT_SYSTEM_CONTEXT } from './fan-out-system-context.js';

/**
 * Cheap "looks like an email" heuristic so we attempt id resolution. Hand-rolled
 * (no regex) to stay strictly linear — the obvious `^[^\s@]+@[^\s@]+\.[^\s@]+$`
 * has overlapping quantifiers (the `.` is also in `[^\s@]`) and backtracks
 * polynomially on adversarial input (ReDoS). This is O(n).
 */
function looksLikeEmail(s: string): boolean {
    if (!s || /\s/.test(s)) return false; // single char-class test — linear
    const at = s.indexOf('@');
    if (at <= 0 || at !== s.lastIndexOf('@') || at === s.length - 1) return false;
    const domain = s.slice(at + 1);
    const dot = domain.indexOf('.');
    // a dot in the domain, not first or last char
    return dot > 0 && dot < domain.length - 1;
}

/** The user identity object an email-shaped recipient is resolved against. */
export const USER_OBJECT = 'sys_user';
/** Tenant-membership object backing `role:` expansion (`sys_member.role`). */
export const MEMBER_OBJECT = 'sys_member';
/** Team-membership object backing `team:` expansion (`sys_team_member.team_id`). */
export const TEAM_MEMBER_OBJECT = 'sys_team_member';
/**
 * The team object a `team:` audience names: the team is read here, in the
 * emitting organization, before its memberships are (`sys_team_member` carries
 * no organization of its own).
 */
const TEAM_OBJECT = 'sys_team';

/**
 * [#32445, ruling 6810324463 letter A] The one organization-wide audience:
 * every member of the EMITTING organization — every `sys_member` row of
 * {@link ResolveContext.organizationId}, whatever its `role` (none, or one
 * outside the built-in four, included).
 *
 * A closed literal. The organization is the emit's own, exactly as `role:`
 * scopes to it; ⛔ it is never read from the audience string, so no spelling
 * of this selector names another organization. Every other value under the
 * `org:` prefix is refused — warned, 0 recipients — rather than read as a bare
 * user id: a misspelt organization-wide send must not look like a send.
 */
export const ORGANIZATION_MEMBERS_AUDIENCE = 'org:members';
/** The selector namespace {@link ORGANIZATION_MEMBERS_AUDIENCE} lives in; reserved whole. */
export const ORGANIZATION_AUDIENCE_PREFIX = 'org:';

/** The prefix of a `queue:NAME` audience — the members of that ownership queue (ADR-0142) in the emitting organization. */
const QUEUE_AUDIENCE_PREFIX = 'queue:';
/** The prefix of a `queue_of:OBJECT:ID` audience — the members of the ownership queue that record sits in. */
const QUEUE_OF_AUDIENCE_PREFIX = 'queue_of:';
/** The two columns that say which queue a record sits in (ADR-0142 D3): `queue` names it, and `owner_id` is empty. */
const QUEUE_FIELD = 'queue';
const QUEUE_OWNER_FIELD = 'owner_id';

/** The prefix of a `position:NAME` audience — the people who hold that position now in the emitting organization. */
const POSITION_AUDIENCE_PREFIX = 'position:';
/** The assignments of positions to people (ADR-0057 D4): `position` is the position's machine name. */
const POSITION_ASSIGNMENT_OBJECT = 'sys_user_position';

/** The prefix of a `role:NAME` audience — the holders of that role in the emitting organization. */
export const ROLE_AUDIENCE_PREFIX = 'role:';

/**
 * Whether `spec` is a `role:NAME` audience, read exactly as
 * {@link RecipientResolver} reads it (trimmed, then the prefix). The one
 * spelling of that test, so a caller that treats `role:` apart from the other
 * selectors cannot disagree with the resolver about which spec is one.
 */
export function isRoleAudience(spec: AudienceSpec): boolean {
    return typeof spec === 'string' && spec.trim().startsWith(ROLE_AUDIENCE_PREFIX);
}

/**
 * Rows read per page by a membership expansion (`org:members`, `role:`,
 * `team:`). Each expansion pages to the end — there is no cap, so a large
 * membership is never truncated without a word.
 */
export const MEMBERSHIP_PAGE_SIZE = 1000;

/**
 * Conventional owner/assignee field names tried, in order, for `owner_of:`
 * audience resolution. This is the sole home for the convention: the audit
 * writer's kernel-side assignment notifier (which mirrored this list) was
 * removed in framework#3403 — `owner_of:` is an explicit, caller-requested
 * audience, not a field-name heuristic applied to every write.
 */
const DEFAULT_OWNER_FIELDS = ['owner_id', 'assigned_to', 'assignee_id', 'owner', 'assignee'];

export interface RecipientResolverLogger {
    warn(...args: unknown[]): void;
    info?(...args: unknown[]): void;
}

export interface RecipientResolverOptions {
    /** Resolve the runtime data engine. `undefined` on a minimal/test stack. */
    getData(): IDataEngine | undefined;
    logger: RecipientResolverLogger;
    /**
     * The `ownership-queue` service `queue:` and `queue_of:` expand through,
     * asked on every use. Absent, or answering `undefined` (a composition
     * without `@objectstack/plugin-sharing`), there is no queue: both name
     * nobody, with a warning that says so.
     */
    getOwnershipQueues?(): QueueMemberSource | undefined;
    /**
     * The `position-company-holders` service a `position:` audience kept within
     * one company is read through ({@link ResolveContext.positionsWithinCompany}),
     * asked on every use. Absent, such an audience names nobody, with a warning.
     */
    getPositionCompanyHolders?(): IPositionCompanyHoldersService | undefined;
    /** Identity object for email→id resolution (default {@link USER_OBJECT}). */
    userObject?: string;
    /** Membership object for `role:` (default {@link MEMBER_OBJECT}). */
    memberObject?: string;
    /** Membership object for `team:` (default {@link TEAM_MEMBER_OBJECT}). */
    teamMemberObject?: string;
    /** Owner field candidates for `owner_of:` (default {@link DEFAULT_OWNER_FIELDS}). */
    ownerFields?: string[];
    /** Rows per page of a membership expansion (default {@link MEMBERSHIP_PAGE_SIZE}; tests shrink it). */
    membershipPageSize?: number;
}

/** The one member of the ownership-queue service the resolver reads, looked up structurally. */
export type QueueMemberSource = Pick<IOwnershipQueueService, 'expandMembers'>;

export interface ResolveContext {
    /**
     * The package the audience was written in, which a `queue:` name is read
     * from (ADR-0150 D3, `OwnershipQueueCallerPackage`); absent, the
     * environment-wide read. No other spec reads it.
     */
    callerPackageId?: string;
    /**
     * Keep every `position:` audience to the holders whose post covers this
     * company: `company` is the one a record is marked with, `null` for a record
     * marked with none (the holders at the top of the group answer for it).
     * Absent, every holder. In an organization with fewer than two companies it
     * changes nothing. No other spec reads it.
     */
    positionsWithinCompany?: PositionsWithinCompany;
    /**
     * The emitting organization: the one organization `role:`, `position:`, `queue:`,
     * `queue_of:` and `org:members` resolve in — each resolves to nobody
     * without it — the one
     * a `team:` team and an `owner_of:` record are read in, and the one every
     * recipient the audience resolves to must be a member of, whatever spec
     * produced it.
     */
    organizationId?: string;
}

/** See {@link ResolveContext.positionsWithinCompany}. */
export interface PositionsWithinCompany {
    readonly company: string | null;
}

/** What {@link RecipientResolver.judgeQueued} reads of a queued delivery. */
export interface QueuedRecipient {
    readonly recipientId: string;
    readonly organizationId?: string;
}

/** {@link RecipientResolver.judgeQueued}'s answer; a delivery in neither set is sent. */
export interface QueuedRecipientVerdicts<T> {
    /** Its recipient is a user who is no current member of its organization. */
    readonly departed: ReadonlySet<T>;
    /** Whether its recipient is a member could not be read. */
    readonly unjudged: ReadonlySet<T>;
}

/** How many recipients one membership read asks about. */
const RECIPIENT_MEMBERSHIP_CHUNK = 100;

/**
 * Whether `spec` is in the `org:` namespace ({@link ORGANIZATION_MEMBERS_AUDIENCE}
 * and the values it refuses), read exactly as {@link RecipientResolver} reads
 * it (trimmed, then the prefix). The one spelling of that test, so a caller
 * that resolves the namespace apart cannot disagree with the resolver.
 */
export function isOrganizationAudience(spec: AudienceSpec): boolean {
    return typeof spec === 'string' && spec.trim().startsWith(ORGANIZATION_AUDIENCE_PREFIX);
}

/**
 * One resolved recipient. `member` marks an id a membership read of the
 * emitting organization already returned (`role:`, `org:members`, `position:`,
 * `queue:`, `queue_of:`), so the
 * organization filter need not ask about it again; `address` is the email it
 * was named by, kept so a user outside the emitting organization falls back
 * to the address exactly as an email no user holds does.
 */
interface ResolvedRecipient {
    readonly id: string;
    readonly member?: boolean;
    readonly address?: string;
}

/**
 * RecipientResolver (ADR-0030 P1) — expands an {@link Audience} into a flat,
 * de-duplicated list of recipient **user ids**.
 *
 * Reuses the platform's existing identity/membership object model (the same
 * `sys_member.role` / `sys_team_member.team_id` graph `plugin-sharing`'s
 * `TeamGraphService` reads) by querying it directly through the data engine —
 * so `service-messaging` gains no backward dependency on a plugin. This is the
 * single home for recipient resolution: the inbox channel no longer does its
 * own email→id fallback (that moved here per ADR-0030 P1).
 *
 * Supported audience specs:
 *   - `'<userId>'`            → the id verbatim (a member of the emitting organization, see below)
 *   - `'user:<id>'`           → the id (prefix stripped; the same)
 *   - `'<email>'`             → `sys_user` lookup by email → id (verbatim on miss; the same)
 *   - `'role:<name>'`         → `sys_member` where `role = name` in the emitting organization (nobody without one)
 *   - `'position:<name>'`     → the people who hold that position now in the emitting organization (nobody without one)
 *   - `'org:members'`         → every `sys_member` of the emitting organization
 *   - `'team:<id>'`           → `sys_team_member` where `team_id = id`, for a team of the emitting organization
 *   - `'owner_of:<obj>:<id>'` → the owner field of that record, read in the emitting organization
 *   - `{ ownerOf: { object, id } }` → same, structured form
 *   - `'queue:<name>'`        → the members of that ownership queue in the emitting organization (nobody without one)
 *   - `'queue_of:<obj>:<id>'` → the members of the queue that record sits in (`owner_id` empty, `queue` set); nobody when it sits in none
 *
 * The two queue specs (ADR-0142) are expanded by the `ownership-queue` service,
 * the one reader of who is in a queue, which the queue's access path and a
 * `queue` approver also ask. This package reads no queue table of its own.
 *
 * Every recipient an emit resolves is a member of its organization
 * ({@link ResolveContext.organizationId}), whatever spec produced it: the
 * resolved ids pass one membership filter ({@link RecipientResolver.outsiders})
 * before they are returned. A queue's members are judged as they are
 * expanded ({@link RecipientResolver.confirmedMembers}), because a member
 * row may hold text that is no user's id, and a position's holders so too. A user of the install who is not a member is not a
 * recipient — an id names nobody (warned, 0 recipients), an email is kept
 * verbatim as one no user holds. A recipient that is no user (an address no
 * user holds, a phone number) passes as before. A team, or a record, outside
 * the emitting organization answers as a missing one does. With no emitting
 * organization, or no data engine, every spec resolves as before.
 *
 * Every lookup is best-effort: a failed query resolves to no recipients for
 * that spec (logged) rather than throwing — emit() must never fail because a
 * directory lookup hiccupped. A membership expansion reads every page
 * ({@link MEMBERSHIP_PAGE_SIZE}), never a capped first one.
 *
 * [#41102] A read that answers with no result set at all (anything but an
 * array) is a FAILED read, never a read of no rows ({@link rowsOf}): it takes
 * the failed-read branch and its own log line. ⛔ An unreadable membership
 * read is never reported as "not a member" — that sentence is reserved for a
 * membership read that answered.
 */
export class RecipientResolver {
    private readonly userObject: string;
    private readonly memberObject: string;
    private readonly teamMemberObject: string;
    private readonly ownerFields: string[];
    private readonly membershipPageSize: number;
    private wall: { readonly data: IDataEngine; readonly resolver: RecordOrganizationResolver } | undefined;

    constructor(private readonly opts: RecipientResolverOptions) {
        this.userObject = opts.userObject ?? USER_OBJECT;
        this.memberObject = opts.memberObject ?? MEMBER_OBJECT;
        this.teamMemberObject = opts.teamMemberObject ?? TEAM_MEMBER_OBJECT;
        this.ownerFields = opts.ownerFields ?? DEFAULT_OWNER_FIELDS;
        const pageSize = opts.membershipPageSize;
        this.membershipPageSize = Number.isInteger(pageSize) && (pageSize as number) > 0
            ? (pageSize as number)
            : MEMBERSHIP_PAGE_SIZE;
    }

    /** Expand an audience to a de-duplicated list of recipient user ids. */
    async resolve(audience: Audience, ctx: ResolveContext = {}): Promise<string[]> {
        const specs = Array.isArray(audience) ? audience : [audience as AudienceSpec];
        const data = this.opts.getData();
        const resolved: ResolvedRecipient[] = [];

        for (const spec of specs) {
            for (const entry of await this.resolveOne(spec, data, ctx)) {
                if (entry.id) resolved.push(entry);
            }
        }
        await this.resolveEmail(resolved, data);
        const confirmed = new Set(resolved.filter((r) => r.member).map((r) => r.id));
        const outsiders = await this.outsiders(
            [...new Set(resolved.map((r) => r.id).filter((id) => !confirmed.has(id)))],
            data,
            ctx,
        );
        const out: string[] = [];
        for (const entry of resolved) {
            if (!outsiders.has(entry.id)) out.push(entry.id);
            else if (entry.address) out.push(entry.address);
        }
        // De-dup while preserving order.
        return [...new Set(out)];
    }

    private async resolveOne(
        spec: AudienceSpec,
        data: IDataEngine | undefined,
        ctx: ResolveContext,
    ): Promise<ResolvedRecipient[]> {
        if (typeof spec !== 'string') {
            // Structured `{ ownerOf: { object, id } }`.
            if (spec && typeof spec === 'object' && 'ownerOf' in spec) {
                return ids(await this.resolveOwnerOf(spec.ownerOf.object, spec.ownerOf.id, data, ctx));
            }
            this.opts.logger.warn(`[recipients] unrecognized audience spec ${JSON.stringify(spec)}; skipped`);
            return [];
        }

        const value = spec.trim();
        if (!value) return [];

        if (value.startsWith('user:')) {
            const id = value.slice(5);
            return id ? [{ id }] : [];
        }
        if (isRoleAudience(value)) return members(await this.resolveRole(value.slice(ROLE_AUDIENCE_PREFIX.length), data, ctx));
        if (value.startsWith(POSITION_AUDIENCE_PREFIX)) {
            return members(await this.resolvePosition(value.slice(POSITION_AUDIENCE_PREFIX.length).trim(), data, ctx));
        }
        if (value.startsWith('team:')) return ids(await this.resolveTeam(value.slice(5), data, ctx));
        if (value.startsWith(ORGANIZATION_AUDIENCE_PREFIX)) {
            if (value === ORGANIZATION_MEMBERS_AUDIENCE) return members(await this.resolveOrganizationMembers(data, ctx));
            this.opts.logger.warn(
                `[recipients] unrecognized organization audience '${value}': the one organization-wide audience is `
                + `'${ORGANIZATION_MEMBERS_AUDIENCE}', every member of the emitting organization; 0 recipients`,
            );
            return [];
        }
        if (value.startsWith('owner_of:')) {
            // `owner_of:<object>:<id>` — id may itself contain ':' (rare), so
            // split only on the first two segments.
            const rest = value.slice('owner_of:'.length);
            const sep = rest.indexOf(':');
            if (sep > 0) return ids(await this.resolveOwnerOf(rest.slice(0, sep), rest.slice(sep + 1), data, ctx));
            this.opts.logger.warn(`[recipients] malformed owner_of spec '${value}'; skipped`);
            return [];
        }
        if (value.startsWith(QUEUE_AUDIENCE_PREFIX)) {
            return members(await this.resolveQueue(value.slice(QUEUE_AUDIENCE_PREFIX.length).trim(), data, ctx, ctx.callerPackageId));
        }
        if (value.startsWith(QUEUE_OF_AUDIENCE_PREFIX)) {
            // Split as `owner_of:` is: the id may itself contain ':'.
            const rest = value.slice(QUEUE_OF_AUDIENCE_PREFIX.length);
            const sep = rest.indexOf(':');
            if (sep > 0) return members(await this.resolveQueueOf(rest.slice(0, sep), rest.slice(sep + 1), data, ctx));
            this.opts.logger.warn(`[recipients] malformed queue_of spec '${value}'; skipped`);
            return [];
        }
        if (looksLikeEmail(value)) {
            // The user who holds it is read for the whole audience at once ({@link resolveEmail}).
            return [{ id: value, address: value }];
        }
        // Bare user id.
        return [{ id: value }];
    }

    /**
     * The resolved recipients that are users of the install and NOT members
     * of the emitting organization: every recipient an emit resolves is a
     * member of its organization (ADR-0131, the organization wall), whatever
     * spec produced it.
     *
     * Two reads under the explicit system opt-in (see FAN_OUT_SYSTEM_CONTEXT),
     * each projected to one id column, filtered to the ids asked about and
     * chunked ({@link RECIPIENT_MEMBERSHIP_CHUNK} ids a read): which of them
     * are `sys_member`s of the emitting organization, then which of the rest
     * are `sys_user` ids — a recipient that is no user (an address kept
     * verbatim, a phone number) names no inbox and passes as before.
     *
     * No emitting organization, or no data engine: nothing to check against,
     * the empty set. A failed read answers every id it has not yet shown to be
     * a member — the posture every other lookup here has (0 recipients for
     * that spec, logged), so a directory hiccup never widens who is reached.
     *
     * [#41102] A read that returns no result set is a failed read
     * ({@link rowsOf}), logged as one: "could not be read", never "not
     * members". Read as "no rows", it turned a member into an outsider on the
     * membership read, and on the user read it let every unconfirmed id
     * through as "no user".
     */
    private async outsiders(
        candidates: readonly string[],
        data: IDataEngine | undefined,
        ctx: ResolveContext,
    ): Promise<ReadonlySet<string>> {
        const organizationId = ctx.organizationId;
        if (!organizationId || !data || candidates.length === 0) return new Set();
        // The ids no read has yet shown to be members: what a failed read answers.
        let unconfirmed: readonly string[] = candidates;
        try {
            const members = await this.membershipsAmong(data, candidates, [organizationId]);
            const rest = candidates.filter((id) => !members.get(organizationId)?.has(id));
            unconfirmed = rest;
            const outsiders = await this.usersAmong(data, rest);
            if (outsiders.size > 0) {
                this.opts.logger.warn(
                    `[recipients] ${outsiders.size} recipient(s) are not members of the emitting organization `
                    + `'${organizationId}' (${[...outsiders].map((id) => `'${id}'`).join(', ')}); an in-app message reaches `
                    + 'members of its own organization only: 0 recipients for each',
                );
            }
            return outsiders;
        } catch (err) {
            this.opts.logger.warn(
                `[recipients] whether ${unconfirmed.length} recipient(s) are members of organization `
                + `'${organizationId}' could not be read (${msg(err)}); 0 recipients for each`,
            );
            return new Set(unconfirmed);
        }
    }

    /**
     * The queued deliveries whose recipient may no longer be sent them: asked
     * by the dispatcher of each batch it claimed, because a delivery can wait
     * in the outbox (a retry, quiet hours, a digest window) long after the
     * emit's own filter ({@link outsiders}) judged its recipient. Whose notices
     * an organization sends is a current member of it ([ADR-0093 D8.1]).
     *
     * The rule and the reads are that filter's: a delivery that names an
     * organization, whose recipient is a `sys_user` holding no `sys_member` row
     * there, is `departed`. Kept as they are:
     *
     *  - a delivery that names no organization, and one whose recipient is no
     *    user (an address no user holds, a phone number, any recipient of a
     *    deployment without the `sys_user` object);
     *  - every delivery of a deployment that keeps no memberships (no
     *    `sys_member` object, or no row of any organization in it), and of a
     *    composition with no data engine;
     *  - one to a person in platform-administrator standing
     *    (`hasPlatformAdminStanding`): that standing is the deployment's, not a
     *    membership.
     *
     * One membership read for the whole batch, and none for a batch that names
     * no organization. The user read asks only about the recipients it did not
     * confirm, the one-row deployment read only when it confirmed nobody, and
     * the standing only of the people found outside.
     *
     * A read that fails, or answers no result set, is not "not a member": each
     * delivery it leaves unconfirmed is `unjudged`, which the dispatcher
     * neither sends nor drops. Logged here.
     */
    async judgeQueued<T extends QueuedRecipient>(deliveries: readonly T[]): Promise<QueuedRecipientVerdicts<T>> {
        const data = this.opts.getData();
        const departed = new Set<T>();
        let open = deliveries.filter((d) => d.organizationId && d.recipientId);
        if (!data || open.length === 0) return { departed, unjudged: new Set() };
        const recipients = () => [...new Set(open.map((d) => d.recipientId))];
        try {
            // An object this deployment does not have holds no row; any other failure is a failed read.
            const held = <R>(read: Promise<R>, object: string, none: R): Promise<R> => read.catch((err) => {
                if (isObjectAbsentError(err, object)) return none;
                throw err;
            });
            const organizations = [...new Set(open.map((d) => d.organizationId!))];
            const members = await held(this.membershipsAmong(data, recipients(), organizations), this.memberObject, null);
            if (!members) return { departed, unjudged: new Set() };
            open = open.filter((d) => !members.get(d.organizationId!)?.has(d.recipientId));
            if (open.length === 0) return { departed, unjudged: new Set() };
            const users = await held(this.usersAmong(data, recipients()), this.userObject, new Set<string>());
            open = open.filter((d) => users.has(d.recipientId));
            if (open.length === 0) return { departed, unjudged: new Set() };
            if (members.size === 0 && !await this.keepsMemberships(data)) return { departed, unjudged: new Set() };
            const standing = new Map<string, boolean>();
            for (const id of recipients()) standing.set(id, await hasPlatformAdminStanding(data, id));
            for (const d of open) if (!standing.get(d.recipientId)) departed.add(d);
            return { departed, unjudged: new Set() };
        } catch (err) {
            this.opts.logger.warn(
                `[recipients] whether the recipient(s) of ${open.length} queued notification(s) are still members of `
                + `their organization could not be read (${msg(err)}); each is held and asked about again`,
            );
            return { departed: new Set(), unjudged: new Set(open) };
        }
    }

    /**
     * Which of `users` hold a `sys_member` row in each of `organizations`,
     * keyed by organization; an organization none of them is a member of has no
     * entry. The one membership read the emit's filter and the dispatcher's
     * share. Chunked over the ids; a read that fails, or answers no result set,
     * throws.
     */
    private async membershipsAmong(
        data: IDataEngine,
        users: readonly string[],
        organizations: readonly string[],
    ): Promise<ReadonlyMap<string, ReadonlySet<string>>> {
        const out = new Map<string, Set<string>>();
        const single = organizations.length === 1 ? organizations[0] : undefined;
        for (let start = 0; start < users.length; start += RECIPIENT_MEMBERSHIP_CHUNK) {
            const chunk = users.slice(start, start + RECIPIENT_MEMBERSHIP_CHUNK);
            const rows = await data.find(
                this.memberObject,
                {
                    where: { organization_id: single ?? { $in: [...organizations] }, user_id: { $in: chunk } },
                    fields: single ? ['user_id'] : ['user_id', 'organization_id'],
                    limit: chunk.length * organizations.length,
                },
                { context: FAN_OUT_SYSTEM_CONTEXT },
            );
            for (const row of rowsOf(rows, this.memberObject) as Array<Record<string, unknown> | null>) {
                const user = String(row?.user_id ?? '');
                const organization = single ?? String(row?.organization_id ?? '');
                if (!user || !organization) continue;
                const held = out.get(organization);
                if (held) held.add(user); else out.set(organization, new Set([user]));
            }
        }
        return out;
    }

    /** Which of `ids` are `sys_user` ids. Chunked; a read that fails, or answers no result set, throws. */
    private async usersAmong(data: IDataEngine, ids: readonly string[]): Promise<Set<string>> {
        const users = new Set<string>();
        for (let start = 0; start < ids.length; start += RECIPIENT_MEMBERSHIP_CHUNK) {
            const chunk = ids.slice(start, start + RECIPIENT_MEMBERSHIP_CHUNK);
            const rows = await data.find(
                this.userObject,
                { where: { id: { $in: chunk } }, fields: ['id'], limit: chunk.length },
                { context: FAN_OUT_SYSTEM_CONTEXT },
            );
            for (const row of rowsOf(rows, this.userObject)) {
                const id = String((row as { id?: unknown })?.id ?? '');
                if (id) users.add(id);
            }
        }
        return users;
    }

    /**
     * `role:` → the `sys_member` rows holding that role in the emitting
     * organization, and in no other.
     *
     * The posture `org:members` carries (see FAN_OUT_SYSTEM_CONTEXT): the
     * organization filter is this read's tenant boundary, so with no emitting
     * organization `role:` names nobody — 0 recipients, a warning, and no
     * `sys_member` read at all. ⛔ Never a role read without the organization.
     */
    private async resolveRole(role: string, data: IDataEngine | undefined, ctx: ResolveContext): Promise<string[]> {
        if (!role) return [];
        const organizationId = ctx.organizationId;
        if (!organizationId) {
            this.opts.logger.warn(
                `[recipients] role '${role}' names the holders of that role in the emitting organization, and this `
                + 'emit names no organization; 0 recipients — pass organizationId to emit()',
            );
            return [];
        }
        if (!data) return [];
        try {
            return await this.memberUserIds(data, this.memberObject, { role, organization_id: organizationId });
        } catch (err) {
            this.opts.logger.warn(`[recipients] role '${role}' lookup failed (${msg(err)}); 0 recipients`);
            return [];
        }
    }

    /**
     * `position:` → the people who hold the position of that name NOW in the
     * emitting organization, and in no other: the holders the sharing engine's
     * `PositionGraphService.expandPositionUsers` answers, so a queue whose
     * member is the position and this audience reach the same people. Two
     * sources: the assignments (`sys_user_position`) whose validity window is
     * open (ADR-0091 D2, `isGrantActive`), and the members whose organization
     * membership level carries that name (`sys_member.role`, the transition
     * source of ADR-0057 D4).
     *
     * A holder whose ban is in force is left out, and then everyone who is no
     * member of the organization ({@link confirmedMembers}): an assignment may
     * outlive a membership. A position that is switched off still names its
     * holders, as it does for a queue and an approver: a message tells people
     * of work and confers no access.
     *
     * An assignment that names no organization applies in none
     * (`resolve-authz-context.ts`, `@objectstack/core`), so the organization
     * filter is the read's tenant boundary and ⛔ never optional: with no
     * emitting organization nobody is named and nothing is read. Nobody
     * holding the position, or no position of that name, is 0 recipients with
     * a warning naming it; a read that failed is said as one.
     */
    private async resolvePosition(name: string, data: IDataEngine | undefined, ctx: ResolveContext): Promise<string[]> {
        const organizationId = ctx.organizationId;
        if (!name) {
            this.opts.logger.warn(`[recipients] '${POSITION_AUDIENCE_PREFIX}' names no position; skipped`);
            return [];
        }
        if (!organizationId) {
            this.opts.logger.warn(
                `[recipients] position '${name}' names the holders of that position in the emitting organization, and `
                + 'this emit names no organization; 0 recipients — pass organizationId to emit()',
            );
            return [];
        }
        if (!data) return [];
        let holders: string[];
        let banned: ReadonlySet<string>;
        try {
            const nowMs = Date.now();
            const assigned = (await this.rowsIfKept(
                data, POSITION_ASSIGNMENT_OBJECT, { position: name, organization_id: organizationId },
                ['user_id', 'valid_from', 'valid_until'],
            )).filter((row) => row && isGrantActive(row, nowMs));
            // The column holds a list of levels, so the match is a substring one
            // and only a row that names this level whole is kept.
            const levels = (await this.rowsIfKept(
                data, this.memberObject, { role: { $contains: name }, organization_id: organizationId },
                ['user_id', 'role'],
            )).filter((row) => String(row?.role ?? '').split(',').some((level) => level.trim() === name));
            holders = userIds([...assigned, ...levels]);
            banned = await this.bannedAmong(data, holders, nowMs);
        } catch (err) {
            this.opts.logger.warn(`[recipients] the holders of position '${name}' could not be read (${msg(err)}); 0 recipients`);
            return [];
        }
        let listed = holders.filter((id) => !banned.has(id));
        if (listed.length === 0) {
            this.opts.logger.warn(
                `[recipients] nobody holds position '${name}' in organization '${organizationId}' now, or no position of `
                + `that name exists there${banned.size > 0 ? ` (${banned.size} holder(s) are banned)` : ''}; 0 recipients`,
            );
            return [];
        }
        if (ctx.positionsWithinCompany) {
            listed = await this.withinCompany(name, listed, ctx.positionsWithinCompany.company, organizationId);
            if (listed.length === 0) return [];
        }
        return this.confirmedMembers(
            `position '${name}'`, 'holder(s)', 'an assignment may outlive the membership', listed, data, organizationId,
        );
    }

    /**
     * Which of `holders` have a post that covers `company`: the answer a sharing
     * rule for the same position gives when it shares only within the record's
     * company, from the same reading. Fewer than two companies: all of them.
     * ⛔ With no service, or when the read fails, nobody, never every holder:
     * the author asked to keep the message within one company.
     */
    private async withinCompany(
        name: string, holders: string[], company: string | null, organizationId: string,
    ): Promise<string[]> {
        const service = this.opts.getPositionCompanyHolders?.();
        if (!service) {
            this.opts.logger.warn(
                `[recipients] position '${name}' is kept within the company of a record, and no service that reads who `
                + 'holds a position in which company is registered (@objectstack/plugin-sharing provides it); 0 recipients',
            );
            return [];
        }
        try {
            const byCompany = await service.readHolders(name, organizationId);
            if (!byCompany) return holders;
            const reached = byCompany.of(company);
            const within = holders.filter((id) => reached.has(id));
            if (within.length === 0) {
                this.opts.logger.warn(
                    `[recipients] none of the ${holders.length} holder(s) of position '${name}' has a post that covers `
                    + `${company ? `company '${company}'` : 'a record with no company, which the top of the group answers for'}; 0 recipients`,
                );
            }
            return within;
        } catch (err) {
            this.opts.logger.warn(
                `[recipients] who holds position '${name}' in which company could not be read (${msg(err)}); 0 recipients`,
            );
            return [];
        }
    }

    /** {@link membershipRows}, where an object this deployment does not have holds no row. */
    private async rowsIfKept(
        data: IDataEngine,
        object: string,
        where: Record<string, unknown>,
        fields: string[],
    ): Promise<Array<Record<string, unknown> | null>> {
        try {
            return await this.membershipRows(data, object, where, fields);
        } catch (err) {
            if (isObjectAbsentError(err, object)) return [];
            throw err;
        }
    }

    /** Which of `ids` are users whose ban is in force at `nowMs`. Chunked; a read that fails, or answers no result set, throws. */
    private async bannedAmong(data: IDataEngine, ids: readonly string[], nowMs: number): Promise<ReadonlySet<string>> {
        const banned = new Set<string>();
        for (let start = 0; start < ids.length; start += RECIPIENT_MEMBERSHIP_CHUNK) {
            const chunk = ids.slice(start, start + RECIPIENT_MEMBERSHIP_CHUNK);
            const rows = await data.find(
                this.userObject,
                { where: { id: { $in: chunk } }, fields: [...USER_BAN_FIELDS], limit: chunk.length },
                { context: FAN_OUT_SYSTEM_CONTEXT },
            );
            for (const row of rowsOf(rows, this.userObject) as Array<Record<string, unknown> | null>) {
                if (row && isUserBanInForce(row, nowMs)) banned.add(String(row.id));
            }
        }
        return banned;
    }

    /**
     * `team:` → `sys_team_member` rows for that team, when the team is one of
     * the emitting organization.
     *
     * With an emitting organization the team itself is read first, by id AND
     * organization (projected to `id`, under the explicit system opt-in): a
     * team of another organization answers exactly as a team that does not
     * exist — 0 recipients, no word about which. `sys_team_member` carries no
     * organization of its own, so the team row is the read's tenant boundary.
     * With no emitting organization the memberships are read as before.
     */
    private async resolveTeam(teamId: string, data: IDataEngine | undefined, ctx: ResolveContext): Promise<string[]> {
        if (!teamId || !data) return [];
        try {
            const organizationId = ctx.organizationId;
            if (organizationId) {
                const team = await data.find(
                    TEAM_OBJECT,
                    { where: { id: teamId, organization_id: organizationId }, fields: ['id'], limit: 1 },
                    { context: FAN_OUT_SYSTEM_CONTEXT },
                );
                if (rowsOf(team, TEAM_OBJECT).length === 0) return [];
            }
            return await this.memberUserIds(data, this.teamMemberObject, { team_id: teamId });
        } catch (err) {
            this.opts.logger.warn(`[recipients] team '${teamId}' lookup failed (${msg(err)}); 0 recipients`);
            return [];
        }
    }

    /**
     * `org:members` → every `sys_member` row of the emitting organization —
     * the member's `role` is not asked, so a member holding none, or one
     * outside the built-in four, is reached as surely as an owner.
     *
     * The posture `role:` carries (see FAN_OUT_SYSTEM_CONTEXT): a membership
     * read under the explicit system opt-in, projected to `user_id` alone,
     * whose result leaves this method only as recipient ids. The organization
     * filter is the read's ONLY tenant boundary — the opt-in lifts the
     * engine's own — so with no emitting organization there is no read at
     * all: ⛔ never an unfiltered `sys_member` scan, which would reach every
     * organization on the install. The resolved count is logged, so a send to
     * a large organization says how many it reached instead of stopping at a
     * cap.
     */
    private async resolveOrganizationMembers(data: IDataEngine | undefined, ctx: ResolveContext): Promise<string[]> {
        const organizationId = ctx.organizationId;
        if (!organizationId) {
            this.opts.logger.warn(
                `[recipients] '${ORGANIZATION_MEMBERS_AUDIENCE}' names the members of the emitting organization, and `
                + 'this emit names no organization; 0 recipients — pass organizationId to emit()',
            );
            return [];
        }
        if (!data) return [];
        try {
            const ids = await this.memberUserIds(data, this.memberObject, { organization_id: organizationId });
            this.opts.logger.info?.(
                `[recipients] '${ORGANIZATION_MEMBERS_AUDIENCE}' resolved ${ids.length} member(s) of organization `
                + `'${organizationId}'`,
            );
            return ids;
        } catch (err) {
            this.opts.logger.warn(
                `[recipients] '${ORGANIZATION_MEMBERS_AUDIENCE}' lookup for organization '${organizationId}' failed `
                + `(${msg(err)}); 0 recipients`,
            );
            return [];
        }
    }

    /**
     * Every distinct `user_id` of `object`'s rows matching `where`, read one
     * page of {@link membershipPageSize} rows at a time, ordered by `id` so the
     * pages partition the rows, until a short page — no cap. The explicit
     * system opt-in (see FAN_OUT_SYSTEM_CONTEXT): a membership read whose only
     * use is the recipient ids, so the projection is `user_id` and nothing
     * else. A failed page — one that throws, or answers no result set
     * ({@link rowsOf}) — throws to the caller, which reports the expansion as
     * 0 recipients.
     */
    private async memberUserIds(
        data: IDataEngine,
        object: string,
        where: Record<string, unknown>,
    ): Promise<string[]> {
        return userIds(await this.membershipRows(data, object, where, ['user_id']));
    }

    /** {@link memberUserIds}'s read: every row matching `where`, `fields` of it, page by page to the end. A failed page throws. */
    private async membershipRows(
        data: IDataEngine,
        object: string,
        where: Record<string, unknown>,
        fields: string[],
    ): Promise<Array<Record<string, unknown> | null>> {
        const out: Array<Record<string, unknown> | null> = [];
        for (let offset = 0; ; offset += this.membershipPageSize) {
            const rows = await data.find(
                object,
                {
                    where,
                    fields,
                    orderBy: [{ field: 'id', order: 'asc' }],
                    limit: this.membershipPageSize,
                    offset,
                },
                { context: FAN_OUT_SYSTEM_CONTEXT },
            );
            const page = rowsOf(rows, object) as Array<Record<string, unknown> | null>;
            for (const row of page) out.push(row);
            if (page.length < this.membershipPageSize) return out;
        }
    }

    /**
     * `owner_of:` → the owner/assignee field of the referenced record.
     *
     * [#21908, maintainer ruling Q2] The explicit system opt-in, the posture its
     * sibling {@link resolveEmail} carries (see FAN_OUT_SYSTEM_CONTEXT): the
     * read projects `id` and the owner fields and nothing else, and its result
     * leaves this method only as recipient ids. Before this the read reached the
     * engine with no principal, and the sharing middleware answers such a read
     * of a `private` object with deny-all, so an `owner_of:` audience on one
     * silently resolved to nobody. Under the opt-in it resolves the owner,
     * whatever the object's sharing model; nothing the read returns reaches the
     * emitter.
     *
     * ⛔ Never widen the projection, and never return anything but the id: the
     * record is read on the platform's authority, not the emitter's.
     *
     * With an emitting organization the record is read in it: the read carries
     * it as the tenant (`tenantId`, so a walled engine scopes the read), and
     * the record's own organization — its wall column, by the one rule
     * `createRecordWallOrganizationResolver` reads — must be that one. A record
     * of another organization answers exactly as a record that does not exist:
     * 0 recipients, no word about which. An object with no organization of its
     * own is read as before. The owner then passes the membership filter
     * every recipient does.
     */
    private async resolveOwnerOf(
        object: string,
        id: string,
        data: IDataEngine | undefined,
        ctx: ResolveContext,
    ): Promise<string[]> {
        if (!object || !id || !data) return [];
        try {
            const rec = await this.recordInOrganization(object, id, this.ownerFields, data, ctx.organizationId);
            if (!rec) return [];
            for (const f of this.ownerFields) {
                const v = rec[f];
                if (typeof v === 'string' && v.length > 0) return [v];
            }
            return [];
        } catch (err) {
            this.opts.logger.warn(`[recipients] owner_of '${object}:${id}' lookup failed (${msg(err)}); 0 recipients`);
            return [];
        }
    }

    /**
     * `fields` of one record, read in `organizationId` (see
     * {@link resolveOwnerOf}), or `null` when it is missing or is another
     * organization's. A read that fails throws to the caller.
     */
    private async recordInOrganization(
        object: string,
        id: string,
        fields: readonly string[],
        data: IDataEngine,
        organizationId: string | undefined,
    ): Promise<Record<string, unknown> | null> {
        const wall = organizationId ? this.wallFor(data).organizationFieldFor(object) : null;
        const rec = await data.findOne(
            object,
            { where: { id }, fields: ['id', ...fields, ...(wall ? [wall] : [])] },
            { context: organizationId ? { ...FAN_OUT_SYSTEM_CONTEXT, tenantId: organizationId } : FAN_OUT_SYSTEM_CONTEXT },
        );
        if (!rec || (wall && rec[wall] !== organizationId)) return null;
        return rec;
    }

    /**
     * `queue:` → the members of the ownership queue of that name in the
     * emitting organization, each named once however many member rows reach
     * them: the answer of `IOwnershipQueueService.expandMembers`, the reader
     * the queue's access path and a `queue` approver share.
     *
     * Asked as the approver slate asks it (ADR-0142 D2, D6): on the
     * `'addressing'` purpose, because a message tells people of work and
     * confers no access, and with `onFailedRead: 'refuse'`, so a membership
     * read that failed is logged as one and ⛔ never as an empty queue. An
     * empty queue and a name no queue has are one answer, 0 recipients, with a
     * warning naming the queue. A name the service refuses to read as one queue
     * (two packages declare it, or only a package outside the caller's reach
     * does) is said as that, never as a failed read.
     *
     * With no emitting organization there is no read, as for `role:`: an
     * organization's own queue is its own. What comes back is a list a person
     * wrote, so only the people in it are kept ({@link confirmedMembers}).
     */
    private async resolveQueue(
        name: string,
        data: IDataEngine | undefined,
        ctx: ResolveContext,
        callerPackageId?: string,
    ): Promise<string[]> {
        const organizationId = ctx.organizationId;
        if (!name) {
            this.opts.logger.warn(`[recipients] '${QUEUE_AUDIENCE_PREFIX}' names no queue; skipped`);
            return [];
        }
        if (!organizationId) {
            this.opts.logger.warn(
                `[recipients] queue '${name}' names the members of that queue in the emitting organization, and this `
                + 'emit names no organization; 0 recipients — pass organizationId to emit()',
            );
            return [];
        }
        const queues = this.opts.getOwnershipQueues?.();
        if (typeof queues?.expandMembers !== 'function') {
            this.opts.logger.warn(
                `[recipients] queue '${name}' cannot be expanded: no ownership-queue service is registered, so this `
                + 'deployment has no queues; 0 recipients — @objectstack/plugin-sharing registers it',
            );
            return [];
        }
        if (!data) return [];
        let listed: string[];
        try {
            listed = await queues.expandMembers(name, organizationId, {
                purpose: 'addressing',
                onFailedRead: 'refuse',
                ...(callerPackageId ? { callerPackageId } : {}),
            });
        } catch (err) {
            const refusal = nameRefusalOf(err);
            this.opts.logger.warn(
                !refusal
                    ? `[recipients] the members of queue '${name}' could not be read (${msg(err)}); 0 recipients`
                    : refusal.reason === 'outside-closure'
                        ? `[recipients] queue '${name}' is out of reach of the package this audience was written in; 0 recipients — ${refusal.message}`
                        : `[recipients] the queue name '${name}' is ambiguous; 0 recipients — ${refusal.message}`,
            );
            return [];
        }
        if (listed.length === 0) {
            this.opts.logger.warn(
                `[recipients] queue '${name}' has no members in organization '${organizationId}', or no queue of `
                + 'that name exists there; 0 recipients',
            );
            return [];
        }
        return this.confirmedMembers(
            `queue '${name}'`, 'member(s)',
            'a person any kind of member row reaches must be a member there, and a user member row may also hold text that is no user id',
            listed, data, organizationId,
        );
    }

    /**
     * The people `subject` (a queue, a position) lists that are members of
     * `organizationId`. A queue's `user` member row holds free text, so an
     * entry may be an address, or the id of a user who was deleted; an
     * assignment of a position may outlive the membership. What the membership
     * read does not confirm is no recipient, and is logged with `why`.
     *
     * A deployment that keeps no memberships (no `sys_member` object, or no row
     * of any organization in it) has no organization to be outside of: there an
     * entry is confirmed by being a `sys_user` id, so its queues and
     * positions still reach their people. A read that fails confirms nobody, logged as a failed read
     * and ⛔ never as "not a member".
     */
    private async confirmedMembers(
        subject: string,
        entries: string,
        why: string,
        listed: readonly string[],
        data: IDataEngine,
        organizationId: string,
    ): Promise<string[]> {
        let confirmed: ReadonlySet<string>;
        try {
            confirmed = (await this.membershipsIfKept(data, listed, organizationId)) ?? await this.usersAmong(data, listed);
        } catch (err) {
            this.opts.logger.warn(
                `[recipients] whether the ${listed.length} ${entries} of ${subject} are members of organization `
                + `'${organizationId}' could not be read (${msg(err)}); 0 recipients`,
            );
            return [];
        }
        const dropped = listed.filter((id) => !confirmed.has(id));
        if (dropped.length > 0) {
            this.opts.logger.warn(
                `[recipients] ${dropped.length} ${entries} of ${subject} are no members of organization `
                + `'${organizationId}' (${dropped.map((id) => `'${id}'`).join(', ')}): 0 recipients for each — ${why}`,
            );
        }
        return listed.filter((id) => confirmed.has(id));
    }

    /** Which of `users` are members of `organizationId`, or `null` when this deployment keeps no memberships. A failed read throws. */
    private async membershipsIfKept(
        data: IDataEngine,
        users: readonly string[],
        organizationId: string,
    ): Promise<ReadonlySet<string> | null> {
        try {
            const confirmed = (await this.membershipsAmong(data, users, [organizationId])).get(organizationId);
            if (confirmed) return confirmed;
            return await this.keepsMemberships(data) ? new Set() : null;
        } catch (err) {
            if (isObjectAbsentError(err, this.memberObject)) return null;
            throw err;
        }
    }

    /** Whether there is a `sys_member` row of any organization. A failed read throws. */
    private async keepsMemberships(data: IDataEngine): Promise<boolean> {
        const any = await data.find(this.memberObject, { where: {}, fields: ['id'], limit: 1 }, { context: FAN_OUT_SYSTEM_CONTEXT });
        return rowsOf(any, this.memberObject).length > 0;
    }

    /**
     * `queue_of:` → the members of the queue the referenced record SITS IN
     * (ADR-0142 D3): its `queue` column names one and its `owner_id` is empty.
     * A record with an owner sits in no queue, whatever home queue `queue`
     * still names, and a record in no queue is an empty answer.
     *
     * The record is read as `owner_of:` reads one ({@link resolveOwnerOf}), its
     * two columns and nothing else: a record of another organization answers as
     * a missing one. Only the platform's own `queue` column says so, never a
     * field an author named `queue`. The queue name is the record's, written by
     * no package, so it is read environment-wide, as the access path reads it.
     */
    private async resolveQueueOf(
        object: string,
        id: string,
        data: IDataEngine | undefined,
        ctx: ResolveContext,
    ): Promise<string[]> {
        if (!object || !id || !data) return [];
        const schema = (data as unknown as { getSchema?: (name: string) => unknown }).getSchema?.(object);
        if (schema && resolveInjectedColumnProvenance(schema, QUEUE_FIELD) !== 'injected-provisioned') {
            this.opts.logger.warn(
                `[recipients] queue_of '${object}:${id}': a record of '${object}' sits in no ownership queue, because `
                + 'the object carries no queue column of the platform; 0 recipients',
            );
            return [];
        }
        let queue: unknown;
        try {
            const rec = await this.recordInOrganization(object, id, [QUEUE_OWNER_FIELD, QUEUE_FIELD], data, ctx.organizationId);
            if (!rec || rec[QUEUE_OWNER_FIELD]) return [];
            queue = rec[QUEUE_FIELD];
        } catch (err) {
            this.opts.logger.warn(`[recipients] queue_of '${object}:${id}' lookup failed (${msg(err)}); 0 recipients`);
            return [];
        }
        return typeof queue === 'string' && queue ? this.resolveQueue(queue, data, ctx) : [];
    }

    /** The wall-column reader for `data`, built once per engine. */
    private wallFor(data: IDataEngine): RecordOrganizationResolver {
        if (this.wall?.data !== data) this.wall = { data, resolver: createRecordWallOrganizationResolver(data) };
        return this.wall.resolver;
    }

    /**
     * Give each email-shaped recipient the id of the user who holds the
     * address, whatever the letter case it is written in
     * (`accountIdsByAddress`): one read for the whole audience. Keeps the email
     * verbatim on no match or lookup error (a downstream channel may still key
     * a row by it — never lose the recipient on a directory miss).
     */
    private async resolveEmail(resolved: ResolvedRecipient[], data: IDataEngine | undefined): Promise<void> {
        const emails = [...new Set(resolved.flatMap((entry) => entry.address ?? []))];
        if (!data || emails.length === 0) return;
        let accounts: ReadonlyMap<string, string>;
        try {
            // The explicit system opt-in — see FAN_OUT_SYSTEM_CONTEXT: a
            // directory read on the recipient's behalf whose only use is the id.
            accounts = await accountIdsByAddress(emails, (email, limit) => data.find(
                this.userObject,
                { where: { email }, fields: ['id', 'email'], limit },
                { context: FAN_OUT_SYSTEM_CONTEXT },
            ));
        } catch (err) {
            for (const email of emails) {
                this.opts.logger.warn(`[recipients] email '${email}' lookup failed (${msg(err)}); keeping verbatim`);
            }
            return;
        }
        for (const [index, entry] of resolved.entries()) {
            const id = entry.address === undefined ? undefined : accounts.get(entry.address);
            if (id !== undefined) resolved[index] = { ...entry, id };
        }
        for (const email of emails) {
            if (!accounts.has(email)) {
                this.opts.logger.warn(`[recipients] no '${this.userObject}' matched email '${email}'; keeping verbatim`);
            }
        }
    }
}

/** Recipients a selector expanded to, each still to pass the organization filter. */
function ids(list: readonly string[]): ResolvedRecipient[] {
    return list.map((id) => ({ id }));
}

/** Recipients a membership read of the emitting organization returned: members already. */
function members(list: readonly string[]): ResolvedRecipient[] {
    return list.map((id) => ({ id, member: true }));
}

/**
 * [#41102] The rows a `find` answered, or a throw when it answered no result
 * set. `IDataEngine.find` resolves to an array; anything else (`undefined`,
 * `null`, an envelope) means the read did not answer, and ⛔ a read that did
 * not answer is not a read of no rows: "no `sys_member` row" is what makes a
 * member an outsider. The throw lands in each caller's failed-read branch.
 */
function rowsOf(rows: unknown, object: string): unknown[] {
    if (Array.isArray(rows)) return rows;
    throw new Error(
        `the '${object}' read returned no result set (${rows === null ? 'null' : typeof rows}); `
        + 'a read that did not answer is not a read of no rows',
    );
}

/** Pull distinct non-empty `user_id`s from a row set. */
function userIds(rows: readonly unknown[]): string[] {
    return [...new Set(rows.map((r: any) => String(r?.user_id ?? '')).filter(Boolean))];
}

/**
 * The package-scoped refusal (ADR-0150 D3) `err` carries, or `undefined`. Read
 * by its shape, because the service that throws it belongs to a plugin.
 */
function nameRefusalOf(err: unknown): PackageScopedRefusal | undefined {
    const refusal = (err as { refusal?: PackageScopedRefusal } | null | undefined)?.refusal;
    return refusal?.status === 'refused' ? refusal : undefined;
}

function msg(err: unknown): string {
    return (err as Error)?.message ?? String(err);
}
