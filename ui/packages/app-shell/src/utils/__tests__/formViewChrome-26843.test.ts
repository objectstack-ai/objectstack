/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The chrome a console record create or edit draws. A record create or edit
 * reads no form view (objectstack-ai/objectstack#36425): `resolveRecordFormChrome`
 * gives the host's own chrome. A named form is a `form` item since
 * `@objectstack/spec` 19 (ADR-0159), never a view, so no form view's
 * `buttons`, `layout` or `defaults` reaches these hosts.
 */

import { describe, it, expect } from 'vitest';
import { resolveRecordFormChrome } from '../recordFormNavigation';

describe('resolveRecordFormChrome — a record create or edit (objectstack-ai/objectstack#36425)', () => {
  it('the host\'s own buttons and labels, the vertical layout, and only the host\'s create values', () => {
    const createValues = { account: 'a1' };
    expect(resolveRecordFormChrome({ flow: 'create', submitText: 'Create', cancelText: 'Cancel', createValues })).toStrictEqual({
      showSubmit: true,
      submitText: 'Create',
      showCancel: true,
      cancelText: 'Cancel',
      layout: 'vertical',
      initialValues: createValues,
    });
  });

  it('CONTROL: a bare create or an edit opens with no values', () => {
    expect(resolveRecordFormChrome({ flow: 'create', submitText: 'Create', cancelText: 'Cancel' }).initialValues).toBeUndefined();
    expect(resolveRecordFormChrome({ flow: 'edit', submitText: 'Update', cancelText: 'Cancel' }).initialValues).toBeUndefined();
  });
});
