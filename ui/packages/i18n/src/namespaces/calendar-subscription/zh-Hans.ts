/**
 * 简体中文 (zh-Hans) — the lazy `calendarSubscription` namespace's catalogue.
 *
 * A PARTIAL pack: the same shape as `../../locales/zh-Hans.ts`, holding only
 * the `calendarSubscription` group, which `./index.ts` deep-merges into an
 * i18next instance when the calendar subscription dialog opens. `./index.ts` says what the namespace
 * is, why it is lazy, and which gates read this file.
 *
 * ⛔ Keep the declaration `const zh = { … }` and `export default zh`:
 * the i18n gates under `ui/scripts/` read this file by AST under that name.
 */
const zh = {
  calendarSubscription: {
    button: '订阅到日历',
    warning: '链接就是钥匙：拿到它的人都能看到这些日程。别转发。链接只显示这一次。丢了的话，到“账户 → 日历订阅”里重置。',
    exists: '你已经有这个视图的链接了。重置可以得到新链接，旧链接会立即失效。',
    create: '获取我的链接',
    reset: '重置链接',
  },
};

export default zh;
