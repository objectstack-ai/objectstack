/**
 * Português (pt-BR) — the lazy `calendarSubscription` namespace's catalogue.
 *
 * A PARTIAL pack: the same shape as `../../locales/pt-BR.ts`, holding only
 * the `calendarSubscription` group, which `./index.ts` deep-merges into an
 * i18next instance when the calendar subscription dialog opens. `./index.ts` says what the namespace
 * is, why it is lazy, and which gates read this file.
 *
 * ⛔ Keep the declaration `const pt = { … }` and `export default pt`:
 * the i18n gates under `ui/scripts/` read this file by AST under that name.
 */
const pt = {
  calendarSubscription: {
    button: 'Assinar no calendário',
    warning: 'Este link é a chave: quem tiver o link pode ler estes eventos. Não o encaminhe. O link só aparece agora. Se perdê-lo, redefina-o em Conta → Assinaturas de calendário.',
    exists: 'Você já tem um link para esta visualização. Redefina-o para obter um novo; o antigo para de funcionar na hora.',
    create: 'Obter meu link',
    reset: 'Redefinir link',
  },
};

export default pt;
