// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { TranslationData } from '@objectstack/spec/system';

/**
 * Starter translations — Russian (`ru`).
 *
 * AI-written from the English source. The tasks and notes entries of
 * the menu carry no label of their own, so they show the platform's
 * translations of `sys_task` and `sys_note`.
 */
export const ru: TranslationData = {
  packages: {
    'com.example.starter': {
      name: 'Старт',
      description: 'Компании, контакты и справочные статьи, а также задачи и заметки платформы в меню.',
    },
  },
  objects: {
    biz_company: {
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
    biz_contact: {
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
    biz_article: {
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
        content: { label: 'Текст' },
      },
    },
  },
  apps: {
    biz_app: {
      label: 'Старт',
      description: 'Компании, контакты и справочные статьи, а также задачи и заметки платформы в меню.',
    },
  },
  datasets: {
    biz_company_metrics: {
      label: 'Показатели компаний',
      description: 'Сколько компаний, по типу и отрасли',
      dimensions: {
        type: {
          label: 'Тип',
          description: 'Кем компания является для организации: потенциальный клиент, клиент, партнёр, поставщик или другое.',
        },
        industry: {
          label: 'Отрасль',
          description: 'Отрасль компании: технологии, производство, розничная торговля, финансы, здравоохранение, образование или другое. Компания без отрасли учитывается как «без отрасли».',
        },
      },
      measures: {
        company_count: { label: 'Компании', description: 'Сколько всего компаний, независимо от типа.' },
      },
    },
    biz_contact_metrics: {
      label: 'Показатели контактов',
      description: 'Сколько контактов, по компании и влиянию',
      dimensions: {
        company: {
          label: 'Компания',
          description: 'Компания, в которой работает контакт; в результатах показано название компании. Контакт без компании учитывается как «без компании».',
        },
        influence: {
          label: 'Влияние',
          description: 'Насколько контакт влияет на решения компании: лицо, принимающее решения, влиятельное лицо, пользователь или другое.',
        },
      },
      measures: {
        contact_count: { label: 'Контакты', description: 'Сколько всего контактов.' },
      },
    },
  },
  dashboards: {
    biz_overview_dashboard: {
      label: 'Обзор',
      description: 'Компании и контакты с первого взгляда.',
      widgets: {
        total_companies: { title: 'Компании', description: 'Все компании, независимо от типа.' },
        customers: { title: 'Клиенты', description: 'Компании с типом «Клиент».' },
        total_contacts: { title: 'Контакты', description: 'Все контакты.' },
        companies_by_type: { title: 'Компании по типу', description: 'Сколько компаний каждого типа.' },
        companies_by_industry: { title: 'Компании по отраслям', description: 'Распределение компаний по отраслям.' },
        contacts_by_company: { title: 'Контакты по компаниям', description: 'Сколько контактов у каждой компании.' },
      },
    },
  },
  permissions: {
    biz_member: { label: 'Участники приложения «Старт»', description: 'Просмотр, создание и изменение компаний, контактов и справочных статей.' },
    biz_staff: {
      label: 'Сотрудники приложения «Старт»',
      description: 'Просмотр и экспорт компаний, контактов и справочных статей.',
    },
  },
  knowledgeSources: {
    biz_articles: { label: 'Справочные статьи', description: 'Опубликованные справочные статьи, по одному фрагменту на раздел.' },
  },
};
