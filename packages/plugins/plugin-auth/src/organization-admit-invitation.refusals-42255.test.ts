// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The admit door's refusals about the invitation itself (not pending, expired,
 * several teams, already a member) each carry a `userMessage` in the request's
 * language, naming the buttons as that language's Console labels them, while
 * `status`, `code` and the English `message` stay as they were.
 *
 * The labels are read from the platform packs, so a renamed button turns this
 * red instead of leaving the sentence pointing at a button nobody has.
 */

import { describe, it, expect, vi } from 'vitest';
import { SetupAppTranslations } from '@objectstack/platform-objects/apps';
import { ADMIT_INVITATION_MESSAGES, runOrganizationAdmitInvitation } from './organization-admit-invitation.js';

const HOUR = 3_600_000;
const PENDING = {
  id: 'inv_1', email: 'a@example.com', status: 'pending', organizationId: 'org_1', role: 'member',
  expiresAt: new Date(Date.now() + HOUR),
};
type Row = Record<string, unknown> | null;

/** One request at the door. `reads` answers each read of the row in turn; `claim: false` loses the race. */
async function admit(
  language: string | undefined,
  { reads = [PENDING], claim = true, addMember = vi.fn(async () => ({ id: 'mem_1' })) }:
  { reads?: Row[]; claim?: boolean; addMember?: ReturnType<typeof vi.fn> } = {},
) {
  const findOne = vi.fn(async () => reads[Math.min(findOne.mock.calls.length, reads.length) - 1] ?? null);
  const out = await runOrganizationAdmitInvitation(
    {
      getAuthApi: async () => ({ addMember }),
      getAuthContext: async () => ({
        adapter: { findOne, incrementOne: vi.fn(async (args: any) => (claim ? { ...PENDING, ...args.set } : null)) },
        internalAdapter: { findUserByEmail: vi.fn(async () => ({ user: { id: 'usr_1' } })) },
        options: { plugins: [{ id: 'organization', options: { organizationHooks: { afterAcceptInvitation: vi.fn() } } }] },
      }),
    },
    new Request('http://localhost:3000/api/v1/auth/organization/admit-invitation', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(language ? { 'accept-language': language } : {}) },
      body: JSON.stringify({ invitationId: 'inv_1' }),
    }),
  );
  return { status: out.status, ...(out.body as { error: { code: string; message: string; userMessage?: string } }).error };
}

const alreadyMember = (language?: string) => admit(language, {
  addMember: vi.fn(async () => {
    throw Object.assign(new Error('x'), {
      statusCode: 400,
      body: { code: 'USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION', message: 'User is already a member of this organization' },
    });
  }),
});
const withStatus = (status: string) => (language?: string) => admit(language, { reads: [{ ...PENDING, status }] });
const lostRace = (now: Row) => (language?: string) => admit(language, { reads: [PENDING, now], claim: false });

/** Every shipped pack, by the language tag its Console sends. */
const LANGUAGES = Object.keys(SetupAppTranslations);

/** The label a pack gives an action, wherever the Console offers it. */
const label = (language: string, object: string, action: string): string => {
  const said = (SetupAppTranslations as any)[language]?.objects?.[object]?._actions?.[action]?.label;
  expect(said, `${language} has no label for ${object}.${action}`).toBeTruthy();
  return said;
};
const INVITE = ['sys_invitation', 'invite_user'] as const;
const RESEND = ['sys_invitation', 'resend_invitation'] as const;
const DIRECT = ['sys_invitation', 'admit_invitation'] as const;
const CANCEL = ['sys_invitation', 'cancel_invitation'] as const;
const ADD_MEMBER = ['sys_member', 'add_member'] as const;

const CONFLICT = { status: 409, code: 'RESOURCE_CONFLICT' };
const notPending = (word: string) => ADMIT_INVITATION_MESSAGES.notPending(word);

interface Case {
  name: string;
  ask: (language?: string) => ReturnType<typeof admit>;
  answers: { status: number; code: string; message: string };
  buttons: ReadonlyArray<readonly [string, string]>;
  zh: RegExp;
}

const CASES: Case[] = [
  { name: 'notPending: accepted', ask: withStatus('accepted'), answers: { ...CONFLICT, message: notPending('accepted') }, buttons: [], zh: /^这份邀请已被接受/ },
  { name: 'notPending: declined', ask: withStatus('rejected'), answers: { ...CONFLICT, message: notPending('rejected') }, buttons: [INVITE], zh: /^对方已拒绝这份邀请/ },
  { name: 'notPending: canceled', ask: withStatus('canceled'), answers: { ...CONFLICT, message: notPending('canceled') }, buttons: [INVITE], zh: /^这份邀请已取消/ },
  { name: 'notPending: marked expired', ask: withStatus('expired'), answers: { ...CONFLICT, message: notPending('expired') }, buttons: [RESEND, DIRECT], zh: /^这份邀请已过期/ },
  { name: 'notPending: lost race, accepted meanwhile', ask: lostRace({ ...PENDING, status: 'accepted' }), answers: { ...CONFLICT, message: notPending('accepted') }, buttons: [], zh: /^这份邀请已被接受/ },
  { name: 'notPending: lost race, row gone', ask: lostRace(null), answers: { ...CONFLICT, message: notPending('gone') }, buttons: [INVITE], zh: /^这份邀请已不存在/ },
  { name: 'notPending: lost race, set back to pending', ask: lostRace(PENDING), answers: { ...CONFLICT, message: notPending('pending') }, buttons: [], zh: /请刷新页面后重试。$/ },
  {
    name: 'expired',
    ask: (language) => admit(language, { reads: [{ ...PENDING, expiresAt: new Date(Date.now() - HOUR) }] }),
    answers: { ...CONFLICT, message: ADMIT_INVITATION_MESSAGES.expired },
    buttons: [RESEND, DIRECT],
    zh: /^这份邀请已过期/,
  },
  {
    name: 'severalTeams',
    ask: (language) => admit(language, { reads: [{ ...PENDING, teamId: 'team_a,team_b' }] }),
    answers: { ...CONFLICT, message: ADMIT_INVITATION_MESSAGES.severalTeams },
    buttons: [ADD_MEMBER],
    zh: /^这份邀请指定了多个团队/,
  },
  {
    name: 'alreadyMember',
    ask: alreadyMember,
    answers: { status: 400, code: 'USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION', message: ADMIT_INVITATION_MESSAGES.alreadyMember },
    buttons: [CANCEL],
    zh: /^这份邀请所邀请的人已经是本组织的成员/,
  },
];

describe('admit-invitation refusals carry the administrator\u2019s sentence', () => {
  it('the packs the sentences are checked against are the eleven the Console ships', () => {
    expect([...LANGUAGES].sort()).toEqual(['ar', 'de', 'en', 'es-ES', 'fr', 'ja-JP', 'ko', 'pt-BR', 'ru', 'zh-CN', 'zh-Hant']);
  });

  describe.each(CASES)('$name', ({ ask, answers, buttons, zh }) => {
    it('zh-CN: a Chinese userMessage; status, code and English message unchanged, and no other member', async () => {
      const { userMessage, ...rest } = await ask('zh-CN');
      expect(rest).toEqual(answers);
      expect(userMessage).toMatch(zh);
    });

    it('every shipped language has its own sentence, naming the buttons by that language\u2019s labels and printing no status word or code', async () => {
      const said = new Set<string>();
      for (const language of LANGUAGES) {
        const { userMessage, ...rest } = await ask(language);
        expect(rest, language).toEqual(answers);
        expect(userMessage, language).toBeTruthy();
        for (const [object, action] of buttons) expect(userMessage, language).toContain(label(language, object, action));
        expect(userMessage, language).not.toMatch(/\(it is|inv_1|org_1|[A-Z]{2,}_|sys_/);
        if (language !== 'en') expect(userMessage, language).not.toMatch(/\b(accepted|rejected|canceled|expired|pending|gone)\b/);
        said.add(userMessage!);
      }
      expect(said.size).toBe(LANGUAGES.length);
    });

    it('no language named, or one the door does not write: the English sentence', async () => {
      const english = (await ask('en')).userMessage;
      expect(english).toBeTruthy();
      expect((await ask()).userMessage).toBe(english);
      expect((await ask('nl-NL')).userMessage).toBe(english);
    });
  });
});
