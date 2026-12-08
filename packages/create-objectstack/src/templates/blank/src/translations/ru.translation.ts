import type { TranslationData } from '@objectstack/spec/system';

/**
 * Translations — Russian (`ru`).
 *
 * The objects section is the platform Starter app's, AI-written from the
 * English source. The package name is this project's own name, as
 * `objectstack.config.ts` writes it: translate it here when you have a name
 * for it in this language. The tasks and notes entries of the menu carry no
 * label of their own, so they show the platform's translations of
 * `sys_task` and `sys_note`.
 */
export const ru: TranslationData = {
  packages: {
    'com.example.blank': { name: 'Blank Starter' },
  },
  objects: {
    blank_company: {
      label: 'Компания',
      pluralLabel: 'Компании',
      description: 'Компания, с которой работает организация.',
      fields: {
        name: { label: 'Название компании' },
        type: {
          label: 'Тип',
          options: {
            prospect: 'Потенциальный клиент',
            customer: 'Клиент',
            partner: 'Партнёр',
            supplier: 'Поставщик',
            other: 'Другое',
          },
        },
        industry: {
          label: 'Отрасль',
          options: {
            technology: 'Технологии',
            manufacturing: 'Производство',
            retail: 'Розничная торговля',
            finance: 'Финансы',
            healthcare: 'Здравоохранение',
            education: 'Образование',
            other: 'Другое',
          },
        },
        website: { label: 'Веб-сайт' },
        phone: { label: 'Телефон' },
        address: { label: 'Адрес' },
        description: { label: 'Описание' },
        owner_id: { label: 'Владелец' },
      },
      _views: {
        all: { label: 'Все компании' },
        by_type: { label: 'Компании по типу' },
      },
      _sections: {
        basic: { label: 'Основная информация' },
        contact_info: { label: 'Контактные данные' },
        more: { label: 'Ещё' },
      },
    },
    blank_contact: {
      label: 'Контакт',
      pluralLabel: 'Контакты',
      description: 'Сотрудник компании, с которой работает организация.',
      fields: {
        name: { label: 'Имя' },
        company: { label: 'Компания' },
        title: { label: 'Должность' },
        influence: {
          label: 'Влияние',
          options: {
            decision_maker: 'Лицо, принимающее решения',
            influencer: 'Влиятельное лицо',
            user: 'Пользователь',
            other: 'Другое',
          },
        },
        email: { label: 'Эл. почта' },
        phone: { label: 'Телефон' },
        notes: { label: 'Заметки' },
        owner_id: { label: 'Владелец' },
      },
      _views: {
        all: { label: 'Все контакты' },
        by_influence: { label: 'Контакты по влиянию' },
      },
      _sections: {
        basic: { label: 'Основная информация' },
        contact_info: { label: 'Контактные данные' },
        more: { label: 'Ещё' },
      },
    },
    blank_article: {
      label: 'Статья',
      pluralLabel: 'Статьи',
      description: 'Справочная статья: инструкция, частый вопрос или справочная страница.',
      fields: {
        title: { label: 'Заголовок' },
        body: { label: 'Текст' },
        category: {
          label: 'Категория',
          options: { how_to: 'Инструкция', faq: 'Частые вопросы', reference: 'Справка' },
        },
        status: {
          label: 'Статус',
          options: { draft: 'Черновик', published: 'Опубликовано' },
        },
        owner_id: { label: 'Владелец' },
      },
      _views: {
        all: { label: 'Все статьи' },
      },
      _sections: {
        basic: { label: 'Статья' },
      },
    },
  },
  apps: {
    blank_starter_app: {
      label: 'Старт',
      description: 'Компании, контакты и справочные статьи, а также задачи и заметки платформы в меню.',
    },
  },
  permissions: {
    blank_member: {
      label: 'Участники стартового приложения',
      description: 'Просмотр, создание и изменение компаний, контактов и справочных статей.',
    },
    blank_staff: {
      label: 'Сотрудники стартового приложения',
      description: 'Просмотр и экспорт компаний, контактов и справочных статей.',
    },
  },
};
