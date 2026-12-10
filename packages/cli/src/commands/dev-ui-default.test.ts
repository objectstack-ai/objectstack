// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * PIN — `os dev` serves the Console by default, says so in its help, and
 * `--no-ui` reaches the `serve` child.
 *
 * Measured before this change: `dev` declared `ui` as a bare boolean (no
 * default, no `allowNo`) described as "Enable the bundled Console portal", and
 * forwarded `--ui` to its `serve` child only when given. `serve` declares `ui`
 * default-on, so `os dev` already served the Console without the flag — the
 * help text described an opt-in that changed nothing — and `os dev --no-ui`
 * was refused as a nonexistent flag.
 *
 * Instrument: oclif's own parser over the command's real declarations, fed
 * into the one function that decides the child's argument
 * (`devServeUiArg`). A spawned boot would cost a kernel boot per case and
 * prove nothing further about the argv. The help wording itself is not pinned:
 * the declared default is what `--help` renders, and that is asserted.
 */

import { describe, expect, it } from 'vitest';
import { Parser } from '@oclif/core';
import Dev, { devServeUiArg } from './dev.js';
import Serve from './serve.js';

const parse = (argv: string[]) =>
  Parser.parse(argv, { flags: Dev.flags, args: Dev.args, strict: true });

describe('`os dev --ui` is default-on, and `--no-ui` is a real spelling', () => {
  it('declares the `serve` shape: default true, allowNo', () => {
    expect(Dev.flags.ui.default).toBe(true);
    expect(Dev.flags.ui.allowNo).toBe(true);
    // The two commands must not drift: `dev` forwards to `serve`.
    expect(Serve.flags.ui.default).toBe(Dev.flags.ui.default);
    expect(Serve.flags.ui.allowNo).toBe(true);
  });

  it('the help text states the default rather than an opt-in', () => {
    expect(Dev.flags.ui.description).toContain('(default: true)');
    expect(Dev.flags.ui.description).not.toMatch(/^Enable\b/);
  });

  it('no flag parses as on, and the child is told `--ui`', async () => {
    const { flags } = await parse([]);
    expect(flags.ui).toBe(true);
    expect(devServeUiArg(flags.ui)).toBe('--ui');
  });

  it('`--no-ui` parses as off, and the child is told `--no-ui`', async () => {
    const { flags } = await parse(['--no-ui']);
    expect(flags.ui).toBe(false);
    expect(devServeUiArg(flags.ui)).toBe('--no-ui');
  });

  it('CONTROL: `--ui` still parses as on', async () => {
    const { flags } = await parse(['--ui']);
    expect(flags.ui).toBe(true);
    expect(devServeUiArg(flags.ui)).toBe('--ui');
  });

  it('the child accepts what it is told: `serve` parses `--no-ui` as off', async () => {
    const { flags } = await Parser.parse(['--no-ui'], { flags: Serve.flags, args: Serve.args, strict: true });
    expect(flags.ui).toBe(false);
  });
});
