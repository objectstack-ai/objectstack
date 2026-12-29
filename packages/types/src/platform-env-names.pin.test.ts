// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Every environment name the platform reads is either its own, so no credential
 * reference in metadata reads it, or is named here with the reason it is not.
 *
 * The names are derived from the sources: every authored `.ts` file under
 * `packages/`, comments blanked. A name with an `OS_` or `OBJECTSTACK_` prefix
 * needs no list. Any other name read there, a new alias included, is red until it
 * is on `PLATFORM_ENV_OLDER_NAMES` (`@objectstack/spec/shared`) or on
 * {@link LEFT_OPEN}. A name held in a constant is seen, in its own file or imported by
 * name, and so is an array that `for (const x of …)` or an arrow function in `find`,
 * `some`, `map`, `every`, `filter`, `flatMap` or `forEach` walks. Not seen: any other
 * walk, an object of names, and a name put together at run time. Nor is a name that only a
 * client library reads: {@link READ_BY_A_LIBRARY} says those by hand.
 *
 * A push credential's reference is held here too: it comes from the host's own
 * configuration alone, never from a metadata document.
 */

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';
import { DEFAULT_METADATA_TYPE_REGISTRY } from '@objectstack/spec/kernel';
import { isPlatformEnvName, PLATFORM_ENV_OLDER_NAMES } from '@objectstack/spec/shared';

// The one code/prose separator, typed by its `.d.mts` sibling.
import { maskComments } from '../../../scripts/js-comment-mask.mjs';

const REPO_ROOT = resolve(__dirname, '../../..');

const VENDOR = 'a vendor credential, the app\'s as much as the platform\'s';
const NOT_A_CREDENTIAL = 'an older spelling of a setting that is no credential';
const PROCESS = 'a convention of the process or the hosting platform';

/** Names the platform reads and does not keep for itself, each with the reason. */
const LEFT_OPEN: Record<string, string> = {
  GITHUB_CLIENT_ID: VENDOR,
  GITHUB_CLIENT_SECRET: VENDOR,
  GOOGLE_CLIENT_ID: VENDOR,
  GOOGLE_CLIENT_SECRET: VENDOR,
  BETTER_AUTH_URL: NOT_A_CREDENTIAL,
  CORS_CREDENTIALS: NOT_A_CREDENTIAL,
  CORS_ENABLED: NOT_A_CREDENTIAL,
  CORS_MAX_AGE: NOT_A_CREDENTIAL,
  CORS_ORIGIN: NOT_A_CREDENTIAL,
  LOG_LEVEL: NOT_A_CREDENTIAL,
  MCP_SERVER_ENABLED: NOT_A_CREDENTIAL,
  MCP_SERVER_NAME: NOT_A_CREDENTIAL,
  MCP_SERVER_TRANSPORT: NOT_A_CREDENTIAL,
  OBJECTQL_STRICT_HOOKS: NOT_A_CREDENTIAL,
  OBJECTQL_WARN_LEGACY_HANDLER: NOT_A_CREDENTIAL,
  ROOT_DOMAIN: NOT_A_CREDENTIAL,
  AWS_LAMBDA_FUNCTION_NAME: PROCESS,
  DEBUG: PROCESS,
  DENO_DEPLOYMENT_ID: PROCESS,
  FUNCTIONS_WORKER_RUNTIME: PROCESS,
  FUNCTION_TARGET: PROCESS,
  HOME: PROCESS,
  K_SERVICE: PROCESS,
  LANG: PROCESS,
  LC_ALL: PROCESS,
  LC_MESSAGES: PROCESS,
  NETLIFY: PROCESS,
  NODE_ENV: PROCESS,
  NO_COLOR: PROCESS,
  PATH: PROCESS,
  PATHEXT: PROCESS,
  PORT: PROCESS,
  SHELL: PROCESS,
  STACKBLITZ: PROCESS,
  SYSTEMROOT: PROCESS,
  VERCEL: PROCESS,
  VERCEL_ENV: PROCESS,
};

/** Names on `PLATFORM_ENV_OLDER_NAMES` that no source here reads, each with the library that does. */
const READ_BY_A_LIBRARY: Record<string, string> = {
  PGPASSWORD: 'the Postgres client reads it when the database address holds no password',
};

/** `env.NAME` and `env['NAME']`; then the string arguments of a call to a function named for the environment. */
const READS = /\benv\??\.([A-Z][A-Z0-9_]+)\b|\benv(?:\?\.)?\[\s*['"`]([A-Z][A-Z0-9_]+)['"`]/g;
const READER_CALLS = /\b(?:read|resolve|get)\w*Env\w*\(([^()]*)\)/g;
const NAME_LITERAL = /['"`]([A-Z][A-Z0-9_]+)['"`]/g;
/** The calls whose arguments may be a constant: a reader of variables, not of an `Environment` or an `Envelope`. */
const CONSTANT_CALLS = /\b(?:read|resolve|get)\w*Env(?!ironment|elope)\w*\(([^()]*)\)/g;
/** `const X = 'NAME'` and `const X = ['NAME', …]`. */
const CONSTANTS = /\b(export )?const (\w+)(?:\s*:[^=;]+)?\s*=\s*(['"`][A-Z][A-Z0-9_]+['"`]|(?:Object\.freeze\()?\[[^\]]*\])/g;
/** `import { X } from '…'` and `const { X } = await import('…')`. */
const IMPORTS = /\b(?:import|const)\s*\{([^}]*)\}\s*(?:from|=\s*await import\()\s*['"]([^'"]+)['"]/g;
/** `for (const x of LIST)` and `LIST.find((x) => …)`, where LIST is a constant or an array written there. */
const LOOPS = /\bfor\s*\(const (\w+) of (\w+|\[[^\]]*\])\)/g;
const WALKS = /(\w+|\[[^[\]]*\])\s*\.(?:find|some|map|every|filter|flatMap|forEach)\(\s*\(?(\w+)/g;
const VARIABLE_READS = /\benv(?:\?\.)?\[\s*([A-Za-z_]\w*)\s*\]/g;

const read = (path: string) => readFileSync(join(REPO_ROOT, path), 'utf8');

/**
 * The limit of each case that calls `sources`. Every call greps the whole of `packages/`, which on
 * a cold disk or a busy runner outlasts vitest's 5 s default: that default is a limit for a unit.
 */
const SCAN_TIMEOUT_MS = 60_000;

/** The authored `.ts` sources that match `pattern`; test files, test packages and the example apps left out. */
const sources = (pattern: string) => execFileSync(
  'git', ['grep', '--files-with-matches', '-z', '--untracked', '--text', '-E', '-e', pattern, '--', ':(glob)packages/**/*.ts'],
  { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 1 << 28 },
).split('\0').filter((path) =>
  path.includes('/src/') && !/^packages\/(?:qa|apps)\//.test(path)
  && !/\.(?:d|test|spec|bench|test-support|testkit)\.ts$/.test(path) && !/\/(?:__tests__|__fixtures__)\//.test(path));

const namesIn = (text: string) => [...text.matchAll(NAME_LITERAL)].map((m) => m[1]!);

/** A source with its comments blanked, and the package it is in. */
interface Source { readonly code: string; readonly pkg: string }
/** The names each exported constant holds, by package and constant. */
type Exported = ReadonlyMap<string, readonly string[]>;

const heldBy = (code: string, exportedOnly: boolean) => [...code.matchAll(CONSTANTS)]
  .filter((m) => !exportedOnly || m[1]).map((m) => [m[2]!, namesIn(m[3]!)] as const);

const exportedConstants = (all: Iterable<Source>): Exported =>
  new Map([...all].flatMap(({ code, pkg }) => heldBy(code, true).map(([id, names]) => [`${pkg}#${id}`, names] as const)));

/** The text from `from` to the end of the bracket pair opened next, and of the block after it for a loop. */
function reach(code: string, from: number, pairs: number): string {
  let depth = 0;
  for (let at = from; at < code.length; at += 1) {
    if ('([{'.includes(code[at]!)) depth += 1;
    else if (')]}'.includes(code[at]!) && (depth -= 1) === 0 && (pairs -= 1) === 0) return code.slice(from, at);
  }
  return code.slice(from);
}

/** Every environment name `source` reads; a constant is looked up in its own file, then in what the file imports. */
function namesRead({ code, pkg }: Source, exported: Exported = new Map()): string[] {
  const constants = new Map<string, readonly string[]>();
  for (const [, ids, from] of code.matchAll(IMPORTS)) {
    for (const [, id, alias] of ids!.matchAll(/(\w+)(?:(?:\s+as\s+|\s*:\s*)(\w+))?/g)) {
      const names = exported.get(`${from!.startsWith('.') ? pkg : from!.split('/').slice(0, 2).join('/')}#${id}`);
      if (names) constants.set(alias ?? id!, names);
    }
  }
  for (const [id, names] of heldBy(code, false)) constants.set(id, names);
  const listed = (list: string) => (list.startsWith('[') ? namesIn(list) : constants.get(list) ?? []);
  const readsVariable = (text: string, name: string) => [...text.matchAll(VARIABLE_READS)].some((m) => m[1] === name);
  return [
    ...[...code.matchAll(READS)].map((m) => (m[1] ?? m[2])!),
    ...[...code.matchAll(READER_CALLS)].flatMap((call) => namesIn(call[1]!)),
    ...[...code.matchAll(VARIABLE_READS)].flatMap((m) => constants.get(m[1]!) ?? []),
    ...[...code.matchAll(CONSTANT_CALLS)].flatMap((call) => (call[1]!.match(/\b[A-Za-z_]\w*/g) ?? []).flatMap((id) => constants.get(id) ?? [])),
    ...[...code.matchAll(LOOPS)].filter((m) => readsVariable(reach(code, m.index, 2), m[1]!)).flatMap((m) => listed(m[2]!)),
    ...[...code.matchAll(WALKS)].filter((m) => readsVariable(reach(code, m.index + m[1]!.length, 1), m[2]!)).flatMap((m) => listed(m[1]!)),
  ];
}

describe('the environment names the platform reads', () => {
  it('are its own, or are left open for a reason', () => {
    const readBy = new Map<string, string>();
    const packages = new Map<string, string>();
    const packageOf = (path: string) => {
      const dir = path.slice(0, path.indexOf('/src/'));
      if (!packages.has(dir)) packages.set(dir, (JSON.parse(read(`${dir}/package.json`)) as { name: string }).name);
      return packages.get(dir)!;
    };
    const codes = new Map(sources('[eE]nv').map((path) => [path, { code: maskComments(read(path)), pkg: packageOf(path) }]));
    const exported = exportedConstants(codes.values());
    for (const [path, source] of codes) for (const name of namesRead(source, exported)) readBy.set(name, path);
    const bare = [...readBy.keys()].filter((name) => !/^(?:OS|OBJECTSTACK)_/.test(name));
    expect(
      bare.sort(),
      'an environment name with no OS_ prefix: put it on PLATFORM_ENV_OLDER_NAMES if it is one of the platform\'s own settings, else here with the reason',
    ).toEqual([...PLATFORM_ENV_OLDER_NAMES.filter((name) => !(name in READ_BY_A_LIBRARY)), ...Object.keys(LEFT_OPEN)].sort());
    expect(PLATFORM_ENV_OLDER_NAMES, 'read by a client library').toEqual(expect.arrayContaining(Object.keys(READ_BY_A_LIBRARY)));
    expect([...readBy.keys()].filter((name) => /^(?:OS|OBJECTSTACK)_/.test(name) && !isPlatformEnvName(name))).toEqual([]);
  }, SCAN_TIMEOUT_MS);

  it('are found in each spelling a source reads them by', () => {
    const reads = (code: string, exported?: Exported) => namesRead({ code: maskComments(code), pkg: 'here' }, exported);
    expect(reads([
      "process.env.A_ONE; process.env['A_TWO']; env?.A_THREE; // env.IN_A_COMMENT",
      "readEnvWithDeprecation(\n 'OS_X',\n ['A_FOUR', 'A_FIVE'],\n)",
    ].join('\n'))).toEqual(['A_ONE', 'A_TWO', 'A_THREE', 'OS_X', 'A_FOUR', 'A_FIVE']);
    expect(reads("const HELD = 'B_ONE'; env[HELD]; const OTHER = 'NOT_READ';")).toEqual(['B_ONE']);
    expect(reads("const HELD = 'B_TWO'; readEnvWithDeprecation(HELD);")).toEqual(['B_TWO']);
    expect(reads("const NAMES = ['C_ONE', 'C_TWO'] as const; NAMES.find((name) => env[name]);")).toEqual(['C_ONE', 'C_TWO']);
    expect(reads("for (const name of ['C_THREE']) { use(name); env[name]; }")).toEqual(['C_THREE']);

    const exported = exportedConstants([{ code: "export const HELD = 'B_THREE';", pkg: '@x/there' }]);
    expect(reads("import { HELD as IT } from '@x/there'; env[IT];", exported)).toEqual(['B_THREE']);
    expect(reads("const { HELD: IT } = await import('@x/there'); env[IT];", exported)).toEqual(['B_THREE']);
  });

  it('CONTROL: a name that is not read is not taken for one', () => {
    const reads = (code: string, exported?: Exported) => namesRead({ code, pkg: 'here' }, exported);
    const exported = exportedConstants([{ code: "export const HELD = 'NOT_IMPORTED';", pkg: '@x/there' }]);
    expect(reads('env[HELD];', exported)).toEqual([]);
    expect(reads("const KIND = 'NOT_FOUND'; resolveEnvironment(KIND); readEnvelope(KIND);")).toEqual([]);
    expect(reads("const VERBS = ['GET', 'PUT']; VERBS.map((verb) => call(verb)); keys.map((name) => env[name]);")).toEqual([]);
    expect(reads("for (const name of ['GET']) { call(name); } for (const name of names) { env[name]; }")).toEqual([]);
  });
});

describe('a push credential\'s reference', () => {
  it('comes from the host\'s configuration: no metadata type is a push configuration', () => {
    expect(DEFAULT_METADATA_TYPE_REGISTRY.map((entry) => entry.type).filter((type) => /push/i.test(type))).toEqual([]);
  });

  it('is read by the push service alone, from the served stack\'s `push` key', () => {
    const naming = (name: string) => sources(name)
      .filter((path) => !path.startsWith('packages/services/service-push/') && maskComments(read(path)).includes(name));
    expect(naming('envPushCredentialResolver')).toEqual([]);
    expect(naming('PushServicePlugin')).toEqual(['packages/core/src/capability-providers.ts']);
    expect(naming('resolvePushCapabilityArg')).toEqual(['packages/core/src/capability-composition.ts']);
  }, SCAN_TIMEOUT_MS);
});
