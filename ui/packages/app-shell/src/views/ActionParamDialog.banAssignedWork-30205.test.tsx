/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The ban dialog's companion (objectstack#30205): the user's open work and one
 * optional hand-over, drawn by `ActionParamDialog` above the params when its
 * state carries `companion: { kind: 'user-assigned-work' }`.
 *
 * The client's `security.assignedWork.count` / `.transfer` are doubles that
 * record what they are asked. `t()` answers its key followed by its options as
 * JSON, so each assertion names the sentence AND the numbers in it without
 * pinning any language's wording. The user picker is a plain input standing in
 * for the lazy `user` widget.
 */
import * as React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, act, cleanup } from '@testing-library/react';
import type { ActionParamDef } from '@object-ui/core';

// The client bundle's own words for some objects, which differ from what the
// server serves: the panel must draw the served label (objectstack#30486) and
// ask the bundle only for an object with none.
const CATALOG: Record<string, string> = {
  showcase_project: 'Catalogue Project',
  hr_leave: 'Catalogue Leave',
};

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/i18n')>()),
  useObjectTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => (options ? `${key} ${JSON.stringify(options)}` : key),
    language: 'en',
  }),
  useObjectLabel: () => ({
    objectLabel: (def: { name: string; label: string }) => CATALOG[def.name] ?? def.label,
    fieldLabel: (_o: string, _f: string, fallback: string) => fallback,
  }),
}));

vi.mock('@object-ui/fields', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/fields')>()),
  getLazyFieldWidget: () => ({ id, value, onChange }: any) => (
    <input id={id} data-testid={`widget-${id}`} value={value ?? ''} onChange={(e) => onChange(e.target.value)} />
  ),
}));

import { builtInLocales } from '@object-ui/i18n/locales';
import { AdapterCtx, MetadataCtx } from '@object-ui/react';
import { ActionParamDialog } from './ActionParamDialog';
import { splitAssignedWork } from './userAssignedWork';

const USER_ID = 'u_lee';
const PARAMS: ActionParamDef[] = [{ name: 'banReason', label: 'Ban Reason', type: 'text' }];

const OBJECTS = [
  { name: 'showcase_project', label: 'Project', fields: { owner_id: { label: 'Owner' } } },
  { name: 'showcase_field_zoo', label: 'Field Zoo', fields: { f_user: { label: 'User' }, f_users: { label: 'Users' } } },
  { name: 'hr_review', label: 'Review', fields: {} },
];

const SUMMARY = {
  userId: USER_ID,
  objects: [
    { object: 'showcase_project', field: 'owner_id', count: 3, transferable: true },
    { object: 'showcase_field_zoo', field: 'f_user', count: 2, transferable: true },
    { object: 'showcase_field_zoo', field: 'f_users', count: 2, transferable: false, reason: 'multi_valued' as const },
  ],
  total: 7,
  truncated: false,
  unreadable: [] as string[],
};

let count: ReturnType<typeof vi.fn>;
let transfer: ReturnType<typeof vi.fn>;

function mount(resolve = vi.fn(), metadata: unknown = { objects: OBJECTS }) {
  const adapter = { getClient: () => ({ security: { assignedWork: { count, transfer } } }) } as any;
  render(
    <AdapterCtx.Provider value={adapter}>
      <MetadataCtx.Provider value={metadata as any}>
        <ActionParamDialog
          state={{
            open: true,
            params: PARAMS,
            title: 'Ban User',
            description: 'Ban this user?',
            resolve,
            companion: { kind: 'user-assigned-work', userId: USER_ID },
          }}
          onOpenChange={() => {}}
        />
      </MetadataCtx.Provider>
    </AdapterCtx.Provider>,
  );
  return resolve;
}

const confirm = () => screen.getByRole('button', { name: 'actionDialog.confirm' });

async function pickTarget(id: string) {
  const input = await screen.findByTestId('widget-assigned_work_target');
  fireEvent.change(input, { target: { value: id } });
}

beforeEach(() => {
  count = vi.fn(async () => SUMMARY);
  transfer = vi.fn();
});

describe('the ban dialog says how many records the user holds (objectstack#30205)', () => {
  it('counts the dialog\'s user once and shows owned (owner_id) apart from assigned', async () => {
    mount();
    const summary = await screen.findByTestId('user-assigned-work-summary');
    expect(count).toHaveBeenCalledTimes(1);
    expect(count).toHaveBeenCalledWith(USER_ID);
    expect(within(summary).getByText('console.assignedWork.summary {"total":7,"owned":3,"assigned":4}')).toBeTruthy();
    const ownerRow = screen.getByTestId('user-assigned-work-row-showcase_project-owner_id');
    expect(ownerRow.textContent).toContain('console.assignedWork.row {"object":"Project","field":"Owner"}');
    expect(ownerRow.textContent).toContain('3');
    // A multi-valued field is counted and said not to be handed over here.
    const multi = screen.getByTestId('user-assigned-work-row-showcase_field_zoo-f_users');
    expect(multi.textContent).toContain('console.assignedWork.notTransferable');
    expect(screen.getByTestId('user-assigned-work-row-showcase_field_zoo-f_user').textContent)
      .not.toContain('console.assignedWork.notTransferable');
  });

  it('objectstack#47939: the approval requests waiting on the user are a row of their own, and can be handed over', async () => {
    count = vi.fn(async () => ({
      ...SUMMARY,
      objects: [{ object: 'sys_approval_request', field: 'pending_approvers', count: 1, transferable: true }],
      total: 1,
    }));
    mount();
    const row = await screen.findByTestId('user-assigned-work-row-sys_approval_request-pending_approvers');
    expect(row.textContent).toBe('console.assignedWork.approvals1');
    for (const [locale, bundle] of Object.entries(builtInLocales)) {
      expect((bundle as any).console.assignedWork.approvals, locale).toBeTruthy();
    }
    expect(screen.getByTestId('user-assigned-work-handover')).toBeTruthy();
  });

  it('objectstack#35399: an owner the object keeps (Change Owner off) is counted as owned and worded by its reason, never as a multi-valued field', async () => {
    count = vi.fn(async () => ({
      ...SUMMARY,
      objects: [
        { object: 'showcase_invoice_line', field: 'owner_id', count: 4, transferable: false, reason: 'transfer_off' as const },
        { object: 'showcase_field_zoo', field: 'f_users', count: 2, transferable: false, reason: 'multi_valued' as const },
      ],
      total: 6,
    }));
    mount();
    const summary = await screen.findByTestId('user-assigned-work-summary');
    expect(within(summary).getByText('console.assignedWork.summary {"total":6,"owned":4,"assigned":2}')).toBeTruthy();
    const kept = screen.getByTestId('user-assigned-work-row-showcase_invoice_line-owner_id');
    expect(within(kept).getByTestId('user-assigned-work-not-transferable').textContent).toBe('console.assignedWork.ownerKept');
    const multi = screen.getByTestId('user-assigned-work-row-showcase_field_zoo-f_users');
    expect(within(multi).getByTestId('user-assigned-work-not-transferable').textContent).toBe('console.assignedWork.notTransferable');
    // Nothing here can be handed over, so the hand-over is not offered.
    expect(screen.queryByTestId('user-assigned-work-handover')).toBeNull();
  });

  it('objectstack#35399: every UI locale words the kept owner with its own sentence, apart from the multi-valued one', () => {
    const locales = Object.entries(builtInLocales as Record<string, any>);
    expect(locales.length).toBeGreaterThan(0);
    for (const [lang, catalog] of locales) {
      const words = catalog?.console?.assignedWork;
      expect(typeof words?.ownerKept, lang).toBe('string');
      expect(words.ownerKept, lang).not.toBe(words.notTransferable);
    }
  });

  it('owned is the owner_id rows only; every other user field is assigned', () => {
    expect(splitAssignedWork(SUMMARY)).toEqual({ owned: 3, assigned: 4 });
    expect(splitAssignedWork({ ...SUMMARY, objects: [{ object: 'a', field: 'owner', count: 5, transferable: true }], total: 5 }))
      .toEqual({ owned: 0, assigned: 5 });
  });

  it('says when the count was cut short and names the objects it could not read', async () => {
    count = vi.fn(async () => ({ ...SUMMARY, truncated: true, unreadable: ['hr_review', 'no_such_def'] }));
    mount();
    expect(await screen.findByTestId('user-assigned-work-truncated')).toBeTruthy();
    expect(screen.getByTestId('user-assigned-work-unreadable').textContent)
      .toBe('console.assignedWork.unreadable {"objects":"Review, no_such_def"}');
  });

  it('names an object by the label the server served, not the bundle\'s; the bundle only when none is served', async () => {
    count = vi.fn(async () => ({ ...SUMMARY, unreadable: ['hr_leave', 'no_such_def'] }));
    mount();
    const ownerRow = await screen.findByTestId('user-assigned-work-row-showcase_project-owner_id');
    // Served "Project" differs from the bundle's "Catalogue Project": served wins.
    expect(ownerRow.textContent).toContain('console.assignedWork.row {"object":"Project","field":"Owner"}');
    expect(ownerRow.textContent).not.toContain('Catalogue Project');
    // No definition served: the bundle names it, else the object's name.
    expect(screen.getByTestId('user-assigned-work-unreadable').textContent)
      .toBe('console.assignedWork.unreadable {"objects":"Catalogue Leave, no_such_def"}');
  });

  it('reads the counted objects by name, never the whole object registry', async () => {
    let wholeListRead = false;
    const readObjectScope = vi.fn(({ names }: { names: string[] }) => ({
      objects: OBJECTS.filter((o) => names.includes(o.name)),
    }));
    count = vi.fn(async () => ({ ...SUMMARY, unreadable: ['hr_review'] }));
    mount(vi.fn(), {
      getTypeStatus: () => 'idle',
      readObjectScope,
      get objects() { wholeListRead = true; return OBJECTS; },
    });
    const ownerRow = await screen.findByTestId('user-assigned-work-row-showcase_project-owner_id');
    expect(ownerRow.textContent).toContain('console.assignedWork.row {"object":"Project","field":"Owner"}');
    expect(screen.getByTestId('user-assigned-work-unreadable').textContent)
      .toBe('console.assignedWork.unreadable {"objects":"Review"}');
    expect(readObjectScope).toHaveBeenLastCalledWith({
      names: ['hr_review', 'showcase_field_zoo', 'showcase_project'],
      views: false,
    });
    expect(wholeListRead).toBe(false);
  });

  it('a user who holds nothing readable: says so and offers no hand-over', async () => {
    count = vi.fn(async () => ({ userId: USER_ID, objects: [], total: 0, truncated: false, unreadable: [] }));
    mount();
    expect(await screen.findByText('console.assignedWork.none')).toBeTruthy();
    expect(screen.queryByTestId('user-assigned-work-handover')).toBeNull();
  });

  it('a refused count is shown in the panel and the ban stays confirmable', async () => {
    count = vi.fn(async () => { throw new Error('Forbidden'); });
    const resolve = mount();
    expect((await screen.findByTestId('user-assigned-work-count-failed')).textContent)
      .toBe('console.assignedWork.countFailed {"message":"Forbidden"}');
    expect((confirm() as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(confirm());
    await waitFor(() => expect(resolve).toHaveBeenCalledWith({ banReason: undefined }));
  });
});

describe('the ban dialog offers one optional hand-over (objectstack#30205)', () => {
  it('the hand-over button waits for a person to be picked', async () => {
    mount();
    await screen.findByTestId('user-assigned-work-handover');
    const button = screen.getByTestId('user-assigned-work-transfer') as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    await pickTarget('u_kim');
    expect(button.disabled).toBe(false);
  });

  it('a complete hand-over: reports what moved and reads the counts again', async () => {
    transfer = vi.fn(async () => ({
      fromUserId: USER_ID, toUserId: 'u_kim', updated: 5, failed: 0, remaining: 0,
      objects: [{ object: 'showcase_project', field: 'owner_id', updated: 3, failed: 0, failures: [] }],
    }));
    mount();
    await pickTarget('u_kim');
    fireEvent.click(screen.getByTestId('user-assigned-work-transfer'));
    const report = await screen.findByTestId('user-assigned-work-report');
    expect(transfer).toHaveBeenCalledWith(USER_ID, { toUserId: 'u_kim' });
    expect(report.textContent).toContain('console.assignedWork.report {"updated":5,"failed":0,"remaining":0}');
    await waitFor(() => expect(count).toHaveBeenCalledTimes(2));
    expect(screen.getByTestId('user-assigned-work-transfer').textContent).toBe('console.assignedWork.handover');
  });

  it('a partial hand-over: names each failed record with its reason and offers the next batch', async () => {
    transfer = vi.fn(async () => ({
      fromUserId: USER_ID, toUserId: 'u_kim', updated: 2, failed: 1, remaining: 1,
      objects: [{
        object: 'showcase_project', field: 'owner_id', updated: 2, failed: 1,
        failures: [{ id: 'p3', code: 'RECORD_LOCKED', message: 'The record is locked by an approval' }],
      }],
    }));
    mount();
    await pickTarget('u_kim');
    fireEvent.click(screen.getByTestId('user-assigned-work-transfer'));
    const report = await screen.findByTestId('user-assigned-work-report');
    expect(report.textContent).toContain('console.assignedWork.report {"updated":2,"failed":1,"remaining":1}');
    expect(screen.getAllByTestId('user-assigned-work-failure').map((li) => li.textContent)).toEqual([
      'console.assignedWork.failure {"object":"Project","id":"p3","message":"The record is locked by an approval"}',
    ]);
    // Something remains: the next click hands over the next batch.
    expect(screen.getByTestId('user-assigned-work-transfer').textContent).toBe('console.assignedWork.handoverNext');
    fireEvent.click(screen.getByTestId('user-assigned-work-transfer'));
    await waitFor(() => expect(transfer).toHaveBeenCalledTimes(2));
  });

  it('a hand-over to a banned person is refused in the user\'s language, not the server\'s', async () => {
    transfer = vi.fn(async () => {
      throw Object.assign(new Error('User "u_kim" is banned and cannot be assigned new records; pick an active user'), {
        code: 'VALIDATION_ERROR',
        fields: [{ field: 'toUserId', code: 'reference_user_banned' }],
      });
    });
    mount();
    await pickTarget('u_kim');
    fireEvent.click(screen.getByTestId('user-assigned-work-transfer'));
    expect((await screen.findByTestId('user-assigned-work-transfer-refused')).textContent).toBe('console.assignedWork.targetBanned');
    expect(screen.queryByTestId('user-assigned-work-report')).toBeNull();
  });

  it('any other refused hand-over shows the server\'s reason', async () => {
    transfer = vi.fn(async () => { throw new Error('No user has id "u_kim"'); });
    mount();
    await pickTarget('u_kim');
    fireEvent.click(screen.getByTestId('user-assigned-work-transfer'));
    expect((await screen.findByTestId('user-assigned-work-transfer-refused')).textContent)
      .toBe('console.assignedWork.transferRefused {"message":"No user has id \\"u_kim\\""}');
  });

  it('the ban never waits for the hand-over: Confirm stays clickable while one runs, and bans', async () => {
    let finish!: (v: unknown) => void;
    transfer = vi.fn(() => new Promise((r) => { finish = r; }));
    const resolve = mount();
    await pickTarget('u_kim');
    fireEvent.click(screen.getByTestId('user-assigned-work-transfer'));
    await waitFor(() => expect(screen.getByTestId('user-assigned-work-transfer').getAttribute('aria-busy')).toBe('true'));
    expect((confirm() as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(confirm());
    await waitFor(() => expect(resolve).toHaveBeenCalledWith({ banReason: undefined }));
    await act(async () => {
      finish({ fromUserId: USER_ID, toUserId: 'u_kim', updated: 0, failed: 0, remaining: 0, objects: [] });
    });
  });

  it('the panel is not drawn on a dialog without the companion', async () => {
    render(
      <ActionParamDialog state={{ open: true, params: PARAMS, title: 'Unban User', resolve: vi.fn() }} onOpenChange={() => {}} />,
    );
    await screen.findByRole('button', { name: 'actionDialog.confirm' });
    expect(screen.queryByTestId('user-assigned-work')).toBeNull();
    expect(count).not.toHaveBeenCalled();
  });
});

describe('the ban dialog names an AI service account as one, not as a person (objectstack#42367)', () => {
  function mountAgent(agentRow: boolean) {
    const adapter = { getClient: () => ({ security: { assignedWork: { count, transfer } } }) } as any;
    render(
      <AdapterCtx.Provider value={adapter}>
        <MetadataCtx.Provider value={{ objects: OBJECTS } as any}>
          <ActionParamDialog
            state={{
              open: true,
              params: PARAMS,
              title: 'Ban User',
              description: 'Ban this user?',
              resolve: vi.fn(),
              companion: { kind: 'user-assigned-work', userId: USER_ID, ...(agentRow ? { agentRow: true as const } : {}) },
            }}
            onOpenChange={() => {}}
          />
        </MetadataCtx.Provider>
      </AdapterCtx.Provider>,
    );
  }

  it('an agent row says what the ban does to the account, a person row keeps the action\'s description (objectstack#43870)', () => {
    mountAgent(true);
    expect(screen.getByText('console.banDialog.agentDescription')).toBeTruthy();
    expect(screen.queryByText('Ban this user?')).toBeNull();
    cleanup();
    mountAgent(false);
    expect(screen.getByText('Ban this user?')).toBeTruthy();
    expect(screen.queryByText('console.banDialog.agentDescription')).toBeNull();
  });

  it('an agent row draws the account\'s title, and its none and truncated sentences', async () => {
    count = vi.fn(async () => ({ ...SUMMARY, objects: [], total: 0, truncated: true }));
    mountAgent(true);
    const summary = await screen.findByTestId('user-assigned-work-summary');
    const panel = screen.getByTestId('user-assigned-work');
    expect(within(panel).getByRole('heading').textContent).toBe('console.assignedWork.agent.title');
    expect(within(summary).getByText('console.assignedWork.agent.none')).toBeTruthy();
    expect(screen.getByTestId('user-assigned-work-truncated').textContent).toBe('console.assignedWork.agent.truncated');
    expect(panel.textContent).not.toMatch(/console\.assignedWork\.(title|none|truncated)\b/);
  });

  it('an agent row words a failed count as the account\'s', async () => {
    count = vi.fn(async () => { throw new Error('boom'); });
    mountAgent(true);
    await waitFor(() =>
      expect(screen.getByTestId('user-assigned-work-count-failed').textContent)
        .toBe('console.assignedWork.agent.countFailed {"message":"boom"}'),
    );
  });

  it('an agent row that holds records words the count as the account\'s', async () => {
    mountAgent(true);
    await waitFor(() =>
      expect(screen.getByTestId('user-assigned-work-summary').textContent)
        .toContain('console.assignedWork.agent.summary {"total":7,"owned":3,"assigned":4}'),
    );
    expect(screen.getByTestId('user-assigned-work-summary').textContent).not.toMatch(/console\.assignedWork\.summary\b/);
  });

  it('an agent row words the hand-over report as the account\'s', async () => {
    transfer = vi.fn(async () => ({
      fromUserId: USER_ID, toUserId: 'u_kim', updated: 2, failed: 0, remaining: 5,
      objects: [{ object: 'showcase_project', field: 'owner_id', updated: 2, failed: 0, failures: [] }],
    }));
    mountAgent(true);
    await pickTarget('u_kim');
    fireEvent.click(screen.getByTestId('user-assigned-work-transfer'));
    await waitFor(() =>
      expect(screen.getByTestId('user-assigned-work-report').textContent)
        .toContain('console.assignedWork.agent.report {"updated":2,"failed":0,"remaining":5}'),
    );
    expect(screen.getByTestId('user-assigned-work-report').textContent).not.toMatch(/console\.assignedWork\.report\b/);
  });

  it('CONTROL: a person row that holds records, and its hand-over report, keep the person sentences', async () => {
    transfer = vi.fn(async () => ({
      fromUserId: USER_ID, toUserId: 'u_kim', updated: 2, failed: 0, remaining: 5,
      objects: [{ object: 'showcase_project', field: 'owner_id', updated: 2, failed: 0, failures: [] }],
    }));
    mountAgent(false);
    await waitFor(() =>
      expect(screen.getByTestId('user-assigned-work-summary').textContent)
        .toContain('console.assignedWork.summary {"total":7,"owned":3,"assigned":4}'),
    );
    await pickTarget('u_kim');
    fireEvent.click(screen.getByTestId('user-assigned-work-transfer'));
    await waitFor(() =>
      expect(screen.getByTestId('user-assigned-work-report').textContent)
        .toContain('console.assignedWork.report {"updated":2,"failed":0,"remaining":5}'),
    );
  });

  it('CONTROL: a person row draws the person sentences, as before', async () => {
    count = vi.fn(async () => ({ ...SUMMARY, objects: [], total: 0, truncated: true }));
    mountAgent(false);
    const summary = await screen.findByTestId('user-assigned-work-summary');
    expect(within(screen.getByTestId('user-assigned-work')).getByRole('heading').textContent).toBe('console.assignedWork.title');
    expect(within(summary).getByText('console.assignedWork.none')).toBeTruthy();
    expect(screen.getByTestId('user-assigned-work-truncated').textContent).toBe('console.assignedWork.truncated');
  });

  it('every UI locale carries the account\'s sentences, each apart from the person one', () => {
    const locales = Object.entries(builtInLocales as Record<string, any>);
    expect(locales.length).toBeGreaterThan(0);
    for (const [lang, catalog] of locales) {
      const words = catalog?.console?.assignedWork;
      for (const key of ['title', 'loading', 'countFailed', 'noClient', 'none', 'truncated']) {
        expect(typeof words?.agent?.[key], `${lang}.${key}`).toBe('string');
        expect(words.agent[key], `${lang}.${key}`).not.toBe(words[key]);
      }
      expect(words.agent.countFailed, lang).toContain('{{message}}');
    }
  });

  it('every UI locale carries the account\'s count and report sentences, with the person one\'s numbers', () => {
    const locales = Object.entries(builtInLocales as Record<string, any>);
    for (const [lang, catalog] of locales) {
      const words = catalog?.console?.assignedWork;
      for (const [key, slots] of [
        ['summary', ['{{total}}', '{{owned}}', '{{assigned}}']],
        ['report', ['{{updated}}', '{{failed}}', '{{remaining}}']],
      ] as const) {
        expect(typeof words?.agent?.[key], `${lang}.${key}`).toBe('string');
        for (const slot of slots) expect(words.agent[key], `${lang}.${key}`).toContain(slot);
      }
    }
  });

  it('every UI locale carries the account\'s ban description, in its own words', () => {
    const en = (builtInLocales as Record<string, any>).en.console.banDialog.agentDescription;
    for (const [lang, catalog] of Object.entries(builtInLocales as Record<string, any>)) {
      const text = catalog?.console?.banDialog?.agentDescription;
      expect(text, lang).toContain('API');
      if (lang !== 'en') expect(text, lang).not.toBe(en);
    }
  });

  it('no language names the account as a person in its count or report sentence', () => {
    // The person sentences that name a person: zh-Hans / zh-Hant 此人, pt-BR "a pessoa".
    const person: Record<string, RegExp> = { 'zh-Hans': /此人/, 'zh-Hant': /此人/, 'pt-BR': /pessoa/ };
    const locales = builtInLocales as Record<string, any>;
    for (const [lang, word] of Object.entries(person)) {
      const words = locales[lang]?.console?.assignedWork;
      expect(words, lang).toBeTruthy();
      for (const key of ['summary', 'report']) {
        expect(words.agent[key], `${lang}.${key}`).not.toMatch(word);
      }
    }
    // CONTROL: the person sentences still name a person, so the probe can see one.
    expect(locales['zh-Hans'].console.assignedWork.summary).toMatch(/此人/);
    expect(locales['pt-BR'].console.assignedWork.report).toMatch(/pessoa/);
  });
});
