// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { IDataEngine } from '@objectstack/spec/contracts';
import { SYS_HTTP_DELIVERY } from '@objectstack/service-messaging';

/**
 * One webhook sends at most this many notices about one record and one kind of
 * change (created, updated, deleted) in {@link WEBHOOK_RECORD_WINDOW_MS}. The
 * next one is not sent: it is recorded with its reason, as every delivery that
 * cannot be sent is. Constants, as the rate of ADR-0165 D6 is.
 */
export const WEBHOOK_RECORD_LIMIT = 1_000;
/** The window {@link WEBHOOK_RECORD_LIMIT} counts in: the 60 minutes before the change. */
export const WEBHOOK_RECORD_WINDOW_MS = 60 * 60_000;
/** How far past now the range of counted keys goes: the clocks of two nodes differ by less. */
const CLOCK_MARGIN_MS = 60_000;
/** How long a notice waits for its count. Past it the notice is sent without the limit. */
export const WEBHOOK_RECORD_READ_WAIT_MS = 5_000;

/** The platform counting its own delivery rows; no caller exists on this path (ADR-0096 D5). */
const SYSTEM_CTX = { isSystem: true } as const;

/** What the engine stamps on a data event, and all that follows `kind` in a counted key. */
const UTC_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;

/** One notice, as the rate reads it. */
export interface RecordNotice {
    webhook: string;
    recordId: string;
    /** The delivery's `ref_id`. */
    refId: string;
    /** The delivery's `organization_id`, absent for a delivery of no organization. */
    organizationId?: string;
    /** What its delivery's `dedup_key` starts with: `<webhook id>:<object>:<record id>:<action>:`. */
    kind: string;
    /** The change's time, an ISO 8601 string. */
    timestamp: string;
    /** The stored key: `kind` and `timestamp`, or their digest when that is too long for the column. */
    dedupKey: string;
}

/** `work`'s answer in an object, or `undefined` when it takes longer than `ms`. */
export async function answeredWithin<T>(ms: number, work: Promise<T>): Promise<{ value: T } | undefined> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        return await Promise.race([
            work.then((value) => ({ value })),
            new Promise<undefined>((resolve) => { timer = setTimeout(resolve, ms, undefined); }),
        ]);
    } finally {
        clearTimeout(timer);
    }
}

/**
 * The rate of one webhook on one record, counted over the stored delivery rows:
 * nodes that share the database share the count, and a restart keeps it.
 *
 * Before each enqueue it asks for the {@link WEBHOOK_RECORD_LIMIT}th newest sent
 * row in the window. The key of a delivery ends in the change's time, so that is
 * one range of the existing unique index on `(source, dedup_key)`. When the
 * range has that many rows their keys are read, and a key counts when it is
 * exactly `kind` and a time: databases do not all compare text by bytes. A row that was never sent (`dead` with 0 attempts,
 * `recordUndeliverable`) does not count, so a refusal does not prolong itself.
 *
 * Until the row that filled the count leaves the window the answer stays the
 * same, so it is held in memory and nothing is read for it again.
 *
 * Changes whose rows are not stored yet are not seen, so the number can be
 * passed by as many as are under way. A key past the column's bound is stored
 * as a digest (`webhookDedupKey`), which names no record: such a notice is not
 * counted.
 */
export class WebhookRecordRate {
    /** A failed read is said, and said again only after a read has worked. */
    private readFailing = false;
    /** Until when (epoch ms) the notices of one organization, webhook and `kind` are refused. */
    private readonly refusedUntil = new Map<string, number>();

    constructor(
        private readonly engine: IDataEngine,
        private readonly warn: (message: string, meta: unknown) => void,
    ) {}

    /** The reason this notice is not sent, or `undefined`. A count that fails or is late holds nothing back. */
    async refusal(notice: RecordNotice): Promise<string | undefined> {
        const { kind, timestamp, dedupKey } = notice;
        if (dedupKey !== kind + timestamp || !UTC_TIMESTAMP.test(timestamp)) return undefined;
        const at = Date.parse(timestamp);
        if (Number.isNaN(at)) return undefined;

        const held = JSON.stringify([notice.organizationId ?? null, notice.refId, kind]);
        const until = this.refusedUntil.get(held);
        if (until !== undefined && at < until) return refusalReason(notice);

        const giveUpAt = Date.now() + WEBHOOK_RECORD_READ_WAIT_MS;
        try {
            const read = await answeredWithin(WEBHOOK_RECORD_READ_WAIT_MS, this.filledAt(notice, at, giveUpAt));
            if (!read) throw new Error(`no answer in ${WEBHOOK_RECORD_READ_WAIT_MS / 1000} seconds`);
            this.readFailing = false;
            if (read.value === undefined) return undefined;
            const now = Date.now();
            for (const [key, end] of this.refusedUntil) if (end <= now) this.refusedUntil.delete(key);
            this.refusedUntil.set(held, read.value + WEBHOOK_RECORD_WINDOW_MS);
            return refusalReason(notice);
        } catch (err) {
            this.reportFailedRead(notice.webhook, err);
            return undefined;
        }
    }

    /** The time of the {@link WEBHOOK_RECORD_LIMIT}th newest notice sent about this record in the window, if any. */
    private async filledAt({ refId, organizationId, kind }: RecordNotice, at: number, giveUpAt: number): Promise<number | undefined> {
        const from = kind + new Date(at - WEBHOOK_RECORD_WINDOW_MS).toISOString();
        const rows = (range: Record<string, string>, page: { offset?: number; limit: number }) =>
            this.engine.find(SYS_HTTP_DELIVERY, {
                where: {
                    source: 'webhook',
                    dedup_key: { $gte: from, ...range },
                    ref_id: refId,
                    organization_id: organizationId ?? null,
                    $or: [{ status: { $ne: 'dead' } }, { attempts: { $gt: 0 } }],
                },
                fields: ['dedup_key'],
                orderBy: [{ field: 'dedup_key', order: 'desc' }],
                ...page,
            }, { context: SYSTEM_CTX }) as Promise<Array<{ dedup_key: string }>>;

        const to = kind + new Date(Math.max(at, Date.now()) + CLOCK_MARGIN_MS).toISOString();
        let range: Record<string, string> = { $lte: to };
        if ((await rows(range, { offset: WEBHOOK_RECORD_LIMIT - 1, limit: 1 })).length === 0) return undefined;

        let counted = 0;
        while (Date.now() < giveUpAt) {
            const page = await rows(range, { limit: WEBHOOK_RECORD_LIMIT });
            for (const { dedup_key: key } of page) {
                const time = key.slice(kind.length);
                if (key.startsWith(kind) && UTC_TIMESTAMP.test(time) && ++counted === WEBHOOK_RECORD_LIMIT) return Date.parse(time);
            }
            if (page.length < WEBHOOK_RECORD_LIMIT) return undefined;
            range = { $lt: page[page.length - 1].dedup_key };
        }
        return undefined;
    }

    private reportFailedRead(webhook: string, err: unknown): void {
        if (this.readFailing) return;
        this.readFailing = true;
        this.warn(
            `[webhook-auto-enqueuer] webhook '${webhook}': the deliveries already sent for a record could not be `
                + `read from ${SYS_HTTP_DELIVERY}, so its notices are sent without the limit of `
                + `${WEBHOOK_RECORD_LIMIT} per record in 60 minutes. Fix: make that table readable. Said once `
                + 'until a read works again.',
            { webhook, err: (err as Error)?.message ?? err },
        );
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
