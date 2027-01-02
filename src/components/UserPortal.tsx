import { useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import {
  Ban,
  Bell,
  Check,
  Copy,
  Download,
  Eye,
  ExternalLink,
  Film,
  KeyRound,
  LogOut,
  Menu,
  MessageSquarePlus,
  Play,
  Plus,
  Search,
  Send,
  Settings,
  ShieldCheck,
  Smile,
  Star,
  Tv,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { api, formatFileSize, formatRelativeDate, formatRemainingTime } from '../lib/api';
import { loadChatCache, saveChatCache } from '../lib/chatUtils';
import {
  collectDeviceContext,
  sendCloseBeacon,
  sendHeartbeat,
  sendTelemetryEvent,
} from '../lib/telemetry';
import type { ClientDeviceContext } from '../lib/telemetry';
import type {
  FriendSearchResult,
  FriendSummary,
  GroupSummary,
  MediaDownloadLink,
  NotificationItem,
  PublicVaultConfig,
  SessionInfo,
  UserRequestCategory,
  UserRequestItem,
  VaultFile,
} from '../types';
import { AppIcon } from './AppIcon';
import { AvatarDisplay, SafeHtmlBox } from './AvatarDisplay';
import { CreateGroupModal } from './CreateGroupModal';
import { FriendChatModal } from './FriendChatModal';
import { GroupAvatar } from './GroupAvatar';
import { GroupChatModal } from './GroupChatModal';
import { ProfileSettingsModal } from './ProfileSettingsModal';
import { ApkAndroidIcon, MoviesClapperIcon } from './RailIcons';
import { VerifiedBadge } from './VerifiedBadge';

const EMPTY_REMINDER_MAX_PER_DAY = 3;
const EMPTY_REMINDER_GAP_MS = 2 * 60 * 60 * 1000;

function splitCategoryTokens(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function getTodayKey(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

interface UserPortalProps {
  config: PublicVaultConfig;
  session: SessionInfo;
  onSessionRefresh: () => Promise<void>;
  onLogout: () => Promise<void>;
}

export function UserPortal({ config, session, onSessionRefresh, onLogout }: UserPortalProps) {
  const [files, setFiles] = useState<VaultFile[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('All');
  const [railSection, setRailSection] = useState<'all' | 'apk' | 'media'>('all');
  const [emptyReminder, setEmptyReminder] = useState<'apk' | 'media' | null>(null);
  const [selectedApk, setSelectedApk] = useState<VaultFile | null>(null);
  const [selectedMedia, setSelectedMedia] = useState<VaultFile | null>(null);
  const [showTrailer, setShowTrailer] = useState(false);

  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  const [profileOpen, setProfileOpen] = useState(false);
  const [profileTab, setProfileTab] = useState<'profile' | 'password'>('profile');

  // Notifications state
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [notifLoading, setNotifLoading] = useState(false);

  // User Request modal state
  const [requestOpen, setRequestOpen] = useState(false);
  const [reqCategory, setReqCategory] = useState<UserRequestCategory>('apk');
  const [reqTitle, setReqTitle] = useState('');
  const [reqDesc, setReqDesc] = useState('');
  const [reqSending, setReqSending] = useState(false);
  const [reqMsg, setReqMsg] = useState('');
  const [reqErr, setReqErr] = useState('');
  const [myRequests, setMyRequests] = useState<UserRequestItem[]>([]);
  const [myReqLoading, setMyReqLoading] = useState(false);

  // Friends, Groups & Direct Messaging state (cached locally for instant load on slow networks)
  const friendsCacheKey = `vault_friends_cache_${session.userId}`;
  const groupsCacheKey = `vault_groups_cache_${session.userId}`;
  const [friends, setFriends] = useState<FriendSummary[]>(
    () => loadChatCache<FriendSummary[]>(friendsCacheKey) || []
  );
  const [groups, setGroups] = useState<GroupSummary[]>(
    () => loadChatCache<GroupSummary[]>(groupsCacheKey) || []
  );
  const [plusMenuOpen, setPlusMenuOpen] = useState(false);
  const [addFriendOpen, setAddFriendOpen] = useState(false);
  const [createGroupOpen, setCreateGroupOpen] = useState(false);
  const [friendSearchQuery, setFriendSearchQuery] = useState('');
  const [friendResults, setFriendResults] = useState<FriendSearchResult[]>([]);
  const [friendSearching, setFriendSearching] = useState(false);
  const [friendActionMsg, setFriendActionMsg] = useState('');
  const [copiedOwnId, setCopiedOwnId] = useState(false);
  const [activeChatFriend, setActiveChatFriend] = useState<FriendSummary | null>(null);
  const [activeGroup, setActiveGroup] = useState<GroupSummary | null>(null);
  const [respondingFriendReqId, setRespondingFriendReqId] = useState<string | null>(null);
  const [respondingGroupInviteId, setRespondingGroupInviteId] = useState<string | null>(null);

  // Weekly "Still remember password? 😁" check-in state
  const [showCheckIn, setShowCheckIn] = useState(session.reminderDue);
  const [verifyMode, setVerifyMode] = useState(false);
  const [verifyInput, setVerifyInput] = useState('');
  const [checkInMsg, setCheckInMsg] = useState('');
  const [checkInErr, setCheckInErr] = useState('');
  const [checkInBusy, setCheckInBusy] = useState(false);

  // Telemetry refs (tracks open/close, heartbeat, debounced searches, battery & network)
  const deviceCtxRef = useRef<ClientDeviceContext | null>(null);
  const closeSentRef = useRef(false);
  const lastSearchRef = useRef<{ query: string; at: number }>({ query: '', at: 0 });
  const isVipUser = session.role === 'user';

  useEffect(() => {
    setShowCheckIn(session.reminderDue);
  }, [session.reminderDue]);

  // Record site open, 40s foreground heartbeat, and instant close events with battery % & network
  useEffect(() => {
    if (!isVipUser) return;
    let active = true;
    closeSentRef.current = false;
    let heartbeatTimer: number | null = null;

    const startHeartbeat = () => {
      if (heartbeatTimer !== null) return;
      heartbeatTimer = window.setInterval(() => {
        if (document.visibilityState === 'visible' && !closeSentRef.current) {
          void sendHeartbeat();
        }
      }, 40_000);
    };

    const stopHeartbeat = () => {
      if (heartbeatTimer !== null) {
        window.clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }
    };

    void collectDeviceContext().then((ctx) => {
      if (active) deviceCtxRef.current = ctx;
    });
    void sendTelemetryEvent({ type: 'page_open', label: 'Opened vault' });
    startHeartbeat();

    const fireClose = () => {
      stopHeartbeat();
      if (closeSentRef.current) return;
      closeSentRef.current = true;
      sendCloseBeacon(deviceCtxRef.current, 'Closed vault');
    };

    const markReturnedOnline = () => {
      const wasClosed = closeSentRef.current;
      closeSentRef.current = false;
      startHeartbeat();
      void collectDeviceContext().then((ctx) => {
        if (active) deviceCtxRef.current = ctx;
      });
      if (wasClosed) {
        void sendHeartbeat();
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        fireClose();
      } else if (document.visibilityState === 'visible') {
        markReturnedOnline();
      }
    };

    window.addEventListener('pagehide', fireClose);
    window.addEventListener('beforeunload', fireClose);
    window.addEventListener('pageshow', markReturnedOnline);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      active = false;
      stopHeartbeat();
      window.removeEventListener('pagehide', fireClose);
      window.removeEventListener('beforeunload', fireClose);
      window.removeEventListener('pageshow', markReturnedOnline);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [isVipUser]);

  // Debounced search logging (saves Firestore writes while capturing real queries)
  useEffect(() => {
    if (!isVipUser) return;
    const trimmed = search.trim();
    if (trimmed.length < 2) return;
    const timer = window.setTimeout(() => {
      const now = Date.now();
      const prev = lastSearchRef.current;
      if (prev.query.toLowerCase() === trimmed.toLowerCase() && now - prev.at < 10_000) {
        return;
      }
      lastSearchRef.current = { query: trimmed, at: now };
      void sendTelemetryEvent({ type: 'search', label: 'Searched vault', query: trimmed });
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [search, isVipUser]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    api
      .getVaultFiles()
      .then((res) => {
        if (!active) return;
        setFiles(res.files);
        setError('');
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Unable to load files.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!isVipUser) return;
    let active = true;
    const loadNotifs = () => {
      api
        .getNotifications()
        .then((res) => {
          if (!active) return;
          setNotifications(res.notifications);
          setUnreadCount(res.unreadCount);
        })
        .catch(() => {
          // Non-blocking
        });
    };
    const loadFriends = () => {
      api
        .getFriends()
        .then((res) => {
          if (!active) return;
          setFriends(res.friends);
          saveChatCache(friendsCacheKey, res.friends);
        })
        .catch(() => {
          // Non-blocking
        });
    };
    const loadGroups = () => {
      api
        .getGroups()
        .then((res) => {
          if (!active) return;
          setGroups(res.groups);
          saveChatCache(groupsCacheKey, res.groups);
        })
        .catch(() => {
          // Non-blocking
        });
    };
    loadNotifs();
    loadFriends();
    loadGroups();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        loadNotifs();
        loadFriends();
        loadGroups();
      }
    }, 20_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [isVipUser, friendsCacheKey, groupsCacheKey]);

  async function refreshFriends() {
    if (!isVipUser) return;
    try {
      const res = await api.getFriends();
      setFriends(res.friends);
      saveChatCache(friendsCacheKey, res.friends);
    } catch {
      // ignore
    }
  }

  async function refreshGroups() {
    if (!isVipUser) return;
    try {
      const res = await api.getGroups();
      setGroups(res.groups);
      saveChatCache(groupsCacheKey, res.groups);
    } catch {
      // ignore
    }
  }

  async function handleRespondGroupInvite(groupId: string, action: 'accept' | 'decline') {
    setRespondingGroupInviteId(groupId);
    try {
      await api.respondGroupInvite(groupId, action);
      setNotifications((prev) => prev.filter((n) => n.groupInviteId !== groupId));
      if (action === 'accept') {
        await refreshGroups();
      }
    } catch {
      // ignore
    } finally {
      setRespondingGroupInviteId(null);
    }
  }

  async function handleFriendSearch(q: string) {
    setFriendSearchQuery(q);
    setFriendActionMsg('');
    const clean = q.trim();
    if (!clean) {
      setFriendResults([]);
      return;
    }
    setFriendSearching(true);
    try {
      const res = await api.searchUsersForFriend(clean);
      setFriendResults(res.results);
    } catch {
      setFriendResults([]);
    } finally {
      setFriendSearching(false);
    }
  }

  async function handleSendFriendReq(target: FriendSearchResult) {
    setFriendActionMsg('');
    try {
      await api.sendFriendRequest(target.id);
      setFriendResults((prev) =>
        prev.map((r) => (r.id === target.id ? { ...r, relation: 'outgoing' } : r))
      );
      setFriendActionMsg(`Friend request sent to @${target.username}! Waiting for them to accept.`);
    } catch (err) {
      setFriendActionMsg(err instanceof Error ? err.message : 'Could not send request.');
    }
  }

  async function handleRespondFriendReq(friendshipId: string, action: 'accept' | 'decline') {
    setRespondingFriendReqId(friendshipId);
    try {
      await api.respondFriendRequest(friendshipId, action);
      // Auto-remove notification from UI immediately (server also deleted it!)
      setNotifications((prev) => prev.filter((n) => n.friendRequestId !== friendshipId));
      if (action === 'accept') {
        await refreshFriends();
      }
      setFriendResults((prev) =>
        prev.map((r) =>
          r.friendshipId === friendshipId
            ? { ...r, relation: action === 'accept' ? 'friends' : 'none' }
            : r
        )
      );
    } catch {
      // ignore
    } finally {
      setRespondingFriendReqId(null);
    }
  }

  async function openNotificationsModal() {
    setNotifOpen(true);
    setMenuOpen(false);
    setNotifLoading(true);
    try {
      const res = await api.getNotifications();
      setNotifications(res.notifications);
      setUnreadCount(res.unreadCount);
      if (isVipUser && res.unreadCount > 0) {
        await api.markNotificationsRead();
        setUnreadCount(0);
        setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
      }
    } catch {
      // ignore
    } finally {
      setNotifLoading(false);
    }
  }

  async function openRequestModal(presetCategory?: UserRequestCategory) {
    if (presetCategory) setReqCategory(presetCategory);
    setMenuOpen(false);
    setRequestOpen(true);
    setReqMsg('');
    setReqErr('');
    setMyReqLoading(true);
    try {
      const res = await api.getMyUserRequests();
      setMyRequests(res.requests);
    } catch {
      // ignore
    } finally {
      setMyReqLoading(false);
    }
  }

  function maybeShowEmptyReminder(target: 'apk' | 'media') {
    if (!isVipUser || loading) return;
    const totalCount =
      target === 'apk'
        ? files.filter((f) => (f.fileType || 'apk') === 'apk').length
        : files.filter((f) => f.fileType === 'movie' || f.fileType === 'series').length;
    if (totalCount > 0) return;

    const key = `vault_empty_req_reminder_${session.userId}_${getTodayKey()}`;
    const now = Date.now();
    let count = 0;
    let lastShownAt = 0;
    try {
      const raw = window.localStorage.getItem(key);
      if (raw) {
        const parsed = JSON.parse(raw) as { count?: number; lastShownAt?: number };
        count = typeof parsed.count === 'number' ? parsed.count : 0;
        lastShownAt = typeof parsed.lastShownAt === 'number' ? parsed.lastShownAt : 0;
      }
    } catch {
      // ignore storage errors
    }

    if (count >= EMPTY_REMINDER_MAX_PER_DAY) return;
    if (count > 0 && now - lastShownAt < EMPTY_REMINDER_GAP_MS) return;

    try {
      window.localStorage.setItem(key, JSON.stringify({ count: count + 1, lastShownAt: now }));
    } catch {
      // ignore storage errors
    }
    setEmptyReminder(target);
  }

  function handleRailToggle(target: 'apk' | 'media') {
    const next = railSection === target ? 'all' : target;
    setRailSection(next);
    setCategory('All');
    if (next === target) {
      maybeShowEmptyReminder(target);
    } else {
      setEmptyReminder(null);
    }
  }

  async function handleSubmitRequest(e: FormEvent) {
    e.preventDefault();
    setReqErr('');
    setReqMsg('');
    if (reqDesc.trim().length < 3) {
      setReqErr('Please write a short description of your request.');
      return;
    }
    setReqSending(true);
    try {
      const res = await api.submitUserRequest({
        category: reqCategory,
        title: reqTitle.trim(),
        description: reqDesc.trim(),
      });
      setMyRequests((prev) => [res.request, ...prev]);
      setReqTitle('');
      setReqDesc('');
      setReqMsg('Request sent! You will get a notification when admin replies.');
    } catch (err) {
      setReqErr(err instanceof Error ? err.message : 'Could not send request.');
    } finally {
      setReqSending(false);
    }
  }

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const totalApkCount = useMemo(
    () => files.filter((f) => (f.fileType || 'apk') === 'apk').length,
    [files]
  );

  const totalMediaCount = useMemo(
    () => files.filter((f) => f.fileType === 'movie' || f.fileType === 'series').length,
    [files]
  );

  const categories = useMemo(() => {
    const out: string[] = ['All'];
    const seen = new Set<string>(['all']);
    const scope =
      railSection === 'apk'
        ? files.filter((f) => (f.fileType || 'apk') === 'apk')
        : railSection === 'media'
          ? files.filter((f) => f.fileType === 'movie' || f.fileType === 'series')
          : files;
    for (const f of scope) {
      for (const token of splitCategoryTokens(f.category)) {
        const lower = token.toLowerCase();
        if (!seen.has(lower)) {
          seen.add(lower);
          out.push(token);
        }
      }
    }
    return out;
  }, [files, railSection]);

  const filteredFiles = useMemo(() => {
    const q = search.trim().toLowerCase();
    const activeCat = category.toLowerCase();
    return files.filter((file) => {
      if (category !== 'All') {
        const tokens = splitCategoryTokens(file.category).map((t) => t.toLowerCase());
        if (!tokens.includes(activeCat)) return false;
      }
      if (!q) return true;
      return (
        file.name.toLowerCase().includes(q) ||
        file.description.toLowerCase().includes(q) ||
        file.category.toLowerCase().includes(q) ||
        file.version.toLowerCase().includes(q) ||
        (file.releaseYear || '').toLowerCase().includes(q)
      );
    });
  }, [files, search, category]);

  const apkFiles = useMemo(
    () => filteredFiles.filter((f) => (f.fileType || 'apk') === 'apk'),
    [filteredFiles]
  );

  const mediaFiles = useMemo(
    () => filteredFiles.filter((f) => f.fileType === 'movie' || f.fileType === 'series'),
    [filteredFiles]
  );

  async function recordFileView(file: VaultFile) {
    if (!isVipUser) return;
    try {
      const res = await api.trackFileView(file.id);
      setFiles((prev) =>
        prev.map((f) => (f.id === file.id ? { ...f, viewCount: res.viewCount } : f))
      );
      setSelectedApk((prev) =>
        prev && prev.id === file.id ? { ...prev, viewCount: res.viewCount } : prev
      );
      setSelectedMedia((prev) =>
        prev && prev.id === file.id ? { ...prev, viewCount: res.viewCount } : prev
      );
    } catch {
      // Non-blocking analytics
    }
  }

  async function handleMediaLinkClick(file: VaultFile, linkLabel: string) {
    if (isVipUser) {
      void sendTelemetryEvent({
        type: 'download',
        label: `${file.name} — ${linkLabel}`,
        targetId: file.id,
      });
    }
    try {
      const res = await api.trackExternalDownload(file.id);
      setFiles((prev) =>
        prev.map((f) => (f.id === file.id ? { ...f, downloadCount: res.downloadCount } : f))
      );
      setSelectedMedia((prev) =>
        prev && prev.id === file.id ? { ...prev, downloadCount: res.downloadCount } : prev
      );
    } catch {
      // Allow opening external link anyway
    }
  }

  async function handleConfirmCheckIn() {
    setCheckInBusy(true);
    setCheckInErr('');
    try {
      await api.submitCheckIn({ mode: 'confirm' });
      if (isVipUser) {
        void sendTelemetryEvent({ type: 'checkin', label: 'Confirmed password check-in' });
      }
      setCheckInMsg('Awesome! See you at next week’s check-in.');
      setVerifyMode(false);
      setTimeout(() => {
        setShowCheckIn(false);
        setCheckInMsg('');
      }, 1500);
      await onSessionRefresh();
    } catch (err) {
      setCheckInErr(err instanceof Error ? err.message : 'Could not record check-in.');
    } finally {
      setCheckInBusy(false);
    }
  }

  async function handleVerifyCheckIn(e: FormEvent) {
    e.preventDefault();
    setCheckInBusy(true);
    setCheckInErr('');
    try {
      await api.submitCheckIn({ mode: 'verify', currentPassword: verifyInput.trim() });
      if (isVipUser) {
        void sendTelemetryEvent({ type: 'checkin', label: 'Verified password check-in' });
      }
      setCheckInMsg('Spot on! You still know your passcode by heart.');
      setVerifyInput('');
      setVerifyMode(false);
      setTimeout(() => {
        setShowCheckIn(false);
        setCheckInMsg('');
      }, 1800);
      await onSessionRefresh();
    } catch (err) {
      setCheckInErr(err instanceof Error ? err.message : 'Passcode did not match.');
    } finally {
      setCheckInBusy(false);
    }
  }

  async function handleSnoozeCheckIn() {
    setCheckInBusy(true);
    try {
      await api.submitCheckIn({ mode: 'snooze' });
      setShowCheckIn(false);
      setVerifyMode(false);
      await onSessionRefresh();
    } finally {
      setCheckInBusy(false);
    }
  }

  async function handleExternalDownload(file: VaultFile) {
    if (!file.externalUrl) return;
    if (isVipUser) {
      void sendTelemetryEvent({
        type: 'download',
        label: `Opened link: ${file.name}`,
        targetId: file.id,
      });
    }
    try {
      const res = await api.trackExternalDownload(file.id);
      setFiles((prev) =>
        prev.map((f) => (f.id === file.id ? { ...f, downloadCount: res.downloadCount } : f))
      );
      setSelectedApk((prev) =>
        prev && prev.id === file.id ? { ...prev, downloadCount: res.downloadCount } : prev
      );
    } catch {
      // still allow opening valid external link
    }
  }

  function openProfile(tab: 'profile' | 'password') {
    setProfileTab(tab);
    setMenuOpen(false);
    setProfileOpen(true);
    if (isVipUser) {
      void sendTelemetryEvent({
        type: 'profile',
        label: tab === 'password' ? 'Opened Change Passcode' : 'Opened Profile Settings',
      });
    }
  }

  return (
    <div className="min-h-screen bg-[#0B0D11] text-[#F2F4F7]">
      {/* User Top Bar: Profile on Left, Menu Bar on Right */}
      <header className="sticky top-0 z-30 bg-[#0B0D11]/90 backdrop-blur-md border-b border-white/8">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          {/* Top-Left: User Profile */}
          <button
            type="button"
            onClick={() => openProfile('profile')}
            className="flex items-center gap-3 min-w-0 py-1.5 pr-3 pl-1.5 rounded-xl hover:bg-white/5 transition-colors text-left"
          >
            <AvatarDisplay
              src={session.avatarUrl}
              html={session.avatarHtml}
              frameHtml={session.avatarFrameHtml}
              name={session.name}
              color={session.avatarColor || '#CFA35B'}
              className="w-11 h-11"
              textClassName="text-sm"
              roundedClass="rounded-xl"
            />
            <div className="min-w-0">
              <div className="text-sm font-semibold text-[#F2F4F7] flex items-center gap-1.5 max-w-[190px] sm:max-w-[270px]">
                <span className="truncate">{session.name}</span>
                {isVipUser && <VerifiedBadge className="w-4 h-4" />}
              </div>
              <div className="text-[11px] text-[#9CA3AF] tabular-nums truncate">
                {config.vaultName} · {formatRemainingTime(session.sessionExpiresAt)}
              </div>
            </div>
          </button>

          {/* Top-Right: Notification Bell + Menu Bar */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void openNotificationsModal()}
              aria-label={unreadCount > 0 ? `${unreadCount} unread notifications` : 'Notifications'}
              className={`relative inline-flex items-center justify-center w-9 h-9 rounded-lg border transition-colors shrink-0 ${
                unreadCount > 0
                  ? 'bg-[#FDE68A]/18 border-[#FDE68A]/50 text-[#FDE68A] hover:bg-[#FDE68A]/25'
                  : 'bg-[#12151C] border-white/10 text-[#CBD2DC] hover:border-white/20 hover:text-[#F2F4F7]'
              }`}
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[#FDE047] text-[#0B0D11] text-[10px] font-bold flex items-center justify-center tabular-nums shadow-md">
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </button>

            <div className="relative shrink-0" ref={menuRef}>
              <button
                type="button"
                onClick={() => setMenuOpen((v) => !v)}
                aria-expanded={menuOpen}
                aria-label="Open menu"
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#12151C] border border-white/10 text-xs font-medium text-[#E5E7EB] hover:border-white/20 hover:text-[#F2F4F7] transition-colors whitespace-nowrap shrink-0"
              >
                <Menu className="w-4 h-4 text-[#CFA35B]" />
                <span>Menu</span>
              </button>

            {menuOpen && (
              <div className="absolute right-0 mt-2 w-60 rounded-xl bg-[#141821] border border-white/12 shadow-2xl py-2 z-40">
                <div className="px-4 py-2 border-b border-white/8 mb-1">
                  <div className="text-xs font-medium text-[#F2F4F7] flex items-center gap-1.5">
                    <span className="truncate">{session.name}</span>
                    {isVipUser && <VerifiedBadge className="w-3.5 h-3.5" />}
                  </div>
                  <div className="text-[11px] text-[#9CA3AF] tabular-nums">
                    Session: {formatRemainingTime(session.sessionExpiresAt)}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => openProfile('profile')}
                  className="w-full px-4 py-2.5 text-left text-xs font-medium text-[#E5E7EB] hover:bg-white/6 flex items-center gap-2.5 transition-colors"
                >
                  <Settings className="w-3.5 h-3.5 text-[#9CA3AF]" />
                  Profile Settings
                </button>
                <button
                  type="button"
                  onClick={() => openProfile('password')}
                  className="w-full px-4 py-2.5 text-left text-xs font-medium text-[#E5E7EB] hover:bg-white/6 flex items-center gap-2.5 transition-colors"
                >
                  <KeyRound className="w-3.5 h-3.5 text-[#9CA3AF]" />
                  Change Passcode
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowCheckIn(true);
                    setVerifyMode(true);
                    setCheckInErr('');
                    setCheckInMsg('');
                    setMenuOpen(false);
                  }}
                  className="w-full px-4 py-2.5 text-left text-xs font-medium text-[#E5E7EB] hover:bg-white/6 flex items-center gap-2.5 transition-colors"
                >
                  <Smile className="w-3.5 h-3.5 text-[#CFA35B]" />
                  Password Check-in
                </button>
                {isVipUser && (
                  <button
                    type="button"
                    onClick={() => void openRequestModal()}
                    className="w-full px-4 py-2.5 text-left text-xs font-medium text-[#E5E7EB] hover:bg-white/6 flex items-center gap-2.5 transition-colors"
                  >
                    <MessageSquarePlus className="w-3.5 h-3.5 text-[#CFA35B]" />
                    Request
                  </button>
                )}
                <div className="my-1 border-t border-white/8" />
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    void onLogout();
                  }}
                  className="w-full px-4 py-2.5 text-left text-xs font-medium text-red-300 hover:bg-red-500/10 flex items-center gap-2.5 transition-colors"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Sign out
                </button>
              </div>
            )}
            </div>
          </div>
        </div>
      </header>

      <div className="flex min-h-[calc(100vh-4rem)]">
        {/* Discord-inspired Slim Left Rail */}
        <aside className="w-[54px] sm:w-16 shrink-0 bg-[#090B0E] border-r border-white/8 py-3 flex flex-col items-center gap-2.5 sticky top-16 h-[calc(100vh-4rem)] overflow-y-auto">
          <button
            type="button"
            title="APKs"
            aria-label="Show APKs"
            onClick={() => handleRailToggle('apk')}
            className={`w-10 h-10 rounded-xl p-1 flex items-center justify-center transition-all shrink-0 ${
              railSection === 'apk'
                ? 'ring-2 ring-[#CFA35B] ring-offset-2 ring-offset-[#090B0E] scale-105 bg-white/10'
                : 'opacity-90 hover:opacity-100 hover:scale-105'
            }`}
          >
            <ApkAndroidIcon className="w-8 h-8 rounded-lg" />
          </button>

          <button
            type="button"
            title="Movies & Series"
            aria-label="Show Movies & Series"
            onClick={() => handleRailToggle('media')}
            className={`w-10 h-10 rounded-xl p-1 flex items-center justify-center transition-all shrink-0 ${
              railSection === 'media'
                ? 'ring-2 ring-[#CFA35B] ring-offset-2 ring-offset-[#090B0E] scale-105 bg-white/10'
                : 'opacity-90 hover:opacity-100 hover:scale-105'
            }`}
          >
            <MoviesClapperIcon className="w-8 h-8 rounded-lg" />
          </button>

          {isVipUser && (
            <>
              <button
                type="button"
                title="Add Friend or Create Group"
                aria-label="Add Friend or Create Group"
                onClick={() => setPlusMenuOpen(true)}
                className="w-10 h-10 rounded-xl bg-[#141821] border border-dashed border-white/20 text-emerald-400 hover:bg-emerald-500/15 hover:border-emerald-400/50 flex items-center justify-center transition-colors shrink-0"
              >
                <Plus className="w-5 h-5" />
              </button>

              {(friends.length > 0 || groups.length > 0) && (
                <div className="w-7 h-px bg-white/12 my-0.5 shrink-0" />
              )}

              {groups.map((grp) => (
                <button
                  key={grp.id}
                  type="button"
                  title={`${grp.name} (${grp.memberCount} members)`}
                  aria-label={`Open group ${grp.name}`}
                  onClick={() => setActiveGroup(grp)}
                  className="relative group shrink-0"
                >
                  <GroupAvatar
                    src={grp.avatarUrl}
                    name={grp.name}
                    collage={grp.collageAvatars}
                    className="w-10 h-10 ring-1 ring-white/15 group-hover:ring-[#CFA35B] transition-all"
                    roundedClass="rounded-xl"
                  />
                  <span className="w-3.5 h-3.5 rounded-full bg-[#1C2331] border border-[#090B0E] text-[#CFA35B] flex items-center justify-center absolute -bottom-0.5 -right-0.5">
                    <Users className="w-2 h-2" />
                  </span>
                  {grp.unreadCount > 0 && (
                    <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-red-500 text-white text-[9px] font-bold flex items-center justify-center tabular-nums">
                      {grp.unreadCount > 9 ? '9+' : grp.unreadCount}
                    </span>
                  )}
                </button>
              ))}

              {friends.map((fr) => (
                <button
                  key={fr.id}
                  type="button"
                  title={`${fr.name} (@${fr.username})${fr.blockedByMe ? ' · Blocked' : ''}`}
                  aria-label={`Chat with ${fr.name}`}
                  onClick={() => setActiveChatFriend(fr)}
                  className="relative group shrink-0"
                >
                  <AvatarDisplay
                    src={fr.avatarUrl}
                    html={fr.avatarHtml}
                    frameHtml={fr.avatarFrameHtml}
                    name={fr.name}
                    color={fr.avatarColor}
                    className={`w-10 h-10 ring-1 transition-all ${
                      fr.blockedByMe
                        ? 'ring-red-500/50 grayscale opacity-75'
                        : 'ring-white/10 group-hover:ring-[#CFA35B]'
                    }`}
                    textClassName="text-xs"
                    roundedClass="rounded-xl"
                  />
                  {fr.blockedByMe ? (
                    <span className="w-4 h-4 rounded-full bg-red-600 border-2 border-[#090B0E] text-white flex items-center justify-center absolute -bottom-1 -right-1">
                      <Ban className="w-2.5 h-2.5" />
                    </span>
                  ) : (
                    <span
                      className={`w-2.5 h-2.5 rounded-full border-2 border-[#090B0E] absolute -bottom-0.5 -right-0.5 ${
                        fr.isOnline ? 'bg-emerald-400' : 'bg-[#4B5563]'
                      }`}
                    />
                  )}
                  {!fr.blockedByMe && fr.unreadCount > 0 && (
                    <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-red-500 text-white text-[9px] font-bold flex items-center justify-center tabular-nums">
                      {fr.unreadCount > 9 ? '9+' : fr.unreadCount}
                    </span>
                  )}
                </button>
              ))}
            </>
          )}
        </aside>

        <main className="flex-1 min-w-0 max-w-6xl mx-auto px-3 sm:px-6 py-5 sm:py-8 space-y-7">
        {/* Friendly Weekly Password Check-In Card */}
        {showCheckIn && (
          <section className="rounded-xl bg-[#141821] border border-[#CFA35B]/30 p-5 sm:p-6">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
              <div className="flex items-start gap-3.5">
                <div className="w-10 h-10 rounded-lg bg-[#CFA35B]/15 border border-[#CFA35B]/30 flex items-center justify-center shrink-0">
                  <Smile className="w-5 h-5 text-[#CFA35B]" />
                </div>
                <div>
                  <h2 className="font-display text-base font-semibold text-[#F2F4F7]">
                    Hey {session.name}, still remember your password? 😁
                  </h2>
                  <p className="text-xs text-[#9CA3AF] mt-1 leading-relaxed">
                    Just a friendly weekly check-in so you never get locked out when your 7-day session resets.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleSnoozeCheckIn}
                aria-label="Dismiss reminder"
                className="p-1.5 rounded-lg text-[#9CA3AF] hover:text-[#F2F4F7] hover:bg-white/5 self-end sm:self-start"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {checkInMsg && (
              <div className="mt-4 px-3.5 py-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-xs text-emerald-200 flex items-center gap-2">
                <Check className="w-4 h-4 shrink-0" />
                {checkInMsg}
              </div>
            )}

            {checkInErr && (
              <div className="mt-4 px-3.5 py-2.5 rounded-lg bg-red-500/10 border border-red-500/25 text-xs text-red-200">
                {checkInErr}
              </div>
            )}

            {verifyMode ? (
              <form onSubmit={handleVerifyCheckIn} className="mt-4 flex flex-col sm:flex-row gap-2.5 max-w-lg">
                <input
                  type="password"
                  required
                  value={verifyInput}
                  onChange={(e) => setVerifyInput(e.target.value)}
                  placeholder="Type your current passcode to test it"
                  className="flex-1 px-3.5 py-2.5 rounded-lg bg-[#0B0D11] border border-white/10 text-sm text-[#F2F4F7] placeholder:text-[#4B5563] focus:outline-none focus:border-[#CFA35B]"
                />
                <button
                  type="submit"
                  disabled={checkInBusy}
                  className="px-4 py-2.5 rounded-lg bg-[#CFA35B] text-[#0B0D11] text-xs font-semibold hover:bg-[#DFB772] disabled:opacity-50 whitespace-nowrap"
                >
                  {checkInBusy ? 'Checking...' : 'Verify'}
                </button>
                <button
                  type="button"
                  onClick={() => setVerifyMode(false)}
                  className="px-3.5 py-2.5 rounded-lg text-xs text-[#9CA3AF] hover:text-[#F2F4F7] hover:bg-white/5"
                >
                  Cancel
                </button>
              </form>
            ) : (
              <div className="mt-4 flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  disabled={checkInBusy}
                  onClick={handleConfirmCheckIn}
                  className="px-4 py-2 rounded-lg bg-[#CFA35B] text-[#0B0D11] text-xs font-semibold hover:bg-[#DFB772] transition-colors whitespace-nowrap"
                >
                  Yes, I remember!
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setVerifyMode(true);
                    setCheckInErr('');
                  }}
                  className="px-4 py-2 rounded-lg bg-[#0B0D11] border border-white/12 text-xs font-medium text-[#E5E7EB] hover:border-[#CFA35B]/50 transition-colors whitespace-nowrap"
                >
                  Test my passcode
                </button>
                <button
                  type="button"
                  onClick={() => openProfile('password')}
                  className="px-4 py-2 rounded-lg text-xs font-medium text-[#9CA3AF] hover:text-[#F2F4F7] hover:bg-white/5 transition-colors whitespace-nowrap"
                >
                  Change password
                </button>
              </div>
            )}
          </section>
        )}

        {/* Personalized Greeting & Search Bar */}
        <section className="space-y-4">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-2.5">
            <div>
              <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#F2F4F7] tracking-tight flex flex-wrap items-center gap-2">
                <span>Welcome back, {session.name}</span>
                {isVipUser && <VerifiedBadge className="w-6 h-6" />}
              </h1>
              {session.greetingNote && (
                <p className="text-sm text-[#9CA3AF] mt-1">{session.greetingNote}</p>
              )}
            </div>
            <div className="text-xs text-[#9CA3AF] tabular-nums shrink-0">
              {files.length} {files.length === 1 ? 'release' : 'releases'} available to your account
            </div>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <div className="flex items-center gap-1.5 flex-1 min-w-0">
              <div className="relative flex-1 min-w-0">
                <Search className="w-3.5 h-3.5 text-[#6B7280] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && isVipUser) {
                      const trimmed = search.trim();
                      if (trimmed.length >= 2) {
                        lastSearchRef.current = { query: trimmed, at: Date.now() };
                        void sendTelemetryEvent({
                          type: 'search',
                          label: 'Searched vault',
                          query: trimmed,
                        });
                      }
                    }
                  }}
                  placeholder={
                    railSection === 'apk'
                      ? 'Search APKs...'
                      : railSection === 'media'
                        ? 'Search movies, series...'
                        : 'Search apps, movies, series...'
                  }
                  className="w-full pl-9 pr-3 py-2 rounded-lg bg-[#12151C] border border-white/10 text-xs text-[#F2F4F7] placeholder:text-[#6B7280] focus:outline-none focus:border-[#CFA35B] transition-colors"
                />
              </div>
              {isVipUser && (
                <button
                  type="button"
                  onClick={() => {
                    setFriendActionMsg('');
                    setAddFriendOpen(true);
                  }}
                  aria-label="Add Friend"
                  title="Add Friend"
                  className="w-9 h-9 rounded-lg bg-[#12151C] border border-white/10 hover:border-[#CFA35B]/60 text-[#CFA35B] flex items-center justify-center shrink-0 transition-colors"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {categories.length > 1 && (
              <div className="flex items-center gap-1 p-0.5 rounded-lg bg-[#12151C] border border-white/8 overflow-x-auto max-w-full sm:max-w-[56%] shrink-0">
                {categories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => {
                      setCategory(cat);
                      if (isVipUser) {
                        void sendTelemetryEvent({
                          type: 'category',
                          label: `Filter: ${cat}`,
                        });
                      }
                    }}
                    className={`px-2.5 py-1.5 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      category === cat
                        ? 'bg-[#202634] text-[#F2F4F7]'
                        : 'text-[#9CA3AF] hover:text-[#F2F4F7]'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* APKs at Top + Movies & Series Below */}
        <div className="space-y-10">
          {error && (
            <div className="px-4 py-3 rounded-xl bg-red-500/10 border border-red-500/25 text-sm text-red-200">
              {error}
            </div>
          )}

          {loading ? (
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
              {[1, 2, 3].map((n) => (
                <div
                  key={n}
                  className="h-56 rounded-2xl bg-[#12151C] border border-white/8 animate-pulse p-6"
                />
              ))}
            </div>
          ) : (railSection === 'apk' && apkFiles.length === 0) ||
            (railSection === 'media' && mediaFiles.length === 0) ||
            (railSection === 'all' && apkFiles.length === 0 && mediaFiles.length === 0) ? (
            emptyReminder && !search && category === 'All' ? (
              <section className="rounded-xl bg-[#141821] border border-[#CFA35B]/35 p-4 sm:p-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <div className="w-10 h-10 rounded-xl bg-[#CFA35B]/15 border border-[#CFA35B]/30 flex items-center justify-center shrink-0">
                      {emptyReminder === 'apk' ? (
                        <ApkAndroidIcon className="w-7 h-7 rounded-md" />
                      ) : (
                        <MoviesClapperIcon className="w-7 h-7 rounded-md" />
                      )}
                    </div>
                    <div>
                      <h2 className="font-display text-sm sm:text-base font-semibold text-[#F2F4F7]">
                        Abhi yaha par kuch bhi nahi hai 😅
                      </h2>
                      <p className="text-xs text-[#9CA3AF] mt-1 leading-relaxed">
                        Agar aapko kuch important chahiye ya koi pasand ki {emptyReminder === 'apk' ? 'app' : 'movie/series'} mangwani hai, toh aap directly Request kar sakte ho ji!
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setEmptyReminder(null)}
                    aria-label="Close reminder"
                    className="p-1.5 rounded-lg text-[#9CA3AF] hover:text-[#F2F4F7] hover:bg-white/5 shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <div className="mt-3.5 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const targetCat = emptyReminder === 'apk' ? 'apk' : 'movie';
                      setEmptyReminder(null);
                      void openRequestModal(targetCat);
                    }}
                    className="px-3.5 py-2 rounded-lg bg-[#CFA35B] text-[#0B0D11] text-xs font-semibold hover:bg-[#DFB772] transition-colors whitespace-nowrap"
                  >
                    Request Now
                  </button>
                  <button
                    type="button"
                    onClick={() => setEmptyReminder(null)}
                    className="px-3.5 py-2 rounded-lg bg-[#0B0D11] border border-white/10 text-xs font-medium text-[#CBD2DC] hover:text-[#F2F4F7] transition-colors whitespace-nowrap"
                  >
                    Later
                  </button>
                </div>
              </section>
            ) : (
              <div className="py-16 text-center">
                <p className="text-sm font-medium text-[#9CA3AF]">
                  {search || category !== 'All'
                    ? 'No matching files found'
                    : 'nothing right now 😂'}
                </p>
              </div>
            )
          ) : (
            <>
              {/* APK Section (Always Shown First) */}
              {railSection !== 'media' && apkFiles.length > 0 && (
                <section className="space-y-4">
                  <div className="flex items-center justify-between">
                    <h2 className="font-display text-lg font-semibold text-[#F2F4F7]">
                      APKs
                    </h2>
                    <span className="text-xs text-[#9CA3AF] tabular-nums">
                      {apkFiles.length} {apkFiles.length === 1 ? 'app' : 'apps'}
                    </span>
                  </div>
                  <div className="grid grid-cols-4 sm:grid-cols-5 md:grid-cols-6 gap-3 sm:gap-4">
                    {apkFiles.map((file) => (
                      <button
                        key={file.id}
                        type="button"
                        onClick={() => {
                          setSelectedApk(file);
                          void recordFileView(file);
                          if (isVipUser) {
                            void sendTelemetryEvent({
                              type: 'click',
                              label: `Viewed APK: ${file.name}`,
                              targetId: file.id,
                            });
                          }
                        }}
                        className="group flex flex-col items-center gap-1.5 p-2 rounded-xl hover:bg-white/5 transition-colors text-center min-w-0"
                        title={file.name}
                      >
                        <div className="rounded-2xl p-0.5 ring-1 ring-white/10 group-hover:ring-[#CFA35B]/60 transition-all">
                          <AppIcon
                            src={file.iconUrl}
                            name={file.name}
                            className="w-14 h-14 sm:w-16 sm:h-16"
                          />
                        </div>
                        <span className="text-[11px] font-medium text-[#E5E7EB] leading-tight line-clamp-1 w-full">
                          {file.name}
                        </span>
                      </button>
                    ))}
                  </div>
                </section>
              )}

              {/* Movies & Series Section (Shown Below APKs) */}
              {railSection !== 'apk' && mediaFiles.length > 0 && (
                <section className="space-y-4">
                  <div className="flex items-center justify-between">
                    <h2 className="font-display text-lg font-semibold text-[#F2F4F7] flex items-center gap-2">
                      <Film className="w-5 h-5 text-[#CFA35B]" />
                      Movies &amp; Series
                    </h2>
                    <span className="text-xs text-[#9CA3AF] tabular-nums">
                      {mediaFiles.length} {mediaFiles.length === 1 ? 'title' : 'titles'}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
                    {mediaFiles.map((item) => {
                      const isSeries = item.fileType === 'series';
                      const linkCount =
                        item.mediaLinks?.length || (item.externalUrl ? 1 : 0);
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => {
                            setSelectedMedia(item);
                            setShowTrailer(false);
                            void recordFileView(item);
                            if (isVipUser) {
                              void sendTelemetryEvent({
                                type: 'click',
                                label: `Viewed ${isSeries ? 'Series' : 'Movie'}: ${item.name}`,
                                targetId: item.id,
                              });
                            }
                          }}
                          className="group text-left rounded-xl bg-[#12151C] border border-white/8 hover:border-[#CFA35B]/50 p-3 transition-colors flex gap-3 items-stretch min-w-0"
                        >
                          <div className="relative w-16 h-24 sm:w-[72px] sm:h-[108px] rounded-lg bg-[#181C26] overflow-hidden shrink-0 border border-white/8">
                            {item.iconUrl ? (
                              <img
                                src={item.iconUrl}
                                alt={item.name}
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                              />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center text-[#4B5563]">
                                {isSeries ? <Tv className="w-6 h-6" /> : <Film className="w-6 h-6" />}
                              </div>
                            )}
                          </div>

                          <div className="min-w-0 flex-1 flex flex-col justify-between py-0.5">
                            <div className="space-y-1 min-w-0">
                              <div className="flex items-center justify-between gap-2">
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[9px] font-semibold uppercase tracking-wide shrink-0 ${
                                    isSeries
                                      ? 'bg-sky-500/20 text-sky-300'
                                      : 'bg-[#CFA35B]/15 text-[#CFA35B]'
                                  }`}
                                >
                                  {isSeries ? 'Series' : 'Movie'}
                                </span>
                                {typeof item.rating === 'number' && item.rating > 0 && (
                                  <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-[#CFA35B] tabular-nums shrink-0">
                                    <Star className="w-3 h-3 fill-current" />
                                    {item.rating}
                                  </span>
                                )}
                              </div>
                              <h3 className="font-display text-sm font-semibold text-[#F2F4F7] line-clamp-1">
                                {item.name}
                              </h3>
                              <div className="text-[11px] text-[#9CA3AF] truncate tabular-nums">
                                {[item.releaseYear, item.runtime, item.category]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </div>
                              {item.description && (
                                <p className="text-[11px] text-[#7D8596] line-clamp-1">
                                  {item.description}
                                </p>
                              )}
                            </div>

                            <div className="pt-1.5 mt-1.5 border-t border-white/6 flex items-center justify-between text-[11px] tabular-nums">
                              <span className="text-[#CFA35B] font-medium">
                                {linkCount} {isSeries ? 'ep/pack' : linkCount === 1 ? 'link' : 'links'}
                              </span>
                              <span className="text-[#6B7280] flex items-center gap-2">
                                {(item.trailerKey || item.trailerUrl) && (
                                  <span className="text-sky-300/90 inline-flex items-center gap-0.5">
                                    <Play className="w-2.5 h-2.5 fill-current" />
                                    Trailer
                                  </span>
                                )}
                                <span>{item.downloadCount} dl</span>
                              </span>
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </section>
              )}
            </>
          )}
        </div>
        </main>
      </div>

      {/* APK Details Modal */}
      {selectedApk && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSelectedApk(null);
          }}
        >
          <div className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl bg-[#12151C] border border-white/12 shadow-2xl">
            <div className="sticky top-0 z-10 bg-[#12151C]/95 backdrop-blur-md px-5 py-4 border-b border-white/8 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <span className="px-2 py-0.5 rounded text-[10px] font-semibold uppercase shrink-0 bg-[#CFA35B]/20 text-[#CFA35B]">
                  APK
                </span>
                <h2 className="font-display text-base font-semibold text-[#F2F4F7] truncate">
                  {selectedApk.name}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setSelectedApk(null)}
                aria-label="Close"
                className="p-1.5 rounded-lg text-[#9CA3AF] hover:text-[#F2F4F7] hover:bg-white/6"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-5">
              <div className="flex items-start gap-4">
                <AppIcon
                  src={selectedApk.iconUrl}
                  name={selectedApk.name}
                  className="w-16 h-16 shrink-0"
                />
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] tabular-nums">
                    {selectedApk.version && (
                      <span className="px-2 py-0.5 rounded-md bg-white/6 text-[#E5E7EB]">
                        v{selectedApk.version}
                      </span>
                    )}
                    {selectedApk.category && (
                      <span className="px-2 py-0.5 rounded-md bg-white/6 text-[#CBD2DC]">
                        {selectedApk.category}
                      </span>
                    )}
                    {selectedApk.hasDirectFile && (
                      <span className="px-2 py-0.5 rounded-md bg-white/6 text-[#CBD2DC]">
                        {formatFileSize(selectedApk.directFileSize)}
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-[#6B7280] tabular-nums flex flex-wrap items-center gap-1.5">
                    <span className="inline-flex items-center gap-1">
                      <Eye className="w-3 h-3" />
                      {selectedApk.viewCount || 0} views
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{selectedApk.downloadCount} downloads</span>
                  </div>
                  <div className="text-[11px] text-[#6B7280]">
                    Updated {formatRelativeDate(selectedApk.updatedAt)}
                  </div>
                </div>
              </div>

              {selectedApk.description && (
                <div className="space-y-1.5 pt-3 border-t border-white/8">
                  <div className="text-xs font-semibold text-[#F2F4F7]">Details</div>
                  <p className="text-xs text-[#CBD2DC] leading-relaxed whitespace-pre-line">
                    {selectedApk.description}
                  </p>
                </div>
              )}

              <div className="pt-3 border-t border-white/8">
                {selectedApk.hasDirectFile || selectedApk.externalUrl ? (
                  <div className="flex items-center gap-2.5">
                    {selectedApk.hasDirectFile && (
                      <a
                        href={`/api/files/${encodeURIComponent(selectedApk.id)}/download`}
                        onClick={() => {
                          if (isVipUser) {
                            void sendTelemetryEvent({
                              type: 'download',
                              label: `Downloaded APK: ${selectedApk.name}`,
                              targetId: selectedApk.id,
                            });
                          }
                        }}
                        className="flex-1 inline-flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-[#CFA35B] text-[#0B0D11] text-xs font-semibold hover:bg-[#DFB772] transition-colors whitespace-nowrap"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Download APK</span>
                      </a>
                    )}
                    {selectedApk.externalUrl && (
                      <a
                        href={selectedApk.externalUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => void handleExternalDownload(selectedApk)}
                        className={`inline-flex items-center justify-center gap-2 py-3 px-4 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap ${
                          selectedApk.hasDirectFile
                            ? 'bg-[#1A202C] text-[#E5E7EB] border border-white/10 hover:border-white/25'
                            : 'flex-1 bg-[#CFA35B] text-[#0B0D11] hover:bg-[#DFB772]'
                        }`}
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>{selectedApk.hasDirectFile ? 'Mirror' : 'Open Link'}</span>
                      </a>
                    )}
                  </div>
                ) : (
                  <div className="py-3 px-4 rounded-xl bg-[#0B0D11] border border-white/8 text-center text-xs text-[#6B7280]">
                    Release link not attached yet
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Movie / Series Details & Download Links Modal */}
      {selectedMedia && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setSelectedMedia(null);
              setShowTrailer(false);
            }
          }}
        >
          <div className="w-full max-w-xl max-h-[90vh] overflow-y-auto rounded-2xl bg-[#12151C] border border-white/12 shadow-2xl">
            <div className="sticky top-0 z-10 bg-[#12151C]/95 backdrop-blur-md px-5 py-4 border-b border-white/8 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-semibold uppercase shrink-0 ${
                    selectedMedia.fileType === 'series'
                      ? 'bg-sky-500/20 text-sky-300'
                      : 'bg-[#CFA35B]/20 text-[#CFA35B]'
                  }`}
                >
                  {selectedMedia.fileType === 'series' ? 'Series' : 'Movie'}
                </span>
                <h2 className="font-display text-base font-semibold text-[#F2F4F7] truncate">
                  {selectedMedia.name}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedMedia(null);
                  setShowTrailer(false);
                }}
                aria-label="Close"
                className="p-1.5 rounded-lg text-[#9CA3AF] hover:text-[#F2F4F7] hover:bg-white/6"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-5">
              <div className="flex gap-4">
                <div className="w-24 h-36 sm:w-28 sm:h-40 rounded-xl overflow-hidden border border-white/10 bg-[#0B0D11] shrink-0 flex items-center justify-center">
                  {selectedMedia.iconUrl ? (
                    <img
                      src={selectedMedia.iconUrl}
                      alt={selectedMedia.name}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : selectedMedia.fileType === 'series' ? (
                    <Tv className="w-8 h-8 text-[#6B7280]" />
                  ) : (
                    <Film className="w-8 h-8 text-[#6B7280]" />
                  )}
                </div>
                <div className="min-w-0 flex-1 space-y-2">
                  {selectedMedia.tagline && (
                    <p className="text-[11px] italic text-[#CFA35B]/90 leading-snug">
                      “{selectedMedia.tagline}”
                    </p>
                  )}

                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] tabular-nums">
                    {selectedMedia.releaseYear && (
                      <span className="px-2 py-0.5 rounded-md bg-white/6 text-[#E5E7EB]">
                        {selectedMedia.releaseYear}
                      </span>
                    )}
                    {typeof selectedMedia.rating === 'number' && selectedMedia.rating > 0 && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#CFA35B]/15 text-[#CFA35B] font-semibold">
                        <Star className="w-3 h-3 fill-current" />
                        {selectedMedia.rating}/10
                      </span>
                    )}
                    {selectedMedia.runtime && (
                      <span className="px-2 py-0.5 rounded-md bg-white/6 text-[#CBD2DC]">
                        {selectedMedia.runtime}
                      </span>
                    )}
                    {selectedMedia.language && (
                      <span className="px-2 py-0.5 rounded-md bg-white/6 text-[#CBD2DC]">
                        {selectedMedia.language}
                      </span>
                    )}
                    {selectedMedia.mediaStatus && (
                      <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-300">
                        {selectedMedia.mediaStatus}
                      </span>
                    )}
                  </div>

                  {selectedMedia.category && (
                    <div className="text-[11px] text-[#9CA3AF]">{selectedMedia.category}</div>
                  )}

                  {selectedMedia.description && (
                    <p className="text-xs text-[#CBD2DC] leading-relaxed">
                      {selectedMedia.description}
                    </p>
                  )}

                  {selectedMedia.cast && selectedMedia.cast.length > 0 && (
                    <div className="text-[11px] text-[#9CA3AF] leading-relaxed">
                      <span className="text-[#E5E7EB] font-medium">Cast:</span>{' '}
                      {selectedMedia.cast.join(', ')}
                    </div>
                  )}

                  <div className="text-[11px] text-[#6B7280] tabular-nums pt-0.5 flex flex-wrap items-center gap-1.5">
                    <span className="inline-flex items-center gap-1">
                      <Eye className="w-3 h-3" />
                      {selectedMedia.viewCount || 0} views
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{selectedMedia.downloadCount} downloads</span>
                    <span aria-hidden="true">·</span>
                    <span>Updated {formatRelativeDate(selectedMedia.updatedAt)}</span>
                  </div>
                </div>
              </div>

              {/* Trailer Section (lazy-loaded YouTube nocookie embed) */}
              {(() => {
                const ytKey = selectedMedia.trailerKey || '';
                const hasValidKey = /^[A-Za-z0-9_-]{6,20}$/.test(ytKey);
                if (!hasValidKey && !selectedMedia.trailerUrl) return null;
                return (
                  <div className="space-y-2.5 pt-3 border-t border-white/8">
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-xs font-semibold text-[#F2F4F7]">Trailer</div>
                      {hasValidKey ? (
                        <button
                          type="button"
                          onClick={() => {
                            const next = !showTrailer;
                            setShowTrailer(next);
                            if (next && isVipUser) {
                              void sendTelemetryEvent({
                                type: 'click',
                                label: `Watched trailer: ${selectedMedia.name}`,
                                targetId: selectedMedia.id,
                              });
                            }
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1A202C] border border-white/12 hover:border-[#CFA35B]/50 text-xs font-medium text-[#F2F4F7] transition-colors"
                        >
                          <Play className="w-3 h-3 text-[#CFA35B] fill-current" />
                          {showTrailer ? 'Hide Trailer' : 'Watch Trailer'}
                        </button>
                      ) : (
                        <a
                          href={selectedMedia.trailerUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1A202C] border border-white/12 hover:border-[#CFA35B]/50 text-xs font-medium text-[#F2F4F7] transition-colors"
                        >
                          <Play className="w-3 h-3 text-[#CFA35B] fill-current" />
                          Open Trailer
                          <ExternalLink className="w-3 h-3 text-[#9CA3AF]" />
                        </a>
                      )}
                    </div>
                    {hasValidKey && showTrailer && (
                      <div className="relative w-full aspect-video rounded-xl overflow-hidden bg-black border border-white/10">
                        <iframe
                          title={`${selectedMedia.name} Trailer`}
                          src={`https://www.youtube-nocookie.com/embed/${ytKey}?rel=0&modestbranding=1`}
                          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                          allowFullScreen
                          className="w-full h-full border-0"
                        />
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Download Links (grouped by season for series) */}
              <div className="space-y-3 pt-3 border-t border-white/8">
                <div className="text-xs font-semibold text-[#F2F4F7]">Download Links</div>
                {(() => {
                  const links: MediaDownloadLink[] =
                    selectedMedia.mediaLinks && selectedMedia.mediaLinks.length > 0
                      ? selectedMedia.mediaLinks
                      : selectedMedia.externalUrl
                        ? [{ id: 'default', label: 'Open Download Link', url: selectedMedia.externalUrl }]
                        : [];

                  if (links.length === 0) {
                    return (
                      <div className="py-4 px-4 rounded-xl bg-[#0B0D11] border border-white/8 text-center text-xs text-[#6B7280]">
                        No download links attached yet.
                      </div>
                    );
                  }

                  if (selectedMedia.fileType === 'series') {
                    const seasonMap = new Map<number, MediaDownloadLink[]>();
                    for (const l of links) {
                      const s = l.season || 1;
                      const list = seasonMap.get(s) || [];
                      list.push(l);
                      seasonMap.set(s, list);
                    }
                    const seasons = [...seasonMap.entries()].sort((a, b) => a[0] - b[0]);
                    return (
                      <div className="space-y-4">
                        {seasons.map(([seasonNum, seasonLinks]) => (
                          <div key={seasonNum} className="space-y-2">
                            <div className="text-[11px] font-semibold text-[#CFA35B] uppercase tracking-wider">
                              Season {seasonNum}
                            </div>
                            <div className="grid sm:grid-cols-2 gap-2">
                              {seasonLinks
                                .slice()
                                .sort((a, b) => (a.episode ?? 0) - (b.episode ?? 0))
                                .map((l) => (
                                  <a
                                    key={l.id}
                                    href={l.url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    onClick={() => void handleMediaLinkClick(selectedMedia, l.label)}
                                    className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-[#0B0D11] border border-white/10 hover:border-[#CFA35B] text-xs font-medium text-[#F2F4F7] transition-colors"
                                  >
                                    <span className="truncate">
                                      {l.label}
                                      {l.quality ? ` · ${l.quality}` : ''}
                                    </span>
                                    <Download className="w-3.5 h-3.5 text-[#CFA35B] shrink-0" />
                                  </a>
                                ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    );
                  }

                  return (
                    <div className="space-y-2">
                      {links.map((l) => (
                        <a
                          key={l.id}
                          href={l.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={() => void handleMediaLinkClick(selectedMedia, l.label)}
                          className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-[#CFA35B] text-[#0B0D11] hover:bg-[#DFB772] text-xs font-semibold transition-colors"
                        >
                          <span className="truncate">
                            {l.label}
                            {l.quality ? ` · ${l.quality}` : ''}
                          </span>
                          <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                        </a>
                      ))}
                    </div>
                  );
                })()}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Notifications Modal */}
      {notifOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setNotifOpen(false);
          }}
        >
          <div className="w-full max-w-lg max-h-[85vh] overflow-y-auto rounded-2xl bg-[#12151C] border border-white/12 shadow-2xl">
            <div className="sticky top-0 z-10 bg-[#12151C]/95 backdrop-blur-md px-5 py-4 border-b border-white/8 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Bell className="w-4 h-4 text-[#FDE68A]" />
                <h2 className="font-display text-base font-semibold text-[#F2F4F7]">Notifications</h2>
              </div>
              <button
                type="button"
                onClick={() => setNotifOpen(false)}
                aria-label="Close notifications"
                className="p-1.5 rounded-lg text-[#9CA3AF] hover:text-[#F2F4F7] hover:bg-white/6"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3">
              {notifLoading ? (
                <div className="py-8 text-center text-xs text-[#9CA3AF]">Loading notifications...</div>
              ) : notifications.length === 0 ? (
                <div className="py-10 text-center space-y-1.5">
                  <Bell className="w-7 h-7 text-[#4B5563] mx-auto" />
                  <div className="text-sm font-medium text-[#CBD2DC]">No notifications yet</div>
                  <p className="text-xs text-[#6B7280]">Replies from admin and vault announcements appear here.</p>
                </div>
              ) : (
                notifications.map((n) => (
                  <div
                    key={n.id}
                    className="rounded-xl bg-[#0B0D11] border border-white/10 p-4 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {n.linkedRequestId && (
                            <span className="px-1.5 py-0.5 rounded bg-[#CFA35B]/20 text-[#CFA35B] text-[9px] font-semibold uppercase">
                              Reply
                            </span>
                          )}
                          <h3 className="text-xs font-semibold text-[#F2F4F7] break-words">{n.title}</h3>
                        </div>
                      </div>
                      <span className="text-[10px] text-[#6B7280] whitespace-nowrap shrink-0 tabular-nums">
                        {formatRelativeDate(n.createdAt)}
                      </span>
                    </div>
                    {n.message && (
                      <p className="text-xs text-[#CBD2DC] leading-relaxed whitespace-pre-line break-words">
                        {n.message}
                      </p>
                    )}
                    {n.html && (
                      <SafeHtmlBox html={n.html} title={n.title} className="min-h-[76px]" />
                    )}
                    {n.friendRequestId && n.fromUser && (
                      <div className="pt-2 border-t border-white/8 flex flex-wrap items-center justify-between gap-2.5">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <AvatarDisplay
                            src={n.fromUser.avatarUrl}
                            html={n.fromUser.avatarHtml}
                            frameHtml={n.fromUser.avatarFrameHtml}
                            name={n.fromUser.name}
                            color={n.fromUser.avatarColor}
                            className="w-9 h-9"
                            textClassName="text-xs"
                            roundedClass="rounded-lg"
                          />
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-[#F2F4F7] flex items-center gap-1">
                              <span className="truncate">{n.fromUser.name}</span>
                              <VerifiedBadge className="w-3.5 h-3.5" />
                            </div>
                            <div className="text-[11px] font-mono text-[#CFA35B] truncate">
                              @{n.fromUser.username}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={respondingFriendReqId === n.friendRequestId}
                            onClick={() => void handleRespondFriendReq(n.friendRequestId!, 'accept')}
                            className="px-3 py-1.5 rounded-lg bg-emerald-500/90 hover:bg-emerald-500 text-white text-[11px] font-semibold disabled:opacity-50"
                          >
                            Accept
                          </button>
                          <button
                            type="button"
                            disabled={respondingFriendReqId === n.friendRequestId}
                            onClick={() => void handleRespondFriendReq(n.friendRequestId!, 'decline')}
                            className="px-3 py-1.5 rounded-lg bg-[#161B25] border border-white/12 text-[#CBD2DC] hover:text-red-300 text-[11px] font-medium disabled:opacity-50"
                          >
                            Decline
                          </button>
                        </div>
                      </div>
                    )}
                    {n.groupInviteId && n.groupInfo && (
                      <div className="pt-2 border-t border-white/8 flex flex-wrap items-center justify-between gap-2.5">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <GroupAvatar
                            src={n.groupInfo.avatarUrl}
                            name={n.groupInfo.name}
                            className="w-9 h-9"
                            roundedClass="rounded-lg"
                          />
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-[#F2F4F7] truncate">
                              {n.groupInfo.name}
                            </div>
                            <div className="text-[11px] text-[#9CA3AF] truncate">
                              {n.groupInfo.memberCount} members · Group Invite
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={respondingGroupInviteId === n.groupInviteId}
                            onClick={() => void handleRespondGroupInvite(n.groupInviteId!, 'accept')}
                            className="px-3 py-1.5 rounded-lg bg-emerald-500/90 hover:bg-emerald-500 text-white text-[11px] font-semibold disabled:opacity-50"
                          >
                            Join
                          </button>
                          <button
                            type="button"
                            disabled={respondingGroupInviteId === n.groupInviteId}
                            onClick={() => void handleRespondGroupInvite(n.groupInviteId!, 'decline')}
                            className="px-3 py-1.5 rounded-lg bg-[#161B25] border border-white/12 text-[#CBD2DC] hover:text-red-300 text-[11px] font-medium disabled:opacity-50"
                          >
                            Decline
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Member Request Modal */}
      {requestOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setRequestOpen(false);
          }}
        >
          <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl bg-[#12151C] border border-white/12 shadow-2xl">
            <div className="sticky top-0 z-10 bg-[#12151C]/95 backdrop-blur-md px-5 py-4 border-b border-white/8 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <MessageSquarePlus className="w-4 h-4 text-[#CFA35B]" />
                <h2 className="font-display text-base font-semibold text-[#F2F4F7]">Send Request</h2>
              </div>
              <button
                type="button"
                onClick={() => setRequestOpen(false)}
                aria-label="Close request modal"
                className="p-1.5 rounded-lg text-[#9CA3AF] hover:text-[#F2F4F7] hover:bg-white/6"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-5">
              <form onSubmit={handleSubmitRequest} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-[#CBD2DC] mb-2">
                    What do you want to request?
                  </label>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {(
                      [
                        ['apk', 'APK'],
                        ['movie', 'Movie'],
                        ['series', 'Series'],
                        ['download_link', 'Download Link'],
                        ['update', 'Update'],
                        ['complaint', 'Complaint'],
                        ['suggestion', 'Suggestion'],
                      ] as [UserRequestCategory, string][]
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setReqCategory(id)}
                        className={`px-3 py-2 rounded-lg border text-xs font-medium transition-colors ${
                          reqCategory === id
                            ? 'bg-[#CFA35B]/20 border-[#CFA35B] text-[#FDE68A]'
                            : 'bg-[#0B0D11] border-white/10 text-[#CBD2DC] hover:border-white/25'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#CBD2DC] mb-1.5">
                    Title / Name <span className="text-[#6B7280]">(optional)</span>
                  </label>
                  <input
                    type="text"
                    maxLength={100}
                    value={reqTitle}
                    onChange={(e) => setReqTitle(e.target.value)}
                    placeholder="e.g. App name, movie title, or topic"
                    className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B0D11] border border-white/10 text-xs text-[#F2F4F7] placeholder:text-[#4B5563] focus:outline-none focus:border-[#CFA35B]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#CBD2DC] mb-1.5">
                    Description
                  </label>
                  <textarea
                    rows={3}
                    required
                    minLength={3}
                    maxLength={1200}
                    value={reqDesc}
                    onChange={(e) => setReqDesc(e.target.value)}
                    placeholder="Write details so admin can help you quickly..."
                    className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B0D11] border border-white/10 text-xs text-[#F2F4F7] placeholder:text-[#4B5563] focus:outline-none focus:border-[#CFA35B] resize-y"
                  />
                </div>

                {reqErr && (
                  <div className="px-3 py-2 rounded-lg bg-red-500/10 border border-red-500/25 text-xs text-red-200">
                    {reqErr}
                  </div>
                )}
                {reqMsg && (
                  <div className="px-3 py-2 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-xs text-emerald-200">
                    {reqMsg}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={reqSending}
                  className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-[#CFA35B] text-[#0B0D11] text-xs font-semibold hover:bg-[#DFB772] disabled:opacity-50"
                >
                  <Send className="w-3.5 h-3.5" />
                  {reqSending ? 'Sending...' : 'Send Request'}
                </button>
              </form>

              {/* My Past Requests & Admin Replies */}
              <div className="pt-4 border-t border-white/8 space-y-2.5">
                <div className="text-xs font-semibold text-[#F2F4F7]">My Requests</div>
                {myReqLoading ? (
                  <div className="text-[11px] text-[#6B7280]">Loading...</div>
                ) : myRequests.length === 0 ? (
                  <div className="text-[11px] text-[#6B7280]">You haven’t sent any requests yet.</div>
                ) : (
                  <div className="space-y-2.5">
                    {myRequests.map((r) => (
                      <div key={r.id} className="rounded-xl bg-[#0B0D11] border border-white/8 p-3.5 space-y-2">
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="px-1.5 py-0.5 rounded bg-white/8 text-[#CFA35B] font-semibold uppercase text-[9px]">
                              {r.category.replace('_', ' ')}
                            </span>
                            {r.title && <span className="font-medium text-[#F2F4F7] truncate">{r.title}</span>}
                          </div>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-medium shrink-0 ${
                              r.status === 'replied'
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : 'bg-amber-500/15 text-amber-200'
                            }`}
                          >
                            {r.status === 'replied' ? 'Replied' : 'Pending'}
                          </span>
                        </div>
                        <p className="text-xs text-[#CBD2DC] whitespace-pre-line break-words">{r.description}</p>
                        {(r.adminReply || r.adminReplyHtml) && (
                          <div className="mt-2 pt-2 border-t border-white/8 space-y-1">
                            <div className="text-[10px] font-semibold text-[#CFA35B]">Admin Reply</div>
                            {r.adminReply && (
                              <p className="text-xs text-[#E5E7EB] whitespace-pre-line break-words">{r.adminReply}</p>
                            )}
                            {r.adminReplyHtml && (
                              <SafeHtmlBox html={r.adminReplyHtml} title="Admin reply" className="min-h-[60px]" />
                            )}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Add Friend Modal */}
      {addFriendOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setAddFriendOpen(false);
          }}
        >
          <div className="w-full max-w-md max-h-[85vh] overflow-y-auto rounded-2xl bg-[#12151C] border border-white/12 shadow-2xl">
            <div className="sticky top-0 z-10 bg-[#12151C]/95 backdrop-blur-md px-5 py-4 border-b border-white/8 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <UserPlus className="w-4 h-4 text-[#CFA35B]" />
                <h2 className="font-display text-base font-semibold text-[#F2F4F7]">Add Friend</h2>
              </div>
              <button
                type="button"
                onClick={() => setAddFriendOpen(false)}
                aria-label="Close"
                className="p-1.5 rounded-lg text-[#9CA3AF] hover:text-[#F2F4F7] hover:bg-white/6"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-5">
              {/* Own Profile Card with Copyable @username ID */}
              <div className="p-3.5 rounded-xl bg-[#0B0D11] border border-white/10 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <AvatarDisplay
                    src={session.avatarUrl}
                    html={session.avatarHtml}
                    frameHtml={session.avatarFrameHtml}
                    name={session.name}
                    color={session.avatarColor || '#CFA35B'}
                    className="w-12 h-12"
                    textClassName="text-sm"
                    roundedClass="rounded-xl"
                  />
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-[#F2F4F7] flex items-center gap-1 min-w-0">
                      <span className="truncate">{session.name}</span>
                      <VerifiedBadge className="w-3.5 h-3.5" />
                    </div>
                    <div className="text-xs font-mono text-[#CFA35B] truncate">
                      @{session.username}
                    </div>
                  </div>
                </div>
                {session.username && (
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(`@${session.username}`);
                      setCopiedOwnId(true);
                      setTimeout(() => setCopiedOwnId(false), 1800);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#161B25] border border-white/12 hover:border-[#CFA35B]/50 text-[11px] font-medium text-[#E5E7EB] shrink-0"
                  >
                    {copiedOwnId ? <Check className="w-3.5 h-3.5 text-emerald-300" /> : <Copy className="w-3.5 h-3.5 text-[#CFA35B]" />}
                    {copiedOwnId ? 'Copied' : 'Copy ID'}
                  </button>
                )}
              </div>

              {/* Search by @username or Name */}
              <div className="space-y-2.5">
                <label className="block text-xs font-medium text-[#CBD2DC]">
                  Search by ID or Name
                </label>
                <div className="relative">
                  <Search className="w-4 h-4 text-[#6B7280] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={friendSearchQuery}
                    onChange={(e) => void handleFriendSearch(e.target.value)}
                    placeholder="Type @username or friend's name..."
                    className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-[#0B0D11] border border-white/10 text-sm text-[#F2F4F7] placeholder:text-[#6B7280] focus:outline-none focus:border-[#CFA35B]"
                  />
                </div>
                {friendActionMsg && (
                  <div className="px-3.5 py-2 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-xs text-emerald-200">
                    {friendActionMsg}
                  </div>
                )}
              </div>

              {/* Results */}
              <div className="space-y-2">
                {friendSearching ? (
                  <div className="text-center text-xs text-[#9CA3AF] py-4">Searching members...</div>
                ) : friendSearchQuery.trim() && friendResults.length === 0 ? (
                  <div className="text-center text-xs text-[#6B7280] py-4">No matching members found.</div>
                ) : (
                  friendResults.map((u) => (
                    <div
                      key={u.id}
                      className="p-3 rounded-xl bg-[#0B0D11] border border-white/8 flex items-center justify-between gap-2.5"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <AvatarDisplay
                          src={u.avatarUrl}
                          html={u.avatarHtml}
                          frameHtml={u.avatarFrameHtml}
                          name={u.name}
                          color={u.avatarColor}
                          className="w-10 h-10"
                          textClassName="text-xs"
                          roundedClass="rounded-lg"
                        />
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-[#F2F4F7] flex items-center gap-1">
                            <span className="truncate">{u.name}</span>
                            <VerifiedBadge className="w-3.5 h-3.5" />
                          </div>
                          <div className="text-[11px] font-mono text-[#CFA35B] truncate">@{u.username}</div>
                        </div>
                      </div>
                      {u.relation === 'friends' ? (
                        <button
                          type="button"
                          onClick={() => {
                            const matched = friends.find((f) => f.id === u.id);
                            setAddFriendOpen(false);
                            setActiveChatFriend(
                              matched || {
                                ...u,
                                isOnline: false,
                                unreadCount: 0,
                              }
                            );
                          }}
                          className="px-3 py-1.5 rounded-lg bg-[#1A202C] border border-white/12 text-[11px] font-medium text-[#E5E7EB] shrink-0"
                        >
                          Message
                        </button>
                      ) : u.relation === 'outgoing' ? (
                        <span className="px-2.5 py-1.5 rounded-lg bg-amber-500/15 text-amber-200 text-[10px] font-medium shrink-0">
                          Pending
                        </span>
                      ) : u.relation === 'incoming' && u.friendshipId ? (
                        <button
                          type="button"
                          onClick={() => void handleRespondFriendReq(u.friendshipId!, 'accept')}
                          className="px-3 py-1.5 rounded-lg bg-emerald-500 text-white text-[11px] font-semibold shrink-0"
                        >
                          Accept
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleSendFriendReq(u)}
                          className="px-3 py-1.5 rounded-lg bg-[#CFA35B] hover:bg-[#DFB772] text-[#0B0D11] text-[11px] font-semibold shrink-0"
                        >
                          Add Friend
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Plus Menu Picker Modal: Add Friend or Create Group */}
      {plusMenuOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Add Friend or Create Group"
          onClick={(e) => {
            if (e.target === e.currentTarget) setPlusMenuOpen(false);
          }}
        >
          <div className="w-full max-w-xs rounded-2xl bg-[#141821] border border-white/12 p-5 shadow-2xl space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-[#F2F4F7]">Connect</h3>
              <button
                type="button"
                onClick={() => setPlusMenuOpen(false)}
                aria-label="Close"
                className="p-1.5 rounded-lg text-[#9CA3AF] hover:text-[#F2F4F7] hover:bg-white/6"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex flex-col gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setPlusMenuOpen(false);
                  setFriendActionMsg('');
                  setAddFriendOpen(true);
                }}
                className="w-full px-4 py-3 rounded-xl bg-[#0B0D11] border border-white/10 hover:border-[#CFA35B]/60 text-left flex items-center gap-3 transition-colors"
              >
                <div className="w-9 h-9 rounded-lg bg-[#CFA35B]/15 text-[#CFA35B] flex items-center justify-center shrink-0">
                  <UserPlus className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-sm font-semibold text-[#F2F4F7]">Add Friend</div>
                  <div className="text-[11px] text-[#9CA3AF]">Search by @username ID or name</div>
                </div>
              </button>
              <button
                type="button"
                onClick={() => {
                  setPlusMenuOpen(false);
                  setCreateGroupOpen(true);
                }}
                className="w-full px-4 py-3 rounded-xl bg-[#0B0D11] border border-white/10 hover:border-emerald-400/50 text-left flex items-center gap-3 transition-colors"
              >
                <div className="w-9 h-9 rounded-lg bg-emerald-500/15 text-emerald-400 flex items-center justify-center shrink-0">
                  <Users className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-sm font-semibold text-[#F2F4F7]">Create Group</div>
                  <div className="text-[11px] text-[#9CA3AF]">Masked chat with @all &amp; temp IDs</div>
                </div>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Create Group Modal */}
      {createGroupOpen && (
        <CreateGroupModal
          session={session}
          friends={friends}
          onClose={() => setCreateGroupOpen(false)}
          onCreated={(grp) => {
            setCreateGroupOpen(false);
            setGroups((prev) => {
              const next = [grp, ...prev.filter((g) => g.id !== grp.id)];
              saveChatCache(groupsCacheKey, next);
              return next;
            });
            setActiveGroup(grp);
          }}
        />
      )}

      {/* Secure Direct Message Chat Modal */}
      {activeChatFriend && (
        <FriendChatModal
          session={session}
          friend={friends.find((f) => f.id === activeChatFriend.id) || activeChatFriend}
          onClose={() => {
            setActiveChatFriend(null);
            void refreshFriends();
          }}
          onMessagesRead={() => {
            setFriends((prev) => {
              const target = prev.find((f) => f.id === activeChatFriend.id);
              if (!target || target.unreadCount === 0) return prev;
              const next = prev.map((f) => (f.id === activeChatFriend.id ? { ...f, unreadCount: 0 } : f));
              saveChatCache(friendsCacheKey, next);
              return next;
            });
          }}
          onBlockChanged={(friendId, blockedByMe) => {
            setFriends((prev) => {
              const next = prev.map((f) => (f.id === friendId ? { ...f, blockedByMe } : f));
              saveChatCache(friendsCacheKey, next);
              return next;
            });
          }}
        />
      )}

      {/* Masked Group Chat Modal */}
      {activeGroup && (
        <GroupChatModal
          session={session}
          group={groups.find((g) => g.id === activeGroup.id) || activeGroup}
          onClose={() => {
            setActiveGroup(null);
            void refreshGroups();
          }}
          onMessagesRead={() => {
            setGroups((prev) => {
              const target = prev.find((g) => g.id === activeGroup.id);
              if (!target || target.unreadCount === 0) return prev;
              const next = prev.map((g) => (g.id === activeGroup.id ? { ...g, unreadCount: 0 } : g));
              saveChatCache(groupsCacheKey, next);
              return next;
            });
          }}
          onLeftGroup={() => {
            setGroups((prev) => {
              const next = prev.filter((g) => g.id !== activeGroup.id);
              saveChatCache(groupsCacheKey, next);
              return next;
            });
            setActiveGroup(null);
          }}
          onGroupsChanged={() => {
            void refreshGroups();
            void refreshFriends();
          }}
        />
      )}

      {profileOpen && (
        <ProfileSettingsModal
          session={session}
          initialTab={profileTab}
          onClose={() => setProfileOpen(false)}
          onUpdated={onSessionRefresh}
          onLogout={onLogout}
        />
      )}
    </div>
  );
}
