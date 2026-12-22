// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The transaction example on `content/docs/api/error-handling-server.mdx`
 * (section 6) runs as the page shows it once the build has lowered it into a
 * sandboxed hook body.
 *
 * It did not: `os validate` passed it, `os build` lowered it with `(tx)` kept
 * and inferred the right capabilities, and the sandbox then called the callback
 * with no argument, so creating the record answered a bare 500. Each half had
 * tests of its own; nothing ran the text an author copies.
 *
 * So the example is read from the page rather than repeated here, lowered by
 * the extractor `os build` uses, and fired by a real `ObjectQL` write on SQLite
 * through the real QuickJS runner.
 */

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import ts from 'typescript';
import { ObjectQL, bindHooksToEngine } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { QuickJSScriptRunner, hookBodyRunnerFactory } from '@objectstack/runtime';
import { extractHookBody } from '../src/utils/extract-hook-body.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const PAGE = resolve(HERE, '../../..', 'content/docs/api/error-handling-server.mdx');
const HEADING = '## 6. Transaction Rollback on Error';

/** The section's one code block, evaluated as the module it is. */
function documentedHook(): { name: string; object: string; events: string[]; handler: (...a: unknown[]) => unknown } {
  const page = readFileSync(PAGE, 'utf8');
  const start = page.indexOf(HEADING);
  expect(start, `the page has a "${HEADING}" section`).toBeGreaterThanOrEqual(0);
  const section = page.slice(start, page.indexOf('\n## ', start + HEADING.length));
  const blocks = [...section.matchAll(/```typescript\n([\s\S]*?)```/g)].map((m) => m[1]!);
  expect(blocks, 'the section carries one example').toHaveLength(1);
  const js = ts.transpileModule(blocks[0]!, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exported: Record<string, any> = {};
  new Function('exports', js)(exported);
  const hooks = Object.values(exported);
  expect(hooks, 'the example exports one hook').toHaveLength(1);
  return hooks[0];
}

/** A write by the system in one organization, which the objects' own scope requires. */
const SYS = { context: { isSystem: true, tenantId: 'org_docs' } } as const;

let engine: ObjectQL | undefined;
afterEach(async () => {
  await engine?.destroy();
  engine = undefined;
});

async function bootWithDocumentedHook() {
  const { handler, ...hook } = documentedHook();
  const { source, capabilities } = extractHookBody(handler, `hook '${hook.name}'`);
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  engine = new ObjectQL();
  engine.registerDriver(driver as any, true);
  await engine.init();
  engine.registry.registerObject({
    name: 'project',
    fields: { name: { type: 'text' }, task_count: { type: 'number' } },
  } as any);
  engine.registry.registerObject({
    name: 'task',
    fields: { title: { type: 'text' }, status: { type: 'text' }, project: { type: 'lookup', reference: 'project' } },
  } as any);
  await driver.initObjects(['project', 'task'].map((name) => engine!.registry.getObject(name)) as any);
  engine.setDefaultBodyRunner(hookBodyRunnerFactory(new QuickJSScriptRunner(), { ql: engine, appId: 'docs' }));
  bindHooksToEngine(engine, [{ ...hook, body: { language: 'js', source, capabilities } } as any], { packageId: 'docs' });
  return { engine, source, capabilities };
}

describe('error-handling-server.mdx section 6, built into a hook body', () => {
  it('creates the project, its tasks and the count, writing through the callback argument', async () => {
    const { engine, source, capabilities } = await bootWithDocumentedHook();
    // Precondition: the form under test is the one that takes the argument.
    expect(source).toMatch(/\.transaction\(async \((\w+)\) => \{[\s\S]*\1\.object\(/);
    expect([...capabilities].sort()).toEqual(['api.transaction', 'api.write']);

    const project: any = await engine.insert('project', { name: 'Apollo' }, SYS);

    const tasks = (await engine.find('task', SYS)) as any[];
    expect(tasks.map((t) => t.title).sort()).toEqual(['Design review', 'Project kickoff', 'Requirements gathering']);
    expect(new Set(tasks.map((t) => t.project))).toEqual(new Set([project.id]));
    const stored: any = await engine.findOne('project', { where: { id: project.id }, ...SYS });
    expect(stored.task_count).toBe(3);
  }, 30_000);

  it('rolls everything back when a write inside the callback fails', async () => {
    const { engine } = await bootWithDocumentedHook();
    let seen = 0;
    engine.registerHook('beforeInsert', async (ctx: any) => {
      if (ctx.object !== 'task') return;
      seen += 1;
      if (seen === 3) throw new Error('no third task');
    }, { packageId: 'docs' } as any);

    await expect(engine.insert('project', { name: 'Apollo' }, SYS)).rejects.toThrow('no third task');

    // Precondition: two tasks were written before the third failed.
    expect(seen).toBe(3);
    expect(await engine.find('task', SYS)).toEqual([]);
    expect(await engine.find('project', SYS)).toEqual([]);
  }, 30_000);
});
