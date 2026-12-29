// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0170 D2] A person's business units, read once for one engine operation.
 *
 * A grant to a business unit names the unit, so a gate has to know which units
 * the person it judges has. {@link CallerUnits} answers that, per organization:
 *
 *  - `direct`: the active units in which the person holds a membership in force
 *    now, what a `business_unit` row is matched to;
 *  - `reach`: `direct` and every active unit above one of them, what a
 *    `unit_and_subordinates` row is matched to.
 *
 * Both are {@link BusinessUnitGraphService.unitsOfUser}'s answer under one
 * organization's screen, never a union: a row is matched to the units of the
 * organization it carries (P1).
 *
 * ## One reader per operation, and nothing kept beyond it
 *
 * The caller makes one {@link CallerUnits} for each operation and drops it with
 * the operation. The answers live in that object alone. ⛔ Never key them on the
 * execution context, as `SharingService.callerQueues` keys the queues: a context
 * can serve a job, a flow run or a stream for hours, and a person who has left a
 * unit has no access through it at the next operation. ⛔ Never share a reader
 * between operations, for the same reason.
 *
 * [#46525] The ROWS behind an answer are another matter: inside one inbound
 * request an identical read is answered from the first one, until anything a
 * unit or a membership is read from is written (`held-request-reads.ts`). A
 * request ends with its answer, a job and a flow run without one read as
 * before, and whether a membership is in force is judged each time.
 *
 * ## A read that fails admits nobody
 *
 * If any of the reads fails, the person has no unit at all for the operation,
 * in no organization, and it is said once at `warn`. ⛔ Never "every unit", and
 * never the organizations that happened to answer. Owner, queue and person
 * grants do not come from here and go on deciding.
 *
 * The sharing gates ask it through `unit-share-arms.ts`.
 */

import { isUnitMembershipActive, UNIT_MEMBERSHIP_DATE_COLUMNS } from '@objectstack/core';
import { BusinessUnitGraphService } from './business-unit-graph.js';
import { heldReads } from './held-request-reads.js';
import type { SharingEngine } from './sharing-service.js';
import { readMembershipToCompletion } from './team-graph.js';

/** The object whose absence means a composition has no organizations. */
const ORGANIZATION_OBJECT = 'sys_organization';

/** One person's units in one organization. */
export interface UnitsInOrganization {
  /** The organization the sets were read in, or `null` where there are no organizations. */
  readonly organization: string | null;
  /** The active units the person is a member of now. Never empty: an organization with none is not listed. */
  readonly direct: readonly string[];
  /** `direct`, and every active unit above one of them. */
  readonly reach: readonly string[];
}

/** The log the failed read is written to. */
export interface CallerUnitsLog {
  warn?: (message: string, meta?: Record<string, unknown>) => void;
}

/** The units of the people one engine operation judges. Make one per operation. */
export class CallerUnits {
  private readonly answers = new Map<string, Promise<readonly UnitsInOrganization[]>>();

  constructor(
    private readonly engine: SharingEngine,
    private readonly log?: CallerUnitsLog,
  ) {}

  /**
   * The units of `userId`, one entry per organization the person has a unit in.
   * Each person is read once for this operation, so a request made on behalf of
   * another person asks twice and gets each identity's own units. No person has
   * no units, and costs no read.
   */
  of(userId: string | null | undefined): Promise<readonly UnitsInOrganization[]> {
    if (!userId) return Promise.resolve([]);
    let answer = this.answers.get(userId);
    if (!answer) {
      answer = this.read(userId).catch((err: unknown) => {
        this.log?.warn?.(
          '[sharing] the business units of a person could not be read, so nothing shared with a business unit is '
            + 'reachable for them in this operation; what they own or were given themselves is unchanged',
          { userId, error: err instanceof Error ? err.message : String(err) },
        );
        return [];
      });
      this.answers.set(userId, answer);
    }
    return answer;
  }

  private async read(userId: string): Promise<readonly UnitsInOrganization[]> {
    const engine = heldReads(this.engine, 'membership');
    const organizations = this.organizationsComposed() ? await this.organizationsOf(engine, userId) : [null];
    const units = await Promise.all(organizations.map(async (organization) => ({
      organization,
      ...await new BusinessUnitGraphService({ engine, organizationId: organization }).unitsOfUser(userId),
    })));
    return units.filter(({ direct }) => direct.length > 0);
  }

  /**
   * Does this composition register the organization object? The reading
   * `SharingRuleService.organizationsComposed` makes, and like it an engine that
   * cannot answer is read as having organizations: that screens, and the other
   * reading would not.
   */
  private organizationsComposed(): boolean {
    if (typeof this.engine.getSchema !== 'function') return true;
    return Boolean(this.engine.getSchema(ORGANIZATION_OBJECT));
  }

  /**
   * The organizations of the memberships in force now. A membership that carries
   * none is of unknown tenancy and names no organization, as the member screen
   * of `BusinessUnitGraphService` has it. ⛔ It must not become an empty id here:
   * the graph reads that as "no screen".
   */
  private async organizationsOf(engine: SharingEngine, userId: string): Promise<string[]> {
    const rows = await readMembershipToCompletion(engine, {
      object: 'sys_business_unit_member',
      where: { user_id: userId },
      fields: ['organization_id', ...UNIT_MEMBERSHIP_DATE_COLUMNS],
      subject: `the organizations in which user '${userId}' has a business unit`,
      kind: 'check',
    });
    const nowMs = Date.now();
    return [...new Set((rows ?? [])
      .filter((row) => isUnitMembershipActive(row, nowMs))
      .map((row) => String(row.organization_id ?? ''))
      .filter(Boolean))].sort();
  }
}
