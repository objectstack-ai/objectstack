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
 *     what renders whenever the caller passes nothing, and a variable so named
 *     in a component file (`const label = schema.label || 'Add field'`);
 *   - the message and the `description` of a `toast` call, the question of a
 *     `confirm`, `alert` or `prompt`, and the message of a `setError`.
 *
 * Both arms of a condition are read, both sides of a `+`, and the right-hand
 * side of `||`, `??` and `&&`; a comparison is not. An argument of any other
 * call is not, so `t(key, { defaultValue })` is the business of the classes in
 * the other file.
 *
 * A plain literal `aria-label` belongs to `ariaLabelLiteralCensus-12145.test.ts`
 * in `packages/i18n`, which keeps a ledger of its own. This rule reads the
 * shapes that census says it cannot see: a template with a hole, a condition.
 *
 * `readsAsText` decides whether a string is language: a placeholder like
 * `https://…`, `sys_user` or `#RRGGBB` is not.
 *
 * ⛔ What it cannot see: a text in an object literal (`{ label: 'Save' }`). Most
 * of those are registry and designer metadata with a translation path of their
 * own, and the syntax does not tell them apart from a menu written by hand. Nor
 * a text that reaches the screen through a variable or an attribute not named
 * in TEXT_NAMES.
 *
 * ## The baseline
 *
 * `i18n-hard-coded-text-baseline.json` holds the texts that stood when the rule
 * landed, per file. It is keyed by text and not by line, so moving or
 * re-wrapping one inside its file changes nothing. It only SHRINKS: removing a
 * text never fails (the row is reported), `--update` drops the rows that are
 * gone, and nothing adds one. ⚠️ A row added by hand is left to review.
 *
 * A file that was renamed or deleted lends its rows to whichever file holds the
 * same text now, so a rename passes as it is. When a text moves out of a file
 * that stays (a component is split), `--update` carries its row. A text that was
 * reworded is a new one: that edit is the moment to give it a key.
 *
 * A text that must stay as it is (a product name, a format) goes in NAMES with
 * the reason beside it, never in the baseline.
 */

import ts from 'typescript';
import { existsSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

export const HARD_CODED_BASELINE = 'scripts/i18n-hard-coded-text-baseline.json';

/**
 * Attributes, properties and variables whose string value a person reads. Not
 * `text`: what the console gives it is the command a copy button copies.
 */
export const TEXT_NAMES = new Set([
  'alt', 'aria-description', 'aria-label', 'aria-placeholder', 'aria-roledescription', 'aria-valuetext',
  'buttonText', 'cancelLabel', 'cancelText', 'caption', 'confirmLabel', 'confirmText', 'content', 'description',
  'emptyHint', 'emptyMessage', 'emptyText', 'header', 'heading', 'help', 'helperText', 'helpText', 'label', 'loadingText',
  'message', 'okText', 'placeholder', 'recordLabel', 'searchPlaceholder', 'submitLabel', 'submitText', 'subtitle',
  'summary', 'title', 'tooltip',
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

const CALLS = /^(?:window\.)?(?:toast(?:\.\w+)?|confirm|alert|prompt|set\w*Error)$/;

/** Operators whose right-hand side is the value when the left is not. */
const EITHER = new Set([ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.AmpersandAmpersandToken]);

/** Does this string carry language, as opposed to a code, a name or an address? */
export function readsAsText(raw) {
  const text = raw.trim();
  if (text.startsWith('//')) return false; // a sample of code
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
    // JSX text starts right behind the tag; its words may start lines below.
    const start = ts.isJsxText(node) ? node.pos + raw.search(/\S/) : node.getStart(source);
    const { line, character } = source.getLineAndCharacterOfPosition(start);
    found.push({ text, line: line + 1, column: character + 1, place });
  };
  const read = (node, place) => {
    const text = textOf(node);
    if (text !== null) add(node, place, text);
    else if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node)) read(node.expression, place);
    else if (ts.isConditionalExpression(node)) {
      read(node.whenTrue, place);
      read(node.whenFalse, place);
    } else if (ts.isBinaryExpression(node)) {
      const plus = node.operatorToken.kind === ts.SyntaxKind.PlusToken;
      if (plus) read(node.left, place);
      if (plus || EITHER.has(node.operatorToken.kind)) read(node.right, place);
    }
  };
  // Outside a component file a `message` is a diagnostic, and a `content` is what a file holds.
  const isTextVariable = (name) => source.fileName.endsWith('.tsx') && name !== 'content' && TEXT_NAMES.has(name);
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
    } else if (ts.isVariableDeclaration(node) && node.initializer && isTextVariable(nameOf(node.name))) {
      read(node.initializer, `const ${nameOf(node.name)}`);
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
 * that file, each with how many `copies` the file has and how many are
 * `recorded`. `next` is the baseline without the rows that are `gone`.
 *
 * A row is `carried` to another file when its own file `lends` it: by default no
 * file does. The number of rows for a text never grows.
 *
 * @template {{ file: string, detail: string }} F
 * @param {F[]} findings
 * @param {Record<string, Record<string, number>>} baseline
 * @param {(file: string) => boolean} lends
 */
export function applyHardCodedBaseline(findings, baseline, lends = () => false) {
  const copies = new Map();
  for (const { file, detail } of findings) copies.set(`${file}\n${detail}`, (copies.get(`${file}\n${detail}`) ?? 0) + 1);

  /** @type {Record<string, Record<string, number>>} */
  const next = {};
  const lent = new Map();
  let gone = 0;
  for (const [file, rows] of Object.entries(baseline)) {
    for (const [text, allowed] of Object.entries(rows)) {
      const held = Math.min(allowed, copies.get(`${file}\n${text}`) ?? 0);
      if (held > 0) (next[file] ??= {})[text] = held;
      gone += allowed - held;
      if (allowed > held && lends(file)) lent.set(text, (lent.get(text) ?? 0) + allowed - held);
    }
  }

  const seen = new Map();
  let carried = 0;
  const unexpected = [];
  for (const finding of findings) {
    const { file, detail } = finding;
    const key = `${file}\n${detail}`;
    seen.set(key, (seen.get(key) ?? 0) + 1);
    const recorded = Object.hasOwn(next, file) && Object.hasOwn(next[file], detail) ? next[file][detail] : 0;
    if (seen.get(key) <= recorded) continue;
    if ((lent.get(detail) ?? 0) > 0) {
      lent.set(detail, lent.get(detail) - 1);
      (next[file] ??= {})[detail] = recorded + 1;
      carried += 1;
      gone -= 1;
    } else unexpected.push({ ...finding, copies: copies.get(key), recorded });
  }
  return { unexpected, gone, carried, next };
}

/** The baseline as committed: sorted, one text per line. */
export function renderHardCodedBaseline(baseline) {
  const sorted = Object.keys(baseline).sort().map((file) => [
    file,
    Object.fromEntries(Object.entries(baseline[file]).sort(([a], [b]) => (a < b ? -1 : 1))),
  ]);
  return `${JSON.stringify(Object.fromEntries(sorted), null, 1)}\n`;
}
