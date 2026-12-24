// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0090 D5] `os package install` prints the pending Everyone suggestions
 * the managed install-local answer names (`pendingSuggestions`).
 *
 * A package declaring an `isDefault: true` permission set only SUGGESTS it for
 * every signed-in member; installing never accepts it, so until a
 * `manage_metadata` holder does, a member without a grant of the set is
 * refused on what it grants. Before this change the command printed
 * "Package installed into the running kernel" and nothing else about it.
 *
 * Pinned, for a managed install (hot-loaded and not):
 *   - an answer carrying the list prints one warning, one line per set with
 *     its suggesting package, and each element's `hint` (where to accept it);
 *   - an answer without the list (absent or empty) prints none of those lines;
 *   - the install still succeeds — the warning changes no exit code.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import PackageInstall from '../src/commands/package/install.js';

/** Stub the runtime's install POST with the given `data` block. */
function stubRuntime(data: Record<string, unknown>): void {
  vi.stubGlobal('fetch', vi.fn(async () => ({
    ok: true,
    status: 200,
    statusText: 'OK',
    headers: { get: () => null },
    json: async () => ({ success: true, data }),
  }) as any));
}

/** Run the command; return everything it printed and how it exited. */
async function runInstall(args: string[]): Promise<{ out: string; exit: number | undefined }> {
  const lines: string[] = [];
  const capture = (...a: unknown[]) => { lines.push(a.map(String).join(' ')); };
  vi.spyOn(console, 'log').mockImplementation(capture);
  vi.spyOn(console, 'error').mockImplementation(capture);
  let exit: number | undefined;
  try {
    await PackageInstall.run([...args, '--url', 'http://runtime.test']);
  } catch (err: any) {
    exit = err?.oclif?.exit ?? err?.code ?? 1;
  }
  return { out: lines.join('\n'), exit };
}

const HINT = 'A manage_metadata holder accepts it once for the whole deployment: '
  + 'POST /api/v1/security/suggested-bindings/sug_01pending/confirm.';

/** The list as install-local answers it. */
const PENDING = [{
  rule: 'audience-binding-suggestion-pending',
  severity: 'warning',
  where: 'permission set "helpdesk_agent" · position "everyone"',
  path: 'permissions.helpdesk_agent',
  message: "The package 'com.example.helpdesk' suggests granting the permission set 'helpdesk_agent' …",
  hint: HINT,
  suggestionId: 'sug_01pending',
  packageId: 'com.example.helpdesk',
  permissionSet: 'helpdesk_agent',
  anchor: 'everyone',
}];

const MANAGED = {
  manifestId: 'com.example.helpdesk', version: '1.0.0', versionId: 'ver_1', installedAt: '2026-11-29T00:00:00.000Z',
  hotLoaded: true, storageDir: '/srv/runtime/.objectstack/installed-packages',
};
const MANAGED_NOT_HOT = { ...MANAGED, hotLoaded: false, hotLoadError: 'register threw' };

const WARNING = /1 permission set\(s\) are suggested for every signed-in member \(the Everyone position\) and NOT accepted/;

describe('os package install — prints the pending Everyone suggestions the install left', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe.each([
    ['managed, hot-loaded', MANAGED],
    ['managed, not hot-loaded', MANAGED_NOT_HOT],
  ] as const)('%s', (_label, data) => {
    it('names each pending set with its package, then where to accept it', async () => {
      stubRuntime({ ...data, pendingSuggestions: PENDING });

      const { out, exit } = await runInstall(['com.example.helpdesk']);

      expect(exit).toBeUndefined();
      expect(out).toMatch(WARNING);
      const lines = out.split('\n').map((line) => line.trim());
      expect(lines).toContain('helpdesk_agent (suggested by com.example.helpdesk)');
      expect(lines).toContain(HINT);
    });

    it.each([
      ['absent', undefined],
      ['empty', []],
    ])('prints no suggestion line when the answer\'s list is %s', async (_which, list) => {
      stubRuntime({ ...data, ...(list === undefined ? {} : { pendingSuggestions: list }) });

      const { out, exit } = await runInstall(['com.example.helpdesk']);

      expect(exit).toBeUndefined();
      expect(out).not.toContain('suggested for every signed-in member');
      expect(out).not.toContain('suggested-bindings');
    });
  });
});

/**
 * The managed install answer's `advisories` (the stored-expression fill an
 * install or upgrade ran over existing rows), printed beside the pending
 * suggestions: one line per element, its rule and message verbatim, then its
 * hint. Same harness, same managed answers; an answer without the list prints
 * none of those lines, and the install still succeeds.
 */
const FILL_HINT = 'Each such row is computed when it is next written. To fill them all at once, run '
  + '`os migrate stored-expressions --object helpdesk_ticket --field age_days --changed --apply` against the database.';

const ADVISORIES = [
  {
    rule: 'stored-expression-filled',
    severity: 'info',
    where: 'object "helpdesk_ticket" · field "score"',
    path: 'objects.helpdesk_ticket.fields.score',
    message: "'helpdesk_ticket.score' computes a new value in the version this install made live, so the platform "
      + "filled the object's existing rows: 3 rows of 5 written with the value its expression computes; the others already held it.",
    hint: 'Nothing to do: every row holds what a write of it would store.',
  },
  {
    rule: 'stored-expression-fill-incomplete',
    severity: 'warning',
    where: 'object "helpdesk_ticket" · field "age_days"',
    path: 'objects.helpdesk_ticket.fields.age_days',
    message: "'helpdesk_ticket.age_days' computes a new value in the version this install made live, and the fill "
      + "of the object's existing rows did not finish: 1 row written, 2 rows not (2 rows refused the write).",
    hint: FILL_HINT,
  },
];

describe('os package install — prints the stored-expression fill advisories the install answered', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe.each([
    ['managed, hot-loaded', MANAGED],
    ['managed, not hot-loaded', MANAGED_NOT_HOT],
  ] as const)('%s', (_label, data) => {
    it('prints each advisory: a filled field as information, an unfinished one as a warning, each with its hint', async () => {
      stubRuntime({ ...data, advisories: ADVISORIES });

      const { out, exit } = await runInstall(['com.example.helpdesk']);

      expect(exit).toBeUndefined();
      const lines = out.split('\n').map((line) => line.trim());
      expect(lines).toContainEqual(expect.stringMatching(/^ℹ stored-expression-filled: 'helpdesk_ticket\.score' .*3 rows of 5 written/));
      expect(lines).toContainEqual(expect.stringMatching(/^⚠ stored-expression-fill-incomplete: 'helpdesk_ticket\.age_days' .*1 row written, 2 rows not/));
      expect(lines).toContain('Nothing to do: every row holds what a write of it would store.');
      expect(lines).toContain(FILL_HINT);
    });

    it.each([
      ['absent', undefined],
      ['empty', []],
    ])('prints no advisory line when the answer\'s list is %s', async (_which, list) => {
      stubRuntime({ ...data, ...(list === undefined ? {} : { advisories: list }) });

      const { out, exit } = await runInstall(['com.example.helpdesk']);

      expect(exit).toBeUndefined();
      expect(out).not.toContain('stored-expression-fill');
      expect(out).not.toContain('os migrate stored-expressions');
    });
  });
});

/**
 * [#43415] The addresses the installed app opens to callers who are not signed
 * in (`openAddresses`), printed beside the pending suggestions. Same harness.
 */
describe('os package install — prints the addresses the app opens without a sign-in', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
  const intake = { kind: 'endpoint', method: 'POST', path: '/api/v1/apps/helpdesk/intake', name: 'helpdesk_intake', packageId: 'com.example.helpdesk' };
  const status = { kind: 'endpoint', method: 'GET', path: '/api/v1/apps/helpdesk/status', name: 'helpdesk_status', packageId: 'com.example.helpdesk', new: true };
  const contact = { kind: 'form', method: 'GET', path: '/_console/f/contact', name: 'helpdesk_ticket.contact', packageId: 'com.example.helpdesk', new: true };

  it.each([
    ['one', [intake], 'This app opens 1 address that anyone can call without signing in:', ['POST /api/v1/apps/helpdesk/intake']],
    ['two, one of them new', [intake, status], 'This app opens 2 addresses that anyone can call without signing in:',
      ['POST /api/v1/apps/helpdesk/intake', 'GET /api/v1/apps/helpdesk/status  (new)']],
    ['an endpoint and a new public form', [intake, contact], 'This app opens 2 addresses that anyone can call without signing in:',
      ['POST /api/v1/apps/helpdesk/intake', 'Public form /_console/f/contact  (new)']],
  ])('%s', async (_which, openAddresses, sentence, printed) => {
    stubRuntime({ ...MANAGED, openAddresses });
    const { out, exit } = await runInstall(['com.example.helpdesk']);
    expect(exit).toBeUndefined();
    const lines = out.split('\n').map((line) => line.trim());
    expect(lines).toContain(`ℹ ${sentence}`);
    expect(lines.filter((line) => /\/api\/v1\/apps\/|\/_console\/f\//.test(line))).toEqual(printed);
  });

  it('a list the runtime could not read: a warning that the app is installed and may open some, and where to look', async () => {
    stubRuntime({ ...MANAGED, openAddresses: null });
    const { out, exit } = await runInstall(['com.example.helpdesk']);
    expect(exit).toBeUndefined();
    const said = out.slice(out.indexOf('⚠ The app is installed'));
    expect(said).toMatch(/^⚠ The app is installed, but which of its addresses anyone can call without signing in could not be read\. It may open some\.\n/);
    expect(said).toContain("The app's marketplace page lists them once they can be read. The server log gives the reason.");
    expect(out).not.toContain('This app opens');
  });

  it.each([['absent', {}], ['empty', { openAddresses: [] }]])('prints nothing of it when the list is %s', async (_which, more) => {
    stubRuntime({ ...MANAGED, ...more });
    const { out, exit } = await runInstall(['com.example.helpdesk']);
    expect(exit).toBeUndefined();
    expect(out).not.toContain('without signing in');
  });
});
