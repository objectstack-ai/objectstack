// Copyright (c) 2026 ObjectStack contributors. Apache-2.0 license.
//
// Regression cover for #9263: `rewriteProjectIdentity` rewrote manifest.id /
// manifest.namespace / manifest.name (both in objectstack.config.ts and
// objectstack.manifest.json) but left `description` untouched, so every
// scaffolded project inherited the blank template's own line verbatim
// ("Minimal ObjectStack environment — a clean slate for building.") —
// confidently wrong on the first command the getting-started flow runs
// (`os validate`), not merely empty.
//
// `rewriteProjectIdentity` is not exported (and cannot be imported directly:
// index.ts calls `program.parse()` at module scope — see
// template-consistency.test.ts's comment on the same constraint), so this
// exercises the real CLI end to end via `tsx`, the same no-build pattern the
// spec package's dist-freshness test uses to run a TS entrypoint as a
// subprocess without depending on a prior `pnpm build`.

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PKG_ROOT = path.resolve(HERE, '..');
const REPO_ROOT = path.resolve(PKG_ROOT, '..', '..');
const TSX = path.join(REPO_ROOT, 'node_modules', '.bin', 'tsx');
const INDEX_TS = path.join(PKG_ROOT, 'src', 'index.ts');

const TEMPLATE_DESCRIPTION_CONFIG = 'An empty app, with tasks and notes from the platform in the menu.';
const TEMPLATE_DESCRIPTION_MANIFEST =
  'An empty ObjectStack environment, with tasks and notes from the platform in the menu.';
// The Starter's objects and seeds have one source, the example package; the
// Starter is the Blank's shell with it laid over (starter-compose.ts).
const STARTER_APP = path.join(REPO_ROOT, 'examples', 'app-starter');

let tmp: string;
let projectDir: string;
/** What the scaffolder printed, colour codes stripped. */
let printed: string;

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'create-objectstack-desc-'));
  printed = execFileSync(
    TSX,
    [INDEX_TS, 'support-desk', '--template', 'starter', '--skip-install', '--skip-skills'],
    { cwd: tmp, stdio: 'pipe', encoding: 'utf8' },
  ).replace(/\u001b\[[0-9;]*m/g, '');
  projectDir = path.join(tmp, 'support-desk');
}, 30_000);

afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe('scaffolded project description (#9263)', () => {
  it('does not carry the blank template\'s own description into objectstack.manifest.json', () => {
    const manifest = JSON.parse(
      fs.readFileSync(path.join(projectDir, 'objectstack.manifest.json'), 'utf8'),
    );
    expect(manifest.description).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(manifest, 'description')).toBe(false);
    // Sanity: prove this is a real assertion, not a check the template never
    // shipped the key in the first place.
    const templateManifest = JSON.parse(
      fs.readFileSync(
        path.join(PKG_ROOT, 'src', 'templates', 'blank', 'objectstack.manifest.json'),
        'utf8',
      ),
    );
    expect(templateManifest.description).toBe(TEMPLATE_DESCRIPTION_MANIFEST);
  });

  it('does not carry the blank template\'s own description into objectstack.config.ts', () => {
    const cfg = fs.readFileSync(path.join(projectDir, 'objectstack.config.ts'), 'utf8');
    expect(cfg).not.toContain('description:');
    expect(cfg).not.toContain(TEMPLATE_DESCRIPTION_CONFIG);
    // Sanity: the template source really does ship the line this asserts is gone.
    const templateConfig = fs.readFileSync(
      path.join(PKG_ROOT, 'src', 'templates', 'blank', 'objectstack.config.ts'),
      'utf8',
    );
    expect(templateConfig).toContain(`description: '${TEMPLATE_DESCRIPTION_CONFIG}'`);
  });

  it('still rewrites id/namespace/name — the description drop does not regress the existing rewrite', () => {
    const cfg = fs.readFileSync(path.join(projectDir, 'objectstack.config.ts'), 'utf8');
    // The id is the reverse-domain form, not the bare project name (#17534):
    // `ManifestSchema.id` refuses a value with no dot, so the bare word this
    // line used to assert is metadata the scaffold's own `os validate` rejects.
    // Note the two identifiers are derived from one project name under
    // contradictory rules — hyphen in the id, underscore in the namespace — so
    // neither can be read off the other.
    expect(cfg).toContain("id: 'com.example.support-desk'");
    expect(cfg).toContain("namespace: 'support_desk'");
    expect(cfg).toContain("name: 'Support Desk'");
    // The line immediately after the (now-removed) description must still be
    // the `engines` comment/key — i.e. no stray blank line or dangling comma
    // was left behind by the line-removal regex.
    expect(cfg).toMatch(/name: 'Support Desk',\n\s*\/\/ Protocol compatibility range/);

    const manifest = JSON.parse(
      fs.readFileSync(path.join(projectDir, 'objectstack.manifest.json'), 'utf8'),
    );
    expect(manifest).not.toHaveProperty('name');
    expect(manifest.namespace).toBe('support_desk');
    expect(manifest.displayName).toBe('Support Desk');
  });

  it('produces objectstack.config.ts that still parses as valid TypeScript', () => {
    // A regex-based line removal is exactly the kind of edit that can silently
    // corrupt surrounding syntax (stray comma, unbalanced brace). Parse the
    // scaffolded file with the TypeScript compiler's single-file transpile
    // (syntactic-only — it never attempts to resolve `@objectstack/*`, so a
    // real syntax defect can't hide behind an unrelated "cannot find module").
    const source = fs.readFileSync(path.join(projectDir, 'objectstack.config.ts'), 'utf8');
    const { diagnostics } = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
      reportDiagnostics: true,
    });
    const messages = (diagnostics ?? []).map((d) =>
      ts.flattenDiagnosticMessageText(d.messageText, '\n'),
    );
    expect(messages).toEqual([]);
  });
});

// The closing "Your project starts with:" block lists what a new project holds
// on day one. Its expected entries are derived from the template, not listed
// here: every object file under the template's `src/objects/` must be named by
// its plural label, and a template that seeds sample data must point at
// `src/data/`. So the next object added to the template fails this until the
// summary in index.ts names it.
describe('the scaffolder\'s closing summary names every object the template ships', () => {
  const OBJECTS_DIR = path.join(STARTER_APP, 'src', 'objects');
  const DATA_INDEX = path.join(STARTER_APP, 'src', 'data', 'index.ts');

  /** The printed block: the lines after the heading, up to the first blank line. */
  function summaryBlock(): string {
    const lines = printed.split('\n');
    const start = lines.findIndex((l) => l.trim() === 'Your project starts with:');
    expect(start, 'the scaffolder no longer prints "Your project starts with:"').toBeGreaterThanOrEqual(0);
    const end = lines.findIndex((l, i) => i > start && l.trim() === '');
    return lines.slice(start + 1, end).join('\n');
  }

  /** Each template object file's `pluralLabel`, one per file. */
  function templateObjectLabels(): string[] {
    const files = fs.readdirSync(OBJECTS_DIR).filter((f) => f.endsWith('.object.ts'));
    return files.map((f) => {
      const label = /\bpluralLabel:\s*'([^']+)'/.exec(fs.readFileSync(path.join(OBJECTS_DIR, f), 'utf8'))?.[1];
      expect(label, `${f} declares no pluralLabel, so the summary cannot be checked against it`).toBeTruthy();
      return label as string;
    });
  }

  it('names each template object by its plural label', () => {
    const block = summaryBlock();
    const labels = templateObjectLabels();
    // Control: the derivation read real files, so a moved directory cannot pass vacuously.
    expect(labels).toEqual(expect.arrayContaining(['Companies', 'Contacts', 'Articles']));
    for (const label of labels) {
      expect(block, `the summary does not name ${label}, an object the template ships`).toMatch(
        new RegExp(`\\b${label}\\b`),
      );
    }
  });

  it('names each template object in the printed Template line too', () => {
    // The line comes from the template registry's description, printed before
    // the files are written; it describes the same tree, so it is held to it.
    const line = printed.split('\n').find((l) => l.trim().startsWith('Template: starter'));
    expect(line, 'the scaffolder no longer prints "Template: starter — …"').toBeDefined();
    for (const label of templateObjectLabels()) {
      expect(line, `the Template line does not name ${label}, an object the template ships`).toMatch(
        new RegExp(`\\b${label}\\b`, 'i'),
      );
    }
  });

  it('points at src/data/ while the template seeds sample data', () => {
    const seeds = /^export\s/m.test(fs.readFileSync(DATA_INDEX, 'utf8'));
    expect(seeds, 'control: the template seeds sample data').toBe(true);
    expect(summaryBlock()).toContain('src/data/');
  });
});
