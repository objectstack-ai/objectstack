/**
 * The shrink-only baseline of the test-wait rules (`no-fixed-sleep-in-test`,
 * `no-read-once-after-find`; objectstack#43501).
 *
 * A baseline is `file (relative to ui/) -> [line key, …]`, one key per place, so
 * a text that stands there twice is listed twice. The key is a hash of the TEXT
 * of the line, whitespace aside: a place keeps its entry when lines move above
 * it, and a new or edited line has no entry and is refused in a baselined file
 * too.
 *
 * What holds "only shrinks":
 *  - The rule reports an entry its file no longer uses, and prints the entry to
 *    write instead.
 *  - `line-baseline.test.js` compares each baseline with the merge base and
 *    refuses a key that was added, and an entry whose file is gone. The
 *    entry of a renamed file may move to the new name, unchanged.
 *
 * What it cannot see: a line with the SAME text as a baselined one, added in the
 * same change that removes that one from the same file. The number of them is
 * unchanged, so the swap passes.
 *
 * A place with a real reason is not a baseline entry. It carries
 * `eslint-disable-next-line <rule> -- <reason>`, and the reason is required.
 *
 * The baselines are `.js`, not `.json`: turbo's `lint` task hashes
 * `ui/eslint-rules/*.js`, so an edit to one is never judged from a stale cache.
 */
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const UI_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const lineKey = (text) =>
  createHash('sha256').update(text.replace(/\s+/g, ' ').trim()).digest('hex').slice(0, 10);

const countOf = (entry, key) => entry.filter((k) => k === key).length;

/** The key of the whole lines `node` stands on. */
export const placeKey = (sourceCode, node) =>
  lineKey(sourceCode.lines.slice(node.loc.start.line - 1, node.loc.end.line).join('\n'));

export const baselineMessages = {
  noReason:
    'Say why after the rule name: `{{rule}} -- <reason>`. Turning {{rule}} off without a reason is refused.',
  stale:
    'The baseline of {{rule}} allows more than this file still holds, so a fixed line could come back unseen. ' +
    'In `ui/eslint-rules/{{name}}.baseline.js`, {{fix}}',
};

export const baselineSchema = [
  {
    type: 'object',
    properties: { baseline: { type: 'object' } },
    additionalProperties: false,
  },
];

/** The directive that disables `ruleId` at `node`, or undefined. */
function directiveOver(directives, ruleId, node) {
  const { line, column } = node.loc.start;
  const names = (d) => !d.value.trim() || d.value.split(',').some((v) => v.trim() === ruleId);
  let block;
  for (const d of directives) {
    if (!names(d)) continue;
    const at = d.node.loc;
    if (d.type === 'disable-line' && at.start.line === line) return d;
    if (d.type === 'disable-next-line' && at.end.line + 1 === line) return d;
    if (at.start.line > line || (at.start.line === line && at.start.column > column)) continue;
    if (d.type === 'disable') block = d;
    if (d.type === 'enable') block = undefined;
  }
  return block;
}

/** Where a report about `directive` is not suppressed by that directive. */
const besideDirective = ({ type, node }) =>
  type === 'disable-next-line'
    ? node.loc
    : { line: Math.max(1, node.loc.start.line - 1), column: 0 };

/**
 * Report `nodes`, the places a rule found in this file, against its baseline.
 * `messageId` is the rule's own message; it ends in `{{note}}`, and `data(node)`
 * fills the rest of it.
 */
export function reportPlaces(context, nodes, { name, baseline, messageId, data = () => ({}) }) {
  const { sourceCode, id: rule } = context;
  const file = path.relative(UI_ROOT, context.filename).split(path.sep).join('/');
  const entry = (context.options[0]?.baseline ?? baseline)[file] ?? [];
  const { directives } = sourceCode.getDisableDirectives();
  const refuse = (node, note = '') => context.report({ node, messageId, data: { ...data(node), rule, note } });

  const found = new Map();
  const unreasoned = new Set();
  for (const node of [...nodes].sort((a, b) => a.range[0] - b.range[0])) {
    const directive = directiveOver(directives, rule, node);
    if (!directive) {
      const key = placeKey(sourceCode, node);
      found.set(key, [...(found.get(key) ?? []), node]);
      continue;
    }
    // Reported all the same: ESLint suppresses it and counts the directive as used.
    refuse(node);
    if (!directive.justification && !unreasoned.has(directive)) {
      unreasoned.add(directive);
      context.report({ loc: besideDirective(directive), messageId: 'noReason', data: { rule } });
    }
  }

  for (const [key, places] of found) {
    const allowed = countOf(entry, key);
    for (const node of places.slice(allowed)) {
      refuse(node, allowed ? ` (The baseline allows ${allowed} of this exact line in this file; this is one more.)` : '');
    }
  }

  const left = [...entry];
  for (const key of new Set(entry)) {
    for (let n = countOf(entry, key); n > (found.get(key)?.length ?? 0); n--) left.splice(left.indexOf(key), 1);
  }
  if (left.length < entry.length) {
    const line = `${JSON.stringify(file)}: ${JSON.stringify(left)},`;
    const fix = left.length
      ? `replace the line of this file with: ${line}`
      : `delete the line of ${JSON.stringify(file)}.`;
    context.report({ loc: { line: 1, column: 0 }, messageId: 'stale', data: { rule, name, fix } });
  }
}

/**
 * What `now` holds beyond `before`, as `[file, key]` rows: empty when it only
 * shrank. A file that `isGone` hands its keys on, so a renamed test file moves
 * its entry to the new name.
 */
export function baselineGrowth(before, now, isGone) {
  const freed = Object.keys(before).filter((file) => !now[file] && isGone(file)).flatMap((file) => before[file]);
  const grown = [];
  for (const [file, entry] of Object.entries(now)) {
    const allowed = before[file] ? [...before[file]] : freed;
    for (const key of entry) {
      const at = allowed.indexOf(key);
      if (at < 0) grown.push([file, key]);
      else allowed.splice(at, 1);
    }
  }
  return grown;
}
