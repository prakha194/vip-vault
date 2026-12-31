import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import { getApps, initializeApp as initAdminApp } from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import multer from 'multer';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = __dirname;
const DATA_DIR = path.resolve(ROOT_DIR, 'data');
const STORE_PATH = path.resolve(DATA_DIR, 'vault_store.json');
const UPLOAD_APK_DIR = path.resolve(DATA_DIR, 'uploads');
const UPLOAD_ICON_DIR = path.resolve(DATA_DIR, 'icons');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOAD_APK_DIR, { recursive: true });
fs.mkdirSync(UPLOAD_ICON_DIR, { recursive: true });

// Load Firebase projectId (no IAM required for verifyIdToken)
let firebaseProjectId = process.env.FIREBASE_PROJECT_ID || '';
try {
  const cfgPath = path.resolve(ROOT_DIR, 'firebase-applet-config.json');
  if (fs.existsSync(cfgPath)) {
    const rawCfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    if (typeof rawCfg.projectId === 'string' && rawCfg.projectId && rawCfg.projectId !== 'remixed-project-id') {
      firebaseProjectId = rawCfg.projectId;
    }
  }
} catch (err) {
  console.error('Could not read firebase-applet-config.json:', err);
}

const adminApp =
  getApps().length > 0
    ? getApps()[0]
    : initAdminApp(firebaseProjectId ? { projectId: firebaseProjectId } : undefined);
const adminAuth = getAdminAuth(adminApp);

const SESSION_COOKIE = 'kv_session';
const DAY_MS = 24 * 60 * 60 * 1000;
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

interface UserRecord {
  id: string;
  name: string;
  username: string;
  realIdentity: string;
  note: string;
  greetingNote: string;
  avatarColor: string;
  status: 'active' | 'suspended';
  passwordHash: string;
  passwordSalt: string;
  passwordUpdatedAt: string;
  createdAt: string;
  lastLoginAt: string | null;
  lastReminderAt: string | null;
  reminderSnoozedUntil: string | null;
  totalDownloads: number;
}

interface FileRecord {
  id: string;
  name: string;
  version: string;
  category: string;
  description: string;
  iconUrl: string;
  storedIconName: string;
  externalUrl: string;
  directFileName: string;
  directFileSize: number;
  storedFileName: string;
  accessMode: 'all_except' | 'only_selected';
  hiddenFromUserIds: string[];
  allowedUserIds: string[];
  downloadCount: number;
  publishedAt: string;
  updatedAt: string;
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

interface VaultStore {
  admin: AdminRecord | null;
  settings: SettingsRecord;
  users: UserRecord[];
  files: FileRecord[];
  signupRequests: SignupRequestRecord[];
  sessions: SessionRecord[];
  activityLogs: ActivityRecord[];
}

function createInitialStore(): VaultStore {
  const now = new Date().toISOString();
  return {
    admin: null,
    settings: {
      vaultName: 'Keystone Vault',
      welcomeSubtitle: 'Private member releases curated and controlled by the vault owner.',
      signupNotice:
        'Please share your real identity so we can verify your request — without it, getting VIP access is hard 🤗',
      reminderIntervalDays: 7,
      defaultSessionDays: 7,
      allowSignups: true,
    },
    users: [],
    files: [
      {
        id: 'file-keystone-suite',
        name: 'Keystone Companion',
        version: '2.4.1',
        category: 'Utility',
        description:
          'Core VIP launcher and encrypted configuration helper for Android devices. Attach your APK file or external link anytime from Edit.',
        iconUrl: BUILTIN_ICON_PATHS[0],
        storedIconName: '',
        externalUrl: '',
        directFileName: '',
        directFileSize: 0,
        storedFileName: '',
        accessMode: 'all_except',
        hiddenFromUserIds: [],
        allowedUserIds: [],
        downloadCount: 0,
        publishedAt: now,
        updatedAt: now,
      },
      {
        id: 'file-prism-player',
        name: 'Prism Media Hub',
        version: '1.9.0',
        category: 'Media',
        description:
          'Lightweight high-bitrate streaming and offline playback build prepared for approved members.',
        iconUrl: BUILTIN_ICON_PATHS[1],
        storedIconName: '',
        externalUrl: '',
        directFileName: '',
        directFileSize: 0,
        storedFileName: '',
        accessMode: 'all_except',
        hiddenFromUserIds: [],
        allowedUserIds: [],
        downloadCount: 0,
        publishedAt: now,
        updatedAt: now,
      },
      {
        id: 'file-orbit-tunnel',
        name: 'Orbit Shield',
        version: '3.1.2',
        category: 'Network',
        description:
          'Private network profile manager with custom DNS presets and split routing.',
        iconUrl: BUILTIN_ICON_PATHS[2],
        storedIconName: '',
        externalUrl: '',
        directFileName: '',
        directFileSize: 0,
        storedFileName: '',
        accessMode: 'all_except',
        hiddenFromUserIds: [],
        allowedUserIds: [],
        downloadCount: 0,
        publishedAt: now,
        updatedAt: now,
      },
    ],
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

function loadStore(): VaultStore {
  try {
    if (fs.existsSync(STORE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8'));
      const fallback = createInitialStore();
      return {
        admin: parsed.admin ?? null,
        settings: { ...fallback.settings, ...(parsed.settings || {}) },
        users: Array.isArray(parsed.users) ? parsed.users : [],
        files: Array.isArray(parsed.files) ? parsed.files : fallback.files,
        signupRequests: Array.isArray(parsed.signupRequests) ? parsed.signupRequests : [],
        sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
        activityLogs: Array.isArray(parsed.activityLogs) ? parsed.activityLogs : [],
      };
    }
  } catch (err) {
    console.error('Failed to read vault store, creating fresh store:', err);
  }
  const fresh = createInitialStore();
  saveStore(fresh);
  return fresh;
}

function saveStore(store: VaultStore): void {
  const tmpPath = `${STORE_PATH}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(store, null, 2), 'utf8');
  fs.renameSync(tmpPath, STORE_PATH);
}

let store: VaultStore = loadStore();

function logActivity(
  type: ActivityRecord['type'],
  actor: string,
  message: string
): void {
  store.activityLogs.unshift({
    id: crypto.randomUUID(),
    type,
    actor: actor.slice(0, 80),
    message: message.slice(0, 240),
    createdAt: new Date().toISOString(),
  });
  if (store.activityLogs.length > 200) {
    store.activityLogs = store.activityLogs.slice(0, 200);
  }
}

function pruneExpiredSessions(): void {
  const now = Date.now();
  const before = store.sessions.length;
  store.sessions = store.sessions.filter((s) => new Date(s.expiresAt).getTime() > now);
  if (store.sessions.length !== before) {
    saveStore(store);
  }
}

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
  return isSafeHttpUrl(trimmed);
}

function sanitizeDownloadFilename(name: string): string {
  const cleaned = path.basename(name).replace(/[^a-zA-Z0-9._-]/g, '_');
  return cleaned || 'app-release.apk';
}

function parseUserAgentLabel(ua: string | undefined): string {
  if (!ua) return 'Unknown browser';
  const lower = ua.toLowerCase();
  const os = lower.includes('android')
    ? 'Android'
    : lower.includes('iphone') || lower.includes('ipad')
      ? 'iOS'
      : lower.includes('mac os')
        ? 'macOS'
        : lower.includes('windows')
          ? 'Windows'
          : lower.includes('linux')
            ? 'Linux'
            : 'Device';
  const browser = lower.includes('edg/')
    ? 'Edge'
    : lower.includes('chrome/')
      ? 'Chrome'
      : lower.includes('firefox/')
        ? 'Firefox'
        : lower.includes('safari/')
          ? 'Safari'
          : 'Browser';
  return `${browser} · ${os}`;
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
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(req: Request, res: Response): void {
  const parts = [`${SESSION_COOKIE}=`, 'Path=/', 'HttpOnly', 'Max-Age=0'];
  if (isHttpsRequest(req)) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function getAuthenticatedSession(req: Request): {
  session: SessionRecord;
  user?: UserRecord;
} | null {
  pruneExpiredSessions();
  const cookies = parseCookies(req);
  const rawToken = cookies[SESSION_COOKIE];
  if (!rawToken || rawToken.length < 20) return null;
  const digest = hashToken(rawToken);
  const session = store.sessions.find((s) => s.tokenHash === digest);
  if (!session) return null;
  if (new Date(session.expiresAt).getTime() <= Date.now()) {
    store.sessions = store.sessions.filter((s) => s.id !== session.id);
    saveStore(store);
    return null;
  }
  if (session.role === 'admin') {
    if (!store.admin || store.admin.uid !== session.userId) return null;
    session.lastSeenAt = new Date().toISOString();
    return { session };
  }
  const user = store.users.find((u) => u.id === session.userId);
  if (!user || user.status !== 'active') return null;
  session.lastSeenAt = new Date().toISOString();
  return { session, user };
}

function createSession(
  req: Request,
  res: Response,
  role: 'admin' | 'user',
  userId: string,
  days: number
): SessionRecord {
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
    userAgentLabel: parseUserAgentLabel(req.headers['user-agent']),
  };
  store.sessions.unshift(record);
  if (store.sessions.length > 200) {
    store.sessions = store.sessions.slice(0, 200);
  }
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
    // If admin manually cleared lastReminderAt, trigger reminder immediately;
    // otherwise check elapsed time since referenceStart.
    if (lastReminderAt === null) return true;
    const elapsed = now - new Date(referenceStart).getTime();
    return elapsed >= Math.max(1, intervalDays) * DAY_MS;
  }
  const elapsed = now - new Date(lastReminderAt).getTime();
  return elapsed >= Math.max(1, intervalDays) * DAY_MS;
}

function isPasscodeTaken(passcode: string, excludeUserId?: string, excludeAdmin = false): boolean {
  if (!excludeAdmin && store.admin?.passwordHash && store.admin?.passwordSalt) {
    if (verifyPassword(passcode, store.admin.passwordHash, store.admin.passwordSalt)) {
      return true;
    }
  }
  for (const user of store.users) {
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

function serializeFile(file: FileRecord) {
  return {
    id: file.id,
    name: file.name,
    version: file.version,
    category: file.category,
    description: file.description,
    iconUrl: file.iconUrl,
    externalUrl: file.externalUrl,
    directFileName: file.directFileName,
    directFileSize: file.directFileSize,
    hasDirectFile: Boolean(file.storedFileName),
    accessMode: file.accessMode,
    hiddenFromUserIds: file.hiddenFromUserIds,
    allowedUserIds: file.allowedUserIds,
    downloadCount: file.downloadCount,
    publishedAt: file.publishedAt,
    updatedAt: file.updatedAt,
  };
}

function serializeUserForAdmin(user: UserRecord) {
  const activeSessionCount = store.sessions.filter(
    (s) => s.role === 'user' && s.userId === user.id && new Date(s.expiresAt).getTime() > Date.now()
  ).length;
  return {
    id: user.id,
    name: user.name,
    username: user.username,
    realIdentity: user.realIdentity,
    note: user.note,
    greetingNote: user.greetingNote,
    avatarColor: user.avatarColor,
    status: user.status,
    createdAt: user.createdAt,
    passwordUpdatedAt: user.passwordUpdatedAt,
    lastLoginAt: user.lastLoginAt,
    lastReminderAt: user.lastReminderAt,
    totalDownloads: user.totalDownloads,
    activeSessionCount,
  };
}

function buildAdminDashboard() {
  pruneExpiredSessions();
  const activeUsers = store.users.filter((u) => u.status === 'active').length;
  const pendingRequests = store.signupRequests.filter((r) => r.status === 'pending').length;
  const totalDownloads = store.files.reduce((sum, f) => sum + (f.downloadCount || 0), 0);
  const sessions = store.sessions.map((s) => ({
    id: s.id,
    role: s.role,
    userId: s.userId,
    userName:
      s.role === 'admin'
        ? `${store.admin?.name || 'Admin'} (Owner)`
        : store.users.find((u) => u.id === s.userId)?.name || 'Deleted User',
    createdAt: s.createdAt,
    expiresAt: s.expiresAt,
    lastSeenAt: s.lastSeenAt,
    userAgentLabel: s.userAgentLabel,
  }));

  return {
    settings: store.settings,
    admin: store.admin
      ? {
          uid: store.admin.uid,
          email: store.admin.email,
          name: store.admin.name,
          picture: store.admin.picture,
          lockedAt: store.admin.lockedAt,
          hasPasscode: Boolean(store.admin.passwordHash),
        }
      : null,
    users: store.users.map(serializeUserForAdmin),
    files: store.files.map(serializeFile),
    signupRequests: store.signupRequests,
    sessions,
    activityLogs: store.activityLogs.slice(0, 80),
    stats: {
      activeUsers,
      totalUsers: store.users.length,
      publishedFiles: store.files.length,
      pendingRequests,
      totalDownloads,
      activeSessions: sessions.length,
    },
  };
}

function deleteFileSafely(dir: string, filename: string): void {
  if (!filename) return;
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
  if (!entry || now > entry.resetAt) {
    return true;
  }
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

// Multer storage for APKs and Icons (strictly validated and confined)
const allowedApkExts = new Set(['.apk', '.xapk', '.apks', '.zip', '.aab']);
const allowedIconExts = new Set(['.png', '.jpg', '.jpeg', '.webp']);

const uploadMiddleware = multer({
  storage: multer.diskStorage({
    destination: (_req, file, cb) => {
      if (file.fieldname === 'iconFile') {
        cb(null, UPLOAD_ICON_DIR);
      } else {
        cb(null, UPLOAD_APK_DIR);
      }
    },
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase();
      if (file.fieldname === 'iconFile') {
        const safeExt = allowedIconExts.has(ext) ? ext : '.png';
        cb(null, `${crypto.randomUUID()}${safeExt}`);
      } else {
        const safeExt = allowedApkExts.has(ext) ? ext : '.apk';
        cb(null, `${crypto.randomUUID()}${safeExt}`);
      }
    },
  }),
  limits: {
    fileSize: 150 * 1024 * 1024, // 150 MB max APK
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

// CSRF protection on state-changing API routes
function verifyCsrf(req: Request, res: Response, next: NextFunction): void {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    next();
    return;
  }
  const customHeader = req.headers['x-requested-with'];
  if (customHeader === 'KeystoneVault') {
    next();
    return;
  }
  const origin = req.headers.origin;
  const host = (req.headers['x-forwarded-host'] || req.headers.host || '').toString().split(',')[0].trim();
  if (origin && host) {
    try {
      const originHost = new URL(origin).host;
      if (originHost === host) {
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

// Auth helpers
function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const auth = getAuthenticatedSession(req);
  if (!auth) {
    res.status(401).json({ error: 'Your session expired or you are not signed in.' });
    return;
  }
  (req as Request & { vaultAuth?: typeof auth }).vaultAuth = auth;
  next();
}

function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  const auth = getAuthenticatedSession(req);
  if (!auth || auth.session.role !== 'admin') {
    res.status(403).json({ error: 'Admin access required.' });
    return;
  }
  (req as Request & { vaultAuth?: typeof auth }).vaultAuth = auth;
  next();
}

function getReqAuth(req: Request) {
  return (req as Request & { vaultAuth: { session: SessionRecord; user?: UserRecord } }).vaultAuth;
}

// Public vault metadata (no PII, no files)
app.get('/api/public/config', (_req, res) => {
  res.json({
    vaultName: store.settings.vaultName,
    welcomeSubtitle: store.settings.welcomeSubtitle,
    signupNotice: store.settings.signupNotice,
    allowSignups: store.settings.allowSignups,
    adminLocked: Boolean(store.admin),
  });
});

// Safe icon serving (strict filename pattern + path confinement)
app.get('/api/icons/:filename', (req, res) => {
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
app.get('/api/auth/me', (req, res) => {
  const auth = getAuthenticatedSession(req);
  if (!auth) {
    res.json({ authenticated: false, session: null });
    return;
  }
  const { session, user } = auth;
  if (session.role === 'admin' && store.admin) {
    const reminderDue = store.admin.passwordHash
      ? isReminderDue(
          store.admin.lastReminderAt,
          null,
          store.admin.passwordUpdatedAt || store.admin.lockedAt,
          store.settings.reminderIntervalDays
        )
      : false;
    res.json({
      authenticated: true,
      session: {
        role: 'admin',
        userId: store.admin.uid,
        name: store.admin.name,
        email: store.admin.email,
        picture: store.admin.picture,
        sessionStartedAt: session.createdAt,
        sessionExpiresAt: session.expiresAt,
        reminderDue,
        reminderIntervalDays: store.settings.reminderIntervalDays,
        lastReminderAt: store.admin.lastReminderAt || null,
        hasPassword: Boolean(store.admin.passwordHash),
        adminLockedAt: store.admin.lockedAt,
      },
    });
    return;
  }
  if (user) {
    const reminderDue = isReminderDue(
      user.lastReminderAt,
      user.reminderSnoozedUntil,
      user.lastLoginAt || user.createdAt,
      store.settings.reminderIntervalDays
    );
    res.json({
      authenticated: true,
      session: {
        role: 'user',
        userId: user.id,
        name: user.name,
        username: user.username,
        avatarColor: user.avatarColor,
        greetingNote: user.greetingNote,
        sessionStartedAt: session.createdAt,
        sessionExpiresAt: session.expiresAt,
        reminderDue,
        reminderIntervalDays: store.settings.reminderIntervalDays,
        lastReminderAt: user.lastReminderAt,
        hasPassword: true,
      },
    });
    return;
  }
  res.json({ authenticated: false, session: null });
});

// Admin Google Sign-In (First verified Google account locks Admin on server!)
app.post('/api/auth/admin-login', async (req, res) => {
  try {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token) {
      res.status(401).json({ error: 'Missing Google ID token.' });
      return;
    }

    const decoded = await adminAuth.verifyIdToken(token);
    if (!decoded.email || decoded.email_verified !== true) {
      res.status(403).json({ error: 'A verified Google email account is required.' });
      return;
    }

    if (!store.admin) {
      store.admin = {
        uid: decoded.uid,
        email: decoded.email,
        name: decoded.name || decoded.email.split('@')[0] || 'Vault Admin',
        picture: typeof decoded.picture === 'string' ? decoded.picture : '',
        lockedAt: new Date().toISOString(),
        lastReminderAt: new Date().toISOString(),
      };
      logActivity(
        'security',
        store.admin.name,
        `Locked server admin ownership to ${store.admin.email}.`
      );
    } else if (store.admin.uid !== decoded.uid) {
      logActivity(
        'security',
        decoded.email,
        'Blocked unauthorized Google admin sign-in attempt.'
      );
      saveStore(store);
      res.status(403).json({
        error: 'Admin access is already permanently locked to the original Google owner.',
      });
      return;
    } else {
      if (decoded.picture && !store.admin.picture) {
        store.admin.picture = decoded.picture;
      }
      logActivity('auth', store.admin.name, 'Admin signed in via Google.');
    }

    createSession(req, res, 'admin', store.admin.uid, store.settings.defaultSessionDays || 7);
    saveStore(store);

    res.json({
      ok: true,
      lockedJustNow: store.admin.uid === decoded.uid,
      admin: {
        uid: store.admin.uid,
        email: store.admin.email,
        name: store.admin.name,
        picture: store.admin.picture,
        lockedAt: store.admin.lockedAt,
      },
    });
  } catch (err) {
    console.error('Admin token verification failed:', err);
    res.status(401).json({ error: 'Could not verify Google sign-in token. Please try again.' });
  }
});

// VIP Passcode Login (7-day persistent session!)
app.post('/api/auth/passcode-login', (req, res) => {
  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown')
    .toString()
    .split(',')[0]
    .trim();
  if (!checkLoginRateLimit(ip)) {
    res.status(429).json({ error: 'Too many attempts. Please wait a few minutes and try again.' });
    return;
  }

  const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
  if (!passcode || passcode.length < 3 || passcode.length > 128) {
    res.status(400).json({ error: 'Please enter a valid access passcode.' });
    return;
  }

  // Check if admin also configured an optional passcode
  if (
    store.admin?.passwordHash &&
    store.admin?.passwordSalt &&
    verifyPassword(passcode, store.admin.passwordHash, store.admin.passwordSalt)
  ) {
    clearLoginFailures(ip);
    createSession(req, res, 'admin', store.admin.uid, store.settings.defaultSessionDays || 7);
    logActivity('auth', store.admin.name, 'Admin signed in with master passcode.');
    saveStore(store);
    res.json({ ok: true, role: 'admin' });
    return;
  }

  // Find matching VIP user by passcode
  const matchedUser = store.users.find((u) =>
    verifyPassword(passcode, u.passwordHash, u.passwordSalt)
  );

  if (!matchedUser) {
    recordLoginFailure(ip);
    logActivity('security', 'Visitor', 'Failed passcode login attempt.');
    saveStore(store);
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
  if (!matchedUser.lastReminderAt) {
    matchedUser.lastReminderAt = nowIso;
  }
  const sessionDays = Math.max(1, store.settings.defaultSessionDays || 7);
  createSession(req, res, 'user', matchedUser.id, sessionDays);
  logActivity('auth', matchedUser.name, `Signed in via passcode (${sessionDays}-day session).`);
  saveStore(store);

  res.json({ ok: true, role: 'user', name: matchedUser.name });
});

// Logout
app.post('/api/auth/logout', (req, res) => {
  const cookies = parseCookies(req);
  const rawToken = cookies[SESSION_COOKIE];
  if (rawToken) {
    const digest = hashToken(rawToken);
    store.sessions = store.sessions.filter((s) => s.tokenHash !== digest);
    saveStore(store);
  }
  clearSessionCookie(req, res);
  res.json({ ok: true });
});

// Public "Not VIP? Sign up" Request
app.post('/api/signup-requests', (req, res) => {
  if (!store.settings.allowSignups) {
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

  store.signupRequests.unshift(record);
  if (store.signupRequests.length > 300) {
    store.signupRequests = store.signupRequests.slice(0, 300);
  }
  logActivity('signup', realName, `Submitted VIP access request (${contact}).`);
  saveStore(store);

  res.status(201).json({ ok: true, id: record.id });
});

// Authenticated user vault file list
app.get('/api/vault/files', requireAuth, (req, res) => {
  const { session, user } = getReqAuth(req);
  const files =
    session.role === 'admin'
      ? store.files.map(serializeFile)
      : store.files
          .filter((file) => user && canUserAccessFile(file, user.id))
          .map((file) => ({
            id: file.id,
            name: file.name,
            version: file.version,
            category: file.category,
            description: file.description,
            iconUrl: file.iconUrl,
            externalUrl: file.externalUrl,
            directFileName: file.directFileName,
            directFileSize: file.directFileSize,
            hasDirectFile: Boolean(file.storedFileName),
            downloadCount: file.downloadCount,
            publishedAt: file.publishedAt,
            updatedAt: file.updatedAt,
          }));
  res.json({ files });
});

// Authenticated direct APK download (checks per-user access!)
app.get('/api/files/:id/download', requireAuth, (req, res) => {
  const { session, user } = getReqAuth(req);
  const file = store.files.find((f) => f.id === req.params.id);
  if (!file) {
    res.status(404).json({ error: 'File not found.' });
    return;
  }
  if (session.role !== 'admin' && (!user || !canUserAccessFile(file, user.id))) {
    res.status(403).json({ error: 'You do not have access to this file.' });
    return;
  }
  if (!file.storedFileName) {
    res.status(404).json({ error: 'No direct APK file is attached to this entry.' });
    return;
  }
  const safeName = path.basename(file.storedFileName);
  const resolved = path.resolve(UPLOAD_APK_DIR, safeName);
  if (!resolved.startsWith(UPLOAD_APK_DIR + path.sep) || !fs.existsSync(resolved)) {
    res.status(404).json({ error: 'Stored APK file could not be found.' });
    return;
  }

  file.downloadCount += 1;
  if (user) {
    user.totalDownloads += 1;
    logActivity('file', user.name, `Downloaded ${file.name} (${file.directFileName}).`);
  } else if (store.admin) {
    logActivity('file', store.admin.name, `Downloaded ${file.name}.`);
  }
  saveStore(store);

  const downloadName = sanitizeDownloadFilename(file.directFileName || `${file.name}.apk`);
  res.setHeader('Content-Disposition', `attachment; filename="${downloadName}"`);
  res.setHeader('Content-Type', 'application/vnd.android.package-archive');
  res.sendFile(resolved);
});

// Track external link click download count
app.post('/api/files/:id/track-external', requireAuth, (req, res) => {
  const { session, user } = getReqAuth(req);
  const file = store.files.find((f) => f.id === req.params.id);
  if (!file || !file.externalUrl) {
    res.status(404).json({ error: 'External link not found.' });
    return;
  }
  if (session.role !== 'admin' && (!user || !canUserAccessFile(file, user.id))) {
    res.status(403).json({ error: 'You do not have access to this file.' });
    return;
  }
  file.downloadCount += 1;
  if (user) {
    user.totalDownloads += 1;
    logActivity('file', user.name, `Opened external download for ${file.name}.`);
  }
  saveStore(store);
  res.json({ ok: true, downloadCount: file.downloadCount });
});

// Profile update (name, greeting, avatar color — for user or admin)
app.put('/api/profile', requireAuth, (req, res) => {
  const { session, user } = getReqAuth(req);
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const greetingNote = typeof req.body?.greetingNote === 'string' ? req.body.greetingNote.trim() : '';
  const avatarColor = typeof req.body?.avatarColor === 'string' ? req.body.avatarColor.trim() : '';

  if (name.length < 2 || name.length > 80) {
    res.status(400).json({ error: 'Name must be between 2 and 80 characters.' });
    return;
  }

  if (session.role === 'admin' && store.admin) {
    store.admin.name = name;
    logActivity('auth', name, 'Admin updated display profile.');
    saveStore(store);
    res.json({ ok: true, name });
    return;
  }

  if (user) {
    user.name = name;
    if (greetingNote.length <= 160) user.greetingNote = greetingNote;
    if (/^#[0-9a-fA-F]{6}$/.test(avatarColor)) user.avatarColor = avatarColor;
    logActivity('user', user.name, 'Updated personal profile settings.');
    saveStore(store);
    res.json({ ok: true, name: user.name, greetingNote: user.greetingNote, avatarColor: user.avatarColor });
    return;
  }

  res.status(404).json({ error: 'Account not found.' });
});

// Change password/passcode (admin or VIP user who knows their current password)
app.put('/api/profile/password', requireAuth, (req, res) => {
  const { session, user } = getReqAuth(req);
  const currentPassword = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword.trim() : '';
  const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword.trim() : '';

  if (newPassword.length < 4 || newPassword.length > 100) {
    res.status(400).json({ error: 'New passcode must be 4–100 characters long.' });
    return;
  }

  if (session.role === 'admin' && store.admin) {
    if (store.admin.passwordHash && store.admin.passwordSalt) {
      if (!verifyPassword(currentPassword, store.admin.passwordHash, store.admin.passwordSalt)) {
        res.status(401).json({ error: 'Current passcode does not match.' });
        return;
      }
    }
    if (isPasscodeTaken(newPassword, undefined, true)) {
      res.status(409).json({ error: 'That passcode is already assigned to a VIP user. Choose a unique one.' });
      return;
    }
    const { hash, salt } = hashPassword(newPassword);
    store.admin.passwordHash = hash;
    store.admin.passwordSalt = salt;
    store.admin.passwordUpdatedAt = new Date().toISOString();
    store.admin.lastReminderAt = new Date().toISOString();
    logActivity('security', store.admin.name, 'Updated admin passcode.');
    saveStore(store);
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

  if (isPasscodeTaken(newPassword, user.id, false)) {
    res.status(409).json({ error: 'That passcode is unavailable. Please choose a different one.' });
    return;
  }

  const { hash, salt } = hashPassword(newPassword);
  user.passwordHash = hash;
  user.passwordSalt = salt;
  const nowIso = new Date().toISOString();
  user.passwordUpdatedAt = nowIso;
  user.lastReminderAt = nowIso;
  user.reminderSnoozedUntil = null;
  logActivity('security', user.name, 'Changed personal VIP passcode.');
  saveStore(store);
  res.json({ ok: true });
});

// Weekly password check-in ("Still remember password? 😁")
app.post('/api/profile/checkin', requireAuth, (req, res) => {
  const { session, user } = getReqAuth(req);
  const mode = req.body?.mode === 'verify' ? 'verify' : req.body?.mode === 'snooze' ? 'snooze' : 'confirm';
  const currentPassword = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword.trim() : '';
  const nowIso = new Date().toISOString();

  if (session.role === 'admin' && store.admin) {
    if (mode === 'verify' && store.admin.passwordHash && store.admin.passwordSalt) {
      if (!verifyPassword(currentPassword, store.admin.passwordHash, store.admin.passwordSalt)) {
        res.status(401).json({ error: 'That did not match your current passcode.' });
        return;
      }
    }
    store.admin.lastReminderAt = nowIso;
    saveStore(store);
    res.json({ ok: true, verified: mode === 'verify', reminderDue: false });
    return;
  }

  if (!user) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }

  if (mode === 'verify') {
    if (!verifyPassword(currentPassword, user.passwordHash, user.passwordSalt)) {
      res.status(401).json({ error: 'That did not match your current passcode. You can change it in Profile Settings.' });
      return;
    }
    user.lastReminderAt = nowIso;
    user.reminderSnoozedUntil = null;
    logActivity('auth', user.name, 'Verified passcode during weekly check-in.');
    saveStore(store);
    res.json({ ok: true, verified: true, reminderDue: false });
    return;
  }

  if (mode === 'snooze') {
    user.reminderSnoozedUntil = new Date(Date.now() + DAY_MS).toISOString();
    saveStore(store);
    res.json({ ok: true, verified: false, reminderDue: false });
    return;
  }

  user.lastReminderAt = nowIso;
  user.reminderSnoozedUntil = null;
  logActivity('auth', user.name, 'Confirmed remembering passcode on weekly check-in.');
  saveStore(store);
  res.json({ ok: true, verified: false, reminderDue: false });
});

// ======================== ADMIN ROUTES ========================

app.get('/api/admin/dashboard', requireAdmin, (_req, res) => {
  res.json(buildAdminDashboard());
});

// Update Vault Settings
app.put('/api/admin/settings', requireAdmin, (req, res) => {
  const body = req.body || {};
  const vaultName = typeof body.vaultName === 'string' ? body.vaultName.trim() : store.settings.vaultName;
  const welcomeSubtitle =
    typeof body.welcomeSubtitle === 'string' ? body.welcomeSubtitle.trim() : store.settings.welcomeSubtitle;
  const signupNotice =
    typeof body.signupNotice === 'string' ? body.signupNotice.trim() : store.settings.signupNotice;
  const reminderIntervalDays = Number(body.reminderIntervalDays);
  const defaultSessionDays = Number(body.defaultSessionDays);
  const allowSignups = typeof body.allowSignups === 'boolean' ? body.allowSignups : store.settings.allowSignups;

  if (vaultName.length < 2 || vaultName.length > 60) {
    res.status(400).json({ error: 'Vault name must be 2–60 characters.' });
    return;
  }

  store.settings = {
    vaultName,
    welcomeSubtitle: welcomeSubtitle.slice(0, 220),
    signupNotice: signupNotice.slice(0, 320),
    reminderIntervalDays:
      Number.isFinite(reminderIntervalDays) && reminderIntervalDays >= 1 && reminderIntervalDays <= 30
        ? Math.floor(reminderIntervalDays)
        : store.settings.reminderIntervalDays,
    defaultSessionDays:
      Number.isFinite(defaultSessionDays) && defaultSessionDays >= 1 && defaultSessionDays <= 30
        ? Math.floor(defaultSessionDays)
        : store.settings.defaultSessionDays,
    allowSignups,
  };
  logActivity('settings', store.admin?.name || 'Admin', `Updated vault settings (${vaultName}).`);
  saveStore(store);
  res.json({ ok: true, settings: store.settings });
});

// Create VIP User
app.post('/api/admin/users', requireAdmin, (req, res) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
  const realIdentity = typeof req.body?.realIdentity === 'string' ? req.body.realIdentity.trim() : '';
  const note = typeof req.body?.note === 'string' ? req.body.note.trim() : '';
  const greetingNote = typeof req.body?.greetingNote === 'string' ? req.body.greetingNote.trim() : '';
  const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
  const avatarColor =
    typeof req.body?.avatarColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(req.body.avatarColor)
      ? req.body.avatarColor
      : AVATAR_COLORS[store.users.length % AVATAR_COLORS.length];

  if (name.length < 2 || name.length > 80) {
    res.status(400).json({ error: 'Name must be 2–80 characters.' });
    return;
  }
  if (passcode.length < 4 || passcode.length > 100) {
    res.status(400).json({ error: 'Passcode must be 4–100 characters.' });
    return;
  }
  if (isPasscodeTaken(passcode)) {
    res.status(409).json({ error: 'That passcode is already used by another member. Passcodes must be unique.' });
    return;
  }

  const nowIso = new Date().toISOString();
  const { hash, salt } = hashPassword(passcode);
  const newUser: UserRecord = {
    id: crypto.randomUUID(),
    name,
    username: username.slice(0, 60) || name.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 24) || 'vipmember',
    realIdentity: realIdentity.slice(0, 140),
    note: note.slice(0, 300),
    greetingNote: greetingNote.slice(0, 160),
    avatarColor,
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

  store.users.unshift(newUser);
  logActivity('user', store.admin?.name || 'Admin', `Created VIP user "${newUser.name}".`);
  saveStore(store);

  res.status(201).json({ ok: true, user: serializeUserForAdmin(newUser) });
});

// Update VIP User (profile, status, passcode reset)
app.put('/api/admin/users/:id', requireAdmin, (req, res) => {
  const user = store.users.find((u) => u.id === req.params.id);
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
  if (body.status === 'active' || body.status === 'suspended') {
    user.status = body.status;
    if (body.status === 'suspended') {
      store.sessions = store.sessions.filter((s) => !(s.role === 'user' && s.userId === user.id));
    }
  }
  if (typeof body.passcode === 'string' && body.passcode.trim().length > 0) {
    const newPass = body.passcode.trim();
    if (newPass.length < 4 || newPass.length > 100) {
      res.status(400).json({ error: 'Passcode must be 4–100 characters.' });
      return;
    }
    if (isPasscodeTaken(newPass, user.id, false)) {
      res.status(409).json({ error: 'That passcode is already assigned to someone else.' });
      return;
    }
    const { hash, salt } = hashPassword(newPass);
    user.passwordHash = hash;
    user.passwordSalt = salt;
    user.passwordUpdatedAt = new Date().toISOString();
    user.lastReminderAt = new Date().toISOString();
  }

  logActivity('user', store.admin?.name || 'Admin', `Updated VIP user "${user.name}".`);
  saveStore(store);
  res.json({ ok: true, user: serializeUserForAdmin(user) });
});

// Delete VIP User
app.delete('/api/admin/users/:id', requireAdmin, (req, res) => {
  const idx = store.users.findIndex((u) => u.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  const [removed] = store.users.splice(idx, 1);
  store.sessions = store.sessions.filter((s) => !(s.role === 'user' && s.userId === removed.id));
  for (const file of store.files) {
    file.hiddenFromUserIds = file.hiddenFromUserIds.filter((id) => id !== removed.id);
    file.allowedUserIds = file.allowedUserIds.filter((id) => id !== removed.id);
  }
  logActivity('user', store.admin?.name || 'Admin', `Deleted VIP user "${removed.name}".`);
  saveStore(store);
  res.json({ ok: true });
});

// Trigger "Still remember password? 😁" check-in reminder
app.post('/api/admin/reminders/trigger', requireAdmin, (req, res) => {
  const targetUserId = typeof req.body?.userId === 'string' ? req.body.userId : '';
  if (targetUserId) {
    const user = store.users.find((u) => u.id === targetUserId);
    if (!user) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    user.lastReminderAt = null;
    user.reminderSnoozedUntil = null;
    logActivity('security', store.admin?.name || 'Admin', `Sent password check-in prompt to "${user.name}".`);
  } else {
    for (const user of store.users) {
      user.lastReminderAt = null;
      user.reminderSnoozedUntil = null;
    }
    logActivity('security', store.admin?.name || 'Admin', 'Sent password check-in prompt to all VIP users.');
  }
  saveStore(store);
  res.json({ ok: true });
});

// Revoke a session or all user sessions
app.delete('/api/admin/sessions/:id', requireAdmin, (req, res) => {
  const targetId = req.params.id;
  if (targetId === 'all-users') {
    store.sessions = store.sessions.filter((s) => s.role === 'admin');
    logActivity('security', store.admin?.name || 'Admin', 'Revoked all active VIP user sessions.');
    saveStore(store);
    res.json({ ok: true });
    return;
  }
  const before = store.sessions.length;
  store.sessions = store.sessions.filter((s) => s.id !== targetId);
  if (store.sessions.length === before) {
    res.status(404).json({ error: 'Session not found.' });
    return;
  }
  logActivity('security', store.admin?.name || 'Admin', 'Revoked an active login session.');
  saveStore(store);
  res.json({ ok: true });
});

// Approve or Reject Signup Request
app.post('/api/admin/signup-requests/:id/review', requireAdmin, (req, res) => {
  const reqRecord = store.signupRequests.find((r) => r.id === req.params.id);
  if (!reqRecord) {
    res.status(404).json({ error: 'Signup request not found.' });
    return;
  }
  const action = req.body?.action;
  const adminNote = typeof req.body?.adminNote === 'string' ? req.body.adminNote.trim().slice(0, 240) : '';

  if (action === 'reject') {
    reqRecord.status = 'rejected';
    reqRecord.adminNote = adminNote;
    reqRecord.reviewedAt = new Date().toISOString();
    logActivity('signup', store.admin?.name || 'Admin', `Rejected request from "${reqRecord.realName}".`);
    saveStore(store);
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
    if (isPasscodeTaken(passcode)) {
      res.status(409).json({ error: 'That passcode is already assigned. Choose a unique passcode.' });
      return;
    }
    const nowIso = new Date().toISOString();
    const { hash, salt } = hashPassword(passcode);
    const newUser: UserRecord = {
      id: crypto.randomUUID(),
      name: customName || reqRecord.realName,
      username: (customName || reqRecord.realName).toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 24) || 'vip',
      realIdentity: reqRecord.contact,
      note: reqRecord.note || 'Approved from signup request.',
      greetingNote: '',
      avatarColor: AVATAR_COLORS[store.users.length % AVATAR_COLORS.length],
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
    store.users.unshift(newUser);
    reqRecord.status = 'approved';
    reqRecord.adminNote = adminNote;
    reqRecord.reviewedAt = nowIso;
    reqRecord.assignedUserId = newUser.id;
    logActivity('signup', store.admin?.name || 'Admin', `Approved "${reqRecord.realName}" as VIP member.`);
    saveStore(store);
    res.json({ ok: true, request: reqRecord, user: serializeUserForAdmin(newUser) });
    return;
  }

  res.status(400).json({ error: 'Invalid review action.' });
});

// Publish New APK Entry (with optional direct APK upload + custom icon upload)
app.post(
  '/api/admin/files',
  requireAdmin,
  (req, res, next) => {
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
  },
  (req, res) => {
    const filesMap = (req.files || {}) as Record<string, Express.Multer.File[]>;
    const apkFile = filesMap.apkFile?.[0];
    const iconFile = filesMap.iconFile?.[0];

    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const version = typeof req.body?.version === 'string' ? req.body.version.trim() : '';
    const category = typeof req.body?.category === 'string' ? req.body.category.trim() : 'General';
    const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
    const externalUrl = typeof req.body?.externalUrl === 'string' ? req.body.externalUrl.trim() : '';
    const iconUrlInput = typeof req.body?.iconUrl === 'string' ? req.body.iconUrl.trim() : '';

    if (name.length < 2 || name.length > 100) {
      if (apkFile) deleteFileSafely(UPLOAD_APK_DIR, apkFile.filename);
      if (iconFile) deleteFileSafely(UPLOAD_ICON_DIR, iconFile.filename);
      res.status(400).json({ error: 'App name must be 2–100 characters.' });
      return;
    }
    if (externalUrl && !isSafeHttpUrl(externalUrl)) {
      if (apkFile) deleteFileSafely(UPLOAD_APK_DIR, apkFile.filename);
      if (iconFile) deleteFileSafely(UPLOAD_ICON_DIR, iconFile.filename);
      res.status(400).json({ error: 'Download link must start with https:// or http://.' });
      return;
    }
    if (!iconFile && iconUrlInput && !isSafeIconUrl(iconUrlInput)) {
      if (apkFile) deleteFileSafely(UPLOAD_APK_DIR, apkFile.filename);
      res.status(400).json({ error: 'Icon URL must be a valid image URL.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const record: FileRecord = {
      id: crypto.randomUUID(),
      name,
      version: version.slice(0, 32) || '1.0.0',
      category: category.slice(0, 40) || 'General',
      description: description.slice(0, 600),
      iconUrl: iconFile
        ? `/api/icons/${iconFile.filename}`
        : iconUrlInput || BUILTIN_ICON_PATHS[store.files.length % BUILTIN_ICON_PATHS.length],
      storedIconName: iconFile ? iconFile.filename : '',
      externalUrl: externalUrl.slice(0, 500),
      directFileName: apkFile ? sanitizeDownloadFilename(apkFile.originalname) : '',
      directFileSize: apkFile ? apkFile.size : 0,
      storedFileName: apkFile ? apkFile.filename : '',
      accessMode: 'all_except', // Visible to every user by default!
      hiddenFromUserIds: [],
      allowedUserIds: [],
      downloadCount: 0,
      publishedAt: nowIso,
      updatedAt: nowIso,
    };

    store.files.unshift(record);
    logActivity(
      'file',
      store.admin?.name || 'Admin',
      `Published "${record.name}" (${apkFile ? 'Direct APK' : externalUrl ? 'External link' : 'Entry'}).`
    );
    saveStore(store);
    res.status(201).json({ ok: true, file: serializeFile(record) });
  }
);

// Update APK Entry
app.put(
  '/api/admin/files/:id',
  requireAdmin,
  (req, res, next) => {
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
  },
  (req, res) => {
    const file = store.files.find((f) => f.id === req.params.id);
    const filesMap = (req.files || {}) as Record<string, Express.Multer.File[]>;
    const apkFile = filesMap.apkFile?.[0];
    const iconFile = filesMap.iconFile?.[0];

    if (!file) {
      if (apkFile) deleteFileSafely(UPLOAD_APK_DIR, apkFile.filename);
      if (iconFile) deleteFileSafely(UPLOAD_ICON_DIR, iconFile.filename);
      res.status(404).json({ error: 'File not found.' });
      return;
    }

    const body = req.body || {};
    if (typeof body.name === 'string' && body.name.trim().length >= 2) {
      file.name = body.name.trim().slice(0, 100);
    }
    if (typeof body.version === 'string') {
      file.version = body.version.trim().slice(0, 32) || '1.0.0';
    }
    if (typeof body.category === 'string') {
      file.category = body.category.trim().slice(0, 40) || 'General';
    }
    if (typeof body.description === 'string') {
      file.description = body.description.trim().slice(0, 600);
    }
    if (typeof body.externalUrl === 'string') {
      const nextUrl = body.externalUrl.trim();
      if (nextUrl && !isSafeHttpUrl(nextUrl)) {
        if (apkFile) deleteFileSafely(UPLOAD_APK_DIR, apkFile.filename);
        if (iconFile) deleteFileSafely(UPLOAD_ICON_DIR, iconFile.filename);
        res.status(400).json({ error: 'Download link must start with https:// or http://.' });
        return;
      }
      file.externalUrl = nextUrl.slice(0, 500);
    }
    if (body.removeDirectFile === 'true' && file.storedFileName) {
      deleteFileSafely(UPLOAD_APK_DIR, file.storedFileName);
      file.storedFileName = '';
      file.directFileName = '';
      file.directFileSize = 0;
    }
    if (apkFile) {
      if (file.storedFileName) deleteFileSafely(UPLOAD_APK_DIR, file.storedFileName);
      file.storedFileName = apkFile.filename;
      file.directFileName = sanitizeDownloadFilename(apkFile.originalname);
      file.directFileSize = apkFile.size;
    }
    if (iconFile) {
      if (file.storedIconName) deleteFileSafely(UPLOAD_ICON_DIR, file.storedIconName);
      file.storedIconName = iconFile.filename;
      file.iconUrl = `/api/icons/${iconFile.filename}`;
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
    logActivity('file', store.admin?.name || 'Admin', `Updated "${file.name}".`);
    saveStore(store);
    res.json({ ok: true, file: serializeFile(file) });
  }
);

// Per-user visibility toggle (from the three-dot menu!)
app.put('/api/admin/files/:id/access', requireAdmin, (req, res) => {
  const file = store.files.find((f) => f.id === req.params.id);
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
    const targetUser = store.users.find((u) => u.id === uid);
    logActivity(
      'file',
      store.admin?.name || 'Admin',
      `${body.visible ? 'Granted' : 'Hid'} "${file.name}" ${body.visible ? 'for' : 'from'} ${targetUser?.name || 'user'}.`
    );
  } else {
    logActivity('file', store.admin?.name || 'Admin', `Updated visibility rules for "${file.name}".`);
  }

  file.updatedAt = new Date().toISOString();
  saveStore(store);
  res.json({ ok: true, file: serializeFile(file) });
});

// Delete APK Entry
app.delete('/api/admin/files/:id', requireAdmin, (req, res) => {
  const idx = store.files.findIndex((f) => f.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'File not found.' });
    return;
  }
  const [removed] = store.files.splice(idx, 1);
  if (removed.storedFileName) deleteFileSafely(UPLOAD_APK_DIR, removed.storedFileName);
  if (removed.storedIconName) deleteFileSafely(UPLOAD_ICON_DIR, removed.storedIconName);
  logActivity('file', store.admin?.name || 'Admin', `Deleted "${removed.name}".`);
  saveStore(store);
  res.json({ ok: true });
});

// Mount Vite in dev or serve static dist in production
async function startServer() {
  const PORT = Number(process.env.PORT) || 3000;
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        watch: null,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(ROOT_DIR, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Keystone Vault server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Server startup failed:', err);
  process.exit(1);
});
