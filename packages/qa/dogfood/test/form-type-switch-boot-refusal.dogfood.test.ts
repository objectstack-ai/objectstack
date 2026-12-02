// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [ADR-0159 D7] A runtime on protocol major 19 serves a database only once the
// protocol-19 switch is recorded on it, and the refusal is the way through,
// never a dead end.
//
// Measured here end to end, on the showcase composition over SQLite files:
//
//  1. a database an earlier boot left behind, with no switch record, is
//     refused, naming the command. It stores no form in an old shape at all:
//     the command still has to run once, because only its census can say so;
//  2. `os migrate protocol --to 19` previews and writes nothing; with
//     `--apply --yes` it records the switch — through the real CLI binary,
//     with the arguments, working directory and environment an operator's run
//     has, and with no boot in between;
//  3. the next boot is served;
//  4. a database this boot creates from empty needs no command: the boot
//     records the switch itself as a birth marker, and the boot after it reads
//     that record like any other.
//
// The guard is composed here as `os serve` composes it: its own plugin, judged
// in its own `start()`. A boot without it (`bootShowcase` composes none of its
// own) is how step 1's database comes to exist with no record.

import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, describe, expect, it } from 'vitest';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { FormTypeSwitchBootGuardPlugin, isFormTypeSwitchBootRefusal } from '@objectstack/runtime';
import { FORM_TYPE_SWITCH_MIGRATION_ID } from '@objectstack/spec/system';
import { bootShowcase } from './showcase-boot.js';

const SHOWCASE_DIR = fileURLToPath(new URL('../../../../examples/app-showcase/', import.meta.url));
const CLI_ROOT = dirname(createRequire(import.meta.url).resolve('@objectstack/cli/package.json'));
const CLI_BIN = join(CLI_ROOT, 'bin', 'run.js');

interface MarkerRow { verified_at: unknown; applied_at: unknown; blocking: unknown; details: unknown }

/** The switch record of `file`, read on a connection of our own; undefined when there is none. */
function switchMarker(file: string): MarkerRow | undefined {
  const db = new DatabaseSync(file);
  try {
    return db.prepare('SELECT verified_at, applied_at, blocking, details FROM sys_migration WHERE id = ?')
      .get(FORM_TYPE_SWITCH_MIGRATION_ID) as MarkerRow | undefined;
  } finally {
    db.close();
  }
}

/** The guard's refusal down a failed boot's `cause` chain (the kernel reports a failed `start()` as its own error). */
function refusalIn(error: unknown): unknown {
  for (let e = error, depth = 0; !!e && typeof e === 'object' && depth < 8; e = (e as { cause?: unknown }).cause, depth++) {
    if (isFormTypeSwitchBootRefusal(e)) return e;
  }
  return undefined;
}

/** A boot of the showcase over `file`; with `guard`, the switch guard composed as `os serve` composes it. The failure, or null. */
async function boot(file: string, guard: boolean): Promise<unknown> {
  try {
    const stack = await bootShowcase({
      databaseFile: file,
      security: new SecurityPlugin({ defaultPermissionSets: [...securityDefaultPermissionSets] }),
      extraPlugins: guard ? [new FormTypeSwitchBootGuardPlugin()] : [],
    });
    await stack.stop();
    return null;
  } catch (error) {
    return error;
  }
}

/** `os migrate protocol --to 19` over `file`, through the real binary, run from the showcase's directory. */
const protocolCommand = (file: string, args: string[]) => spawnSync(process.execPath, [
  CLI_BIN, 'migrate', 'protocol', '--to', '19', '--database-url', `file:${file}`, ...args,
], { cwd: SHOWCASE_DIR, encoding: 'utf8', timeout: 300_000, env: { ...process.env, NO_COLOR: '1' } });

describe('[ADR-0159 D7] a database with no protocol-19 switch record is refused, and the named command is the way through', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dogfood-form-type-switch-'));
  const file = join(dir, 'showcase.db');
  /**
   * The command's output, copied the moment the switch is recorded. An
   * operator's refused `os serve` process has exited before the command runs;
   * the refused boot here lives on in this process with its SQLite driver
   * never torn down (bootstrap failed before any handle came back), so the
   * next boot reads the copied bytes, which is the operator's sequence.
   */
  const switched = join(dir, 'showcase.switched.db');
  let refusal: unknown;

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('1. a database an earlier boot left with no switch record is refused, naming the command', async () => {
    expect(await boot(file, false), 'the boot that leaves the database behind').toBeNull();
    expect(switchMarker(file), 'a boot without the guard records no switch').toBeUndefined();

    refusal = refusalIn(await boot(file, true));
    expect(refusal, 'the boot was refused for the missing switch record').toBeDefined();
    expect((refusal as { reason?: string }).reason).toBe('absent');
    expect(String((refusal as Error).message)).toContain("'os migrate protocol --to 19 --apply --yes'");
    expect(switchMarker(file), 'a refused boot records nothing').toBeUndefined();
  }, 480_000);

  it('2. the command previews without writing, then records the switch with no boot in between', () => {
    expect(refusal).toBeDefined();
    const preview = protocolCommand(file, []);
    expect(preview.status, `${preview.stdout}\n${preview.stderr}`).toBe(0);
    expect(switchMarker(file), 'the preview records nothing').toBeUndefined();

    const run = protocolCommand(file, ['--apply', '--yes']);
    expect(run.status, `${run.stdout}\n${run.stderr}`).toBe(0);
    const marker = switchMarker(file);
    expect(marker?.verified_at, 'the command verified its record').toBeTruthy();
    expect(Number(marker?.blocking)).toBe(0);
    copyFileSync(file, switched);
  }, 640_000);

  it('3. the next boot is served', async () => {
    expect(await boot(switched, true)).toBeNull();
  }, 240_000);

  it('4. a database the boot creates from empty records the switch itself, and the boot after it is served', async () => {
    const born = join(dir, 'born.db');
    expect(await boot(born, true)).toBeNull();
    const marker = switchMarker(born);
    expect(marker?.verified_at, 'the birth marker is a verified record').toBeTruthy();
    expect(Number(marker?.blocking)).toBe(0);
    // No ceremony ran: the record says how the database came to be, not that forms were moved.
    expect(marker?.applied_at ?? null).toBeNull();
    const details = typeof marker?.details === 'string' ? JSON.parse(marker.details) : marker?.details;
    expect(details?.birth?.protocol).toBe(19);

    expect(await boot(born, true)).toBeNull();
    expect(switchMarker(born)?.details, 'the second boot reads the record and leaves it as it is').toEqual(marker?.details);
  }, 480_000);
});
