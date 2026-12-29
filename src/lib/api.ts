import type {
  AlbumItem,
  AuthStatus,
  FileFolder,
  CreateInviteResult,
  InvitePreview,
  LocationItem,
  NoteItem,
  PhotoItem,
  ProjectFile,
  ProjectSettings,
  PublicUser,
  ShootPlan,
  ShotItem,
  StorageStatus,
  TaskItem,
  UserRole,
  WorkspaceSnapshot,
  ZipApplyResult,
  ZipPreviewResult,
} from '../types';

export interface BackupImportResult {
  ok: boolean;
  added: Record<string, number>;
  skippedDuplicates: number;
  mediaRestored: number;
  mediaSkipped: number;
  warnings: string[];
}

export class ApiError extends Error {
  status: number;
  code?: string;
  latest?: unknown;

  constructor(message: string, status: number, code?: string, latest?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.latest = latest;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('X-Requested-With', 'JAMAATNA');
  if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(path, {
    ...init,
    headers,
    credentials: 'same-origin',
  });

  if (!res.ok) {
    let payload: { error?: string; code?: string; latest?: unknown } = {};
    try {
      payload = await res.json();
    } catch {
      // ignore non-json error
    }
    throw new ApiError(
      payload.error || `Request failed (${res.status})`,
      res.status,
      payload.code,
      payload.latest
    );
  }

  return res.json() as Promise<T>;
}

export const api = {
  // Auth
  authStatus: () => request<AuthStatus>('/api/auth/status'),
  setupOwner: (body: { name: string; email: string; password: string }) =>
    request<{ user: PublicUser }>('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  login: (body: { email: string; password: string }) =>
    request<{ user: PublicUser }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  registerInvite: (body: { inviteToken: string; name: string; email: string; password: string }) =>
    request<{ user: PublicUser }>('/api/auth/register-invite', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  previewInvite: (token: string) =>
    request<InvitePreview>(`/api/invites/preview/${encodeURIComponent(token.trim())}`),
  declineInvite: (token: string) =>
    request<{ ok: boolean; status: string }>('/api/invites/decline', {
      method: 'POST',
      body: JSON.stringify({ token: token.trim() }),
    }),
  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  // Snapshot
  getWorkspace: () => request<WorkspaceSnapshot>('/api/workspace'),

  // Settings, Storage & Backup
  getStorageStatus: () => request<StorageStatus>('/api/storage/status'),
  updateSettings: (body: Partial<ProjectSettings> & { expectedVersion?: number }) =>
    request<ProjectSettings>('/api/settings', { method: 'PATCH', body: JSON.stringify(body) }),
  importBackup: (payload: unknown) =>
    request<BackupImportResult>('/api/backup/import', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  previewBackupZip: (file: File) => {
    const fd = new FormData();
    fd.append('backup', file);
    return request<ZipPreviewResult>('/api/backup/preview-zip', {
      method: 'POST',
      body: fd,
    });
  },
  applyBackupZip: (token: string, mode: 'merge' | 'update-newer') =>
    request<ZipApplyResult>('/api/backup/apply-zip', {
      method: 'POST',
      body: JSON.stringify({ token, mode }),
    }),
  cancelBackupZip: (token: string) =>
    request<{ ok: boolean }>(`/api/backup/preview-zip/${encodeURIComponent(token)}`, {
      method: 'DELETE',
    }),

  // Invites & Members
  createInvite: (body: {
    role: Exclude<UserRole, 'owner'>;
    recipientName?: string;
    targetEmail?: string;
    note?: string;
    expiresInDays?: number;
  }) => request<CreateInviteResult>('/api/invites', { method: 'POST', body: JSON.stringify(body) }),
  revokeInvite: (id: string) => request<{ ok: boolean }>(`/api/invites/${id}`, { method: 'DELETE' }),
  updateUserRole: (id: string, role: Exclude<UserRole, 'owner'>) =>
    request<PublicUser>(`/api/users/${id}/role`, { method: 'PATCH', body: JSON.stringify({ role }) }),
  removeUser: (id: string) => request<{ ok: boolean }>(`/api/users/${id}`, { method: 'DELETE' }),

  // Locations
  createLocation: (body: Partial<LocationItem>) =>
    request<LocationItem>('/api/locations', { method: 'POST', body: JSON.stringify(body) }),
  updateLocation: (id: string, body: Partial<LocationItem> & { expectedVersion?: number }) =>
    request<LocationItem>(`/api/locations/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  reorderLocations: (orderedIds: string[], expectedVersion: number) =>
    request<{ ok: boolean; version: number }>('/api/locations/reorder', {
      method: 'POST',
      body: JSON.stringify({ orderedIds, expectedVersion }),
    }),
  deleteLocation: (id: string) => request<{ ok: boolean }>(`/api/locations/${id}`, { method: 'DELETE' }),

  // Shoot Plans
  createPlan: (body: Partial<ShootPlan>) =>
    request<ShootPlan>('/api/plans', { method: 'POST', body: JSON.stringify(body) }),
  updatePlan: (id: string, body: Partial<ShootPlan> & { expectedVersion?: number }) =>
    request<ShootPlan>(`/api/plans/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deletePlan: (id: string) => request<{ ok: boolean }>(`/api/plans/${id}`, { method: 'DELETE' }),

  // Shots
  createShot: (body: Partial<ShotItem>) =>
    request<ShotItem>('/api/shots', { method: 'POST', body: JSON.stringify(body) }),
  updateShot: (id: string, body: Partial<ShotItem> & { expectedVersion?: number }) =>
    request<ShotItem>(`/api/shots/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  reorderShots: (orderedIds: string[], expectedVersion: number) =>
    request<{ ok: boolean; version: number }>('/api/shots/reorder', {
      method: 'POST',
      body: JSON.stringify({ orderedIds, expectedVersion }),
    }),
  deleteShot: (id: string) => request<{ ok: boolean }>(`/api/shots/${id}`, { method: 'DELETE' }),

  // Albums
  createAlbum: (body: Partial<AlbumItem>) =>
    request<AlbumItem>('/api/albums', { method: 'POST', body: JSON.stringify(body) }),
  updateAlbum: (id: string, body: Partial<AlbumItem> & { expectedVersion?: number }) =>
    request<AlbumItem>(`/api/albums/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  reorderAlbums: (orderedIds: string[], expectedVersion: number) =>
    request<{ ok: boolean; version: number }>('/api/albums/reorder', {
      method: 'POST',
      body: JSON.stringify({ orderedIds, expectedVersion }),
    }),
  deleteAlbum: (id: string) => request<{ ok: boolean }>(`/api/albums/${id}`, { method: 'DELETE' }),

  // Photos
  uploadPhotos: (formData: FormData) =>
    request<PhotoItem[]>('/api/photos/upload', { method: 'POST', body: formData }),
  updatePhoto: (id: string, body: Partial<PhotoItem> & { expectedVersion?: number }) =>
    request<PhotoItem>(`/api/photos/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  reorderPhotos: (orderedIds: string[], expectedVersion: number) =>
    request<{ ok: boolean; version: number }>('/api/photos/reorder', {
      method: 'POST',
      body: JSON.stringify({ orderedIds, expectedVersion }),
    }),
  deletePhoto: (id: string) => request<{ ok: boolean }>(`/api/photos/${id}`, { method: 'DELETE' }),

  // Tasks
  createTask: (body: Partial<TaskItem>) =>
    request<TaskItem>('/api/tasks', { method: 'POST', body: JSON.stringify(body) }),
  updateTask: (id: string, body: Partial<TaskItem> & { expectedVersion?: number }) =>
    request<TaskItem>(`/api/tasks/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteTask: (id: string) => request<{ ok: boolean }>(`/api/tasks/${id}`, { method: 'DELETE' }),

  // Notes
  createNote: (body: Partial<NoteItem>) =>
    request<NoteItem>('/api/notes', { method: 'POST', body: JSON.stringify(body) }),
  updateNote: (id: string, body: Partial<NoteItem> & { expectedVersion?: number }) =>
    request<NoteItem>(`/api/notes/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteNote: (id: string) => request<{ ok: boolean }>(`/api/notes/${id}`, { method: 'DELETE' }),

  // Folders & Files
  createFolder: (body: { name: string; parentId?: string | null }) =>
    request<FileFolder>('/api/folders', { method: 'POST', body: JSON.stringify(body) }),
  updateFolder: (id: string, body: { name?: string; parentId?: string | null; expectedVersion?: number }) =>
    request<FileFolder>(`/api/folders/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteFolder: (id: string) => request<{ ok: boolean }>(`/api/folders/${id}`, { method: 'DELETE' }),
  uploadFiles: (formData: FormData) =>
    request<ProjectFile[]>('/api/files/upload', { method: 'POST', body: formData }),
  updateFile: (id: string, body: Partial<ProjectFile> & { expectedVersion?: number }) =>
    request<ProjectFile>(`/api/files/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteFile: (id: string) => request<{ ok: boolean }>(`/api/files/${id}`, { method: 'DELETE' }),
};
