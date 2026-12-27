// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `childEnv()` starts every child with `fixtures/exit-hang-preload.cjs` (#45844).
 * Remove this file together with the preload; its header says when.
 */

import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { childEnv } from './helpers/serve-process.js';

const PRELOAD = /--require="[^"]*exit-hang-preload\.cjs"/g;

describe('childEnv() keeps a child from hanging at its exit on Node 24', () => {
  it('adds the preload once, and keeps what NODE_OPTIONS already holds', () => {
    const { NODE_OPTIONS } = childEnv({ NODE_OPTIONS: '--no-warnings' });
    expect(NODE_OPTIONS).toMatch(/^--no-warnings --require=/);
    expect(NODE_OPTIONS?.match(PRELOAD)).toHaveLength(1);
    expect(childEnv({ NODE_OPTIONS })).toMatchObject({ NODE_OPTIONS });
    expect(childEnv({ NODE_OPTIONS: undefined }).NODE_OPTIONS?.match(PRELOAD)).toHaveLength(1);
  });

  it('turns Maglev off in the child, whatever its Node has as default', () => {
    const probe = ['--allow-natives-syntax', '-p', '%IsMaglevEnabled()'];
    expect(spawnSync(process.execPath, probe, { encoding: 'utf8', env: childEnv() }).stdout.trim()).toBe('false');
    // Without the preload the same child has it on, wherever Node turns it on.
    const [major] = process.versions.node.split('.').map(Number);
    if (major >= 24) {
      expect(spawnSync(process.execPath, probe, { encoding: 'utf8', env: { PATH: process.env.PATH } }).stdout.trim()).toBe('true');
    }
  });
});
