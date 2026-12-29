// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#46586 · ruling 8183297368, option A] While an approval step waits on a
// person, that person reads the ONE record the request is about, whatever other
// permission sets they hold: a row rule of another set does not take it away.

import { describe, it, expect, afterEach, vi } from 'vitest';
import type { FilterCondition } from '@objectstack/spec/data';
import { SysRecordShare } from '@objectstack/plugin-sharing';
import { defaultPermissionSets } from './objects/index.js';
import { DEFAULT_ORGANIZATION_ID } from './default-organization.testkit.js';
import { bootApprovals, closeEngines, grantsOf, outcome, textField, type Harness } from './__tests__/pending-approver.testkit.js';

const SYS = { isSystem: true } as const;
const MODELS = ['public_read', 'private'] as const;
const objectOf = (model: string) => `qa_rr_${model}`;
const OBJECTS = MODELS.map(objectOf);

const on = <T,>(value: T) => Object.fromEntries(OBJECTS.map((o) => [o, value]));
/** Names neither object: the step alone opens the record. */
const NO_GRANT = { name: 'qa_rr_no_grant', label: 'No grant', objects: { sys_user: { allowRead: true } } };
/** Read on the objects, no row rule. */
const READER = { name: 'qa_rr_reader', label: 'Reader', objects: on({ allowRead: true }) };
const rule = (using: string) => OBJECTS.map((object) => ({ name: `rows_${object}`, object, operation: 'select', using }));
/** A second set that grants nothing and only carries a row rule leaving the record out. */
const RULE_ONLY = { name: 'qa_rr_rule_only', label: 'Rule only', objects: {}, rowLevelSecurity: rule("region == 'east'") };
/** A second set with a grant of its own and the same row rule. */
const RULED_READER = { name: 'qa_rr_ruled_reader', label: 'Ruled reader', objects: on({ allowRead: true }), rowLevelSecurity: rule("region == 'east'") };

const holding = (sets: string[], userId = 'u_approver') =>
  ({ userId, positions: [], permissions: sets, tenantId: DEFAULT_ORGANIZATION_ID });

const boot = async (): Promise<Harness> => {
  const h = await bootApprovals({
    permissions: [...defaultPermissionSets, NO_GRANT, READER, RULE_ONLY, RULED_READER],
    objects: [SysRecordShare, ...MODELS.map((model) => ({
      name: objectOf(model), label: model, sharingModel: model, fields: { name: textField('name'), region: textField('region') },
    }))],
    fallbackPermissionSet: NO_GRANT.name,
    seed: async (engine) => {
      for (const object of OBJECTS) {
        for (const [id, region, owner_id] of [['review', 'west', 'u_submitter'], ['other', 'west', 'u_submitter'], ['mine', 'east', 'u_approver']]) {
          await engine.insert(object, { id, name: id, region, owner_id, organization_id: DEFAULT_ORGANIZATION_ID }, { context: SYS });
        }
      }
    },
  });
  for (const object of OBJECTS) h.vouched[object] = grantsOf([['review', ['req_1']]]);
  return h;
};

/** What each read door answers `context` on `object`. */
async function doors(h: Harness, object: string, context: any) {
  const ids = (rows: any) => (Array.isArray(rows) ? rows : []).map((r: any) => String(r.id)).sort();
  const filter = await h.plugin.getReadFilter(object, context);
  const explained: any = await h.plugin.explainAccessForCaller({ object, operation: 'read', recordId: 'review' }, context);
  return {
    byId: await outcome(async () => (await h.engine.findOne(object, { where: { id: 'review' }, context }))?.id ?? null),
    list: await outcome(async () => ids(await h.engine.find(object, { context }))),
    count: await outcome(async () => h.engine.count(object, { context })),
    underFilter: ids(await h.engine.find(object, { where: (filter ?? {}) as FilterCondition, context: SYS })),
    explained: explained.record?.visible ?? false,
  };
}
const reads = (...ids: string[]) => ({
  byId: { status: 200, value: ids.includes('review') ? 'review' : null },
  list: { status: 200, value: ids },
  count: { status: 200, value: ids.length },
  underFilter: ids,
  explained: ids.includes('review'),
});

afterEach(async () => {
  vi.restoreAllMocks();
  await closeEngines();
});

describe('[#46586] a row rule of another set does not take the record under review away from its approver', () => {
  for (const model of MODELS) {
    const object = objectOf(model);
    /** What the caller reads with no step waiting on them. */
    const own: Record<string, string[]> = {
      [`${NO_GRANT.name}`]: [],
      [`${READER.name}`]: model === 'private' ? ['mine'] : ['mine', 'other', 'review'],
      [`${NO_GRANT.name}+${RULE_ONLY.name}`]: [],
      [`${READER.name}+${RULE_ONLY.name}`]: ['mine'],
      [`${READER.name}+${RULED_READER.name}`]: ['mine'],
      [RULED_READER.name]: ['mine'],
    };
    for (const [sets, rows] of Object.entries(own)) {
      it(`${model}: holding ${sets}, they read ${[...new Set([...rows, 'review'])].sort().join(', ')}`, async () => {
        const h = await boot();
        expect(await doors(h, object, holding(sets.split('+')))).toEqual(reads(...[...new Set([...rows, 'review'])].sort()));
      });
    }
  }
});
