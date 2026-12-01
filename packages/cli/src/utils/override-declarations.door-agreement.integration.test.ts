// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0159 D4, D7-b; #37112] `os validate`'s override walk and the publish
 * door agree on a `form` override, through the one judge
 * (`judgeOverrideWrite`), in the two cases the old shape decides:
 *
 *  - the base ships the form as an OLD SHAPE (a `formViews` entry of a view
 *    container, read through the projection): both admit the pair's declared
 *    override;
 *  - the base ships no form of that name in either type (a list only): both
 *    refuse it at `declared_package_ships_no_such_item`, in the same words,
 *    and validate's row adds D7-b's remedy under the lint rule that explains
 *    it (`form-override-base-ships-no-form`), which `os validate` prints in
 *    place of the gate's generic exit.
 *
 * The door half is the real one: `ObjectStackProtocolImplementation#
 * overrideWriteVerdict` over an engine the base is registered on and the
 * pair installed beside, as a publish asks it. The validate half is
 * `findOverrideDeclarationRefusals` over an artifact carrying both packages.
 *
 * Ablation: drop the walk's projection leg (`shippedForms` out of
 * `shipped`) → the first case goes red, validate refusing what the door admits.
 * Drop the remedy branch in `findOverrideDeclarationRefusals` → the second
 * case goes red on `lintRule` and `remedy`.
 */

import { afterAll, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import {
  SysMetadataAuditObject,
  SysMetadataCommitObject,
  SysMetadataHistoryObject,
  SysMetadataObject,
} from '@objectstack/metadata-core';

import { FORM_OVERRIDE_BASE_SHIPS_NO_FORM, formOverrideBaseRemedy } from '@objectstack/lint';

import { findOverrideDeclarationRefusals } from './override-declarations.js';

const BASE = 'com.example.oda37112';
const PAIR = `${BASE}.custom`;
const OBJECT = 'oda_inquiry';
const NAME = `${OBJECT}.contact`;
const INQUIRY = { name: OBJECT, label: 'Inquiry', fields: { name: { type: 'text', label: 'Name' } } };
const SECTIONS = [{ fields: ['name'] }];

/** The base's views: the form shipped as an old shape, or a list only. */
const OLD_SHAPE = [{
  object: OBJECT,
  list: { type: 'grid', columns: ['name'] },
  formViews: { contact: { type: 'simple', sections: SECTIONS, sharing: { enabled: true, publicLink: '/forms/oda-contact' } } },
}];
const LIST_ONLY = [{ object: OBJECT, list: { type: 'grid', columns: ['name'] } }];

/** The pair's declared override of the form, switching it off. */
const OVERRIDE = {
  name: NAME,
  object: OBJECT,
  type: 'simple',
  sections: SECTIONS,
  sharing: { enabled: false, publicLink: '/forms/oda-contact' },
  overrides: { package: BASE, basedOn: '1.0.0' },
};

const baseManifest = { id: BASE, name: 'oda37112', version: '1.0.0', type: 'app', namespace: 'oda' };
const pairManifest = { id: PAIR, name: 'oda37112-custom', version: '0.1.0', type: 'app', namespace: 'oda_custom', dependencies: { [BASE]: '^1' } };

const engines: ObjectQL[] = [];
afterAll(async () => {
  for (const engine of engines) await engine.destroy().catch(() => {});
});

/** The publish door's verdict on the pair's override, the base shipping `views`. */
async function doorVerdict(views: unknown[]) {
  const engine = new ObjectQL();
  engines.push(engine);
  engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as any), true);
  await engine.init();
  for (const o of [SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject]) {
    engine.registry.registerObject(o as any, 'test-package');
  }
  engine.registerApp({ ...baseManifest, objects: [INQUIRY], views } as any);
  await engine.syncSchemas();
  const protocol: any = new ObjectStackProtocolImplementation(engine as any, () => new Map());
  await protocol.installPackage({ manifest: pairManifest });
  return protocol.overrideWriteVerdict({ type: 'form', name: NAME, packageId: PAIR, item: OVERRIDE });
}

/** `os validate`'s rows over an artifact carrying the base and the pair. */
const validateRows = (views: unknown[]) => findOverrideDeclarationRefusals({
  manifest: { id: 'com.example.oda-bundle', name: 'oda-bundle', version: '1.0.0', type: 'app' },
  packages: [
    { manifest: { ...baseManifest, objects: [INQUIRY], views } },
    { manifest: { ...pairManifest, forms: [OVERRIDE] } },
  ],
});

describe('#37112 validate and the publish door agree on a form override over an old-shape base', () => {
  it('the base ships the form as an old shape: both admit the declared override', async () => {
    const door = await doorVerdict(OLD_SHAPE);
    expect(door.verdict).not.toBe('refuse');
    expect(validateRows(OLD_SHAPE)).toEqual([]);
  });

  it('the base ships no form of that name in either type: both refuse it, in the same words', async () => {
    const door = await doorVerdict(LIST_ONLY);
    expect(door.verdict).toBe('refuse');
    expect(door.rule).toBe('declared_package_ships_no_such_item');
    const rows = validateRows(LIST_ONLY);
    expect(rows.map((r) => [r.path, r.rule, r.packageId])).toEqual([
      ['packages[1].manifest.forms[0]', 'declared_package_ships_no_such_item', PAIR],
    ]);
    expect(rows[0]!.message).toBe(door.message);
    expect(rows[0]!.lintRule).toBe(FORM_OVERRIDE_BASE_SHIPS_NO_FORM);
    expect(rows[0]!.remedy).toBe(formOverrideBaseRemedy(NAME, BASE));
    expect(rows[0]!.remedy).toMatch(/^Remove the item: .* Or correct the name/);
  });
});
