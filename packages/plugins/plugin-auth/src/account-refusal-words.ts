// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What a refusal at seven account doors says to a person who does not read
 * English: open a verification link, change a password, invite a user, create
 * a user, create a team, rename one, delete one.
 *
 * These doors answer better-auth's or this plugin's own `message`, which is
 * English in every language. The Console shows a refusal's `userMessage`
 * (`ApiErrorSchema.userMessage`) in place of `message`, so this module adds one
 * in the language the request states. The sentence is chosen by the door and
 * the refusal's `code`, never by its English text. Status, `code`, `message`
 * and every other member of the refusal stay as they are.
 *
 * Nothing is added, and the body is the producer's own, when:
 *
 *  - the request states English, no language, or one not written here: the
 *    English sentence is `message` itself;
 *  - the door does not name the code, so `message` still shows;
 *  - the producer already wrote a `userMessage`.
 *
 * ⛔ A sentence may tell the reader no more than the English `message` does.
 * `/verify-email` is open to anyone, so a link whose account does not exist
 * reads like any other link that does not work.
 */

import { pickSentenceLocale } from '@objectstack/core';
import { preferredLocaleFromHeader } from '@objectstack/spec/system';
import type { EndpointResult } from './admin-user-endpoints.js';
import { PASSWORD_REFUSAL_COPY } from './password-refusal-words.js';

/**
 * One table per language on the platform locale table, except English. Where
 * the Console's language packs already word the same refusal (`auth.login.errors`,
 * `auth.remediation.password`, `auth.register`, `organization.errors`), the
 * sentence is that one, so a person meets one wording on every page.
 */
const ACCOUNT_REFUSAL_COPY = {
  'zh-Hans': {
    verificationLinkInvalid: '这个验证链接无效，请重新获取验证链接。',
    verificationLinkExpired: '这个验证链接已过期，请重新获取验证链接。',
    signInToConfirmAddress: '请先登录，然后再次打开这个链接，以确认更改邮箱地址。',
    accountDisabled: '你的账户已被停用，无法登录。请联系管理员重新启用。',
    networkNotAllowed: '本系统不允许从你当前的网络登录。请从允许的网络（例如组织的办公网络或 VPN）连接，或联系管理员。',
    serverTrouble: '服务器出现问题，暂时无法完成此操作。请稍后再试；如果问题持续，请联系管理员。',
    signInFirst: '请先登录，然后重试。',
    wrongPassword: '当前密码不正确，请检查后重试。',
    passwordTooShort: '该密码短于本系统要求的最小长度。请设置更长的密码，或向管理员询问最小长度要求。',
    passwordTooLong: '该密码超过了本系统允许的长度。请设置更短的密码。',
    passwordUsedBefore: '这个密码你最近用过。请设置其他密码。',
    noPasswordOnAccount: '你的账户没有设置密码，因此无法修改。请用你平时的登录方式登录，例如单点登录。',
    invalidEmail: '请输入有效的邮箱地址，例如 name@example.com',
    alreadyMember: '该用户已是本组织成员。',
    alreadyInvited: '该用户已被邀请加入本组织。',
    notAllowedToInvite: '您无权邀请用户加入该组织。',
    notAllowedToInviteWithRole: '您无权以该角色邀请用户。',
    organizationNotFound: '找不到该组织，或者你不是该组织的成员。',
    roleNotFound: '这个角色不存在。请选择其他角色。',
    invitationLimitReached: '本组织待接受的邀请已达上限。请先取消不再需要的邀请，再重试。',
    teamNotFound: '找不到该团队。请选择其他团队。',
    teamFull: '该团队的成员数已达上限。请选择其他团队。',
    inviteCloudManaged: '本环境由托管它的组织统一管理，用户通过该组织的身份提供商登录，因此无法在这里创建邀请。请到“系统设置 → 用户”中添加对方。没有创建邀请。',
    inviteAboveOwnRole: '你不能以高于自己的角色邀请他人。请选择其他角色。',
    inviteAsMemberOnly: '你只能以“成员”角色邀请他人。请改选“成员”，并通过业务单元和岗位授予访问权限。',
    inviterUnverified: '无法确认你在本组织的成员身份，因此你只能以“成员”角色邀请他人。',
    invitePlacementUnsupported: '本系统无法在邀请中指定业务单元和岗位。请清空这两项后重试。',
    invitePlacementOutsideScope: '你无权把人员安排到所选的业务单元和岗位。请选择你可以管理的业务单元和岗位。',
    emailTaken: '已有用户使用这个邮箱地址。请使用其他邮箱地址。',
    phoneTaken: '已有其他用户使用这个手机号码登录。请使用其他手机号码。',
    invalidPhone: '请输入有效的手机号码（含国家/地区代码），例如 +8613800000000。',
    noActiveOrganization: '你当前没有进入任何组织，因此没有创建用户。请先切换到新用户所属的组织，再在那里创建。',
    teamNameTaken: '本组织已有同名团队。请使用其他名称。',
    lastTeam: '无法删除最后一个团队。请先创建另一个团队，再删除这个团队。',
    notAllowedToDeleteTeam: '你无权删除该团队。',
    notAllowedToDeleteTeams: '你无权删除该组织的团队。请联系组织管理员。',
    teamOutsideAnyOrganization: '你当前没有进入任何组织。请先切换到该团队所属的组织，然后重试。',
  },
  'zh-Hant': {
    verificationLinkInvalid: '這個驗證連結無效，請重新獲取驗證連結。',
    verificationLinkExpired: '這個驗證連結已過期，請重新獲取驗證連結。',
    signInToConfirmAddress: '請先登入，然後再次開啟這個連結，以確認變更郵箱地址。',
    accountDisabled: '你的賬戶已被停用，無法登入。請聯絡管理員重新啟用。',
    networkNotAllowed: '本系統不允許從你當前的網路登入。請從允許的網路（例如組織的辦公網路或 VPN）連線，或聯絡管理員。',
    serverTrouble: '伺服器出現問題，暫時無法完成此操作。請稍後再試；如果問題持續，請聯絡管理員。',
    signInFirst: '請先登入，然後重試。',
    wrongPassword: '當前密碼不正確，請檢查後重試。',
    passwordTooShort: '該密碼短於本系統要求的最小長度。請設定更長的密碼，或向管理員詢問最小長度要求。',
    passwordTooLong: '該密碼超過了本系統允許的長度。請設定更短的密碼。',
    passwordUsedBefore: '這個密碼你最近用過。請設定其他密碼。',
    noPasswordOnAccount: '你的賬戶沒有設定密碼，因此無法修改。請用你平時的登入方式登入，例如單點登入。',
    invalidEmail: '請輸入有效的郵箱地址，例如 name@example.com',
    alreadyMember: '該使用者已是本組織成員。',
    alreadyInvited: '該使用者已被邀請加入本組織。',
    notAllowedToInvite: '您無權邀請使用者加入該組織。',
    notAllowedToInviteWithRole: '您無權以該角色邀請使用者。',
    organizationNotFound: '找不到該組織，或者你不是該組織的成員。',
    roleNotFound: '這個角色不存在。請選擇其他角色。',
    invitationLimitReached: '本組織待接受的邀請已達上限。請先取消不再需要的邀請，再重試。',
    teamNotFound: '找不到該團隊。請選擇其他團隊。',
    teamFull: '該團隊的成員數已達上限。請選擇其他團隊。',
    inviteCloudManaged: '本環境由託管它的組織統一管理，使用者透過該組織的身分提供者登入，因此無法在這裡建立邀請。請到「系統設定 → 使用者」中新增對方。沒有建立邀請。',
    inviteAboveOwnRole: '你不能以高於自己的角色邀請他人。請選擇其他角色。',
    inviteAsMemberOnly: '你只能以「成員」角色邀請他人。請改選「成員」，並透過業務單位和職位授予存取權限。',
    inviterUnverified: '無法確認你在本組織的成員身分，因此你只能以「成員」角色邀請他人。',
    invitePlacementUnsupported: '本系統無法在邀請中指定業務單位和職位。請清空這兩項後重試。',
    invitePlacementOutsideScope: '你無權把人員安排到所選的業務單位和職位。請選擇你可以管理的業務單位和職位。',
    emailTaken: '已有使用者使用這個郵箱地址。請使用其他郵箱地址。',
    phoneTaken: '已有其他使用者使用這個手機號碼登入。請使用其他手機號碼。',
    invalidPhone: '請輸入有效的手機號碼（含國家/地區代碼），例如 +8613800000000。',
    noActiveOrganization: '你目前沒有進入任何組織，因此沒有建立使用者。請先切換到新使用者所屬的組織，再在那裡建立。',
    teamNameTaken: '本組織已有同名團隊。請使用其他名稱。',
    lastTeam: '無法刪除最後一個團隊。請先建立另一個團隊，再刪除這個團隊。',
    notAllowedToDeleteTeam: '你無權刪除該團隊。',
    notAllowedToDeleteTeams: '你無權刪除該組織的團隊。請聯絡組織管理員。',
    teamOutsideAnyOrganization: '你目前沒有進入任何組織。請先切換到該團隊所屬的組織，然後重試。',
  },
  es: {
    verificationLinkInvalid: 'Este enlace de verificación no es válido. Solicite un nuevo enlace.',
    verificationLinkExpired: 'Este enlace de verificación ha caducado. Solicite un nuevo enlace.',
    signInToConfirmAddress: 'Inicie sesión para confirmar el cambio de correo y, después, vuelva a abrir el enlace.',
    accountDisabled: 'Tu cuenta se ha desactivado, por lo que no puedes iniciar sesión. Pide a tu administrador que la vuelva a activar.',
    networkNotAllowed: 'Este sistema no permite iniciar sesión desde tu red. Conéctate desde una red permitida (por ejemplo, la red de la oficina o la VPN de tu organización) o pide ayuda a tu administrador.',
    serverTrouble: 'No se puede completar esta acción en este momento por un problema en el servidor. Espere un momento e inténtelo de nuevo. Si el problema continúa, contacte con su administrador.',
    signInFirst: 'Inicie sesión e inténtelo de nuevo.',
    wrongPassword: 'La contraseña actual es incorrecta. Revísela e inténtelo de nuevo.',
    passwordTooShort: 'Esta contraseña es más corta que la longitud mínima de este sistema. Elige una contraseña más larga o pregunta a tu administrador cuál es el mínimo.',
    passwordTooLong: 'Esta contraseña es más larga de lo que permite este sistema. Elige una contraseña más corta.',
    passwordUsedBefore: 'Ya ha usado esta contraseña recientemente. Elija otra contraseña.',
    noPasswordOnAccount: 'Su cuenta no tiene contraseña, así que no hay ninguna que cambiar. Inicie sesión como lo hace siempre, por ejemplo con el inicio de sesión único.',
    invalidEmail: 'Introduce un correo como nombre@ejemplo.com',
    alreadyMember: 'Este usuario ya es miembro de esta organización.',
    alreadyInvited: 'Este usuario ya ha sido invitado a esta organización.',
    notAllowedToInvite: 'No tiene permiso para invitar usuarios a esta organización.',
    notAllowedToInviteWithRole: 'No tiene permiso para invitar a un usuario con este rol.',
    organizationNotFound: 'No se ha encontrado esta organización, o usted no es miembro de ella.',
    roleNotFound: 'Este rol no existe. Elija otro rol.',
    invitationLimitReached: 'Esta organización ha alcanzado su límite de invitaciones pendientes. Cancele las que ya no necesite e inténtelo de nuevo.',
    teamNotFound: 'No se ha encontrado este equipo. Elija otro equipo.',
    teamFull: 'Este equipo ha alcanzado su límite de miembros. Elija otro equipo.',
    inviteCloudManaged: 'Las personas que usan este entorno inician sesión con el proveedor de identidad de la organización que lo aloja, así que aquí no se pueden crear invitaciones. Añada a la persona en Configuración → Usuarios. No se ha creado ninguna invitación.',
    inviteAboveOwnRole: 'No puede invitar a nadie con un rol superior al suyo. Elija otro rol.',
    inviteAsMemberOnly: 'Solo puede invitar con el rol Miembro. Elija Miembro y conceda el acceso con una unidad de negocio y puestos.',
    inviterUnverified: 'No se ha podido verificar su pertenencia a esta organización, así que solo puede invitar con el rol Miembro.',
    invitePlacementUnsupported: 'Este sistema no admite indicar una unidad de negocio ni puestos en una invitación. Deje ambos campos vacíos e inténtelo de nuevo.',
    invitePlacementOutsideScope: 'No tiene permiso para asignar personas a la unidad de negocio y los puestos elegidos. Elija los que usted puede administrar.',
    emailTaken: 'Ya existe un usuario con este correo. Use otro correo.',
    phoneTaken: 'Otro usuario ya inicia sesión con este número de teléfono. Use otro número.',
    invalidPhone: 'Introduzca un número de teléfono válido con el prefijo del país, por ejemplo +8613800000000.',
    noActiveOrganization: 'No está trabajando en ninguna organización, así que no se ha creado ningún usuario. Cambie a la organización del nuevo usuario y créelo allí.',
    teamNameTaken: 'Esta organización ya tiene un equipo con este nombre. Use otro nombre.',
    lastTeam: 'No se puede eliminar el último equipo. Cree otro equipo y, después, elimine este.',
    notAllowedToDeleteTeam: 'No tiene permiso para eliminar este equipo.',
    notAllowedToDeleteTeams: 'No tiene permiso para eliminar equipos de esta organización. Contacte con un administrador de la organización.',
    teamOutsideAnyOrganization: 'No está trabajando en ninguna organización. Cambie a la organización de este equipo e inténtelo de nuevo.',
  },
  ar: {
    verificationLinkInvalid: 'رابط التحقق هذا غير صالح. يرجى طلب رابط جديد.',
    verificationLinkExpired: 'انتهت صلاحية رابط التحقق هذا. يرجى طلب رابط جديد.',
    signInToConfirmAddress: 'سجّل الدخول لتأكيد تغيير البريد الإلكتروني، ثم افتح الرابط مرة أخرى.',
    accountDisabled: 'تم تعطيل حسابك، لذا لا يمكنك تسجيل الدخول. اطلب من المسؤول إعادة تفعيله.',
    networkNotAllowed: 'لا يسمح هذا النظام بتسجيل الدخول من شبكتك. اتصل من شبكة مسموح بها (مثل شبكة مكتب مؤسستك أو شبكة VPN الخاصة بها)، أو تواصل مع المسؤول.',
    serverTrouble: 'تعذّر إكمال هذا الإجراء مؤقتًا بسبب مشكلة في الخادم. انتظر قليلاً ثم حاول مرة أخرى. إذا استمرت المشكلة، فتواصل مع المسؤول.',
    signInFirst: 'سجّل الدخول ثم حاول مرة أخرى.',
    wrongPassword: 'كلمة المرور الحالية غير صحيحة. تحقق منها وحاول مرة أخرى.',
    passwordTooShort: 'كلمة المرور هذه أقصر من الحد الأدنى للطول في هذا النظام. اختر كلمة مرور أطول، أو اسأل المسؤول عن الحد الأدنى.',
    passwordTooLong: 'كلمة المرور هذه أطول مما يسمح به هذا النظام. اختر كلمة مرور أقصر.',
    passwordUsedBefore: 'لقد استخدمت كلمة المرور هذه مؤخرًا. اختر كلمة مرور مختلفة.',
    noPasswordOnAccount: 'لا توجد كلمة مرور لحسابك، لذا لا يوجد ما يمكن تغييره. سجّل الدخول بطريقتك المعتادة، مثل الدخول الموحّد.',
    invalidEmail: 'أدخل بريدًا إلكترونيًا مثل name@example.com',
    alreadyMember: 'هذا المستخدم عضو بالفعل في هذه المؤسسة.',
    alreadyInvited: 'تمت دعوة هذا المستخدم إلى هذه المؤسسة بالفعل.',
    notAllowedToInvite: 'لا يُسمح لك بدعوة مستخدمين إلى هذه المؤسسة.',
    notAllowedToInviteWithRole: 'لا يُسمح لك بدعوة مستخدم بهذا الدور.',
    organizationNotFound: 'لم يتم العثور على هذه المؤسسة، أو أنك لست عضوًا فيها.',
    roleNotFound: 'هذا الدور غير موجود. اختر دورًا آخر.',
    invitationLimitReached: 'بلغت هذه المؤسسة الحد الأقصى للدعوات المعلّقة. ألغِ الدعوات التي لم تعد بحاجة إليها، ثم حاول مرة أخرى.',
    teamNotFound: 'لم يتم العثور على هذا الفريق. اختر فريقًا آخر.',
    teamFull: 'بلغ هذا الفريق الحد الأقصى لعدد الأعضاء. اختر فريقًا آخر.',
    inviteCloudManaged: 'يسجّل مستخدمو هذه البيئة الدخول عبر موفّر الهوية الخاص بالمؤسسة التي تستضيفها، لذا لا يمكن إنشاء دعوة هنا. أضف الشخص من الإعداد ← المستخدمون. لم يتم إنشاء أي دعوة.',
    inviteAboveOwnRole: 'لا يمكنك دعوة شخص بدور أعلى من دورك. اختر دورًا آخر.',
    inviteAsMemberOnly: 'يمكنك الدعوة بدور «العضو» فقط. اختر «العضو»، وامنح الوصول من خلال وحدة العمل والمناصب.',
    inviterUnverified: 'تعذّر التحقق من عضويتك في هذه المؤسسة، لذا يمكنك الدعوة بدور «العضو» فقط.',
    invitePlacementUnsupported: 'لا يدعم هذا النظام تحديد وحدة عمل أو مناصب في الدعوة. اترك الحقلين فارغين وحاول مرة أخرى.',
    invitePlacementOutsideScope: 'لا يُسمح لك بتعيين أشخاص في وحدة العمل والمناصب المحددة. اختر ما يمكنك إدارته منها.',
    emailTaken: 'يوجد مستخدم بهذا البريد الإلكتروني بالفعل. استخدم بريدًا إلكترونيًا آخر.',
    phoneTaken: 'يسجّل مستخدم آخر الدخول برقم الهاتف هذا بالفعل. استخدم رقمًا آخر.',
    invalidPhone: 'أدخل رقم هاتف صالحًا مع رمز البلد، مثل ‎+8613800000000.',
    noActiveOrganization: 'أنت لا تعمل ضمن أي مؤسسة، لذا لم يتم إنشاء أي مستخدم. انتقل إلى المؤسسة التي ينتمي إليها المستخدم الجديد، ثم أنشئه هناك.',
    teamNameTaken: 'لدى هذه المؤسسة فريق بهذا الاسم بالفعل. استخدم اسمًا آخر.',
    lastTeam: 'لا يمكن حذف الفريق الأخير. أنشئ فريقًا آخر أولاً، ثم احذف هذا الفريق.',
    notAllowedToDeleteTeam: 'لا يُسمح لك بحذف هذا الفريق.',
    notAllowedToDeleteTeams: 'لا يُسمح لك بحذف الفرق في هذه المؤسسة. تواصل مع أحد مسؤولي المؤسسة.',
    teamOutsideAnyOrganization: 'أنت لا تعمل ضمن أي مؤسسة. انتقل إلى المؤسسة التي ينتمي إليها هذا الفريق، ثم حاول مرة أخرى.',
  },
  fr: {
    verificationLinkInvalid: 'Ce lien de vérification n\'est pas valide. Veuillez demander un nouveau lien.',
    verificationLinkExpired: 'Ce lien de vérification a expiré. Veuillez demander un nouveau lien.',
    signInToConfirmAddress: 'Connectez-vous pour confirmer le changement d\'adresse e-mail, puis ouvrez de nouveau le lien.',
    accountDisabled: 'Votre compte a été désactivé, vous ne pouvez donc pas vous connecter. Demandez à votre administrateur de le réactiver.',
    networkNotAllowed: 'Ce système n\'autorise pas la connexion depuis votre réseau. Connectez-vous depuis un réseau autorisé (par exemple le réseau du bureau ou le VPN de votre organisation), ou contactez votre administrateur.',
    serverTrouble: 'Cette action est temporairement impossible en raison d\'un problème sur le serveur. Patientez un instant, puis réessayez. Si le problème persiste, contactez votre administrateur.',
    signInFirst: 'Connectez-vous, puis réessayez.',
    wrongPassword: 'Le mot de passe actuel est incorrect. Vérifiez-le et réessayez.',
    passwordTooShort: 'Ce mot de passe est plus court que la longueur minimale de ce système. Choisissez un mot de passe plus long ou demandez la longueur minimale à votre administrateur.',
    passwordTooLong: 'Ce mot de passe dépasse la longueur autorisée par ce système. Choisissez un mot de passe plus court.',
    passwordUsedBefore: 'Vous avez utilisé ce mot de passe récemment. Choisissez un autre mot de passe.',
    noPasswordOnAccount: 'Votre compte n\'a pas de mot de passe, il n\'y a donc rien à changer. Connectez-vous comme d\'habitude, par exemple avec l\'authentification unique.',
    invalidEmail: 'Saisissez une adresse e-mail comme nom@exemple.com',
    alreadyMember: 'Cet utilisateur est déjà membre de cette organisation.',
    alreadyInvited: 'Cet utilisateur a déjà été invité dans cette organisation.',
    notAllowedToInvite: 'Vous n\'êtes pas autorisé à inviter des utilisateurs dans cette organisation.',
    notAllowedToInviteWithRole: 'Vous n\'êtes pas autorisé à inviter un utilisateur avec ce rôle.',
    organizationNotFound: 'Cette organisation est introuvable, ou vous n\'en êtes pas membre.',
    roleNotFound: 'Ce rôle n\'existe pas. Choisissez un autre rôle.',
    invitationLimitReached: 'Cette organisation a atteint sa limite d\'invitations en attente. Annulez celles dont vous n\'avez plus besoin, puis réessayez.',
    teamNotFound: 'Cette équipe est introuvable. Choisissez une autre équipe.',
    teamFull: 'Cette équipe a atteint son nombre maximal de membres. Choisissez une autre équipe.',
    inviteCloudManaged: 'Les utilisateurs de cet environnement se connectent avec le fournisseur d\'identité de l\'organisation qui l\'héberge : aucune invitation ne peut donc être créée ici. Ajoutez la personne dans Configuration → Utilisateurs. Aucune invitation n\'a été créée.',
    inviteAboveOwnRole: 'Vous ne pouvez pas inviter quelqu\'un avec un rôle supérieur au vôtre. Choisissez un autre rôle.',
    inviteAsMemberOnly: 'Vous ne pouvez inviter qu\'avec le rôle Membre. Choisissez Membre et accordez l\'accès par une unité commerciale et des postes.',
    inviterUnverified: 'Votre appartenance à cette organisation n\'a pas pu être vérifiée : vous ne pouvez inviter qu\'avec le rôle Membre.',
    invitePlacementUnsupported: 'Ce système ne permet pas d\'indiquer une unité commerciale ou des postes dans une invitation. Laissez les deux champs vides, puis réessayez.',
    invitePlacementOutsideScope: 'Vous n\'êtes pas autorisé à affecter des personnes à l\'unité commerciale et aux postes choisis. Choisissez ceux que vous pouvez gérer.',
    emailTaken: 'Un utilisateur avec cette adresse e-mail existe déjà. Utilisez une autre adresse e-mail.',
    phoneTaken: 'Un autre utilisateur se connecte déjà avec ce numéro de téléphone. Utilisez un autre numéro.',
    invalidPhone: 'Saisissez un numéro de téléphone valide avec l\'indicatif du pays, par exemple +8613800000000.',
    noActiveOrganization: 'Vous ne travaillez dans aucune organisation : aucun utilisateur n\'a donc été créé. Passez à l\'organisation du nouvel utilisateur, puis créez-le là.',
    teamNameTaken: 'Cette organisation a déjà une équipe de ce nom. Utilisez un autre nom.',
    lastTeam: 'Impossible de supprimer la dernière équipe. Créez d\'abord une autre équipe, puis supprimez celle-ci.',
    notAllowedToDeleteTeam: 'Vous n\'êtes pas autorisé à supprimer cette équipe.',
    notAllowedToDeleteTeams: 'Vous n\'êtes pas autorisé à supprimer des équipes dans cette organisation. Contactez un administrateur de l\'organisation.',
    teamOutsideAnyOrganization: 'Vous ne travaillez dans aucune organisation. Passez à l\'organisation de cette équipe, puis réessayez.',
  },
  'pt-BR': {
    verificationLinkInvalid: 'Este link de verificação não é válido. Solicite um novo link.',
    verificationLinkExpired: 'Este link de verificação expirou. Solicite um novo link.',
    signInToConfirmAddress: 'Entre para confirmar a alteração do e-mail e depois abra o link novamente.',
    accountDisabled: 'Sua conta foi desativada, por isso você não pode entrar. Peça ao administrador para reativá-la.',
    networkNotAllowed: 'Este sistema não permite entrar a partir da sua rede. Conecte-se de uma rede permitida (por exemplo, a rede do escritório ou a VPN da sua organização) ou fale com o administrador.',
    serverTrouble: 'Não é possível concluir esta ação no momento por causa de um problema no servidor. Aguarde um instante e tente novamente. Se o problema continuar, fale com o administrador.',
    signInFirst: 'Entre e tente novamente.',
    wrongPassword: 'A senha atual está incorreta. Verifique-a e tente novamente.',
    passwordTooShort: 'Esta senha é mais curta que o tamanho mínimo deste sistema. Escolha uma senha mais longa ou pergunte ao administrador qual é o mínimo.',
    passwordTooLong: 'Esta senha é mais longa do que este sistema permite. Escolha uma senha mais curta.',
    passwordUsedBefore: 'Você já usou esta senha recentemente. Escolha outra senha.',
    noPasswordOnAccount: 'Sua conta não tem senha, por isso não há o que alterar. Entre como de costume, por exemplo com o logon único.',
    invalidEmail: 'Informe um e-mail como nome@exemplo.com',
    alreadyMember: 'Este usuário já é membro desta organização.',
    alreadyInvited: 'Este usuário já foi convidado para esta organização.',
    notAllowedToInvite: 'Você não tem permissão para convidar usuários para esta organização.',
    notAllowedToInviteWithRole: 'Você não tem permissão para convidar um usuário com esta função.',
    organizationNotFound: 'Esta organização não foi encontrada, ou você não é membro dela.',
    roleNotFound: 'Esta função não existe. Escolha outra função.',
    invitationLimitReached: 'Esta organização atingiu o limite de convites pendentes. Cancele os que não são mais necessários e tente novamente.',
    teamNotFound: 'Esta equipe não foi encontrada. Escolha outra equipe.',
    teamFull: 'Esta equipe atingiu o limite de membros. Escolha outra equipe.',
    inviteCloudManaged: 'As pessoas que usam este ambiente entram pelo provedor de identidade da organização que o hospeda, por isso não é possível criar convites aqui. Adicione a pessoa em Configuração → Usuários. Nenhum convite foi criado.',
    inviteAboveOwnRole: 'Você não pode convidar alguém com uma função superior à sua. Escolha outra função.',
    inviteAsMemberOnly: 'Você só pode convidar com a função Membro. Escolha Membro e conceda o acesso por meio de uma unidade de negócio e cargos.',
    inviterUnverified: 'Não foi possível verificar sua participação nesta organização, por isso você só pode convidar com a função Membro.',
    invitePlacementUnsupported: 'Este sistema não permite indicar uma unidade de negócio nem cargos em um convite. Deixe os dois campos vazios e tente novamente.',
    invitePlacementOutsideScope: 'Você não tem permissão para colocar pessoas na unidade de negócio e nos cargos escolhidos. Escolha os que você pode administrar.',
    emailTaken: 'Já existe um usuário com este e-mail. Use outro e-mail.',
    phoneTaken: 'Outro usuário já entra com este número de telefone. Use outro número.',
    invalidPhone: 'Informe um número de telefone válido com o código do país, por exemplo +8613800000000.',
    noActiveOrganization: 'Você não está trabalhando em nenhuma organização, por isso nenhum usuário foi criado. Mude para a organização do novo usuário e crie-o lá.',
    teamNameTaken: 'Esta organização já tem uma equipe com este nome. Use outro nome.',
    lastTeam: 'Não é possível excluir a última equipe. Crie outra equipe primeiro e depois exclua esta.',
    notAllowedToDeleteTeam: 'Você não tem permissão para excluir esta equipe.',
    notAllowedToDeleteTeams: 'Você não tem permissão para excluir equipes desta organização. Fale com um administrador da organização.',
    teamOutsideAnyOrganization: 'Você não está trabalhando em nenhuma organização. Mude para a organização desta equipe e tente novamente.',
  },
  ru: {
    verificationLinkInvalid: 'Эта ссылка подтверждения недействительна. Запросите новую ссылку.',
    verificationLinkExpired: 'Срок действия этой ссылки подтверждения истёк. Запросите новую ссылку.',
    signInToConfirmAddress: 'Войдите, чтобы подтвердить смену адреса электронной почты, затем откройте ссылку ещё раз.',
    accountDisabled: 'Ваш аккаунт отключён, поэтому войти нельзя. Попросите администратора снова его включить.',
    networkNotAllowed: 'Эта система не разрешает вход из вашей сети. Подключитесь из разрешённой сети (например, офисной сети или VPN вашей организации) или обратитесь к администратору.',
    serverTrouble: 'Сейчас выполнить это действие нельзя из-за проблемы на сервере. Подождите немного и попробуйте снова. Если проблема повторяется, обратитесь к администратору.',
    signInFirst: 'Войдите и попробуйте снова.',
    wrongPassword: 'Текущий пароль введён неверно. Проверьте его и попробуйте снова.',
    passwordTooShort: 'Этот пароль короче минимальной длины, установленной в этой системе. Выберите пароль длиннее или узнайте минимальную длину у администратора.',
    passwordTooLong: 'Этот пароль длиннее, чем допускает эта система. Выберите пароль короче.',
    passwordUsedBefore: 'Вы недавно использовали этот пароль. Выберите другой пароль.',
    noPasswordOnAccount: 'У вашего аккаунта нет пароля, поэтому менять нечего. Входите как обычно, например через единый вход.',
    invalidEmail: 'Введите адрес электронной почты, например name@example.com',
    alreadyMember: 'Этот пользователь уже является участником этой организации.',
    alreadyInvited: 'Этот пользователь уже приглашён в эту организацию.',
    notAllowedToInvite: 'У вас нет прав приглашать пользователей в эту организацию.',
    notAllowedToInviteWithRole: 'У вас нет прав приглашать пользователя с этой ролью.',
    organizationNotFound: 'Эта организация не найдена, или вы не являетесь её участником.',
    roleNotFound: 'Такой роли нет. Выберите другую роль.',
    invitationLimitReached: 'В этой организации достигнут предел ожидающих приглашений. Отмените ненужные и попробуйте снова.',
    teamNotFound: 'Эта команда не найдена. Выберите другую команду.',
    teamFull: 'В этой команде достигнут предел числа участников. Выберите другую команду.',
    inviteCloudManaged: 'Пользователи этой среды входят через поставщика удостоверений организации, которая её размещает, поэтому создать приглашение здесь нельзя. Добавьте человека в разделе «Настройка → Пользователи». Приглашение не создано.',
    inviteAboveOwnRole: 'Нельзя пригласить пользователя с ролью выше вашей. Выберите другую роль.',
    inviteAsMemberOnly: 'Вы можете приглашать только с ролью «Участник». Выберите её и предоставьте доступ через бизнес-подразделение и должности.',
    inviterUnverified: 'Не удалось подтвердить ваше участие в этой организации, поэтому вы можете приглашать только с ролью «Участник».',
    invitePlacementUnsupported: 'Эта система не позволяет указать в приглашении бизнес-подразделение и должности. Оставьте оба поля пустыми и попробуйте снова.',
    invitePlacementOutsideScope: 'У вас нет прав назначать людей в выбранное бизнес-подразделение и на выбранные должности. Выберите те, которыми вы можете управлять.',
    emailTaken: 'Пользователь с таким адресом электронной почты уже существует. Укажите другой адрес.',
    phoneTaken: 'Другой пользователь уже входит с этим номером телефона. Укажите другой номер.',
    invalidPhone: 'Введите действительный номер телефона с кодом страны, например +8613800000000.',
    noActiveOrganization: 'Вы не работаете ни в одной организации, поэтому пользователь не создан. Перейдите в организацию нового пользователя и создайте его там.',
    teamNameTaken: 'В этой организации уже есть команда с таким названием. Укажите другое название.',
    lastTeam: 'Нельзя удалить последнюю команду. Сначала создайте другую команду, затем удалите эту.',
    notAllowedToDeleteTeam: 'У вас нет прав удалять эту команду.',
    notAllowedToDeleteTeams: 'У вас нет прав удалять команды в этой организации. Обратитесь к администратору организации.',
    teamOutsideAnyOrganization: 'Вы не работаете ни в одной организации. Перейдите в организацию этой команды и попробуйте снова.',
  },
  de: {
    verificationLinkInvalid: 'Dieser Bestätigungslink ist ungültig. Bitte fordern Sie einen neuen Link an.',
    verificationLinkExpired: 'Dieser Bestätigungslink ist abgelaufen. Bitte fordern Sie einen neuen Link an.',
    signInToConfirmAddress: 'Melden Sie sich an, um die Änderung der E-Mail-Adresse zu bestätigen, und öffnen Sie dann den Link erneut.',
    accountDisabled: 'Ihr Konto wurde deaktiviert, daher können Sie sich nicht anmelden. Bitten Sie Ihren Administrator, es wieder zu aktivieren.',
    networkNotAllowed: 'Dieses System erlaubt keine Anmeldung aus Ihrem Netzwerk. Verbinden Sie sich über ein zugelassenes Netzwerk (zum Beispiel das Büronetz oder VPN Ihrer Organisation), oder wenden Sie sich an Ihren Administrator.',
    serverTrouble: 'Diese Aktion ist wegen eines Serverproblems vorübergehend nicht möglich. Warten Sie einen Moment und versuchen Sie es erneut. Wenn das Problem weiterhin besteht, wenden Sie sich an Ihren Administrator.',
    signInFirst: 'Melden Sie sich an und versuchen Sie es erneut.',
    wrongPassword: 'Das aktuelle Passwort ist falsch. Prüfen Sie es und versuchen Sie es erneut.',
    passwordTooShort: 'Dieses Passwort ist kürzer als die Mindestlänge dieses Systems. Wählen Sie ein längeres Passwort oder fragen Sie Ihren Administrator nach der Mindestlänge.',
    passwordTooLong: 'Dieses Passwort ist länger, als dieses System erlaubt. Wählen Sie ein kürzeres Passwort.',
    passwordUsedBefore: 'Sie haben dieses Passwort vor Kurzem verwendet. Wählen Sie ein anderes Passwort.',
    noPasswordOnAccount: 'Ihr Konto hat kein Passwort, daher gibt es nichts zu ändern. Melden Sie sich wie gewohnt an, zum Beispiel über Single Sign-on.',
    invalidEmail: 'Geben Sie eine E-Mail-Adresse wie name@example.com ein',
    alreadyMember: 'Dieser Benutzer ist bereits Mitglied dieser Organisation.',
    alreadyInvited: 'Dieser Benutzer wurde bereits in diese Organisation eingeladen.',
    notAllowedToInvite: 'Sie dürfen keine Benutzer in diese Organisation einladen.',
    notAllowedToInviteWithRole: 'Sie dürfen keine Benutzer mit dieser Rolle einladen.',
    organizationNotFound: 'Diese Organisation wurde nicht gefunden, oder Sie sind kein Mitglied dieser Organisation.',
    roleNotFound: 'Diese Rolle gibt es nicht. Wählen Sie eine andere Rolle.',
    invitationLimitReached: 'Diese Organisation hat die Höchstzahl ausstehender Einladungen erreicht. Stornieren Sie nicht mehr benötigte Einladungen und versuchen Sie es erneut.',
    teamNotFound: 'Dieses Team wurde nicht gefunden. Wählen Sie ein anderes Team.',
    teamFull: 'Dieses Team hat die Höchstzahl an Mitgliedern erreicht. Wählen Sie ein anderes Team.',
    inviteCloudManaged: 'Die Benutzer dieser Umgebung melden sich über den Identitätsanbieter der Organisation an, die sie bereitstellt, daher kann hier keine Einladung erstellt werden. Fügen Sie die Person unter Setup → Benutzer hinzu. Es wurde keine Einladung erstellt.',
    inviteAboveOwnRole: 'Sie können niemanden mit einer höheren Rolle als Ihrer eigenen einladen. Wählen Sie eine andere Rolle.',
    inviteAsMemberOnly: 'Sie können nur mit der Rolle „Mitglied“ einladen. Wählen Sie „Mitglied“ und vergeben Sie den Zugriff über eine Geschäftseinheit und Positionen.',
    inviterUnverified: 'Ihre Mitgliedschaft in dieser Organisation konnte nicht bestätigt werden, daher können Sie nur mit der Rolle „Mitglied“ einladen.',
    invitePlacementUnsupported: 'Dieses System unterstützt in einer Einladung keine Geschäftseinheit und keine Positionen. Lassen Sie beide Felder leer und versuchen Sie es erneut.',
    invitePlacementOutsideScope: 'Sie dürfen der gewählten Geschäftseinheit und den gewählten Positionen keine Personen zuordnen. Wählen Sie solche, die Sie verwalten dürfen.',
    emailTaken: 'Ein Benutzer mit dieser E-Mail-Adresse existiert bereits. Verwenden Sie eine andere E-Mail-Adresse.',
    phoneTaken: 'Ein anderer Benutzer meldet sich bereits mit dieser Telefonnummer an. Verwenden Sie eine andere Nummer.',
    invalidPhone: 'Geben Sie eine gültige Telefonnummer mit Ländervorwahl ein, zum Beispiel +8613800000000.',
    noActiveOrganization: 'Sie arbeiten in keiner Organisation, daher wurde kein Benutzer erstellt. Wechseln Sie zur Organisation des neuen Benutzers und erstellen Sie ihn dort.',
    teamNameTaken: 'Diese Organisation hat bereits ein Team mit diesem Namen. Verwenden Sie einen anderen Namen.',
    lastTeam: 'Das letzte Team kann nicht gelöscht werden. Erstellen Sie zuerst ein anderes Team und löschen Sie dann dieses.',
    notAllowedToDeleteTeam: 'Sie dürfen dieses Team nicht löschen.',
    notAllowedToDeleteTeams: 'Sie dürfen in dieser Organisation keine Teams löschen. Wenden Sie sich an einen Administrator der Organisation.',
    teamOutsideAnyOrganization: 'Sie arbeiten in keiner Organisation. Wechseln Sie zur Organisation dieses Teams und versuchen Sie es erneut.',
  },
  ja: {
    verificationLinkInvalid: 'この確認リンクは無効です。新しいリンクをリクエストしてください。',
    verificationLinkExpired: 'この確認リンクの有効期限が切れています。新しいリンクをリクエストしてください。',
    signInToConfirmAddress: 'メールアドレスの変更を確認するにはサインインし、もう一度リンクを開いてください。',
    accountDisabled: 'アカウントが無効になっているため、サインインできません。再度有効にするよう管理者に依頼してください。',
    networkNotAllowed: 'このシステムは、現在のネットワークからのサインインを許可していません。許可されたネットワーク（組織のオフィスネットワークや VPN など）から接続するか、管理者に問い合わせてください。',
    serverTrouble: 'サーバーの問題により、現在この操作を完了できません。しばらくしてからもう一度お試しください。問題が続く場合は、管理者に連絡してください。',
    signInFirst: 'サインインしてから、もう一度お試しください。',
    wrongPassword: '現在のパスワードが正しくありません。確認してもう一度お試しください。',
    passwordTooShort: 'このパスワードは、このシステムの最小文字数より短いです。より長いパスワードを設定するか、最小文字数を管理者に確認してください。',
    passwordTooLong: 'このパスワードは、このシステムで使用できる長さを超えています。より短いパスワードを設定してください。',
    passwordUsedBefore: 'このパスワードは最近使用されています。別のパスワードを設定してください。',
    noPasswordOnAccount: 'アカウントにパスワードが設定されていないため、変更できません。シングルサインオンなど、普段の方法でサインインしてください。',
    invalidEmail: 'name@example.com のようなメールアドレスを入力してください',
    alreadyMember: 'このユーザーはすでにこの組織のメンバーです。',
    alreadyInvited: 'このユーザーはすでにこの組織に招待されています。',
    notAllowedToInvite: 'この組織にユーザーを招待する権限がありません。',
    notAllowedToInviteWithRole: 'このロールでユーザーを招待する権限がありません。',
    organizationNotFound: 'この組織が見つからないか、あなたはこの組織のメンバーではありません。',
    roleNotFound: 'このロールは存在しません。別のロールを選択してください。',
    invitationLimitReached: 'この組織の保留中の招待が上限に達しています。不要な招待をキャンセルしてから、もう一度お試しください。',
    teamNotFound: 'このチームが見つかりません。別のチームを選択してください。',
    teamFull: 'このチームのメンバー数は上限に達しています。別のチームを選択してください。',
    inviteCloudManaged: 'この環境のユーザーは、環境をホストする組織の ID プロバイダーでサインインするため、ここでは招待を作成できません。「セットアップ → ユーザー」で追加してください。招待は作成されていません。',
    inviteAboveOwnRole: '自分より上位のロールではユーザーを招待できません。別のロールを選択してください。',
    inviteAsMemberOnly: '招待できるのは「メンバー」ロールだけです。「メンバー」を選び、事業部門と役職でアクセス権を付与してください。',
    inviterUnverified: 'この組織でのメンバーシップを確認できないため、「メンバー」ロールでのみ招待できます。',
    invitePlacementUnsupported: 'このシステムでは、招待に事業部門と役職を指定できません。両方の項目を空にして、もう一度お試しください。',
    invitePlacementOutsideScope: '選択した事業部門と役職にユーザーを配置する権限がありません。自分が管理できるものを選択してください。',
    emailTaken: 'このメールアドレスのユーザーはすでに存在します。別のメールアドレスを使用してください。',
    phoneTaken: 'この電話番号は、すでに別のユーザーがサインインに使用しています。別の電話番号を使用してください。',
    invalidPhone: '国番号を含む有効な電話番号を入力してください（例: +8613800000000）。',
    noActiveOrganization: 'どの組織でも作業していないため、ユーザーは作成されていません。新しいユーザーが所属する組織に切り替えてから、そこで作成してください。',
    teamNameTaken: 'この組織には同じ名前のチームがすでにあります。別の名前を使用してください。',
    lastTeam: '最後のチームは削除できません。先に別のチームを作成してから、このチームを削除してください。',
    notAllowedToDeleteTeam: 'このチームを削除する権限がありません。',
    notAllowedToDeleteTeams: 'この組織のチームを削除する権限がありません。組織の管理者に連絡してください。',
    teamOutsideAnyOrganization: 'どの組織でも作業していません。このチームが所属する組織に切り替えてから、もう一度お試しください。',
  },
  ko: {
    verificationLinkInvalid: '이 확인 링크는 유효하지 않습니다. 새 링크를 요청하세요.',
    verificationLinkExpired: '이 확인 링크는 만료되었습니다. 새 링크를 요청하세요.',
    signInToConfirmAddress: '이메일 주소 변경을 확인하려면 로그인한 다음 링크를 다시 여세요.',
    accountDisabled: '계정이 비활성화되어 로그인할 수 없습니다. 관리자에게 다시 활성화해 달라고 요청하세요.',
    networkNotAllowed: '이 시스템은 현재 네트워크에서의 로그인을 허용하지 않습니다. 허용된 네트워크(예: 조직의 사무실 네트워크나 VPN)에서 접속하거나 관리자에게 문의하세요.',
    serverTrouble: '서버 문제로 지금은 이 작업을 완료할 수 없습니다. 잠시 후 다시 시도하세요. 문제가 계속되면 관리자에게 문의하세요.',
    signInFirst: '로그인한 후 다시 시도하세요.',
    wrongPassword: '현재 비밀번호가 올바르지 않습니다. 확인 후 다시 시도하세요.',
    passwordTooShort: '이 비밀번호는 이 시스템의 최소 길이보다 짧습니다. 더 긴 비밀번호를 사용하거나 관리자에게 최소 길이를 문의하세요.',
    passwordTooLong: '이 비밀번호는 이 시스템에서 허용하는 길이보다 깁니다. 더 짧은 비밀번호를 사용하세요.',
    passwordUsedBefore: '최근에 사용한 비밀번호입니다. 다른 비밀번호를 사용하세요.',
    noPasswordOnAccount: '계정에 비밀번호가 없어 변경할 수 없습니다. 싱글 사인온 등 평소 방법으로 로그인하세요.',
    invalidEmail: 'name@example.com 같은 이메일 주소를 입력하세요',
    alreadyMember: '이 사용자는 이미 이 조직의 구성원입니다.',
    alreadyInvited: '이 사용자는 이미 이 조직에 초대되었습니다.',
    notAllowedToInvite: '이 조직에 사용자를 초대할 권한이 없습니다.',
    notAllowedToInviteWithRole: '이 역할로 사용자를 초대할 권한이 없습니다.',
    organizationNotFound: '이 조직을 찾을 수 없거나 이 조직의 구성원이 아닙니다.',
    roleNotFound: '이 역할은 존재하지 않습니다. 다른 역할을 선택하세요.',
    invitationLimitReached: '이 조직의 대기 중인 초대가 한도에 도달했습니다. 더 이상 필요 없는 초대를 취소한 후 다시 시도하세요.',
    teamNotFound: '이 팀을 찾을 수 없습니다. 다른 팀을 선택하세요.',
    teamFull: '이 팀의 구성원 수가 한도에 도달했습니다. 다른 팀을 선택하세요.',
    inviteCloudManaged: '이 환경의 사용자는 환경을 호스팅하는 조직의 ID 공급자로 로그인하므로 여기에서는 초대를 만들 수 없습니다. 설정 → 사용자에서 추가하세요. 초대가 생성되지 않았습니다.',
    inviteAboveOwnRole: '본인보다 높은 역할로는 초대할 수 없습니다. 다른 역할을 선택하세요.',
    inviteAsMemberOnly: '\'구성원\' 역할로만 초대할 수 있습니다. \'구성원\'을 선택하고 사업부와 직위로 액세스 권한을 부여하세요.',
    inviterUnverified: '이 조직의 구성원인지 확인할 수 없어 \'구성원\' 역할로만 초대할 수 있습니다.',
    invitePlacementUnsupported: '이 시스템에서는 초대에 사업부와 직위를 지정할 수 없습니다. 두 항목을 비우고 다시 시도하세요.',
    invitePlacementOutsideScope: '선택한 사업부와 직위에 사용자를 배치할 권한이 없습니다. 관리할 수 있는 항목을 선택하세요.',
    emailTaken: '이 이메일 주소를 사용하는 사용자가 이미 있습니다. 다른 이메일 주소를 사용하세요.',
    phoneTaken: '다른 사용자가 이미 이 전화번호로 로그인하고 있습니다. 다른 전화번호를 사용하세요.',
    invalidPhone: '국가 번호를 포함한 유효한 전화번호를 입력하세요. 예: +8613800000000',
    noActiveOrganization: '현재 작업 중인 조직이 없어 사용자를 만들지 않았습니다. 새 사용자가 속할 조직으로 전환한 후 그곳에서 만드세요.',
    teamNameTaken: '이 조직에 같은 이름의 팀이 이미 있습니다. 다른 이름을 사용하세요.',
    lastTeam: '마지막 팀은 삭제할 수 없습니다. 먼저 다른 팀을 만든 후 이 팀을 삭제하세요.',
    notAllowedToDeleteTeam: '이 팀을 삭제할 권한이 없습니다.',
    notAllowedToDeleteTeams: '이 조직의 팀을 삭제할 권한이 없습니다. 조직 관리자에게 문의하세요.',
    teamOutsideAnyOrganization: '현재 작업 중인 조직이 없습니다. 이 팀이 속한 조직으로 전환한 후 다시 시도하세요.',
  },
} as const satisfies Record<string, Record<string, string>>;

type WrittenLocale = keyof typeof ACCOUNT_REFUSAL_COPY;
/** What a refusal says, by the name of its sentence. */
export type AccountRefusal = keyof (typeof ACCOUNT_REFUSAL_COPY)[WrittenLocale];

const WRITTEN_LOCALES = Object.keys(ACCOUNT_REFUSAL_COPY) as WrittenLocale[];

/** The sentences `password-refusal-words.ts` already writes in every language. */
type SharedPasswordRefusal = 'devSeed' | 'tooSimple';

/**
 * The refusals each door names, by `code`, or by `CODE:cause` where one code
 * carries several refusals told apart by `details.cause`. A code that is absent
 * here keeps the producer's `message`: its text names something this table
 * cannot (a refused grant, a field, a missing server feature).
 */
export const ACCOUNT_REFUSALS_BY_DOOR = {
  '/verify-email': {
    INVALID_TOKEN: 'verificationLinkInvalid',
    TOKEN_EXPIRED: 'verificationLinkExpired',
    USER_NOT_FOUND: 'verificationLinkInvalid',
    INVALID_USER: 'verificationLinkInvalid',
    UNAUTHENTICATED: 'signInToConfirmAddress',
    BANNED_USER: 'accountDisabled',
    IP_NOT_ALLOWED: 'networkNotAllowed',
    FAILED_TO_CREATE_SESSION: 'serverTrouble',
    SERVICE_UNAVAILABLE: 'serverTrouble',
  },
  '/change-password': {
    UNAUTHORIZED: 'signInFirst',
    INVALID_PASSWORD: 'wrongPassword',
    PASSWORD_TOO_SHORT: 'passwordTooShort',
    PASSWORD_TOO_LONG: 'passwordTooLong',
    PASSWORD_REUSE: 'passwordUsedBefore',
    'PASSWORD_POLICY_VIOLATION:password_complexity': 'tooSimple',
    'PASSWORD_POLICY_VIOLATION:dev_seed_password': 'devSeed',
    CREDENTIAL_ACCOUNT_NOT_FOUND: 'noPasswordOnAccount',
    SERVICE_UNAVAILABLE: 'serverTrouble',
  },
  '/organization/invite-member': {
    UNAUTHORIZED: 'signInFirst',
    INVALID_EMAIL: 'invalidEmail',
    USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION: 'alreadyMember',
    USER_IS_ALREADY_INVITED_TO_THIS_ORGANIZATION: 'alreadyInvited',
    YOU_ARE_NOT_ALLOWED_TO_INVITE_USERS_TO_THIS_ORGANIZATION: 'notAllowedToInvite',
    YOU_ARE_NOT_ALLOWED_TO_INVITE_USER_WITH_THIS_ROLE: 'notAllowedToInviteWithRole',
    MEMBER_NOT_FOUND: 'organizationNotFound',
    ORGANIZATION_NOT_FOUND: 'organizationNotFound',
    ROLE_NOT_FOUND: 'roleNotFound',
    INVITATION_LIMIT_REACHED: 'invitationLimitReached',
    INVALID_TEAM_ID: 'teamNotFound',
    TEAM_NOT_FOUND: 'teamNotFound',
    TEAM_MEMBER_LIMIT_REACHED: 'teamFull',
    RESOURCE_CONFLICT: 'inviteCloudManaged',
    INVITE_ROLE_ABOVE_ISSUER: 'inviteAboveOwnRole',
    INVITE_ISSUER_MEMBER_ONLY: 'inviteAsMemberOnly',
    INVITE_ISSUER_UNVERIFIED: 'inviterUnverified',
    INVITE_PLACEMENT_UNSUPPORTED: 'invitePlacementUnsupported',
    INVITE_PLACEMENT_OUTSIDE_ISSUER_SCOPE: 'invitePlacementOutsideScope',
    SERVICE_UNAVAILABLE: 'serverTrouble',
  },
  '/admin/create-user': {
    USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: 'emailTaken',
    USER_ALREADY_EXISTS: 'emailTaken',
    INVALID_EMAIL: 'invalidEmail',
    NO_ACTIVE_ORGANIZATION: 'noActiveOrganization',
    FAILED_TO_CREATE_USER: 'serverTrouble',
  },
  '/organization/create-team': {
    TEAM_ALREADY_EXISTS: 'teamNameTaken',
  },
  '/organization/update-team': {
    TEAM_ALREADY_EXISTS: 'teamNameTaken',
  },
  // A signed-out caller who names the organization is answered 401 with an
  // empty body, so there is no code to name here.
  '/organization/remove-team': {
    UNABLE_TO_REMOVE_LAST_TEAM: 'lastTeam',
    TEAM_NOT_FOUND: 'teamNotFound',
    ORGANIZATION_NOT_FOUND: 'organizationNotFound',
    YOU_ARE_NOT_ALLOWED_TO_DELETE_THIS_TEAM: 'notAllowedToDeleteTeam',
    YOU_ARE_NOT_ALLOWED_TO_DELETE_TEAMS_IN_THIS_ORGANIZATION: 'notAllowedToDeleteTeams',
    NO_ACTIVE_ORGANIZATION: 'teamOutsideAnyOrganization',
  },
} as const satisfies Record<string, Record<string, AccountRefusal | SharedPasswordRefusal>>;

/** The same table, read by name: a `Map` answers nothing for a name it does not hold. */
const REFUSALS_BY_DOOR = new Map(
  Object.entries(ACCOUNT_REFUSALS_BY_DOOR).map(([door, named]) => [
    door,
    new Map<string, AccountRefusal | SharedPasswordRefusal>(Object.entries(named)),
  ]),
);

/** The members of a refusal this module reads, in either body shape. */
interface Refusal {
  code?: unknown;
  userMessage?: unknown;
  details?: { cause?: unknown };
}

/** The sentence, in the language `request` states, or `undefined` for English. */
function inWords(request: Request, which: AccountRefusal | SharedPasswordRefusal): string | undefined {
  const locale = pickSentenceLocale([preferredLocaleFromHeader(request.headers.get('accept-language'))], WRITTEN_LOCALES);
  if (locale === 'en') return undefined;
  return which === 'devSeed' || which === 'tooSimple'
    ? PASSWORD_REFUSAL_COPY[locale][which]
    : ACCOUNT_REFUSAL_COPY[locale][which];
}

/** The `userMessage` the door owes `refusal`, or `undefined` to leave it alone. */
function owedSentence(request: Request, door: string, refusal: Refusal): string | undefined {
  const { code, details, userMessage } = refusal;
  if (typeof code !== 'string' || userMessage !== undefined) return undefined;
  const named = REFUSALS_BY_DOOR.get(door);
  const which = named?.get(`${code}:${String(details?.cause)}`) ?? named?.get(code);
  return which && inWords(request, which);
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

/**
 * `response`, with the sentence its door owes it. better-auth puts `code` and
 * `message` at the top of the body and this plugin's own routes put them under
 * `error`; the sentence goes beside them. A response that is owed none is
 * returned as it came, the same object.
 */
export async function accountRefusalResponseInWords(
  door: string | undefined,
  request: Request,
  response: Response,
): Promise<Response> {
  if (response.status < 400 || door === undefined || !REFUSALS_BY_DOOR.has(door)) return response;
  const body: unknown = await response.clone().json().catch(() => undefined);
  if (!isObject(body)) return response;
  const nested = isObject(body.error) ? body.error : undefined;
  const userMessage = owedSentence(request, door, nested ?? body);
  if (userMessage === undefined) return response;
  // Carried over, not rebuilt: a refusal may set or clear a cookie.
  const headers = new Headers(response.headers);
  headers.delete('content-length');
  return new Response(
    JSON.stringify(nested ? { ...body, error: { ...nested, userMessage } } : { ...body, userMessage }),
    { status: response.status, statusText: response.statusText, headers },
  );
}

/**
 * An `/admin/create-user` refusal with the sentence it owes. That route calls
 * better-auth in process, so its answer never passes the seam the function
 * above serves. `which` names the sentence where the code alone does not say
 * what was refused (`INVALID_REQUEST`).
 */
export function createUserRefusalInWords(
  request: Request,
  refusal: EndpointResult,
  which?: AccountRefusal,
): EndpointResult {
  const error = refusal.body.error;
  if (!error) return refusal;
  const userMessage = which ? inWords(request, which) : owedSentence(request, '/admin/create-user', error);
  return userMessage === undefined
    ? refusal
    : { status: refusal.status, body: { ...refusal.body, error: { ...error, userMessage } as typeof error } };
}
