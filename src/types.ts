export interface VaultSettings {
  vaultName: string;
  welcomeSubtitle: string;
  signupNotice: string;
  reminderIntervalDays: number;
  defaultSessionDays: number;
  allowSignups: boolean;
}

export interface PublicVaultConfig {
  vaultName: string;
  welcomeSubtitle: string;
  signupNotice: string;
  allowSignups: boolean;
  adminLocked: boolean;
}

export interface SessionInfo {
  role: 'admin' | 'user';
  userId: string;
  name: string;
  username?: string;
  email?: string;
  picture?: string;
  avatarColor?: string;
  greetingNote?: string;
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
  avatarColor: string;
  status: 'active' | 'suspended';
  createdAt: string;
  passwordUpdatedAt: string;
  lastLoginAt: string | null;
  lastReminderAt: string | null;
  totalDownloads: number;
  activeSessionCount: number;
}

export type FileAccessMode = 'all_except' | 'only_selected';

export interface VaultFile {
  id: string;
  name: string;
  version: string;
  category: string;
  description: string;
  iconUrl: string;
  externalUrl: string;
  directFileName: string;
  directFileSize: number;
  hasDirectFile: boolean;
  accessMode: FileAccessMode;
  hiddenFromUserIds: string[];
  allowedUserIds: string[];
  downloadCount: number;
  publishedAt: string;
  updatedAt: string;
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
  signupRequests: SignupRequest[];
  sessions: ActiveSessionRecord[];
  activityLogs: ActivityLog[];
  stats: {
    activeUsers: number;
    totalUsers: number;
    publishedFiles: number;
    pendingRequests: number;
    totalDownloads: number;
    activeSessions: number;
  };
}
