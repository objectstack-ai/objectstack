import type { TranslationData } from '@objectstack/spec/system';

/**
 * Translations — Brazilian Portuguese (`pt-BR`).
 *
 * The objects section is the platform Starter app's, AI-written from the
 * English source. The package name is this project's own name, as
 * `objectstack.config.ts` writes it: translate it here when you have a name
 * for it in this language. The tasks and notes entries of the menu carry no
 * label of their own, so they show the platform's translations of
 * `sys_task` and `sys_note`.
 */
export const ptBR: TranslationData = {
  packages: {
    'com.example.blank': { name: 'Blank Starter' },
  },
  objects: {
    blank_company: {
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
    blank_contact: {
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
    blank_article: {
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
      },
    },
  },
  apps: {
    blank_starter_app: {
      label: 'Começo',
      description: 'Empresas, contatos e artigos de ajuda, com as tarefas e notas da plataforma no menu.',
    },
  },
  permissions: {
    blank_member: {
      label: 'Membros do aplicativo inicial',
      description: 'Consulta, cria e edita empresas, contatos e artigos de ajuda.',
    },
    blank_staff: {
      label: 'Equipe do aplicativo inicial',
      description: 'Consulta e exporta empresas, contatos e artigos de ajuda.',
    },
  },
};
