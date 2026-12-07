// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The platform-built inline-image holes of a notification template's html
 * face: a CLOSED, code-side list (maintainer ruling 7473784420 on the
 * analysis's Q2 = A, tightened). One member today.
 *
 * A hole on this list is the one named exception to two recorded texts:
 *
 *  - the renderer's "no unescaped hole form" (ruling 3C, `6308462370` on
 *    #25040; `template-renderer.ts`): its value is markup the PLATFORM builds
 *    — an `img` element whose source is a `cid:` reference to an inline part
 *    the channel attaches — and never a payload value, so there is no text
 *    field to escape. A payload member of the same name is never read;
 *  - the save-time placement judge (ruling `6335348115` on #25082;
 *    `template-hole-placement.ts`): such a hole is accepted in element text
 *    only, and refused anywhere else, an attribute value included — its
 *    value is a tag with quotes, which inside an attribute would break the
 *    markup silently.
 *
 * Where a renderer has no platform image for it (no actor, no picture that
 * qualifies, an outside recipient, the template preview, a plain-text face),
 * the hole renders empty: never a broken image.
 *
 * ⛔ Adding a member is a ruling's decision, not an edit: each one is a new
 * unescaped value on an html face. `@objectstack/lint`'s email-template
 * placement rule mirrors this list (`validate-email-template-hole-placements.ts`).
 */
export const PLATFORM_INLINE_IMAGE_HOLES = ['sender_avatar'] as const;

/** A member of {@link PLATFORM_INLINE_IMAGE_HOLES}. */
export type PlatformInlineImageHole = (typeof PLATFORM_INLINE_IMAGE_HOLES)[number];

/** The picture of the person who acted (`Notification.actorId`), attached inline by the email channel. */
export const SENDER_AVATAR_HOLE: PlatformInlineImageHole = 'sender_avatar';

/** Whether a hole's path names a platform-built inline image. */
export function isPlatformInlineImageHole(path: string): path is PlatformInlineImageHole {
    return (PLATFORM_INLINE_IMAGE_HOLES as readonly string[]).includes(path);
}

/** The platform-built markup for each platform hole a render fills; a hole with no entry renders empty. */
export type PlatformInlineImages = Partial<Record<PlatformInlineImageHole, string>>;
