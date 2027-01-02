// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { PlatformTranslationData } from '@objectstack/spec/system';
import { countryOptionLabels } from '../manifests/company.manifest.js';

/**
 * 日本語 (ja-JP) — built-in settings manifest translations.
 */
export const jaJP: PlatformTranslationData = {
  settingsCommon: {
    sourceLabels: {
      env: '環境変数',
      global: 'グローバル',
      tenant: '組織',
      user: 'ユーザー',
      default: 'デフォルト',
    },
  },
  settings: {
    mail: {
      title: 'メールチャネル',
      description: 'このシステムのメールを送信するサーバーまたはプロバイダー。招待、パスワードの再設定、通知のメールを届けるには、まずここを設定します。システム全体に影響します。',
      groups: {
        provider: { title: 'プロバイダー', description: 'このシステムの送信方法を選択します。' },
        smtp: { title: 'SMTP' },
        api_key: { title: 'API キー' },
        from_address: { title: '差出人アドレス' },
        delivery: { title: '配信方法', description: '送信メールをプロバイダーに渡す方法。' },
        notifications: { title: '通知メール', description: '通知メールで受信者に表示する内容。' },
      },
      keys: {
        provider: {
          label: 'プロバイダー',
          help: 'このサーバーが実際に配信できるプロバイダーのみを表示しています。'
            + 'SendGrid と Amazon SES は SMTP として設定します。',
          options: {
            smtp: 'SMTP',
            resend: 'Resend',
            postmark: 'Postmark',
            log: '送信しない(ログのみ — 実際には配信されません)',
          },
        },
        smtp_host: { label: 'ホスト', help: '例: smtp.example.com' },
        smtp_port: { label: 'ポート' },
        smtp_secure: { label: 'TLS を使用' },
        smtp_user: { label: 'ユーザー名' },
        smtp_password: { label: 'パスワード' },
        api_key: { label: 'API キー' },
        from_email: { label: '差出人アドレス', help: '例: no-reply@example.com' },
        from_name: {
          label: '差出人名',
          help: '空欄の場合は製品名(ブランディング)を使用し、未設定ならこのデプロイの名前を使用します。',
        },
        queue_delivery: {
          label: '永続キュー配信',
          help: '各メッセージをインライン送信ではなくジョブキューに渡します。配信に失敗してもワーカーが'
            + 'バックオフ付きで再試行し、再起動後も失われません。永続アダプターを備えたキュー機能が必要です。'
            + '「テストメール送信」は常にインラインで送信します。',
        },
        sender_avatar_outside_recipients: {
          label: '組織外の受信者に送信者の画像を表示',
          help: '通知メールには操作した人の画像がメッセージに埋め込まれて表示されます。組織のメンバーには画像があれば表示され、組織外の受信者にはこの設定がオンのときのみ表示されます。',
        },
      },
      actions: {
        test: { label: 'テストメール送信' },
      },
    },

    branding: {
      title: 'ブランディング',
      description:
        'コンソールとサインインページに表示される名前・ロゴ・カラー。' +
        '未設定の値はデプロイメント自身のブランディングに従います。',
      groups: {
        identity: { title: 'アイデンティティ' },
        appearance: { title: '外観' },
      },
      keys: {
        workspace_name: {
          label: '製品名',
          help:
            'コンソール、サインインページ、ブラウザのタイトルに表示される製品名。' +
            'サインインメール、認証アプリ、MCP サインインでも使われます。' +
            '空欄にすると、このデプロイで設定された名前が使われます。' +
            'これは組織自体の名前ではありません。組織自体の名前は「会社設定 → 会社情報」の先頭で変更します。',
        },
        accent_color: {
          label: 'ブラウザーとサインインの色',
          help: 'ブラウザーのタブバーとインストール済みアプリの色で、サインイン・登録・パスワードページのメインカラーにもなります。各アプリは独自のカラーを保持します。',
        },
        logo_url: {
          label: 'ロゴ URL',
          help: 'サインインページ、読み込み画面、ホームのヘッダーに表示されます。例: https://…/logo.svg',
        },
      },
    },

    auth: {
      title: 'サインイン方法',
      description: '登録とサインインの方法、およびパスワードとセッションのルール。サインインを広げる、または厳しくするときに変更します。システム全体の全員に影響します。',
      groups: {
        email_password: {
          title: 'メールとパスワード',
          description: 'ローカルのメール/パスワードサインインとセルフサービス登録を制御します。',
        },
        membership: {
          title: 'メンバーシップ',
          description: '新しく作成されたユーザーが所属する先。上のセルフサービス登録と対になる設定です。',
        },
        audience: {
          title: '登録対象',
          description: 'このシステムのアプリのユーザーになれる対象。「メールドメイン」ではメール確認が常に強制されます。「オープン」でも強制されますが、デプロイ側で無効にできます。このコンソールで保存した値では無効にできません。招待、管理者による作成、SCIM プロビジョニング、エンタープライズ SSO はどのポスチャでも許可されます。',
        },
        password_policy: {
          title: 'パスワードポリシー',
          description: 'サインアップおよびパスワードリセット時に認証プロバイダーが強制する長さ制限。',
        },
        anti_abuse: {
          title: '不正利用対策',
          description: 'ブルートフォース対策:ID ごとのアカウントロックと、認証エンドポイントへの IP ごとのレート制限。',
        },
        multi_factor: {
          title: '多要素',
          description: 'メンバーに認証アプリ(TOTP)でのアカウント保護を必須にします。',
        },
        sessions: {
          title: 'セッション',
          description: 'サインイン済みセッションの有効期間。',
        },
        network: {
          title: 'ネットワーク',
          description: 'ユーザーがどこから認証できるかを制限します。',
        },
        api_keys: {
          title: 'API キー',
          description: '個人 API キーの有効期間。期限切れ、非アクティブ期間を超えて未使用、または失効したキーはそれぞれのエラーコードで拒否され、対処は常に新しいキーの作成です。',
        },
        social: {
          title: 'ソーシャルサインイン',
          description:
            '組み込みの Google サインインプロバイダーを設定します。サーバー設定で指定した認証情報が優先されます。',
        },
      },
      keys: {
        email_password_enabled: {
          label: 'メール/パスワードログインを有効化',
          confirmOffText: 'パスワードでサインインしているユーザーは、別のサインイン方法が必要になります。',
        },
        signup_enabled: {
          label: 'メールでの新規登録を許可',
          help: 'メールとパスワードによる新規登録フォームを開きます。誰を受け入れるかは下の「セルフ登録の対象」が決めます。「招待のみ」では保留中の招待を持つアドレスのみ、「メールドメイン」では許可リストのドメインと招待済みのアドレス、「オープン」では誰でも受け入れます。オフにすると、どの対象でもフォームが閉じ、招待済みのアドレスも登録できません。',
        },
        require_email_verification: { label: 'メール確認を必須にする' },
        membership_policy: {
          label: '新規ユーザーのメンバーシップ',
          help: '「自動」はすべての新規ユーザーをこのデプロイの既定組織に紐付けます。「招待のみ」では、組織の作成、招待の承諾、管理者による追加、SSO のジャストインタイムプロビジョニングといった明示的な行為によってのみメンバーシップが付与されます。',
          options: {
            auto: '既定の組織に自動的に参加',
            'invite-only': '招待のみ — 自動では参加しない',
          },
        },
        audience_posture: {
          label: 'セルフ登録の対象',
          help: '「招待のみ」はセルフ登録を閉じます。ユーザーは運用側の行為(招待、管理者による作成/インポート、SCIM、エンタープライズ SSO)によってのみ作成されます。「メールドメイン」は下の許可リストのドメインにのみ開放し、「オープン」は誰でも登録できます。「メールドメイン」と「オープン」では下のセルフ登録権限セットの指定が必要です。「メールドメイン」ではメール確認が常に強制されます。「オープン」でも強制されますが、サーバー設定で無効にできます。このコンソールで無効にすることは「オープン」では拒否されます。',
          options: {
            invite_only: '招待のみ — セルフ登録なし(既定)',
            email_domain: '許可リストのメールドメインのみ',
            open: 'オープン — 誰でもセルフ登録可能',
          },
        },
        audience_allowed_email_domains: {
          label: '許可するメールドメイン',
          help: '裸のドメイン名を 1 行に 1 つ、またはカンマ区切りで指定します(例: acme.com)。完全一致・大文字小文字は区別しません。サブドメインは個別に指定が必要で、ワイルドカードは使えません。',
        },
        audience_self_registration_permission_set: {
          label: 'セルフ登録の権限セット',
          help: '各セルフ登録ユーザーに付与される権限セット名。標準のメンバー権限セットは使用できます。完全な管理者権限セットは拒否されます。セルフ登録を許可する対象では必須です。',
        },
        password_min_length: { label: 'パスワードの最小文字数' },
        password_max_length: { label: 'パスワードの最大文字数', help: '非常に長いパスワードのハッシュ化によるサービス拒否を防ぎます。' },
        password_reject_breached: {
          label: '漏洩済みパスワードを拒否',
          help: 'Have I Been Pwned(k-匿名レンジチェック。パスワード全体は送信しません)により、公開漏洩コーパスに含まれるパスワードをブロックします。',
        },
        password_require_complexity: {
          label: '複雑なパスワードを要求',
          help: 'サインアップおよびパスワード変更/リセット時に、複数の文字種(大文字・小文字・数字・記号)の組み合わせを要求します。',
        },
        password_min_classes: {
          label: '最小文字種数',
          help: 'パスワードに含める必要がある文字種(大文字/小文字/数字/記号の4種)の数。',
        },
        password_history_count: {
          label: 'パスワード履歴(再利用禁止)',
          help: '変更/リセット時に、直近この数のパスワードの再利用を禁止します。0 で無効。',
        },
        password_expiry_days: {
          label: 'パスワード有効期限(日)',
          help: 'この日数を過ぎるとパスワード変更を強制します。0 で無効。期限切れの間、ユーザーはパスワードを変更するまでデータにアクセスできません。',
        },
        lockout_threshold: {
          label: 'アカウントロックのしきい値',
          help: '連続してこの回数サインインに失敗するとアカウントをロックします(パスワードの誤りと二要素コードの誤りの両方を数えます)。ロック中は正しい資格情報でもサインインを拒否します。0 でパスワード段階のロックを無効化しますが、二要素認証はセッション発行前の最後の確認であるため、組み込みの上限(15 分間に 10 回)を保ちます。',
        },
        lockout_duration_minutes: {
          label: 'ロック時間(分)',
          help: 'しきい値を超えた後、アカウントがロックされ続ける時間。どちらのサインイン段階でも同じです。',
        },
        rate_limit_max: {
          label: '認証レート制限:最大リクエスト数',
          help: 'サインイン / サインアップ / パスワードリセットの各エンドポイントに対する、IP ごと・時間枠ごとの最大リクエスト数。',
        },
        rate_limit_window_seconds: {
          label: '認証レート制限:時間枠(秒)',
          help: '上記のリクエスト上限を数える移動時間枠。',
        },
        mfa_required: {
          label: '多要素認証を必須にする',
          options: { off: 'オフ', administrators: '管理者', everyone: '全員' },
          help: '認証アプリを登録していないユーザーは、猶予期間の終了後にデータへのアクセスをブロックされます。これを有効にすると、ユーザーが登録できるよう二要素機能もオンになります。',
        },
        mfa_grace_period_days: {
          label: 'MFA 猶予期間(日)',
          help: 'ハードブロックまでに登録を延期できる期間。0 で即時ブロック。',
        },
        session_expiry_days: { label: 'セッション有効期間(日)', help: 'サインインからこの日数でセッションが失効します。' },
        session_refresh_days: { label: '更新しきい値(日)', help: 'アクティブなセッションがこの期間を超えると延長されます。' },
        session_idle_timeout_minutes: {
          label: 'アイドルタイムアウト(分)',
          help: 'この分数、無操作が続くとユーザーをサインアウトします。0 で無効。',
        },
        session_absolute_max_hours: {
          label: 'セッションの絶対有効期間(時間)',
          help: 'アクティビティに関係なく、サインインからこの時間で再認証を強制します。0 で無効。',
        },
        max_concurrent_sessions_per_user: {
          label: 'ユーザーあたりの最大同時セッション数',
          help: 'ユーザーごとの同時サインインセッション数を制限します。上限を超えると古いものからサインアウトされます。0 で無制限。',
        },
        allowed_ip_ranges: {
          label: '許可 IP レンジ',
          help: 'これらのアドレスからのサインインのみを許可します。設定すると、この範囲外からのサインインを拒否し、サーバーがクライアントアドレスを特定できないリクエストも拒否します。空欄で制限なし。判定には接続元のアドレスを使います。リバースプロキシの背後に配置する場合は、サーバー設定でそのプロキシを信頼すると、元のクライアントアドレスが判定に使われます。形式：CIDR レンジまたは正確な IP(1行に1つ、またはカンマ区切り)。例:203.0.113.0/24。',
        },
        api_key_default_expiry_days: {
          label: 'キーの既定の有効期間(日)',
          help: '有効期限を指定せずに作成したキーは、作成からこの日数で期限切れになります。下の最大有効期間を超えることはありません。',
        },
        api_key_max_expiry_days: {
          label: 'キーの最大有効期間(日)',
          help: '新しいキーが指定できる最も遠い有効期限(作成時から数えます)。これより長いものは拒否されます。ちょうどこの日数は受け付けます。',
        },
        api_key_inactivity_days: {
          label: '非アクティブによる失効(日)',
          help: 'この日数のあいだ使用記録のないキーは拒否されます。失効(revoke)はされません。新しいキーを作成してください。一度も使われていないキーは作成時から、それが下のポリシー開始時刻より古い場合はポリシー開始時刻から数えます。0 で非アクティブ失効をオフにします。',
        },
        api_key_policy_started_at: {
          label: 'キーポリシーの開始時刻',
          help: 'サーバーがこのポリシーで初めて動作したときに自動で記録されます(UTC、ISO 8601)。それ以前に有効期限なしで作成されたキーはこの時刻の 1 年後に期限切れになり、使用記録のないキーはこの時刻から非アクティブ期間を数えます。変更すると、まだ日付が付いていないキーの両方の日付が動きます。',
        },
        google_enabled: {
          label: 'Google ログインを有効化',
          help: 'クライアント ID とクライアントシークレットの両方が利用できると Google サインインを提供します。値は下に保存したもの、またはサーバー設定(保存した値より優先)から取得されます。両方が利用できるまでは、オンでもログインページに Google ボタンは表示されません。オフにすると、サーバーが両方を設定していても Google サインインを取り下げます。OAuth クライアントは Google Cloud Console で作成してください。',
        },
        google_client_id: {
          label: 'Google クライアント ID',
          help: 'Google Cloud Console の OAuth クライアント ID。サーバー設定で指定することもできます。',
        },
        google_client_secret: {
          label: 'Google クライアントシークレット',
          help: '保存時に暗号化されます。サーバー設定で指定することもできます。',
        },
      },
    },

    sms: {
      title: 'SMS チャネル',
      description: 'このシステムの SMS を送信するプロバイダー。サインイン用コード、招待、通知を SMS で送る場合に設定します。システム全体に影響します。',
      groups: {
        provider: { title: 'プロバイダー', description: 'このシステムが送信 SMS をどう送るかを選択します。' },
        aliyun: { title: 'Aliyun SMS' },
        twilio: { title: 'Twilio' },
        limits: { title: '送信上限', description: 'この配備の送信 SMS 量を制限します。SMS は有料チャネルで、1 通ごとに実費が発生します。' },
      },
      keys: {
        provider: {
          label: 'プロバイダー',
          options: { log: 'なし（ログのみ — 実送信しない）', aliyun: 'Aliyun SMS', twilio: 'Twilio' },
        },
        aliyun_access_key_id: { label: 'AccessKey ID' },
        aliyun_access_key_secret: { label: 'AccessKey Secret' },
        aliyun_sign_name: { label: '署名' },
        aliyun_template_code: {
          label: '既定テンプレートコード',
          help: '送信時にテンプレートが指定されない場合に使用します。単一の ${content} 変数を持つ汎用テンプレートで、一般的な通知 SMS を送信できます。',
        },
        twilio_account_sid: { label: 'Account SID' },
        twilio_auth_token: { label: 'Auth トークン' },
        twilio_from_number: {
          label: '送信元番号',
          help: 'E.164 形式の送信者。例:+15005550006。これか Messaging Service SID のいずれかが必要です。',
        },
        twilio_messaging_service_sid: { label: 'Messaging Service SID' },
        daily_quota: {
          label: '1 日の送信上限',
          help: 'この配備が UTC の 1 日あたりに送信できる SMS の上限数（OTP サインイン・招待・通知を含む）。0 は無制限。上限を超える送信は 00:00 UTC まで拒否されます。',
        },
      },
      actions: { test: { label: 'テスト SMS を送信' } },
    },

    company: {
      title: '会社情報',
      description: '会社の登記名、住所、税務 ID、主担当者。システムの利用開始時に入力し、変更があれば更新します。この組織だけに影響します。',
      groups: {
        identity: { title: 'アイデンティティ' },
        address: { title: '登記住所' },
        contact: { title: '連絡先' },
      },
      keys: {
        legal_name: { label: '登記名', help: '契約書や請求書に使う、組織の登記上の正式名称。保存するまでは組織の名前と同じです。' },
        registration_number: { label: '登記番号', help: '会社の登記 / 設立番号（例:EIN、会社番号）。' },
        tax_id: { label: '税務 / VAT ID', help: '請求書に表示される税務識別番号(例:VAT、GST、ABN)。' },
        address_line1: { label: '住所 1' },
        address_line2: { label: '住所 2' },
        city: { label: '市区町村' },
        state: { label: '都道府県 / 州' },
        postal_code: { label: '郵便番号' },
        country: {
          label: '国',
          help: '登記住所の国。国名を入力してリストから選択します。',
          options: countryOptionLabels('ja-JP'),
        },
        phone: { label: '電話', help: '会社の代表電話番号です。形式は問いませんが、国番号から書くことをお勧めします（例:+1 415 555 0100、E.164 形式）。' },
        website: { label: 'ウェブサイト', help: '例:https://example.com' },
        primary_contact_name: { label: '主担当者名' },
        primary_contact_email: { label: '主担当者メール', help: '例:ops@example.com' },
      },
    },

    localization: {
      title: '言語と地域',
      description: 'この組織の既定のタイムゾーン、言語、国、通貨、会計年度。日付と金額はここに従うため、利用開始時に確認してください。この組織だけに影響します。',
      groups: {
        region: { title: '地域' },
        finance: { title: '財務' },
      },
      keys: {
        timezone: {
          label: '既定のタイムゾーン',
          help: '数式での「今日」がどの日か、レポートでの日付のまとめ方、日付と時刻の表示方法を決めます。都市名または IANA タイムゾーン名（例:Asia/Tokyo）で検索できます。',
          options: {
            UTC: 'UTC',
            'America/Los_Angeles': '(UTC−08/−07) ロサンゼルス',
            'America/Denver': '(UTC−07/−06) デンバー',
            'America/Chicago': '(UTC−06/−05) シカゴ',
            'America/New_York': '(UTC−05/−04) ニューヨーク',
            'America/Sao_Paulo': '(UTC−03) サンパウロ',
            'Europe/London': '(UTC±00/+01) ロンドン',
            'Europe/Paris': '(UTC+01/+02) パリ',
            'Europe/Berlin': '(UTC+01/+02) ベルリン',
            'Europe/Moscow': '(UTC+03) モスクワ',
            'Asia/Dubai': '(UTC+04) ドバイ',
            'Asia/Kolkata': '(UTC+05:30) コルカタ',
            'Asia/Singapore': '(UTC+08) シンガポール',
            'Asia/Shanghai': '(UTC+08) 上海',
            'Asia/Tokyo': '(UTC+09) 東京',
            'Australia/Sydney': '(UTC+10/+11) シドニー',
            'Pacific/Auckland': '(UTC+12/+13) オークランド',
          },
        },
        locale: { label: '既定の言語', help: 'メッセージの言語と、数値・日付の表示形式を決めます。BCP-47 ロケール（例：ja-JP）で指定します。' },
        default_country: {
          label: '既定の国',
          help: '住所と電話の既定に使用します。国名を入力してリストから選択します。',
          options: countryOptionLabels('ja-JP'),
        },
        currency: {
          label: '既定の通貨',
          help: '通貨フィールドが通貨を指定しない場合に使う通貨です。ISO 4217 コード（例：JPY）で指定します。',
          options: {
            USD: 'USD — 米ドル',
            EUR: 'EUR — ユーロ',
            GBP: 'GBP — 英ポンド',
            JPY: 'JPY — 日本円',
            CNY: 'CNY — 中国人民元',
            INR: 'INR — インドルピー',
            AUD: 'AUD — オーストラリアドル',
            CAD: 'CAD — カナダドル',
            BRL: 'BRL — ブラジルレアル',
          },
        },
        fiscal_year_start: {
          label: '会計年度の開始月',
          help: '会計年度の最初の月 — レポートの「今四半期 / 会計年度」を決定します。',
          options: {
            january: '1月',
            february: '2月',
            march: '3月',
            april: '4月',
            may: '5月',
            june: '6月',
            july: '7月',
            august: '8月',
            september: '9月',
            october: '10月',
            november: '11月',
            december: '12月',
          },
        },
      },
    },

    calendar_feeds: {
      title: 'カレンダー購読',
      description: 'この組織のメンバーが、非公開リンクでカレンダービューを Apple カレンダー、Google カレンダー、Outlook に購読できるかどうか。',
      keys: {
        enabled: {
          label: 'カレンダー購読を許可',
          help: 'オンにすると、メンバーはカレンダービューの非公開リンクを作成し、自分のカレンダーアプリに追加できます。アプリが読み取れるのは、そのメンバー自身が見られる内容だけです。オフにすると、この組織のすべてのリンクが直ちに停止し、新しいリンクも作成できません。再びオンにすると、削除されていないリンクは元どおり使えます。',
        },
      },
    },

    access_policy: {
      title: 'アクセスポリシー',
      description: 'この組織のサインイン制限です。デプロイの認証設定は常に適用され、ここではそれに制限を追加することしかできません。',
      groups: {
        network: { title: 'ネットワーク', description: 'この組織のメンバーがサインインできる場所。' },
        sessions: { title: 'セッション', description: 'メンバーのセッションの有効期間。各上限はデプロイの上限より短くすることしかできません。' },
        multi_factor: { title: '多要素認証', description: 'この組織で認証アプリ (TOTP) によるアカウント保護が必須となる人。' },
      },
      keys: {
        allowed_ip_ranges: {
          label: '許可する IP 範囲',
          help: 'メンバーがこの組織を使えるのは、これらのアドレスからのみです。設定すると、この範囲外からはメンバーのこの組織のセッションが開かれず、その後範囲外から届いたセッションはサインアウトされます。サーバーがクライアントアドレスを特定できないリクエストも同様です。デプロイが許可 IP レンジを設定している場合、各レンジはその内側に収まる必要があり、リストには保存操作を行うアドレスを含める必要があります。空欄の場合はデプロイのレンジのみが適用されます。プラットフォーム管理者にはデプロイのレンジのみが適用されます。形式：CIDR レンジまたは正確な IP（1行に1つ、またはカンマ区切り）。例：203.0.113.0/24。',
        },
        session_idle_timeout_minutes: {
          label: 'アイドルタイムアウト (分)',
          help: 'この分数、無操作が続くとメンバーをサインアウトします。デプロイがアイドルタイムアウトを設定している場合、それより長くはできません。0 でデプロイのアイドルタイムアウトを使用します。',
        },
        session_absolute_max_hours: {
          label: 'セッションの最大有効期間 (時間)',
          help: 'アクティビティに関係なく、サインインからこの時間で再認証を強制します。デプロイが有効期間を設定している場合、それより長くはできません。0 でデプロイの有効期間を使用します。',
        },
        max_concurrent_sessions_per_user: {
          label: 'ユーザーあたりの最大同時セッション数',
          help: 'この組織でのメンバーの同時サインインセッション数を制限します。上限を超えると古いものからサインアウトされ、他の組織のセッションは数えられず、サインアウトもされません。サインイン時と、メンバーがこの組織に切り替えたときに確認します。デプロイが上限を設定している場合、それより大きくはできません（デプロイの上限は引き続きメンバーのすべてのセッションを数えます）。0 でデプロイの上限のみが適用されます。',
        },
        mfa_required: {
          label: '多要素認証を必須にする',
          options: { off: 'オフ', administrators: '管理者', everyone: '全員' },
          help: '認証アプリの使用を必須とする対象：管理者（プラットフォーム管理者、組織管理者、委任された管理者）または全員。対象者のうち未登録の人は、デプロイの猶予期間が終わるとデータへのアクセスをブロックされます。デプロイより弱いレベルは拒否されます。「オフ」でデプロイの要件に従います。このデプロイで二要素認証がオンになっている必要があり、オフの間は要件の保存が拒否されます。',
        },
      },
    },

    storage: {
      title: 'ファイルストレージ',
      description: '添付ファイルなど、アップロードしたファイルの保存先。このサーバーのディスクか、オブジェクトストレージを選びます。ファイルのアップロードが始まる前に決めてください。システム全体に影響します。',
      groups: {
        adapter: { title: 'バックエンド', description: 'アップロードファイルの保存先を選択します。' },
        local: { title: 'ローカル' },
        s3: { title: 'S3' },
        limits: { title: '制限' },
      },
      keys: {
        adapter: {
          label: 'アダプター',
          options: { local: 'ローカルファイルシステム', s3: 'S3 / S3 互換' },
        },
        local_root: { label: 'ルートディレクトリ',
          help: 'ファイルを保存するファイルシステムパス。相対パスはサーバーの CWD から解決されます。' },
        s3_bucket: { label: 'バケット',
          help: '共有ホストバケット。プロジェクト毎のファイルは projects/<environmentId>/ プレフィックスで分離されます。' },
        s3_region: { label: 'リージョン', help: '例: us-east-1' },
        s3_endpoint: { label: 'エンドポイント',
          help: 'S3 互換プロバイダ (R2, MinIO, Wasabi) のカスタムエンドポイント。AWS S3 の場合は空欄。' },
        s3_access_key_id: { label: 'アクセスキー ID' },
        s3_secret_access_key: { label: 'シークレットアクセスキー' },
        s3_force_path_style: { label: 'パススタイル URL を強制',
          help: 'MinIO や多くの S3 互換プロバイダで有効化。AWS S3 では無効化。' },
        presigned_ttl: { label: '署名付き URL の有効期間 (秒)' },
        session_ttl: { label: 'アップロードセッション TTL (秒)',
          help: 'チャンクアップロードの再開可能期間。' },
        max_upload_mb: { label: '最大アップロードサイズ (MB)' },
      },
      actions: {
        test: { label: '接続テスト' },
      },
      banners: {
        adapter_switch_warning: { title: '既存ファイルは移行されません',
          text: 'アダプターを切替えても既存ファイルは移行されません。以前のアダプターでアップロードされたファイルは新しいアダプターからアクセスできなくなります。' },
      },
    },

    ai: {
      title: 'AI モデルサービス',
      description: 'プラットフォームの AI が使うプロバイダー、モデル、キー。AI 機能を使う前に設定します。システム全体に影響します。',
      groups: {
        provider: { title: 'プロバイダー',
          description: 'モデルを使用できるプロバイダーをそれぞれオンにします。既定のプロバイダーは常にオンです。' },
        structured_output: { title: '構造化出力',
          description: '決まったデータ形式で答える必要がある呼び出しに使うモデルです。空欄の場合は既定のモデルを使います。' },
        gateway: { title: 'Vercel AI Gateway',
          description: 'マルチプロバイダールーター。モデルは provider/model の形式で指定します（例: anthropic/claude-sonnet-4.6）。' },
        openai: { title: 'OpenAI' },
        anthropic: { title: 'Anthropic' },
        google: { title: 'Google' },
        deepseek: { title: 'DeepSeek', description: 'https://api.deepseek.com の OpenAI 互換 API。Base URL は自動入力されます。' },
        dashscope: { title: 'Alibaba Cloud DashScope', description: 'dashscope.aliyuncs.com/compatible-mode/v1 の OpenAI 互換エンドポイント。Base URL は自動入力されます。' },
        cloudflare: { title: 'Cloudflare AI Gateway', description: 'Cloudflare AI Gateway 経由で OpenAI 互換モデルをプロキシします。' },
        siliconflow: { title: 'SiliconFlow', description: 'api.siliconflow.cn/v1 の OpenAI 互換エンドポイント。Base URL は自動入力されます。' },
        openrouter: { title: 'OpenRouter', description: 'openrouter.ai/api/v1 のマルチプロバイダールーター。Base URL は自動入力されます。' },
        titles: { title: '会話タイトル', description: '新しい会話に短い要約タイトルを自動生成します。' },
        defaults: { title: '生成のデフォルト値',
          description: 'エージェントまたはチャットリクエストが独自の値を指定しない場合に適用されます。' },
        embedder: { title: 'Embedder',
          description:
            'ナレッジソースと RAG が使用するテキスト → ベクトルプロバイダー。' +
            '上記のチャットプロバイダーとは独立しています。' +
            'プロバイダーを保存してサーバーを再起動すると、各ナレッジソースが列挙するコンテンツフィールドが、' +
            'ソースに一致するすべての行についてこのプロバイダーに送信され、プロバイダーから課金されます。' },
      },
      keys: {
        provider: {
          label: '既定のプロバイダー',
          help: 'モデルを指定しないすべてのリクエストを処理します。',
          options: {
            gateway: 'Vercel AI Gateway',
            openai: 'OpenAI',
            anthropic: 'Anthropic',
            google: 'Google Generative AI',
            deepseek: 'DeepSeek（OpenAI 互換）',
            dashscope: 'Alibaba Cloud DashScope（OpenAI 互換）',
            cloudflare: 'Cloudflare AI Gateway（OpenAI 互換）',
            siliconflow: 'SiliconFlow（OpenAI 互換）',
            openrouter: 'OpenRouter（OpenAI 互換）',
          },
        },
        gateway_model: { label: 'Gateway モデル',
          help: 'サーバー設定で指定したモデルの代わりに使われます。例: anthropic/claude-sonnet-4.6' },
        gateway_api_key: { label: 'Gateway API キー',
          help: '任意 — Gateway が認証を要求する場合のみ必要です。' },
        openai_api_key: { label: 'OpenAI API キー',
          help: 'サーバー設定で指定したキーの代わりに使われます。保存時に暗号化されます。' },
        openai_model: { label: 'モデル',
          help: 'デフォルトのモデル ID。エージェント単位の上書きが優先されます。' },
        openai_base_url: { label: 'Base URL',
          help: 'Azure OpenAI や自己ホスト型ゲートウェイ用の上書き。api.openai.com の場合は空欄にします。' },
        anthropic_api_key: { label: 'Anthropic API キー',
          help: 'サーバー設定で指定したキーの代わりに使われます。保存時に暗号化されます。' },
        anthropic_model: { label: 'モデル' },
        google_api_key: { label: 'Google API キー',
          help: 'サーバー設定で指定したキーの代わりに使われます。保存時に暗号化されます。' },
        google_model: { label: 'モデル' },
        deepseek_api_key: { label: 'DeepSeek API キー', help: 'sk-…。platform.deepseek.com で発行。' },
        deepseek_model: { label: 'モデル', help: '例:deepseek-flash、deepseek-v4-pro。' },
        dashscope_api_key: { label: 'DashScope API キー', help: 'sk-…。dashscope.console.aliyun.com で発行。' },
        dashscope_model: { label: 'モデル', help: '例：qwen3.7-plus、qwen4-max、qwen3.8-flash。' },
        cloudflare_account_id: { label: 'Cloudflare アカウント ID', help: 'Cloudflare ダッシュボード URL に含まれる 32 桁の 16 進数 ID。' },
        cloudflare_gateway_id: { label: 'Gateway ID', help: 'Cloudflare → AI Gateway で設定したゲートウェイ名。既定は「default」。' },
        cloudflare_api_key: { label: 'Cloudflare AI Gateway トークン', help: 'AI Gateway →「API tokens」タブで発行（cfut_… または sk_…）。' },
        cloudflare_model: {
          label: 'モデル',
          help: '形式：provider/model。使用できるプロバイダー（Cloudflare /compat による）：anthropic、openai、groq、mistral、cohere、perplexity、workers-ai、google-ai-studio、vertex、grok、deepseek、cerebras、baseten、parallel。',
        },
        siliconflow_api_key: { label: 'SiliconFlow API キー' },
        siliconflow_model: { label: 'モデル', help: '例:Qwen/Qwen3.8-27B、deepseek-ai/DeepSeek-V4.1-Flash、zai-org/GLM-5.3。' },
        openrouter_api_key: { label: 'OpenRouter API キー', help: 'sk-or-…' },
        openrouter_model: { label: 'モデル', help: '形式:provider/model（例:anthropic/claude-sonnet-4.6、google/gemini-3.6-flash）。' },
        title_generation_enabled: { label: '会話タイトルを自動要約', help: 'オンにすると、アシスタントの最初の返信の後に LLM へ短いタイトルの生成を依頼します。トークンを節約するにはオフにします。タイトルを空のままにすると、ユーザーが会話に手動で名前を付けられます。' },
        title_max_length: { label: 'タイトルの最大長（文字）', help: '生成タイトルの上限。超過分はサーバー側で切り詰められます。' },
        temperature: { label: 'Temperature',
          help: '0 = 決定的、2 = 非常に創造的。この値を変更するまで、組み込みのアシスタントは 0.2 を使います。独自の Temperature を持つエージェントやリクエストは、その値のままです。回答の前に推論するモデルを中心に、この設定を無視するモデルもあります。' },
        max_tokens: { label: '最大出力トークン数',
          help: 'モデルが 1 回の呼び出しで出力できるトークン数の上限です。思考に使う分も含みます。小さくしすぎると回答が途中で切れます。空欄の場合はモデル自身の上限を使います。独自の上限を持つエージェントやリクエストは、その値のままです。' },
        request_timeout_ms: { label: 'リクエストタイムアウト (ms)',
          help: 'モデルの 1 回の呼び出しを待つ最長時間です。超えると停止します。1 つの回答で複数回呼び出すことがあります。空欄の場合は AI サービス自身の制限時間を使います。' },
        default_model: { label: '既定のモデル', help: '既定のプロバイダーのモデルのいずれか。空欄の場合はその最初のモデルを使います。' },
        gateway_enabled: { label: 'Vercel AI Gateway' },
        openai_enabled: { label: 'OpenAI' },
        anthropic_enabled: { label: 'Anthropic' },
        google_enabled: { label: 'Google Generative AI' },
        deepseek_enabled: { label: 'DeepSeek' },
        dashscope_enabled: { label: 'Alibaba Cloud DashScope' },
        cloudflare_enabled: { label: 'Cloudflare AI Gateway' },
        siliconflow_enabled: { label: 'SiliconFlow' },
        openrouter_enabled: { label: 'OpenRouter' },
        gateway_models: { label: 'その他のモデル', help: 'このプロバイダーの追加のモデル ID を 1 行に 1 つずつ入力します。上のモデルが先頭になります。' },
        openai_models: { label: 'その他のモデル', help: 'このプロバイダーの追加のモデル ID を 1 行に 1 つずつ入力します。上のモデルが先頭になります。' },
        anthropic_models: { label: 'その他のモデル', help: 'このプロバイダーの追加のモデル ID を 1 行に 1 つずつ入力します。上のモデルが先頭になります。' },
        google_models: { label: 'その他のモデル', help: 'このプロバイダーの追加のモデル ID を 1 行に 1 つずつ入力します。上のモデルが先頭になります。' },
        deepseek_models: { label: 'その他のモデル', help: 'このプロバイダーの追加のモデル ID を 1 行に 1 つずつ入力します。上のモデルが先頭になります。' },
        dashscope_models: { label: 'その他のモデル', help: 'このプロバイダーの追加のモデル ID を 1 行に 1 つずつ入力します。上のモデルが先頭になります。' },
        cloudflare_models: { label: 'その他のモデル', help: 'このプロバイダーの追加のモデル ID を 1 行に 1 つずつ入力します。上のモデルが先頭になります。' },
        siliconflow_models: { label: 'その他のモデル', help: 'このプロバイダーの追加のモデル ID を 1 行に 1 つずつ入力します。上のモデルが先頭になります。' },
        openrouter_models: { label: 'その他のモデル', help: 'このプロバイダーの追加のモデル ID を 1 行に 1 つずつ入力します。上のモデルが先頭になります。' },
        structured_output_provider: {
          label: 'プロバイダー',
          help: 'オンになっているプロバイダー。空欄の場合は既定のプロバイダーを使います。',
          options: {
            gateway: 'Vercel AI Gateway',
            openai: 'OpenAI',
            anthropic: 'Anthropic',
            google: 'Google Generative AI',
            deepseek: 'DeepSeek（OpenAI 互換）',
            dashscope: 'Alibaba Cloud DashScope（OpenAI 互換）',
            cloudflare: 'Cloudflare AI Gateway（OpenAI 互換）',
            siliconflow: 'SiliconFlow（OpenAI 互換）',
            openrouter: 'OpenRouter（OpenAI 互換）',
          },
        },
        structured_output_model: { label: 'モデル', help: 'そのプロバイダーのモデルのいずれか。空欄の場合はその最初のモデルを使います。' },
        embedder_provider: {
          label: 'プロバイダー',
          help: 'サーバー起動時に読み込まれます。Embedder の設定を保存した変更は、次回の再起動後に反映されます。',
          options: {
            none: '無効（埋め込みなし）',
            openai: 'OpenAI',
            azure: 'Azure OpenAI',
            dashscope: 'Alibaba Cloud DashScope',
            zhipu: 'Zhipu BigModel',
            siliconflow: 'SiliconFlow',
            doubao: 'Volcano Engine Doubao',
            minimax: 'MiniMax',
            ollama: 'Ollama（ローカル）',
            custom: 'カスタム（OpenAI 互換）',
          },
        },
        embedder_api_key: { label: 'Embedder API キー',
          help: 'Authorization ヘッダーとして送信される Bearer トークン。Ollama では空でない任意の値で動作します。' },
        embedder_model: { label: 'モデル',
          help: '例 — OpenAI: text-embedding-3-small · DashScope: text-embedding-v3 · Zhipu: embedding-3 · SiliconFlow: BAAI/bge-m3 · Ollama: bge-m3' },
        embedder_base_url: { label: 'Base URL',
          help: 'エンドポイントのルート（/embeddings を含まない）。プリセットから自動入力されます。プロキシや自己ホスト型ゲートウェイ用に上書きできます。' },
        embedder_dimensions: { label: '次元数',
          help: '出力次元数を上書きします（Matryoshka モデルのみ）。空欄の場合はモデルのデフォルトを使用します。' },
        embedder_batch_size: { label: 'バッチサイズ',
          help: '埋め込みプロバイダーに 1 回のリクエストで送るチャンク数。プロバイダーのレート/サイズ制限に達する場合は減らします。' },
      },
      actions: {
        test: { label: '接続テスト' },
        test_gateway: { label: '接続テスト' },
        test_openai: { label: '接続テスト' },
        test_anthropic: { label: '接続テスト' },
        test_google: { label: '接続テスト' },
        test_deepseek: { label: '接続テスト' },
        test_dashscope: { label: '接続テスト' },
        test_cloudflare: { label: '接続テスト' },
        test_siliconflow: { label: '接続テスト' },
        test_openrouter: { label: '接続テスト' },
        test_embedder: { label: 'Embedder をテスト' },
        reset: { label: '環境変数のデフォルトにリセット' },
      },
    },

    knowledge: {
      title: 'ナレッジ',
      description: 'ナレッジソースのインデックス既定値です。埋め込みプロバイダーは「AI モデルサービス → Embedder」で設定し、保存後にサーバーを再起動すると有効になります。ナレッジソース自体は「App Studio → AI → ナレッジソース」で作成します。',
      groups: {
        indexing: { title: 'インデックスのデフォルト値',
          description: 'ナレッジソース自体に設定した値が、これらの既定値より優先されます。' },
      },
      keys: {
        chunk_target: { label: 'パッセージの最大長（文字数）',
          help: 'ナレッジサービスがドキュメントを分割するときの、パッセージ 1 件あたりの最大文字数。これより短いパッセージもあります。ナレッジソース自身に設定したサイズが優先され、埋め込みモデルの入力上限によって小さくなることがあります。' },
      },
    },

    lifecycle: {
      title: 'データ保持',
      description: 'システムのレコードを残す期間と、テーブルの増加を知らせる条件です。プラットフォームはクリーンアップを実行するたびにこれらを適用します。',
      keys: {
        enabled: {
          label: '期限切れのレコードを片付ける',
          help: 'オフにするとクリーンアップは実行されません。レコードは消去もアーカイブもされず、テーブルは増え続けます。',
        },
        retention_overrides: {
          label: '個別の保持期間',
          help: 'オブジェクトのレコードを残す期間です。既定値の代わりに使われます。ここに行がないオブジェクトは既定値のままです。期間を過ぎたレコードは完全に消去され、アーカイブのあるオブジェクトではアーカイブへ移ります。組織ごとに設定するため、規制対象の組織は数年、開発用の組織は数日だけ残せます。プラットフォーム機能が必要とする最小期間（例：ジョブキューの重複チェック）より短い期間は適用されず、既定値が使われます。',
          keyColumn: { label: 'オブジェクト' },
          columns: { maxAge: { label: '作成日からの保持期間' }, expireAfter: { label: '別の日付からの保持期間' } },
        },
        quotas: {
          label: 'レコード数の上限',
          help: 'オブジェクトが持つレコードの上限です。超えるとサーバーログに警告を書き込みます。レコードは消去しません。',
          keyColumn: { label: 'オブジェクト' },
          columns: { max_rows: { label: '最大レコード数' } },
        },
        quota_defaults: {
          label: 'レコード数の既定の上限',
          help: '上に行がないオブジェクトに、データの種類ごとに使う上限です。',
          keyColumn: { label: 'データの種類' },
          columns: { max_rows: { label: '最大レコード数' } },
          options: { audit: '監査レコード', telemetry: '実行・活動ログ', transient: '一時レコード', event: 'イベントメッセージ' },
        },
        growth_alert_rows: {
          label: '増加の警告（クリーンアップ間に増えたレコード数）',
          help: '2 回のクリーンアップの間にテーブルのレコードがこの数を超えて増えると、サーバーログに警告を書き込みます。0 でオフになります。',
        },
      },
    },
  },
};
