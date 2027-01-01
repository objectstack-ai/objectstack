// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#47493 — a publish that opens a public form asks first: which
 * forms are asked about (`formsGoingLive`), what the question says, and that
 * each batch or chat door publishes nothing until the person agrees. Studio's
 * form editor has its own case in `PublicFormsDesigner.test.tsx`; the list of
 * doors is `publishDoors-47493.test.ts`.
 *
 * Real: the question, the reading and the doors' hooks. Stubbed: the metadata
 * client (the server's layered read) and `sonner`.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { I18nProvider } from '@object-ui/i18n';
import type { DraftReviewItemParsed } from '@objectstack/spec/ai';
// Paid during collection: the doors' sources load these on first use (`check:test-source-alias`).
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@object-ui/i18n/namespaces/studio';

vi.mock('sonner', () => ({
  toast: { warning: vi.fn(), error: vi.fn(), success: vi.fn(), info: vi.fn(), message: vi.fn(), dismiss: vi.fn() },
}));
const held = vi.hoisted(() => ({ client: null as unknown }));
vi.mock('../../views/metadata-admin/useMetadata.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => held.client,
}));

import { formsGoingLive } from '../publicFormGoLive';
import { usePublishAllDrafts } from '../usePublishAllDrafts';
import { useDraftReviewPublish } from '../../console/ai/draftReviewPublish';
import { useStudioPublishAction } from '../../views/studio-design/studioSurfacePublish';

const PKG = 'com.example.visitors';
const PAIR = 'com.example.crm.custom';
const BASE = 'com.example.crm';

const open = (slug: string) => ({ enabled: true, allowAnonymous: true, publicLink: `/forms/${slug}` });
const form = (sharing?: unknown, title = 'Visitor sign-in') => ({ name: 'visit.signin', object: 'visit', title, sections: [], ...(sharing ? { sharing } : {}) });

type Layers = { code?: unknown; effective?: unknown; draft?: unknown };
/** The server: each form's layers by `package/name`, and the pending drafts. */
function server(layers: Record<string, Layers | Error>, drafts: Array<{ type: string; name: string; packageId: string | null }> = []) {
  return {
    layered: vi.fn(async (_type: string, name: string, options: { packageId?: string } = {}) => {
      const answer = layers[`${options.packageId ?? ''}/${name}`];
      if (answer instanceof Error) throw answer;
      return { code: null, overlay: null, effective: null, draft: null, ...answer };
    }),
    listDrafts: vi.fn(async () => drafts),
    list: vi.fn(async () => []),
    get: vi.fn(async () => null),
    getDraft: vi.fn(async () => null),
    reset: vi.fn(async () => ({})),
    publish: vi.fn(async () => ({})),
    publishDraft: vi.fn(async () => ({ success: true })),
    publishPackageDrafts: vi.fn(async () => ({ success: true, outcome: 'published', published: [{}], failed: [] })),
  };
}

const reading = (layers: Record<string, Layers | Error>, draft: Parameters<typeof formsGoingLive>[1][number]) =>
  formsGoingLive(server(layers) as never, [draft]);
const signin = { type: 'form', name: 'visit.signin', packageId: PKG };

afterEach(() => cleanup());

describe('which forms a publish opens (objectstack#47493)', () => {
  it('a first publish, a switched-off form the draft switches on, and a new address are asked about', async () => {
    const at = `${PKG}/visit.signin`;
    const live = [{ name: 'visit.signin', slug: 'visitor', label: 'Visitor sign-in' }];
    expect(await reading({ [at]: { draft: form(open('visitor')) } }, signin)).toEqual(live);
    expect(await reading({ [at]: { draft: form(open('visitor')), effective: form({ ...open('visitor'), enabled: false }) } }, signin)).toEqual(live);
    expect(await reading({ [at]: { draft: form(open('visitor')), effective: form(open('old')) } }, signin)).toEqual(live);
  });

  it('a change to a live form, an internal form, a form drafted off and other types are not', async () => {
    const at = `${PKG}/visit.signin`;
    // `visitor` and `/forms/visitor` are one address, as the routes read them.
    expect(await reading({ [at]: { draft: form({ ...open('visitor'), publicLink: 'visitor' }, 'New title'), effective: form(open('visitor')) } }, signin)).toEqual([]);
    expect(await reading({ [at]: { draft: form() } }, signin)).toEqual([]);
    expect(await reading({ [at]: { draft: form({ ...open('visitor'), enabled: false }) } }, signin)).toEqual([]);
    expect(await reading({}, { type: 'flow', name: 'visit.signin', packageId: PKG })).toEqual([]);
  });

  it("the door's own switches are judged, not the draft's: a form Setup switched off stays off", async () => {
    const layers = { [`${PKG}/visit.signin`]: { draft: form(open('visitor')), effective: form({ ...open('visitor'), enabled: false }) } };
    expect(await reading(layers, { ...signin, switches: { enabled: false, allowAnonymous: true } })).toEqual([]);
  });

  it("over an installed app: the app's own form is the one served now, and one it ships off never opens", async () => {
    const draft = { ...signin, packageId: PAIR };
    const at = `${PAIR}/visit.signin`;
    const base = `${BASE}/visit.signin`;
    expect(await reading({ [at]: { draft: form(open('visitor')) }, [base]: { code: form(open('visitor')), effective: form(open('visitor')) } }, draft)).toEqual([]);
    const off = form({ ...open('visitor'), enabled: false });
    expect(await reading({ [at]: { draft: form(open('visitor')) }, [base]: { code: off, effective: off } }, draft)).toEqual([]);
    // Switched off here, by the customization: the draft opens it again.
    expect(await reading({ [at]: { draft: form(open('visitor')), effective: off, code: form(open('visitor')) } }, draft)).toHaveLength(1);
  });

  it('a form that cannot be read is asked about, as not checked', async () => {
    const unread = [{ name: 'visit.signin', slug: null }];
    expect(await reading({ [`${PKG}/visit.signin`]: new Error('503') }, signin)).toEqual(unread);
    expect(await reading({}, signin)).toEqual(unread);
  });
});

/** Draws one door: its button runs it, and what it answered is kept. */
function door(useDoor: () => { run: () => Promise<unknown>; dialog: React.ReactNode }, language = 'en') {
  const answers: unknown[] = [];
  function Door() {
    const { run, dialog } = useDoor();
    return (
      <>
        <button type="button" onClick={() => void run().then((a) => answers.push(a))}>
          go
        </button>
        {dialog}
      </>
    );
  }
  render(
    <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }} persistLanguage={false}>
      <MemoryRouter>
        <Door />
      </MemoryRouter>
    </I18nProvider>,
  );
  return answers;
}

const t = (key: string) => key;
const noop = () => {};
const row: DraftReviewItemParsed = {
  type: 'form',
  name: 'visit.signin',
  package: PKG,
  version: 'v-1',
  verdict: { publishable: true, refusals: [], advisories: [] },
  verdictRead: 'turn-end',
  review: { changes: '/studio/x', item: '/studio/y' },
};

function useStudioDoor() {
  const [, setPublishing] = React.useState(false);
  const { doPublish, publicFormQuestion } = useStudioPublishAction({
    shellClient: held.client as never,
    packageId: PKG,
    pairId: null,
    draftScope: PKG,
    refreshPending: async () => {},
    locale: 'en' as never,
    heldEdit: null,
    saveBar: { dirty: false } as never,
    setPublishing,
    setPublishRefusals: noop,
    setChangesOpen: noop,
    setPublishNonce: noop,
  });
  return { run: () => doPublish(), dialog: publicFormQuestion };
}
function usePublishAllDoor() {
  const { publishAll, dialog } = usePublishAllDrafts(t as never);
  return { run: () => publishAll(), dialog };
}
function useChatDoor() {
  const { publish, dialog } = useDraftReviewPublish();
  return { run: () => publish(row), dialog };
}

const DOORS = [
  ["Studio's Publish all", useStudioDoor, 'publishPackageDrafts'],
  ["the workbench row and the draft bar's Publish", usePublishAllDoor, 'publishPackageDrafts'],
  ["the chat's draft card", useChatDoor, 'publish'],
] as const;

describe('each door asks before a publish opens a form, and publishes nothing until agreed (objectstack#47493)', () => {
  const drafts = [
    { type: 'form', name: 'visit.signin', packageId: PKG },
    { type: 'flow', name: 'visit_flow', packageId: PKG },
  ];
  beforeEach(() => vi.clearAllMocks());

  for (const [title, useDoor, call] of DOORS) {
    it(`${title}: cancel publishes nothing; agreeing publishes once`, async () => {
      const user = userEvent.setup();
      const client = server({ [`${PKG}/visit.signin`]: { draft: form(open('visitor')) } }, drafts);
      held.client = client;
      const answers = door(useDoor);

      await user.click(screen.getByText('go'));
      const question = await screen.findByTestId('public-form-live-question');
      expect(question).toHaveTextContent('Visitor sign-in');
      expect(question).toHaveTextContent('without signing in');
      expect(screen.getByTestId('public-form-live-question-address')).toHaveTextContent(`${window.location.origin}/f/visitor`);
      expect(client[call]).not.toHaveBeenCalled();
      await user.click(screen.getByTestId('public-form-live-question-cancel'));
      await waitFor(() => expect(answers).toHaveLength(1));
      expect(client[call]).not.toHaveBeenCalled();

      await user.click(screen.getByText('go'));
      await user.click(await screen.findByTestId('public-form-live-question-publish'));
      await waitFor(() => expect(answers).toHaveLength(2));
      expect(client[call]).toHaveBeenCalledTimes(1);
    });

    it(`${title}: a change to a form already live publishes without a question`, async () => {
      const user = userEvent.setup();
      const client = server({ [`${PKG}/visit.signin`]: { draft: form(open('visitor'), 'New title'), effective: form(open('visitor')) } }, drafts);
      held.client = client;
      const answers = door(useDoor);
      await user.click(screen.getByText('go'));
      await waitFor(() => expect(answers).toHaveLength(1));
      expect(client[call]).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId('public-form-live-question')).toBeNull();
    });
  }

  it('Escape is a no, and a form that could not be read is named without an address', async () => {
    const user = userEvent.setup();
    const client = server({ [`${PKG}/visit.signin`]: new Error('503') }, drafts);
    held.client = client;
    const answers = door(usePublishAllDoor);
    await user.click(screen.getByText('go'));
    await waitFor(() => expect(screen.getByTestId('public-form-live-question-unread')).toHaveTextContent('Could not check: signin.'));
    expect(screen.queryByTestId('public-form-live-question-address')).toBeNull();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(answers).toEqual([{ ok: false, attempted: 0 }]));
    expect(client.publishPackageDrafts).not.toHaveBeenCalled();
  });

  it('leaving the page with the question open publishes nothing', async () => {
    const user = userEvent.setup();
    const client = server({ [`${PKG}/visit.signin`]: { draft: form(open('visitor')) } }, drafts);
    held.client = client;
    const answers = door(useChatDoor);
    await user.click(screen.getByText('go'));
    await screen.findByTestId('public-form-live-question');
    await act(async () => cleanup());
    await waitFor(() => expect(answers).toEqual([{ kind: 'cancelled' }]));
    expect(client.publish).not.toHaveBeenCalled();
  });

  it('asks in the console language', async () => {
    const user = userEvent.setup();
    held.client = server({ [`${PKG}/visit.signin`]: { draft: form(open('visitor'), '访客自助登记') } }, drafts);
    door(useChatDoor, 'zh');
    await user.click(screen.getByText('go'));
    const question = await screen.findByTestId('public-form-live-question');
    expect(question).toHaveTextContent('发布「访客自助登记」？');
    expect(question).toHaveTextContent('不用登录就能提交');
    expect(screen.getByTestId('public-form-live-question-publish')).toHaveTextContent('发布并上线');
  });
});
