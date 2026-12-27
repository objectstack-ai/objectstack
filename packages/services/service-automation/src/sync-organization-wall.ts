// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0153 D8] "Every synced row carries an organization … The organization is
 * the job's: declared, or derived." Under a walled tenancy posture a pull
 * therefore writes rows of its job's organization only: a row whose mapped
 * data names another one is refused, as one row verdict
 * ({@link ORGANIZATION_MISMATCH}), counted and listed like every other refused
 * row, and the rest of the batch is written.
 *
 * The rule is asked where the import runner writes, not of the source row: by
 * then the runner has resolved an organization the source names by its name to
 * its id. A row that names the job's own organization, or none, is written. So
 * is every row under `single`, which has no such rule, and of a target that is
 * not scoped by organization.
 *
 * Under a walled posture a pull therefore names its organization: one that
 * names none is refused whole (`job_organization_missing`), whoever calls it.
 */

import { DEFAULT_TENANT_FIELD, resolveTenantFieldName } from '@objectstack/core';
import { resolveInjectedSystemColumns } from '@objectstack/spec/data';
import { postureEnforcesWall } from '@objectstack/spec/security';
import { resolveTenancyPosture } from '@objectstack/types';
import type { ConnectorPullProtocol } from './connector-pull.js';
import { ConnectorPullError } from './pull-refusal.js';

type Rec = Record<string, unknown>;

/** The row verdict of a row that names an organization other than its job's. */
export const ORGANIZATION_MISMATCH = 'ORGANIZATION_MISMATCH';

/**
 * `protocol` with every row write judged by the job's organization. Answers
 * `protocol` itself where there is nothing to judge, and refuses the pull of
 * `mapping` where a walled posture has no organization to judge by.
 *
 * A bulk create that holds such a row is refused before it writes anything, and
 * the runner then writes that batch row by row, where each row gets its own
 * verdict.
 */
export function writesInOrganization(protocol: ConnectorPullProtocol, target: unknown, context: unknown, mapping: string): ConnectorPullProtocol {
    if (!postureEnforcesWall(resolveTenancyPosture())) return protocol;
    const organization = (context as { tenantId?: unknown } | null | undefined)?.tenantId;
    if (typeof organization !== 'string' || organization === '') {
        throw new ConnectorPullError(
            { code: 'VALIDATION_ERROR', status: 400, reason: 'job_organization_missing', mapping },
            `Mapping "${mapping}" cannot be pulled: this deployment runs a walled tenancy posture, where a pull writes rows of its job's `
            + "organization only (ADR-0153 D8), and this pull names none. Declare organization: '<sys_organization.id>' on the job, one job "
            + 'per organization; code that calls the pull itself passes that id as the tenantId of the context.',
        );
    }
    // The injected-columns plan answers for a document that is served as authored, without the column.
    const field = resolveTenantFieldName(target) ?? (resolveInjectedSystemColumns(target).tenant ? DEFAULT_TENANT_FIELD : null);
    if (field === null) return protocol;
    const refusal = (data: unknown): Error | undefined => {
        const named = (data as Rec | null | undefined)?.[field];
        if (named === undefined || named === null || named === '' || String(named) === organization) return undefined;
        return Object.assign(
            new Error(`'${field}' names an organization other than the one the job runs in, and a pull writes rows of its job's organization `
                + 'only (ADR-0153 D8). Declare one job per organization, each reading its own rows, or remove the fieldMapping '
                + `entry that writes '${field}'.`),
            { code: ORGANIZATION_MISMATCH, status: 403, field },
        );
    };
    const judged = <A, R>(rowsOf: (args: A) => readonly unknown[], write: (args: A) => Promise<R>) => async (args: A): Promise<R> => {
        for (const row of rowsOf(args)) {
            const refused = refusal(row);
            if (refused) throw refused;
        }
        return write(args);
    };
    const { insertManyData, createManyData } = protocol;
    const over: Partial<ConnectorPullProtocol> = {
        createData: judged((args) => [args.data], (args) => protocol.createData(args)),
        updateData: judged((args) => [args.data], (args) => protocol.updateData(args)),
        ...(createManyData ? { createManyData: judged((args) => args.records, (args) => createManyData.call(protocol, args)) } : {}),
        ...(insertManyData ? { insertManyData: judged((args) => args.records, (args) => insertManyData.call(protocol, args)) } : {}),
    };
    // The protocol is a class instance: every other member is called on it.
    return new Proxy(protocol, {
        get(on, key) {
            if (Object.prototype.hasOwnProperty.call(over, key)) return over[key as keyof ConnectorPullProtocol];
            const value = Reflect.get(on, key, on) as unknown;
            return typeof value === 'function' ? value.bind(on) : value;
        },
    });
}
