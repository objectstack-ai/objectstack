// Copyright (c) 2026 ObjectStack contributors. Apache-2.0 license.
//
// Regression cover for #4902: every published remote template scaffolded into a
// project that could not build, because the object-name prefix rewrite was
// guarded on a field only the BUNDLED template's manifest has.

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MANIFEST_ID_PATTERN } from '@objectstack/spec/kernel';
import {
  deriveManifestId,
  readTemplateNamespace,
  rewriteObjectNamePrefix,
  findStaleNamespacePrefixes,
  readTemplatePackageIdentity,
  rewritePackageIdentity,
  findStalePackageIdentity,
  filesUnder,
} from './rewrite-identity.js';

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'os-rewrite-'));
  fs.mkdirSync(path.join(dir, 'src', 'objects'), { recursive: true });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const writeConfig = (ns: string) =>
  fs.writeFileSync(
    path.join(dir, 'objectstack.config.ts'),
    `export default defineStack({\n  manifest: {\n    id: 'com.example.x',\n    namespace: '${ns}',\n  },\n});\n`,
  );

const writeObject = (file: string, name: string) =>
  fs.writeFileSync(
    path.join(dir, 'src', 'objects', file),
    `export const o = {\n  name: '${name}',\n  label: 'X',\n};\n`,
  );

describe('readTemplateNamespace', () => {
  it('reads a REMOTE template shape: registry manifest with no namespace, config has it', () => {
    // The exact shape every template in objectstack-ai/templates ships:
    // $schema template-manifest.json, no `namespace` key anywhere in it.
    fs.writeFileSync(
      path.join(dir, 'objectstack.manifest.json'),
      JSON.stringify({
        $schema: 'https://schemas.objectstack.dev/template-manifest.json',
        name: 'todo',
        displayName: 'Todo',
        businessFunctions: ['collaboration'],
        skills: ['objectstack-platform'],
      }),
    );
    writeConfig('todo');
    // Reading the manifest alone yields undefined — that was the bug.
    expect(readTemplateNamespace(dir)).toBe('todo');
  });

  it('reads a BUNDLED template shape: app manifest carrying namespace', () => {
    fs.writeFileSync(
      path.join(dir, 'objectstack.manifest.json'),
      JSON.stringify({ name: 'blank', namespace: 'blank' }),
    );
    writeConfig('blank');
    expect(readTemplateNamespace(dir)).toBe('blank');
  });

  it('falls back to the manifest when the config declares no namespace', () => {
    fs.writeFileSync(
      path.join(dir, 'objectstack.manifest.json'),
      JSON.stringify({ namespace: 'fallback' }),
    );
    fs.writeFileSync(
      path.join(dir, 'objectstack.config.ts'),
      'export default defineStack({ manifest: { id: "com.example.x" } });\n',
    );
    expect(readTemplateNamespace(dir)).toBe('fallback');
  });

  it('is undefined when neither source declares one', () => {
    expect(readTemplateNamespace(dir)).toBeUndefined();
  });

  it('survives an unparseable manifest', () => {
    fs.writeFileSync(path.join(dir, 'objectstack.manifest.json'), '{ not json');
    writeConfig('todo');
    expect(readTemplateNamespace(dir)).toBe('todo');
  });
});

describe('rewriteObjectNamePrefix', () => {
  it('moves every object name onto the new namespace', () => {
    writeObject('todo_task.object.ts', 'todo_task');
    writeObject('todo_label.object.ts', 'todo_label');
    const n = rewriteObjectNamePrefix(path.join(dir, 'src'), 'todo', 'my_app');
    expect(n).toBe(2);
    const read = (f: string) =>
      fs.readFileSync(path.join(dir, 'src', 'objects', f), 'utf8');
    expect(read('todo_task.object.ts')).toContain("name: 'my_app_task'");
    expect(read('todo_label.object.ts')).toContain("name: 'my_app_label'");
  });

  it('leaves names that do not carry the template prefix alone', () => {
    writeObject('other.object.ts', 'sys_user');
    expect(rewriteObjectNamePrefix(path.join(dir, 'src'), 'todo', 'my_app')).toBe(0);
    expect(
      fs.readFileSync(path.join(dir, 'src', 'objects', 'other.object.ts'), 'utf8'),
    ).toContain("name: 'sys_user'");
  });

  it('moves every reference to a name too: a lookup target, a related list, a view, a menu entry', () => {
    // An object is reached by name from other metadata, and a reference left on
    // the template's namespace points, in the scaffolded project, at an object
    // that no longer exists. Every quoted `<ns>_…` literal moves.
    const file = path.join(dir, 'src', 'objects', 'refs.ts');
    fs.writeFileSync(
      file,
      [
        "export const contact = { name: 'blank_contact', fields: { company: Field.lookup('blank_company', {}) } };",
        'export const company = { relatedLists: [{ list: "blank_contact" }] };',
        "export const view = { data: { provider: 'object', object: `blank_company` } };",
        "export const nav = [{ id: 'nav_companies', type: 'object', objectName: 'blank_company' }];",
        '',
      ].join('\n'),
    );
    expect(rewriteObjectNamePrefix(path.join(dir, 'src'), 'blank', 'my_app')).toBe(5);
    const after = fs.readFileSync(file, 'utf8');
    expect(after).not.toMatch(/blank_/);
    expect(after).toContain("Field.lookup('my_app_company'");
    expect(after).toContain('list: "my_app_contact"');
    expect(after).toContain('object: `my_app_company`');
    expect(after).toContain("objectName: 'my_app_company'");
    expect(findStaleNamespacePrefixes(path.join(dir, 'src'), 'blank', 'my_app')).toEqual([]);
  });

  it('leaves a literal that is not a whole namespaced name alone', () => {
    // Only a WHOLE quoted literal under the template prefix is a name. A
    // platform object, a navigation id, a longer string that merely contains
    // the prefix, and a literal under another namespace are not rewritten.
    const file = path.join(dir, 'src', 'objects', 'other.ts');
    const text = [
      "export const a = { objectName: 'sys_task', id: 'nav_blank_tasks' };",
      "export const b = { label: 'blank_company is the old name', note: 'see blank_company' };",
      "export const c = { list: 'crm_blank_contact', template: 'blank' };",
      '',
    ].join('\n');
    fs.writeFileSync(file, text);
    expect(rewriteObjectNamePrefix(path.join(dir, 'src'), 'blank', 'my_app')).toBe(0);
    expect(fs.readFileSync(file, 'utf8')).toBe(text);
  });

  it('is a no-op on a missing directory rather than throwing', () => {
    expect(rewriteObjectNamePrefix(path.join(dir, 'nope'), 'todo', 'my_app')).toBe(0);
  });
});

describe('findStaleNamespacePrefixes', () => {
  it('reports nothing once the rewrite has run', () => {
    writeObject('todo_task.object.ts', 'todo_task');
    rewriteObjectNamePrefix(path.join(dir, 'src'), 'todo', 'my_app');
    expect(findStaleNamespacePrefixes(path.join(dir, 'src'), 'todo', 'my_app')).toEqual([]);
  });

  it('reports what a skipped rewrite leaves behind — the #4902 failure state', () => {
    writeObject('todo_task.object.ts', 'todo_task');
    writeObject('todo_label.object.ts', 'todo_label');
    // No rewrite at all: exactly what the old manifest-only guard produced.
    const stale = findStaleNamespacePrefixes(path.join(dir, 'src'), 'todo', 'my_app');
    expect(stale).toHaveLength(2);
    expect(stale.map((s) => s.file).sort()).toEqual([
      path.join('objects', 'todo_label.object.ts'),
      path.join('objects', 'todo_task.object.ts'),
    ]);
    expect(stale[0].line).toBeGreaterThan(0);
  });

  // A new namespace that itself begins with the template namespace plus `_`
  // (project `blank-probe` → namespace `blank_probe`): every CORRECT rewrite
  // then carries the old prefix as well. The predicate is one rule for every
  // template namespace, so the same pins run against more than one.
  describe.each([
    ['blank', 'blank_probe'],
    ['todo', 'todo_list'],
  ])('when the new namespace extends the template namespace (%s → %s)', (oldNs, newNs) => {
    it('reports nothing once the rewrite has run', () => {
      writeObject('note.object.ts', `${oldNs}_note`);
      expect(rewriteObjectNamePrefix(path.join(dir, 'src'), oldNs, newNs)).toBe(1);
      expect(
        fs.readFileSync(path.join(dir, 'src', 'objects', 'note.object.ts'), 'utf8'),
      ).toContain(`name: '${newNs}_note'`);
      expect(findStaleNamespacePrefixes(path.join(dir, 'src'), oldNs, newNs)).toEqual([]);
    });

    it('CONTROL: still reports a genuinely stale name', () => {
      writeObject('note.object.ts', `${oldNs}_note`);
      // No rewrite: `<old>_note` is not under `<new>_`, so the project is rejected.
      const stale = findStaleNamespacePrefixes(path.join(dir, 'src'), oldNs, newNs);
      expect(stale).toHaveLength(1);
      expect(stale[0].text).toContain(`'${oldNs}_note'`);
    });

    it('judges each literal, so a correct name does not hide a stale one on its line', () => {
      fs.writeFileSync(
        path.join(dir, 'src', 'objects', 'pair.object.ts'),
        `export const o = [{ name: '${newNs}_ok' }, { name: '${oldNs}_note' }];\n`,
      );
      expect(findStaleNamespacePrefixes(path.join(dir, 'src'), oldNs, newNs)).toHaveLength(1);
    });
  });
});

// ── Translation bundles: unquoted keys and the package entry ────────────────
//
// A translation bundle names what it translates by KEY, unquoted
// (`objects: { blank_company: {`), and files the package's display name under
// the package id (`packages: { 'com.example.blank': { name } }`). Both have to
// move with the scaffold, or every language translates an object, an app and
// a package the project does not have.
describe('a translation bundle moves with the namespace', () => {
  const writeBundle = (text: string) => {
    fs.mkdirSync(path.join(dir, 'src', 'translations'), { recursive: true });
    const file = path.join(dir, 'src', 'translations', 'ja.translation.ts');
    fs.writeFileSync(file, text);
    return file;
  };
  const BUNDLE = [
    'export const ja = {',
    '  objects: {',
    "    blank_company: { label: '会社', _views: { all: { label: 'すべて' } } },",
    '    blank_contact: {',
    "      label: '連絡先',",
    '    },',
    '  },',
    "  apps: { blank_starter_app: { label: '入門アプリ' } },",
    '};',
    '',
  ].join('\n');

  it('rewrites every unquoted `<ns>_x:` key, and the stale check then reads clean', () => {
    const file = writeBundle(BUNDLE);
    expect(rewriteObjectNamePrefix(path.join(dir, 'src'), 'blank', 'my_app')).toBe(3);
    const after = fs.readFileSync(file, 'utf8');
    expect(after).not.toMatch(/blank_/);
    expect(after).toContain('    my_app_company: {');
    expect(after).toContain('    my_app_contact: {');
    expect(after).toContain('apps: { my_app_starter_app: {');
    expect(findStaleNamespacePrefixes(path.join(dir, 'src'), 'blank', 'my_app')).toEqual([]);
  });

  it('CONTROL: the stale check reports each unquoted key a skipped rewrite leaves', () => {
    writeBundle(BUNDLE);
    const stale = findStaleNamespacePrefixes(path.join(dir, 'src'), 'blank', 'my_app');
    expect(stale.map((s) => s.line)).toEqual([3, 4, 8]);
  });

  it('judges a key by the new namespace too, when the new one extends the old (blank → blank_probe)', () => {
    writeBundle(BUNDLE);
    expect(rewriteObjectNamePrefix(path.join(dir, 'src'), 'blank', 'blank_probe')).toBe(3);
    expect(findStaleNamespacePrefixes(path.join(dir, 'src'), 'blank', 'blank_probe')).toEqual([]);
  });

  it('leaves a key that merely contains the prefix, or a member access, alone', () => {
    const text = "export const t = { nav_blank_tasks: 1, a: x.blank_company, 'blank': 2, crm_blank_contact: 3 };\n";
    const file = writeBundle(text);
    expect(rewriteObjectNamePrefix(path.join(dir, 'src'), 'blank', 'my_app')).toBe(0);
    expect(fs.readFileSync(file, 'utf8')).toBe(text);
  });
});

describe('the package entry moves with the package id and name', () => {
  const from = { id: 'com.example.blank', name: 'Blank Starter' };
  const to = { id: 'com.example.tasks-app', name: 'Tasks App' };
  const writeBundle = (text: string) => {
    fs.mkdirSync(path.join(dir, 'src', 'translations'), { recursive: true });
    const file = path.join(dir, 'src', 'translations', 'de.translation.ts');
    fs.writeFileSync(file, text);
    return file;
  };

  it('reads the id and the name off the config, the literals the scaffolder overwrites', () => {
    fs.writeFileSync(
      path.join(dir, 'objectstack.config.ts'),
      "export default defineStack({\n  manifest: {\n    id: 'com.example.blank',\n    namespace: 'blank',\n    name: 'Blank Starter',\n  },\n});\n",
    );
    expect(readTemplatePackageIdentity(dir)).toEqual(from);
  });

  it('rewrites the key and the name, inline or across lines, and a subscript of the id', () => {
    const file = writeBundle(
      [
        "export const de = { packages: { 'com.example.blank': { name: 'Blank Starter' } } };",
        'export const fr = { packages: {',
        '  "com.example.blank": {',
        '    name: "Blank Starter",',
        '  },',
        '} };',
        "export const pick = bundle.packages['com.example.blank'];",
        '',
      ].join('\n'),
    );
    expect(rewritePackageIdentity(path.join(dir, 'src'), from, to)).toBe(5);
    const after = fs.readFileSync(file, 'utf8');
    expect(after).not.toMatch(/com\.example\.blank|Blank Starter/);
    expect(after).toContain("{ 'com.example.tasks-app': { name: 'Tasks App' } }");
    expect(after).toContain('"com.example.tasks-app": {\n    name: "Tasks App",');
    expect(after).toContain("packages['com.example.tasks-app']");
    expect(findStalePackageIdentity(path.join(dir, 'src'), from, to)).toEqual([]);
  });

  it('CONTROL: the stale check reports the entry a skipped rewrite leaves, on the line it starts', () => {
    writeBundle("export const de = {\n  packages: { 'com.example.blank': { name: 'Blank Starter' } },\n};\n");
    const stale = findStalePackageIdentity(path.join(dir, 'src'), from, to);
    expect(stale).toEqual([
      { file: path.join('translations', 'de.translation.ts'), line: 2, text: "packages: { 'com.example.blank': { name: 'Blank Starter' } }," },
    ]);
  });

  it('CONTROL: a moved id still carrying the template name is stale', () => {
    writeBundle("export const de = { packages: { 'com.example.tasks-app': { name: 'Blank Starter' } } };\n");
    expect(findStalePackageIdentity(path.join(dir, 'src'), from, to)).toHaveLength(1);
  });

  it('moves the id only where it is a key: the same text as a value stays', () => {
    const bare = { id: 'todo' };
    const text = "export const t = { status: 'todo', options: ['todo', 'done'] };\n";
    const file = writeBundle(text);
    expect(rewritePackageIdentity(path.join(dir, 'src'), bare, { id: 'com.example.my-app', name: 'My App' })).toBe(0);
    expect(fs.readFileSync(file, 'utf8')).toBe(text);
  });

  it('escapes a quote in the project name rather than breaking the literal', () => {
    const file = writeBundle("export const de = { packages: { 'com.example.blank': { name: 'Blank Starter' } } };\n");
    rewritePackageIdentity(path.join(dir, 'src'), from, { id: to.id, name: "Bob's App" });
    expect(fs.readFileSync(file, 'utf8')).toContain("name: 'Bob\\'s App'");
  });

  it('is a no-op when nothing changes', () => {
    const text = "export const de = { packages: { 'com.example.blank': { name: 'Blank Starter' } } };\n";
    const file = writeBundle(text);
    expect(rewritePackageIdentity(path.join(dir, 'src'), from, from)).toBe(0);
    expect(fs.readFileSync(file, 'utf8')).toBe(text);
    expect(findStalePackageIdentity(path.join(dir, 'src'), from, from)).toEqual([]);
  });
});

// ── deriveManifestId — the pin the scaffold's id is held against ─────────────
//
// The rule is imported, never restated. A local copy of the regex is the very
// defect #17534 fixed one level up: `ManifestSchema.id` and
// `PackageSchema.manifestId` were two copies of one rule and drifted, so the
// scaffold satisfied the one that was not enforced. This asserts against the
// exported `MANIFEST_ID_PATTERN` so a future change to the rule fails HERE, in
// the scaffolder, rather than in the user's first `os validate`.
describe('deriveManifestId', () => {
  it.each([
    ['my-app', 'com.example.my-app'],
    ['myapp', 'com.example.myapp'],
    // The case prerequisite 4 names: a project name the namespace sanitizer
    // turns into `my_app`, which is NOT a legal id segment.
    ['my_app', 'com.example.my-app'],
    ['My App', 'com.example.my-app'],
    ['@acme/support-desk', 'com.example.support-desk'],
    ['support.desk', 'com.example.support-desk'],
    ['--leading-and-trailing--', 'com.example.leading-and-trailing'],
    // A segment must OPEN with a letter.
    ['123', 'com.example.app-123'],
    ['', 'com.example.app'],
  ])('%s → %s', (input, expected) => {
    expect(deriveManifestId(input)).toBe(expected);
  });

  it('every derived id satisfies the spec rule itself', () => {
    const names = [
      'my-app', 'my_app', 'My App', '@acme/support-desk', 'support.desk',
      '123', '', '---', 'a', 'UPPER_CASE_NAME', 'name with  spaces', 'ünïcödé-app',
    ];
    for (const name of names) {
      const id = deriveManifestId(name);
      expect(MANIFEST_ID_PATTERN.test(id), `${JSON.stringify(name)} → ${id}`).toBe(true);
    }
  });

  it('is not the namespace rule — the two disagree on the underscore', () => {
    // sanitizeNamespace('my-app') is 'my_app'; reusing it as the id produced
    // `com.example.my_app`, which the schema refuses.
    expect(deriveManifestId('my-app')).not.toContain('_');
  });
});

// The bundled template is the one scaffold output that ships as checked-in
// source, so it is pinned directly rather than through the derivation.
describe('the bundled blank template', () => {
  it('declares a manifest id the spec accepts', () => {
    const config = fs.readFileSync(
      path.join(path.dirname(fileURLToPath(import.meta.url)), 'templates', 'blank', 'objectstack.config.ts'),
      'utf8',
    );
    const id = /\bid:\s*'([^']+)'/.exec(config)?.[1];
    expect(id, 'the template must declare a manifest id').toBeTruthy();
    expect(MANIFEST_ID_PATTERN.test(id as string), `template id ${id}`).toBe(true);
  });

  it('its whole src/, rewritten as a scaffold rewrites it, keeps no template namespace, id or name', () => {
    // The real tree, translations included: every key the bundle files under
    // the template's namespace and its package entry move, and the two stale
    // checks the scaffolder throws on read clean.
    const blank = path.join(path.dirname(fileURLToPath(import.meta.url)), 'templates', 'blank');
    fs.cpSync(path.join(blank, 'src'), path.join(dir, 'src'), { recursive: true });
    fs.copyFileSync(path.join(blank, 'objectstack.config.ts'), path.join(dir, 'objectstack.config.ts'));
    const identity = readTemplatePackageIdentity(dir);
    expect(identity).toEqual({ id: 'com.example.blank', name: 'Blank' });
    const src = path.join(dir, 'src');
    // Vacuity guard: the bundle really carries unquoted keys and the package entry.
    const ja = fs.readFileSync(path.join(src, 'translations', 'ja.translation.ts'), 'utf8');
    expect(ja).toMatch(/^ {4}blank_app: \{/m);
    expect(ja).toContain("'com.example.blank': { name: 'Blank' }");
    const to = { id: 'com.example.tasks-app', name: 'Tasks App' };
    rewriteObjectNamePrefix(src, 'blank', 'tasks_app');
    rewritePackageIdentity(src, { id: identity.id!, name: identity.name }, to);
    expect(findStaleNamespacePrefixes(src, 'blank', 'tasks_app')).toEqual([]);
    expect(findStalePackageIdentity(src, { id: identity.id!, name: identity.name }, to)).toEqual([]);
    const after = fs.readFileSync(path.join(src, 'translations', 'ja.translation.ts'), 'utf8');
    expect(after).toMatch(/^ {4}tasks_app_app: \{/m);
    expect(after).toContain("'com.example.tasks-app': { name: 'Tasks App' }");
  });
});

describe('a rewrite limited to the files the scaffold wrote', () => {
  // A scaffold into the current directory keeps the person's own files; the
  // identity move names the files the template copy wrote and reads no other.
  const from = { id: 'com.example.blank', name: 'Blank' };
  const to = { id: 'com.example.my-app', name: 'My App' };
  const MINE = "export const m = { name: 'blank_mine', blank_key: 1, packages: { 'com.example.blank': { name: 'Blank' } } };\n";

  it('rewrites the named files only, and the stale checks read no other', () => {
    writeObject('ours.object.ts', 'blank_ours');
    fs.writeFileSync(path.join(dir, 'src', 'objects', 'mine.object.ts'), MINE);
    const src = path.join(dir, 'src');
    const only = ['objects/ours.object.ts'];

    expect(rewriteObjectNamePrefix(src, 'blank', 'my_app', only)).toBe(1);
    expect(rewritePackageIdentity(src, from, to, only)).toBe(0);
    expect(fs.readFileSync(path.join(src, 'objects', 'ours.object.ts'), 'utf8')).toContain("name: 'my_app_ours'");
    expect(fs.readFileSync(path.join(src, 'objects', 'mine.object.ts'), 'utf8')).toBe(MINE);
    expect(findStaleNamespacePrefixes(src, 'blank', 'my_app', only)).toEqual([]);
    expect(findStalePackageIdentity(src, from, to, only)).toEqual([]);
    // Unlimited, the same checks do read the person's file.
    expect(findStaleNamespacePrefixes(src, 'blank', 'my_app').map((s) => s.file)).toEqual([
      path.join('objects', 'mine.object.ts'),
    ]);
  });

  it('skips a named file that is not TypeScript or is gone', () => {
    fs.writeFileSync(path.join(dir, 'src', 'objects', 'notes.md'), "'blank_x'\n");
    expect(rewriteObjectNamePrefix(path.join(dir, 'src'), 'blank', 'my_app', ['objects/notes.md', 'objects/gone.ts'])).toBe(0);
    expect(fs.readFileSync(path.join(dir, 'src', 'objects', 'notes.md'), 'utf8')).toBe("'blank_x'\n");
  });

  it('filesUnder keeps the paths under a directory, relative to it', () => {
    expect(filesUnder(['package.json', 'src/index.ts', 'src/objects/a.object.ts', 'srcx/b.ts'], 'src')).toEqual([
      'index.ts',
      'objects/a.object.ts',
    ]);
  });
});
