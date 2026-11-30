// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * PIN — the "Build with Claude Code" tutorial's files, written verbatim into a
 * fresh `blank` scaffold, pass `os validate`, and the run prints the counts the
 * page shows.
 *
 * ## The defect this exists for
 *
 * The page's step 3 showed the agent writing a SECOND app, `src/apps/support.app.ts`,
 * beside the `src/apps/main.app.ts` the `blank` template already ships. Followed
 * verbatim, `os validate` exited 1 ("An 'app' package must define at most one
 * app", ADR-0019 D3 as amended) while the page's callout said every example on
 * it passes `os validate` verbatim in a freshly scaffolded project. Nothing read
 * the page's files against a run: the transcript drift audit reads its
 * `transcript=` block only. The page now shows the Support group added to the
 * starter's one app, and this file is what keeps the callout true.
 *
 * ## The page is the only source
 *
 * Nothing the project receives is written down here. The test reads, from the
 * page itself:
 *
 *   - the project name, off step 1's `npm create objectstack@latest NAME`;
 *   - every code block with a `title="PATH"`, written to PATH in the project:
 *     a path the scaffold already has is the agent's edit (the whole file as
 *     the agent leaves it), any other path is a new file;
 *   - the barrel block (the `// src/DIR/index.ts` headers and their `export`
 *     lines), each line appended to that barrel the way an author adds one;
 *   - the validate block (the one that prints `✓ Validation passed`), whose
 *     count lines the run must print.
 *
 * Asserted beside the run: every new file is exported by a barrel line the page
 * shows, in its own directory's `index.ts` (the page's rule that metadata
 * exists only if its barrel exports it). Exit statuses and count lines are
 * asserted; prose is not pinned. Two advisories are asserted absent, by rule
 * id: `form-view-internal-not-loaded` (the page's files declare no internal
 * create/edit form, which the platform does not load) and `field-no-consumers`
 * on the ticket's `description` (the page says its field group is the
 * consumer that names it).
 *
 * The `Runtime:` line is not compared. The project here is not installed (it
 * lives under this package's `node_modules`, so its imports resolve to
 * workspace copies), and the plugin count that line reports is a reading of an
 * installed project this file cannot make.
 *
 * ## Where it runs
 *
 * Named `.e2e`, so it runs in the nightly tier (`OS_TEST_TIERS=nightly`,
 * `vitest.config.ts`) and not in the per-PR run: one plain-node scaffold and
 * one oclif cold start. Spawned through `bin/run-dev.js` with this process's
 * own `node`, so `packages/cli/dist` need not be built; the on-ramp's `dist/`
 * is present because `@objectstack/cli#test` depends on `^build`. The page and
 * the on-ramp's `bin/` are declared cross-package inputs of this package
 * (scripts/cross-package-test-inputs.mjs, mirrored into turbo.json).
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { childEnv } from './helpers/serve-process.js';

const HERE = resolve(fileURLToPath(import.meta.url), '..');
const CLI = resolve(HERE, '../bin/run-dev.js');

// One `resolve(HERE, …)` call per line: `check:cross-package-test-inputs`
// reconstructs these reads by SOURCE SCAN.
const ON_RAMP_BIN = resolve(HERE, '../../..', 'packages/create-objectstack/bin/create-objectstack.js');
const PAGE = resolve(HERE, '../../..', 'content/docs/getting-started/build-with-claude-code.mdx');

/** One plain-node scaffold, then one oclif cold start of the source CLI. */
const RUN_TIMEOUT_MS = 240_000;

interface Run {
  code: number;
  stdout: string;
  stderr: string;
}

function run(file: string, args: string[], cwd: string): Promise<Run> {
  return new Promise((resolvePromise) => {
    execFile(
      file,
      args,
      { cwd, maxBuffer: 8 * 1024 * 1024, env: childEnv({ NO_COLOR: '1' }) },
      (err, stdout, stderr) => {
        resolvePromise({
          // `err.code` is the real exit status; a signalled child has none and
          // is reported as 1, never as 0.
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

const os = (args: string[], cwd: string) => run(process.execPath, [CLI, ...args], cwd);
const out = (r: Run) => r.stdout + r.stderr;
/** A count line with its runs of spaces folded, so column alignment is not pinned. */
const fold = (line: string) => line.trim().replace(/\s+/g, ' ');

// ---------------------------------------------------------------------------
// The page, read once
// ---------------------------------------------------------------------------

const page = readFileSync(PAGE, 'utf8');

/** Every fenced block: its info string and its body. */
const FENCE = /^```([^\n]*)\n([\s\S]*?)^```[ \t]*$/gm;
const blocks = [...page.matchAll(FENCE)].map((m) => ({ info: m[1], body: m[2] }));

/** Step 1's project name. */
const projectName = /npm create objectstack@latest ([a-z0-9-]+)/.exec(page)?.[1];

/** The files step 3 shows, by the path in their `title`. */
const titled = blocks
  .map((b) => ({ path: /\btitle="([^"]+)"/.exec(b.info)?.[1], body: b.body }))
  .filter((b): b is { path: string; body: string } => b.path !== undefined);

/** The barrel block: `// src/DIR/index.ts` headers, each followed by its `export` lines. */
const BARREL_HEADER = /^\/\/ (src\/[\w-]+\/index\.ts)$/;
const barrelBlock = blocks.find((b) => {
  const lines = b.body.split('\n').filter((l) => l.trim() !== '');
  return (
    lines.length > 0 &&
    BARREL_HEADER.test(lines[0]) &&
    lines.every((l) => BARREL_HEADER.test(l) || l.startsWith('export '))
  );
});
const barrelLines = new Map<string, string[]>();
if (barrelBlock) {
  let current = '';
  for (const line of barrelBlock.body.split('\n')) {
    const header = BARREL_HEADER.exec(line);
    if (header) {
      current = header[1];
      barrelLines.set(current, []);
    } else if (line.startsWith('export ')) {
      barrelLines.get(current)!.push(line);
    }
  }
}

/** The validate block's count lines, `Runtime:` aside (see the header). */
const validateBlock = blocks.find((b) => b.body.includes('✓ Validation passed'));
const COUNT_LINE = /^\s*(Data|UI|Logic|Security|Runtime):/;
const countLines = (validateBlock?.body ?? '')
  .split('\n')
  .filter((l) => COUNT_LINE.test(l) && !/^\s*Runtime:/.test(l))
  .map(fold);

// ---------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------

let root: string;
let project: string;
let scaffold: Run;
let validate: Run;
const edited: string[] = [];
const added: string[] = [];

beforeAll(async () => {
  if (!projectName) return;
  root = mkdtempSync(join(HERE, '..', 'node_modules', '.getting-started-claude-code-'));
  project = join(root, projectName);
  scaffold = await run(process.execPath, [ON_RAMP_BIN, projectName, '--skip-install', '--skip-skills'], root);
  if (scaffold.code !== 0) return;
  for (const { path, body } of titled) {
    const target = join(project, path);
    (existsSync(target) ? edited : added).push(path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, body);
  }
  for (const [barrel, lines] of barrelLines) {
    appendFileSync(join(project, barrel), lines.map((l) => l + '\n').join(''));
  }
  validate = await os(['validate'], project);
}, RUN_TIMEOUT_MS);

afterAll(() => {
  if (root) rmSync(root, { recursive: true, force: true });
});

describe('the Build with Claude Code page, read', () => {
  it('names the project, shows its files, its barrel lines and its validate block', () => {
    expect(projectName, 'step 1 names no `npm create objectstack@latest NAME`').toBeDefined();
    expect(titled.map((t) => t.path)).not.toEqual([]);
    for (const { path } of titled) expect(path, `${path} is a project source file`).toMatch(/^src\/.+\.ts$/);
    expect(barrelBlock, 'the page shows no barrel block (`// src/DIR/index.ts` then `export` lines)').toBeDefined();
    expect(countLines, 'the validate block prints no count lines').not.toEqual([]);
  });
});

describe('the page, followed verbatim in a fresh `blank` scaffold', () => {
  it('the on-ramp scaffolds the project the page names', () => {
    expect(scaffold.code, out(scaffold)).toBe(0);
  });

  it('every new file is exported by a barrel line the page shows, in its own directory', () => {
    for (const path of added) {
      const barrel = posix.join(posix.dirname(path), 'index.ts');
      const stem = posix.basename(path).replace(/\.ts$/, '');
      const lines = barrelLines.get(barrel) ?? [];
      expect(
        lines.some((l) => new RegExp(`from '\\./${stem.replace(/\./g, '\\.')}(\\.js)?';$`).test(l)),
        `${path}: no line of the page's \`${barrel}\` block exports it`,
      ).toBe(true);
    }
  });

  it('`os validate` exits 0', () => {
    expect(validate.code, out(validate)).toBe(0);
  });

  it("prints every count line of the page's validate block", () => {
    const printed = validate.stdout.split('\n').filter((l) => COUNT_LINE.test(l)).map(fold);
    for (const line of countLines) expect(printed, out(validate)).toContain(line);
  });

  it('prints no `form-view-internal-not-loaded`: the page declares no internal create/edit form', () => {
    expect(out(validate)).not.toContain('form-view-internal-not-loaded');
  });

  it("prints no `field-no-consumers` for the ticket's `description`: its field group names it", () => {
    const advisories = out(validate)
      .split('\n')
      .filter((l) => l.includes('field "description"') && l.includes('support_desk_ticket'));
    expect(advisories, out(validate)).toEqual([]);
  });
});
