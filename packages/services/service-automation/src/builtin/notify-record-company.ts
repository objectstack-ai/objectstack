// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48182] `notify.withinRecordCompany`: the company that decides which
 * holders of a `position:NAME` recipient a notification goes to.
 *
 * It is the company of ONE record: the one the step names with `sourceObject`
 * and `sourceId`, else the one that started the run. The value is read off the
 * STORED row, never off the run's `record`: a trigger door may hand a run a
 * record its caller wrote, and that must not choose who is told.
 *
 * ⛔ Every way there is no such record fails the step, and so does a read that
 * fails. Sending to every holder instead is exactly what the key was written to
 * prevent, and sending to nobody would hide it.
 */

import type { IDataEngine } from '@objectstack/spec/contracts';
import type { NotifyConfigParsed } from '@objectstack/spec/automation';
import { SystemFieldName } from '@objectstack/spec/system';

const COMPANY_FIELD = SystemFieldName.OWNING_COMPANY_ID;
const NAME_THE_RECORD =
    'write `sourceObject` and `sourceId` for the record whose company counts, or leave `withinRecordCompany` out to notify every holder';

interface RecordRef {
    readonly object: string;
    readonly id: string;
}

/**
 * Why `recipients` may not be kept within a company, or `undefined`. The
 * contract refused what was WRITTEN beside the key; this judges what an
 * expression evaluated to, which it could not see.
 */
export function notAPositionRefusal(recipients: readonly string[]): string | undefined {
    const other = recipients.find((recipient) => !/^\s*position:\s*\S/.test(recipient));
    return other === undefined
        ? undefined
        : `notify: \`withinRecordCompany\` keeps the holders of a position, and a recipient evaluated to \`${other}\`, which is `
            + 'none: nothing was sent. Make every recipient a `position:NAME`, or notify the others from a step of their own.';
}

/** The record whose company counts: the written pair, else the run's own. */
function recordThatCounts(
    cfg: Pick<NotifyConfigParsed, 'sourceObject' | 'sourceId'>,
    written: { object: string | undefined; id: string | undefined },
    trigger: RecordRef | undefined,
): RecordRef | string {
    if (cfg.sourceObject == null && cfg.sourceId == null) {
        return trigger ?? `no record started this run, so there is none whose company could count: ${NAME_THE_RECORD}`;
    }
    if (written.object && written.id) return { object: written.object, id: written.id };
    const missing = written.object ? 'sourceId' : 'sourceObject';
    return `the record the step names is incomplete, because \`${missing}\` `
        + `${cfg[missing] == null ? 'is not written' : 'is empty in this run'}: ${NAME_THE_RECORD}`;
}

/**
 * The company the record that counts is marked with (`null`: none), or why it
 * cannot be told. The record is one of the notification's organization, as the
 * messaging service reads the record of an `owner_of:` or `queue_of:` recipient:
 * any other answers as a missing one.
 */
export async function companyOfNotifiedRecord(
    data: IDataEngine | undefined,
    cfg: Pick<NotifyConfigParsed, 'sourceObject' | 'sourceId'>,
    written: { object: string | undefined; id: string | undefined },
    trigger: RecordRef | undefined,
    organization: { of(): Promise<string | undefined>; columnOf(object: string): string | null | undefined },
): Promise<{ ok: true; company: string | null } | { ok: false; error: string }> {
    const refuse = (why: string) => ({ ok: false as const, error: `notify: \`withinRecordCompany\` sent nothing: ${why}.` });
    const record = recordThatCounts(cfg, written, trigger);
    if (typeof record === 'string') return refuse(record);
    const named = `the record '${record.id}' of '${record.object}'`;
    if (!data) return refuse(`no data engine is registered, so ${named} cannot be read`);
    try {
        // An object that keeps no company marks none of its records with one.
        const schema = (data as { getSchema?(object: string): { fields?: unknown } | undefined }).getSchema?.(record.object);
        const keeps = !schema?.fields || typeof schema.fields !== 'object' || COMPANY_FIELD in schema.fields;
        const organizationId = await organization.of();
        const column = organizationId ? organization.columnOf(record.object) : undefined;
        const row = await data.findOne(
            record.object,
            { where: { id: record.id }, fields: ['id', ...(keeps ? [COMPANY_FIELD] : []), ...(column ? [column] : [])] },
            { context: { isSystem: true, ...(organizationId ? { tenantId: organizationId } : {}) } },
        ) as Record<string, unknown> | null | undefined;
        if (!row || (column && row[column] !== organizationId)) return refuse(`${named} does not exist (any more, or yet), so its company cannot be read. To notify about another record, ${NAME_THE_RECORD}`);
        const company = row[COMPANY_FIELD];
        return { ok: true, company: company == null || company === '' ? null : String(company) };
    } catch (err) {
        return refuse(`the company of ${named} could not be read (${err instanceof Error ? err.message : String(err)})`);
    }
}
