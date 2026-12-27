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
}
