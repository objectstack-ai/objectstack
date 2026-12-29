// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The stack `external-unowned-rows*.dogfood.test.ts` boots: business objects
 * whose records have no person owner, one per sharing model and per way of
 * having none, a master-detail pair under such a master, an owned object of the
 * same shape as the control, and the permission sets an administrator could
 * hand a portal user.
 */

import { resolveUserSecurityContext } from '@objectstack/core';
import { defineStack } from '@objectstack/spec';
import { Field, ObjectSchema } from '@objectstack/spec/data';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import type { VerifyStack } from '@objectstack/verify';

export const MODELS = ['private', 'public_read', 'public_read_write'] as const;
export type Model = (typeof MODELS)[number];

/** Every way a business object ends up with no `owner_id` column. */
export const KINDS = {
  org: { ownership: 'org' },
  none: { ownership: 'none' },
  // Retired: no door saves it, and a stored object can still carry it, so it is
  // put into the stack as stored, past `defineStack`.
  unit: { ownership: 'business_unit' },
  synced: { managedBy: 'synced' },
} as const;
export type Kind = keyof typeof KINDS;

export const objectName = (model: Model, kind: Kind) => `eur_${model}_${kind}`;

/** The matrix's objects, each with the model and the kind it stands for. */
export const UNOWNED = MODELS.flatMap((model) =>
  (Object.keys(KINDS) as Kind[]).map((kind) => ({ model, kind, name: objectName(model, kind) })),
);

const rowFields = () => ({
  name: Field.text({ label: 'Name', required: true, searchable: true }),
  region: Field.text({ label: 'Region' }),
  amount: Field.number({ label: 'Amount' }),
});

export const OWNED = 'eur_owned';
/** The control for each sharing model: an object whose records have an owner. */
export const OWNED_BY_MODEL: Record<Model, string> = {
  private: 'eur_owned_private', public_read: 'eur_owned_public_read', public_read_write: OWNED,
};
export const MASTER = 'eur_catalog';
export const DETAIL = 'eur_catalog_line';
export const ORDER = 'eur_order';

/** Lists every row of the open public object, as the person the run acts for. */
export const LIST_FLOW = 'eur_list_items';

const unownedObjects = UNOWNED.filter(({ kind }) => kind !== 'unit').map(({ model, kind, name }) =>
  ObjectSchema.create({ name, label: name, sharingModel: model, ...KINDS[kind], fields: rowFields() } as never),
);
const storedUnitObjects = UNOWNED.filter(({ kind }) => kind === 'unit').map(({ model, kind, name }) => ({
  ...ObjectSchema.create({ name, label: name, sharingModel: model, ownership: 'none', fields: rowFields() } as never),
  ...KINDS[kind],
}));

const definedStack = defineStack({
  manifest: {
    id: 'com.dogfood.external-unowned-rows',
    namespace: 'eur',
    version: '0.0.0',
    type: 'app',
    name: 'External members and records without an owner',
    description: 'Business objects without a person owner, read by an external member with and without a row rule.',
  },
  objects: [
    ...unownedObjects,
    ...MODELS.map((model) =>
      ObjectSchema.create({ name: OWNED_BY_MODEL[model], label: `Owned ${model}`, sharingModel: model, fields: rowFields() })),
    ObjectSchema.create({ name: MASTER, label: 'Catalog', sharingModel: 'public_read_write', ownership: 'none', fields: rowFields() }),
    ObjectSchema.create({
      name: DETAIL,
      label: 'Catalog line',
      sharingModel: 'controlled_by_parent',
      fields: { name: Field.text({ label: 'Name' }), catalog: Field.masterDetail(MASTER, { label: 'Catalog', required: true }) },
    }),
    // The lookup reading: an order the external owns, naming an unowned row.
    ObjectSchema.create({
      name: ORDER,
      label: 'Order',
      sharingModel: 'private',
      fields: { name: Field.text({ label: 'Name' }), item: Field.lookup(objectName('public_read', 'none'), { label: 'Item' }) },
    }),
  ],
  flows: [
    {
      name: LIST_FLOW,
      label: 'List items',
      type: 'autolaunched',
      runAs: 'user',
      variables: [{ name: 'found', type: 'list', isOutput: true }],
      nodes: [
        { id: 'start', type: 'start', label: 'Start' },
        {
          id: 'get',
          type: 'get_record',
          label: 'Get items',
          config: { objectName: objectName('public_read_write', 'none'), limit: 50, outputVariable: 'found' },
        },
        { id: 'end', type: 'end', label: 'End' },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'get' },
        { id: 'e2', source: 'get', target: 'end' },
      ],
    },
  ],
} as never) as unknown as { objects: unknown[] };

export const externalUnownedStack = { ...definedStack, objects: [...definedStack.objects, ...storedUnitObjects] };

const ALL_OBJECTS = [...UNOWNED.map((o) => o.name), ...Object.values(OWNED_BY_MODEL), MASTER, DETAIL, ORDER];

const crud = (extra: Record<string, unknown> = {}) =>
  Object.fromEntries(
    ALL_OBJECTS.map((o) => [o, { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true, allowExport: true, ...extra }]),
  );

/** Every object, every verb, no row rule. */
export const plainSet = PermissionSetSchema.parse({ name: 'eur_plain', label: 'Plain', objects: crud() });

/** The same grant, and a row rule that admits the open region. */
export const ruleSet = PermissionSetSchema.parse({
  name: 'eur_rule',
  label: 'Row rule',
  objects: crud(),
  rowLevelSecurity: [...UNOWNED.map((o) => o.name), ...Object.values(OWNED_BY_MODEL), MASTER].map((object) => ({
    name: `${object}_open`, object, operation: 'select', using: "region == 'open'",
  })),
});

/** One read rule over every object, for every row: the catalogue recipe at its widest. */
export const everyRowSet = PermissionSetSchema.parse({
  name: 'eur_every_row',
  label: 'Every row',
  objects: crud(),
  rowLevelSecurity: [{ name: 'every_row', object: '*', operation: 'select', using: '1 == 1' }],
});

/** The recipe on ONE object, read only. */
export const recipeSet = PermissionSetSchema.parse({
  name: 'eur_recipe',
  label: 'Catalogue recipe',
  objects: { [objectName('public_read', 'org')]: { allowRead: true }, [objectName('public_read', 'none')]: { allowRead: true } },
  rowLevelSecurity: [{ name: 'catalogue_rows', object: objectName('public_read', 'org'), operation: 'select', using: '1 == 1' }],
});

/** View All and Modify All on every object, no row rule. */
export const allRecordsSet = PermissionSetSchema.parse({
  name: 'eur_all_records', label: 'All records', objects: crud({ viewAllRecords: true, modifyAllRecords: true }),
});

/** View All alone, on every object: reading only. */
export const viewAllSet = PermissionSetSchema.parse({ name: 'eur_view_all', label: 'View all', objects: crud({ viewAllRecords: true }) });

/** What a portal form needs: the records the person created. */
export const ownEntriesSet = PermissionSetSchema.parse({
  name: 'eur_own_entries',
  label: 'Own entries',
  objects: crud(),
  rowLevelSecurity: UNOWNED.map(({ name: object }) => ({
    name: `${object}_own_entries`, object, operation: 'select', using: 'created_by == current_user.id',
  })),
});

/** The `org` access depth on every object, no row rule. */
export const orgDepthSet = PermissionSetSchema.parse({
  name: 'eur_org_depth', label: 'Org depth', objects: crud({ readScope: 'org', writeScope: 'org' }),
});

export const fixtureSets = [plainSet, ruleSet, everyRowSet, recipeSet, allRecordsSet, viewAllSet, orgDepthSet, ownEntriesSet];

export const externalUnownedSecurity = (...extra: (typeof plainSet)[]) =>
  new SecurityPlugin({ defaultPermissionSets: [...securityDefaultPermissionSets, ...fixtureSets, ...extra] });

const SYS = { isSystem: true } as const;

/** One person of the fixture, as the HTTP doors and as the engine see them. */
export interface Person {
  readonly id: string;
  readonly token: string;
  readonly context: any;
}

/** Sign a person up, give them the organization role, and grant them the sets directly. */
export async function addPerson(
  stack: VerifyStack,
  who: string,
  role: 'external' | 'member',
  ...sets: (typeof plainSet)[]
): Promise<Person> {
  const ql = await stack.kernel.getServiceAsync<any>('objectql');
  const organization = String((await ql.find('sys_organization', { limit: 1, context: SYS }))[0].id);
  const email = `eur.${who.toLowerCase()}@verify.test`;
  const token = await stack.signUp(email, 'External!Pass123', who);
  const id = String((await ql.find('sys_user', { where: { email }, limit: 1, context: SYS }))[0].id);
  const [member] = await ql.find('sys_member', { where: { user_id: id }, limit: 1, context: SYS });
  if (member) await ql.update('sys_member', { id: member.id, role }, { context: SYS });
  else await ql.insert('sys_member', { user_id: id, organization_id: organization, role }, { context: SYS });
  for (const set of sets) {
    await ql.insert('sys_user_permission_set', { user_id: id, permission_set: set.name, organization_id: organization }, { context: SYS });
  }
  return { id, token, context: await resolveUserSecurityContext(ql, id, { tenantId: organization }) };
}
