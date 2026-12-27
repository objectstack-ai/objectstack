// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [ADR-0146 D3; ruling 7652307414, Q2] A customization cannot add fields to an
// object a kernel package owns.
//
// Users and Organizations take fields from the organization customization
// package only (`organization-customization-added-fields.dogfood.test.ts`), and
// no other kernel object takes any. The `object_extension`
// doors judged an extension against the written package's dependency closure,
// which holds every platform object, so any installed app's `.custom` pair
// could add a column to `sys_user`: measured on this stack before the change,
// the draft saved 200, the publish answered 200, the column was created and a
// value was stored. The save, publish and restore gate now refuses an
// extension of an object whose owning package declares manifest scope
// `system` or `cloud`.
//
// Proven here on the served showcase stack, with the real security plugin, by
// the calls Studio's object page makes:
//
//   ⭐ an extension of `sys_user` saved into an app's pair is refused,
//      `400 VALIDATION_ERROR`, as a draft and as a direct save, with a
//      sentence naming the kernel object, its package and the way out; the
//      served user object carries no new field;
//   ⭐ CONTROL: the same pair still adds a field to a task — Tasks and Notes is
//      a business package the platform delivers (scope `project`);
//   ⭐ CONTROL: a package shipped as code still extends a kernel object at boot
//      — plugin-auth's `objectExtensions` entry on `sys_sso_provider` is served.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { type VerifyStack } from '@objectstack/verify';
import { SecurityPlugin } from '@objectstack/plugin-security';
import { bootShowcase } from './showcase-boot.js';
import { ensurePair, inPair, pairOf } from './customization-pair.js';

const SHOWCASE = 'com.example.showcase';
const PAIR = pairOf(SHOWCASE);
const AUTH = 'com.objectstack.plugin-auth';
const USER = 'sys_user';
const TASK = 'sys_task';
const FIELD = 'nickname__c';
const USER_EXTENSION = { extend: USER, fields: { [FIELD]: { type: 'text', label: 'Nickname' } } };
const TASK_EXTENSION = { extend: TASK, fields: { deal_stage__c: { type: 'text', label: 'Deal stage' } } };

type Answer = { status: number; body: any };

const servedObject = (answer: Answer) => answer.body?.item ?? answer.body?.data?.item ?? answer.body?.data ?? answer.body;
const errorOf = (answer: Answer) => answer.body?.error?.message ?? answer.body?.error ?? answer.body?.message;
const codeOf = (answer: Answer) => answer.body?.error?.code ?? answer.body?.code;

describe('[ADR-0146 D3] dogfood: a customization cannot add fields to a kernel object', () => {
  let stack: VerifyStack;
  let adminTok: string;
  const answers: Record<string, Answer> = {};

  async function call(method: string, path: string, body?: unknown): Promise<Answer> {
    const res = await stack.apiAs(adminTok, method, path, body);
    return { status: res.status, body: await res.json().catch(() => null) };
  }

  beforeAll(async () => {
    stack = await bootShowcase({ security: new SecurityPlugin() });
    adminTok = await stack.signIn();
    await ensurePair(stack, adminTok, SHOWCASE);

    answers.userDraft = await call('PUT', inPair(`/meta/object_extension/${USER}?mode=draft&surface=studio`, SHOWCASE), USER_EXTENSION);
    answers.userDirect = await call('PUT', inPair(`/meta/object_extension/${USER}`, SHOWCASE), USER_EXTENSION);
    answers.userServed = await call('GET', `/meta/object/${USER}`);

    const taskDraft = await call('PUT', inPair(`/meta/object_extension/${TASK}?mode=draft&surface=studio`, SHOWCASE), TASK_EXTENSION);
    answers.taskDraft = taskDraft;
    answers.taskPublished = await call('POST', inPair(`/meta/object_extension/${TASK}/publish`, SHOWCASE), {
      draftVersion: taskDraft.body?.version,
    });
    answers.taskServed = await call('GET', `/meta/object/${TASK}`);

    answers.ssoServed = await call('GET', '/meta/object/sys_sso_provider');
  }, 240_000);

  afterAll(async () => {
    await stack?.stop();
  });

  it('an extension of a kernel object is refused 400 VALIDATION_ERROR, as a draft and as a direct save, naming the rule', () => {
    for (const key of ['userDraft', 'userDirect'] as const) {
      const answer = answers[key];
      expect(answer.status, `${key}: ${JSON.stringify(answer.body)}`).toBe(400);
      expect(codeOf(answer), key).toBe('VALIDATION_ERROR');
      expect(String(errorOf(answer)), key).toContain(
        `Object extension '${USER}' in package '${PAIR}': object '${USER}' is a kernel object (package '${AUTH}', `
        + `scope 'system'), which takes fields and rules from package 'com.objectstack.organization-customization' only. Save it there,`,
      );
    }
    // Nothing reached the served object.
    expect(answers.userServed.status).toBe(200);
    expect(Object.keys(servedObject(answers.userServed)?.fields ?? {})).not.toContain(FIELD);
  });

  it('CONTROL: the same pair still adds a field to a task, whose package the platform delivers as a business package', () => {
    expect(answers.taskDraft.status, JSON.stringify(answers.taskDraft.body)).toBe(200);
    expect(answers.taskPublished.status, JSON.stringify(answers.taskPublished.body)).toBe(200);
    expect(servedObject(answers.taskServed)?.fields?.deal_stage__c).toMatchObject({ type: 'text', label: 'Deal stage' });
  });

  it('CONTROL: a package shipped as code still extends a kernel object at boot (plugin-auth on sys_sso_provider)', () => {
    expect(answers.ssoServed.status, JSON.stringify(answers.ssoServed.body).slice(0, 300)).toBe(200);
    expect(Object.keys(servedObject(answers.ssoServed)?.fields ?? {})).toContain('oidc_client_secret');
  });
});
