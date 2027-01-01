// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The name of an index is stored in every database this platform has synced, so
 * it never changes: another name for the same key is a second index, and the
 * first one an orphan. Each name below is one that databases already hold.
 */

import { describe, expect, it } from 'vitest';
import { buildIndexName, companyKeyColumns } from './unique-index-name.js';

describe('the name of an index', () => {
  it.each<[string, string[], boolean, string]>([
    ['sys_user_position', ['user_id', 'position', 'organization_id'], true, 'uniq_sys_user_position_user_id_position_organization_id'],
    ['sys_notification', ['created_at', 'id'], false, 'idx_sys_notification_created_at_id'],
    // 60 characters, the longest that is kept whole.
    ['sys_setting', ['organization_id', 'namespace', 'key', 'scope', 'user_id'], true, 'uniq_sys_setting_organization_id_namespace_key_scope_user_id'],
    // Longer ones are cut and end in a digest of the whole name.
    ['sys_user_permission_set', ['user_id', 'permission_set', 'organization_id'], true, 'uniq_sys_user_permission_set_ac248331'],
    ['rest_bill_47219', ['organization_id', 'owning_company_id', 'series', 'code'], true, 'uniq_rest_bill_47219_876a206a'],
    ['a_table_whose_own_name_is_longer_than_the_part_that_is_kept', ['organization_id', 'code'], true, 'uniq_a_table_whose_own_name_is_longer_than_the_part_ddd25dd5'],
    ['a_table_whose_own_name_is_longer_than_the_part_that_is_kept', ['organization_id', 'code'], false, 'idx_a_table_whose_own_name_is_longer_than_the_part__4860988b'],
  ])('%s %j, unique %s', (table, columns, unique, name) => {
    expect(buildIndexName(table, columns, unique)).toBe(name);
    expect(name.length).toBeLessThanOrEqual(60);
  });
});

describe("the columns of a unique: 'company'", () => {
  const ORG = 'organization_id';
  const CO = 'owning_company_id';
  it.each<[string, string[], string | null, string[]]>([
    ['the organization and the company come first', ['no'], ORG, [ORG, CO, 'no']],
    ['an object without an organization', ['no'], null, [CO, 'no']],
    ['a listed company stays where it is', ['no', CO], ORG, [ORG, 'no', CO]],
    ['a listed organization stays where it is, and the company follows it', ['no', ORG], ORG, ['no', ORG, CO]],
  ])('%s', (_, listed, tenantField, columns) => {
    expect(companyKeyColumns(listed, tenantField)).toEqual(columns);
  });
});
