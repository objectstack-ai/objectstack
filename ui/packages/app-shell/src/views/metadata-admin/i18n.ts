// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Metadata admin i18n bundle (Phase 3f).
 *
 * Lightweight static label table for the built-in metadata types,
 * plus a tiny `t()` helper for engine UI strings.
 *
 * Why not i18next? The engine already consumes `label` from the
 * server's `/meta/types` response (which is sourced from
 * `DEFAULT_METADATA_TYPE_REGISTRY`). This bundle exists as a fallback
 * for environments without translation bundles configured, and as the
 * single source of truth for Chinese labels until the platform's
 * `setup.translation.ts` ships zh-CN coverage.
 *
 * Usage:
 *   import { translateMetadataType, t } from './i18n';
 *   translateMetadataType('view', 'zh-CN')  // → '视图'
 *   t('engine.directory.title', 'zh-CN')    // → '元数据'
 *
 * The DirectoryPage / PageShell call these to localise headings when
 * the consumer hasn't wired the global i18n provider.
 *
 * ## Typographic convention: the ellipsis is U+2026 `…`, never `...`
 *
 * Values here end (or interrupt) with the typographic ellipsis `…`, not three
 * ASCII full stops — per the maintainer-authorized consistency pass registered
 * on objectstack#6015 (2026-08-09), which objectui#3878 applied to the ten
 * locale packs in `packages/i18n/src/locales/`.
 *
 * This table is NOT one of those packs: the designer carries its own flat
 * `Record` of dotted keys with `en` and `zh` in one file, so
 * `packages/i18n/src/__tests__/ellipsis-glyph-3878.test.ts` — which scans the
 * ten packs and says so in its own header — deliberately does not reach it.
 * The convention is therefore held by this note rather than by a gate
 * (objectui#4377: generalising that pin to a second table shape was costed as
 * more machinery than the defect is worth). Follow it when adding a value; the
 * designer renders inside the console shell, so a `...` here lands on the same
 * screen as a `…` from the packs.
 *
 * ## Moving into `@object-ui/i18n` (objectstack#25922)
 *
 * The maintainer's ruling 6431032267 (Q2 = A, kept by the re-ruling
 * 6431234244) reopened the objectui#4662 carve-out: this table becomes the
 * `studio` namespace of `@object-ui/i18n` (`packages/i18n/src/namespaces/studio/`),
 * one lazy namespace carrying the existing `en` and `zh` text, every other
 * language falling back to `en`. It moved in slices, and the last one (S7)
 * deleted the engine-string table from this module: every designer string now
 * answers from the namespace alone (`lookupString`), with no call site changed.
 * `packages/i18n/README.md`, section "Scope — the Studio designer strings", is
 * the conventions-side record; keep the two in step.
 *
 * Only `en` and `zh` exist, so the other eight shipped locales render English
 * on these screens, and the pack gates do not read the namespace
 * (`scripts/check-i18n-call-site-keys.mjs` skips this module by declaration).
 * The namespace's own parity is `packages/i18n/src/__tests__/studio-namespace.test.ts`;
 * the type and domain label tables below keep theirs in
 * `ui/scripts/__tests__/check-i18n-dead-keys.test.ts`.
 */

import { resolveBuiltInLanguage, useObjectTranslation } from '@object-ui/i18n';
// The designer strings' new home. Its `en` catalogue is resident; its other
// catalogues are fetched on demand, and `useMetadataLocale()` re-renders its
// caller when one lands. ⚠️ `ui/scripts/check-i18n-dead-keys.mjs` reads the
// namespace's catalogues as this module's engine strings BECAUSE this module
// imports it: drop the import and the gates stop reading them.
import { studioString, useStudioCatalogue } from '@object-ui/i18n/namespaces/studio';
import { isZhLocale } from './schema-field-label.js';
import { celRefusalText, type CelRefusalRow } from './celRefusalWords.js';
// Type-only (erased at build): the overlay-scope and lock-state label tables
// below are keyed by their producer's own union rather than by hand — see
// `LAYER_SCOPE_ZH` and `LOCK_STATE_ZH`.
import type {
  MetadataAuditEntry,
  MetadataOverlayScope,
} from '@object-ui/data-objectstack';

/**
 * The designer locale. `'zh-Hant'` is a Traditional Chinese session: Studio
 * reads and writes the Traditional entry of an inline label in it, and its
 * chrome strings fall back to the namespace's `zh` (Simplified) catalogue,
 * which is the only Chinese one it ships (`resolveStudioLanguage`). Compare a
 * value with `isZhLocale`, never `=== 'zh-CN'`, when the question is "Chinese
 * chrome?".
 */
export type SupportedLocale = 'en-US' | 'zh-CN' | 'zh-Hant';

const TYPE_LABELS_EN: Record<string, string> = {
  // Data
  object: 'Object',
  field: 'Field',
  trigger: 'Trigger',
  validation: 'Validation Rule',
  hook: 'Hook',
  // UI
  view: 'View',
  page: 'Page',
  dashboard: 'Dashboard',
  app: 'Application',
  action: 'Action',
  report: 'Report',
  // Automation
  flow: 'Flow',
  // ADR-0020: `workflow` retired as a metadata type.
  approval: 'Approval Process',
  // System
  datasource: 'Datasource',
  translation: 'Translation',
  router: 'Router',
  function: 'Function',
  service: 'Service',
  email_template: 'Email Template',
  book: 'Documentation Book',
  doc: 'Documentation',
  // Security — ADR-0090: profile removed (D2), role renamed to position (D3).
  permission: 'Permission Set',
  position: 'Position',
  // AI
  agent: 'AI Agent',
  tool: 'AI Tool',
  skill: 'AI Skill',
  // Platform
  package: 'Package',
  data: 'Dataset',
  job: 'Background Job',
  // New in spec 7.1 — externally surfaced metadata types that did not
  // ship with a human-readable label in the framework registry.
  api: 'API Endpoint',
  connector: 'Connector',
  mapping: 'Field Mapping',
  policy: 'Policy',
  webhook: 'Webhook',
  theme: 'Theme',
  sharing_rule: 'Sharing Rule',
  analytics_cube: 'Analytics Cube',
  picklist: 'Picklist',
};

const TYPE_LABELS_ZH: Record<string, string> = {
  object: '对象',
  field: '字段',
  trigger: '触发器',
  validation: '校验规则',
  hook: '钩子',
  view: '视图',
  page: '页面',
  dashboard: '仪表盘',
  app: '应用',
  action: '操作',
  report: '报表',
  flow: '流程',
  // ADR-0020: `workflow` 已不再是独立元数据类型。
  approval: '审批流程',
  datasource: '数据源',
  translation: '翻译',
  router: '路由',
  function: '函数',
  service: '服务',
  email_template: '邮件模板',
  book: '文档手册',
  doc: '文档',
  permission: '权限集',
  position: '岗位',
  agent: 'AI 智能体',
  tool: 'AI 工具',
  skill: 'AI 技能',
  package: '包',
  data: '数据集',
  job: '后台任务',
  // New in spec 7.1.
  api: 'API 端点',
  connector: '连接器',
  mapping: '字段映射',
  policy: '策略',
  webhook: 'Webhook 回调',
  theme: '主题',
  sharing_rule: '共享规则',
  analytics_cube: '分析立方体',
  picklist: '选项列表',
};

/**
 * The name of a registered type that has no row in the two tables above, for a
 * caller that holds no served label (objectstack#42654): the Delete package
 * dialog counts a package's items by type and read `position_extension` there.
 *
 * It answers only after the caller's own label: `/meta/types` serves these
 * types' labels in the reader's language, and a row here covers English and
 * Chinese alone. `position_extension` and `permission_extension` are what Setup
 * calls an adjustment (`upgradeNoticesCopy.ts`, `permissionSetsCopy.ts`).
 * `packageDeleteTypeNames-42654.test.tsx` holds that every registered type has
 * a name in one of the three tables.
 */
const UNSERVED_TYPE_LABELS: Record<string, { en: string; zh: string }> = {
  object_extension: { en: 'Object Extension', zh: '对象扩展' },
  picklist_extension: { en: 'Picklist Extension', zh: '选项列表扩展' },
  seed: { en: 'Seed Data', zh: '种子数据' },
  form: { en: 'Form', zh: '表单' },
  dataset: { en: 'Dataset', zh: '数据集' },
  external_catalog: { en: 'External Catalog', zh: '外部目录' },
  position_extension: { en: 'Position Adjustment', zh: '岗位调整' },
  permission_extension: { en: 'Permission Set Adjustment', zh: '权限集调整' },
  capability: { en: 'Capability', zh: '能力' },
  queue: { en: 'Queue', zh: '队列' },
  assignment_rule: { en: 'Assignment Rule', zh: '分配规则' },
  ai_context: { en: 'AI Context Pack', zh: 'AI 上下文包' },
  knowledge_source: { en: 'Knowledge Source', zh: '知识源' },
};

/**
 * The group name each registered metadata `domain` is drawn with, everywhere a
 * domain is named: the Studio menu, the All metadata directory's headings and
 * chips, and the domain badge on a type or item page (Setup's datasource pages
 * included). `system` is Platform / 平台 and `security` is Access / 访问, the
 * names objectstack ADR-0084 (amended 2026-11-24) gives those two groups.
 */
const DOMAIN_LABELS_EN: Record<string, string> = {
  data: 'Data',
  ui: 'UI',
  automation: 'Automation',
  ai: 'AI',
  system: 'Platform',
  platform: 'Platform',
  identity: 'Identity',
  security: 'Access',
  other: 'Other',
};

const DOMAIN_LABELS_ZH: Record<string, string> = {
  data: '数据',
  ui: '界面',
  automation: '自动化',
  ai: 'AI',
  system: '平台',
  platform: '平台',
  identity: '身份',
  security: '访问',
  other: '其他',
};

// `isZhLocale` and the raw schema-field labels live in the leaf
// `./schema-field-label.ts`; re-exported here so every existing import keeps working.
export { isZhLocale, translateSchemaFieldLabel, translateSchemaFieldHelp } from './schema-field-label.js';

/** zh-CN overrides for one objectList column: label, help, prose placeholder, option labels, and a nested list's own columns. */
export interface FlowColumnZh {
  label?: string;
  help?: string;
  placeholder?: string;
  opts?: Record<string, string>;
  cols?: Record<string, FlowColumnZh>;
}

/** zh-CN overrides for one flow-node config field. English is the fallback. */
interface FlowFieldZh {
  label?: string;
  help?: string;
  /** objectstack#34818 — a PROSE placeholder only; example literals stay English. */
  placeholder?: string;
  /** The field's `unsetNotice` (objectui#11054). */
  unsetNotice?: string;
  /** select option value → zh label. */
  opts?: Record<string, string>;
  /** objectList column key → zh label (+ help, prose placeholder, nested option labels). */
  cols?: Record<string, FlowColumnZh>;
}

/**
 * zh-CN translations for the flow node inspector's config fields, keyed by the
 * canonical node type then the field `id`. Consumed by
 * `localizeFlowFields` (flow-node-config) at render, which overlays these onto
 * the English field table AND the engine-published `configSchema` fields (they
 * share field ids for built-in nodes). Any field/option absent here falls back
 * to its English label, so plugin nodes stay readable. Placeholders (example
 * literals like cron strings / URLs) are intentionally left in English.
 */
/**
 * The approver row's columns, shared by an approval's `approvers` and its
 * `fallbackApprovers` (the same `ApprovalNodeApproverSchema`). objectstack#34818:
 * the column help the server serves (the spec's descriptions) read English in
 * the zh panel; each is said here in the admin's words.
 */
const APPROVER_COLS_ZH: NonNullable<FlowFieldZh['cols']> = {
  type: {
    label: '类型',
    help:
      '这一步如何找到审批人。尽量选组织里的角色(上级、岗位、部门、团队),不要选某个具体的人 —— 人可能离职,换一个环境也可能不存在。' +
      '「上级」要等管理员在用户目录里登记了每个人的上级才能找到人;在此之前找不到任何人,请求按本节点「没有解析出审批人时」的设置处理。' +
      '「平台管理员」只用于部署自带的打包流程,这里保存的流程不能使用。',
    opts: {
      user: '用户',
      position: '岗位',
      org_membership_level: '组织成员(所有者 / 管理员 / 成员)',
      team: '团队',
      department: '部门',
      manager: '上级',
      field: '字段',
      queue: '队列',
      expression: '表达式(CEL)',
      platform_admin: '平台管理员',
    },
  },
  value: {
    label: '值',
    help:
      '按所选类型填写具体是谁:用户、成员级别、岗位、团队、部门或队列,或保存审批人的记录字段。「上级」留空。' +
      '「表达式」是高级用法:写一个算出审批人的公式,可以引用当前记录的字段(写作 `current.字段名`,如 `current.owner_id` 是记录的负责人)、' +
      '提交审批时的记录(`trigger.字段名`)和前面步骤的结果(`vars.步骤名.结果名`)。输入框会列出可引用的内容。',
    placeholder: '按“类型”填写:用户、组织成员级别、岗位、团队、部门或字段',
  },
  resolveAs: {
    label: '解析为',
    help: '仅用于「表达式」:表达式的结果代表什么。默认每个结果是一个人;选部门、岗位或团队,则其全部成员都是审批人。',
    opts: {
      user: '用户 ID(默认)',
      department: '部门 ID → 部门成员',
      position: '岗位名称 → 任职人员',
      team: '团队 ID → 团队成员',
    },
  },
  group: {
    label: '分组',
    help: '分组会签的组名:同名的审批人为一组,这一步需要每一组都通过(如「法务」「财务」)。仅在审批方式为「分组会签」时读取。',
    placeholder: '如 法务 / 财务 —— 用于分组会签',
  },
  organization: {
    label: '所属组织',
    help:
      '这一项已停用:审批人只在请求所在的组织里查找。请清空它,再确认「类型」和「值」指向这个组织里的人。' +
      '要让集团的人审批某家公司的请求,请把各公司建成同一个组织下的业务单元,再把集团的岗位填为审批人。',
  },
};

const FLOW_FIELD_ZH: Record<string, Record<string, FlowFieldZh>> = {
  start: {
    triggerType: {
      label: '触发方式',
      help: '流程何时启动。记录触发在数据变更时触发;定时触发按计划(cron、间隔或指定时间)触发。',
      opts: {
        'record-after-create': '记录创建后',
        'record-after-update': '记录更新后',
        'record-after-write': '记录创建或更新后',
        'record-before-update': '记录更新前',
        'record-after-delete': '记录删除后',
        schedule: '定时',
        time_relative: '相对时间(日期扫描)',
        manual: '手动 / 自动启动',
        api: 'Webhook / API',
      },
    },
    // objectui#11054 — the inbound hook's per-flow secret (write-only).
    secret: {
      label: '密钥',
      help: '入站 hook 用来校验每一次请求的流程级密钥。只写不读:已保存的密钥不会在此显示,留空即保持不变。',
      unsetNotice: '未输入密钥。API 触发的流程若开始节点没有密钥,会被拒绝。此流程已保存的密钥在留空时保持不变。',
    },
    objectName: { label: '对象', help: '其记录变更会启动此流程的对象。' },
    condition: {
      label: '进入条件',
      help: '公式 —— 仅当其为 true 时流程才运行(相对时间扫描时对每条匹配记录做门控)。留空则每次事件都运行。',
    },
    'schedule.expression': {
      label: 'Cron 表达式',
      help: 'Cron 表达式 —— 流程运行的时刻。相对时间扫描留空默认每日。',
    },
    'timeRelative.object': { label: '扫描对象', help: '每次运行被扫描的对象。' },
    'timeRelative.dateField': { label: '日期字段', help: '与今天比较的日期 / 日期时间字段。' },
    'timeRelative.withinDays': {
      label: '天数范围内',
      help: '范围模式:当日期在今天前后 N 天内时触发(负值 = 逾期回溯)。若用偏移天数则留空。',
    },
    'timeRelative.offsetDays': {
      label: '偏移天数',
      help: '偏移模式:当日期恰好等于今天 + 各偏移量时触发(如 60、30、7)。若用天数范围则留空。',
    },
    'timeRelative.filter': { label: '附加筛选', help: '与日期窗口做 AND 的可选筛选(如 status = active)。' },
    'timeRelative.maxRecords': { label: '每次最多记录数', help: '每次扫描启动的记录数上限(默认 1000)。' },
    criteria: { label: '进入条件(旧)', help: '旧字段 —— 建议使用“进入条件”(condition)。' },
  },
  end: {
    outcome: {
      label: '结果',
      help: '运行在此处如何结束。“已完成”是普通终态,也是省略该键时的取值。“已拒绝”把拒绝记为一等结果 —— 它是一次成功的评估,只是结论为否 —— 并要求在下方字段中给出拒绝理由 message({{ }} 模板)。',
      opts: { completed: '已完成', refused: '已拒绝' },
    },
    // objectui#9336 —— 仅在“结果”选为“已拒绝”时出现(见 flow-node-config 的
    // `showWhen`);契约两个方向都校验:已拒绝必须有 message,已完成则拒收它。
    message: {
      label: '拒绝原因',
      help: '当结果为“已拒绝”时必填;结果为“已完成”时则被拒收 —— 已完成的结束节点不渲染任何文本,该键会成为静默的空操作。支持 {{ }} 模板(如 {{ record.name }}),与屏幕节点的“描述”一致。',
    },
    // objectui#9335 — an `outputVariable` overlay lived here and went with the
    // descriptor it localized: `EndConfigSchema` refuses that key by name, so
    // the end group no longer offers a field for it (see flow-node-config).
  },
  decision: {
    conditions: {
      label: '分支',
      help: '每个分支包含标签、公式和目标节点。公式为 “true” 的分支即默认 / else 路径。选择目标会接线该分支的出边(创建或更新),清空则断开该边。',
      cols: {
        label: {
          label: '标签',
          help: '分支的标签;成立的分支沿同名标签的出边继续(都不成立时走标为默认、或标签为 default 的出边)。',
          placeholder: '如 有商机',
        },
        expression: { label: '公式', help: '决定是否走这个分支的公式(不加 {{ }})。' },
        target: { label: '目标节点', placeholder: '下一个节点' },
      },
    },
    condition: { label: '单一条件', help: '旧的单分支条件(公式)。建议使用上方“分支”;每条边的条件也可写在出边上。' },
    // objectstack#34818 — was English in the zh panel.
    mode: {
      label: '分支方式',
      help: '按出边条件分支时:「只走一条」按连线顺序只走第一条成立的连线(不设置即为此方式);「走所有成立的」走每一条成立的连线。都不成立时走默认连线。不能与上方“分支”同时使用。',
      opts: { exclusive: '只走一条', inclusive: '走所有成立的' },
    },
  },
  assignment: {
    assignments: { label: '赋值', help: '设置变量:每个键为一个变量,值为公式或字面量。' },
  },
  loop: {
    collection: {
      label: '集合',
      help: '要遍历的列表:求值为列表的公式(如 leadList),或以 JSON 数组写出的各项。没有循环体区域的循环改为读取列表变量的裸名称。',
    },
    iteratorVariable: { label: '当前项变量', help: '存放当前项的循环变量。' },
    indexVariable: { label: '索引变量', help: '存放当前索引的可选循环变量。' },
    maxIterations: { label: '最大迭代次数' },
  },
  map: {
    collection: { label: '集合', help: '要逐项处理的列表:求值为列表的公式(如 items),或以 JSON 数组写出的各项。' },
    flowName: { label: '每项子流程', help: '为每一项运行的子流程 —— 它可以暂停(如审批)。' },
    iteratorVariable: { label: '当前项变量' },
    itemObject: { label: '项对象', help: '当项为记录时,按项的 id 取该对象中已保存的行,作为子流程的记录。不填则每项只是数据,子流程没有记录。' },
    outputVariable: { label: '输出变量', help: '各项子流程的输出,按顺序收集。' },
  },
  create_record: {
    objectName: { label: '对象' },
    collection: {
      label: '按列表逐项创建',
      help: '留空则只创建一条记录。填写列表后,每一项创建一条记录,最多 10,000 条:求值为列表的公式(如 people),或以 JSON 数组写出的各项。',
    },
    iteratorVariable: { label: '当前项变量', help: '填写列表后:在下方字段值中引用当前项的名称(留空为 item)。' },
    indexVariable: { label: '索引变量', help: '填写列表后:在下方字段值中引用当前位置(从 0 开始)的可选名称。' },
    fields: { label: '字段值', help: '写入新记录的字段值。填写列表后,每一项各计算一次。' },
    outputVariable: {
      label: '输出变量',
      help: '存放创建的记录。填写列表后,存放 total(总数)、created(已创建)、refused(被拒绝)、ids 和 refusals(拒绝原因)。',
    },
  },
  update_record: {
    objectName: { label: '对象' },
    filter: { label: '筛选', help: '标识待更新记录的字段 / 值对。每个值是字面量,或公式(如 id 一栏用公式指向触发记录)。' },
    fields: { label: '字段值', help: '要写入的字段值。' },
    multi: {
      label: '更新所有匹配的记录',
      help: '声明批量更新:更新筛选匹配到的每一条记录。关闭(默认)时,筛选必须按 id 指向一条记录 —— 没有开启这一项的按条件更新会被数据引擎拒绝。',
    },
  },
  delete_record: {
    objectName: { label: '对象' },
    filter: { label: '筛选', help: '标识待删除记录的字段 / 值对。每个值是字面量,或公式。' },
  },
  get_record: {
    objectName: { label: '对象' },
    filter: { label: '筛选', help: '待匹配的字段 / 值对(如 status → active)。每个值是字面量,或公式。像 {"$ne": null} 这样的运算符值会被保留。' },
    sort: {
      label: '排序',
      help: '读取记录的顺序,先排序再按数量上限截取;后面的行只在前面的行相同时起作用。留空则没有固定顺序。',
      cols: {
        field: { label: '字段' },
        order: { label: '方向', help: '留空则为升序。', opts: { asc: '升序', desc: '降序' } },
      },
    },
    limit: { label: '数量上限' },
    outputVariable: { label: '输出变量' },
  },
  http: {
    method: { label: '方法' },
    url: { label: 'URL', help: '请求 URL。会渲染 {{ }} 占位。' },
    headers: { label: '请求头', help: '请求头(如 Authorization、Content-Type)。每个值都会渲染 {{ }} 占位。' },
    body: { label: '请求体', help: '请求负载:按原样发送的 JSON,或求值为负载的公式。' },
    // objectui#11968 — no `outputVariable` overlay: the `http` contract declares
    // no such key, so neither form offers a field for it.
    durable: { label: '持久化(异步)', help: '通过持久化队列即发即忘(异步投递)。' },
    signingSecret: { label: '签名密钥', help: 'HMAC-SHA256 密钥 → 写入 X-Objectstack 签名请求头。' },
    timeoutMs: { label: '超时(毫秒)' },
  },
  script: {
    actionType: {
      label: '动作类型',
      help: '本步骤如何运行。“调用函数”会调用已注册的函数 —— 真正执行逻辑的路径。',
      opts: { invoke_function: '调用函数', email: '邮件', slack: 'Slack' },
    },
    body: {
      label: '脚本',
      help: '在服务器沙箱中运行的 JavaScript。用 ctx.input 读取下面的“输入”,返回值就是本步骤的结果。脚本不读写记录:请用它前后的记录步骤来读写。',
    },
    function: { label: '函数', help: '不写脚本时使用:应用代码经 defineStack({ functions }) 注册的函数。一个步骤只能有脚本或函数其中之一。' },
    inputs: { label: '输入', help: '脚本用 ctx.input 读取、或传给函数的值。每个值是字面量,或按流程变量求值的公式。' },
    outputVariable: { label: '输出变量', help: '绑定返回值的流程变量,供后续步骤使用。' },
    template: { label: '模板', help: '消息模板 id。' },
    recipients: { label: '收件人', help: '每行一个收件人(用户 id、字段引用或地址)。' },
    variables: { label: '模板变量', help: '注入模板的值。' },
    script: {
      label: '代码(不执行)',
      help: '已停用的旧写法,从未执行过。请把逻辑移到“脚本”,或移入已注册的函数。',
    },
    timeoutMs: { label: '超时(毫秒)' },
  },
  screen: {
    title: { label: '标题', help: '显示在页面上方的标题。' },
    description: { label: '描述', help: '正文文本。会渲染 {{ }} 占位(如 {{ approval_path }})。' },
    fields: {
      label: '字段',
      help: '此页面收集的输入字段。留空则为纯消息页面。',
      cols: {
        name: { label: '名称' },
        label: { label: '标签' },
        type: {
          label: '类型',
          help: '用户填写什么。留空则为单行文本框。',
          // The words the object designer uses for the same field types.
          opts: {
            text: '单行文本',
            textarea: '多行文本',
            email: '邮箱',
            url: '网址',
            phone: '电话',
            number: '数字',
            currency: '货币',
            percent: '百分比',
            date: '日期',
            datetime: '日期时间',
            boolean: '复选框',
            select: '下拉选择',
            lookup: '查找关系',
            file: '文件',
            record_link: '记录链接(只读)',
          },
        },
        required: { label: '必填' },
        options: {
          label: '选项',
          help: '「下拉选择」字段的可选项。',
          cols: {
            value: { label: '值', help: '保存的值。' },
            label: { label: '显示名' },
          },
        },
        defaultValue: { label: '默认值', help: '预填的值:字面量,或显示页面时求值的公式。' },
        placeholder: { label: '占位符' },
        min: { label: '最小值', help: '允许的最小值(数字类字段)。提交时检查。' },
        max: { label: '最大值', help: '允许的最大值(数字类字段)。提交时检查。' },
        inlineHelpText: { label: '帮助文本', help: '显示在输入框下方。与占位符不同,用户输入后仍然可见。' },
        reference: { label: '目标对象', help: '「查找关系」从这个对象的记录里选;「记录链接」指向这个对象的记录。两种类型都必填。' },
        visibleWhen: { label: '显示条件' },
      },
    },
    waitForInput: {
      label: '停下来等用户确认',
      help: '默认开启。关闭后，只有文字的页面会直接跳过，用户看不到。',
    },
    objectName: { label: '对象表单', help: '渲染该对象完整的新建 / 编辑表单(含主从),而非扁平字段列表。' },
    idVariable: { label: '保存记录变量', help: '仅对象表单:绑定到已保存记录 id 的变量,供后续步骤使用。' },
    mode: { label: '表单模式', help: '仅对象表单。', opts: { create: '新建', edit: '编辑' } },
    defaults: { label: '表单默认值', help: '仅对象表单:预填值。每个值是字面量,或公式(如 account → 以公式写的 account_id)。' },
  },
  approval: {
    approvers: {
      label: '审批人',
      help: '谁可以处理此步骤。插入审批节点时会自带「通过」和「驳回」两条连线;请保留这两条,缺任一条时「问题」页签会提示。',
      cols: APPROVER_COLS_ZH,
    },
    behavior: {
      label: '审批方式',
      help: '多个审批人如何组合。任何一个驳回在所有模式下都是否决。',
      opts: {
        first_response: '首个响应生效',
        unanimous: '全员通过',
        quorum: '法定人数(N 选 M)',
        per_group: '分组会签(每组签核)',
      },
    },
    minApprovals: { label: '最少审批数', help: '所需审批数 —— 「法定人数」方式下为总数,「分组会签」方式下为每组的数量。服务端会做钳制以防死锁。' },
    lockRecord: { label: '锁定记录', help: '此节点待处理期间锁定触发记录,禁止编辑。' },
    restorePriorValues: {
      label: '恢复提交前的值',
      help: '此步骤的请求被驳回、撤回或被放弃时,把记录恢复为触发审批的那次保存之前的值。只有由修改记录触发的审批才有可恢复的值。',
    },
    outcomeNotice: {
      label: '由谁通知提交人审批结果',
      help:
        '默认由平台通知,站内信和邮件都会发。如果这个流程自己会通知提交人,请选择由流程通知,避免同一个结果收到两次。' +
        '选了以后,平台不再发这个结果的通知,也不会检查流程是否真的发出了通知。以最后作出决定的那个审批步骤的设置为准。',
      opts: {
        platform: '平台(默认)',
        flow: '此流程',
        flow_on_approve: '通过时由此流程,驳回时由平台',
        flow_on_reject: '驳回时由此流程,通过时由平台',
      },
    },
    recallBy: {
      label: '谁可以撤回审批请求',
      help:
        '管理员随时可以撤回等待中的请求。如果提交人不在时需要由同事放开这条记录,请选择能编辑该记录的人。' +
        '撤回后,记录会恢复到发起审批的那次保存之前的值,并会通知提交人。已退回修改的请求只能由提交人撤回。',
      opts: {
        submitter: '仅提交人(默认)',
        record_editors: '提交人和所有能编辑该记录的人',
      },
    },
    approvalStatusField: {
      label: '状态字段',
      help: '将请求状态(待审 / 通过 / 驳回)镜像到的业务对象字段。应为只读。',
    },
    'escalation.enabled': { label: 'SLA 升级', help: '在超时内未做决策时升级。' },
    'escalation.timeoutHours': {
      label: '超时(小时)',
      help: '请求从提交起最多等多少小时后执行升级。小时怎么算由「计时方式」决定:按自然小时(默认)时夜间、周末和节假日都算在内,周五 17:00 发起、设为 4 小时的请求会在当天 21:00 升级;按工作时间时只计算工作日历中的工作时段。',
    },
    'escalation.clock': {
      label: '计时方式',
      help: '自然小时把夜间、周末和节假日都算在内;工作时间只计算工作日历中的工作时段。',
      opts: { wall_clock: '自然小时', working_time: '工作时间' },
    },
    'escalation.calendar': {
      label: '工作日历',
      help: '用来计算工作时间的工作日历编码。留空则使用组织的默认日历。',
      placeholder: '组织默认日历',
    },
    'escalation.action': {
      label: '超时动作',
      help: '超过期限后怎么办:改派给其他人、自动通过、自动驳回,或通知某人(默认)。',
      opts: { notify: '通知', reassign: '改派', auto_approve: '自动通过', auto_reject: '自动驳回' },
    },
    'escalation.escalateTo': {
      label: '升级至',
      help: '超过期限后由谁接手或接到通知:通常是一个岗位,也可以是具体的人。填写岗位名称或 position:<名称>、用户 ID 或邮箱。不接受 team:、department:、org_membership_level: 或 role: 这类地址,因为没有审批人以它们的身份处理。',
      placeholder: '岗位名称或用户 ID',
    },
    'escalation.notifySubmitter': { label: '通知提交人', help: '升级时通知提交请求的人。' },
    maxRevisions: {
      label: '最多退回次数',
      help: '请求自动驳回前的最多退回修订次数(0 表示禁用退回)。需要一条审批分支为「退回修改」的出边才生效。',
    },
    // objectstack#34818 — was English in the zh panel.
    onEmptyApprovers: {
      label: '没有解析出审批人时',
      help: '进入节点时解析出的审批人为空怎么办。「自动通过」会让记录直接放行,请确认确实需要再选。',
      opts: {
        admin_rescue: '等待管理员接手(默认)',
        fail: '节点失败(配置有误)',
        auto_approve: '自动通过(直接放行!)',
        fallback: '交给备用审批人',
      },
    },
    excludeSubmitter: {
      label: '排除提交人',
      help:
        '防止自己审批自己的请求:开启后,不论审批人是怎样找到的,提交人都会从这一步的审批人中去掉。' +
        '去掉后如果没人了,请求按「没有解析出审批人时」的设置处理(默认交给组织管理员,或交给你指定的备用审批人),绝不会自动通过,审批记录会写明原因。' +
        '因此不能与「自动通过」同时选择。默认关闭。',
    },
    excludeUsersInFields: {
      label: '排除这些字段中的人',
      help:
        '不让更多的人审批这一步:请求发起时,记录的这些字段里是谁(例如创建人),谁就会从审批人中去掉,不论审批人是怎样找到的。' +
        '每一项填写一个用户字段的名称,例如 created_by。要求的批准人数不变:剩下的人不够时,由「没有解析出审批人时」的设置决定谁来代替他们。' +
        '因此不能与「自动通过」同时选择。请把这些字段设为要排除的人不能修改。',
    },
    fallbackApprovers: {
      label: '备用审批人',
      help: '这一步找不到其他审批人时,由这些人决定。仅在「没有解析出审批人时」选择「交给备用审批人」时读取。',
      cols: APPROVER_COLS_ZH,
    },
  },
  wait: {
    'waitEventConfig.eventType': {
      label: '等待类型',
      opts: { timer: '定时器', signal: '信号', webhook: 'Webhook', manual: '手动', condition: '条件' },
    },
    'waitEventConfig.timerDuration': { label: '时长', help: 'ISO 8601 时长(如 PT1H、P3D)。' },
    'waitEventConfig.signalName': { label: '信号名称' },
    // `waitEventConfig.timeoutMs` / `.onTimeout` 的覆盖随字段一并移除(#3101):
    // 两个键在 spec 17.0.0-rc.1 已是墓碑,表单不再提供授权入口。
  },
  subflow: {
    flowName: { label: '流程' },
    input: { label: '输入映射', help: '传给子流程输入变量的值。每个值是字面量,或在本流程中求值的公式。' },
    outputVariable: { label: '输出变量' },
    timeoutMs: { label: '超时(毫秒)' },
  },
  connector_action: {
    // Client field ids carry the `connectorConfig.` block prefix; the engine's
    // published configSchema uses flat ids — cover both so on/offline match.
    'connectorConfig.connectorId': { label: '连接器' },
    'connectorConfig.actionId': { label: '动作' },
    'connectorConfig.input': { label: '输入', help: '连接器动作的映射输入。' },
    connectorId: { label: '连接器', help: '已注册的连接器名称。' },
    actionId: { label: '动作', help: '连接器声明的动作标识。' },
    input: { label: '输入', help: '连接器动作的映射输入。' },
    timeoutMs: { label: '超时(毫秒)' },
  },
  try_catch: {
    errorVariable: { label: '错误变量', help: '在 catch 区域内绑定所捕获错误的变量。' },
    retry: { label: '重试' },
  },
  // notify's offline table and the engine-published configSchema share these
  // field ids, so one overlay localizes both forms.
  notify: {
    recipients: { label: '收件人', help: '接收通知的人：触发记录的某个字段、用户、团队、岗位或邮箱地址。至少需要一个。' },
    withinRecordCompany: {
      label: '只给记录所属公司的人',
      help: '仅在收件人全部是岗位时可用。只通知任职范围覆盖该记录所属公司的岗位人员：在这家公司或它的部门任职，或在它的上级任职。记录取这条通知链接到的记录，没有写链接时取启动流程的记录；两者都没有时这一步失败。没有所属公司的记录只通知集团顶层的岗位人员。公司不足两家时不起作用。',
    },
    // objectstack#36746 — the author's words: no key aliases, no literal defaults.
    title: { label: '标题', help: '收件人看到的通知标题。必填。' },
    message: { label: '内容', help: '显示在标题下方的正文。', placeholder: '可以插入记录里的值，例如 {{ record.name }}' },
    channels: { label: '渠道', help: '通知送达的地方：站内信、邮件或推送。不填时只发站内信。' },
    topic: { label: '通知类别', help: '这类通知属于哪一类。收件人可以在通知设置里按类别开关通知。不填时归入通用通知。' },
    severity: { label: '级别', help: '通知的重要程度。', opts: { info: '一般', warning: '警告', critical: '紧急' } },
    sourceObject: { label: '来源对象', help: '点开通知时打开哪个对象的记录。需与来源记录一起填写。' },
    sourceId: { label: '来源记录', help: '通知链接到的记录 id(需配合来源对象):以文本写出的 id,或公式(如 record.id)。' },
    actorId: { label: '触发用户', help: '记在这条通知上的发起人。一般不用填写。' },
    // objectui#11968 — keyed `actionUrl`, the key the contract declares and both
    // forms now write; the `url` spelling is the converted alias.
    actionUrl: { label: '链接 URL', help: '显式的点击跳转 URL;覆盖默认值。会渲染 {{ }} 占位。' },
    dedupKey: {
      label: '防重复标识',
      help: '避免这一步重复发送同一条通知：以后运行时，这里得出的内容相同就不再发送，收件人变了也一样。请写上能区分新通知的内容，例如日期或状态。不填则每次运行都发送。',
    },
    payload: { label: '附加数据', help: '随通知一起保存的额外数据，供模板使用。一般不用填写。' },
    // The engine-published descriptor's `template` / `templateData` carry no
    // title and a developer-length description; these rows say what the author
    // decides.
    template: {
      label: '邮件模板',
      help: '要发送的邮件模板名称。按每位收件人自己的语言选取模板内容（未设置时用部署默认语言）。与内联的标题/内容二选一。',
    },
    templateData: {
      label: '模板数据',
      help: '填入模板 {{变量}} 占位的值：每个值是字面量，或每次运行时求值的公式。只能与邮件模板一起使用。',
    },
  },
  // The engine-published `save_notice` descriptor's one field.
  save_notice: {
    message: {
      label: '提示内容',
      help: '保存记录的人看到的那句话，可使用 {{ }} 占位（如：已将 {{ record.name }} 提交给你的经理审批）。只用于由记录创建或更新启动的流程，并且要放在任何会暂停运行的节点之前。',
    },
  },
  // The engine-published `approval_reassign` descriptor's fields.
  approval_reassign: {
    to: { label: '新审批人', help: '用户 ID、邮箱或 position:岗位名称，也可用公式，例如 record.approver。' },
    from: { label: '原审批人', help: '把谁的审批交出去，可用公式。只有一个人在等待时可不填。' },
    objectName: { label: '对象', help: '记录所属的对象。不填时使用流程所在的对象。' },
    recordId: { label: '记录', help: '改派哪条记录的审批，可用公式。不填时使用启动流程的记录。' },
    comment: { label: '备注', help: '写入审批历史，可用公式。' },
  },
  boundary_event: {
    'boundaryConfig.attachedToNodeId': { label: '附加到', help: '此边界事件所监视的宿主节点。' },
    'boundaryConfig.eventType': {
      label: '事件类型',
      opts: { error: '错误', timer: '定时器', signal: '信号', cancel: '取消' },
    },
    'boundaryConfig.interrupting': { label: '中断', help: '此事件触发时取消宿主活动。' },
    'boundaryConfig.errorCode': { label: '错误码' },
    'boundaryConfig.timerDuration': { label: '时长' },
    'boundaryConfig.signalName': { label: '信号名称' },
  },
  legacy_action: {
    action: { label: '动作' },
    objectName: { label: '对象' },
    recordId: { label: '记录' },
    params: { label: '参数', help: '动作输入。值会自动定型:3 → 数字,true → 布尔。' },
    fields: { label: '字段值' },
    outputVariable: { label: '输出变量' },
  },
};

/** zh-CN overrides for a flow config field, or `undefined` for an unknown one. */
export function flowFieldZh(type: string, id: string): FlowFieldZh | undefined {
  return FLOW_FIELD_ZH[type]?.[id];
}

function pickTable(
  locale: SupportedLocale | string | undefined,
): { types: Record<string, string>; domains: Record<string, string> } {
  const lower = (locale ?? '').toLowerCase();
  if (lower.startsWith('zh')) {
    return { types: TYPE_LABELS_ZH, domains: DOMAIN_LABELS_ZH };
  }
  return { types: TYPE_LABELS_EN, domains: DOMAIN_LABELS_EN };
}

/**
 * The value of one designer string, from the `studio` namespace in
 * `@object-ui/i18n` (objectstack#25922, ruling 6431032267 Q2 = A), which holds
 * every row this module's own table used to.
 *
 * The namespace answers a language it has no catalogue for, and a catalogue
 * still being fetched, from its `en` catalogue; a zh-only row (a flow node
 * label, an enum value, a package form help text) is `undefined` outside zh.
 */
function lookupString(key: string, locale: SupportedLocale | string | undefined): string | undefined {
  return studioString(key, locale);
}

export function translateMetadataType(
  type: string,
  locale?: SupportedLocale | string,
  fallback?: string,
): string {
  // Prefer locale table when the locale has a translation for this type.
  // This ensures Chinese labels win over the English `label` baked into
  // the server's metadata registry (which would otherwise show "Field"
  // even when the user's locale is zh-CN).
  const localized = pickTable(locale).types[type];
  if (localized) return localized;
  // Fall back to the caller-supplied label (typically the server's). The raw
  // type id is not a label: callers pass it when the served entry has none.
  if (fallback !== undefined && fallback !== type) return fallback;
  const unserved = UNSERVED_TYPE_LABELS[type];
  if (unserved) return isZhLocale(locale) ? unserved.zh : unserved.en;
  return type;
}

export function translateMetadataDomain(
  domain: string,
  locale?: SupportedLocale | string,
): string {
  return pickTable(locale).domains[domain] ?? domain;
}

/**
 * Localized display label for a flow node type (palette + node cards).
 *
 * Mirrors {@link translateMetadataType}: the locale table wins for built-in
 * node types (so they read Chinese under zh-CN), while the caller-supplied
 * `fallback` — typically the engine descriptor's server-authoritative `name`,
 * or the hardcoded NODE_PALETTE label offline — covers plugin / unknown types
 * and the English locale (whose table intentionally carries no `flowNode.*`
 * keys, keeping the server descriptor authoritative in English). The
 * `engine.flowNode.*` rows are resolved by translateNodeLabel/Hint through
 * `lookupString`, so they answer from the `studio` namespace's `zh` catalogue
 * (objectstack#25922).
 */
export function translateNodeLabel(
  type: string,
  locale?: SupportedLocale | string,
  fallback?: string,
): string {
  const localized = lookupString(`engine.flowNode.${type}.label`, locale);
  if (localized) return localized;
  return fallback ?? type;
}

/** Localized one-line hint for a flow node type. See {@link translateNodeLabel}. */
export function translateNodeHint(
  type: string,
  locale?: SupportedLocale | string,
  fallback?: string,
): string | undefined {
  const localized = lookupString(`engine.flowNode.${type}.hint`, locale);
  if (localized) return localized;
  return fallback;
}

/**
 * zh-CN labels for the flow-level meta values shown in the canvas header pills
 * (trigger type / status / run-as / on-error). Keyed by pill kind → raw value.
 * English is a no-op (raw value shown), and any value not listed here falls
 * back to its raw form — so this never hides an unexpected value.
 */
const FLOW_META_ZH: Record<string, Record<string, string>> = {
  type: {
    autolaunched: '自动启动',
    record_change: '记录变更',
    schedule: '定时',
    time_relative: '相对时间',
    screen: '交互页面',
    api: 'API',
    manual: '手动',
    webhook: 'Webhook',
    event: '平台事件',
  },
  status: { active: '启用', draft: '草稿', inactive: '停用' },
  runAs: { user: '用户', system: '系统', owner: '记录所有者' },
  onError: { stop: '停止', continue_on_error: '继续', rollback: '回滚', retry: '重试', fail: '失败' },
};

/** Localized display for a flow-level meta value (header pills). English = raw. */
export function translateFlowMeta(
  kind: 'type' | 'status' | 'runAs' | 'onError',
  value: string,
  locale?: SupportedLocale | string,
): string {
  if (!isZhLocale(locale)) return value;
  return FLOW_META_ZH[kind]?.[value] ?? value;
}

/**
 * zh-CN labels for the overlay-scope vocabulary, keyed by the spec's own enum.
 *
 * The key type is `@objectstack/spec`'s `GetMetaItemLayeredResponseSchema`
 * `overlayScope` union, reached through `MetadataOverlayScope` — so the day the
 * spec adds a scope this record stops compiling and names the label that is
 * missing, instead of the badge silently shipping a raw English value. That
 * silent path is objectui#4982: `overlayScope` reached the badge untranslated
 * while the only two values it can hold had no entry in the table below.
 *
 * Deliberately zh-only, like every other group here — `translateConsoleValue`
 * returns the raw value for the other nine locale packs by existing design, and
 * whether to extend it is a separate decision, not a rider on this fix.
 *
 * `org` left this table with the spec's enum (objectstack#15206 S5, ADR-0131),
 * when objectui#12030 moved to `@objectstack/spec` 18: no served response
 * carries it, and an `org` from an older server is outside the union, so
 * `translateConsoleValue` hands it back raw rather than refusing it.
 */
const LAYER_SCOPE_ZH: Record<NonNullable<MetadataOverlayScope>, string> = {
  env: '环境',
};

/**
 * zh-CN labels for the ADR-0010 §3.6 four-state metadata lock, keyed by the
 * producer field the only consumer actually renders.
 *
 * The key type is `MetadataAuditEntry['lockState']`, which since objectui#5024
 * is `MetadataLockState` — derived from `GetMetaItemLayeredResponseSchema`'s
 * `z.enum` in `@objectstack/spec`. It was a hand-written union in
 * `packages/data-objectstack/src/metadata-client.ts` when this comment was
 * first written, on the belief that the spec had no enum to derive from; the
 * spec does declare one (17.1.0), so the question of ownership this comment
 * used to leave open is answered upstream, not here. Binding the keys means a
 * fifth lock state stops this record from compiling and names the label that is
 * missing, instead of the column silently shipping a raw English token.
 *
 * That silent path is objectui#5004, and it was total rather than partial: the
 * table used to hold `draft` / `locked` / `published` / `none` — a draft-status
 * vocabulary — so of the three values the audit column can actually show, zero
 * had an entry. A zh-CN admin read bare `no-overlay` / `no-delete` / `full`.
 *
 * Wording tracks the lock banner sentences a reader meets on the same screen
 * (`engine.edit.lockNoOverlay` 不可编辑 / `lockNoDelete` 不可删除 / `lockFull`
 * 不可编辑或删除), compressed to state names for a narrow badge column.
 *
 * `none` is currently unreachable through the sole call site — `AuditPanel`
 * renders an em dash for an unlocked/`null` row rather than a word — and is kept
 * anyway: the key set follows the producer's type, so the record stays complete
 * over the domain and does not need editing the day that presentation choice
 * changes.
 *
 * Deliberately zh-only, like every other group here — `translateConsoleValue`
 * returns the raw value for the other nine locale packs by existing design, and
 * whether to extend it is a separate decision, not a rider on this fix.
 */
const LOCK_STATE_ZH: Record<NonNullable<MetadataAuditEntry['lockState']>, string> = {
  none: '无',
  'no-overlay': '禁止编辑',
  'no-delete': '禁止删除',
  full: '完全锁定',
};

/**
 * zh-CN labels for the metadata-editor side panels' raw enum-ish values —
 * History operation badges, Audit operation/outcome/lock-state, and the Layered
 * diff tab badges. Shared by every metadata type (not flow-specific). English
 * (and any value not listed) shows the raw value, so unknown ops never break.
 */
const CONSOLE_VALUE_ZH: Record<string, Record<string, string>> = {
  op: {
    create: '创建',
    update: '更新',
    delete: '删除',
    tombstone: '已删除',
    publish: '发布',
    revert: '回滚',
    save: '保存',
    restore: '恢复',
    rollback: '回滚',
  },
  outcome: { allowed: '允许', denied: '拒绝', forced: '强制' },
  lock: LOCK_STATE_ZH,
  layer: {
    artifact: '工件',
    none: '无',
    merged: '合并',
    set: '已设',
    overlay: '覆盖',
    ...LAYER_SCOPE_ZH,
  },
};

/** Localized label for a metadata-editor side-panel value (English = raw). */
export function translateConsoleValue(
  group: 'op' | 'outcome' | 'lock' | 'layer',
  value: string,
  locale?: SupportedLocale | string,
): string {
  if (!isZhLocale(locale)) return value;
  return CONSOLE_VALUE_ZH[group]?.[value] ?? value;
}

/** Schema-form enum field names that reuse the flow header meta value maps. */
const ENUM_FIELD_TO_META: Record<string, keyof typeof FLOW_META_ZH> = {
  type: 'type',
  status: 'status',
  runAs: 'runAs',
  run_as: 'runAs',
};

/**
 * The chart types, by the names the dashboard widget's Type select shows. A form
 * option's value cannot carry the hyphen of `horizontal-bar` and `solid-gauge`,
 * so a form's chart type row declares no options and reads these.
 */
export const CHART_TYPE_NAME_KEY: Readonly<Record<string, string>> = {
  bar: 'engine.inspector.widget.type.bar',
  'horizontal-bar': 'engine.inspector.widget.type.horizontalBar',
  column: 'engine.inspector.widget.type.column',
  line: 'engine.inspector.widget.type.line',
  area: 'engine.inspector.widget.type.area',
  pie: 'engine.inspector.widget.type.pie',
  donut: 'engine.inspector.widget.type.donut',
  funnel: 'engine.inspector.widget.type.funnel',
  scatter: 'engine.inspector.widget.type.scatter',
  treemap: 'engine.inspector.widget.type.treemap',
  sankey: 'engine.inspector.widget.type.sankey',
  combo: 'engine.inspector.widget.type.combo',
  gauge: 'engine.inspector.widget.type.gauge',
  'solid-gauge': 'engine.inspector.widget.type.solidGauge',
  metric: 'engine.inspector.widget.type.metric',
  kpi: 'engine.inspector.widget.type.kpi',
  bullet: 'engine.inspector.widget.type.bullet',
  radar: 'engine.inspector.widget.type.radar',
  table: 'engine.inspector.widget.type.table',
  pivot: 'engine.inspector.widget.type.pivot',
};

/**
 * Enum values the strings table names in every language it carries, English
 * included: field name -> value -> key. For a value whose name the form cannot
 * hold, because a form option's value has to start with a lower-case letter
 * and cannot carry a hyphen (`_self`, `_blank`, `horizontal-bar`). The menu
 * link's `target` reads the words the app navigation inspector shows for the
 * same setting. A chart's `type` is not here: other fields are called `type`
 * too, so {@link translateEnumOption} tells a chart's by its whole list.
 */
const ENUM_VALUE_NAME_KEY: Record<string, Record<string, string>> = {
  target: {
    _self: 'engine.inspector.appNav.urlTargetSelf',
    _blank: 'engine.inspector.appNav.urlTargetBlank',
  },
};

/**
 * Whole value lists the strings table names already, for a setting that a
 * designer's own panel offers too: value -> key. Known by the list and not by
 * the field, as `type` and `variant` hold other lists elsewhere.
 */
const ENUM_LIST_NAME_KEY: ReadonlyArray<Record<string, string>> = [
  // A sort row's direction.
  {
    asc: 'engine.inspector.pageBlock.option.order.asc',
    desc: 'engine.inspector.pageBlock.option.order.desc',
  },
  // The type of a report's block, and of a report.
  {
    tabular: 'engine.inspector.report.type.tabular',
    summary: 'engine.inspector.report.type.summary',
    matrix: 'engine.inspector.report.type.matrix',
  },
  {
    tabular: 'engine.inspector.report.type.tabular',
    summary: 'engine.inspector.report.type.summary',
    matrix: 'engine.inspector.report.type.matrix',
    joined: 'engine.inspector.report.type.joined',
  },
  // An action's variant.
  {
    primary: 'engine.inspector.action.variant.primary',
    secondary: 'engine.inspector.action.variant.secondary',
    danger: 'engine.inspector.action.variant.danger',
    ghost: 'engine.inspector.action.variant.ghost',
    link: 'engine.inspector.action.variant.link',
  },
  // A dashboard widget's color.
  {
    default: 'engine.inspector.pageBlock.option.colorVariant.default',
    blue: 'engine.inspector.pageBlock.option.colorVariant.blue',
    teal: 'engine.inspector.pageBlock.option.colorVariant.teal',
    orange: 'engine.inspector.pageBlock.option.colorVariant.orange',
    purple: 'engine.inspector.pageBlock.option.colorVariant.purple',
    success: 'engine.inspector.pageBlock.option.colorVariant.success',
    warning: 'engine.inspector.pageBlock.option.colorVariant.warning',
    danger: 'engine.inspector.pageBlock.option.colorVariant.danger',
  },
  // The badge of a menu entry.
  {
    default: 'engine.inspector.appNav.badgeVariant.default',
    secondary: 'engine.inspector.appNav.badgeVariant.secondary',
    destructive: 'engine.inspector.appNav.badgeVariant.destructive',
    outline: 'engine.inspector.appNav.badgeVariant.outline',
  },
  // Where an action opens its link, and where it goes after it succeeds.
  {
    self: 'engine.inspector.appNav.urlTargetSelf',
    'new-tab': 'engine.inspector.appNav.urlTargetBlank',
  },
  {
    self: 'engine.inspector.appNav.urlTargetSelf',
    newTab: 'engine.inspector.appNav.urlTargetBlank',
  },
  // A page's layout template.
  {
    default: 'engine.inspector.page.template.default',
    'header-sidebar-main': 'engine.inspector.page.template.headerSidebarMain',
    'three-column': 'engine.inspector.page.template.threeColumn',
    dashboard: 'engine.inspector.page.template.dashboard',
  },
  // A list's row height and row selection.
  {
    compact: 'engine.inspector.view.rowHeight.compact',
    short: 'engine.inspector.view.rowHeight.short',
    medium: 'engine.inspector.view.rowHeight.medium',
    tall: 'engine.inspector.view.rowHeight.tall',
    extra_tall: 'engine.inspector.view.rowHeight.extraTall',
  },
  {
    none: 'engine.inspector.view.selection.none',
    single: 'engine.inspector.view.selection.single',
    multiple: 'engine.inspector.view.selection.multiple',
  },
  // How a menu entry opens its record.
  {
    view: 'engine.inspector.appNav.recordModeView',
    edit: 'engine.inspector.appNav.recordModeEdit',
  },
];

function enumListNameKey(value: string, values: readonly unknown[]): string | undefined {
  return ENUM_LIST_NAME_KEY.find(
    (names) => Object.keys(names).length === values.length && values.every((v) => names[String(v)] !== undefined),
  )?.[value];
}

/**
 * Localized label for a raw JSON-Schema enum option in the metadata SchemaForm
 * (e.g. the flow `type` picker: `autolaunched` → 自动启动). Keyed by field name
 * so it's unambiguous; English (and any value not translated) shows the raw
 * value, so unknown enums across the metadata types are never hidden, except a
 * value {@link ENUM_VALUE_NAME_KEY} or {@link ENUM_LIST_NAME_KEY} names, which
 * reads its name in every language. Reuses {@link FLOW_META_ZH} for type/status/runAs, plus an `engine.enum.<field>.<value>`
 * strings-table extension point for anything else.
 *
 * `values` is the field's whole list. When every one of them is a chart type,
 * the value reads its chart name in every language; a list that only shares a
 * word with the charts (a chart annotation's `line` or `region`) keeps its own.
 */
export function translateEnumOption(
  fieldName: string,
  value: string,
  locale?: SupportedLocale | string,
  values?: readonly unknown[],
): string {
  const isChartType =
    fieldName === 'type' && !!values?.length && values.every((v) => CHART_TYPE_NAME_KEY[String(v)] !== undefined);
  const nameKey = isChartType
    ? CHART_TYPE_NAME_KEY[value]
    : ENUM_VALUE_NAME_KEY[fieldName]?.[value] ?? (values && enumListNameKey(value, values));
  if (nameKey) return lookupString(nameKey, locale) ?? value;
  if (!isZhLocale(locale)) return value;
  const kind = ENUM_FIELD_TO_META[fieldName];
  if (kind && FLOW_META_ZH[kind]?.[value]) return FLOW_META_ZH[kind][value];
  const direct = lookupString(`engine.enum.${fieldName}.${value}`, locale);
  if (direct) return direct;
  // A `type` field can also hold a flow-NODE type (the node sub-form's type
  // picker) — reuse the node label table so create_record → 创建记录 etc.
  if (fieldName === 'type') {
    const nodeLabel = lookupString(`engine.flowNode.${value}.label`, locale);
    if (nodeLabel) return nodeLabel;
  }
  return value;
}


/**
 * The name of a sort row's column (`{ by, direction }`, a joined report block's
 * sort), or `undefined` for any other table's. Known by the direction's own list,
 * as `by` and `direction` can mean something else in another row.
 */
export function translateSortRowColumn(
  column: string,
  directions: unknown,
  locale?: SupportedLocale | string,
): string | undefined {
  if (column !== 'by' && column !== 'direction') return undefined;
  if (!Array.isArray(directions) || enumListNameKey('asc', directions) === undefined) return undefined;
  return lookupString(`engine.inspector.report.order.${column}`, locale);
}

export function t(key: string, locale?: SupportedLocale | string): string {
  return lookupString(key, locale) ?? key;
}

/**
 * Like {@link t}, but returns `undefined` when the active locale's table has
 * no entry — instead of echoing the key back as if it were a translation.
 *
 * For strings this console does not OWN (`add10d8f9`). The package form's
 * help text is `@objectstack/spec`'s `ManifestSchema` `.describe()`, produced
 * in the framework repo and already reaching the form through the
 * spec-derived JSONSchema; only the zh rendering lives here. A caller uses
 * this so an en-US console finds nothing and falls through to the producer's
 * own sentence, rather than reading a copy of it that this repo would then
 * have to keep in step with the spec by hand.
 *
 * ⚠️ Never reach for this to paper over a MISSING key in a string this
 * console does own — a missing key must stay loud (`t` echoing `engine.…`
 * back is what makes it visible). Use it only where a producer-owned fallback
 * is the deliberate other half.
 */
export function tOptional(
  key: string,
  locale?: SupportedLocale | string,
): string | undefined {
  return lookupString(key, locale);
}

/**
 * Format a translated string with `{token}` placeholders.
 *
 *   tFormat('engine.directory.itemCountTooltip', 'zh-CN', { count: 28 })
 */
export function tFormat(
  key: string,
  locale: SupportedLocale | string | undefined,
  vars: Record<string, string | number>,
): string {
  const template = t(key, locale);
  return template.replace(/\{(\w+)\}/g, (_m, name) =>
    name in vars ? String(vars[name]) : `{${name}}`,
  );
}

export function translateValidationMessage(
  message: string | undefined,
  locale?: SupportedLocale | string,
): string {
  const raw = String(message ?? '').trim();
  const lower = raw.toLowerCase();
  if (!raw || lower === 'invalid' || lower === 'invalid input') {
    return t('engine.validation.invalid', locale);
  }
  const patternMatch = raw.match(/^Invalid string: must match pattern (.+)$/);
  if (patternMatch) {
    return tFormat('engine.validation.pattern', locale, { pattern: patternMatch[1] });
  }
  const expectedMatch = raw.match(/^Invalid input: expected (.+), received (.+)$/);
  if (expectedMatch) {
    const expected = expectedMatch[1];
    const received = expectedMatch[2];
    if (expected === 'string' && received === 'undefined') {
      return t('engine.validation.expectedStringUndefined', locale);
    }
    // objectstack#45235 — nothing was given: that it is required, not a type mismatch.
    if (received === 'undefined') return t('engine.validation.fieldRequired', locale);
    return tFormat('engine.validation.expectedType', locale, { expected, received });
  }
  const optionMatch = raw.match(/^Invalid option: expected one of (.+)$/);
  if (optionMatch) {
    return tFormat('engine.validation.invalidOption', locale, { options: optionMatch[1] });
  }
  if (lower === 'required' || lower === 'is required') {
    return t('engine.validation.nameRequired', locale);
  }
  if (lower === 'invalid json') {
    return t('engine.form.invalidJson', locale);
  }
  return raw;
}

/**
 * The structural slice of a Zod issue that a rendered message may be chosen
 * by: its `code` and the parameters Zod reports beside it. Carried next to the
 * spec's own `message` from `validateMetadataDraft`, so a translation is picked
 * by WHAT the issue is, never by reading its English.
 */
export interface SchemaIssueDetail {
  /** Zod 4 issue discriminator (`too_small`, `invalid_format`, …). */
  code: string;
  /** `too_small`: what was measured (`string`, `array`, `number`, …). */
  origin?: string;
  /** `too_small`: the bound, and whether the bound itself is allowed. */
  minimum?: number;
  inclusive?: boolean;
  /** `invalid_format`: the format family (`regex`, `email`, …). */
  format?: string;
  /** `invalid_format` with `format: 'regex'`: the pattern, as Zod reports it. */
  pattern?: string;
  /**
   * The draft holds no value where the issue points, and the message is Zod's
   * own. A choice, a fixed value or a union reports the same words for a
   * missing value as for a wrong one, so only the draft can tell them apart.
   */
  missing?: true;
}

/**
 * The spec's identifier grammars, keyed by the pattern source its schemas
 * declare (`@objectstack/spec`, `shared/identifiers.zod.ts`), each to the zh row
 * that says what the grammar asks for. A pattern not listed keeps the spec's
 * own message. `ResourceEditPage.identifierIssueI18n-28369.test.tsx` parses the
 * live schemas and reds when a pattern here stops matching what they report.
 */
const SPEC_PATTERN_ROWS: Readonly<Record<string, string>> = Object.freeze({
  '^[a-z][a-z0-9_]*$': 'engine.validation.spec.snakeCaseIdentifier',
  '^[a-z][a-z0-9_.]*$': 'engine.validation.spec.systemIdentifier',
  // `METADATA_ITEM_NAME_PATTERN`, the server's rule for every item's name.
  '^[a-z][a-z0-9_]*(\\.[a-z][a-z0-9_]*)*$': 'engine.validation.spec.systemIdentifier',
});

/** `/source/flags` or a bare `source` → `source`. */
function patternSource(pattern: string): string {
  const m = pattern.match(/^\/(.*)\/[a-z]*$/s);
  return m ? m[1] : pattern;
}

/**
 * The text to render for one schema issue in the reader's locale.
 *
 * The spec's message is the contract's voice, and English is its language.
 * The `engine.validation.spec.*` family has zh rows only, read through
 * {@link tOptional}: an en console finds nothing and shows the spec's own
 * sentence, never a copy of it kept in this repo. A CEL refusal carries the
 * rows that say it (`celRefusalWords.ts`), read the same way. An issue with
 * neither (a server diagnostic) takes {@link translateValidationMessage}
 * unchanged.
 */
export function translateSchemaIssue(
  issue: { message: string; detail?: SchemaIssueDetail; refusal?: readonly CelRefusalRow[] },
  locale?: SupportedLocale | string,
): string {
  const d = issue.detail;
  if (d?.missing) return t('engine.validation.fieldRequired', locale);
  if (d?.code === 'too_small' && d.origin === 'string' && typeof d.minimum === 'number' && d.inclusive !== false) {
    const row = tOptional('engine.validation.spec.stringTooShort', locale);
    if (row) return row.replace('{minimum}', String(d.minimum));
  }
  if (d?.code === 'invalid_format' && d.format === 'regex' && typeof d.pattern === 'string') {
    const key = SPEC_PATTERN_ROWS[patternSource(d.pattern)];
    const row = key ? tOptional(key, locale) : undefined;
    if (row) return row;
  }
  const refusal = celRefusalText(issue.refusal, (key) => tOptional(key, locale));
  if (refusal !== undefined) return refusal;
  return translateValidationMessage(issue.message, locale);
}

/**
 * Returns the locale string most browsers report (matches navigator.language).
 *
 * ⚠️ Non-reactive and browser-only — it ignores the app language picked in
 * the LocaleSwitcher. Component code should use {@link useMetadataLocale}
 * instead, which follows the live i18next language (and re-renders on
 * change); this stays only as a fallback for non-hook call sites.
 */
export function detectLocale(): SupportedLocale {
  if (typeof navigator !== 'undefined' && /^zh/i.test(navigator.language)) return 'zh-CN';
  return 'en-US';
}

/**
 * The designer locale for an i18n `language` — {@link useMetadataLocale}'s
 * answer, as a pure function.
 */
export function designerLocaleOf(language: string | undefined): SupportedLocale {
  if (!/^zh/i.test(language ?? '')) return 'en-US';
  return resolveBuiltInLanguage(language ?? '') === 'zh-Hant' ? 'zh-Hant' : 'zh-CN';
}

/**
 * React hook — the Studio/metadata-admin locale derived from the app's ACTIVE
 * i18n language: `'zh-Hant'` for a session the console serves in Traditional
 * Chinese (`zh-Hant`, `zh-TW`, `zh-HK`, … through `resolveBuiltInLanguage`,
 * the console's own resolution), `'zh-CN'` for every other Chinese session,
 * `'en-US'` otherwise. The Traditional value exists for the label entries an
 * author reads and edits (the nav designer shows and renames the entry the
 * sidebar shows); its chrome strings are the Simplified ones.
 *
 * Prefer this over {@link detectLocale} in components: `detectLocale()` reads
 * `navigator.language`, which never changes when the user switches languages
 * in-app via the LocaleSwitcher (that only moves the i18next instance). This
 * follows the live `useObjectTranslation().language`, so the Studio pillars
 * re-render in lock-step with the console locale — the same source the rest of
 * the app (Home, forms, list views) renders from.
 *
 * ⛔ Never hand this value to `Intl` (`Intl.*Format`, `toLocale*String`) as the
 * locale a date, time or number is formatted in. It picks one of this file's
 * string tables, so it is `'en-US'` for every language that is not zh — a
 * de-DE session would read its faces in US English (objectui#10232). Faces
 * format with `useDisplayLocale()` from `@object-ui/i18n`, the channel every
 * date and number renderer resolves through; keep this value for `t()` /
 * `tFormat()` and the other lookups into the tables here.
 */
export function useMetadataLocale(): SupportedLocale {
  const { language } = useObjectTranslation();
  const locale = designerLocaleOf(language);
  // Starts the fetch of the `studio` namespace catalogue this locale reads and
  // re-renders the caller when it lands, so a moved key does not stay on the
  // `en` answer the first render gave.
  useStudioCatalogue(locale);
  return locale;
}
