// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The delete of a position or permission set that people still hold: the
 * delete goes alone first, a held refusal offers to remove the assignments the
 * caller can read, and what the caller may not remove keeps the definition.
 */

import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const env = vi.hoisted(() => ({ adapter: null as unknown, mayDelete: true, locale: 'en', auth: {} as Record<string, unknown> }));
vi.mock('@object-ui/auth', async (importOriginal) => {
  const real = await importOriginal<typeof import('@object-ui/auth')>();
  return { ...real, useAuth: () => ({ ...real.useAuth(), ...env.auth }) };
});
vi.mock('@object-ui/permissions', async (importOriginal) => {
  const real = await importOriginal<typeof import('@object-ui/permissions')>();
  return { ...real, usePermissions: () => ({ ...real.usePermissions(), can: (_object: string, action: string) => action !== 'delete' || env.mayDelete }) };
});
vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/react')>()),
  useAdapter: () => env.adapter,
}));
vi.mock('../../metadata-admin/i18n.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../metadata-admin/i18n.js')>()),
  detectLocale: () => env.locale,
  useMetadataLocale: () => env.locale,
}));

import { countOutside, HeldDeleteDialog, removeHeldRows, type HeldDeleteOutcome, type HeldRow, type HeldRowSource } from './HeldDeleteDialog.js';
import { isInvitedInto } from './members/membersReads.js';

const HELD = Object.assign(new Error('assignments still name it.'), { status: 409, code: 'RESOURCE_CONFLICT' });
const DENIED = Object.assign(new Error('Not yours to remove.'), { status: 403, code: 'PERMISSION_DENIED' });

let stored: string[];
let locked: Set<string>;
let deletes: string[];
/** The organization of a row: `here` unless the test puts it in another. */
let organizationOf: Record<string, string>;
const source: HeldRowSource = {
  find: async () => stored,
  delete: async (_object, id) => {
    deletes.push(id);
    if (locked.has(id)) throw DENIED;
    stored = stored.filter((row) => row !== id);
  },
};
const rowsOf = (ids: readonly string[]): HeldRow[] => ids.map((id) => ({ id, organizationId: organizationOf[id] ?? 'here' }));
const readRows = async () => ({ rows: rowsOf(stored), truncated: false });

beforeEach(() => {
  stored = ['a', 'b'];
  locked = new Set();
  deletes = [];
  env.adapter = source;
  env.mayDelete = true;
  env.locale = 'en';
  env.auth = {};
  organizationOf = {};
});
afterEach(cleanup);

function mount(runDelete: () => Promise<HeldDeleteOutcome>, heldOtherwise = async () => false) {
  const onDone = vi.fn(async () => {});
  render(
    <HeldDeleteDialog
      testId="held" title="Delete?" body="Body" confirm="Delete position" object="sys_user_position"
      readRows={readRows} heldOtherwise={heldOtherwise} runDelete={runDelete} onDone={onDone} onClose={() => {}}
    />,
  );
  return onDone;
}
const press = () => fireEvent.click(screen.getByTestId('position-confirm-ok'));
const whileHeld = async (): Promise<HeldDeleteOutcome> => (stored.length > 0 ? { kind: 'refused', error: HELD } : { kind: 'done' });

describe('HeldDeleteDialog', () => {
  it('deletes at once when nothing holds the item, removing nobody', async () => {
    const onDone = mount(async () => ({ kind: 'done' }));
    press();
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(deletes).toEqual([]);
  });

  it('a held refusal removes nobody by itself, then removes the assignments and deletes on the second confirm', async () => {
    const onDone = mount(whileHeld);
    press();
    expect(await screen.findByTestId('position-confirm-error')).toHaveTextContent('assignments still name it.');
    expect(screen.getByTestId('position-confirm-ok')).toHaveTextContent('Remove 2 and delete');
    expect(deletes).toEqual([]);
    press();
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(deletes).toEqual(['a', 'b']);
  });

  it('a refusal for another reason offers no removal', async () => {
    mount(async () => ({ kind: 'refused', error: DENIED }));
    press();
    expect(await screen.findByTestId('position-confirm-error')).toHaveTextContent('Not yours to remove.');
    expect(screen.getByTestId('position-confirm-ok')).toHaveTextContent('Delete position');
  });

  it('while something else holds the item too, the reason stands alone and nobody is removed', async () => {
    mount(whileHeld, async () => true);
    press();
    expect(await screen.findByTestId('position-confirm-error')).toHaveTextContent('assignments still name it.');
    expect(screen.getByTestId('position-confirm-ok')).toHaveTextContent('Delete position');
    press();
    await waitFor(() => expect(screen.getByTestId('position-confirm-ok')).toBeEnabled());
    expect(deletes).toEqual([]);
  });

  it('a caller who may delete no assignment is offered no removal', async () => {
    env.mayDelete = false;
    mount(whileHeld);
    press();
    expect(await screen.findByTestId('position-confirm-error')).toHaveTextContent('assignments still name it.');
    expect(screen.getByTestId('position-confirm-ok')).toHaveTextContent('Delete position');
    expect(deletes).toEqual([]);
  });

  it('a row the caller may not remove keeps the item, and says how many went', async () => {
    locked.add('b');
    const runDelete = vi.fn(whileHeld);
    mount(runDelete);
    press();
    await screen.findByTestId('position-confirm-error');
    press();
    await waitFor(() => expect(screen.getByTestId('position-confirm-error')).toHaveTextContent('Removed 1. 1 could not be removed, so nothing was deleted: Not yours to remove.'));
    expect(runDelete).toHaveBeenCalledTimes(1);
  });

  it('assignments the caller cannot see keep the item: the dialog says what was removed and why it stays', async () => {
    const onDone = mount(async () => ({ kind: 'refused', error: HELD }));
    press();
    await screen.findByTestId('position-confirm-error');
    press();
    await waitFor(() => expect(screen.getByTestId('position-confirm-error')).toHaveTextContent('Removed 2, but it was kept because it is still in use'));
    expect(screen.getByTestId('position-confirm-ok')).toHaveTextContent('Delete position');
    expect(onDone).not.toHaveBeenCalled();
  });
});

describe('[#43763] assignments in an organization the caller cannot write to', () => {
  const signedIn = (features: Record<string, unknown>, organizations = ['here']) => {
    env.auth = {
      isAuthEnabled: true,
      activeOrganization: { id: 'here' },
      organizations: organizations.map((id) => ({ id })),
      getAuthConfig,
    };
    getAuthConfig.mockResolvedValue({ features });
  };
  const getAuthConfig = vi.fn();
  const isolated = { multiOrgEnabled: true, tenancyPosture: 'isolated' };
  const group = { multiOrgEnabled: true, tenancyPosture: 'group' };
  /** Mounted, with the served posture in. */
  const mountSignedIn = async () => {
    const onDone = mount(whileHeld);
    await act(async () => {});
    return onDone;
  };
  const error = () => screen.findByTestId('position-confirm-error');

  it('all in this organization: removes and deletes as before', async () => {
    signedIn(isolated);
    const onDone = await mountSignedIn();
    press();
    await error();
    expect(screen.getByTestId('position-confirm-ok')).toHaveTextContent('Remove 2 and delete');
    press();
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(deletes).toEqual(['a', 'b']);
  });

  it.each([
    ['en', 'none removable', ['there', 'there'], '2 of its assignments are in other organizations, and only an administrator of that organization can remove them. Until then it cannot be deleted.'],
    ['en', 'some of each', ['here', 'there'], '1 of its assignments is in another organization, and only an administrator of that organization can remove it. Until then it cannot be deleted.'],
    ['zh-CN', 'some of each', ['here', 'there'], '其中 1 条分配在其他组织，只能由那边的管理员移除。在那之前无法删除。'],
  ])('%s, %s: says so, offers no removal and removes nobody', async (locale, _case, [a, b], sentence) => {
    env.locale = locale;
    organizationOf = { a, b };
    signedIn(isolated);
    await mountSignedIn();
    press();
    expect(await error()).toHaveTextContent(sentence);
    expect(await error()).toHaveTextContent('assignments still name it.');
    expect(screen.getByTestId('position-confirm-ok')).toHaveTextContent('Delete position');
    press();
    await waitFor(() => expect(screen.getByTestId('position-confirm-ok')).toBeEnabled());
    expect(deletes).toEqual([]);
  });

  it('a group deployment: an organization the person belongs to can be written to, any other cannot', async () => {
    organizationOf = { b: 'also-mine' };
    signedIn(group, ['here', 'also-mine']);
    await mountSignedIn();
    press();
    await error();
    expect(screen.getByTestId('position-confirm-ok')).toHaveTextContent('Remove 2 and delete');
    cleanup();
    organizationOf = { b: 'there' };
    await mountSignedIn();
    press();
    expect(await error()).toHaveTextContent('1 of its assignments is in another organization');
  });

  it('a posture that is not known: the dialog claims nothing, and the server answers each removal', async () => {
    organizationOf = { b: 'there' };
    signedIn(isolated);
    getAuthConfig.mockRejectedValue(new Error('offline'));
    await mountSignedIn();
    press();
    expect(await error()).not.toHaveTextContent('organization');
    expect(screen.getByTestId('position-confirm-ok')).toHaveTextContent('Remove 2 and delete');
  });

  it('one organization: the row\'s organization decides nothing', async () => {
    organizationOf = { a: 'there' };
    signedIn({ multiOrgEnabled: false, tenancyPosture: 'single' });
    await mountSignedIn();
    press();
    await error();
    expect(screen.getByTestId('position-confirm-ok')).toHaveTextContent('Remove 2 and delete');
  });

  it('a first page that is not the whole answer asks for the others by name', async () => {
    organizationOf = { z: 'there' };
    const read = vi.fn(async (_source: HeldRowSource, where?: Record<string, unknown>) => (where ? { rows: rowsOf(['z']), truncated: false } : { rows: rowsOf(['a']), truncated: true }));
    expect(await countOutside(source, read, await read(source), ['here'])).toEqual({ count: 1, more: false });
    expect(read).toHaveBeenLastCalledWith(source, { organization_id: { $nin: ['here'] } });
  });
});

describe('isInvitedInto', () => {
  const invited = (row: Record<string, unknown>) =>
    isInvitedInto({ find: async () => ({ data: [{ business_unit_id: 'bu', ...row }] }) }, 'lead');

  it('reads a placement into the position, stored as a list or as its text', async () => {
    expect(await invited({ positions: ['lead'] })).toBe(true);
    expect(await invited({ positions: '["lead"]' })).toBe(true);
    expect(await invited({ positions: 'lead' })).toBe(true);
    expect(await invited({ positions: ['other'] })).toBe(false);
    expect(await invited({ positions: ['lead'], business_unit_id: null })).toBe(false);
  });

  it('an unreadable list is not a holder: the delete door still judges it', async () => {
    expect(await isInvitedInto({ find: async () => { throw DENIED; } }, 'lead')).toBe(false);
  });
});

describe('removeHeldRows', () => {
  it('reads page after page, and stops once only refused rows are left', async () => {
    stored = ['a', 'b', 'c', 'd'];
    locked.add('a');
    const answer = await removeHeldRows(source, 'sys_user_position', async () => ({ rows: rowsOf(stored.slice(0, 2)), truncated: stored.length > 2 }));
    expect(answer).toMatchObject({ removed: 3, refused: 1 });
    expect(stored).toEqual(['a']);
  });
});
