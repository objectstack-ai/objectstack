// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The texts of the two upgrade reports' notification topics, as the messaging
 * service's topic registry renders them to an administrator picking a topic
 * (`../upgrade-report-notification-topics.ts`): each topic's name and when it
 * fires, and what each payload member a template may use holds.
 *
 * They are the `messages` group of this package's translation bundle (ADR-0029
 * D8), so a descriptor names each text by its catalog key
 * (`messages.<id>`) and the registry asks the `i18n` service for it in the
 * reader's language. Ids are single-segment on purpose: `t()` resolves a key by
 * walking its dot path into nested objects, so a flat id holding a dot would
 * never resolve. Every id starts with `security` because the `messages` group
 * is shared by every bundle loaded into one `i18n` service.
 *
 * HAND-AUTHORED. The English record is the one source: each descriptor's
 * fallback IS its entry here, so the catalog and the fallback cannot drift.
 * When an English text changes, re-translate its entry in every locale in the
 * same change: nothing marks a translation stale.
 * `upgrade-report-notification-topics.test.ts` pins that every locale carries
 * exactly the English ids, and the rendering in each language.
 */

import type { TranslationData } from '@objectstack/spec/system';

type Messages = NonNullable<TranslationData['messages']>;

export const enUpgradeReportTopicMessages = {
  securityAccessUpgradeTopicLabel: 'Access choices an upgrade affected',
  securityAccessUpgradeTopicDescription:
    'At startup after an upgrade, a permission set, position or sharing rule the organization switched off, ' +
    'cloned or wrote no longer matches what the installed packages ship; the administrators are told.',
  securityUpgradeImpactTopicLabel: 'Customizations an upgrade affected',
  securityUpgradeImpactTopicDescription:
    'At startup after an upgrade, a flow, action or webhook switch, a stored override, an object extension, a ' +
    'navigation entry or a stored setting no longer matches what the installed packages ship; the administrators are told.',
  securityUpgradeReportTitleVariable: 'The notification title, naming what the upgrade changed.',
  securityUpgradeReportBodyVariable:
    'One paragraph on what the upgrade changed, ending with where the server log lists each finding and its fix.',
  securityAccessUpgradeReEnablementsVariable:
    'How many access items you switched off are no longer shipped under that name and may be active again under a new one.',
  securityAccessUpgradeOrphansVariable:
    'How many access switch-offs name a permission set, position or sharing rule the installed packages no longer ship.',
  securityAccessUpgradeCollisionsVariable:
    'How many stored sharing rules hold the name of a sharing rule a package ships.',
  securityAccessUpgradeBrokenReferencesVariable:
    'How many permission sets or sharing rules written here name an object, field or capability the installed packages no longer have.',
  securityAccessUpgradeUncoveredDeniesVariable:
    'How many permission sets written here grant an object whose field a package-shipped set denies, with no entry for that field.',
  securityUpgradeImpactReEnablementsVariable:
    'How many flows, actions or webhooks you switched off are no longer shipped under that name and may be active again under a new one.',
  securityUpgradeImpactOrphansVariable:
    'How many flow, action or webhook switch-offs name an item the installed packages no longer ship.',
  securityUpgradeImpactSharedActionSwitchesVariable:
    'How many switched-off action names are declared on more than one object, so one switch-off covers them all.',
  securityUpgradeImpactShadowedFlowsVariable:
    'How many stored flows hold the name of a flow a package ships, so the stored flow never runs.',
  securityUpgradeImpactWithheldWebhooksVariable:
    'How many stored webhooks hold the name of a webhook a package declares, so the declared webhook is withheld.',
  securityUpgradeImpactOverlayOrphansVariable:
    'How many customized views, dashboards, reports, translations or email templates are bound to a package that no longer ships the item.',
  securityUpgradeImpactFieldCollisionsVariable:
    'How many object fields are declared twice, so one declaration replaces the other.',
  securityUpgradeImpactRefusedObjectRowsVariable:
    'How many stored objects are bound to a package that does not own the object, so they are not served.',
  securityUpgradeImpactRelocatedNavContributionsVariable:
    'How many navigation entries name a group their app no longer has, so their items moved to the top level.',
  securityUpgradeImpactSettingOrphansVariable:
    'How many stored settings are no longer declared, so their value is never read.',
} as const satisfies Messages;

/** One text id of the catalog. */
export type UpgradeReportTopicMessageId = keyof typeof enUpgradeReportTopicMessages;

/** A translated locale's record: every English id, and no other. */
type LocaleMessages = Record<UpgradeReportTopicMessageId, string>;

export const zhCNUpgradeReportTopicMessages: LocaleMessages = {
  securityAccessUpgradeTopicLabel: '受升级影响的访问设置',
  securityAccessUpgradeTopicDescription:
    '升级后启动时，组织停用、克隆或自行编写的权限集、岗位或共享规则与已安装软件包提供的内容不再一致；系统会通知管理员。',
  securityUpgradeImpactTopicLabel: '受升级影响的自定义内容',
  securityUpgradeImpactTopicDescription:
    '升级后启动时，流程、操作或 Webhook 的开关、已存储的覆盖、对象扩展、导航条目或已存储的设置与已安装软件包提供的内容不再一致；系统会通知管理员。',
  securityUpgradeReportTitleVariable: '通知标题，说明升级改变了什么。',
  securityUpgradeReportBodyVariable: '一段说明升级改变了什么的文字，结尾指出服务器日志中列出每项发现及其修复方法的位置。',
  securityAccessUpgradeReEnablementsVariable: '你停用的访问项中，有多少已不再以原名称提供，可能以新名称重新生效。',
  securityAccessUpgradeOrphansVariable: '有多少访问停用记录指向已安装软件包不再提供的权限集、岗位或共享规则。',
  securityAccessUpgradeCollisionsVariable: '有多少已存储的共享规则与软件包提供的共享规则同名。',
  securityAccessUpgradeBrokenReferencesVariable: '在此编写的权限集或共享规则中，有多少引用了已安装软件包中已不存在的对象、字段或能力。',
  securityAccessUpgradeUncoveredDeniesVariable: '在此编写的权限集中，有多少授予了某个对象，而软件包提供的权限集拒绝了该对象的某个字段，且这些权限集没有该字段的条目。',
  securityUpgradeImpactReEnablementsVariable: '你停用的流程、操作或 Webhook 中，有多少已不再以原名称提供，可能以新名称重新生效。',
  securityUpgradeImpactOrphansVariable: '有多少流程、操作或 Webhook 的停用记录指向已安装软件包不再提供的项。',
  securityUpgradeImpactSharedActionSwitchesVariable: '有多少已停用的操作名称在多个对象上声明，因此一次停用会作用于所有这些对象。',
  securityUpgradeImpactShadowedFlowsVariable: '有多少已存储的流程与软件包提供的流程同名，因此已存储的流程永远不会运行。',
  securityUpgradeImpactWithheldWebhooksVariable: '有多少已存储的 Webhook 与软件包声明的 Webhook 同名，因此声明的 Webhook 被搁置。',
  securityUpgradeImpactOverlayOrphansVariable: '有多少自定义的视图、仪表板、报表、翻译或邮件模板绑定到不再提供该项的软件包。',
  securityUpgradeImpactFieldCollisionsVariable: '有多少对象字段被声明了两次，因此一个声明替换了另一个。',
  securityUpgradeImpactRefusedObjectRowsVariable: '有多少已存储的对象绑定到并不拥有该对象的软件包，因此不会被提供。',
  securityUpgradeImpactRelocatedNavContributionsVariable: '有多少导航条目指向其应用已不再包含的分组，因此其中的项被移到了顶层。',
  securityUpgradeImpactSettingOrphansVariable: '有多少已存储的设置不再被声明，因此其值永远不会被读取。',
};

export const zhHantUpgradeReportTopicMessages: LocaleMessages = {
  securityAccessUpgradeTopicLabel: '受升級影響的存取設定',
  securityAccessUpgradeTopicDescription:
    '升級後啟動時，組織停用、複製或自行編寫的權限集、職位或共用規則與已安裝套件提供的內容不再一致；系統會通知管理員。',
  securityUpgradeImpactTopicLabel: '受升級影響的自訂內容',
  securityUpgradeImpactTopicDescription:
    '升級後啟動時，流程、動作或 Webhook 的開關、已儲存的覆寫、物件擴充、導覽項目或已儲存的設定與已安裝套件提供的內容不再一致；系統會通知管理員。',
  securityUpgradeReportTitleVariable: '通知標題，說明升級改變了什麼。',
  securityUpgradeReportBodyVariable: '一段說明升級改變了什麼的文字，結尾指出伺服器日誌中列出每項發現及其修正方法的位置。',
  securityAccessUpgradeReEnablementsVariable: '你停用的存取項目中，有多少已不再以原名稱提供，可能以新名稱重新生效。',
  securityAccessUpgradeOrphansVariable: '有多少存取停用記錄指向已安裝套件不再提供的權限集、職位或共用規則。',
  securityAccessUpgradeCollisionsVariable: '有多少已儲存的共用規則與套件提供的共用規則同名。',
  securityAccessUpgradeBrokenReferencesVariable: '在此編寫的權限集或共用規則中，有多少引用了已安裝套件中已不存在的物件、欄位或功能。',
  securityAccessUpgradeUncoveredDeniesVariable: '在此編寫的權限集中，有多少授予了某個物件，而套件提供的權限集拒絕了該物件的某個欄位，且這些權限集沒有該欄位的項目。',
  securityUpgradeImpactReEnablementsVariable: '你停用的流程、動作或 Webhook 中，有多少已不再以原名稱提供，可能以新名稱重新生效。',
  securityUpgradeImpactOrphansVariable: '有多少流程、動作或 Webhook 的停用記錄指向已安裝套件不再提供的項目。',
  securityUpgradeImpactSharedActionSwitchesVariable: '有多少已停用的動作名稱在多個物件上宣告，因此一次停用會作用於所有這些物件。',
  securityUpgradeImpactShadowedFlowsVariable: '有多少已儲存的流程與套件提供的流程同名，因此已儲存的流程永遠不會執行。',
  securityUpgradeImpactWithheldWebhooksVariable: '有多少已儲存的 Webhook 與套件宣告的 Webhook 同名，因此宣告的 Webhook 被擱置。',
  securityUpgradeImpactOverlayOrphansVariable: '有多少自訂的檢視、儀表板、報表、翻譯或郵件範本繫結到不再提供該項目的套件。',
  securityUpgradeImpactFieldCollisionsVariable: '有多少物件欄位被宣告了兩次，因此一個宣告取代了另一個。',
  securityUpgradeImpactRefusedObjectRowsVariable: '有多少已儲存的物件繫結到並不擁有該物件的套件，因此不會被提供。',
  securityUpgradeImpactRelocatedNavContributionsVariable: '有多少導覽項目指向其應用程式已不再包含的群組，因此其中的項目被移到了最上層。',
  securityUpgradeImpactSettingOrphansVariable: '有多少已儲存的設定不再被宣告，因此其值永遠不會被讀取。',
};

export const jaJPUpgradeReportTopicMessages: LocaleMessages = {
  securityAccessUpgradeTopicLabel: 'アップグレードの影響を受けたアクセス設定',
  securityAccessUpgradeTopicDescription:
    'アップグレード後の起動時に、組織が無効化、複製、または作成した権限セット、ポジション、共有ルールが、インストール済みパッケージの提供内容と一致しなくなったとき、管理者に通知されます。',
  securityUpgradeImpactTopicLabel: 'アップグレードの影響を受けたカスタマイズ',
  securityUpgradeImpactTopicDescription:
    'アップグレード後の起動時に、フロー・アクション・Webhook のスイッチ、保存済みの上書き、オブジェクト拡張、ナビゲーション項目、保存済みの設定が、インストール済みパッケージの提供内容と一致しなくなったとき、管理者に通知されます。',
  securityUpgradeReportTitleVariable: 'アップグレードで何が変わったかを示す通知のタイトル。',
  securityUpgradeReportBodyVariable: 'アップグレードで何が変わったかを説明する段落。最後に、各検出事項と修正方法を記載したサーバーログの場所を示します。',
  securityAccessUpgradeReEnablementsVariable: '無効化したアクセス項目のうち、元の名前では提供されなくなり、新しい名前で再び有効になっている可能性があるものの数。',
  securityAccessUpgradeOrphansVariable: 'インストール済みパッケージが提供しなくなった権限セット、ポジション、共有ルールを指すアクセスの無効化の数。',
  securityAccessUpgradeCollisionsVariable: 'パッケージが提供する共有ルールと同じ名前を持つ保存済み共有ルールの数。',
  securityAccessUpgradeBrokenReferencesVariable: 'ここで作成した権限セットや共有ルールのうち、インストール済みパッケージにもう存在しないオブジェクト、項目、機能を指すものの数。',
  securityAccessUpgradeUncoveredDeniesVariable: 'ここで作成した権限セットのうち、パッケージ提供の権限セットが項目を拒否しているオブジェクトを付与し、その項目のエントリを持たないものの数。',
  securityUpgradeImpactReEnablementsVariable: '無効化したフロー、アクション、Webhook のうち、元の名前では提供されなくなり、新しい名前で再び有効になっている可能性があるものの数。',
  securityUpgradeImpactOrphansVariable: 'インストール済みパッケージが提供しなくなった項目を指す、フロー・アクション・Webhook の無効化の数。',
  securityUpgradeImpactSharedActionSwitchesVariable: '複数のオブジェクトで宣言されているため、1 つの無効化がそのすべてに及ぶ無効化済みアクション名の数。',
  securityUpgradeImpactShadowedFlowsVariable: 'パッケージが提供するフローと同じ名前を持つため実行されることのない保存済みフローの数。',
  securityUpgradeImpactWithheldWebhooksVariable: 'パッケージが宣言する Webhook と同じ名前を持つため、宣言された Webhook が保留される保存済み Webhook の数。',
  securityUpgradeImpactOverlayOrphansVariable: 'その項目を提供しなくなったパッケージに紐づく、カスタマイズ済みのビュー、ダッシュボード、レポート、翻訳、メールテンプレートの数。',
  securityUpgradeImpactFieldCollisionsVariable: '2 回宣言されているため、一方の宣言がもう一方を置き換えるオブジェクト項目の数。',
  securityUpgradeImpactRefusedObjectRowsVariable: 'そのオブジェクトを所有しないパッケージに紐づくため提供されない保存済みオブジェクトの数。',
  securityUpgradeImpactRelocatedNavContributionsVariable: 'アプリにもう存在しないグループを指すため、その項目が最上位に移動したナビゲーション項目の数。',
  securityUpgradeImpactSettingOrphansVariable: '宣言されなくなったため、値が読み取られることのない保存済み設定の数。',
};

export const esESUpgradeReportTopicMessages: LocaleMessages = {
  securityAccessUpgradeTopicLabel: 'Opciones de acceso afectadas por una actualización',
  securityAccessUpgradeTopicDescription:
    'Al iniciar tras una actualización, un conjunto de permisos, puesto o regla de uso compartido que la organización desactivó, clonó o escribió ya no coincide con lo que incluyen los paquetes instalados; se avisa a los administradores.',
  securityUpgradeImpactTopicLabel: 'Personalizaciones afectadas por una actualización',
  securityUpgradeImpactTopicDescription:
    'Al iniciar tras una actualización, un interruptor de flujo, acción o webhook, una anulación guardada, una extensión de objeto, una entrada de navegación o un ajuste guardado ya no coincide con lo que incluyen los paquetes instalados; se avisa a los administradores.',
  securityUpgradeReportTitleVariable: 'El título de la notificación, que indica qué cambió la actualización.',
  securityUpgradeReportBodyVariable: 'Un párrafo sobre qué cambió la actualización, que termina indicando dónde el registro del servidor enumera cada hallazgo y su corrección.',
  securityAccessUpgradeReEnablementsVariable: 'Cuántos elementos de acceso que desactivó ya no se incluyen con ese nombre y pueden estar activos de nuevo con otro.',
  securityAccessUpgradeOrphansVariable: 'Cuántas desactivaciones de acceso nombran un conjunto de permisos, puesto o regla de uso compartido que los paquetes instalados ya no incluyen.',
  securityAccessUpgradeCollisionsVariable: 'Cuántas reglas de uso compartido guardadas tienen el nombre de una regla que incluye un paquete.',
  securityAccessUpgradeBrokenReferencesVariable: 'Cuántos conjuntos de permisos o reglas de uso compartido escritos aquí nombran un objeto, campo o capacidad que los paquetes instalados ya no tienen.',
  securityAccessUpgradeUncoveredDeniesVariable: 'Cuántos conjuntos de permisos escritos aquí conceden un objeto cuyo campo deniega un conjunto incluido en un paquete, sin una entrada para ese campo.',
  securityUpgradeImpactReEnablementsVariable: 'Cuántos flujos, acciones o webhooks que desactivó ya no se incluyen con ese nombre y pueden estar activos de nuevo con otro.',
  securityUpgradeImpactOrphansVariable: 'Cuántas desactivaciones de flujos, acciones o webhooks nombran un elemento que los paquetes instalados ya no incluyen.',
  securityUpgradeImpactSharedActionSwitchesVariable: 'Cuántos nombres de acciones desactivadas se declaran en más de un objeto, de modo que una sola desactivación los cubre todos.',
  securityUpgradeImpactShadowedFlowsVariable: 'Cuántos flujos guardados tienen el nombre de un flujo que incluye un paquete, de modo que el flujo guardado nunca se ejecuta.',
  securityUpgradeImpactWithheldWebhooksVariable: 'Cuántos webhooks guardados tienen el nombre de un webhook que declara un paquete, de modo que el webhook declarado queda retenido.',
  securityUpgradeImpactOverlayOrphansVariable: 'Cuántas vistas, paneles, informes, traducciones o plantillas de correo personalizados están vinculados a un paquete que ya no incluye el elemento.',
  securityUpgradeImpactFieldCollisionsVariable: 'Cuántos campos de objeto se declaran dos veces, de modo que una declaración reemplaza a la otra.',
  securityUpgradeImpactRefusedObjectRowsVariable: 'Cuántos objetos guardados están vinculados a un paquete que no es dueño del objeto, de modo que no se sirven.',
  securityUpgradeImpactRelocatedNavContributionsVariable: 'Cuántas entradas de navegación nombran un grupo que su aplicación ya no tiene, de modo que sus elementos pasaron al nivel superior.',
  securityUpgradeImpactSettingOrphansVariable: 'Cuántos ajustes guardados ya no están declarados, de modo que su valor nunca se lee.',
};

export const frUpgradeReportTopicMessages: LocaleMessages = {
  securityAccessUpgradeTopicLabel: 'Choix d’accès touchés par une mise à niveau',
  securityAccessUpgradeTopicDescription:
    'Au démarrage après une mise à niveau, un ensemble d’autorisations, un poste ou une règle de partage que l’organisation a désactivé, cloné ou rédigé ne correspond plus à ce que fournissent les packages installés ; les administrateurs sont prévenus.',
  securityUpgradeImpactTopicLabel: 'Personnalisations touchées par une mise à niveau',
  securityUpgradeImpactTopicDescription:
    'Au démarrage après une mise à niveau, un interrupteur de flux, d’action ou de webhook, une substitution enregistrée, une extension d’objet, une entrée de navigation ou un paramètre enregistré ne correspond plus à ce que fournissent les packages installés ; les administrateurs sont prévenus.',
  securityUpgradeReportTitleVariable: 'Le titre de la notification, qui indique ce que la mise à niveau a changé.',
  securityUpgradeReportBodyVariable: 'Un paragraphe sur ce que la mise à niveau a changé, qui se termine en indiquant où le journal du serveur liste chaque constat et sa correction.',
  securityAccessUpgradeReEnablementsVariable: 'Combien d’éléments d’accès que vous avez désactivés ne sont plus fournis sous ce nom et peuvent être de nouveau actifs sous un autre.',
  securityAccessUpgradeOrphansVariable: 'Combien de désactivations d’accès nomment un ensemble d’autorisations, un poste ou une règle de partage que les packages installés ne fournissent plus.',
  securityAccessUpgradeCollisionsVariable: 'Combien de règles de partage enregistrées portent le nom d’une règle de partage fournie par un package.',
  securityAccessUpgradeBrokenReferencesVariable: 'Combien d’ensembles d’autorisations ou de règles de partage rédigés ici nomment un objet, un champ ou une capacité que les packages installés n’ont plus.',
  securityAccessUpgradeUncoveredDeniesVariable: 'Combien d’ensembles d’autorisations rédigés ici accordent un objet dont un champ est refusé par un ensemble fourni par un package, sans entrée pour ce champ.',
  securityUpgradeImpactReEnablementsVariable: 'Combien de flux, d’actions ou de webhooks que vous avez désactivés ne sont plus fournis sous ce nom et peuvent être de nouveau actifs sous un autre.',
  securityUpgradeImpactOrphansVariable: 'Combien de désactivations de flux, d’actions ou de webhooks nomment un élément que les packages installés ne fournissent plus.',
  securityUpgradeImpactSharedActionSwitchesVariable: 'Combien de noms d’actions désactivées sont déclarés sur plusieurs objets, de sorte qu’une seule désactivation les couvre tous.',
  securityUpgradeImpactShadowedFlowsVariable: 'Combien de flux enregistrés portent le nom d’un flux fourni par un package, de sorte que le flux enregistré ne s’exécute jamais.',
  securityUpgradeImpactWithheldWebhooksVariable: 'Combien de webhooks enregistrés portent le nom d’un webhook déclaré par un package, de sorte que le webhook déclaré est retenu.',
  securityUpgradeImpactOverlayOrphansVariable: 'Combien de vues, tableaux de bord, rapports, traductions ou modèles d’e-mail personnalisés sont liés à un package qui ne fournit plus l’élément.',
  securityUpgradeImpactFieldCollisionsVariable: 'Combien de champs d’objet sont déclarés deux fois, de sorte qu’une déclaration remplace l’autre.',
  securityUpgradeImpactRefusedObjectRowsVariable: 'Combien d’objets enregistrés sont liés à un package qui ne possède pas l’objet, de sorte qu’ils ne sont pas servis.',
  securityUpgradeImpactRelocatedNavContributionsVariable: 'Combien d’entrées de navigation nomment un groupe que leur application n’a plus, de sorte que leurs éléments sont passés au premier niveau.',
  securityUpgradeImpactSettingOrphansVariable: 'Combien de paramètres enregistrés ne sont plus déclarés, de sorte que leur valeur n’est jamais lue.',
};

export const ptBRUpgradeReportTopicMessages: LocaleMessages = {
  securityAccessUpgradeTopicLabel: 'Escolhas de acesso afetadas por uma atualização',
  securityAccessUpgradeTopicDescription:
    'Na inicialização após uma atualização, um conjunto de permissões, cargo ou regra de compartilhamento que a organização desativou, clonou ou escreveu não corresponde mais ao que os pacotes instalados fornecem; os administradores são avisados.',
  securityUpgradeImpactTopicLabel: 'Personalizações afetadas por uma atualização',
  securityUpgradeImpactTopicDescription:
    'Na inicialização após uma atualização, uma chave de fluxo, ação ou webhook, uma substituição salva, uma extensão de objeto, uma entrada de navegação ou uma configuração salva não corresponde mais ao que os pacotes instalados fornecem; os administradores são avisados.',
  securityUpgradeReportTitleVariable: 'O título da notificação, que diz o que a atualização mudou.',
  securityUpgradeReportBodyVariable: 'Um parágrafo sobre o que a atualização mudou, terminando com onde o log do servidor lista cada constatação e sua correção.',
  securityAccessUpgradeReEnablementsVariable: 'Quantos itens de acesso que você desativou não são mais fornecidos com esse nome e podem estar ativos de novo com outro.',
  securityAccessUpgradeOrphansVariable: 'Quantas desativações de acesso nomeiam um conjunto de permissões, cargo ou regra de compartilhamento que os pacotes instalados não fornecem mais.',
  securityAccessUpgradeCollisionsVariable: 'Quantas regras de compartilhamento salvas têm o nome de uma regra de compartilhamento fornecida por um pacote.',
  securityAccessUpgradeBrokenReferencesVariable: 'Quantos conjuntos de permissões ou regras de compartilhamento escritos aqui nomeiam um objeto, campo ou capacidade que os pacotes instalados não têm mais.',
  securityAccessUpgradeUncoveredDeniesVariable: 'Quantos conjuntos de permissões escritos aqui concedem um objeto cujo campo um conjunto fornecido por um pacote nega, sem uma entrada para esse campo.',
  securityUpgradeImpactReEnablementsVariable: 'Quantos fluxos, ações ou webhooks que você desativou não são mais fornecidos com esse nome e podem estar ativos de novo com outro.',
  securityUpgradeImpactOrphansVariable: 'Quantas desativações de fluxos, ações ou webhooks nomeiam um item que os pacotes instalados não fornecem mais.',
  securityUpgradeImpactSharedActionSwitchesVariable: 'Quantos nomes de ações desativadas são declarados em mais de um objeto, de modo que uma única desativação cobre todos eles.',
  securityUpgradeImpactShadowedFlowsVariable: 'Quantos fluxos salvos têm o nome de um fluxo fornecido por um pacote, de modo que o fluxo salvo nunca é executado.',
  securityUpgradeImpactWithheldWebhooksVariable: 'Quantos webhooks salvos têm o nome de um webhook declarado por um pacote, de modo que o webhook declarado fica retido.',
  securityUpgradeImpactOverlayOrphansVariable: 'Quantas visualizações, painéis, relatórios, traduções ou modelos de e-mail personalizados estão vinculados a um pacote que não fornece mais o item.',
  securityUpgradeImpactFieldCollisionsVariable: 'Quantos campos de objeto são declarados duas vezes, de modo que uma declaração substitui a outra.',
  securityUpgradeImpactRefusedObjectRowsVariable: 'Quantos objetos salvos estão vinculados a um pacote que não é dono do objeto, de modo que não são servidos.',
  securityUpgradeImpactRelocatedNavContributionsVariable: 'Quantas entradas de navegação nomeiam um grupo que seu aplicativo não tem mais, de modo que seus itens foram para o nível superior.',
  securityUpgradeImpactSettingOrphansVariable: 'Quantas configurações salvas não são mais declaradas, de modo que seu valor nunca é lido.',
};

export const deUpgradeReportTopicMessages: LocaleMessages = {
  securityAccessUpgradeTopicLabel: 'Von einem Upgrade betroffene Zugriffseinstellungen',
  securityAccessUpgradeTopicDescription:
    'Beim Start nach einem Upgrade stimmt ein Berechtigungssatz, eine Position oder eine Freigaberegel, die die Organisation deaktiviert, geklont oder selbst geschrieben hat, nicht mehr mit dem überein, was die installierten Pakete liefern; die Administratoren werden benachrichtigt.',
  securityUpgradeImpactTopicLabel: 'Von einem Upgrade betroffene Anpassungen',
  securityUpgradeImpactTopicDescription:
    'Beim Start nach einem Upgrade stimmt ein Schalter für einen Flow, eine Aktion oder einen Webhook, eine gespeicherte Überschreibung, eine Objekterweiterung, ein Navigationseintrag oder eine gespeicherte Einstellung nicht mehr mit dem überein, was die installierten Pakete liefern; die Administratoren werden benachrichtigt.',
  securityUpgradeReportTitleVariable: 'Der Titel der Benachrichtigung, der nennt, was das Upgrade geändert hat.',
  securityUpgradeReportBodyVariable: 'Ein Absatz darüber, was das Upgrade geändert hat, der damit endet, wo das Serverprotokoll jeden Befund und seine Behebung auflistet.',
  securityAccessUpgradeReEnablementsVariable: 'Wie viele Zugriffselemente, die Sie deaktiviert haben, nicht mehr unter diesem Namen geliefert werden und unter einem neuen wieder aktiv sein können.',
  securityAccessUpgradeOrphansVariable: 'Wie viele Zugriffsdeaktivierungen einen Berechtigungssatz, eine Position oder eine Freigaberegel nennen, die die installierten Pakete nicht mehr liefern.',
  securityAccessUpgradeCollisionsVariable: 'Wie viele gespeicherte Freigaberegeln den Namen einer Freigaberegel tragen, die ein Paket liefert.',
  securityAccessUpgradeBrokenReferencesVariable: 'Wie viele hier geschriebene Berechtigungssätze oder Freigaberegeln ein Objekt, ein Feld oder eine Fähigkeit nennen, die die installierten Pakete nicht mehr haben.',
  securityAccessUpgradeUncoveredDeniesVariable: 'Wie viele hier geschriebene Berechtigungssätze ein Objekt gewähren, dessen Feld ein vom Paket gelieferter Satz verweigert, ohne Eintrag für dieses Feld.',
  securityUpgradeImpactReEnablementsVariable: 'Wie viele Flows, Aktionen oder Webhooks, die Sie deaktiviert haben, nicht mehr unter diesem Namen geliefert werden und unter einem neuen wieder aktiv sein können.',
  securityUpgradeImpactOrphansVariable: 'Wie viele Deaktivierungen von Flows, Aktionen oder Webhooks ein Element nennen, das die installierten Pakete nicht mehr liefern.',
  securityUpgradeImpactSharedActionSwitchesVariable: 'Wie viele deaktivierte Aktionsnamen auf mehr als einem Objekt deklariert sind, sodass eine Deaktivierung sie alle betrifft.',
  securityUpgradeImpactShadowedFlowsVariable: 'Wie viele gespeicherte Flows den Namen eines Flows tragen, den ein Paket liefert, sodass der gespeicherte Flow nie ausgeführt wird.',
  securityUpgradeImpactWithheldWebhooksVariable: 'Wie viele gespeicherte Webhooks den Namen eines Webhooks tragen, den ein Paket deklariert, sodass der deklarierte Webhook zurückgehalten wird.',
  securityUpgradeImpactOverlayOrphansVariable: 'Wie viele angepasste Ansichten, Dashboards, Berichte, Übersetzungen oder E-Mail-Vorlagen an ein Paket gebunden sind, das das Element nicht mehr liefert.',
  securityUpgradeImpactFieldCollisionsVariable: 'Wie viele Objektfelder doppelt deklariert sind, sodass eine Deklaration die andere ersetzt.',
  securityUpgradeImpactRefusedObjectRowsVariable: 'Wie viele gespeicherte Objekte an ein Paket gebunden sind, dem das Objekt nicht gehört, sodass sie nicht ausgeliefert werden.',
  securityUpgradeImpactRelocatedNavContributionsVariable: 'Wie viele Navigationseinträge eine Gruppe nennen, die ihre App nicht mehr hat, sodass ihre Elemente auf die oberste Ebene verschoben wurden.',
  securityUpgradeImpactSettingOrphansVariable: 'Wie viele gespeicherte Einstellungen nicht mehr deklariert sind, sodass ihr Wert nie gelesen wird.',
};

export const ruUpgradeReportTopicMessages: LocaleMessages = {
  securityAccessUpgradeTopicLabel: 'Настройки доступа, затронутые обновлением',
  securityAccessUpgradeTopicDescription:
    'При запуске после обновления набор разрешений, должность или правило общего доступа, которые организация отключила, клонировала или написала сама, больше не совпадает с тем, что поставляют установленные пакеты; администраторы получают уведомление.',
  securityUpgradeImpactTopicLabel: 'Настройки и доработки, затронутые обновлением',
  securityUpgradeImpactTopicDescription:
    'При запуске после обновления переключатель потока, действия или веб-хука, сохранённое переопределение, расширение объекта, пункт навигации или сохранённый параметр больше не совпадает с тем, что поставляют установленные пакеты; администраторы получают уведомление.',
  securityUpgradeReportTitleVariable: 'Заголовок уведомления, называющий, что изменило обновление.',
  securityUpgradeReportBodyVariable: 'Абзац о том, что изменило обновление, в конце которого указано, где журнал сервера перечисляет каждую находку и способ её исправления.',
  securityAccessUpgradeReEnablementsVariable: 'Сколько отключённых вами элементов доступа больше не поставляются под этим именем и могут снова действовать под новым.',
  securityAccessUpgradeOrphansVariable: 'Сколько отключений доступа указывают на набор разрешений, должность или правило общего доступа, которые установленные пакеты больше не поставляют.',
  securityAccessUpgradeCollisionsVariable: 'Сколько сохранённых правил общего доступа носят имя правила, которое поставляет пакет.',
  securityAccessUpgradeBrokenReferencesVariable: 'Сколько написанных здесь наборов разрешений или правил общего доступа указывают на объект, поле или возможность, которых в установленных пакетах больше нет.',
  securityAccessUpgradeUncoveredDeniesVariable: 'Сколько написанных здесь наборов разрешений дают доступ к объекту, поле которого запрещает поставляемый пакетом набор, без записи для этого поля.',
  securityUpgradeImpactReEnablementsVariable: 'Сколько отключённых вами потоков, действий или веб-хуков больше не поставляются под этим именем и могут снова действовать под новым.',
  securityUpgradeImpactOrphansVariable: 'Сколько отключений потоков, действий или веб-хуков указывают на элемент, который установленные пакеты больше не поставляют.',
  securityUpgradeImpactSharedActionSwitchesVariable: 'Сколько имён отключённых действий объявлены более чем на одном объекте, так что одно отключение действует на все.',
  securityUpgradeImpactShadowedFlowsVariable: 'Сколько сохранённых потоков носят имя потока, который поставляет пакет, так что сохранённый поток никогда не запускается.',
  securityUpgradeImpactWithheldWebhooksVariable: 'Сколько сохранённых веб-хуков носят имя веб-хука, который объявляет пакет, так что объявленный веб-хук не действует.',
  securityUpgradeImpactOverlayOrphansVariable: 'Сколько настроенных представлений, панелей, отчётов, переводов или шаблонов писем привязаны к пакету, который больше не поставляет этот элемент.',
  securityUpgradeImpactFieldCollisionsVariable: 'Сколько полей объектов объявлены дважды, так что одно объявление заменяет другое.',
  securityUpgradeImpactRefusedObjectRowsVariable: 'Сколько сохранённых объектов привязаны к пакету, которому объект не принадлежит, так что они не используются.',
  securityUpgradeImpactRelocatedNavContributionsVariable: 'Сколько пунктов навигации указывают на группу, которой в их приложении больше нет, так что их элементы перенесены на верхний уровень.',
  securityUpgradeImpactSettingOrphansVariable: 'Сколько сохранённых параметров больше не объявлены, так что их значение никогда не читается.',
};

export const koUpgradeReportTopicMessages: LocaleMessages = {
  securityAccessUpgradeTopicLabel: '업그레이드의 영향을 받은 액세스 설정',
  securityAccessUpgradeTopicDescription:
    '업그레이드 후 시작할 때, 조직이 끄거나 복제하거나 직접 작성한 권한 집합, 직위 또는 공유 규칙이 설치된 패키지가 제공하는 내용과 더 이상 일치하지 않으면 관리자에게 알립니다.',
  securityUpgradeImpactTopicLabel: '업그레이드의 영향을 받은 사용자 지정',
  securityUpgradeImpactTopicDescription:
    '업그레이드 후 시작할 때, 플로우·작업·웹훅 스위치, 저장된 재정의, 개체 확장, 탐색 항목 또는 저장된 설정이 설치된 패키지가 제공하는 내용과 더 이상 일치하지 않으면 관리자에게 알립니다.',
  securityUpgradeReportTitleVariable: '업그레이드로 무엇이 바뀌었는지 알려 주는 알림 제목.',
  securityUpgradeReportBodyVariable: '업그레이드로 무엇이 바뀌었는지 설명하는 문단으로, 마지막에 서버 로그에서 각 발견 사항과 해결 방법을 확인할 수 있는 위치를 알려 줍니다.',
  securityAccessUpgradeReEnablementsVariable: '끈 액세스 항목 중 더 이상 그 이름으로 제공되지 않아 새 이름으로 다시 활성화되었을 수 있는 항목 수.',
  securityAccessUpgradeOrphansVariable: '설치된 패키지가 더 이상 제공하지 않는 권한 집합, 직위 또는 공유 규칙을 가리키는 액세스 끄기 기록 수.',
  securityAccessUpgradeCollisionsVariable: '패키지가 제공하는 공유 규칙과 이름이 같은 저장된 공유 규칙 수.',
  securityAccessUpgradeBrokenReferencesVariable: '여기서 작성한 권한 집합 또는 공유 규칙 중 설치된 패키지에 더 이상 없는 개체, 필드 또는 기능을 가리키는 항목 수.',
  securityAccessUpgradeUncoveredDeniesVariable: '여기서 작성한 권한 집합 중 패키지 제공 집합이 필드를 거부하는 개체를 부여하면서 그 필드에 대한 항목이 없는 집합 수.',
  securityUpgradeImpactReEnablementsVariable: '끈 플로우, 작업 또는 웹훅 중 더 이상 그 이름으로 제공되지 않아 새 이름으로 다시 활성화되었을 수 있는 항목 수.',
  securityUpgradeImpactOrphansVariable: '설치된 패키지가 더 이상 제공하지 않는 항목을 가리키는 플로우·작업·웹훅 끄기 기록 수.',
  securityUpgradeImpactSharedActionSwitchesVariable: '둘 이상의 개체에 선언되어 한 번의 끄기가 모두에 적용되는, 꺼진 작업 이름 수.',
  securityUpgradeImpactShadowedFlowsVariable: '패키지가 제공하는 플로우와 이름이 같아 실행되지 않는 저장된 플로우 수.',
  securityUpgradeImpactWithheldWebhooksVariable: '패키지가 선언한 웹훅과 이름이 같아 선언된 웹훅이 보류되는 저장된 웹훅 수.',
  securityUpgradeImpactOverlayOrphansVariable: '더 이상 해당 항목을 제공하지 않는 패키지에 연결된, 사용자 지정한 보기·대시보드·보고서·번역·이메일 템플릿 수.',
  securityUpgradeImpactFieldCollisionsVariable: '두 번 선언되어 한 선언이 다른 선언을 대체하는 개체 필드 수.',
  securityUpgradeImpactRefusedObjectRowsVariable: '개체를 소유하지 않는 패키지에 연결되어 제공되지 않는 저장된 개체 수.',
  securityUpgradeImpactRelocatedNavContributionsVariable: '앱에 더 이상 없는 그룹을 가리켜 그 항목이 최상위로 옮겨진 탐색 항목 수.',
  securityUpgradeImpactSettingOrphansVariable: '더 이상 선언되지 않아 값을 읽지 않는 저장된 설정 수.',
};

export const arUpgradeReportTopicMessages: LocaleMessages = {
  securityAccessUpgradeTopicLabel: 'خيارات الوصول التي تأثرت بالترقية',
  securityAccessUpgradeTopicDescription:
    'عند بدء التشغيل بعد ترقية، لم تعد مجموعة أذونات أو منصب أو قاعدة مشاركة عطّلتها المؤسسة أو استنسختها أو كتبتها تطابق ما توفره الحزم المثبتة؛ ويتم إبلاغ المسؤولين.',
  securityUpgradeImpactTopicLabel: 'التخصيصات التي تأثرت بالترقية',
  securityUpgradeImpactTopicDescription:
    'عند بدء التشغيل بعد ترقية، لم يعد مفتاح تدفق أو إجراء أو خطاف ويب، أو تجاوز محفوظ، أو امتداد كائن، أو عنصر تنقل، أو إعداد محفوظ يطابق ما توفره الحزم المثبتة؛ ويتم إبلاغ المسؤولين.',
  securityUpgradeReportTitleVariable: 'عنوان الإشعار، ويذكر ما غيّرته الترقية.',
  securityUpgradeReportBodyVariable: 'فقرة عمّا غيّرته الترقية، تنتهي بالإشارة إلى المكان الذي يسرد فيه سجل الخادم كل نتيجة وطريقة إصلاحها.',
  securityAccessUpgradeReEnablementsVariable: 'عدد عناصر الوصول التي عطّلتها ولم تعد تُوفَّر بهذا الاسم وقد تكون نشطة مجددًا باسم جديد.',
  securityAccessUpgradeOrphansVariable: 'عدد عمليات تعطيل الوصول التي تسمّي مجموعة أذونات أو منصبًا أو قاعدة مشاركة لم تعد الحزم المثبتة توفرها.',
  securityAccessUpgradeCollisionsVariable: 'عدد قواعد المشاركة المحفوظة التي تحمل اسم قاعدة مشاركة توفرها حزمة.',
  securityAccessUpgradeBrokenReferencesVariable: 'عدد مجموعات الأذونات أو قواعد المشاركة المكتوبة هنا التي تسمّي كائنًا أو حقلًا أو قدرة لم تعد موجودة في الحزم المثبتة.',
  securityAccessUpgradeUncoveredDeniesVariable: 'عدد مجموعات الأذونات المكتوبة هنا التي تمنح كائنًا ترفض مجموعةٌ توفرها حزمة أحد حقوله، دون إدخال لذلك الحقل.',
  securityUpgradeImpactReEnablementsVariable: 'عدد التدفقات أو الإجراءات أو خطافات الويب التي عطّلتها ولم تعد تُوفَّر بهذا الاسم وقد تكون نشطة مجددًا باسم جديد.',
  securityUpgradeImpactOrphansVariable: 'عدد عمليات تعطيل التدفقات أو الإجراءات أو خطافات الويب التي تسمّي عنصرًا لم تعد الحزم المثبتة توفره.',
  securityUpgradeImpactSharedActionSwitchesVariable: 'عدد أسماء الإجراءات المعطّلة المعلنة على أكثر من كائن، بحيث يشملها جميعًا تعطيل واحد.',
  securityUpgradeImpactShadowedFlowsVariable: 'عدد التدفقات المحفوظة التي تحمل اسم تدفق توفره حزمة، بحيث لا يعمل التدفق المحفوظ أبدًا.',
  securityUpgradeImpactWithheldWebhooksVariable: 'عدد خطافات الويب المحفوظة التي تحمل اسم خطاف ويب تعلنه حزمة، بحيث يُحجب الخطاف المعلن.',
  securityUpgradeImpactOverlayOrphansVariable: 'عدد طرق العرض أو لوحات المعلومات أو التقارير أو الترجمات أو قوالب البريد المخصصة المرتبطة بحزمة لم تعد توفر العنصر.',
  securityUpgradeImpactFieldCollisionsVariable: 'عدد حقول الكائنات المعلنة مرتين، بحيث يحل إعلان محل الآخر.',
  securityUpgradeImpactRefusedObjectRowsVariable: 'عدد الكائنات المحفوظة المرتبطة بحزمة لا تملك الكائن، بحيث لا تُقدَّم.',
  securityUpgradeImpactRelocatedNavContributionsVariable: 'عدد عناصر التنقل التي تسمّي مجموعة لم تعد موجودة في تطبيقها، بحيث نُقلت عناصرها إلى المستوى الأعلى.',
  securityUpgradeImpactSettingOrphansVariable: 'عدد الإعدادات المحفوظة التي لم تعد معلنة، بحيث لا تُقرأ قيمتها أبدًا.',
};
