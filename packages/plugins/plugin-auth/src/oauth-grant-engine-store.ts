// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39905] The OAuth grant rows, read and deleted through the data engine in
 * the provider's own dialect, whether or not the OAuth provider is mounted.
 *
 * ## Why the withdraw doors need it
 *
 * Withdrawing an authorized AI assistant (`authorized-clients-withdraw.ts`)
 * revokes a grant through {@link revokeMcpGrant}, which speaks better-auth's
 * adapter dialect: model `oauthConsent`, field `userId`. better-auth's own
 * adapter (`$context.adapter`) knows those models only while
 * `@better-auth/oauth-provider` is in the plugin list, and the provider
 * follows the MCP switch (`resolveOidcProviderEnabled`). So a deployment that
 * turned MCP off answered every withdraw `500` while the list beside it
 * (`authorized-clients-read.ts`, an engine read) still showed the grants: a
 * person could see an assistant they had authorized and could not take the
 * grant back. Withdrawing is the person taking access back; it must never
 * depend on the switch that lets an assistant connect.
 *
 * ## What it is
 *
 * The four members of {@link OAuthGrantStore} over the data engine, for the
 * provider's models only. Each model's object and column names come from
 * {@link buildOauthProviderPluginSchema}, the one schema the provider itself
 * is configured with, so the mapping is the provider's, never a second copy:
 * a model the provider declares no `modelName` for is refused, a field it
 * declares no column for is the field's own name (single-word columns, as
 * the schema's tables note). The objects (`sys_oauth_consent`,
 * `sys_oauth_refresh_token`, …) are registered by plugin-auth's manifest
 * whether or not the provider is mounted, which is also why the read doors
 * never depended on it.
 *
 * Rows are answered in the provider's field names (`userId`, `referenceId`),
 * as the adapter answers them. Reads run under the system context and writes
 * under the attributed one (`withSystemContext`): the same authorization the
 * adapter's writes carry, credited to the person, or to the impersonating
 * administrator beside them, exactly as before.
 *
 * Only the two operators the revoke spells are taken, equality (the adapter
 * default) and `in`; any other is refused loudly rather than read as equality.
 */

import type { IDataEngine } from '@objectstack/spec/contracts';
import { buildOauthProviderPluginSchema } from './auth-schema-config.js';
import type { OAuthGrantStore } from './mcp-token-revocation.js';
import { withSystemContext } from './objectql-adapter.js';

/** One `where` clause, in better-auth's adapter dialect. */
interface AdapterWhere {
  field: string;
  value: unknown;
  operator?: string;
}

/**
 * The slice of the data engine the grant rows are read and deleted through.
 * An optional member that is missing fails the call that needs it.
 */
export interface OAuthGrantEngine {
  find(object: string, query?: unknown, options?: unknown): Promise<unknown>;
  findOne?(object: string, query?: unknown, options?: unknown): Promise<unknown>;
  delete?(object: string, options?: unknown): Promise<unknown>;
}

interface ModelMapping {
  object: string;
  /** Provider field → column. */
  toColumn: Readonly<Record<string, string>>;
  /** Column → provider field. */
  toField: Readonly<Record<string, string>>;
}

/** The provider's models, as its own schema option declares them. */
const PROVIDER_MODELS: ReadonlyMap<string, ModelMapping> = new Map(
  Object.entries(buildOauthProviderPluginSchema() as Record<string, { modelName?: string; fields?: Record<string, string> }>)
    .filter(([, schema]) => typeof schema.modelName === 'string' && schema.modelName.length > 0)
    .map(([model, schema]) => {
      const toColumn = { ...(schema.fields ?? {}) };
      const toField = Object.fromEntries(Object.entries(toColumn).map(([field, column]) => [column, field]));
      return [model, { object: schema.modelName as string, toColumn, toField }];
    }),
);

function mappingOf(model: string): ModelMapping {
  const mapping = PROVIDER_MODELS.get(model);
  if (!mapping) {
    throw new Error(
      `The OAuth grant store reads only the OAuth provider's own models (${[...PROVIDER_MODELS.keys()].join(', ')}); `
        + `"${model}" is not one of them.`,
    );
  }
  return mapping;
}

/** The engine filter for `where`, in column names. */
function filterOf(model: string, mapping: ModelMapping, where: readonly AdapterWhere[]): Record<string, unknown> {
  const filter: Record<string, unknown> = {};
  for (const clause of where) {
    const column = mapping.toColumn[clause.field] ?? clause.field;
    const operator = clause.operator ?? 'eq';
    if (operator === 'eq') {
      filter[column] = clause.value;
    } else if (operator === 'in') {
      if (!Array.isArray(clause.value)) {
        throw new Error(`The "in" clause on ${model}.${clause.field} takes an array of values.`);
      }
      filter[column] = { $in: clause.value };
    } else {
      throw new Error(
        `The OAuth grant store takes the operators "eq" and "in" only; ${model}.${clause.field} asked for "${operator}".`,
      );
    }
  }
  return filter;
}

/** A row in the provider's field names. */
function rowOf(mapping: ModelMapping, row: unknown): Record<string, unknown> | null {
  if (!row || typeof row !== 'object') return null;
  return Object.fromEntries(
    Object.entries(row as Record<string, unknown>).map(([column, value]) => [mapping.toField[column] ?? column, value]),
  );
}

const rowsOf = (result: unknown): unknown[] => {
  if (Array.isArray(result)) return result;
  const value = (result as { value?: unknown } | null)?.value;
  return Array.isArray(value) ? value : [];
};

/**
 * The OAuth provider's grant rows over `engine`, in the provider's dialect.
 * See the module header.
 */
export function oauthGrantEngineStore(engine: OAuthGrantEngine): OAuthGrantStore {
  // The wrapper only forwards: of the full engine it names, the three members above are all that is called here.
  const data = withSystemContext(engine as IDataEngine);
  const find = async (model: string, where: readonly AdapterWhere[]) => {
    const mapping = mappingOf(model);
    const rows = rowsOf(await data.find(mapping.object, { where: filterOf(model, mapping, where) }));
    return { mapping, rows };
  };
  return {
    async findOne({ model, where }) {
      const mapping = mappingOf(model);
      return rowOf(mapping, await data.findOne(mapping.object, { where: filterOf(model, mapping, where) }));
    },
    async findMany({ model, where }) {
      const { mapping, rows } = await find(model, where);
      return rows.map((row) => rowOf(mapping, row)).filter((row): row is Record<string, unknown> => row !== null);
    },
    async delete({ model, where }) {
      const { mapping, rows } = await find(model, where);
      const first = rowOf(mapping, rows[0]);
      if (first?.id === undefined || first.id === null) return undefined;
      await data.delete(mapping.object, { where: { id: first.id } });
      return undefined;
    },
    async deleteMany({ model, where }) {
      const { mapping, rows } = await find(model, where);
      let deleted = 0;
      for (const row of rows) {
        const id = rowOf(mapping, row)?.id;
        if (id === undefined || id === null) continue;
        await data.delete(mapping.object, { where: { id } });
        deleted += 1;
      }
      return deleted;
    },
  };
}
