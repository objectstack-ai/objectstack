// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { SourceMap } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import ts from 'typescript';
import { HookSchema } from '@objectstack/spec/data';
import { QuickJSScriptRunner, type ScriptContext } from '@objectstack/runtime';
import { appRelative, bundleHandlers, HANDLER_BUNDLER_VERSION, inLines, logicExportsPlugin, logicOwner } from './bundle-handlers.js';
import { loadConfig } from './config.js';
import { sandboxRefusalReason } from './extract-hook-body.js';

const CLI_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
/** Throwaway projects, the placement sibling suites use. */
const TMP_ROOT = path.join(CLI_ROOT, 'tmp');

const roots: string[] = [];
afterAll(() => {
  for (const dir of roots) fs.rmSync(dir, { recursive: true, force: true });
});

type Files = Record<string, string>;

function writeApp(files: Files, tag = 'handlers'): string {
  fs.mkdirSync(TMP_ROOT, { recursive: true });
  const dir = fs.mkdtempSync(path.join(TMP_ROOT, `app-${tag}-`));
  roots.push(dir);
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  return path.join(dir, 'objectstack.config.ts');
}

const load = (files: Files, tag?: string) => loadConfig(writeApp(files, tag));

/** An app with one hook per file of `logic`: `NAME.ts` exports `run`, and hook `NAME` names it. */
function appOfHooks(logic: Files, options: { capabilities?: Record<string, string[]>; others?: Files } = {}): Files {
  const names = Object.keys(logic);
  return {
    ...Object.fromEntries(names.map((name) => [`src/logic/${name}.ts`, logic[name]])),
    ...options.others,
    'objectstack.config.ts': [
      ...names.map((name) => `import { run as ${name} } from './src/logic/${name}.js';`),
      'export default { hooks: [',
      ...names.map((name) => `  { name: '${name}', object: 'a', events: ['beforeInsert'], handler: ${name}, `
        + `capabilities: ${JSON.stringify(options.capabilities?.[name] ?? [])} },`),
      '] };',
    ].join('\n'),
  };
}

function run(body: { source: string; capabilities: string[] }, ctx: Record<string, unknown>, kind: 'hook' | 'action' = 'hook') {
  return new QuickJSScriptRunner({ hookTimeoutMs: 20_000, actionTimeoutMs: 20_000 }).runScript(
    { language: 'js', ...body } as never,
    { input: {}, ...ctx } as ScriptContext,
    { origin: { kind, name: 'probe' } },
  );
}

const named = (list: any[], name: string) => list.find((item) => item.name === name);

describe('a handler function of logic/ becomes the body', () => {
  const FILES: Files = {
    'src/logic/shared.ts': `
      // Names the wrapper around a body uses too.
      const input = 'module input', ctx = 'module ctx', __handler = 'module __handler';
      export const shadowed = () => [input, ctx, __handler];
      export const unused = () => 'NOT IN THE BUNDLE';
    `,
    'src/limits.ts': 'export const LIMIT = 40;\nexport type Unit = string;\n',
    'src/logic/post.ts': `
      import { LIMIT, type Unit } from '../limits.js';
      import type { HookContext } from '@objectstack/spec/data';
      import { shadowed } from './shared.js';
      export async function post(input: { quantity: number }, ctx: { user: { id: string } }) {
        const unit: Unit = 'pcs';
        return { quantity: input.quantity, user: ctx.user.id, limit: LIMIT, unit, names: shadowed() };
      }
      export type { HookContext };
    `,
    'src/logic/keep.ts': `
      import { shadowed } from './shared.js';
      export default async function keep(ctx: any) { ctx.input.names = shadowed(); }
    `,
    'src/logic/again.ts': "export { post as postAgain } from './post.js';",
    'objectstack.config.ts': `
      import { postAgain } from './src/logic/again.js';
      import keep from './src/logic/keep.js';
      const Post = { name: 'post', label: 'Post', type: 'script', handler: postAgain, capabilities: [], timeoutMs: 9000, memoryMb: 64 };
      const hooks = [{ name: 'keep', object: 'a', events: ['beforeInsert'], handler: keep, capabilities: ['log'], timeoutMs: 5000, memoryMb: 48 }];
      const stack = { hooks, actions: [Post], objects: [{ name: 'a', actions: [Post] }, { name: 'b' }],
        jobs: [{ name: 'sweep', schedule: { type: 'interval', intervalMs: 60000 }, handler: keep, capabilities: [], timeoutMs: 600000, memoryMb: 256 }],
        packages: [{ manifest: { id: 'com.example.a', hooks } }] };
      Object.defineProperty(stack.packages[0].manifest, 'provenance', { value: 'kept', enumerable: false });
      export default stack;
    `,
  };
  let loaded: Awaited<ReturnType<typeof loadConfig>>;
  beforeAll(async () => { loaded = await load(FILES); });

  it('in each place a stack holds the definition, with nothing left of the authored keys', () => {
    expect(loaded.handlerBundling.refusals).toEqual([]);
    const { hooks, actions, objects, jobs, packages } = loaded.config;
    expect(Object.keys(hooks[0])).toEqual(['name', 'object', 'events', 'timeoutMs', 'body']);
    expect(hooks[0].timeoutMs).toBe(5000);
    expect(hooks[0].body).toMatchObject({ language: 'js', capabilities: ['log'], timeoutMs: 5000, memoryMb: 48 });
    expect(Object.keys(actions[0])).toEqual(['name', 'label', 'type', 'body']);
    expect(actions[0].body).toMatchObject({ capabilities: [], timeoutMs: 9000, memoryMb: 64 });
    expect(jobs[0].timeoutMs).toBe(600000);
    expect(jobs[0]).not.toHaveProperty('memoryMb');
    expect(jobs[0].body).toMatchObject({ memoryMb: 256 });
    expect(jobs[0].body).not.toHaveProperty('timeoutMs');
    expect(objects[0].actions[0]).toBe(actions[0]);
    expect(packages[0].manifest.hooks[0]).toBe(hooks[0]);
    expect(Object.getOwnPropertyDescriptor(packages[0].manifest, 'provenance')).toMatchObject({ value: 'kept', enumerable: false });
  });

  it('takes a default export and a re-export, and finds the function in the file that defines it', () => {
    expect(loaded.handlerBundling.bundled.map(({ slot, name, file, export: exported }) => [slot, name, file, exported])).toEqual([
      ['action', '"post"', 'src/logic/post.ts', 'post'],
      ['hook', '"keep"', 'src/logic/keep.ts', 'default'],
      ['job', '"sweep"', 'src/logic/keep.ts', 'default'],
    ]);
  });

  it('runs in the sandbox, where module names that the wrapper uses too stay the module\'s', async () => {
    const names = ['module input', 'module ctx', 'module __handler'];
    const post = await run(loaded.config.actions[0].body, { input: { quantity: 3 }, user: { id: 'u1' } }, 'action');
    expect(post.value).toEqual({ quantity: 3, user: 'u1', limit: 40, unit: 'pcs', names });
    const input: Record<string, unknown> = {};
    const kept = await run(loaded.config.hooks[0].body, { input });
    expect(kept.mutatedInput ?? input).toMatchObject({ names });
  });

  it('carries no code that is not used, and leaks no name of the table that found the function', () => {
    expect(loaded.config.actions[0].body.source).not.toContain('NOT IN THE BUNDLE');
    expect(Object.keys(loaded.config)).toEqual(['hooks', 'actions', 'objects', 'jobs', 'packages']);
    expect(loaded.loadedFiles.filter((file) => file.includes('objectstack:'))).toEqual([]);
  });

  it('answers a source map whose lines are the lines of the stored source', () => {
    const [{ map }] = loaded.handlerBundling.bundled;
    const lines: string[] = loaded.config.actions[0].body.source.split('\n');
    const line = lines.findIndex((text) => text.includes('quantity:input'));
    const parsed = JSON.parse(map);
    expect(parsed.sources).toContain('src/logic/post.ts');
    const found = new SourceMap(parsed).findEntry(line, lines[line].indexOf('quantity')) as { originalSource: string; originalLine: number };
    expect(found.originalSource).toBe('src/logic/post.ts');
    expect(FILES['src/logic/post.ts'].split('\n')[found.originalLine]).toContain('quantity: input');
  });

  it('has the names of the sources, and no indentation or comment', async () => {
    const { config } = await load({
      'src/logic/count.ts': `/** Counts. */
        export const countThem = async (input, ctx) => {
          // One by one.
          const countedSoFar = [1, 2, 3];
          if (input.stop) {
            ctx.log.info('two  blanks stay in a text');
            return { countedSoFar: 0 };
          }
          return { countedSoFar: countedSoFar.length };
        };`,
      'objectstack.config.ts': `import { countThem } from './src/logic/count.js';
        export default { actions: [{ name: 'count', type: 'script', handler: countThem, capabilities: ['log'] }] };`,
    });
    const { source } = named(config.actions, 'count').body;
    expect(source).toContain('countedSoFar');
    expect(source).toContain('two  blanks stay in a text');
    expect(source).not.toMatch(/^\s|One by one|Counts\./m);
    // Each statement begins a line, also one that an `if` holds.
    const lines: string[] = source.split('\n');
    expect(lines).toEqual(expect.arrayContaining([expect.stringMatching(/^const countedSoFar=\[1,2,3\];$/), expect.stringMatching(/^if\(input\.stop\)\{$/), expect.stringMatching(/^return\{countedSoFar:0\}/)]));
  });

  it('breaks lines only before statements, and every place keeps its source', async () => {
    const written = `
      const words = '🙂🙂🙂', rule = /^https?:\\/\\//, near = '\u2028';
      export async function run(input) {
        let count = 0
        ;[1, 2].forEach((one) => { count += one; if (one > 1) throw new Error(words); else count-- })
        const text = \`first
          \${count} second\`; for (let i = 0; i < 3; i++) count += i;
        label: while (true) { switch (count) { case 1: count++; break; default: break label } }
        class Kept { static size = 2; size() { return rule.test(near) ? 1 - -1 : Kept.size } }
        do count--; while (count > 0)
        return [count, text, new Kept().size(), () => ({ words })];
      }`;
    const { outputFiles } = await build({
      stdin: { contents: written, sourcefile: 'run.js', loader: 'js' }, bundle: true, write: false, outfile: 'out.js', format: 'esm',
      target: 'es2022', charset: 'utf8', minifyWhitespace: true, sourcemap: 'external',
    });
    const [map, code] = ['.map', '.js'].map((ending) => outputFiles.find((file) => file.path.endsWith(ending))!.text);
    const parsed = JSON.parse(map);
    const broken = inLines(code, parsed.mappings);

    const tree = (text: string): string[] => {
      const found: string[] = [];
      const visit = (node: ts.Node): void => {
        found.push(`${node.kind} ${node.getChildCount() === 0 ? node.getText() : ''}`);
        ts.forEachChild(node, visit);
      };
      visit(ts.createSourceFile('out.js', text, ts.ScriptTarget.ES2022, true, ts.ScriptKind.JS));
      return found;
    };
    expect(tree(broken.code)).toEqual(tree(code));
    expect(broken.code.split('\n').length).toBeGreaterThan(20);
    // Every segment stands at the same character as before, counted without line breaks, and names the same source.
    const places = (text: string, mappings: string): string[] => {
      const sourceMap = new SourceMap({ ...parsed, mappings });
      const found: string[] = [];
      let before = 0;
      for (const [row, line] of text.split('\n').entries()) {
        for (let column = 0; column < line.length; column++) {
          const entry = sourceMap.findEntry(row, column) as { generatedLine: number; generatedColumn: number; originalLine: number; originalColumn: number };
          if (entry.generatedLine === row && entry.generatedColumn === column) found.push(`${before + column} ${entry.originalLine}:${entry.originalColumn}`);
        }
        before += line.length;
      }
      return found;
    };
    expect(places(code, parsed.mappings).length).toBeGreaterThan(50);
    expect(places(broken.code, broken.mappings)).toEqual(places(code, parsed.mappings));
  });

  it('leaves the lines by which a hook is judged for the codes it throws', async () => {
    const { config } = await load({
      'src/logic/web.ts': `const WEB = /^https?:\\/\\//;
        export const onlyWeb = async (ctx) => {
          if (!WEB.test(ctx.input.url)) throw Object.assign(new Error('no'), { code: 'NOT_DECLARED', status: 409 });
        };`,
      'objectstack.config.ts': `import { onlyWeb } from './src/logic/web.js';
        export default { hooks: [{ name: 'only_web', object: 'link', events: ['beforeInsert'], handler: onlyWeb, capabilities: [] }] };`,
    });
    const judged = HookSchema.safeParse({ ...named(config.hooks, 'only_web'), refusals: { DECLARED: { message: 'no' } } });
    expect(judged.error?.issues.map(({ message }) => message).join()).toContain("throws code 'NOT_DECLARED'");
  });

  it('names a file with Chinese letters as its author does, in the source map and in a refusal', async () => {
    const { handlerBundling } = await load({
      'src/logic/订单/good.ts': "export const good = async (ctx: any) => { ctx.input.a = 'kept'; };",
      'src/logic/订单/bad.ts': 'export const bad = (ctx: any) => ctx.input.a + quantty;',
      'objectstack.config.ts': `import { good } from './src/logic/订单/good.js';
        import { bad } from './src/logic/订单/bad.js';
        export default { hooks: [
          { name: 'good', object: 'a', events: ['beforeInsert'], handler: good, capabilities: [] },
          { name: 'bad', object: 'a', events: ['beforeInsert'], handler: bad, capabilities: [] },
        ] };`,
    });
    expect(handlerBundling.bundled.flatMap(({ map }) => JSON.parse(map).sources)).toContain('src/logic/订单/good.ts');
    expect(JSON.stringify(handlerBundling.refusals)).toContain('src/logic/订单/bad.ts:1: `quantty` is not defined');
  });

  it('is the same text in another folder, with CRLF sources and another tsconfig', async () => {
    const elsewhere = await load({
      ...Object.fromEntries(Object.entries(FILES).map(([name, text]) =>
        [name, name.startsWith('src/logic/') ? text.replaceAll('\n', '\r\n') : text])),
      'tsconfig.json': JSON.stringify({ compilerOptions: { target: 'es2015', useDefineForClassFields: false } }),
    }, 'hand lers');
    for (const key of ['hooks', 'actions', 'jobs']) {
      expect(elsewhere.config[key][0].body).toEqual(loaded.config[key][0].body);
    }
  });
});

describe('an app without the form', () => {
  it('is loaded as it was: no plugin without a logic/ folder, and the same config object', async () => {
    expect(logicExportsPlugin(writeApp({ 'objectstack.config.ts': '', 'src/a/b.ts': '' }))).toBeUndefined();
    const config = {
      hooks: [{ name: 'a', handler: () => undefined }, { name: 'b', handler: 'registered' }],
      jobs: [{ name: 'c', handler: 'registered' }],
    };
    const { config: same, bundling } = await bundleHandlers(config, '/nowhere/objectstack.config.ts', new Map());
    expect(same).toBe(config);
    expect(bundling).toEqual({ bundled: [], refusals: [], warnings: [] });
  });

  it('keeps the function of a hook that states no capabilities and is no export of logic/', async () => {
    const { config, handlerBundling } = await load({
      'src/logic/a.ts': 'export const a = 1;',
      'objectstack.config.ts': "export default { hooks: [{ name: 'inline', handler: async (ctx) => { ctx.input.a = 1; } }] };",
    });
    expect(config.hooks[0].handler).toBeTypeOf('function');
    expect(handlerBundling.refusals).toEqual([]);
  });
});

describe('an app with a logic/ folder that does not use the form', () => {
  it('has the text of its inline handlers as it was, whatever they call their variables', async () => {
    const files = (folder: string): Files => ({
      [`src/${folder}/a.ts`]: 'export const table = 1;\nexport const other = () => table;',
      'objectstack.config.ts': `import { other } from './src/${folder}/a.js';
        export default { version: other(), hooks: [{ name: 'inline', handler: async (ctx) => {
          const table = 1, a_exports = 2, self = 3; ctx.input.a = table + a_exports + self;
        } }] };`,
    });
    const [plain, withFolder] = await Promise.all(['shared', 'logic'].map(async (folder) => (await load(files(folder))).config));
    expect(String(withFolder.hooks[0].handler)).toBe(String(plain.hooks[0].handler));
    expect(Object.keys(withFolder)).toEqual(Object.keys(plain));
  });
});

describe('what is refused, with the definition, the file and the reason', () => {
  const messages = async (files: Files): Promise<Record<string, string[]>> => {
    const { config, handlerBundling } = await load(files);
    const byName: Record<string, string[]> = {};
    for (const { name, message } of handlerBundling.refusals) (byName[name.replaceAll('"', '')] ??= []).push(message);
    for (const name of Object.keys(byName)) {
      const hook = named(config.hooks ?? [], name);
      if (hook) expect(hook).not.toHaveProperty('body');
    }
    return byName;
  };

  it('imports', async () => {
    const found = await messages(appOfHooks({
      npm: "import { z } from 'zod';\nexport const run = () => z.string();",
      node: "\nimport { join } from 'node:path';\nexport const run = () => join('a');",
      bareNode: "import fs from 'fs/promises';\nexport const run = () => fs;",
      hash: "import { a } from '#a';\nexport const run = () => a;",
      outside: "import { a } from '../../scripts/a.js';\nexport const run = () => a;",
      definition: "import { A } from '../objects/a.object.js';\nexport const run = () => A;",
      code: "import { f } from '../util.js';\nexport const run = () => f();",
      cycle: "import { b } from './part.js';\nexport const c = 1;\nexport const run = () => b();",
      dynamic: "export const run = async () => (await import('zod')).z;",
      deep: "import { deep } from './deeper.js';\nexport const run = () => deep();",
    }, {
      others: {
        'src/logic/a.ts': 'export const a = 1;',
        'src/logic/part.ts': "import { c } from './cycle.js';\nexport const b = () => c;",
        'src/logic/deeper.ts': "import { z } from 'zod';\nexport const deep = () => z;",
        'scripts/a.ts': 'export const a = 1;',
        'src/objects/a.object.ts': "export const A = 'a';",
        'src/util.ts': 'export const f = () => 1;',
        'package.json': JSON.stringify({ name: 'x', type: 'module', imports: { '#a': './src/logic/a.ts' } }),
      },
    }));
    const head = (name: string) => `hook "${name}" (src/logic/${name}.ts, run): `;
    expect(found).toEqual({
      npm: [`${head('npm')}src/logic/npm.ts:1 imports the package \`zod\`. A script runs in a sandbox without packages; a type is fine, as \`import type\`.`],
      node: [`${head('node')}src/logic/node.ts:2 imports \`node:path\`, a Node module. A script runs in a sandbox that has none.`],
      bareNode: [`${head('bareNode')}src/logic/bareNode.ts:1 imports \`fs/promises\`, a Node module. A script runs in a sandbox that has none.`],
      hash: [`${head('hash')}src/logic/hash.ts:1 imports \`#a\`, a path alias. Import the file by its relative path.`],
      outside: [`${head('outside')}src/logic/outside.ts:1 imports scripts/a.ts, which is outside \`src/\`.`],
      definition: [`${head('definition')}src/logic/definition.ts:1 imports src/objects/a.object.ts, a definition file. Move the shared value to a file in \`logic/\`.`],
      code: [`${head('code')}src/logic/code.ts:1 imports src/util.ts, which is not in \`logic/\` and holds more than constants. Move the function to a file in \`logic/\`.`],
      cycle: [`${head('cycle')}import cycle: src/logic/cycle.ts → src/logic/part.ts → src/logic/cycle.ts. Move what both need into a third file.`],
      dynamic: [`${head('dynamic')}src/logic/dynamic.ts:1 imports the package \`zod\`. A script runs in a sandbox without packages; a type is fine, as \`import type\`.`],
      deep: [`${head('deep')}src/logic/deeper.ts:1 imports the package \`zod\`. A script runs in a sandbox without packages; a type is fine, as \`import type\`.`],
    });
  });

  it('a path alias of the app\'s tsconfig', async () => {
    const configPath = writeApp({
      'tsconfig.json': JSON.stringify({ compilerOptions: { paths: { '@/*': ['./src/*'] } } }),
      'src/logic/a.ts': 'export const a = 1;',
      'src/logic/run.ts': "import { a } from '@/logic/a.js';\nexport const run = () => a;",
    });
    const handler = () => undefined;
    const { bundling } = await bundleHandlers({ jobs: [{ name: 'j', handler, capabilities: [] }] }, configPath,
      new Map([[handler, { file: path.join(path.dirname(configPath), 'src/logic/run.ts'), name: 'run' }]]));
    expect(bundling.refusals.map((r) => r.message)).toEqual([
      'job "j" (src/logic/run.ts, run): src/logic/run.ts:1 imports `@/logic/a.js`, a path alias. Import the file by its relative path.',
    ]);
  });

  it('names the sandbox has not, members a body has not, and capabilities the list has not', async () => {
    const found = await messages(appOfHooks({
      fetching: "import { load } from './web.js';\nexport const run = () => load();",
      node: 'export const run = () => process.env.HOME ?? Buffer.from("a");',
      logging: "export const run = () => console.log('a');",
      typo: 'export const run = (ctx: any) => ctx.input.a + quantty;',
      evil: "export const run = () => [eval('1'), new Function('1'), globalThis.x];",
      args: 'export const run = () => arguments[0];',
      members: "export const run = (ctx: any) => { const { api } = ctx; api.sudo(); api.object('a').create({}); return [ctx.dispatch.scope, ctx.submitted, ctx.ql]; };",
      reads: "import { find } from './web.js';\nexport const run = (ctx: any) => find(ctx.api);",
      mail: 'export const run = (ctx: any) => ctx.email.send({});',
    }, {
      others: { 'src/logic/web.ts': "export const load = () => fetch('https://a');\nexport const find = (api: any) => api.object('a').find({});" },
    }));
    const reasons = Object.fromEntries(Object.entries(found).map(([name, lines]) =>
      [name, lines.map((line) => line.replace(`hook "${name}" (src/logic/${name}.ts, run): `, ''))]));
    expect(reasons.fetching).toEqual([`src/logic/web.ts:1: ${sandboxRefusalReason('fetch')}`]);
    expect(reasons.node).toEqual([
      'src/logic/node.ts:1: `Buffer` is not defined in the sandbox a script runs in.',
      `src/logic/node.ts:1: ${sandboxRefusalReason('process')}`,
    ]);
    expect(reasons.logging).toEqual([
      "src/logic/logging.ts:1: `console` is not defined in the sandbox a script runs in. Log with `ctx.log`, and add 'log' to `capabilities`.",
    ]);
    expect(reasons.typo).toEqual(['src/logic/typo.ts:1: `quantty` is not defined in the sandbox a script runs in.']);
    expect(reasons.evil).toHaveLength(3);
    expect(reasons.args).toEqual([expect.stringContaining('`arguments`')]);
    expect(reasons.members).toEqual(expect.arrayContaining((['sudo', 'create', 'dispatch.scope', 'submitted', 'ql'] as const)
      .map((id) => `src/logic/members.ts:1: ${sandboxRefusalReason(id)}`)));
    expect(reasons.reads).toEqual([expect.stringMatching(/^src\/logic\/web\.ts:2: calls `.+`, which needs `api\.read`\. Add 'api\.read' to `capabilities`\.$/)]);
    expect(reasons.mail).toEqual([expect.stringMatching(/needs `email\.send`\. A hook cannot send mail/)]);
    // Off a hook there is no write that `onError` could abort.
    expect(sandboxRefusalReason('ql')).toContain('under a hook');
    for (const id of ['ql', 'create', 'transaction'] as const) expect(sandboxRefusalReason(id, 'job')).not.toMatch(/a hook/);
  });

  it('does not mistake a string, a field or an array method for one of them', async () => {
    expect(await messages(appOfHooks({
      fine: `export const run = (ctx: any) => {
        const row = { submitted: true, fetch: 1, process: 2 };
        const text = 'process.env fetch( require( sudo( ctx.api.object("a").find()';
        const own = function () { return arguments.length; };
        return [row.submitted, row.fetch, text, own(), [1].find((n) => n), new Map().delete('a'), /import\\(/.test(text)];
      };`,
    }))).toEqual({});
  });

  it('not a hook without `capabilities`: it keeps the path it had, with a warning', async () => {
    const { config, handlerBundling } = await load({
      'src/logic/a.ts': 'export const run = (ctx) => { ctx.input.seen = 1; };',
      'objectstack.config.ts': `import { run } from './src/logic/a.js';
        const hook = (name, rest = {}) => ({ name, object: 'a', events: ['beforeInsert'], handler: run, ...rest });
        export default { hooks: [hook('older'), hook('written', { body: { language: 'js', source: '', capabilities: [] } })] };`,
    });
    expect(handlerBundling).toMatchObject({ bundled: [], refusals: [] });
    expect(handlerBundling.warnings.map((w) => w.message)).toEqual([
      expect.stringMatching(/^hook "older" \(src\/logic\/a\.ts, run\): without `capabilities` the function is not bundled\./),
    ]);
    expect(handlerBundling.warnings.map((w) => w.severity)).toEqual(['warning']);
    const older = named(config.hooks, 'older');
    expect(Object.keys(older)).toEqual(['name', 'object', 'events', 'handler']);
    expect(String(older.handler)).toBe('(ctx) => {\n  ctx.input.seen = 1;\n}');
  });

  it('a function that is no direct export, and a missing capability list', async () => {
    const found = await messages({
      'src/logic/a.ts': 'export const run = () => 1;\nconst hidden = () => 1;\nexport const box = { hidden };\nexport const make = () => () => 1;',
      'src/other.ts': 'export const other = () => 1;',
      'objectstack.config.ts': `import { run, box, make } from './src/logic/a.js';
        import { other } from './src/other.js';
        const hook = (name, handler, rest = { capabilities: [] }) => ({ name, object: 'a', events: ['beforeInsert'], handler, ...rest });
        export default {
          hooks: [hook('member', box.hidden), hook('made', make()), hook('elsewhere', other), hook('inline', () => 1)],
          jobs: [{ name: 'job', handler: run }, { name: 'inlinejob', handler: () => 1, capabilities: [] }],
          actions: [{ name: 'action', type: 'script', handler: run }],
        };`,
    });
    const notExported = '`handler` must be a function that a file in `logic/` exports by name. Write `export async function NAME` in `src/logic/` and use NAME here.';
    const noList = "add `capabilities` beside `handler`, for example `capabilities: ['api.read']`, or `capabilities: []` when the script uses nothing.";
    expect(found).toEqual({
      member: [`hook "member": ${notExported}`],
      made: [`hook "made": ${notExported}`],
      elsewhere: [`hook "elsewhere": ${notExported}`],
      inline: [`hook "inline": ${notExported}`],
      inlinejob: [`job "inlinejob": ${notExported}`],
      job: [`job "job" (src/logic/a.ts, run): ${noList}`],
      action: [`action "action" (src/logic/a.ts, run): ${noList}`],
    });
  });

  it('the logic/ of another package, as an import and as a handler', async () => {
    const found = await messages({
      'src/logic/both.ts': 'export const both = () => 1;',
      'src/sales/logic/price.ts': "import { both } from '../../logic/both.js';\nexport const price = () => both();",
      'src/stock/logic/count.ts': 'export const count = () => 1;',
      'src/stock/logic/uses.ts': "import { price } from '../../sales/logic/price.js';\nexport const uses = () => price();",
      'objectstack.config.ts': `import { price } from './src/sales/logic/price.js';
        import { count } from './src/stock/logic/count.js';
        import { uses } from './src/stock/logic/uses.js';
        const hook = (name, handler) => ({ name, object: 'a', events: ['beforeInsert'], handler, capabilities: [] });
        export default { packages: [
          { manifest: { id: 'com.example.sales', hooks: [hook('own', price), hook('foreign', count)] } },
          { manifest: { id: 'com.example.stock', hooks: [hook('counting', count), hook('using', uses)] } },
        ] };`,
    });
    expect(found).toEqual({
      foreign: ['hook "foreign" (src/stock/logic/count.ts, count): the function belongs to the package in `src/stock/`, and another package names it. Move it to `src/logic/`.'],
      using: ['hook "using" (src/stock/logic/uses.ts, uses): src/stock/logic/uses.ts:1 imports src/sales/logic/price.ts, which belongs to the package in `src/sales/`. Move what both need to `src/logic/`.'],
    });
  });

  it('a bundle that is too large, and only remarks on a large hook', async () => {
    const text = (kilobytes: number) => `export const run = () => ${JSON.stringify('x'.repeat(kilobytes * 1024))};`;
    const { config, handlerBundling: { refusals, warnings } } = await load(appOfHooks({ large: text(10), huge: text(40) }));
    expect(warnings.map((w) => w.message)).toEqual([
      expect.stringMatching(/^hook "large" .*: the bundle is 10\.\d KB\. .* under 8 KB\. The largest files: src\/logic\/large\.ts \(10 KB\)/),
    ]);
    expect(warnings.map((w) => w.severity)).toEqual(['info']);
    expect(refusals.map((r) => r.message)).toEqual([
      expect.stringMatching(/^hook "huge" .*: the bundle is 40\.\d KB, and a hook may have 32 KB\. The largest files: src\/logic\/huge\.ts \(40 KB\)/),
    ]);
    expect(named(config.hooks, 'large').body.source.length).toBeGreaterThan(10_000);
  });

  it('an action or a job over 192 KB, and none below it', async () => {
    const text = (name: string, kilobytes: number) =>
      `export const ${name} = () => ${JSON.stringify('x'.repeat(kilobytes * 1024))};`;
    const { config, handlerBundling: { refusals, warnings } } = await load({
      'src/logic/size.ts': [text('fits', 150), text('huge', 193)].join('\n'),
      'objectstack.config.ts': `import { fits, huge } from './src/logic/size.js';
        const every = { type: 'interval', intervalMs: 60000 };
        export default {
          actions: [
            { name: 'fits', type: 'script', handler: fits, capabilities: [] },
            { name: 'huge', type: 'script', handler: huge, capabilities: [] },
          ],
          jobs: [
            { name: 'fits', schedule: every, handler: fits, capabilities: [] },
            { name: 'huge', schedule: every, handler: huge, capabilities: [] },
          ],
        };`,
    });
    expect(warnings).toEqual([]);
    for (const items of [config.actions, config.jobs]) {
      expect(named(items, 'fits').body.source.length).toBeGreaterThan(150 * 1024);
      expect(named(items, 'huge')).not.toHaveProperty('body');
    }
    expect(refusals.map((r) => r.message)).toEqual([
      expect.stringMatching(/^action "huge" .*: the bundle is 193\.\d KB, and an action may have 192 KB\. The largest files: src\/logic\/size\.ts \(193 KB\)/),
      expect.stringMatching(/^job "huge" .*: the bundle is 193\.\d KB, and a job may have 192 KB\. The largest files: src\/logic\/size\.ts \(193 KB\)/),
    ]);
  });

  it('leaves two scripts for one definition to the schema, which needs both keys to say so', async () => {
    const { config, handlerBundling } = await load({
      'src/logic/a.ts': 'export const run = () => 1;',
      'objectstack.config.ts': `import { run } from './src/logic/a.js';
        export default { hooks: [{ name: 'both', handler: run, capabilities: [], body: { language: 'js', source: '', capabilities: [] } }] };`,
    });
    expect(config.hooks[0].handler).toBeTypeOf('function');
    expect(handlerBundling.refusals).toEqual([]);
  });
});

describe('a capability the check cannot see', () => {
  it('is refused by the sandbox when the script runs', async () => {
    const { config, handlerBundling } = await load(appOfHooks({
      hidden: "export const run = async (ctx: any) => { const verb = 'insert'; await ctx.api.object('a')[verb]({}); };",
    }));
    expect(handlerBundling.refusals).toEqual([]);
    await expect(run(config.hooks[0].body, { api: { object: () => ({ insert: async () => ({}) }) } }))
      .rejects.toThrow("capability 'api.write' not granted to hook 'probe'");
  });
});

describe('the bundler', () => {
  it('is the version the CLI depends on, exactly', () => {
    const { dependencies } = JSON.parse(fs.readFileSync(path.join(CLI_ROOT, 'package.json'), 'utf8'));
    expect(dependencies.esbuild).toBe(HANDLER_BUNDLER_VERSION);
  });
});

describe('where a file stands', () => {
  it('is read alike on every platform', () => {
    expect(appRelative('C:\\app', 'C:\\app\\src\\logic\\a.ts', path.win32)).toBe('src/logic/a.ts');
    expect(appRelative('C:\\app', 'D:\\app\\src\\logic\\a.ts', path.win32)).toBeNull();
    expect(appRelative('/app', '/app2/a.ts', path.posix)).toBeNull();
    expect([
      'src/logic/a.ts', 'src/logic/deep/a.ts', 'src/sales/logic/a.ts', 'src/a.ts', 'src/a/b/logic/c.ts', 'logic/a.ts',
    ].map(logicOwner)).toEqual([null, null, 'sales', undefined, undefined, undefined]);
  });
});
