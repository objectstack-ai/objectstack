// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * @objectstack/spec/contracts/file-download-control-service
 *
 * Whether an organization keeps people who only view a record from taking a
 * copy of its files (objectstack#46121). Where it does, such a person sees the
 * files on screen, and neither downloads nor prints them. Whoever may edit the
 * record downloads its files as before, and so do the uploader of a file and
 * the platform administrator.
 *
 * The open edition registers no such service: whoever may read a file may
 * download it, and no door asks anything more. A distribution that offers the
 * restriction registers one under {@link FILE_DOWNLOAD_CONTROL_SERVICE}, off
 * until an administrator turns it on.
 *
 * It keeps a copy off the usual paths. The person's browser still receives
 * what it shows, so it is no protection against a screenshot or against
 * someone who reads the browser's own traffic.
 *
 * The same service may offer a **watermarked copy** (objectstack#46319): a copy
 * that names the person who downloaded it and the time, which whoever may read
 * the file may download ({@link IWatermarkedCopyProvider}). It deters passing a
 * file on and helps trace one that was; a special tool can take the mark off.
 */

/** Kernel service name the file-download-control service registers under. */
export const FILE_DOWNLOAD_CONTROL_SERVICE = 'file-download-control';

/** The organization one question is about. */
export interface FileDownloadControlQuery {
  /** The organization the file belongs to; absent when it has none. */
  organizationId?: string;
}

export interface IFileDownloadControlService {
  /**
   * Whether this organization restricts downloads now. Read on every download,
   * so a change is in force on the next one.
   *
   * A read that fails THROWS. A door treats that as a refusal to hand out the
   * file, never as "not restricted".
   */
  isRestricted(query: FileDownloadControlQuery): Promise<boolean>;

  /** Makes watermarked copies (objectstack#46319). Absent: this distribution offers none. */
  watermarkedCopy?: IWatermarkedCopyProvider;
}

/** The types a watermarked copy is served as; a PDF is made from a PDF, a picture keeps its format. */
export type WatermarkedCopyContentType = 'application/pdf' | 'image/jpeg' | 'image/png' | 'image/webp';

/** One download of a watermarked copy. The storage door builds it after it has admitted the caller. */
export interface WatermarkedCopyRequest {
  /** The organization the file belongs to, else the caller's active one; absent when neither names one. */
  organizationId?: string;
  /** The signed-in user the copy is made for. */
  userId: string;
  /** In an impersonation session, the administrator who started it: the person the mark names. */
  impersonatedBy?: string;
  /** The `sys_file` id, for the provider's own log. */
  fileId: string;
  /** The size of the bytes {@link read} answers, when it is known before reading them. */
  sizeBytes?: number;
  /**
   * The bytes to mark: the file itself for a PDF or a picture, the PDF copy the
   * online preview shows for an Office file. Called at most once, and only when
   * the provider is ready to mark, so a waiting request holds no file.
   */
  read(): Promise<Uint8Array>;
}

/**
 * Why no copy was made. The caller is told, and is never handed the original.
 *
 *  - `type_unsupported`: the bytes are not a PDF, JPEG, PNG or WebP;
 *  - `too_large`: over the provider's size limit, `limitBytes`;
 *  - `password_protected`: a password is needed to open it;
 *  - `failed`: damaged, or it could not be marked within the provider's bounds;
 *  - `busy`: the provider cannot take it now, `retryAfterSeconds` says when to ask again;
 *  - `too_many_requests`: this person asked too often, `retryAfterSeconds` likewise;
 *  - `limit_reached`: the environment's watermarked copies for the month are used up.
 */
export type WatermarkedCopyRefusalReason =
  | 'type_unsupported'
  | 'too_large'
  | 'password_protected'
  | 'failed'
  | 'busy'
  | 'too_many_requests'
  | 'limit_reached';

/** The marked copy, or why there is none. */
export type WatermarkedCopyAnswer =
  | {
      ok: true;
      bytes: Uint8Array;
      contentType: WatermarkedCopyContentType;
      /** The pages of a PDF copy. */
      pageCount?: number;
    }
  | {
      ok: false;
      reason: WatermarkedCopyRefusalReason;
      /** On `too_large`. */
      limitBytes?: number;
      /** On `busy` and `too_many_requests`. */
      retryAfterSeconds?: number;
    };

export interface IWatermarkedCopyProvider {
  /**
   * Whether this organization offers the watermarked copy now. Read on every
   * download. A read that fails THROWS, and a door then offers none.
   */
  isOffered(query: FileDownloadControlQuery): Promise<boolean>;

  /**
   * Mark a copy, at this moment, for this person. The provider keeps neither
   * the original nor the copy.
   */
  make(request: WatermarkedCopyRequest): Promise<WatermarkedCopyAnswer>;
}
