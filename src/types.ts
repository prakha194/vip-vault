export interface VaultSettings {
  vaultName: string;
  welcomeSubtitle: string;
  signupNotice: string;
  reminderIntervalDays: number;
  defaultSessionDays: number;
  allowSignups: boolean;
  tmdbConfigured?: boolean;
  tmdbKeyHint?: string;
}

export interface PublicVaultConfig {
  vaultName: string;
  welcomeSubtitle: string;
  signupNotice: string;
  allowSignups: boolean;
  adminLocked: boolean;
}

export interface DeviceSnapshot {
  batteryPercent: number | null;
  batteryCharging: boolean | null;
  networkType: string;
  effectiveType: string;
  downlinkMbps: number | null;
  rttMs: number | null;
  saveData: boolean | null;
  userAgentLabel: string;
  locationLabel?: string;
}

export interface SessionInfo {
  role: 'admin' | 'user';
  userId: string;
  name: string;
  username?: string;
  email?: string;
  picture?: string;
  avatarUrl?: string;
  avatarHtml?: string;
  avatarFrameHtml?: string;
  savedAvatars?: string[];
  avatarColor?: string;
  greetingNote?: string;
  descriptionPublic?: boolean;
  sessionExpiresAt: string;
  sessionStartedAt: string;
  reminderDue: boolean;
  reminderIntervalDays: number;
  lastReminderAt?: string | null;
  hasPassword: boolean;
  adminLockedAt?: string;
}

export interface VipUser {
  id: string;
  name: string;
  username: string;
  realIdentity: string;
  note: string;
  greetingNote: string;
  descriptionPublic?: boolean;
  avatarColor: string;
  avatarUrl: string;
  avatarHtml?: string;
  avatarFrameHtml?: string;
  status: 'active' | 'suspended';
  createdAt: string;
  passwordUpdatedAt: string;
  lastLoginAt: string | null;
  lastReminderAt: string | null;
  totalDownloads: number;
  activeSessionCount: number;
  // Lightweight metrics summary shown under each user row
  lastOnlineAt: string | null;
  lastClosedAt: string | null;
  isOnline: boolean;
  lastBatteryPercent: number | null;
  lastBatteryCharging: boolean | null;
  lastNetworkLabel: string;
  lastCarrierLabel: string;
  lastDeviceLabel?: string;
  lastDeviceModel?: string;
  lastLocationLabel: string;
  searchCount: number;
  clickCount: number;
  recentSearches: string[];
}

export type FileAccessMode = 'all_except' | 'only_selected';
export type VaultFileType = 'apk' | 'movie' | 'series';

export interface MediaDownloadLink {
  id: string;
  label: string;
  url: string;
  quality?: string;
  part?: string;
  season?: number;
  episode?: number;
}

export interface TmdbSearchResult {
  tmdbId: number;
  mediaType: 'movie' | 'tv';
  title: string;
  year: string;
  overview: string;
  posterUrl: string;
  rating: number;
}

export interface TmdbDetails {
  tmdbId: number;
  mediaType: 'movie' | 'tv';
  title: string;
  year: string;
  overview: string;
  posterUrl: string;
  rating: number;
  genres: string[];
  runtime?: string;
  language?: string;
  tagline?: string;
  status?: string;
  trailerUrl?: string;
  trailerKey?: string;
  cast?: string[];
  seasons?: { seasonNumber: number; name: string; episodeCount: number }[];
}

export interface VaultFile {
  id: string;
  fileType?: VaultFileType;
  name: string;
  version: string;
  category: string;
  description: string;
  iconUrl: string;
  externalUrl: string;
  mediaLinks?: MediaDownloadLink[];
  tmdbId?: number | null;
  releaseYear?: string;
  rating?: number | null;
  runtime?: string;
  language?: string;
  tagline?: string;
  mediaStatus?: string;
  trailerUrl?: string;
  trailerKey?: string;
  cast?: string[];
  directFileName: string;
  directFileSize: number;
  hasDirectFile: boolean;
  accessMode: FileAccessMode;
  hiddenFromUserIds: string[];
  allowedUserIds: string[];
  viewCount?: number;
  downloadCount: number;
  publishedAt: string;
  updatedAt: string;
}

export interface AvatarItem {
  id: string;
  label: string;
  imageUrl: string;
  customHtml?: string;
  kind?: 'pic' | 'frame';
  accessMode: FileAccessMode;
  hiddenFromUserIds: string[];
  allowedUserIds: string[];
  createdAt: string;
  updatedAt: string;
}

export type UserRequestCategory =
  | 'apk'
  | 'movie'
  | 'series'
  | 'download_link'
  | 'update'
  | 'complaint'
  | 'suggestion';

export interface UserRequestItem {
  id: string;
  userId: string;
  userName: string;
  username: string;
  category: UserRequestCategory;
  title: string;
  description: string;
  status: 'pending' | 'replied';
  adminReply: string;
  adminReplyHtml: string;
  repliedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface NotificationItem {
  id: string;
  title: string;
  message: string;
  html: string;
  targetMode: 'all' | 'only_selected';
  targetUserIds: string[];
  targetUsername?: string;
  linkedRequestId?: string;
  friendRequestId?: string;
  groupInviteId?: string;
  groupInfo?: {
    id: string;
    name: string;
    description?: string;
    avatarUrl?: string;
    memberCount: number;
  };
  fromUser?: {
    id: string;
    name: string;
    username: string;
    avatarUrl: string;
    avatarHtml?: string;
    avatarFrameHtml?: string;
    avatarColor: string;
  };
  readByUserIds?: string[];
  isRead?: boolean;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface FriendSummary {
  id: string;
  name: string;
  username: string;
  avatarUrl: string;
  avatarHtml?: string;
  avatarFrameHtml?: string;
  avatarColor: string;
  description?: string;
  isOnline: boolean;
  blockedByMe?: boolean;
  blockedMe?: boolean;
  unreadCount: number;
  lastMessageAt?: string | null;
}

export interface FriendSearchResult {
  id: string;
  name: string;
  username: string;
  avatarUrl: string;
  avatarHtml?: string;
  avatarFrameHtml?: string;
  avatarColor: string;
  description?: string;
  relation: 'none' | 'friends' | 'outgoing' | 'incoming';
  friendshipId?: string;
}

export interface DirectMessageItem {
  id: string;
  pairKey: string;
  senderId: string;
  recipientId: string;
  text: string;
  imageUrl: string;
  replyToId?: string;
  replyToText?: string;
  replyToSenderName?: string;
  replyToHasImage?: boolean;
  reactions: Record<string, string[]>;
  createdAt: string;
  readAt: string | null;
}

export interface GroupMemberSummary {
  userId: string;
  tempId: string;
  maskedName: string;
  maskedUsername: string;
  avatarUrl: string;
  avatarColor: string;
  isOnline: boolean;
  isCreator: boolean;
  isMe: boolean;
  relation: 'self' | 'none' | 'friends' | 'outgoing' | 'incoming';
  friendshipId?: string;
}

export interface GroupSummary {
  id: string;
  name: string;
  description: string;
  avatarUrl: string;
  creatorId: string;
  memberCount: number;
  collageAvatars: { url: string; color: string; name: string }[];
  members: GroupMemberSummary[];
  unreadCount: number;
  lastMessageAt?: string | null;
  createdAt: string;
}

export interface GroupMessageItem {
  id: string;
  groupId: string;
  senderId: string;
  senderTempId: string;
  senderMaskedName: string;
  senderAvatarColor: string;
  text: string;
  imageUrl: string;
  replyToId?: string;
  replyToText?: string;
  replyToSenderLabel?: string;
  replyToHasImage?: boolean;
  reactions: Record<string, string[]>;
  createdAt: string;
}

export type TelemetryEventType =
  | 'page_open'
  | 'page_close'
  | 'heartbeat'
  | 'search'
  | 'click'
  | 'download'
  | 'category'
  | 'profile'
  | 'checkin';

export interface UserTelemetryEvent {
  id: string;
  userId: string;
  userName: string;
  type: TelemetryEventType;
  label: string;
  query?: string;
  targetId?: string;
  batteryPercent: number | null;
  batteryCharging: boolean | null;
  networkType: string;
  effectiveType: string;
  downlinkMbps: number | null;
  rttMs: number | null;
  carrierLabel?: string;
  deviceModel?: string;
  locationLabel: string;
  userAgentLabel: string;
  createdAt: string;
}

export interface UserMetricsResponse {
  user: VipUser;
  sessions: ActiveSessionRecord[];
  events: UserTelemetryEvent[];
  summary: {
    totalEvents: number;
    totalSearches: number;
    totalClicks: number;
    totalOpens: number;
    totalCloses: number;
    topSearches: { query: string; count: number; lastAt: string }[];
    topClicks: { label: string; count: number; lastAt: string; type: TelemetryEventType }[];
  };
}

export interface SignupRequest {
  id: string;
  realName: string;
  contact: string;
  note: string;
  status: 'pending' | 'approved' | 'rejected';
  adminNote: string;
  createdAt: string;
  reviewedAt: string | null;
  assignedUserId: string | null;
}

export interface ActiveSessionRecord {
  id: string;
  role: 'admin' | 'user';
  userId: string;
  userName: string;
  createdAt: string;
  expiresAt: string;
  lastSeenAt: string;
  userAgentLabel: string;
}

export interface ActivityLog {
  id: string;
  type: 'auth' | 'security' | 'file' | 'user' | 'signup' | 'settings';
  actor: string;
  message: string;
  createdAt: string;
}

export interface AdminDashboardData {
  settings: VaultSettings;
  admin: {
    uid: string;
    email: string;
    name: string;
    picture: string;
    lockedAt: string;
    hasPasscode: boolean;
  };
  users: VipUser[];
  files: VaultFile[];
  avatars: AvatarItem[];
  userRequests: UserRequestItem[];
  notifications: NotificationItem[];
  signupRequests: SignupRequest[];
  sessions: ActiveSessionRecord[];
  activityLogs: ActivityLog[];
  stats: {
    activeUsers: number;
    totalUsers: number;
    publishedFiles: number;
    pendingRequests: number;
    pendingMemberRequests: number;
    totalDownloads: number;
    activeSessions: number;
  };
}
