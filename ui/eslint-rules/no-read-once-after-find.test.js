/** Pins what `no-read-once-after-find` calls a read, and what it leaves alone (its header). */
import { describe, it, afterAll } from 'vitest';
import { RuleTester } from 'eslint';
import rule from './no-read-once-after-find.js';

RuleTester.afterAll = afterAll;
RuleTester.it = it;
RuleTester.describe = describe;

const readOnce = [{ messageId: 'readOnce' }];

new RuleTester().run('no-read-once-after-find', rule, {
  valid: [
    // What the message asks for.
    `await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Saved'));`,
    // Presence: `findBy…` has already waited for it.
    `expect(await screen.findByText('Saved')).toBeInTheDocument();`,
    `expect(await screen.findByText('Saved')).toBeTruthy();`,
    `expect(await screen.findByText('Saved')).not.toBeNull();`,
    `expect(await screen.findAllByRole('row')).not.toHaveLength(0);`,
    `expect((await screen.findAllByRole('row')).length).toBeGreaterThan(0);`,
    // Which element, not what it holds.
    `expect(await screen.findByRole('img')).toBe(screen.getByTestId('readonly'));`,
    // Retried as a whole.
    `await waitFor(async () => { expect(await screen.findByRole('alert')).toHaveTextContent('Saved'); });`,
    // Not Testing Library.
    `expect(await repo.findById('1')).toHaveProperty('name');`,
    `expect(await ds.find('task')).toHaveLength(2);`,
    // The reason is on the line.
    `// eslint-disable-next-line rule-to-test/no-read-once-after-find -- the row renders with its text, never before it
     expect(await screen.findByRole('row')).toHaveTextContent('Ada');`,
  ],
  invalid: [
    {
      code: `expect(await screen.findByTestId('count')).toHaveTextContent('3');`,
      errors: [
        {
          message:
            '`screen.findByTestId` waits for the element, then its content is read once, before it may be there. ' +
            'Retry the whole expectation: `await waitFor(() => expect(screen.getByTestId(…)).toHaveTextContent(…))`. ' +
            'Only when the element cannot appear before this content, put ' +
            '`// eslint-disable-next-line rule-to-test/no-read-once-after-find -- <why>` above the line.',
        },
      ],
    },
    { code: `expect(await within(dialog).findByRole('button')).not.toBeDisabled();`, errors: readOnce },
    { code: `expect(await findByLabelText('Title')).toHaveValue('');`, errors: readOnce },
    { code: `expect(await view.findAllByRole('row', {}, { timeout: 9 })).toHaveLength(3);`, errors: readOnce },
    { code: `expect((await screen.findByRole('alert')).textContent).toBe('No');`, errors: readOnce },
    { code: `expect((await screen.findByTestId('p')).getAttribute('data-p')).toEqual('a');`, errors: readOnce },
    { code: `expect((await screen.findAllByRole('row'))[1]).toHaveTextContent('Ada');`, errors: readOnce },
    { code: `await expect(screen.findByRole('alert')).resolves.toHaveTextContent('No');`, errors: readOnce },
    {
      code: `boot();
// eslint-disable-next-line rule-to-test/no-read-once-after-find
expect(await screen.findByRole('row')).toHaveTextContent('Ada');`,
      errors: [{ messageId: 'noReason', line: 2 }],
    },
  ],
});
