/**
 * The tenth class of `check-i18n-call-site-keys.mjs`: `hard-coded-text`
 * (objectstack#44834). A text written straight into a component, with no key at
 * all, so it reads in English in every language. That file owns the run and the
 * exit code; this module owns the rule, its scope and its baseline.
 *
 * ## The gap
 *
 * Every other i18n check starts from a KEY: one that is missing, unused, or
 * drifted. `placeholder="Search things"` has none, so the map's and the
 * dashboard's own controls shipped untranslated with all of them green.
 *
 * ## What is judged
 *
 * The places a component puts text a person reads:
 *
 *   - JSX text, and a string that is a JSX child (`{busy ? 'Saving' : label}`),
 *     outside `<code>`, `<style>` and the like;
 *   - a string given to one of the attributes in TEXT_NAMES;
 *   - the default of a property so named (`{ placeholder = 'Search' }`), which is
 *     what renders whenever the caller passes nothing;
 *   - the message and the `description` of a `toast` call, and the question of a
 *     `confirm`, `alert` or `prompt`.
 *
 * Both arms of a condition are read, and the right-hand side of `||`, `??` and
 * `&&`. An argument of any other call is not, so `t(key, { defaultValue })` is
 * the business of the classes in the other file.
 *
 * A plain literal `aria-label` belongs to `ariaLabelLiteralCensus-12145.test.ts`
 * in `packages/i18n`, which keeps a ledger of its own. This rule reads the
 * shapes that census says it cannot see: a template with a hole, a condition.
 *
 * `readsAsText` decides whether a string is language: a placeholder like
 * `https://…`, `sys_user` or `#RRGGBB` is not.
 *
 * ## The baseline
 *
 * `i18n-hard-coded-text-baseline.json` holds the texts that stood when the rule
 * landed, per file. It is keyed by text and not by line, so an edit above one
 * does not move it. It only SHRINKS: removing a text never fails (the row is
 * reported), `--update` drops the rows that are gone, and nothing adds one.
 *
 * A text that must stay as it is (a product name, a format) goes in NAMES with
 * the reason beside it, never in the baseline.
 */

import ts from 'typescript';
import { existsSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

export const HARD_CODED_BASELINE = 'scripts/i18n-hard-coded-text-baseline.json';

/** Attributes and properties whose string value a person reads. */
export const TEXT_NAMES = new Set([
  'alt', 'aria-description', 'aria-label', 'aria-placeholder', 'aria-roledescription', 'aria-valuetext',
  'buttonText', 'cancelLabel', 'cancelText', 'caption', 'confirmLabel', 'confirmText', 'content', 'description',
  'emptyMessage', 'emptyText', 'header', 'heading', 'help', 'helperText', 'helpText', 'label', 'loadingText',
  'message', 'okText', 'placeholder', 'searchPlaceholder', 'submitLabel', 'submitText', 'subtitle', 'summary',
  'text', 'title', 'tooltip',
]);

/** Source no user of the console reads: each path with its reason. */
export const OUT_OF_SCOPE = [
  { path: /(^|\/)(__fixtures__|fixtures|stories|examples|demo|e2e)\/|\.stories\.tsx?$/, reason: 'demos and test data' },
  { path: /^apps\/console\/src\/([\w-]+-(preview|gallery)\.tsx|dev\/)/, reason: 'design previews and test pages for developers' },
  { path: /^packages\/components\/src\/dev\//, reason: 'the debug panel, opened by a developer flag' },
  { path: /^packages\/runner\//, reason: 'a private developer tool, not part of the console' },
];

/** Texts that are the same in every language: each with its reason. */
export const NAMES = new Map([
  ['Apple Calendar', 'a product name'],
  ['Google Calendar', 'a product name'],
  ['Outlook', 'a product name'],
  ['Excel', 'a product name'],
  ['JSON Schema', 'the name of a standard'],
]);

/** Elements whose children are code, not language. */
const CODE_ELEMENTS = new Set(['code', 'kbd', 'pre', 'samp', 'script', 'style']);

const CALLS = /^(?:window\.)?(?:toast(?:\.\w+)?|confirm|alert|prompt)$/;

/** Does this string carry language, as opposed to a code, a name or an address? */
export function readsAsText(raw) {
  const text = raw.trim();
  const words = text
    .replace(/&[a-z]+;/gi, ' ')
    .replace(/\$\{\}/g, ' ')
    .replace(/\{\{?[^{}]*\}?\}/g, ' ')
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/\S*/gi, ' ')
    .replace(/[\w-]*[\w*](?:[._/:@#=][\w*-]+)+/g, ' ');
  // Two words, or one that is capitalised as a label is.
  if (/[A-Za-z]{2,}[,;:]?\s+(?:\S+\s+)*[A-Za-z]{2,}/.test(words) && /[a-z]{2,}/.test(words)) return true;
  return /^\W*[A-Z][a-z]{2,}\W*$/.test(words.trim());
}

/** The literal text of a string-like node, holes written `${}`; else `null`. */
function textOf(node) {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  if (ts.isTemplateExpression(node)) return node.head.text + node.templateSpans.map((s) => `\${}${s.literal.text}`).join('');
  return null;
}

/** Every hard-coded text of one source file: `{ text, line, column, place }`. */
export function hardCodedTexts(source) {
  const found = [];
  const add = (node, place, raw) => {
    const text = raw.replace(/\s+/g, ' ').trim();
    if (!readsAsText(text) || NAMES.has(text)) return;
    const { line, character } = source.getLineAndCharacterOfPosition(node.getStart(source));
    found.push({ text, line: line + 1, column: character + 1, place });
  };
  const read = (node, place) => {
    const text = textOf(node);
    if (text !== null) add(node, place, text);
    else if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node)) read(node.expression, place);
    else if (ts.isConditionalExpression(node)) {
      read(node.whenTrue, place);
      read(node.whenFalse, place);
    } else if (ts.isBinaryExpression(node)) read(node.right, place);
  };
  const nameOf = (node) => (ts.isIdentifier(node) || ts.isStringLiteral(node) ? node.text : null);
  const visit = (node) => {
    if (ts.isJsxElement(node) && CODE_ELEMENTS.has(node.openingElement.tagName.getText(source))) return;
    if (ts.isJsxText(node)) add(node, 'JSX text', node.text);
    else if (ts.isJsxExpression(node) && node.expression && !ts.isJsxAttribute(node.parent)) read(node.expression, 'JSX text');
    else if (ts.isJsxAttribute(node) && node.initializer && TEXT_NAMES.has(node.name.getText(source))) {
      const value = ts.isJsxExpression(node.initializer) ? node.initializer.expression : node.initializer;
      const name = node.name.getText(source);
      if (value && !(name === 'aria-label' && ts.isStringLiteralLike(value))) read(value, `${name}=`);
    } else if (ts.isBindingElement(node) && node.initializer && ts.isObjectBindingPattern(node.parent)) {
      const name = nameOf(node.propertyName ?? node.name);
      if (TEXT_NAMES.has(name)) read(node.initializer, `default of ${name}`);
    } else if (ts.isCallExpression(node) && CALLS.test(node.expression.getText(source))) {
      if (node.arguments[0]) read(node.arguments[0], node.expression.getText(source));
      const options = node.arguments[1];
      if (options && ts.isObjectLiteralExpression(options)) {
        for (const property of options.properties) {
          if (ts.isPropertyAssignment(property) && nameOf(property.name) === 'description') read(property.initializer, 'toast description');
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/**
 * Every hard-coded text in `files` (absolute paths under `root`), as findings of
 * the call-site check: `{ reason, file, line, column, detail, place }`.
 */
export function analyzeHardCodedText(root, files) {
  const findings = [];
  for (const path of files) {
    const file = relative(root, path).split(sep).join('/');
    if (OUT_OF_SCOPE.some((scope) => scope.path.test(file))) continue;
    const kind = path.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
    const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true, kind);
    for (const { text, line, column, place } of hardCodedTexts(source)) {
      findings.push({ reason: 'hard-coded-text', file, line, column, detail: text, place });
    }
  }
  return findings;
}

// ── baseline ─────────────────────────────────────────────────────────────────

/** `{ [file]: { [text]: how many times } }` */
export function readHardCodedBaseline(root) {
  const file = join(root, HARD_CODED_BASELINE);
  if (!existsSync(file)) throw new Error(`${HARD_CODED_BASELINE} is missing; restore it from git`);
  return JSON.parse(readFileSync(file, 'utf8'));
}

/**
 * `unexpected` are the findings past what the baseline holds for that text in
 * that file (the last ones, when a file repeats one). `gone` counts the rows'
 * texts that are no longer there, and `next` is the baseline without them.
 */
export function applyHardCodedBaseline(findings, baseline) {
  const counts = new Map();
  const unexpected = findings.filter(({ file, detail }) => {
    const key = `${file}\n${detail}`;
    const seen = (counts.get(key) ?? 0) + 1;
    counts.set(key, seen);
    const rows = Object.hasOwn(baseline, file) ? baseline[file] : {};
    return seen > (Object.hasOwn(rows, detail) ? rows[detail] : 0);
  });
  /** @type {Record<string, Record<string, number>>} */
  const next = {};
  let gone = 0;
  for (const [file, rows] of Object.entries(baseline)) {
    for (const [text, allowed] of Object.entries(rows)) {
      const held = Math.min(allowed, counts.get(`${file}\n${text}`) ?? 0);
      gone += allowed - held;
      if (held > 0) (next[file] ??= {})[text] = held;
    }
  }
  return { unexpected, gone, next };
}

/** The baseline as committed: sorted, one text per line. */
export function renderHardCodedBaseline(baseline) {
  const sorted = Object.keys(baseline).sort().map((file) => [
    file,
    Object.fromEntries(Object.entries(baseline[file]).sort(([a], [b]) => (a < b ? -1 : 1))),
  ]);
  return `${JSON.stringify(Object.fromEntries(sorted), null, 1)}\n`;
}
