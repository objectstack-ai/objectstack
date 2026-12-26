// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { afterAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bundledBodyProblems } from './bundle-handlers.js';
import { loadConfig } from './config.js';
import { checkHandlerTypes } from './typecheck-handlers.js';

const TMP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'tmp');
const roots: string[] = [];
afterAll(() => {
  for (const dir of roots) fs.rmSync(dir, { recursive: true, force: true });
});

/**
 * Every case runs the real type check, three of them twice, and one check reads
 * the spec's built declarations: 1.3 to 2.2 s on an idle four-core box, 1.9 to
 * 3.6 s beside four busy processes, where the slowest case of two took 6.5 s.
 * Loading the app is at most 0.2 s of that, so the 5 s default cuts the work short.
 */
const CASE_TIMEOUT_MS = 60_000;

type Files = Record<string, string>;
const TYPES = "import type { BatchHookContext, HookContext } from '@objectstack/spec/data';\n"
  + "import type { ActionContext } from '@objectstack/spec/ui';\n"
  + "import type { JobContext } from '@objectstack/spec/system';\n";

/** Load an app whose `src/logic/code.ts` holds `code` (from line 4 on), and check what it bundled. */
async function check(code: string, definitions: string, others: Files = {}) {
  fs.mkdirSync(TMP_ROOT, { recursive: true });
  const dir = fs.mkdtempSync(path.join(TMP_ROOT, 'types-'));
  roots.push(dir);
  const files: Files = {
    'src/logic/code.ts': TYPES + code,
    'objectstack.config.ts': `import * as code from './src/logic/code.js';\nexport default { ${definitions} };\n`,
    ...others,
  };
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  const { absolutePath, handlerBundling } = await loadConfig(path.join(dir, 'objectstack.config.ts'));
  expect(handlerBundling.refusals).toEqual([]);
  const { refusals, note } = checkHandlerTypes(absolutePath, handlerBundling.bundled);
  return { messages: refusals.map((r) => r.message), note, bundled: handlerBundling.bundled };
}

const hook = (name: string, capabilities = '[]', object = "'app_move'", events = "['beforeUpdate']"): string =>
  `{ name: 'h_${name}', object: ${object}, events: ${events}, capabilities: ${capabilities}, handler: code.${name} }`;

/** What `os generate types` writes for two objects, cut to what the check reads. */
const GENERATED: Files = {
  'src/types/objectstack.d.ts': `import type * as Data from '@objectstack/spec/data';
declare module '@objectstack/spec/data' {
  interface AppObjects {
    app_move: { read: { id: string; quantity: number }; write: { quantity?: number }; links: {} };
    app_batch: { read: { id: string; note: string }; write: { note?: string }; links: {} };
  }
}
`,
};

describe('the code of a bundle', () => {
  it('is judged as the `tsc` of the app judges it, in every bundled file and in no other', async () => {
    const { messages } = await check(
      "import { half } from './shared.js';\nimport type { Label } from '../labels.js';\n"
        + 'export async function run(ctx: HookContext) {\n  const label: Label = half(4);\n  ctx.input.note = label;\n}\n'
        + "export const wrong: number = 'not in the bundle, in a bundled file';\n"
        + '// No body holds this one, so the names of the host are its own affair.\n'
        + 'export const elsewhere = () => fetch(document.title);\n',
      `hooks: [${hook('run')}]`,
      {
        'src/logic/shared.ts': "import { spare } from './plain.js';\nexport const half = (n: string) => spare(n);\n",
        // JavaScript is read for its types and not judged.
        'src/logic/plain.js': 'export function spare(n) { return n; }\nexport const loose = () => spare(1).nothing.here;\nexport const count = () => (1).nothing;\n',
        // Types only: not in the bundle, so its own error is not this check's.
        'src/labels.ts': "export type Label = string;\nexport const broken: number = document.title;\n",
        // `noUnusedLocals` is a matter of style.
        'tsconfig.json': '{ "compilerOptions": { "strict": true, "module": "esnext", "moduleResolution": "bundler", '
          + '"noUnusedLocals": true, "lib": ["es2022", "dom"] }, "include": ["src"] }',
      },
    );
    expect(messages).toEqual([
      "src/logic/code.ts:7: Argument of type 'number' is not assignable to parameter of type 'string'. (TS2345)",
      "src/logic/code.ts:10: Type 'string' is not assignable to type 'number'. (TS2322)",
    ]);
  }, CASE_TIMEOUT_MS);

  it('follows an app that is not strict', async () => {
    const code = 'export function run(ctx) { ctx.input.note = null; }\n';
    const loose = { 'tsconfig.json': '{ "compilerOptions": { "strict": false, "module": "esnext", "moduleResolution": "bundler" } }' };
    expect((await check(code, `hooks: [${hook('run')}]`, loose)).messages).toEqual([]);
    expect((await check(code, `hooks: [${hook('run')}]`)).messages).toEqual([expect.stringContaining('(TS7006)')]);
  }, CASE_TIMEOUT_MS);

  it('checks object and field names once the app has generated its types, and says when it has not', async () => {
    const code = 'export async function nightly(ctx: JobContext) {\n'
      + "  await ctx.api.object('app_bach').find({ where: { quantty: 1 } });\n"
      + "  await ctx.api.object('app_move').find({ where: { quantty: 1 } });\n}\n";
    const jobs = "jobs: [{ name: 'nightly', capabilities: ['api.read'], handler: code.nightly }]";
    const untyped = await check(code, jobs);
    expect(untyped.messages).toEqual([]);
    expect(untyped.note).toContain('run `os generate types` to check them');
    const typed = await check(code, jobs, GENERATED);
    expect(typed.messages).toEqual([
      expect.stringMatching(/^src\/logic\/code\.ts:5: .*app_bach.*TS2345/),
      expect.stringMatching(/^src\/logic\/code\.ts:6: .*'quantty' does not exist/),
    ]);
    expect(typed.note).toContain('run `os generate types` again');
  }, CASE_TIMEOUT_MS);
});

describe('a function in its slot', () => {
  const CODE = [
    'export const untyped = (ctx: HookContext) => { ctx.input; };',
    "export const move = (ctx: HookContext<'app_move', 'beforeUpdate'>) => { ctx.input; };",
    "export const batch = (ctx: HookContext<'app_batch'>) => { ctx.input; };",
    "export const after = (ctx: HookContext<'app_move', 'afterUpdate'>) => { ctx.result; };",
    'export const job = (ctx: JobContext) => { ctx.log; };',
    "export const post = (input: { reason: string }, ctx: ActionContext<'app_move'>) => { input; ctx.record; };",
    "export const postBatch = (_input: unknown, ctx: ActionContext<'app_batch'>) => { ctx.record; };",
    // Shapes of the app's own: `api` may be spelled more narrowly than the platform spells it.
    'export const own = (ctx: { api: { object(name: string): { find(q: { limit: 1 }): Promise<1[]> } } }) => { ctx; };',
    'export const generic = <C extends { log: unknown }>(ctx: C) => { ctx; };',
    'export const any = (ctx: any) => { ctx; };',
    'export const nothing = () => {};',
    'export const optional = (ctx: any, more?: string, ...rest: string[]) => { ctx; more; rest; };',
  ].join('\n');

  it('takes what the slot hands over', async () => {
    const hooks = ['untyped', 'move', 'own', 'generic', 'any', 'nothing', 'optional'].map((name) => hook(name));
    hooks.push("{ name: 'every', object: '*', events: ['beforeInsert', 'beforeUpdate'], capabilities: [], handler: code.untyped }");
    const jobs = ['job', 'own', 'any'].map((name) => `{ name: '${name}', capabilities: [], handler: code.${name} }`);
    const actions = ['post', 'nothing'].map((name) =>
      `{ name: '${name}', type: 'script', objectName: 'app_move', capabilities: [], handler: code.${name} }`);
    actions.push("{ name: 'anywhere', type: 'script', capabilities: [], handler: code.post }");
    const objects = "[{ name: 'app_batch', actions: [{ name: 'own', type: 'script', capabilities: [], handler: code.postBatch }] }]";
    const definitions = `hooks: [${hooks.join(', ')}], jobs: [${jobs.join(', ')}], actions: [${actions.join(', ')}], objects: ${objects}`;
    expect((await check(CODE, definitions)).messages).toEqual([]);
    expect((await check(CODE, definitions, GENERATED)).messages).toEqual([]);
  }, CASE_TIMEOUT_MS);

  it('is refused in the wrong one, with the definition and the line of the function', async () => {
    const definitions = `hooks: [${[hook('batch'), hook('after'), hook('post')].join(', ')}], `
      + "jobs: [{ name: 'j', capabilities: [], handler: code.move }], actions: ["
      + "{ name: 'a1', type: 'script', objectName: 'app_move', capabilities: [], handler: code.move }, "
      + "{ name: 'a2', type: 'script', objectName: 'app_move', capabilities: [], handler: code.postBatch }]";
    expect((await check(CODE, definitions, GENERATED)).messages).toEqual([
      'src/logic/code.ts:5: action "a1": `move` takes the context as its first argument, and an action calls it as `(input, ctx)`.',
      'src/logic/code.ts:10: action "a2": `postBatch` takes `ActionContext<"app_batch">`, and this action gives it '
        + "`ActionContext<'app_move', any>`.",
      'src/logic/code.ts:7: hook "h_after": `after` takes `HookContext<"app_move", "afterUpdate">`, and this hook gives it '
        + "`HookContext<'app_move', 'beforeUpdate'>`.",
      'src/logic/code.ts:6: hook "h_batch": `batch` takes `HookContext<"app_batch", HookWriteEventType>`, and this hook gives it '
        + "`HookContext<'app_move', 'beforeUpdate'>`.",
      'src/logic/code.ts:9: hook "h_post": `post` takes 2 arguments, and a hook calls it as `(ctx)`.',
      'src/logic/code.ts:5: job "j": `move` needs `ctx.object`, `ctx.event`, `ctx.input`, `ctx.previous`, `ctx.result`, `ctx.title`, '
        + '`ctx.text`, which a job does not have.',
    ]);
  }, CASE_TIMEOUT_MS);
});

describe('a function of a hook with `batch: true`', () => {
  const CODE = [
    "export const lines = (ctx: BatchHookContext<'app_move', 'beforeInsert'>) => { for (const { input } of ctx.records) input.quantity = 1; };",
    "export const one = (ctx: HookContext<'app_move', 'beforeInsert'>) => { ctx.input; };",
    "export const wrong = (ctx: BatchHookContext<'app_move', 'beforeInsert'>) => { ctx.input; ctx.records[0]?.input.quantty; };",
  ].join('\n');
  const batch = (name: string) => hook(name, '[]', "'app_move'", "['beforeInsert']").replace('{ ', '{ batch: true, ');

  it('takes `ctx.records`, and is refused with the context of one record or a member it has not', async () => {
    const { messages } = await check(CODE, `hooks: [${batch('lines')}, ${batch('one')}]`, GENERATED);
    expect(messages).toEqual([
      expect.stringMatching(/:6: Property 'input' does not exist on type 'BatchHookContext/),
      expect.stringMatching(/:6: Property 'quantty' does not exist/),
      'src/logic/code.ts:5: hook "h_one": `one` needs `ctx.input`, `ctx.previous`, `ctx.result`, `ctx.title`, '
        + 'which a hook with `batch: true` does not have.',
    ]);
    const single = await check(CODE, `hooks: [${hook('lines', '[]', "'app_move'", "['beforeInsert']")}]`, GENERATED);
    expect(single.messages.at(-1)).toBe('src/logic/code.ts:4: hook "h_lines": `lines` needs `ctx.records`, which a hook does not have.');
  }, CASE_TIMEOUT_MS);
});

describe('the body a bundle becomes', () => {
  it('is held to the schema of its definition, for `os serve`', async () => {
    const { bundled } = await check(
      "export const post = () => { throw { code: 'NOT_DECLARED' }; };\n",
      "actions: [{ name: 'post', label: 'Post', type: 'script', refusals: { DECLARED: { message: 'No' } }, capabilities: [], handler: code.post }]",
    );
    expect(bundledBodyProblems(bundled)).toEqual([expect.stringMatching(/^action "post": .*NOT_DECLARED/)]);
  }, CASE_TIMEOUT_MS);
});
