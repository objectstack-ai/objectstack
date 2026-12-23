// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `POST /api/v1/auth/organization/admit-invitation` — a platform administrator
 * adds the person a pending invitation names, who already has an account, to
 * the invitation's organization, and the invitation ends `accepted`.
 *
 * ── Why this door exists ────────────────────────────────────────────────────
 *
 * Accepting an invitation needs a verified address, on every deployment
 * (`invitation-accept-verified-email.ts`). On a deployment that delivers no
 * mail, an invitee who registered from the link cannot verify, so they cannot
 * accept, and the invitation stays pending. ADR-0093's D1 amendment names the
 * second way in: such an account "joins by accepting the invitation once its
 * address is verified … or a platform administrator adds it". `add-member`
 * already adds it, but leaves the invitation pending and skips what
 * acceptance does. This door is that second way, done as acceptance does it:
 * the `sys_invitation` row action 「直接加入组织」 ("Add to Organization
 * Directly") posts it.
 *
 * ── What it writes, and in what order ───────────────────────────────────────
 *
 * The order is the vendor's own accept route's
 * (`dist/plugins/organization/routes/crud-invites.mjs`, `acceptInvitation`):
 *
 *  1. The invitation moves `pending` → `accepted` with a guarded write
 *     (`incrementOne` with `status: 'pending'` in its `where`, the call the
 *     vendor's `updateInvitation({ fromStatus: 'pending' })` makes). A row
 *     that left `pending` meanwhile, accepted by the invitee, canceled or
 *     admitted by another administrator, is not touched and the door refuses.
 *  2. The membership is written by the vendor's server-only
 *     `auth.api.addMember`, with the invitation's role, organization and team.
 *     Its own checks stay the vendor's (already a member, membership limit,
 *     team lookup, member hooks), as on `add-member`.
 *  3. When `addMember` refuses or fails, the invitation is moved back
 *     `accepted` → `pending` (guarded the same way), as the vendor's accept
 *     route compensates; a compensation that fails too is logged at error
 *     level, because the row then reads accepted with no membership.
 *  4. The accept-time effects run: the ADR-0105 D8 placement and the host's
 *     `onInvitationAccepted`. They run through the registered
 *     `afterAcceptInvitation` hook itself (read off the organization plugin's
 *     options on the auth context), whose body is
 *     `applyInvitationAcceptedEffects` in `auth-manager-organization-plugin.ts`.
 *     So acceptance and admission share one follow-up, and a change to one
 *     reaches the other. A composition whose hook cannot be found is refused
 *     before anything is written.
 *
 * ⛔ It never writes the account's verified flag (the address stays
 * unproven, D1 amendment) and never edits a session: the admitted person's
 * open session keeps no organization until they sign in again (ADR-0093 D9,
 * the active organization is stamped when a session is created).
 *
 * ── Who may call it ─────────────────────────────────────────────────────────
 *
 * The mount in auth-plugin.ts runs the shared ADR-0068 platform-admin gate
 * (`gateAdmin`, the one `add-member` runs) before this handler, and opens the
 * attribution seam (`runAttributedToUser`), so the invitation write and the
 * membership row are both credited to the acting administrator.
 *
 * ── Refusals, in order (ADR-0112 codes; nothing is written by any) ──────────
 *
 *  - cloud-managed: `409 RESOURCE_CONFLICT`, as `accept-invitation` is
 *    refused there (`cloud-managed.ts`): membership is the hosting
 *    organisation's;
 *  - the organization plugin or its accept hook is absent: `501 NOT_IMPLEMENTED`;
 *  - no `invitationId`: `400 MISSING_REQUIRED_FIELD`;
 *  - no such invitation: `404 RECORD_NOT_FOUND`;
 *  - not pending, or past `expires_at`: `409 RESOURCE_CONFLICT`, with a
 *    `userMessage` per state (`REFUSAL_COPY`);
 *  - more than one team named: `409 RESOURCE_CONFLICT` (`addMember` places in
 *    one team; the vendor's invite route accepts a list), with a `userMessage`;
 *  - no account uses the address: `404 RESOURCE_NOT_FOUND`, naming the way
 *    out this stack offers (Create User where the admin plugin mounts it,
 *    otherwise the invitation's own link), with a `userMessage` in the
 *    request's language (`NO_ACCOUNT_COPY`);
 *  - the vendor's verdicts from `addMember`, forwarded with their code and
 *    status; `USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION` carries a message
 *    and a `userMessage` naming Cancel Invitation as the way to clear the row.
 */

import { isCloudManaged, pickSentenceLocale } from '@objectstack/core';
import { inProcessSessionReadInput } from '@objectstack/types';
import { InvitationStatus } from '@objectstack/spec/identity';
import { mapAuthApiError, type EndpointResult } from './admin-user-endpoints.js';
import { CLOUD_MANAGED_REFUSAL_CODE, CLOUD_MANAGED_REFUSAL_STATUS } from './cloud-managed.js';
import { isBeforeExpiry } from './invitation-link-action.js';
import type { AddMemberCapableApi } from './organization-add-member.js';
import type { InvitationAcceptedEffectsInput } from './auth-manager-organization-plugin.js';
import { readJsonRequestBody } from './request-json-body.js';

/** The better-auth model name of `sys_invitation`. */
const INVITATION_MODEL = 'invitation';

/** The vendor's verdict for an account that already belongs to the organization. */
export const ALREADY_A_MEMBER_CODE = 'USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION';

/** Which way out the no-account refusal names. */
type NoAccountWayOut = 'createUser' | 'fromLink';

/**
 * The no-account refusal in the administrator's words, one table per language
 * on the platform locale table, carried as the refusal's `userMessage`
 * (`ApiErrorSchema.userMessage`): the Console shows it in place of `message`,
 * which keeps the English for logs and developers (`en` below).
 *
 * Two ways out, because Create User is not on every stack: its door
 * (`/admin/create-user`) calls the better-auth admin plugin's `createUser`,
 * so the `create_user` action is offered only where that plugin is mounted
 * (`requiresFeature: 'admin'`) and not cloud-managed (this door refuses a
 * cloud-managed stack before it gets here). `createUser` names it beside the
 * invitation's link; `fromLink` names the link alone, which works on every
 * stack: the person signs up there, or signs in first (through single sign-on
 * on an SSO-only stack), and accepts. Create User keeps each pack's label.
 */
const NO_ACCOUNT_COPY = {
  en: {
    createUser:
      'No account is registered with this email address yet, so the person cannot be added directly. '
      + 'Use Create User to create an account for them, or ask them to accept the invitation from its link. '
      + 'Nothing was written.',
    fromLink:
      'No account is registered with this email address yet, so the person cannot be added directly. '
      + 'Ask them to accept the invitation from its link, where they sign up or sign in first. Nothing was written.',
  },
  'zh-Hans': {
    createUser: '这个邮箱还没有注册账号，因此无法直接加入组织。请用“创建用户”为对方创建账号，或请对方通过邀请链接接受邀请。未做任何更改。',
    fromLink: '这个邮箱还没有注册账号，因此无法直接加入组织。请对方通过邀请链接接受邀请：先在链接中注册或登录，再接受邀请。未做任何更改。',
  },
  'zh-Hant': {
    createUser: '這個電子郵件還沒有註冊帳號，因此無法直接加入組織。請用「建立使用者」為對方建立帳號，或請對方透過邀請連結接受邀請。未做任何變更。',
    fromLink: '這個電子郵件還沒有註冊帳號，因此無法直接加入組織。請對方透過邀請連結接受邀請：先在連結中註冊或登入，再接受邀請。未做任何變更。',
  },
  es: {
    createUser:
      'Todavía no hay ninguna cuenta registrada con esta dirección de correo, así que no se puede añadir a la persona directamente. '
      + 'Use «Crear usuario» para crearle una cuenta, o pídale que acepte la invitación desde su enlace. No se ha guardado nada.',
    fromLink:
      'Todavía no hay ninguna cuenta registrada con esta dirección de correo, así que no se puede añadir a la persona directamente. '
      + 'Pídale que acepte la invitación desde su enlace, donde primero se registra o inicia sesión. No se ha guardado nada.',
  },
  ar: {
    createUser:
      'لا يوجد حساب مسجّل بعنوان البريد الإلكتروني هذا بعد، لذا لا يمكن إضافة الشخص مباشرة. '
      + 'استخدم «إنشاء مستخدم» لإنشاء حساب له، أو اطلب منه قبول الدعوة من رابطها. لم يُحفظ أي شيء.',
    fromLink:
      'لا يوجد حساب مسجّل بعنوان البريد الإلكتروني هذا بعد، لذا لا يمكن إضافة الشخص مباشرة. '
      + 'اطلب منه قبول الدعوة من رابطها، حيث ينشئ حسابًا أو يسجّل الدخول أولًا. لم يُحفظ أي شيء.',
  },
  fr: {
    createUser:
      'Aucun compte n’est encore enregistré avec cette adresse e-mail : la personne ne peut donc pas être ajoutée directement. '
      + 'Utilisez « Créer un utilisateur » pour lui créer un compte, ou demandez-lui d’accepter l’invitation depuis son lien. '
      + 'Rien n’a été enregistré.',
    fromLink:
      'Aucun compte n’est encore enregistré avec cette adresse e-mail : la personne ne peut donc pas être ajoutée directement. '
      + 'Demandez-lui d’accepter l’invitation depuis son lien, où elle s’inscrit ou se connecte d’abord. Rien n’a été enregistré.',
  },
  'pt-BR': {
    createUser:
      'Ainda não há conta cadastrada com este endereço de e-mail, por isso a pessoa não pode ser adicionada diretamente. '
      + 'Use “Criar usuário” para criar uma conta para ela, ou peça que ela aceite o convite pelo link. Nada foi gravado.',
    fromLink:
      'Ainda não há conta cadastrada com este endereço de e-mail, por isso a pessoa não pode ser adicionada diretamente. '
      + 'Peça que ela aceite o convite pelo link, onde primeiro se cadastra ou entra. Nada foi gravado.',
  },
  ru: {
    createUser:
      'С этим адресом электронной почты ещё не зарегистрирован ни один аккаунт, поэтому человека нельзя добавить напрямую. '
      + 'Используйте «Создать пользователя», чтобы создать для него аккаунт, или попросите его принять приглашение по ссылке. '
      + 'Ничего не было сохранено.',
    fromLink:
      'С этим адресом электронной почты ещё не зарегистрирован ни один аккаунт, поэтому человека нельзя добавить напрямую. '
      + 'Попросите его принять приглашение по ссылке: там он сначала зарегистрируется или войдёт. Ничего не было сохранено.',
  },
  de: {
    createUser:
      'Mit dieser E-Mail-Adresse ist noch kein Konto registriert, daher kann die Person nicht direkt hinzugefügt werden. '
      + 'Legen Sie mit „Benutzer anlegen“ ein Konto für sie an, oder bitten Sie sie, die Einladung über ihren Link anzunehmen. '
      + 'Es wurde nichts gespeichert.',
    fromLink:
      'Mit dieser E-Mail-Adresse ist noch kein Konto registriert, daher kann die Person nicht direkt hinzugefügt werden. '
      + 'Bitten Sie sie, die Einladung über ihren Link anzunehmen; dort registriert sie sich zuerst oder meldet sich an. '
      + 'Es wurde nichts gespeichert.',
  },
  ja: {
    createUser:
      'このメールアドレスで登録されたアカウントはまだないため、直接追加できません。'
      + '「ユーザーを作成」でアカウントを作成するか、招待リンクから招待を承認するよう本人に依頼してください。何も変更されていません。',
    fromLink:
      'このメールアドレスで登録されたアカウントはまだないため、直接追加できません。'
      + '招待リンクから招待を承認するよう本人に依頼してください。リンク先で先にサインアップまたはサインインできます。何も変更されていません。',
  },
  ko: {
    createUser:
      '이 이메일 주소로 등록된 계정이 아직 없어 바로 추가할 수 없습니다. '
      + '\'사용자 만들기\'로 계정을 만들거나, 초대 링크에서 초대를 수락하도록 요청하세요. 아무것도 저장되지 않았습니다.',
    fromLink:
      '이 이메일 주소로 등록된 계정이 아직 없어 바로 추가할 수 없습니다. '
      + '초대 링크에서 초대를 수락하도록 요청하세요. 링크에서 먼저 가입하거나 로그인할 수 있습니다. 아무것도 저장되지 않았습니다.',
  },
} as const satisfies Record<string, Record<NoAccountWayOut, string>>;

/** The other refusals the administrator reads, by what the sentence says. */
type RefusalSentence =
  | 'accepted' | 'rejected' | 'canceled' | 'gone' | 'changed'
  | 'expired' | 'severalTeams' | 'alreadyMember';

/**
 * The other refusals in the administrator's words: the same `userMessage`
 * channel and the same languages as `NO_ACCOUNT_COPY`, which the `satisfies`
 * holds. The first five are one refusal, `notPending`, split by the state the
 * invitation was found in (`notPendingRefusal`), because the next step
 * differs and the stored status word is not one to print. `expired` answers
 * both a pending row past `expires_at` and a row already marked expired: a
 * resend replaces either with a new invitation. Buttons keep each pack's label.
 */
const REFUSAL_COPY = {
  en: {
    accepted: 'This invitation has already been accepted, so there is no one left to add. Refresh the page to see its current status. Nothing was changed.',
    rejected:
      'The person declined this invitation, so they cannot be added from it. '
      + 'If they want to join after all, send a new invitation with Invite User. Nothing was changed.',
    canceled:
      'This invitation was canceled, so the person cannot be added from it. '
      + 'If they should still join, send a new invitation with Invite User. Nothing was changed.',
    gone:
      'This invitation no longer exists, so the person cannot be added from it. '
      + 'If they should still join, send a new invitation with Invite User. Nothing was changed.',
    changed: 'The status of this invitation is no longer the one this page shows, so the person was not added. Refresh the page and try again.',
    expired:
      'This invitation has expired, so the person cannot be added from it. '
      + 'Use Resend Invitation to replace it with a new one, then use Add to Organization Directly on the new invitation. '
      + 'Nothing was changed.',
    severalTeams:
      'This invitation names more than one team, and adding a person directly can place them in one team only. '
      + 'Ask the person to accept the invitation, or use Add Member to add them to the organization and then add them to each team. '
      + 'Nothing was changed.',
    alreadyMember:
      'The person this invitation names is already a member of this organization. '
      + 'Use Cancel Invitation to clear this invitation. Nothing was changed.',
  },
  'zh-Hans': {
    accepted: '这份邀请已被接受，无需再次添加。请刷新页面查看最新状态。未做任何更改。',
    rejected: '对方已拒绝这份邀请，因此无法通过它直接加入组织。如果对方仍想加入，请用“邀请用户”重新发出邀请。未做任何更改。',
    canceled: '这份邀请已取消，因此无法通过它直接加入组织。如果仍需要对方加入，请用“邀请用户”重新发出邀请。未做任何更改。',
    gone: '这份邀请已不存在，因此无法通过它直接加入组织。如果仍需要对方加入，请用“邀请用户”重新发出邀请。未做任何更改。',
    changed: '这份邀请的状态已与页面显示的不同，因此没有添加对方。请刷新页面后重试。',
    expired: '这份邀请已过期，因此无法通过它直接加入组织。请先用“重新发送邀请”换成一份新邀请，再在新邀请上使用“直接加入组织”。未做任何更改。',
    severalTeams:
      '这份邀请指定了多个团队，而直接加入组织只能把对方放进一个团队。请让对方自己接受邀请，或用“添加成员”把对方加入组织，再逐个加入团队。未做任何更改。',
    alreadyMember: '这份邀请所邀请的人已经是本组织的成员。请用“取消邀请”清除这份邀请。未做任何更改。',
  },
  'zh-Hant': {
    accepted: '這份邀請已被接受，無需再次新增。請重新整理頁面查看最新狀態。未做任何變更。',
    rejected: '對方已拒絕這份邀請，因此無法透過它直接加入組織。如果對方仍想加入，請用「邀請使用者」重新發出邀請。未做任何變更。',
    canceled: '這份邀請已取消，因此無法透過它直接加入組織。如果仍需要對方加入，請用「邀請使用者」重新發出邀請。未做任何變更。',
    gone: '這份邀請已不存在，因此無法透過它直接加入組織。如果仍需要對方加入，請用「邀請使用者」重新發出邀請。未做任何變更。',
    changed: '這份邀請的狀態已與頁面顯示的不同，因此沒有新增對方。請重新整理頁面後再試一次。',
    expired: '這份邀請已過期，因此無法透過它直接加入組織。請先用「重新發送邀請」換成一份新邀請，再在新邀請上使用「直接加入組織」。未做任何變更。',
    severalTeams:
      '這份邀請指定了多個團隊，而直接加入組織只能把對方放進一個團隊。請讓對方自己接受邀請，或用「新增成員」把對方加入組織，再逐一加入團隊。未做任何變更。',
    alreadyMember: '這份邀請所邀請的人已經是本組織的成員。請用「取消邀請」清除這份邀請。未做任何變更。',
  },
  es: {
    accepted: 'Esta invitación ya se ha aceptado, así que no queda nadie por añadir. Actualice la página para ver su estado actual. No se ha guardado nada.',
    rejected:
      'La persona rechazó esta invitación, así que no se la puede añadir a partir de ella. '
      + 'Si finalmente quiere unirse, envíele una nueva invitación con «Invitar usuario». No se ha guardado nada.',
    canceled:
      'Esta invitación se canceló, así que no se puede añadir a la persona a partir de ella. '
      + 'Si aún debe unirse, envíele una nueva invitación con «Invitar usuario». No se ha guardado nada.',
    gone:
      'Esta invitación ya no existe, así que no se puede añadir a la persona a partir de ella. '
      + 'Si aún debe unirse, envíele una nueva invitación con «Invitar usuario». No se ha guardado nada.',
    changed:
      'El estado de esta invitación ya no es el que muestra esta página, así que no se ha añadido a la persona. '
      + 'Actualice la página e inténtelo de nuevo.',
    expired:
      'Esta invitación ha caducado, así que no se puede añadir a la persona a partir de ella. '
      + 'Use «Reenviar invitación» para sustituirla por una nueva y, después, «Añadir directamente a la organización» en la nueva invitación. '
      + 'No se ha guardado nada.',
    severalTeams:
      'Esta invitación indica más de un equipo, y al añadir a una persona directamente solo se la puede incluir en uno. '
      + 'Pídale que acepte la invitación, o use «Añadir miembro» para añadirla a la organización y después añádala a cada equipo. '
      + 'No se ha guardado nada.',
    alreadyMember:
      'La persona a la que se dirige esta invitación ya es miembro de esta organización. '
      + 'Use «Cancelar invitación» para retirar esta invitación. No se ha guardado nada.',
  },
  ar: {
    accepted: 'قُبلت هذه الدعوة بالفعل، فلا يوجد من تلزم إضافته. حدّث الصفحة لرؤية حالتها الحالية. لم يُحفظ أي شيء.',
    rejected: 'رفض الشخص هذه الدعوة، لذا لا يمكن إضافته من خلالها. إذا رغب في الانضمام لاحقًا، فأرسل إليه دعوة جديدة باستخدام «دعوة مستخدم». لم يُحفظ أي شيء.',
    canceled:
      'أُلغيت هذه الدعوة، لذا لا يمكن إضافة الشخص من خلالها. '
      + 'إذا كان لا يزال ينبغي أن ينضم، فأرسل إليه دعوة جديدة باستخدام «دعوة مستخدم». لم يُحفظ أي شيء.',
    gone:
      'لم تعد هذه الدعوة موجودة، لذا لا يمكن إضافة الشخص من خلالها. '
      + 'إذا كان لا يزال ينبغي أن ينضم، فأرسل إليه دعوة جديدة باستخدام «دعوة مستخدم». لم يُحفظ أي شيء.',
    changed: 'لم تعد حالة هذه الدعوة كما تعرضها هذه الصفحة، لذا لم تتم إضافة الشخص. حدّث الصفحة وحاول مرة أخرى.',
    expired:
      'انتهت صلاحية هذه الدعوة، لذا لا يمكن إضافة الشخص من خلالها. '
      + 'استخدم «إعادة إرسال الدعوة» لاستبدالها بدعوة جديدة، ثم استخدم «إضافة إلى المؤسسة مباشرة» على الدعوة الجديدة. '
      + 'لم يُحفظ أي شيء.',
    severalTeams:
      'تحدد هذه الدعوة أكثر من فريق، والإضافة المباشرة تضع الشخص في فريق واحد فقط. '
      + 'اطلب منه قبول الدعوة، أو استخدم «إضافة عضو» لإضافته إلى المؤسسة ثم أضفه إلى كل فريق. لم يُحفظ أي شيء.',
    alreadyMember: 'الشخص المدعو في هذه الدعوة عضو بالفعل في هذه المؤسسة. استخدم «إلغاء الدعوة» لإزالة هذه الدعوة. لم يُحفظ أي شيء.',
  },
  fr: {
    accepted:
      'Cette invitation a déjà été acceptée : il n’y a plus personne à ajouter. '
      + 'Actualisez la page pour voir son statut actuel. Rien n’a été enregistré.',
    rejected:
      'La personne a refusé cette invitation : elle ne peut donc pas être ajoutée à partir de celle-ci. '
      + 'Si elle souhaite finalement rejoindre l’organisation, envoyez-lui une nouvelle invitation avec « Inviter un utilisateur ». '
      + 'Rien n’a été enregistré.',
    canceled:
      'Cette invitation a été annulée : la personne ne peut donc pas être ajoutée à partir de celle-ci. '
      + 'Si elle doit toujours rejoindre l’organisation, envoyez-lui une nouvelle invitation avec « Inviter un utilisateur ». '
      + 'Rien n’a été enregistré.',
    gone:
      'Cette invitation n’existe plus : la personne ne peut donc pas être ajoutée à partir de celle-ci. '
      + 'Si elle doit toujours rejoindre l’organisation, envoyez-lui une nouvelle invitation avec « Inviter un utilisateur ». '
      + 'Rien n’a été enregistré.',
    changed:
      'Le statut de cette invitation n’est plus celui affiché sur cette page : la personne n’a donc pas été ajoutée. '
      + 'Actualisez la page, puis réessayez.',
    expired:
      'Cette invitation a expiré : la personne ne peut donc pas être ajoutée à partir de celle-ci. '
      + 'Utilisez « Renvoyer l’invitation » pour la remplacer par une nouvelle, puis « Ajouter directement à l’organisation » sur la nouvelle invitation. '
      + 'Rien n’a été enregistré.',
    severalTeams:
      'Cette invitation indique plusieurs équipes, alors que l’ajout direct ne place la personne que dans une seule. '
      + 'Demandez-lui d’accepter l’invitation, ou utilisez « Ajouter un membre » pour l’ajouter à l’organisation, puis ajoutez-la à chaque équipe. '
      + 'Rien n’a été enregistré.',
    alreadyMember:
      'La personne visée par cette invitation est déjà membre de cette organisation. '
      + 'Utilisez « Annuler l’invitation » pour retirer cette invitation. Rien n’a été enregistré.',
  },
  'pt-BR': {
    accepted: 'Este convite já foi aceito, por isso não há mais ninguém para adicionar. Atualize a página para ver o status atual. Nada foi gravado.',
    rejected:
      'A pessoa recusou este convite, por isso não pode ser adicionada a partir dele. '
      + 'Se ela ainda quiser entrar, envie um novo convite com “Convidar usuário”. Nada foi gravado.',
    canceled:
      'Este convite foi cancelado, por isso a pessoa não pode ser adicionada a partir dele. '
      + 'Se ela ainda precisar entrar, envie um novo convite com “Convidar usuário”. Nada foi gravado.',
    gone:
      'Este convite não existe mais, por isso a pessoa não pode ser adicionada a partir dele. '
      + 'Se ela ainda precisar entrar, envie um novo convite com “Convidar usuário”. Nada foi gravado.',
    changed: 'O status deste convite não é mais o que esta página mostra, por isso a pessoa não foi adicionada. Atualize a página e tente novamente.',
    expired:
      'Este convite expirou, por isso a pessoa não pode ser adicionada a partir dele. '
      + 'Use “Reenviar convite” para substituí-lo por um novo e, depois, “Adicionar diretamente à organização” no novo convite. '
      + 'Nada foi gravado.',
    severalTeams:
      'Este convite indica mais de uma equipe, e a adição direta coloca a pessoa em apenas uma. '
      + 'Peça que ela aceite o convite, ou use “Adicionar membro” para adicioná-la à organização e depois adicione-a a cada equipe. '
      + 'Nada foi gravado.',
    alreadyMember: 'A pessoa indicada neste convite já é membro desta organização. Use “Cancelar convite” para remover este convite. Nada foi gravado.',
  },
  ru: {
    accepted: 'Это приглашение уже принято, добавлять больше некого. Обновите страницу, чтобы увидеть его текущий статус. Ничего не было сохранено.',
    rejected:
      'Человек отклонил это приглашение, поэтому добавить его напрямую нельзя. '
      + 'Если он всё же захочет присоединиться, отправьте новое приглашение с помощью «Пригласить пользователя». '
      + 'Ничего не было сохранено.',
    canceled:
      'Это приглашение отменено, поэтому добавить по нему человека нельзя. '
      + 'Если он всё ещё должен присоединиться, отправьте новое приглашение с помощью «Пригласить пользователя». '
      + 'Ничего не было сохранено.',
    gone:
      'Этого приглашения больше нет, поэтому добавить по нему человека нельзя. '
      + 'Если он всё ещё должен присоединиться, отправьте новое приглашение с помощью «Пригласить пользователя». '
      + 'Ничего не было сохранено.',
    changed: 'Статус этого приглашения уже не тот, что показан на странице, поэтому человек не был добавлен. Обновите страницу и повторите попытку.',
    expired:
      'Срок действия этого приглашения истёк, поэтому добавить по нему человека нельзя. '
      + 'Используйте «Отправить приглашение повторно», чтобы заменить его новым, а затем «Добавить в организацию напрямую» в новом приглашении. '
      + 'Ничего не было сохранено.',
    severalTeams:
      'В этом приглашении указано несколько команд, а при прямом добавлении человек попадает только в одну. '
      + 'Попросите его принять приглашение или добавьте его в организацию с помощью «Добавить участника», а затем в каждую команду. '
      + 'Ничего не было сохранено.',
    alreadyMember:
      'Человек, указанный в этом приглашении, уже состоит в этой организации. '
      + 'Используйте «Отменить приглашение», чтобы убрать это приглашение. Ничего не было сохранено.',
  },
  de: {
    accepted:
      'Diese Einladung wurde bereits angenommen, daher ist niemand mehr hinzuzufügen. '
      + 'Laden Sie die Seite neu, um den aktuellen Status zu sehen. Es wurde nichts gespeichert.',
    rejected:
      'Die Person hat diese Einladung abgelehnt und kann daher nicht darüber hinzugefügt werden. '
      + 'Möchte sie doch beitreten, senden Sie ihr mit „Benutzer einladen“ eine neue Einladung. Es wurde nichts gespeichert.',
    canceled:
      'Diese Einladung wurde storniert, daher kann die Person nicht darüber hinzugefügt werden. '
      + 'Soll sie weiterhin beitreten, senden Sie ihr mit „Benutzer einladen“ eine neue Einladung. Es wurde nichts gespeichert.',
    gone:
      'Diese Einladung gibt es nicht mehr, daher kann die Person nicht darüber hinzugefügt werden. '
      + 'Soll sie weiterhin beitreten, senden Sie ihr mit „Benutzer einladen“ eine neue Einladung. Es wurde nichts gespeichert.',
    changed:
      'Der Status dieser Einladung stimmt nicht mehr mit dem auf dieser Seite überein, daher wurde die Person nicht hinzugefügt. '
      + 'Laden Sie die Seite neu und versuchen Sie es erneut.',
    expired:
      'Diese Einladung ist abgelaufen, daher kann die Person nicht darüber hinzugefügt werden. '
      + 'Ersetzen Sie sie mit „Einladung erneut senden“ durch eine neue, und verwenden Sie dann bei der neuen Einladung „Direkt zur Organisation hinzufügen“. '
      + 'Es wurde nichts gespeichert.',
    severalTeams:
      'Diese Einladung nennt mehrere Teams, beim direkten Hinzufügen kommt die Person aber nur in ein Team. '
      + 'Bitten Sie sie, die Einladung anzunehmen, oder nehmen Sie sie mit „Mitglied hinzufügen“ in die Organisation auf und fügen Sie sie dann jedem Team hinzu. '
      + 'Es wurde nichts gespeichert.',
    alreadyMember:
      'Die eingeladene Person ist bereits Mitglied dieser Organisation. '
      + 'Entfernen Sie diese Einladung mit „Einladung stornieren“. Es wurde nichts gespeichert.',
  },
  ja: {
    accepted:
      'この招待はすでに承認されているため、追加する必要はありません。ページを再読み込みして現在のステータスを確認してください。何も変更されていません。',
    rejected:
      '相手がこの招待を拒否したため、この招待からは追加できません。あらためて参加を希望する場合は、「ユーザーを招待」で新しい招待を送信してください。何も変更されていません。',
    canceled:
      'この招待はキャンセルされているため、この招待からは追加できません。引き続き参加してもらう場合は、「ユーザーを招待」で新しい招待を送信してください。何も変更されていません。',
    gone:
      'この招待はすでに存在しないため、この招待からは追加できません。引き続き参加してもらう場合は、「ユーザーを招待」で新しい招待を送信してください。何も変更されていません。',
    changed: 'この招待のステータスがページの表示と異なるため、追加しませんでした。ページを再読み込みして、もう一度お試しください。',
    expired:
      'この招待は期限切れのため、この招待からは追加できません。「招待を再送」で新しい招待に置き換えてから、新しい招待で「組織に直接追加」を使ってください。何も変更されていません。',
    severalTeams:
      'この招待には複数のチームが指定されていますが、直接追加で所属させられるチームは 1 つだけです。招待を承認するよう本人に依頼するか、「メンバーを追加」で組織に追加してから各チームに追加してください。何も変更されていません。',
    alreadyMember: 'この招待の相手は、すでにこの組織のメンバーです。「招待をキャンセル」でこの招待を取り消してください。何も変更されていません。',
  },
  ko: {
    accepted: '이 초대는 이미 수락되어 추가할 사람이 없습니다. 페이지를 새로 고쳐 현재 상태를 확인하세요. 아무것도 저장되지 않았습니다.',
    rejected:
      '상대방이 이 초대를 거절하여 이 초대로는 추가할 수 없습니다. 다시 참여를 원하면 \'사용자 초대\'로 새 초대를 보내세요. 아무것도 저장되지 않았습니다.',
    canceled: '이 초대는 취소되어 이 초대로는 추가할 수 없습니다. 여전히 참여가 필요하면 \'사용자 초대\'로 새 초대를 보내세요. 아무것도 저장되지 않았습니다.',
    gone:
      '이 초대가 더 이상 존재하지 않아 이 초대로는 추가할 수 없습니다. 여전히 참여가 필요하면 \'사용자 초대\'로 새 초대를 보내세요. 아무것도 저장되지 않았습니다.',
    changed: '이 초대의 상태가 페이지에 표시된 것과 달라 추가하지 않았습니다. 페이지를 새로 고친 후 다시 시도하세요.',
    expired:
      '이 초대는 만료되어 이 초대로는 추가할 수 없습니다. \'초대 다시 보내기\'로 새 초대로 바꾼 다음, 새 초대에서 \'조직에 바로 추가\'를 사용하세요. 아무것도 저장되지 않았습니다.',
    severalTeams:
      '이 초대에는 팀이 여러 개 지정되어 있지만, 바로 추가하면 한 팀에만 넣을 수 있습니다. 초대를 수락하도록 요청하거나, \'구성원 추가\'로 조직에 추가한 다음 각 팀에 추가하세요. 아무것도 저장되지 않았습니다.',
    alreadyMember: '이 초대를 받은 사람은 이미 이 조직의 구성원입니다. \'초대 취소\'로 이 초대를 정리하세요. 아무것도 저장되지 않았습니다.',
  },
} as const satisfies Record<keyof typeof NO_ACCOUNT_COPY, Record<RefusalSentence, string>>;

/** The languages this door writes, one set for both tables. */
const ADMIT_LOCALES = Object.keys(NO_ACCOUNT_COPY) as (keyof typeof NO_ACCOUNT_COPY)[];

/**
 * The language ladder a request names: its `Accept-Language` tags in the
 * order sent (the Console sends its in-app language alone), quality weights
 * dropped. A request naming no language is answered in English.
 */
function requestLocales(request: Request): string[] {
  const header = request.headers.get('accept-language') ?? '';
  return header.split(',').map((part) => part.split(';')[0]!.trim()).filter((tag) => tag.length > 0 && tag !== '*');
}

/** The language the refusal's `userMessage` is written in for this request. */
const localeOf = (request: Request) => pickSentenceLocale(requestLocales(request), ADMIT_LOCALES);

/** The refusal with the administrator's sentence beside its English `message`; nothing else changes. */
function inWords(refusal: EndpointResult, userMessage: string): EndpointResult {
  const error = { ...refusal.body.error!, userMessage };
  return { status: refusal.status, body: { ...refusal.body, error } };
}

/** A `409 RESOURCE_CONFLICT` about the invitation itself, carrying its sentence in the request's language. */
const conflictInWords = (request: Request, message: string, sentence: RefusalSentence): EndpointResult =>
  inWords(refused(409, 'RESOURCE_CONFLICT', message), REFUSAL_COPY[localeOf(request)][sentence]);

/** The status word of a row that is no longer there when a lost claim reads it again. */
const GONE = 'gone';

/**
 * The not-pending refusal, for the first read and for a claim that lost the
 * race. `message` names the status word; the administrator's sentence says it
 * in words. `changed` answers any other word: a lost claim whose row reads
 * pending again (another administrator's admission that was set back), where
 * trying again is the right step.
 */
function notPendingRefusal(request: Request, status: string): EndpointResult {
  const { accepted, rejected, canceled, expired } = InvitationStatus.enum;
  const sentence = ([accepted, rejected, canceled, expired, GONE] as const).find((known) => known === status) ?? 'changed';
  return conflictInWords(request, ADMIT_INVITATION_MESSAGES.notPending(status), sentence);
}

/**
 * The no-account refusal: `404 RESOURCE_NOT_FOUND`, its English `message`
 * and its `userMessage` in the request's language, naming Create User only
 * where the stack offers it (`authApi.createUser`, the call its door makes).
 */
export function noAccountRefusal(request: Request, authApi: object): EndpointResult {
  const createUserOffered = typeof (authApi as { createUser?: unknown }).createUser === 'function';
  const which: NoAccountWayOut = createUserOffered ? 'createUser' : 'fromLink';
  const refusal = refused(404, 'RESOURCE_NOT_FOUND', ADMIT_INVITATION_MESSAGES.noAccount(createUserOffered));
  return inWords(refusal, NO_ACCOUNT_COPY[localeOf(request)][which]);
}

/** The refusals' English `message`s, kept together so the wording can be read in one place. */
export const ADMIT_INVITATION_MESSAGES = {
  cloudManaged:
    'This environment is cloud-managed: its members and their roles are managed in the organisation that hosts it, '
    + 'so an invitation cannot be admitted here. Add the person in that organisation instead. No membership was created.',
  pluginOff: 'The better-auth organization plugin is not enabled (auth.plugins.organization)',
  hookUnreachable:
    "The organization plugin's accept hook (afterAcceptInvitation) cannot be found, so the placement and the host "
    + 'callback an acceptance runs could not run here. Nothing was written.',
  missingId: 'Name the invitation to admit with invitationId.',
  notFound: (id: string) => `No invitation '${id}' exists.`,
  notPending: (status: string) =>
    `This invitation is no longer pending (it is ${status}). Refresh the page and try again. Nothing was written.`,
  expired:
    'This invitation has expired, so it cannot be admitted. Resend the invitation, then add the person again. '
    + 'Nothing was written.',
  severalTeams:
    'This invitation names more than one team, and adding a person directly places them in one team only, so it was '
    + 'not admitted. Ask the person to accept the invitation, or use Add Member and add the teams afterwards. '
    + 'Nothing was written.',
  noAccount: (createUserOffered: boolean) => NO_ACCOUNT_COPY.en[createUserOffered ? 'createUser' : 'fromLink'],
  alreadyMember:
    'The person this invitation names is already a member of this organization. '
    + 'Use Cancel Invitation to clear this invitation. Nothing was written.',
} as const;

/** One `where` clause of the better-auth adapter. */
interface AdapterWhere {
  field: string;
  value: unknown;
}

/** The better-auth adapter calls this door reads and writes through (`$context.adapter`). */
interface InvitationAdapter {
  findOne(args: { model: string; where: AdapterWhere[] }): Promise<any>;
  incrementOne(args: {
    model: string;
    where: AdapterWhere[];
    increment: Record<string, number>;
    set?: Record<string, unknown>;
  }): Promise<any>;
}

/** The slice of better-auth's `$context` this door reads. */
interface AdmitAuthContext {
  adapter?: Partial<InvitationAdapter>;
  internalAdapter?: { findUserByEmail?(email: string): Promise<{ user?: { id?: unknown } } | null> };
  options?: { plugins?: Array<{ id?: unknown; options?: any } | null | undefined> };
}

export interface OrganizationAdmitInvitationDeps {
  getAuthApi(): Promise<AddMemberCapableApi | Record<string, unknown>>;
  /** better-auth's `$context` (`AuthManager.getAuthContext`). */
  getAuthContext(): Promise<unknown>;
  /** The mount's logger: an unclassified failure and a failed compensation are handed here. */
  logger?: { warn(msg: string): void; error?(message: string, error?: Error): void };
}

const refused = (status: number, code: string, message: string): EndpointResult => ({
  status,
  body: { success: false, error: { code, message } },
});

const nonEmptyString = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length > 0 ? value : undefined;

/**
 * The registered `afterAcceptInvitation` hook: the organization plugin's own
 * options, as the vendor's accept route calls them. `undefined` when the
 * composition carries no organization plugin or no such hook.
 */
export function resolveAcceptHook(
  context: unknown,
): ((input: InvitationAcceptedEffectsInput) => Promise<void>) | undefined {
  const plugins = (context as AdmitAuthContext | null)?.options?.plugins;
  const organization = (Array.isArray(plugins) ? plugins : []).find((p) => p?.id === 'organization');
  const hook = organization?.options?.organizationHooks?.afterAcceptInvitation;
  return typeof hook === 'function' ? hook : undefined;
}

/**
 * `POST /api/v1/auth/organization/admit-invitation` — the caller is already
 * gated (platform admin only) and attributed; see the module header.
 */
export async function runOrganizationAdmitInvitation(
  deps: OrganizationAdmitInvitationDeps,
  request: Request,
): Promise<EndpointResult> {
  if (isCloudManaged()) {
    return refused(CLOUD_MANAGED_REFUSAL_STATUS, CLOUD_MANAGED_REFUSAL_CODE, ADMIT_INVITATION_MESSAGES.cloudManaged);
  }

  // Capability before body validation (ADR-0112 ordering), as add-member.
  const authApi = (await deps.getAuthApi()) as Partial<AddMemberCapableApi>;
  const context = (await deps.getAuthContext()) as AdmitAuthContext | null;
  const adapter = context?.adapter;
  const findUserByEmail = context?.internalAdapter?.findUserByEmail;
  if (
    typeof authApi.addMember !== 'function'
    || typeof adapter?.findOne !== 'function'
    || typeof adapter.incrementOne !== 'function'
    || typeof findUserByEmail !== 'function'
  ) {
    return refused(501, 'NOT_IMPLEMENTED', ADMIT_INVITATION_MESSAGES.pluginOff);
  }
  const acceptHook = resolveAcceptHook(context);
  if (!acceptHook) return refused(501, 'NOT_IMPLEMENTED', ADMIT_INVITATION_MESSAGES.hookUnreachable);

  const reading = await readJsonRequestBody(request);
  if (!reading.ok) return refused(400, 'INVALID_FORMAT', reading.message);
  const body = reading.body && typeof reading.body === 'object' ? (reading.body as Record<string, unknown>) : {};
  const invitationId = nonEmptyString(body.invitationId);
  if (!invitationId) return refused(400, 'MISSING_REQUIRED_FIELD', ADMIT_INVITATION_MESSAGES.missingId);

  const byId: AdapterWhere = { field: 'id', value: invitationId };
  const invitation = await adapter.findOne({ model: INVITATION_MODEL, where: [byId] });
  if (!invitation) return refused(404, 'RECORD_NOT_FOUND', ADMIT_INVITATION_MESSAGES.notFound(invitationId));
  if (invitation.status !== InvitationStatus.enum.pending) {
    return notPendingRefusal(request, String(invitation.status));
  }
  if (!isBeforeExpiry(invitation.expiresAt)) {
    return conflictInWords(request, ADMIT_INVITATION_MESSAGES.expired, 'expired');
  }
  const teamIds = (nonEmptyString(invitation.teamId) ?? '').split(',').map((t) => t.trim()).filter(Boolean);
  if (teamIds.length > 1) {
    return conflictInWords(request, ADMIT_INVITATION_MESSAGES.severalTeams, 'severalTeams');
  }

  const email = nonEmptyString(invitation.email);
  const found = email ? await findUserByEmail.call(context!.internalAdapter, email) : null;
  const userId = nonEmptyString(found?.user?.id);
  if (!found || !userId) return noAccountRefusal(request, authApi);

  // 1. Claim the invitation, guarded on `pending` (the vendor's order).
  const claimed = await adapter.incrementOne({
    model: INVITATION_MODEL,
    where: [byId, { field: 'status', value: InvitationStatus.enum.pending }],
    increment: {},
    set: { status: InvitationStatus.enum.accepted },
  });
  if (!claimed) {
    const now = await adapter.findOne({ model: INVITATION_MODEL, where: [byId] });
    return notPendingRefusal(request, String(now?.status ?? GONE));
  }

  // 2. The membership, through the vendor's own server-only endpoint.
  let member: Record<string, unknown> | null;
  try {
    member = await authApi.addMember({
      body: {
        userId,
        role: invitation.role,
        organizationId: invitation.organizationId,
        ...(teamIds.length === 1 ? { teamId: teamIds[0] } : {}),
      },
      ...inProcessSessionReadInput(request.headers),
    });
  } catch (error) {
    // 3. Compensate, as the vendor's accept route does, then answer the verdict.
    await releaseClaim(adapter as InvitationAdapter, byId, deps.logger);
    const answer = mapAuthApiError(error, 'organization/admit-invitation failed', deps.logger);
    const envelope = (answer.body as { error?: { code?: string; message?: string } }).error;
    // The vendor's verdict keeps its code and status; only its sentence is
    // replaced, so the administrator is told how to clear the row.
    if (envelope?.code === ALREADY_A_MEMBER_CODE) {
      const refusal: EndpointResult = {
        status: answer.status,
        body: { ...answer.body, error: { ...envelope, code: envelope.code, message: ADMIT_INVITATION_MESSAGES.alreadyMember } },
      };
      return inWords(refusal, REFUSAL_COPY[localeOf(request)].alreadyMember);
    }
    return answer;
  }

  // 4. The accept-time effects, through the accept hook itself. Failure-isolated
  // inside (`applyInvitationAcceptedEffects`), as on acceptance.
  const accepted = { ...invitation, ...claimed, status: InvitationStatus.enum.accepted };
  await acceptHook({
    invitation: accepted,
    member: member ?? undefined,
    user: found.user,
    organization: { id: invitation.organizationId },
  });

  return { status: 200, body: { success: true, data: { email, invitation: accepted, member: member ?? null } } };
}

/**
 * Move a claimed invitation back to `pending`, guarded on `accepted`. A
 * failure here leaves the row reading accepted with no membership behind it,
 * which looks normal from the outside, so it is logged at error level, once,
 * with the remedy.
 */
async function releaseClaim(
  adapter: InvitationAdapter,
  byId: AdapterWhere,
  logger: OrganizationAdmitInvitationDeps['logger'],
): Promise<void> {
  try {
    await adapter.incrementOne({
      model: INVITATION_MODEL,
      where: [byId, { field: 'status', value: InvitationStatus.enum.accepted }],
      increment: {},
      set: { status: InvitationStatus.enum.pending },
    });
  } catch (err) {
    const failure = err instanceof Error ? err : new Error(String(err));
    const message =
      `[AuthPlugin] organization/admit-invitation: adding the member failed, and invitation '${String(byId.value)}' `
      + 'could not be set back to pending, so it reads accepted with no membership behind it. Resend the invitation '
      + 'to issue a new one.';
    if (logger?.error) logger.error(message, failure);
    else logger?.warn(`${message} ${failure.message}`);
  }
}
