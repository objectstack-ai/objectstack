// Copyright (c) 2026 ObjectStack contributors. Apache-2.0 license.
//
// The blank template's companies, contacts and help articles ARE the
// platform's Starter app (`examples/app-starter`), as source a new project
// owns. The two must never drift: a project scaffolded today and an
// environment that installed the Starter hold the same objects, the same
// views, the same menu entries and the same sample articles.
//
// ## Why a pin, and not a copy at build time
//
// The template is PAYLOAD: `src/templates/blank/` is what other tests in this
// package read, what tsup copies into `dist/`, and what `npm create` users get.
// A copy step from the example would leave the source tree without the files
// every one of those readers expects, and it would still need the namespace
// change below spelled a second time. So each file is committed in the
// template, and this test holds it equal to the Starter's.
//
// ## What "equal" means: the code, modulo the namespace, blind to comments
//
// The Starter names its objects under its own namespace (`biz_company`);
// the template names them under the template's (`blank_company`), and the
// scaffolder moves every such name onto the project's namespace
// (`rewriteObjectNamePrefix`, which rewrites every quoted `blank_…` literal,
// references included, and every unquoted `blank_…:` key, as a translation
// bundle writes one — see `rewrite-identity.test.ts`). So the Starter's
// source is compared with `biz_` names spelled `blank_`, and nothing else
// changed.
//
// The translations are held the same way, one language at a time: the
// `objects` section of each language's file — every object's labels, options,
// view and section labels — is the Starter's. The rest of each file is the
// template's own: its package entry and its app's label.
//
// Comments are NOT compared. The template's comments are written for a
// newcomer reading their own project (what the org-wide default means, how to
// remove the objects); the Starter's for a package author. Both files are
// parsed with the TypeScript compiler and the definition (the argument of
// `ObjectSchema.create` / `defineView`, each menu entry, the whole
// `defineSeed(Article, …)` call) is printed without comments, so formatting
// and commentary are free and every key and value is held.
//
// The template's menu is the Starter's object entries — companies, contacts,
// articles, and the platform's tasks and notes — without the Starter's
// dashboard entry: the template ships no dashboard. Of the Starter's seed the
// template carries only the help articles: its companies and contacts start
// empty. The knowledge source over the help articles
// (`src/knowledge/articles.knowledge-source.ts`) is held equal the same way:
// the exported definition, printed without comments.
//
// Of the permission sets (`src/security/member.permission.ts` and
// `src/security/staff.permission.ts`), the export set is the Starter's
// `biz_staff`, held equal the same way, labels included. The
// member set is the template's own and has no Starter counterpart: an app a
// project serves binds an `isDefault` set to every member at boot, while the
// Starter, installed as a package, only suggests one. Its pins are in the
// last describe of this file.

import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BLANK = path.join(HERE, 'templates', 'blank');
const BLANK_SRC = path.join(BLANK, 'src');
// The two places this test reads outside its package, each declared for
// `create-objectstack` in scripts/cross-package-test-inputs.mjs.
const STARTER_SRC = path.resolve(HERE, '../../../examples/app-starter/src');
const STARTER_CONFIG = path.resolve(HERE, '../../../examples/app-starter/objectstack.config.ts');

/** The template's namespace, from its config: what every `biz_` literal is spelled as here. */
const BLANK_NAMESPACE = /\bnamespace:\s*'([a-z0-9_]+)'/.exec(
  fs.readFileSync(path.join(BLANK, 'objectstack.config.ts'), 'utf8'),
)?.[1];
const STARTER_NAMESPACE = /\bnamespace:\s*'([a-z0-9_]+)'/.exec(fs.readFileSync(STARTER_CONFIG, 'utf8'))?.[1];

const printer = ts.createPrinter({ removeComments: true });

function parse(file: string, rename: boolean): ts.SourceFile {
  let text = fs.readFileSync(file, 'utf8');
  if (rename) {
    // Every quoted name, and every unquoted key — the way a translation bundle
    // names an object (`biz_company: {`) — as the scaffolder's own rewrite
    // moves both (`rewriteObjectNamePrefix`).
    text = text
      .replace(new RegExp(`(['"\`])${STARTER_NAMESPACE}_`, 'g'), `$1${BLANK_NAMESPACE}_`)
      .replace(new RegExp(`(^|[\\s{,])${STARTER_NAMESPACE}_(?=[a-z0-9_]+\\s*:)`, 'gm'), `$1${BLANK_NAMESPACE}_`);
  }
  return ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
}

function print(node: ts.Node, sf: ts.SourceFile): string {
  return printer.printNode(ts.EmitHint.Unspecified, node, sf);
}

/** Every node in `sf` that `match` accepts, in source order. */
function findAll<T extends ts.Node>(sf: ts.SourceFile, match: (n: ts.Node) => n is T): T[] {
  const out: T[] = [];
  const visit = (n: ts.Node) => {
    if (match(n)) out.push(n);
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

/** The printed first argument of every `<callee>(…)` call in the file. */
function definitions(file: string, callee: string, rename: boolean): string[] {
  const sf = parse(file, rename);
  return findAll(sf, (n): n is ts.CallExpression => ts.isCallExpression(n) && n.expression.getText(sf) === callee).map(
    (call) => print(call.arguments[0], sf),
  );
}

/** The printed entries of the file's `navigation: [...]`, with each entry's `type`. */
function navigation(file: string, rename: boolean): { type: string | undefined; text: string }[] {
  const sf = parse(file, rename);
  const navs = findAll(
    sf,
    (n): n is ts.PropertyAssignment =>
      ts.isPropertyAssignment(n) && n.name.getText(sf) === 'navigation' && ts.isArrayLiteralExpression(n.initializer),
  );
  expect(navs, `${file} declares one navigation list`).toHaveLength(1);
  return (navs[0].initializer as ts.ArrayLiteralExpression).elements.map((entry) => {
    const typeProp = ts.isObjectLiteralExpression(entry)
      ? entry.properties.find((p): p is ts.PropertyAssignment => ts.isPropertyAssignment(p) && p.name.getText(sf) === 'type')
      : undefined;
    const type = typeProp && ts.isStringLiteral(typeProp.initializer) ? typeProp.initializer.text : undefined;
    return { type, text: print(entry, sf) };
  });
}

// Object pairs in file-name order: the object-file guard below compares them
// with the directory listing.
const PAIRS = [
  { what: 'article object', file: 'objects/article.object.ts', callee: 'ObjectSchema.create' },
  { what: 'company object', file: 'objects/company.object.ts', callee: 'ObjectSchema.create' },
  { what: 'contact object', file: 'objects/contact.object.ts', callee: 'ObjectSchema.create' },
  { what: 'company views', file: 'views/company.view.ts', callee: 'defineView' },
  { what: 'contact views', file: 'views/contact.view.ts', callee: 'defineView' },
  { what: 'article views', file: 'views/article.view.ts', callee: 'defineView' },
];

/** The printed `defineSeed(<seeded>, …)` calls of the file — the whole call, records included. */
function seeds(file: string, seeded: string, rename: boolean): string[] {
  const sf = parse(file, rename);
  return findAll(
    sf,
    (n): n is ts.CallExpression =>
      ts.isCallExpression(n) && n.expression.getText(sf) === 'defineSeed' && n.arguments[0]?.getText(sf) === seeded,
  ).map((call) => print(call, sf));
}

/** The printed initializer of every exported `const` in the file, by name. */
function exportedConsts(file: string, rename: boolean): { name: string; text: string }[] {
  const sf = parse(file, rename);
  return sf.statements
    .filter((s): s is ts.VariableStatement => ts.isVariableStatement(s) && !!s.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword))
    .flatMap((s) => s.declarationList.declarations)
    .filter((d) => d.initializer !== undefined)
    .map((d) => ({ name: d.name.getText(sf), text: print(d.initializer!, sf) }));
}

const KNOWLEDGE_FILE = 'knowledge/articles.knowledge-source.ts';

/** The printed `objects: {…}` section of every exported `const` in the file. */
function objectsSections(file: string, rename: boolean): string[] {
  const sf = parse(file, rename);
  return findAll(
    sf,
    (n): n is ts.PropertyAssignment =>
      ts.isPropertyAssignment(n) &&
      n.name.getText(sf) === 'objects' &&
      ts.isObjectLiteralExpression(n.initializer) &&
      ts.isVariableDeclaration(n.parent.parent),
  ).map((p) => print(p.initializer, sf));
}

const TRANSLATIONS = 'translations';
/** Each language file the Starter ships, by name. */
const languageFiles = (src: string) =>
  fs.readdirSync(path.join(src, TRANSLATIONS)).filter((f) => f.endsWith('.translation.ts')).sort();

describe('blank template — the Starter app\'s companies, contacts and articles, as source', () => {
  it('reads two real namespaces (vacuity guard)', () => {
    expect(BLANK_NAMESPACE).toBe('blank');
    expect(STARTER_NAMESPACE).toBe('biz');
  });

  it.each(PAIRS)('the $what is the Starter\'s definition, modulo the namespace', ({ file, callee }) => {
    const starter = definitions(path.join(STARTER_SRC, file), callee, true);
    const template = definitions(path.join(BLANK_SRC, file), callee, false);
    // Vacuity guard: the definition really was found on both sides.
    expect(starter).toHaveLength(1);
    expect(template).toEqual(starter);
  });

  it('CONTROL: a one-value change in the template is caught', () => {
    const file = path.join(BLANK_SRC, 'objects', 'contact.object.ts');
    const sf = ts.createSourceFile(
      file,
      fs.readFileSync(file, 'utf8').replace('maxLength: 120', 'maxLength: 121'),
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TS,
    );
    const mutated = findAll(sf, (n): n is ts.CallExpression => ts.isCallExpression(n) && n.expression.getText(sf) === 'ObjectSchema.create')
      .map((call) => print(call.arguments[0], sf));
    expect(mutated).not.toEqual(definitions(path.join(STARTER_SRC, 'objects', 'contact.object.ts'), 'ObjectSchema.create', true));
  });

  it('the template declares exactly the Starter\'s objects', () => {
    const objectFiles = (src: string) =>
      fs.readdirSync(path.join(src, 'objects')).filter((f) => f.endsWith('.object.ts')).sort();
    expect(objectFiles(BLANK_SRC)).toEqual(objectFiles(STARTER_SRC));
    expect(objectFiles(BLANK_SRC)).toEqual(PAIRS.filter((p) => p.callee === 'ObjectSchema.create').map((p) => path.basename(p.file)));
  });

  it('the sample help articles are the Starter\'s seed, modulo the namespace', () => {
    const starter = seeds(path.join(STARTER_SRC, 'data', 'articles.ts'), 'Article', true);
    const template = seeds(path.join(BLANK_SRC, 'data', 'articles.ts'), 'Article', false);
    // Vacuity guard: one seed found on each side, carrying records.
    expect(starter).toHaveLength(1);
    expect(starter[0]).toMatch(/records: \[/);
    expect(template).toEqual(starter);
  });

  it('CONTROL: a one-word change in a template article is caught', () => {
    const file = path.join(BLANK_SRC, 'data', 'articles.ts');
    const sf = ts.createSourceFile(
      file,
      fs.readFileSync(file, 'utf8').replace('Plug the laptop into power', 'Plug the laptop into a socket'),
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TS,
    );
    const mutated = findAll(sf, (n): n is ts.CallExpression => ts.isCallExpression(n) && n.expression.getText(sf) === 'defineSeed')
      .map((call) => print(call, sf));
    expect(mutated).toHaveLength(1);
    expect(mutated).not.toEqual(seeds(path.join(STARTER_SRC, 'data', 'articles.ts'), 'Article', true));
  });

  it('the help-article knowledge source is the Starter\'s, modulo the namespace', () => {
    const starter = exportedConsts(path.join(STARTER_SRC, KNOWLEDGE_FILE), true);
    const template = exportedConsts(path.join(BLANK_SRC, KNOWLEDGE_FILE), false);
    // Vacuity guard: one source found on each side, naming its object.
    expect(starter).toHaveLength(1);
    expect(starter[0].text).toMatch(/object: 'blank_article'/);
    expect(template).toEqual(starter);
    // Both configs list it.
    for (const config of [STARTER_CONFIG, path.join(BLANK, 'objectstack.config.ts')]) {
      expect(fs.readFileSync(config, 'utf8')).toMatch(/knowledgeSources: \[ArticlesKnowledge\]/);
    }
  });

  it('CONTROL: a one-value change in the template\'s knowledge source is caught', () => {
    const file = path.join(BLANK_SRC, KNOWLEDGE_FILE);
    const sf = ts.createSourceFile(
      file,
      fs.readFileSync(file, 'utf8').replace("content: ['body']", "content: ['title', 'body']"),
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TS,
    );
    const mutated = sf.statements.filter(ts.isVariableStatement).map((s) => print(s.declarationList.declarations[0].initializer!, sf));
    expect(mutated).toHaveLength(1);
    expect(mutated).not.toEqual(exportedConsts(path.join(STARTER_SRC, KNOWLEDGE_FILE), true).map((c) => c.text));
  });

  it('the menu is the Starter\'s five object entries: companies, contacts, articles, and the platform\'s tasks and notes', () => {
    const starter = navigation(path.join(STARTER_SRC, 'apps', 'starter.app.ts'), true);
    const template = navigation(path.join(BLANK_SRC, 'apps', 'main.app.ts'), false);
    const starterObjects = starter.filter((e) => e.type === 'object');
    // The Starter also carries a dashboard entry, which the template does not ship.
    expect(starter.length).toBeGreaterThan(starterObjects.length);
    expect(starterObjects).toHaveLength(5);
    expect(template.map((e) => e.text)).toEqual(starterObjects.map((e) => e.text));
    expect(template[2].text).toMatch(/objectName: 'blank_article'/);
    // The last two are the platform's own objects, gated as such.
    expect(template[3].text).toMatch(/objectName: 'sys_task', requiresObject: 'sys_task'/);
    expect(template[4].text).toMatch(/objectName: 'sys_note', requiresObject: 'sys_note'/);
  });

  it('ships a translation file for every language the Starter does, and no other', () => {
    expect(languageFiles(STARTER_SRC).length).toBeGreaterThan(1);
    expect(languageFiles(BLANK_SRC)).toEqual(languageFiles(STARTER_SRC));
  });

  it.each(languageFiles(STARTER_SRC))('%s: the objects section is the Starter\'s, modulo the namespace', (file) => {
    const starter = objectsSections(path.join(STARTER_SRC, TRANSLATIONS, file), true);
    const template = objectsSections(path.join(BLANK_SRC, TRANSLATIONS, file), false);
    // Vacuity guard: one section on each side, naming the template's objects
    // under the template's namespace — so the unquoted keys were renamed.
    expect(starter).toHaveLength(1);
    expect(starter[0]).toMatch(/\bblank_company: \{/);
    expect(starter[0]).not.toMatch(/\bbiz_/);
    expect(template).toEqual(starter);
  });

  it('CONTROL: a one-label change in a template translation is caught', () => {
    const file = path.join(BLANK_SRC, TRANSLATIONS, 'zh-Hans.translation.ts');
    const sf = ts.createSourceFile(
      file,
      fs.readFileSync(file, 'utf8').replace("label: '全部公司'", "label: '所有公司'"),
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TS,
    );
    const mutated = findAll(
      sf,
      (n): n is ts.PropertyAssignment =>
        ts.isPropertyAssignment(n) && n.name.getText(sf) === 'objects' && ts.isVariableDeclaration(n.parent.parent),
    ).map((p) => print(p.initializer, sf));
    expect(mutated).toHaveLength(1);
    expect(mutated).not.toEqual(objectsSections(path.join(STARTER_SRC, TRANSLATIONS, 'zh-Hans.translation.ts'), true));
  });

  it('CONTROL: the quoted-only rename would miss the bundle\'s keys', () => {
    // What the normaliser did before it renamed unquoted keys: the Starter's
    // `biz_company: {` stays, and no section compares equal.
    const file = path.join(STARTER_SRC, TRANSLATIONS, 'ja.translation.ts');
    const quotedOnly = fs
      .readFileSync(file, 'utf8')
      .replace(new RegExp(`(['"\`])${STARTER_NAMESPACE}_`, 'g'), `$1${BLANK_NAMESPACE}_`);
    expect(quotedOnly).toMatch(/^ {4}biz_company: \{$/m);
  });

  it('the scaffolder\'s closing summary names what the project starts with', () => {
    // index.ts prints these lines after "Environment created!"; they must
    // describe the tree this template ships.
    const index = fs.readFileSync(path.join(HERE, 'index.ts'), 'utf8');
    expect(index).toMatch(/Your project starts with:/);
    expect(index).toMatch(/Companies and Contacts\s+src\/objects\//);
    expect(index).toMatch(/Tasks and Notes\s+the platform's own, in the menu of src\/apps\/main\.app\.ts/);
    expect(fs.existsSync(path.join(BLANK, 'src', 'apps', 'main.app.ts'))).toBe(true);
  });
});

// ## The app's own name: the Starter's, in every language
//
// The template's app IS the Starter's app, so a person sees one name for it
// whether it came from `npm create objectstack` or from a hosted environment
// that installed the Starter. The machine names differ (the template's app is
// `<namespace>_starter_app`, the Starter's keeps the key environments
// have installed), so the comparison is per entry: the source label in the
// app file, then each language's `apps` entry — label and description — with
// the key set aside.

/** The literal value of `key` on the one `UI.App` / `App.create` object in an app file. */
function appProperty(file: string, key: string): string | undefined {
  const sf = parse(file, false);
  const props = findAll(
    sf,
    (n): n is ts.PropertyAssignment =>
      ts.isPropertyAssignment(n) &&
      n.name.getText(sf) === key &&
      ts.isStringLiteral(n.initializer) &&
      ts.isObjectLiteralExpression(n.parent) &&
      n.parent.properties.some((p) => ts.isPropertyAssignment(p) && p.name.getText(sf) === 'navigation'),
  );
  expect(props, `${file}: one app ${key}`).toHaveLength(1);
  return (props[0].initializer as ts.StringLiteral).text;
}

/** The `apps: {…}` section of a language file: each app key and its printed entry. */
function appsEntries(text: string, file: string): { key: string; entry: string }[] {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const sections = findAll(
    sf,
    (n): n is ts.PropertyAssignment =>
      ts.isPropertyAssignment(n) &&
      n.name.getText(sf) === 'apps' &&
      ts.isObjectLiteralExpression(n.initializer) &&
      ts.isVariableDeclaration(n.parent.parent),
  );
  expect(sections, `${file}: one apps section`).toHaveLength(1);
  return (sections[0].initializer as ts.ObjectLiteralExpression).properties
    .filter((p): p is ts.PropertyAssignment => ts.isPropertyAssignment(p))
    .map((p) => {
      // The two strings, not the printed literal: one side writes the entry on
      // one line, the other across three, and the printer keeps that layout.
      const strings = ts.isObjectLiteralExpression(p.initializer)
        ? p.initializer.properties
            .filter((q): q is ts.PropertyAssignment => ts.isPropertyAssignment(q) && ts.isStringLiteral(q.initializer))
            .map((q) => `${q.name.getText(sf)}: ${JSON.stringify((q.initializer as ts.StringLiteral).text)}`)
        : [print(p.initializer, sf)];
      return { key: p.name.getText(sf), entry: strings.join('\n') };
    });
}

const TEMPLATE_APP = path.join(BLANK_SRC, 'apps', 'main.app.ts');
const STARTER_APP = path.join(STARTER_SRC, 'apps', 'starter.app.ts');

describe('blank template — the app reads the Starter app\'s name', () => {
  it('declares the Starter\'s source label, under a name that says so', () => {
    expect(appProperty(STARTER_APP, 'label')).toBe('Starter');
    expect(appProperty(TEMPLATE_APP, 'label')).toBe(appProperty(STARTER_APP, 'label'));
    expect(appProperty(TEMPLATE_APP, 'name')).toBe(`${BLANK_NAMESPACE}_starter_app`);
  });

  it.each(languageFiles(STARTER_SRC))('%s: the app\'s label and description are the Starter\'s', (file) => {
    const starter = appsEntries(fs.readFileSync(path.join(STARTER_SRC, TRANSLATIONS, file), 'utf8'), file);
    const template = appsEntries(fs.readFileSync(path.join(BLANK_SRC, TRANSLATIONS, file), 'utf8'), file);
    // One app on each side, each keyed by its own app's name.
    expect(starter.map((a) => a.key)).toEqual([`${STARTER_NAMESPACE}_app`]);
    expect(template.map((a) => a.key)).toEqual([appProperty(TEMPLATE_APP, 'name')]);
    // Vacuity guard: the entry carries both strings being held.
    expect(starter[0].entry).toMatch(/^label: "[^"]+"\ndescription: "[^"]+"$/);
    expect(template[0].entry).toBe(starter[0].entry);
  });

  it('CONTROL: a template label drifting from the Starter\'s is caught', () => {
    const file = path.join(BLANK_SRC, TRANSLATIONS, 'zh-Hans.translation.ts');
    const drifted = fs.readFileSync(file, 'utf8').replace("label: '入门应用'", "label: '主应用'");
    const starter = appsEntries(fs.readFileSync(path.join(STARTER_SRC, TRANSLATIONS, 'zh-Hans.translation.ts'), 'utf8'), file);
    expect(appsEntries(drifted, file)[0].entry).not.toBe(starter[0].entry);
  });
});

// ## Who may do what: the member set and the export set
//
// A member the owner invites holds no grant of their own, and no built-in set
// grants the project's objects, so the template ships the grants (#40295):
//
//  - the member set, `isDefault`: read, add and edit every object the
//    template declares. The app is served, not installed, so the set is bound
//    to every signed-in member at boot. It carries no delete and no export:
//    the platform refuses either on a set every member holds.
//  - the export set: the Starter's `biz_staff`, which nobody holds until an
//    administrator grants it.
//
// `starter.test.ts` boots the template and asserts what each set does; this
// file holds their shape, and the export set to the Starter's.

// The Starter keeps its one set in one file; the template keeps one set per
// file, as `os g permission` writes them, so its security barrel is the one
// `os init` writes plus the export lines `os g` appends
// (`packages/cli/test/create-objectstack-wiring-parity.test.ts`).
const STARTER_SECURITY_FILE = 'security/permission-sets.ts';
const TEMPLATE_SECURITY_FILES = ['security/member.permission.ts', 'security/staff.permission.ts'];

/** The printed `definePermissionSet` arguments of a file, by the set's `name`. */
function permissionSets(file: string, rename: boolean): Map<string, string> {
  const sets = new Map<string, string>();
  for (const text of definitions(file, 'definePermissionSet', rename)) {
    const name = /^\s*name: '([a-z0-9_]+)'/m.exec(text)?.[1];
    expect(name, `${file}: every set names itself`).toBeDefined();
    sets.set(name!, text);
  }
  return sets;
}

/** A printed set, as data: the arguments are object literals with no identifier in them. */
function evaluate(text: string): {
  name: string;
  isDefault?: boolean;
  objects: Record<string, Record<string, unknown>>;
} {
  return new Function(`return (${text});`)();
}

/** The entry for `set` in the `permissions: {…}` section of a language file: its two strings. */
function permissionEntry(file: string, set: string): string | undefined {
  const sf = parse(file, false);
  const sections = findAll(
    sf,
    (n): n is ts.PropertyAssignment =>
      ts.isPropertyAssignment(n) &&
      n.name.getText(sf) === 'permissions' &&
      ts.isObjectLiteralExpression(n.initializer) &&
      ts.isVariableDeclaration(n.parent.parent),
  );
  expect(sections, `${file}: one permissions section`).toHaveLength(1);
  const entry = (sections[0].initializer as ts.ObjectLiteralExpression).properties.find(
    (p): p is ts.PropertyAssignment => ts.isPropertyAssignment(p) && p.name.getText(sf) === set,
  );
  if (!entry || !ts.isObjectLiteralExpression(entry.initializer)) return undefined;
  return entry.initializer.properties
    .filter((q): q is ts.PropertyAssignment => ts.isPropertyAssignment(q) && ts.isStringLiteral(q.initializer))
    .map((q) => `${q.name.getText(sf)}: ${JSON.stringify((q.initializer as ts.StringLiteral).text)}`)
    .join('\n');
}

/** The object names the template declares, from its object files. */
function templateObjectNames(): string[] {
  return PAIRS.filter((p) => p.callee === 'ObjectSchema.create')
    .flatMap((p) => definitions(path.join(BLANK_SRC, p.file), p.callee, false))
    .map((text) => /^\s*name: '([a-z0-9_]+)'/m.exec(text)?.[1] ?? '')
    .sort();
}

describe('blank template — the member set and the Starter\'s export set', () => {
  const template = new Map(
    TEMPLATE_SECURITY_FILES.flatMap((file) => [...permissionSets(path.join(BLANK_SRC, file), false)]),
  );
  const member = `${BLANK_NAMESPACE}_member`;
  const staff = `${BLANK_NAMESPACE}_staff`;

  it('ships exactly the two sets, one per file, and its security barrel exports both as `os g` adds them', () => {
    expect([...template.keys()].sort()).toEqual([member, staff]);
    for (const file of TEMPLATE_SECURITY_FILES) {
      expect(permissionSets(path.join(BLANK_SRC, file), false).size, `${file} holds one set`).toBe(1);
    }
    const barrel = fs.readFileSync(path.join(BLANK_SRC, 'security', 'index.ts'), 'utf8');
    const exportLines = barrel.split('\n').filter((line) => line.startsWith('export '));
    expect(exportLines).toEqual([
      'export {};',
      "export { default as member } from './member.permission';",
      "export { default as staff } from './staff.permission';",
    ]);
  });

  it('the export set is the Starter\'s, modulo the namespace', () => {
    const starter = permissionSets(path.join(STARTER_SRC, STARTER_SECURITY_FILE), true);
    // Vacuity guard: the Starter's one set was found, and it exports.
    expect([...starter.keys()]).toEqual([staff]);
    expect(starter.get(staff)).toMatch(/allowExport: true/);
    expect(template.get(staff)).toBe(starter.get(staff));
  });

  it('the member set is bound to every member, and grants read, add and edit on every object the template declares', () => {
    const set = evaluate(template.get(member)!);
    const objects = templateObjectNames();
    // Vacuity guard: the three objects were read.
    expect(objects).toEqual(['blank_article', 'blank_company', 'blank_contact']);
    expect(set.isDefault).toBe(true);
    expect(Object.keys(set.objects).sort()).toEqual(objects);
    for (const name of objects) {
      expect({ name, grant: set.objects[name] }).toEqual({
        name,
        grant: { allowRead: true, allowCreate: true, allowEdit: true },
      });
    }
  });

  it('only the member set is bound to every member, and only the export set exports', () => {
    const sets = [...template.values()].map(evaluate);
    expect(sets.filter((s) => s.isDefault === true).map((s) => s.name)).toEqual([member]);
    const exporting = sets.filter((s) => Object.values(s.objects).some((g) => g.allowExport === true));
    expect(exporting.map((s) => s.name)).toEqual([staff]);
  });

  it('CONTROL: an export grant added to the member set is caught', () => {
    const drifted = template.get(member)!.replace(
      `${BLANK_NAMESPACE}_company: { allowRead: true, allowCreate: true, allowEdit: true }`,
      `${BLANK_NAMESPACE}_company: { allowRead: true, allowCreate: true, allowEdit: true, allowExport: true }`,
    );
    expect(drifted).not.toBe(template.get(member));
    expect(Object.values(evaluate(drifted).objects).some((g) => g.allowExport === true)).toBe(true);
  });

  it.each(languageFiles(STARTER_SRC))('%s: both sets are labelled, the export set as the Starter labels it', (file) => {
    const templateFile = path.join(BLANK_SRC, TRANSLATIONS, file);
    if (file === 'en.translation.ts') {
      // The source language: the sets' own label and description are the
      // English, and neither file restates them.
      for (const f of [path.join(STARTER_SRC, TRANSLATIONS, file), templateFile]) {
        expect(fs.readFileSync(f, 'utf8')).not.toMatch(/^ {2}permissions: \{/m);
      }
      return;
    }
    const starter = permissionEntry(path.join(STARTER_SRC, TRANSLATIONS, file), `${STARTER_NAMESPACE}_staff`);
    // Vacuity guard: the entry carries both strings being held.
    expect(starter).toMatch(/^label: "[^"]+"\ndescription: "[^"]+"$/);
    expect(permissionEntry(templateFile, staff)).toBe(starter);
    expect(permissionEntry(templateFile, member)).toMatch(/^label: "[^"]+"\ndescription: "[^"]+"$/);
  });
});
