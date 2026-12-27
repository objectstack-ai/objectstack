/**
 * ObjectUI ESLint rule: no-read-once-after-find
 *
 * Bans `expect(await screen.findByTestId('x')).toHaveTextContent('y')`. `findBy…`
 * waits for the element, then the content is read ONCE. An element that renders
 * before its content (a loading shell, a count still at 0) is found at once and
 * read too early, so the test goes red on a slow machine. Retry the whole
 * expectation instead: `await waitFor(() => expect(screen.getByTestId('x'))…)`
 * (objectstack#43501).
 *
 * ## What it reports
 *
 * An `expect` whose subject starts from an awaited Testing Library `findBy…` /
 * `findAllBy…`, on `screen`, `within(…)`, a render result or destructured:
 *
 *  - the element, with any matcher that reads its content or state
 *    (`toHaveTextContent`, `toHaveAttribute`, `toHaveLength`, `toBeDisabled`, …);
 *  - something read off it, `(await screen.findBy…(…)).textContent`;
 *  - `expect(screen.findBy…(…)).resolves.toHave…(…)`, the same in one more form.
 *
 * ## What it leaves alone
 *
 *  - A presence check (`PRESENCE`, and `.length` greater than 0): `findBy…` has
 *    already waited for exactly that.
 *  - `toBe` / `toEqual` on the element itself: that asks WHICH element it is.
 *  - An `expect` inside `waitFor(async () => …)`, which is retried.
 *
 * ## What it cannot see
 *
 * The same read in two lines (`const el = await screen.findBy…(…);
 * expect(el).toHave…`), a content read of an element looked up INSIDE a found one
 * (`within(await screen.findBy…(…)).getBy…`), and a project's own async finder.
 *
 * Existing places are in `no-read-once-after-find.baseline.js`;
 * `line-baseline.js` says how that list shrinks.
 */
import baseline from './no-read-once-after-find.baseline.js';
import { baselineMessages, baselineSchema, reportPlaces } from './line-baseline.js';

const FIND = /^find(?:All)?By(?:Role|Text|TestId|LabelText|PlaceholderText|DisplayValue|AltText|Title)$/;

const PRESENCE = new Set([
  'toBeInTheDocument',
  'toBeTruthy',
  'toBeDefined',
  'toBeInstanceOf',
  // With `.not`: the element is there.
  'toBeNull',
  'toBeUndefined',
  'toBeFalsy',
]);

const IDENTITY = new Set(['toBe', 'toEqual', 'toStrictEqual']);

const isFind = (node) =>
  node?.type === 'CallExpression' &&
  FIND.test(node.callee.type === 'MemberExpression' ? node.callee.property.name : node.callee.name);

/**
 * What `expect`'s argument reads: the found `call`, whether it was awaited, and
 * the chain of names read off the element (empty for the element itself, which
 * `[0]` of a list is too).
 */
function readFind(node) {
  const reads = [];
  for (let at = node; at; ) {
    if (isFind(at)) return { call: at, awaited: false, reads };
    if (at.type === 'AwaitExpression') return isFind(at.argument) ? { call: at.argument, awaited: true, reads } : null;
    if (at.type === 'MemberExpression') {
      if (!at.computed) reads.push(at.property.name);
      at = at.object;
    } else if (at.type === 'CallExpression') at = at.callee.type === 'MemberExpression' ? at.callee : null;
    else if (['TSAsExpression', 'TSNonNullExpression', 'ChainExpression'].includes(at.type)) at = at.expression;
    else return null;
  }
  return null;
}

const isRetry = (node) =>
  node.type === 'CallExpression' &&
  ['waitFor', 'poll'].includes(node.callee.type === 'MemberExpression' ? node.callee.property.name : node.callee.name);

/** @type {import('eslint').Rule.RuleModule} */
export default {
  meta: {
    type: 'problem',
    docs: {
      description: 'disallow reading the content of a `findBy…` element once; retry the whole expectation',
      recommended: true,
    },
    schema: baselineSchema,
    messages: {
      ...baselineMessages,
      readOnce:
        '`{{find}}` waits for the element, then its content is read once, before it may be there. Retry the whole ' +
        'expectation: `await waitFor(() => expect({{get}}).{{matcher}}(…))`. Only when the element cannot appear ' +
        'before this content, put `// eslint-disable-next-line {{rule}} -- <why>` above the line.{{note}}',
    },
  },

  create(context) {
    const { sourceCode } = context;
    /** @type {Map<import('estree').Node, { call: any, matcher: string }>} */
    const places = new Map();

    return {
      "CallExpression[callee.type='Identifier'][callee.name='expect']"(node) {
        const found = readFind(node.arguments[0]);
        if (!found) return;

        const chain = [];
        let end = node;
        while (end.parent.type === 'MemberExpression' && end.parent.object === end) {
          end = end.parent;
          chain.push(end.property.name);
        }
        const matcher = chain.at(-1);
        const call = end.parent;
        if (!matcher || call.type !== 'CallExpression' || call.callee !== end) return;
        if (!found.awaited && !chain.includes('resolves')) return;

        const { reads } = found;
        if (PRESENCE.has(matcher)) return;
        if (IDENTITY.has(matcher) && reads.length === 0 && !/All/.test(sourceCode.getText(found.call.callee))) return;
        const [bound] = call.arguments;
        if (matcher === 'toHaveLength' && chain.includes('not') && bound?.value === 0) return;
        if (matcher === 'toBeGreaterThan' && reads.length === 1 && reads[0] === 'length' && bound?.value === 0) return;
        if (sourceCode.getAncestors(node).some(isRetry)) return;

        places.set(call, { call: found.call, matcher: chain.join('.') });
      },
      'Program:exit'() {
        reportPlaces(context, places.keys(), {
          name: 'no-read-once-after-find',
          baseline,
          messageId: 'readOnce',
          data(node) {
            const { call, matcher } = places.get(node);
            const find = sourceCode.getText(call.callee).replace(/\s+/g, '');
            return {
              find,
              get: `${find.replace(/find(All)?By/, 'get$1By')}(…)`,
              matcher: matcher.replace(/^resolves\./, ''),
            };
          },
        });
      },
    };
  },
};
