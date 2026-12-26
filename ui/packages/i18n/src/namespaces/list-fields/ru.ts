/**
 * Русский (ru) — the lazy `list-fields` namespace's catalogue.
 *
 * A PARTIAL pack: the same shape as `../../locales/ru.ts`, holding only
 * the `list.newField` group, which `./index.ts` deep-merges into an i18next
 * instance when a list that offers creating a field mounts.
 * `./index.ts` says what the namespace is, why it is lazy, and which gates
 * read this file.
 *
 * ⛔ Keep the declaration `const ru = { … }` and `export default ru`:
 * the i18n gates under `ui/scripts/` read this file by AST under that name.
 */
const ru = {
  list: {
    newField: {
      entry: 'Новое поле',
      forEveryone: 'Для всех',
      mark: 'Не сохранено',
      separator: ', ',
      result: 'Новое поле: {{fields}}',
      unsaved: 'Не сохранено: новое поле {{fields}}. После сохранения его увидят все.',
      unsavedOwn: 'Столбец добавится в ваше представление «{{view}}».',
      saved: 'Сохранено. Поле {{fields}} теперь есть у всех.',
      savedOffRecordPage: 'Сохранено. Поле {{fields}} теперь есть у всех. У страницы записи своё оформление: добавьте поле на неё отдельно.',
      takenSince: 'У объекта уже появилось поле «{{name}}». Оно не перезаписано.',
      ownViewGone: 'Вашего представления «{{view}}» больше нет, поэтому столбец в него не добавлен.',
      name: 'Название',
      description: 'Описание (необязательно)',
      descriptionPlaceholder: 'Что заполнять в этом поле',
      type: 'Тип',
      options: 'Варианты',
      optionName: 'Название варианта',
      optionColor: 'Цвет: {{name}}',
      addOption: 'Добавить вариант',
      removeOption: 'Удалить {{name}}',
      moveOption: 'Переместить {{name}}',
      add: 'Добавить',
      needsName: 'Введите название.',
      needsOption: 'Добавьте хотя бы один вариант.',
      optionTwice: 'Два варианта называются «{{name}}».',
      exists: 'В этом списке уже показано поле «{{name}}». Выберите другое название.',
      existsHidden: 'Поле «{{name}}» уже есть, но в этом списке оно не показано.',
      show: 'Показать в этом списке',
      systemName: 'Системное имя',
      systemNameHint: 'Только латинские буквы a–z, цифры и _. Позже изменить нельзя.',
      systemNameTaken: 'Это системное имя уже занято другим полем.',
      moreTypes: 'Нужна связь с другими записями или другой тип?',
      openSettings: 'Создать в настройках объекта',
      ownView: 'Открыто ваше представление. Поле получат все, а столбец добавится в ваше представление.',
      checking: 'Проверяем, можно ли изменить это представление…',
      objectNotWritable: 'Пакет этого объекта нельзя изменить, поэтому создать поле здесь нельзя.',
      objectPendingDraft: 'У этого объекта есть неопубликованные изменения в App Studio. Опубликуйте или отмените их там, затем создайте поле здесь.',
      types: {
        text: 'Текст',
        textarea: 'Длинный текст',
        number: 'Число',
        currency: 'Валюта',
        percent: 'Процент',
        date: 'Дата',
        datetime: 'Дата и время',
        boolean: 'Флажок',
        select: 'Один вариант',
        multiselect: 'Несколько вариантов',
        user: 'Пользователь',
        email: 'Эл. почта',
        phone: 'Телефон',
        url: 'Ссылка',
      },
      colors: {
        gray: 'Серый',
        red: 'Красный',
        orange: 'Оранжевый',
        yellow: 'Жёлтый',
        green: 'Зелёный',
        blue: 'Синий',
        indigo: 'Индиго',
        purple: 'Фиолетовый',
        pink: 'Розовый',
      },
    },
  },
};

export default ru;
