// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44086, ADR-0117] The company of a record, chosen by a person: moving records
 * to another company of the organization, and the company a create form starts
 * from.
 *
 *   POST {basePath}/data/:object/move-company          body: { ids, companyId, details?, from? }
 *   POST {basePath}/data/:object/move-company/preview  body: { ids, companyId? }
 *   POST {basePath}/data/:object/move-company/default  body: { record }
 *   POST {basePath}/data/sys_business_unit/company-change/preview  body: { changes: [{ unitId, kind?, parentId? }] }
 *
 * The rules (whose writes, which companies, what goes along) live in
 * `@objectstack/core`'s `move-record-company.ts` and `unit-company-change.ts`, and
 * the two answers about a
 * record that does not exist yet in `@objectstack/objectql`'s
 * `owning-company-default.ts`; this module only serves them. Every route runs as
 * the CALLER behind the `/data` door's own two gates, an authenticated caller and
 * the object's API exposure: for a `create` on the default, for an `update` on
 * the others.
 *
 * - The move answers `200` with a per-row report (`MoveCompanyReport`): every
 *   record that did not move is listed with its id, code and sentence, worded as
 *   the `/data` write door words the same throw. A caller without the transfer
 *   grant reads that door's `PERMISSION_DENIED` there.
 * - The preview answers what a move would find (`MoveCompanyPreview`) and the
 *   companies on offer. With `companyId` it also names the records that company
 *   cannot take, because it holds their value of a field that is unique inside a
 *   company (#44085). The list follows the question the move asks, the transfer
 *   grant, so a reader does not learn from it which numbers another company uses.
 *   A call on behalf of another person is named none: the move asks that person's
 *   grant too, and this door does not read it. It writes nothing.
 * - The default answers `{ companyId, companies }`: the company the create would
 *   be given if the form named none (`null` for none), and the ones to choose
 *   from: those the caller reaches on the object. It writes nothing. It asks for
 *   the create grant and for nothing else. A caller who may not read the column on
 *   the object is told no company. Two members stand only where a form needs them:
 *   `companyName`, for a company the record gets and the caller could not choose
 *   (a line under a master of another company), and `noOwnCompany`, where none can
 *   be told and the caller belongs to none, so a form does not ask for one. Not for
 *   a caller whose positions cover some of them on the object: they have a choice.
 * - The unit preview answers what saving another kind or another parent of
 *   business units would do to the company of people and of records
 *   (`UnitCompanyPreview`). It writes nothing, and every read is the caller's
 *   own, so it asks for no grant.
 *
 * All four are POSTs because they take a list or a record; none reads a query
 * parameter, and every body is closed: an unknown key is a `400`, never a
 * silently ignored option.
 */

import type { SecurityContext } from '@objectstack/spec/contracts';
import { objectPermissionGrants } from '@objectstack/spec/security';
import { SystemFieldName } from '@objectstack/spec/system';
import { sendError, sendOk } from '@objectstack/types';
import {
    companyObjectDefinition,
    moveRecordsToCompany,
    previewMoveToCompany,
    previewUnitCompanyChange,
    resolveMemberCompanies,
    UserWorkTransferRefusal,
    type MoveCompanyEngine,
    type OwningCompanyTarget,
    type PostCompaniesEngine,
    type UnitCompanyChange,
} from '@objectstack/core';
import { handleRouteError, nestedRefusalEnvelope } from './error-response.js';
import { refuseUnknownQueryParams } from './query-allowlist.js';
import { wiredEngineOrLoud, type RestServer } from './rest-server.js';

/** The `RestServer` members {@link registerMoveCompanyEndpoints} reads: every one of them, and no other. */
export interface MoveCompanyRouteHost {
    readonly config: RestServer['config'];
    readonly routeManager: RestServer['routeManager'];
    readonly objectQLProvider: RestServer['objectQLProvider'];
    resolveProtocol: RestServer['resolveProtocol'];
    resolveRequestEnvironmentId: RestServer['resolveRequestEnvironmentId'];
    resolveExecCtx: RestServer['resolveExecCtx'];
    enforceAuth: RestServer['enforceAuth'];
    enforceApiAccess: RestServer['enforceApiAccess'];
    resolveSecurityService: RestServer['resolveSecurityService'];
}

const UNIT_OBJECT = 'sys_business_unit';

/** No route here reads a query parameter. */
export const MOVE_COMPANY_QUERY_PARAMS: readonly string[] = [];

/** The engine as these routes use it: core's slice, and the default of a new record. */
interface CompanyEngine extends MoveCompanyEngine {
    defaultOwningCompany(object: string, record: Record<string, unknown>, context: unknown): Promise<string | null>;
}

/** A refused request body: the sentence, and the member it names. */
class BodyRefusal extends Error {
    constructor(message: string, readonly field?: string) {
        super(message);
    }
}

function isText(value: unknown): value is string {
    return typeof value === 'string' && value.length > 0;
}

/** The body as an object whose every key is in `allowed`. */
function closedBody(body: unknown, allowed: readonly string[], shape: string): Record<string, unknown> {
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new BodyRefusal(`The body must be an object: ${shape}`);
    const unknown = Object.keys(body).filter((key) => !allowed.includes(key));
    if (unknown.length > 0) throw new BodyRefusal(`Unknown body key(s): ${unknown.join(', ')}. This request takes ${shape}`);
    return body as Record<string, unknown>;
}

function readIds(ids: unknown): string[] {
    if (!Array.isArray(ids) || !ids.every(isText)) throw new BodyRefusal('ids is required: a list of record ids', 'ids');
    return ids;
}

function readMove(raw: unknown) {
    const body = closedBody(raw, ['ids', 'companyId', 'details', 'from'], '{ ids, companyId, details?, from? }');
    const ids = readIds(body.ids);
    const { companyId, details, from } = body;
    if (!isText(companyId)) throw new BodyRefusal('companyId is required: the id of the company the records go to', 'companyId');
    if (details !== undefined && (!Array.isArray(details) || !details.every(isText))) {
        throw new BodyRefusal('details, when given, must be a list of object names whose records go along', 'details');
    }
    if (from !== undefined && from !== null && !isText(from)) {
        throw new BodyRefusal('from, when given, must be the id of the company the details are still in, or null for none', 'from');
    }
    return {
        ids, companyId,
        options: {
            ...(details !== undefined ? { details: details as string[] } : {}),
            ...(from !== undefined ? { from: from as string | null } : {}),
        },
    };
}

/** The units a save changes, each `{ unitId, kind?, parentId? }`. */
function readUnitChanges(raw: unknown): UnitCompanyChange[] {
    const shape = '{ changes: [{ unitId, kind?, parentId? }] }';
    const { changes } = closedBody(raw, ['changes'], shape);
    if (!Array.isArray(changes)) throw new BodyRefusal(`changes is required: ${shape}`, 'changes');
    return changes.map((entry) => {
        const { unitId, kind, parentId } = closedBody(entry, ['unitId', 'kind', 'parentId'], shape);
        if (!isText(unitId)) throw new BodyRefusal('unitId is required: the id of the business unit', 'changes');
        if (kind !== undefined && !isText(kind)) throw new BodyRefusal('kind, when given, must be the kind the unit would have', 'changes');
        if (parentId !== undefined && parentId !== null && !isText(parentId)) {
            throw new BodyRefusal('parentId, when given, must be the id of the unit above, or null for none', 'changes');
        }
        return { unitId, ...(kind !== undefined ? { kind } : {}), ...(parentId !== undefined ? { parentId } : {}) };
    });
}

function readPreview(raw: unknown): { ids: string[]; companyId?: string } {
    const { ids, companyId } = closedBody(raw, ['ids', 'companyId'], '{ ids, companyId? }');
    if (companyId !== undefined && !isText(companyId)) {
        throw new BodyRefusal('companyId, when given, must be the id of the company the records would go to', 'companyId');
    }
    return { ids: readIds(ids), ...(companyId !== undefined ? { companyId } : {}) };
}

function readRecord(raw: unknown): Record<string, unknown> {
    const { record } = closedBody(raw, ['record'], '{ record }');
    if (!record || typeof record !== 'object' || Array.isArray(record)) {
        throw new BodyRefusal('record is required: the values the form holds so far, an empty object for none', 'record');
    }
    return record as Record<string, unknown>;
}

/**
 * The `/data` door's answer for a throw, status and flat body, read off
 * `handleRouteError` through a sink, so it logs exactly as that door does.
 */
function classifiedAnswer(err: unknown, object: string): { status: number; body: Record<string, unknown> } {
    const sink: { httpStatus: number; body?: Record<string, unknown>; status(httpStatus: number): typeof sink; header(name: string, value: string | string[]): typeof sink; json(body: Record<string, unknown>): typeof sink } = {
        httpStatus: 500,
        status(httpStatus) { sink.httpStatus = httpStatus; return sink; },
        header() { return sink; },
        json(body) { sink.body = body; return sink; },
    };
    handleRouteError(sink, err, object);
    return { status: sink.httpStatus, body: sink.body ?? {} };
}

/** A record that did not move: the code the `/data` write door answers for the same throw, and its sentence for the person where it has one. */
function rowFailureAnswer(err: unknown, object: string): { code: string; message: string } {
    const { code, message, extra } = nestedRefusalEnvelope(classifiedAnswer(err, object));
    return { code, message: extra?.userMessage ?? message };
}

function sendRefusal(res: any, err: unknown, object: string): void {
    if (err instanceof BodyRefusal) {
        sendError(res, 400, 'VALIDATION_ERROR', err.message, err.field ? {
            details: { fields: [{ field: err.field, code: 'invalid_value', message: err.message }] },
        } : undefined);
        return;
    }
    if (err instanceof UserWorkTransferRefusal) {
        sendError(res, err.status, err.code, err.message, err.field ? {
            details: { fields: [{ field: err.field.field, code: err.field.code, message: err.message }] },
        } : undefined);
        return;
    }
    const nested = nestedRefusalEnvelope(classifiedAnswer(err, object));
    sendError(res, nested.status, nested.code, nested.message, nested.extra);
}

/**
 * May this caller create a record of `object`, and read which company it is in?
 * The security service's answers, closed where it has none or fails. A deployment
 * without the service judges neither, on this door as on the create itself.
 */
async function callerOfNewRecord(
    security: Awaited<ReturnType<RestServer['resolveSecurityService']>>, object: string, context: unknown,
): Promise<{ mayCreate: boolean; readsCompany: boolean }> {
    if (!security) return { mayCreate: true, readsCompany: true };
    const [mayCreate, readable] = await Promise.all([
        Promise.resolve(security.canWriteObject?.(object, 'insert', context as SecurityContext)).catch(() => false),
        Promise.resolve(security.getReadableFields?.(object, context as SecurityContext)).catch(() => undefined),
    ]);
    return { mayCreate: mayCreate === true, readsCompany: readable?.includes(SystemFieldName.OWNING_COMPANY_ID) === true };
}

/** What the default answers beside the company and the choice: see the module header. */
async function formHintsOf(
    engine: CompanyEngine, object: string, companyId: string | null, companies: readonly OwningCompanyTarget[], organizationId: string | undefined, context: unknown,
): Promise<{ companyName?: string; noOwnCompany?: true }> {
    if (companyId !== null) {
        if (companies.some((company) => company.id === companyId)) return {};
        const [unit] = await engine.find(UNIT_OBJECT, { where: { id: companyId }, fields: ['id', 'name'], limit: 1, context });
        return isText(unit?.name) ? { companyName: unit.name } : {};
    }
    // Nothing to choose from: the form asks for nothing anyway.
    if (companies.length === 0) return {};
    // A choice that is limited comes from where the caller belongs or from their positions.
    const nameable = await engine.nameableOwningCompanies?.(object, { ...(organizationId !== undefined ? { organizationId } : {}), context });
    if (nameable && !nameable.every) return {};
    const { userId, tenantId } = (context ?? {}) as { userId?: unknown; tenantId?: unknown };
    const own = await resolveMemberCompanies(engine as unknown as PostCompaniesEngine, {
        userId: isText(userId) ? userId : '', organizationId: isText(tenantId) ? tenantId : organizationId,
    });
    return own.companies.size === 0 && !own.fewerThanTwoCompanies ? { noOwnCompany: true } : {};
}

/**
 * Does this caller hold the transfer grant, per object? The one the move asks
 * for on each record. Closed where the answer cannot be had, and for a delegated
 * call, whose second principal the move asks as well (ADR-0090 D10) and the map
 * read here does not cover. A guest never gets here: `enforceAuth` answers 401.
 * A deployment without the security service judges it on no write either.
 */
async function transferGrantOf(
    security: Awaited<ReturnType<RestServer['resolveSecurityService']>>, context: unknown,
): Promise<(object: string) => boolean> {
    if (!security) return () => true;
    if ((context as { onBehalfOf?: { userId?: unknown } } | undefined)?.onBehalfOf?.userId != null) return () => false;
    const granted = await Promise.resolve(security.getEffectiveObjectPermissions?.(context as SecurityContext)).catch(() => undefined);
    // The map names every registered object the caller's grants cover, a wildcard's included.
    return (object) => granted !== undefined && Object.prototype.hasOwnProperty.call(granted, object)
        && objectPermissionGrants(granted[object], 'allowTransfer');
}

/**
 * Register the company routes: `RestServer#registerMoveCompanyEndpoints`' body,
 * called by that method with the server as `this`.
 */
export function registerMoveCompanyEndpoints(this: MoveCompanyRouteHost, basePath: string): void {
    const isScoped = basePath.includes('/environments/:environmentId');
    const path = `${basePath}${this.config.crud.dataPrefix}/:object/move-company`;

    /** The gates every `/data` write passes after the authenticated-caller floor. Answers `true` when it sent a refusal. */
    const gate = async (req: any, res: any, environmentId: string | undefined, operation: 'update' | 'create', context: unknown): Promise<boolean> => {
        if (refuseUnknownQueryParams(req, res, MOVE_COMPANY_QUERY_PARAMS)) return true;
        const p = await this.resolveProtocol(environmentId, req);
        return this.enforceApiAccess(req, res, p, environmentId, operation, context);
    };

    /** The request's engine, `undefined` when none is wired; an outage throws. */
    const resolveEngine = async (environmentId: string | undefined, req: any): Promise<CompanyEngine | undefined> =>
        wiredEngineOrLoud(
            Boolean(this.objectQLProvider),
            async () => this.objectQLProvider!(await this.resolveRequestEnvironmentId(environmentId, req)),
        ) as Promise<CompanyEngine | undefined>;

    // Literals beside the greedy `{data}/:object/:id` matchers: this registrar
    // runs before the CRUD routes, and the router is first-match-wins.
    this.routeManager.register({
        method: 'POST',
        path,
        handler: async (req: any, res: any) => {
            const object = String(req.params?.object ?? '');
            try {
                const environmentId = isScoped ? req.params?.environmentId : undefined;
                const context = await this.resolveExecCtx(environmentId, req);
                if (this.enforceAuth(req, res, context)) return;
                if (await gate(req, res, environmentId, 'update', context)) return;
                const { ids, companyId, options } = readMove(req.body);
                const engine = await resolveEngine(environmentId, req);
                if (!engine) return sendError(res, 501, 'NOT_IMPLEMENTED', 'No data engine is configured on this deployment');
                return sendOk(res, await moveRecordsToCompany(engine, object, ids, companyId, context, {
                    ...options, describeFailure: rowFailureAnswer,
                }));
            } catch (err) {
                return sendRefusal(res, err, object);
            }
        },
        metadata: { summary: 'Move a list of records to another company, as the caller, with a per-row report', tags: ['data', 'company'] },
    });

    this.routeManager.register({
        method: 'POST',
        path: `${path}/preview`,
        handler: async (req: any, res: any) => {
            const object = String(req.params?.object ?? '');
            try {
                const environmentId = isScoped ? req.params?.environmentId : undefined;
                const context = await this.resolveExecCtx(environmentId, req);
                if (this.enforceAuth(req, res, context)) return;
                if (await gate(req, res, environmentId, 'update', context)) return;
                const { ids, companyId } = readPreview(req.body);
                const engine = await resolveEngine(environmentId, req);
                if (!engine) return sendError(res, 501, 'NOT_IMPLEMENTED', 'No data engine is configured on this deployment');
                return sendOk(res, await previewMoveToCompany(engine, object, ids, context, companyId === undefined ? {} : {
                    companyId, mayMove: await transferGrantOf(await this.resolveSecurityService(environmentId, req), context),
                }));
            } catch (err) {
                return sendRefusal(res, err, object);
            }
        },
        metadata: { summary: 'What moving a list of records to another company would change, and the companies on offer', tags: ['data', 'company'] },
    });

    this.routeManager.register({
        method: 'POST',
        path: `${path}/default`,
        handler: async (req: any, res: any) => {
            const object = String(req.params?.object ?? '');
            try {
                const environmentId = isScoped ? req.params?.environmentId : undefined;
                const context = await this.resolveExecCtx(environmentId, req);
                if (this.enforceAuth(req, res, context)) return;
                if (await gate(req, res, environmentId, 'create', context)) return;
                const record = readRecord(req.body);
                const engine = await resolveEngine(environmentId, req);
                if (!engine) return sendError(res, 501, 'NOT_IMPLEMENTED', 'No data engine is configured on this deployment');
                companyObjectDefinition(engine, object);
                const caller = await callerOfNewRecord(await this.resolveSecurityService(environmentId, req), object, context);
                if (!caller.mayCreate) return sendError(res, 403, 'PERMISSION_DENIED', `You may not create records of '${object}'`);
                const named = record[SystemFieldName.ORGANIZATION_ID];
                const organizationId = isText(named) ? named : undefined;
                const [companyId, companies] = await Promise.all([
                    caller.readsCompany ? engine.defaultOwningCompany(object, record, context) : null,
                    engine.owningCompanyTargets(object, { ...(organizationId !== undefined ? { organizationId } : {}), context }),
                ]);
                return sendOk(res, { companyId, companies, ...(await formHintsOf(engine, object, companyId, companies, organizationId, context)) });
            } catch (err) {
                return sendRefusal(res, err, object);
            }
        },
        metadata: { summary: 'The company a new record would be given, and the companies to choose from', tags: ['data', 'company'] },
    });

    // One object's own door, so a literal: what another kind or parent of a unit
    // does to the company of people and records. Every read is the caller's.
    this.routeManager.register({
        method: 'POST',
        path: `${basePath}${this.config.crud.dataPrefix}/${UNIT_OBJECT}/company-change/preview`,
        handler: async (req: any, res: any) => {
            try {
                const environmentId = isScoped ? req.params?.environmentId : undefined;
                const context = await this.resolveExecCtx(environmentId, req);
                if (this.enforceAuth(req, res, context)) return;
                req.params = { ...req.params, object: UNIT_OBJECT };
                if (await gate(req, res, environmentId, 'update', context)) return;
                const changes = readUnitChanges(req.body);
                const engine = await resolveEngine(environmentId, req);
                if (!engine) return sendError(res, 501, 'NOT_IMPLEMENTED', 'No data engine is configured on this deployment');
                return sendOk(res, await previewUnitCompanyChange(engine, changes, context));
            } catch (err) {
                return sendRefusal(res, err, UNIT_OBJECT);
            }
        },
        metadata: { summary: 'What another kind or parent of business units would do to the company of people and records', tags: ['data', 'company'] },
    });
}
