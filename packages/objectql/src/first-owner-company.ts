// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47830] The company of a record that has none when an update gives it an owner.
 *
 * A record gets its company at insert (`owning-company-stamp.ts`), for a web
 * lead from its owner. One that waits in a queue has no owner then, and so no
 * company. When somebody takes it, or it is given to somebody, the company is
 * worked out as at insert and written by the statement that writes the owner.
 *
 * ## When
 *
 * All of these hold for the row as the statement finds it:
 *
 *  - the object carries the platform's column and the organization has a company;
 *  - the payload, as it is stored, writes an owner other than the row's;
 *  - the row has no company;
 *  - the payload does not write the company. A value that the read-only strip
 *    took out was not written, so it changes nothing here.
 *
 * So a row with a company is never touched, whoever owns it next (ADR-0117 rule
 * 3), and an owner that answers nothing leaves the row open for the next one.
 *
 * ## Which company
 *
 * {@link derive}'s answer for the stored row with the payload over it: its
 * source documents or its master, then its owner. Nobody else is asked. The
 * person who writes is not (they may give the record to somebody in another
 * company), nor is the record an automation runs for: that one answers for what
 * the automation creates, and this record was there before.
 *
 * ## How it is written
 *
 * By id it joins the payload. An update by a condition has one payload for rows
 * that may get different companies or keep theirs, so it is one statement for
 * each company ({@link companyGroups}).
 *
 * `engine-update.ts` reads the rows again before it asks here
 * (`stored-expression-fresh-row.ts`), locked where the driver can. Where it
 * cannot, the statement also expects the company to be empty still, so one
 * written meanwhile is never replaced: an update by id is then refused as a
 * concurrent one, and an update by a condition leaves that row out of its count.
 */

import { SystemFieldName } from '@objectstack/spec/system';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import {
  OrganizationReads, carriesOwningCompany, derive, holdsUnits, idOf, organizationOf, type OwningCompanyHost,
} from './owning-company-stamp.js';

type Row = Record<string, unknown>;

const COMPANY_FIELD = SystemFieldName.OWNING_COMPANY_ID;
const OWNER_FIELD = SystemFieldName.OWNER_ID;

/** Does `payload` give an owner and say nothing about the company? */
function givesOwner(payload: unknown): payload is Row {
  return payload !== null && typeof payload === 'object'
    && idOf((payload as Row)[OWNER_FIELD]) !== undefined
    && !Object.prototype.hasOwnProperty.call(payload, COMPANY_FIELD);
}

/**
 * What the door of `update()` counts beside the caller's data, when it asks
 * which fields the write carries (`transactionFields`, ADR-0172 D2): the company,
 * for an update that may write one.
 */
export function companyItMayWrite(schema: unknown, data: unknown): Row | undefined {
  return givesOwner(data) && carriesOwningCompany(schema) ? { [COMPANY_FIELD]: null } : undefined;
}

/** What the statement that fills `row` expects of it: the empty company it holds. */
export function expectingNoCompany(row: Readonly<Row> | null | undefined): Row {
  return { [COMPANY_FIELD]: row?.[COMPANY_FIELD] ?? null };
}

/** The companies one `update()` gives. It asks for an organization's companies once, however many passes ask. */
export class FirstOwnerCompanies {
  private readonly reads = new Map<string | null, OrganizationReads>();

  constructor(
    private readonly host: OwningCompanyHost,
    private readonly schema: unknown,
    private readonly context: ExecutionContext | undefined,
  ) {}

  /**
   * May this write fill a row? Asked before the rows are read again under a
   * lock: an update that gives no owner, and an organization with no company, do
   * not pay for that. `rows` are the rows as read so far, or `null` where nothing
   * has read them: then `read` is called only if the context names no organization.
   */
  async mayFill(payload: unknown, rows: ReadonlyArray<Row | null> | null, read: () => Promise<ReadonlyArray<Row | null> | null>): Promise<boolean> {
    if (!givesOwner(payload) || !this.applies()) return false;
    if (rows === null && idOf(this.context?.tenantId) !== undefined) {
      return this.hasCompany(organizationOf(this.context, undefined));
    }
    const waiting = this.waiting(payload, rows ?? (await read()) ?? []);
    for (const organizationId of waiting.keys()) if (await this.hasCompany(organizationId)) return true;
    return false;
  }

  /** The company each of `rows`, as stored, gets from `payload`. A row that is not in the answer keeps what it has. */
  async of(payload: unknown, rows: ReadonlyArray<Row | null>): Promise<ReadonlyMap<Row, string>> {
    const companies = new Map<Row, string>();
    if (!givesOwner(payload) || !this.applies()) return companies;
    for (const [organizationId, waiting] of this.waiting(payload, rows)) {
      // `derive` answers in the row it is handed.
      const images = waiting.map((row) => ({ ...row, ...payload, [COMPANY_FIELD]: null }) as Row);
      // ⛔ No acting person and no triggering record: see the module header.
      await derive(this.host, this.readsOf(organizationId), this.schema, images, undefined);
      waiting.forEach((row, i) => {
        const company = idOf(images[i]![COMPANY_FIELD]);
        if (company !== undefined) companies.set(row, company);
      });
    }
    return companies;
  }

  private applies(): boolean {
    return carriesOwningCompany(this.schema) && holdsUnits(this.host);
  }

  /** The rows `payload` gives another owner and that have no company, by the organization whose units answer for them. */
  private waiting(payload: Row, rows: ReadonlyArray<Row | null>): Map<string | null, Row[]> {
    const byOrganization = new Map<string | null, Row[]>();
    for (const row of rows) {
      if (row === null || typeof row !== 'object') continue;
      if (idOf(row[COMPANY_FIELD]) !== undefined || idOf(row[OWNER_FIELD]) === idOf(payload[OWNER_FIELD])) continue;
      const organizationId = organizationOf(this.context, idOf({ ...row, ...payload }[SystemFieldName.ORGANIZATION_ID]));
      if (organizationId === undefined) continue;
      const group = byOrganization.get(organizationId);
      if (group) group.push(row); else byOrganization.set(organizationId, [row]);
    }
    return byOrganization;
  }

  private async hasCompany(organizationId: string | null | undefined): Promise<boolean> {
    return organizationId !== undefined && (await this.readsOf(organizationId).companies()).length > 0;
  }

  private readsOf(organizationId: string | null): OrganizationReads {
    let reads = this.reads.get(organizationId);
    if (!reads) { reads = new OrganizationReads(this.host, organizationId, this.context); this.reads.set(organizationId, reads); }
    return reads;
  }
}

/** `payload` as `row` gets it: with the company it is given, if any. */
export function payloadOfRow(payload: Row, row: Row | null | undefined, companies: ReadonlyMap<Row, string> | undefined): Row {
  const company = row ? companies?.get(row) : undefined;
  return company === undefined ? payload : { ...payload, [COMPANY_FIELD]: company };
}

/** Rows one statement of a predicate update writes. */
export interface CompanyGroup {
  rows: Row[];
  payload: Row;
  /** What the statement expects of them beside the write's own condition. */
  expect?: Row;
}

/** `rows` by the payload they get: those that keep what they have, then those of each company. */
export function companyGroups(payload: Row, rows: Row[], companies: ReadonlyMap<Row, string>): CompanyGroup[] {
  const groups = new Map<string, CompanyGroup>();
  for (const row of rows) {
    const company = companies.get(row);
    const expect = company === undefined ? undefined : expectingNoCompany(row);
    const key = JSON.stringify([company ?? null, expect ?? null]);
    const group = groups.get(key);
    if (group) group.rows.push(row);
    else groups.set(key, { rows: [row], payload: payloadOfRow(payload, row, companies), ...(expect && { expect }) });
  }
  return [...groups.values()];
}
