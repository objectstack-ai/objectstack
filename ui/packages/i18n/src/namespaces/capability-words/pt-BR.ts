/**
 * Português (pt-BR) — the lazy `capability-words` namespace's catalogue.
 *
 * A PARTIAL pack: the same shape as `../../locales/pt-BR.ts`, holding only
 * the `capability.description` group, which `./index.ts` deep-merges into an
 * i18next instance when a surface that describes capabilities mounts.
 * `./index.ts` says what the namespace is, why it is lazy, and which gates
 * read this file.
 *
 * ⛔ Keep the declaration `const pt = { … }` and `export default pt`:
 * the i18n gates under `ui/scripts/` read this file by AST under that name.
 */
const pt = {
  capability: {
    description: {
      manage_users: "Criar, editar e desativar usuários em toda a plataforma.",
      manage_org_users: "Gerenciar os membros da organização de quem faz a chamada.",
      manage_metadata: "Criar e publicar objetos, visualizações, fluxos e outros metadados. Quem a possui pode alterar o que cada conjunto de permissões e cada cargo concede; por isso, conceda-a somente a pessoas que você tornaria administradoras.",
      manage_platform_settings: "Configurar as configurações globais da plataforma (e-mail, armazenamento, IA, licenciamento, …) e as páginas de configuração exclusivas da plataforma.",
      setup_access: "Entrar no aplicativo de configuração.",
      setup_write: "Salvar alterações nas páginas de configurações do locatário e da configuração, iniciar agora uma sincronização de dados e remover as linhas gravadas por uma sincronização de dados.",
      studio_access: "Entrar nas superfícies de design de metadados do App Studio.",
      manage_sharing: "Administrar o compartilhamento de registros: criar e avaliar regras de compartilhamento e gerenciar o compartilhamento de registros individuais além dos próprios.",
      view_all_audit_log: "Ler cada linha do registro de conformidade (sys_audit_log) alcançada pela permissão de registro e pelo escopo de linhas do titular, além do controle de leitura do registro pai: linhas sobre registros excluídos, sessões encerradas e registros que o titular não consegue abrir. Sob um isolamento por organização, o escopo de linhas de um leitor da organização são as linhas sobre a sua organização (tenant_id); um administrador da plataforma lê todas as linhas, incluindo as de nível de implantação. Também no modo de locatário único, em que nenhum isolamento é aplicado, as linhas de nível de implantação (sem tenant_id) são servidas apenas ao administrador da plataforma. A segurança em nível de campo continua restringindo os instantâneos de antes e depois de cada linha.",
      manage_mailboxes: "Administrar as caixas de entrada: ler o diretório de caixas e ler cada mensagem recebida espelhada e suas associações com registros na organização do titular, além dos controles de leitura de e-mail, incluindo o grupo não associado (mensagens que não corresponderam a nenhum registro). Sem essa capacidade, uma mensagem é servida apenas ao dono da sua caixa e a quem puder ler um registro associado a ela.",
      manage_connector_connections: "Conectar, reconectar e revogar a conexão da organização do titular com uma instância de conector OAuth2 e ler o seu status. Uma conexão autoriza a plataforma a chamar o fornecedor em nome da organização; nenhum token é mostrado ao titular.",
      manage_knowledge_sources: "Criar, alterar e remover fontes de conhecimento, junto com Gerenciar metadados. Uma fonte de conhecimento envia os campos que lista, de cada registro que seleciona, ao provedor de embeddings e inicia uma construção de índice que pode ser cobrada.",
    },
  },
};

export default pt;
