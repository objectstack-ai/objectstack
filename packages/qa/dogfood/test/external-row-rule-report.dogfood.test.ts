// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The boot report of the objects a portal shows nothing of
 * (`plugin-security`'s `external-row-rule-report.ts`), over a real database
 * that a second boot reads: who holds what comes from the stored memberships,
 * assignments and grants, resolved as a request is.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { afterBootSettled, type PluginContext } from '@objectstack/core';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import {
  DETAIL,
  MASTER,
  OWNED,
  UNOWNED,
  addPerson,
  allRecordsSet,
  externalUnownedSecurity,
  externalUnownedStack,
  objectName,
  plainSet,
  recipeSet,
} from './fixtures/external-unowned-rows-fixture.js';

let dir: string;
let stack: VerifyStack | undefined;

/** Boot over the same file and answer what the report said. */
async function reportOfBoot(): Promise<Array<{ message: string; objects: string[] }>> {
  await stack?.stop();
  const said: Array<{ message: string; objects: string[] }> = [];
  let context!: PluginContext;
  const recorder = {
    name: 'dogfood.log-recorder',
    version: '1.0.0',
    async init(ctx: PluginContext) {
      context = ctx;
      vi.spyOn(ctx.logger, 'warn').mockImplementation((message: string, meta?: Record<string, unknown>) => {
        if (message.includes('external members')) said.push({ message, objects: (meta?.objects ?? []) as string[] });
      });
    },
  };
  stack = await bootStack(externalUnownedStack as never, {
    databaseFile: join(dir, 'portal.db'),
    security: externalUnownedSecurity(),
    extraPlugins: [recorder],
  });
  await afterBootSettled(context);
  return said;
}

beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'external-row-rule-report-')); });
afterAll(async () => {
  await stack?.stop();
  rmSync(dir, { recursive: true, force: true });
});

describe('the boot report of an external member who holds read and no row rule', () => {
  it('says nothing until an external member holds such a grant, and then names each object once', async () => {
    expect(await reportOfBoot()).toEqual([]);

    // A member with the same grant opens no portal, and neither does an
    // external member with all-records access.
    await stack!.signIn();
    await addPerson(stack!, 'Inside', 'member', plainSet);
    await addPerson(stack!, 'Everything', 'external', allRecordsSet);
    expect(await reportOfBoot()).toEqual([]);

    // The recipe set carries a rule for one of the two objects it grants.
    await addPerson(stack!, 'Portal', 'external', recipeSet);
    expect((await reportOfBoot()).map((said) => said.objects)).toEqual([[objectName('public_read', 'none')]]);

    await addPerson(stack!, 'Partner', 'external', plainSet);
    const [said, ...rest] = await reportOfBoot();
    expect(rest).toEqual([]);
    expect(said.objects).toEqual([...UNOWNED.map((o) => o.name), MASTER].sort());
    expect(said.objects).not.toContain(OWNED);
    expect(said.objects).not.toContain(DETAIL);
    expect(said.message).toContain(`'${MASTER}' (granted by '${plainSet.name}')`);
    expect(said.message).toContain(`'${objectName('public_read', 'none')}' (granted by '${plainSet.name}', '${recipeSet.name}')`);
    expect(said.message).toContain("using: '1 == 1'");
  }, 240_000);
});
