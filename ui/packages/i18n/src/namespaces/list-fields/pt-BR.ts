/**
 * Português (pt-BR) — the lazy `list-fields` namespace's catalogue.
 *
 * A PARTIAL pack: the same shape as `../../locales/pt-BR.ts`, holding only
 * the `list.newField` group, which `./index.ts` deep-merges into an i18next
 * instance when a list that offers creating a field mounts.
 * `./index.ts` says what the namespace is, why it is lazy, and which gates
 * read this file.
 *
 * ⛔ Keep the declaration `const pt = { … }` and `export default pt`:
 * the i18n gates under `ui/scripts/` read this file by AST under that name.
 */
const pt = {
  list: {
    newField: {
      entry: 'Novo campo',
      forEveryone: 'Para todos',
      mark: 'Não salvo',
      separator: ', ',
      result: 'Novo campo: {{fields}}',
      unsaved: 'Não salvo: novo campo {{fields}}. Todos o verão depois que você salvar.',
      unsavedOwn: 'A coluna vai para a sua própria visualização, {{view}}.',
      saved: 'Salvo. Todos agora têm o campo {{fields}}.',
      savedOffRecordPage: 'Salvo. Todos agora têm o campo {{fields}}. A página do registro tem design próprio: adicione o campo nela separadamente.',
      takenSince: 'O objeto agora tem um campo chamado "{{name}}". Ele não foi substituído.',
      ownViewGone: 'Sua visualização "{{view}}" não existe mais, então a coluna não foi adicionada a ela.',
      name: 'Nome',
      description: 'Descrição (opcional)',
      descriptionPlaceholder: 'O que preencher neste campo',
      type: 'Tipo',
      options: 'Opções',
      optionName: 'Nome da opção',
      optionColor: 'Cor de {{name}}',
      addOption: 'Adicionar opção',
      removeOption: 'Remover {{name}}',
      moveOption: 'Mover {{name}}',
      add: 'Adicionar',
      needsName: 'Informe um nome.',
      needsOption: 'Adicione pelo menos uma opção.',
      optionTwice: 'Duas opções se chamam "{{name}}".',
      exists: 'Esta lista já mostra um campo chamado "{{name}}". Use outro nome.',
      existsHidden: 'Já existe um campo chamado "{{name}}". Esta lista não o mostra.',
      show: 'Mostrar nesta lista',
      systemName: 'Nome no sistema',
      systemNameHint: 'Use apenas letras de a a z, dígitos e _. Não pode ser alterado depois.',
      systemNameTaken: 'Outro campo já usa este nome de sistema.',
      moreTypes: 'Precisa de um vínculo com outros registros ou de outro tipo?',
      openSettings: 'Crie nas configurações do objeto',
      ownView: 'A sua própria visualização está aberta. Todos recebem o campo; a coluna é adicionada à sua visualização.',
      checking: 'Verificando se esta visualização pode ser alterada…',
      objectNotWritable: 'O pacote deste objeto não pode ser alterado, por isso nenhum campo pode ser criado aqui.',
      objectPendingDraft: 'Este objeto tem alterações não publicadas no App Studio. Publique ou descarte-as lá e depois crie o campo aqui.',
      types: {
        text: 'Texto',
        textarea: 'Texto longo',
        number: 'Número',
        currency: 'Moeda',
        percent: 'Porcentagem',
        date: 'Data',
        datetime: 'Data e hora',
        boolean: 'Caixa de seleção',
        select: 'Escolha única',
        multiselect: 'Múltipla escolha',
        user: 'Pessoa',
        email: 'E-mail',
        phone: 'Telefone',
        url: 'Link',
      },
      colors: {
        gray: 'Cinza',
        red: 'Vermelho',
        orange: 'Laranja',
        yellow: 'Amarelo',
        green: 'Verde',
        blue: 'Azul',
        indigo: 'Índigo',
        purple: 'Roxo',
        pink: 'Rosa',
      },
    },
  },
};

export default pt;
