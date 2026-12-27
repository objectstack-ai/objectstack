// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The map of the app's objects that `os generate types` writes, read by the
 * compiler: the file is generated from a small stack, set beside hook, action
 * and job code, and type-checked against the spec's built declarations, which
 * is what an app has.
 *
 * Two programs, because the map is global to one: the first holds the
 * generated file, the second no map at all, where code written against the
 * types must compile as it does today.
 */

import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import ts from 'typescript';
import { generateTypesFromConfig } from '../src/commands/generate.js';

const HERE = dirname(fileURLToPath(import.meta.url));

/** The errors of `files` in one program, as `file(line): TSnnnn message`. */
function typeErrors(files: Record<string, string>): string[] {
  const at = (name: string) => resolve(HERE, '__app__', name);
  const texts = new Map(Object.entries(files).map(([name, text]) => [at(name), text]));
  const options: ts.CompilerOptions = {
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    types: [],
  };
  const host = ts.createCompilerHost(options);
  const { getSourceFile, fileExists, readFile } = host;
  host.fileExists = (file) => texts.has(file) || fileExists(file);
  host.readFile = (file) => texts.get(file) ?? readFile(file);
  host.getSourceFile = (file, ...rest) =>
    texts.has(file) ? ts.createSourceFile(file, texts.get(file)!, ts.ScriptTarget.ES2022, true) : getSourceFile(file, ...rest);
  const program = ts.createProgram([...texts.keys()], options, host);
  return [...texts.keys()].flatMap((file) => {
    const source = program.getSourceFile(file)!;
    return [...program.getSyntacticDiagnostics(source), ...program.getSemanticDiagnostics(source)].map((d) => {
      const line = source.getLineAndCharacterOfPosition(d.start ?? 0).line + 1;
      return `${file.split('/').pop()}(${line}): TS${d.code} ${ts.flattenDiagnosticMessageText(d.messageText, ' ')}`;
    });
  });
}

/** Two packages, a shared picklist one of them extends, and a field one adds to the other's object. */
const STACK = {
  packages: [
    { manifest: {
      id: 'com.example.stock', name: 'Stock', version: '1.0.0', type: 'app',
      objects: [
        {
          name: 'app_batch',
          label: 'Batch',
          fields: {
            code: { type: 'text', label: 'Code */ here', required: true },
            expires_on: { type: 'date' },
            note: { type: 'text' },
          },
        },
        {
          name: 'app_move',
          label: 'Move',
          fields: {
            kind: { type: 'select', required: true, options: [{ label: 'In', value: 'receipt' }, { label: 'Out', value: 'issue' }] },
            reason: { type: 'select', picklist: 'reason' },
            tags: { type: 'multiselect', options: [{ label: 'Late', value: 'late' }] },
            quantity: { type: 'number', required: true },
            batch: { type: 'lookup', reference: 'app_batch' },
            keeper: { type: 'user' },
            total: { type: 'formula', returnType: 'currency', expression: 'record.quantity * 2.0' },
            lines: { type: 'summary' },
            photo: { type: 'image' },
            payload: { type: 'json' },
          },
        },
      ],
      picklists: [{ name: 'reason', label: 'Reason', options: [{ label: 'Sale', value: 'sale' }] }],
    } },
    { manifest: {
      id: 'com.example.more', name: 'More', version: '1.0.0', type: 'app',
      objects: [{ name: 'app_note', label: 'Note', fields: { text: { type: 'textarea' } } }],
      picklistExtensions: [{ extend: 'reason', options: [{ label: 'Own use', value: 'own_use' }] }],
      objectExtensions: [{ extend: 'app_batch', fields: { colour: { type: 'text' } } }],
    } },
  ],
};

const TYPES = generateTypesFromConfig(STACK);

const HEAD = `
import type { AppObjectName, AppRecord, AppRecordWrite, AppWhere, BodyApi, Hook, HookContext } from '@objectstack/spec/data';
import type { ActionContext } from '@objectstack/spec/ui';
import type { JobContext } from '@objectstack/spec/system';
`;

/** Right in both programs: with the generated map, and with no map. */
const RIGHT = `${HEAD}
export async function onMove(ctx: HookContext<'app_move', 'beforeUpdate'>) {
  const { id, kind } = { ...ctx.previous, ...ctx.input };
  if (kind === 'issue') ctx.input.quantity = -1;
  const late = await ctx.api.object('app_move').find({ where: { id, batch: { expires_on: null } }, orderBy: [{ field: 'quantity', order: 'desc' }] });
  await ctx.api.object('app_batch').update({ colour: 'red' }, { where: { code: 'B1' }, multi: true });
  await ctx.api.object('app_move').updateEach(late.map((move) => ({ where: { id: move.id, quantity: move.quantity }, data: { quantity: 0 } })));
  return late.map((move) => move.quantity + 1);
}
export async function close(ctx: ActionContext<'app_move', { reason: 'sale' | 'own_use' }>) {
  await ctx.api.object('app_move').updateById(ctx.recordId, { reason: ctx.input.reason, tags: ['late'], keeper: ctx.user.id, photo: 'file_1' });
  await ctx.api.object('app_move').update({ id: ctx.recordId }, { increment: { quantity: { by: -1, min: 0 } } });
  return ctx.record.quantity;
}
export async function nightly(ctx: JobContext) {
  const people = await ctx.api.object('sys_user').find({ where: { email: null } });
  await ctx.api.object('app_note').insert({ text: people[0].name });
}
/** The functions an app's code shares: any of its objects, by name. */
export async function touch(api: BodyApi, name: AppObjectName, id: string) {
  const repo = api.object(name);
  const [row] = await repo.find({ where: { id: { $in: [id] } }, limit: 1 });
  const one = await repo.findOne({ where: { id } });
  const made = await repo.insert({ id });
  const saved = await repo.update({ id });
  return [row.id, one?.id, made.id, saved?.id];
}
export async function store<O extends AppObjectName>(api: BodyApi, name: O, row: AppRecordWrite<O>): Promise<AppRecord<O>> {
  return api.object(name).insert(row);
}
export async function setAll<O extends AppObjectName>(api: BodyApi, name: O, where: { id: string } & AppWhere<O>, data: AppRecordWrite<O> & { id?: never }) {
  return api.object(name).updateEach([{ where, data }]);
}
export async function drain(api: BodyApi, ids: string[]) {
  const data: AppRecordWrite<'app_move'> & { id?: never } = { quantity: 0 };
  return api.object('app_move').updateEach(ids.map((id) => ({ where: { id }, data })));
}
/** A name known as a string only. */
export const named = (api: BodyApi, name: string) => api.object(name as AppObjectName).count();
/** An inline handler takes the typed context. */
export const hook: Hook = {
  name: 'app_move_check',
  object: 'app_move',
  events: ['beforeUpdate'],
  handler: async (ctx: HookContext<'app_move', 'beforeUpdate'>) => {
    ctx.input.quantity = ctx.previous.quantity;
  },
};
/** A hook with no object named is what it was before the map. */
export const before = (ctx: HookContext) => [ctx.input.anything, ctx.previous?.anything, ctx.api?.object('anything'), ctx.ql];
`;

/** One line, one mistake each. */
const WRONG = `${HEAD}
export async function wrong(ctx: HookContext<'app_move', 'beforeUpdate'>) {
  await ctx.api.object('app_mvoe').find();
  await ctx.api.object('app_batch').find({ where: { expires: null } });
  void ctx.previous.quantty;
  await ctx.api.object('app_batch').insert({ code: 'B1', expires: null });
  ctx.input.kind = 'reciept';
  await ctx.api.object('app_move').insert({ reason: 'sold' });
  await ctx.api.object('app_move').insert({ total: 1 });
  await ctx.api.object('app_move').insert({ lines: 1 });
  await ctx.api.object('app_batch').find({ where: { colur: 'red' } });
  await ctx.api.object('app_move').find({ where: { batch: { expires: null } } });
}
`;

describe('os generate types: the map of the app\'s objects', () => {
  it('leaves the record interfaces as they were, above the map', () => {
    const map = TYPES.indexOf('/** A Batch row as a read answers it. */');
    expect(TYPES.slice(0, map)).toContain('export interface AppMoveRecord {\n  id: string;\n  kind: string;\n  reason?: string;');
    expect(TYPES.slice(0, map)).not.toContain('organization_id');
    expect(TYPES.slice(map)).not.toContain('Record {');
  });

  it('types each object as it is read and as it is written', () => {
    const entry = (name: string) => TYPES.slice(TYPES.indexOf(`export interface ${name} `)).split('\n}')[0];
    const row = entry('AppMoveRow');
    expect(row).toContain("  kind: 'receipt' | 'issue';");
    expect(row).toContain("  reason: 'sale' | 'own_use' | null;");
    expect(row).toContain("  tags: ('late')[] | null;");
    expect(row).toContain('  total: number | null;');
    expect(row).toContain('  photo: string | Data.FileValue | Data.FileRefusedValue | null;');
    expect(row).toContain('  created_at: string | null;');
    expect(entry('AppBatchRow')).toContain('  colour: string | null;');
    expect(entry('AppMoveWrite')).toContain("extends Partial<Omit<AppMoveRow, 'total' | 'lines' | 'photo'>> {\n  photo?: string | null;");
    expect(TYPES).toMatch(/app_move: \{ read: AppMoveRow; write: AppMoveWrite; links: \{ .*batch: 'app_batch'; keeper: 'sys_user' \} \};/);
  });

  it('makes each wrong name a type error, and nothing else', () => {
    const errors = typeErrors({ 'objectstack.d.ts': TYPES, 'right.ts': RIGHT, 'wrong.ts': WRONG });
    expect(errors.filter((error) => !error.startsWith('wrong.ts'))).toEqual([]);
    const lines = WRONG.split('\n');
    const wrong = lines.flatMap((line, i) => (/^ {2}(await|void|ctx)/.test(line) ? [i + 1] : []));
    expect(wrong).toHaveLength(10);
    expect(errors.map((error) => Number(/\((\d+)\)/.exec(error)![1]))).toEqual(wrong);
  }, 60_000);

  it('without a map, the same code compiles, wrong names included', () => {
    expect(typeErrors({ 'right.ts': RIGHT, 'wrong.ts': WRONG })).toEqual([]);
  }, 60_000);

  it('a stack with no objects gets no map', () => {
    expect(generateTypesFromConfig({})).not.toContain('AppObjects');
  });
});
