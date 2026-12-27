// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The built-in Workbench app (工作台, `@objectstack/workbench`), proven on the
// served showcase stack with the Workbench package registered the way the
// stock boot loops register it.
//
// The Workbench is an ordinary platform app every environment receives, NOT a
// kernel package: project scope, no protection lock. So, end to end:
//   1. every signed-in person is offered it (`/me/apps`) by default, and its
//      menu serves the platform's own home, approvals, tasks and notes;
//   2. a permission set may hide it, for some people or for everyone — a
//      customer who does not want it hides it — and it hides for that person
//      only. Hiding is a launcher matter: a direct link still opens the app
//      (the same contract every `tabPermissions: hidden` app has);
//   3. an administrator customizes it through its ADR-0146 `.custom` pair (a
//      kernel package gets no pair), and every person is served the
//      customized menu.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { type VerifyStack } from '@objectstack/verify';
import { SecurityPlugin } from '@objectstack/plugin-security';
import { createWorkbenchAppPlugin, WORKBENCH_APP_PACKAGE_ID } from '@objectstack/workbench';
import { bootShowcase } from './showcase-boot.js';
import { declaredOverride, ensurePair, inPair, pairOf } from './customization-pair.js';

const SYS = { isSystem: true } as const;
/** The writable package this file's permission sets are created in. */
const SHOWCASE_PAIR = 'com.example.showcase.custom';

/** The app names `/me/apps` offers this caller. */
async function offered(stack: VerifyStack, token: string): Promise<string[]> {
  const r = await stack.apiAs(token, 'GET', '/me/apps');
  expect(r.status).toBe(200);
  return (((await r.json()) as { apps?: Array<{ name?: string }> })?.apps ?? []).map((a) => String(a?.name));
}

/** The served Workbench app document (`GET /meta/app/workbench`), envelope unwrapped. */
async function servedWorkbench(stack: VerifyStack, token: string): Promise<any> {
  const r = await stack.apiAs(token, 'GET', '/meta/app/workbench');
  expect(r.status, await r.clone().text()).toBe(200);
  const body: any = await r.json();
  const doc = body?.data ?? body?.item ?? body;
  return doc?.item ?? doc;
}

describe('the built-in Workbench app on a served stack', () => {
  let stack: VerifyStack;
  let ql: any;
  let adminTok: string;
  let memberTok: string;

  beforeAll(async () => {
    stack = await bootShowcase({ security: new SecurityPlugin(), extraPlugins: [createWorkbenchAppPlugin()] });
    adminTok = await stack.signIn();
    await ensurePair(stack, adminTok, 'com.example.showcase');
    memberTok = await stack.signUp('workbench-member@verify.test');
    ql = await stack.kernel.getServiceAsync('objectql');
  }, 120_000);

  afterAll(async () => {
    await stack?.stop();
  });

  it('every signed-in person is offered it, and its menu opens the platform home, approvals, tasks, notes and people', async () => {
    expect(await offered(stack, memberTok), 'a plain member is offered the Workbench').toContain('workbench');
    expect(await offered(stack, adminTok), 'the admin is offered the Workbench').toContain('workbench');

    const app = await servedWorkbench(stack, memberTok);
    const byId = new Map<string, any>((app?.navigation ?? []).map((item: any) => [item.id, item]));
    expect(byId.get('nav_workbench_home')).toMatchObject({ type: 'component', componentRef: 'workbench:home' });
    // The showcase requires `approvals`, so the service-gated item is served.
    expect(byId.get('nav_workbench_approvals')).toMatchObject({ type: 'component', componentRef: 'approvals:inbox' });
    expect(byId.get('nav_workbench_tasks')).toMatchObject({ type: 'object', objectName: 'sys_task', viewName: 'assigned_to_me' });
    expect(byId.get('nav_workbench_notes')).toMatchObject({ type: 'object', objectName: 'sys_note', viewName: 'mine' });
    expect(byId.get('nav_workbench_people')).toMatchObject({ type: 'component', componentRef: 'workbench:people' });
  });

  it('a permission set may hide it, for that person only', async () => {
    const hiddenTok = await stack.signUp('workbench-hidden@verify.test');
    const hiddenUser = await ql.findOne('sys_user', { where: { email: 'workbench-hidden@verify.test' }, context: SYS });
    expect(hiddenUser?.id, 'dedicated probe member resolved').toBeTruthy();
    expect(await offered(stack, hiddenTok), 'control: offered before any hide').toContain('workbench');

    const hideSet = await stack.apiAs(adminTok, 'PUT', `/meta/permission/workbench_probe_hide?package=${SHOWCASE_PAIR}`, {
      name: 'workbench_probe_hide',
      label: 'Workbench probe — hide the Workbench',
      objects: {},
      tabPermissions: { workbench: 'hidden' },
    });
    expect(hideSet.status, 'set authored through the metadata door').toBeLessThan(300);
    await ql.insert('sys_user_permission_set', { user_id: hiddenUser.id, permission_set: 'workbench_probe_hide' }, { context: SYS });

    expect(await offered(stack, hiddenTok), 'the hiding set takes it out of this person\'s launchers').not.toContain('workbench');
    expect(await offered(stack, memberTok), 'other people keep it').toContain('workbench');

    // Hidden is not forbidden: a direct link still opens the app for that person.
    const direct = await servedWorkbench(stack, hiddenTok);
    expect(direct?.name, 'a direct read still serves the app to the hidden person').toBe('workbench');
  });

  it('an administrator customizes it through its .custom pair, and people are served the customized menu', async () => {
    // A kernel (system-scope) package would get no pair here.
    expect(await ensurePair(stack, adminTok, WORKBENCH_APP_PACKAGE_ID)).toBe(pairOf(WORKBENCH_APP_PACKAGE_ID));

    const base = await servedWorkbench(stack, adminTok);
    const body: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(base as Record<string, unknown>)) {
      if (!k.startsWith('_')) body[k] = v;
    }
    const navigation = ((body.navigation as any[]) ?? []).map((item) =>
      item.id === 'nav_workbench_notes' ? { ...item, label: 'Team Notes' } : item,
    );
    const put = await stack.apiAs(
      adminTok,
      'PUT',
      inPair('/meta/app/workbench', WORKBENCH_APP_PACKAGE_ID),
      declaredOverride({ ...body, label: 'Our Workbench', navigation }, WORKBENCH_APP_PACKAGE_ID, String(base?.version ?? '1.0.0')),
    );
    expect(put.status, await put.clone().text()).toBeLessThan(300);

    const served = await servedWorkbench(stack, memberTok);
    expect(served?.label, 'the member is served the customized app').toBe('Our Workbench');
    const notes = (served?.navigation ?? []).find((item: any) => item.id === 'nav_workbench_notes');
    expect(notes?.label).toBe('Team Notes');
    expect(await offered(stack, memberTok), 'still offered under its own name').toContain('workbench');
  });
});
