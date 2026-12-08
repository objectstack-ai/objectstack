// Copyright (c) 2026 ObjectStack contributors. Apache-2.0 license.
//
// The languages a scaffolded project ships. Kept out of index.ts because that
// module parses the command line on import — anything a test needs must be
// importable without running the CLI (same reason as rewrite-identity.ts).
//
// ## What the choice does
//
// A template ships one translation file per platform language
// (`src/translations/<tag>.translation.ts`), a bundle that puts them together
// (`src/translations/index.ts`) and the same list in the config's `i18n`
// block. A project that serves one market maintains every one of those files
// for each field it adds, or deletes the languages by hand — so the scaffolder
// asks, and generates only the chosen ones:
//
//   - the files of the other languages are deleted, and their import and
//     bundle entry with them;
//   - `i18n.supportedLocales` lists the chosen tags, and the first one is
//     `i18n.defaultLocale` — what a user who has not picked a language gets;
//   - when that default is not English, `i18n.sourceLocale: 'en'` says what
//     the objects' own labels are written in, so the authoring tools and the
//     serving layer read those labels as English rather than as the default
//     language. `fallbackLocale` stays `en`: a label a language lacks shows
//     its English text.
//
// The available set is read from the template's own translation files, not
// from a list kept here: the scaffolder publishes without the spec package,
// and the template's files are what can actually be generated.
//
// ## Why it verifies itself
//
// Same reason as the namespace rewrite: an edit that silently matches nothing
// looks exactly like one that was not needed. A dropped language still
// imported by the bundle, or still listed in the config, is a project that
// fails its first build — so `applyLocaleChoice` checks its own result and
// throws naming the line, where the cause is still legible.

import fs from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';

/** The source language: every template object's inline labels are written in it. */
export const SOURCE_LOCALE = 'en';

const TRANSLATION_SUFFIX = '.translation.ts';

/** A language a template can generate: its tag and the identifier its file exports. */
export interface TemplateLocale {
  tag: string;
  ident: string;
}

function translationsDir(root: string): string {
  return path.join(root, 'src', 'translations');
}

/**
 * The languages `root` (a template, or a project scaffolded from one) ships,
 * in the order its config's `supportedLocales` lists them; a language with a
 * file the config does not list comes last. Empty when it has no translations.
 */
export function readTemplateLocales(root: string): TemplateLocale[] {
  const dir = translationsDir(root);
  if (!fs.existsSync(dir)) return [];
  const found = new Map<string, TemplateLocale>();
  for (const file of fs.readdirSync(dir).sort()) {
    if (!file.endsWith(TRANSLATION_SUFFIX)) continue;
    const tag = file.slice(0, -TRANSLATION_SUFFIX.length);
    const text = fs.readFileSync(path.join(dir, file), 'utf8');
    const ident = /export const ([A-Za-z_$][\w$]*)\s*:/.exec(text)?.[1];
    if (!ident) {
      throw new Error(
        `Template translation ${file} exports no \`export const NAME: TranslationData\`; ` +
          'the scaffolder cannot tell which bundle entry is its. This is a bug in the template.',
      );
    }
    found.set(tag, { tag, ident });
  }
  const order = readSupportedLocales(root) ?? [];
  const ordered = order.filter((t) => found.has(t)).map((t) => found.get(t)!);
  const rest = [...found.values()].filter((l) => !order.includes(l.tag));
  return [...ordered, ...rest];
}

const SUPPORTED_RE = /\bsupportedLocales:\s*\[([^\]]*)\]/;

/** The config's `i18n.supportedLocales`, or undefined when it lists none. */
export function readSupportedLocales(root: string): string[] | undefined {
  const configPath = path.join(root, 'objectstack.config.ts');
  if (!fs.existsSync(configPath)) return undefined;
  const m = SUPPORTED_RE.exec(fs.readFileSync(configPath, 'utf8'));
  if (!m) return undefined;
  return [...m[1].matchAll(/(['"`])([^'"`]+)\1/g)].map((x) => x[2]);
}

/** The outcome of reading a `--locale` value or a typed answer. */
export type LocaleListVerdict =
  | { ok: true; locales: string[] }
  | { ok: false; unknown: string[] };

/**
 * Read a comma- or space-separated list of tags against what the template
 * ships. `all` is every language, in the template's order (today's project).
 * Tags match case-insensitively and are returned in the template's spelling;
 * repeats are dropped, the first occurrence keeping its place — the first tag
 * is the default language. An empty list is not a choice: it reads as unknown.
 */
export function parseLocaleList(input: string, available: readonly TemplateLocale[]): LocaleListVerdict {
  const words = input.split(/[\s,]+/).filter(Boolean);
  if (words.length === 1 && words[0].toLowerCase() === 'all') {
    return { ok: true, locales: available.map((l) => l.tag) };
  }
  const byLower = new Map(available.map((l) => [l.tag.toLowerCase(), l.tag]));
  const locales: string[] = [];
  const unknown: string[] = [];
  for (const word of words) {
    const tag = byLower.get(word.toLowerCase());
    if (!tag) unknown.push(word);
    else if (!locales.includes(tag)) locales.push(tag);
  }
  // No word at all (`--locale ,`) is refused with nothing to name: the caller
  // says the list names no language rather than quoting the separators.
  if (unknown.length > 0 || locales.length === 0) return { ok: false, unknown };
  return { ok: true, locales };
}

/**
 * The language to suggest: the user's system language, matched onto the tags
 * the template ships, else English.
 *
 * Read from the POSIX locale variables first (`LC_ALL`, `LC_MESSAGES`,
 * `LANG`: `zh_CN.UTF-8`), which is what the terminal the user is typing in
 * runs under, then from the JavaScript runtime's own locale. Chinese has two
 * written forms the platform ships as two tags: Traditional for a `Hant`
 * script or a Taiwan, Hong Kong or Macao region, Simplified otherwise.
 */
export function suggestLocale(
  available: readonly TemplateLocale[],
  env: NodeJS.ProcessEnv = process.env,
  runtimeLocale: string | undefined = safeRuntimeLocale(),
): string {
  const tags = available.map((l) => l.tag);
  const fallback = tags.includes(SOURCE_LOCALE) ? SOURCE_LOCALE : (tags[0] ?? SOURCE_LOCALE);
  const candidates = [env.LC_ALL, env.LC_MESSAGES, env.LANG, runtimeLocale];
  for (const raw of candidates) {
    if (!raw) continue;
    const tag = matchLocale(raw, tags);
    if (tag) return tag;
  }
  return fallback;
}

function safeRuntimeLocale(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().locale;
  } catch {
    return undefined;
  }
}

/** One system locale string (`zh_CN.UTF-8`, `pt-BR`, `C`) onto a shipped tag, or undefined. */
export function matchLocale(raw: string, tags: readonly string[]): string | undefined {
  const cleaned = raw.split(/[.@]/)[0].replace(/_/g, '-');
  if (!cleaned || cleaned === 'C' || cleaned === 'POSIX') return undefined;
  const lower = new Map(tags.map((t) => [t.toLowerCase(), t]));
  const exact = lower.get(cleaned.toLowerCase());
  if (exact) return exact;
  const parts = cleaned.split('-');
  const lang = parts[0].toLowerCase();
  const rest = parts.slice(1).map((p) => p.toLowerCase());
  if (lang === 'zh') {
    const traditional = rest.includes('hant') || rest.some((p) => ['tw', 'hk', 'mo'].includes(p));
    return lower.get(traditional ? 'zh-hant' : 'zh-hans');
  }
  if (lower.has(lang)) return lower.get(lang);
  // A language shipped only under a regional tag (`pt-BR`): the language alone matches it.
  return tags.find((t) => t.toLowerCase().split('-')[0] === lang);
}

/** A language's own name for itself (`简体中文`), or the tag when the runtime cannot say. */
export function nativeLanguageName(tag: string): string {
  try {
    const name = new Intl.DisplayNames([tag], { type: 'language' }).of(tag);
    return name && name !== tag ? name : tag;
  } catch {
    return tag;
  }
}

/**
 * Generate only `locales` in the scaffolded project at `targetDir`; the first
 * is the default language. A choice of every language the template ships
 * leaves the project as the template wrote it.
 */
export function applyLocaleChoice(targetDir: string, locales: readonly string[]): void {
  const available = readTemplateLocales(targetDir);
  const all = available.map((l) => l.tag);
  if (locales.length === 0) throw new Error('No language chosen: a project ships at least one.');
  const unknown = locales.filter((t) => !all.includes(t));
  if (unknown.length > 0) {
    throw new Error(`The template ships no translation for: ${unknown.join(', ')}.`);
  }
  const unchanged = locales.length === all.length && locales.every((t, i) => t === all[i]);
  if (unchanged) return;

  const dropped = available.filter((l) => !locales.includes(l.tag));
  const dir = translationsDir(targetDir);

  // The bundle: drop each dropped language's import and its entry.
  const bundlePath = path.join(dir, 'index.ts');
  let bundle = fs.readFileSync(bundlePath, 'utf8');
  for (const { tag, ident } of dropped) {
    const file = escapeRe(`./${tag}.translation`);
    bundle = bundle.replace(new RegExp(`^import \\{ ${escapeRe(ident)} \\} from '${file}(?:\\.js)?';\\r?\\n`, 'm'), '');
    const key = `(?:'${escapeRe(tag)}'|"${escapeRe(tag)}"|${escapeRe(tag)})`;
    bundle = bundle.replace(new RegExp(`^[ \\t]*(?:${key}:\\s*)?${escapeRe(ident)},?[ \\t]*\\r?\\n`, 'm'), '');
  }
  fs.writeFileSync(bundlePath, bundle);
  for (const { tag } of dropped) fs.rmSync(path.join(dir, `${tag}${TRANSLATION_SUFFIX}`));

  // The config: the chosen list, its first as the default, and the source
  // language named when it is not the default.
  const configPath = path.join(targetDir, 'objectstack.config.ts');
  let cfg = fs.readFileSync(configPath, 'utf8');
  const quoted = locales.map((t) => `'${t}'`).join(', ');
  cfg = cfg.replace(SUPPORTED_RE, `supportedLocales: [${quoted}]`);
  cfg = cfg.replace(/(\bdefaultLocale:\s*)(['"`])[^'"`]*\2/, `$1'${locales[0]}'`);
  if (locales[0] !== SOURCE_LOCALE && !/\bsourceLocale:/.test(cfg)) {
    cfg = cfg.replace(
      /^([ \t]*)(fallbackLocale:[^\n]*\n)/m,
      `$1$2$1// The objects' own labels are written in English: \`sourceLocale\` says so,\n` +
        `$1// so they are read as English, not as the default language above.\n` +
        `$1sourceLocale: '${SOURCE_LOCALE}',\n`,
    );
  }
  fs.writeFileSync(configPath, cfg);

  rewriteReadmeLanguages(targetDir, locales, dropped);

  const stale = findStaleLocaleReferences(targetDir, dropped, locales);
  if (stale.length > 0) {
    throw new Error(
      `Scaffolding generated only ${locales.join(', ')} but the project does not match the ` +
        `choice:\n${stale.map((s) => `    ${s}`).join('\n')}\n` +
        'The generated project would not build. This is a bug in the scaffolder, not in your input.',
    );
  }
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function languageList(locales: readonly string[]): string {
  const names = locales.map((t) => `${nativeLanguageName(t)} (\`${t}\`)`);
  if (names.length === 1) return names[0];
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** Markdown prose wrapped at the README's width; fences and list items keep their shape. */
function wrapParagraph(text: string, indent = ''): string[] {
  const width = 78;
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (line && line.length + 1 + word.length > width) {
      lines.push(line);
      line = indent + word;
    } else {
      line = line ? `${line} ${word}` : word;
    }
  }
  if (line) lines.push(line);
  return lines;
}

/** Replace README.md's `## Languages` section with one that names the choice. */
function rewriteReadmeLanguages(
  targetDir: string,
  locales: readonly string[],
  dropped: readonly TemplateLocale[],
): void {
  const readmePath = path.join(targetDir, 'README.md');
  if (!fs.existsSync(readmePath)) return;
  const md = fs.readFileSync(readmePath, 'utf8');
  const start = md.search(/^## Languages[ \t]*$/m);
  if (start < 0) return;
  const after = md.slice(start + 1).search(/^## /m);
  const end = after < 0 ? md.length : start + 1 + after;

  // The example of a language to add back: one this project dropped. With
  // none dropped (every language, in another order) there is nothing to add
  // back, and the steps are left out rather than name a language it has.
  const example = dropped[0];
  const copyFrom = locales.includes(SOURCE_LOCALE) ? `${SOURCE_LOCALE}.translation.ts` : `${locales[0]}.translation.ts`;
  const hasSource = locales.includes(SOURCE_LOCALE);
  const one = locales.length === 1;
  const section = [
    '## Languages',
    '',
    ...wrapParagraph(
      `The app ships in ${languageList(locales)}, the language${one ? '' : 's'} chosen when this ` +
        `project was created, and the Console's language menu offers ${one ? 'it' : 'each one'}. ` +
        `\`${locales[0]}\` is the default: what a user who has not picked a language gets. ` +
        '`src/translations/` holds one file per language, and `objectstack.config.ts` lists the ' +
        'same languages in `i18n.supportedLocales`. ' +
        (hasSource
          ? "English is the source language: your objects' own labels are written in it, and " +
            '`en.translation.ts` restates them.'
          : "Your objects' own labels are written in English, the source language " +
            '(`i18n.sourceLocale`): a label a language does not translate shows its English text.'),
    ),
    '',
    ...wrapParagraph(
      '`objectstack generate` writes labels in English only, so a field or object you add shows ' +
        "its English label until you add it to each language's file:",
    ),
    '',
    '```bash',
    'pnpm i18n:check   # every label each language still lacks; fails while any is missing',
    '```',
    '',
    ...wrapParagraph(
      'Run it before a release, not on every change: neither `pnpm validate` nor CI checks that ' +
        'every label is translated.',
    ),
    '',
    ...(example
      ? [
          ...wrapParagraph(`To add another language the platform ships (\`${example.tag}\`, …):`),
          '',
          ...wrapParagraph(
            `1. Copy \`${copyFrom}\` in \`src/translations/\` to \`${example.tag}.translation.ts\`, ` +
              `rename its export to \`${example.ident}\` and translate its labels. Add its import and ` +
              'its entry to `src/translations/index.ts`.',
            '   ',
          ),
          ...wrapParagraph(`2. Add its tag (\`'${example.tag}'\`) to \`supportedLocales\` in \`objectstack.config.ts\`.`, '   '),
          '3. Run `pnpm i18n:check` and `pnpm validate`.',
          '',
        ]
      : []),
    '',
  ].join('\n');
  fs.writeFileSync(readmePath, md.slice(0, start) + section + md.slice(end));
}

/**
 * Every line of the project's config and translation bundle that still names a
 * dropped language, and every chosen language without its file — what a
 * correct `applyLocaleChoice` leaves empty.
 */
export function findStaleLocaleReferences(
  targetDir: string,
  dropped: readonly TemplateLocale[],
  chosen: readonly string[],
): string[] {
  const out: string[] = [];
  const dir = translationsDir(targetDir);
  const bundle = fs.readFileSync(path.join(dir, 'index.ts'), 'utf8').split('\n');
  bundle.forEach((line, i) => {
    if (/^\s*(\/\/|\*|\/\*)/.test(line)) return; // prose, not code
    for (const { tag, ident } of dropped) {
      const names =
        line.includes(`./${tag}.translation`) ||
        line.includes(`'${tag}'`) ||
        line.includes(`"${tag}"`) ||
        new RegExp(`(^|[^\\w$])${escapeRe(ident)}([^\\w$]|$)`).test(line);
      if (names) out.push(`src/translations/index.ts:${i + 1}  ${line.trim()}`);
    }
  });
  for (const { tag } of dropped) {
    if (fs.existsSync(path.join(dir, `${tag}${TRANSLATION_SUFFIX}`))) out.push(`src/translations/${tag}${TRANSLATION_SUFFIX}`);
  }
  for (const tag of chosen) {
    if (!fs.existsSync(path.join(dir, `${tag}${TRANSLATION_SUFFIX}`))) out.push(`missing src/translations/${tag}${TRANSLATION_SUFFIX}`);
  }
  const cfg = fs.readFileSync(path.join(targetDir, 'objectstack.config.ts'), 'utf8');
  const listed = readSupportedLocales(targetDir) ?? [];
  if (listed.join(',') !== chosen.join(',')) {
    out.push(`objectstack.config.ts  supportedLocales: [${listed.join(', ')}] (expected ${chosen.join(', ')})`);
  }
  const defaultLocale = /\bdefaultLocale:\s*(['"`])([^'"`]*)\1/.exec(cfg)?.[2];
  if (defaultLocale !== chosen[0]) {
    out.push(`objectstack.config.ts  defaultLocale: ${defaultLocale ?? '(none)'} (expected ${chosen[0]})`);
  }
  const sourceLocale = /\bsourceLocale:\s*(['"`])([^'"`]*)\1/.exec(cfg)?.[2];
  if (chosen[0] !== SOURCE_LOCALE && sourceLocale !== SOURCE_LOCALE) {
    out.push(`objectstack.config.ts  sourceLocale: ${sourceLocale ?? '(none)'} (expected ${SOURCE_LOCALE})`);
  }
  return out;
}

/** Where the language question reads and writes; a terminal in the CLI, a stream in tests. */
export interface QuestionIO {
  input: NodeJS.ReadableStream;
  output: NodeJS.WritableStream;
  /** Prints one line (the CLI colours it). */
  say: (line: string) => void;
  /** Prints one refusal line. */
  refuse: (line: string) => void;
}

/**
 * Ask which languages the project uses: every language the template ships,
 * by its own name, with `suggestion` as the answer an empty line takes. An
 * answer naming a language the template does not ship is refused and asked
 * again.
 *
 * Returns `null` when the person cancels (Ctrl+C, or the input ends with
 * Ctrl+D) — readline rejects the pending question with an `AbortError` then,
 * and a raw stack trace is not an answer to "cancel" on the first question a
 * new customer sees. The caller says nothing was written and exits.
 */
export async function askLocales(
  available: readonly TemplateLocale[],
  suggestion: string,
  io: QuestionIO,
): Promise<string[] | null> {
  io.say('  Which language(s) will this project use?');
  io.say('    Only these are generated; the first is the default. Comma-separated, or "all".');
  const width = Math.max(...available.map((l) => l.tag.length)) + 2;
  for (const { tag } of available) io.say(`    ${tag.padEnd(width)}${nativeLanguageName(tag)}`);
  return askUntilAccepted(io, `  Languages [${suggestion}]: `, (answer) => {
    const verdict = parseLocaleList(answer || suggestion, available);
    if (verdict.ok) return verdict.locales;
    io.refuse(
      verdict.unknown.length > 0
        ? `Not a language this template ships: ${verdict.unknown.join(', ')}`
        : 'Name at least one language, or "all".',
    );
    return undefined;
  });
}

/**
 * Ask `prompt` until `accept` takes the trimmed answer (it refuses one by
 * returning `undefined`, after saying why). `null` when the person cancels
 * (Ctrl+C, Ctrl+D) or the input ends: the caller writes nothing.
 */
export async function askUntilAccepted<T>(
  io: QuestionIO,
  prompt: string,
  accept: (answer: string) => T | undefined,
): Promise<T | null> {
  const rl = createInterface({ input: io.input, output: io.output, terminal: Boolean((io.input as { isTTY?: boolean }).isTTY) });
  // Ctrl+C on a terminal emits SIGINT on the interface; closing it rejects the
  // pending question with the same AbortError the end of input does.
  rl.on('SIGINT', () => rl.close());
  // Closing settles the wait too: depending on the stream, a closed interface
  // rejects the pending question or leaves it pending forever.
  const closed = new Promise<null>((resolve) => rl.once('close', () => resolve(null)));
  try {
    for (;;) {
      const asked = rl.question(prompt);
      asked.catch(() => undefined); // its rejection is read below, or lost to the close
      const raw = await Promise.race([asked, closed]);
      if (raw === null) return null;
      const accepted = accept(raw.trim());
      if (accepted !== undefined) return accepted;
    }
  } catch (err) {
    if (isAbort(err)) return null;
    throw err;
  } finally {
    rl.close();
  }
}

function isAbort(err: unknown): boolean {
  const e = err as { code?: unknown; name?: unknown } | null;
  return Boolean(e && (e.code === 'ABORT_ERR' || e.name === 'AbortError' || e.code === 'ERR_USE_AFTER_CLOSE'));
}
