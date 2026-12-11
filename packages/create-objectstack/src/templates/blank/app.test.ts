import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import config from './objectstack.config.js';
import * as apps from './src/apps/index.js';

// Boots THIS app (its objects, its plugins, the services it requires) on the
// real ObjectStack engine, in this process, with an in-memory database and no
// server port, then asserts on what the engine does. Nothing is mocked: a
// write through `stack.hooks.run` takes the same path as a write over the REST
// API, through validation, the permission checks and every hook the app binds,
// and `stack.apiAs` calls the same HTTP routes the Console calls.
//
// The same handle runs a flow (`stack.flows.run`), an action
// (`stack.actions.run`), a validation pass without writing (`stack.validate`),
// seeds fixtures (`stack.seed`) and reads rows as a given user (`stack.rows`).
// The README of `@objectstack/verify` (in node_modules) documents each one.
//
// Address an object you add by the definition it is imported as
// (`Invoice.name`), never by a typed-out string: its name carries this
// project's namespace.
describe('the app boots, with tasks and notes in its menu', () => {
  let stack: VerifyStack;
  let admin: string;

  beforeAll(async () => {
    stack = await bootStack(config);
    // The development admin the stack seeds: a bearer token to act as.
    admin = await stack.signIn();
  });

  afterAll(async () => {
    await stack?.stop();
  });

  it('the menu lists tasks and notes', async () => {
    // Read the app the way the Console does, from the booted stack. Tasks and
    // notes are the platform's own objects, not this project's.
    const app = Object.values(apps)[0];
    const res = await stack.apiAs(admin, 'GET', `/meta/app/${app.name}`);
    expect(res.status).toBe(200);
    // The answer wraps the app as `item`, inside a `data` envelope or without one.
    const body = await res.json();
    const envelope = body?.data ?? body;
    const served = envelope?.item ?? envelope;
    const entries = (served?.navigation ?? []).map((n: { objectName?: string }) => n.objectName);
    expect(entries).toEqual(['sys_task', 'sys_note']);
  });
});
