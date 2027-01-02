import type {
  AdminDashboardData,
  AvatarItem,
  DirectMessageItem,
  FileAccessMode,
  FriendSearchResult,
  FriendSummary,
  GroupMessageItem,
  GroupSummary,
  NotificationItem,
  PublicVaultConfig,
  SessionInfo,
  TmdbDetails,
  TmdbSearchResult,
  UserMetricsResponse,
  UserRequestCategory,
  UserRequestItem,
  VaultFile,
  VaultSettings,
} from '../types';

import { getDeviceModelHints } from './telemetry';

const CSRF_HEADER = { 'X-Requested-With': 'KeystoneVault' };

async function getLoginDeviceHints() {
  try {
    return await getDeviceModelHints();
  } catch {
    return { model: '', platform: '' };
  }
}

async function requestJson<T>(url: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers || {});
  headers.set('X-Requested-With', 'KeystoneVault');
  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(url, {
    ...options,
    headers,
    credentials: 'include',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(typeof data?.error === 'string' ? data.error : `Request failed (${res.status})`);
  }
  return data as T;
}

export const api = {
  getPublicConfig(): Promise<PublicVaultConfig> {
    return requestJson('/api/public/config');
  },

  getMe(): Promise<{ authenticated: boolean; session: SessionInfo | null }> {
    return requestJson('/api/auth/me');
  },

  adminGoogleLogin(idToken: string): Promise<{
    ok: boolean;
    admin: { uid: string; email: string; name: string; picture: string; lockedAt: string };
  }> {
    return requestJson('/api/auth/admin-login', {
      method: 'POST',
      headers: { Authorization: `Bearer ${idToken}`, ...CSRF_HEADER },
    });
  },

  async passcodeLogin(passcode: string): Promise<{ ok: boolean; role: 'admin' | 'user'; name?: string }> {
    const hints = await getLoginDeviceHints();
    return requestJson('/api/auth/passcode-login', {
      method: 'POST',
      body: JSON.stringify({
        passcode,
        deviceModel: hints.model,
        devicePlatform: hints.platform,
      }),
    });
  },

  logout(): Promise<{ ok: boolean }> {
    return requestJson('/api/auth/logout', { method: 'POST' });
  },

  submitSignupRequest(payload: {
    realName: string;
    contact: string;
    note: string;
  }): Promise<{ ok: boolean; id: string }> {
    return requestJson('/api/signup-requests', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getVaultFiles(): Promise<{ files: VaultFile[] }> {
    return requestJson('/api/vault/files');
  },

  getAvatars(): Promise<{ avatars: AvatarItem[] }> {
    return requestJson('/api/avatars');
  },

  trackExternalDownload(fileId: string): Promise<{ ok: boolean; downloadCount: number }> {
    return requestJson(`/api/files/${encodeURIComponent(fileId)}/track-external`, {
      method: 'POST',
    });
  },

  trackFileView(fileId: string): Promise<{ ok: boolean; viewCount: number }> {
    return requestJson(`/api/files/${encodeURIComponent(fileId)}/view`, {
      method: 'POST',
    });
  },

  updateProfile(payload: {
    name: string;
    greetingNote?: string;
    avatarColor?: string;
    avatarUrl?: string;
    avatarHtml?: string;
    avatarFrameHtml?: string;
    savedAvatars?: string[];
    descriptionPublic?: boolean;
  }): Promise<{ ok: boolean }> {
    return requestJson('/api/profile', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  changePassword(payload: {
    currentPassword: string;
    newPassword: string;
  }): Promise<{ ok: boolean }> {
    return requestJson('/api/profile/password', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  submitCheckIn(payload: {
    mode: 'confirm' | 'verify' | 'snooze';
    currentPassword?: string;
  }): Promise<{ ok: boolean; verified: boolean; reminderDue: boolean }> {
    return requestJson('/api/profile/checkin', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // Admin endpoints
  getAdminDashboard(): Promise<AdminDashboardData> {
    return requestJson('/api/admin/dashboard');
  },

  getUserMetrics(userId: string): Promise<UserMetricsResponse> {
    return requestJson(`/api/admin/users/${encodeURIComponent(userId)}/metrics`);
  },

  clearUserMetrics(userId: string): Promise<{ ok: boolean }> {
    return requestJson(`/api/admin/users/${encodeURIComponent(userId)}/metrics`, {
      method: 'DELETE',
    });
  },

  deleteActivityLog(id: string): Promise<{ ok: boolean }> {
    return requestJson(`/api/admin/activity/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  clearActivityLogs(): Promise<{ ok: boolean }> {
    return requestJson('/api/admin/activity', {
      method: 'DELETE',
    });
  },

  updateSettings(
    settings: VaultSettings & { tmdbApiKey?: string; clearTmdbKey?: boolean }
  ): Promise<{ ok: boolean; settings: VaultSettings }> {
    return requestJson('/api/admin/settings', {
      method: 'PUT',
      body: JSON.stringify(settings),
    });
  },

  searchTmdb(query: string): Promise<{ results: TmdbSearchResult[] }> {
    return requestJson(`/api/admin/tmdb/search?q=${encodeURIComponent(query)}`);
  },

  getTmdbDetails(mediaType: 'movie' | 'tv', tmdbId: number): Promise<{ details: TmdbDetails }> {
    return requestJson(
      `/api/admin/tmdb/details?type=${encodeURIComponent(mediaType)}&id=${encodeURIComponent(String(tmdbId))}`
    );
  },

  createUser(payload: {
    name: string;
    username?: string;
    realIdentity?: string;
    note?: string;
    greetingNote?: string;
    passcode: string;
    avatarColor?: string;
    avatarUrl?: string;
    avatarHtml?: string;
    avatarFrameHtml?: string;
  }): Promise<{ ok: boolean }> {
    return requestJson('/api/admin/users', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateUser(
    id: string,
    payload: Partial<{
      name: string;
      username: string;
      realIdentity: string;
      note: string;
      greetingNote: string;
      passcode: string;
      avatarColor: string;
      avatarUrl: string;
      avatarHtml: string;
      avatarFrameHtml: string;
      status: 'active' | 'suspended';
    }>
  ): Promise<{ ok: boolean }> {
    return requestJson(`/api/admin/users/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  deleteUser(id: string): Promise<{ ok: boolean }> {
    return requestJson(`/api/admin/users/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  triggerReminder(userId?: string): Promise<{ ok: boolean }> {
    return requestJson('/api/admin/reminders/trigger', {
      method: 'POST',
      body: JSON.stringify(userId ? { userId } : {}),
    });
  },

  revokeSession(id: string): Promise<{ ok: boolean }> {
    return requestJson(`/api/admin/sessions/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  reviewSignupRequest(
    id: string,
    payload: { action: 'approve' | 'reject'; passcode?: string; name?: string; adminNote?: string }
  ): Promise<{ ok: boolean }> {
    return requestJson(`/api/admin/signup-requests/${encodeURIComponent(id)}/review`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  publishFile(formData: FormData): Promise<{ ok: boolean; file: VaultFile }> {
    return requestJson('/api/admin/files', {
      method: 'POST',
      body: formData,
    });
  },

  updateFile(id: string, formData: FormData): Promise<{ ok: boolean; file: VaultFile }> {
    return requestJson(`/api/admin/files/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: formData,
    });
  },

  updateFileAccess(
    id: string,
    payload: {
      accessMode?: FileAccessMode;
      userId?: string;
      visible?: boolean;
      hiddenFromUserIds?: string[];
      allowedUserIds?: string[];
    }
  ): Promise<{ ok: boolean; file: VaultFile }> {
    return requestJson(`/api/admin/files/${encodeURIComponent(id)}/access`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  deleteFile(id: string): Promise<{ ok: boolean }> {
    return requestJson(`/api/admin/files/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  // Profile picture / avatar library endpoints
  createAvatar(payload: {
    label: string;
    imageUrl: string;
    customHtml?: string;
    kind?: 'pic' | 'frame';
  }): Promise<{ ok: boolean; avatar: AvatarItem }> {
    return requestJson('/api/admin/avatars', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateAvatarAccess(
    id: string,
    payload: {
      accessMode?: FileAccessMode;
      userId?: string;
      visible?: boolean;
      hiddenFromUserIds?: string[];
      allowedUserIds?: string[];
    }
  ): Promise<{ ok: boolean; avatar: AvatarItem }> {
    return requestJson(`/api/admin/avatars/${encodeURIComponent(id)}/access`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  assignAvatarToUser(avatarId: string, userId: string): Promise<{ ok: boolean }> {
    return requestJson(`/api/admin/avatars/${encodeURIComponent(avatarId)}/assign`, {
      method: 'POST',
      body: JSON.stringify({ userId }),
    });
  },

  deleteAvatar(id: string): Promise<{ ok: boolean }> {
    return requestJson(`/api/admin/avatars/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  // User member requests (APK, Movie, Series, Download Link, Update, Complaint, Suggestion)
  submitUserRequest(payload: {
    category: UserRequestCategory;
    title: string;
    description: string;
  }): Promise<{ ok: boolean; request: UserRequestItem }> {
    return requestJson('/api/user-requests', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getMyUserRequests(): Promise<{ requests: UserRequestItem[] }> {
    return requestJson('/api/user-requests/mine');
  },

  replyUserRequest(
    id: string,
    payload: { reply: string; replyHtml?: string; sendNotification?: boolean }
  ): Promise<{ ok: boolean; request: UserRequestItem }> {
    return requestJson(`/api/admin/user-requests/${encodeURIComponent(id)}/reply`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  deleteUserRequest(id: string): Promise<{ ok: boolean }> {
    return requestJson(`/api/admin/user-requests/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  // Notifications
  getNotifications(): Promise<{ notifications: NotificationItem[]; unreadCount: number }> {
    return requestJson('/api/notifications');
  },

  markNotificationsRead(notificationId?: string): Promise<{ ok: boolean; unreadCount: number }> {
    return requestJson('/api/notifications/mark-read', {
      method: 'POST',
      body: JSON.stringify(notificationId ? { notificationId } : {}),
    });
  },

  createNotification(payload: {
    title: string;
    message?: string;
    html?: string;
    targetMode: 'all' | 'only_selected';
    targetUserIds?: string[];
  }): Promise<{ ok: boolean; notification: NotificationItem }> {
    return requestJson('/api/admin/notifications', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateNotification(
    id: string,
    payload: {
      title: string;
      message?: string;
      html?: string;
      targetMode: 'all' | 'only_selected';
      targetUserIds?: string[];
    }
  ): Promise<{ ok: boolean; notification: NotificationItem }> {
    return requestJson(`/api/admin/notifications/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  deleteNotification(id: string): Promise<{ ok: boolean }> {
    return requestJson(`/api/admin/notifications/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  // Friends & Direct Messaging
  getFriends(): Promise<{ friends: FriendSummary[] }> {
    return requestJson('/api/friends');
  },

  searchUsersForFriend(query: string): Promise<{ results: FriendSearchResult[] }> {
    return requestJson(`/api/friends/search?q=${encodeURIComponent(query)}`);
  },

  sendFriendRequest(targetUserId: string): Promise<{ ok: boolean; status: string; friendshipId: string }> {
    return requestJson('/api/friends/request', {
      method: 'POST',
      body: JSON.stringify({ targetUserId }),
    });
  },

  respondFriendRequest(
    friendshipId: string,
    action: 'accept' | 'decline'
  ): Promise<{ ok: boolean; status: string }> {
    return requestJson('/api/friends/respond', {
      method: 'POST',
      body: JSON.stringify({ friendshipId, action }),
    });
  },

  getDirectMessages(friendId: string): Promise<{ messages: DirectMessageItem[] }> {
    return requestJson(`/api/dm/${encodeURIComponent(friendId)}`);
  },

  sendDirectMessage(
    friendId: string,
    payload: { text?: string; imageUrl?: string; replyToId?: string }
  ): Promise<{ ok: boolean; message: DirectMessageItem }> {
    return requestJson(`/api/dm/${encodeURIComponent(friendId)}`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  reactDirectMessage(
    friendId: string,
    messageId: string,
    emoji: string
  ): Promise<{ ok: boolean; message: DirectMessageItem }> {
    return requestJson(
      `/api/dm/${encodeURIComponent(friendId)}/${encodeURIComponent(messageId)}/react`,
      {
        method: 'POST',
        body: JSON.stringify({ emoji }),
      }
    );
  },

  setFriendBlock(
    friendId: string,
    blocked: boolean
  ): Promise<{ ok: boolean; blockedByMe: boolean }> {
    return requestJson(`/api/friends/${encodeURIComponent(friendId)}/block`, {
      method: 'POST',
      body: JSON.stringify({ blocked }),
    });
  },

  deleteDirectMessages(
    friendId: string,
    payload: { mode: 'all' | 'selected'; messageIds?: string[] }
  ): Promise<{ ok: boolean; deletedCount: number }> {
    return requestJson(`/api/dm/${encodeURIComponent(friendId)}/delete`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // Groups & Group Chat
  getGroups(): Promise<{ groups: GroupSummary[] }> {
    return requestJson('/api/groups');
  },

  createGroup(payload: {
    name: string;
    description?: string;
    avatarUrl?: string;
    inviteUserIds: string[];
  }): Promise<{ ok: boolean; group: GroupSummary }> {
    return requestJson('/api/groups', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  respondGroupInvite(
    groupId: string,
    action: 'accept' | 'decline'
  ): Promise<{ ok: boolean; status: string }> {
    return requestJson(`/api/groups/${encodeURIComponent(groupId)}/respond`, {
      method: 'POST',
      body: JSON.stringify({ action }),
    });
  },

  leaveGroup(groupId: string): Promise<{ ok: boolean }> {
    return requestJson(`/api/groups/${encodeURIComponent(groupId)}/leave`, {
      method: 'POST',
    });
  },

  inviteGroupMember(
    groupId: string,
    targetUserId: string
  ): Promise<{ ok: boolean; status: string }> {
    return requestJson(`/api/groups/${encodeURIComponent(groupId)}/invite`, {
      method: 'POST',
      body: JSON.stringify({ targetUserId }),
    });
  },

  getGroupMessages(groupId: string): Promise<{ messages: GroupMessageItem[] }> {
    return requestJson(`/api/groups/${encodeURIComponent(groupId)}/messages`);
  },

  sendGroupMessage(
    groupId: string,
    payload: { text?: string; imageUrl?: string; replyToId?: string }
  ): Promise<{ ok: boolean; message: GroupMessageItem }> {
    return requestJson(`/api/groups/${encodeURIComponent(groupId)}/messages`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  reactGroupMessage(
    groupId: string,
    messageId: string,
    emoji: string
  ): Promise<{ ok: boolean; message: GroupMessageItem }> {
    return requestJson(
      `/api/groups/${encodeURIComponent(groupId)}/messages/${encodeURIComponent(messageId)}/react`,
      {
        method: 'POST',
        body: JSON.stringify({ emoji }),
      }
    );
  },

  deleteGroupMessages(
    groupId: string,
    payload: { mode: 'all' | 'selected'; messageIds?: string[] }
  ): Promise<{ ok: boolean; deletedCount: number }> {
    return requestJson(`/api/groups/${encodeURIComponent(groupId)}/messages/delete`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
};

export function formatFileSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatRemainingTime(isoDate: string): string {
  const diff = new Date(isoDate).getTime() - Date.now();
  if (diff <= 0) return 'Expired';
  const days = Math.floor(diff / (24 * 60 * 60 * 1000));
  const hours = Math.floor((diff % (24 * 60 * 60 * 1000)) / (60 * 60 * 1000));
  if (days > 0) return `${days}d ${hours}h left`;
  const mins = Math.max(1, Math.floor((diff % (60 * 60 * 1000)) / (60 * 1000)));
  return hours > 0 ? `${hours}h ${mins}m left` : `${mins}m left`;
}

export function formatRelativeDate(isoDate: string | null): string {
  if (!isoDate) return 'Never';
  const date = new Date(isoDate);
  const diff = Date.now() - date.getTime();
  if (diff < 60_000) return 'Just now';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export function generatePasscode(): string {
  const words = ['VIP', 'KEY', 'APEX', 'GOLD', 'VAULT', 'NOVA', 'CORE', 'PRIME'];
  const word = words[Math.floor(Math.random() * words.length)];
  const array = new Uint32Array(1);
  crypto.getRandomValues(array);
  const num = (array[0] % 9000) + 1000;
  return `${word}-${num}`;
}

export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'V';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}
