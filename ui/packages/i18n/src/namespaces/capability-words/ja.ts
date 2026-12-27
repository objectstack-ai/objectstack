/**
 * 日本語 (ja) — the lazy `capability-words` namespace's catalogue.
 *
 * A PARTIAL pack: the same shape as `../../locales/ja.ts`, holding only
 * the `capability.description` group, which `./index.ts` deep-merges into an
 * i18next instance when a surface that describes capabilities mounts.
 * `./index.ts` says what the namespace is, why it is lazy, and which gates
 * read this file.
 *
 * ⛔ Keep the declaration `const ja = { … }` and `export default ja`:
 * the i18n gates under `ui/scripts/` read this file by AST under that name.
 */
const ja = {
  capability: {
    description: {
      manage_users: "プラットフォーム全体でユーザーを作成、編集、無効化します。",
      manage_org_users: "呼び出し元の組織内のメンバーを管理します。",
      manage_metadata: "オブジェクト、ビュー、フローなどのメタデータを作成して公開します。保有者はすべての権限セットとポジションが付与する権限を変更できるため、管理者に任命できる人にだけ付与してください。",
      manage_platform_settings: "プラットフォーム全体の設定(メール、ストレージ、AI、ライセンスなど)と、プラットフォーム専用の設定ページを構成します。",
      setup_access: "設定アプリに入ります。",
      setup_write: "テナントおよび設定ページの変更を保存し、データ同期を今すぐ開始し、データ同期が書き込んだ行を削除します。",
      studio_access: "App Studio のメタデータ設計画面に入ります。",
      manage_sharing: "レコード共有を管理します。共有ルールの作成と評価、および自分のレコード以外のレコード単位の共有を管理します。",
      view_all_audit_log: "親レコードの読み取りゲートを越えて、保持者の監査ログ権限と行範囲が及ぶすべてのコンプライアンス監査ログ (sys_audit_log) 行を読み取ります。削除済みレコード、終了したセッション、保持者が開けないレコードに関する行も含みます。組織の壁の下では、組織の読み取り者の行範囲はその組織に関する行 (tenant_id) です。プラットフォーム管理者はデプロイメントレベルの行を含むすべての行を読み取ります。壁が適用されないシングルテナント構成でも、デプロイメントレベルの行 (tenant_id なし) はプラットフォーム管理者にのみ提供されます。各行の変更前後のスナップショットは、引き続きフィールドレベルセキュリティによって絞り込まれます。",
      manage_mailboxes: "受信メールボックスを管理します。メールボックスの一覧を読み取り、メールの読み取りゲートを越えて、保持者の組織内のミラーされたすべての受信メッセージとそのレコード関連付けを読み取ります。未関連付けプール (どのレコードにも一致しなかったメッセージ) も含みます。この権限がない場合、メッセージはそのメールボックスの所有者と、関連付けられたレコードを読み取れる呼び出し元にのみ提供されます。",
      manage_connector_connections: "保持者の組織による OAuth2 コネクタインスタンスへの接続を作成、再接続、取り消しし、その状態を読み取ります。接続により、プラットフォームは組織に代わってベンダーを呼び出せます。トークンが保持者に表示されることはありません。",
      manage_knowledge_sources: "ナレッジソースを作成、変更、削除します (メタデータ管理と併せて必要)。ナレッジソースは、選択したすべてのレコードについて、列挙したフィールドを埋め込みプロバイダーに送信し、課金される可能性のあるインデックス構築を開始します。",
    },
  },
};

export default ja;
