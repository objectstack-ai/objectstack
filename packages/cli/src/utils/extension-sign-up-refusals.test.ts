// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42788] The walk `os validate` and `os build` hand the sign-up judge: which
 * package each extension is judged for, against the platform's real identity
 * objects and the insert path's real value rules. The rule itself is pinned in
 * `packages/metadata-protocol/src/protocol-extension-sign-up-refusal.test.ts`,
 * the two commands in `test/extension-sign-up-refusal-doors.test.ts`.
 */

import { describe, it, expect } from 'vitest';
import '@objectstack/platform-objects/identity';
import { findExtensionSignUpRefusals } from './extension-sign-up-refusals.js';

const NOTHING = { refusals: [], warnings: [] };
const REQUIRED = { type: 'text', label: 'Code', required: true };
const extending = (fields: Record<string, unknown>, extend = 'sys_user') => [{ extend, fields }];
const stack = (body: Record<string, unknown>) => ({ manifest: { id: 'com.acme.people', namespace: 'acme' }, ...body });

describe('findExtensionSignUpRefusals', () => {
  it('judges the stack\'s own extensions under its manifest id', async () => {
    const { refusals, warnings } = await findExtensionSignUpRefusals(stack({ objectExtensions: extending({ acme_code: REQUIRED }) }));
    expect(warnings).toEqual([]);
    expect(refusals).toMatchObject([{
      path: 'objectExtensions[0].fields.acme_code', code: 'VALIDATION_ERROR', rule: 'required',
      object: 'sys_user', field: 'acme_code', packageId: 'com.acme.people',
    }]);
  });

  it('judges each package of an artifact under its own id, with its own hooks', async () => {
    const pkg = (id: string, over: Record<string, unknown> = {}) => ({
      manifest: { id, version: '1.0.0', name: id, type: 'module', objectExtensions: extending({ acme_code: REQUIRED }), ...over },
    });
    const { refusals, warnings } = await findExtensionSignUpRefusals(stack({
      packages: [
        pkg('com.acme.a', { hooks: [{ name: 'fill', object: 'sys_user', events: ['beforeInsert'] }] }),
        pkg('com.acme.b'),
      ],
    }));
    expect(warnings.map((w) => [w.packageId, w.path])).toEqual([['com.acme.a', 'packages[0].manifest.objectExtensions[0].fields.acme_code']]);
    expect(refusals.map((r) => [r.packageId, r.path])).toEqual([['com.acme.b', 'packages[1].manifest.objectExtensions[0].fields.acme_code']]);
  });

  it('judges a default by the insert path\'s own value rules, in their sentence', async () => {
    const judged = (field: Record<string, unknown>) =>
      findExtensionSignUpRefusals(stack({ objectExtensions: extending({ acme_code: { label: 'Code', ...field } }) }));
    for (const field of [
      { type: 'number', min: 5, defaultValue: 1 },
      { type: 'text', maxLength: 2, defaultValue: 'abc' },
      { type: 'email', defaultValue: 'nobody' },
    ]) {
      const { refusals } = await judged(field);
      expect(refusals.map((r) => r.rule), JSON.stringify(field)).toEqual(['default-refused']);
      expect(refusals[0]!.message).toContain('Code');
    }
    expect(await judged({ type: 'number', min: 5, defaultValue: 5 })).toEqual(NOTHING);
  });

  it('refuses a platform field declared again, which no owner in the stack could answer for', async () => {
    const { refusals } = await findExtensionSignUpRefusals(stack({
      objectExtensions: extending({ name: { type: 'text', label: 'Name', required: true, maxLength: 3 } }),
    }));
    expect(refusals.map((r) => [r.rule, r.field])).toEqual([['redeclared-owner-field', 'name']]);
    expect(refusals[0]!.message).toContain("package 'com.objectstack.plugin-auth'");
  });

  it('leaves an object the sign-in library does not manage alone', async () => {
    expect(await findExtensionSignUpRefusals(stack({ objectExtensions: extending({ acme_code: REQUIRED }, 'sys_business_unit') }))).toEqual(NOTHING);
    expect(await findExtensionSignUpRefusals(stack({}))).toEqual(NOTHING);
  });
});
