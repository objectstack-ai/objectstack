// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { PlatformTranslationData } from '@objectstack/spec/system';
import { countryOptionLabels } from '../manifests/company.manifest.js';

/**
 * 简体中文 (zh-CN) — built-in settings manifest translations.
 */
export const zhCN: PlatformTranslationData = {
  settingsCommon: {
    sourceLabels: {
      env: '环境变量',
      global: '全局',
      tenant: '组织',
      user: '用户',
      default: '默认',
    },
  },
  settings: {
    mail: {
      title: '邮件通道',
      description: '系统发邮件用哪台服务器或哪家服务商。要让邀请、重置密码和通知邮件发得出去，先配好这里。影响整个系统。',
      groups: {
        provider: { title: '服务商', description: '选择本系统如何发送邮件。' },
        smtp: { title: 'SMTP' },
        api_key: { title: 'API 密钥' },
        from_address: { title: '发件地址' },
        delivery: { title: '投递方式', description: '邮件以何种方式交给服务商。' },
        notifications: { title: '通知邮件', description: '通知邮件向收件人展示的内容。' },
      },
      keys: {
        provider: {
          label: '服务商',
          help: '此处只列出本服务器真正能投递的服务商。SendGrid 与 Amazon SES 通过 SMTP 配置。',
          options: {
            smtp: 'SMTP',
            resend: 'Resend',
            postmark: 'Postmark',
            log: '不发送（仅记录日志，不真正投递）',
          },
        },
        smtp_host: { label: '主机', help: '示例：smtp.example.com' },
        smtp_port: { label: '端口' },
        smtp_secure: { label: '启用 TLS' },
        smtp_user: { label: '用户名' },
        smtp_password: { label: '密码' },
        api_key: { label: 'API 密钥' },
        from_email: { label: '发件地址', help: '示例：no-reply@example.com' },
        from_name: { label: '发件人名称', help: '留空则使用产品名称（品牌设置），未设置时使用本部署配置的名称。' },
        queue_delivery: {
          label: '持久化队列投递',
          help: '把每封邮件交给任务队列而不是内联发送：投递失败由 worker 按退避重试，进程重启也不会丢失。'
            + '需要挂载具备持久化适配器的队列能力。「发送测试邮件」始终走内联发送。',
        },
        sender_avatar_outside_recipients: {
          label: '向组织外收件人显示发送人头像',
          help: '通知邮件会显示触发通知的人的头像（随邮件内嵌发送）。有头像时组织成员即可看到；组织外的收件人仅在开启此项后可见。',
        },
      },
      actions: {
        test: { label: '发送测试邮件' },
      },
    },

    sms: {
      title: '短信通道',
      description: '系统发短信用哪家服务商。需要短信验证码登录、短信邀请或短信通知时才要配。影响整个系统。',
      groups: {
        provider: { title: '服务商', description: '选择本系统如何发送外发短信。' },
        aliyun: { title: '阿里云短信' },
        twilio: { title: 'Twilio' },
        limits: { title: '发送额度', description: '限制本部署的外发短信量。短信是付费通道，每一条都产生真实费用。' },
      },
      keys: {
        provider: {
          label: '服务商',
          options: {
            log: '无（仅记录日志 — 不真实发送）',
            aliyun: '阿里云短信',
            twilio: 'Twilio',
          },
        },
        aliyun_access_key_id: { label: 'AccessKey ID' },
        aliyun_access_key_secret: { label: 'AccessKey Secret' },
        aliyun_sign_name: { label: '短信签名' },
        aliyun_template_code: {
          label: '默认短信模板',
          help: '当发送未指定模板时使用。含单个 ${content} 变量的通用模板可用于发送通用通知短信。',
        },
        twilio_account_sid: { label: 'Account SID' },
        twilio_auth_token: { label: 'Auth Token' },
        twilio_from_number: {
          label: '发信号码',
          help: 'E.164 格式的发信方，例如 +15005550006。此项与 Messaging Service SID 二选一。',
        },
        twilio_messaging_service_sid: { label: 'Messaging Service SID' },
        daily_quota: {
          label: '每日发送上限',
          help: '本部署每个 UTC 自然日最多可发送的短信条数，涵盖 OTP 登录、邀请与通知。0 表示不限。超出上限的发送将被拒绝，直到 00:00 UTC。',
        },
      },
      actions: {
        test: { label: '发送测试短信' },
      },
    },

    branding: {
      title: '品牌外观',
      description: '控制台与登录页显示的名称、Logo 与颜色。未设置的值沿用部署自身的品牌。',
      groups: {
        identity: { title: '身份' },
        appearance: { title: '外观' },
      },
      keys: {
        workspace_name: {
          label: '产品名称',
          help:
            '控制台、登录页与浏览器标题中的产品名，也用于登录邮件、身份验证器应用与 MCP 登录。' +
            '留空则使用本部署设定的名称。' +
            '这不是组织自身的名称，组织自身的名称在「公司设置 → 公司信息」页顶部修改。',
        },
        accent_color: {
          label: '浏览器与登录页颜色',
          help: '浏览器标签栏与已安装应用的颜色，也是登录、注册和找回密码页的主色。各应用保留自己的颜色。',
        },
        logo_url: {
          label: 'Logo 链接',
          help: '显示在登录页、加载页与首页顶栏。示例：https://…/logo.svg',
        },
      },
    },

    company: {
      title: '公司信息',
      description: '公司的法定名称、注册地址、税号和主要联系人。启用系统时填一次，有变更再来改。只影响本组织。',
      groups: {
        identity: { title: '主体信息' },
        address: { title: '注册地址' },
        contact: { title: '联系方式' },
      },
      keys: {
        legal_name: { label: '法定名称', help: '组织的注册法定名称，用于合同和发票。没有保存过时，和组织名称相同。' },
        registration_number: { label: '注册号', help: '公司注册/工商登记号（如 EIN、统一社会信用代码）。' },
        tax_id: { label: '税号 / VAT', help: '发票上显示的税务标识（如 VAT、GST、ABN）。' },
        address_line1: { label: '地址行 1' },
        address_line2: { label: '地址行 2' },
        city: { label: '城市' },
        state: { label: '省/州' },
        postal_code: { label: '邮政编码' },
        country: {
          label: '国家/地区',
          help: '注册地址所在的国家/地区。输入国家/地区名称并从列表中选择。',
          options: countryOptionLabels('zh-CN'),
        },
        phone: { label: '电话', help: '公司的主要联系电话。格式不限，建议带国家代码，如 +86 21 5555 0100（E.164 格式）。' },
        website: { label: '网站', help: '示例：https://example.com' },
        primary_contact_name: { label: '主要联系人' },
        primary_contact_email: { label: '主要联系人邮箱', help: '示例：ops@example.com' },
      },
    },

    localization: {
      title: '语言与区域',
      description: '本组织默认的时区、语言、国家/地区、货币和财年。启用系统时先核对一遍，日期和金额都按这里来。只影响本组织。',
      groups: {
        region: { title: '区域' },
        finance: { title: '财务' },
      },
      keys: {
        timezone: {
          label: '默认时区',
          help: '决定公式中的「今天」是哪一天、报表如何按日期分组，以及日期和时间如何显示。可按城市或 IANA 时区名称（如 Asia/Shanghai）搜索。',
          options: {
            UTC: 'UTC',
            'America/Los_Angeles': '(UTC−08/−07) 洛杉矶',
            'America/Denver': '(UTC−07/−06) 丹佛',
            'America/Chicago': '(UTC−06/−05) 芝加哥',
            'America/New_York': '(UTC−05/−04) 纽约',
            'America/Sao_Paulo': '(UTC−03) 圣保罗',
            'Europe/London': '(UTC±00/+01) 伦敦',
            'Europe/Paris': '(UTC+01/+02) 巴黎',
            'Europe/Berlin': '(UTC+01/+02) 柏林',
            'Europe/Moscow': '(UTC+03) 莫斯科',
            'Asia/Dubai': '(UTC+04) 迪拜',
            'Asia/Kolkata': '(UTC+05:30) 加尔各答',
            'Asia/Singapore': '(UTC+08) 新加坡',
            'Asia/Shanghai': '(UTC+08) 上海',
            'Asia/Tokyo': '(UTC+09) 东京',
            'Australia/Sydney': '(UTC+10/+11) 悉尼',
            'Pacific/Auckland': '(UTC+12/+13) 奥克兰',
          },
        },
        locale: {
          label: '默认语言',
          help: '设置消息文案使用的语言，以及数字和日期的格式。填写 BCP-47 语言标签，如 zh-CN。',
          // No `options`: each language is named in its own language, as the
          // server serves it (`localization-locale-options.ts`).
        },
        default_country: {
          label: '默认国家/地区',
          help: '用作地址和电话的默认值。输入国家/地区名称并从列表中选择。',
          options: countryOptionLabels('zh-CN'),
        },
        currency: {
          label: '默认货币',
          help: '货币字段未指定币种时使用此货币。填写 ISO 4217 代码，如 CNY。',
          options: {
            USD: 'USD — 美元',
            EUR: 'EUR — 欧元',
            GBP: 'GBP — 英镑',
            JPY: 'JPY — 日元',
            CNY: 'CNY — 人民币',
            INR: 'INR — 印度卢比',
            AUD: 'AUD — 澳大利亚元',
            CAD: 'CAD — 加拿大元',
            BRL: 'BRL — 巴西雷亚尔',
          },
        },
        fiscal_year_start: {
          label: '财年起始月',
          help: '财年的起始月份——决定报表中的「本季度/本财年」。',
          options: {
            january: '一月',
            february: '二月',
            march: '三月',
            april: '四月',
            may: '五月',
            june: '六月',
            july: '七月',
            august: '八月',
            september: '九月',
            october: '十月',
            november: '十一月',
            december: '十二月',
          },
        },
      },
    },

    auth: {
      title: '登录方式',
      description: '大家怎么注册和登录，以及密码、会话等安全要求。要放开或收紧登录时来改。影响整个系统的所有人。',
      groups: {
        email_password: {
          title: '邮箱与密码',
          description: '控制本地邮箱/密码登录与自助注册。',
        },
        membership: {
          title: '成员归属',
          description: '新建用户加入什么。与上方的自助注册成对配置。',
        },
        audience: {
          title: '注册受众',
          description: '谁可以成为本系统应用的用户。「邮箱域名」口径始终强制开启邮箱验证。「开放」口径也会强制开启，除非部署方关闭它；在此控制台保存的值无法关闭。邀请、管理员创建、SCIM 开通和企业 SSO 在任何口径下都可进入。',
        },
        password_policy: {
          title: '密码策略',
          description: '由认证提供商在注册和重置密码时强制的长度限制。',
        },
        anti_abuse: {
          title: '防滥用',
          description: '暴力破解防护：按身份的账户锁定，以及按 IP 对认证端点的限流。',
        },
        multi_factor: {
          title: '多因素',
          description: '要求成员使用身份验证器应用（TOTP）保护账户。',
        },
        sessions: {
          title: '会话',
          description: '登录会话的有效时长。',
        },
        network: {
          title: '网络',
          description: '限制用户可以从哪里登录。',
        },
        api_keys: {
          title: 'API 密钥',
          description: '个人 API 密钥的有效期。过期、超过不活动期限未使用或已吊销的密钥会以各自的错误码被拒绝，补救方式都是新建密钥。',
        },
        social: {
          title: '社交登录',
          description: '配置内置的 Google 登录提供商。服务器配置中设置的凭据仍优先生效。',
        },
      },
      keys: {
        email_password_enabled: {
          label: '启用邮箱/密码登录',
          confirmOffText: '使用密码登录的用户将需要其他登录方式。',
        },
        signup_enabled: {
          label: '允许邮箱注册',
          help: '开启邮箱与密码注册表单。它接纳谁由下方的「自助注册受众」决定：「仅限邀请」下只接纳持有待处理邀请的地址；「邮箱域名」下接纳允许列表中的域名与受邀地址；「开放」下接纳任何人。关闭后，在任何受众下该表单都会关闭，受邀者也不例外。',
        },
        require_email_verification: { label: '要求邮箱验证' },
        membership_policy: {
          label: '新用户的成员归属',
          help: '「自动加入」会把每个新用户绑定到本部署的默认组织；「仅限邀请」只在用户显式行动后才授予成员身份——自行创建组织、接受邀请、被管理员添加，或由 SSO 即时开通。',
          options: {
            auto: '自动加入默认组织',
            'invite-only': '仅限邀请——绝不自动加入',
          },
        },
        audience_posture: {
          label: '自助注册受众',
          help: '「仅限邀请」关闭自助注册：用户只能通过运营侧行为进入——邀请、管理员创建/导入、SCIM 开通或企业 SSO。「邮箱域名」仅向下方允许列表中的域名开放；「开放」允许任何人自助注册。「邮箱域名」与「开放」都要求配置下方的自助注册权限集。「邮箱域名」始终强制开启邮箱验证。「开放」也会强制开启，除非服务器配置关闭它；在此控制台关闭它在「开放」下会被拒绝。',
          options: {
            invite_only: '仅限邀请——不开放自助注册（默认）',
            email_domain: '仅允许列表中的邮箱域名',
            open: '开放——任何人都可自助注册',
          },
        },
        audience_allowed_email_domains: {
          label: '允许的邮箱域名',
          help: '裸域名，每行一个或用逗号分隔（如 acme.com）。精确且不区分大小写匹配；子域名需单独列出；不支持通配符。',
        },
        audience_self_registration_permission_set: {
          label: '自助注册权限集',
          help: '每个自助注册用户获得的权限集名称。可以使用标准成员权限集；完整管理员权限集会被拒绝。受众允许自助注册时必填。',
        },
        password_min_length: { label: '密码最小长度' },
        password_max_length: { label: '密码最大长度', help: '防止超长密码哈希导致的拒绝服务。' },
        password_reject_breached: {
          label: '拒绝已泄露的密码',
          help: '通过 Have I Been Pwned 拦截出现在公开泄露库中的密码（k-匿名区间校验，绝不发送完整密码）。',
        },
        password_require_complexity: {
          label: '要求复杂密码',
          help: '在注册及修改/重置密码时，要求密码混合多种字符类别（大写、小写、数字、符号）。',
        },
        password_min_classes: {
          label: '最少字符类别数',
          help: '密码至少需包含四类（大写/小写/数字/符号）中的几类。',
        },
        password_history_count: {
          label: '密码历史（禁止重用）',
          help: '在修改/重置时禁止重用最近这么多个旧密码。0 表示关闭该检查。',
        },
        password_expiry_days: {
          label: '密码有效期（天）',
          help: '超过这么多天后强制修改密码。0 表示不过期。密码过期期间，用户在修改密码前将被阻止访问数据。',
        },
        lockout_threshold: {
          label: '账户锁定阈值',
          help: '连续登录失败达到此次数后锁定账户 —— 密码错误和两步验证码错误都计入。锁定期间即使凭据正确也会拒绝登录。0 表示关闭密码阶段的锁定；此时两步验证仍保留其内置限制（15 分钟内 10 次），因为它是签发会话前的最后一道校验。',
        },
        lockout_duration_minutes: {
          label: '锁定时长（分钟）',
          help: '越过阈值后账户保持锁定的时长，两个登录阶段通用。',
        },
        rate_limit_max: {
          label: '认证限流：最大请求数',
          help: '每个 IP、每个时间窗内对登录 / 注册 / 重置密码端点的最大请求数。',
        },
        rate_limit_window_seconds: {
          label: '认证限流：时间窗（秒）',
          help: '统计上述请求上限所用的滑动时间窗。',
        },
        mfa_required: {
          label: '要求多因素认证',
          options: { off: '不强制', administrators: '管理员', everyone: '所有人' },
          help: '未注册身份验证器的用户在宽限期结束后将被阻止访问数据。启用此项也会开启两步验证功能，以便用户注册。',
        },
        mfa_grace_period_days: {
          label: 'MFA 宽限期（天）',
          help: '用户在被硬阻断前可延迟注册的时长。0 表示立即阻断。',
        },
        session_expiry_days: { label: '会话有效期（天）', help: '登录后会话在此天数后过期。' },
        session_refresh_days: { label: '刷新阈值（天）', help: '活跃会话在超过此时长后自动续期。' },
        session_idle_timeout_minutes: {
          label: '空闲超时（分钟）',
          help: '在这么多分钟无活动后将用户登出。0 表示关闭。',
        },
        session_absolute_max_hours: {
          label: '会话绝对有效期（小时）',
          help: '登录后经过这么多小时强制重新认证，与是否活跃无关。0 表示关闭。',
        },
        max_concurrent_sessions_per_user: {
          label: '每用户最大并发会话数',
          help: '限制每个用户同时在线的会话数；超出上限后最旧的会话会被登出。0 表示不限制。',
        },
        allowed_ip_ranges: {
          label: '允许的 IP 范围',
          help: '只允许从这些地址登录。设置后，来自这些范围之外的登录将被拒绝，服务器无法确定客户端地址的请求同样会被拒绝。留空表示不限制。判定的是连接的来源地址；部署在反向代理之后时，需要在服务器配置中信任该代理，才会改为判定原始客户端地址。格式：CIDR 段或精确 IP（每行一个，或用逗号分隔），例如 203.0.113.0/24。',
        },
        api_key_default_expiry_days: {
          label: '默认密钥有效期（天）',
          help: '未指定到期日期的密钥在创建后经过这么多天到期。不会超过下方的最长有效期。',
        },
        api_key_max_expiry_days: {
          label: '密钥最长有效期（天）',
          help: '新密钥可以申请的最远到期日期，从创建时算起。更长的会被拒绝；恰好这么多天可以接受。',
        },
        api_key_inactivity_days: {
          label: '不活动失效（天）',
          help: '这么多天内没有使用记录的密钥会被拒绝。它不会被吊销；请新建密钥。从未使用的密钥从创建时算起，若早于下方的策略开始时间则从策略开始时间算起。0 表示关闭不活动失效。',
        },
        api_key_policy_started_at: {
          label: '密钥策略开始时间',
          help: '服务器首次以此策略运行时自动记录（UTC，ISO 8601）。在此之前创建且没有到期日期的密钥在此时间一年后到期；没有使用记录的密钥从此时间开始计算不活动期。修改它会移动尚未获得日期的密钥的这两个日期。',
        },
        google_enabled: {
          label: '启用 Google 登录',
          help: '客户端 ID 与客户端密钥都可用时才提供 Google 登录：来自下方保存的值，或服务器配置中的设置（优先于保存的值）。两者都可用之前，即使此开关已开启，登录页也不显示 Google 按钮。关闭后，即使服务器设置了两者，也会撤下 Google 登录。请在 Google Cloud Console 中创建 OAuth 客户端。',
        },
        google_client_id: {
          label: 'Google 客户端 ID',
          help: '来自 Google Cloud Console 的 OAuth 客户端 ID。也可在服务器配置中设置。',
        },
        google_client_secret: {
          label: 'Google 客户端密钥',
          help: '加密存储。也可在服务器配置中设置。',
        },
      },
    },

    calendar_feeds: {
      title: '日历订阅',
      description: '是否允许本组织成员通过私人链接，把日历视图订阅到 Apple 日历、Google 日历或 Outlook。',
      keys: {
        enabled: {
          label: '允许日历订阅',
          help: '开启后，成员可以为日历视图生成私人链接并添加到自己的日历应用；日历应用只能读到该成员自己能看到的内容。关闭后，本组织的所有链接立即停止返回数据，也不能再生成新链接。重新开启后，未删除的链接恢复可用。',
        },
      },
    },

    access_policy: {
      title: '访问策略',
      description: '本组织的登录限制。部署的认证设置始终生效；这里只能在其之上追加限制。',
      groups: {
        network: { title: '网络', description: '本组织成员可以从哪里登录。' },
        sessions: { title: '会话', description: '成员会话的有效时长。每项限制只能比部署的更短。' },
        multi_factor: { title: '多因素认证', description: '本组织中哪些人必须用身份验证器应用（TOTP）保护账户。' },
      },
      keys: {
        allowed_ip_ranges: {
          label: '允许的 IP 范围',
          help: '只允许成员从这些地址使用本组织。设置后，成员从这些范围之外无法打开本组织的会话，之后来自范围之外的会话会被登出；服务器无法确定客户端地址的请求同样如此。部署设置了允许的 IP 范围时，每个范围都必须落在其内，且列表必须包含你保存时所用的地址。留空表示只适用部署的范围。平台管理员只受部署范围的约束。格式：CIDR 段或精确 IP（每行一个，或用逗号分隔），例如 203.0.113.0/24。',
        },
        session_idle_timeout_minutes: {
          label: '空闲超时（分钟）',
          help: '成员无活动达到这么多分钟后将其登出。部署设置了空闲超时时，不得长于部署的值。0 表示沿用部署的空闲超时。',
        },
        session_absolute_max_hours: {
          label: '会话绝对有效期（小时）',
          help: '登录后经过这么多小时强制重新认证，与是否活跃无关。部署设置了绝对有效期时，不得长于部署的值。0 表示沿用部署的绝对有效期。',
        },
        max_concurrent_sessions_per_user: {
          label: '每用户最大并发会话数',
          help: '限制成员在本组织中同时登录的会话数；超出上限时其中最旧的会话会被登出，其他组织中的会话既不计入也不会被登出。在登录时以及成员切换到本组织时检查。部署设置了上限时，不得高于部署的上限，而部署的上限仍统计该成员的全部会话。0 表示只适用部署的上限。',
        },
        mfa_required: {
          label: '要求多因素认证',
          options: { off: '不强制', administrators: '管理员', everyone: '所有人' },
          help: '哪些人必须使用身份验证器应用：管理员（平台管理员、组织管理员和委派管理员）或所有人。被要求但尚未注册的人，在部署的宽限期结束后将被阻止访问数据。弱于部署要求的级别会被拒绝；「不强制」表示沿用部署的要求。需要本部署已开启两步验证；关闭期间，保存任何要求都会被拒绝。',
        },
      },
    },

    storage: {
      title: '文件存储',
      description: '附件和其他上传的文件存在哪里：服务器本机，或对象存储。最好在大家开始上传文件之前定好。影响整个系统。',
      groups: {
        adapter: { title: '存储后端', description: '选择上传文件的存放位置。' },
        local: { title: '本地' },
        s3: { title: 'S3' },
        limits: { title: '限制' },
      },
      keys: {
        adapter: {
          label: '适配器',
          options: { local: '本地文件系统', s3: 'S3 / S3 兼容' },
        },
        local_root: { label: '根目录',
          help: '文件存放的文件系统路径。相对路径相对于服务进程的工作目录。' },
        s3_bucket: { label: 'Bucket',
          help: '共享主机 Bucket。各项目的文件通过 projects/<environmentId>/ 前缀进行隔离。' },
        s3_region: { label: '区域', help: '示例：us-east-1' },
        s3_endpoint: { label: 'Endpoint',
          help: 'S3 兼容服务（R2、MinIO、Wasabi）的自定义 Endpoint；AWS S3 请留空。' },
        s3_access_key_id: { label: 'Access Key ID' },
        s3_secret_access_key: { label: 'Secret Access Key' },
        s3_force_path_style: { label: '强制路径风格 URL',
          help: 'MinIO 与大多数 S3 兼容服务请开启；AWS S3 请关闭。' },
        presigned_ttl: { label: '预签名 URL 有效期（秒）' },
        session_ttl: { label: '分片上传会话有效期（秒）',
          help: '分片上传会话保持可续传的时长。' },
        max_upload_mb: { label: '单文件最大上传（MB）' },
      },
      actions: {
        test: { label: '测试连接' },
      },
      banners: {
        adapter_switch_warning: { title: '已有文件不会迁移',
          text: '切换适配器不会迁移已有文件 —— 通过旧适配器上传的文件，在新适配器中将不可访问。' },
      },
    },

    ai: {
      title: 'AI 模型服务',
      description: '平台 AI 用哪家服务商、哪个模型和密钥。要用 AI 功能时先配好这里。影响整个系统。',
      groups: {
        provider: { title: '提供商',
          description: '开启每个可使用其模型的提供商。默认提供商始终开启。' },
        structured_output: { title: '结构化输出',
          description: '需要按固定数据格式回答的调用所用的模型。留空则使用默认模型。' },
        gateway: { title: 'Vercel AI Gateway', description: '多提供商路由器。模型写作 provider/model，例如 anthropic/claude-sonnet-4.6。' },
        openai: { title: 'OpenAI' },
        anthropic: { title: 'Anthropic' },
        google: { title: 'Google' },
        deepseek: { title: 'DeepSeek', description: 'https://api.deepseek.com 上的 OpenAI 兼容 API,Base URL 自动填充。' },
        dashscope: { title: '阿里通义 DashScope', description: 'dashscope.aliyuncs.com/compatible-mode/v1 上的 OpenAI 兼容端点，Base URL 自动填充。' },
        cloudflare: { title: 'Cloudflare AI Gateway', description: '通过 Cloudflare AI Gateway 代理 OpenAI 兼容模型。' },
        siliconflow: { title: '硅基流动 SiliconFlow', description: 'api.siliconflow.cn/v1 上的 OpenAI 兼容端点，Base URL 自动填充。' },
        openrouter: { title: 'OpenRouter', description: 'openrouter.ai/api/v1 上的多提供商路由，Base URL 自动填充。' },
        titles: { title: '会话标题', description: '为新会话自动生成简短的摘要标题。' },
        defaults: { title: '生成默认值', description: '当 Agent 或聊天请求未指定时使用。' },
        embedder: { title: '向量化', description: '知识库和 RAG 使用的文本→向量提供商，与上方聊天提供商相互独立。保存提供商并重启服务器后，每个知识源列出的内容字段会按该知识源匹配的每一行发送给此提供商，并由提供商计费。' },
      },
      keys: {
        provider: {
          label: '默认提供商',
          help: '服务所有未指定模型的请求。',
          options: {
            gateway: 'Vercel AI Gateway',
            openai: 'OpenAI',
            anthropic: 'Anthropic',
            google: 'Google Generative AI',
            deepseek: 'DeepSeek（OpenAI 兼容）',
            dashscope: '阿里通义 DashScope（OpenAI 兼容）',
            cloudflare: 'Cloudflare AI Gateway（OpenAI 兼容）',
            siliconflow: '硅基流动 SiliconFlow（OpenAI 兼容）',
            openrouter: 'OpenRouter（OpenAI 兼容）',
          },
        },
        gateway_model: { label: 'Gateway 模型', help: '代替服务器配置中设定的模型。示例：anthropic/claude-sonnet-4.6' },
        gateway_api_key: { label: 'Gateway API Key', help: '可选 —— 仅当 Gateway 强制鉴权时需要。' },
        openai_api_key: { label: 'OpenAI API Key', help: '代替服务器配置中设定的密钥，加密存储。' },
        openai_model: { label: '模型', help: '默认模型 ID。Agent 级覆盖优先生效。' },
        openai_base_url: { label: 'Base URL', help: '用于 Azure OpenAI 或自建网关。留空走 api.openai.com。' },
        anthropic_api_key: { label: 'Anthropic API Key', help: '代替服务器配置中设定的密钥，加密存储。' },
        anthropic_model: { label: '模型' },
        google_api_key: { label: 'Google API Key', help: '代替服务器配置中设定的密钥，加密存储。' },
        google_model: { label: '模型' },
        deepseek_api_key: { label: 'DeepSeek API Key', help: 'sk-…，在 platform.deepseek.com 签发。' },
        deepseek_model: { label: '模型', help: '示例：deepseek-flash、deepseek-v4-pro。' },
        dashscope_api_key: { label: 'DashScope API Key', help: 'sk-…，在 dashscope.console.aliyun.com 签发。' },
        dashscope_model: { label: '模型', help: '示例：qwen3.7-plus、qwen4-max、qwen3.8-flash。' },
        cloudflare_account_id: { label: 'Cloudflare Account ID', help: '来自 Cloudflare 控制台 URL 的 32 位十六进制 ID。' },
        cloudflare_gateway_id: { label: 'Gateway ID', help: '在 Cloudflare → AI Gateway 中配置的网关名称，默认为「default」。' },
        cloudflare_api_key: { label: 'Cloudflare AI Gateway Token', help: '在 AI Gateway →「API tokens」标签页签发（cfut_… 或 sk_…）。' },
        cloudflare_model: {
          label: '模型',
          help: '格式：provider/model。允许的提供商（依据 Cloudflare /compat）：anthropic、openai、groq、mistral、cohere、perplexity、workers-ai、google-ai-studio、vertex、grok、deepseek、cerebras、baseten、parallel。',
        },
        siliconflow_api_key: { label: 'SiliconFlow API Key' },
        siliconflow_model: { label: '模型', help: '示例：Qwen/Qwen3.8-27B、deepseek-ai/DeepSeek-V4.1-Flash、zai-org/GLM-5.3。' },
        openrouter_api_key: { label: 'OpenRouter API Key', help: 'sk-or-…' },
        openrouter_model: { label: '模型', help: '格式：provider/model（例如 anthropic/claude-sonnet-4.6、google/gemini-3.6-flash）。' },
        title_generation_enabled: { label: '自动为会话生成摘要标题', help: '开启后，助手首次回复后会让 LLM 生成一个简短标题。关闭可节省 tokens，或将标题留空，由用户手动为会话命名。' },
        title_max_length: { label: '标题最大长度（字符）', help: '生成标题的硬上限，超出部分在服务端截断。' },
        temperature: { label: '温度', help: '0 = 确定性，2 = 高度发散。内置助手在改动此项之前使用 0.2。自带温度的 Agent 或请求仍用自己的值。部分模型会忽略此设置，主要是先推理再回答的模型。' },
        max_tokens: { label: '最大输出 tokens', help: '模型单次调用最多输出的 token 数，思考过程也计算在内。设得过低，回答会被截断。留空则使用模型自身的上限。自带上限的 Agent 或请求仍用自己的值。' },
        request_timeout_ms: { label: '请求超时（毫秒）',
          help: '单次调用模型最长等待多久，超时即停止。一次回答可能包含多次调用。留空则使用 AI 服务自身的时限。' },
        default_model: { label: '默认模型', help: '默认提供商的模型之一。留空则使用其第一个模型。' },
        gateway_enabled: { label: 'Vercel AI Gateway' },
        openai_enabled: { label: 'OpenAI' },
        anthropic_enabled: { label: 'Anthropic' },
        google_enabled: { label: 'Google Generative AI' },
        deepseek_enabled: { label: 'DeepSeek' },
        dashscope_enabled: { label: '阿里通义 DashScope' },
        cloudflare_enabled: { label: 'Cloudflare AI Gateway' },
        siliconflow_enabled: { label: '硅基流动 SiliconFlow' },
        openrouter_enabled: { label: 'OpenRouter' },
        gateway_models: { label: '更多模型', help: '该提供商的其他模型 ID，每行一个。上面的模型排在最前。' },
        openai_models: { label: '更多模型', help: '该提供商的其他模型 ID，每行一个。上面的模型排在最前。' },
        anthropic_models: { label: '更多模型', help: '该提供商的其他模型 ID，每行一个。上面的模型排在最前。' },
        google_models: { label: '更多模型', help: '该提供商的其他模型 ID，每行一个。上面的模型排在最前。' },
        deepseek_models: { label: '更多模型', help: '该提供商的其他模型 ID，每行一个。上面的模型排在最前。' },
        dashscope_models: { label: '更多模型', help: '该提供商的其他模型 ID，每行一个。上面的模型排在最前。' },
        cloudflare_models: { label: '更多模型', help: '该提供商的其他模型 ID，每行一个。上面的模型排在最前。' },
        siliconflow_models: { label: '更多模型', help: '该提供商的其他模型 ID，每行一个。上面的模型排在最前。' },
        openrouter_models: { label: '更多模型', help: '该提供商的其他模型 ID，每行一个。上面的模型排在最前。' },
        structured_output_provider: {
          label: '提供商',
          help: '一个已开启的提供商。留空则使用默认提供商。',
          options: {
            gateway: 'Vercel AI Gateway',
            openai: 'OpenAI',
            anthropic: 'Anthropic',
            google: 'Google Generative AI',
            deepseek: 'DeepSeek（OpenAI 兼容）',
            dashscope: '阿里通义 DashScope（OpenAI 兼容）',
            cloudflare: 'Cloudflare AI Gateway（OpenAI 兼容）',
            siliconflow: '硅基流动 SiliconFlow（OpenAI 兼容）',
            openrouter: 'OpenRouter（OpenAI 兼容）',
          },
        },
        structured_output_model: { label: '模型', help: '该提供商的模型之一。留空则使用其第一个模型。' },
        embedder_provider: {
          label: '提供商',
          help: '服务启动时读取：任何向量化设置保存后，需重启服务才会生效。',
          options: {
            none: '禁用（不做向量化）',
            openai: 'OpenAI',
            azure: 'Azure OpenAI',
            dashscope: '阿里通义 DashScope',
            zhipu: '智谱 BigModel',
            siliconflow: '硅基流动 SiliconFlow',
            doubao: '火山引擎 Doubao',
            minimax: 'MiniMax',
            ollama: 'Ollama（本地）',
            custom: '自定义（OpenAI 兼容）',
          },
        },
        embedder_api_key: { label: '向量化 API Key', help: '作为 Authorization Bearer 发送。Ollama 任意非空值均可。' },
        embedder_model: { label: '模型', help: '示例 — OpenAI：text-embedding-3-small · 阿里通义：text-embedding-v3 · 智谱：embedding-3 · 硅基流动：BAAI/bge-m3 · Ollama：bge-m3' },
        embedder_base_url: { label: 'Base URL', help: '端点根路径（不含 /embeddings）。预设会自动填充，可覆盖为代理或自建网关。' },
        embedder_dimensions: { label: '维度', help: '覆盖输出维度（仅 Matryoshka 模型支持）。留空使用模型默认值。' },
        embedder_batch_size: { label: '批量大小', help: '每次请求发送给向量化服务商的 chunk 数。命中速率/大小限制时调小。' },
      },
      actions: {
        test: { label: '测试连接' },
        test_gateway: { label: '测试连接' },
        test_openai: { label: '测试连接' },
        test_anthropic: { label: '测试连接' },
        test_google: { label: '测试连接' },
        test_deepseek: { label: '测试连接' },
        test_dashscope: { label: '测试连接' },
        test_cloudflare: { label: '测试连接' },
        test_siliconflow: { label: '测试连接' },
        test_openrouter: { label: '测试连接' },
        test_embedder: { label: '测试向量化' },
        reset: { label: '重置为环境变量默认值' },
      },
    },

    knowledge: {
      title: '知识库',
      description: '知识源的索引默认值。向量化提供商在「AI 模型服务 → 向量化」中设置，保存后重启服务器才生效。知识源本身在「应用搭建 → AI → 知识源」中创建。',
      groups: {
        indexing: { title: '索引默认值', description: '在知识源上单独设定的值优先于这些默认值。' },
      },
      keys: {
        chunk_target: { label: '片段最大长度（字符）', help: '知识服务切分文档时每个片段的最大字符数，片段可以更短。知识源自身设置的大小优先；嵌入模型的输入上限可能将其调低。' },
      },
    },

    lifecycle: {
      title: '数据保留',
      description: '系统记录保留多久，以及表增长过快时何时提醒。平台每次运行清理时应用这些设置。',
      keys: {
        enabled: {
          label: '清理到期记录',
          help: '关闭后不再运行清理：不会清除或归档任何记录，表会一直增长。',
        },
        retention_overrides: {
          label: '自定义保留时长',
          help: '某个对象的记录保留多久，用来替代它的默认值。没有在这里列出的对象按默认值保留。超过时长的记录会被永久清除；有归档的对象则移入归档。按组织设置，因此受监管的组织可以保留数年，开发用的组织只保留数天。短于某项平台功能所需最短时长（例如作业队列的重复检查）的设置不会生效，继续按默认值保留。',
          keyColumn: { label: '对象' },
          columns: { maxAge: { label: '从创建起保留' }, expireAfter: { label: '从其他日期起保留' } },
        },
        quotas: {
          label: '记录数上限',
          help: '每个对象最多应有多少条记录。超出时在服务器日志中写入一条警告，不会清除任何记录。',
          keyColumn: { label: '对象' },
          columns: { max_rows: { label: '最大记录数' } },
        },
        quota_defaults: {
          label: '默认记录数上限',
          help: '上面没有列出的对象按其数据类别使用的上限。',
          keyColumn: { label: '数据类别' },
          columns: { max_rows: { label: '最大记录数' } },
          options: { audit: '审计记录', telemetry: '运行与活动日志', transient: '临时记录', event: '事件消息' },
        },
        growth_alert_rows: {
          label: '增长提醒（两次清理之间新增的记录数）',
          help: '某张表在两次清理之间新增的记录超过此数时，在服务器日志中写入一条警告。0 表示关闭。',
        },
      },
    },
  },
};
