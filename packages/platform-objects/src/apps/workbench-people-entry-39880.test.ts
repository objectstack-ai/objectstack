// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The workbench's People entry is not offered to an external user, a customer
 * or a supplier: every one of them holds `org_external`. Everyone else sees it.
 */

import { describe, expect, it } from 'vitest';
import { ExpressionEngine } from '@objectstack/formula';
import { BUILTIN_IDENTITY_ORG_EXTERNAL } from '@objectstack/spec/identity';
import { WORKBENCH_APP } from './workbench.app';

const entry = WORKBENCH_APP.navigation?.find((item) => item.id === 'nav_workbench_people');
const visible = entry && 'visible' in entry ? entry.visible : undefined;

const offeredTo = (positions: string[]) =>
  ExpressionEngine.evaluate({ dialect: 'cel', source: String(visible) }, { user: { id: 'u1', positions } });

describe('the workbench People entry', () => {
  it('opens the people directory', () => {
    expect(entry).toMatchObject({ type: 'component', componentRef: 'workbench:people' });
  });

  it('is offered to a colleague, and not to an external user', () => {
    expect(offeredTo(['org_member', 'everyone'])).toEqual({ ok: true, value: true });
    expect(offeredTo([])).toEqual({ ok: true, value: true });
    expect(offeredTo([BUILTIN_IDENTITY_ORG_EXTERNAL])).toEqual({ ok: true, value: false });
  });
});
