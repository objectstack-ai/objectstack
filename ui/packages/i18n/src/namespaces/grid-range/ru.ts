/**
 * Русский (ru) — the lazy `grid-range` namespace's catalogue.
 *
 * A PARTIAL pack: the same shape as `../../locales/ru.ts`, holding only
 * the `grid.range` group, which `./index.ts` deep-merges into an i18next
 * instance when a list whose cells can be selected mounts.
 * `./index.ts` says what the namespace is, why it is lazy, and which gates
 * read this file.
 *
 * ⛔ Keep the declaration `const ru = { … }` and `export default ru`:
 * the i18n gates under `ui/scripts/` read this file by AST under that name.
 */
const ru = {
  grid: {
    range: {
      stateTitle: 'Изменить {{fields}}? Записей: {{count}}',
      stateTitle_one: 'Изменить {{fields}}? Записей: {{count}}',
      stateTitle_few: 'Изменить {{fields}}? Записей: {{count}}',
      stateTitle_many: 'Изменить {{fields}}? Записей: {{count}}',
      stateTitle_other: 'Изменить {{fields}}? Записей: {{count}}',
      stateTo: 'Новое значение поля {{fields}}: {{to}}. Сохранение может запустить связанную автоматизацию. При отмене ничего не изменится.',
      stateEach: 'Поле {{fields}} получит вставленные значения. Сохранение может запустить связанную автоматизацию. При отмене ничего не изменится.',
      changed: 'Изменено записей: {{count}}',
      changed_one: 'Изменено записей: {{count}}',
      changed_few: 'Изменено записей: {{count}}',
      changed_many: 'Изменено записей: {{count}}',
      changed_other: 'Изменено записей: {{count}}',
      changedSome: 'Изменено записей: {{count}}. Ячеек без изменений: {{left}}.',
      nothing: 'Ничего не изменено',
      reasonCells: '{{reason}} (ячеек: {{count}})',
      reasonRecords: '{{reason}} (записей: {{count}})',
      moreReasons: 'Остальные причины указаны в отмеченных ячейках.',
      readOnlyColumns: 'Только для чтения, без изменений: {{fields}}',
      outside: 'Скопированные ячейки за пределами списка пропущены (строк: {{rows}}, столбцов: {{columns}})',
      view: 'Показать',
      changedMeanwhile: 'Эту запись только что изменил кто-то другой, поэтому она не перезаписана.',
      notKnown: 'Ответ по этой записи не получен. Обновите список, чтобы проверить, сохранена ли она.',
      keptByServer: 'Система оставила прежнее значение.',
      needsFields: 'Сначала заполните {{fields}}.',
      referenceText: 'Сюда можно вставить только ячейки, скопированные из списка. Одному имени может соответствовать несколько записей.',
      takesNumber: 'В этом столбце нужно число, например 2300.50.',
      takesPercent: 'В этом столбце нужен процент, например 25%.',
      takesDate: 'В этом столбце нужна дата, начиная с года, например 2027-01-07.',
      takesDateTime: 'В этом столбце нужны дата и время, начиная с года, например 2027-01-07 09:30.',
      takesTime: 'В этом столбце нужно время, например 09:30.',
      takesChoice: 'В этом столбце нет варианта с таким названием.',
      takesYesNo: 'В этом столбце нужно «да» или «нет».',
      undoneSome: 'Отменено записей: {{count}}. Не отменено: {{left}}.',
      selectedMissing: '{{count}} из {{total}} выбранных записей больше не существуют, или у вас нет к ним доступа.',
      selectedMissing_one: '{{count}} из {{total}} выбранных записей больше не существует, или у вас нет к ней доступа.',
      selectedMissing_few: '{{count}} из {{total}} выбранных записей больше не существуют, или у вас нет к ним доступа.',
      selectedMissing_many: '{{count}} из {{total}} выбранных записей больше не существуют, или у вас нет к ним доступа.',
      selectedMissing_other: '{{count}} из {{total}} выбранных записей больше не существуют, или у вас нет к ним доступа.',
      resultWaiting: ' · В ожидании {{count}}',
      waitingRecords: 'Поток для этих записей ещё не завершён. Он находится в ожидании и продолжится, когда ожидание закончится:',
    },
  },
};

export default ru;
