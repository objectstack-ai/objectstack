// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { TranslationData } from '@objectstack/spec/system';

/**
 * Starter translations — Brazilian Portuguese (`pt-BR`).
 *
 * AI-written from the English source. The tasks and notes entries of
 * the menu carry no label of their own, so they show the platform's
 * translations of `sys_task` and `sys_note`.
 */
export const ptBR: TranslationData = {
  packages: {
    'com.example.starter': {
      name: 'Começo',
      description: 'Empresas, contatos e artigos de ajuda, com as tarefas e notas da plataforma no menu.',
    },
  },
  objects: {
    biz_company: {
      label: 'Empresa',
      pluralLabel: 'Empresas',
      description: 'Uma empresa com a qual a organização trabalha.',
      fields: {
        name: { label: 'Nome da empresa' },
        type: {
          label: 'Tipo',
          options: {
            prospect: 'Cliente potencial',
            customer: 'Cliente',
            partner: 'Parceiro',
            supplier: 'Fornecedor',
            other: 'Outro',
          },
        },
        industry: {
          label: 'Setor',
          options: {
            technology: 'Tecnologia',
            manufacturing: 'Manufatura',
            retail: 'Varejo',
            finance: 'Finanças',
            healthcare: 'Saúde',
            education: 'Educação',
            other: 'Outro',
          },
        },
        website: { label: 'Site' },
        phone: { label: 'Telefone' },
        address: { label: 'Endereço' },
        description: { label: 'Descrição' },
        owner_id: { label: 'Proprietário' },
      },
      _views: {
        all: { label: 'Todas as empresas' },
        by_type: { label: 'Empresas por tipo' },
      },
      _sections: {
        basic: { label: 'Informações básicas' },
        contact_info: { label: 'Informações de contato' },
        more: { label: 'Mais' },
      },
    },
    biz_contact: {
      label: 'Contato',
      pluralLabel: 'Contatos',
      description: 'Uma pessoa de uma empresa com a qual a organização trabalha.',
      fields: {
        name: { label: 'Nome' },
        company: { label: 'Empresa' },
        title: { label: 'Cargo' },
        influence: {
          label: 'Influência',
          options: {
            decision_maker: 'Tomador de decisão',
            influencer: 'Influenciador',
            user: 'Usuário',
            other: 'Outro',
          },
        },
        email: { label: 'E-mail' },
        phone: { label: 'Telefone' },
        notes: { label: 'Observações' },
        owner_id: { label: 'Proprietário' },
      },
      _views: {
        all: { label: 'Todos os contatos' },
        by_influence: { label: 'Contatos por influência' },
      },
      _sections: {
        basic: { label: 'Informações básicas' },
        contact_info: { label: 'Informações de contato' },
        more: { label: 'Mais' },
      },
    },
    biz_article: {
      label: 'Artigo',
      pluralLabel: 'Artigos',
      description: 'Um artigo de ajuda: um guia prático, uma pergunta frequente ou uma página de referência.',
      fields: {
        title: { label: 'Título' },
        body: { label: 'Conteúdo' },
        category: {
          label: 'Categoria',
          options: { how_to: 'Guia prático', faq: 'Perguntas frequentes', reference: 'Referência' },
        },
        status: {
          label: 'Status',
          options: { draft: 'Rascunho', published: 'Publicado' },
        },
        owner_id: { label: 'Proprietário' },
      },
      _views: {
        all: { label: 'Todos os artigos' },
      },
      _sections: {
        basic: { label: 'Artigo' },
        content: { label: 'Conteúdo' },
      },
    },
  },
  apps: {
    biz_app: {
      label: 'Começo',
      description: 'Empresas, contatos e artigos de ajuda, com as tarefas e notas da plataforma no menu.',
    },
  },
  datasets: {
    biz_company_metrics: {
      label: 'Métricas de empresas',
      description: 'Quantas empresas há, por tipo e por setor',
      dimensions: {
        type: {
          label: 'Tipo',
          description: 'O que a empresa é para a organização: Cliente potencial, Cliente, Parceiro, Fornecedor ou Outro.',
        },
        industry: {
          label: 'Setor',
          description: 'O setor da empresa: Tecnologia, Manufatura, Varejo, Finanças, Saúde, Educação ou Outro. Uma empresa sem setor é contada como “sem setor”.',
        },
      },
      measures: {
        company_count: { label: 'Empresas', description: 'Quantas empresas há, de qualquer tipo.' },
      },
    },
    biz_contact_metrics: {
      label: 'Métricas de contatos',
      description: 'Quantos contatos há, por empresa e por influência',
      dimensions: {
        company: {
          label: 'Empresa',
          description: 'A empresa onde o contato trabalha; os resultados mostram o nome da empresa. Um contato sem empresa é contado como “sem empresa”.',
        },
        influence: {
          label: 'Influência',
          description: 'O peso do contato nas decisões da empresa: Tomador de decisão, Influenciador, Usuário ou Outro.',
        },
      },
      measures: {
        contact_count: { label: 'Contatos', description: 'Quantos contatos há.' },
      },
    },
  },
  dashboards: {
    biz_overview_dashboard: {
      label: 'Visão geral',
      description: 'Empresas e contatos em resumo.',
      widgets: {
        total_companies: { title: 'Empresas', description: 'Todas as empresas, de qualquer tipo.' },
        customers: { title: 'Clientes', description: 'Empresas do tipo Cliente.' },
        total_contacts: { title: 'Contatos', description: 'Todos os contatos.' },
        companies_by_type: { title: 'Empresas por tipo', description: 'Quantas empresas há de cada tipo.' },
        companies_by_industry: {
          title: 'Empresas por setor',
          description: 'Como as empresas se distribuem entre setores.',
        },
        contacts_by_company: { title: 'Contatos por empresa', description: 'Quantos contatos cada empresa tem.' },
      },
    },
  },
  permissions: {
    biz_member: { label: 'Membros do Começo', description: 'Consulta, cria e edita empresas, contatos e artigos de ajuda.' },
    biz_staff: {
      label: 'Equipe do Começo',
      description: 'Consulta e exporta empresas, contatos e artigos de ajuda.',
    },
  },
  knowledgeSources: {
    biz_articles: { label: 'Artigos de ajuda', description: 'Os artigos de ajuda publicados, um trecho por seção.' },
  },
};
