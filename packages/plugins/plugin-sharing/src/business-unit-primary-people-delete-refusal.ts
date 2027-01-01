// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A person's delete of a business unit that is still somebody's primary unit is
 * refused with the reason (`409 DELETE_RESTRICTED`, naming `sys_user`).
 *
 * `sys_user.primary_business_unit_id` is the copy of a membership's Primary
 * Assignment (`primary-bu-projection.ts`). It takes the lookup default
 * `set_null`, so the delete tries to clear it on each person, as the person who
 * deletes; plugin-auth's identity write guard then refuses that write, in words
 * about a field of another object the caller never submitted. The delete was
 * refused either way. This hook answers first and says what stands in the way.
 *
 * Why not `deleteBehavior: 'restrict'` on the lookup: its sentence says to
 * delete or reassign the users through a field nobody may edit, and it would
 * also refuse a system delete, which clears the copy today.
 *
 * Only a person's delete is judged, the same test the identity guard makes: a
 * system write passes that guard, so it passes here too.
 *
 * The people are read as the system, so one the caller cannot read still
 * blocks. Their number is told only to a caller whose own read returns every
 * one of them, the rule the engine's own `DELETE_RESTRICTED` follows, and their
 * names only where that same read returns every name.
 */

import { renderOperationMessage, type ValidationMessageTranslator } from '@objectstack/spec/system';

export const BU_PRIMARY_PEOPLE_DELETE_REFUSAL_PACKAGE = 'plugin-sharing:bu-primary-people-delete-refusal';

const BUSINESS_UNIT_OBJECT = 'sys_business_unit';
const USER_OBJECT = 'sys_user';
const PRIMARY_UNIT_FIELD = 'primary_business_unit_id';
/** The most people one refusal names; the count says how many there are. */
const NAMED_AT_MOST = 5;
/** Early, so the refusal comes before any other `beforeDelete` work on the unit. */
const HOOK_PRIORITY = 20;

interface RefusalEngine {
  registerHook(
    event: string,
    handler: (ctx: any) => void | Promise<void>,
    options?: { object?: string; priority?: number; packageId?: string },
  ): void;
  unregisterHooksByPackage(packageId: string): number;
  find(object: string, query?: any): Promise<any[]>;
  getSchema?(object: string): unknown;
}

export interface PrimaryPeopleRefusalOptions {
  /** A deployment's `errors.<key>` override lookup, looked up at each refusal. */
  readonly translator?: () => ValidationMessageTranslator | undefined;
  readonly logger?: { warn?: (message: string, meta?: Record<string, unknown>) => void };
}

/** What the caller may be told: nothing but the fact, the number, or the number and the names. */
interface Disclosure {
  readonly count?: number;
  readonly names?: readonly string[];
}

/** What the caller's own read (the hook's caller-scoped `api`) lets the refusal say. */
async function disclosureOf(
  ctx: any,
  unitId: string,
  people: readonly string[],
  logger: PrimaryPeopleRefusalOptions['logger'],
): Promise<Disclosure> {
  try {
    const own: any[] = (await ctx.api.object(USER_OBJECT).find({
      where: { [PRIMARY_UNIT_FIELD]: unitId },
      fields: ['id', 'name'],
    })) ?? [];
    const nameById = new Map(own.map((row) => [String(row?.id), row?.name as unknown]));
    if (!people.every((id) => nameById.has(id))) return {};
    const names = people.map((id) => nameById.get(id));
    const readable = names.every((name): name is string => typeof name === 'string' && name.trim() !== '');
    return { count: people.length, ...(readable ? { names: [...names].sort((a, b) => a.localeCompare(b)) } : {}) };
  } catch (error) {
    // The refusal stands either way: a failed disclosure read only withholds.
    logger?.warn?.(
      '[sharing] could not determine whether the caller may be told whose primary business unit this is; '
        + 'withholding the number and the names from the refusal (the refusal itself stands)',
      { error: (error as Error)?.message ?? String(error) },
    );
    return {};
  }
}

function refusal(ctx: any, unitId: string, told: Disclosure, options: PrimaryPeopleRefusalOptions): Error {
  let translate: ValidationMessageTranslator | undefined;
  try {
    translate = options.translator?.();
  } catch {
    translate = undefined; // i18n is optional: the built-in catalog still speaks the caller's language
  }
  const locale = typeof ctx?.session?.locale === 'string' && ctx.session.locale !== '' ? ctx.session.locale : undefined;
  const say = { ...(locale ? { locale } : {}), ...(translate ? { translate } : {}) };
  const names = told.names && told.names.slice(0, NAMED_AT_MOST)
    .join(renderOperationMessage({ messageKey: 'field_label_list_separator' }, say))
    + (told.names.length > NAMED_AT_MOST ? '…' : '');
  const message = renderOperationMessage(
    names !== undefined
      ? { messageKey: 'unit_delete_primary_people_named', params: { count: told.count, names } }
      : told.count !== undefined
        ? { messageKey: 'unit_delete_primary_people', params: { count: told.count } }
        : { messageKey: 'unit_delete_primary_people_opaque' },
    say,
  );
  return Object.assign(new Error(message), {
    code: 'DELETE_RESTRICTED',
    status: 409,
    httpStatus: 409,
    object: BUSINESS_UNIT_OBJECT,
    dependentObject: USER_OBJECT,
    ...(told.count !== undefined ? { dependentCount: told.count } : {}),
    developerMessage:
      `Cannot delete ${BUSINESS_UNIT_OBJECT} (${unitId}): `
      + `${told.count !== undefined ? `${told.count} ` : ''}${USER_OBJECT} record(s) hold it as ${PRIMARY_UNIT_FIELD}, `
      + 'the copy of the sys_business_unit_member row with is_primary. Move or remove those memberships first, or set '
      + 'active to false on the unit.',
  });
}

/** Bind the refusal on the delete of a unit (idempotent: a rebind replaces it). */
export function bindBusinessUnitPrimaryPeopleDeleteRefusal(
  engine: RefusalEngine,
  options: PrimaryPeopleRefusalOptions = {},
): void {
  engine.unregisterHooksByPackage(BU_PRIMARY_PEOPLE_DELETE_REFUSAL_PACKAGE);
  engine.registerHook('beforeDelete', async (ctx: any) => {
    if (!ctx?.session?.userId || ctx.session.isSystem === true) return;
    const id = ctx?.input?.id;
    if (id === undefined || id === null || id === '') return;
    // A composition without people has nobody to name.
    if (typeof engine.getSchema === 'function' && !engine.getSchema(USER_OBJECT)) return;
    const unitId = String(id);
    const rows = await engine.find(USER_OBJECT, {
      where: { [PRIMARY_UNIT_FIELD]: unitId },
      fields: ['id'],
      context: { isSystem: true, ...(ctx.transaction != null ? { transaction: ctx.transaction } : {}) },
    });
    const people = (rows ?? []).map((row) => String(row?.id));
    if (people.length === 0) return;
    throw refusal(ctx, unitId, await disclosureOf(ctx, unitId, people, options.logger), options);
  }, { object: BUSINESS_UNIT_OBJECT, packageId: BU_PRIMARY_PEOPLE_DELETE_REFUSAL_PACKAGE, priority: HOOK_PRIORITY });
}
