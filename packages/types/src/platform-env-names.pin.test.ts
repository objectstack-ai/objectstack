// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Every environment name the platform reads is either its own, so no credential
 * reference in metadata reads it, or is named here with the reason it is not.
 *
 * The names are derived from the sources: every authored `.ts` file under
 * `packages/`, comments blanked. A name with an `OS_` or `OBJECTSTACK_` prefix
 * needs no list. Any other name read there, a new alias included, is red until it
 * is on `PLATFORM_ENV_OLDER_NAMES` (`@objectstack/spec/shared`) or on
 * {@link LEFT_OPEN}. A name reached only through a variable is not seen.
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
const OPENS_NOTHING = 'an older spelling of a setting that opens nothing';
const PROCESS = 'a convention of the process or the hosting platform';

/** Names the platform reads and does not keep for itself, each with the reason. */
const LEFT_OPEN: Record<string, string> = {
  GITHUB_CLIENT_ID: VENDOR,
  GITHUB_CLIENT_SECRET: VENDOR,
  GOOGLE_CLIENT_ID: VENDOR,
  GOOGLE_CLIENT_SECRET: VENDOR,
  BETTER_AUTH_URL: OPENS_NOTHING,
  CORS_CREDENTIALS: OPENS_NOTHING,
  CORS_ENABLED: OPENS_NOTHING,
  CORS_MAX_AGE: OPENS_NOTHING,
  CORS_ORIGIN: OPENS_NOTHING,
  LOG_LEVEL: OPENS_NOTHING,
  MCP_SERVER_ENABLED: OPENS_NOTHING,
  MCP_SERVER_NAME: OPENS_NOTHING,
  MCP_SERVER_TRANSPORT: OPENS_NOTHING,
  OBJECTQL_STRICT_HOOKS: OPENS_NOTHING,
  OBJECTQL_WARN_LEGACY_HANDLER: OPENS_NOTHING,
  ROOT_DOMAIN: OPENS_NOTHING,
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

/** `env.NAME` and `env['NAME']`; then the string arguments of a call to a function named for the environment. */
const READS = /\benv\??\.([A-Z][A-Z0-9_]+)\b|\benv(?:\?\.)?\[\s*['"`]([A-Z][A-Z0-9_]+)['"`]/g;
const READER_CALLS = /\b(?:read|resolve|get)\w*Env\w*\(([^()]*)\)/g;
const NAME_LITERAL = /['"`]([A-Z][A-Z0-9_]+)['"`]/g;

const read = (path: string) => readFileSync(join(REPO_ROOT, path), 'utf8');

/** The authored `.ts` sources that match `pattern`; test files, test packages and the example apps left out. */
const sources = (pattern: string) => execFileSync(
  'git', ['grep', '--files-with-matches', '-z', '--untracked', '--text', '-E', '-e', pattern, '--', ':(glob)packages/**/*.ts'],
  { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 1 << 28 },
).split('\0').filter((path) =>
  path.includes('/src/') && !/^packages\/(?:qa|apps)\//.test(path)
  && !/\.(?:d|test|spec|bench|test-support|testkit)\.ts$/.test(path) && !/\/(?:__tests__|__fixtures__)\//.test(path));

/** Every environment name `source` reads. */
function namesRead(source: string): string[] {
  const code = maskComments(source);
  return [
    ...[...code.matchAll(READS)].map((m) => (m[1] ?? m[2])!),
    ...[...code.matchAll(READER_CALLS)].flatMap((call) => [...call[1]!.matchAll(NAME_LITERAL)].map((m) => m[1]!)),
  ];
}

describe('the environment names the platform reads', () => {
  it('are its own, or are left open for a reason', () => {
    const readBy = new Map<string, string>();
    for (const path of sources('[eE]nv')) for (const name of namesRead(read(path))) readBy.set(name, path);
    const bare = [...readBy.keys()].filter((name) => !/^(?:OS|OBJECTSTACK)_/.test(name));
    expect(
      bare.sort(),
      'an environment name with no OS_ prefix: put it on PLATFORM_ENV_OLDER_NAMES if it opens the server, else here with the reason',
    ).toEqual([...PLATFORM_ENV_OLDER_NAMES, ...Object.keys(LEFT_OPEN)].sort());
    expect([...readBy.keys()].filter((name) => /^(?:OS|OBJECTSTACK)_/.test(name) && !isPlatformEnvName(name))).toEqual([]);
  }, 60_000);

  it('are found in each spelling a source reads them by', () => {
    expect(namesRead([
      "process.env.A_ONE; process.env['A_TWO']; env?.A_THREE; // env.IN_A_COMMENT",
      "readEnvWithDeprecation(\n 'OS_X',\n ['A_FOUR', 'A_FIVE'],\n)",
    ].join('\n'))).toEqual(['A_ONE', 'A_TWO', 'A_THREE', 'OS_X', 'A_FOUR', 'A_FIVE']);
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
  });
});
