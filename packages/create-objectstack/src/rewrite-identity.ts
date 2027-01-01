// Copyright (c) 2026 ObjectStack contributors. Apache-2.0 license.
//
// Namespace rewriting for a scaffolded project. Kept out of index.ts because
// that module calls `program.parse()` on import — anything a test needs must be
// importable without running the CLI (same reason as pkg-utils.ts).
//
// WHY THIS IS ITS OWN MODULE, AND WHY IT VERIFIES ITSELF
// -----------------------------------------------------
// A scaffolded project must satisfy the `${manifest.namespace}_${shortName}`
// rule (packages/spec/src/kernel/namespace-prefix.ts). Scaffolding rewrites the
// manifest namespace to the user's project name, so every `object.name` literal
// carrying the TEMPLATE's namespace prefix has to move with it. Rewriting one
// without the other produces a project that fails `objectstack build` on the
// user's very first command.
//
// That is exactly what shipped. The old code read the template's namespace from
// `objectstack.manifest.json` only:
//
//     if (typeof m.namespace === 'string') templateNamespace = m.namespace;
//     ...
//     if (namespace !== templateNamespace && templateNamespace) { ...rewrite... }
//
// and two different file formats answer to that name:
//
//   - the BUNDLED `blank` template's manifest is app-shaped and HAS `namespace`;
//   - a REMOTE template's manifest is the template-REGISTRY document
//     (`$schema: .../template-manifest.json` — name/displayName/businessFunctions/skills/
//     translations) and has NO `namespace` at all. The real namespace lives in
//     `objectstack.config.ts`.
//
// So for every remote template the guard fell through, the object-name rewrite
// was silently skipped, while the config's `namespace:` was rewritten anyway —
// leaving `namespace: 'my_app'` next to `name: 'todo_task'`. All five published
// remote templates (todo, compliance, content, contracts, procurement) failed
// this way, and the nightly registry canary had been red on every one of them
// for weeks with nobody watching (#4902).
//
// Hence two rules here:
//   1. `objectstack.config.ts` is the AUTHORITY for the template's namespace —
//      it is the same value the scaffolder overwrites, so the two can never
//      disagree. The manifest is a fallback, not the source.
//   2. The rewrite VERIFIES ITSELF. A prefix rewrite that silently does nothing
//      is indistinguishable from one that was not needed, and that ambiguity is
//      what made this ship. `findStaleNamespacePrefixes` turns it into an error.

import fs from 'node:fs';
import path from 'node:path';

/** `namespace: 'x'` in a stack config — first occurrence, single/double/backtick. */
const CONFIG_NAMESPACE_RE = /\bnamespace:\s*(['"`])([a-z0-9_]+)\1/i;

/**
 * The namespace a template ships with, read BEFORE any rewrite.
 *
 * Prefers `objectstack.config.ts` (authoritative — the scaffolder rewrites that
 * exact literal) and falls back to an app-shaped `objectstack.manifest.json`.
 * Returns undefined when the template declares no namespace anywhere, which is
 * the one case where there is genuinely nothing to move.
 */
export function readTemplateNamespace(targetDir: string): string | undefined {
  const configPath = path.join(targetDir, 'objectstack.config.ts');
  if (fs.existsSync(configPath)) {
    const m = CONFIG_NAMESPACE_RE.exec(fs.readFileSync(configPath, 'utf8'));
    if (m) return m[2];
  }

  // Fallback: an app-shaped manifest. A template-registry manifest has no
  // `namespace` key and correctly yields undefined here.
  const manifestPath = path.join(targetDir, 'objectstack.manifest.json');
  if (fs.existsSync(manifestPath)) {
    try {
      const m = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      if (typeof m.namespace === 'string' && m.namespace) return m.namespace;
    } catch {
      // unparseable manifest → no opinion, fall through
    }
  }
  return undefined;
}

/**
 * The reverse-domain prefix a scaffolded project is named under.
 *
 * `example.com` is the IETF-reserved documentation domain (RFC 2606), so a
 * scaffold can carry it without colliding with anyone's real namespace, and an
 * author who publishes is told to change it rather than discovering a clash.
 */
const SCAFFOLD_ID_PREFIX = 'com.example.';

/**
 * The package id a scaffolded project gets, derived from its project name.
 *
 * `manifest.id` is a reverse-domain identifier (`MANIFEST_ID_PATTERN`,
 * `@objectstack/spec/kernel`): dot-separated lowercase segments, hyphens
 * allowed inside a segment, **underscores not**. That last clause is why this
 * cannot reuse `sanitizeNamespace`: a namespace is snake_case by rule, so
 * `my-app` sanitizes to the namespace `my_app`, and `com.example.my_app` is
 * refused by the very schema the scaffold has to satisfy. The two identifiers
 * are derived from the same project name under DIFFERENT rules, and deriving
 * one from the other is the bug.
 *
 * Nor can the raw project name be used: `id: '<projectName>'` is what shipped,
 * and a bare word carries no dot at all, so every scaffolded project failed
 * `manifest.id` the moment the rule was enforced.
 *
 * Held against the real pattern by `rewrite-identity.test.ts`.
 */
export function deriveManifestId(projectName: string): string {
  // Drop an npm scope: `@acme/my-app` is the project `my-app`.
  let s = projectName.replace(/^@[^/]+\//, '');
  s = s.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  s = s.replace(/^-+|-+$/g, '');
  // A segment must OPEN with a letter, so a name that is empty or starts with a
  // digit gets a literal prefix rather than a silently invalid id.
  if (!/^[a-z]/.test(s)) s = `app-${s}`.replace(/-+$/, '');
  return `${SCAFFOLD_ID_PREFIX}${s}`;
}

/**
 * The longest namespace a scaffold emits: the longest base namespace that
 * still has a paired customization namespace (`<namespace>_custom`, ADR-0146
 * D3). A longer one passes the manifest grammar (20 characters) but has no
 * pair, so `os validate` on the fresh project warns
 * `namespace-no-customization-pair` about objects its author never wrote.
 *
 * It is `MAX_CUSTOMIZATION_BASE_NAMESPACE_LENGTH` from
 * `@objectstack/spec/kernel`, restated because this package cannot import it:
 * the spec is a devDependency here, so a value import would be bundled into
 * the published scaffolder (`check:undeclared-dep-imports`), and making it a
 * runtime dependency would put zod into a two-dependency `npx` entry point.
 * `scaffold-namespace-cap.test.ts` pins the two equal, so they cannot drift.
 */
export const SCAFFOLD_NAMESPACE_MAX_LENGTH = 13;

/**
 * The `objectstack.manifest.json` keys `@objectstack/spec` 18 retired
 * (ADR-0049): `category` (#30980) and `name`, `specVersion`, `skills`,
 * `scaffold`, `visibility`, `publisher`, `isStarter` (#31035).
 * `TemplateManifestSchema` carries a `retiredKey()` tombstone for each, so a
 * manifest still declaring one fails a parse, and `os package publish`
 * refuses `category`, `visibility` and `publisher` outright. The scaffolder strips
 * every one of them from the template's manifest, so a template authored
 * before that release can never hand a new project a manifest the schema
 * refuses.
 *
 * Restated rather than imported for the reason {@link SCAFFOLD_NAMESPACE_MAX_LENGTH}
 * gives (the spec is not a runtime dependency of this two-dependency `npx`
 * entry point). `scaffold-retired-manifest-keys.test.ts` pins this list equal
 * to the spec's own registry rows (`RETIRED_KEYS_BY_MAJOR`, every
 * `marketplace/TemplateManifest:<key>` entry), so a key retired there without
 * being added here goes red.
 */
export const RETIRED_TEMPLATE_MANIFEST_KEYS = [
  'category',
  'name',
  'specVersion',
  'skills',
  'scaffold',
  'visibility',
  'publisher',
  'isStarter',
] as const;

/**
 * Delete every {@link RETIRED_TEMPLATE_MANIFEST_KEYS} key from a parsed
 * manifest, in place. Returns the keys it found, in list order.
 */
export function stripRetiredManifestKeys(manifest: Record<string, unknown>): string[] {
  const found: string[] = [];
  for (const key of RETIRED_TEMPLATE_MANIFEST_KEYS) {
    if (Object.prototype.hasOwnProperty.call(manifest, key)) {
      delete manifest[key];
      found.push(key);
    }
  }
  return found;
}

/** The snake_case form of an npm package name, before the length cap. */
function uncappedNamespace(name: string): string {
  let s = name.replace(/^@[^/]+\//, '');
  s = s.toLowerCase().replace(/[^a-z0-9]+/g, '_');
  s = s.replace(/^_+|_+$/g, '');
  if (!s) s = 'app';
  if (/^[0-9]/.test(s)) s = 'a' + s;
  return s;
}

/** Whether {@link sanitizeNamespace} cuts this name to fit the cap. */
export function isNamespaceShortened(name: string): boolean {
  return uncappedNamespace(name).length > SCAFFOLD_NAMESPACE_MAX_LENGTH;
}

/**
 * Convert an npm package name into a valid ObjectStack namespace identifier
 * (regex `^[a-z][a-z0-9_]{1,19}$`, reserved: base/system/sys) that is at most
 * {@link SCAFFOLD_NAMESPACE_MAX_LENGTH} characters, so it has a paired
 * customization namespace. A longer name is truncated, with no trailing `_`.
 * Mirrors `sanitizeNamespace()` in `@objectstack/cli`'s `init` command, so
 * both scaffolders agree.
 */
export function sanitizeNamespace(name: string): string {
  const max = SCAFFOLD_NAMESPACE_MAX_LENGTH;
  let s = uncappedNamespace(name);
  if (s.length < 2) s = (s + '_app').slice(0, max);
  if (s.length > max) s = s.slice(0, max).replace(/_+$/, '');
  if (['base', 'system', 'sys'].includes(s)) s = (s + '_app').slice(0, max);
  return s;
}

/** Every `*.ts` file under `dir`, recursively. Missing dir → empty. */
function tsFiles(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules') continue;
      tsFiles(full, out);
    } else if (entry.isFile() && entry.name.endsWith('.ts')) {
      out.push(full);
    }
  }
  return out;
}

/**
 * The `*.ts` files a rewrite reads: `only` — paths relative to `dir`, the
 * files the scaffold itself wrote there — when given, else every one under
 * `dir`. A scaffold into the current directory admits files the template does
 * not write, so the identity move names its own files: a person's own source
 * under `src/` is neither rewritten nor read by the stale checks, whatever
 * literals it carries.
 */
function filesToRead(dir: string, only?: Iterable<string>): string[] {
  if (only === undefined) return tsFiles(dir);
  return [...only]
    .filter((rel) => rel.endsWith('.ts'))
    .map((rel) => path.join(dir, rel))
    .filter((file) => fs.existsSync(file));
}

/**
 * The paths in `files` (project-relative, as a template copy reports them)
 * that lie under the project-relative directory `dir`, relative to it — the
 * `only` list a rewrite over `<project>/<dir>` takes.
 */
export function filesUnder(files: Iterable<string>, dir: string): string[] {
  const prefix = `${dir.split(path.sep).join('/').replace(/\/+$/, '')}/`;
  return [...files]
    .map((rel) => rel.split(path.sep).join('/'))
    .filter((rel) => rel.startsWith(prefix))
    .map((rel) => rel.slice(prefix.length));
}

// Every quoted literal that IS a name under `ns`: `'<ns>_x'`, `"<ns>_x"` or
// `` `<ns>_x` ``, wherever it stands. Not only `name: '<ns>_x'`: the template's
// objects are also REFERENCED by name — a lookup's target, a related list, a
// view's `data.object`, a navigation entry's `objectName` — and a reference
// left on the template's namespace points, in the scaffolded project, at an
// object that no longer exists. A name is a whole literal, so a longer string
// that merely contains `<ns>_` is not one and is left alone.
const namespacedLiteralRe = (ns: string, flags: string) =>
  new RegExp(`(['"\`])${ns}_([a-z0-9_]+)\\1`, flags);

// Every UNQUOTED property key that IS a name under `ns`: `<ns>_x:` standing
// where a key stands — at the start of a line, or after whitespace, `{` or
// `,`. A translation bundle is keyed this way (`objects: { <ns>_company: {`,
// `apps: { <ns>_starter_app: {`), and a key left on the template's namespace
// translates, in the scaffolded project, an object that no longer exists:
// every language falls back to the source. The match carries its lead and
// its colon, so the stale check below can judge a whole key the way it
// judges a whole literal.
const namespacedKeyRe = (ns: string, flags: string) =>
  new RegExp(`(^|[\\s{,])${ns}_([a-z0-9_]+)(\\s*:)`, flags);

/**
 * Rewrite every `'<from>_x'` literal → `'<to>_x'` in every `*.ts` under `dir`:
 * the names the template declares (`name: '<from>_x'`) and every place it
 * references one of them — and every unquoted `<from>_x:` key, the way a
 * translation bundle names them. Returns the number of literals and keys
 * rewritten. `only` limits it to those files (see {@link filesUnder}).
 */
export function rewriteObjectNamePrefix(
  dir: string,
  from: string,
  to: string,
  only?: Iterable<string>,
): number {
  let rewritten = 0;
  for (const file of filesToRead(dir, only)) {
    const before = fs.readFileSync(file, 'utf8');
    const after = before
      .replace(namespacedLiteralRe(from, 'g'), (_m, q: string, rest: string) => {
        rewritten++;
        return `${q}${to}_${rest}${q}`;
      })
      .replace(namespacedKeyRe(from, 'gm'), (_m, lead: string, rest: string, colon: string) => {
        rewritten++;
        return `${lead}${to}_${rest}${colon}`;
      });
    if (after !== before) fs.writeFileSync(file, after);
  }
  return rewritten;
}

/**
 * Any `'<oldNs>_…'` literal or unquoted `<oldNs>_…:` key still present after
 * a rewrite that does NOT also carry the `<newNs>_` prefix — a name the scaffolded project will be rejected
 * for, or a reference to an object the project no longer has. Each entry is `file:line` relative to `dir`, plus the
 * offending text.
 *
 * Both halves of the predicate are needed. A new namespace may itself begin
 * with `<oldNs>_` (project `blank-probe` → namespace `blank_probe` under the
 * `blank` template), and then every CORRECTLY rewritten name (`blank_probe_note`)
 * carries the old prefix too; testing the old prefix alone reports the rewrite
 * as stale and refuses a valid project. A name under `<newNs>_` satisfies the
 * `${namespace}_${shortName}` rule whatever else it starts with, so it is
 * never stale. One predicate for every template namespace — no name is special.
 * Judged per literal, so a correct name cannot hide a stale one on its line.
 */
export function findStaleNamespacePrefixes(
  dir: string,
  oldNs: string,
  newNs: string,
  only?: Iterable<string>,
): { file: string; line: number; text: string }[] {
  const shapes = [
    { oldRe: namespacedLiteralRe(oldNs, 'g'), newRe: namespacedLiteralRe(newNs, '') },
    { oldRe: namespacedKeyRe(oldNs, 'g'), newRe: namespacedKeyRe(newNs, '') },
  ];
  const stale: { file: string; line: number; text: string }[] = [];
  for (const file of filesToRead(dir, only)) {
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    for (let i = 0; i < lines.length; i++) {
      const isStale = shapes.some(({ oldRe, newRe }) =>
        [...lines[i].matchAll(oldRe)].some((m) => !newRe.test(m[0])),
      );
      if (isStale) {
        stale.push({
          file: path.relative(dir, file),
          line: i + 1,
          text: lines[i].trim(),
        });
      }
    }
  }
  return stale;
}

/** `id: '…'` in a stack config — first occurrence, the literal `index.ts` rewrites. */
const CONFIG_ID_RE = /\bid:\s*(['"`])([^'"`]*)\1/;
/** `name: '…'` in a stack config — first occurrence, the literal `index.ts` rewrites. */
const CONFIG_NAME_RE = /\bname:\s*(['"`])([^'"`]*)\1/;

/**
 * The package id and package name a template's `objectstack.config.ts`
 * declares, read BEFORE the scaffolder rewrites them: the first `id:` and the
 * first `name:` literal, the same two the scaffolder overwrites (both sit in
 * `manifest`, at the top of the file). Either is undefined when the config
 * declares none, or there is no config.
 */
export function readTemplatePackageIdentity(targetDir: string): { id?: string; name?: string } {
  const configPath = path.join(targetDir, 'objectstack.config.ts');
  if (!fs.existsSync(configPath)) return {};
  const cfg = fs.readFileSync(configPath, 'utf8');
  return { id: CONFIG_ID_RE.exec(cfg)?.[2], name: CONFIG_NAME_RE.exec(cfg)?.[2] };
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * A whole quoted literal equal to `id`, in any of the three quotes, standing
 * as a KEY: an object key (`'<id>': {`) or a subscript (`packages['<id>']`).
 * Only key positions: a remote template may still carry a bare-word id, which
 * can equal an ordinary value elsewhere in its source (an option, a status).
 */
const packageIdKeyRe = (id: string, flags: string) => new RegExp(`(['"\`])${escapeRe(id)}\\1(?=\\s*[:\\]])`, flags);

/**
 * The entry a translation bundle files a package's display name under —
 * `'<id>': { name: '<name>'` — with the key's quote, the text between key and
 * name, and the name's quote captured. The name is the template's own, so
 * the scaffolder can move it with the id.
 */
const packageEntryRe = (id: string, name: string, flags: string) =>
  new RegExp(`(['"\`])${escapeRe(id)}\\1(\\s*:\\s*\\{\\s*name:\\s*)(['"\`])${escapeRe(name)}\\3`, flags);

/** `value` as the body of a literal in `quote`: the quote and backslashes escaped. */
const literalBody = (value: string, quote: string) => value.replace(/\\/g, '\\\\').split(quote).join(`\\${quote}`);

/**
 * Move a template's package identity onto the project's in every `*.ts` under
 * `dir`: each package entry `'<fromId>': { name: '<fromName>' … }` gets the
 * project's name, and every `'<fromId>'` key — an object key or a subscript,
 * `packages['<fromId>']` — becomes `'<toId>'`.
 *
 * A translation bundle files the package's display name under its id
 * (`packages: { '<id>': { name } }`), and the scaffolder rewrites the id and
 * the name only in `objectstack.config.ts`. Left alone, the bundle's entry
 * would name a package the project is not — `os i18n check` would count the
 * project's own name as untranslated in every language — and would carry the
 * template's name, not the project's. The name is the project's in every
 * language until its author translates it. Returns the number of literals
 * rewritten.
 */
export function rewritePackageIdentity(
  dir: string,
  from: { id: string; name?: string },
  to: { id: string; name: string },
  only?: Iterable<string>,
): number {
  let rewritten = 0;
  for (const file of filesToRead(dir, only)) {
    let text = fs.readFileSync(file, 'utf8');
    const before = text;
    if (from.name !== undefined && from.name !== to.name) {
      text = text.replace(packageEntryRe(from.id, from.name, 'g'), (_m, kq: string, between: string, nq: string) => {
        rewritten++;
        return `${kq}${from.id}${kq}${between}${nq}${literalBody(to.name, nq)}${nq}`;
      });
    }
    if (from.id !== to.id) {
      text = text.replace(packageIdKeyRe(from.id, 'g'), (_m, q: string) => {
        rewritten++;
        return `${q}${literalBody(to.id, q)}${q}`;
      });
    }
    if (text !== before) fs.writeFileSync(file, text);
  }
  return rewritten;
}

/**
 * What {@link rewritePackageIdentity} leaves behind when it did not run or
 * missed a spelling: any `'<fromId>'` key (when the id changed), and
 * any package entry under `'<toId>'` still carrying the template's name (when
 * the name changed). Each entry is `file:line` relative to `dir`, plus the
 * offending text — the same shape as {@link findStaleNamespacePrefixes}.
 */
export function findStalePackageIdentity(
  dir: string,
  from: { id: string; name?: string },
  to: { id: string; name: string },
  only?: Iterable<string>,
): { file: string; line: number; text: string }[] {
  const checks: RegExp[] = [];
  if (from.id !== to.id) checks.push(packageIdKeyRe(from.id, 'g'));
  if (from.name !== undefined && from.name !== to.name) checks.push(packageEntryRe(to.id, from.name, 'g'));
  const stale: { file: string; line: number; text: string }[] = [];
  if (checks.length === 0) return stale;
  for (const file of filesToRead(dir, only)) {
    const text = fs.readFileSync(file, 'utf8');
    const lines = text.split('\n');
    // Matched over the whole file, since an entry may span lines; reported on
    // the line the match starts on, once per line.
    const hit = new Set<number>();
    for (const re of checks) {
      for (const m of text.matchAll(re)) hit.add(text.slice(0, m.index).split('\n').length - 1);
    }
    for (const i of [...hit].sort((a, b) => a - b)) {
      stale.push({ file: path.relative(dir, file), line: i + 1, text: lines[i].trim() });
    }
  }
  return stale;
}
