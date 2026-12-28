// Copyright (c) 2026 ObjectStack contributors. Apache-2.0 license.
//
// Keeps the blank template's TREE and its README telling the same story about
// whether a scaffolded project renders in the Console.
//
// ## What was measured
//
// Scaffolded with the real CLI (`create-objectstack my-app -t blank`), installed
// against the published 17.1.0 packages, and booted with `objectstack dev --ui`:
//
//     GET /api/v1/meta/app        -> 200, items: [setup, account]   (2, both platform)
//     GET /api/v1/data/my_app_note-> 200  {"records":[],"total":0}
//
// The scaffolder's own object is live over REST for the whole session and is in
// no app's navigation, because `src/` ships `objects/` and nothing else. Adding
// a single `*.app.ts` to the scaffolded project and rebooting takes the same
// endpoint to three items, the third being the project's own app — so the empty
// `src/apps/` is the entire cause, and an app is the entire remedy.
//
// The empty `src/apps/` was once kept on purpose: apps were what the agent
// authors in step 2 of the README loop, and the README disclosed the empty
// Console instead. The maintainer's card #32152 (2026-11-10, filed on
// 「立卡处理」) reversed that: a newcomer who opens the Console the dev banner
// points to must see their own project, so the template then shipped the
// starter app `src/apps/main.app.ts` and the sample object's list view
// `src/views/note.view.ts` — the files `objectstack generate app main --object
// note` and `objectstack generate view note` write, with the object referenced
// as `Note.name` because scaffolding renames it. The README keeps the rule
// (an object appears in Console navigation only when an app lists it) and how
// to add more, and no longer claims an empty Console.
//
// Card #36945 replaced the sample object with the platform's Starter app as
// source: `src/objects/company.object.ts` and `contact.object.ts`, a list view
// for each, and a menu of companies, contacts and the platform's tasks and
// notes in the same `src/apps/main.app.ts`.
//
// Card #40334 split the two: the Blank kept only an app, "Workspace", with the
// platform's tasks and notes in its menu, and the Starter (the default
// template) lays the platform's Starter app over it from its one source, the
// example package, whose own menu `starter-compose.test.ts` reads.
//
// Card #45318 took that app away, on the maintainer's word that empty means
// nothing (「empty 的意思就是没有」): the platform's Workbench already lists tasks
// and notes in every environment, so the Blank's app was a second entry with
// nearly the same name and nothing new behind it. The Blank holds nothing of
// its own, and its README says so and names the two commands that put a first
// object in the Console: `objectstack generate object`, then `objectstack
// generate app --object`.
//
// The assertion is deliberately BIDIRECTIONAL. A one-way "README must say X"
// check rots the moment someone adds an app to the template — the README would
// keep claiming an empty starting point and the test would stay green on a
// sentence that had become false. So the tree decides which claim is required.

import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const blankRoot = path.resolve(HERE, 'templates', 'blank');
const readme = fs.readFileSync(path.join(blankRoot, 'README.md'), 'utf8');

/** Every file under `dir`, recursively, as paths relative to `dir`. */
function listFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = entry.name;
    if (entry.isDirectory()) {
      out.push(...listFiles(path.join(dir, rel)).map((f) => path.join(rel, f)));
    } else if (entry.isFile()) {
      out.push(rel);
    }
  }
  return out;
}

/** Whether `src/<rel>` holds `export {};` and comments, and nothing else. */
function isEmptyBarrel(rel: string): boolean {
  const text = fs.readFileSync(path.join(blankRoot, 'src', rel), 'utf8');
  const { statements } = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest);
  return (
    statements.length === 1 &&
    ts.isExportDeclaration(statements[0]) &&
    !statements[0].moduleSpecifier &&
    !!statements[0].exportClause &&
    ts.isNamedExports(statements[0].exportClause) &&
    statements[0].exportClause.elements.length === 0
  );
}

const srcFiles = listFiles(path.join(blankRoot, 'src'));
const appFiles = srcFiles.filter((f) => f.endsWith('.app.ts'));

describe('blank template — tree and README agree about the Console', () => {
  // Vacuity guard. Every assertion below is conditioned on the template's own
  // tree, so a test that read the wrong directory would silently assert
  // nothing. This proves the tree really was read.
  it('reads the real template tree', () => {
    expect(srcFiles).toContain(path.join('apps', 'index.ts'));
    expect(srcFiles).toContain(path.join('objects', 'index.ts'));
  });

  it('holds nothing of its own: every directory but translations is an empty barrel', () => {
    // An app, an object or a view in the Blank is a product decision, and the
    // failure message says so rather than inviting a quiet re-baseline.
    const notEmpty = srcFiles.filter(
      (f) => path.dirname(f) !== 'translations' && !(path.basename(f) === 'index.ts' && isEmptyBarrel(f)),
    );
    expect(
      notEmpty,
      'The blank template ships something of its own again. Blank means empty: ' +
        'that is a product change, not a test failure to silence. If it is ' +
        'decided, update the README sections "What this project starts with" ' +
        'and "The Console" to describe what actually renders, then update this ' +
        'expectation.',
    ).toEqual([]);
  });

  it('discloses that no app means no Console navigation', () => {
    if (appFiles.length > 0) {
      // The template ships an app — the "no app" claim must be gone, and the
      // rule plus the app it names must be there for the reader adding more.
      expect(readme).not.toMatch(/ships no app|no app and no views/i);
      expect(readme, 'README must name the Console path').toMatch(/\/_console\//);
      expect(
        readme,
        'README must state the app -> navigation rule',
      ).toMatch(/Console navigation only when an app lists it/i);
      for (const app of appFiles) {
        expect(readme, `README must name src/${app}`).toContain(`src/${app}`);
      }
      return;
    }

    // Points the reader at the Console they are about to be sent to by the
    // `pnpm dev` banner.
    expect(readme, 'README must name the Console path').toMatch(/\/_console\//);

    // States the consequence, so an empty Console does not read as "it broke".
    expect(
      readme,
      'README must say this starter ships no app',
    ).toMatch(/ships no app|no app and no views/i);

    // Names the remedy concretely enough to act on.
    expect(
      readme,
      'README must name *.app.ts / src/apps/ as the remedy',
    ).toMatch(/src\/apps\/|\*\.app\.ts/);

    // Ties the two together — the rule itself, not just the two nouns.
    expect(
      readme,
      'README must state the app -> navigation rule',
    ).toMatch(/Console navigation only when an app lists it/i);

    // Names the two commands, the object first: `generate app` binds to an
    // object the project already declares.
    const object = readme.indexOf('objectstack generate object NAME');
    const app = readme.indexOf('objectstack generate app NAME --object OBJECT');
    expect(object, 'README must name `objectstack generate object NAME`').toBeGreaterThan(-1);
    expect(app, 'README must name `objectstack generate app NAME --object OBJECT`, after the object').toBeGreaterThan(object);
  });

  it('does not hard-code the rewritten object name', () => {
    // `rewrite-identity.ts` rewrites `.ts` files only, so a README naming the
    // template's own `blank_company` would ship literally into `my-app`, where
    // the object is `my_app_company`. The README must stay generic.
    expect(readme).not.toMatch(/\bblank_[a-z0-9_]+\b/);
  });
});
