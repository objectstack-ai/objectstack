// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os serve` does not tell the operator to remove a packageless cloud token
 * whose provider the HOST mounted in its own `plugins[]` — asserted over the
 * real `os serve` process.
 *
 * ## The defect
 *
 * An enterprise host (cloud's objectos-ee composition) mounts `AiSeatPlugin`
 * and `AiGovernancePlugin` itself, and the app it serves declares
 * `requires: ['governance', 'ai-seat']`. The start-up line for declared tokens
 * nothing here mounts read those two as unmounted, because a cloud row with
 * `package: null` gives the judgement nothing to match, and printed
 * `Capability "governance" is provided only by a cloud runtime and has no
 * open-edition provider … Remove "governance" from \`requires\`` while the same
 * boot's plugin table listed both providers.
 *
 * ## What is pinned, in one boot
 *
 *   - the two tokens whose providers the config mounts (fixtures carrying the
 *     providers' registered names and class names) get no start-up line;
 *   - CONTROL, same boot: `audit-compliance`, declared with no provider
 *     mounted, still gets the line, so the start-up check itself still runs.
 *
 * The identity table and its per-token cases are unit-level, in
 * `capability-preflight.test.ts`; this file pins the WIRING, that `serve`
 * hands the judgement the host's own `plugins[]`.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runServe, type ServeRun } from './helpers/serve-process.js';
import { defineStackSourceFromLiteral, linkSpec } from './helpers/define-stack-fixture.js';

/** The start-up line's opening, for one packageless cloud token. */
const unmountedLine = (token: string) =>
  `Capability "${token}" is provided only by a cloud runtime and has no open-edition provider`;

const FIXTURE_PLUGINS = `
class AiSeatPlugin {
  name = 'com.objectstack.security.ai-seat';
  version = '0.0.0';
  async init() {}
  async start() {}
}
class AiGovernancePlugin {
  name = 'com.objectstack.security.ai-governance';
  version = '0.0.0';
  async init() {}
  async start() {}
}
`;

const STACK = `{
  manifest: { id: 'com.example.hostmountedcloud', namespace: 'hmc', version: '1.0.0', name: 'Host Mounted Cloud', type: 'app' },
  requires: ['governance', 'ai-seat', 'audit-compliance'],
  plugins: [new AiSeatPlugin(), new AiGovernancePlugin()],
  objects: [
    { name: 'hmc_note', label: 'Note', pluralLabel: 'Notes', fields: { title: { type: 'text', label: 'Title' } } },
  ],
}`;

let dir = '';
let run: ServeRun;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'os-host-mounted-cloud-'));
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'host-mounted-cloud-fixture', private: true, type: 'module' }));
  const source = defineStackSourceFromLiteral(STACK);
  writeFileSync(join(dir, 'objectstack.config.ts'), source.replace('\n\nexport default', `\n${FIXTURE_PLUGINS}\nexport default`));
  linkSpec(dir);
  run = await runServe(dir, [], { waitFor: /Press Ctrl\+C to stop/, timeoutMs: 90_000 });
}, 120_000);

afterAll(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe('os serve: a cloud token whose provider the host mounted is not reported as unmounted', () => {
  it('the boot reached its ready banner', () => {
    expect(run.port, `${run.stdout}\n${run.stderr}`).toBeTypeOf('number');
  });

  it('governance and ai-seat, both mounted by the config: no start-up line', () => {
    const out = `${run.stdout}\n${run.stderr}`;
    expect(out).not.toContain(unmountedLine('governance'));
    expect(out).not.toContain(unmountedLine('ai-seat'));
  });

  it('CONTROL: audit-compliance, declared and mounted by nothing, still gets the line', () => {
    const out = `${run.stdout}\n${run.stderr}`;
    expect(out).toContain(unmountedLine('audit-compliance'));
    expect(out).toContain('Remove "audit-compliance" from `requires`');
  });
});
