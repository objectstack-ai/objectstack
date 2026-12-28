/**
 * Português (Brasil) (pt-BR) — the lazy `block-words` namespace's catalogue.
 *
 * A PARTIAL pack: the same shape as `../../locales/pt-BR.ts`, holding only
 * the `chatWords`, `appPages` and `embeddableForm` groups, which `./index.ts`
 * deep-merges into an i18next instance when one of their blocks is on the
 * page. `./index.ts` says what the namespace is, why it is lazy, and which
 * gates read this file.
 *
 * ⛔ Keep the declaration `const pt = { … }` and `export default pt`:
 * the i18n gates under `ui/scripts/` read this file by AST under that name.
 */
const pt = {
  chatWords: {
    responding: 'O assistente está respondendo',
    receiving: 'Recebendo do servidor',
    elapsed: '{{state}} · {{elapsed}} decorrido',
    quiet: '{{state}} ({{seconds}} s sem resposta) · {{elapsed}} decorrido',
    sourcesUsed: '{{count}} fontes usadas',
    sourcesUsed_one: '{{count}} fonte usada',
    sourcesUsed_many: '{{count}} de fontes usadas',
    sourcesUsed_other: '{{count}} fontes usadas',
    parameters: 'Parâmetros',
    notSentInPreview: 'As mensagens são enviadas apenas na página real, não nesta pré-visualização.',
    notSentInDesignMode: 'As mensagens não são enviadas no modo de design.',
    decision: {
      submitting: 'Enviando a decisão…',
      approving: 'Enviando a aprovação…',
      rejecting: 'Enviando a rejeição…',
      executed: 'Aprovada: a ação foi executada.',
      rejected: 'Rejeitada.',
      rejectedReason: 'Rejeitada: {{reason}}',
      executionFailed: 'A ação foi aprovada, mas a execução falhou.',
      approvalFailed: 'Falha ao aprovar: HTTP {{status}}',
      rejectionFailed: 'Falha ao rejeitar: HTTP {{status}}',
      unexpectedStatus: 'O servidor respondeu com um status inesperado: {{status}}. Verifique o item antes de decidir novamente.',
      noPendingAction: 'Esta chamada não tem nenhuma ação aguardando decisão.',
      failed: 'Falha ao enviar a decisão.',
    },
  },
  appPages: {
    titlePlaceholder: 'Meu aplicativo',
    logoAlt: 'Logotipo do aplicativo',
    created: 'Aplicativo "{{title}}" criado com sucesso',
    createFailed: 'Falha ao criar o aplicativo',
    nameTaken: 'Já existe um aplicativo com o identificador "{{name}}". Abra-o ou escolha outro identificador.',
    updated: 'Aplicativo "{{title}}" atualizado com sucesso',
    updateFailed: 'Falha ao atualizar o aplicativo',
    draftSaved: 'Rascunho salvo',
    notFound: 'Aplicativo "{{name}}" não encontrado.',
    unreadable: 'Não foi possível ler o aplicativo "{{name}}" para edição.',
    unreadableReason: 'Não foi possível ler o aplicativo "{{name}}" para edição: {{reason}}',
  },
  embeddableForm: {
    requiredHint: '* Campo obrigatório',
    secureNotice: 'Suas informações são transmitidas com segurança e usadas somente para responder à sua solicitação.',
    submitAnother: 'Enviar outra resposta',
    consentLabel: 'Concordo com a política de privacidade.',
    privacyPolicy: 'Política de privacidade',
    consentRequired: 'Aceite a política de privacidade para continuar.',
    rateLimited: 'Reserve um momento para revisar suas respostas antes de enviar.',
    submitFailed: 'Falha ao enviar o formulário. Tente novamente.',
  },
};

export default pt;
