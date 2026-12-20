/**
 * English (en) — the lazy `calendarSubscription` namespace's catalogue.
 *
 * A PARTIAL pack: the same shape as `../../locales/en.ts`, holding only
 * the `calendarSubscription` group, which `./index.ts` deep-merges into an
 * i18next instance when the calendar subscription dialog opens. `./index.ts` says what the namespace
 * is, why it is lazy, and which gates read this file.
 *
 * ⛔ Keep the declaration `const en = { … }` and `export default en`:
 * the i18n gates under `ui/scripts/` read this file by AST under that name.
 */
const en = {
  calendarSubscription: {
    button: 'Subscribe to calendar',
    warning: 'This link is the key: anyone who has it can read these events. Don’t forward it. The link is shown only now. If you lose it, reset it under Account → Calendar subscriptions.',
    exists: 'You already have a link for this view. Reset it to get a new link; the old link stops working at once.',
    create: 'Get my link',
    reset: 'Reset link',
  },
};

export default en;
