/**
 * 简体中文 (zh-Hans) — the lazy `capability-words` namespace's catalogue.
 *
 * A PARTIAL pack: the same shape as `../../locales/zh-Hans.ts`, holding only
 * the `capability.description` group, which `./index.ts` deep-merges into an
 * i18next instance when a surface that describes capabilities mounts.
 * `./index.ts` says what the namespace is, why it is lazy, and which gates
 * read this file.
 *
 * ⛔ Keep the declaration `const zh = { … }` and `export default zh`:
 * the i18n gates under `ui/scripts/` read this file by AST under that name.
 */
const zh = {
  capability: {
    description: {
      manage_users: '在整个平台创建、编辑和停用用户。',
      manage_org_users: '管理调用者所在组织内的成员。',
      manage_metadata: '编写并发布对象、视图、流程及其他元数据。持有人可以更改任何权限集和岗位授予的权限，请只授予您愿意设为管理员的人。',
      manage_platform_settings: '配置平台全局设置(邮件、存储、AI、许可等)以及仅平台可用的 Setup 页面。',
      setup_access: '进入 Setup 应用。',
      setup_write: '保存租户及 Setup 设置页面的更改，可立即启动数据同步，并可清除数据同步写入的行。',
      studio_access: '进入应用搭建的元数据设计界面。',
      manage_sharing: '管理记录共享:编写并评估共享规则,并管理自己记录以外的单条记录共享。',
      view_all_audit_log: '越过父记录读取门禁,读取持有人的审计日志授权与行范围所及的每一行合规审计记录(sys_audit_log):包括已删除记录、已结束会话以及持有人无法打开的记录的相关行。在组织隔离下,组织读者的行范围是有关其组织的行(tenant_id);平台管理员可读取每一行,包括部署级行。在单租户模式下同样如此:虽不强制隔离,部署级行(无 tenant_id)仍只提供给平台管理员。字段级安全仍会收窄每行的变更前后快照。',
      manage_mailboxes: '管理收件邮箱:读取邮箱目录,并越过邮件读取门禁,读取持有人所在组织内每封镜像收件及其记录关联,包括未关联池(没有匹配到任何记录的邮件)。没有此能力时,一封邮件只提供给其邮箱的所有者,以及能读取其关联记录的调用者。',
      manage_connector_connections: '连接、重新连接和撤销持有人所在组织对某个 OAuth2 连接器实例的连接,并读取其状态。连接授权平台代表组织调用供应商;持有人永远看不到任何令牌。',
      manage_knowledge_sources: '创建、修改和删除知识源,需同时持有“管理元数据”。知识源会把它列出的字段、它选中的每条记录发送给嵌入服务商,并启动一次可能计费的索引构建。',
    },
  },
};

export default zh;
