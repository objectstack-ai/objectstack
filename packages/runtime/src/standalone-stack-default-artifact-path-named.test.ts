// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// A stale `dist/objectstack.json` is booted by the default artifact path, and
// the refusal it earns must name that file.
//
// `createStandaloneStack` falls back to `<cwd>/dist/objectstack.json` when
// neither `artifactPath` nor `OS_ARTIFACT_PATH` names an artifact. A leftover
// `objectstack dev --compile` output carrying only `permissions` + `plugins`
// (no manifest) reaches `AppPlugin`, which refuses with the bundle's KEYS and
// nothing else — read in a host's CI, that looked like the host's own config
// being refused. This file pins both halves of the fix:
//
//   - the refusal names the artifact path and where the path came from, and
//     keeps AppPlugin's own refusal as `cause`;
//   - the fallback, when taken and a file is found, is logged once, naming
//     the path; a NAMED artifact does not print that line.

import { describe, it, expect, afterEach, vi } from 'vitest';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStandaloneStack } from './standalone-stack.js';

// Paid at collection, not inside a case's clock (check:test-source-alias).
import '@objectstack/metadata';
import '@objectstack/objectql';
import '@objectstack/service-datasource';

const TIMEOUT = 60_000;

/** The stale shape: app-category keys, no manifest. */
const STALE_ARTIFACT = {
  permissions: [{ name: 'stale_profile', label: 'Stale', objects: {} }],
  plugins: [],
};

const VALID_ARTIFACT = {
  manifest: { id: 'com.test.default-artifact-path', name: 'default_artifact_path', type: 'app', version: '1.0.0' },
  objects: [],
};

const FALLBACK_LINE = /\[StandaloneStack\] booting the compiled artifact at '([^']+)'/;

describe('createStandaloneStack — the default artifact path is named on fallback and in the refusal', () => {
  const dirs: string[] = [];
  const cwd = process.cwd();
  const savedArtifactPath = process.env.OS_ARTIFACT_PATH;

  afterEach(() => {
    vi.restoreAllMocks();
    process.chdir(cwd);
    if (savedArtifactPath === undefined) delete process.env.OS_ARTIFACT_PATH;
    else process.env.OS_ARTIFACT_PATH = savedArtifactPath;
    for (const d of dirs.splice(0)) {
      try { rmSync(d, { recursive: true, force: true }); } catch { /* noop */ }
    }
  });

  /** A project dir whose `dist/objectstack.json` holds `artifact`; cwd moved into it. */
  function projectWithDefaultArtifact(artifact: unknown): { dir: string; artifactPath: string } {
    // realpath: macOS tmpdir is a symlink, and the path the stack resolves is cwd-based.
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'os-default-artifact-path-')));
    dirs.push(dir);
    mkdirSync(join(dir, 'dist'));
    const artifactPath = join(dir, 'dist', 'objectstack.json');
    writeFileSync(artifactPath, JSON.stringify(artifact));
    delete process.env.OS_ARTIFACT_PATH;
    process.chdir(dir);
    return { dir, artifactPath };
  }

  function fallbackLines(warn: { mock: { calls: unknown[][] } }): string[] {
    return warn.mock.calls.map((c: unknown[]) => String(c[0])).filter((l: string) => FALLBACK_LINE.test(l));
  }

  it('a stale default artifact is refused naming its path, its origin, and keeping AppPlugin\'s refusal as cause', async () => {
    const { dir, artifactPath } = projectWithDefaultArtifact(STALE_ARTIFACT);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const err = await createStandaloneStack({
      projectRoot: dir,
      databaseUrl: `file:${join(dir, 'app.db')}`,
    }).then(() => undefined, (e: unknown) => e as Error & { cause?: unknown });

    expect(err).toBeInstanceOf(Error);
    expect(err!.message).toContain(artifactPath);
    expect(err!.message).toContain('neither `artifactPath` nor OS_ARTIFACT_PATH named one');
    expect(err!.cause).toBeInstanceOf(Error);
    expect((err!.cause as Error).message).toMatch(/no manifest\.id \/ manifest\.name/);

    // The fallback was taken and found a file: one line, naming the path.
    const lines = fallbackLines(warn);
    expect(lines).toHaveLength(1);
    expect(lines[0].match(FALLBACK_LINE)![1]).toBe(artifactPath);
  }, TIMEOUT);

  it('a NAMED stale artifact is refused naming the path and `artifactPath`, with no fallback line', async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'os-named-artifact-path-')));
    dirs.push(dir);
    const artifactPath = join(dir, 'stale.json');
    writeFileSync(artifactPath, JSON.stringify(STALE_ARTIFACT));
    delete process.env.OS_ARTIFACT_PATH;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const err = await createStandaloneStack({
      projectRoot: dir,
      databaseUrl: `file:${join(dir, 'app.db')}`,
      artifactPath,
    }).then(() => undefined, (e: unknown) => e as Error);

    expect(err).toBeInstanceOf(Error);
    expect(err!.message).toContain(artifactPath);
    expect(err!.message).toContain('(`artifactPath`)');
    expect(fallbackLines(warn)).toHaveLength(0);
  }, TIMEOUT);

  // CONTROL: a well-formed default artifact still composes; only the line is added.
  it('a valid default artifact composes and logs the fallback line once', async () => {
    const { dir, artifactPath } = projectWithDefaultArtifact(VALID_ARTIFACT);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const stack = await createStandaloneStack({
      projectRoot: dir,
      databaseUrl: `file:${join(dir, 'app.db')}`,
    });

    expect(stack.plugins.some((p: { name?: string }) => p?.name === 'plugin.app.com.test.default-artifact-path')).toBe(true);
    const lines = fallbackLines(warn);
    expect(lines).toHaveLength(1);
    expect(lines[0].match(FALLBACK_LINE)![1]).toBe(artifactPath);
  }, TIMEOUT);
});
