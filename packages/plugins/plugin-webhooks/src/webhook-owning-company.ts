// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { IDataEngine } from '@objectstack/spec/contracts';

/** The object a company is a record of: a business unit of kind `company` (ADR-0117). */
export const COMPANY_OBJECT = 'sys_business_unit';

/** The company an event names (`DataEvent.owningCompanyId`), or `undefined` for a record of no company. */
export function eventOwningCompanyId(payload: Record<string, unknown>): string | undefined {
    const id = payload.owningCompanyId;
    return typeof id === 'string' && id !== '' ? id : undefined;
}

/**
 * [#44090] The names of the companies a webhook body carries beside their ids.
 *
 * A name is read once and held, so a write costs no read of its own; it is read
 * again after {@link forget}, which the enqueuer calls when a unit changes and
 * at each periodic refresh (another node's rename arrives with the latter).
 *
 * Read as the system, pinned to the organization the event names, so no unit of
 * another organization is ever read. A record of no organization therefore gets
 * no name. A name is a convenience of the message: where it cannot be read, or
 * the unit is gone, the answer is `undefined` and the id is sent alone.
 */
export class OwningCompanyNames {
    private readonly held = new Map<string, string | undefined | Promise<string | undefined>>();
    private unreadable = false;

    constructor(
        private readonly engine: IDataEngine,
        private readonly warn: (message: string, meta: unknown) => void,
    ) {}

    /** The name where it is held already, else the read that answers it. That read never rejects. */
    nameOf(companyId: string, organizationId: string | undefined): string | undefined | Promise<string | undefined> {
        if (organizationId === undefined) return undefined;
        const key = JSON.stringify([organizationId, companyId]);
        if (this.held.has(key)) return this.held.get(key);
        const read = this.read(companyId, organizationId).then(
            (name) => {
                this.unreadable = false;
                if (this.held.get(key) === read) this.held.set(key, name);
                return name;
            },
            (err) => {
                if (this.held.get(key) === read) this.held.delete(key);
                this.reportUnreadable(companyId, err);
                return undefined;
            },
        );
        this.held.set(key, read);
        return read;
    }

    /** Read every name again on its next use. A read under way still answers who waits for it. */
    forget(): void {
        this.held.clear();
    }

    private async read(companyId: string, organizationId: string): Promise<string | undefined> {
        const rows = await this.engine.find(
            COMPANY_OBJECT,
            { where: { id: companyId }, fields: ['id', 'name'], limit: 1 },
            { context: { isSystem: true, tenantId: organizationId } },
        );
        const name = Array.isArray(rows) ? rows[0]?.name : undefined;
        return typeof name === 'string' && name !== '' ? name : undefined;
    }

    /** Said once, until a name can be read again. */
    private reportUnreadable(companyId: string, err: unknown): void {
        if (this.unreadable) return;
        this.unreadable = true;
        this.warn(
            `[webhook-auto-enqueuer] the name of company '${companyId}' could not be read from ${COMPANY_OBJECT}: `
                + 'webhooks are delivered without the company name (`owningCompanyName`) and still carry its id '
                + '(`owningCompanyId`). Said once until a name can be read again.',
            { companyId, err: (err as Error)?.message ?? err },
        );
    }
}
