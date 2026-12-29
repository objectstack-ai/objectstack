// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { noActiveOrganizationRefusal } from './no-active-organization-refusal.js';
import { resolveThrownHttpError } from './thrown-http-error.js';
import { mapDataError } from './data-error-classification.js';

/** The declared fields of `@objectstack/objectql`'s `SystemWriteOrganizationRequiredError`. */
const engineError = (reason: string) =>
  Object.assign(new Error("Insert on 'sys_file' was REFUSED"), {
    name: 'SystemWriteOrganizationRequiredError',
    code: 'ERR_SYSTEM_WRITE_ORGANIZATION_REQUIRED',
    status: 500,
    object: 'sys_file',
    posture: 'isolated',
    reason,
  });

const WORDS =
  "[Security] Access denied: 'sys_file' is scoped to an organization, and this session has no active organization — " +
  'so this insert has no organization to place the record in. Join or select an active organization and retry.';

describe('[#46591] noActiveOrganizationRefusal', () => {
  it('translates the walled refusal, direct or wrapped, for both classifications', () => {
    const wrapped = Object.assign(new Error('store failed'), { cause: engineError('walled-posture') });
    for (const err of [engineError('walled-posture'), wrapped]) {
      const refusal = noActiveOrganizationRefusal(err);
      expect(resolveThrownHttpError(refusal, 500)).toMatchObject({ status: 403, code: 'PERMISSION_DENIED', message: WORDS });
      expect(mapDataError(refusal, 'sys_file')).toMatchObject({ status: 403, body: { code: 'PERMISSION_DENIED', error: WORDS } });
    }
  });

  it('leaves everything else alone', () => {
    for (const err of [
      engineError('no-organization'),
      engineError('ambiguous-organization'),
      new Error('ECONNREFUSED'),
      Object.assign(new Error('store failed'), { cause: new Error('ECONNREFUSED') }),
      undefined,
      null,
      'ERR_SYSTEM_WRITE_ORGANIZATION_REQUIRED',
    ]) {
      expect(noActiveOrganizationRefusal(err)).toBeUndefined();
    }
  });
});
