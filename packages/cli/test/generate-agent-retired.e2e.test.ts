// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * PIN (commit 15b63e85a) — `os g agent` is gone, and its refusal names the replacement.
 *
 * The generator scaffolded into `src/agents` while ADR-0063 §2 kept every
 * agent the platform's: the runtime catalog filtered out any other agent
 * record, so the file it wrote passed `os validate`, published without
 * complaint, and then never appeared. That reason ended with ADR-0164 D1,
 * which lets a package declare its own agent. The command stays retired
 * because no scaffold is maintained for that shape, and the refusal says so:
 * it names ADR-0164, the hand-written `defineAgent` file and `writeBack`, and
 * still points at `os g skill` for extending chat.
 *
 * Deleting the entry alone would have moved the silence one step earlier
 * rather than ending it: `Unknown type: agent` followed by the surviving
 * roster tells the author their spelling is not on the list, and the natural
 * next move is to hunt for the right spelling of something that no longer
 * exists. So the assertions below are about the CONTENT of the refusal, not
 * only about its absence from the roster — a bare "unknown generator" passes
 * every "the type is gone" assertion and fails this file.
 *
 * Assertions are on a REAL CHILD PROCESS and on stdout, for the two reasons
 * `invocation-loudness.e2e.test.ts` documents at length: `process.exitCode`
 * inside a vitest worker is not an exit status (a CI script judges this
 * command by `$?`), and these commands print through `utils/format.ts`, whose
 * `printError` writes to stdout. Spawned through `bin/run-dev.js` + `node` so the
 * suite does not depend on `packages/cli/dist` having been built.
 *
 * The refusal's pointer at skills is asserted here only as TEXT. That the
 * command it now names actually exists and writes a loadable file is pinned
 * next door, in `generate-skill.e2e.test.ts` (commit 1c3a46f87) — when this message was
 * first written there was no `os g skill` to point at, and it said so.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { childEnv } from './helpers/serve-process.js';

const HERE = resolve(fileURLToPath(import.meta.url), '..');
const CLI = resolve(HERE, '../bin/run-dev.js');

/** oclif cold start, with every command module loaded; ~2-10 s when healthy. */
const RUN_TIMEOUT_MS = 180_000;

interface Run {
  code: number;
  stdout: string;
  stderr: string;
}

function runCli(args: string[], cwd: string): Promise<Run> {
  return new Promise((resolvePromise) => {
    execFile(
      process.execPath,
      args,
      { cwd, maxBuffer: 8 * 1024 * 1024, env: childEnv({ NO_COLOR: '1' }) },
      (err, stdout, stderr) => {
        resolvePromise({
          // `err.code` is the real exit status; null/undefined means the child
          // was signalled — a different failure, never reported as 0.
          code: err
            ? typeof (err as { code?: unknown }).code === 'number'
              ? (err as unknown as { code: number }).code
              : 1
            : 0,
          stdout: String(stdout),
          stderr: String(stderr),
        });
      },
    );
  });
}

let dir: string;
let retired: Run;
let unknown: Run;
let survivor: Run;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'os-g-agent-retired-'));

  // Sequential on purpose: three cold CLI starts, each loading every command
  // module, in a container several agents share.
  retired = await runCli([CLI, 'g', 'agent', 'support'], dir);
  unknown = await runCli([CLI, 'g', 'nonexistent-type', 'support'], dir);
  survivor = await runCli([CLI, 'g', 'object', 'customer', '--dry-run'], dir);
}, RUN_TIMEOUT_MS);

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('[#10359] `os g agent` is retired', () => {
  it('fails instead of scaffolding — a CI script that still calls it stops', () => {
    expect(retired.code).toBe(1);
  });

  it('says the command was RETIRED, not that the type is unrecognised', () => {
    expect(retired.stdout).toContain('was retired');
    // The generic branch would have swallowed the whole explanation.
    expect(retired.stdout).not.toContain('Unknown type:');
  });

  it('names the decision that opened the type, and no longer calls agents platform-internal', () => {
    expect(retired.stdout).toContain('ADR-0164');
    expect(retired.stdout).not.toContain('ADR-0063');
    expect(retired.stdout).not.toContain('platform-internal');
    // The pre-ADR-0164 claim that an authored agent is dropped on the floor.
    expect(retired.stdout).not.toContain('never appears');
  });

  it('says what to write by hand: `defineAgent`, `writeBack`, and the platform names it may not take', () => {
    expect(retired.stdout).toContain('defineAgent');
    expect(retired.stdout).toContain('writeBack');
    expect(retired.stdout).toContain('src/agents/');
    expect(retired.stdout).toContain('`ask`');
    expect(retired.stdout).toContain('`build`');
  });

  it('points the author at SKILLS for extending chat — the half a bare removal would drop', () => {
    expect(retired.stdout).toContain('SKILL');
    expect(retired.stdout).toContain('src/skills/');
    expect(retired.stdout).toContain('defineSkill');
  });

  it('writes nothing — no `src/agents/`, no barrel index', () => {
    expect(existsSync(join(dir, 'src', 'agents'))).toBe(false);
    expect(existsSync(join(dir, 'src'))).toBe(false);
  });
});

describe('[#10359] the roster no longer advertises `agent`', () => {
  it('omits `agent` from the available types an unknown spelling prints', () => {
    expect(unknown.code).toBe(1);
    expect(unknown.stdout).toContain('Unknown type:');
    expect(unknown.stdout).toContain('Available types:');
    expect(unknown.stdout).not.toMatch(/^\s*agent\s/m);
  });

  it('still lists the six that survive', () => {
    for (const type of ['object', 'view', 'action', 'flow', 'dashboard', 'app']) {
      expect(unknown.stdout).toContain(type);
    }
  });
});

describe('[#10359] the generators that were not retired still work', () => {
  it('`os g object … --dry-run` still previews a typed object file', () => {
    expect(survivor.code).toBe(0);
    expect(survivor.stdout).toContain('Dry run');
    // [#20270] The object template declares the object with
    // `ObjectSchema.create` since #20195 (0bd11261e). Asserted as that SHAPE —
    // `ObjectSchema` among the named imports from `@objectstack/spec/data`, and
    // the factory call — never as one exact import line: the copied
    // `import * as Data` line this replaced went stale when the template
    // changed, and turned this nightly case red on main.
    // The binding is a PascalCase NAMED export (ruling 7690621767 on #40627,
    // landed by #41288) and the file carries no default export: asserted as
    // the export shape, so the lower-case `const customer` this pinned before
    // cannot pass again, and neither can a default export beside the named one.
    expect(survivor.stdout).toMatch(/import \{[^}]*\bObjectSchema\b[^}]*\} from '@objectstack\/spec\/data';/);
    expect(survivor.stdout).toMatch(/export const Customer = ObjectSchema\.create\(\{/);
    expect(survivor.stdout).not.toMatch(/\bexport default\b/);
  });
});
