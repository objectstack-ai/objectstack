// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#40303 item 1 — the profile page says a save worked where every
 * settings form does: a success toast. Saving the name, applying a cropped
 * photo and removing the photo each raise one; a failed save raises none.
 */

import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const { upload, updateUser, cropperProps, toastSuccess } = vi.hoisted(() => ({
  toastSuccess: vi.fn(),
  upload: vi.fn(async (_file: File) => ({ url: '/api/v1/storage/files/f_avatar' })),
  updateUser: vi.fn(async (_patch: Record<string, unknown>) => {}),
  cropperProps: [] as Array<Record<string, unknown>>,
}));

vi.mock('sonner', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  toast: Object.assign(vi.fn(), { success: toastSuccess, error: vi.fn() }),
}));

vi.mock('@object-ui/fields', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useUpload: () => ({ upload }),
  ImageCropperDialog: (props: Record<string, unknown>) => {
    cropperProps.push(props);
    return (
      <div data-testid="cropper-double">
        <button
          type="button"
          onClick={() =>
            (props.onConfirm as (b: Blob, n: string) => void)(new Blob(['jpeg'], { type: 'image/jpeg' }), 'avatar.jpg')
          }
        >
          confirm-crop
        </button>
        <button type="button" onClick={() => (props.onOpenChange as (o: boolean) => void)(false)}>
          cancel-crop
        </button>
      </div>
    );
  },
}));

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({
    user: { id: 'usr_1', name: 'Ada', email: 'ada@example.com', image: '/api/v1/storage/files/f_old' },
    updateUser,
    isLoading: false,
    changePassword: vi.fn(),
    setInitialPassword: vi.fn(),
    hasLocalPassword: vi.fn(async () => true),
  }),
  useWorkspaceAdminStatus: () => ({ isAdmin: false, isResolved: true }),
}));

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => String(options?.defaultValue ?? key),
    offerableLanguages: ['en'],
  }),
}));

vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => ({ findOne: async () => ({ id: 'usr_1' }), update: async () => ({}) }),
}));

vi.mock('@object-ui/permissions', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  usePermissions: () => ({ isLoaded: true, checkField: () => true }),
}));

const { ProfilePage } = await import('../ProfilePage');

describe('ProfilePage — a save raises a success toast (objectstack#40303 item 1)', () => {
  beforeEach(() => {
    upload.mockClear();
    updateUser.mockReset();
    updateUser.mockImplementation(async () => {});
    toastSuccess.mockClear();
    cropperProps.length = 0;
    URL.createObjectURL = vi.fn(() => 'blob:picked-photo');
    URL.revokeObjectURL = vi.fn();
  });

  it('saving the name toasts "Profile updated successfully."', async () => {
    render(<ProfilePage />);
    fireEvent.click(screen.getByText('Save Changes'));
    await waitFor(() => expect(updateUser).toHaveBeenCalledWith({ name: 'Ada' }));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('Profile updated successfully.'));
  });

  it('applying a cropped photo toasts "Photo updated."', async () => {
    render(<ProfilePage />);
    fireEvent.change(screen.getByTestId('profile-avatar-file'), {
      target: { files: [new File(['x'], 'a.jpg', { type: 'image/jpeg' })] },
    });
    fireEvent.click(screen.getByText('confirm-crop'));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('Photo updated.'));
  });

  it('removing the photo toasts "Photo removed."', async () => {
    render(<ProfilePage />);
    fireEvent.click(screen.getByTestId('profile-avatar-remove-btn'));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('Photo removed.'));
  });

  it('CONTROL: a failed save raises no success toast', async () => {
    updateUser.mockImplementation(async () => {
      throw new Error('nope');
    });
    render(<ProfilePage />);
    fireEvent.click(screen.getByText('Save Changes'));
    expect(await screen.findByText('nope')).toBeTruthy();
    expect(toastSuccess).not.toHaveBeenCalled();
  });
});
