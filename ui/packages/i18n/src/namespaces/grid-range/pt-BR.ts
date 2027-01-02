/**
 * Português (pt-BR) — the lazy `grid-range` namespace's catalogue.
 *
 * A PARTIAL pack: the same shape as `../../locales/pt-BR.ts`, holding only
 * the `grid.range` group, which `./index.ts` deep-merges into an i18next
 * instance when a list whose cells can be selected mounts.
 * `./index.ts` says what the namespace is, why it is lazy, and which gates
 * read this file.
 *
 * ⛔ Keep the declaration `const pt = { … }` and `export default pt`:
 * the i18n gates under `ui/scripts/` read this file by AST under that name.
 */
const pt = {
  grid: {
    range: {
      stateTitle: 'Alterar {{fields}} em {{count}} registros?',
      stateTitle_one: 'Alterar {{fields}} em {{count}} registro?',
      stateTitle_many: 'Alterar {{fields}} em {{count}} registros?',
      stateTitle_other: 'Alterar {{fields}} em {{count}} registros?',
      stateTo: '{{fields}} muda para {{to}}. Salvar pode acionar automações relacionadas. Se você cancelar, nada muda.',
      stateEach: '{{fields}} muda para os valores colados. Salvar pode acionar automações relacionadas. Se você cancelar, nada muda.',
      changed: '{{count}} registros alterados',
      changed_one: '{{count}} registro alterado',
      changed_many: '{{count}} registros alterados',
      changed_other: '{{count}} registros alterados',
      changedSome: 'Registros alterados: {{count}}. Células sem alteração: {{left}}.',
      nothing: 'Nada foi alterado',
      reasonCells: '{{reason}} (células: {{count}})',
      reasonRecords: '{{reason}} (registros: {{count}})',
      moreReasons: 'Os outros motivos estão nas células marcadas.',
      readOnlyColumns: 'Somente leitura, sem alteração: {{fields}}',
      outside: 'As células copiadas que não cabem na lista foram ignoradas (linhas: {{rows}}, colunas: {{columns}})',
      view: 'Ver',
      changedMeanwhile: 'Outra pessoa acabou de alterar este registro, então ele não foi sobrescrito.',
      notKnown: 'Não houve resposta para este registro. Atualize a lista para ver se ele foi salvo.',
      keptByServer: 'O sistema manteve o valor anterior.',
      needsFields: 'Preencha {{fields}} primeiro.',
      referenceText: 'Aqui só é possível colar células copiadas de uma lista. Um nome pode corresponder a vários registros.',
      takesNumber: 'Esta coluna aceita um número, por exemplo 2300.50.',
      takesPercent: 'Esta coluna aceita uma porcentagem, por exemplo 25%.',
      takesDate: 'Esta coluna aceita uma data com o ano primeiro, por exemplo 2027-01-07.',
      takesDateTime: 'Esta coluna aceita data e hora com o ano primeiro, por exemplo 2027-01-07 09:30.',
      takesTime: 'Esta coluna aceita um horário, por exemplo 09:30.',
      takesChoice: 'Esta coluna não tem uma opção com esse nome.',
      takesYesNo: 'Esta coluna aceita sim ou não.',
      undoneSome: 'Registros desfeitos: {{count}}. Não desfeitos: {{left}}.',
      selectedMissing: '{{count}} dos {{total}} registros selecionados não existem mais ou você não tem acesso a eles.',
      selectedMissing_one: '{{count}} dos {{total}} registros selecionados não existe mais ou você não tem acesso a ele.',
      selectedMissing_many: '{{count}} dos {{total}} registros selecionados não existem mais ou você não tem acesso a eles.',
      selectedMissing_other: '{{count}} dos {{total}} registros selecionados não existem mais ou você não tem acesso a eles.',
      resultWaiting: ' · Em espera {{count}}',
      waitingRecords: 'O fluxo ainda não terminou para estes registros. Ele está em espera e continuará quando a espera terminar:',
    },
  },
};

export default pt;
