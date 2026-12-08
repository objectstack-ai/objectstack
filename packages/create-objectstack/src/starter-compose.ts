// Copyright (c) 2026 ObjectStack contributors. Apache-2.0 license.
//
// Builds a Starter project out of three layers, so the Starter app has exactly
// one source: the platform's example package.
//
//   1. the Blank template (`templates/blank/`): the project shell, the config
//      that wires every `src/` directory through its `index.ts`, the README;
//   2. the example's `src/` (`examples/app-starter/src/` in the repository,
//      copied to `dist/starter-app/` by the build): every directory
//      it has replaces the Blank's directory of the same name;
//   3. the project overlay (`starter-layer/overlay/`): what a scaffolded
//      project needs and an installed package does not — the member set every
//      signed-in member holds and the security barrel that adds it — and the
//      project's test (`starter-layer/tests/app-test.ts`, landing as `app.test.ts`).
//
// Then the example's identity (its namespace prefix and package id) is moved
// onto the Blank's, so the scaffolder's one identity rewrite turns both into
// the project's, and the Starter's README sections are spliced into the
// Blank's README. Kept out of index.ts because that module runs the CLI on
// import.

import fs from 'node:fs';
import path from 'node:path';

import { copyDir, findTemplateCollisions } from './template-copy.js';
import {
  findStaleNamespacePrefixes,
  findStalePackageIdentity,
  readTemplateNamespace,
  readTemplatePackageIdentity,
  rewriteObjectNamePrefix,
  rewritePackageIdentity,
} from './rewrite-identity.js';

/**
 * Where the build puts the example package: beside the templates directory,
 * not in it — every directory in `templates/` is a whole template to the
 * scripts and tests that walk it.
 */
export const STARTER_APP_DIR = 'starter-app';
/** The project overlay and the Starter's README sections, beside the templates directory. */
export const STARTER_LAYER_DIR = 'starter-layer';

function layerDir(templatesDir: string): string {
  return path.join(templatesDir, '..', STARTER_LAYER_DIR);
}

/**
 * The project's test, kept under another name in this package: a file named
 * `*.test.ts` here would be read as one of this package's own tests by the
 * repository's test tooling, and it is not — it boots the scaffolded project.
 * It sits in a `tests/` directory, so the scans over this package's source
 * read it as a test, not as code it ships at runtime. It lands as
 * `app.test.ts`, replacing the Blank's.
 */
export const STARTER_TEST = { from: 'tests/app-test.ts', to: 'app.test.ts' } as const;

/**
 * The example package's root: the build's copy beside the bundled templates,
 * or, running from source, the repository's `examples/app-starter`.
 */
export function starterAppDir(templatesDir: string): string {
  const candidates = [
    path.join(templatesDir, '..', STARTER_APP_DIR),
    path.resolve(templatesDir, '..', '..', '..', '..', 'examples', 'app-starter'),
  ];
  const found = candidates.find((dir) => fs.existsSync(path.join(dir, 'src')) && fs.existsSync(path.join(dir, 'objectstack.config.ts')));
  if (!found) throw new Error(`The Starter app is missing on disk: looked in ${candidates.join(' and ')}`);
  return found;
}

/** Each layer a Starter project is copied from, and where it lands. */
export function starterLayers(templatesDir: string): { src: string; dest: string }[] {
  const app = starterAppDir(templatesDir);
  return [
    ...fs
      .readdirSync(path.join(app, 'src'), { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => ({ src: path.join(app, 'src', e.name), dest: path.join('src', e.name) })),
    { src: path.join(layerDir(templatesDir), 'overlay'), dest: '' },
  ];
}

/**
 * The project-relative paths in `targetDir` the Starter's layers would
 * overwrite. Read-only, for the refusal that runs before the first write.
 */
export function findStarterCollisions(templatesDir: string, targetDir: string): string[] {
  const layered = starterLayers(templatesDir).flatMap(({ src, dest }) =>
    findTemplateCollisions(src, path.join(targetDir, dest)).map((rel) => (dest ? `${dest}/${rel}` : rel)),
  );
  return fs.existsSync(path.join(targetDir, STARTER_TEST.to)) ? [...layered, STARTER_TEST.to] : layered;
}

/**
 * Turn a freshly copied Blank project in `targetDir` into a Starter project.
 * `blankFiles` are the project-relative paths the Blank copy just wrote: in
 * each `src/` directory the example replaces, only those are removed, so a
 * file the person already had there stays. Returns the paths it wrote.
 */
export function composeStarter(templatesDir: string, targetDir: string, blankFiles: Iterable<string>): string[] {
  const app = starterAppDir(templatesDir);
  const written: string[] = [];
  const blank = [...blankFiles].map((rel) => rel.split(path.sep).join('/'));
  for (const { src, dest } of starterLayers(templatesDir)) {
    if (dest) {
      for (const rel of blank) if (rel.startsWith(`${dest}/`)) fs.rmSync(path.join(targetDir, rel), { force: true });
    }
    copyDir(src, path.join(targetDir, dest), written, dest);
  }

  fs.copyFileSync(path.join(layerDir(templatesDir), STARTER_TEST.from), path.join(targetDir, STARTER_TEST.to));
  written.push(STARTER_TEST.to);

  addMemberTranslations(templatesDir, targetDir);
  untranslatePackageName(app, targetDir);
  moveIdentityOntoTemplate(app, targetDir);
  spliceReadme(templatesDir, targetDir);
  return written;
}

/** One language's label and description of the member set. */
type MemberTranslation = { label: string; description: string };

/**
 * The member set is the project's, not the example's, so its translations are
 * too: each language's entry goes into that language's `permissions` block.
 * The source language (`en`) has none: the set's own label is in it.
 */
function addMemberTranslations(templatesDir: string, targetDir: string) {
  const file = path.join(layerDir(templatesDir), 'member-translations.json');
  const byTag: Record<string, MemberTranslation> = JSON.parse(fs.readFileSync(file, 'utf8'));
  const memberName = readMemberSetName(targetDir);
  const dir = path.join(targetDir, 'src', 'translations');
  for (const [tag, t] of Object.entries(byTag)) {
    const bundle = path.join(dir, `${tag}.translation.ts`);
    if (!fs.existsSync(bundle)) {
      throw new Error(`The Starter's translations have no ${tag}.translation.ts for the member set's ${tag} label.`);
    }
    const text = fs.readFileSync(bundle, 'utf8');
    const block = /^  permissions: \{\n/m.exec(text);
    if (!block) {
      throw new Error(`${tag}.translation.ts has no \`permissions\` block to add the member set's label to.`);
    }
    const at = block.index + block[0].length;
    const entry =
      `    ${memberName}: { label: ${quote(t.label)}, description: ${quote(t.description)} },\n`;
    fs.writeFileSync(bundle, text.slice(0, at) + entry + text.slice(at));
  }
}

function readMemberSetName(targetDir: string): string {
  const file = path.join(targetDir, 'src', 'security', 'member.permission.ts');
  const name = /\bname:\s*'([a-z0-9_]+)'/.exec(fs.readFileSync(file, 'utf8'))?.[1];
  if (!name) throw new Error('src/security/member.permission.ts names no permission set.');
  return name;
}

function quote(text: string): string {
  return `'${text.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

/**
 * The package's name in each language is the example's ("Starter", translated)
 * — not this project's. Each language's entry goes back to the source name,
 * which the identity rewrite then turns into the project's: the project's own
 * name in every language until someone translates it, as in a Blank project.
 */
function untranslatePackageName(app: string, targetDir: string) {
  const { id, name } = readTemplatePackageIdentity(app);
  if (!id || !name) throw new Error("The Starter app's config names no package id or name.");
  const dir = path.join(targetDir, 'src', 'translations');
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.translation.ts'))) {
    const full = path.join(dir, file);
    const text = fs.readFileSync(full, 'utf8');
    const next = text.replace(
      /^  packages: \{\n[\s\S]*?^  \},\n/m,
      `  packages: {\n    ${quote(id)}: { name: ${quote(name)} },\n  },\n`,
    );
    if (next !== text) fs.writeFileSync(full, next);
  }
}

/**
 * The example's namespace prefix and package id become the Blank's, so the
 * scaffolder's identity rewrite (which reads the Blank's config) moves every
 * name in `src/` to the project's in one pass — and its check finds any it
 * missed. Checked here too: a name left on the example's prefix would be
 * renamed by nothing after this.
 */
function moveIdentityOntoTemplate(app: string, targetDir: string) {
  const srcDir = path.join(targetDir, 'src');
  const fromNs = readTemplateNamespace(app);
  const toNs = readTemplateNamespace(targetDir);
  if (!fromNs || !toNs) throw new Error('The Starter app or the Blank template names no namespace.');
  if (fromNs !== toNs) {
    rewriteObjectNamePrefix(srcDir, fromNs, toNs);
    const stale = findStaleNamespacePrefixes(srcDir, fromNs, toNs);
    if (stale.length > 0) {
      throw new Error(
        `The Starter app's '${fromNs}_' names were not all moved: ` +
          stale.slice(0, 5).map((s) => `src/${s.file}:${s.line}`).join(', '),
      );
    }
  }
  const fromPkg = readTemplatePackageIdentity(app);
  const toPkg = readTemplatePackageIdentity(targetDir);
  if (!fromPkg.id || !toPkg.id || !toPkg.name) throw new Error('The Starter app or the Blank template names no package id.');
  const from = { id: fromPkg.id, name: fromPkg.name };
  const to = { id: toPkg.id, name: toPkg.name };
  rewritePackageIdentity(srcDir, from, to);
  const stale = findStalePackageIdentity(srcDir, from, to);
  if (stale.length > 0) {
    throw new Error(
      `The Starter app's package id '${from.id}' was not all moved: ` +
        stale.slice(0, 5).map((s) => `src/${s.file}:${s.line}`).join(', '),
    );
  }
}

/** A README cut at its `##` headings (none inside a code fence). */
interface ReadmeParts {
  preamble: string;
  sections: { heading: string; text: string }[];
}

export function splitReadme(md: string): ReadmeParts {
  const lines = md.split('\n');
  const parts: ReadmeParts = { preamble: '', sections: [] };
  let fenced = false;
  let current: string[] = [];
  let heading: string | null = null;
  const flush = () => {
    const text = current.join('\n');
    if (heading === null) parts.preamble = text;
    else parts.sections.push({ heading, text });
  };
  for (const line of lines) {
    if (/^\s*```/.test(line)) fenced = !fenced;
    if (!fenced && line.startsWith('## ')) {
      flush();
      heading = line.slice(3).trim();
      current = [line];
    } else {
      current.push(line);
    }
  }
  flush();
  return parts;
}

/**
 * Lay the Starter's README sections over the Blank's: its preamble replaces
 * the text between the H1 and the first section, a section with a heading the
 * Blank has replaces that one, and a new one goes after the section placed
 * before it in the Starter's file.
 */
export function spliceReadmeText(blank: string, starter: string): string {
  const base = splitReadme(blank);
  const over = splitReadme(starter.replace(/^<!--[\s\S]*?-->\n*/, ''));
  const h1 = /^# .*\n/.exec(base.preamble)?.[0] ?? '';
  const preamble = `${h1}\n${over.preamble.trim()}\n\n`;
  const sections = [...base.sections];
  let after = -1;
  for (const section of over.sections) {
    const at = sections.findIndex((s) => s.heading === section.heading);
    if (at >= 0) {
      sections[at] = section;
      after = at;
    } else {
      sections.splice(after + 1, 0, section);
      after += 1;
    }
  }
  return preamble + sections.map((s) => s.text.replace(/\n*$/, '\n')).join('\n');
}

function spliceReadme(templatesDir: string, targetDir: string) {
  const readme = path.join(targetDir, 'README.md');
  const sections = fs.readFileSync(path.join(layerDir(templatesDir), 'README.sections.md'), 'utf8');
  fs.writeFileSync(readme, spliceReadmeText(fs.readFileSync(readme, 'utf8'), sections));
}
