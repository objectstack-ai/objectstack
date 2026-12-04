// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// Revoking a session or an API key is reachable from the record, not only
// from a right-click on its row.
//
// A list page draws no control on its rows (the grid's `drawRowControls` is
// off there), so an action placed at `record_row` alone is reached only by
// right-clicking the row or by ticking exactly that one row. The record page,
// the side preview and a phone's bottom bar draw the actions placed on the
// record page. `record` is the location that covers both: the record page AND
// each list row (`ACTION_LOCATIONS` in `@objectstack/spec/ui`).
//
// `rendersAt` mirrors the console's placement predicate (`actionRendersAt` in
// `@object-ui/types`): a location matches itself, and `record` matches the two
// record surfaces.

import { describe, expect, it } from 'vitest';
import { ActionSchema } from '@objectstack/spec/ui';
import { SysSession } from './sys-session.object.js';
import { SysApiKey } from './sys-api-key.object.js';

const RECORD_SURFACES = ['record_page', 'record_row'] as const;

function rendersAt(locations: readonly string[] | undefined, at: (typeof RECORD_SURFACES)[number]): boolean {
  if (!Array.isArray(locations)) return false;
  return locations.includes(at) || locations.includes('record');
}

function action(objectActions: unknown, name: string): { locations?: string[] } {
  const found = (objectActions as Array<{ name?: string; locations?: string[] }>).find((a) => a.name === name);
  if (!found) throw new Error(`action ${name} is not declared`);
  return found;
}

describe.each([
  ['sys_session', 'revoke_session', SysSession],
  ['sys_api_key', 'revoke_api_key', SysApiKey],
  ['sys_api_key', 'restore_api_key', SysApiKey],
] as const)('%s.%s', (_object, name, object) => {
  const declared = action(object.actions, name);

  it('is drawn on the record page and the side preview', () => {
    expect(rendersAt(declared.locations, 'record_page')).toBe(true);
  });

  it('stays on each list row (its context menu and a one-row selection)', () => {
    expect(rendersAt(declared.locations, 'record_row')).toBe(true);
  });

  it('parses as a spec action', () => {
    expect(ActionSchema.safeParse(declared).success).toBe(true);
  });
});
