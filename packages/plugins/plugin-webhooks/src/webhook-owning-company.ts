// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44090] A webhook and the company of a record (`owning_company_id`, ADR-0117).
 *
 * Two halves: the body names the company ({@link OwningCompanyNames}), and a
 * webhook can be limited to one, `sys_webhook.record_company_id`. The limit means
 * exactly that company, not the ones below it. It chooses which messages a
 * webhook sends and permits nothing: a webhook without one sends what it always
 * sent.
 */

import {
    OWNING_COMPANY_UNIT_FIELDS,
    judgeOwningCompanies,
    type OwningCompanyReader,
    type OwningCompanyUnit,
} from '@objectstack/core';
import { ValidationError } from '@objectstack/objectql';
import type { IDataEngine } from '@objectstack/spec/contracts';
import { renderValidationMessage } from '@objectstack/spec/system';
import { WEBHOOK_OBJECT } from './webhook-secret.js';

/** The object a company is a record of: a business unit of kind `company` (ADR-0117). */
export const COMPANY_OBJECT = 'sys_business_unit';

/** The column a `sys_webhook` row names the one company it is limited to in. */
export const WEBHOOK_COMPANY_FIELD = 'record_company_id';
const COMPANY_LABEL = 'Company';

/**
 * Read units as the system, in one organization. The query names the
 * organization itself: the driver's own scope stands down for a system read and
 * on a deployment without a wall.
 */
async function findUnits(
    engine: Pick<IDataEngine, 'find'>,
    organizationId: string | null,
    where: Record<string, unknown>,
    fields: readonly string[],
): Promise<any[]> {
    const rows = await engine.find(
        COMPANY_OBJECT,
        { where: { ...where, organization_id: organizationId }, fields: [...fields] },
        { context: { isSystem: true, ...(organizationId === null ? {} : { tenantId: organizationId }) } },
    );
    return Array.isArray(rows) ? rows : [];
}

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
        const [unit] = await findUnits(this.engine, organizationId, { id: companyId }, ['id', 'name']);
        const name = unit?.name;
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

/** Refusal of a unit no record can belong to, on the Company field and in the caller's language. */
function refusal(ctx: any, unit: string, name: string | undefined): ValidationError {
    const message = renderValidationMessage(
        {
            messageKey: 'owning_company_invalid',
            label: COMPANY_LABEL,
            field: WEBHOOK_COMPANY_FIELD,
            params: { value: name ?? unit },
        },
        { locale: ctx?.session?.locale },
    );
    return new ValidationError([
        { field: WEBHOOK_COMPANY_FIELD, code: 'invalid_value', message, label: COMPANY_LABEL, value: unit },
    ]);
}

interface GateEngine extends Pick<IDataEngine, 'find'> {
    registerHook(event: string, handler: (ctx: any) => any, options?: Record<string, any>): void;
    unregisterHooksByPackage(packageId: string): number;
}

export const WEBHOOK_COMPANY_GATE_PACKAGE = 'plugin-webhooks:company-gate';

/**
 * The refused unit's name as the writer reads it, through the hook's `api`, or
 * `undefined`. This gate runs before the engine's reference check, so a name
 * read as the system would tell it to a writer who may not read units.
 */
async function nameTheWriterReads(ctx: any, unit: string, organizationId: string | null): Promise<string | undefined> {
    try {
        const row = await ctx.api.object(COMPANY_OBJECT).findOne({ where: { id: unit, organization_id: organizationId } });
        return typeof row?.name === 'string' && row.name !== '' ? row.name : undefined;
    } catch {
        // The refusal stands either way; without a name it quotes what the write sent.
        return undefined;
    }
}

/** The one organization a write is judged in, or `undefined` where its caller and its row name two. */
function organizationOf(ctx: any): string | null | undefined {
    const caller = ctx?.session?.organizationId || undefined;
    const row = ctx?.previous?.organization_id || ctx?.input?.data?.organization_id || undefined;
    if (caller !== undefined && row !== undefined && String(caller) !== String(row)) return undefined;
    return caller ?? row ?? null;
}

/**
 * Refuse a webhook limited to a unit that is no company a record can belong to:
 * a department, the top unit of a group, a unit of another organization. Such a
 * webhook would read active in Setup and never send anything. Judged by the rule
 * that judges a record's own company (`judgeOwningCompanies`).
 *
 * Only a new choice is judged, so a webhook whose company became a department
 * later can still be edited and switched off. ⛔ Not exempt for `isSystem`: this
 * is a verdict on the payload, as in the sibling gates.
 */
export function bindWebhookCompanyGate(engine: GateEngine): void {
    if (typeof engine?.registerHook !== 'function') return;

    const handler = async (ctx: any) => {
        const value = ctx?.input?.data?.[WEBHOOK_COMPANY_FIELD];
        if (value === undefined || value === null || value === '') return;
        const unit = String(value);
        if (String(ctx?.previous?.[WEBHOOK_COMPANY_FIELD] ?? '') === unit) return;

        const organizationId = organizationOf(ctx);
        if (organizationId === undefined) throw refusal(ctx, unit, undefined);
        const units = (where: Record<string, unknown>) =>
            findUnits(engine, organizationId, where, OWNING_COMPANY_UNIT_FIELDS) as Promise<OwningCompanyUnit[]>;
        const reader: OwningCompanyReader = {
            companies: () => units({ kind: 'company' }),
            units: (ids) => units({ id: { $in: [...ids] } }),
        };
        if ((await judgeOwningCompanies([unit], reader)).get(unit) === true) return;
        throw refusal(ctx, unit, await nameTheWriterReads(ctx, unit, organizationId));
    };

    for (const event of ['beforeInsert', 'beforeUpdate'] as const) {
        engine.registerHook(event, handler, {
            object: WEBHOOK_OBJECT,
            packageId: WEBHOOK_COMPANY_GATE_PACKAGE,
            priority: 60,
        });
    }
}

/** Remove the gate, for the plugin's `destroy()`. */
export function unbindWebhookCompanyGate(engine: Pick<GateEngine, 'unregisterHooksByPackage'>): void {
    if (typeof engine?.unregisterHooksByPackage === 'function') {
        engine.unregisterHooksByPackage(WEBHOOK_COMPANY_GATE_PACKAGE);
    }
}
