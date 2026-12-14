// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os migrate meta --from 18 --write` — a form the protocol-19 move takes out
 * of `views[]` is written as a `form` item, or left where it is; never deleted
 * from the source and written nowhere.
 *
 * ## What is pinned
 *
 *  1. The blank scaffold's wiring (`exportsOf(…)`, no `forms:` key): a named
 *     form view (`formViews.intake`) is written into a new `forms:` list in the
 *     stack literal, with the body the chain converted, and only then is the
 *     block taken out of the view file. The re-run is clean and the stack valid.
 *     The internal record form beside it (`form`, no link) is still deleted.
 *  2. A public form and its zh-CN `submitBehavior` tail: both halves of each
 *     move are written — the form into `forms:`, the tail into the bundle's
 *     `forms['OBJECT.KEY']` — and nothing is reported unexplained.
 *  3. Refuse-and-keep: where the destination cannot be written (the stack's
 *     `forms` is built by a call), the view file keeps its bytes, the move is
 *     listed `not written`, and the run says the write was partial (exit 1).
 *
 * In-process over the real command (`MigrateMeta.run`), against temp projects
 * that link the real `@objectstack/spec`: no process is spawned and no kernel
 * is booted, so this file sits in the `unit` tier.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';
import MigrateMeta from './meta.js';
// The packages the command reaches through dynamic imports, loaded at module top so the
// first load is paid during collection, never inside a clocked case (`check:test-source-alias`).
import '@objectstack/cloud-connection';
import '@objectstack/driver-sql';
import '@objectstack/driver-turso';
import '@objectstack/metadata';
import '@objectstack/metadata-protocol';
import '@objectstack/platform-objects/plugin';
import '@objectstack/plugin-hono-server';
import '@objectstack/plugin-security';
import '@objectstack/rest';
import '@objectstack/service-automation';
import '@objectstack/service-datasource';
import '@objectstack/service-settings';
import '@objectstack/service-storage';

const CLI_ROOT = resolve(fileURLToPath(import.meta.url), '..', '..', '..', '..');
const RUN_TIMEOUT = 120_000;

/** `packages/cli` depends on `@objectstack/spec`; resolved as a package, not a source path. */
const requireFromCli = createRequire(import.meta.url);
const SPEC_PACKAGE_ROOT = dirname(requireFromCli.resolve('@objectstack/spec/package.json'));

let root: string;
let specLink: string;
let caseSeq = 0;

/** Write a fresh project (relative path → text) under the temp root; returns its directory. */
function writeProject(files: Record<string, string>): string {
  const dir = join(root, `case-${++caseSeq}`);
  for (const [rel, text] of Object.entries(files)) {
    const path = join(dir, rel);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
  return dir;
}

/** Every file under a project (node_modules excluded), relative path → bytes. */
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      if (name === 'node_modules') continue;
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else out[relative(dir, p).split('\\').join('/')] = readFileSync(p, 'utf8');
    }
  };
  walk(dir);
  return out;
}

interface Run {
  stdout: string;
  stderr: string;
  exitCode: number | undefined;
}

/** Run the real command in-process, capturing both streams and any exit. */
async function runMeta(dir: string, flags: string[]): Promise<Run> {
  const out: string[] = [];
  const err: string[] = [];
  const priorExitCode = process.exitCode;
  const write = vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: unknown, ...rest: unknown[]) => {
    out.push(String(chunk));
    const done = rest.find((r) => typeof r === 'function') as (() => void) | undefined;
    done?.();
    return true;
  }) as never);
  const log = vi.spyOn(console, 'log').mockImplementation((...a: unknown[]) => { out.push(a.join(' ')); });
  const warn = vi.spyOn(console, 'warn').mockImplementation((...a: unknown[]) => { err.push(a.join(' ')); });
  const error = vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => { err.push(a.join(' ')); });
  let exitCode: number | undefined;
  try {
    await MigrateMeta.run([join(dir, 'objectstack.config.ts'), '--from', '18', ...flags], { root: CLI_ROOT });
  } catch (e: any) {
    if (typeof e?.oclif?.exit !== 'number') throw e;
    exitCode = e.oclif.exit;
  } finally {
    write.mockRestore();
    log.mockRestore();
    warn.mockRestore();
    error.mockRestore();
    if (exitCode === undefined && typeof process.exitCode === 'number' && process.exitCode !== 0) {
      exitCode = process.exitCode;
    }
    process.exitCode = priorExitCode;
  }
  return {
    stdout: stripVTControlCharacters(out.join('\n')),
    stderr: stripVTControlCharacters(err.join('\n')),
    exitCode,
  };
}

function json(run: Run): any {
  return JSON.parse(run.stdout);
}

const sites = (list: Array<{ conversionId: string; path: string }>) =>
  list.map((a) => `${a.path} (${a.conversionId})`).sort();

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'os-migrate-meta-form-move-'));
  mkdirSync(join(root, 'node_modules', '@objectstack'), { recursive: true });
  specLink = join(root, 'node_modules', '@objectstack', 'spec');
  symlinkSync(SPEC_PACKAGE_ROOT, specLink, 'dir');
});

afterAll(() => {
  // Unlinked BEFORE the recursive remove, and named explicitly: this symlink
  // points at the real `packages/spec`, and a cleanup must never follow it.
  try { unlinkSync(specLink); } catch { /* already gone */ }
  try { rmSync(root, { recursive: true, force: true }); } catch { /* ignore */ }
});



/** The 1-based line of the one line of `text` that contains `needle`. */
function lineOf(text: string, needle: string): number {
  const hits = text.split('\n').flatMap((l, i) => (l.includes(needle) ? [i + 1] : []));
  expect(hits, `expected exactly one line containing ${JSON.stringify(needle)}`).toHaveLength(1);
  return hits[0]!;
}

const EXPORTS_OF = 'const exportsOf = <M extends object>(barrel: M): M[keyof M][] => Object.values(barrel);';

/** The blank template's config, cut to what the reproduction reaches. */
function config(opts: { imports?: string; extra?: string } = {}): string {
  return `import { defineStack } from '@objectstack/spec';
import * as objects from './src/objects';
import * as views from './src/views';
${opts.imports ?? ''}
${EXPORTS_OF}

export default defineStack({
  manifest: {
    id: 'com.example.blank',
    namespace: 'blank',
    version: '0.1.0',
    type: 'app',
    name: 'Blank Starter',
    engines: { protocol: '^19' },
  },
  objects: exportsOf(objects),
  views: exportsOf(views),
${opts.extra ?? ''}});
`;
}

const OBJECTS: Record<string, string> = {
  'src/objects/index.ts': `export { Company } from './company.object';\n`,
  'src/objects/company.object.ts': `import { ObjectSchema, Field } from '@objectstack/spec/data';

export const Company = ObjectSchema.create({
  name: 'blank_company',
  sharingModel: 'public_read_write',
  label: 'Company',
  fields: {
    name: Field.text({ label: 'Company Name', required: true }),
  },
});
`,
  'src/views/index.ts': `export { default as company } from './company.view';\n`,
};

/** The company view of the reproduction: a list, the internal record form, and the named form `intake`. */
const COMPANY_VIEW = `import { defineView } from '@objectstack/spec';

const CompanyViews = defineView({
  list: {
    label: 'All Companies',
    type: 'grid',
    data: { provider: 'object', object: 'blank_company' },
    columns: [{ field: 'name' }],
  },
  form: {
    type: 'simple',
    sections: [{ fields: [{ field: 'name' }] }],
  },
  formViews: {
    intake: {
      type: 'simple',
      data: { provider: 'object', object: 'blank_company' },
      sections: [{ fields: [{ field: 'name' }] }],
    },
  },
});

export default CompanyViews;
`;

/** The view file once both form sites have left it. */
const COMPANY_VIEW_AFTER = `import { defineView } from '@objectstack/spec';

const CompanyViews = defineView({
  list: {
    label: 'All Companies',
    type: 'grid',
    data: { provider: 'object', object: 'blank_company' },
    columns: [{ field: 'name' }],
  },
});

export default CompanyViews;
`;

const INTAKE_FORM = { name: 'blank_company.intake', object: 'blank_company', type: 'simple', sections: [{ fields: [{ field: 'name' }] }] };

describe('a moved form is written as a `form` item before its view block is taken out', () => {
  it('the blank scaffold: `formViews.intake` lands in a new `forms:` list, the internal record form is deleted', async () => {
    const dir = writeProject({ 'objectstack.config.ts': config(), ...OBJECTS, 'src/views/company.view.ts': COMPANY_VIEW });
    const before = config();
    const run = await runMeta(dir, ['--write', '--json']);
    expect(run.exitCode, run.stdout + run.stderr).toBeUndefined();
    const out = json(run);
    expect(sites(out.applied)).toEqual([
      'views[0].form (view-forms-to-form-items)',
      'views[0].formViews.intake (view-forms-to-form-items)',
    ]);
    expect(out.write.status).toBe('written');
    expect(sites(out.write.written)).toEqual(sites(out.applied));
    expect(out.write.manual).toEqual([]);
    expect(out.write.unexplained).toEqual([]);
    expect(out.write.verification).toEqual({ ok: true, stillApplied: [], vanished: [] });
    // The move names where its destination went; the deletion names none.
    const intake = out.write.written.find((w: any) => w.path === 'views[0].formViews.intake');
    expect(intake.movedTo).toEqual({ file: 'objectstack.config.ts', line: lineOf(before, 'export default defineStack({') });

    const snap = snapshot(dir);
    expect(snap['src/views/company.view.ts']).toBe(COMPANY_VIEW_AFTER);
    expect(snap['objectstack.config.ts']).toBe(config({
      extra: `  forms: [
    {
      name: 'blank_company.intake',
      object: 'blank_company',
      type: 'simple',
      sections: [{ fields: [{ field: 'name' }] }],
    },
  ],
`,
    }));

    // The written sources load to the form item, and nothing is left to convert.
    const again = json(await runMeta(dir, ['--json']));
    expect(again.applied).toEqual([]);
    expect(again.schemaValid).toBe(true);
    const outFile = join(dir, 'after.json');
    await runMeta(dir, ['--json', '--out', outFile]);
    expect(JSON.parse(readFileSync(outFile, 'utf8')).forms).toEqual([INTAKE_FORM]);
  }, RUN_TIMEOUT);

  it('the human report lists the destination beside the site, and warns of nothing unexplained', async () => {
    const dir = writeProject({ 'objectstack.config.ts': config(), ...OBJECTS, 'src/views/company.view.ts': COMPANY_VIEW });
    const run = await runMeta(dir, ['--write']);
    expect(run.exitCode, run.stdout + run.stderr).toBeUndefined();
    const text = run.stdout + run.stderr;
    expect(text).toContain('Wrote 2 of 2 mechanical change(s) into 2 file(s)');
    expect(text).toContain('forms[name=blank_company.intake] ← views[0].formViews.intake');
    expect(text).not.toContain('named by no applied entry');
    expect(text).toContain('no mechanical change remains');
  }, RUN_TIMEOUT);

  it('a public form and its zh-CN `submitBehavior` tail: the form and the tail are both written at their destinations', async () => {
    const view = `import { defineView } from '@objectstack/spec';

const CompanyViews = defineView({
  list: {
    type: 'grid',
    data: { provider: 'object', object: 'blank_company' },
    columns: [{ field: 'name' }],
  },
  formViews: {
    contact: {
      type: 'simple',
      sharing: { enabled: true, allowAnonymous: true, publicLink: '/forms/contact-us' },
      sections: [{ fields: [{ field: 'name' }] }],
    },
  },
});

export default CompanyViews;
`;
    const translations = `export const zhCN = {
  'zh-CN': {
    objects: {
      blank_company: {
        _views: {
          contact: {
            submitBehavior: { title: '谢谢', message: '我们已收到。' },
          },
        },
      },
    },
  },
};
`;
    const dir = writeProject({
      'objectstack.config.ts': config({ imports: "import { zhCN } from './src/translations/zh-CN';", extra: '  translations: [zhCN],\n' }),
      ...OBJECTS,
      'src/views/company.view.ts': view,
      'src/translations/zh-CN.ts': translations,
    });
    const run = await runMeta(dir, ['--write', '--json']);
    expect(run.exitCode, run.stdout + run.stderr).toBeUndefined();
    const out = json(run);
    expect(sites(out.write.written)).toEqual([
      'translations[0].zh-CN.objects.blank_company._views.contact.submitBehavior (translation-view-form-tails-to-forms)',
      'views[0].formViews.contact (view-forms-to-form-items)',
    ]);
    expect(out.write.manual).toEqual([]);
    expect(out.write.unexplained).toEqual([]);
    const tail = out.write.written.find((w: any) => w.conversionId === 'translation-view-form-tails-to-forms');
    expect(tail.movedTo.file).toBe('src/translations/zh-CN.ts');

    const snap = snapshot(dir);
    expect(snap['src/views/company.view.ts']).not.toContain('formViews');
    expect(snap['objectstack.config.ts']).toContain("publicLink: '/forms/contact-us'");
    expect(snap['src/translations/zh-CN.ts']).not.toContain('_views');
    expect(snap['src/translations/zh-CN.ts']).toContain("'blank_company.contact': { submitBehavior: { title: '谢谢', message: '我们已收到。' } }");

    const outFile = join(dir, 'after.json');
    const again = json(await runMeta(dir, ['--json', '--out', outFile]));
    expect(again.applied).toEqual([]);
    expect(again.schemaValid).toBe(true);
    const stack = JSON.parse(readFileSync(outFile, 'utf8'));
    expect(stack.forms.map((f: any) => [f.name, f.sharing?.publicLink])).toEqual([['blank_company.contact', '/forms/contact-us']]);
    expect(stack.translations[0]['zh-CN'].forms['blank_company.contact'].submitBehavior.title).toBe('谢谢');
  }, RUN_TIMEOUT);
});

describe('where the destination cannot be written, the form stays in its view', () => {
  it('a `forms:` list built by a call: the view file keeps its bytes and the move is listed `not written`', async () => {
    const forms = {
      'src/forms/index.ts': `export { Existing } from './existing.form';\n`,
      'src/forms/existing.form.ts': `import { defineForm } from '@objectstack/spec';

export const Existing = defineForm({
  name: 'blank_company.existing',
  object: 'blank_company',
  type: 'simple',
  sections: [{ fields: [{ field: 'name' }] }],
});
`,
    };
    const cfg = config({ imports: "import * as forms from './src/forms';", extra: '  forms: exportsOf(forms),\n' });
    const dir = writeProject({ 'objectstack.config.ts': cfg, ...OBJECTS, ...forms, 'src/views/company.view.ts': COMPANY_VIEW });
    const run = await runMeta(dir, ['--write', '--json']);
    expect(run.exitCode).toBe(1);
    const out = json(run);
    // The internal record form is a deletion with no destination: it is still written.
    expect(sites(out.write.written)).toEqual(['views[0].form (view-forms-to-form-items)']);
    expect(out.write.manual.map((m: any) => `${m.path} (${m.conversionId})`)).toEqual([
      'views[0].formViews.intake (view-forms-to-form-items)',
    ]);
    expect(out.write.unexplained).toEqual([]);
    expect(out.write.verification).toEqual({ ok: true, stillApplied: [], vanished: [] });

    const snap = snapshot(dir);
    // `formViews.intake` stands where it was; only the internal `form` left the file.
    expect(snap['src/views/company.view.ts']).toBe(COMPANY_VIEW.replace(`  form: {
    type: 'simple',
    sections: [{ fields: [{ field: 'name' }] }],
  },
`, ''));
    expect(snap['src/views/company.view.ts']).toContain('intake: {');
    expect(snap['objectstack.config.ts']).toBe(cfg);

    // The re-run still owes the move, so it is never reported done.
    const again = json(await runMeta(dir, ['--json']));
    expect(sites(again.applied)).toEqual(['views[0].formViews.intake (view-forms-to-form-items)']);
  }, RUN_TIMEOUT);

  it('the human report names the move as not written', async () => {
    const forms = {
      'src/forms/index.ts': `export { Existing } from './existing.form';\n`,
      'src/forms/existing.form.ts': `import { defineForm } from '@objectstack/spec';

export const Existing = defineForm({
  name: 'blank_company.existing',
  object: 'blank_company',
  type: 'simple',
  sections: [{ fields: [{ field: 'name' }] }],
});
`,
    };
    const cfg = config({ imports: "import * as forms from './src/forms';", extra: '  forms: exportsOf(forms),\n' });
    const dir = writeProject({ 'objectstack.config.ts': cfg, ...OBJECTS, ...forms, 'src/views/company.view.ts': COMPANY_VIEW });
    const run = await runMeta(dir, ['--write']);
    expect(run.exitCode).toBe(1);
    const text = run.stdout;
    expect(text).toMatch(/views\[0\]\.formViews\.intake: views\[0\]\.formViews\.intake → forms\[name=blank_company\.intake\]/);
    expect(text).toContain('not written [');
    expect(text).not.toContain('no mechanical change remains');
  }, RUN_TIMEOUT);
});

describe('the comments of a moved or deleted form block are named, never dropped silently', () => {
  /** The reproduction's view, with the author's notes inside both form blocks and one above the list. */
  const COMMENTED_VIEW = `import { defineView } from '@objectstack/spec';

const CompanyViews = defineView({
  // Kept: outside every block the move edits.
  list: {
    label: 'All Companies',
    type: 'grid',
    data: { provider: 'object', object: 'blank_company' },
    columns: [{ field: 'name' }],
  },
  form: {
    type: 'simple',
    // The record form: name first, as sales asked.
    sections: [{ fields: [{ field: 'name' }] }],
  },
  formViews: {
    intake: {
      /* The intake desk's form. */
      type: 'simple',
      data: { provider: 'object', object: 'blank_company' },
      sections: [{ fields: [{ field: 'name' }] }], // one section for now
    },
  },
});

export default CompanyViews;
`;

  it('--json lists each dropped comment under the written site it sat in, and the kept one under none', async () => {
    const dir = writeProject({ 'objectstack.config.ts': config(), ...OBJECTS, 'src/views/company.view.ts': COMMENTED_VIEW });
    const run = await runMeta(dir, ['--write', '--json']);
    expect(run.exitCode, run.stdout + run.stderr).toBeUndefined();
    const out = json(run);
    expect(out.write.status).toBe('written');
    expect(out.write.droppedComments).toEqual([
      {
        file: 'src/views/company.view.ts',
        conversionId: 'view-forms-to-form-items',
        path: 'views[0].form',
        line: lineOf(COMMENTED_VIEW, '  form: {'),
        comments: [{ line: lineOf(COMMENTED_VIEW, 'as sales asked'), text: '// The record form: name first, as sales asked.' }],
      },
      {
        file: 'src/views/company.view.ts',
        conversionId: 'view-forms-to-form-items',
        path: 'views[0].formViews.intake',
        line: lineOf(COMMENTED_VIEW, '  formViews: {'),
        comments: [
          { line: lineOf(COMMENTED_VIEW, "The intake desk's form."), text: "/* The intake desk's form. */" },
          { line: lineOf(COMMENTED_VIEW, 'one section for now'), text: '// one section for now' },
        ],
      },
    ]);
    const view = snapshot(dir)['src/views/company.view.ts'];
    expect(view).toContain('// Kept: outside every block the move edits.');
    expect(view).not.toContain('as sales asked');
  }, RUN_TIMEOUT);

  it('the human report names each block and its comments', async () => {
    const dir = writeProject({ 'objectstack.config.ts': config(), ...OBJECTS, 'src/views/company.view.ts': COMMENTED_VIEW });
    const run = await runMeta(dir, ['--write']);
    expect(run.exitCode, run.stdout + run.stderr).toBeUndefined();
    const text = run.stdout;
    expect(text).toContain('3 comment(s) dropped from 2 block(s)');
    expect(text).toMatch(/views\[0\]\.form \(view-forms-to-form-items\) → src\/views\/company\.view\.ts:\d+/);
    expect(text).toMatch(/views\[0\]\.formViews\.intake \(view-forms-to-form-items\) → src\/views\/company\.view\.ts:\d+/);
    expect(text).toContain('// one section for now');
  }, RUN_TIMEOUT);

  it('ablation: the same view with no comment in its form blocks reports none', async () => {
    const dir = writeProject({ 'objectstack.config.ts': config(), ...OBJECTS, 'src/views/company.view.ts': COMPANY_VIEW });
    const out = json(await runMeta(dir, ['--write', '--json']));
    expect(out.write.status).toBe('written');
    expect(out.write.droppedComments).toBeUndefined();
  }, RUN_TIMEOUT);
});
