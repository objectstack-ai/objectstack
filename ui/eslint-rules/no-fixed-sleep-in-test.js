/**
 * ObjectUI ESLint rule: no-fixed-sleep-in-test
 *
 * Bans a bare `setTimeout` a test waits on: `await new Promise((r) =>
 * setTimeout(r, 50))`. The number is a bet on machine load, so the test goes red
 * on a busy runner with nothing wrong, and slow on every other one. Wait for the
 * condition, or step a fake clock (objectstack#43501).
 *
 * ## What is a sleep
 *
 * `new Promise` whose executor hands its own `resolve` to `setTimeout` and gives
 * it no value, where the test waits on the promise: it is awaited, or returned
 * (the `act(() => new Promise(…))` form).
 *
 * A LOCAL HELPER that does nothing else (`const settle = () => act(…)`) counts
 * too: its own line, and each call the test waits on. Otherwise one helper in a
 * file would let every later `await settle()` through.
 *
 * `setTimeout(r, 0)` is no exception. It waits one macrotask and hopes the state
 * is ready by then, which is the same bet. Where one macrotask, or silence for a
 * while ("nothing happens"), really is the thing to prove, no condition can
 * express it: the line then carries `eslint-disable-next-line … -- <reason>`.
 *
 * ## What it leaves alone
 *
 *  - `setTimeout` with a callback that does something, or that resolves with a
 *    value: that is the code under test, or a late answer.
 *  - A sleep that is a test double's own latency: inside a function given to
 *    `vi.fn` / `mockImplementation`, one that is a member of an object or class
 *    (`{ find: async () => … }`), or one passed as a JSX prop. Inside `act(…)`
 *    it is the test's own wait wherever it stands.
 *  - A timer nobody awaits: the bound in a `Promise.race`, or a promise kept in a
 *    variable while a fake clock is stepped.
 *
 * ## What it cannot see
 *
 * A call to a helper IMPORTED from another file (the helper's own line is
 * reported there), a helper that also does something else, and a double written
 * as a plain local function, which it reports.
 *
 * Existing places are in `no-fixed-sleep-in-test.baseline.js`; `line-baseline.js`
 * says how that list shrinks.
 */
import baseline from './no-fixed-sleep-in-test.baseline.js';
import { baselineMessages, baselineSchema, reportPlaces } from './line-baseline.js';

const isFunction = (node) =>
  node?.type === 'ArrowFunctionExpression' ||
  node?.type === 'FunctionExpression' ||
  node?.type === 'FunctionDeclaration';

const calls = (node, name) =>
  node?.type === 'CallExpression' && node.callee.type === 'Identifier' && node.callee.name === name;

/** `setTimeout` itself, or `window.setTimeout` / `globalThis.setTimeout`. */
const isSetTimeout = (node) =>
  calls(node, 'setTimeout') ||
  (node?.type === 'CallExpression' &&
    node.callee.type === 'MemberExpression' &&
    node.callee.property.name === 'setTimeout' &&
    ['window', 'globalThis'].includes(node.callee.object.name));

/** The one expression a function evaluates, or undefined when it does more. */
function onlyExpression(fn) {
  if (fn.body.type !== 'BlockStatement') return fn.body;
  const [statement, second] = fn.body.body;
  if (!statement || second) return undefined;
  if (statement.type === 'ExpressionStatement') return statement.expression;
  return statement.type === 'ReturnStatement' ? statement.argument : undefined;
}

/** `new Promise((r) => setTimeout(r, n))`, or the same with `() => r()`. */
function isSleep(node) {
  const [executor] = node.arguments;
  if (node.callee.name !== 'Promise' || !isFunction(executor)) return false;
  const resolve = executor.params[0]?.name;
  const timer = onlyExpression(executor);
  if (!resolve || !isSetTimeout(timer)) return false;
  const [callback] = timer.arguments;
  if (callback?.type === 'Identifier') return callback.name === resolve;
  if (!isFunction(callback)) return false;
  const call = onlyExpression(callback);
  return calls(call, resolve) && call.arguments.length === 0;
}

const TRANSPARENT = new Set([
  'TSAsExpression',
  'TSNonNullExpression',
  'ConditionalExpression',
  'LogicalExpression',
]);

/** Whether the test waits on the value of `node`: awaited, or returned. */
function isWaitedOn(node) {
  let { parent } = node;
  while (TRANSPARENT.has(parent.type)) parent = parent.parent;
  return (
    parent.type === 'AwaitExpression' ||
    parent.type === 'ReturnStatement' ||
    parent.type === 'ArrowFunctionExpression'
  );
}

const MOCK_CALLEE = /^(?:fn|mockImplementation(?:Once)?|doMock|mock)$/;

/** Whether `node` runs inside a test double: its delay is the double's own latency. */
function isInDouble(node) {
  for (let fn = node.parent; fn; fn = fn.parent) {
    if (!isFunction(fn)) continue;
    const { parent } = fn;
    // Only the test itself runs `act`.
    if (calls(parent, 'act')) return false;
    if (['Property', 'MethodDefinition', 'PropertyDefinition', 'JSXExpressionContainer'].includes(parent.type)) {
      return true;
    }
    if (
      parent.type === 'CallExpression' &&
      parent.callee.type === 'MemberExpression' &&
      MOCK_CALLEE.test(parent.callee.property.name)
    ) {
      return true;
    }
  }
  return false;
}

/** What may stand between a helper and its sleep, besides `act(…)`, a loop and a lone-statement block. */
const HELPER_PATH = new Set(['AwaitExpression', 'ReturnStatement', 'ExpressionStatement', ...TRANSPARENT]);

/** The named local function that does nothing but the sleep at `node`, if there is one. */
function helperAround(node) {
  let child = node;
  for (let up = node.parent; up; child = up, up = up.parent) {
    if (isFunction(up)) {
      const { parent } = up;
      if (up.type === 'FunctionDeclaration') return up;
      if (parent.type === 'VariableDeclarator') return parent;
      if (!calls(parent, 'act')) return undefined;
    } else if (up.type === 'BlockStatement') {
      if (up.body.length > 1) return undefined;
    } else if (up.type === 'ForStatement' ? up.body !== child : !HELPER_PATH.has(up.type) && !calls(up, 'act')) {
      return undefined;
    }
  }
  return undefined;
}

/** @type {import('eslint').Rule.RuleModule} */
export default {
  meta: {
    type: 'problem',
    docs: {
      description: 'disallow waiting a fixed time in a test; wait for the condition instead',
      recommended: true,
    },
    schema: baselineSchema,
    messages: {
      ...baselineMessages,
      sleep:
        '{{what}} waits a fixed time and hopes the state is ready, so it goes red on a slow machine. Wait for what ' +
        'the next line needs: `await screen.findBy…(…)` or `await waitFor(() => expect(…).…)` (`vi.waitFor` without a ' +
        'DOM). For a debounce or timeout under test: `vi.useFakeTimers()`, then ' +
        '`await vi.advanceTimersByTimeAsync(ms)`. Only when the time itself is the point (proving that nothing ' +
        'happens, yielding one macrotask), put `// eslint-disable-next-line {{rule}} -- <why>` above the line.{{note}}',
    },
  },

  create(context) {
    const { sourceCode } = context;
    const places = new Set();

    /** Record a sleep, and every call of the helper that is only that sleep. */
    function add(node) {
      if (places.has(node) || !isWaitedOn(node) || isInDouble(node)) return;
      places.add(node);
      const helper = helperAround(node);
      if (!helper) return;
      for (const variable of sourceCode.getDeclaredVariables(helper)) {
        for (const { identifier } of variable.name === helper.id?.name ? variable.references : []) {
          if (identifier.parent.type === 'CallExpression' && identifier.parent.callee === identifier) {
            add(identifier.parent);
          }
        }
      }
    }

    return {
      NewExpression(node) {
        if (isSleep(node)) add(node);
      },
      'Program:exit'() {
        reportPlaces(context, places, {
          name: 'no-fixed-sleep-in-test',
          baseline,
          messageId: 'sleep',
          data: (node) => ({ what: node.type === 'NewExpression' ? 'This timer' : `\`${node.callee.name}()\`` }),
        });
      },
    };
  },
};
