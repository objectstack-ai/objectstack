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
  attachmentVersions: {
    nowVersion: "{{name}}, agora na versão {{version}}",
    changeFile: "Escolher outro arquivo",
    note: "O que mudou",
    noteOptional: "(opcional)",
    uploadHint: "Esta será a versão {{next}}. A versão {{version}} é mantida e pode ser restaurada a qualquer momento.",
    current: "Atual",
    noNote: "Sem observação",
    version: "Versão",
    uploader: "Enviado por",
    time: "Data",
    size: "Tamanho",
    download: "Baixar a versão {{version}}",
    restore: "Restaurar",
    restoreLabel: "Restaurar a versão {{version}}",
    restoreTitle: "Restaurar a versão {{version}}?",
    restoreConfirm: "O conteúdo da versão {{version}} se torna a nova versão {{next}}, a que aparece ao abrir o anexo. A versão {{current}} continua no histórico.",
    restoredNote: "Restaurada da versão {{version}}",
    limit: "São mantidas até 100 versões. Depois disso, as mais antigas são removidas primeiro.",
    loadFailed: "Não foi possível carregar o histórico de versões.",
    moved: "Alguém atualizou este anexo antes, então nada foi restaurado. A lista agora mostra as versões mais recentes.",
    changedBy: "Enquanto você enviava o arquivo, {{name}} adicionou a versão {{version}} ({{time}}). Seu arquivo foi enviado, mas ainda não está em uso.",
    changedAt: "Enquanto você enviava o arquivo, a versão {{version}} foi adicionada ({{time}}). Seu arquivo foi enviado, mas ainda não está em uso.",
    view: "Ver a versão {{version}}",
    uploadAs: "Enviar como versão {{version}}",
    notLatest: "Você está vendo a versão {{version}}, que não é a mais recente.",
    viewLatest: "Ver a mais recente",
    keepBoth: "Manter ambos",
    keepBothHint: "Salvo como um anexo separado",
    asVersion: "Enviar como nova versão",
    asVersionHint: "Será a versão {{version}}; a anterior é mantida",
    sameName: "{{count}} arquivos têm o mesmo nome de um anexo",
    sameName_one: "{{count}} arquivo tem o mesmo nome de um anexo",
    sameName_many: "{{count}} de arquivos têm o mesmo nome de um anexo",
    sameName_other: "{{count}} arquivos têm o mesmo nome de um anexo",
  },
  recordReadBasis: {
    approvalStep: "Este registro está aberto para você somente enquanto sua aprovação está pendente. Você pode lê-lo e decidir.",
  },
  navUnknownName: {
    reason: "Este item de menu não pode ser aberto: a configuração dele usa “{{name}}”, que não existe. Peça a um administrador para corrigir.",
  },
  delegationSaveQuestion: {
    title: "Salvar sem data de término?",
    now: "A partir de agora, cada nova aprovação atribuída pessoalmente a {{delegator}} vai para {{delegate}}, até você encerrar esta delegação.",
    from: "A partir de {{start}}, cada nova aprovação atribuída pessoalmente a {{delegator}} vai para {{delegate}}, até você encerrar esta delegação.",
    nowUnnamed: "A partir de agora, cada nova aprovação atribuída pessoalmente a você vai para o delegado escolhido, até você encerrar esta delegação.",
    fromUnnamed: "A partir de {{start}}, cada nova aprovação atribuída pessoalmente a você vai para o delegado escolhido, até você encerrar esta delegação.",
    several: "Estas delegações não terão data de término. As novas aprovações atribuídas pessoalmente a você vão para os delegados escolhidos, até você encerrar as delegações.",
    save: "Salvar sem data de término",
    setEnd: "Definir data de término",
  },
};

export default pt;
