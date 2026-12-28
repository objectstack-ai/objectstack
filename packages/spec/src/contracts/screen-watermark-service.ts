// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * @objectstack/spec/contracts/screen-watermark-service
 *
 * The screen watermark's switch: whether the console draws the signed-in
 * person's name, account and the time over every page, for one organization.
 *
 * The open edition registers no such service, so it has neither the switch nor
 * the mark. A distribution that offers the feature registers one under
 * {@link SCREEN_WATERMARK_SERVICE}, on the kernel that serves the session.
 * `@objectstack/plugin-auth` asks it when it answers `GET /auth/get-session`,
 * and puts the text on the session ({@link ScreenWatermarkIdentity}).
 *
 * The mark deters and helps trace a picture of the screen. It is drawn by the
 * browser, so it is no access control and nothing may rely on it as one.
 */

/** Kernel service name the screen-watermark service registers under. */
export const SCREEN_WATERMARK_SERVICE = 'screen-watermark';

/** The organization one question is about. */
export interface ScreenWatermarkQuery {
  /** The organization the session is scoped to; absent when it has none. */
  organizationId?: string;
}

export interface IScreenWatermarkService {
  /** Whether sessions of this organization show the mark. */
  isShown(query: ScreenWatermarkQuery): Promise<boolean>;
}

/**
 * Whom the mark names: the person at the keyboard, which in an impersonation
 * session is the administrator who started it.
 */
export interface ScreenWatermarkIdentity {
  /** The person's name; absent when they have none beside the account. */
  name?: string;
  /** Their email; else their phone number, its middle digits starred; else the end of their user id. */
  account: string;
}
