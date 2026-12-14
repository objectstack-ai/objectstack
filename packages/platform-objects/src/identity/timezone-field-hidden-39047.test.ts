// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// objectstack#39047 item 9 (ruling 7618467217): the business unit's and the
// organization's Timezone change no date calculation today, so neither is
// offered on create, edit or the record page. The column stays declared, so a
// stored value survives and a later reader can take it up.
import { describe, expect, it } from 'vitest';
import { SysBusinessUnit } from './sys-business-unit.object.js';
import { SysOrganization } from './sys-organization.object.js';

type FieldLike = { type?: string; hidden?: boolean; valueDomain?: string };
const fieldOf = (object: unknown, name: string) =>
  (object as { fields?: Record<string, FieldLike> }).fields?.[name];

describe.each([
  ['sys_business_unit', SysBusinessUnit],
  ['sys_organization', SysOrganization],
])('%s.timezone is kept but hidden', (_name, object) => {
  it('is still a declared IANA time zone column', () => {
    expect(fieldOf(object, 'timezone')).toMatchObject({ type: 'text', valueDomain: 'iana_time_zone' });
  });

  it('is hidden from the default UI', () => {
    expect(fieldOf(object, 'timezone')?.hidden).toBe(true);
  });
});
