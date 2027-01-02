import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import { cert, getApps, initializeApp as initAdminApp } from 'firebase-admin/app';
import type { ServiceAccount } from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import type { Firestore } from 'firebase-admin/firestore';
import multer from 'multer';

dotenv.config();

const IS_VERCEL = Boolean(process.env.VERCEL);
const ROOT_DIR = process.cwd();
const DATA_DIR = path.resolve(ROOT_DIR, 'data');
const STORE_PATH = path.resolve(DATA_DIR, 'vault_store.json');
const UPLOAD_APK_DIR = path.resolve(DATA_DIR, 'uploads');
const UPLOAD_ICON_DIR = path.resolve(DATA_DIR, 'icons');

// Load non-secret Firebase identifiers from firebase-applet-config.json (with env overrides)
let firebaseProjectId = process.env.FIREBASE_PROJECT_ID || 'gen-lang-client-0836088530';
let firestoreDatabaseId =
  process.env.FIREBASE_DATABASE_ID || 'ai-studio-d8306a16-d6dc-42fa-9f06-d37fb3b7bf0e';
try {
  const cfgPath = path.resolve(ROOT_DIR, 'firebase-applet-config.json');
  if (fs.existsSync(cfgPath)) {
    const rawCfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    if (
      !process.env.FIREBASE_PROJECT_ID &&
      typeof rawCfg.projectId === 'string' &&
      rawCfg.projectId &&
      rawCfg.projectId !== 'remixed-project-id'
    ) {
      firebaseProjectId = rawCfg.projectId;
    }
    if (
      !process.env.FIREBASE_DATABASE_ID &&
      typeof rawCfg.firestoreDatabaseId === 'string' &&
      rawCfg.firestoreDatabaseId
    ) {
      firestoreDatabaseId = rawCfg.firestoreDatabaseId;
    }
  }
} catch (err) {
  console.error('Could not read firebase-applet-config.json:', err);
}

function parseServiceAccountFromEnv(): ServiceAccount | null {
  const raw = (process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim();
  if (!raw) return null;
  try {
    const decoded = raw.startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8');
    const parsed = JSON.parse(decoded) as Record<string, unknown>;
    if (typeof parsed.private_key === 'string') {
      parsed.private_key = parsed.private_key.replace(/\\n/g, '\n');
    }
    if (typeof parsed.project_id === 'string' && parsed.project_id) {
      firebaseProjectId = parsed.project_id;
    }
    return parsed as ServiceAccount;
  } catch (err) {
    console.error('Invalid FIREBASE_SERVICE_ACCOUNT_JSON env var:', err);
    return null;
  }
}

const serviceAccount = parseServiceAccountFromEnv();
const adminApp =
  getApps().length > 0
    ? getApps()[0]
    : serviceAccount
      ? initAdminApp({ credential: cert(serviceAccount), projectId: firebaseProjectId })
      : initAdminApp(firebaseProjectId ? { projectId: firebaseProjectId } : undefined);

const adminAuth = getAdminAuth(adminApp);

const USE_FIRESTORE = Boolean(serviceAccount || process.env.GOOGLE_APPLICATION_CREDENTIALS);
let firestoreDb: Firestore | null = null;
if (USE_FIRESTORE) {
  firestoreDb = getFirestore(adminApp, firestoreDatabaseId);
  try {
    firestoreDb.settings({ ignoreUndefinedProperties: true });
  } catch {
    // Already initialized in a warm serverless instance
  }
} else if (!IS_VERCEL) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(UPLOAD_APK_DIR, { recursive: true });
  fs.mkdirSync(UPLOAD_ICON_DIR, { recursive: true });
}

// Private Firestore collections (blocked from direct browser access by firestore.rules default-deny)
const COL_META = 'vaultMeta';
const DOC_STATE = 'state';
const COL_USERS = 'vaultUsers';
const COL_FILES = 'vaultFiles';
const COL_SIGNUPS = 'vaultSignupRequests';
const COL_SESSIONS = 'vaultSessions';
const COL_ACTIVITY = 'vaultActivity';
const COL_AVATARS = 'vaultAvatars';
const COL_USER_REQUESTS = 'vaultUserRequests';
const COL_NOTIFICATIONS = 'vaultNotifications';
const COL_FRIENDSHIPS = 'vaultFriendships';
const COL_DIRECT_MESSAGES = 'vaultDirectMessages';
const COL_GROUPS = 'vaultGroups';
const COL_GROUP_MESSAGES = 'vaultGroupMessages';
const COL_TELEMETRY = 'telemetry'; // Subcollection under vaultUsers/{userId}/telemetry (no composite index needed)

const SESSION_COOKIE = 'kv_session';
const DAY_MS = 24 * 60 * 60 * 1000;
const ONLINE_WINDOW_MS = 90 * 1000; // 90s window paired with 40s foreground heartbeat
const MAX_INLINE_ICON_BYTES = 400 * 1024; // 400 KB fits safely inside a 1 MB Firestore doc
const MAX_INLINE_ICON_DATA_URL_LEN = 580_000;
const AVATAR_COLORS = ['#CFA35B', '#5B8FB9', '#6B9E78', '#A67C6D', '#8C7BAE', '#5A9B9B'];
const BUILTIN_ICON_PATHS = [
  '/src/assets/images/apk_icon_utility_1798656199468.jpg',
  '/src/assets/images/apk_icon_media_1798656199598.jpg',
  '/src/assets/images/apk_icon_network_1798656199115.jpg',
];

interface AdminRecord {
  uid: string;
  email: string;
  name: string;
  picture: string;
  lockedAt: string;
  passwordHash?: string;
  passwordSalt?: string;
  passwordUpdatedAt?: string;
  lastReminderAt?: string | null;
}

interface SettingsRecord {
  vaultName: string;
  welcomeSubtitle: string;
  signupNotice: string;
  reminderIntervalDays: number;
  defaultSessionDays: number;
  allowSignups: boolean;
}

interface MetaState {
  admin: AdminRecord | null;
  settings: SettingsRecord;
  tmdbApiKey?: string;
}

interface MediaDownloadLink {
  id: string;
  label: string;
  url: string;
  quality?: string;
  part?: string;
  season?: number;
  episode?: number;
}

interface UserRecord {
  id: string;
  name: string;
  username: string;
  realIdentity: string;
  note: string;
  greetingNote: string;
  descriptionPublic?: boolean;
  avatarColor: string;
  avatarUrl?: string;
  avatarHtml?: string;
  avatarFrameHtml?: string;
  savedAvatars?: string[];
  status: 'active' | 'suspended';
  passwordHash: string;
  passwordSalt: string;
  passwordUpdatedAt: string;
  createdAt: string;
  lastLoginAt: string | null;
  lastReminderAt: string | null;
  reminderSnoozedUntil: string | null;
  totalDownloads: number;
  // Lightweight metrics summary cached on user doc to keep dashboard reads low
  lastOnlineAt?: string | null;
  lastClosedAt?: string | null;
  lastBatteryPercent?: number | null;
  lastBatteryCharging?: boolean | null;
  lastNetworkLabel?: string;
  lastCarrierLabel?: string;
  lastDeviceLabel?: string;
  lastDeviceModel?: string;
  lastLocationLabel?: string;
  searchCount?: number;
  clickCount?: number;
  recentSearches?: string[];
}

interface FileRecord {
  id: string;
  fileType?: 'apk' | 'movie' | 'series';
  name: string;
  version: string;
  category: string;
  description: string;
  iconUrl: string;
  storedIconName: string;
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
  storedFileName: string;
  accessMode: 'all_except' | 'only_selected';
  hiddenFromUserIds: string[];
  allowedUserIds: string[];
  viewCount?: number;
  downloadCount: number;
  publishedAt: string;
  updatedAt: string;
}

interface AvatarRecord {
  id: string;
  label: string;
  imageUrl: string;
  customHtml?: string;
  kind?: 'pic' | 'frame';
  accessMode: 'all_except' | 'only_selected';
  hiddenFromUserIds: string[];
  allowedUserIds: string[];
  createdAt: string;
  updatedAt: string;
}

type UserRequestCategory =
  | 'apk'
  | 'movie'
  | 'series'
  | 'download_link'
  | 'update'
  | 'complaint'
  | 'suggestion';

interface UserRequestRecord {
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

interface NotificationRecord {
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
  readByUserIds: string[];
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

type TelemetryEventType =
  | 'page_open'
  | 'page_close'
  | 'heartbeat'
  | 'search'
  | 'click'
  | 'download'
  | 'category'
  | 'profile'
  | 'checkin';

interface TelemetryRecord {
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

interface SignupRequestRecord {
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

interface SessionRecord {
  id: string;
  tokenHash: string;
  role: 'admin' | 'user';
  userId: string;
  createdAt: string;
  expiresAt: string;
  lastSeenAt: string;
  userAgentLabel: string;
}

interface ActivityRecord {
  id: string;
  type: 'auth' | 'security' | 'file' | 'user' | 'signup' | 'settings';
  actor: string;
  message: string;
  createdAt: string;
}

interface FriendshipRecord {
  id: string;
  pairKey: string;
  requesterId: string;
  recipientId: string;
  status: 'pending' | 'accepted';
  blockedBy?: string[];
  createdAt: string;
  updatedAt: string;
}

interface DirectMessageRecord {
  id: string;
  pairKey: string;
  senderId: string;
  recipientId: string;
  textEnc: string; // AES-256-GCM encrypted message body
  imageUrl: string; // Validated compressed data:image/... URL
  replyToId?: string;
  replyToTextEnc?: string;
  replyToSenderName?: string;
  replyToHasImage?: boolean;
  reactions: Record<string, string[]>;
  deletedFor?: string[];
  createdAt: string;
  readAt: string | null;
}

interface GroupRecord {
  id: string;
  name: string;
  description: string;
  avatarUrl: string;
  creatorId: string;
  memberIds: string[];
  pendingInviteIds: string[];
  memberTempIds: Record<string, string>;
  readByUserAt?: Record<string, string>;
  createdAt: string;
  updatedAt: string;
}

interface GroupMessageRecord {
  id: string;
  groupId: string;
  senderId: string;
  textEnc: string; // AES-256-GCM encrypted message body
  imageUrl: string;
  replyToId?: string;
  replyToTextEnc?: string;
  replyToSenderLabel?: string;
  replyToHasImage?: boolean;
  reactions: Record<string, string[]>;
  deletedFor?: string[];
  createdAt: string;
}

interface VaultStore {
  admin: AdminRecord | null;
  settings: SettingsRecord;
  users: UserRecord[];
  files: FileRecord[];
  avatars: AvatarRecord[];
  userRequests: UserRequestRecord[];
  notifications: NotificationRecord[];
  friendships: FriendshipRecord[];
  directMessages: DirectMessageRecord[];
  groups: GroupRecord[];
  groupMessages: GroupMessageRecord[];
  telemetry: TelemetryRecord[];
  signupRequests: SignupRequestRecord[];
  sessions: SessionRecord[];
  activityLogs: ActivityRecord[];
}

function defaultSettings(): SettingsRecord {
  return {
    vaultName: 'Keystone Vault',
    welcomeSubtitle: 'Private member releases curated and controlled by the vault owner.',
    signupNotice:
      'Please share your real identity so we can verify your request — without it, getting VIP access is hard 🤗',
    reminderIntervalDays: 7,
    defaultSessionDays: 7,
    allowSignups: true,
  };
}

function createInitialStore(): VaultStore {
  const now = new Date().toISOString();
  return {
    admin: null,
    settings: defaultSettings(),
    users: [],
    files: [],
    avatars: [],
    userRequests: [],
    notifications: [],
    friendships: [],
    directMessages: [],
    groups: [],
    groupMessages: [],
    telemetry: [],
    signupRequests: [],
    sessions: [],
    activityLogs: [
      {
        id: crypto.randomUUID(),
        type: 'security',
        actor: 'System',
        message: 'Vault initialized. First verified Google sign-in will lock admin ownership.',
        createdAt: now,
      },
    ],
  };
}

// Local JSON file storage (used only in local dev when FIREBASE_SERVICE_ACCOUNT_JSON is not set)
function loadLocalStore(): VaultStore {
  try {
    if (fs.existsSync(STORE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8'));
      const fallback = createInitialStore();
      return {
        admin: parsed.admin ?? null,
        settings: { ...fallback.settings, ...(parsed.settings || {}) },
        users: Array.isArray(parsed.users) ? parsed.users : [],
        files: Array.isArray(parsed.files) ? parsed.files : [],
        avatars: Array.isArray(parsed.avatars) ? parsed.avatars : [],
        userRequests: Array.isArray(parsed.userRequests) ? parsed.userRequests : [],
        notifications: Array.isArray(parsed.notifications) ? parsed.notifications : [],
        friendships: Array.isArray(parsed.friendships) ? parsed.friendships : [],
        directMessages: Array.isArray(parsed.directMessages) ? parsed.directMessages : [],
        groups: Array.isArray(parsed.groups) ? parsed.groups : [],
        groupMessages: Array.isArray(parsed.groupMessages) ? parsed.groupMessages : [],
        telemetry: Array.isArray(parsed.telemetry) ? parsed.telemetry : [],
        signupRequests: Array.isArray(parsed.signupRequests) ? parsed.signupRequests : [],
        sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
        activityLogs: Array.isArray(parsed.activityLogs) ? parsed.activityLogs : [],
      };
    }
  } catch (err) {
    console.error('Failed to read local vault store:', err);
  }
  const fresh = createInitialStore();
  saveLocalStore(fresh);
  return fresh;
}

function saveLocalStore(next: VaultStore): void {
  const tmpPath = `${STORE_PATH}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(next, null, 2), 'utf8');
  fs.renameSync(tmpPath, STORE_PATH);
}

let localStore: VaultStore | null = !USE_FIRESTORE && !IS_VERCEL ? loadLocalStore() : null;

// ======================== UNIFIED STORAGE LAYER ========================

async function getMeta(): Promise<MetaState> {
  if (firestoreDb) {
    const ref = firestoreDb.collection(COL_META).doc(DOC_STATE);
    const snap = await ref.get();
    if (!snap.exists) {
      const initial: MetaState = { admin: null, settings: defaultSettings() };
      await ref.set(initial);
      await addActivity(
        'security',
        'System',
        'Vault initialized in Firestore. First verified Google sign-in will lock admin ownership.'
      );
      return initial;
    }
    const data = snap.data() as Partial<MetaState>;
    return {
      admin: data.admin ?? null,
      settings: { ...defaultSettings(), ...(data.settings || {}) },
      tmdbApiKey: typeof data.tmdbApiKey === 'string' ? data.tmdbApiKey : '',
    };
  }
  return {
    admin: localStore!.admin,
    settings: localStore!.settings,
    tmdbApiKey: (localStore as VaultStore & { tmdbApiKey?: string }).tmdbApiKey || '',
  };
}

async function saveMeta(meta: MetaState): Promise<void> {
  if (firestoreDb) {
    await firestoreDb.collection(COL_META).doc(DOC_STATE).set(meta);
    return;
  }
  localStore!.admin = meta.admin;
  localStore!.settings = meta.settings;
  (localStore as VaultStore & { tmdbApiKey?: string }).tmdbApiKey = meta.tmdbApiKey || '';
  saveLocalStore(localStore!);
}

async function listUsers(): Promise<UserRecord[]> {
  if (firestoreDb) {
    const snap = await firestoreDb.collection(COL_USERS).get();
    return snap.docs
      .map((d) => d.data() as UserRecord)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }
  return localStore!.users;
}

async function getUserById(id: string): Promise<UserRecord | null> {
  if (firestoreDb) {
    const snap = await firestoreDb.collection(COL_USERS).doc(id).get();
    return snap.exists ? (snap.data() as UserRecord) : null;
  }
  return localStore!.users.find((u) => u.id === id) || null;
}

async function saveUser(user: UserRecord): Promise<void> {
  if (firestoreDb) {
    await firestoreDb.collection(COL_USERS).doc(user.id).set(user);
    return;
  }
  const idx = localStore!.users.findIndex((u) => u.id === user.id);
  if (idx === -1) localStore!.users.unshift(user);
  else localStore!.users[idx] = user;
  saveLocalStore(localStore!);
}

async function removeUser(id: string): Promise<UserRecord | null> {
  if (firestoreDb) {
    const ref = firestoreDb.collection(COL_USERS).doc(id);
    const snap = await ref.get();
    if (!snap.exists) return null;
    const removed = snap.data() as UserRecord;
    await ref.delete();
    return removed;
  }
  const idx = localStore!.users.findIndex((u) => u.id === id);
  if (idx === -1) return null;
  const [removed] = localStore!.users.splice(idx, 1);
  saveLocalStore(localStore!);
  return removed;
}

async function listFiles(): Promise<FileRecord[]> {
  if (firestoreDb) {
    const snap = await firestoreDb.collection(COL_FILES).get();
    return snap.docs
      .map((d) => d.data() as FileRecord)
      .sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime());
  }
  return localStore!.files;
}

async function getFileById(id: string): Promise<FileRecord | null> {
  if (firestoreDb) {
    const snap = await firestoreDb.collection(COL_FILES).doc(id).get();
    return snap.exists ? (snap.data() as FileRecord) : null;
  }
  return localStore!.files.find((f) => f.id === id) || null;
}

async function saveFile(file: FileRecord): Promise<void> {
  if (firestoreDb) {
    await firestoreDb.collection(COL_FILES).doc(file.id).set(file);
    return;
  }
  const idx = localStore!.files.findIndex((f) => f.id === file.id);
  if (idx === -1) localStore!.files.unshift(file);
  else localStore!.files[idx] = file;
  saveLocalStore(localStore!);
}

async function removeFile(id: string): Promise<FileRecord | null> {
  if (firestoreDb) {
    const ref = firestoreDb.collection(COL_FILES).doc(id);
    const snap = await ref.get();
    if (!snap.exists) return null;
    const removed = snap.data() as FileRecord;
    await ref.delete();
    return removed;
  }
  const idx = localStore!.files.findIndex((f) => f.id === id);
  if (idx === -1) return null;
  const [removed] = localStore!.files.splice(idx, 1);
  saveLocalStore(localStore!);
  return removed;
}

async function listSignupRequests(): Promise<SignupRequestRecord[]> {
  if (firestoreDb) {
    const snap = await firestoreDb.collection(COL_SIGNUPS).get();
    return snap.docs
      .map((d) => d.data() as SignupRequestRecord)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }
  return localStore!.signupRequests;
}

async function getSignupRequestById(id: string): Promise<SignupRequestRecord | null> {
  if (firestoreDb) {
    const snap = await firestoreDb.collection(COL_SIGNUPS).doc(id).get();
    return snap.exists ? (snap.data() as SignupRequestRecord) : null;
  }
  return localStore!.signupRequests.find((r) => r.id === id) || null;
}

async function saveSignupRequest(reqRecord: SignupRequestRecord): Promise<void> {
  if (firestoreDb) {
    await firestoreDb.collection(COL_SIGNUPS).doc(reqRecord.id).set(reqRecord);
    return;
  }
  const idx = localStore!.signupRequests.findIndex((r) => r.id === reqRecord.id);
  if (idx === -1) localStore!.signupRequests.unshift(reqRecord);
  else localStore!.signupRequests[idx] = reqRecord;
  if (localStore!.signupRequests.length > 300) {
    localStore!.signupRequests = localStore!.signupRequests.slice(0, 300);
  }
  saveLocalStore(localStore!);
}

async function listSessions(): Promise<SessionRecord[]> {
  if (firestoreDb) {
    const snap = await firestoreDb.collection(COL_SESSIONS).get();
    return snap.docs
      .map((d) => d.data() as SessionRecord)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }
  return localStore!.sessions;
}

async function findSessionByTokenHash(digest: string): Promise<SessionRecord | null> {
  if (firestoreDb) {
    const snap = await firestoreDb
      .collection(COL_SESSIONS)
      .where('tokenHash', '==', digest)
      .limit(1)
      .get();
    return snap.empty ? null : (snap.docs[0].data() as SessionRecord);
  }
  return localStore!.sessions.find((s) => s.tokenHash === digest) || null;
}

async function saveSession(session: SessionRecord): Promise<void> {
  if (firestoreDb) {
    await firestoreDb.collection(COL_SESSIONS).doc(session.id).set(session);
    return;
  }
  const idx = localStore!.sessions.findIndex((s) => s.id === session.id);
  if (idx === -1) localStore!.sessions.unshift(session);
  else localStore!.sessions[idx] = session;
  if (localStore!.sessions.length > 200) {
    localStore!.sessions = localStore!.sessions.slice(0, 200);
  }
  saveLocalStore(localStore!);
}

async function deleteSessionById(id: string): Promise<boolean> {
  if (firestoreDb) {
    const ref = firestoreDb.collection(COL_SESSIONS).doc(id);
    const snap = await ref.get();
    if (!snap.exists) return false;
    await ref.delete();
    return true;
  }
  const before = localStore!.sessions.length;
  localStore!.sessions = localStore!.sessions.filter((s) => s.id !== id);
  if (localStore!.sessions.length === before) return false;
  saveLocalStore(localStore!);
  return true;
}

async function deleteSessionsMatching(predicate: (s: SessionRecord) => boolean): Promise<void> {
  if (firestoreDb) {
    const sessions = await listSessions();
    const toDelete = sessions.filter(predicate);
    if (toDelete.length === 0) return;
    const batch = firestoreDb.batch();
    for (const s of toDelete) {
      batch.delete(firestoreDb.collection(COL_SESSIONS).doc(s.id));
    }
    await batch.commit();
    return;
  }
  localStore!.sessions = localStore!.sessions.filter((s) => !predicate(s));
  saveLocalStore(localStore!);
}

async function listActivityLogs(limit = 80): Promise<ActivityRecord[]> {
  if (firestoreDb) {
    const snap = await firestoreDb
      .collection(COL_ACTIVITY)
      .orderBy('createdAt', 'desc')
      .limit(limit)
      .get();
    return snap.docs.map((d) => d.data() as ActivityRecord);
  }
  return localStore!.activityLogs.slice(0, limit);
}

async function addActivity(
  type: ActivityRecord['type'],
  actor: string,
  message: string
): Promise<void> {
  const entry: ActivityRecord = {
    id: crypto.randomUUID(),
    type,
    actor: actor.slice(0, 80),
    message: message.slice(0, 240),
    createdAt: new Date().toISOString(),
  };
  if (firestoreDb) {
    await firestoreDb.collection(COL_ACTIVITY).doc(entry.id).set(entry);
    return;
  }
  localStore!.activityLogs.unshift(entry);
  if (localStore!.activityLogs.length > 200) {
    localStore!.activityLogs = localStore!.activityLogs.slice(0, 200);
  }
  saveLocalStore(localStore!);
}

async function removeActivityLog(id: string): Promise<boolean> {
  if (firestoreDb) {
    const ref = firestoreDb.collection(COL_ACTIVITY).doc(id);
    const snap = await ref.get();
    if (!snap.exists) return false;
    await ref.delete();
    return true;
  }
  const before = localStore!.activityLogs.length;
  localStore!.activityLogs = localStore!.activityLogs.filter((l) => l.id !== id);
  if (localStore!.activityLogs.length === before) return false;
  saveLocalStore(localStore!);
  return true;
}

async function clearActivityLogs(): Promise<void> {
  if (firestoreDb) {
    const colRef = firestoreDb.collection(COL_ACTIVITY);
    while (true) {
      const snap = await colRef.limit(400).get();
      if (snap.empty) break;
      const batch = firestoreDb.batch();
      for (const doc of snap.docs) {
        batch.delete(doc.ref);
      }
      await batch.commit();
      if (snap.size < 400) break;
    }
    return;
  }
  localStore!.activityLogs = [];
  saveLocalStore(localStore!);
}

async function incrementDownloadCounters(file: FileRecord, user?: UserRecord): Promise<number> {
  const nextCount = (file.downloadCount || 0) + 1;
  if (firestoreDb) {
    const batch = firestoreDb.batch();
    batch.update(firestoreDb.collection(COL_FILES).doc(file.id), {
      downloadCount: FieldValue.increment(1),
    });
    if (user) {
      batch.update(firestoreDb.collection(COL_USERS).doc(user.id), {
        totalDownloads: FieldValue.increment(1),
      });
    }
    await batch.commit();
    return nextCount;
  }
  file.downloadCount = nextCount;
  await saveFile(file);
  if (user) {
    user.totalDownloads = (user.totalDownloads || 0) + 1;
    await saveUser(user);
  }
  return nextCount;
}

async function incrementFileViewCount(file: FileRecord): Promise<number> {
  const nextCount = (file.viewCount || 0) + 1;
  if (firestoreDb) {
    await firestoreDb.collection(COL_FILES).doc(file.id).update({
      viewCount: FieldValue.increment(1),
    });
    return nextCount;
  }
  file.viewCount = nextCount;
  await saveFile(file);
  return nextCount;
}

async function listUserRequests(): Promise<UserRequestRecord[]> {
  if (firestoreDb) {
    const snap = await firestoreDb.collection(COL_USER_REQUESTS).get();
    return snap.docs
      .map((d) => d.data() as UserRequestRecord)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }
  return [...(localStore!.userRequests || [])].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
}

async function getUserRequestById(id: string): Promise<UserRequestRecord | null> {
  if (firestoreDb) {
    const snap = await firestoreDb.collection(COL_USER_REQUESTS).doc(id).get();
    return snap.exists ? (snap.data() as UserRequestRecord) : null;
  }
  return (localStore!.userRequests || []).find((r) => r.id === id) || null;
}

async function saveUserRequest(record: UserRequestRecord): Promise<void> {
  if (firestoreDb) {
    await firestoreDb.collection(COL_USER_REQUESTS).doc(record.id).set(record);
    return;
  }
  if (!localStore!.userRequests) localStore!.userRequests = [];
  const idx = localStore!.userRequests.findIndex((r) => r.id === record.id);
  if (idx >= 0) localStore!.userRequests[idx] = record;
  else localStore!.userRequests.unshift(record);
  saveLocalStore(localStore!);
}

async function removeUserRequest(id: string): Promise<UserRequestRecord | null> {
  if (firestoreDb) {
    const ref = firestoreDb.collection(COL_USER_REQUESTS).doc(id);
    const snap = await ref.get();
    if (!snap.exists) return null;
    const data = snap.data() as UserRequestRecord;
    await ref.delete();
    return data;
  }
  const list = localStore!.userRequests || [];
  const idx = list.findIndex((r) => r.id === id);
  if (idx === -1) return null;
  const [removed] = list.splice(idx, 1);
  saveLocalStore(localStore!);
  return removed;
}

async function listNotifications(): Promise<NotificationRecord[]> {
  if (firestoreDb) {
    const snap = await firestoreDb.collection(COL_NOTIFICATIONS).get();
    return snap.docs
      .map((d) => d.data() as NotificationRecord)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }
  return [...(localStore!.notifications || [])].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
}

async function getNotificationById(id: string): Promise<NotificationRecord | null> {
  if (firestoreDb) {
    const snap = await firestoreDb.collection(COL_NOTIFICATIONS).doc(id).get();
    return snap.exists ? (snap.data() as NotificationRecord) : null;
  }
  return (localStore!.notifications || []).find((n) => n.id === id) || null;
}

async function saveNotification(record: NotificationRecord): Promise<void> {
  if (firestoreDb) {
    await firestoreDb.collection(COL_NOTIFICATIONS).doc(record.id).set(record);
    return;
  }
  if (!localStore!.notifications) localStore!.notifications = [];
  const idx = localStore!.notifications.findIndex((n) => n.id === record.id);
  if (idx >= 0) localStore!.notifications[idx] = record;
  else localStore!.notifications.unshift(record);
  saveLocalStore(localStore!);
}

async function removeNotification(id: string): Promise<NotificationRecord | null> {
  if (firestoreDb) {
    const ref = firestoreDb.collection(COL_NOTIFICATIONS).doc(id);
    const snap = await ref.get();
    if (!snap.exists) return null;
    const data = snap.data() as NotificationRecord;
    await ref.delete();
    return data;
  }
  const list = localStore!.notifications || [];
  const idx = list.findIndex((n) => n.id === id);
  if (idx === -1) return null;
  const [removed] = list.splice(idx, 1);
  saveLocalStore(localStore!);
  return removed;
}

// AES-256-GCM encryption-at-rest helper for private friend messages
const DM_KEY = crypto
  .createHash('sha256')
  .update(
    process.env.DM_ENCRYPTION_SECRET ||
      `${firebaseProjectId}:dm:${process.env.FIREBASE_SERVICE_ACCOUNT_JSON ? crypto.createHash('sha256').update(process.env.FIREBASE_SERVICE_ACCOUNT_JSON).digest('hex') : 'local-dev-vault-key'}`
  )
  .digest();

function encryptDmText(plain: string): string {
  if (!plain) return '';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', DM_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc1:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

function decryptDmText(stored?: string): string {
  if (!stored) return '';
  if (!stored.startsWith('enc1:')) return stored;
  try {
    const [, ivB64, tagB64, dataB64] = stored.split(':');
    const decipher = crypto.createDecipheriv('aes-256-gcm', DM_KEY, Buffer.from(ivB64, 'base64'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    const dec = Buffer.concat([
      decipher.update(Buffer.from(dataB64, 'base64')),
      decipher.final(),
    ]);
    return dec.toString('utf8');
  } catch {
    return '';
  }
}

function makePairKey(userA: string, userB: string): string {
  return [userA, userB].sort().join('::');
}

function isSafeChatImageUrl(url: string): boolean {
  if (!url) return true;
  if (url.length > 520_000) return false;
  return /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(url);
}

async function listFriendships(): Promise<FriendshipRecord[]> {
  if (firestoreDb) {
    const snap = await firestoreDb.collection(COL_FRIENDSHIPS).get();
    return snap.docs.map((d) => d.data() as FriendshipRecord);
  }
  return localStore!.friendships || [];
}

async function getFriendshipById(id: string): Promise<FriendshipRecord | null> {
  if (firestoreDb) {
    const snap = await firestoreDb.collection(COL_FRIENDSHIPS).doc(id).get();
    return snap.exists ? (snap.data() as FriendshipRecord) : null;
  }
  return (localStore!.friendships || []).find((f) => f.id === id) || null;
}

async function saveFriendship(record: FriendshipRecord): Promise<void> {
  if (firestoreDb) {
    await firestoreDb.collection(COL_FRIENDSHIPS).doc(record.id).set(record);
    return;
  }
  if (!localStore!.friendships) localStore!.friendships = [];
  const idx = localStore!.friendships.findIndex((f) => f.id === record.id);
  if (idx >= 0) localStore!.friendships[idx] = record;
  else localStore!.friendships.push(record);
  saveLocalStore(localStore!);
}

async function removeFriendship(id: string): Promise<void> {
  if (firestoreDb) {
    await firestoreDb.collection(COL_FRIENDSHIPS).doc(id).delete();
    return;
  }
  localStore!.friendships = (localStore!.friendships || []).filter((f) => f.id !== id);
  saveLocalStore(localStore!);
}

async function listDirectMessagesForPair(pairKey: string, limitCount = 120): Promise<DirectMessageRecord[]> {
  if (firestoreDb) {
    const snap = await firestoreDb.collection(COL_DIRECT_MESSAGES).where('pairKey', '==', pairKey).get();
    return snap.docs
      .map((d) => d.data() as DirectMessageRecord)
      .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
      .slice(-limitCount);
  }
  return (localStore!.directMessages || [])
    .filter((m) => m.pairKey === pairKey)
    .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
    .slice(-limitCount);
}

async function listDirectMessagesForRecipient(userId: string): Promise<DirectMessageRecord[]> {
  if (firestoreDb) {
    const snap = await firestoreDb.collection(COL_DIRECT_MESSAGES).where('recipientId', '==', userId).get();
    return snap.docs.map((d) => d.data() as DirectMessageRecord);
  }
  return (localStore!.directMessages || []).filter((m) => m.recipientId === userId);
}

async function getDirectMessageById(id: string): Promise<DirectMessageRecord | null> {
  if (firestoreDb) {
    const snap = await firestoreDb.collection(COL_DIRECT_MESSAGES).doc(id).get();
    return snap.exists ? (snap.data() as DirectMessageRecord) : null;
  }
  return (localStore!.directMessages || []).find((m) => m.id === id) || null;
}

async function saveDirectMessage(record: DirectMessageRecord): Promise<void> {
  if (firestoreDb) {
    await firestoreDb.collection(COL_DIRECT_MESSAGES).doc(record.id).set(record);
    return;
  }
  if (!localStore!.directMessages) localStore!.directMessages = [];
  const idx = localStore!.directMessages.findIndex((m) => m.id === record.id);
  if (idx >= 0) localStore!.directMessages[idx] = record;
  else localStore!.directMessages.push(record);
  saveLocalStore(localStore!);
}

function serializeDm(m: DirectMessageRecord) {
  return {
    id: m.id,
    pairKey: m.pairKey,
    senderId: m.senderId,
    recipientId: m.recipientId,
    text: decryptDmText(m.textEnc),
    imageUrl: m.imageUrl || '',
    replyToId: m.replyToId || '',
    replyToText: decryptDmText(m.replyToTextEnc),
    replyToSenderName: m.replyToSenderName || '',
    replyToHasImage: Boolean(m.replyToHasImage),
    reactions: m.reactions || {},
    createdAt: m.createdAt,
    readAt: m.readAt || null,
  };
}

function maskDisplayName(raw: string): string {
  const clean = (raw || '').trim();
  if (!clean) return 'M***';
  if (clean.length === 1) return `${clean}*`;
  if (clean.length === 2) return `${clean[0]}*`;
  const stars = '*'.repeat(Math.min(5, Math.max(3, clean.length - 2)));
  return `${clean[0]}${stars}${clean[clean.length - 1]}`;
}

function maskUsername(raw: string): string {
  const clean = (raw || '').trim().replace(/^@+/, '').toLowerCase();
  if (!clean) return '@***';
  if (clean.length <= 2) return `@${clean[0]}*`;
  const stars = '*'.repeat(Math.min(5, Math.max(3, clean.length - 2)));
  return `@${clean[0]}${stars}${clean[clean.length - 1]}`;
}

function assignGroupTempId(existingMap: Record<string, string>, userName: string): string {
  const letters = (userName || '').replace(/[^a-zA-Z]/g, '');
  const base =
    letters.length >= 2
      ? `${letters[0].toUpperCase()}${letters[1].toLowerCase()}`
      : letters.length === 1
        ? `${letters[0].toUpperCase()}x`
        : 'Mb';
  const taken = new Set(Object.values(existingMap || {}).map((v) => v.toLowerCase()));
  for (let i = 1; i < 1000; i++) {
    const candidate = `${base}${i}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
  return `${base}${Math.floor(100 + Math.random() * 899)}`;
}

async function listGroups(): Promise<GroupRecord[]> {
  if (firestoreDb) {
    const snap = await firestoreDb.collection(COL_GROUPS).get();
    return snap.docs.map((d) => d.data() as GroupRecord);
  }
  return localStore!.groups || [];
}

async function getGroupById(id: string): Promise<GroupRecord | null> {
  if (firestoreDb) {
    const snap = await firestoreDb.collection(COL_GROUPS).doc(id).get();
    return snap.exists ? (snap.data() as GroupRecord) : null;
  }
  return (localStore!.groups || []).find((g) => g.id === id) || null;
}

async function saveGroup(record: GroupRecord): Promise<void> {
  if (firestoreDb) {
    await firestoreDb.collection(COL_GROUPS).doc(record.id).set(record);
    return;
  }
  if (!localStore!.groups) localStore!.groups = [];
  const idx = localStore!.groups.findIndex((g) => g.id === record.id);
  if (idx >= 0) localStore!.groups[idx] = record;
  else localStore!.groups.push(record);
  saveLocalStore(localStore!);
}

async function removeGroup(id: string): Promise<void> {
  if (firestoreDb) {
    await firestoreDb.collection(COL_GROUPS).doc(id).delete();
    return;
  }
  localStore!.groups = (localStore!.groups || []).filter((g) => g.id !== id);
  saveLocalStore(localStore!);
}

async function listGroupMessages(groupId: string, limitCount = 150): Promise<GroupMessageRecord[]> {
  if (firestoreDb) {
    const snap = await firestoreDb.collection(COL_GROUP_MESSAGES).where('groupId', '==', groupId).get();
    return snap.docs
      .map((d) => d.data() as GroupMessageRecord)
      .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
      .slice(-limitCount);
  }
  return (localStore!.groupMessages || [])
    .filter((m) => m.groupId === groupId)
    .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
    .slice(-limitCount);
}

async function getGroupMessageById(id: string): Promise<GroupMessageRecord | null> {
  if (firestoreDb) {
    const snap = await firestoreDb.collection(COL_GROUP_MESSAGES).doc(id).get();
    return snap.exists ? (snap.data() as GroupMessageRecord) : null;
  }
  return (localStore!.groupMessages || []).find((m) => m.id === id) || null;
}

async function saveGroupMessage(record: GroupMessageRecord): Promise<void> {
  if (firestoreDb) {
    await firestoreDb.collection(COL_GROUP_MESSAGES).doc(record.id).set(record);
    return;
  }
  if (!localStore!.groupMessages) localStore!.groupMessages = [];
  const idx = localStore!.groupMessages.findIndex((m) => m.id === record.id);
  if (idx >= 0) localStore!.groupMessages[idx] = record;
  else localStore!.groupMessages.push(record);
  saveLocalStore(localStore!);
}

function serializeGroupMessage(
  m: GroupMessageRecord,
  group: GroupRecord,
  usersById: Map<string, UserRecord>
) {
  const sender = usersById.get(m.senderId);
  const senderTempId = group.memberTempIds?.[m.senderId] || 'Mb0';
  const senderMaskedName = sender ? maskDisplayName(sender.name) : 'M***';
  return {
    id: m.id,
    groupId: m.groupId,
    senderId: m.senderId,
    senderTempId,
    senderMaskedName,
    senderAvatarColor: sender?.avatarColor || '#CFA35B',
    text: decryptDmText(m.textEnc),
    imageUrl: m.imageUrl || '',
    replyToId: m.replyToId || '',
    replyToText: decryptDmText(m.replyToTextEnc),
    replyToSenderLabel: m.replyToSenderLabel || '',
    replyToHasImage: Boolean(m.replyToHasImage),
    reactions: m.reactions || {},
    createdAt: m.createdAt,
  };
}

async function listAvatars(): Promise<AvatarRecord[]> {
  if (firestoreDb) {
    const snap = await firestoreDb.collection(COL_AVATARS).get();
    return snap.docs
      .map((d) => d.data() as AvatarRecord)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }
  return localStore!.avatars;
}

async function getAvatarById(id: string): Promise<AvatarRecord | null> {
  if (firestoreDb) {
    const snap = await firestoreDb.collection(COL_AVATARS).doc(id).get();
    return snap.exists ? (snap.data() as AvatarRecord) : null;
  }
  return localStore!.avatars.find((a) => a.id === id) || null;
}

async function saveAvatar(avatar: AvatarRecord): Promise<void> {
  if (firestoreDb) {
    await firestoreDb.collection(COL_AVATARS).doc(avatar.id).set(avatar);
    return;
  }
  const idx = localStore!.avatars.findIndex((a) => a.id === avatar.id);
  if (idx === -1) localStore!.avatars.unshift(avatar);
  else localStore!.avatars[idx] = avatar;
  saveLocalStore(localStore!);
}

async function removeAvatar(id: string): Promise<AvatarRecord | null> {
  if (firestoreDb) {
    const ref = firestoreDb.collection(COL_AVATARS).doc(id);
    const snap = await ref.get();
    if (!snap.exists) return null;
    const removed = snap.data() as AvatarRecord;
    await ref.delete();
    return removed;
  }
  const idx = localStore!.avatars.findIndex((a) => a.id === id);
  if (idx === -1) return null;
  const [removed] = localStore!.avatars.splice(idx, 1);
  saveLocalStore(localStore!);
  return removed;
}

async function addTelemetryEvent(entry: TelemetryRecord): Promise<void> {
  if (firestoreDb) {
    await firestoreDb
      .collection(COL_USERS)
      .doc(entry.userId)
      .collection(COL_TELEMETRY)
      .doc(entry.id)
      .set(entry);
    return;
  }
  localStore!.telemetry.unshift(entry);
  if (localStore!.telemetry.length > 1000) {
    localStore!.telemetry = localStore!.telemetry.slice(0, 1000);
  }
  saveLocalStore(localStore!);
}

async function listTelemetryForUser(userId: string, limit = 150): Promise<TelemetryRecord[]> {
  if (firestoreDb) {
    const snap = await firestoreDb
      .collection(COL_USERS)
      .doc(userId)
      .collection(COL_TELEMETRY)
      .orderBy('createdAt', 'desc')
      .limit(limit)
      .get();
    return snap.docs.map((d) => d.data() as TelemetryRecord);
  }
  return localStore!.telemetry.filter((e) => e.userId === userId).slice(0, limit);
}

async function clearTelemetryForUser(userId: string): Promise<void> {
  if (firestoreDb) {
    const colRef = firestoreDb.collection(COL_USERS).doc(userId).collection(COL_TELEMETRY);
    // Delete in batches of up to 400 docs
    while (true) {
      const snap = await colRef.limit(400).get();
      if (snap.empty) break;
      const batch = firestoreDb.batch();
      for (const doc of snap.docs) {
        batch.delete(doc.ref);
      }
      await batch.commit();
      if (snap.size < 400) break;
    }
    return;
  }
  localStore!.telemetry = localStore!.telemetry.filter((e) => e.userId !== userId);
  saveLocalStore(localStore!);
}

// ======================== CRYPTO & HELPERS ========================

function hashPassword(password: string, existingSalt?: string): { hash: string; salt: string } {
  const salt = existingSalt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return { hash: derived, salt };
}

function verifyPassword(password: string, hash: string, salt: string): boolean {
  if (!password || !hash || !salt) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const storedBuf = Buffer.from(hash, 'hex');
    if (derived.length !== storedBuf.length) return false;
    return crypto.timingSafeEqual(derived, storedBuf);
  } catch {
    return false;
  }
}

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function isSafeHttpUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function isSafeIconUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return true;
  if (trimmed.startsWith('/api/icons/') || trimmed.startsWith('/src/assets/images/')) {
    return !trimmed.includes('..');
  }
  if (/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    return trimmed.length <= MAX_INLINE_ICON_DATA_URL_LEN;
  }
  return isSafeHttpUrl(trimmed);
}

function isSafeAvatarUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return true;
  if (/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    return trimmed.length <= MAX_INLINE_ICON_DATA_URL_LEN;
  }
  return isSafeHttpUrl(trimmed);
}

function formatNetworkLabel(
  networkType: string,
  effectiveType: string,
  downlinkMbps: number | null,
  carrierLabel?: string
): string {
  const typeClean = networkType.trim();
  const effClean = effectiveType.trim().toUpperCase();
  const parts: string[] = [];
  if (carrierLabel && carrierLabel.trim()) {
    parts.push(carrierLabel.trim());
  }
  if (typeClean && typeClean !== 'unknown') {
    parts.push(typeClean.charAt(0).toUpperCase() + typeClean.slice(1));
  }
  if (effClean && effClean !== 'UNKNOWN') {
    parts.push(effClean);
  }
  let base = parts.join(' · ');
  if (!base) return 'Unavailable';
  if (typeof downlinkMbps === 'number' && downlinkMbps > 0) {
    base = `${base} (${downlinkMbps} Mbps)`;
  }
  return base;
}

function getVercelLocationLabel(req: Request): string {
  const rawCity = req.headers['x-vercel-ip-city'];
  const rawRegion = req.headers['x-vercel-ip-country-region'];
  const rawCountry = req.headers['x-vercel-ip-country'];
  const decode = (v: string | string[] | undefined): string => {
    if (!v) return '';
    const s = Array.isArray(v) ? v[0] : v;
    try {
      return decodeURIComponent(s).trim();
    } catch {
      return s.trim();
    }
  };
  const city = decode(rawCity);
  const region = decode(rawRegion);
  const country = decode(rawCountry);
  const parts = [city, region, country].filter(Boolean);
  return parts.join(', ').slice(0, 100);
}

// Transient in-memory IP -> carrier/ISP cache (1 hour TTL). Raw IPs are NEVER written to Firestore.
const carrierCache = new Map<string, { label: string; expiresAt: number }>();

function getClientIp(req: Request): string {
  const xff = req.headers['x-forwarded-for'];
  const raw =
    (typeof xff === 'string' ? xff.split(',')[0] : Array.isArray(xff) ? xff[0] : '') ||
    (typeof req.headers['x-real-ip'] === 'string' ? req.headers['x-real-ip'] : '') ||
    req.socket.remoteAddress ||
    '';
  return raw.trim().replace(/^::ffff:/i, '');
}

function isPrivateOrLocalIp(ip: string): boolean {
  if (!ip || ip === '::1' || ip === 'localhost') return true;
  if (
    ip.startsWith('127.') ||
    ip.startsWith('10.') ||
    ip.startsWith('192.168.') ||
    ip.startsWith('169.254.') ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(ip) ||
    ip.startsWith('fc') ||
    ip.startsWith('fd') ||
    ip.startsWith('fe80:')
  ) {
    return true;
  }
  return false;
}

function normalizeCarrierName(raw: string): string {
  const cleaned = raw.replace(/^AS\d+\s+/i, '').trim();
  if (!cleaned) return '';
  const lower = cleaned.toLowerCase();
  if (lower.includes('reliance jio') || /\bjio\b/.test(lower)) {
    return lower.includes('fiber') || lower.includes('broadband') ? 'JioFiber' : 'Jio';
  }
  if (lower.includes('bharti airtel') || /\bairtel\b/.test(lower)) {
    return lower.includes('broadband') || lower.includes('telemedia') ? 'Airtel Broadband' : 'Airtel';
  }
  if (lower.includes('vodafone idea') || /\bvodafone\b/.test(lower) || /\bidea cellular\b/.test(lower)) {
    return 'Vi';
  }
  if (lower.includes('bsnl') || lower.includes('bharat sanchar')) {
    return 'BSNL';
  }
  if (lower.includes('mtnl') || lower.includes('mahanagar telephone')) {
    return 'MTNL';
  }
  if (lower.includes('act fibernet') || lower.includes('atria convergence')) {
    return 'ACT Fibernet';
  }
  if (lower.includes('hathway')) return 'Hathway';
  if (lower.includes('excitel')) return 'Excitel';
  if (lower.includes('tikona')) return 'Tikona';
  if (lower.includes('you broadband')) return 'YOU Broadband';
  return cleaned.slice(0, 40);
}

async function resolveCarrierFromReq(req: Request): Promise<string> {
  const ip = getClientIp(req);
  if (isPrivateOrLocalIp(ip)) return '';

  const now = Date.now();
  const cached = carrierCache.get(ip);
  if (cached && cached.expiresAt > now) {
    return cached.label;
  }

  let detected = '';
  // Primary: ipwho.is (HTTPS, no key, returns connection.isp/org)
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 1800);
    const res = await fetch(`https://ipwho.is/${encodeURIComponent(ip)}`, { signal: ctrl.signal });
    clearTimeout(timer);
    if (res.ok) {
      const json = (await res.json()) as {
        success?: boolean;
        connection?: { isp?: string; org?: string };
      };
      if (json.success !== false) {
        detected = normalizeCarrierName(json.connection?.isp || json.connection?.org || '');
      }
    }
  } catch {
    // Fall through to secondary provider
  }

  // Fallback: get.geojs.io (HTTPS, free, returns organization_name)
  if (!detected) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 1500);
      const res = await fetch(`https://get.geojs.io/v1/ip/geo/${encodeURIComponent(ip)}.json`, {
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      if (res.ok) {
        const json = (await res.json()) as { organization_name?: string; organization?: string };
        detected = normalizeCarrierName(json.organization_name || json.organization || '');
      }
    } catch {
      // Best-effort only
    }
  }

  if (carrierCache.size > 500) {
    carrierCache.clear();
  }
  carrierCache.set(ip, {
    label: detected,
    expiresAt: now + (detected ? 60 * 60 * 1000 : 10 * 60 * 1000),
  });
  return detected;
}

function sanitizeDownloadFilename(name: string): string {
  const cleaned = path.basename(name).replace(/[^a-zA-Z0-9._-]/g, '_');
  return cleaned || 'app-release.apk';
}

function parseUserAgentLabel(ua: string | undefined): string {
  if (!ua) return 'Unknown device';
  const lower = ua.toLowerCase();

  let os = 'Device';
  if (lower.includes('android')) {
    const verMatch = ua.match(/Android\s+(\d+(?:\.\d+)?)/i);
    os = verMatch ? `Android ${verMatch[1]}` : 'Android';
  } else if (lower.includes('iphone')) {
    const verMatch = ua.match(/OS\s+(\d+[_.]\d+)/i);
    os = verMatch ? `iPhone · iOS ${verMatch[1].replace('_', '.')}` : 'iPhone · iOS';
  } else if (lower.includes('ipad')) {
    os = 'iPad · iPadOS';
  } else if (lower.includes('windows nt 10')) {
    os = 'Windows 10/11';
  } else if (lower.includes('windows')) {
    os = 'Windows';
  } else if (lower.includes('mac os x')) {
    os = 'macOS';
  } else if (lower.includes('linux')) {
    os = 'Linux';
  }

  const browser = lower.includes('edg/')
    ? 'Edge'
    : lower.includes('opr/') || lower.includes('opera')
      ? 'Opera'
      : lower.includes('samsungbrowser')
        ? 'Samsung Internet'
        : lower.includes('chrome/')
          ? 'Chrome'
          : lower.includes('firefox/')
            ? 'Firefox'
            : lower.includes('safari/')
              ? 'Safari'
              : 'Browser';

  const isMobile =
    lower.includes('mobile') || lower.includes('iphone') || lower.includes('android');
  const formFactor = lower.includes('ipad') || lower.includes('tablet')
    ? 'Tablet'
    : isMobile
      ? 'Phone'
      : 'Desktop';

  return `${browser} · ${os} (${formFactor})`;
}

function sanitizeAvatarHtml(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  return trimmed
    .slice(0, 15_000)
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<script[^>]*\/?>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
}

function extractYoutubeKey(url: string): string {
  const trimmed = url.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.replace(/^www\./i, '').toLowerCase();
    if (host === 'youtu.be') {
      return parsed.pathname.slice(1).split('/')[0] || '';
    }
    if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'youtube-nocookie.com') {
      const v = parsed.searchParams.get('v');
      if (v) return v;
      const match = parsed.pathname.match(/\/(?:embed|shorts|live)\/([A-Za-z0-9_-]{6,})/);
      if (match) return match[1];
    }
  } catch {
    // ignore invalid URL
  }
  return '';
}

function formatDeviceLabel(
  ua: string | undefined,
  deviceModel?: string,
  devicePlatform?: string
): string {
  const base = parseUserAgentLabel(ua);
  const cleanModel = (deviceModel || '').trim().slice(0, 60);
  const cleanPlat = (devicePlatform || '').trim().slice(0, 40);
  if (cleanModel) {
    // Avoid duplicating if base already contains model
    if (base.toLowerCase().includes(cleanModel.toLowerCase())) return base;
    return `${cleanModel} · ${cleanPlat ? `${cleanPlat} · ` : ''}${base.split(' · ')[0] || 'Browser'}`;
  }
  // Fallback: extract Android/iOS model token from UA string if unfrozen
  if (ua) {
    const androidModel = ua.match(/Android\s+[^;)]+;\s*([^;)]+?)\s*(?:Build\/|\))/i);
    if (androidModel && androidModel[1] && androidModel[1].trim() !== 'K' && androidModel[1].trim().length >= 2) {
      return `${androidModel[1].trim().slice(0, 40)} · ${base}`;
    }
  }
  return base;
}

function parseCookies(req: Request): Record<string, string> {
  const header = req.headers.cookie;
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

function isHttpsRequest(req: Request): boolean {
  if (req.secure) return true;
  const proto = req.headers['x-forwarded-proto'];
  if (typeof proto === 'string' && proto.split(',')[0].trim() === 'https') {
    return true;
  }
  return false;
}

function setSessionCookie(req: Request, res: Response, token: string, maxAgeDays: number): void {
  const maxAge = Math.max(1, maxAgeDays) * 24 * 60 * 60;
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${maxAge}`,
  ];
  if (isHttpsRequest(req)) {
    // Use SameSite=Lax on Vercel same-origin deploys so Android browsers reliably persist the cookie
    if (IS_VERCEL) {
      parts.push('Secure', 'SameSite=Lax');
    } else {
      parts.push('Secure', 'SameSite=None', 'Partitioned');
    }
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(req: Request, res: Response): void {
  const parts = [`${SESSION_COOKIE}=`, 'Path=/', 'HttpOnly', 'Max-Age=0'];
  if (isHttpsRequest(req)) {
    if (IS_VERCEL) {
      parts.push('Secure', 'SameSite=Lax');
    } else {
      parts.push('Secure', 'SameSite=None', 'Partitioned');
    }
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

interface AuthContext {
  session: SessionRecord;
  meta: MetaState;
  user?: UserRecord;
}

async function getAuthenticatedSession(req: Request): Promise<AuthContext | null> {
  const cookies = parseCookies(req);
  const rawToken = cookies[SESSION_COOKIE];
  if (!rawToken || rawToken.length < 20) return null;

  const digest = hashToken(rawToken);
  const session = await findSessionByTokenHash(digest);
  if (!session) return null;

  if (new Date(session.expiresAt).getTime() <= Date.now()) {
    await deleteSessionById(session.id);
    return null;
  }

  const nowMs = Date.now();
  const lastSeenMs = new Date(session.lastSeenAt || 0).getTime();
  const shouldTouchSession = nowMs - lastSeenMs > 5 * 60 * 1000;

  const meta = await getMeta();
  if (session.role === 'admin') {
    if (!meta.admin || meta.admin.uid !== session.userId) return null;
    if (shouldTouchSession) {
      session.lastSeenAt = new Date(nowMs).toISOString();
      await saveSession(session).catch(() => {});
    }
    return { session, meta };
  }

  const user = await getUserById(session.userId);
  if (!user || user.status !== 'active') return null;
  if (shouldTouchSession) {
    session.lastSeenAt = new Date(nowMs).toISOString();
    await saveSession(session).catch(() => {});
  }
  return { session, meta, user };
}

async function createSession(
  req: Request,
  res: Response,
  role: 'admin' | 'user',
  userId: string,
  days: number,
  deviceModel?: string,
  devicePlatform?: string
): Promise<SessionRecord> {
  const token = crypto.randomBytes(32).toString('base64url');
  const now = new Date();
  const expires = new Date(now.getTime() + days * DAY_MS);
  const record: SessionRecord = {
    id: crypto.randomUUID(),
    tokenHash: hashToken(token),
    role,
    userId,
    createdAt: now.toISOString(),
    expiresAt: expires.toISOString(),
    lastSeenAt: now.toISOString(),
    userAgentLabel: formatDeviceLabel(req.headers['user-agent'], deviceModel, devicePlatform),
  };
  await saveSession(record);
  setSessionCookie(req, res, token, days);
  return record;
}

function isReminderDue(
  lastReminderAt: string | null | undefined,
  snoozedUntil: string | null | undefined,
  referenceStart: string,
  intervalDays: number
): boolean {
  const now = Date.now();
  if (snoozedUntil && new Date(snoozedUntil).getTime() > now) {
    return false;
  }
  if (!lastReminderAt) {
    if (lastReminderAt === null) return true;
    const elapsed = now - new Date(referenceStart).getTime();
    return elapsed >= Math.max(1, intervalDays) * DAY_MS;
  }
  const elapsed = now - new Date(lastReminderAt).getTime();
  return elapsed >= Math.max(1, intervalDays) * DAY_MS;
}

function isPasscodeTakenInData(
  admin: AdminRecord | null,
  users: UserRecord[],
  passcode: string,
  excludeUserId?: string,
  excludeAdmin = false
): boolean {
  if (!excludeAdmin && admin?.passwordHash && admin?.passwordSalt) {
    if (verifyPassword(passcode, admin.passwordHash, admin.passwordSalt)) {
      return true;
    }
  }
  for (const user of users) {
    if (excludeUserId && user.id === excludeUserId) continue;
    if (verifyPassword(passcode, user.passwordHash, user.passwordSalt)) {
      return true;
    }
  }
  return false;
}

function canUserAccessFile(file: FileRecord, userId: string): boolean {
  if (file.accessMode === 'only_selected') {
    return file.allowedUserIds.includes(userId);
  }
  return !file.hiddenFromUserIds.includes(userId);
}

function canUserAccessAvatar(avatar: AvatarRecord, userId: string): boolean {
  if (avatar.accessMode === 'only_selected') {
    return avatar.allowedUserIds.includes(userId);
  }
  return !avatar.hiddenFromUserIds.includes(userId);
}

function serializeAvatar(avatar: AvatarRecord) {
  return {
    id: avatar.id,
    label: avatar.label,
    imageUrl: avatar.imageUrl,
    customHtml: avatar.customHtml || '',
    kind: avatar.kind === 'frame' ? 'frame' : 'pic',
    accessMode: avatar.accessMode,
    hiddenFromUserIds: avatar.hiddenFromUserIds,
    allowedUserIds: avatar.allowedUserIds,
    createdAt: avatar.createdAt,
    updatedAt: avatar.updatedAt,
  };
}

function parseMediaLinks(raw: unknown): MediaDownloadLink[] {
  let list: unknown = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    try {
      list = JSON.parse(trimmed);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(list)) return [];
  const out: MediaDownloadLink[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const url = typeof obj.url === 'string' ? obj.url.trim() : '';
    if (!url || !isSafeHttpUrl(url)) continue;
    const label =
      typeof obj.label === 'string' && obj.label.trim()
        ? obj.label.trim().slice(0, 80)
        : 'Download';
    const link: MediaDownloadLink = {
      id:
        typeof obj.id === 'string' && obj.id.trim()
          ? obj.id.trim().slice(0, 60)
          : crypto.randomUUID(),
      label,
      url: url.slice(0, 600),
    };
    if (typeof obj.quality === 'string' && obj.quality.trim()) {
      link.quality = obj.quality.trim().slice(0, 30);
    }
    if (typeof obj.part === 'string' && obj.part.trim()) {
      link.part = obj.part.trim().slice(0, 40);
    }
    if (typeof obj.season === 'number' && Number.isFinite(obj.season) && obj.season >= 0) {
      link.season = Math.floor(obj.season);
    }
    if (typeof obj.episode === 'number' && Number.isFinite(obj.episode) && obj.episode >= 0) {
      link.episode = Math.floor(obj.episode);
    }
    out.push(link);
    if (out.length >= 200) break;
  }
  return out;
}

function buildSettingsResponse(meta: MetaState) {
  const key = (meta.tmdbApiKey || '').trim();
  return {
    ...meta.settings,
    tmdbConfigured: key.length > 0,
    tmdbKeyHint: key.length >= 6 ? `••••${key.slice(-4)}` : key.length > 0 ? '••••' : '',
  };
}

function serializeFile(file: FileRecord) {
  return {
    id: file.id,
    fileType: file.fileType || 'apk',
    name: file.name,
    version: file.version,
    category: file.category,
    description: file.description,
    iconUrl: file.iconUrl,
    externalUrl: file.externalUrl,
    mediaLinks: Array.isArray(file.mediaLinks) ? file.mediaLinks : [],
    tmdbId: typeof file.tmdbId === 'number' ? file.tmdbId : null,
    releaseYear: file.releaseYear || '',
    rating: typeof file.rating === 'number' ? file.rating : null,
    runtime: file.runtime || '',
    language: file.language || '',
    tagline: file.tagline || '',
    mediaStatus: file.mediaStatus || '',
    trailerUrl: file.trailerUrl || '',
    trailerKey: file.trailerKey || '',
    cast: Array.isArray(file.cast) ? file.cast : [],
    directFileName: file.directFileName,
    directFileSize: file.directFileSize,
    hasDirectFile: Boolean(file.storedFileName),
    accessMode: file.accessMode,
    hiddenFromUserIds: file.hiddenFromUserIds,
    allowedUserIds: file.allowedUserIds,
    viewCount: typeof file.viewCount === 'number' ? file.viewCount : 0,
    downloadCount: file.downloadCount,
    publishedAt: file.publishedAt,
    updatedAt: file.updatedAt,
  };
}

function computeIsUserOnline(user: UserRecord): boolean {
  if (!user.lastOnlineAt) return false;
  const openMs = new Date(user.lastOnlineAt).getTime();
  if (!Number.isFinite(openMs)) return false;
  if (Date.now() - openMs > ONLINE_WINDOW_MS) return false;
  if (user.lastClosedAt) {
    const closeMs = new Date(user.lastClosedAt).getTime();
    if (Number.isFinite(closeMs) && closeMs >= openMs) return false;
  }
  return true;
}

function serializeUserForAdmin(user: UserRecord, activeSessions: SessionRecord[]) {
  const activeSessionCount = activeSessions.filter(
    (s) => s.role === 'user' && s.userId === user.id
  ).length;
  return {
    id: user.id,
    name: user.name,
    username: user.username,
    realIdentity: user.realIdentity,
    note: user.note,
    greetingNote: user.greetingNote,
    descriptionPublic: user.descriptionPublic !== false,
    avatarColor: user.avatarColor,
    avatarUrl: user.avatarUrl || '',
    avatarHtml: user.avatarHtml || '',
    avatarFrameHtml: user.avatarFrameHtml || '',
    status: user.status,
    createdAt: user.createdAt,
    passwordUpdatedAt: user.passwordUpdatedAt,
    lastLoginAt: user.lastLoginAt,
    lastReminderAt: user.lastReminderAt,
    totalDownloads: user.totalDownloads,
    activeSessionCount,
    lastOnlineAt: user.lastOnlineAt || null,
    lastClosedAt: user.lastClosedAt || null,
    isOnline: computeIsUserOnline(user),
    lastBatteryPercent: user.lastBatteryPercent ?? null,
    lastBatteryCharging: user.lastBatteryCharging ?? null,
    lastNetworkLabel: user.lastNetworkLabel || '',
    lastCarrierLabel: user.lastCarrierLabel || '',
    lastLocationLabel: user.lastLocationLabel || '',
    lastDeviceLabel: user.lastDeviceLabel || '',
    lastDeviceModel: user.lastDeviceModel || '',
    searchCount: user.searchCount || 0,
    clickCount: user.clickCount || 0,
    recentSearches: Array.isArray(user.recentSearches) ? user.recentSearches.slice(0, 5) : [],
  };
}

async function buildAdminDashboard(meta: MetaState) {
  const [users, files, avatars, userRequests, notifications, signupRequests, allSessions, activityLogs] = await Promise.all([
    listUsers(),
    listFiles(),
    listAvatars(),
    listUserRequests(),
    listNotifications(),
    listSignupRequests(),
    listSessions(),
    listActivityLogs(80),
  ]);

  const now = Date.now();
  const activeSessions = allSessions.filter((s) => new Date(s.expiresAt).getTime() > now);
  if (activeSessions.length !== allSessions.length) {
    await deleteSessionsMatching((s) => new Date(s.expiresAt).getTime() <= now).catch(() => {});
  }

  const activeUsers = users.filter((u) => u.status === 'active').length;
  const pendingRequests = signupRequests.filter((r) => r.status === 'pending').length;
  const pendingMemberRequests = userRequests.filter((r) => r.status === 'pending').length;
  const totalDownloads = files.reduce((sum, f) => sum + (f.downloadCount || 0), 0);
  const sessions = activeSessions.map((s) => ({
    id: s.id,
    role: s.role,
    userId: s.userId,
    userName:
      s.role === 'admin'
        ? `${meta.admin?.name || 'Admin'} (Owner)`
        : users.find((u) => u.id === s.userId)?.name || 'Deleted User',
    createdAt: s.createdAt,
    expiresAt: s.expiresAt,
    lastSeenAt: s.lastSeenAt,
    userAgentLabel: s.userAgentLabel,
  }));

  return {
    settings: meta.settings,
    admin: meta.admin
      ? {
          uid: meta.admin.uid,
          email: meta.admin.email,
          name: meta.admin.name,
          picture: meta.admin.picture,
          lockedAt: meta.admin.lockedAt,
          hasPasscode: Boolean(meta.admin.passwordHash),
        }
      : null,
    users: users.map((u) => serializeUserForAdmin(u, activeSessions)),
    files: files.map(serializeFile),
    avatars: avatars.map(serializeAvatar),
    userRequests,
    notifications,
    signupRequests,
    sessions,
    activityLogs,
    stats: {
      activeUsers,
      totalUsers: users.length,
      publishedFiles: files.length,
      pendingRequests,
      pendingMemberRequests,
      totalDownloads,
      activeSessions: sessions.length,
    },
  };
}

function deleteFileSafely(dir: string, filename: string): void {
  if (!filename || IS_VERCEL || USE_FIRESTORE) return;
  const resolved = path.resolve(dir, path.basename(filename));
  if (!resolved.startsWith(dir + path.sep)) return;
  try {
    if (fs.existsSync(resolved)) {
      fs.unlinkSync(resolved);
    }
  } catch (err) {
    console.error('Failed to delete file:', err);
  }
}

// Simple in-memory rate limiter for passcode login
const loginAttempts = new Map<string, { count: number; resetAt: number }>();
function checkLoginRateLimit(ip: string): boolean {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry || now > entry.resetAt) return true;
  return entry.count < 12;
}
function recordLoginFailure(ip: string): void {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry || now > entry.resetAt) {
    loginAttempts.set(ip, { count: 1, resetAt: now + 5 * 60 * 1000 });
  } else {
    entry.count += 1;
  }
}
function clearLoginFailures(ip: string): void {
  loginAttempts.delete(ip);
}

const allowedApkExts = new Set(['.apk', '.xapk', '.apks', '.zip', '.aab']);
const allowedIconExts = new Set(['.png', '.jpg', '.jpeg', '.webp']);

function extToMime(ext: string): string {
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.webp') return 'image/webp';
  return 'image/png';
}

const uploadMiddleware = multer({
  storage: USE_FIRESTORE || IS_VERCEL
    ? multer.memoryStorage()
    : multer.diskStorage({
        destination: (_req, file, cb) => {
          cb(null, file.fieldname === 'iconFile' ? UPLOAD_ICON_DIR : UPLOAD_APK_DIR);
        },
        filename: (_req, file, cb) => {
          const ext = path.extname(file.originalname || '').toLowerCase();
          if (file.fieldname === 'iconFile') {
            cb(null, `${crypto.randomUUID()}${allowedIconExts.has(ext) ? ext : '.png'}`);
          } else {
            cb(null, `${crypto.randomUUID()}${allowedApkExts.has(ext) ? ext : '.apk'}`);
          }
        },
      }),
  limits: {
    fileSize: USE_FIRESTORE || IS_VERCEL ? 4 * 1024 * 1024 : 150 * 1024 * 1024,
    files: 2,
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (file.fieldname === 'iconFile') {
      if (!allowedIconExts.has(ext)) {
        cb(new Error('Icon must be a PNG, JPG, or WebP image.'));
        return;
      }
      cb(null, true);
      return;
    }
    if (file.fieldname === 'apkFile') {
      if (IS_VERCEL) {
        cb(
          new Error(
            'Direct APK uploads are disabled on Vercel. Upload your APK to Google Drive, GitHub Releases, or Telegram and paste the link in Download Link.'
          )
        );
        return;
      }
      if (!allowedApkExts.has(ext)) {
        cb(new Error('Only .apk, .xapk, .apks, .aab, or .zip package files are allowed.'));
        return;
      }
      cb(null, true);
      return;
    }
    cb(new Error('Unexpected upload field.'));
  },
});

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));

// Baseline security headers
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// Ensure Vercel has Firestore credentials configured before handling API calls
app.use('/api', (_req, res, next) => {
  if (IS_VERCEL && !firestoreDb) {
    res.status(503).json({
      error:
        'Firestore is not configured yet. Add FIREBASE_SERVICE_ACCOUNT_JSON in Vercel Project Settings → Environment Variables and redeploy.',
    });
    return;
  }
  next();
});

// CSRF protection on state-changing API routes
function verifyCsrf(req: Request, res: Response, next: NextFunction): void {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    next();
    return;
  }
  if (req.headers['x-requested-with'] === 'KeystoneVault') {
    next();
    return;
  }
  const origin = req.headers.origin;
  const host = (req.headers['x-forwarded-host'] || req.headers.host || '')
    .toString()
    .split(',')[0]
    .trim();
  if (origin && host) {
    try {
      if (new URL(origin).host === host) {
        next();
        return;
      }
    } catch {
      // fall through
    }
  }
  res.status(403).json({ error: 'Invalid request origin.' });
}

app.use('/api', verifyCsrf);

// Wrap async route handlers safely
type AsyncHandler = (req: Request, res: Response, next: NextFunction) => Promise<void>;
const wrap = (fn: AsyncHandler) => (req: Request, res: Response, next: NextFunction) => {
  fn(req, res, next).catch(next);
};

function requireAuth(req: Request, res: Response, next: NextFunction): void {
  getAuthenticatedSession(req)
    .then((auth) => {
      if (!auth) {
        res.status(401).json({ error: 'Your session expired or you are not signed in.' });
        return;
      }
      (req as Request & { vaultAuth?: AuthContext }).vaultAuth = auth;
      next();
    })
    .catch(next);
}

function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  getAuthenticatedSession(req)
    .then((auth) => {
      if (!auth || auth.session.role !== 'admin') {
        res.status(403).json({ error: 'Admin access required.' });
        return;
      }
      (req as Request & { vaultAuth?: AuthContext }).vaultAuth = auth;
      next();
    })
    .catch(next);
}

function getReqAuth(req: Request): AuthContext {
  return (req as Request & { vaultAuth: AuthContext }).vaultAuth;
}

// Public vault metadata
app.get(
  '/api/public/config',
  wrap(async (_req, res) => {
    const meta = await getMeta();
    res.json({
      vaultName: meta.settings.vaultName,
      welcomeSubtitle: meta.settings.welcomeSubtitle,
      signupNotice: meta.settings.signupNotice,
      allowSignups: meta.settings.allowSignups,
      adminLocked: Boolean(meta.admin),
    });
  })
);

// Safe local icon serving (for local dev disk uploads only)
app.get('/api/icons/:filename', (req, res) => {
  if (IS_VERCEL) {
    res.status(404).json({ error: 'Icon not found.' });
    return;
  }
  const filename = path.basename(req.params.filename || '');
  if (!/^[a-f0-9-]+\.(png|jpg|jpeg|webp)$/i.test(filename)) {
    res.status(400).json({ error: 'Invalid icon name.' });
    return;
  }
  const resolved = path.resolve(UPLOAD_ICON_DIR, filename);
  if (!resolved.startsWith(UPLOAD_ICON_DIR + path.sep) || !fs.existsSync(resolved)) {
    res.status(404).json({ error: 'Icon not found.' });
    return;
  }
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.sendFile(resolved);
});

// Current session
app.get(
  '/api/auth/me',
  wrap(async (req, res) => {
    const auth = await getAuthenticatedSession(req);
    if (!auth) {
      res.json({ authenticated: false, session: null });
      return;
    }
    const { session, meta, user } = auth;
    if (session.role === 'admin' && meta.admin) {
      const reminderDue = meta.admin.passwordHash
        ? isReminderDue(
            meta.admin.lastReminderAt,
            null,
            meta.admin.passwordUpdatedAt || meta.admin.lockedAt,
            meta.settings.reminderIntervalDays
          )
        : false;
      res.json({
        authenticated: true,
        session: {
          role: 'admin',
          userId: meta.admin.uid,
          name: meta.admin.name,
          email: meta.admin.email,
          picture: meta.admin.picture,
          sessionStartedAt: session.createdAt,
          sessionExpiresAt: session.expiresAt,
          reminderDue,
          reminderIntervalDays: meta.settings.reminderIntervalDays,
          lastReminderAt: meta.admin.lastReminderAt || null,
          hasPassword: Boolean(meta.admin.passwordHash),
          adminLockedAt: meta.admin.lockedAt,
        },
      });
      return;
    }
    if (user) {
      const reminderDue = isReminderDue(
        user.lastReminderAt,
        user.reminderSnoozedUntil,
        user.lastLoginAt || user.createdAt,
        meta.settings.reminderIntervalDays
      );
      res.json({
        authenticated: true,
        session: {
          role: 'user',
          userId: user.id,
          name: user.name,
          username: user.username,
          avatarColor: user.avatarColor,
          avatarUrl: user.avatarUrl || '',
          avatarHtml: user.avatarHtml || '',
          avatarFrameHtml: user.avatarFrameHtml || '',
          savedAvatars: Array.isArray(user.savedAvatars) ? user.savedAvatars : [],
          greetingNote: user.greetingNote,
          descriptionPublic: user.descriptionPublic !== false,
          sessionStartedAt: session.createdAt,
          sessionExpiresAt: session.expiresAt,
          reminderDue,
          reminderIntervalDays: meta.settings.reminderIntervalDays,
          lastReminderAt: user.lastReminderAt,
          hasPassword: true,
        },
      });
      return;
    }
    res.json({ authenticated: false, session: null });
  })
);

// Admin Google Sign-In
app.post(
  '/api/auth/admin-login',
  wrap(async (req, res) => {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token) {
      res.status(401).json({ error: 'Missing Google ID token.' });
      return;
    }

    let decoded;
    try {
      decoded = await adminAuth.verifyIdToken(token);
    } catch (err) {
      console.error('Admin token verification failed:', err);
      res.status(401).json({ error: 'Could not verify Google sign-in token. Please try again.' });
      return;
    }

    if (!decoded.email || decoded.email_verified !== true) {
      res.status(403).json({ error: 'A verified Google email account is required.' });
      return;
    }

    const meta = await getMeta();
    if (!meta.admin) {
      meta.admin = {
        uid: decoded.uid,
        email: decoded.email,
        name: decoded.name || decoded.email.split('@')[0] || 'Vault Admin',
        picture: typeof decoded.picture === 'string' ? decoded.picture : '',
        lockedAt: new Date().toISOString(),
        lastReminderAt: new Date().toISOString(),
      };
      await saveMeta(meta);
      await addActivity(
        'security',
        meta.admin.name,
        `Locked server admin ownership to ${meta.admin.email}.`
      );
    } else if (meta.admin.uid !== decoded.uid) {
      await addActivity('security', decoded.email, 'Blocked unauthorized Google admin sign-in attempt.');
      res.status(403).json({
        error: 'Admin access is already permanently locked to the original Google owner.',
      });
      return;
    } else {
      if (decoded.picture && !meta.admin.picture) {
        meta.admin.picture = decoded.picture;
        await saveMeta(meta);
      }
      await addActivity('auth', meta.admin.name, 'Admin signed in via Google.');
    }

    await createSession(req, res, 'admin', meta.admin.uid, meta.settings.defaultSessionDays || 7);

    res.json({
      ok: true,
      lockedJustNow: meta.admin.uid === decoded.uid,
      admin: {
        uid: meta.admin.uid,
        email: meta.admin.email,
        name: meta.admin.name,
        picture: meta.admin.picture,
        lockedAt: meta.admin.lockedAt,
      },
    });
  })
);

// VIP Passcode Login
app.post(
  '/api/auth/passcode-login',
  wrap(async (req, res) => {
    const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown')
      .toString()
      .split(',')[0]
      .trim();
    if (!checkLoginRateLimit(ip)) {
      res.status(429).json({ error: 'Too many attempts. Please wait a few minutes and try again.' });
      return;
    }

    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    const deviceModel = typeof req.body?.deviceModel === 'string' ? req.body.deviceModel.trim().slice(0, 60) : '';
    const devicePlatform = typeof req.body?.devicePlatform === 'string' ? req.body.devicePlatform.trim().slice(0, 40) : '';
    if (!passcode || passcode.length < 3 || passcode.length > 128) {
      res.status(400).json({ error: 'Please enter a valid access passcode.' });
      return;
    }

    const [meta, users] = await Promise.all([getMeta(), listUsers()]);

    if (
      meta.admin?.passwordHash &&
      meta.admin?.passwordSalt &&
      verifyPassword(passcode, meta.admin.passwordHash, meta.admin.passwordSalt)
    ) {
      clearLoginFailures(ip);
      await createSession(req, res, 'admin', meta.admin.uid, meta.settings.defaultSessionDays || 7, deviceModel, devicePlatform);
      await addActivity('auth', meta.admin.name, 'Admin signed in with master passcode.');
      res.json({ ok: true, role: 'admin' });
      return;
    }

    const matchedUser = users.find((u) => verifyPassword(passcode, u.passwordHash, u.passwordSalt));
    if (!matchedUser) {
      recordLoginFailure(ip);
      await addActivity('security', 'Visitor', 'Failed passcode login attempt.');
      res.status(401).json({ error: 'Incorrect passcode. Not a VIP member yet? Request access below.' });
      return;
    }

    if (matchedUser.status !== 'active') {
      res.status(403).json({ error: 'Your VIP access is currently suspended by the admin.' });
      return;
    }

    clearLoginFailures(ip);
    const nowIso = new Date().toISOString();
    matchedUser.lastLoginAt = nowIso;
    matchedUser.lastDeviceLabel = formatDeviceLabel(req.headers['user-agent'], deviceModel, devicePlatform);
    if (deviceModel) {
      matchedUser.lastDeviceModel = deviceModel;
    }
    if (!matchedUser.lastReminderAt) {
      matchedUser.lastReminderAt = nowIso;
    }
    const sessionDays = Math.max(1, meta.settings.defaultSessionDays || 7);
    await Promise.all([
      saveUser(matchedUser),
      createSession(req, res, 'user', matchedUser.id, sessionDays, deviceModel, devicePlatform),
      addActivity('auth', matchedUser.name, `Signed in on ${matchedUser.lastDeviceLabel}.`),
    ]);

    res.json({ ok: true, role: 'user', name: matchedUser.name });
  })
);

// Logout
app.post(
  '/api/auth/logout',
  wrap(async (req, res) => {
    const cookies = parseCookies(req);
    const rawToken = cookies[SESSION_COOKIE];
    if (rawToken) {
      const digest = hashToken(rawToken);
      await deleteSessionsMatching((s) => s.tokenHash === digest);
    }
    clearSessionCookie(req, res);
    res.json({ ok: true });
  })
);

// Public Signup Request
app.post(
  '/api/signup-requests',
  wrap(async (req, res) => {
    const meta = await getMeta();
    if (!meta.settings.allowSignups) {
      res.status(403).json({ error: 'New VIP signup requests are currently closed.' });
      return;
    }
    const realName = typeof req.body?.realName === 'string' ? req.body.realName.trim() : '';
    const contact = typeof req.body?.contact === 'string' ? req.body.contact.trim() : '';
    const note = typeof req.body?.note === 'string' ? req.body.note.trim() : '';

    if (realName.length < 2 || realName.length > 100) {
      res.status(400).json({ error: 'Please provide your real full name (2–100 characters).' });
      return;
    }
    if (contact.length < 3 || contact.length > 120) {
      res.status(400).json({ error: 'Please provide a valid email, phone, or social handle.' });
      return;
    }
    if (note.length > 400) {
      res.status(400).json({ error: 'Note must be 400 characters or fewer.' });
      return;
    }

    const record: SignupRequestRecord = {
      id: crypto.randomUUID(),
      realName,
      contact,
      note,
      status: 'pending',
      adminNote: '',
      createdAt: new Date().toISOString(),
      reviewedAt: null,
      assignedUserId: null,
    };

    await Promise.all([
      saveSignupRequest(record),
      addActivity('signup', realName, `Submitted VIP access request (${contact}).`),
    ]);

    res.status(201).json({ ok: true, id: record.id });
  })
);

// Authenticated user vault file list
app.get(
  '/api/vault/files',
  requireAuth,
  wrap(async (req, res) => {
    const { session, user } = getReqAuth(req);
    const allFiles = await listFiles();
    const files =
      session.role === 'admin'
        ? allFiles.map(serializeFile)
        : allFiles
            .filter((file) => user && canUserAccessFile(file, user.id))
            .map((file) => ({
              id: file.id,
              fileType: file.fileType || 'apk',
              name: file.name,
              version: file.version,
              category: file.category,
              description: file.description,
              iconUrl: file.iconUrl,
              externalUrl: file.externalUrl,
              mediaLinks: Array.isArray(file.mediaLinks) ? file.mediaLinks : [],
              tmdbId: typeof file.tmdbId === 'number' ? file.tmdbId : null,
              releaseYear: file.releaseYear || '',
              rating: typeof file.rating === 'number' ? file.rating : null,
              runtime: file.runtime || '',
              language: file.language || '',
              tagline: file.tagline || '',
              mediaStatus: file.mediaStatus || '',
              trailerUrl: file.trailerUrl || '',
              trailerKey: file.trailerKey || '',
              cast: Array.isArray(file.cast) ? file.cast : [],
              directFileName: file.directFileName,
              directFileSize: file.directFileSize,
              hasDirectFile: Boolean(file.storedFileName),
              viewCount: typeof file.viewCount === 'number' ? file.viewCount : 0,
              downloadCount: file.downloadCount,
              publishedAt: file.publishedAt,
              updatedAt: file.updatedAt,
            }));
    res.json({ files });
  })
);

// Visible profile pictures for the signed-in user (or all for admin)
app.get(
  '/api/avatars',
  requireAuth,
  wrap(async (req, res) => {
    const { session, user } = getReqAuth(req);
    const allAvatars = await listAvatars();
    const avatars =
      session.role === 'admin'
        ? allAvatars.map(serializeAvatar)
        : allAvatars
            .filter((avatar) => user && canUserAccessAvatar(avatar, user.id))
            .map(serializeAvatar);
    res.json({ avatars });
  })
);

const ALLOWED_TELEMETRY_TYPES = new Set<TelemetryEventType>([
  'page_open',
  'page_close',
  'heartbeat',
  'search',
  'click',
  'download',
  'category',
  'profile',
  'checkin',
]);

// Track VIP user telemetry (searches, site open/close, heartbeat, clicks, battery %, network + IP carrier/ISP)
app.post(
  '/api/telemetry',
  requireAuth,
  wrap(async (req, res) => {
    const { session, user } = getReqAuth(req);
    // Focus metrics on VIP users; return ok silently for admin browsing
    if (session.role !== 'user' || !user) {
      res.json({ ok: true, skipped: true });
      return;
    }

    const body = req.body || {};
    const rawType = typeof body.type === 'string' ? body.type.trim() : '';
    if (!ALLOWED_TELEMETRY_TYPES.has(rawType as TelemetryEventType)) {
      res.status(400).json({ error: 'Invalid telemetry event type.' });
      return;
    }
    const type = rawType as TelemetryEventType;
    const label =
      typeof body.label === 'string' && body.label.trim()
        ? body.label.trim().slice(0, 140)
        : type;
    const query =
      typeof body.query === 'string' && body.query.trim()
        ? body.query.trim().slice(0, 120)
        : '';
    const targetId =
      typeof body.targetId === 'string' && body.targetId.trim()
        ? body.targetId.trim().slice(0, 80)
        : '';

    const rawBat = body.batteryPercent;
    const batteryPercent =
      typeof rawBat === 'number' && Number.isFinite(rawBat)
        ? Math.round(Math.max(0, Math.min(100, rawBat)))
        : null;
    const batteryCharging =
      typeof body.batteryCharging === 'boolean' ? body.batteryCharging : null;
    const networkType = typeof body.networkType === 'string' ? body.networkType.trim().slice(0, 30) : '';
    const effectiveType =
      typeof body.effectiveType === 'string' ? body.effectiveType.trim().slice(0, 20) : '';
    const downlinkMbps =
      typeof body.downlinkMbps === 'number' && Number.isFinite(body.downlinkMbps)
        ? Math.round(Math.max(0, body.downlinkMbps) * 10) / 10
        : null;
    const rttMs =
      typeof body.rttMs === 'number' && Number.isFinite(body.rttMs)
        ? Math.round(Math.max(0, body.rttMs))
        : null;
    const deviceModel =
      typeof body.deviceModel === 'string' ? body.deviceModel.trim().slice(0, 60) : '';
    const devicePlatform =
      typeof body.devicePlatform === 'string' ? body.devicePlatform.trim().slice(0, 40) : '';

    const locationLabel = getVercelLocationLabel(req);
    // Keep page_close ultra-fast by reusing last known carrier; resolve fresh (cached 1h) on active events
    const carrierLabel =
      type === 'page_close' ? user.lastCarrierLabel || '' : await resolveCarrierFromReq(req);
    const userAgentLabel = formatDeviceLabel(
      req.headers['user-agent'],
      deviceModel,
      devicePlatform
    );
    const nowIso = new Date().toISOString();

    // Update lightweight summary on the user doc so dashboard renders with zero extra collection scans
    if (type === 'page_close') {
      user.lastClosedAt = nowIso;
    } else {
      user.lastOnlineAt = nowIso;
      user.lastClosedAt = null;
    }
    if (batteryPercent !== null) {
      user.lastBatteryPercent = batteryPercent;
      user.lastBatteryCharging = batteryCharging;
    }
    if (carrierLabel) {
      user.lastCarrierLabel = carrierLabel;
    }
    if (userAgentLabel) {
      user.lastDeviceLabel = userAgentLabel;
    }
    if (deviceModel) {
      user.lastDeviceModel = deviceModel;
    }
    // Backfill real phone model into the active session record if login happened before Client Hints arrived
    if (deviceModel && session.userAgentLabel && !session.userAgentLabel.toLowerCase().includes(deviceModel.toLowerCase())) {
      session.userAgentLabel = userAgentLabel;
      await saveSession(session).catch(() => {});
    }
    const netLabel = formatNetworkLabel(
      networkType,
      effectiveType,
      downlinkMbps,
      carrierLabel || user.lastCarrierLabel || ''
    );
    if (netLabel !== 'Unavailable') {
      user.lastNetworkLabel = netLabel;
    }
    if (locationLabel) {
      user.lastLocationLabel = locationLabel;
    }

    // Heartbeat only refreshes live online status, battery, and network — avoids noisy timeline entries
    if (type === 'heartbeat') {
      await saveUser(user);
      res.json({ ok: true });
      return;
    }

    if (type === 'search' && query) {
      user.searchCount = (user.searchCount || 0) + 1;
      const existing = Array.isArray(user.recentSearches) ? user.recentSearches : [];
      const deduped = [query, ...existing.filter((q) => q.toLowerCase() !== query.toLowerCase())];
      user.recentSearches = deduped.slice(0, 5);
    } else if (type === 'click' || type === 'download' || type === 'category') {
      user.clickCount = (user.clickCount || 0) + 1;
    }

    const record: TelemetryRecord = {
      id: `${Date.now().toString(36)}-${crypto.randomBytes(5).toString('hex')}`,
      userId: user.id,
      userName: user.name,
      type,
      label,
      ...(query ? { query } : {}),
      ...(targetId ? { targetId } : {}),
      batteryPercent,
      batteryCharging,
      networkType,
      effectiveType,
      downlinkMbps,
      rttMs,
      ...(carrierLabel ? { carrierLabel } : {}),
      ...(deviceModel ? { deviceModel } : {}),
      locationLabel,
      userAgentLabel,
      createdAt: nowIso,
    };

    await Promise.all([addTelemetryEvent(record), saveUser(user)]);
    res.json({ ok: true });
  })
);

// Authenticated direct APK download (local dev disk only)
app.get(
  '/api/files/:id/download',
  requireAuth,
  wrap(async (req, res) => {
    const { session, meta, user } = getReqAuth(req);
    const file = await getFileById(req.params.id);
    if (!file) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }
    if (session.role !== 'admin' && (!user || !canUserAccessFile(file, user.id))) {
      res.status(403).json({ error: 'You do not have access to this file.' });
      return;
    }
    if (!file.storedFileName || IS_VERCEL || USE_FIRESTORE) {
      res.status(404).json({ error: 'No direct APK file is hosted on this server. Use the download link instead.' });
      return;
    }
    const resolved = path.resolve(UPLOAD_APK_DIR, path.basename(file.storedFileName));
    if (!resolved.startsWith(UPLOAD_APK_DIR + path.sep) || !fs.existsSync(resolved)) {
      res.status(404).json({ error: 'Stored APK file could not be found.' });
      return;
    }

    await incrementDownloadCounters(file, user);
    await addActivity(
      'file',
      user?.name || meta.admin?.name || 'Admin',
      `Downloaded ${file.name} (${file.directFileName}).`
    );

    const downloadName = sanitizeDownloadFilename(file.directFileName || `${file.name}.apk`);
    res.setHeader('Content-Disposition', `attachment; filename="${downloadName}"`);
    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.sendFile(resolved);
  })
);

// Track external link download count
app.post(
  '/api/files/:id/track-external',
  requireAuth,
  wrap(async (req, res) => {
    const { session, user } = getReqAuth(req);
    const file = await getFileById(req.params.id);
    if (!file || !file.externalUrl) {
      res.status(404).json({ error: 'External link not found.' });
      return;
    }
    if (session.role !== 'admin' && (!user || !canUserAccessFile(file, user.id))) {
      res.status(403).json({ error: 'You do not have access to this file.' });
      return;
    }
    const nextCount = await incrementDownloadCounters(file, user);
    if (user) {
      await addActivity('file', user.name, `Opened external download for ${file.name}.`);
    }
    res.json({ ok: true, downloadCount: nextCount });
  })
);

// Track file detail view count (counts VIP user views; admin previews don't inflate count)
app.post(
  '/api/files/:id/view',
  requireAuth,
  wrap(async (req, res) => {
    const { session, user } = getReqAuth(req);
    const file = await getFileById(req.params.id);
    if (!file) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }
    if (session.role !== 'admin' && (!user || !canUserAccessFile(file, user.id))) {
      res.status(403).json({ error: 'You do not have access to this file.' });
      return;
    }
    if (session.role === 'admin') {
      res.json({ ok: true, viewCount: file.viewCount || 0 });
      return;
    }
    const nextCount = await incrementFileViewCount(file);
    res.json({ ok: true, viewCount: nextCount });
  })
);

// Profile update
app.put(
  '/api/profile',
  requireAuth,
  wrap(async (req, res) => {
    const { session, meta, user } = getReqAuth(req);
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const greetingNote = typeof req.body?.greetingNote === 'string' ? req.body.greetingNote.trim() : '';
    const avatarColor = typeof req.body?.avatarColor === 'string' ? req.body.avatarColor.trim() : '';

    if (name.length < 2 || name.length > 80) {
      res.status(400).json({ error: 'Name must be between 2 and 80 characters.' });
      return;
    }

    if (session.role === 'admin' && meta.admin) {
      meta.admin.name = name;
      await Promise.all([saveMeta(meta), addActivity('auth', name, 'Admin updated display profile.')]);
      res.json({ ok: true, name });
      return;
    }

    if (user) {
      user.name = name;
      if (greetingNote.length <= 160) user.greetingNote = greetingNote;
      if (typeof req.body?.descriptionPublic === 'boolean') {
        user.descriptionPublic = req.body.descriptionPublic;
      }
      if (/^#[0-9a-fA-F]{6}$/.test(avatarColor)) user.avatarColor = avatarColor;
      if (typeof req.body?.avatarUrl === 'string') {
        const nextAvatarUrl = req.body.avatarUrl.trim();
        if (!nextAvatarUrl) {
          user.avatarUrl = '';
        } else if (!isSafeAvatarUrl(nextAvatarUrl)) {
          res.status(400).json({ error: 'Avatar image must be a valid PNG/JPG/WebP image or https:// URL.' });
          return;
        } else {
          user.avatarUrl = nextAvatarUrl;
        }
      }
      if (typeof req.body?.avatarHtml === 'string') {
        user.avatarHtml = sanitizeAvatarHtml(req.body.avatarHtml);
      }
      if (typeof req.body?.avatarFrameHtml === 'string') {
        user.avatarFrameHtml = sanitizeAvatarHtml(req.body.avatarFrameHtml);
      }
      if (Array.isArray(req.body?.savedAvatars)) {
        const cleanedSaved: string[] = [];
        const seen = new Set<string>();
        for (const item of req.body.savedAvatars) {
          if (typeof item !== 'string') continue;
          const trimmed = item.trim();
          if (!trimmed || seen.has(trimmed)) continue;
          if (!isSafeAvatarUrl(trimmed)) continue;
          seen.add(trimmed);
          cleanedSaved.push(trimmed);
          if (cleanedSaved.length >= 6) break;
        }
        user.savedAvatars = cleanedSaved;
      }
      await Promise.all([saveUser(user), addActivity('user', user.name, 'Updated personal profile settings.')]);
      res.json({
        ok: true,
        name: user.name,
        greetingNote: user.greetingNote,
        descriptionPublic: user.descriptionPublic !== false,
        avatarColor: user.avatarColor,
        avatarUrl: user.avatarUrl || '',
        avatarHtml: user.avatarHtml || '',
        avatarFrameHtml: user.avatarFrameHtml || '',
        savedAvatars: Array.isArray(user.savedAvatars) ? user.savedAvatars : [],
      });
      return;
    }

    res.status(404).json({ error: 'Account not found.' });
  })
);

// Change password/passcode
app.put(
  '/api/profile/password',
  requireAuth,
  wrap(async (req, res) => {
    const { session, meta, user } = getReqAuth(req);
    const currentPassword =
      typeof req.body?.currentPassword === 'string' ? req.body.currentPassword.trim() : '';
    const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword.trim() : '';

    if (newPassword.length < 4 || newPassword.length > 100) {
      res.status(400).json({ error: 'New passcode must be 4–100 characters long.' });
      return;
    }

    const users = await listUsers();

    if (session.role === 'admin' && meta.admin) {
      if (meta.admin.passwordHash && meta.admin.passwordSalt) {
        if (!verifyPassword(currentPassword, meta.admin.passwordHash, meta.admin.passwordSalt)) {
          res.status(401).json({ error: 'Current passcode does not match.' });
          return;
        }
      }
      if (isPasscodeTakenInData(meta.admin, users, newPassword, undefined, true)) {
        res.status(409).json({ error: 'That passcode is already assigned to a VIP user. Choose a unique one.' });
        return;
      }
      const { hash, salt } = hashPassword(newPassword);
      meta.admin.passwordHash = hash;
      meta.admin.passwordSalt = salt;
      meta.admin.passwordUpdatedAt = new Date().toISOString();
      meta.admin.lastReminderAt = new Date().toISOString();
      await Promise.all([saveMeta(meta), addActivity('security', meta.admin.name, 'Updated admin passcode.')]);
      res.json({ ok: true });
      return;
    }

    if (!user) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }

    if (!verifyPassword(currentPassword, user.passwordHash, user.passwordSalt)) {
      res.status(401).json({ error: 'Current passcode is incorrect.' });
      return;
    }

    if (isPasscodeTakenInData(meta.admin, users, newPassword, user.id, false)) {
      res.status(409).json({ error: 'That passcode is unavailable. Please choose a different one.' });
      return;
    }

    const { hash, salt } = hashPassword(newPassword);
    const nowIso = new Date().toISOString();
    user.passwordHash = hash;
    user.passwordSalt = salt;
    user.passwordUpdatedAt = nowIso;
    user.lastReminderAt = nowIso;
    user.reminderSnoozedUntil = null;
    await Promise.all([saveUser(user), addActivity('security', user.name, 'Changed personal VIP passcode.')]);
    res.json({ ok: true });
  })
);

// Weekly password check-in
app.post(
  '/api/profile/checkin',
  requireAuth,
  wrap(async (req, res) => {
    const { session, meta, user } = getReqAuth(req);
    const mode =
      req.body?.mode === 'verify' ? 'verify' : req.body?.mode === 'snooze' ? 'snooze' : 'confirm';
    const currentPassword =
      typeof req.body?.currentPassword === 'string' ? req.body.currentPassword.trim() : '';
    const nowIso = new Date().toISOString();

    if (session.role === 'admin' && meta.admin) {
      if (mode === 'verify' && meta.admin.passwordHash && meta.admin.passwordSalt) {
        if (!verifyPassword(currentPassword, meta.admin.passwordHash, meta.admin.passwordSalt)) {
          res.status(401).json({ error: 'That did not match your current passcode.' });
          return;
        }
      }
      meta.admin.lastReminderAt = nowIso;
      await saveMeta(meta);
      res.json({ ok: true, verified: mode === 'verify', reminderDue: false });
      return;
    }

    if (!user) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }

    if (mode === 'verify') {
      if (!verifyPassword(currentPassword, user.passwordHash, user.passwordSalt)) {
        res.status(401).json({
          error: 'That did not match your current passcode. You can change it in Profile Settings.',
        });
        return;
      }
      user.lastReminderAt = nowIso;
      user.reminderSnoozedUntil = null;
      await Promise.all([
        saveUser(user),
        addActivity('auth', user.name, 'Verified passcode during weekly check-in.'),
      ]);
      res.json({ ok: true, verified: true, reminderDue: false });
      return;
    }

    if (mode === 'snooze') {
      user.reminderSnoozedUntil = new Date(Date.now() + DAY_MS).toISOString();
      await saveUser(user);
      res.json({ ok: true, verified: false, reminderDue: false });
      return;
    }

    user.lastReminderAt = nowIso;
    user.reminderSnoozedUntil = null;
    await Promise.all([
      saveUser(user),
      addActivity('auth', user.name, 'Confirmed remembering passcode on weekly check-in.'),
    ]);
    res.json({ ok: true, verified: false, reminderDue: false });
  })
);

// ======================== ADMIN ROUTES ========================

app.get(
  '/api/admin/dashboard',
  requireAdmin,
  wrap(async (req, res) => {
    const { meta } = getReqAuth(req);
    res.json(await buildAdminDashboard(meta));
  })
);

app.put(
  '/api/admin/settings',
  requireAdmin,
  wrap(async (req, res) => {
    const { meta } = getReqAuth(req);
    const body = req.body || {};
    const vaultName =
      typeof body.vaultName === 'string' ? body.vaultName.trim() : meta.settings.vaultName;
    const welcomeSubtitle =
      typeof body.welcomeSubtitle === 'string'
        ? body.welcomeSubtitle.trim()
        : meta.settings.welcomeSubtitle;
    const signupNotice =
      typeof body.signupNotice === 'string' ? body.signupNotice.trim() : meta.settings.signupNotice;
    const reminderIntervalDays = Number(body.reminderIntervalDays);
    const defaultSessionDays = Number(body.defaultSessionDays);
    const allowSignups =
      typeof body.allowSignups === 'boolean' ? body.allowSignups : meta.settings.allowSignups;

    if (vaultName.length < 2 || vaultName.length > 60) {
      res.status(400).json({ error: 'Vault name must be 2–60 characters.' });
      return;
    }

    meta.settings = {
      vaultName,
      welcomeSubtitle: welcomeSubtitle.slice(0, 220),
      signupNotice: signupNotice.slice(0, 320),
      reminderIntervalDays:
        Number.isFinite(reminderIntervalDays) && reminderIntervalDays >= 1 && reminderIntervalDays <= 30
          ? Math.floor(reminderIntervalDays)
          : meta.settings.reminderIntervalDays,
      defaultSessionDays:
        Number.isFinite(defaultSessionDays) && defaultSessionDays >= 1 && defaultSessionDays <= 30
          ? Math.floor(defaultSessionDays)
          : meta.settings.defaultSessionDays,
      allowSignups,
    };

    if (typeof body.clearTmdbKey === 'boolean' && body.clearTmdbKey) {
      meta.tmdbApiKey = '';
    } else if (typeof body.tmdbApiKey === 'string' && body.tmdbApiKey.trim().length > 0) {
      const nextKey = body.tmdbApiKey.trim();
      if (nextKey.length < 10 || nextKey.length > 500) {
        res.status(400).json({ error: 'TMDB API key / Read Access Token looks invalid.' });
        return;
      }
      meta.tmdbApiKey = nextKey;
    }

    await Promise.all([
      saveMeta(meta),
      addActivity('settings', meta.admin?.name || 'Admin', `Updated vault settings (${vaultName}).`),
    ]);
    res.json({ ok: true, settings: buildSettingsResponse(meta) });
  })
);

// Helper for TMDB API calls (automatically supports both v3 API Key and v4 Read Access Bearer Token)
async function tmdbFetchJson(apiKey: string, apiPath: string): Promise<Record<string, unknown>> {
  const key = apiKey.trim();
  const isV4Token = key.startsWith('eyJ') || key.length > 60;
  const separator = apiPath.includes('?') ? '&' : '?';
  const url = isV4Token
    ? `https://api.themoviedb.org/3${apiPath}`
    : `https://api.themoviedb.org/3${apiPath}${separator}api_key=${encodeURIComponent(key)}`;
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (isV4Token) {
    headers.Authorization = `Bearer ${key}`;
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const resp = await fetch(url, { headers, signal: ctrl.signal });
    const data = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
    if (!resp.ok) {
      const msg =
        typeof data.status_message === 'string'
          ? data.status_message
          : `TMDB returned HTTP ${resp.status}`;
      throw new Error(msg);
    }
    return data;
  } finally {
    clearTimeout(timer);
  }
}

app.get(
  '/api/admin/tmdb/search',
  requireAdmin,
  wrap(async (req, res) => {
    const { meta } = getReqAuth(req);
    const apiKey = (meta.tmdbApiKey || '').trim();
    if (!apiKey) {
      res.status(400).json({
        error: 'TMDB API key is not configured yet. Add your TMDB API key in Settings first.',
      });
      return;
    }
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (q.length < 2) {
      res.json({ results: [] });
      return;
    }
    try {
      const data = await tmdbFetchJson(
        apiKey,
        `/search/multi?query=${encodeURIComponent(q)}&include_adult=false&language=en-US&page=1`
      );
      const rawResults = Array.isArray(data.results) ? data.results : [];
      const results = rawResults
        .filter((item): item is Record<string, unknown> => {
          if (!item || typeof item !== 'object') return false;
          const t = (item as Record<string, unknown>).media_type;
          return t === 'movie' || t === 'tv';
        })
        .slice(0, 12)
        .map((item) => {
          const mediaType = item.media_type === 'tv' ? ('tv' as const) : ('movie' as const);
          const dateStr =
            mediaType === 'tv'
              ? typeof item.first_air_date === 'string'
                ? item.first_air_date
                : ''
              : typeof item.release_date === 'string'
                ? item.release_date
                : '';
          const posterPath = typeof item.poster_path === 'string' ? item.poster_path : '';
          return {
            tmdbId: Number(item.id),
            mediaType,
            title: String(mediaType === 'tv' ? item.name || item.original_name || '' : item.title || item.original_title || ''),
            year: dateStr ? dateStr.slice(0, 4) : '',
            overview: typeof item.overview === 'string' ? item.overview.slice(0, 400) : '',
            posterUrl: posterPath ? `https://image.tmdb.org/t/p/w500${posterPath}` : '',
            rating:
              typeof item.vote_average === 'number'
                ? Math.round(item.vote_average * 10) / 10
                : 0,
          };
        });
      res.json({ results });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to reach TMDB API.',
      });
    }
  })
);

app.get(
  '/api/admin/tmdb/details',
  requireAdmin,
  wrap(async (req, res) => {
    const { meta } = getReqAuth(req);
    const apiKey = (meta.tmdbApiKey || '').trim();
    if (!apiKey) {
      res.status(400).json({ error: 'TMDB API key is not configured yet.' });
      return;
    }
    const type = req.query.type === 'tv' ? 'tv' : req.query.type === 'movie' ? 'movie' : '';
    const idNum = Number(req.query.id);
    if (!type || !Number.isInteger(idNum) || idNum <= 0) {
      res.status(400).json({ error: 'Valid type (movie/tv) and TMDB ID are required.' });
      return;
    }
    try {
      const data = await tmdbFetchJson(
        apiKey,
        `/${type}/${idNum}?language=en-US&append_to_response=videos,credits`
      );
      const dateStr =
        type === 'tv'
          ? typeof data.first_air_date === 'string'
            ? data.first_air_date
            : ''
          : typeof data.release_date === 'string'
            ? data.release_date
            : '';
      const posterPath = typeof data.poster_path === 'string' ? data.poster_path : '';
      const genres = Array.isArray(data.genres)
        ? data.genres
            .map((g) => (g && typeof g === 'object' ? (g as { name?: string }).name : ''))
            .filter((n): n is string => Boolean(n))
        : [];
      const seasons =
        type === 'tv' && Array.isArray(data.seasons)
          ? data.seasons
              .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
              .filter((s) => Number(s.season_number) > 0)
              .map((s) => ({
                seasonNumber: Number(s.season_number),
                name: typeof s.name === 'string' ? s.name : `Season ${s.season_number}`,
                episodeCount: Number(s.episode_count) || 0,
              }))
          : undefined;

      // Runtime formatting
      let runtime = '';
      if (type === 'movie' && typeof data.runtime === 'number' && data.runtime > 0) {
        const hrs = Math.floor(data.runtime / 60);
        const mins = data.runtime % 60;
        runtime = hrs > 0 ? `${hrs}h ${mins}m` : `${mins}m`;
      } else if (type === 'tv') {
        const numSeasons = Number(data.number_of_seasons) || (seasons?.length ?? 0);
        const numEps = Number(data.number_of_episodes) || 0;
        if (numSeasons > 0) {
          runtime = `${numSeasons} ${numSeasons === 1 ? 'Season' : 'Seasons'}${numEps > 0 ? ` · ${numEps} Ep` : ''}`;
        }
      }

      // Friendly language label
      const LANG_MAP: Record<string, string> = {
        en: 'English',
        hi: 'Hindi',
        ta: 'Tamil',
        te: 'Telugu',
        ml: 'Malayalam',
        kn: 'Kannada',
        bn: 'Bengali',
        pa: 'Punjabi',
        mr: 'Marathi',
        ko: 'Korean',
        ja: 'Japanese',
        es: 'Spanish',
        fr: 'French',
      };
      const origLang = typeof data.original_language === 'string' ? data.original_language.toLowerCase() : '';
      const language = LANG_MAP[origLang] || (origLang ? origLang.toUpperCase() : '');
      const tagline = typeof data.tagline === 'string' ? data.tagline.trim().slice(0, 160) : '';
      const status = typeof data.status === 'string' ? data.status.trim().slice(0, 40) : '';

      // Pick best official YouTube Trailer (fallback to Teaser)
      const videosObj = (data.videos || {}) as { results?: Record<string, unknown>[] };
      const videosList = Array.isArray(videosObj.results) ? videosObj.results : [];
      const ytVideos = videosList.filter(
        (v) =>
          v &&
          typeof v === 'object' &&
          String(v.site || '').toLowerCase() === 'youtube' &&
          typeof v.key === 'string' &&
          v.key.length >= 6
      );
      const trailerPick =
        ytVideos.find((v) => v.type === 'Trailer' && v.official === true) ||
        ytVideos.find((v) => v.type === 'Trailer') ||
        ytVideos.find((v) => v.type === 'Teaser') ||
        ytVideos[0];
      const trailerKey = trailerPick ? String(trailerPick.key) : '';
      const trailerUrl = trailerKey ? `https://www.youtube.com/watch?v=${trailerKey}` : '';

      // Top 5 cast members
      const creditsObj = (data.credits || {}) as { cast?: Record<string, unknown>[] };
      const castList = Array.isArray(creditsObj.cast) ? creditsObj.cast : [];
      const cast = castList
        .map((c) => (c && typeof c === 'object' && typeof c.name === 'string' ? c.name.trim() : ''))
        .filter(Boolean)
        .slice(0, 5);

      res.json({
        details: {
          tmdbId: Number(data.id),
          mediaType: type,
          title: String(type === 'tv' ? data.name || data.original_name || '' : data.title || data.original_title || ''),
          year: dateStr ? dateStr.slice(0, 4) : '',
          overview: typeof data.overview === 'string' ? data.overview.slice(0, 600) : '',
          posterUrl: posterPath ? `https://image.tmdb.org/t/p/w500${posterPath}` : '',
          rating:
            typeof data.vote_average === 'number'
              ? Math.round(data.vote_average * 10) / 10
              : 0,
          genres,
          runtime,
          language,
          tagline,
          status,
          trailerUrl,
          trailerKey,
          cast,
          ...(seasons ? { seasons } : {}),
        },
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to fetch TMDB details.',
      });
    }
  })
);

app.post(
  '/api/admin/users',
  requireAdmin,
  wrap(async (req, res) => {
    const { meta } = getReqAuth(req);
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
    const realIdentity =
      typeof req.body?.realIdentity === 'string' ? req.body.realIdentity.trim() : '';
    const note = typeof req.body?.note === 'string' ? req.body.note.trim() : '';
    const greetingNote =
      typeof req.body?.greetingNote === 'string' ? req.body.greetingNote.trim() : '';
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';

    if (name.length < 2 || name.length > 80) {
      res.status(400).json({ error: 'Name must be 2–80 characters.' });
      return;
    }
    if (passcode.length < 4 || passcode.length > 100) {
      res.status(400).json({ error: 'Passcode must be 4–100 characters.' });
      return;
    }

    const users = await listUsers();
    if (isPasscodeTakenInData(meta.admin, users, passcode)) {
      res
        .status(409)
        .json({ error: 'That passcode is already used by another member. Passcodes must be unique.' });
      return;
    }

    const avatarColor =
      typeof req.body?.avatarColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(req.body.avatarColor)
        ? req.body.avatarColor
        : AVATAR_COLORS[users.length % AVATAR_COLORS.length];
    const avatarUrlRaw =
      typeof req.body?.avatarUrl === 'string' ? req.body.avatarUrl.trim() : '';
    const avatarUrl = avatarUrlRaw && isSafeAvatarUrl(avatarUrlRaw) ? avatarUrlRaw : '';
    const avatarHtml =
      typeof req.body?.avatarHtml === 'string' ? sanitizeAvatarHtml(req.body.avatarHtml) : '';
    const avatarFrameHtml =
      typeof req.body?.avatarFrameHtml === 'string' ? sanitizeAvatarHtml(req.body.avatarFrameHtml) : '';

    const nowIso = new Date().toISOString();
    const { hash, salt } = hashPassword(passcode);
    const newUser: UserRecord = {
      id: crypto.randomUUID(),
      name,
      username:
        username.slice(0, 60) ||
        name.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 24) ||
        'vipmember',
      realIdentity: realIdentity.slice(0, 140),
      note: note.slice(0, 300),
      greetingNote: greetingNote.slice(0, 160),
      avatarColor,
      avatarUrl,
      avatarHtml,
      avatarFrameHtml,
      status: 'active',
      passwordHash: hash,
      passwordSalt: salt,
      passwordUpdatedAt: nowIso,
      createdAt: nowIso,
      lastLoginAt: null,
      lastReminderAt: nowIso,
      reminderSnoozedUntil: null,
      totalDownloads: 0,
      lastOnlineAt: null,
      lastClosedAt: null,
      lastBatteryPercent: null,
      lastBatteryCharging: null,
      lastNetworkLabel: '',
      lastCarrierLabel: '',
      lastDeviceLabel: '',
      lastLocationLabel: '',
      searchCount: 0,
      clickCount: 0,
      recentSearches: [],
    };

    await Promise.all([
      saveUser(newUser),
      addActivity('user', meta.admin?.name || 'Admin', `Created VIP user "${newUser.name}".`),
    ]);

    res.status(201).json({ ok: true, user: serializeUserForAdmin(newUser, []) });
  })
);

app.put(
  '/api/admin/users/:id',
  requireAdmin,
  wrap(async (req, res) => {
    const { meta } = getReqAuth(req);
    const user = await getUserById(req.params.id);
    if (!user) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }

    const body = req.body || {};
    if (typeof body.name === 'string' && body.name.trim().length >= 2) {
      user.name = body.name.trim().slice(0, 80);
    }
    if (typeof body.username === 'string') {
      user.username = body.username.trim().slice(0, 60);
    }
    if (typeof body.realIdentity === 'string') {
      user.realIdentity = body.realIdentity.trim().slice(0, 140);
    }
    if (typeof body.note === 'string') {
      user.note = body.note.trim().slice(0, 300);
    }
    if (typeof body.greetingNote === 'string') {
      user.greetingNote = body.greetingNote.trim().slice(0, 160);
    }
    if (typeof body.avatarColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(body.avatarColor)) {
      user.avatarColor = body.avatarColor;
    }
    if (typeof body.avatarUrl === 'string') {
      const nextUrl = body.avatarUrl.trim();
      if (!nextUrl) {
        user.avatarUrl = '';
      } else if (isSafeAvatarUrl(nextUrl)) {
        user.avatarUrl = nextUrl;
      } else {
        res.status(400).json({ error: 'Avatar URL must be a valid image data URL or https:// URL.' });
        return;
      }
    }
    if (typeof body.avatarHtml === 'string') {
      user.avatarHtml = sanitizeAvatarHtml(body.avatarHtml);
    }
    if (typeof body.avatarFrameHtml === 'string') {
      user.avatarFrameHtml = sanitizeAvatarHtml(body.avatarFrameHtml);
    }
    if (body.status === 'active' || body.status === 'suspended') {
      user.status = body.status;
      if (body.status === 'suspended') {
        await deleteSessionsMatching((s) => s.role === 'user' && s.userId === user.id);
      }
    }
    if (typeof body.passcode === 'string' && body.passcode.trim().length > 0) {
      const newPass = body.passcode.trim();
      if (newPass.length < 4 || newPass.length > 100) {
        res.status(400).json({ error: 'Passcode must be 4–100 characters.' });
        return;
      }
      const users = await listUsers();
      if (isPasscodeTakenInData(meta.admin, users, newPass, user.id, false)) {
        res.status(409).json({ error: 'That passcode is already assigned to someone else.' });
        return;
      }
      const { hash, salt } = hashPassword(newPass);
      user.passwordHash = hash;
      user.passwordSalt = salt;
      user.passwordUpdatedAt = new Date().toISOString();
      user.lastReminderAt = new Date().toISOString();
    }

    await Promise.all([
      saveUser(user),
      addActivity('user', meta.admin?.name || 'Admin', `Updated VIP user "${user.name}".`),
    ]);
    const sessions = await listSessions();
    const active = sessions.filter((s) => new Date(s.expiresAt).getTime() > Date.now());
    res.json({ ok: true, user: serializeUserForAdmin(user, active) });
  })
);

app.delete(
  '/api/admin/users/:id',
  requireAdmin,
  wrap(async (req, res) => {
    const { meta } = getReqAuth(req);
    const removed = await removeUser(req.params.id);
    if (!removed) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }

    const [files, avatars] = await Promise.all([
      listFiles(),
      listAvatars(),
      deleteSessionsMatching((s) => s.role === 'user' && s.userId === removed.id),
      clearTelemetryForUser(removed.id).catch(() => {}),
    ]);
    const affectedFiles = files.filter(
      (f) => f.hiddenFromUserIds.includes(removed.id) || f.allowedUserIds.includes(removed.id)
    );
    const affectedAvatars = avatars.filter(
      (a) => a.hiddenFromUserIds.includes(removed.id) || a.allowedUserIds.includes(removed.id)
    );
    await Promise.all([
      ...affectedFiles.map((f) => {
        f.hiddenFromUserIds = f.hiddenFromUserIds.filter((id) => id !== removed.id);
        f.allowedUserIds = f.allowedUserIds.filter((id) => id !== removed.id);
        return saveFile(f);
      }),
      ...affectedAvatars.map((a) => {
        a.hiddenFromUserIds = a.hiddenFromUserIds.filter((id) => id !== removed.id);
        a.allowedUserIds = a.allowedUserIds.filter((id) => id !== removed.id);
        return saveAvatar(a);
      }),
    ]);
    await addActivity('user', meta.admin?.name || 'Admin', `Deleted VIP user "${removed.name}".`);
    res.json({ ok: true });
  })
);

// Per-user metrics & activity timeline
app.get(
  '/api/admin/users/:id/metrics',
  requireAdmin,
  wrap(async (req, res) => {
    const user = await getUserById(req.params.id);
    if (!user) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    const [events, allSessions] = await Promise.all([
      listTelemetryForUser(user.id, 150),
      listSessions(),
    ]);
    const now = Date.now();
    const activeSessions = allSessions.filter((s) => new Date(s.expiresAt).getTime() > now);

    const searchMap = new Map<string, { query: string; count: number; lastAt: string }>();
    const clickMap = new Map<
      string,
      { label: string; count: number; lastAt: string; type: TelemetryEventType }
    >();
    let totalSearches = 0;
    let totalClicks = 0;
    let totalOpens = 0;
    let totalCloses = 0;

    for (const ev of events) {
      if (ev.type === 'search' && ev.query) {
        totalSearches += 1;
        const key = ev.query.toLowerCase();
        const prev = searchMap.get(key);
        if (prev) {
          prev.count += 1;
          if (ev.createdAt > prev.lastAt) prev.lastAt = ev.createdAt;
        } else {
          searchMap.set(key, { query: ev.query, count: 1, lastAt: ev.createdAt });
        }
      } else if (ev.type === 'click' || ev.type === 'download' || ev.type === 'category') {
        totalClicks += 1;
        const key = `${ev.type}:${ev.label.toLowerCase()}`;
        const prev = clickMap.get(key);
        if (prev) {
          prev.count += 1;
          if (ev.createdAt > prev.lastAt) prev.lastAt = ev.createdAt;
        } else {
          clickMap.set(key, { label: ev.label, count: 1, lastAt: ev.createdAt, type: ev.type });
        }
      } else if (ev.type === 'page_open') {
        totalOpens += 1;
      } else if (ev.type === 'page_close') {
        totalCloses += 1;
      }
    }

    const topSearches = [...searchMap.values()].sort(
      (a, b) => b.count - a.count || b.lastAt.localeCompare(a.lastAt)
    );
    const topClicks = [...clickMap.values()].sort(
      (a, b) => b.count - a.count || b.lastAt.localeCompare(a.lastAt)
    );

    const userSessions = activeSessions
      .filter((s) => s.role === 'user' && s.userId === user.id)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .map((s) => ({
        id: s.id,
        role: s.role,
        userId: s.userId,
        userName: user.name,
        createdAt: s.createdAt,
        expiresAt: s.expiresAt,
        lastSeenAt: s.lastSeenAt,
        userAgentLabel: s.userAgentLabel,
      }));

    res.json({
      user: serializeUserForAdmin(user, activeSessions),
      sessions: userSessions,
      events,
      summary: {
        totalEvents: events.length,
        totalSearches,
        totalClicks,
        totalOpens,
        totalCloses,
        topSearches: topSearches.slice(0, 30),
        topClicks: topClicks.slice(0, 30),
      },
    });
  })
);

app.delete(
  '/api/admin/users/:id/metrics',
  requireAdmin,
  wrap(async (req, res) => {
    const { meta } = getReqAuth(req);
    const user = await getUserById(req.params.id);
    if (!user) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    await clearTelemetryForUser(user.id);
    user.searchCount = 0;
    user.clickCount = 0;
    user.recentSearches = [];
    user.lastOnlineAt = null;
    user.lastClosedAt = null;
    user.lastBatteryPercent = null;
    user.lastBatteryCharging = null;
    user.lastNetworkLabel = '';
    user.lastCarrierLabel = '';
    user.lastDeviceLabel = '';
    user.lastDeviceModel = '';
    await Promise.all([
      saveUser(user),
      addActivity('user', meta.admin?.name || 'Admin', `Cleared activity metrics for "${user.name}".`),
    ]);
    res.json({ ok: true });
  })
);

// ======================== ADMIN AVATAR LIBRARY ========================

app.post(
  '/api/admin/avatars',
  requireAdmin,
  wrap(async (req, res) => {
    const { meta } = getReqAuth(req);
    const label = typeof req.body?.label === 'string' ? req.body.label.trim() : '';
    const imageUrl = typeof req.body?.imageUrl === 'string' ? req.body.imageUrl.trim() : '';
    const kind: 'pic' | 'frame' = req.body?.kind === 'frame' ? 'frame' : 'pic';
    const customHtml =
      typeof req.body?.customHtml === 'string' ? sanitizeAvatarHtml(req.body.customHtml) : '';

    if (label.length < 1 || label.length > 60) {
      res.status(400).json({ error: 'Please provide a short label (1–60 characters).' });
      return;
    }
    if (kind === 'frame' && !customHtml) {
      res.status(400).json({ error: 'Please add HTML/CSS code for the outer frame.' });
      return;
    }
    if (kind === 'pic' && !imageUrl && !customHtml) {
      res.status(400).json({ error: 'Upload an image, paste an image URL, or provide an HTML/CSS snippet.' });
      return;
    }
    if (imageUrl && !isSafeAvatarUrl(imageUrl)) {
      res.status(400).json({ error: 'Please upload a valid PNG/JPG/WebP image or paste an https:// image URL.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const record: AvatarRecord = {
      id: crypto.randomUUID(),
      label,
      imageUrl,
      kind,
      ...(customHtml ? { customHtml } : {}),
      accessMode: 'all_except',
      hiddenFromUserIds: [],
      allowedUserIds: [],
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    await Promise.all([
      saveAvatar(record),
      addActivity(
        'settings',
        meta.admin?.name || 'Admin',
        `Published ${kind === 'frame' ? 'outer frame' : customHtml ? 'animated HTML profile picture' : 'profile picture'} "${label}".`
      ),
    ]);
    res.status(201).json({ ok: true, avatar: serializeAvatar(record) });
  })
);

app.put(
  '/api/admin/avatars/:id/access',
  requireAdmin,
  wrap(async (req, res) => {
    const { meta } = getReqAuth(req);
    const avatar = await getAvatarById(req.params.id);
    if (!avatar) {
      res.status(404).json({ error: 'Profile picture not found.' });
      return;
    }

    const body = req.body || {};
    if (body.accessMode === 'all_except' || body.accessMode === 'only_selected') {
      avatar.accessMode = body.accessMode;
    }
    if (Array.isArray(body.hiddenFromUserIds)) {
      avatar.hiddenFromUserIds = body.hiddenFromUserIds.filter((id: unknown) => typeof id === 'string');
    }
    if (Array.isArray(body.allowedUserIds)) {
      avatar.allowedUserIds = body.allowedUserIds.filter((id: unknown) => typeof id === 'string');
    }

    let message = `Updated visibility rules for profile pic "${avatar.label}".`;
    if (typeof body.userId === 'string' && typeof body.visible === 'boolean') {
      const uid = body.userId;
      if (avatar.accessMode === 'all_except') {
        if (body.visible) {
          avatar.hiddenFromUserIds = avatar.hiddenFromUserIds.filter((id) => id !== uid);
        } else if (!avatar.hiddenFromUserIds.includes(uid)) {
          avatar.hiddenFromUserIds.push(uid);
        }
      } else {
        if (body.visible) {
          if (!avatar.allowedUserIds.includes(uid)) avatar.allowedUserIds.push(uid);
        } else {
          avatar.allowedUserIds = avatar.allowedUserIds.filter((id) => id !== uid);
        }
      }
      const targetUser = await getUserById(uid);
      message = `${body.visible ? 'Shown' : 'Hid'} profile pic "${avatar.label}" ${body.visible ? 'for' : 'from'} ${targetUser?.name || 'user'}.`;
    }

    avatar.updatedAt = new Date().toISOString();
    await Promise.all([saveAvatar(avatar), addActivity('settings', meta.admin?.name || 'Admin', message)]);
    res.json({ ok: true, avatar: serializeAvatar(avatar) });
  })
);

app.post(
  '/api/admin/avatars/:id/assign',
  requireAdmin,
  wrap(async (req, res) => {
    const { meta } = getReqAuth(req);
    const avatar = await getAvatarById(req.params.id);
    if (!avatar) {
      res.status(404).json({ error: 'Profile picture not found.' });
      return;
    }
    const userId = typeof req.body?.userId === 'string' ? req.body.userId.trim() : '';
    if (!userId) {
      res.status(400).json({ error: 'User ID is required.' });
      return;
    }
    const user = await getUserById(userId);
    if (!user) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }

    if (avatar.kind === 'frame') {
      user.avatarFrameHtml = avatar.customHtml || '';
    } else {
      user.avatarUrl = avatar.imageUrl;
      user.avatarHtml = avatar.customHtml || '';
    }
    // Also ensure the assigned item is visible to that user
    if (avatar.accessMode === 'all_except') {
      avatar.hiddenFromUserIds = avatar.hiddenFromUserIds.filter((id) => id !== user.id);
    } else if (!avatar.allowedUserIds.includes(user.id)) {
      avatar.allowedUserIds.push(user.id);
    }
    avatar.updatedAt = new Date().toISOString();

    await Promise.all([
      saveUser(user),
      saveAvatar(avatar),
      addActivity(
        'user',
        meta.admin?.name || 'Admin',
        `Set ${avatar.kind === 'frame' ? 'outer frame' : 'profile pic'} "${avatar.label}" for "${user.name}".`
      ),
    ]);
    res.json({ ok: true });
  })
);

app.delete(
  '/api/admin/avatars/:id',
  requireAdmin,
  wrap(async (req, res) => {
    const { meta } = getReqAuth(req);
    const removed = await removeAvatar(req.params.id);
    if (!removed) {
      res.status(404).json({ error: 'Profile picture not found.' });
      return;
    }
    await addActivity('settings', meta.admin?.name || 'Admin', `Deleted profile picture "${removed.label}".`);
    res.json({ ok: true });
  })
);

// Activity log delete routes
app.delete(
  '/api/admin/activity/:id',
  requireAdmin,
  wrap(async (req, res) => {
    const deleted = await removeActivityLog(req.params.id);
    if (!deleted) {
      res.status(404).json({ error: 'Activity log entry not found.' });
      return;
    }
    res.json({ ok: true });
  })
);

app.delete(
  '/api/admin/activity',
  requireAdmin,
  wrap(async (_req, res) => {
    await clearActivityLogs();
    res.json({ ok: true });
  })
);

app.post(
  '/api/admin/reminders/trigger',
  requireAdmin,
  wrap(async (req, res) => {
    const { meta } = getReqAuth(req);
    const targetUserId = typeof req.body?.userId === 'string' ? req.body.userId : '';
    if (targetUserId) {
      const user = await getUserById(targetUserId);
      if (!user) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }
      user.lastReminderAt = null;
      user.reminderSnoozedUntil = null;
      await Promise.all([
        saveUser(user),
        addActivity('security', meta.admin?.name || 'Admin', `Sent password check-in prompt to "${user.name}".`),
      ]);
    } else {
      const users = await listUsers();
      await Promise.all(
        users.map((user) => {
          user.lastReminderAt = null;
          user.reminderSnoozedUntil = null;
          return saveUser(user);
        })
      );
      await addActivity(
        'security',
        meta.admin?.name || 'Admin',
        'Sent password check-in prompt to all VIP users.'
      );
    }
    res.json({ ok: true });
  })
);

app.delete(
  '/api/admin/sessions/:id',
  requireAdmin,
  wrap(async (req, res) => {
    const { meta } = getReqAuth(req);
    const targetId = req.params.id;
    if (targetId === 'all-users') {
      await deleteSessionsMatching((s) => s.role === 'user');
      await addActivity('security', meta.admin?.name || 'Admin', 'Revoked all active VIP user sessions.');
      res.json({ ok: true });
      return;
    }
    const deleted = await deleteSessionById(targetId);
    if (!deleted) {
      res.status(404).json({ error: 'Session not found.' });
      return;
    }
    await addActivity('security', meta.admin?.name || 'Admin', 'Revoked an active login session.');
    res.json({ ok: true });
  })
);

app.post(
  '/api/admin/signup-requests/:id/review',
  requireAdmin,
  wrap(async (req, res) => {
    const { meta } = getReqAuth(req);
    const reqRecord = await getSignupRequestById(req.params.id);
    if (!reqRecord) {
      res.status(404).json({ error: 'Signup request not found.' });
      return;
    }
    const action = req.body?.action;
    const adminNote =
      typeof req.body?.adminNote === 'string' ? req.body.adminNote.trim().slice(0, 240) : '';

    if (action === 'reject') {
      reqRecord.status = 'rejected';
      reqRecord.adminNote = adminNote;
      reqRecord.reviewedAt = new Date().toISOString();
      await Promise.all([
        saveSignupRequest(reqRecord),
        addActivity('signup', meta.admin?.name || 'Admin', `Rejected request from "${reqRecord.realName}".`),
      ]);
      res.json({ ok: true, request: reqRecord });
      return;
    }

    if (action === 'approve') {
      const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
      const customName = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
      if (passcode.length < 4 || passcode.length > 100) {
        res.status(400).json({ error: 'Assign a passcode of at least 4 characters to approve.' });
        return;
      }
      const users = await listUsers();
      if (isPasscodeTakenInData(meta.admin, users, passcode)) {
        res.status(409).json({ error: 'That passcode is already assigned. Choose a unique passcode.' });
        return;
      }
      const nowIso = new Date().toISOString();
      const { hash, salt } = hashPassword(passcode);
      const newUser: UserRecord = {
        id: crypto.randomUUID(),
        name: customName || reqRecord.realName,
        username:
          (customName || reqRecord.realName)
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '')
            .slice(0, 24) || 'vip',
        realIdentity: reqRecord.contact,
        note: reqRecord.note || 'Approved from signup request.',
        greetingNote: '',
        avatarColor: AVATAR_COLORS[users.length % AVATAR_COLORS.length],
        status: 'active',
        passwordHash: hash,
        passwordSalt: salt,
        passwordUpdatedAt: nowIso,
        createdAt: nowIso,
        lastLoginAt: null,
        lastReminderAt: nowIso,
        reminderSnoozedUntil: null,
        totalDownloads: 0,
      };
      reqRecord.status = 'approved';
      reqRecord.adminNote = adminNote;
      reqRecord.reviewedAt = nowIso;
      reqRecord.assignedUserId = newUser.id;
      await Promise.all([
        saveUser(newUser),
        saveSignupRequest(reqRecord),
        addActivity('signup', meta.admin?.name || 'Admin', `Approved "${reqRecord.realName}" as VIP member.`),
      ]);
      res.json({ ok: true, request: reqRecord, user: serializeUserForAdmin(newUser, []) });
      return;
    }

    res.status(400).json({ error: 'Invalid review action.' });
  })
);

function parseUploadFields(req: Request, res: Response, next: NextFunction): void {
  uploadMiddleware.fields([
    { name: 'apkFile', maxCount: 1 },
    { name: 'iconFile', maxCount: 1 },
  ])(req, res, (err: unknown) => {
    if (err) {
      const msg = err instanceof Error ? err.message : 'File upload failed.';
      res.status(400).json({ error: msg });
      return;
    }
    next();
  });
}

function iconFileToDataUrl(iconFile: Express.Multer.File): { ok: true; url: string } | { ok: false; error: string } {
  const ext = path.extname(iconFile.originalname || '').toLowerCase();
  if (!allowedIconExts.has(ext)) {
    return { ok: false, error: 'Icon must be a PNG, JPG, or WebP image.' };
  }
  if (iconFile.size > MAX_INLINE_ICON_BYTES) {
    return { ok: false, error: 'Uploaded icon must be 400 KB or smaller.' };
  }
  const mime = extToMime(ext);
  return { ok: true, url: `data:${mime};base64,${iconFile.buffer.toString('base64')}` };
}

function parseCastList(raw: unknown): string[] {
  let items: string[] = [];
  if (Array.isArray(raw)) {
    items = raw.map((x) => (typeof x === 'string' ? x.trim() : ''));
  } else if (typeof raw === 'string' && raw.trim()) {
    const trimmed = raw.trim();
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) {
          items = parsed.map((x) => (typeof x === 'string' ? x.trim() : ''));
        }
      } catch {
        items = trimmed.split(',');
      }
    } else {
      items = trimmed.split(',');
    }
  }
  return items
    .map((s) => s.trim().slice(0, 50))
    .filter(Boolean)
    .slice(0, 8);
}

app.post(
  '/api/admin/files',
  requireAdmin,
  parseUploadFields,
  wrap(async (req, res) => {
    const { meta } = getReqAuth(req);
    const filesMap = (req.files || {}) as Record<string, Express.Multer.File[]>;
    const apkFile = filesMap.apkFile?.[0];
    const iconFile = filesMap.iconFile?.[0];

    const rawFileType = typeof req.body?.fileType === 'string' ? req.body.fileType.trim() : 'apk';
    const fileType: 'apk' | 'movie' | 'series' =
      rawFileType === 'movie' || rawFileType === 'series' ? rawFileType : 'apk';
    const mediaLinks = parseMediaLinks(req.body?.mediaLinks);
    const tmdbIdRaw = Number(req.body?.tmdbId);
    const tmdbId = Number.isInteger(tmdbIdRaw) && tmdbIdRaw > 0 ? tmdbIdRaw : null;
    const releaseYear =
      typeof req.body?.releaseYear === 'string' ? req.body.releaseYear.trim().slice(0, 10) : '';
    const ratingRaw = Number(req.body?.rating);
    const rating =
      req.body?.rating !== '' &&
      req.body?.rating !== undefined &&
      Number.isFinite(ratingRaw) &&
      ratingRaw >= 0 &&
      ratingRaw <= 10
        ? Math.round(ratingRaw * 10) / 10
        : null;
    const runtime =
      typeof req.body?.runtime === 'string' ? req.body.runtime.trim().slice(0, 60) : '';
    const language =
      typeof req.body?.language === 'string' ? req.body.language.trim().slice(0, 40) : '';
    const tagline =
      typeof req.body?.tagline === 'string' ? req.body.tagline.trim().slice(0, 160) : '';
    const mediaStatus =
      typeof req.body?.mediaStatus === 'string' ? req.body.mediaStatus.trim().slice(0, 40) : '';
    const rawTrailerUrl =
      typeof req.body?.trailerUrl === 'string' ? req.body.trailerUrl.trim() : '';
    const trailerUrl = rawTrailerUrl && isSafeHttpUrl(rawTrailerUrl) ? rawTrailerUrl.slice(0, 300) : '';
    const rawTrailerKey =
      typeof req.body?.trailerKey === 'string' ? req.body.trailerKey.trim() : '';
    const trailerKey =
      /^[A-Za-z0-9_-]{6,20}$/.test(rawTrailerKey)
        ? rawTrailerKey
        : extractYoutubeKey(trailerUrl);
    const cast = parseCastList(req.body?.cast);

    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const version = typeof req.body?.version === 'string' ? req.body.version.trim() : '';
    const category =
      typeof req.body?.category === 'string' && req.body.category.trim()
        ? req.body.category.trim()
        : fileType === 'movie'
          ? 'Movie'
          : fileType === 'series'
            ? 'Series'
            : 'General';
    const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
    const rawExternalUrl = typeof req.body?.externalUrl === 'string' ? req.body.externalUrl.trim() : '';
    const externalUrl = rawExternalUrl || mediaLinks[0]?.url || '';
    const iconUrlInput = typeof req.body?.iconUrl === 'string' ? req.body.iconUrl.trim() : '';

    if (name.length < 2 || name.length > 100) {
      if (apkFile?.filename) deleteFileSafely(UPLOAD_APK_DIR, apkFile.filename);
      if (iconFile?.filename) deleteFileSafely(UPLOAD_ICON_DIR, iconFile.filename);
      res.status(400).json({ error: 'Name / Title must be 2–100 characters.' });
      return;
    }
    if (externalUrl && !isSafeHttpUrl(externalUrl)) {
      if (apkFile?.filename) deleteFileSafely(UPLOAD_APK_DIR, apkFile.filename);
      if (iconFile?.filename) deleteFileSafely(UPLOAD_ICON_DIR, iconFile.filename);
      res.status(400).json({ error: 'Download link must start with https:// or http://.' });
      return;
    }
    if (apkFile && (IS_VERCEL || USE_FIRESTORE)) {
      res.status(400).json({
        error:
          'Direct APK uploads are disabled with Firestore/Vercel hosting. Upload your APK to Google Drive, GitHub Releases, or Telegram and paste the link in Download Link.',
      });
      return;
    }

    const existingFiles = await listFiles();
    let finalIconUrl =
      iconUrlInput ||
      (fileType === 'apk' ? BUILTIN_ICON_PATHS[existingFiles.length % BUILTIN_ICON_PATHS.length] : '');
    let storedIconName = '';

    if (iconFile) {
      if (iconFile.buffer) {
        const converted = iconFileToDataUrl(iconFile);
        if (!converted.ok) {
          res.status(400).json({ error: converted.error });
          return;
        }
        finalIconUrl = converted.url;
      } else {
        storedIconName = iconFile.filename;
        finalIconUrl = `/api/icons/${iconFile.filename}`;
      }
    } else if (iconUrlInput && !isSafeIconUrl(iconUrlInput)) {
      if (apkFile?.filename) deleteFileSafely(UPLOAD_APK_DIR, apkFile.filename);
      res.status(400).json({ error: 'Icon / Poster URL must be a valid image URL.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const record: FileRecord = {
      id: crypto.randomUUID(),
      fileType,
      name,
      version: version.slice(0, 32) || (fileType === 'apk' ? '1.0.0' : releaseYear || ''),
      category: category.slice(0, 40) || 'General',
      description: description.slice(0, 600),
      iconUrl: finalIconUrl,
      storedIconName,
      externalUrl: externalUrl.slice(0, 600),
      mediaLinks,
      tmdbId,
      releaseYear,
      rating,
      runtime,
      language,
      tagline,
      mediaStatus,
      trailerUrl,
      trailerKey,
      cast,
      directFileName: apkFile ? sanitizeDownloadFilename(apkFile.originalname) : '',
      directFileSize: apkFile ? apkFile.size : 0,
      storedFileName: apkFile?.filename || '',
      accessMode: 'all_except',
      hiddenFromUserIds: [],
      allowedUserIds: [],
      viewCount: 0,
      downloadCount: 0,
      publishedAt: nowIso,
      updatedAt: nowIso,
    };

    const typeLabel =
      fileType === 'movie' ? 'Movie' : fileType === 'series' ? 'Series' : record.storedFileName ? 'Direct APK' : 'APK';
    await Promise.all([
      saveFile(record),
      addActivity('file', meta.admin?.name || 'Admin', `Published "${record.name}" (${typeLabel}).`),
    ]);
    res.status(201).json({ ok: true, file: serializeFile(record) });
  })
);

app.put(
  '/api/admin/files/:id',
  requireAdmin,
  parseUploadFields,
  wrap(async (req, res) => {
    const { meta } = getReqAuth(req);
    const file = await getFileById(req.params.id);
    const filesMap = (req.files || {}) as Record<string, Express.Multer.File[]>;
    const apkFile = filesMap.apkFile?.[0];
    const iconFile = filesMap.iconFile?.[0];

    if (!file) {
      if (apkFile?.filename) deleteFileSafely(UPLOAD_APK_DIR, apkFile.filename);
      if (iconFile?.filename) deleteFileSafely(UPLOAD_ICON_DIR, iconFile.filename);
      res.status(404).json({ error: 'File not found.' });
      return;
    }

    const body = req.body || {};
    if (body.fileType === 'apk' || body.fileType === 'movie' || body.fileType === 'series') {
      file.fileType = body.fileType;
    }
    if (typeof body.name === 'string' && body.name.trim().length >= 2) {
      file.name = body.name.trim().slice(0, 100);
    }
    if (typeof body.version === 'string') {
      file.version = body.version.trim().slice(0, 32);
    }
    if (typeof body.category === 'string') {
      file.category = body.category.trim().slice(0, 40) || 'General';
    }
    if (typeof body.description === 'string') {
      file.description = body.description.trim().slice(0, 600);
    }
    if (body.mediaLinks !== undefined) {
      file.mediaLinks = parseMediaLinks(body.mediaLinks);
    }
    if (body.tmdbId !== undefined) {
      const tid = Number(body.tmdbId);
      file.tmdbId = Number.isInteger(tid) && tid > 0 ? tid : null;
    }
    if (typeof body.releaseYear === 'string') {
      file.releaseYear = body.releaseYear.trim().slice(0, 10);
    }
    if (body.rating !== undefined) {
      const rVal = Number(body.rating);
      file.rating =
        body.rating !== '' && Number.isFinite(rVal) && rVal >= 0 && rVal <= 10
          ? Math.round(rVal * 10) / 10
          : null;
    }
    if (typeof body.runtime === 'string') {
      file.runtime = body.runtime.trim().slice(0, 60);
    }
    if (typeof body.language === 'string') {
      file.language = body.language.trim().slice(0, 40);
    }
    if (typeof body.tagline === 'string') {
      file.tagline = body.tagline.trim().slice(0, 160);
    }
    if (typeof body.mediaStatus === 'string') {
      file.mediaStatus = body.mediaStatus.trim().slice(0, 40);
    }
    if (typeof body.trailerUrl === 'string') {
      const nextTrailer = body.trailerUrl.trim();
      file.trailerUrl = nextTrailer && isSafeHttpUrl(nextTrailer) ? nextTrailer.slice(0, 300) : '';
      const explicitKey = typeof body.trailerKey === 'string' ? body.trailerKey.trim() : '';
      file.trailerKey =
        /^[A-Za-z0-9_-]{6,20}$/.test(explicitKey) && nextTrailer
          ? explicitKey
          : extractYoutubeKey(file.trailerUrl || '');
    } else if (typeof body.trailerKey === 'string') {
      const explicitKey = body.trailerKey.trim();
      file.trailerKey = /^[A-Za-z0-9_-]{6,20}$/.test(explicitKey) ? explicitKey : '';
    }
    if (body.cast !== undefined) {
      file.cast = parseCastList(body.cast);
    }
    if (typeof body.externalUrl === 'string') {
      const nextUrl = body.externalUrl.trim();
      if (nextUrl && !isSafeHttpUrl(nextUrl)) {
        if (apkFile?.filename) deleteFileSafely(UPLOAD_APK_DIR, apkFile.filename);
        if (iconFile?.filename) deleteFileSafely(UPLOAD_ICON_DIR, iconFile.filename);
        res.status(400).json({ error: 'Download link must start with https:// or http://.' });
        return;
      }
      file.externalUrl = (nextUrl || file.mediaLinks?.[0]?.url || '').slice(0, 600);
    } else if (body.mediaLinks !== undefined && !file.externalUrl && file.mediaLinks?.[0]?.url) {
      file.externalUrl = file.mediaLinks[0].url;
    }
    if (body.removeDirectFile === 'true' && file.storedFileName) {
      deleteFileSafely(UPLOAD_APK_DIR, file.storedFileName);
      file.storedFileName = '';
      file.directFileName = '';
      file.directFileSize = 0;
    }
    if (apkFile) {
      if (IS_VERCEL || USE_FIRESTORE) {
        res.status(400).json({
          error:
            'Direct APK uploads are disabled with Firestore/Vercel hosting. Paste an external download link instead.',
        });
        return;
      }
      if (file.storedFileName) deleteFileSafely(UPLOAD_APK_DIR, file.storedFileName);
      file.storedFileName = apkFile.filename;
      file.directFileName = sanitizeDownloadFilename(apkFile.originalname);
      file.directFileSize = apkFile.size;
    }
    if (iconFile) {
      if (iconFile.buffer) {
        const converted = iconFileToDataUrl(iconFile);
        if (!converted.ok) {
          res.status(400).json({ error: converted.error });
          return;
        }
        file.storedIconName = '';
        file.iconUrl = converted.url;
      } else {
        if (file.storedIconName) deleteFileSafely(UPLOAD_ICON_DIR, file.storedIconName);
        file.storedIconName = iconFile.filename;
        file.iconUrl = `/api/icons/${iconFile.filename}`;
      }
    } else if (typeof body.iconUrl === 'string' && body.iconUrl.trim()) {
      const nextIcon = body.iconUrl.trim();
      if (isSafeIconUrl(nextIcon)) {
        if (file.storedIconName && nextIcon !== `/api/icons/${file.storedIconName}`) {
          deleteFileSafely(UPLOAD_ICON_DIR, file.storedIconName);
          file.storedIconName = '';
        }
        file.iconUrl = nextIcon;
      }
    }

    file.updatedAt = new Date().toISOString();
    await Promise.all([
      saveFile(file),
      addActivity('file', meta.admin?.name || 'Admin', `Updated "${file.name}".`),
    ]);
    res.json({ ok: true, file: serializeFile(file) });
  })
);

app.put(
  '/api/admin/files/:id/access',
  requireAdmin,
  wrap(async (req, res) => {
    const { meta } = getReqAuth(req);
    const file = await getFileById(req.params.id);
    if (!file) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }

    const body = req.body || {};
    if (body.accessMode === 'all_except' || body.accessMode === 'only_selected') {
      file.accessMode = body.accessMode;
    }
    if (Array.isArray(body.hiddenFromUserIds)) {
      file.hiddenFromUserIds = body.hiddenFromUserIds.filter((id: unknown) => typeof id === 'string');
    }
    if (Array.isArray(body.allowedUserIds)) {
      file.allowedUserIds = body.allowedUserIds.filter((id: unknown) => typeof id === 'string');
    }

    let message = `Updated visibility rules for "${file.name}".`;
    if (typeof body.userId === 'string' && typeof body.visible === 'boolean') {
      const uid = body.userId;
      if (file.accessMode === 'all_except') {
        if (body.visible) {
          file.hiddenFromUserIds = file.hiddenFromUserIds.filter((id) => id !== uid);
        } else if (!file.hiddenFromUserIds.includes(uid)) {
          file.hiddenFromUserIds.push(uid);
        }
      } else {
        if (body.visible) {
          if (!file.allowedUserIds.includes(uid)) file.allowedUserIds.push(uid);
        } else {
          file.allowedUserIds = file.allowedUserIds.filter((id) => id !== uid);
        }
      }
      const targetUser = await getUserById(uid);
      message = `${body.visible ? 'Granted' : 'Hid'} "${file.name}" ${body.visible ? 'for' : 'from'} ${targetUser?.name || 'user'}.`;
    }

    file.updatedAt = new Date().toISOString();
    await Promise.all([saveFile(file), addActivity('file', meta.admin?.name || 'Admin', message)]);
    res.json({ ok: true, file: serializeFile(file) });
  })
);

app.delete(
  '/api/admin/files/:id',
  requireAdmin,
  wrap(async (req, res) => {
    const { meta } = getReqAuth(req);
    const removed = await removeFile(req.params.id);
    if (!removed) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }
    if (removed.storedFileName) deleteFileSafely(UPLOAD_APK_DIR, removed.storedFileName);
    if (removed.storedIconName) deleteFileSafely(UPLOAD_ICON_DIR, removed.storedIconName);
    await addActivity('file', meta.admin?.name || 'Admin', `Deleted "${removed.name}".`);
    res.json({ ok: true });
  })
);

// ======================== MEMBER REQUESTS ========================

const VALID_REQUEST_CATEGORIES = new Set<UserRequestCategory>([
  'apk',
  'movie',
  'series',
  'download_link',
  'update',
  'complaint',
  'suggestion',
]);

app.post(
  '/api/user-requests',
  requireAuth,
  wrap(async (req, res) => {
    const { session, user } = getReqAuth(req);
    if (session.role !== 'user' || !user) {
      res.status(403).json({ error: 'Only VIP members can submit requests here.' });
      return;
    }
    const rawCat = typeof req.body?.category === 'string' ? req.body.category.trim() : '';
    const category: UserRequestCategory = VALID_REQUEST_CATEGORIES.has(rawCat as UserRequestCategory)
      ? (rawCat as UserRequestCategory)
      : 'suggestion';
    const title = typeof req.body?.title === 'string' ? req.body.title.trim().slice(0, 100) : '';
    const description =
      typeof req.body?.description === 'string' ? req.body.description.trim().slice(0, 1200) : '';

    if (description.length < 3) {
      res.status(400).json({ error: 'Please write a short description (at least 3 characters).' });
      return;
    }

    const nowIso = new Date().toISOString();
    const record: UserRequestRecord = {
      id: crypto.randomUUID(),
      userId: user.id,
      userName: user.name,
      username: user.username,
      category,
      title,
      description,
      status: 'pending',
      adminReply: '',
      adminReplyHtml: '',
      repliedAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    await Promise.all([
      saveUserRequest(record),
      addActivity(
        'user',
        user.name,
        `Sent a ${category.replace('_', ' ')} request${title ? `: "${title}"` : ''}.`
      ),
    ]);
    res.status(201).json({ ok: true, request: record });
  })
);

app.get(
  '/api/user-requests/mine',
  requireAuth,
  wrap(async (req, res) => {
    const { session, user } = getReqAuth(req);
    const all = await listUserRequests();
    if (session.role === 'admin') {
      res.json({ requests: all });
      return;
    }
    if (!user) {
      res.json({ requests: [] });
      return;
    }
    res.json({ requests: all.filter((r) => r.userId === user.id) });
  })
);

app.post(
  '/api/admin/user-requests/:id/reply',
  requireAdmin,
  wrap(async (req, res) => {
    const { meta } = getReqAuth(req);
    const item = await getUserRequestById(req.params.id);
    if (!item) {
      res.status(404).json({ error: 'Request not found.' });
      return;
    }

    const reply = typeof req.body?.reply === 'string' ? req.body.reply.trim().slice(0, 1500) : '';
    const replyHtml =
      typeof req.body?.replyHtml === 'string' ? sanitizeAvatarHtml(req.body.replyHtml) : '';
    const shouldNotify = req.body?.sendNotification !== false;

    if (!reply && !replyHtml) {
      res.status(400).json({ error: 'Please write a reply message or HTML response.' });
      return;
    }

    const nowIso = new Date().toISOString();
    item.adminReply = reply;
    item.adminReplyHtml = replyHtml;
    item.status = 'replied';
    item.repliedAt = nowIso;
    item.updatedAt = nowIso;

    const tasks: Promise<unknown>[] = [
      saveUserRequest(item),
      addActivity(
        'user',
        meta.admin?.name || 'Admin',
        `Replied to @${item.username}'s ${item.category.replace('_', ' ')} request.`
      ),
    ];

    if (shouldNotify) {
      const notif: NotificationRecord = {
        id: crypto.randomUUID(),
        title: `Reply to your ${item.category.replace('_', ' ')} request${item.title ? `: ${item.title}` : ''}`.slice(0, 120),
        message: reply,
        html: replyHtml,
        targetMode: 'only_selected',
        targetUserIds: [item.userId],
        targetUsername: item.username,
        linkedRequestId: item.id,
        readByUserIds: [],
        createdBy: meta.admin?.name || 'Admin',
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      tasks.push(saveNotification(notif));
    }

    await Promise.all(tasks);
    res.json({ ok: true, request: item });
  })
);

app.delete(
  '/api/admin/user-requests/:id',
  requireAdmin,
  wrap(async (req, res) => {
    const { meta } = getReqAuth(req);
    const removed = await removeUserRequest(req.params.id);
    if (!removed) {
      res.status(404).json({ error: 'Request not found.' });
      return;
    }
    await addActivity('user', meta.admin?.name || 'Admin', `Deleted request from @${removed.username}.`);
    res.json({ ok: true });
  })
);

// ======================== NOTIFICATIONS ========================

function canUserSeeNotification(n: NotificationRecord, userId: string): boolean {
  if (n.targetMode === 'all') return true;
  return Array.isArray(n.targetUserIds) && n.targetUserIds.includes(userId);
}

app.get(
  '/api/notifications',
  requireAuth,
  wrap(async (req, res) => {
    const { session, user } = getReqAuth(req);
    const all = await listNotifications();
    if (session.role === 'admin' || !user) {
      res.json({ notifications: all, unreadCount: 0 });
      return;
    }
    const visible = all
      .filter((n) => canUserSeeNotification(n, user.id))
      .map((n) => {
        const readList = Array.isArray(n.readByUserIds) ? n.readByUserIds : [];
        const isRead = readList.includes(user.id);
        return {
          id: n.id,
          title: n.title,
          message: n.message,
          html: n.html,
          targetMode: n.targetMode,
          targetUserIds: [],
          targetUsername: n.targetUsername || '',
          linkedRequestId: n.linkedRequestId || '',
          friendRequestId: n.friendRequestId || '',
          groupInviteId: n.groupInviteId || '',
          ...(n.groupInfo ? { groupInfo: n.groupInfo } : {}),
          ...(n.fromUser ? { fromUser: n.fromUser } : {}),
          isRead,
          createdBy: n.createdBy,
          createdAt: n.createdAt,
          updatedAt: n.updatedAt,
        };
      });
    const unreadCount = visible.filter((n) => !n.isRead).length;
    res.json({ notifications: visible, unreadCount });
  })
);

app.post(
  '/api/notifications/mark-read',
  requireAuth,
  wrap(async (req, res) => {
    const { session, user } = getReqAuth(req);
    if (session.role !== 'user' || !user) {
      res.json({ ok: true, unreadCount: 0 });
      return;
    }
    const targetId =
      typeof req.body?.notificationId === 'string' ? req.body.notificationId.trim() : '';
    const all = await listNotifications();
    const visible = all.filter((n) => canUserSeeNotification(n, user.id));
    const updates: Promise<unknown>[] = [];

    for (const n of visible) {
      if (targetId && n.id !== targetId) continue;
      const readList = Array.isArray(n.readByUserIds) ? n.readByUserIds : [];
      if (!readList.includes(user.id)) {
        n.readByUserIds = [...readList, user.id];
        updates.push(saveNotification(n));
      }
    }
    if (updates.length > 0) {
      await Promise.all(updates);
    }
    const unreadCount = visible.filter(
      (n) => !(Array.isArray(n.readByUserIds) && n.readByUserIds.includes(user.id))
    ).length;
    res.json({ ok: true, unreadCount });
  })
);

app.post(
  '/api/admin/notifications',
  requireAdmin,
  wrap(async (req, res) => {
    const { meta } = getReqAuth(req);
    const title = typeof req.body?.title === 'string' ? req.body.title.trim().slice(0, 120) : '';
    const message =
      typeof req.body?.message === 'string' ? req.body.message.trim().slice(0, 1500) : '';
    const html = typeof req.body?.html === 'string' ? sanitizeAvatarHtml(req.body.html) : '';
    const targetMode: 'all' | 'only_selected' =
      req.body?.targetMode === 'only_selected' ? 'only_selected' : 'all';
    const targetUserIds = Array.isArray(req.body?.targetUserIds)
      ? req.body.targetUserIds.filter((id: unknown): id is string => typeof id === 'string' && Boolean(id.trim()))
      : [];

    if (!title) {
      res.status(400).json({ error: 'Please enter a notification title.' });
      return;
    }
    if (!message && !html) {
      res.status(400).json({ error: 'Please enter a message or HTML content.' });
      return;
    }
    if (targetMode === 'only_selected' && targetUserIds.length === 0) {
      res.status(400).json({ error: 'Select at least one target user, or switch to Send to All.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const record: NotificationRecord = {
      id: crypto.randomUUID(),
      title,
      message,
      html,
      targetMode,
      targetUserIds: targetMode === 'only_selected' ? Array.from(new Set(targetUserIds)) : [],
      readByUserIds: [],
      createdBy: meta.admin?.name || 'Admin',
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    await Promise.all([
      saveNotification(record),
      addActivity(
        'settings',
        meta.admin?.name || 'Admin',
        `Sent notification "${title}" (${targetMode === 'all' ? 'All users' : `${record.targetUserIds.length} user(s)`}).`
      ),
    ]);
    res.status(201).json({ ok: true, notification: record });
  })
);

app.put(
  '/api/admin/notifications/:id',
  requireAdmin,
  wrap(async (req, res) => {
    const { meta } = getReqAuth(req);
    const existing = await getNotificationById(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Notification not found.' });
      return;
    }
    const title = typeof req.body?.title === 'string' ? req.body.title.trim().slice(0, 120) : existing.title;
    const message =
      typeof req.body?.message === 'string' ? req.body.message.trim().slice(0, 1500) : existing.message;
    const html =
      typeof req.body?.html === 'string' ? sanitizeAvatarHtml(req.body.html) : existing.html;
    const targetMode: 'all' | 'only_selected' =
      req.body?.targetMode === 'only_selected'
        ? 'only_selected'
        : req.body?.targetMode === 'all'
          ? 'all'
          : existing.targetMode;
    const targetUserIds = Array.isArray(req.body?.targetUserIds)
      ? req.body.targetUserIds.filter((id: unknown): id is string => typeof id === 'string' && Boolean(id.trim()))
      : existing.targetUserIds;

    if (!title) {
      res.status(400).json({ error: 'Title cannot be empty.' });
      return;
    }
    if (!message && !html) {
      res.status(400).json({ error: 'Message or HTML content cannot be empty.' });
      return;
    }
    if (targetMode === 'only_selected' && targetUserIds.length === 0) {
      res.status(400).json({ error: 'Select at least one target user, or switch to Send to All.' });
      return;
    }

    existing.title = title;
    existing.message = message;
    existing.html = html;
    existing.targetMode = targetMode;
    existing.targetUserIds = targetMode === 'only_selected' ? Array.from(new Set(targetUserIds)) : [];
    existing.updatedAt = new Date().toISOString();

    await Promise.all([
      saveNotification(existing),
      addActivity('settings', meta.admin?.name || 'Admin', `Edited notification "${existing.title}".`),
    ]);
    res.json({ ok: true, notification: existing });
  })
);

app.delete(
  '/api/admin/notifications/:id',
  requireAdmin,
  wrap(async (req, res) => {
    const { meta } = getReqAuth(req);
    const removed = await removeNotification(req.params.id);
    if (!removed) {
      res.status(404).json({ error: 'Notification not found.' });
      return;
    }
    await addActivity('settings', meta.admin?.name || 'Admin', `Deleted notification "${removed.title}".`);
    res.json({ ok: true });
  })
);

// ======================== FRIENDS & SECURE DIRECT MESSAGES ========================

app.get(
  '/api/friends',
  requireAuth,
  wrap(async (req, res) => {
    const { session, user } = getReqAuth(req);
    if (session.role !== 'user' || !user) {
      res.json({ friends: [] });
      return;
    }
    const [allFriendships, allUsers, myIncomingMsgs] = await Promise.all([
      listFriendships(),
      listUsers(),
      listDirectMessagesForRecipient(user.id),
    ]);
    const accepted = allFriendships.filter(
      (f) => f.status === 'accepted' && (f.requesterId === user.id || f.recipientId === user.id)
    );
    const friends = accepted
      .map((f) => {
        const friendId = f.requesterId === user.id ? f.recipientId : f.requesterId;
        const fu = allUsers.find((u) => u.id === friendId && u.status === 'active');
        if (!fu) return null;
        const fromFriend = myIncomingMsgs.filter(
          (m) => m.senderId === fu.id && !(m.deletedFor || []).includes(user.id)
        );
        const unreadCount = fromFriend.filter((m) => !m.readAt).length;
        const lastMessageAt = fromFriend.reduce<string | null>((latest, m) => {
          if (!latest || new Date(m.createdAt).getTime() > new Date(latest).getTime()) return m.createdAt;
          return latest;
        }, null);
        const blockedBy = Array.isArray(f.blockedBy) ? f.blockedBy : [];
        return {
          id: fu.id,
          name: fu.name,
          username: fu.username,
          avatarUrl: fu.avatarUrl || '',
          avatarHtml: fu.avatarHtml || '',
          avatarFrameHtml: fu.avatarFrameHtml || '',
          avatarColor: fu.avatarColor || '#CFA35B',
          description: fu.descriptionPublic !== false ? fu.greetingNote || '' : '',
          isOnline: computeIsUserOnline(fu),
          blockedByMe: blockedBy.includes(user.id),
          blockedMe: blockedBy.includes(friendId),
          unreadCount,
          lastMessageAt,
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x))
      .sort((a, b) => {
        if (a.unreadCount !== b.unreadCount) return b.unreadCount - a.unreadCount;
        return a.name.localeCompare(b.name);
      });
    res.json({ friends });
  })
);

app.get(
  '/api/friends/search',
  requireAuth,
  wrap(async (req, res) => {
    const { session, user } = getReqAuth(req);
    if (session.role !== 'user' || !user) {
      res.json({ results: [] });
      return;
    }
    const q = (typeof req.query.q === 'string' ? req.query.q : '').trim().replace(/^@+/, '').toLowerCase();
    if (q.length < 1) {
      res.json({ results: [] });
      return;
    }
    const [allUsers, allFriendships] = await Promise.all([listUsers(), listFriendships()]);
    const results = allUsers
      .filter(
        (u) =>
          u.id !== user.id &&
          u.status === 'active' &&
          (u.username.toLowerCase().includes(q) || u.name.toLowerCase().includes(q))
      )
      .slice(0, 12)
      .map((u) => {
        const pairKey = makePairKey(user.id, u.id);
        const rel = allFriendships.find((f) => f.pairKey === pairKey);
        let relation: 'none' | 'friends' | 'outgoing' | 'incoming' = 'none';
        if (rel) {
          if (rel.status === 'accepted') relation = 'friends';
          else if (rel.requesterId === user.id) relation = 'outgoing';
          else relation = 'incoming';
        }
        return {
          id: u.id,
          name: u.name,
          username: u.username,
          avatarUrl: u.avatarUrl || '',
          avatarHtml: u.avatarHtml || '',
          avatarFrameHtml: u.avatarFrameHtml || '',
          avatarColor: u.avatarColor || '#CFA35B',
          description: u.descriptionPublic !== false ? u.greetingNote || '' : '',
          relation,
          ...(rel ? { friendshipId: rel.id } : {}),
        };
      });
    res.json({ results });
  })
);

app.post(
  '/api/friends/request',
  requireAuth,
  wrap(async (req, res) => {
    const { session, user } = getReqAuth(req);
    if (session.role !== 'user' || !user) {
      res.status(403).json({ error: 'Only VIP members can send friend requests.' });
      return;
    }
    const targetUserId = typeof req.body?.targetUserId === 'string' ? req.body.targetUserId.trim() : '';
    if (!targetUserId || targetUserId === user.id) {
      res.status(400).json({ error: 'Invalid user selected.' });
      return;
    }
    const target = await getUserById(targetUserId);
    if (!target || target.status !== 'active') {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    const pairKey = makePairKey(user.id, target.id);
    const existing = (await listFriendships()).find((f) => f.pairKey === pairKey);
    if (existing) {
      if (existing.status === 'accepted') {
        res.status(409).json({ error: 'You are already friends!' });
        return;
      }
      res.json({ ok: true, status: 'pending', friendshipId: existing.id });
      return;
    }

    const nowIso = new Date().toISOString();
    const friendship: FriendshipRecord = {
      id: crypto.randomUUID(),
      pairKey,
      requesterId: user.id,
      recipientId: target.id,
      status: 'pending',
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const notif: NotificationRecord = {
      id: crypto.randomUUID(),
      title: 'New Friend Request',
      message: `${user.name} (@${user.username}) wants to connect with you.`,
      html: '',
      targetMode: 'only_selected',
      targetUserIds: [target.id],
      targetUsername: target.username,
      friendRequestId: friendship.id,
      fromUser: {
        id: user.id,
        name: user.name,
        username: user.username,
        avatarUrl: user.avatarUrl || '',
        avatarHtml: user.avatarHtml || '',
        avatarFrameHtml: user.avatarFrameHtml || '',
        avatarColor: user.avatarColor || '#CFA35B',
      },
      readByUserIds: [],
      createdBy: user.name,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    await Promise.all([
      saveFriendship(friendship),
      saveNotification(notif),
      addActivity('user', user.name, `Sent a friend request to @${target.username}.`),
    ]);
    res.status(201).json({ ok: true, status: 'pending', friendshipId: friendship.id });
  })
);

app.post(
  '/api/friends/respond',
  requireAuth,
  wrap(async (req, res) => {
    const { session, user } = getReqAuth(req);
    if (session.role !== 'user' || !user) {
      res.status(403).json({ error: 'Only VIP members can respond to friend requests.' });
      return;
    }
    const friendshipId = typeof req.body?.friendshipId === 'string' ? req.body.friendshipId.trim() : '';
    const action = req.body?.action === 'accept' ? 'accept' : req.body?.action === 'decline' ? 'decline' : '';
    if (!friendshipId || !action) {
      res.status(400).json({ error: 'Invalid friend request action.' });
      return;
    }
    const fr = await getFriendshipById(friendshipId);
    if (!fr || fr.recipientId !== user.id) {
      res.status(404).json({ error: 'Friend request not found.' });
      return;
    }

    // Auto-delete the friend request notification after accept/decline
    const allNotifs = await listNotifications();
    const relatedNotifs = allNotifs.filter((n) => n.friendRequestId === fr.id);

    if (action === 'accept') {
      fr.status = 'accepted';
      fr.updatedAt = new Date().toISOString();
      const requester = await getUserById(fr.requesterId);
      const tasks: Promise<unknown>[] = [
        saveFriendship(fr),
        ...relatedNotifs.map((n) => removeNotification(n.id)),
        addActivity('user', user.name, `Accepted friend request from @${requester?.username || 'member'}.`),
      ];
      if (requester) {
        const nowIso = new Date().toISOString();
        tasks.push(
          saveNotification({
            id: crypto.randomUUID(),
            title: 'Friend Request Accepted',
            message: `${user.name} (@${user.username}) accepted your friend request! Tap their icon on the left to chat.`,
            html: '',
            targetMode: 'only_selected',
            targetUserIds: [requester.id],
            targetUsername: requester.username,
            readByUserIds: [],
            createdBy: user.name,
            createdAt: nowIso,
            updatedAt: nowIso,
          })
        );
      }
      await Promise.all(tasks);
      res.json({ ok: true, status: 'accepted' });
      return;
    }

    // Decline: remove friendship + notification cleanly
    await Promise.all([
      removeFriendship(fr.id),
      ...relatedNotifs.map((n) => removeNotification(n.id)),
    ]);
    res.json({ ok: true, status: 'declined' });
  })
);

app.post(
  '/api/friends/:friendId/block',
  requireAuth,
  wrap(async (req, res) => {
    const { session, user } = getReqAuth(req);
    if (session.role !== 'user' || !user) {
      res.status(403).json({ error: 'Only VIP members can block users.' });
      return;
    }
    const friendId = req.params.friendId.trim();
    const pairKey = makePairKey(user.id, friendId);
    const fr = (await listFriendships()).find((f) => f.pairKey === pairKey && f.status === 'accepted');
    if (!fr) {
      res.status(404).json({ error: 'Friendship not found.' });
      return;
    }
    const blocked = Boolean(req.body?.blocked);
    const current = Array.isArray(fr.blockedBy) ? [...fr.blockedBy] : [];
    const next = blocked
      ? Array.from(new Set([...current, user.id]))
      : current.filter((id) => id !== user.id);
    fr.blockedBy = next;
    fr.updatedAt = new Date().toISOString();
    await saveFriendship(fr);
    res.json({ ok: true, blockedByMe: next.includes(user.id) });
  })
);

app.get(
  '/api/dm/:friendId',
  requireAuth,
  wrap(async (req, res) => {
    const { session, user } = getReqAuth(req);
    if (session.role !== 'user' || !user) {
      res.status(403).json({ error: 'Direct messaging is for VIP members.' });
      return;
    }
    const friendId = req.params.friendId.trim();
    const pairKey = makePairKey(user.id, friendId);
    const fr = (await listFriendships()).find((f) => f.pairKey === pairKey && f.status === 'accepted');
    if (!fr) {
      res.status(403).json({ error: 'You can only message accepted friends.' });
      return;
    }
    const allMsgs = await listDirectMessagesForPair(pairKey, 180);
    const visibleMsgs = allMsgs.filter((m) => !(m.deletedFor || []).includes(user.id));
    // Mark incoming messages as read
    const nowIso = new Date().toISOString();
    const readUpdates: Promise<unknown>[] = [];
    for (const m of visibleMsgs) {
      if (m.recipientId === user.id && !m.readAt) {
        m.readAt = nowIso;
        readUpdates.push(saveDirectMessage(m));
      }
    }
    if (readUpdates.length > 0) await Promise.all(readUpdates);
    res.json({ messages: visibleMsgs.map(serializeDm) });
  })
);

app.post(
  '/api/dm/:friendId',
  requireAuth,
  wrap(async (req, res) => {
    const { session, user } = getReqAuth(req);
    if (session.role !== 'user' || !user) {
      res.status(403).json({ error: 'Direct messaging is for VIP members.' });
      return;
    }
    const friendId = req.params.friendId.trim();
    const pairKey = makePairKey(user.id, friendId);
    const fr = (await listFriendships()).find((f) => f.pairKey === pairKey && f.status === 'accepted');
    if (!fr) {
      res.status(403).json({ error: 'You can only message accepted friends.' });
      return;
    }
    const blockedBy = Array.isArray(fr.blockedBy) ? fr.blockedBy : [];
    if (blockedBy.includes(user.id)) {
      res.status(403).json({ error: 'You blocked this user. Tap their profile to unblock before messaging.' });
      return;
    }
    if (blockedBy.includes(friendId)) {
      res.status(403).json({ error: 'Message could not be delivered. This user is not accepting messages from you.' });
      return;
    }

    const textBody = typeof req.body?.text === 'string' ? req.body.text.trim().slice(0, 2000) : '';
    const imageUrl = typeof req.body?.imageUrl === 'string' ? req.body.imageUrl.trim() : '';
    const replyToId = typeof req.body?.replyToId === 'string' ? req.body.replyToId.trim() : '';

    if (!textBody && !imageUrl) {
      res.status(400).json({ error: 'Message cannot be empty.' });
      return;
    }
    if (imageUrl && !isSafeChatImageUrl(imageUrl)) {
      res.status(400).json({ error: 'Photo must be a compressed PNG/JPG/WebP image under 350 KB.' });
      return;
    }

    let replyToTextEnc = '';
    let replyToSenderName = '';
    let replyToHasImage = false;
    if (replyToId) {
      const targetMsg = await getDirectMessageById(replyToId);
      if (targetMsg && targetMsg.pairKey === pairKey) {
        replyToTextEnc = targetMsg.textEnc || '';
        replyToHasImage = Boolean(targetMsg.imageUrl);
        if (targetMsg.senderId === user.id) {
          replyToSenderName = user.name;
        } else {
          const fu = await getUserById(friendId);
          replyToSenderName = fu?.name || 'Friend';
        }
      }
    }

    const record: DirectMessageRecord = {
      id: crypto.randomUUID(),
      pairKey,
      senderId: user.id,
      recipientId: friendId,
      textEnc: encryptDmText(textBody),
      imageUrl,
      ...(replyToId && (replyToTextEnc || replyToHasImage)
        ? { replyToId, replyToTextEnc, replyToSenderName, replyToHasImage }
        : {}),
      reactions: {},
      deletedFor: [],
      createdAt: new Date().toISOString(),
      readAt: null,
    };

    await saveDirectMessage(record);
    res.status(201).json({ ok: true, message: serializeDm(record) });
  })
);

app.post(
  '/api/dm/:friendId/delete',
  requireAuth,
  wrap(async (req, res) => {
    const { session, user } = getReqAuth(req);
    if (session.role !== 'user' || !user) {
      res.status(403).json({ error: 'Forbidden.' });
      return;
    }
    const friendId = req.params.friendId.trim();
    const pairKey = makePairKey(user.id, friendId);
    const fr = (await listFriendships()).find((f) => f.pairKey === pairKey && f.status === 'accepted');
    if (!fr) {
      res.status(403).json({ error: 'Forbidden.' });
      return;
    }
    const mode = req.body?.mode === 'all' ? 'all' : req.body?.mode === 'selected' ? 'selected' : '';
    if (!mode) {
      res.status(400).json({ error: 'Invalid delete mode.' });
      return;
    }
    const selectedSet = new Set<string>(
      Array.isArray(req.body?.messageIds)
        ? req.body.messageIds.filter((x: unknown): x is string => typeof x === 'string')
        : []
    );
    const allMsgs = await listDirectMessagesForPair(pairKey, 300);
    const targets = allMsgs.filter((m) => {
      if ((m.deletedFor || []).includes(user.id)) return false;
      return mode === 'all' ? true : selectedSet.has(m.id);
    });
    await Promise.all(
      targets.map((m) => {
        m.deletedFor = Array.from(new Set([...(m.deletedFor || []), user.id]));
        return saveDirectMessage(m);
      })
    );
    res.json({ ok: true, deletedCount: targets.length });
  })
);

app.post(
  '/api/dm/:friendId/:messageId/react',
  requireAuth,
  wrap(async (req, res) => {
    const { session, user } = getReqAuth(req);
    if (session.role !== 'user' || !user) {
      res.status(403).json({ error: 'Forbidden.' });
      return;
    }
    const friendId = req.params.friendId.trim();
    const pairKey = makePairKey(user.id, friendId);
    const fr = (await listFriendships()).find((f) => f.pairKey === pairKey && f.status === 'accepted');
    if (!fr) {
      res.status(403).json({ error: 'Forbidden.' });
      return;
    }
    const emoji = typeof req.body?.emoji === 'string' ? req.body.emoji.trim().slice(0, 12) : '';
    if (!emoji) {
      res.status(400).json({ error: 'Emoji required.' });
      return;
    }
    const msg = await getDirectMessageById(req.params.messageId.trim());
    if (!msg || msg.pairKey !== pairKey) {
      res.status(404).json({ error: 'Message not found.' });
      return;
    }

    const reactions = { ...(msg.reactions || {}) };
    const list = Array.isArray(reactions[emoji]) ? [...reactions[emoji]] : [];
    const idx = list.indexOf(user.id);
    if (idx >= 0) {
      list.splice(idx, 1);
    } else {
      list.push(user.id);
    }
    if (list.length > 0) reactions[emoji] = list;
    else delete reactions[emoji];

    msg.reactions = reactions;
    await saveDirectMessage(msg);
    res.json({ ok: true, message: serializeDm(msg) });
  })
);

// ======================== MASKED GROUPS & GROUP CHAT ========================

function buildGroupSummary(
  g: GroupRecord,
  currentUserId: string,
  allUsers: UserRecord[],
  allFriendships: FriendshipRecord[],
  messages: GroupMessageRecord[]
) {
  const usersById = new Map(allUsers.map((u) => [u.id, u]));
  const activeMembers = g.memberIds
    .map((mid) => usersById.get(mid))
    .filter((u): u is UserRecord => Boolean(u && u.status === 'active'));

  const members = activeMembers.map((u) => {
    let relation: 'self' | 'none' | 'friends' | 'outgoing' | 'incoming' = 'none';
    let friendshipId: string | undefined;
    if (u.id === currentUserId) {
      relation = 'self';
    } else {
      const pairKey = makePairKey(currentUserId, u.id);
      const rel = allFriendships.find((f) => f.pairKey === pairKey);
      if (rel) {
        friendshipId = rel.id;
        if (rel.status === 'accepted') relation = 'friends';
        else if (rel.requesterId === currentUserId) relation = 'outgoing';
        else relation = 'incoming';
      }
    }
    return {
      userId: u.id,
      tempId: g.memberTempIds?.[u.id] || 'Mb0',
      maskedName: maskDisplayName(u.name),
      maskedUsername: maskUsername(u.username),
      avatarUrl: u.avatarUrl || '',
      avatarColor: u.avatarColor || '#CFA35B',
      isOnline: computeIsUserOnline(u),
      isCreator: u.id === g.creatorId,
      isMe: u.id === currentUserId,
      relation,
      ...(friendshipId ? { friendshipId } : {}),
    };
  });

  const collageAvatars = activeMembers.slice(0, 4).map((u) => ({
    url: u.avatarUrl || '',
    color: u.avatarColor || '#CFA35B',
    name: maskDisplayName(u.name),
  }));

  const visibleMsgs = messages.filter((m) => !(m.deletedFor || []).includes(currentUserId));
  const lastReadAt = g.readByUserAt?.[currentUserId]
    ? new Date(g.readByUserAt[currentUserId]).getTime()
    : 0;
  const unreadCount = visibleMsgs.filter(
    (m) => m.senderId !== currentUserId && new Date(m.createdAt).getTime() > lastReadAt
  ).length;
  const lastMessageAt =
    visibleMsgs.length > 0 ? visibleMsgs[visibleMsgs.length - 1].createdAt : null;

  return {
    id: g.id,
    name: g.name,
    description: g.description || '',
    avatarUrl: g.avatarUrl || '',
    creatorId: g.creatorId,
    memberCount: members.length,
    collageAvatars,
    members,
    unreadCount,
    lastMessageAt,
    createdAt: g.createdAt,
  };
}

app.get(
  '/api/groups',
  requireAuth,
  wrap(async (req, res) => {
    const { session, user } = getReqAuth(req);
    if (session.role !== 'user' || !user) {
      res.json({ groups: [] });
      return;
    }
    const [allGroups, allUsers, allFriendships] = await Promise.all([
      listGroups(),
      listUsers(),
      listFriendships(),
    ]);
    const mine = allGroups.filter((g) => g.memberIds.includes(user.id));
    const summaries = await Promise.all(
      mine.map(async (g) => {
        const msgs = await listGroupMessages(g.id, 120);
        return buildGroupSummary(g, user.id, allUsers, allFriendships, msgs);
      })
    );
    summaries.sort((a, b) => {
      if (a.unreadCount !== b.unreadCount) return b.unreadCount - a.unreadCount;
      const ta = a.lastMessageAt ? new Date(a.lastMessageAt).getTime() : new Date(a.createdAt).getTime();
      const tb = b.lastMessageAt ? new Date(b.lastMessageAt).getTime() : new Date(b.createdAt).getTime();
      return tb - ta;
    });
    res.json({ groups: summaries });
  })
);

app.post(
  '/api/groups',
  requireAuth,
  wrap(async (req, res) => {
    const { session, user } = getReqAuth(req);
    if (session.role !== 'user' || !user) {
      res.status(403).json({ error: 'Only VIP members can create groups.' });
      return;
    }
    const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 60) : '';
    const description =
      typeof req.body?.description === 'string' ? req.body.description.trim().slice(0, 160) : '';
    const avatarUrl = typeof req.body?.avatarUrl === 'string' ? req.body.avatarUrl.trim() : '';
    const inviteUserIds: string[] = Array.isArray(req.body?.inviteUserIds)
      ? Array.from(
          new Set<string>(
            req.body.inviteUserIds.filter(
              (x: unknown): x is string => typeof x === 'string' && x.trim().length > 0 && x !== user.id
            )
          )
        ).slice(0, 30)
      : [];

    if (name.length < 2) {
      res.status(400).json({ error: 'Group name must be at least 2 characters.' });
      return;
    }
    if (avatarUrl && !isSafeChatImageUrl(avatarUrl)) {
      res.status(400).json({ error: 'Group photo must be a compressed PNG/JPG/WebP image under 350 KB.' });
      return;
    }

    const [allUsers, allFriendships] = await Promise.all([listUsers(), listFriendships()]);
    const usersById = new Map(allUsers.map((u) => [u.id, u]));
    const validInvites = inviteUserIds.filter((id) => {
      const target = usersById.get(id);
      return target && target.status === 'active';
    });

    const nowIso = new Date().toISOString();
    const memberTempIds: Record<string, string> = {};
    memberTempIds[user.id] = assignGroupTempId(memberTempIds, user.name);

    const group: GroupRecord = {
      id: crypto.randomUUID(),
      name,
      description,
      avatarUrl,
      creatorId: user.id,
      memberIds: [user.id],
      pendingInviteIds: validInvites,
      memberTempIds,
      readByUserAt: { [user.id]: nowIso },
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const tasks: Promise<unknown>[] = [
      saveGroup(group),
      addActivity('user', user.name, `Created group "${name}" (${validInvites.length} invited).`),
    ];

    for (const targetId of validInvites) {
      const targetUser = usersById.get(targetId)!;
      tasks.push(
        saveNotification({
          id: crypto.randomUUID(),
          title: `Group Invite: ${name}`,
          message: `${user.name} (@${user.username}) invited you to join "${name}".`,
          html: '',
          targetMode: 'only_selected',
          targetUserIds: [targetId],
          targetUsername: targetUser.username,
          groupInviteId: group.id,
          groupInfo: {
            id: group.id,
            name,
            description,
            avatarUrl,
            memberCount: group.memberIds.length,
          },
          fromUser: {
            id: user.id,
            name: user.name,
            username: user.username,
            avatarUrl: user.avatarUrl || '',
            avatarHtml: user.avatarHtml || '',
            avatarFrameHtml: user.avatarFrameHtml || '',
            avatarColor: user.avatarColor || '#CFA35B',
          },
          readByUserIds: [],
          createdBy: user.name,
          createdAt: nowIso,
          updatedAt: nowIso,
        })
      );
    }

    await Promise.all(tasks);
    res.status(201).json({
      ok: true,
      group: buildGroupSummary(group, user.id, allUsers, allFriendships, []),
    });
  })
);

app.post(
  '/api/groups/:groupId/invite',
  requireAuth,
  wrap(async (req, res) => {
    const { session, user } = getReqAuth(req);
    if (session.role !== 'user' || !user) {
      res.status(403).json({ error: 'Forbidden.' });
      return;
    }
    const group = await getGroupById(req.params.groupId.trim());
    if (!group || !group.memberIds.includes(user.id)) {
      res.status(404).json({ error: 'Group not found.' });
      return;
    }
    const targetUserId = typeof req.body?.targetUserId === 'string' ? req.body.targetUserId.trim() : '';
    const targetUser = await getUserById(targetUserId);
    if (!targetUser || targetUser.status !== 'active') {
      res.status(404).json({ error: 'Member not found.' });
      return;
    }
    if (group.memberIds.includes(targetUserId)) {
      res.json({ ok: true, status: 'already_member' });
      return;
    }
    if (group.pendingInviteIds.includes(targetUserId)) {
      res.json({ ok: true, status: 'already_invited' });
      return;
    }
    const nowIso = new Date().toISOString();
    group.pendingInviteIds = [...group.pendingInviteIds, targetUserId];
    group.updatedAt = nowIso;
    await Promise.all([
      saveGroup(group),
      saveNotification({
        id: crypto.randomUUID(),
        title: `Group Invite: ${group.name}`,
        message: `${user.name} (@${user.username}) invited you to join "${group.name}".`,
        html: '',
        targetMode: 'only_selected',
        targetUserIds: [targetUserId],
        targetUsername: targetUser.username,
        groupInviteId: group.id,
        groupInfo: {
          id: group.id,
          name: group.name,
          description: group.description,
          avatarUrl: group.avatarUrl,
          memberCount: group.memberIds.length,
        },
        fromUser: {
          id: user.id,
          name: user.name,
          username: user.username,
          avatarUrl: user.avatarUrl || '',
          avatarHtml: user.avatarHtml || '',
          avatarFrameHtml: user.avatarFrameHtml || '',
          avatarColor: user.avatarColor || '#CFA35B',
        },
        readByUserIds: [],
        createdBy: user.name,
        createdAt: nowIso,
        updatedAt: nowIso,
      }),
    ]);
    res.json({ ok: true, status: 'invited' });
  })
);

app.post(
  '/api/groups/:groupId/respond',
  requireAuth,
  wrap(async (req, res) => {
    const { session, user } = getReqAuth(req);
    if (session.role !== 'user' || !user) {
      res.status(403).json({ error: 'Forbidden.' });
      return;
    }
    const groupId = req.params.groupId.trim();
    const action = req.body?.action === 'accept' ? 'accept' : req.body?.action === 'decline' ? 'decline' : '';
    if (!action) {
      res.status(400).json({ error: 'Invalid invite action.' });
      return;
    }
    const group = await getGroupById(groupId);
    const allNotifs = await listNotifications();
    const myInviteNotifs = allNotifs.filter(
      (n) => n.groupInviteId === groupId && (n.targetUserIds || []).includes(user.id)
    );
    if (!group) {
      await Promise.all(myInviteNotifs.map((n) => removeNotification(n.id)));
      res.status(404).json({ error: 'Group no longer exists.' });
      return;
    }
    group.pendingInviteIds = (group.pendingInviteIds || []).filter((id) => id !== user.id);
    const nowIso = new Date().toISOString();
    group.updatedAt = nowIso;

    if (action === 'accept') {
      if (!group.memberIds.includes(user.id)) {
        group.memberIds = [...group.memberIds, user.id];
      }
      if (!group.memberTempIds) group.memberTempIds = {};
      if (!group.memberTempIds[user.id]) {
        group.memberTempIds[user.id] = assignGroupTempId(group.memberTempIds, user.name);
      }
      if (!group.readByUserAt) group.readByUserAt = {};
      group.readByUserAt[user.id] = nowIso;
      await Promise.all([
        saveGroup(group),
        ...myInviteNotifs.map((n) => removeNotification(n.id)),
      ]);
      res.json({ ok: true, status: 'accepted' });
      return;
    }

    await Promise.all([
      saveGroup(group),
      ...myInviteNotifs.map((n) => removeNotification(n.id)),
    ]);
    res.json({ ok: true, status: 'declined' });
  })
);

app.post(
  '/api/groups/:groupId/leave',
  requireAuth,
  wrap(async (req, res) => {
    const { session, user } = getReqAuth(req);
    if (session.role !== 'user' || !user) {
      res.status(403).json({ error: 'Forbidden.' });
      return;
    }
    const group = await getGroupById(req.params.groupId.trim());
    if (!group || !group.memberIds.includes(user.id)) {
      res.status(404).json({ error: 'Group not found.' });
      return;
    }
    group.memberIds = group.memberIds.filter((id) => id !== user.id);
    if (group.readByUserAt) delete group.readByUserAt[user.id];
    group.updatedAt = new Date().toISOString();
    if (group.memberIds.length === 0) {
      await removeGroup(group.id);
    } else {
      await saveGroup(group);
    }
    res.json({ ok: true });
  })
);

app.get(
  '/api/groups/:groupId/messages',
  requireAuth,
  wrap(async (req, res) => {
    const { session, user } = getReqAuth(req);
    if (session.role !== 'user' || !user) {
      res.status(403).json({ error: 'Forbidden.' });
      return;
    }
    const group = await getGroupById(req.params.groupId.trim());
    if (!group || !group.memberIds.includes(user.id)) {
      res.status(403).json({ error: 'You are not a member of this group.' });
      return;
    }
    const [allMsgs, allUsers] = await Promise.all([listGroupMessages(group.id, 180), listUsers()]);
    const visible = allMsgs.filter((m) => !(m.deletedFor || []).includes(user.id));
    const usersById = new Map(allUsers.map((u) => [u.id, u]));
    const nowIso = new Date().toISOString();
    const lastRead = group.readByUserAt?.[user.id] ? new Date(group.readByUserAt[user.id]).getTime() : 0;
    const hasNew = visible.some(
      (m) => m.senderId !== user.id && new Date(m.createdAt).getTime() > lastRead
    );
    if (hasNew) {
      group.readByUserAt = { ...(group.readByUserAt || {}), [user.id]: nowIso };
      await saveGroup(group);
    }
    res.json({ messages: visible.map((m) => serializeGroupMessage(m, group, usersById)) });
  })
);

app.post(
  '/api/groups/:groupId/messages',
  requireAuth,
  wrap(async (req, res) => {
    const { session, user } = getReqAuth(req);
    if (session.role !== 'user' || !user) {
      res.status(403).json({ error: 'Forbidden.' });
      return;
    }
    const group = await getGroupById(req.params.groupId.trim());
    if (!group || !group.memberIds.includes(user.id)) {
      res.status(403).json({ error: 'You are not a member of this group.' });
      return;
    }
    const textBody = typeof req.body?.text === 'string' ? req.body.text.trim().slice(0, 2000) : '';
    const imageUrl = typeof req.body?.imageUrl === 'string' ? req.body.imageUrl.trim() : '';
    const replyToId = typeof req.body?.replyToId === 'string' ? req.body.replyToId.trim() : '';

    if (!textBody && !imageUrl) {
      res.status(400).json({ error: 'Message cannot be empty.' });
      return;
    }
    if (imageUrl && !isSafeChatImageUrl(imageUrl)) {
      res.status(400).json({ error: 'Photo must be a compressed PNG/JPG/WebP image under 350 KB.' });
      return;
    }

    const allUsers = await listUsers();
    const usersById = new Map(allUsers.map((u) => [u.id, u]));

    let replyToTextEnc = '';
    let replyToSenderLabel = '';
    let replyToHasImage = false;
    if (replyToId) {
      const targetMsg = await getGroupMessageById(replyToId);
      if (targetMsg && targetMsg.groupId === group.id) {
        replyToTextEnc = targetMsg.textEnc || '';
        replyToHasImage = Boolean(targetMsg.imageUrl);
        const tSender = usersById.get(targetMsg.senderId);
        const tCode = group.memberTempIds?.[targetMsg.senderId] || 'Mb0';
        replyToSenderLabel = tSender ? `${maskDisplayName(tSender.name)} (@${tCode})` : `@${tCode}`;
      }
    }

    const nowIso = new Date().toISOString();
    const record: GroupMessageRecord = {
      id: crypto.randomUUID(),
      groupId: group.id,
      senderId: user.id,
      textEnc: encryptDmText(textBody),
      imageUrl,
      ...(replyToId && (replyToTextEnc || replyToHasImage)
        ? { replyToId, replyToTextEnc, replyToSenderLabel, replyToHasImage }
        : {}),
      reactions: {},
      deletedFor: [],
      createdAt: nowIso,
    };

    group.readByUserAt = { ...(group.readByUserAt || {}), [user.id]: nowIso };
    group.updatedAt = nowIso;

    const tasks: Promise<unknown>[] = [saveGroupMessage(record), saveGroup(group)];

    // Send Bell notification for @all or @<tempId> mentions
    if (textBody) {
      const lowerText = textBody.toLowerCase();
      const myCode = group.memberTempIds?.[user.id] || 'Mb0';
      const mentionTargets = new Set<string>();
      if (/(?:^|\s)@all\b/i.test(textBody)) {
        for (const mid of group.memberIds) {
          if (mid !== user.id) mentionTargets.add(mid);
        }
      } else {
        for (const mid of group.memberIds) {
          if (mid === user.id) continue;
          const code = (group.memberTempIds?.[mid] || '').toLowerCase();
          if (code && new RegExp(`(?:^|\\s)@${code}\\b`, 'i').test(lowerText)) {
            mentionTargets.add(mid);
          }
        }
      }
      for (const tid of mentionTargets) {
        const tUser = usersById.get(tid);
        if (!tUser) continue;
        tasks.push(
          saveNotification({
            id: crypto.randomUUID(),
            title: `Mentioned in ${group.name}`,
            message: `@${myCode} mentioned you: "${textBody.slice(0, 90)}"`,
            html: '',
            targetMode: 'only_selected',
            targetUserIds: [tid],
            targetUsername: tUser.username,
            readByUserIds: [],
            createdBy: group.name,
            createdAt: nowIso,
            updatedAt: nowIso,
          })
        );
      }
    }

    await Promise.all(tasks);
    res.status(201).json({ ok: true, message: serializeGroupMessage(record, group, usersById) });
  })
);

app.post(
  '/api/groups/:groupId/messages/delete',
  requireAuth,
  wrap(async (req, res) => {
    const { session, user } = getReqAuth(req);
    if (session.role !== 'user' || !user) {
      res.status(403).json({ error: 'Forbidden.' });
      return;
    }
    const group = await getGroupById(req.params.groupId.trim());
    if (!group || !group.memberIds.includes(user.id)) {
      res.status(403).json({ error: 'Forbidden.' });
      return;
    }
    const mode = req.body?.mode === 'all' ? 'all' : req.body?.mode === 'selected' ? 'selected' : '';
    if (!mode) {
      res.status(400).json({ error: 'Invalid delete mode.' });
      return;
    }
    const selectedSet = new Set<string>(
      Array.isArray(req.body?.messageIds)
        ? req.body.messageIds.filter((x: unknown): x is string => typeof x === 'string')
        : []
    );
    const allMsgs = await listGroupMessages(group.id, 300);
    const targets = allMsgs.filter((m) => {
      if ((m.deletedFor || []).includes(user.id)) return false;
      return mode === 'all' ? true : selectedSet.has(m.id);
    });
    await Promise.all(
      targets.map((m) => {
        m.deletedFor = Array.from(new Set([...(m.deletedFor || []), user.id]));
        return saveGroupMessage(m);
      })
    );
    res.json({ ok: true, deletedCount: targets.length });
  })
);

app.post(
  '/api/groups/:groupId/messages/:messageId/react',
  requireAuth,
  wrap(async (req, res) => {
    const { session, user } = getReqAuth(req);
    if (session.role !== 'user' || !user) {
      res.status(403).json({ error: 'Forbidden.' });
      return;
    }
    const group = await getGroupById(req.params.groupId.trim());
    if (!group || !group.memberIds.includes(user.id)) {
      res.status(403).json({ error: 'Forbidden.' });
      return;
    }
    const emoji = typeof req.body?.emoji === 'string' ? req.body.emoji.trim().slice(0, 12) : '';
    if (!emoji) {
      res.status(400).json({ error: 'Emoji required.' });
      return;
    }
    const msg = await getGroupMessageById(req.params.messageId.trim());
    if (!msg || msg.groupId !== group.id) {
      res.status(404).json({ error: 'Message not found.' });
      return;
    }
    const reactions = { ...(msg.reactions || {}) };
    const list = Array.isArray(reactions[emoji]) ? [...reactions[emoji]] : [];
    const idx = list.indexOf(user.id);
    if (idx >= 0) list.splice(idx, 1);
    else list.push(user.id);
    if (list.length > 0) reactions[emoji] = list;
    else delete reactions[emoji];

    msg.reactions = reactions;
    await saveGroupMessage(msg);
    const allUsers = await listUsers();
    const usersById = new Map(allUsers.map((u) => [u.id, u]));
    res.json({ ok: true, message: serializeGroupMessage(msg, group, usersById) });
  })
);

// JSON error fallback for API routes
app.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  console.error('API Error:', err);
  const msg = err instanceof Error ? err.message : 'Unexpected server error.';
  res.status(500).json({ error: msg });
});

export default app;
