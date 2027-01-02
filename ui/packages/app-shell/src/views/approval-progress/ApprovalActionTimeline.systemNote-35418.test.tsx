/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#35418 — a row no person took reads as the platform's, not as
 * a comment by "—".
 *
 * The server records no actor on the rows the platform writes (ADR-0118 D1):
 * the note on why a request went to the organization's administrators, the
 * submitter-exclusion and no-approver notes, an auto-cancel. The timeline
 * drew the first three as "Commented · —". Now the actor reads "System", and
 * a `comment` row with no actor reads "System note". A person's comment, with
 * its author, keeps "Commented" (the live control in the same DOM).
 */

import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor, act } from '@testing-library/react';
import { AdapterCtx } from '@object-ui/react';
import { I18nProvider } from '@object-ui/i18n';
import { builtInLocales } from '@object-ui/i18n/locales';
import { APPROVAL_ACTION_KINDS } from '@objectstack/spec/contracts';
import type { ApprovalActionLite } from '../../hooks/useRecordApprovals';

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createAuthenticatedFetch: () => vi.fn(),
}));
vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));

import { ApprovalActionTimeline, isRefusedRestore, isUnchangedRestore } from './ApprovalActionTimeline';
import { parseOooSubstituteNote } from './approvalNotes';
import { resetApproverDirectoryCache } from '../../hooks/useApproverDirectory';
import { isSystemNote } from '../../utils/approvalSystemNote';

afterEach(cleanup);

const ACTIONS: ApprovalActionLite[] = [
  { id: 'a1', request_id: 'r1', action: 'submit', actor_id: 'u_amy', actor_name: 'Amy', created_at: '2026-11-19T08:00:00Z' },
  {
    id: 'a2', request_id: 'r1', action: 'comment', actor_id: null,
    comment: '审批人名单未指向任何人，因此已转交本组织管理员处理：岗位「销售经理」无人任职。',
    created_at: '2026-11-19T08:00:00Z',
  },
  { id: 'a3', request_id: 'r1', action: 'comment', actor_id: 'u_bob', actor_name: 'Bob', comment: 'Looks fine', created_at: '2026-11-19T09:00:00Z' },
  { id: 'a4', request_id: 'r1', action: 'cancel', actor_id: null, created_at: '2026-11-19T10:00:00Z' },
];

function renderIn(language: string) {
  return render(
    <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }} persistLanguage={false}>
      <ApprovalActionTimeline actions={ACTIONS} />
    </I18nProvider>,
  );
}

/** The heading line of row `index`, as one string. */
function line(index: number): string {
  const rows = screen.getAllByRole('listitem');
  expect(rows).toHaveLength(ACTIONS.length);
  return (rows[index].querySelector('div')?.textContent ?? '').replace(/\s+/g, ' ');
}

describe('objectstack#35418 — the platform\'s rows on the approval timeline', () => {
  it('a comment row with no actor is a system note; a person\'s comment stays a comment', () => {
    expect(isSystemNote({ action: 'comment', actor_id: null })).toBe(true);
    expect(isSystemNote({ action: 'comment', actor_id: undefined })).toBe(true);
    expect(isSystemNote({ action: 'comment', actor_id: 'u_bob' })).toBe(false);
    expect(isSystemNote({ action: 'cancel', actor_id: null })).toBe(false);
  });

  it('English: "System note · System", and a person\'s comment keeps "Commented · Bob"', () => {
    renderIn('en');
    expect(line(1)).toContain('System note');
    expect(line(1)).toContain('System');
    expect(line(1)).not.toContain('Commented');
    expect(line(1)).not.toContain('—');
    expect(line(2)).toContain('Commented');
    expect(line(2)).toContain('Bob');
    // Any row no person took names the system as its actor, not "—".
    expect(line(3)).toContain('System');
    expect(line(3)).not.toContain('—');
  });

  it('zh-CN: 「系统说明 · 系统」，不写「评论」；本人评论仍是「评论 · Bob」', () => {
    renderIn('zh');
    expect(line(1)).toContain('系统说明');
    expect(line(1)).toContain('系统');
    expect(line(1)).not.toContain('评论');
    expect(line(2)).toContain('评论');
    expect(line(2)).toContain('Bob');
  });
});

/**
 * The `restore` row (ADR-0019 amendment, "restore pre-submission values"):
 * the platform writes it at a reject, recall or abandonment that puts the
 * record back. It reads with its own label and dot in every shipped locale,
 * never the raw kind, in one of three readings: put back (the server's
 * `restore_unchanged: false`), nothing put back (`restore_unchanged: true`,
 * no note) and refused (the server's fixed sentence in `comment`), each with
 * a dot of its own.
 */
describe('the restore row on the approval timeline', () => {
  const REFUSED_NOTE = 'The values before submission were not put back: the write was refused by rule \'lock_amount\'.';
  const RESTORE_ROWS: ApprovalActionLite[] = [
    { id: 'r1', request_id: 'r1', action: 'restore', actor_id: null, comment: null, restore_unchanged: false, created_at: '2026-12-14T08:00:00Z' },
    { id: 'r2', request_id: 'r2', action: 'restore', actor_id: null, comment: REFUSED_NOTE, restore_unchanged: true, created_at: '2026-12-14T09:00:00Z' },
    { id: 'r3', request_id: 'r3', action: 'restore', actor_id: null, comment: null, restore_unchanged: true, created_at: '2026-12-14T10:00:00Z' },
  ];

  const LOCALES = Object.keys(builtInLocales) as Array<keyof typeof builtInLocales>;
  const inbox = (locale: keyof typeof builtInLocales) =>
    (builtInLocales[locale] as unknown as { approvalsInbox: Record<string, string> }).approvalsInbox;

  function renderRestoreIn(language: string) {
    return render(
      <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }} persistLanguage={false}>
        <ApprovalActionTimeline actions={RESTORE_ROWS} />
      </I18nProvider>,
    );
  }

  /** Row `index`'s label and dot class. */
  function restoreRow(index: number): { label: string; dot: string } {
    const rows = screen.getAllByRole('listitem');
    expect(rows).toHaveLength(RESTORE_ROWS.length);
    return {
      label: rows[index].querySelector('span.font-medium')?.textContent ?? '',
      dot: rows[index].querySelector('[data-testid="approval-action-dot"]')?.className ?? '',
    };
  }

  it('only a restore row with a note is a refused restore', () => {
    expect(isRefusedRestore({ action: 'restore', comment: REFUSED_NOTE })).toBe(true);
    expect(isRefusedRestore({ action: 'restore', comment: null })).toBe(false);
    expect(isRefusedRestore({ action: 'restore', comment: '  ' })).toBe(false);
    expect(isRefusedRestore({ action: 'comment', comment: REFUSED_NOTE })).toBe(false);
  });

  it('only a restore row with no note that the server says put back nothing is an unchanged restore', () => {
    expect(isUnchangedRestore({ action: 'restore', comment: null, restore_unchanged: true })).toBe(true);
    expect(isUnchangedRestore({ action: 'restore', comment: null, restore_unchanged: false })).toBe(false);
    // Not served ("not recorded") is not the claim that nothing was put back.
    expect(isUnchangedRestore({ action: 'restore', comment: null })).toBe(false);
    // A refused restore puts back nothing too, and reads as refused.
    expect(isUnchangedRestore({ action: 'restore', comment: REFUSED_NOTE, restore_unchanged: true })).toBe(false);
    expect(isUnchangedRestore({ action: 'comment', comment: null, restore_unchanged: true })).toBe(false);
  });

  it('enumerates every shipped locale', () => {
    expect(LOCALES).toHaveLength(11);
  });

  it.each(LOCALES)('%s: put back, nothing put back and refused each read as themselves', (locale) => {
    const pack = inbox(locale);
    const keys = ['actRestore', 'actRestoreRefused', 'actRestoreUnchanged'] as const;
    for (const key of keys) {
      expect(pack[key]).toBeTruthy();
      if (locale !== 'en') expect(pack[key]).not.toBe(inbox('en')[key]);
    }
    expect(new Set(keys.map((key) => pack[key])).size).toBe(keys.length);

    renderRestoreIn(locale);
    const done = restoreRow(0);
    const refused = restoreRow(1);
    const unchanged = restoreRow(2);
    expect(done.label).toBe(pack.actRestore);
    expect(refused.label).toBe(pack.actRestoreRefused);
    expect(unchanged.label).toBe(pack.actRestoreUnchanged);
    expect(done.dot).toContain('bg-teal-500');
    expect(refused.dot).toContain('bg-orange-500');
    expect(unchanged.dot).toContain('bg-teal-300');
    for (const row of [done, refused, unchanged]) expect(row.dot).not.toContain('bg-muted-foreground');
    // The server's sentence stays below the refused row as its note.
    expect(screen.getByText(`"${REFUSED_NOTE}"`)).toBeTruthy();
  });
});

/**
 * Every kind the server writes (`APPROVAL_ACTION_KINDS`, the contract's list)
 * reads on the timeline as its own label, in every shipped locale, never as
 * the raw kind: a kind added to the contract fails here until it has an arm
 * and a key in every pack. And a refused restore whose cause the server
 * serves (`restore_refused_cause`) reads that cause in the reader's language
 * in place of the server's English sentence.
 */
describe('every approval action kind on the timeline', () => {
  const LOCALES = Object.keys(builtInLocales) as Array<keyof typeof builtInLocales>;
  const inbox = (locale: keyof typeof builtInLocales) =>
    (builtInLocales[locale] as unknown as { approvalsInbox: Record<string, string> }).approvalsInbox;
  /** One row per kind, each with a person as its actor so no row reads as a system note. */
  const KIND_ROWS: ApprovalActionLite[] = APPROVAL_ACTION_KINDS.map((kind, i) => ({
    id: `k${i}`, request_id: 'r1', action: kind, actor_id: 'u_amy', actor_name: 'Amy',
    created_at: '2026-12-14T08:00:00Z',
  }));

  function renderRows(language: string, rows: ApprovalActionLite[]) {
    return render(
      <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }} persistLanguage={false}>
        <ApprovalActionTimeline actions={rows} />
      </I18nProvider>,
    );
  }

  const labels = (): string[] =>
    screen.getAllByRole('listitem').map((row) => row.querySelector('span.font-medium')?.textContent ?? '');

  it('the contract lists the kinds the timeline is checked against', () => {
    expect(APPROVAL_ACTION_KINDS.length).toBeGreaterThan(0);
    expect(APPROVAL_ACTION_KINDS).toContain('cancel');
    expect(APPROVAL_ACTION_KINDS).toContain('ooo_substitute');
  });

  it.each(LOCALES)('%s: each kind reads as a label from the pack, not as its raw kind', (locale) => {
    const pack = inbox(locale);
    const packed = new Set(Object.values(pack));
    renderRows(locale, KIND_ROWS);
    const read = labels();
    expect(read).toHaveLength(APPROVAL_ACTION_KINDS.length);
    APPROVAL_ACTION_KINDS.forEach((kind, i) => {
      expect(read[i], kind).not.toBe(kind);
      expect(packed.has(read[i]), `${kind} reads "${read[i]}", not a ${locale} label`).toBe(true);
    });
    // Each kind reads as itself: no two share a label.
    expect(new Set(read).size).toBe(read.length);
    const dots = screen.getAllByTestId('approval-action-dot').map((d) => d.className);
    for (const kind of ['cancel', 'ooo_substitute']) {
      expect(dots[APPROVAL_ACTION_KINDS.indexOf(kind as never)], kind).not.toContain('bg-muted-foreground');
    }
  });

  it.each(LOCALES)('%s: cancel and ooo_substitute read their own keys', (locale) => {
    const pack = inbox(locale);
    renderRows(locale, KIND_ROWS);
    const read = labels();
    expect(read[APPROVAL_ACTION_KINDS.indexOf('cancel')]).toBe(pack.actCancel);
    expect(read[APPROVAL_ACTION_KINDS.indexOf('ooo_substitute')]).toBe(pack.actOooSubstitute);
    for (const key of ['actCancel', 'actOooSubstitute']) {
      expect(pack[key]).toBeTruthy();
      if (locale !== 'en') expect(pack[key]).not.toBe(inbox('en')[key]);
    }
  });

  const REFUSED_CAUSES = [
    ['app', 'restoreRefusedCauseApp', 'The values before submission were not put back: the write was refused by rule \'lock_amount\'.'],
    ['unreadable', 'restoreRefusedCauseUnreadable', 'The values before submission were not put back: the record could not be read.'],
    ['kept_changing', 'restoreRefusedCauseKeptChanging', 'The values before submission were not put back: the record kept changing through three attempts.'],
    ['unguarded', 'restoreRefusedCauseUnguarded', 'The values before submission were not put back: the record has no updated_at stamp and a value to put back is one no condition can name, so it was not written unguarded.'],
  ] as const;

  it.each(LOCALES)('%s: a refused restore reads its served cause in the reader\'s language, not the server\'s sentence', (locale) => {
    const pack = inbox(locale);
    const rows: ApprovalActionLite[] = REFUSED_CAUSES.map(([cause, , note], i) => ({
      id: `c${i}`, request_id: 'r1', action: 'restore', actor_id: null, comment: note,
      restore_unchanged: true, restore_refused_cause: cause, created_at: '2026-12-14T08:00:00Z',
    }));
    renderRows(locale, rows);
    const causes = screen.getAllByTestId('restore-refused-cause');
    expect(causes).toHaveLength(REFUSED_CAUSES.length);
    REFUSED_CAUSES.forEach(([, key, note], i) => {
      expect(pack[key]).toBeTruthy();
      if (locale !== 'en') expect(pack[key]).not.toBe(inbox('en')[key]);
      expect(causes[i].textContent).toBe(pack[key]);
      // The server's sentence is not drawn as the note; it stays on hover.
      expect(screen.queryByText(`"${note}"`)).toBeNull();
      expect(causes[i].getAttribute('title')).toBe(note);
    });
    expect(labels().every((l) => l === pack.actRestoreRefused)).toBe(true);
  });

  it.each(LOCALES)('%s: an app refusal that names its rule draws the rule on the cause line itself; one that names none reads the plain cause', (locale) => {
    const pack = inbox(locale);
    const template = pack.restoreRefusedCauseAppRule;
    expect(template, 'restoreRefusedCauseAppRule').toBeTruthy();
    expect(template).toContain('{{rule}}');
    if (locale !== 'en') expect(template).not.toBe(inbox('en').restoreRefusedCauseAppRule);
    renderRows(locale, [
      {
        id: 'r0', request_id: 'r1', action: 'restore', actor_id: null, comment: REFUSED_CAUSES[0][2],
        restore_unchanged: true, restore_refused_cause: 'app', restore_refused_rule: 'lock_amount',
        created_at: '2026-12-14T08:00:00Z',
      },
      {
        id: 'r1', request_id: 'r1', action: 'restore', actor_id: null,
        comment: 'The values before submission were not put back: the write was refused.',
        restore_unchanged: true, restore_refused_cause: 'app', created_at: '2026-12-14T08:00:00Z',
      },
    ]);
    const [withRule, withoutRule] = screen.getAllByTestId('restore-refused-cause');
    // Visible text, not only a title: it reads on touch and to a screen reader.
    expect(withRule.textContent).toBe(template.replace('{{rule}}', 'lock_amount'));
    expect(withRule.textContent).toContain('lock_amount');
    expect(withoutRule.textContent).toBe(pack.restoreRefusedCauseApp);
    expect(withoutRule.textContent).not.toContain('{{rule}}');
  });

  it('a served rule on a platform cause is not drawn: the rule belongs to an app refusal only', () => {
    renderRows('en', [{
      id: 'p0', request_id: 'r1', action: 'restore', actor_id: null, comment: REFUSED_CAUSES[1][2],
      restore_unchanged: true, restore_refused_cause: 'unreadable', restore_refused_rule: 'lock_amount',
      created_at: '2026-12-14T08:00:00Z',
    }]);
    expect(screen.getByTestId('restore-refused-cause').textContent).toBe(inbox('en').restoreRefusedCauseUnreadable);
  });

  it('a refused restore with no cause served keeps the server\'s sentence as its note', () => {
    const note = REFUSED_CAUSES[0][2];
    renderRows('zh', [{ id: 'c0', request_id: 'r1', action: 'restore', actor_id: null, comment: note, restore_unchanged: true }]);
    expect(screen.queryByTestId('restore-refused-cause')).toBeNull();
    expect(screen.getByText(`"${note}"`)).toBeTruthy();
  });
});

/**
 * The `ooo_substitute` row: the approvals service stores its note as the two
 * user ids and the reason (`FROM → TO — REASON`), an audit trail of
 * identities. The timeline names both people through the console's directory
 * read of `sys_user` (`useApproverDirectory`) and keeps the reason as the
 * row's note; when the note does not parse or either person cannot be read,
 * the stored note shows as written, with no error.
 */
describe('the out-of-office substitution row names both people', () => {
  const NOTE = 'u_amy → u_bob — Annual leave';
  const oooRow = (comment: string | null, id = 'o1'): ApprovalActionLite => ({
    id, request_id: 'r1', action: 'ooo_substitute', actor_id: null, comment,
    created_at: '2026-12-14T08:00:00Z',
  });
  const PEOPLE: Record<string, Record<string, string>> = {
    u_amy: { id: 'u_amy', full_name: 'Amy Lee' },
    u_bob: { id: 'u_bob', full_name: 'Bob Chen' },
  };

  /** A directory that serves `sys_user` rows for the ids asked about, or refuses. */
  function directory(opts: { refuse?: boolean; only?: string[] } = {}) {
    return {
      find: vi.fn(async (object: string, query: { $filter?: { id?: { $in?: string[] } } }) => {
        if (opts.refuse) throw Object.assign(new Error('OBJECT_API_DISABLED'), { code: 'OBJECT_API_DISABLED' });
        if (object !== 'sys_user') return { data: [] };
        const ids = query.$filter?.id?.$in ?? [];
        return { data: ids.filter((i) => PEOPLE[i] && (!opts.only || opts.only.includes(i))).map((i) => PEOPLE[i]) };
      }),
    };
  }

  function renderOoo(language: string, rows: ApprovalActionLite[], adapter: unknown) {
    return render(
      <AdapterCtx.Provider value={adapter as never}>
        <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }} persistLanguage={false}>
          <ApprovalActionTimeline actions={rows} />
        </I18nProvider>
      </AdapterCtx.Provider>,
    );
  }

  afterEach(() => resetApproverDirectoryCache());

  it('reads the stored note back into the two ids and the reason, and nothing else', () => {
    expect(parseOooSubstituteNote({ action: 'ooo_substitute', comment: NOTE }))
      .toEqual({ from: 'u_amy', to: 'u_bob', reason: 'Annual leave' });
    expect(parseOooSubstituteNote({ action: 'ooo_substitute', comment: 'u_amy → u_bob' }))
      .toEqual({ from: 'u_amy', to: 'u_bob', reason: null });
    // A reason that itself carries the dash stays whole.
    expect(parseOooSubstituteNote({ action: 'ooo_substitute', comment: 'u_amy → u_bob — Leave — back Monday' })?.reason)
      .toBe('Leave — back Monday');
    expect(parseOooSubstituteNote({ action: 'ooo_substitute', comment: 'Covered by the team lead' })).toBeNull();
    expect(parseOooSubstituteNote({ action: 'ooo_substitute', comment: null })).toBeNull();
    expect(parseOooSubstituteNote({ action: 'comment', comment: NOTE })).toBeNull();
  });

  it('English: "from Amy Lee to Bob Chen" with the reason as the note; the ids nowhere', async () => {
    renderOoo('en', [oooRow(NOTE)], directory());
    const people = await screen.findByTestId('ooo-substitute-people');
    expect(people.textContent).toBe('from Amy Lee to Bob Chen');
    // The stored note names the people by id, so it is not on hover either (objectstack#45396).
    expect(people.getAttribute('title')).toBeNull();
    expect(screen.getByText('"Annual leave"')).toBeTruthy();
    expect(screen.queryByText(`"${NOTE}"`)).toBeNull();
    const row = screen.getByRole('listitem');
    expect(row.textContent).not.toContain('u_amy');
    expect(row.textContent).not.toContain('u_bob');
  });

  it('zh: 「从 Amy Lee 转给 Bob Chen」，原因仍是该行的备注', async () => {
    renderOoo('zh', [oooRow(NOTE)], directory());
    const people = await screen.findByTestId('ooo-substitute-people');
    expect(people.textContent).toBe('从 Amy Lee 转给 Bob Chen');
    expect(screen.getByText('"Annual leave"')).toBeTruthy();
  });

  it('a note with no reason names the two people and draws no empty note', async () => {
    renderOoo('en', [oooRow('u_amy → u_bob')], directory());
    expect((await screen.findByTestId('ooo-substitute-people')).textContent).toBe('from Amy Lee to Bob Chen');
    expect(screen.getByRole('listitem').querySelector('.italic')).toBeNull();
  });

  it('a directory that refuses the read leaves the stored note as written, with no error', async () => {
    const adapter = directory({ refuse: true });
    renderOoo('en', [oooRow(NOTE)], adapter);
    await waitFor(() => expect(adapter.find).toHaveBeenCalled());
    // Let the refused read settle before reading the row.
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByTestId('ooo-substitute-people')).toBeNull();
    expect(screen.getByText(`"${NOTE}"`)).toBeTruthy();
  });

  it('a person the directory has no row for leaves the stored note as written', async () => {
    const adapter = directory({ only: ['u_amy'] });
    renderOoo('en', [oooRow(NOTE)], adapter);
    await waitFor(() => expect(adapter.find).toHaveBeenCalled());
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByTestId('ooo-substitute-people')).toBeNull();
    expect(screen.getByText(`"${NOTE}"`)).toBeTruthy();
  });

  it('a note of another shape is shown as written and costs no directory read', async () => {
    const adapter = directory();
    renderOoo('en', [oooRow('Covered by the team lead')], adapter);
    expect(screen.getByText('"Covered by the team lead"')).toBeTruthy();
    expect(adapter.find).not.toHaveBeenCalled();
  });
});
