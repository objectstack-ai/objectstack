/** Pins what `no-fixed-sleep-in-test` calls a sleep, and what it leaves alone (its header). */
import { describe, it, expect, afterAll } from 'vitest';
import { Linter, RuleTester } from 'eslint';
import rule from './no-fixed-sleep-in-test.js';

RuleTester.afterAll = afterAll;
RuleTester.it = it;
RuleTester.describe = describe;

const jsx = { languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } } };
const sleep = [{ messageId: 'sleep' }];

new RuleTester(jsx).run('no-fixed-sleep-in-test', rule, {
  valid: [
    // What the message asks for.
    `it('x', async () => { await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Saved')); });`,
    `it('x', async () => { vi.useFakeTimers(); save(); await vi.advanceTimersByTimeAsync(300); });`,
    // The callback does something, or answers late: the code under test.
    `setTimeout(() => setStep('result'), 0);`,
    `const answer = () => new Promise((resolve) => setTimeout(() => resolve({ data: [] }), 20));`,
    // A double's own latency.
    `const save = vi.fn(async () => { await new Promise((r) => setTimeout(r, 20)); return row; });`,
    `api.save.mockImplementationOnce(() => new Promise((r) => setTimeout(r, 20)));`,
    `const ds = { find: async () => { await new Promise((r) => setTimeout(r, 20)); return []; } };`,
    `class Source { async find() { await new Promise((r) => setTimeout(r, 20)); return []; } }`,
    `render(<Form onSubmit={async () => { await new Promise((r) => setTimeout(r, 20)); }} />);`,
    // Nobody waits on the timer: a race's bound, a promise beside a fake clock.
    `await Promise.race([work, new Promise((r) => setTimeout(r, 1000))]);`,
    `const late = new Promise((r) => setTimeout(r, 50)); await vi.advanceTimersByTimeAsync(50); await late;`,
    // A helper that waits on a condition.
    `const settle = () => waitFor(() => expect(calls).toBe(2)); it('x', async () => { await settle(); });`,
    // The time itself is the point, and the line says why.
    `it('x', async () => {
       // eslint-disable-next-line rule-to-test/no-fixed-sleep-in-test -- the refused save must never arrive
       await new Promise((r) => setTimeout(r, 50));
     });`,
  ],
  invalid: [
    { code: `await new Promise((r) => setTimeout(r, 50));`, errors: sleep },
    { code: `await new Promise((resolve) => { setTimeout(() => resolve(), 50); });`, errors: sleep },
    { code: `await new Promise((r) => window.setTimeout(r, 50));`, errors: sleep },
    { code: `if (ms) await (ms > 0 && new Promise((r) => setTimeout(r, ms)));`, errors: sleep },
    { code: `await act(() => new Promise((r) => setTimeout(r, 50)));`, errors: sleep },
    { code: `await act(async () => { await new Promise((r) => setTimeout(r, 50)); });`, errors: sleep },
    // A member of a test's harness, not a double: `act` is the test's own wait.
    { code: `const app = { goTo: async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); } };`, errors: sleep },
    // One macrotask is the same bet.
    { code: `await new Promise((r) => setTimeout(r, 0));`, errors: sleep },
    // A local helper: its own line, and each call.
    {
      code: `const settle = () => act(async () => { for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 0)); });
             it('x', async () => { await settle(); expect(a).toBe(1); });
             it('y', async () => { await settle(); expect(b).toBe(1); });`,
      errors: [1, 2, 3].map((line) => ({ messageId: 'sleep', line })),
    },
    {
      code: `const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
             async function flush() { await sleep(5); }
             await flush();`,
      errors: [1, 2, 3].map((line) => ({ messageId: 'sleep', line })),
    },
    // A helper that does more is one sleep; its calls are not only a wait.
    {
      code: `async function open() { click(); await new Promise((r) => setTimeout(r, 5)); } await open();`,
      errors: sleep,
    },
    // Turned off without a reason, each way there is to turn it off.
    {
      code: `boot();
// eslint-disable-next-line rule-to-test/no-fixed-sleep-in-test
await new Promise((r) => setTimeout(r, 50));`,
      errors: [{ messageId: 'noReason', line: 2 }],
    },
    {
      code: `boot();
await new Promise((r) => setTimeout(r, 50)); // eslint-disable-line rule-to-test/no-fixed-sleep-in-test`,
      errors: [{ messageId: 'noReason' }],
    },
    {
      code: `boot();
/* eslint-disable rule-to-test/no-fixed-sleep-in-test */
await new Promise((r) => setTimeout(r, 50));
await new Promise((r) => setTimeout(r, 60));`,
      errors: [{ messageId: 'noReason' }],
    },
  ],
});

describe('the message', () => {
  it('names the three ways out, with the rule id to write', () => {
    const [{ message }] = new Linter().verify(`await new Promise((r) => setTimeout(r, 50));`, {
      plugins: { 'object-ui': { rules: { sleep: rule } } },
      rules: { 'object-ui/sleep': 'error' },
    });
    for (const part of ['waitFor(() => expect(', 'vi.useFakeTimers()', 'eslint-disable-next-line object-ui/sleep -- ']) {
      expect(message).toContain(part);
    }
  });
});
