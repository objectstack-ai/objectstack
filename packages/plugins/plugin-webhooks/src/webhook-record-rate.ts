// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { IDataEngine } from '@objectstack/spec/contracts';
import { SYS_HTTP_DELIVERY } from '@objectstack/service-messaging';

/**
 * One webhook sends at most this many notices about one record and one kind of
 * change (created, updated, deleted) in {@link WEBHOOK_RECORD_WINDOW_MS}. The
 * next one is not sent: it is recorded with its reason, as every delivery that
 * cannot be sent is. Constants, as the rate of ADR-0165 D6 is.
 */
export const WEBHOOK_RECORD_LIMIT = 5_000;
/** The window {@link WEBHOOK_RECORD_LIMIT} counts in: the 60 minutes before the change. */
export const WEBHOOK_RECORD_WINDOW_MS = 60 * 60_000;

/** The platform counting its own delivery rows; no caller exists on this path (ADR-0096 D5). */
const SYSTEM_CTX = { isSystem: true } as const;

/** One notice, as the rate reads it. */
export interface RecordNotice {
    webhook: string;
    recordId: string;
    /** What its delivery's `dedup_key` starts with: `<webhook id>:<object>:<record id>:<action>:`. */
    kind: string;
    /** The change's time, an ISO 8601 string. */
    timestamp: string;
    /** The stored key: `kind` and `timestamp`, or their digest when that is too long for the column. */
    dedupKey: string;
}

/**
 * The rate of one webhook on one record, counted over the stored delivery rows:
 * nodes that share the database share the count, and a restart keeps it.
 *
 * It asks one question before each enqueue: is there a
 * {@link WEBHOOK_RECORD_LIMIT}th sent row in the window? The key of a delivery
 * ends in the change's time, so the answer is one range of the existing unique
 * index on `(source, dedup_key)`, read no further than that row. A row that was
 * never sent (`dead` with 0 attempts, `recordUndeliverable`) does not count, so
 * a refusal does not prolong itself. Changes whose rows are not stored yet are
 * not seen, so changes made at the same moment can pass the number.
 *
 * A key past the column's bound is stored as a digest (`webhookDedupKey`),
 * which names no record. Such a notice is not counted.
 */
export class WebhookRecordRate {
    /** A failed read is said once, and again after a read has worked. */
    private readFailing = false;

    constructor(
        private readonly engine: IDataEngine,
        private readonly warn: (message: string, meta: unknown) => void,
    ) {}

    /** The reason this notice is not sent, or `undefined`. A read that fails holds nothing back. */
    async refusal(notice: RecordNotice): Promise<string | undefined> {
        const { webhook, kind, timestamp, dedupKey } = notice;
        if (dedupKey !== kind + timestamp || Number.isNaN(Date.parse(timestamp))) return undefined;
        const from = new Date(Date.parse(timestamp) - WEBHOOK_RECORD_WINDOW_MS).toISOString();
        try {
            const last = await this.engine.find(SYS_HTTP_DELIVERY, {
                where: {
                    source: 'webhook',
                    // Every timestamp sorts below `9999`.
                    dedup_key: { $gte: kind + from, $lte: `${kind}9999` },
                    $or: [{ status: { $ne: 'dead' } }, { attempts: { $gt: 0 } }],
                },
                fields: ['id'],
                orderBy: [{ field: 'dedup_key', order: 'asc' }],
                offset: WEBHOOK_RECORD_LIMIT - 1,
                limit: 1,
            }, { context: SYSTEM_CTX });
            this.readFailing = false;
            return last.length > 0 ? refusalReason(notice) : undefined;
        } catch (err) {
            if (!this.readFailing) {
                this.readFailing = true;
                this.warn(
                    `[webhook-auto-enqueuer] webhook '${webhook}': the deliveries already sent for a record could not be `
                        + `read from ${SYS_HTTP_DELIVERY}, so its notices are sent without the limit of `
                        + `${WEBHOOK_RECORD_LIMIT} per record in 60 minutes. Fix: make that table readable. Said once `
                        + 'until a read works again.',
                    { webhook, err: (err as Error)?.message ?? err },
                );
            }
            return undefined;
        }
    }
}

/** What an administrator reads in the delivery's Error field. */
function refusalReason({ webhook, recordId }: RecordNotice): string {
    return (
        `Not sent: webhook '${webhook}' has already sent ${WEBHOOK_RECORD_LIMIT} notices of this kind about record `
        + `'${recordId}' in the last 60 minutes, the most it sends for one record. The change to the record is saved. `
        + 'Notices about other records are still sent, and notices about this one start again when fewer than '
        + `${WEBHOOK_RECORD_LIMIT} were sent in the last 60 minutes. This notice cannot be redelivered. Fix: if the `
        + 'receiving system changes this record each time it gets a notice, make it ignore the changes it wrote '
        + 'itself. If this was a large number of ordinary changes, have the receiving system read the record again.'
    );
}
