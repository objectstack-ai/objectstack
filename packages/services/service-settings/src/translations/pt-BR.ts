// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { PlatformTranslationData } from '@objectstack/spec/system';
import { countryOptionLabels } from '../manifests/company.manifest.js';

/**
 * Português do Brasil (pt-BR) — built-in settings manifest translations.
 */
export const ptBR: PlatformTranslationData = {
  settingsCommon: {
    sourceLabels: { env: 'Ambiente', global: 'Global', tenant: 'Organização', user: 'Usuário', default: 'Padrão' },
  },
  settings: {
    mail: {
      title: 'Canal de e-mail',
      description: 'O servidor ou provedor que envia os e-mails deste sistema. Configure-o para que convites, redefinições de senha e notificações sejam enviados. Afeta todo o sistema.',
      groups: {
        provider: { title: 'Provedor', description: 'Escolha como este sistema envia os e-mails de saída.' },
        smtp: { title: 'SMTP' },
        api_key: { title: 'Chave de API' },
        from_address: { title: 'Endereço do remetente' },
        delivery: { title: 'Entrega', description: 'Como os e-mails de saída são entregues ao provedor.' },
        notifications: { title: 'E-mail de notificação', description: 'O que o e-mail de notificação mostra aos destinatários.' },
      },
      keys: {
        provider: {
          label: 'Provedor',
          help: 'Só aparecem os provedores pelos quais este servidor consegue de fato entregar. SendGrid e Amazon SES são configurados como SMTP.',
          options: {
            smtp: 'SMTP',
            resend: 'Resend',
            postmark: 'Postmark',
            log: 'Nenhum (apenas log — sem entrega real)',
          },
        },
        smtp_host: { label: 'Host', help: 'Exemplo: smtp.example.com' },
        smtp_port: { label: 'Porta' },
        smtp_secure: { label: 'Usar TLS' },
        smtp_user: { label: 'Nome de usuário' },
        smtp_password: { label: 'Senha' },
        api_key: { label: 'Chave de API' },
        from_email: { label: 'E-mail do remetente', help: 'Exemplo: no-reply@example.com' },
        from_name: {
          label: 'Nome do remetente',
          help: 'Deixe em branco para usar o nome do produto (Identidade visual) ou o nome com que esta implantação foi configurada.',
        },
        queue_delivery: {
          label: 'Entrega por fila durável',
          help: 'Entrega cada mensagem à fila de tarefas em vez de enviá-la diretamente, para que uma entrega com falha seja repetida com espera progressiva por um worker e sobreviva a uma reinicialização. Requer a capacidade de fila com um adaptador durável. "Enviar e-mail de teste" sempre envia diretamente.',
        },
        sender_avatar_outside_recipients: {
          label: 'Mostrar a foto do remetente a destinatários externos',
          help: 'Um e-mail de notificação mostra a foto da pessoa que agiu, incorporada à mensagem. Membros da organização a veem sempre que houver uma; destinatários externos só a veem quando esta opção está ativada.',
        },
      },
      actions: {
        test: { label: 'Enviar e-mail de teste' },
      },
    },
    sms: {
      title: 'Canal de SMS',
      description: 'O provedor que envia os SMS deste sistema. Configure-o se quiser enviar por SMS códigos de login, convites ou notificações. Afeta todo o sistema.',
      groups: {
        provider: { title: 'Provedor', description: 'Escolha como este sistema envia os SMS de saída.' },
        aliyun: { title: 'Aliyun SMS' },
        twilio: { title: 'Twilio' },
        limits: {
          title: 'Limites de gasto',
          description: 'Limita o volume de SMS de saída da implantação. SMS é um canal pago e cada envio custa dinheiro de verdade.',
        },
      },
      keys: {
        provider: {
          label: 'Provedor',
          options: { log: 'Nenhum (apenas log — sem entrega real)', aliyun: 'Aliyun SMS', twilio: 'Twilio' },
        },
        aliyun_access_key_id: { label: 'AccessKey ID' },
        aliyun_access_key_secret: { label: 'AccessKey Secret' },
        aliyun_sign_name: { label: 'Nome de assinatura' },
        aliyun_template_code: {
          label: 'Código de modelo padrão',
          help: 'Usado quando um envio não informa um modelo explícito. Um modelo genérico com uma única variável ${content} permite SMS de notificação genéricos.',
        },
        twilio_account_sid: { label: 'Account SID' },
        twilio_auth_token: { label: 'Token de autenticação' },
        twilio_from_number: {
          label: 'Número do remetente',
          help: 'Remetente no formato E.164, por exemplo +15005550006. Ou este ou um Messaging Service SID.',
        },
        twilio_messaging_service_sid: { label: 'Messaging Service SID' },
        daily_quota: {
          label: 'Limite diário de envio',
          help: 'Máximo de SMS que esta implantação pode enviar por dia UTC, somando login por OTP, convites e notificações. 0 significa sem limite. Envios acima do limite são recusados até 00:00 UTC.',
        },
      },
      actions: {
        test: { label: 'Enviar SMS de teste' },
      },
    },
    branding: {
      title: 'Identidade visual',
      description: 'O nome, o logotipo e a cor exibidos no console e na página de login. Um valor não definido usa a identidade visual da própria implantação.',
      groups: {
        identity: { title: 'Identidade' },
        appearance: { title: 'Aparência' },
      },
      keys: {
        workspace_name: {
          label: 'Nome do produto',
          help: 'O nome do produto no console, na página de login e no título do navegador, além dos e-mails de login, do aplicativo autenticador e do login MCP. Deixe em branco para usar o nome com que esta implantação foi configurada. Este não é o nome da própria organização, que é alterado no topo de Configurações da empresa → Informações da empresa.',
        },
        accent_color: {
          label: 'Cor do navegador e do login',
          help: 'A cor da barra de abas do navegador e do aplicativo instalado, e a cor principal das páginas de login, cadastro e senha. Cada aplicativo mantém as próprias cores.',
        },
        logo_url: {
          label: 'URL do logotipo',
          help: 'Exibido na página de login, na tela de carregamento e no cabeçalho da página inicial. Exemplo: https://…/logo.svg',
        },
      },
    },
    company: {
      title: 'Informações da empresa',
      description: 'Razão social, endereço, identificações fiscais e contato principal da sua empresa. Preencha na configuração inicial e atualize quando mudarem. Afeta somente esta organização.',
      groups: {
        identity: { title: 'Identificação' },
        address: { title: 'Endereço registrado' },
        contact: { title: 'Contato' },
      },
      keys: {
        legal_name: {
          label: 'Razão social',
          help: 'Nome jurídico registrado da organização, para contratos e faturas. Enquanto você não salvar um, é igual ao nome da organização.',
        },
        registration_number: {
          label: 'Número de registro',
          help: 'Número de registro ou constituição da empresa (por exemplo, EIN).',
        },
        tax_id: { label: 'ID fiscal / IVA', help: 'Exibido nas faturas (por exemplo, VAT, GST, ABN).' },
        address_line1: { label: 'Endereço (linha 1)' },
        address_line2: { label: 'Endereço (linha 2)' },
        city: { label: 'Cidade' },
        state: { label: 'Estado / Província' },
        postal_code: { label: 'CEP' },
        country: {
          label: 'País',
          help: 'País do endereço registrado. Digite o nome de um país e escolha-o na lista.',
          options: countryOptionLabels('pt-BR'),
        },
        phone: { label: 'Telefone', help: 'Telefone principal da empresa. Qualquer formato é aceito; recomenda-se incluir o código do país, por exemplo +55 11 5555 0100 (E.164).' },
        website: { label: 'Site', help: 'Exemplo: https://example.com' },
        primary_contact_name: { label: 'Nome do contato principal' },
        primary_contact_email: { label: 'E-mail do contato principal', help: 'Exemplo: ops@example.com' },
      },
    },
    localization: {
      title: 'Idioma e região',
      description: 'Fuso horário, idioma, país, moeda e ano fiscal padrão desta organização. Confira na configuração inicial: as datas e os valores seguem estas opções. Afeta somente esta organização.',
      groups: {
        region: { title: 'Região' },
        finance: { title: 'Finanças' },
      },
      keys: {
        timezone: {
          label: 'Fuso horário padrão',
          help: 'Define o que "hoje" significa nas fórmulas, como os relatórios agrupam datas e como datas e horas são exibidas. Pesquise por cidade ou pelo nome de fuso horário IANA (por exemplo, America/Sao_Paulo).',
          options: {
            UTC: 'UTC',
            'America/Los_Angeles': '(UTC−08/−07) Los Angeles',
            'America/Denver': '(UTC−07/−06) Denver',
            'America/Chicago': '(UTC−06/−05) Chicago',
            'America/New_York': '(UTC−05/−04) Nova York',
            'America/Sao_Paulo': '(UTC−03) São Paulo',
            'Europe/London': '(UTC±00/+01) Londres',
            'Europe/Paris': '(UTC+01/+02) Paris',
            'Europe/Berlin': '(UTC+01/+02) Berlim',
            'Europe/Moscow': '(UTC+03) Moscou',
            'Asia/Dubai': '(UTC+04) Dubai',
            'Asia/Kolkata': '(UTC+05:30) Calcutá',
            'Asia/Singapore': '(UTC+08) Singapura',
            'Asia/Shanghai': '(UTC+08) Xangai',
            'Asia/Tokyo': '(UTC+09) Tóquio',
            'Australia/Sydney': '(UTC+10/+11) Sydney',
            'Pacific/Auckland': '(UTC+12/+13) Auckland',
          },
        },
        locale: {
          label: 'Idioma padrão',
          help: 'Define o idioma das mensagens e o formato de números e datas. Usa uma tag de idioma BCP-47, por exemplo pt-BR.',
        },
        default_country: {
          label: 'País padrão',
          help: 'Usado como padrão para endereços e telefones. Digite o nome de um país e escolha-o na lista.',
          options: countryOptionLabels('pt-BR'),
        },
        currency: {
          label: 'Moeda padrão',
          help: 'Moeda usada quando um campo de moeda não informa a sua. Deixe sem valor para exibir valores sem código como números simples. Usa um código ISO 4217, por exemplo BRL.',
          options: {
            USD: 'USD — Dólar americano',
            EUR: 'EUR — Euro',
            GBP: 'GBP — Libra esterlina',
            JPY: 'JPY — Iene japonês',
            CNY: 'CNY — Yuan chinês',
            INR: 'INR — Rupia indiana',
            AUD: 'AUD — Dólar australiano',
            CAD: 'CAD — Dólar canadense',
            BRL: 'BRL — Real brasileiro',
          },
        },
        fiscal_year_start: {
          label: 'Início do ano fiscal',
          help: 'Primeiro mês do ano fiscal — define "este trimestre / ano fiscal" nos relatórios.',
          options: {
            january: 'Janeiro',
            february: 'Fevereiro',
            march: 'Março',
            april: 'Abril',
            may: 'Maio',
            june: 'Junho',
            july: 'Julho',
            august: 'Agosto',
            september: 'Setembro',
            october: 'Outubro',
            november: 'Novembro',
            december: 'Dezembro',
          },
        },
      },
    },
    auth: {
      title: 'Métodos de login',
      description: 'Como as pessoas se cadastram e entram, e as regras de senhas e sessões. Altere para abrir ou restringir o acesso. Afeta todas as pessoas de todo o sistema.',
      groups: {
        email_password: {
          title: 'E-mail e senha',
          description: 'Controla o login local por e-mail e senha e o cadastro por conta própria.',
        },
        membership: {
          title: 'Associação',
          description: 'A que um usuário recém-criado se junta. Funciona em conjunto com o cadastro por conta própria acima.',
        },
        audience: {
          title: 'Público',
          description: 'Quem pode se tornar usuário dos aplicativos deste sistema. Domínios de e-mail permitidos sempre exigem a verificação de e-mail. Aberto também a exige, a menos que a implantação a desative; um valor salvo neste console não pode desativá-la. Convites, usuários criados por administradores, provisionamento SCIM e SSO corporativo são aceitos em qualquer modo.',
        },
        password_policy: {
          title: 'Política de senhas',
          description: 'Limites de tamanho impostos pelo provedor de autenticação no cadastro e na redefinição de senha.',
        },
        anti_abuse: {
          title: 'Antiabuso',
          description: 'Proteção contra força bruta: bloqueio de conta por identidade e limite de taxa por IP nos endpoints de autenticação.',
        },
        multi_factor: {
          title: 'Multifator',
          description: 'Exige que os membros protejam a conta com um aplicativo autenticador (TOTP).',
        },
        sessions: { title: 'Sessões', description: 'Por quanto tempo uma sessão de login permanece válida.' },
        network: { title: 'Rede', description: 'Restringe de onde os usuários podem se autenticar.' },
        api_keys: {
          title: 'Chaves de API',
          description: 'Por quanto tempo as chaves de API pessoais valem. Uma chave expirada, sem uso além da janela de inatividade ou revogada é recusada com seu próprio código de erro, e a solução é sempre uma nova chave.',
        },
        social: {
          title: 'Login social',
          description: 'Configura o provedor de login integrado do Google. As credenciais definidas na configuração do servidor continuam prevalecendo.',
        },
      },
      keys: {
        email_password_enabled: {
          label: 'Ativar login por e-mail e senha',
          confirmOffText: 'Quem entra com senha vai precisar de outra forma de acesso.',
        },
        signup_enabled: {
          label: 'Permitir cadastro por e-mail',
          help: 'Abre o formulário de cadastro com e-mail e senha. Quem ele aceita é decidido pelo Público do cadastro próprio abaixo: em Somente por convite, apenas um endereço com convite pendente; em Domínios de e-mail permitidos, os domínios permitidos e os endereços convidados; em Aberto, qualquer pessoa. Desativado, o formulário fica fechado em qualquer público, inclusive para convites.',
        },
        require_email_verification: { label: 'Exigir verificação de e-mail' },
        membership_policy: {
          label: 'Associação de novos usuários',
          help: 'Automático vincula cada novo usuário à organização padrão. Somente por convite concede a associação apenas por um ato explícito — criar uma organização, aceitar um convite, ser adicionado por um administrador ou ser provisionado na hora pelo SSO.',
          options: {
            auto: 'Entrar automaticamente na organização padrão',
            'invite-only': 'Somente por convite — nunca entrar automaticamente',
          },
        },
        audience_posture: {
          label: 'Público do cadastro próprio',
          help: 'Somente por convite fecha o cadastro próprio: as pessoas só se tornam usuárias quando um administrador as convida, cria ou importa, ou por provisionamento de diretório (SCIM) ou login único corporativo. Domínios de e-mail permitidos o abre para os domínios listados abaixo. Aberto aceita qualquer pessoa. Tanto Domínios de e-mail permitidos quanto Aberto precisam do conjunto de permissões de cadastro próprio abaixo. Domínios de e-mail permitidos sempre exige verificação de e-mail. Aberto a exige, a menos que a configuração do servidor a desative; desativá-la neste console é recusado em Aberto.',
          options: {
            invite_only: 'Somente por convite — sem cadastro próprio (padrão)',
            email_domain: 'Somente domínios de e-mail permitidos',
            open: 'Aberto — qualquer pessoa pode se cadastrar',
          },
        },
        audience_allowed_email_domains: {
          label: 'Domínios de e-mail permitidos',
          help: 'Domínios simples, um por linha ou separados por vírgula (por exemplo, acme.com). A correspondência é exata e não diferencia maiúsculas de minúsculas; subdomínios precisam de entradas próprias; sem curingas.',
        },
        audience_self_registration_permission_set: {
          label: 'Conjunto de permissões do cadastro próprio',
          help: 'Nome do conjunto de permissões que cada usuário cadastrado por conta própria recebe. O conjunto padrão de membro serve; o conjunto completo de administrador é recusado. Obrigatório sempre que o público permite cadastro próprio.',
        },
        password_min_length: { label: 'Tamanho mínimo da senha' },
        password_max_length: {
          label: 'Tamanho máximo da senha',
          help: 'Protege contra negação de serviço por hash de senhas muito longas.',
        },
        password_reject_breached: {
          label: 'Recusar senhas vazadas',
          help: 'Bloqueia senhas encontradas em vazamentos públicos via Have I Been Pwned (verificação por faixa com k-anonimato; a senha nunca é enviada completa).',
        },
        password_require_complexity: {
          label: 'Exigir senhas complexas',
          help: 'Exige que as senhas misturem classes de caracteres (maiúsculas, minúsculas, dígitos, símbolos) no cadastro e na alteração ou redefinição de senha.',
        },
        password_min_classes: {
          label: 'Mínimo de classes de caracteres',
          help: 'Quantas das quatro classes (maiúscula / minúscula / dígito / símbolo) uma senha deve incluir.',
        },
        password_history_count: {
          label: 'Histórico de senhas (sem reutilização)',
          help: 'Impede reutilizar essa quantidade de senhas anteriores na alteração ou redefinição. 0 desativa a verificação.',
        },
        password_expiry_days: {
          label: 'Expiração da senha (dias)',
          help: 'Força a troca de senha após essa quantidade de dias. 0 desativa a expiração. Enquanto a senha estiver expirada, o usuário fica sem acesso aos dados até trocá-la.',
        },
        lockout_threshold: {
          label: 'Limite de bloqueio da conta',
          help: 'Bloqueia uma conta após essa quantidade de tentativas de login seguidas com falha — senhas erradas e códigos de dois fatores errados. Durante o bloqueio, o login é recusado mesmo com as credenciais corretas. 0 desativa o bloqueio na etapa da senha; a verificação em dois fatores mantém então seu limite integrado de 10 tentativas a cada 15 minutos, pois é a última verificação antes de emitir a sessão.',
        },
        lockout_duration_minutes: {
          label: 'Duração do bloqueio (minutos)',
          help: 'Por quanto tempo uma conta fica bloqueada após ultrapassar o limite, em qualquer etapa do login.',
        },
        rate_limit_max: {
          label: 'Limite de autenticação: máximo de requisições',
          help: 'Máximo de requisições por IP, por janela, aos endpoints de login / cadastro / redefinição de senha.',
        },
        rate_limit_window_seconds: {
          label: 'Limite de autenticação: janela (segundos)',
          help: 'Janela deslizante em que o limite de requisições acima é contado.',
        },
        mfa_required: {
          label: 'Exigir autenticação multifator',
          options: { off: 'Desativado', administrators: 'Administradores', everyone: 'Todos' },
          help: 'Usuários sem um autenticador cadastrado perdem o acesso aos dados quando o período de carência termina. Ativar isto também liga o recurso de dois fatores para que os usuários possam se cadastrar.',
        },
        mfa_grace_period_days: {
          label: 'Carência de MFA (dias)',
          help: 'Por quanto tempo os usuários podem adiar o cadastro antes do bloqueio. 0 bloqueia imediatamente.',
        },
        session_expiry_days: {
          label: 'Duração da sessão (dias)',
          help: 'Uma sessão expira essa quantidade de dias após o login.',
        },
        session_refresh_days: {
          label: 'Limite de renovação (dias)',
          help: 'Uma sessão ativa é estendida quando fica mais antiga que isso.',
        },
        session_idle_timeout_minutes: {
          label: 'Tempo limite de inatividade (minutos)',
          help: 'Desconecta o usuário após essa quantidade de minutos de inatividade. 0 desativa.',
        },
        session_absolute_max_hours: {
          label: 'Duração absoluta da sessão (horas)',
          help: 'Força nova autenticação essa quantidade de horas após o login, independentemente da atividade. 0 desativa.',
        },
        max_concurrent_sessions_per_user: {
          label: 'Máximo de sessões simultâneas por usuário',
          help: 'Limita as sessões simultâneas por usuário; as mais antigas são desconectadas além do limite. 0 = ilimitado.',
        },
        allowed_ip_ranges: {
          label: 'Faixas de IP permitidas',
          help: 'Só permite login a partir destes endereços. Quando definido, o login de fora dessas faixas é recusado, assim como qualquer requisição cujo endereço de cliente o servidor não consiga determinar. Vazio = sem restrição. O endereço avaliado é o de origem da conexão; atrás de um proxy reverso, o servidor precisa ser configurado para confiar nesse proxy para que o endereço original do cliente seja avaliado. Formato: faixas CIDR ou IPs exatos (um por linha ou separados por vírgula), por exemplo 203.0.113.0/24.',
        },
        api_key_default_expiry_days: {
          label: 'Validade padrão da chave (dias)',
          help: 'Uma chave criada sem data de expiração expira essa quantidade de dias após a criação. Nunca mais que a validade máxima abaixo.',
        },
        api_key_max_expiry_days: {
          label: 'Validade máxima da chave (dias)',
          help: 'A data de expiração mais distante que uma nova chave pode pedir, contada a partir da criação. Uma maior é recusada; exatamente essa quantidade de dias é aceita.',
        },
        api_key_inactivity_days: {
          label: 'Expiração por inatividade (dias)',
          help: 'Uma chave sem uso registrado por essa quantidade de dias é recusada. Ela não é revogada; crie uma nova chave. Uma chave nunca usada conta a partir da criação, ou do início da política abaixo quando for mais antiga. 0 desativa a expiração por inatividade.',
        },
        api_key_policy_started_at: {
          label: 'Início da política de chaves',
          help: 'Registrado automaticamente (UTC, ISO 8601) na primeira vez que o servidor roda com esta política. Chaves criadas antes, sem data de expiração, expiram um ano depois disso; chaves sem uso registrado contam a inatividade a partir daí. Alterá-lo move as duas datas das chaves que ainda não as receberam.',
        },
        google_enabled: {
          label: 'Ativar login com Google',
          help: 'Oferece login com Google quando um ID do cliente e uma chave secreta do cliente estão disponíveis: salvos abaixo ou definidos na configuração do servidor, que prevalece sobre os valores salvos. Até que ambos estejam disponíveis, a página de login não mostra o botão do Google, mesmo com isto ativado. Desativado, retira o login com Google mesmo quando o servidor define ambos. Crie o cliente OAuth no Google Cloud Console.',
        },
        google_client_id: {
          label: 'ID do cliente Google',
          help: 'ID do cliente OAuth do Google Cloud Console. Também pode ser definido na configuração do servidor.',
        },
        google_client_secret: {
          label: 'Chave secreta do cliente Google',
          help: 'Armazenado criptografado. Também pode ser definido na configuração do servidor.',
        },
      },
    },
    calendar_feeds: {
      title: 'Assinaturas de calendário',
      description: 'Se os membros desta organização podem assinar visualizações de calendário no Apple Calendar, Google Agenda ou Outlook por meio de um link privado.',
      keys: {
        enabled: {
          label: 'Permitir assinaturas de calendário',
          help: 'Ativado, um membro pode criar um link privado para uma visualização de calendário e adicioná-lo ao próprio aplicativo de calendário; o aplicativo lê apenas o que esse membro pode ver. Desativado, todos os links desta organização param imediatamente e nenhum link novo pode ser criado. Reativado, os links que não foram excluídos voltam a funcionar.',
        },
      },
    },

    access_policy: {
      title: 'Política de acesso',
      description: 'As restrições de login desta organização. As configurações de autenticação da implantação sempre se aplicam; estas só podem acrescentar restrições.',
      groups: {
        network: { title: 'Rede', description: 'De onde os membros desta organização podem fazer login.' },
        sessions: { title: 'Sessões', description: 'Por quanto tempo a sessão de um membro permanece válida. Cada limite só pode ser menor que o da implantação.' },
        multi_factor: { title: 'Multifator', description: 'Quem nesta organização deve proteger a conta com um aplicativo autenticador (TOTP).' },
      },
      keys: {
        allowed_ip_ranges: {
          label: 'Faixas de IP permitidas',
          help: 'Só permite que membros usem esta organização a partir destes endereços. Quando definido, a sessão de um membro não é aberta para esta organização de fora dessas faixas, e uma sessão que depois chega de fora delas é encerrada; o mesmo vale para qualquer requisição cujo endereço de cliente o servidor não consiga determinar. Cada faixa deve estar dentro das faixas de IP permitidas da implantação, quando ela define alguma, e a lista deve incluir o endereço de onde você a salva. Vazio = apenas as faixas da implantação se aplicam. Administradores da plataforma ficam sujeitos apenas às faixas da implantação. Formato: faixas CIDR ou IPs exatos (um por linha ou separados por vírgula), por exemplo 203.0.113.0/24.',
        },
        session_idle_timeout_minutes: {
          label: 'Tempo limite de inatividade (minutos)',
          help: 'Encerra a sessão de um membro após esta quantidade de minutos de inatividade. Não pode ser maior que o tempo limite de inatividade da implantação, quando ela define um. 0 = o tempo limite de inatividade da implantação.',
        },
        session_absolute_max_hours: {
          label: 'Duração máxima da sessão (horas)',
          help: 'Força uma nova autenticação esta quantidade de horas após o login, independentemente da atividade. Não pode ser maior que a duração da implantação, quando ela define uma. 0 = a duração da implantação.',
        },
        max_concurrent_sessions_per_user: {
          label: 'Máximo de sessões simultâneas por usuário',
          help: 'Limita as sessões simultâneas com login de um membro nesta organização; acima do limite, as mais antigas são encerradas, e sessões em outras organizações não são contadas nem encerradas. Verificado no login e quando um membro muda para esta organização. Não pode ser maior que o limite da implantação, quando ela define um, que continua contando todas as sessões do membro. 0 = apenas o limite da implantação.',
        },
        mfa_required: {
          label: 'Exigir autenticação multifator',
          options: { off: 'Desativado', administrators: 'Administradores', everyone: 'Todos' },
          help: 'Quem deve usar um aplicativo autenticador: administradores (da plataforma, da organização e delegados) ou todos. As pessoas obrigadas que não se cadastraram perdem o acesso aos dados quando termina o período de carência da implantação. Um nível mais fraco que o da implantação é recusado; Desativado = o requisito da implantação. Requer a autenticação de dois fatores ativada nesta implantação; enquanto estiver desativada, salvar um requisito é recusado.',
        },
      },
    },

    storage: {
      title: 'Armazenamento de arquivos',
      description: 'Onde ficam os anexos e os demais arquivos enviados: no disco deste servidor ou em um armazenamento de objetos. Decida antes dos primeiros uploads. Afeta todo o sistema.',
      groups: {
        adapter: { title: 'Back-end', description: 'Escolha onde os arquivos enviados são armazenados.' },
        local: { title: 'Local' },
        s3: { title: 'S3' },
        limits: { title: 'Limites' },
      },
      keys: {
        adapter: {
          label: 'Adaptador',
          options: { local: 'Sistema de arquivos local', s3: 'S3 / compatível com S3' },
        },
        local_root: {
          label: 'Diretório raiz',
          help: 'Caminho do sistema de arquivos onde os arquivos são armazenados. Caminhos relativos são resolvidos a partir do CWD do servidor.',
        },
        s3_bucket: {
          label: 'Bucket',
          help: 'Bucket compartilhado do host. Os arquivos de cada ambiente ficam separados pelo prefixo projects/<environmentId>/.',
        },
        s3_region: { label: 'Região', help: 'Exemplo: us-east-1' },
        s3_endpoint: {
          label: 'Endpoint',
          help: 'Endpoint personalizado para provedores compatíveis com S3 (R2, MinIO, Wasabi). Deixe em branco para AWS S3.',
        },
        s3_access_key_id: { label: 'ID da chave de acesso' },
        s3_secret_access_key: { label: 'Chave de acesso secreta' },
        s3_force_path_style: {
          label: 'Forçar URLs no estilo de caminho',
          help: 'Ative para MinIO e a maioria dos provedores compatíveis com S3; desative para AWS S3.',
        },
        presigned_ttl: { label: 'Validade da URL pré-assinada (segundos)' },
        session_ttl: {
          label: 'Validade da sessão de upload (segundos)',
          help: 'Por quanto tempo uma sessão de upload em partes continua retomável.',
        },
        max_upload_mb: { label: 'Tamanho máximo de upload (MB)' },
      },
      actions: {
        test: { label: 'Testar conexão' },
      },
      banners: {
        adapter_switch_warning: {
          title: 'Os arquivos existentes não são migrados',
          text: 'Trocar de adaptador não migra os arquivos existentes — arquivos enviados pelo adaptador anterior ficam inacessíveis pelo novo.',
        },
      },
    },
    ai: {
      title: 'Serviço de modelos de IA',
      description: 'O provedor, o modelo e a chave que a IA da plataforma usa. Configure antes de usar os recursos de IA. Afeta todo o sistema.',
      groups: {
        provider: { title: 'Provedores',
          description: 'Ative cada provedor cujos modelos podem ser usados. O provedor padrão fica sempre ativado.' },
        structured_output: { title: 'Saída estruturada',
          description: 'O modelo das chamadas que precisam responder em um formato de dados fixo. Deixe em branco para usar o modelo padrão.' },
        gateway: {
          title: 'Vercel AI Gateway',
          description: 'Roteador de vários provedores. O modelo é escrito como provider/model, por exemplo anthropic/claude-sonnet-4.6.',
        },
        openai: { title: 'OpenAI' },
        anthropic: { title: 'Anthropic' },
        google: { title: 'Google' },
        deepseek: {
          title: 'DeepSeek',
          description: 'API compatível com OpenAI em https://api.deepseek.com. A Base URL é preenchida automaticamente.',
        },
        dashscope: {
          title: 'Alibaba Cloud DashScope',
          description: 'Endpoint compatível com OpenAI em dashscope.aliyuncs.com/compatible-mode/v1. A Base URL é preenchida automaticamente.',
        },
        cloudflare: {
          title: 'Cloudflare AI Gateway',
          description: 'Usa o endpoint /compat, então o modelo é escrito como provider/model (por exemplo openai/gpt-6-luna, anthropic/claude-sonnet-4.6). Observação: alibaba/qwen* NÃO é compatível com o Cloudflare /compat — use o provedor DashScope para o Qwen.',
        },
        siliconflow: {
          title: 'SiliconFlow',
          description: 'Endpoint compatível com OpenAI em api.siliconflow.cn/v1. A Base URL é preenchida automaticamente.',
        },
        openrouter: {
          title: 'OpenRouter',
          description: 'Roteador de vários provedores em openrouter.ai/api/v1. A Base URL é preenchida automaticamente.',
        },
        titles: {
          title: 'Títulos das conversas',
          description: 'Gera automaticamente um título curto de resumo para novas conversas.',
        },
        defaults: {
          title: 'Padrões de geração',
          description: 'Aplicados quando uma requisição de agente ou de chat não informa o próprio valor.',
        },
        embedder: {
          title: 'Embedder',
          description:
            'Provedor de texto → vetor usado pelas fontes de conhecimento e pelo RAG. Independente do provedor de chat acima. ' +
            'Depois de salvar um provedor e reiniciar o servidor, os campos de conteúdo listados por cada fonte de conhecimento ' +
            'são enviados a este provedor para cada linha que a fonte abrange, e o provedor cobra por eles.',
        },
      },
      keys: {
        provider: {
          label: 'Provedor padrão',
          help: 'Atende todas as solicitações que não indicam um modelo.',
          options: {
            gateway: 'Vercel AI Gateway',
            openai: 'OpenAI',
            anthropic: 'Anthropic',
            google: 'Google Generative AI',
            deepseek: 'DeepSeek (compatível com OpenAI)',
            dashscope: 'Alibaba Cloud DashScope (compatível com OpenAI)',
            cloudflare: 'Cloudflare AI Gateway (compatível com OpenAI)',
            siliconflow: 'SiliconFlow (compatível com OpenAI)',
            openrouter: 'OpenRouter (compatível com OpenAI)',
          },
        },
        gateway_model: {
          label: 'Modelo do Gateway',
          help: 'Usado no lugar do modelo definido na configuração do servidor. Exemplo: anthropic/claude-sonnet-4.6',
        },
        gateway_api_key: {
          label: 'Chave de API do Gateway',
          help: 'Opcional — necessária apenas se o gateway exigir autenticação.',
        },
        openai_api_key: {
          label: 'Chave de API do OpenAI',
          help: 'Usada no lugar da chave definida na configuração do servidor. Armazenada criptografada.',
        },
        openai_model: { label: 'Modelo', help: 'ID do modelo padrão. As substituições por agente têm precedência.' },
        openai_base_url: {
          label: 'Base URL',
          help: 'Substituição para Azure OpenAI ou gateways auto-hospedados. Deixe em branco para api.openai.com.',
        },
        anthropic_api_key: {
          label: 'Chave de API do Anthropic',
          help: 'Usada no lugar da chave definida na configuração do servidor. Armazenada criptografada.',
        },
        anthropic_model: { label: 'Modelo' },
        google_api_key: {
          label: 'Chave de API do Google',
          help: 'Usada no lugar da chave definida na configuração do servidor. Armazenada criptografada.',
        },
        google_model: { label: 'Modelo' },
        deepseek_api_key: { label: 'Chave de API do DeepSeek', help: 'sk-... — emitida em platform.deepseek.com.' },
        deepseek_model: { label: 'Modelo', help: 'Exemplos: deepseek-flash, deepseek-v4-pro.' },
        dashscope_api_key: {
          label: 'Chave de API do DashScope',
          help: 'sk-... — emitida em dashscope.console.aliyun.com.',
        },
        dashscope_model: { label: 'Modelo', help: 'Exemplos: qwen3.7-plus, qwen4-max, qwen3.8-flash.' },
        cloudflare_account_id: {
          label: 'ID da conta Cloudflare',
          help: 'O ID hexadecimal de 32 caracteres da URL do seu painel da Cloudflare.',
        },
        cloudflare_gateway_id: {
          label: 'ID do gateway',
          help: 'Nome do gateway configurado em Cloudflare → AI Gateway. O padrão é "default".',
        },
        cloudflare_api_key: {
          label: 'Token do Cloudflare AI Gateway',
          help: 'Emitido em AI Gateway → aba "API tokens" (cfut_… ou sk_…).',
        },
        cloudflare_model: {
          label: 'Modelo',
          help: 'Formato: provider/model. Provedores permitidos (segundo o Cloudflare /compat): anthropic, openai, groq, mistral, cohere, perplexity, workers-ai, google-ai-studio, vertex, grok, deepseek, cerebras, baseten, parallel.',
        },
        siliconflow_api_key: { label: 'Chave de API do SiliconFlow' },
        siliconflow_model: {
          label: 'Modelo',
          help: 'Exemplos: Qwen/Qwen3.8-27B, deepseek-ai/DeepSeek-V4.1-Flash, zai-org/GLM-5.3.',
        },
        openrouter_api_key: { label: 'Chave de API do OpenRouter', help: 'sk-or-...' },
        openrouter_model: {
          label: 'Modelo',
          help: 'Formato: provider/model (por exemplo anthropic/claude-sonnet-4.6, google/gemini-3.6-flash).',
        },
        title_generation_enabled: {
          label: 'Resumir automaticamente os títulos das conversas',
          help: 'Ativado, o LLM é solicitado a gerar um título curto após a primeira resposta do assistente. Desative para economizar tokens ou deixe o título em branco para que os usuários nomeiem as conversas manualmente.',
        },
        title_max_length: {
          label: 'Tamanho máximo do título (caracteres)',
          help: 'Limite rígido do título gerado. O que passar disso é truncado no servidor.',
        },
        temperature: {
          label: 'Temperatura',
          help: '0 = determinístico, 2 = altamente criativo. O assistente integrado usa 0.2 até que este valor seja alterado. Um agente ou uma requisição com temperatura própria a mantém. Alguns modelos ignoram esta configuração, principalmente os que raciocinam antes de responder.',
        },
        max_tokens: { label: 'Máximo de tokens de saída', help: 'Máximo de tokens que o modelo pode escrever em uma chamada, incluindo o raciocínio. Um valor baixo corta as respostas. Deixe em branco para usar o limite do próprio modelo. Um agente ou uma requisição com limite próprio o mantém.' },
        request_timeout_ms: { label: 'Tempo limite da requisição (ms)',
          help: 'Tempo máximo que uma chamada ao modelo pode durar antes de ser interrompida. Uma resposta pode precisar de várias chamadas. Deixe em branco para usar o limite do próprio serviço de IA.' },
        default_model: { label: 'Modelo padrão', help: 'Um dos modelos do provedor padrão. Deixe em branco para usar o primeiro modelo dele.' },
        gateway_enabled: { label: 'Vercel AI Gateway' },
        openai_enabled: { label: 'OpenAI' },
        anthropic_enabled: { label: 'Anthropic' },
        google_enabled: { label: 'Google Generative AI' },
        deepseek_enabled: { label: 'DeepSeek' },
        dashscope_enabled: { label: 'Alibaba Cloud DashScope' },
        cloudflare_enabled: { label: 'Cloudflare AI Gateway' },
        siliconflow_enabled: { label: 'SiliconFlow' },
        openrouter_enabled: { label: 'OpenRouter' },
        gateway_models: { label: 'Mais modelos', help: 'Outros IDs de modelo deste provedor, um por linha. O modelo acima vem primeiro.' },
        openai_models: { label: 'Mais modelos', help: 'Outros IDs de modelo deste provedor, um por linha. O modelo acima vem primeiro.' },
        anthropic_models: { label: 'Mais modelos', help: 'Outros IDs de modelo deste provedor, um por linha. O modelo acima vem primeiro.' },
        google_models: { label: 'Mais modelos', help: 'Outros IDs de modelo deste provedor, um por linha. O modelo acima vem primeiro.' },
        deepseek_models: { label: 'Mais modelos', help: 'Outros IDs de modelo deste provedor, um por linha. O modelo acima vem primeiro.' },
        dashscope_models: { label: 'Mais modelos', help: 'Outros IDs de modelo deste provedor, um por linha. O modelo acima vem primeiro.' },
        cloudflare_models: { label: 'Mais modelos', help: 'Outros IDs de modelo deste provedor, um por linha. O modelo acima vem primeiro.' },
        siliconflow_models: { label: 'Mais modelos', help: 'Outros IDs de modelo deste provedor, um por linha. O modelo acima vem primeiro.' },
        openrouter_models: { label: 'Mais modelos', help: 'Outros IDs de modelo deste provedor, um por linha. O modelo acima vem primeiro.' },
        structured_output_provider: {
          label: 'Provedor',
          help: 'Um provedor ativado. Deixe em branco para usar o provedor padrão.',
          options: {
            gateway: 'Vercel AI Gateway',
            openai: 'OpenAI',
            anthropic: 'Anthropic',
            google: 'Google Generative AI',
            deepseek: 'DeepSeek (compatível com OpenAI)',
            dashscope: 'Alibaba Cloud DashScope (compatível com OpenAI)',
            cloudflare: 'Cloudflare AI Gateway (compatível com OpenAI)',
            siliconflow: 'SiliconFlow (compatível com OpenAI)',
            openrouter: 'OpenRouter (compatível com OpenAI)',
          },
        },
        structured_output_model: { label: 'Modelo', help: 'Um dos modelos desse provedor. Deixe em branco para usar o primeiro modelo dele.' },
        embedder_provider: {
          label: 'Provedor',
          help: 'Lido na inicialização do servidor: uma alteração salva em qualquer configuração do embedder entra em vigor após a próxima reinicialização.',
          options: {
            none: 'Desativado (sem embeddings)',
            openai: 'OpenAI',
            azure: 'Azure OpenAI',
            dashscope: 'Alibaba Cloud DashScope',
            zhipu: 'Zhipu BigModel',
            siliconflow: 'SiliconFlow',
            doubao: 'Volcano Engine Doubao',
            minimax: 'MiniMax',
            ollama: 'Ollama (local)',
            custom: 'Personalizado (compatível com OpenAI)',
          },
        },
        embedder_api_key: {
          label: 'Chave de API do Embedder',
          help: 'Token Bearer enviado no cabeçalho Authorization. Para o Ollama, qualquer valor não vazio funciona.',
        },
        embedder_model: {
          label: 'Modelo',
          help: 'Exemplos — OpenAI: text-embedding-3-small · DashScope: text-embedding-v3 · Zhipu: embedding-3 · SiliconFlow: BAAI/bge-m3 · Ollama: bge-m3',
        },
        embedder_base_url: {
          label: 'Base URL',
          help: 'Raiz do endpoint (sem /embeddings). Preenchida a partir da predefinição; substitua para proxies ou gateways auto-hospedados.',
        },
        embedder_dimensions: {
          label: 'Dimensões',
          help: 'Substitui a dimensionalidade de saída (apenas modelos Matryoshka). Deixe em branco para usar o padrão do modelo.',
        },
        embedder_batch_size: {
          label: 'Tamanho do lote',
          help: 'Partes enviadas ao provedor de embeddings em uma requisição. Reduza se atingir os limites de taxa ou tamanho do provedor.',
        },
      },
      actions: {
        test: { label: 'Testar conexão' },
        test_gateway: { label: 'Testar conexão' },
        test_openai: { label: 'Testar conexão' },
        test_anthropic: { label: 'Testar conexão' },
        test_google: { label: 'Testar conexão' },
        test_deepseek: { label: 'Testar conexão' },
        test_dashscope: { label: 'Testar conexão' },
        test_cloudflare: { label: 'Testar conexão' },
        test_siliconflow: { label: 'Testar conexão' },
        test_openrouter: { label: 'Testar conexão' },
        test_embedder: { label: 'Testar Embedder' },
        reset: { label: 'Redefinir para os padrões do ambiente' },
      },
    },
    knowledge: {
      title: 'Conhecimento',
      description: 'Padrões de indexação das fontes de conhecimento. O provedor de embeddings é definido em Serviço de modelos de IA → Embedder; um provedor salvo passa a valer após reiniciar o servidor. As fontes de conhecimento são criadas no App Studio → IA → Fontes de conhecimento.',
      groups: {
        indexing: {
          title: 'Padrões de indexação',
          description: 'Um valor definido na própria fonte de conhecimento prevalece sobre estes padrões.',
        },
      },
      keys: {
        chunk_target: {
          label: 'Trecho mais longo (caracteres)',
          help: 'Tamanho máximo de um trecho, em caracteres, quando o serviço de conhecimento divide um documento; os trechos podem ser mais curtos. Um tamanho definido na própria fonte tem prioridade; o limite de entrada do modelo de embeddings pode reduzi-lo.',
        },
      },
    },
    lifecycle: {
      title: 'Retenção de dados',
      description: 'Por quanto tempo os registros do sistema são mantidos e quando uma tabela que cresce é sinalizada. A plataforma aplica estas configurações a cada limpeza.',
      keys: {
        enabled: {
          label: 'Limpar registros expirados',
          help: 'Desativado, a limpeza não é executada: nada é apagado nem arquivado, e as tabelas continuam crescendo.',
        },
        retention_overrides: {
          label: 'Retenção personalizada',
          help: 'Por quanto tempo os registros de um objeto são mantidos, no lugar do prazo padrão dele. Um objeto sem linha aqui mantém o padrão. Passado o prazo, os registros são apagados definitivamente ou vão para o arquivo, se o objeto tiver um. Definida por organização, para que uma organização regulada guarde anos e uma de desenvolvimento guarde dias. Um prazo menor que o mínimo exigido por um recurso da plataforma (por exemplo, a verificação de duplicatas da fila de tarefas) não é aplicado, e o padrão continua valendo.',
          keyColumn: { label: 'Objeto' },
          columns: { maxAge: { label: 'Manter desde a criação' }, expireAfter: { label: 'Manter desde outra data' } },
        },
        quotas: {
          label: 'Limites de registros',
          help: 'Quantos registros um objeto deve ter no máximo. Acima disso, um aviso é gravado no log do servidor e nada é apagado.',
          keyColumn: { label: 'Objeto' },
          columns: { max_rows: { label: 'Máx. de registros' } },
        },
        quota_defaults: {
          label: 'Limites de registros padrão',
          help: 'O limite dos objetos sem linha acima, conforme o tipo de dados que guardam.',
          keyColumn: { label: 'Tipo de dados' },
          columns: { max_rows: { label: 'Máx. de registros' } },
          options: { audit: 'Registros de auditoria', telemetry: 'Logs de execução e atividade', transient: 'Registros temporários', event: 'Mensagens de eventos' },
        },
        growth_alert_rows: {
          label: 'Aviso de crescimento (novos registros entre limpezas)',
          help: 'Grava um aviso no log do servidor quando uma tabela ganha mais do que essa quantidade de registros entre duas limpezas. 0 desativa.',
        },
      },
    },
  },
};
