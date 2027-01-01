// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0171 D2, D6; #47330] A flow whose steps carry their scripts: as text in
 * the flow's file, or as a function in the package's `logic/`, also inside a
 * step that holds steps.
 */
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '@objectstack/spec/system';
import '@objectstack/spec/automation';
import { bundledScriptOrigin } from '@objectstack/spec/data';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { bodyChecksum, locateBodies } from '../utils/body-maps.js';
import { checkHandlerTypes } from '../utils/typecheck-handlers.js';
import { Doors } from './doors-46467.fixture.js';
import { makeScripts, pushedMapsFolder, writePushedMaps } from './logic.js';
import { checkPackageSource, readPackageSource, storedSource, type FolderFiles } from './package-source.js';
import { computePull, type PullResult } from './pull.js';
import { adoptDrafts, planPush, sendPush } from './push.js';
import { SyncServer } from './server.js';
import type { SyncState } from './state.js';
import { ID, folderWith, reader, swap } from './sync-46467.fixture.js';

const FLOW = 'flows/count_days.flow.ts';
const RULES = 'logic/rules.ts';
const FOLDER = folderWith({
  'index.ts': (text) => text
    .replace('import * as views', "import * as flows from './flows/index.js';\nimport * as views")
    .replace('  views:', '  flows: exportsOf(flows),\n  views:'),
  'flows/index.ts': "export { CountDaysFlow } from './count_days.flow.js';\n",
  [FLOW]: `import * as Automation from '@objectstack/spec/automation';
import { countDays } from '../logic/rules.js';

export const CountDaysFlow: Automation.Flow = {
  name: 'count_days',
  label: 'Count days',
  type: 'autolaunched',
  variables: [{ name: 'days', type: 'number', isInput: true }],
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    // As text.
    {
      id: 'double',
      type: 'script',
      label: 'Double',
      config: {
        body: {
          language: 'js',
          source: \`const { days } = ctx.input;
if (days > 90) throw new Error('Too long');
ctx.log.info('counted');
return days * 2;\`,
          capabilities: ['log'],
        },
        inputs: { days: { dialect: 'cel', source: 'days' } },
        outputVariable: 'doubled',
      },
    },
    // As a function, inside another step.
    {
      id: 'try_it',
      type: 'try_catch',
      label: 'Try',
      config: {
        try: {
          nodes: [
            { id: 'compute', type: 'script', label: 'Compute', config: { handler: countDays, capabilities: [], timeoutMs: 2000, outputVariable: 'hours' } },
          ],
          edges: [],
        },
        catch: { nodes: [{ id: 'fallback', type: 'assignment', label: 'Fall back', config: { assignments: { hours: 0 } } }], edges: [] },
      },
    },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'double' },
    { id: 'e2', source: 'double', target: 'try_it' },
    { id: 'e3', source: 'try_it', target: 'end' },
  ],
};
`,
  [RULES]: `import type { FlowScriptContext } from '@objectstack/spec/automation';
import { HOURS } from './shared/limits.js';

export function countDays(ctx: FlowScriptContext<{ days: number }>): number {
  if (ctx.input.days < 0) throw new Error('Too short');
  return ctx.input.days * HOURS;
}
`,
  'logic/shared/limits.ts': 'export const HOURS = 8;\n',
});

const root = mkdtempSync(join(tmpdir(), 'os-flow-scripts-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const packageDir = join(root, 'packages', ID);
let doors: Doors;
let server: SyncServer;
let state: SyncState | null;
beforeEach(() => {
  doors = new Doors();
  server = new SyncServer('http://localhost:1', 'key', doors.fetch as typeof fetch);
  state = null;
});

async function read(files: FolderFiles) {
  rmSync(packageDir, { recursive: true, force: true });
  for (const [rel, text] of files) {
    mkdirSync(dirname(join(packageDir, rel)), { recursive: true });
    writeFileSync(join(packageDir, rel), text);
  }
  const source = readPackageSource(reader, ID, files);
  const made = await makeScripts(packageDir, source.docs);
  const stored = storedSource(source, made);
  return { made, stored, findings: await checkPackageSource(stored) };
}

const findingsOf = async (files: FolderFiles): Promise<string[]> => (await read(files)).findings.map(({ file, line, message }) => `${file}:${line} ${message}`);

async function push(files: FolderFiles): Promise<readonly string[]> {
  const { stored: source, findings } = await read(files);
  expect(findings).toEqual([]);
  const held = await server.package(ID);
  const served = held && await server.read(ID, held.manifest);
  const plan = planPush({ id: ID, source, state, served, replace: false });
  const { adopted } = await adoptDrafts(ID, server, plan, served?.drafts ?? []);
  await sendPush(plan, { id: ID, server, reader, source, folder: files, state, served, adopted, stale: [], allowDataLoss: new Set(), record: (next) => { state = next; }, note: () => undefined });
  return plan.lines;
}

async function pull(files: FolderFiles | null, replace = false): Promise<PullResult> {
  const made = files && (await read(files)).made.scripts;
  const held = await server.package(ID);
  const result = await computePull({ reader, id: ID, folder: files, state, served: await server.read(ID, held!.manifest), replace, ...(made ? { made } : {}), scratch: join(root, 'work') });
  state = result.state;
  return result;
}

const saved = (): any => structuredClone(doors.items.get('flow/count_days')!.body);
const edit = (change: (flow: any) => void): void => {
  const flow = saved();
  change(flow);
  doors.save('flow/count_days', flow);
};
const changed = (from: string, to: string, file = FLOW, files = FOLDER): FolderFiles => new Map(files).set(file, swap(from, to)(files.get(file)!));
const inner = (flow: any): any => flow.nodes[2].config.try.nodes[0];

describe('a flow whose steps carry their scripts', () => {
  it('stores both forms as scripts, and is the same when it is pushed twice or pulled', async () => {
    expect(await push(FOLDER)).toContain(
      "add flow 'count_days' (the script of step 'double' is new, may use log; the script of step 'compute' is new, may use no capability)");
    expect(saved().nodes[1].config.body).toMatchObject({ language: 'js', capabilities: ['log'] });
    const { body, ...rest } = inner(saved()).config;
    expect(rest).toEqual({ outputVariable: 'hours' });
    expect(body).toMatchObject({ language: 'js', capabilities: [], timeoutMs: 2000 });
    expect(bundledScriptOrigin(body.source)).toEqual({ file: RULES, name: 'countDays' });
    const run = (days: number): Promise<unknown> => new Function('ctx', `return (async () => {${body.source}})()`)({ input: { days } });
    await expect(run(3)).resolves.toBe(24);

    expect(await push(FOLDER)).toEqual([]);
    const pulled = await pull(FOLDER);
    expect(pulled).toMatchObject({ changes: [], edited: [], unpushed: [], conflicts: [], unpulled: [] });
    expect(pulled.files).toEqual(FOLDER);
    state = null;
    expect(await push(FOLDER)).toEqual([]);
  });

  it('gets a script that was changed on the server line by line, and nothing else changes', async () => {
    await push(FOLDER);
    edit((flow) => { flow.nodes[1].config.body.source = flow.nodes[1].config.body.source.replace('days > 90', 'days > 60'); });
    const { files, changes } = await pull(FOLDER);
    expect(changes).toEqual(["changed: flow 'count_days'"]);
    expect(files).toEqual(changed('days > 90', 'days > 60'));
    expect(await push(files)).toEqual([]);
  });

  it('merges a script that was changed on both sides, and marks a line that both changed', async () => {
    await push(FOLDER);
    edit((flow) => { flow.nodes[1].config.body.source = flow.nodes[1].config.body.source.replace('days > 90', 'days > 60'); });
    const before = state;
    const apart = await pull(changed('return days * 2;', 'return days * 3;'));
    expect(apart.conflicts).toEqual([]);
    expect(apart.files.get(FLOW)).toBe(changed('return days * 2;', 'return days * 3;', FLOW, changed('days > 90', 'days > 60')).get(FLOW));
    state = before;
    const both = await pull(changed('days > 90', 'days > 30'));
    expect(both.conflicts.map(({ file }) => file)).toEqual([FLOW]);
    expect(both.files.get(FLOW)).toContain('<<<<<<< these files\nif (days > 30)');
    expect(both.files.get(FLOW)).toContain('if (days > 60) throw new Error(\'Too long\');\n>>>>>>> the server');
  });

  it('gets a step that was added on the server, with its script', async () => {
    await push(FOLDER);
    edit((flow) => {
      flow.nodes.splice(2, 0, { id: 'half', type: 'script', label: 'Half', config: { body: { language: 'js', source: 'return ctx.input.days / 2;', capabilities: [] } } });
      flow.edges[1].target = 'half';
      flow.edges.push({ id: 'e4', source: 'half', target: 'try_it' });
    });
    const { files, unpulled } = await pull(FOLDER);
    expect(unpulled).toEqual([]);
    expect(files.get(FLOW)).toContain('return ctx.input.days / 2;');
    expect(files.get(FLOW)).toContain('handler: countDays, capabilities: [], timeoutMs: 2000');
    expect(await push(files)).toEqual([]);
  });

  it('takes a step that changed its type and kept its id, also one that held a function, and leaves the rest as it is', async () => {
    const files = changed("      config: {\n        body:", "      // Twice as long.\n      config: {\n        body:");
    await push(files);
    edit((flow) => {
      Object.assign(flow.nodes[1], { type: 'assignment', config: { assignments: { doubled: 2 } } });
      Object.assign(inner(flow), { type: 'assignment', config: { assignments: { hours: 1 } } });
    });
    const result = await pull(files);
    expect([result.unpulled, result.edited]).toEqual([[], []]);
    expect(result.files.get(FLOW)).toContain(`      id: 'double',
      type: 'assignment',
      label: 'Double',
      // Twice as long.
      config: { assignments: { doubled: 2 } },
`);
    expect(result.files.get(FLOW)).toContain("{ id: 'compute', type: 'assignment', label: 'Compute', config: { assignments: { hours: 1 } } },");
    expect(await push(result.files)).toEqual([]);
  });

  it.each([
    ['above what goes', "      config: {\n        body:", "      config: {\n        // Kept.\n        body:"],
    ['between what goes', '        inputs: { days', '        // Kept.\n        inputs: { days'],
  ])('keeps a comment %s when nothing of the settings stays', async (_what, from, to) => {
    await push(changed(from, to));
    edit((flow) => Object.assign(flow.nodes[1], { type: 'assignment', config: { assignments: { doubled: 2 } } }));
    const { files, unpulled } = await pull(changed(from, to));
    expect(unpulled).toEqual([]);
    expect(files.get(FLOW)).toContain(`      config: {
        // Kept.
        assignments: { doubled: 2 },
      },
`);
  });

  it('keeps the function through a change of the settings on the server', async () => {
    await push(FOLDER);
    edit((flow) => { inner(flow).label = 'Count'; inner(flow).config.body.timeoutMs = 4000; inner(flow).config.body.capabilities.push('log'); });
    const { files, edited } = await pull(FOLDER);
    expect(edited).toEqual([]);
    expect(files.get(FLOW)).toBe(FOLDER.get(FLOW)!.replace("label: 'Compute'", "label: 'Count'").replace('capabilities: [], timeoutMs: 2000', "capabilities: ['log'], timeoutMs: 4000"));
    expect(await push(files)).toEqual([]);
  });

  it('names a function whose script was edited on the server, keeps its text, and puts it back at the next push', async () => {
    await push(FOLDER);
    edit((flow) => { inner(flow).config.body.source += '\n// by hand'; });
    const first = await pull(FOLDER);
    expect(first.edited).toEqual([{
      key: 'flow/count_days/compute', what: "step 'compute' of flow 'count_days'", type: 'flow', name: 'count_days', from: '`countDays` in `logic/rules.ts`', source: expect.stringMatching(/\n\/\/ by hand$/),
    }]);
    expect(first.files).toEqual(FOLDER);
    expect((await pull(FOLDER)).unpushed).toEqual([{ what: "flow 'count_days'", differences: ["the script of step 'compute', which `countDays` in `logic/rules.ts` makes: changed"] }]);
    expect(await push(FOLDER)).toEqual(["change flow 'count_days' (the script of step 'compute' changes, may use no capability)"]);
    expect(inner(saved()).config.body.source).not.toContain('by hand');
  });

  it('is sent again when a file the function imports changes', async () => {
    await push(FOLDER);
    expect(await push(changed('HOURS = 8', 'HOURS = 7', 'logic/shared/limits.ts'))).toEqual(["change flow 'count_days' (the script of step 'compute' changes, may use no capability)"]);
  });

  it('takes a step that was deleted, or that calls the server\'s code now, for a change of the flow', async () => {
    await push(FOLDER);
    edit((flow) => { flow.nodes[2].config.try.nodes[0] = { id: 'one', type: 'assignment', label: 'One', config: { assignments: { hours: 1 } } }; });
    const { files, edited, unpulled } = await pull(FOLDER);
    expect([edited, unpulled]).toEqual([[], []]);
    expect(files.get(FLOW)).not.toContain('handler');
    await push(FOLDER).catch(() => undefined);
    edit((flow) => { flow.nodes[2].config.try.nodes[0] = { id: 'compute', type: 'script', label: 'Compute', config: { function: 'sendIt' } }; });
    expect((await pull(FOLDER)).unpulled).toEqual([{ what: "flow 'count_days'", reason: expect.stringContaining("The step 'compute' calls a function of the server's own code") }]);
  });

  it('is written whole from the server, with the scripts as text', async () => {
    await push(FOLDER);
    state = null;
    const { files, unpulled } = await pull(null);
    expect(unpulled).toEqual([]);
    expect(files.get(FLOW)).toContain('Made by \\`os push\\` from countDays in logic/rules.ts.');
    expect(await push(files)).toEqual([]);
  });

  it('is found from a line of a server log', async () => {
    const { made } = await read(FOLDER);
    writePushedMaps(root, ID, made);
    const { source } = made.scripts.get('flow/count_days/compute')!;
    const lines = source.split('\n');
    const line = lines.findIndex((text) => text.includes('Too short'));
    const log = `[BodyRunner] at flow 'count_days/compute' line ${line + 1}, column ${lines[line]!.indexOf('throw') + 1} checksum=${bodyChecksum(source).slice(0, 12)}`;
    expect(locateBodies(log, join(root, 'dist'), pushedMapsFolder(root))[0]?.places).toEqual([expect.stringMatching(new RegExp(`^packages/${ID}/logic/rules\\.ts:5:`))]);
  });
});

describe('what a script step may not hold, at its line', () => {
  it.each([
    ['a capability a step cannot have', FLOW, "capabilities: ['log']", "capabilities: ['api.read']", `${FLOW}:23 `, 'cannot use `api.read`'],
    ['nothing to run', FLOW, 'handler: countDays, capabilities: [], timeoutMs: 2000, ', '', `${FLOW}:37 `, 'A script step needs something to run'],
    ['a function of the server', FLOW, 'handler: countDays, capabilities: [], timeoutMs: 2000', "function: 'sendIt'", `${FLOW}:37 `, "The step 'compute' calls a function of the server's own code"],
    ['a text as its `handler`', FLOW, 'handler: countDays', "handler: 'countDays'", `${FLOW}:37 `, "`handler` names a function that a file in the package's `logic/` exports"],
    ['a `handler` and a `function`', FLOW, 'handler: countDays', "function: 'sendIt', handler: countDays", `${FLOW}:37 `, 'It holds a `function` and a `handler`'],
    ['a function with no `capabilities`', FLOW, ' capabilities: [],', '', `${FLOW}:37 `, "for example `capabilities: ['log']`"],
    ['a function that logs without saying so', RULES, '  return', "  ctx.log.info('counted');\n  return", `${FLOW}:37 `, 'calls `ctx.log.info`, which needs `log`'],
    ['a function that reads records', RULES, '  return', "  (ctx as any).api.object('leave_request').find({});\n  return", `${FLOW}:37 `, "A flow's script step computes a value and cannot use `api.read`"],
  ])('%s', async (_what, file, from, to, at, message) => {
    const found = await findingsOf(changed(from, to, file));
    expect(found).toEqual([expect.stringContaining(message)]);
    expect(found[0]!.slice(0, at.length)).toBe(at);
  });

  it('a function whose types do not fit the step', async () => {
    mkdirSync(join(root, 'node_modules', '@objectstack'), { recursive: true });
    symlinkSync(resolve(import.meta.dirname, '../../../spec'), join(root, 'node_modules', '@objectstack', 'spec'), 'dir');
    const refusalsOf = async (files: FolderFiles): Promise<string[]> => {
      const { made } = await read(files);
      const here = (file: string): string => `packages/${ID}/${file}`;
      return checkHandlerTypes(join(root, 'objectstack.config.ts'), [...made.scripts.values()].map(({ bundled }) => ({ ...bundled, file: here(bundled.file), files: bundled.files.map(here) }))).refusals.map(({ message }) => message);
    };
    expect(await refusalsOf(FOLDER)).toEqual([]);
    expect(await refusalsOf(changed('ctx.input.days * HOURS', 'ctx.input.day * HOURS', RULES))).toEqual([expect.stringMatching(/logic\/rules\.ts:6: Property 'day' does not exist/)]);
    expect(await refusalsOf(changed('ctx: FlowScriptContext<{ days: number }>', 'ctx: { input: { days: number }; api: unknown }', RULES)))
      .toEqual([expect.stringContaining('`countDays` needs `ctx.api`, which a script step does not have.')]);
  }, 60_000);
});
