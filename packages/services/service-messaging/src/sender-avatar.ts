// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { IDataEngine } from '@objectstack/spec/contracts';
import type { MessagingChannelContext } from './channel.js';
import { FAN_OUT_SYSTEM_CONTEXT } from './fan-out-system-context.js';
import { isHtmlFormat, templateHoles, type NotificationTemplateRow } from './template-renderer.js';
import { judgeTemplateHtmlHoles } from './template-hole-placement.js';
import { SENDER_AVATAR_HOLE } from './platform-inline-image-holes.js';

/**
 * The sender's picture in a notification mail: the actor's stored avatar,
 * attached to the message as an inline part and placed by the template's
 * `{{ sender_avatar }}` hole (maintainer ruling 7473784420: Q1 A, Q2 A).
 *
 * ## What is attached, and what never is
 *
 * The actor's own `sys_user.image`, when it names a file on this platform's
 * own storage resolver (`…/storage/files/<id>`, a path with no host) that
 * the actor uploaded, is committed, and is a PNG, JPEG or GIF of at most
 * {@link SENDER_AVATAR_MAX_BYTES} bytes whose first bytes match its type.
 * Anything else attaches nothing and the hole renders empty — never a broken
 * image.
 *
 *  - ⛔ An avatar held as an outside URL (an identity provider's picture) is
 *    never fetched: the server makes no request on a URL a user wrote.
 *  - ⛔ No change to the file's `acl`, no anonymous door, no signed URL: the
 *    bytes travel inside the message, read server-side.
 *  - ⛔ No image processing: a picture over the cap is left out, not shrunk
 *    (the upload crop on the profile page bounds new ones).
 *  - The uploader check keeps a user from mailing someone else's private
 *    file to colleagues by pointing their own `image` at it.
 *
 * ## Who gets it
 *
 * A recipient inside the notification's organization (a `sys_member` of
 * it). A recipient outside it — a literal address, or a user who is not a
 * member — gets it only when the `mail` setting
 * {@link SENDER_AVATAR_OUTSIDE_SETTING} is on; it is off by default (「对外默认不显示」).
 * A setting that cannot be read counts as off.
 *
 * ## When it is looked up at all
 *
 * Only for a template whose html face places the hole where the judge
 * accepts it ({@link templatePlacesSenderAvatar}); a row stored before the
 * rule with the hole misplaced renders it empty and reads nothing.
 */

/** The largest avatar, in bytes, a mail carries inline (64 KiB). */
export const SENDER_AVATAR_MAX_BYTES = 64 * 1024;

/** The content id the inline part carries and the html references as `cid:` (no prefix; under 128 characters). */
export const SENDER_AVATAR_CID = 'sender-avatar';

/** The `mail` settings key that lets recipients outside the organization see the picture. */
export const SENDER_AVATAR_OUTSIDE_SETTING = 'sender_avatar_outside_recipients';

/** The image types a mail carries inline, with the bytes each must start with. */
const IMAGE_SIGNATURES: Readonly<Record<string, { ext: string; magic: readonly (readonly number[])[] }>> = {
    'image/png': { ext: 'png', magic: [[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]] },
    'image/jpeg': { ext: 'jpg', magic: [[0xff, 0xd8, 0xff]] },
    'image/gif': { ext: 'gif', magic: [[0x47, 0x49, 0x46, 0x38, 0x37, 0x61], [0x47, 0x49, 0x46, 0x38, 0x39, 0x61]] },
};

/** The storage read the avatar needs: `IStorageService.download`. */
export interface AvatarStorageSurface {
    download(key: string): Promise<Buffer>;
}

/** The inline part, and the markup the hole renders. */
export interface SenderAvatar {
    readonly markup: string;
    readonly attachment: { filename: string; content: Buffer; contentType: string; cid: string };
}

export interface SenderAvatarOptions {
    getData(): IDataEngine | undefined;
    /** The `storage` service; absent ⇒ no avatar. */
    getStorage?(): AvatarStorageSurface | undefined;
    /** Whether {@link SENDER_AVATAR_OUTSIDE_SETTING} is on. Absent or rejecting ⇒ off. */
    showToOutsideRecipients?(): Promise<boolean>;
    userObject: string;
    memberObject?: string;
}

export interface SenderAvatarRequest {
    actorId: string | undefined;
    /** The delivery's recipient: a user id, or a literal address. */
    recipient: string;
    /** Whether {@link SenderAvatarRequest.recipient} is a literal address (no `sys_user` row). */
    recipientIsAddress: boolean;
    organizationId: string | undefined;
}

/**
 * Whether a template row places `{{ sender_avatar }}` on its html face, with
 * every occurrence where the save-time judge accepts it.
 */
export function templatePlacesSenderAvatar(template: NotificationTemplateRow | null | undefined): boolean {
    if (!template || !isHtmlFormat(template.format) || typeof template.body !== 'string') return false;
    if (!templateHoles(template.body).some((h) => h.path === SENDER_AVATAR_HOLE)) return false;
    const holes = judgeTemplateHtmlHoles(template.body).filter((h) => h.path === SENDER_AVATAR_HOLE);
    return holes.length > 0 && holes.every((h) => h.supported);
}

/** The markup the hole renders for an attached avatar. */
export function senderAvatarMarkup(): string {
    return (
        `<img src="cid:${SENDER_AVATAR_CID}" alt="" width="40" height="40" ` +
        'style="display:block;width:40px;height:40px;border:0;border-radius:20px;object-fit:cover">'
    );
}

/**
 * The `sys_file` id a stored avatar value names, when it is a path on this
 * platform's own storage resolver (`/…/storage/files/<id>`, optionally
 * `/url`-suffixed or query-decorated). A value with a scheme or a host — an
 * outside picture, a `data:` URI, a protocol-relative URL — names none.
 * Parsed by slicing, linear in the value's length.
 */
export function avatarFileIdOf(value: unknown): string | undefined {
    if (typeof value !== 'string') return undefined;
    let path = value.trim();
    if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\')) return undefined;
    for (const sep of ['?', '#']) {
        const at = path.indexOf(sep);
        if (at >= 0) path = path.slice(0, at);
    }
    if (path.endsWith('/url')) path = path.slice(0, -'/url'.length);
    const parts = path.split('/');
    if (parts.length < 4) return undefined;
    const [storage, files, id] = parts.slice(-3);
    if (storage !== 'storage' || files !== 'files') return undefined;
    return /^[A-Za-z0-9_-]{1,128}$/.test(id) ? id : undefined;
}

function startsWith(bytes: Buffer, magic: readonly number[]): boolean {
    if (bytes.length < magic.length) return false;
    return magic.every((b, i) => bytes[i] === b);
}

/**
 * The actor's avatar for this delivery, or `undefined` (the hole renders
 * empty). Never throws: a read that fails is logged at `warn` and attaches
 * nothing — a picture never costs the delivery.
 */
export async function resolveSenderAvatar(
    ctx: MessagingChannelContext,
    opts: SenderAvatarOptions,
    req: SenderAvatarRequest,
): Promise<SenderAvatar | undefined> {
    const { actorId } = req;
    if (typeof actorId !== 'string' || actorId === '') return undefined;
    const data = opts.getData();
    if (!data) return undefined;
    try {
        if (!(await recipientIsInside(data, opts, req))) {
            const on = await readOutsideSetting(ctx, opts);
            if (!on) return undefined;
        }

        const user = (await data.findOne(
            opts.userObject,
            { where: { id: actorId }, fields: ['image'] },
            { context: FAN_OUT_SYSTEM_CONTEXT },
        )) as { image?: unknown } | null;
        const fileId = avatarFileIdOf(user?.image);
        if (!fileId) return undefined;

        const file = (await data.findOne(
            'sys_file',
            { where: { id: fileId }, fields: ['key', 'mime_type', 'size', 'owner_id', 'status'] },
            { context: FAN_OUT_SYSTEM_CONTEXT },
        )) as { key?: unknown; mime_type?: unknown; size?: unknown; owner_id?: unknown; status?: unknown } | null;
        if (!file || file.owner_id !== actorId || file.status !== 'committed') return undefined;
        const mime = typeof file.mime_type === 'string' ? file.mime_type.toLowerCase().split(';')[0].trim() : '';
        const signature = IMAGE_SIGNATURES[mime];
        if (!signature) return undefined;
        const size = Number(file.size);
        if (!Number.isFinite(size) || size <= 0 || size > SENDER_AVATAR_MAX_BYTES) return undefined;
        if (typeof file.key !== 'string' || file.key === '') return undefined;

        const storage = opts.getStorage?.();
        if (!storage) return undefined;
        const content = await storage.download(file.key);
        if (!Buffer.isBuffer(content) || content.length === 0 || content.length > SENDER_AVATAR_MAX_BYTES) return undefined;
        if (!signature.magic.some((m) => startsWith(content, m))) return undefined;

        return {
            markup: senderAvatarMarkup(),
            attachment: { filename: `avatar.${signature.ext}`, content, contentType: mime, cid: SENDER_AVATAR_CID },
        };
    } catch (err) {
        ctx.logger.warn(
            `[email] the sender's picture was left out of the mail to '${req.recipient}' (${(err as Error)?.message ?? String(err)})`,
        );
        return undefined;
    }
}

/** A member of the notification's organization; a literal address, or no organization, is outside. */
async function recipientIsInside(data: IDataEngine, opts: SenderAvatarOptions, req: SenderAvatarRequest): Promise<boolean> {
    if (req.recipientIsAddress || !req.organizationId) return false;
    const member = await data.findOne(
        opts.memberObject ?? 'sys_member',
        { where: { organization_id: req.organizationId, user_id: req.recipient }, fields: ['user_id'] },
        { context: FAN_OUT_SYSTEM_CONTEXT },
    );
    return !!member;
}

async function readOutsideSetting(ctx: MessagingChannelContext, opts: SenderAvatarOptions): Promise<boolean> {
    if (typeof opts.showToOutsideRecipients !== 'function') return false;
    try {
        return (await opts.showToOutsideRecipients()) === true;
    } catch (err) {
        ctx.logger.warn(
            `[email] the '${SENDER_AVATAR_OUTSIDE_SETTING}' mail setting could not be read (${(err as Error)?.message ?? String(err)}); ` +
                'outside recipients get no sender picture',
        );
        return false;
    }
}

/** The settings read {@link senderAvatarServices} needs: `ISettingsService.getNamespace`. */
interface MailSettingsSurface {
    getNamespace(namespace: string): Promise<{ values: Record<string, { value?: unknown } | undefined> }>;
}

/**
 * The email channel's two avatar members, composed over the kernel's service
 * registry: the `storage` service, and the `mail` setting
 * {@link SENDER_AVATAR_OUTSIDE_SETTING} read at each use (so a save takes
 * effect on the next mail, and a missing settings service reads as off).
 */
export function senderAvatarServices(getService: <T>(name: string) => T): {
    getStorage(): AvatarStorageSurface | undefined;
    showSenderAvatarToOutsideRecipients(): Promise<boolean>;
} {
    const optional = <T>(name: string): T | undefined => {
        try {
            return getService<T>(name) ?? undefined;
        } catch {
            return undefined;
        }
    };
    return {
        getStorage: () => {
            const storage = optional<AvatarStorageSurface>('storage');
            return storage && typeof storage.download === 'function' ? storage : undefined;
        },
        async showSenderAvatarToOutsideRecipients() {
            const settings = optional<MailSettingsSurface>('settings');
            if (!settings || typeof settings.getNamespace !== 'function') return false;
            const payload = await settings.getNamespace('mail');
            return payload?.values?.[SENDER_AVATAR_OUTSIDE_SETTING]?.value === true;
        },
    };
}
