import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import {
  Activity,
  ArrowLeft,
  Bell,
  BatteryCharging,
  BatteryMedium,
  Check,
  ChevronRight,
  Clock,
  CloudUpload,
  Code2,
  Copy,
  Download,
  Edit3,
  Eye,
  ExternalLink,
  Film,
  FolderArchive,
  Image as ImageIcon,
  KeyRound,
  LayoutDashboard,
  Lock,
  LogOut,
  MapPin,
  MessageSquarePlus,
  MonitorSmartphone,
  MoreVertical,
  MousePointerClick,
  Plus,
  RefreshCw,
  Search,
  Send,
  Settings,
  ShieldCheck,
  Smile,
  Star,
  Trash2,
  Tv,
  Upload,
  UserCheck,
  UserPlus,
  Users,
  Wifi,
  X,
} from 'lucide-react';
import {
  api,
  formatFileSize,
  formatRelativeDate,
  formatRemainingTime,
  generatePasscode,
  getInitials,
} from '../lib/api';
import { syncVaultSnapshotToFirestore } from '../lib/firebase';
import { compressAvatarImage } from '../lib/image';
import { formatBatteryLabel, formatModelWithBrand, formatNetworkLabel, splitDeviceLabel } from '../lib/telemetry';
import type {
  AdminDashboardData,
  AvatarItem,
  NotificationItem,
  SessionInfo,
  SignupRequest,
  TelemetryEventType,
  UserMetricsResponse,
  UserRequestItem,
  VaultFile,
  VaultFileType,
  VaultSettings,
  VipUser,
} from '../types';
import { AppIcon } from './AppIcon';
import {
  AVATAR_HTML_EXAMPLES,
  AvatarDisplay,
  NOTIFICATION_HTML_EXAMPLES,
  OUTER_FRAME_EXAMPLES,
  SafeHtmlBox,
} from './AvatarDisplay';
import { FileEditorModal } from './FileEditorModal';
import { ProfileSettingsModal } from './ProfileSettingsModal';
import { VerifiedBadge } from './VerifiedBadge';

type AdminTab = 'overview' | 'files' | 'users' | 'avatars' | 'notifications' | 'requests' | 'sessions' | 'settings';

const AVATAR_COLORS = ['#CFA35B', '#5B8FB9', '#6B9E78', '#A67C6D', '#8C7BAE', '#5A9B9B'];

function formatExactTime(iso: string | null): string {
  if (!iso) return 'Never';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function telemetryTypeLabel(type: TelemetryEventType): string {
  switch (type) {
    case 'page_open':
      return 'Opened site';
    case 'page_close':
      return 'Closed site';
    case 'search':
      return 'Search';
    case 'download':
      return 'Download';
    case 'category':
      return 'Filter';
    case 'profile':
      return 'Profile';
    case 'checkin':
      return 'Check-in';
    default:
      return 'Click';
  }
}

interface AdminDashboardProps {
  session: SessionInfo;
  onSessionRefresh: () => Promise<void>;
  onConfigRefresh: () => Promise<void>;
  onLogout: () => Promise<void>;
}

export function AdminDashboard({
  session,
  onSessionRefresh,
  onConfigRefresh,
  onLogout,
}: AdminDashboardProps) {
  const [tab, setTab] = useState<AdminTab>('files');
  const [data, setData] = useState<AdminDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');

  // Search & category filters
  const [fileSearch, setFileSearch] = useState('');
  const [fileTypeFilter, setFileTypeFilter] = useState<'all' | 'apk' | 'media'>('all');
  const [userSearch, setUserSearch] = useState('');

  // Per-user metrics detail page state
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [userMetrics, setUserMetrics] = useState<UserMetricsResponse | null>(null);
  const [metricsLoading, setMetricsLoading] = useState(false);
  const [metricsError, setMetricsError] = useState('');
  const [metricsClearing, setMetricsClearing] = useState(false);

  // Modals & Popovers
  const [openMenuFileId, setOpenMenuFileId] = useState<string | null>(null);
  const [openMenuAvatarId, setOpenMenuAvatarId] = useState<string | null>(null);
  const [fileModalOpen, setFileModalOpen] = useState(false);
  const [fileModalInitialType, setFileModalInitialType] = useState<VaultFileType>('apk');
  const [editingFile, setEditingFile] = useState<VaultFile | null>(null);
  const [profileOpen, setProfileOpen] = useState(false);
  const [profileTab, setProfileTab] = useState<'profile' | 'password'>('profile');

  // TMDB settings state
  const [tmdbKeyInput, setTmdbKeyInput] = useState('');
  const [savingTmdb, setSavingTmdb] = useState(false);

  // Confirmation modals (Files & Activity Logs)
  const [confirmDeleteFile, setConfirmDeleteFile] = useState<VaultFile | null>(null);
  const [deletingFile, setDeletingFile] = useState(false);
  const [confirmDeleteLogId, setConfirmDeleteLogId] = useState<string | 'ALL' | null>(null);
  const [deletingLog, setDeletingLog] = useState(false);

  // Requests sub-tab & Member Request reply state
  const [requestsSubTab, setRequestsSubTab] = useState<'member' | 'signup'>('member');
  const [replyingReqId, setReplyingReqId] = useState<string | null>(null);
  const [replyText, setReplyText] = useState('');
  const [replyHtml, setReplyHtml] = useState('');
  const [replyUseHtml, setReplyUseHtml] = useState(false);
  const [replyBusy, setReplyBusy] = useState(false);

  // Notifications create/edit state
  const [editingNotifId, setEditingNotifId] = useState<string | null>(null);
  const [notifTitle, setNotifTitle] = useState('');
  const [notifMessage, setNotifMessage] = useState('');
  const [notifHtml, setNotifHtml] = useState('');
  const [notifUseHtml, setNotifUseHtml] = useState(false);
  const [notifTargetMode, setNotifTargetMode] = useState<'all' | 'only_selected'>('all');
  const [notifTargetIds, setNotifTargetIds] = useState<string[]>([]);
  const [notifSaving, setNotifSaving] = useState(false);
  const [confirmDeleteNotif, setConfirmDeleteNotif] = useState<NotificationItem | null>(null);
  const [confirmDeleteMemberReq, setConfirmDeleteMemberReq] = useState<UserRequestItem | null>(null);

  // Avatar library publish form state
  const [avatarMode, setAvatarMode] = useState<'image' | 'html' | 'frame'>('image');
  const [newAvatarLabel, setNewAvatarLabel] = useState('');
  const [newAvatarUrl, setNewAvatarUrl] = useState('');
  const [newAvatarHtml, setNewAvatarHtml] = useState('');
  const [avatarUploading, setAvatarUploading] = useState(false);
  const [avatarSaving, setAvatarSaving] = useState(false);
  const [avatarFormError, setAvatarFormError] = useState('');
  const avatarFileInputRef = useRef<HTMLInputElement>(null);

  // Create / Edit User modal
  const [userModalOpen, setUserModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<VipUser | null>(null);
  const [uName, setUName] = useState('');
  const [uUsername, setUUsername] = useState('');
  const [uIdentity, setUIdentity] = useState('');
  const [uNote, setUNote] = useState('');
  const [uGreeting, setUGreeting] = useState('');
  const [uPasscode, setUPasscode] = useState('');
  const [uColor, setUColor] = useState(AVATAR_COLORS[0]);
  const [uAvatarUrl, setUAvatarUrl] = useState('');
  const [uAvatarHtml, setUAvatarHtml] = useState('');
  const [uAvatarFrameHtml, setUAvatarFrameHtml] = useState('');
  const [uAvatarUploading, setUAvatarUploading] = useState(false);
  const uAvatarFileRef = useRef<HTMLInputElement>(null);
  const [uSaving, setUSaving] = useState(false);
  const [uError, setUError] = useState('');

  // Approve Request modal
  const [approveTarget, setApproveTarget] = useState<SignupRequest | null>(null);
  const [approveName, setApproveName] = useState('');
  const [approvePasscode, setApprovePasscode] = useState('');
  const [approveNote, setApproveNote] = useState('');
  const [approveBusy, setApproveBusy] = useState(false);
  const [approveError, setApproveError] = useState('');

  // Settings draft
  const [settingsDraft, setSettingsDraft] = useState<VaultSettings | null>(null);
  const [savingSettings, setSavingSettings] = useState(false);
  const [syncingCloud, setSyncingCloud] = useState(false);

  const menuContainerRef = useRef<HTMLDivElement>(null);
  const avatarMenuContainerRef = useRef<HTMLDivElement>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((prev) => (prev === msg ? '' : prev));
    }, 3000);
  }, []);

  const loadDashboard = useCallback(async () => {
    try {
      const next = await api.getAdminDashboard();
      setData(next);
      setSettingsDraft(next.settings);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load admin dashboard.');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadUserMetrics = useCallback(async (userId: string, silent = false) => {
    if (!silent) {
      setMetricsLoading(true);
      setMetricsError('');
    }
    try {
      const res = await api.getUserMetrics(userId);
      setUserMetrics(res);
      setMetricsError('');
    } catch (err) {
      if (!silent) {
        setMetricsError(err instanceof Error ? err.message : 'Could not load user metrics.');
      }
    } finally {
      if (!silent) setMetricsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  useEffect(() => {
    if (selectedUserId) {
      void loadUserMetrics(selectedUserId);
    } else {
      setUserMetrics(null);
    }
  }, [selectedUserId, loadUserMetrics]);

  // Real-time auto-refresh for Online/Offline & Last Exited status on VIP Users & Metrics views
  useEffect(() => {
    if (tab !== 'users') return;
    const intervalMs = selectedUserId ? 10_000 : 15_000;
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      if (selectedUserId) {
        void loadUserMetrics(selectedUserId, true);
      } else {
        void loadDashboard();
      }
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [tab, selectedUserId, loadDashboard, loadUserMetrics]);

  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      if (
        openMenuFileId &&
        menuContainerRef.current &&
        !menuContainerRef.current.contains(e.target as Node)
      ) {
        setOpenMenuFileId(null);
      }
      if (
        openMenuAvatarId &&
        avatarMenuContainerRef.current &&
        !avatarMenuContainerRef.current.contains(e.target as Node)
      ) {
        setOpenMenuAvatarId(null);
      }
    }
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [openMenuFileId, openMenuAvatarId]);

  const filteredFiles = useMemo(() => {
    if (!data) return [];
    const q = fileSearch.trim().toLowerCase();
    return data.files.filter((f) => {
      const fType = f.fileType || 'apk';
      if (fileTypeFilter === 'apk' && fType !== 'apk') return false;
      if (fileTypeFilter === 'media' && fType === 'apk') return false;
      if (!q) return true;
      return (
        f.name.toLowerCase().includes(q) ||
        f.description.toLowerCase().includes(q) ||
        f.category.toLowerCase().includes(q) ||
        f.version.toLowerCase().includes(q) ||
        (f.releaseYear || '').toLowerCase().includes(q)
      );
    });
  }, [data, fileSearch, fileTypeFilter]);

  const filteredUsers = useMemo(() => {
    if (!data) return [];
    const q = userSearch.trim().toLowerCase();
    if (!q) return data.users;
    return data.users.filter(
      (u) =>
        u.name.toLowerCase().includes(q) ||
        u.username.toLowerCase().includes(q) ||
        u.realIdentity.toLowerCase().includes(q) ||
        u.note.toLowerCase().includes(q)
    );
  }, [data, userSearch]);

  function openCreateUser() {
    setEditingUser(null);
    setUName('');
    setUUsername('');
    setUIdentity('');
    setUNote('');
    setUGreeting('');
    setUPasscode(generatePasscode());
    setUColor(AVATAR_COLORS[(data?.users.length || 0) % AVATAR_COLORS.length]);
    setUAvatarUrl('');
    setUAvatarHtml('');
    setUAvatarFrameHtml('');
    setUError('');
    setUserModalOpen(true);
  }

  function openEditUser(user: VipUser) {
    setEditingUser(user);
    setUName(user.name);
    setUUsername(user.username);
    setUIdentity(user.realIdentity);
    setUNote(user.note);
    setUGreeting(user.greetingNote);
    setUPasscode('');
    setUColor(user.avatarColor || AVATAR_COLORS[0]);
    setUAvatarUrl(user.avatarUrl || '');
    setUAvatarHtml(user.avatarHtml || '');
    setUAvatarFrameHtml(user.avatarFrameHtml || '');
    setUError('');
    setUserModalOpen(true);
  }

  async function handleSaveUser(e: FormEvent) {
    e.preventDefault();
    setUError('');
    setUSaving(true);
    try {
      if (editingUser) {
        await api.updateUser(editingUser.id, {
          name: uName.trim(),
          username: uUsername.trim(),
          realIdentity: uIdentity.trim(),
          note: uNote.trim(),
          greetingNote: uGreeting.trim(),
          avatarColor: uColor,
          avatarUrl: uAvatarUrl,
          avatarHtml: uAvatarHtml,
          avatarFrameHtml: uAvatarFrameHtml,
          ...(uPasscode.trim() ? { passcode: uPasscode.trim() } : {}),
        });
        showToast(`Updated ${uName.trim()}.`);
      } else {
        await api.createUser({
          name: uName.trim(),
          username: uUsername.trim(),
          realIdentity: uIdentity.trim(),
          note: uNote.trim(),
          greetingNote: uGreeting.trim(),
          passcode: uPasscode.trim(),
          avatarColor: uColor,
          avatarUrl: uAvatarUrl || undefined,
          avatarHtml: uAvatarHtml || undefined,
          avatarFrameHtml: uAvatarFrameHtml || undefined,
        });
        showToast(`Created VIP user ${uName.trim()}. Passcode ready to copy.`);
      }
      setUserModalOpen(false);
      await loadDashboard();
    } catch (err) {
      setUError(err instanceof Error ? err.message : 'Could not save user.');
    } finally {
      setUSaving(false);
    }
  }

  async function handleClearUserMetrics(userId: string, userName: string) {
    setMetricsClearing(true);
    try {
      await api.clearUserMetrics(userId);
      showToast(`Cleared activity metrics for ${userName}.`);
      await Promise.all([loadDashboard(), loadUserMetrics(userId)]);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not clear metrics.');
    } finally {
      setMetricsClearing(false);
    }
  }

  function isUserAllowedOnAvatar(avatar: AvatarItem, userId: string): boolean {
    if (avatar.accessMode === 'only_selected') {
      return avatar.allowedUserIds.includes(userId);
    }
    return !avatar.hiddenFromUserIds.includes(userId);
  }

  function summarizeAvatarReach(avatar: AvatarItem, totalUsers: number): string {
    if (totalUsers === 0) return avatar.accessMode === 'only_selected' ? 'Selected only' : 'All users';
    if (avatar.accessMode === 'only_selected') {
      return `${avatar.allowedUserIds.length} of ${totalUsers} allowed`;
    }
    const hidden = avatar.hiddenFromUserIds.length;
    return hidden === 0 ? `All ${totalUsers} users` : `${totalUsers - hidden} of ${totalUsers} users`;
  }

  async function handleAvatarFilePick(file: File | undefined) {
    if (!file) return;
    setAvatarFormError('');
    setAvatarUploading(true);
    try {
      const dataUrl = await compressAvatarImage(file, 256, 0.82);
      setNewAvatarUrl(dataUrl);
      if (!newAvatarLabel.trim()) {
        setNewAvatarLabel(file.name.replace(/\.[^.]+$/, '').slice(0, 40));
      }
    } catch (err) {
      setAvatarFormError(err instanceof Error ? err.message : 'Could not process image.');
    } finally {
      setAvatarUploading(false);
    }
  }

  async function handlePublishAvatar(e: FormEvent) {
    e.preventDefault();
    setAvatarFormError('');
    if (!newAvatarLabel.trim()) {
      setAvatarFormError('Please enter a short label for this profile picture.');
      return;
    }
    const isFrameMode = avatarMode === 'frame';
    const trimmedHtml = avatarMode === 'html' || isFrameMode ? newAvatarHtml.trim() : '';
    if (avatarMode === 'image' && !newAvatarUrl.trim()) {
      setAvatarFormError('Upload an image or paste an image URL first.');
      return;
    }
    if (isFrameMode && !trimmedHtml) {
      setAvatarFormError('Add HTML/CSS code for the outer frame or click an example snippet.');
      return;
    }
    if (avatarMode === 'html' && !trimmedHtml && !newAvatarUrl.trim()) {
      setAvatarFormError('Add HTML/CSS code or pick an example snippet first.');
      return;
    }
    setAvatarSaving(true);
    try {
      const res = await api.createAvatar({
        label: newAvatarLabel.trim(),
        imageUrl: isFrameMode ? '' : newAvatarUrl.trim(),
        customHtml: trimmedHtml || undefined,
        kind: isFrameMode ? 'frame' : 'pic',
      });
      setData((prev) => (prev ? { ...prev, avatars: [res.avatar, ...prev.avatars] } : prev));
      setNewAvatarLabel('');
      setNewAvatarUrl('');
      setNewAvatarHtml('');
      showToast(`Published profile pic "${res.avatar.label}".`);
    } catch (err) {
      setAvatarFormError(err instanceof Error ? err.message : 'Could not publish profile picture.');
    } finally {
      setAvatarSaving(false);
    }
  }

  async function handleToggleAvatarUser(avatar: AvatarItem, userId: string, currentlyVisible: boolean) {
    try {
      const res = await api.updateAvatarAccess(avatar.id, {
        userId,
        visible: !currentlyVisible,
      });
      setData((prev) =>
        prev
          ? { ...prev, avatars: prev.avatars.map((a) => (a.id === avatar.id ? res.avatar : a)) }
          : prev
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not update visibility.');
    }
  }

  async function handleSetAvatarMode(avatar: AvatarItem, mode: 'all_open' | 'all_hidden') {
    try {
      const payload =
        mode === 'all_open'
          ? { accessMode: 'all_except' as const, hiddenFromUserIds: [] }
          : { accessMode: 'only_selected' as const, allowedUserIds: [] };
      const res = await api.updateAvatarAccess(avatar.id, payload);
      setData((prev) =>
        prev
          ? { ...prev, avatars: prev.avatars.map((a) => (a.id === avatar.id ? res.avatar : a)) }
          : prev
      );
      showToast(
        mode === 'all_open'
          ? `"${avatar.label}" is now visible to all users.`
          : `"${avatar.label}" is now hidden from all users.`
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not update mode.');
    }
  }

  async function handleAssignAvatar(avatar: AvatarItem, user: VipUser) {
    try {
      await api.assignAvatarToUser(avatar.id, user.id);
      showToast(`Set "${avatar.label}" as ${user.name}'s profile picture.`);
      await loadDashboard();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not assign profile picture.');
    }
  }

  async function handleDeleteAvatar(avatar: AvatarItem) {
    try {
      await api.deleteAvatar(avatar.id);
      setOpenMenuAvatarId(null);
      setData((prev) =>
        prev ? { ...prev, avatars: prev.avatars.filter((a) => a.id !== avatar.id) } : prev
      );
      showToast(`Deleted "${avatar.label}".`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not delete profile picture.');
    }
  }

  async function handleToggleUserStatus(user: VipUser) {
    const nextStatus = user.status === 'active' ? 'suspended' : 'active';
    try {
      await api.updateUser(user.id, { status: nextStatus });
      showToast(`${user.name} marked ${nextStatus}.`);
      await loadDashboard();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Update failed.');
    }
  }

  async function handleDeleteUser(user: VipUser) {
    try {
      await api.deleteUser(user.id);
      showToast(`Removed ${user.name}.`);
      await loadDashboard();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Delete failed.');
    }
  }

  async function handleTriggerReminder(userId?: string, label?: string) {
    try {
      await api.triggerReminder(userId);
      showToast(
        label
          ? `Sent "Still remember password? 😁" prompt to ${label}.`
          : 'Sent weekly password check-in prompt to all VIP users.'
      );
      await loadDashboard();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not send prompt.');
    }
  }

  function isUserAllowedOnFile(file: VaultFile, userId: string): boolean {
    if (file.accessMode === 'only_selected') {
      return file.allowedUserIds.includes(userId);
    }
    return !file.hiddenFromUserIds.includes(userId);
  }

  function summarizeFileReach(file: VaultFile, totalUsers: number): string {
    if (totalUsers === 0) return file.accessMode === 'only_selected' ? 'Selected only' : 'All users';
    if (file.accessMode === 'only_selected') {
      const count = file.allowedUserIds.length;
      return `${count} of ${totalUsers} allowed`;
    }
    const hiddenCount = file.hiddenFromUserIds.length;
    if (hiddenCount === 0) return `All ${totalUsers} users`;
    return `${totalUsers - hiddenCount} of ${totalUsers} users`;
  }

  async function handleToggleFileUser(file: VaultFile, userId: string, currentlyVisible: boolean) {
    try {
      const res = await api.updateFileAccess(file.id, {
        userId,
        visible: !currentlyVisible,
      });
      setData((prev) =>
        prev
          ? {
              ...prev,
              files: prev.files.map((f) => (f.id === file.id ? res.file : f)),
            }
          : prev
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not update access.');
    }
  }

  async function handleSetFileMode(file: VaultFile, mode: 'all_open' | 'all_hidden' | 'only_selected') {
    try {
      const payload =
        mode === 'all_open'
          ? { accessMode: 'all_except' as const, hiddenFromUserIds: [] }
          : mode === 'all_hidden'
            ? { accessMode: 'only_selected' as const, allowedUserIds: [] }
            : { accessMode: 'only_selected' as const };
      const res = await api.updateFileAccess(file.id, payload);
      setData((prev) =>
        prev
          ? {
              ...prev,
              files: prev.files.map((f) => (f.id === file.id ? res.file : f)),
            }
          : prev
      );
      showToast(
        mode === 'all_open'
          ? `"${file.name}" is now visible to every user.`
          : mode === 'all_hidden'
            ? `"${file.name}" is now hidden from all users.`
            : `"${file.name}" switched to selected users only.`
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not update access mode.');
    }
  }

  async function handleDeleteFile(file: VaultFile) {
    setDeletingFile(true);
    try {
      await api.deleteFile(file.id);
      setOpenMenuFileId(null);
      setConfirmDeleteFile(null);
      showToast(`Deleted "${file.name}".`);
      await loadDashboard();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Delete failed.');
    } finally {
      setDeletingFile(false);
    }
  }

  async function handleConfirmDeleteLog() {
    if (!confirmDeleteLogId) return;
    setDeletingLog(true);
    try {
      if (confirmDeleteLogId === 'ALL') {
        await api.clearActivityLogs();
        setData((prev) => (prev ? { ...prev, activityLogs: [] } : prev));
        showToast('Cleared all activity logs.');
      } else {
        await api.deleteActivityLog(confirmDeleteLogId);
        setData((prev) =>
          prev
            ? {
                ...prev,
                activityLogs: prev.activityLogs.filter((l) => l.id !== confirmDeleteLogId),
              }
            : prev
        );
        showToast('Deleted log entry.');
      }
      setConfirmDeleteLogId(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not delete log.');
    } finally {
      setDeletingLog(false);
    }
  }

  async function handleApproveRequest(e: FormEvent) {
    e.preventDefault();
    if (!approveTarget) return;
    setApproveError('');
    setApproveBusy(true);
    try {
      await api.reviewSignupRequest(approveTarget.id, {
        action: 'approve',
        name: approveName.trim(),
        passcode: approvePasscode.trim(),
        adminNote: approveNote.trim(),
      });
      await navigator.clipboard?.writeText(approvePasscode.trim()).catch(() => {});
      showToast(`Approved ${approveName.trim()}. Passcode copied to clipboard!`);
      setApproveTarget(null);
      await loadDashboard();
    } catch (err) {
      setApproveError(err instanceof Error ? err.message : 'Could not approve request.');
    } finally {
      setApproveBusy(false);
    }
  }

  async function handleRejectRequest(req: SignupRequest) {
    try {
      await api.reviewSignupRequest(req.id, { action: 'reject' });
      showToast(`Rejected request from ${req.realName}.`);
      await loadDashboard();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not reject request.');
    }
  }

  async function handleRevokeSession(id: string) {
    try {
      await api.revokeSession(id);
      showToast(id === 'all-users' ? 'All VIP sessions revoked.' : 'Session revoked.');
      await loadDashboard();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not revoke session.');
    }
  }

  async function handleSaveSettings(e: FormEvent) {
    e.preventDefault();
    if (!settingsDraft) return;
    setSavingSettings(true);
    try {
      await api.updateSettings(settingsDraft);
      await Promise.all([loadDashboard(), onConfigRefresh()]);
      showToast('Vault settings saved.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not save settings.');
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleSaveTmdbKey(e: FormEvent) {
    e.preventDefault();
    if (!settingsDraft || !tmdbKeyInput.trim()) return;
    setSavingTmdb(true);
    try {
      const res = await api.updateSettings({
        ...settingsDraft,
        tmdbApiKey: tmdbKeyInput.trim(),
      });
      setSettingsDraft(res.settings);
      setData((prev) => (prev ? { ...prev, settings: res.settings } : prev));
      setTmdbKeyInput('');
      showToast('TMDB API key saved securely on server.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not save TMDB API key.');
    } finally {
      setSavingTmdb(false);
    }
  }

  async function handleClearTmdbKey() {
    if (!settingsDraft) return;
    setSavingTmdb(true);
    try {
      const res = await api.updateSettings({
        ...settingsDraft,
        clearTmdbKey: true,
      });
      setSettingsDraft(res.settings);
      setData((prev) => (prev ? { ...prev, settings: res.settings } : prev));
      showToast('TMDB API key removed.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not remove TMDB API key.');
    } finally {
      setSavingTmdb(false);
    }
  }

  async function handleSyncSnapshot() {
    if (!data?.admin) return;
    setSyncingCloud(true);
    try {
      await syncVaultSnapshotToFirestore({
        uid: data.admin.uid,
        vaultName: data.settings.vaultName,
        activeUsers: data.stats.activeUsers,
        publishedFiles: data.stats.publishedFiles,
        pendingRequests: data.stats.pendingRequests,
      });
      showToast('Cloud metadata snapshot synced.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Cloud sync unavailable (sign in with Google first).');
    } finally {
      setSyncingCloud(false);
    }
  }

  const copyText = (val: string, label: string) => {
    void navigator.clipboard?.writeText(val).then(
      () => showToast(`${label} copied!`),
      () => showToast(`Could not copy ${label}.`)
    );
  };

  function resetNotifForm() {
    setEditingNotifId(null);
    setNotifTitle('');
    setNotifMessage('');
    setNotifHtml('');
    setNotifUseHtml(false);
    setNotifTargetMode('all');
    setNotifTargetIds([]);
  }

  function startEditNotif(n: NotificationItem) {
    setEditingNotifId(n.id);
    setNotifTitle(n.title);
    setNotifMessage(n.message || '');
    setNotifHtml(n.html || '');
    setNotifUseHtml(Boolean(n.html));
    setNotifTargetMode(n.targetMode);
    setNotifTargetIds(Array.isArray(n.targetUserIds) ? n.targetUserIds : []);
  }

  async function handleSaveNotification(e: FormEvent) {
    e.preventDefault();
    if (!notifTitle.trim()) {
      showToast('Please enter a notification title.');
      return;
    }
    if (!notifMessage.trim() && !notifHtml.trim()) {
      showToast('Please enter a message or HTML content.');
      return;
    }
    if (notifTargetMode === 'only_selected' && notifTargetIds.length === 0) {
      showToast('Select at least one user, or toggle Send to All.');
      return;
    }
    setNotifSaving(true);
    try {
      const payload = {
        title: notifTitle.trim(),
        message: notifMessage.trim(),
        html: notifUseHtml ? notifHtml.trim() : '',
        targetMode: notifTargetMode,
        targetUserIds: notifTargetMode === 'only_selected' ? notifTargetIds : [],
      };
      if (editingNotifId) {
        const res = await api.updateNotification(editingNotifId, payload);
        setData((prev) =>
          prev
            ? {
                ...prev,
                notifications: prev.notifications.map((n) =>
                  n.id === editingNotifId ? res.notification : n
                ),
              }
            : prev
        );
        showToast('Notification updated.');
      } else {
        const res = await api.createNotification(payload);
        setData((prev) =>
          prev
            ? { ...prev, notifications: [res.notification, ...(prev.notifications || [])] }
            : prev
        );
        showToast('Notification sent!');
      }
      resetNotifForm();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not save notification.');
    } finally {
      setNotifSaving(false);
    }
  }

  async function handleConfirmDeleteNotif() {
    if (!confirmDeleteNotif) return;
    try {
      await api.deleteNotification(confirmDeleteNotif.id);
      setData((prev) =>
        prev
          ? {
              ...prev,
              notifications: (prev.notifications || []).filter((n) => n.id !== confirmDeleteNotif.id),
            }
          : prev
      );
      if (editingNotifId === confirmDeleteNotif.id) resetNotifForm();
      showToast('Notification deleted.');
      setConfirmDeleteNotif(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Delete failed.');
    }
  }

  async function handleReplyMemberRequest(item: UserRequestItem) {
    if (!replyText.trim() && !replyHtml.trim()) {
      showToast('Write a reply message or HTML response first.');
      return;
    }
    setReplyBusy(true);
    try {
      const res = await api.replyUserRequest(item.id, {
        reply: replyText.trim(),
        replyHtml: replyUseHtml ? replyHtml.trim() : '',
        sendNotification: true,
      });
      setData((prev) =>
        prev
          ? {
              ...prev,
              userRequests: (prev.userRequests || []).map((r) =>
                r.id === item.id ? res.request : r
              ),
              stats: {
                ...prev.stats,
                pendingMemberRequests: (prev.userRequests || []).filter(
                  (r) => r.id !== item.id && r.status === 'pending'
                ).length,
              },
            }
          : prev
      );
      setReplyingReqId(null);
      setReplyText('');
      setReplyHtml('');
      setReplyUseHtml(false);
      showToast(`Reply sent to @${item.username} via notification!`);
      await loadDashboard();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not send reply.');
    } finally {
      setReplyBusy(false);
    }
  }

  async function handleConfirmDeleteMemberReq() {
    if (!confirmDeleteMemberReq) return;
    try {
      await api.deleteUserRequest(confirmDeleteMemberReq.id);
      setData((prev) =>
        prev
          ? {
              ...prev,
              userRequests: (prev.userRequests || []).filter((r) => r.id !== confirmDeleteMemberReq.id),
            }
          : prev
      );
      setConfirmDeleteMemberReq(null);
      showToast('Request deleted.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Delete failed.');
    }
  }

  const totalPendingReqBadge =
    (data?.stats.pendingRequests || 0) + (data?.stats.pendingMemberRequests || 0);

  const navItems: { id: AdminTab; label: string; icon: typeof LayoutDashboard; count?: number }[] = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'files', label: 'Files', icon: FolderArchive, count: data?.stats.publishedFiles },
    { id: 'users', label: 'VIP Users', icon: Users, count: data?.stats.totalUsers },
    { id: 'avatars', label: 'Profile Pics', icon: ImageIcon, count: data?.avatars?.length },
    {
      id: 'notifications',
      label: 'Notifications',
      icon: Bell,
      count: data?.notifications?.length || undefined,
    },
    { id: 'sessions', label: 'Sessions & Logs', icon: Activity },
    {
      id: 'requests',
      label: 'Requests',
      icon: MessageSquarePlus,
      count: totalPendingReqBadge || undefined,
    },
    { id: 'settings', label: 'Settings', icon: Settings },
  ];

  return (
    <div className="min-h-screen bg-[#0B0D11] text-[#F2F4F7] flex flex-col lg:flex-row">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 bg-[#0F1218] border-r border-white/8 shrink-0">
        <div className="h-16 px-5 flex items-center gap-3 border-b border-white/8">
          <div className="w-8 h-8 rounded-lg bg-[#CFA35B]/15 border border-[#CFA35B]/35 flex items-center justify-center shrink-0">
            <ShieldCheck className="w-4 h-4 text-[#CFA35B]" />
          </div>
          <span className="font-display text-base font-semibold text-[#F2F4F7] truncate">
            {data?.settings.vaultName || 'Keystone Vault'}
          </span>
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setTab(item.id);
                  setSelectedUserId(null);
                }}
                className={`w-full flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#1A202B] text-[#F2F4F7]'
                    : 'text-[#9CA3AF] hover:text-[#F2F4F7] hover:bg-white/4'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className={`w-4 h-4 ${active ? 'text-[#CFA35B]' : 'text-[#6B7280]'}`} />
                  <span>{item.label}</span>
                </span>
                {item.count !== undefined && (
                  <span
                    className={`text-xs tabular-nums ${
                      item.id === 'requests' && item.count > 0
                        ? 'text-[#CFA35B] font-semibold'
                        : 'text-[#6B7280]'
                    }`}
                  >
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-white/8 space-y-1">
          <button
            type="button"
            onClick={() => {
              setProfileTab('profile');
              setProfileOpen(true);
            }}
            className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg hover:bg-white/5 transition-colors text-left"
          >
            <div className="w-8 h-8 rounded-lg bg-[#CFA35B] text-[#0B0D11] flex items-center justify-center text-xs font-semibold shrink-0 overflow-hidden">
              {session.picture ? (
                <img
                  src={session.picture}
                  alt={session.name}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              ) : (
                getInitials(session.name)
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-[#F2F4F7] truncate">{session.name}</div>
              <div className="text-[11px] text-[#9CA3AF] truncate">Owner Admin</div>
            </div>
          </button>
          <button
            type="button"
            onClick={() => {
              void onLogout();
            }}
            className="w-full flex items-center gap-2.5 px-3.5 py-2 rounded-lg text-xs font-medium text-[#9CA3AF] hover:text-red-300 hover:bg-red-500/10 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign out
          </button>
        </div>
      </aside>

      {/* Main Workspace */}
      <div className="flex-1 flex flex-col min-w-0 overflow-x-hidden">
        {/* Top Bar */}
        <header className="sticky top-0 z-30 h-16 bg-[#0B0D11]/90 backdrop-blur-md border-b border-white/8 px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <span className="lg:hidden w-8 h-8 rounded-lg bg-[#CFA35B]/15 border border-[#CFA35B]/35 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-4 h-4 text-[#CFA35B]" />
            </span>
            <div className="min-w-0">
              <h1 className="font-display text-base sm:text-lg font-semibold text-[#F2F4F7] truncate">
                {selectedUserId && tab === 'users'
                  ? 'User Metrics'
                  : navItems.find((n) => n.id === tab)?.label}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                setSelectedUserId(null);
                setTab('files');
              }}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#CFA35B] text-[#0B0D11] text-xs font-semibold hover:bg-[#DFB772] transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Files Publish</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setProfileTab('profile');
                setProfileOpen(true);
              }}
              className="lg:hidden p-2 rounded-lg bg-[#12151C] border border-white/10 text-[#E5E7EB]"
              aria-label="Profile settings"
            >
              <Settings className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Mobile Tab Strip */}
        <div className="lg:hidden border-b border-white/8 px-4 py-2 overflow-x-auto flex items-center gap-1.5 bg-[#0F1218]">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setTab(item.id);
                setSelectedUserId(null);
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                tab === item.id ? 'bg-[#1D2432] text-[#F2F4F7]' : 'text-[#9CA3AF]'
              }`}
            >
              {item.label}
              {item.count !== undefined ? ` (${item.count})` : ''}
            </button>
          ))}
        </div>

        {/* Toast Feedback */}
        {toast && (
          <div className="fixed bottom-5 right-5 z-50 px-4 py-3 rounded-xl bg-[#181E29] border border-[#CFA35B]/40 text-xs font-medium text-[#F2F4F7] shadow-2xl flex items-center gap-2">
            <Check className="w-4 h-4 text-[#CFA35B] shrink-0" />
            <span>{toast}</span>
          </div>
        )}

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto space-y-6">
          {error && (
            <div className="px-4 py-3 rounded-xl bg-red-500/10 border border-red-500/25 text-sm text-red-200">
              {error}
            </div>
          )}

          {loading || !data ? (
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="h-24 rounded-xl bg-[#12151C] border border-white/8 animate-pulse" />
              ))}
            </div>
          ) : (
            <>
              {/* OVERVIEW TAB */}
              {tab === 'overview' && (
                <div className="space-y-6">
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                    <div className="rounded-xl bg-[#12151C] border border-white/8 p-5">
                      <div className="text-xs text-[#9CA3AF]">Active VIP Users</div>
                      <div className="mt-2 font-display text-3xl font-semibold text-[#F2F4F7] tabular-nums">
                        {data.stats.activeUsers}
                      </div>
                      <div className="mt-1 text-[11px] text-[#6B7280] tabular-nums">
                        {data.stats.totalUsers} total accounts
                      </div>
                    </div>
                    <div className="rounded-xl bg-[#12151C] border border-white/8 p-5">
                      <div className="text-xs text-[#9CA3AF]">Published Files</div>
                      <div className="mt-2 font-display text-3xl font-semibold text-[#F2F4F7] tabular-nums">
                        {data.stats.publishedFiles}
                      </div>
                      <div className="mt-1 text-[11px] text-[#6B7280] tabular-nums">
                        {data.files.filter((f) => (f.fileType || 'apk') === 'apk').length} APKs ·{' '}
                        {data.files.filter((f) => (f.fileType || 'apk') !== 'apk').length} Movies/Series ·{' '}
                        {data.stats.totalDownloads} dl
                      </div>
                    </div>
                    <div className="rounded-xl bg-[#12151C] border border-white/8 p-5">
                      <div className="text-xs text-[#9CA3AF]">Pending Signups</div>
                      <div className="mt-2 font-display text-3xl font-semibold text-[#CFA35B] tabular-nums">
                        {data.stats.pendingRequests}
                      </div>
                      <div className="mt-1 text-[11px] text-[#6B7280]">Awaiting review</div>
                    </div>
                    <div className="rounded-xl bg-[#12151C] border border-white/8 p-5">
                      <div className="text-xs text-[#9CA3AF]">Active Sessions</div>
                      <div className="mt-2 font-display text-3xl font-semibold text-[#F2F4F7] tabular-nums">
                        {data.stats.activeSessions}
                      </div>
                      <div className="mt-1 text-[11px] text-[#6B7280] tabular-nums">
                        {data.settings.defaultSessionDays}-day duration
                      </div>
                    </div>
                  </div>

                  {/* Quick Control Strip */}
                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedUserId(null);
                        setTab('files');
                      }}
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#CFA35B] text-[#0B0D11] text-xs font-semibold hover:bg-[#DFB772] transition-colors"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Files Publish
                    </button>
                    <button
                      type="button"
                      onClick={openCreateUser}
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#12151C] border border-white/10 text-xs font-medium text-[#E5E7EB] hover:border-[#CFA35B]/40 transition-colors"
                    >
                      <UserPlus className="w-3.5 h-3.5 text-[#CFA35B]" />
                      Create VIP User
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleTriggerReminder()}
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#12151C] border border-white/10 text-xs font-medium text-[#E5E7EB] hover:border-[#CFA35B]/40 transition-colors"
                    >
                      <Smile className="w-3.5 h-3.5 text-[#CFA35B]" />
                      Ask All: Remember Password?
                    </button>
                    {data.stats.pendingRequests > 0 && (
                      <button
                        type="button"
                        onClick={() => setTab('requests')}
                        className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#CFA35B]/12 border border-[#CFA35B]/30 text-xs font-medium text-[#F3E2C2] hover:bg-[#CFA35B]/20 transition-colors"
                      >
                        <UserCheck className="w-3.5 h-3.5" />
                        Review {data.stats.pendingRequests} Requests
                      </button>
                    )}
                  </div>

                  {/* Recent Activity */}
                  <section className="rounded-xl bg-[#12151C] border border-white/8 overflow-hidden">
                    <div className="px-5 py-4 border-b border-white/8 flex items-center justify-between">
                      <h2 className="text-sm font-semibold text-[#F2F4F7]">Recent Vault Activity</h2>
                      <button
                        type="button"
                        onClick={() => setTab('sessions')}
                        className="text-xs text-[#CFA35B] hover:underline"
                      >
                        View all
                      </button>
                    </div>
                    <div className="divide-y divide-white/6">
                      {data.activityLogs.slice(0, 8).map((log) => (
                        <div key={log.id} className="px-5 py-3 flex items-center justify-between gap-4 text-xs">
                          <div className="min-w-0">
                            <span className="font-medium text-[#E5E7EB]">{log.actor}</span>
                            <span className="text-[#6B7280] mx-2">·</span>
                            <span className="text-[#9CA3AF]">{log.message}</span>
                          </div>
                          <span className="text-[#6B7280] tabular-nums whitespace-nowrap shrink-0">
                            {formatRelativeDate(log.createdAt)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </section>
                </div>
              )}

              {/* FILES TAB (APKs + MOVIES / SERIES) */}
              {tab === 'files' && (
                <div className="space-y-5" ref={menuContainerRef}>
                  <div className="flex flex-col gap-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingFile(null);
                          setFileModalInitialType('apk');
                          setFileModalOpen(true);
                        }}
                        className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg bg-[#CFA35B] text-[#0B0D11] text-xs font-semibold hover:bg-[#DFB772] transition-colors whitespace-nowrap"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Publish APK
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingFile(null);
                          setFileModalInitialType('movie');
                          setFileModalOpen(true);
                        }}
                        className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg bg-[#12151C] border border-[#CFA35B]/40 text-xs font-semibold text-[#F3E2C2] hover:bg-[#CFA35B]/15 transition-colors whitespace-nowrap"
                      >
                        <Film className="w-3.5 h-3.5 text-[#CFA35B]" />
                        Publish Movie / Series
                      </button>
                    </div>

                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="relative flex-1 max-w-md">
                        <Search className="w-4 h-4 text-[#6B7280] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="search"
                          value={fileSearch}
                          onChange={(e) => setFileSearch(e.target.value)}
                          placeholder="Search APKs, movies, or series..."
                          className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-[#12151C] border border-white/10 text-sm text-[#F2F4F7] placeholder:text-[#6B7280] focus:outline-none focus:border-[#CFA35B]"
                        />
                      </div>

                      <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#12151C] border border-white/8 self-start">
                        <button
                          type="button"
                          onClick={() => setFileTypeFilter('all')}
                          className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap ${
                            fileTypeFilter === 'all' ? 'bg-[#1D2432] text-[#F2F4F7]' : 'text-[#9CA3AF]'
                          }`}
                        >
                          All ({data.files.length})
                        </button>
                        <button
                          type="button"
                          onClick={() => setFileTypeFilter('apk')}
                          className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap ${
                            fileTypeFilter === 'apk' ? 'bg-[#1D2432] text-[#F2F4F7]' : 'text-[#9CA3AF]'
                          }`}
                        >
                          APKs ({data.files.filter((f) => (f.fileType || 'apk') === 'apk').length})
                        </button>
                        <button
                          type="button"
                          onClick={() => setFileTypeFilter('media')}
                          className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap ${
                            fileTypeFilter === 'media' ? 'bg-[#1D2432] text-[#F2F4F7]' : 'text-[#9CA3AF]'
                          }`}
                        >
                          Movies/Series ({data.files.filter((f) => (f.fileType || 'apk') !== 'apk').length})
                        </button>
                      </div>
                    </div>
                    <p className="text-xs text-[#9CA3AF]">
                      Tap the <strong className="text-[#E5E7EB]">⋮</strong> menu on any APK, Movie, or Series to toggle individual user access.
                    </p>
                  </div>

                  {filteredFiles.length === 0 ? (
                    <div className="rounded-xl bg-[#12151C] border border-white/8 p-12 text-center">
                      <FolderArchive className="w-8 h-8 text-[#6B7280] mx-auto mb-3" />
                      <h3 className="text-base font-semibold text-[#F2F4F7] mb-1">
                        {fileTypeFilter === 'media' ? 'No movies or series yet' : 'No files published yet'}
                      </h3>
                      <p className="text-sm text-[#9CA3AF] mb-5">
                        Publish APKs or search TMDB to add Movies &amp; Series with download links.
                      </p>
                      <div className="flex flex-wrap items-center justify-center gap-2.5">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingFile(null);
                            setFileModalInitialType('apk');
                            setFileModalOpen(true);
                          }}
                          className="px-4 py-2.5 rounded-lg bg-[#CFA35B] text-[#0B0D11] text-xs font-semibold hover:bg-[#DFB772]"
                        >
                          Publish First APK
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingFile(null);
                            setFileModalInitialType('movie');
                            setFileModalOpen(true);
                          }}
                          className="px-4 py-2.5 rounded-lg bg-[#161B25] border border-white/15 text-xs font-semibold text-[#F2F4F7] hover:border-[#CFA35B]/50"
                        >
                          Publish Movie / Series
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-5">
                      {filteredFiles.map((file) => {
                        const menuOpen = openMenuFileId === file.id;
                        const fType = file.fileType || 'apk';
                        const isMedia = fType === 'movie' || fType === 'series';
                        const linkCount = isMedia
                          ? file.mediaLinks?.length || (file.externalUrl ? 1 : 0)
                          : 0;
                        return (
                          <article
                            key={file.id}
                            className="relative rounded-xl bg-[#12151C] border border-white/8 p-3.5 flex flex-col justify-between"
                          >
                            <div>
                              <div className="flex items-start justify-between gap-2">
                                <div className="flex items-start gap-2.5 min-w-0">
                                  {isMedia ? (
                                    <div className="w-10 h-14 rounded-md overflow-hidden border border-white/10 bg-[#0B0D11] flex items-center justify-center shrink-0">
                                      {file.iconUrl ? (
                                        <img
                                          src={file.iconUrl}
                                          alt={file.name}
                                          referrerPolicy="no-referrer"
                                          className="w-full h-full object-cover"
                                        />
                                      ) : fType === 'series' ? (
                                        <Tv className="w-4 h-4 text-[#CFA35B]" />
                                      ) : (
                                        <Film className="w-4 h-4 text-[#CFA35B]" />
                                      )}
                                    </div>
                                  ) : (
                                    <AppIcon src={file.iconUrl} name={file.name} className="w-11 h-11" />
                                  )}
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-1.5">
                                      <span
                                        className={`px-1.5 py-0.5 rounded text-[9px] font-semibold uppercase shrink-0 ${
                                          fType === 'series'
                                            ? 'bg-sky-500/15 text-sky-300'
                                            : fType === 'movie'
                                              ? 'bg-purple-500/15 text-purple-300'
                                              : 'bg-[#CFA35B]/15 text-[#CFA35B]'
                                        }`}
                                      >
                                        {fType}
                                      </span>
                                      {isMedia && typeof file.rating === 'number' && file.rating > 0 && (
                                        <span className="inline-flex items-center gap-0.5 text-[10px] text-[#CFA35B] tabular-nums">
                                          <Star className="w-2.5 h-2.5 fill-current" />
                                          {file.rating}
                                        </span>
                                      )}
                                    </div>
                                    <h3 className="font-display text-sm font-semibold text-[#F2F4F7] truncate mt-0.5">
                                      {file.name}
                                    </h3>
                                    <div className="mt-0.5 text-xs text-[#9CA3AF] tabular-nums truncate">
                                      {isMedia
                                        ? `${file.releaseYear || '—'} · ${file.category}`
                                        : `v${file.version} · ${file.category}`}
                                    </div>
                                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] tabular-nums">
                                      <span className="text-[#CFA35B]">
                                        Reach: {summarizeFileReach(file, data.users.length)}
                                      </span>
                                      <span className="text-[#6B7280]" aria-hidden="true">·</span>
                                      <span className="text-[#9CA3AF] inline-flex items-center gap-1">
                                        <Eye className="w-3 h-3" />
                                        {file.viewCount || 0} views
                                      </span>
                                    </div>
                                  </div>
                                </div>

                                {/* Three-Dot Menu Button for Individual User Toggles */}
                                <button
                                  type="button"
                                  onClick={() => setOpenMenuFileId(menuOpen ? null : file.id)}
                                  aria-label={`Manage access and actions for ${file.name}`}
                                  aria-expanded={menuOpen}
                                  className={`p-2 rounded-lg transition-colors shrink-0 ${
                                    menuOpen
                                      ? 'bg-[#CFA35B] text-[#0B0D11]'
                                      : 'text-[#9CA3AF] hover:text-[#F2F4F7] hover:bg-white/6'
                                  }`}
                                >
                                  <MoreVertical className="w-4 h-4" />
                                </button>
                              </div>

                              {file.description && (
                                <p className="mt-2 text-[11px] text-[#B6BDC9] leading-snug line-clamp-1">
                                  {file.description}
                                </p>
                              )}
                            </div>

                            <div className="mt-3 pt-2.5 border-t border-white/8 flex items-center justify-between gap-2 text-[11px] text-[#7D8596] tabular-nums">
                              <div className="truncate">
                                {isMedia
                                  ? `${linkCount} ${linkCount === 1 ? 'link' : 'links'}`
                                  : file.hasDirectFile
                                    ? `${formatFileSize(file.directFileSize)} · Direct`
                                    : file.externalUrl
                                      ? 'External link'
                                      : 'No link attached'}
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                <span>{file.downloadCount} dl</span>
                                {file.hasDirectFile && (
                                  <a
                                    href={`/api/files/${encodeURIComponent(file.id)}/download`}
                                    aria-label={`Download ${file.name}`}
                                    className="p-1.5 rounded-md text-[#E5E7EB] hover:bg-white/8"
                                  >
                                    <Download className="w-3.5 h-3.5" />
                                  </a>
                                )}
                                {file.externalUrl && (
                                  <a
                                    href={file.externalUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    aria-label={`Open link for ${file.name}`}
                                    className="p-1.5 rounded-md text-[#E5E7EB] hover:bg-white/8"
                                  >
                                    <ExternalLink className="w-3.5 h-3.5" />
                                  </a>
                                )}
                              </div>
                            </div>

                            {/* THREE-DOT POPOVER: Per-User Access Toggles & File Actions */}
                            {menuOpen && (
                              <div className="absolute right-4 top-14 z-40 w-[min(320px,calc(100%-2rem))] rounded-xl bg-[#161B25] border border-white/15 shadow-2xl overflow-hidden">
                                <div className="px-4 py-3 border-b border-white/8 flex items-center justify-between">
                                  <div>
                                    <div className="text-xs font-semibold text-[#F2F4F7]">User File Access</div>
                                    <div className="text-[11px] text-[#9CA3AF]">
                                      {file.accessMode === 'all_except'
                                        ? 'Shown to everyone except toggled off'
                                        : 'Shown only to toggled on users'}
                                    </div>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => setOpenMenuFileId(null)}
                                    className="p-1 text-[#9CA3AF] hover:text-[#F2F4F7]"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                </div>

                                <div className="px-3 py-2 border-b border-white/8 flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => void handleSetFileMode(file, 'all_open')}
                                    className="flex-1 py-1.5 text-[11px] font-medium rounded-md bg-[#0B0D11] border border-white/10 text-[#E5E7EB] hover:border-[#CFA35B]/40"
                                  >
                                    Show to All
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void handleSetFileMode(file, 'all_hidden')}
                                    className="flex-1 py-1.5 text-[11px] font-medium rounded-md bg-[#0B0D11] border border-white/10 text-[#E5E7EB] hover:border-white/25"
                                  >
                                    Hide All
                                  </button>
                                </div>

                                <div className="max-h-56 overflow-y-auto divide-y divide-white/6">
                                  {data.users.length === 0 ? (
                                    <div className="p-4 text-center space-y-2">
                                      <p className="text-xs text-[#9CA3AF]">
                                        No VIP users created yet. Every new user will see this file by default.
                                      </p>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setOpenMenuFileId(null);
                                          openCreateUser();
                                        }}
                                        className="text-xs font-medium text-[#CFA35B] hover:underline"
                                      >
                                        Create VIP User
                                      </button>
                                    </div>
                                  ) : (
                                    data.users.map((user) => {
                                      const allowed = isUserAllowedOnFile(file, user.id);
                                      return (
                                        <div
                                          key={user.id}
                                          className="px-4 py-2.5 flex items-center justify-between gap-3"
                                        >
                                          <div className="flex items-center gap-2.5 min-w-0">
                                            <AvatarDisplay
                                              src={user.avatarUrl}
                                              html={user.avatarHtml}
                                              name={user.name}
                                              color={user.avatarColor}
                                              className="w-6 h-6"
                                              textClassName="text-[10px]"
                                              roundedClass="rounded-md"
                                            />
                                            <div className="min-w-0">
                                              <div className="text-xs font-medium text-[#F2F4F7] flex items-center gap-1">
                                                <span className="truncate">{user.name}</span>
                                                {user.status === 'active' && (
                                                  <VerifiedBadge className="w-3.5 h-3.5" />
                                                )}
                                              </div>
                                              <div className="text-[10px] text-[#6B7280] truncate">
                                                {user.status === 'suspended' ? 'Suspended' : allowed ? 'Can view' : 'Hidden'}
                                              </div>
                                            </div>
                                          </div>
                                          <button
                                            type="button"
                                            role="switch"
                                            aria-checked={allowed}
                                            aria-label={`Toggle access for ${user.name}`}
                                            onClick={() => void handleToggleFileUser(file, user.id, allowed)}
                                            className={`w-10 h-5 rounded-full transition-colors p-0.5 shrink-0 ${
                                              allowed ? 'bg-[#CFA35B]' : 'bg-[#2A3140]'
                                            }`}
                                          >
                                            <div
                                              className={`w-4 h-4 rounded-full bg-white transition-transform ${
                                                allowed ? 'translate-x-5' : 'translate-x-0'
                                              }`}
                                            />
                                          </button>
                                        </div>
                                      );
                                    })
                                  )}
                                </div>

                                <div className="p-2 border-t border-white/8 flex items-center justify-between gap-1.5 bg-[#0F1218]">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setOpenMenuFileId(null);
                                      setEditingFile(file);
                                      setFileModalOpen(true);
                                    }}
                                    className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-medium text-[#E5E7EB] hover:bg-white/6"
                                  >
                                    <Edit3 className="w-3.5 h-3.5" />
                                    Edit
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setOpenMenuFileId(null);
                                      setConfirmDeleteFile(file);
                                    }}
                                    className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-medium text-red-300 hover:bg-red-500/10"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                    Delete
                                  </button>
                                </div>
                              </div>
                            )}
                          </article>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* VIP USERS TAB + USER METRICS DETAIL PAGE */}
              {tab === 'users' && selectedUserId && (
                <div className="space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => setSelectedUserId(null)}
                      className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#12151C] border border-white/10 text-xs font-medium text-[#E5E7EB] hover:border-[#CFA35B]/50"
                    >
                      <ArrowLeft className="w-3.5 h-3.5 text-[#CFA35B]" />
                      Back to VIP Users
                    </button>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={metricsLoading}
                        onClick={() => void loadUserMetrics(selectedUserId)}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#12151C] border border-white/10 text-xs font-medium text-[#E5E7EB] hover:border-white/25 disabled:opacity-50"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${metricsLoading ? 'animate-spin' : ''}`} />
                        Refresh
                      </button>
                      {userMetrics && (
                        <button
                          type="button"
                          disabled={metricsClearing}
                          onClick={() =>
                            void handleClearUserMetrics(userMetrics.user.id, userMetrics.user.name)
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#12151C] border border-red-500/25 text-xs font-medium text-red-300 hover:bg-red-500/10 disabled:opacity-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Clear Logs
                        </button>
                      )}
                    </div>
                  </div>

                  {metricsError && (
                    <div className="px-4 py-3 rounded-xl bg-red-500/10 border border-red-500/25 text-xs text-red-200">
                      {metricsError}
                    </div>
                  )}

                  {metricsLoading && !userMetrics ? (
                    <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
                      {[1, 2, 3, 4].map((i) => (
                        <div key={i} className="h-24 rounded-xl bg-[#12151C] border border-white/8 animate-pulse" />
                      ))}
                    </div>
                  ) : userMetrics ? (
                    <div className="space-y-6">
                      {/* Profile & Live Status Header */}
                      <section className="rounded-xl bg-[#12151C] border border-white/8 p-5 space-y-4">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                          <div className="flex items-center gap-4 min-w-0">
                            <div className="relative shrink-0">
                              <AvatarDisplay
                                src={userMetrics.user.avatarUrl}
                                html={userMetrics.user.avatarHtml}
                                frameHtml={userMetrics.user.avatarFrameHtml}
                                name={userMetrics.user.name}
                                color={userMetrics.user.avatarColor}
                                className="w-14 h-14 ring-1 ring-white/10"
                                textClassName="text-base"
                                roundedClass="rounded-xl"
                              />
                              <span
                                title={userMetrics.user.isOnline ? 'Online now' : 'Offline'}
                                className={`w-3.5 h-3.5 rounded-full border-2 border-[#12151C] absolute -bottom-0.5 -right-0.5 ${
                                  userMetrics.user.isOnline ? 'bg-emerald-400' : 'bg-[#4B5563]'
                                }`}
                              />
                            </div>
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <h2 className="font-display text-xl font-semibold text-[#F2F4F7] flex items-center gap-1.5 min-w-0">
                                  <span className="truncate">{userMetrics.user.name}</span>
                                  {userMetrics.user.status === 'active' && (
                                    <VerifiedBadge className="w-5 h-5" />
                                  )}
                                </h2>
                                <span
                                  className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${
                                    userMetrics.user.isOnline
                                      ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                                      : 'bg-white/5 text-[#9CA3AF] border border-white/10'
                                  }`}
                                >
                                  {userMetrics.user.isOnline ? 'Online' : 'Offline'}
                                </span>
                              </div>
                              <div className="text-xs text-[#9CA3AF] mt-0.5 truncate">
                                @{userMetrics.user.username}
                                {userMetrics.user.realIdentity
                                  ? ` · ${userMetrics.user.realIdentity}`
                                  : ''}
                              </div>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => openEditUser(userMetrics.user)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0B0D11] border border-white/10 text-xs font-medium text-[#E5E7EB] hover:border-[#CFA35B]/40 self-start sm:self-center"
                          >
                            <Edit3 className="w-3.5 h-3.5 text-[#CFA35B]" />
                            Edit Member
                          </button>
                        </div>

                        <div className="grid grid-cols-2 lg:grid-cols-3 gap-2.5 sm:gap-3 pt-3 border-t border-white/8 text-xs min-w-0">
                          <div className="p-3 rounded-lg bg-[#0B0D11] border border-white/6 min-w-0">
                            <div className="flex items-center gap-1.5 text-[11px] text-[#9CA3AF]">
                              <KeyRound className="w-3.5 h-3.5 text-[#CFA35B] shrink-0" />
                              <span className="truncate">Last Login</span>
                            </div>
                            <div className="mt-1 font-medium text-[#F2F4F7] tabular-nums break-words">
                              {formatExactTime(userMetrics.user.lastLoginAt)}
                            </div>
                          </div>
                          <div className="p-3 rounded-lg bg-[#0B0D11] border border-white/6 min-w-0">
                            <div className="flex items-center gap-1.5 text-[11px] text-[#9CA3AF]">
                              <Clock className="w-3.5 h-3.5 text-[#CFA35B] shrink-0" />
                              <span className="truncate">Last Opened</span>
                            </div>
                            <div className="mt-1 font-medium text-[#F2F4F7] tabular-nums break-words">
                              {formatExactTime(userMetrics.user.lastOnlineAt)}
                            </div>
                          </div>
                          <div className="p-3 rounded-lg bg-[#0B0D11] border border-white/6 min-w-0">
                            <div className="flex items-center gap-1.5 text-[11px] text-[#9CA3AF]">
                              <Clock className="w-3.5 h-3.5 text-[#9CA3AF] shrink-0" />
                              <span className="truncate">Last Exited</span>
                            </div>
                            <div className="mt-1 font-medium text-[#F2F4F7] tabular-nums break-words">
                              {userMetrics.user.isOnline
                                ? '--'
                                : formatExactTime(
                                    userMetrics.user.lastClosedAt || userMetrics.user.lastOnlineAt
                                  )}
                            </div>
                          </div>
                          <div className="p-3 rounded-lg bg-[#0B0D11] border border-white/6 min-w-0">
                            <div className="flex items-center gap-1.5 text-[11px] text-[#9CA3AF]">
                              {userMetrics.user.lastBatteryCharging ? (
                                <BatteryCharging className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                              ) : (
                                <BatteryMedium className="w-3.5 h-3.5 text-[#CFA35B] shrink-0" />
                              )}
                              <span className="truncate">Last Battery</span>
                            </div>
                            <div className="mt-1 font-medium text-[#F2F4F7] tabular-nums break-words">
                              {formatBatteryLabel(
                                userMetrics.user.lastBatteryPercent,
                                userMetrics.user.lastBatteryCharging
                              )}
                            </div>
                          </div>
                          {(() => {
                            const rawDev =
                              userMetrics.user.lastDeviceLabel ||
                              userMetrics.sessions?.[0]?.userAgentLabel ||
                              '';
                            const parsedDev = splitDeviceLabel(rawDev);
                            const savedModel = (userMetrics.user.lastDeviceModel || '').trim();
                            const isFirefox = /firefox/i.test(rawDev);
                            const isSafari = /safari/i.test(rawDev) && !/chrome/i.test(rawDev);
                            const displayModel =
                              parsedDev.model !== 'Unavailable'
                                ? formatModelWithBrand(parsedDev.model)
                                : savedModel
                                  ? formatModelWithBrand(savedModel)
                                  : isFirefox
                                    ? 'Hidden by Firefox'
                                    : isSafari
                                      ? 'Hidden by Safari'
                                      : 'Unavailable';
                            const modelSub =
                              parsedDev.model === 'Unavailable' && savedModel && (isFirefox || isSafari)
                                ? 'Last seen on Chrome'
                                : '';
                            return (
                              <>
                                <div className="p-3 rounded-lg bg-[#0B0D11] border border-white/6 min-w-0">
                                  <div className="flex items-center gap-1.5 text-[11px] text-[#9CA3AF]">
                                    <MonitorSmartphone className="w-3.5 h-3.5 text-[#CFA35B] shrink-0" />
                                    <span className="truncate">Model</span>
                                  </div>
                                  <div className="mt-1 font-medium text-[#F2F4F7] break-words">
                                    {displayModel}
                                  </div>
                                  {modelSub && (
                                    <div className="text-[10px] text-[#6B7280] mt-0.5">{modelSub}</div>
                                  )}
                                </div>
                                <div className="p-3 rounded-lg bg-[#0B0D11] border border-white/6 min-w-0">
                                  <div className="flex items-center gap-1.5 text-[11px] text-[#9CA3AF]">
                                    <MonitorSmartphone className="w-3.5 h-3.5 text-[#9CA3AF] shrink-0" />
                                    <span className="truncate">Device / OS</span>
                                  </div>
                                  <div className="mt-1 font-medium text-[#F2F4F7] break-words">
                                    {parsedDev.device}
                                  </div>
                                </div>
                              </>
                            );
                          })()}
                          <div className="p-3 rounded-lg bg-[#0B0D11] border border-white/6 min-w-0 col-span-2 lg:col-span-3">
                            <div className="flex items-center gap-1.5 text-[11px] text-[#9CA3AF]">
                              <Wifi className="w-3.5 h-3.5 text-[#5B8FB9] shrink-0" />
                              <span className="truncate">Carrier / Network</span>
                            </div>
                            <div className="mt-1 font-medium text-[#F2F4F7] break-words">
                              {userMetrics.user.lastNetworkLabel || 'Unavailable'}
                            </div>
                            {userMetrics.user.lastLocationLabel && (
                              <div className="text-[11px] text-[#9CA3AF] break-words mt-0.5 flex items-center gap-1">
                                <MapPin className="w-3 h-3 shrink-0" />
                                <span className="min-w-0 break-words">{userMetrics.user.lastLocationLabel}</span>
                              </div>
                            )}
                          </div>
                        </div>

                        <p className="text-[11px] text-[#6B7280] leading-relaxed break-words">
                          Note: Browsers block APN/SIM slot access for privacy, so carrier/ISP (e.g., Jio, Airtel, Vi, BSNL, or Wi-Fi ISP) is detected via IP lookup without saving raw IP addresses. Hardware phone model (e.g., SM-S928B, Pixel 8 Pro) &amp; battery % are reported on supporting browsers like Android Chrome. Auto-refreshes every 10s.
                        </p>
                      </section>

                      {/* KPI Strip */}
                      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 min-w-0">
                        <div className="rounded-xl bg-[#12151C] border border-white/8 p-4 min-w-0">
                          <div className="text-xs text-[#9CA3AF] truncate">Searches</div>
                          <div className="mt-1.5 font-display text-2xl font-semibold text-[#F2F4F7] tabular-nums">
                            {userMetrics.summary.totalSearches}
                          </div>
                        </div>
                        <div className="rounded-xl bg-[#12151C] border border-white/8 p-4 min-w-0">
                          <div className="text-xs text-[#9CA3AF] truncate">Clicks &amp; Downloads</div>
                          <div className="mt-1.5 font-display text-2xl font-semibold text-[#CFA35B] tabular-nums">
                            {userMetrics.summary.totalClicks}
                          </div>
                        </div>
                        <div className="rounded-xl bg-[#12151C] border border-white/8 p-4">
                          <div className="text-xs text-[#9CA3AF]">Site Opens</div>
                          <div className="mt-1.5 font-display text-2xl font-semibold text-emerald-300 tabular-nums">
                            {userMetrics.summary.totalOpens}
                          </div>
                        </div>
                        <div className="rounded-xl bg-[#12151C] border border-white/8 p-4">
                          <div className="text-xs text-[#9CA3AF]">Site Closes</div>
                          <div className="mt-1.5 font-display text-2xl font-semibold text-[#CBD2DC] tabular-nums">
                            {userMetrics.summary.totalCloses}
                          </div>
                        </div>
                      </div>

                      {/* Login Devices & Active Sessions */}
                      <section className="rounded-xl bg-[#12151C] border border-white/8 overflow-hidden">
                        <div className="px-5 py-3.5 border-b border-white/8 flex items-center justify-between gap-2">
                          <h3 className="text-sm font-semibold text-[#F2F4F7] flex items-center gap-2">
                            <MonitorSmartphone className="w-4 h-4 text-[#CFA35B]" />
                            Login Devices &amp; Active Sessions
                          </h3>
                          <span className="text-[11px] text-[#6B7280] tabular-nums">
                            {userMetrics.sessions?.length || 0} active
                          </span>
                        </div>
                        {!userMetrics.sessions || userMetrics.sessions.length === 0 ? (
                          <div className="p-6 text-center text-xs text-[#6B7280]">
                            No active sessions right now. Last login:{' '}
                            {formatExactTime(userMetrics.user.lastLoginAt)}
                          </div>
                        ) : (
                          <div className="divide-y divide-white/6">
                            {userMetrics.sessions.map((s) => (
                              <div
                                key={s.id}
                                className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                              >
                                <div className="space-y-1 min-w-0">
                                  <div className="font-semibold text-[#F2F4F7] flex items-center gap-2">
                                    <MonitorSmartphone className="w-3.5 h-3.5 text-[#5B8FB9] shrink-0" />
                                    <span className="truncate">{s.userAgentLabel}</span>
                                  </div>
                                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-[#9CA3AF] tabular-nums">
                                    <span>Logged in: {formatExactTime(s.createdAt)}</span>
                                    <span>· Last seen: {formatRelativeDate(s.lastSeenAt)}</span>
                                    <span>· Expires: {formatRemainingTime(s.expiresAt)}</span>
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => {
                                    void handleRevokeSession(s.id).then(() =>
                                      loadUserMetrics(userMetrics.user.id, true)
                                    );
                                  }}
                                  className="px-3 py-1.5 rounded-lg bg-[#0B0D11] border border-red-500/25 text-[11px] font-medium text-red-300 hover:bg-red-500/10 self-start sm:self-center shrink-0"
                                >
                                  Revoke Session
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </section>

                      {/* Top Searches & Most Clicked */}
                      <div className="grid lg:grid-cols-2 gap-5">
                        <section className="rounded-xl bg-[#12151C] border border-white/8 overflow-hidden">
                          <div className="px-5 py-3.5 border-b border-white/8 flex items-center justify-between">
                            <h3 className="text-sm font-semibold text-[#F2F4F7] flex items-center gap-2">
                              <Search className="w-4 h-4 text-[#CFA35B]" />
                              Search Queries
                            </h3>
                            <span className="text-[11px] text-[#6B7280] tabular-nums">
                              {userMetrics.summary.topSearches.length} unique
                            </span>
                          </div>
                          {userMetrics.summary.topSearches.length === 0 ? (
                            <div className="p-6 text-center text-xs text-[#6B7280]">
                              No searches logged yet.
                            </div>
                          ) : (
                            <div className="divide-y divide-white/6 max-h-80 overflow-y-auto">
                              {userMetrics.summary.topSearches.map((item) => (
                                <div
                                  key={item.query}
                                  className="px-5 py-3 flex items-center justify-between gap-3 text-xs"
                                >
                                  <div className="min-w-0">
                                    <div className="font-medium text-[#F2F4F7] truncate">
                                      “{item.query}”
                                    </div>
                                    <div className="text-[11px] text-[#6B7280] tabular-nums">
                                      Last: {formatExactTime(item.lastAt)}
                                    </div>
                                  </div>
                                  <span className="px-2 py-0.5 rounded-full bg-[#CFA35B]/15 text-[#CFA35B] font-semibold tabular-nums shrink-0">
                                    {item.count}×
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </section>

                        <section className="rounded-xl bg-[#12151C] border border-white/8 overflow-hidden">
                          <div className="px-5 py-3.5 border-b border-white/8 flex items-center justify-between">
                            <h3 className="text-sm font-semibold text-[#F2F4F7] flex items-center gap-2">
                              <MousePointerClick className="w-4 h-4 text-[#5B8FB9]" />
                              Most Clicked / Downloads
                            </h3>
                            <span className="text-[11px] text-[#6B7280] tabular-nums">
                              {userMetrics.summary.topClicks.length} items
                            </span>
                          </div>
                          {userMetrics.summary.topClicks.length === 0 ? (
                            <div className="p-6 text-center text-xs text-[#6B7280]">
                              No clicks or downloads logged yet.
                            </div>
                          ) : (
                            <div className="divide-y divide-white/6 max-h-80 overflow-y-auto">
                              {userMetrics.summary.topClicks.map((item) => (
                                <div
                                  key={`${item.type}:${item.label}`}
                                  className="px-5 py-3 flex items-center justify-between gap-3 text-xs"
                                >
                                  <div className="min-w-0">
                                    <div className="font-medium text-[#F2F4F7] truncate">
                                      {item.label}
                                    </div>
                                    <div className="text-[11px] text-[#6B7280] tabular-nums">
                                      {telemetryTypeLabel(item.type)} · {formatExactTime(item.lastAt)}
                                    </div>
                                  </div>
                                  <span className="px-2 py-0.5 rounded-full bg-[#5B8FB9]/15 text-[#93C5FD] font-semibold tabular-nums shrink-0">
                                    {item.count}×
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </section>
                      </div>

                      {/* Full Activity Timeline */}
                      <section className="rounded-xl bg-[#12151C] border border-white/8 overflow-hidden">
                        <div className="px-5 py-3.5 border-b border-white/8 flex items-center justify-between">
                          <h3 className="text-sm font-semibold text-[#F2F4F7]">
                            Full Activity Timeline
                          </h3>
                          <span className="text-[11px] text-[#6B7280] tabular-nums">
                            Latest {userMetrics.events.length} events
                          </span>
                        </div>
                        {userMetrics.events.length === 0 ? (
                          <div className="p-8 text-center text-xs text-[#6B7280]">
                            Activity will appear here once {userMetrics.user.name} opens the vault, searches, or clicks links.
                          </div>
                        ) : (
                          <div className="divide-y divide-white/6 max-h-[520px] overflow-y-auto">
                            {userMetrics.events.map((ev) => {
                              const netText = formatNetworkLabel(
                                ev.networkType,
                                ev.effectiveType,
                                ev.downlinkMbps,
                                ev.carrierLabel
                              );
                              const rawBatText = formatBatteryLabel(ev.batteryPercent, ev.batteryCharging);
                              const batText =
                                ev.batteryPercent === null && /firefox/i.test(ev.userAgentLabel || '')
                                  ? 'Blocked by Firefox'
                                  : ev.batteryPercent === null && /safari/i.test(ev.userAgentLabel || '') && !/chrome/i.test(ev.userAgentLabel || '')
                                    ? 'Blocked by Safari'
                                    : rawBatText;
                              return (
                                <div key={ev.id} className="px-5 py-3.5 space-y-1.5 text-xs">
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="flex items-center gap-2 min-w-0">
                                      <span
                                        className={`px-2 py-0.5 rounded-md text-[10px] font-semibold shrink-0 ${
                                          ev.type === 'search'
                                            ? 'bg-[#CFA35B]/15 text-[#CFA35B]'
                                            : ev.type === 'page_open'
                                              ? 'bg-emerald-500/15 text-emerald-300'
                                              : ev.type === 'page_close'
                                                ? 'bg-white/10 text-[#CBD2DC]'
                                                : ev.type === 'download'
                                                  ? 'bg-[#5B8FB9]/20 text-[#93C5FD]'
                                                  : 'bg-white/8 text-[#CBD2DC]'
                                        }`}
                                      >
                                        {telemetryTypeLabel(ev.type)}
                                      </span>
                                      <span className="font-medium text-[#F2F4F7] truncate">
                                        {ev.type === 'search' && ev.query ? `“${ev.query}”` : ev.label}
                                      </span>
                                    </div>
                                    <span className="text-[11px] text-[#9CA3AF] tabular-nums whitespace-nowrap">
                                      {formatExactTime(ev.createdAt)} · {formatRelativeDate(ev.createdAt)}
                                    </span>
                                  </div>
                                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#9CA3AF]">
                                    <span className="inline-flex items-center gap-1 tabular-nums">
                                      {ev.batteryCharging ? (
                                        <BatteryCharging className="w-3 h-3 text-emerald-400" />
                                      ) : (
                                        <BatteryMedium className="w-3 h-3 text-[#CFA35B]" />
                                      )}
                                      {batText}
                                    </span>
                                    <span className="inline-flex items-center gap-1">
                                      <Wifi className="w-3 h-3 text-[#5B8FB9]" />
                                      {netText}
                                      {typeof ev.rttMs === 'number' && ev.rttMs > 0
                                        ? ` · ${ev.rttMs}ms`
                                        : ''}
                                    </span>
                                    {ev.locationLabel && (
                                      <span className="inline-flex items-center gap-1">
                                        <MapPin className="w-3 h-3 text-[#9CA3AF]" />
                                        {ev.locationLabel}
                                      </span>
                                    )}
                                    <span className="text-[#6B7280]">{ev.userAgentLabel}</span>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </section>
                    </div>
                  ) : null}
                </div>
              )}

              {tab === 'users' && !selectedUserId && (
                <div className="space-y-5">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="relative flex-1 max-w-md">
                      <Search className="w-4 h-4 text-[#6B7280] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="search"
                        value={userSearch}
                        onChange={(e) => setUserSearch(e.target.value)}
                        placeholder="Search VIP users or real identity..."
                        className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-[#12151C] border border-white/10 text-sm text-[#F2F4F7] placeholder:text-[#6B7280] focus:outline-none focus:border-[#CFA35B]"
                      />
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleTriggerReminder()}
                        className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-lg bg-[#12151C] border border-white/10 text-xs font-medium text-[#E5E7EB] hover:border-[#CFA35B]/40 whitespace-nowrap"
                      >
                        <Smile className="w-3.5 h-3.5 text-[#CFA35B]" />
                        Ask All Check-in
                      </button>
                      <button
                        type="button"
                        onClick={openCreateUser}
                        className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-lg bg-[#CFA35B] text-[#0B0D11] text-xs font-semibold hover:bg-[#DFB772] whitespace-nowrap"
                      >
                        <UserPlus className="w-3.5 h-3.5" />
                        Add VIP User
                      </button>
                    </div>
                  </div>

                  {filteredUsers.length === 0 ? (
                    <div className="rounded-xl bg-[#12151C] border border-white/8 p-12 text-center">
                      <Users className="w-8 h-8 text-[#6B7280] mx-auto mb-3" />
                      <h3 className="text-base font-semibold text-[#F2F4F7] mb-1">No VIP members yet</h3>
                      <p className="text-sm text-[#9CA3AF] mb-5">
                        Create a member with a name and unique passcode, or approve a signup request.
                      </p>
                      <button
                        type="button"
                        onClick={openCreateUser}
                        className="px-4 py-2.5 rounded-lg bg-[#CFA35B] text-[#0B0D11] text-xs font-semibold hover:bg-[#DFB772]"
                      >
                        Create First VIP User
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {filteredUsers.map((user) => (
                        <div
                          key={user.id}
                          onClick={() => setSelectedUserId(user.id)}
                          className="rounded-xl bg-[#12151C] border border-white/8 hover:border-[#CFA35B]/45 p-4 sm:p-5 cursor-pointer transition-colors space-y-3"
                        >
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                            <div className="flex items-center gap-3.5 min-w-0">
                              <div className="relative shrink-0">
                                <AvatarDisplay
                                  src={user.avatarUrl}
                                  html={user.avatarHtml}
                                  frameHtml={user.avatarFrameHtml}
                                  name={user.name}
                                  color={user.avatarColor}
                                  className="w-10 h-10"
                                  textClassName="text-xs"
                                  roundedClass="rounded-lg"
                                />
                                <span
                                  title={user.isOnline ? 'Online now' : 'Offline'}
                                  className={`w-2.5 h-2.5 rounded-full border-2 border-[#12151C] absolute -bottom-0.5 -right-0.5 ${
                                    user.isOnline ? 'bg-emerald-400' : 'bg-[#4B5563]'
                                  }`}
                                />
                              </div>

                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-semibold text-sm text-[#F2F4F7] inline-flex items-center gap-1.5 min-w-0">
                                    <span className="truncate">{user.name}</span>
                                    {user.status === 'active' && (
                                      <VerifiedBadge className="w-4 h-4" />
                                    )}
                                  </span>
                                  <span
                                    className={`text-[11px] font-medium ${
                                      user.status === 'active' ? 'text-emerald-300' : 'text-red-300'
                                    }`}
                                  >
                                    {user.status === 'active' ? 'Active' : 'Suspended'}
                                  </span>
                                  {user.isOnline && (
                                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300">
                                      Online
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] text-[#9CA3AF] mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                  <span>@{user.username}</span>
                                  {user.realIdentity && <span>· {user.realIdentity}</span>}
                                  <span className="tabular-nums">· {user.totalDownloads} dl</span>
                                  <span className="tabular-nums">· {user.searchCount || 0} searches</span>
                                  <span className="tabular-nums">· {user.clickCount || 0} clicks</span>
                                </div>
                              </div>
                            </div>

                            {/* Action Buttons (stopPropagation so row click opens metrics) */}
                            <div
                              className="flex items-center gap-1 shrink-0 self-end sm:self-center"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <button
                                type="button"
                                title='Send "Still remember password? 😁" check-in'
                                onClick={() => void handleTriggerReminder(user.id, user.name)}
                                className="p-2 rounded-lg text-[#9CA3AF] hover:text-[#CFA35B] hover:bg-white/6"
                              >
                                <Smile className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                title="Edit user or reset passcode"
                                onClick={() => openEditUser(user)}
                                className="p-2 rounded-lg text-[#9CA3AF] hover:text-[#F2F4F7] hover:bg-white/6"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleToggleUserStatus(user)}
                                className="px-2.5 py-1.5 rounded-lg text-[11px] font-medium text-[#CBD2DC] hover:bg-white/6"
                              >
                                {user.status === 'active' ? 'Suspend' : 'Activate'}
                              </button>
                              <button
                                type="button"
                                title="Delete user"
                                onClick={() => void handleDeleteUser(user)}
                                className="p-2 rounded-lg text-[#9CA3AF] hover:text-red-300 hover:bg-red-500/10"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                title="Open metrics"
                                onClick={() => setSelectedUserId(user.id)}
                                className="p-2 rounded-lg text-[#CFA35B] hover:bg-[#CFA35B]/10"
                              >
                                <ChevronRight className="w-4 h-4" />
                              </button>
                            </div>
                          </div>

                          {/* Inline Device & Last Seen Summary */}
                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[#9CA3AF] tabular-nums border-t border-white/6 pt-2.5">
                            <span>Last seen: {formatRelativeDate(user.lastOnlineAt || user.lastLoginAt)}</span>
                            <span>
                              Exited:{' '}
                              {user.isOnline
                                ? '--'
                                : formatExactTime(user.lastClosedAt || user.lastOnlineAt)}
                            </span>
                            <span>
                              Battery: {formatBatteryLabel(user.lastBatteryPercent, user.lastBatteryCharging)}
                            </span>
                            {user.lastNetworkLabel && <span>Net: {user.lastNetworkLabel}</span>}
                            {user.lastLocationLabel && <span>{user.lastLocationLabel}</span>}
                          </div>

                          {/* Under-User Recent Search Log List */}
                          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                            <span className="inline-flex items-center gap-1 text-[11px] text-[#9CA3AF] mr-1">
                              <Search className="w-3 h-3 text-[#CFA35B]" />
                              Searches:
                            </span>
                            {user.recentSearches && user.recentSearches.length > 0 ? (
                              user.recentSearches.map((q) => (
                                <span
                                  key={q}
                                  className="px-2 py-0.5 rounded-md bg-[#0B0D11] border border-white/10 text-[11px] text-[#E5E7EB]"
                                >
                                  {q}
                                </span>
                              ))
                            ) : (
                              <span className="text-[11px] text-[#6B7280]">No searches yet</span>
                            )}
                            <span className="ml-auto text-[11px] text-[#CFA35B] font-medium">
                              Tap for full metrics →
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* PROFILE PICS / AVATAR LIBRARY TAB */}
              {tab === 'avatars' && (
                <div className="space-y-6" ref={avatarMenuContainerRef}>
                  {/* Publish Form */}
                  <form
                    onSubmit={handlePublishAvatar}
                    className="rounded-xl bg-[#12151C] border border-white/8 p-5 space-y-4"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <h2 className="font-display text-base font-semibold text-[#F2F4F7]">
                          Publish Profile Picture
                        </h2>
                        <p className="text-xs text-[#9CA3AF] mt-0.5">
                          Upload a static image or build an animated HTML/CSS frame. Use <strong className="text-[#E5E7EB]">⋮</strong> on any pic to control user access.
                        </p>
                      </div>
                      <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[#0B0D11] border border-white/10 self-start">
                        <button
                          type="button"
                          onClick={() => setAvatarMode('image')}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                            avatarMode === 'image'
                              ? 'bg-[#1D2432] text-[#F2F4F7]'
                              : 'text-[#9CA3AF] hover:text-[#F2F4F7]'
                          }`}
                        >
                          <ImageIcon className="w-3.5 h-3.5 text-[#CFA35B]" />
                          Image
                        </button>
                        <button
                          type="button"
                          onClick={() => setAvatarMode('html')}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                            avatarMode === 'html'
                              ? 'bg-[#1D2432] text-[#F2F4F7]'
                              : 'text-[#9CA3AF] hover:text-[#F2F4F7]'
                          }`}
                        >
                          <Code2 className="w-3.5 h-3.5 text-[#CFA35B]" />
                          HTML Pic
                        </button>
                        <button
                          type="button"
                          onClick={() => setAvatarMode('frame')}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                            avatarMode === 'frame'
                              ? 'bg-[#1D2432] text-[#F2F4F7]'
                              : 'text-[#9CA3AF] hover:text-[#F2F4F7]'
                          }`}
                        >
                          <Star className="w-3.5 h-3.5 text-[#CFA35B]" />
                          Outer Frame
                        </button>
                      </div>
                    </div>

                    {avatarFormError && (
                      <div className="px-3.5 py-2.5 rounded-lg bg-red-500/10 border border-red-500/25 text-xs text-red-200">
                        {avatarFormError}
                      </div>
                    )}

                    <div className="flex flex-col sm:flex-row gap-4 items-start">
                      <div className="w-20 h-20 rounded-xl bg-[#0B0D11] border border-white/10 flex items-center justify-center overflow-hidden shrink-0">
                        {avatarMode === 'frame' ? (
                          <AvatarDisplay
                            frameOnly
                            frameHtml={newAvatarHtml}
                            name="Frame"
                            className="w-20 h-20"
                            roundedClass="rounded-xl"
                          />
                        ) : (avatarMode === 'html' && newAvatarHtml.trim()) || newAvatarUrl ? (
                          <AvatarDisplay
                            src={newAvatarUrl}
                            html={avatarMode === 'html' ? newAvatarHtml : ''}
                            name={newAvatarLabel || 'Preview'}
                            className="w-20 h-20"
                            roundedClass="rounded-xl"
                          />
                        ) : (
                          <ImageIcon className="w-6 h-6 text-[#4B5563]" />
                        )}
                      </div>

                      <div className="flex-1 w-full space-y-3 min-w-0">
                        <div className="grid sm:grid-cols-2 gap-3">
                          <div>
                            <label className="block text-xs font-medium text-[#CBD2DC] mb-1">
                              Label
                            </label>
                            <input
                              type="text"
                              maxLength={60}
                              value={newAvatarLabel}
                              onChange={(e) => setNewAvatarLabel(e.target.value)}
                              placeholder={avatarMode === 'html' ? 'e.g. Gold Spin Frame' : 'e.g. Gold Crown'}
                              className="w-full px-3.5 py-2 rounded-lg bg-[#0B0D11] border border-white/10 text-xs text-[#F2F4F7] focus:outline-none focus:border-[#CFA35B]"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-medium text-[#CBD2DC] mb-1">
                              {avatarMode === 'html' ? 'Base Image URL for {{IMAGE}}' : 'Image URL'}{' '}
                              <span className="text-[#6B7280]">(or upload below)</span>
                            </label>
                            <input
                              type="url"
                              value={newAvatarUrl.startsWith('data:') ? '' : newAvatarUrl}
                              onChange={(e) => setNewAvatarUrl(e.target.value)}
                              placeholder="https://..."
                              className="w-full px-3.5 py-2 rounded-lg bg-[#0B0D11] border border-white/10 text-xs text-[#F2F4F7] focus:outline-none focus:border-[#CFA35B]"
                            />
                          </div>
                        </div>

                        {(avatarMode === 'html' || avatarMode === 'frame') && (
                          <div className="space-y-2">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <label className="text-xs font-medium text-[#CBD2DC]">
                                {avatarMode === 'frame' ? 'Outer Frame HTML / CSS' : 'HTML / CSS Code'}{' '}
                                <span className="text-[#6B7280]">(sandboxed · scripts stripped)</span>
                              </label>
                              <div className="flex flex-wrap items-center gap-1.5">
                                {(avatarMode === 'frame' ? OUTER_FRAME_EXAMPLES : AVATAR_HTML_EXAMPLES).map((ex) => (
                                  <button
                                    key={ex.name}
                                    type="button"
                                    onClick={() => {
                                      setNewAvatarHtml(ex.html);
                                      if (!newAvatarLabel.trim()) setNewAvatarLabel(ex.name);
                                    }}
                                    className="px-2 py-1 rounded-md bg-[#0B0D11] border border-white/10 hover:border-[#CFA35B]/60 text-[10px] font-medium text-[#CFA35B]"
                                  >
                                    {ex.name}
                                  </button>
                                ))}
                              </div>
                            </div>
                            <textarea
                              rows={6}
                              value={newAvatarHtml}
                              onChange={(e) => setNewAvatarHtml(e.target.value)}
                              spellCheck={false}
                              placeholder={
                                avatarMode === 'frame'
                                  ? `Paste transparent outer frame HTML/CSS here. Keep the center transparent so users' profile pictures shine through!

Click "Gold Spin Border", "Neon Pulse Frame", or "VIP Corner Brackets" above!`
                                  : `Paste HTML + CSS here. Use {{IMAGE}} inside <img src="{{IMAGE}}" /> to insert the uploaded/URL pic.

Example: click "Gold Spin Ring", "RGB Neon Glow", or "Pulse VIP Aura" above!`
                              }
                              className="w-full px-3.5 py-2.5 rounded-lg bg-[#07090D] border border-white/12 text-[11px] leading-relaxed font-mono text-emerald-200 placeholder:text-[#6B7280] focus:outline-none focus:border-[#CFA35B] resize-y"
                            />
                            <p className="text-[10px] text-[#6B7280]">
                              Rendered safely inside a sandboxed iframe (sandbox=&quot;&quot;). Full CSS @keyframes, gradients &amp; glow animations work with zero JavaScript risk.
                            </p>
                          </div>
                        )}

                        <div className="flex flex-wrap items-center gap-2.5">
                          <input
                            ref={avatarFileInputRef}
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            onChange={(e) => {
                              void handleAvatarFilePick(e.target.files?.[0]);
                              e.target.value = '';
                            }}
                            className="hidden"
                          />
                          <button
                            type="button"
                            disabled={avatarUploading}
                            onClick={() => avatarFileInputRef.current?.click()}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0B0D11] border border-white/12 text-xs font-medium text-[#E5E7EB] hover:border-[#CFA35B]/50 disabled:opacity-50"
                          >
                            <Upload className="w-3.5 h-3.5 text-[#CFA35B]" />
                            {avatarUploading ? 'Resizing...' : avatarMode === 'html' ? 'Upload Base Image' : 'Upload Image'}
                          </button>
                          {(newAvatarUrl || newAvatarHtml) && (
                            <button
                              type="button"
                              onClick={() => {
                                setNewAvatarUrl('');
                                setNewAvatarHtml('');
                              }}
                              className="px-3 py-2 rounded-lg text-xs text-[#9CA3AF] hover:text-[#F2F4F7]"
                            >
                              Clear
                            </button>
                          )}
                          <button
                            type="submit"
                            disabled={avatarSaving || avatarUploading}
                            className="ml-auto px-5 py-2 rounded-lg bg-[#CFA35B] text-[#0B0D11] text-xs font-semibold hover:bg-[#DFB772] disabled:opacity-50"
                          >
                            {avatarSaving ? 'Publishing...' : avatarMode === 'frame' ? 'Publish Outer Frame' : avatarMode === 'html' ? 'Publish Animated Pic' : 'Publish Pic'}
                          </button>
                        </div>
                      </div>
                    </div>
                  </form>

                  {/* Published Profile Pictures & Outer Frames (Separated Categories) */}
                  {!data.avatars || data.avatars.length === 0 ? (
                    <div className="rounded-xl bg-[#12151C] border border-white/8 p-12 text-center">
                      <ImageIcon className="w-8 h-8 text-[#6B7280] mx-auto mb-3" />
                      <h3 className="text-base font-semibold text-[#F2F4F7] mb-1">
                        No profile pictures or frames published yet
                      </h3>
                      <p className="text-sm text-[#9CA3AF]">
                        Publish images, animated HTML pics, or outer frames above for VIP members.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-6">
                      {[
                        {
                          title: 'Profile Pictures',
                          items: data.avatars.filter((a) => a.kind !== 'frame'),
                        },
                        {
                          title: 'Outer Frames',
                          items: data.avatars.filter((a) => a.kind === 'frame'),
                        },
                      ]
                        .filter((g) => g.items.length > 0)
                        .map((group) => (
                          <div key={group.title} className="space-y-3">
                            <div className="flex items-center justify-between">
                              <h3 className="font-display text-sm font-semibold text-[#F2F4F7]">
                                {group.title}
                              </h3>
                              <span className="text-xs text-[#6B7280] tabular-nums">
                                {group.items.length}
                              </span>
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                              {group.items.map((avatar) => {
                        const menuOpen = openMenuAvatarId === avatar.id;
                        return (
                          <article
                            key={avatar.id}
                            className="relative rounded-2xl bg-[#12151C] border border-white/8 p-4 flex items-center gap-4"
                          >
                            <AvatarDisplay
                              frameOnly={avatar.kind === 'frame'}
                              src={avatar.kind === 'frame' ? '' : avatar.imageUrl}
                              html={avatar.kind === 'frame' ? '' : avatar.customHtml}
                              frameHtml={avatar.kind === 'frame' ? avatar.customHtml : ''}
                              name={avatar.label}
                              color="#CFA35B"
                              className="w-14 h-14 bg-[#0B0D11] ring-1 ring-white/10"
                              roundedClass="rounded-xl"
                            />
                            <div className="min-w-0 flex-1">
                              <h3 className="font-display text-sm font-semibold text-[#F2F4F7] flex items-center gap-1.5 min-w-0">
                                <span className="truncate">{avatar.label}</span>
                                {avatar.kind === 'frame' ? (
                                  <span className="px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300 text-[9px] font-semibold uppercase shrink-0">
                                    Frame
                                  </span>
                                ) : avatar.customHtml ? (
                                  <span className="px-1.5 py-0.5 rounded bg-[#CFA35B]/15 text-[#CFA35B] text-[9px] font-semibold uppercase shrink-0">
                                    HTML FX
                                  </span>
                                ) : null}
                              </h3>
                              <div className="text-[11px] text-[#CFA35B] mt-0.5 tabular-nums">
                                Reach: {summarizeAvatarReach(avatar, data.users.length)}
                              </div>
                              <div className="text-[10px] text-[#6B7280] mt-0.5">
                                Added {formatRelativeDate(avatar.createdAt)}
                              </div>
                            </div>

                            <button
                              type="button"
                              onClick={() => setOpenMenuAvatarId(menuOpen ? null : avatar.id)}
                              aria-label={`Manage ${avatar.label}`}
                              aria-expanded={menuOpen}
                              className={`p-2 rounded-lg transition-colors shrink-0 ${
                                menuOpen
                                  ? 'bg-[#CFA35B] text-[#0B0D11]'
                                  : 'text-[#9CA3AF] hover:text-[#F2F4F7] hover:bg-white/6'
                              }`}
                            >
                              <MoreVertical className="w-4 h-4" />
                            </button>

                            {menuOpen && (
                              <div className="absolute right-4 top-16 z-40 w-[min(320px,calc(100%-2rem))] rounded-xl bg-[#161B25] border border-white/15 shadow-2xl overflow-hidden">
                                <div className="px-4 py-3 border-b border-white/8 flex items-center justify-between">
                                  <div>
                                    <div className="text-xs font-semibold text-[#F2F4F7]">
                                      User Profile Pic Control
                                    </div>
                                    <div className="text-[11px] text-[#9CA3AF]">
                                      Toggle visibility or set directly for a user
                                    </div>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => setOpenMenuAvatarId(null)}
                                    className="p-1 text-[#9CA3AF] hover:text-[#F2F4F7]"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                </div>

                                <div className="px-3 py-2 border-b border-white/8 flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => void handleSetAvatarMode(avatar, 'all_open')}
                                    className="flex-1 py-1.5 text-[11px] font-medium rounded-md bg-[#0B0D11] border border-white/10 text-[#E5E7EB] hover:border-[#CFA35B]/40"
                                  >
                                    Show to All
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void handleSetAvatarMode(avatar, 'all_hidden')}
                                    className="flex-1 py-1.5 text-[11px] font-medium rounded-md bg-[#0B0D11] border border-white/10 text-[#E5E7EB] hover:border-white/25"
                                  >
                                    Hide All
                                  </button>
                                </div>

                                <div className="max-h-60 overflow-y-auto divide-y divide-white/6">
                                  {data.users.length === 0 ? (
                                    <div className="p-4 text-center text-xs text-[#9CA3AF]">
                                      No VIP users yet.
                                    </div>
                                  ) : (
                                    data.users.map((user) => {
                                      const allowed = isUserAllowedOnAvatar(avatar, user.id);
                                      const isCurrent =
                                        user.avatarUrl === avatar.imageUrl &&
                                        (user.avatarHtml || '') === (avatar.customHtml || '');
                                      return (
                                        <div
                                          key={user.id}
                                          className="px-4 py-2.5 flex items-center justify-between gap-2"
                                        >
                                          <div className="flex items-center gap-2 min-w-0">
                                            <AvatarDisplay
                                              src={user.avatarUrl}
                                              html={user.avatarHtml}
                                              name={user.name}
                                              color={user.avatarColor}
                                              className="w-6 h-6"
                                              textClassName="text-[10px]"
                                              roundedClass="rounded-md"
                                            />
                                            <div className="min-w-0">
                                              <div className="text-xs font-medium text-[#F2F4F7] flex items-center gap-1">
                                                <span className="truncate">{user.name}</span>
                                                {user.status === 'active' && (
                                                  <VerifiedBadge className="w-3.5 h-3.5" />
                                                )}
                                              </div>
                                              <button
                                                type="button"
                                                onClick={() => void handleAssignAvatar(avatar, user)}
                                                className={`text-[10px] font-medium ${
                                                  isCurrent
                                                    ? 'text-emerald-300'
                                                    : 'text-[#CFA35B] hover:underline'
                                                }`}
                                              >
                                                {avatar.kind === 'frame'
                                                  ? (user.avatarFrameHtml || '') === (avatar.customHtml || '')
                                                    ? 'Active frame ✓'
                                                    : 'Set as their frame'
                                                  : isCurrent
                                                    ? 'Active pic ✓'
                                                    : 'Set as their pic'}
                                              </button>
                                            </div>
                                          </div>
                                          <button
                                            type="button"
                                            role="switch"
                                            aria-checked={allowed}
                                            aria-label={`Toggle visibility for ${user.name}`}
                                            onClick={() =>
                                              void handleToggleAvatarUser(avatar, user.id, allowed)
                                            }
                                            className={`w-10 h-5 rounded-full transition-colors p-0.5 shrink-0 ${
                                              allowed ? 'bg-[#CFA35B]' : 'bg-[#2A3140]'
                                            }`}
                                          >
                                            <div
                                              className={`w-4 h-4 rounded-full bg-white transition-transform ${
                                                allowed ? 'translate-x-5' : 'translate-x-0'
                                              }`}
                                            />
                                          </button>
                                        </div>
                                      );
                                    })
                                  )}
                                </div>

                                <div className="p-2 border-t border-white/8 bg-[#0F1218]">
                                  <button
                                    type="button"
                                    onClick={() => void handleDeleteAvatar(avatar)}
                                    className="w-full inline-flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-medium text-red-300 hover:bg-red-500/10"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                    Delete Profile Pic
                                  </button>
                                </div>
                              </div>
                            )}
                          </article>
                        );
                      })}
                            </div>
                          </div>
                        ))}
                    </div>
                  )}
                </div>
              )}

              {/* NOTIFICATIONS TAB */}
              {tab === 'notifications' && (
                <div className="space-y-6">
                  <form
                    onSubmit={handleSaveNotification}
                    className="rounded-xl bg-[#12151C] border border-white/8 p-5 space-y-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h2 className="font-display text-base font-semibold text-[#F2F4F7]">
                          {editingNotifId ? 'Edit Notification' : 'Send Notification'}
                        </h2>
                        <p className="text-xs text-[#9CA3AF] mt-0.5">
                          Send to all users or toggle specific members. HTML is supported and safely sandboxed.
                        </p>
                      </div>
                      {editingNotifId && (
                        <button
                          type="button"
                          onClick={resetNotifForm}
                          className="text-xs text-[#9CA3AF] hover:text-[#F2F4F7]"
                        >
                          Cancel Edit
                        </button>
                      )}
                    </div>

                    <div className="grid sm:grid-cols-2 gap-3">
                      <div className="sm:col-span-2">
                        <label className="block text-xs font-medium text-[#CBD2DC] mb-1">Title</label>
                        <input
                          type="text"
                          required
                          maxLength={120}
                          value={notifTitle}
                          onChange={(e) => setNotifTitle(e.target.value)}
                          placeholder="e.g. New Update Live!"
                          className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B0D11] border border-white/10 text-xs text-[#F2F4F7] focus:outline-none focus:border-[#CFA35B]"
                        />
                      </div>

                      <div className="sm:col-span-2">
                        <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                          <label className="text-xs font-medium text-[#CBD2DC]">Message</label>
                          <div className="inline-flex items-center gap-1 p-0.5 rounded-md bg-[#0B0D11] border border-white/10">
                            <button
                              type="button"
                              onClick={() => setNotifUseHtml(false)}
                              className={`px-2.5 py-1 rounded text-[11px] font-medium ${
                                !notifUseHtml ? 'bg-[#1D2432] text-[#F2F4F7]' : 'text-[#9CA3AF]'
                              }`}
                            >
                              Plain Text
                            </button>
                            <button
                              type="button"
                              onClick={() => setNotifUseHtml(true)}
                              className={`px-2.5 py-1 rounded text-[11px] font-medium ${
                                notifUseHtml ? 'bg-[#1D2432] text-[#F2F4F7]' : 'text-[#9CA3AF]'
                              }`}
                            >
                              HTML
                            </button>
                          </div>
                        </div>

                        <textarea
                          rows={2}
                          maxLength={1500}
                          value={notifMessage}
                          onChange={(e) => setNotifMessage(e.target.value)}
                          placeholder="Write your message..."
                          className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B0D11] border border-white/10 text-xs text-[#F2F4F7] focus:outline-none focus:border-[#CFA35B] resize-y"
                        />

                        {notifUseHtml && (
                          <div className="mt-2.5 space-y-2">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-[11px] text-[#9CA3AF]">HTML Body (optional)</span>
                              <div className="flex flex-wrap gap-1.5">
                                {NOTIFICATION_HTML_EXAMPLES.map((ex) => (
                                  <button
                                    key={ex.name}
                                    type="button"
                                    onClick={() => setNotifHtml(ex.html)}
                                    className="px-2 py-0.5 rounded bg-[#0B0D11] border border-white/10 hover:border-[#CFA35B]/60 text-[10px] text-[#CFA35B]"
                                  >
                                    {ex.name}
                                  </button>
                                ))}
                              </div>
                            </div>
                            <textarea
                              rows={4}
                              value={notifHtml}
                              onChange={(e) => setNotifHtml(e.target.value)}
                              spellCheck={false}
                              placeholder="<div style='color:#FDE68A'>Custom HTML notification...</div>"
                              className="w-full px-3.5 py-2 rounded-lg bg-[#07090D] border border-white/12 text-[11px] font-mono text-emerald-200 focus:outline-none focus:border-[#CFA35B]"
                            />
                            {notifHtml.trim() && (
                              <div className="p-2 rounded-lg bg-[#0B0D11] border border-white/8">
                                <div className="text-[10px] text-[#6B7280] mb-1">Live Preview</div>
                                <SafeHtmlBox html={notifHtml} title="Notification preview" className="min-h-[64px]" />
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Target Mode Toggle */}
                    <div className="space-y-3 pt-2 border-t border-white/8">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setNotifTargetMode('all')}
                          className={`px-3.5 py-2 rounded-lg text-xs font-medium border transition-colors ${
                            notifTargetMode === 'all'
                              ? 'bg-[#CFA35B]/20 border-[#CFA35B] text-[#FDE68A]'
                              : 'bg-[#0B0D11] border-white/10 text-[#9CA3AF]'
                          }`}
                        >
                          Send to All Users
                        </button>
                        <button
                          type="button"
                          onClick={() => setNotifTargetMode('only_selected')}
                          className={`px-3.5 py-2 rounded-lg text-xs font-medium border transition-colors ${
                            notifTargetMode === 'only_selected'
                              ? 'bg-[#CFA35B]/20 border-[#CFA35B] text-[#FDE68A]'
                              : 'bg-[#0B0D11] border-white/10 text-[#9CA3AF]'
                          }`}
                        >
                          Specific Users ({notifTargetIds.length})
                        </button>
                      </div>

                      {notifTargetMode === 'only_selected' && (
                        <div className="rounded-xl bg-[#0B0D11] border border-white/8 divide-y divide-white/6 max-h-52 overflow-y-auto">
                          {data.users.map((u) => {
                            const checked = notifTargetIds.includes(u.id);
                            return (
                              <div key={u.id} className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <AvatarDisplay
                                    src={u.avatarUrl}
                                    html={u.avatarHtml}
                                    frameHtml={u.avatarFrameHtml}
                                    name={u.name}
                                    color={u.avatarColor}
                                    className="w-6 h-6"
                                    textClassName="text-[10px]"
                                    roundedClass="rounded-md"
                                  />
                                  <div className="min-w-0">
                                    <div className="text-xs font-medium text-[#F2F4F7] truncate">{u.name}</div>
                                    <div className="text-[10px] text-[#6B7280] truncate">@{u.username}</div>
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  role="switch"
                                  aria-checked={checked}
                                  onClick={() =>
                                    setNotifTargetIds((prev) =>
                                      checked ? prev.filter((id) => id !== u.id) : [...prev, u.id]
                                    )
                                  }
                                  className={`w-10 h-5 rounded-full transition-colors p-0.5 shrink-0 ${
                                    checked ? 'bg-[#CFA35B]' : 'bg-[#2A3140]'
                                  }`}
                                >
                                  <div
                                    className={`w-4 h-4 rounded-full bg-white transition-transform ${
                                      checked ? 'translate-x-5' : 'translate-x-0'
                                    }`}
                                  />
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={notifSaving}
                        className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#CFA35B] text-[#0B0D11] text-xs font-semibold hover:bg-[#DFB772] disabled:opacity-50"
                      >
                        <Send className="w-3.5 h-3.5" />
                        {notifSaving ? 'Saving...' : editingNotifId ? 'Update Notification' : 'Send Notification'}
                      </button>
                    </div>
                  </form>

                  {/* Notifications History */}
                  <div className="space-y-3">
                    {(!data.notifications || data.notifications.length === 0) ? (
                      <div className="rounded-xl bg-[#12151C] border border-white/8 p-10 text-center">
                        <Bell className="w-7 h-7 text-[#4B5563] mx-auto mb-2" />
                        <div className="text-sm font-medium text-[#CBD2DC]">No notifications sent yet</div>
                      </div>
                    ) : (
                      data.notifications.map((n) => (
                        <div key={n.id} className="rounded-xl bg-[#12151C] border border-white/8 p-4 space-y-2.5">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                {n.linkedRequestId && (
                                  <span className="px-1.5 py-0.5 rounded bg-[#CFA35B]/20 text-[#CFA35B] text-[9px] font-semibold uppercase">
                                    Request Reply
                                  </span>
                                )}
                                <h3 className="text-sm font-semibold text-[#F2F4F7] break-words">{n.title}</h3>
                              </div>
                              <div className="text-[11px] text-[#9CA3AF] tabular-nums">
                                {n.targetMode === 'all'
                                  ? 'Target: All users'
                                  : n.targetUsername
                                    ? `Target: @${n.targetUsername}`
                                    : `Target: ${n.targetUserIds.length} user(s)`}
                                {' · '}
                                {n.readByUserIds?.length || 0} read
                                {' · '}
                                {formatRelativeDate(n.createdAt)}
                              </div>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => startEditNotif(n)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#0B0D11] border border-white/10 text-[11px] text-[#E5E7EB] hover:border-[#CFA35B]/50"
                              >
                                <Edit3 className="w-3 h-3" />
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteNotif(n)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#0B0D11] border border-red-500/20 text-[11px] text-red-300 hover:bg-red-500/10"
                              >
                                <Trash2 className="w-3 h-3" />
                                Delete
                              </button>
                            </div>
                          </div>
                          {n.message && (
                            <p className="text-xs text-[#CBD2DC] whitespace-pre-line break-words">{n.message}</p>
                          )}
                          {n.html && (
                            <SafeHtmlBox html={n.html} title={n.title} className="min-h-[68px]" />
                          )}
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}

              {/* REQUESTS TAB (Member Requests + VIP Signups) */}
              {tab === 'requests' && (
                <div className="space-y-4">
                  <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#12151C] border border-white/8">
                    <button
                      type="button"
                      onClick={() => setRequestsSubTab('member')}
                      className={`px-3.5 py-2 rounded-lg text-xs font-medium transition-colors ${
                        requestsSubTab === 'member'
                          ? 'bg-[#202634] text-[#F2F4F7]'
                          : 'text-[#9CA3AF] hover:text-[#F2F4F7]'
                      }`}
                    >
                      Member Requests ({data.userRequests?.length || 0})
                    </button>
                    <button
                      type="button"
                      onClick={() => setRequestsSubTab('signup')}
                      className={`px-3.5 py-2 rounded-lg text-xs font-medium transition-colors ${
                        requestsSubTab === 'signup'
                          ? 'bg-[#202634] text-[#F2F4F7]'
                          : 'text-[#9CA3AF] hover:text-[#F2F4F7]'
                      }`}
                    >
                      VIP Signups ({data.signupRequests.length})
                    </button>
                  </div>

                  {requestsSubTab === 'member' ? (
                    <div className="space-y-3">
                      {(!data.userRequests || data.userRequests.length === 0) ? (
                        <div className="rounded-xl bg-[#12151C] border border-white/8 p-12 text-center">
                          <MessageSquarePlus className="w-8 h-8 text-[#6B7280] mx-auto mb-3" />
                          <h3 className="text-base font-semibold text-[#F2F4F7] mb-1">No member requests yet</h3>
                          <p className="text-sm text-[#9CA3AF]">
                            Requests sent from a member’s Menu → Request appear here so you can reply directly.
                          </p>
                        </div>
                      ) : (
                        data.userRequests.map((item) => {
                          const isReplying = replyingReqId === item.id;
                          return (
                            <div key={item.id} className="rounded-xl bg-[#12151C] border border-white/8 p-4 sm:p-5 space-y-3">
                              <div className="flex flex-wrap items-start justify-between gap-2">
                                <div className="space-y-1 min-w-0">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="px-2 py-0.5 rounded bg-[#CFA35B]/20 text-[#CFA35B] text-[10px] font-semibold uppercase">
                                      {item.category.replace('_', ' ')}
                                    </span>
                                    <span
                                      className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${
                                        item.status === 'replied'
                                          ? 'bg-emerald-500/15 text-emerald-300'
                                          : 'bg-amber-500/15 text-amber-200'
                                      }`}
                                    >
                                      {item.status === 'replied' ? 'Replied' : 'Pending'}
                                    </span>
                                  </div>
                                  <div className="text-sm font-semibold text-[#F2F4F7] flex flex-wrap items-center gap-1.5">
                                    <span>{item.userName}</span>
                                    <VerifiedBadge className="w-3.5 h-3.5" />
                                    <span className="text-xs font-mono text-[#CFA35B]">@{item.username}</span>
                                    <span className="text-[11px] font-normal text-[#6B7280]">
                                      · {formatRelativeDate(item.createdAt)}
                                    </span>
                                  </div>
                                  {item.title && (
                                    <div className="text-xs font-semibold text-[#E5E7EB]">{item.title}</div>
                                  )}
                                </div>
                                <div className="flex items-center gap-1.5 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (isReplying) {
                                        setReplyingReqId(null);
                                      } else {
                                        setReplyingReqId(item.id);
                                        setReplyText(item.adminReply || '');
                                        setReplyHtml(item.adminReplyHtml || '');
                                        setReplyUseHtml(Boolean(item.adminReplyHtml));
                                      }
                                    }}
                                    className="px-3 py-1.5 rounded-lg bg-[#CFA35B] text-[#0B0D11] text-[11px] font-semibold hover:bg-[#DFB772]"
                                  >
                                    {isReplying ? 'Cancel' : item.status === 'replied' ? 'Edit Reply' : 'Reply'}
                                  </button>
                                  <button
                                    type="button"
                                    aria-label="Delete request"
                                    onClick={() => setConfirmDeleteMemberReq(item)}
                                    className="p-1.5 rounded-lg text-[#6B7280] hover:text-red-300 hover:bg-red-500/10"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>

                              <p className="text-xs text-[#CBD2DC] leading-relaxed whitespace-pre-line break-words">
                                {item.description}
                              </p>

                              {!isReplying && (item.adminReply || item.adminReplyHtml) && (
                                <div className="rounded-lg bg-[#0B0D11] border border-emerald-500/20 p-3 space-y-1.5">
                                  <div className="text-[10px] font-semibold text-emerald-300">
                                    Your reply (notified @{item.username})
                                  </div>
                                  {item.adminReply && (
                                    <p className="text-xs text-[#E5E7EB] whitespace-pre-line break-words">{item.adminReply}</p>
                                  )}
                                  {item.adminReplyHtml && (
                                    <SafeHtmlBox html={item.adminReplyHtml} title="Reply preview" className="min-h-[60px]" />
                                  )}
                                </div>
                              )}

                              {isReplying && (
                                <div className="rounded-lg bg-[#0B0D11] border border-[#CFA35B]/30 p-3.5 space-y-2.5">
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="text-xs font-medium text-[#FDE68A]">
                                      Reply to @{item.username} (also sends notification)
                                    </span>
                                    <div className="inline-flex items-center gap-1 p-0.5 rounded bg-[#12151C] border border-white/10">
                                      <button
                                        type="button"
                                        onClick={() => setReplyUseHtml(false)}
                                        className={`px-2 py-0.5 rounded text-[10px] ${!replyUseHtml ? 'bg-[#1D2432] text-[#F2F4F7]' : 'text-[#9CA3AF]'}`}
                                      >
                                        Text
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setReplyUseHtml(true)}
                                        className={`px-2 py-0.5 rounded text-[10px] ${replyUseHtml ? 'bg-[#1D2432] text-[#F2F4F7]' : 'text-[#9CA3AF]'}`}
                                      >
                                        HTML
                                      </button>
                                    </div>
                                  </div>
                                  <textarea
                                    rows={2}
                                    value={replyText}
                                    onChange={(e) => setReplyText(e.target.value)}
                                    placeholder={`Write reply to @${item.username}...`}
                                    className="w-full px-3 py-2 rounded-lg bg-[#12151C] border border-white/10 text-xs text-[#F2F4F7] focus:outline-none focus:border-[#CFA35B]"
                                  />
                                  {replyUseHtml && (
                                    <div className="space-y-2">
                                      <textarea
                                        rows={4}
                                        value={replyHtml}
                                        onChange={(e) => setReplyHtml(e.target.value)}
                                        spellCheck={false}
                                        placeholder="Optional HTML reply (e.g. <div><b>Done!</b> Added in Files.</div>)"
                                        className="w-full px-3 py-2 rounded-lg bg-[#07090D] border border-white/12 text-[11px] font-mono text-emerald-200 focus:outline-none focus:border-[#CFA35B]"
                                      />
                                      {replyHtml.trim() && (
                                        <SafeHtmlBox html={replyHtml} title="Reply live preview" className="min-h-[60px]" />
                                      )}
                                    </div>
                                  )}
                                  <div className="flex justify-end">
                                    <button
                                      type="button"
                                      disabled={replyBusy}
                                      onClick={() => void handleReplyMemberRequest(item)}
                                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#CFA35B] text-[#0B0D11] text-xs font-semibold hover:bg-[#DFB772] disabled:opacity-50"
                                    >
                                      <Send className="w-3.5 h-3.5" />
                                      {replyBusy ? 'Sending...' : 'Send Reply & Notify'}
                                    </button>
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })
                      )}
                    </div>
                  ) : (
                    <>
                  {data.signupRequests.length === 0 ? (
                    <div className="rounded-xl bg-[#12151C] border border-white/8 p-12 text-center">
                      <UserCheck className="w-8 h-8 text-[#6B7280] mx-auto mb-3" />
                      <h3 className="text-base font-semibold text-[#F2F4F7] mb-1">No signup requests yet</h3>
                      <p className="text-sm text-[#9CA3AF]">
                        Visitors who tap “Not VIP? Sign up” and share their real identity will appear here.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {data.signupRequests.map((req) => (
                        <div
                          key={req.id}
                          className="rounded-xl bg-[#12151C] border border-white/8 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                        >
                          <div className="space-y-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <h3 className="text-sm font-semibold text-[#F2F4F7]">{req.realName}</h3>
                              <span className="text-[#6B7280]">·</span>
                              <span
                                className={`text-xs ${
                                  req.status === 'pending'
                                    ? 'text-[#CFA35B]'
                                    : req.status === 'approved'
                                      ? 'text-emerald-300'
                                      : 'text-red-300'
                                }`}
                              >
                                {req.status.charAt(0).toUpperCase() + req.status.slice(1)}
                              </span>
                              <span className="text-[#6B7280]">·</span>
                              <span className="text-xs text-[#9CA3AF] tabular-nums">
                                {formatRelativeDate(req.createdAt)}
                              </span>
                            </div>
                            <div className="text-xs text-[#CBD2DC]">Identity contact: {req.contact}</div>
                            {req.note && <p className="text-xs text-[#9CA3AF]">{req.note}</p>}
                          </div>

                          {req.status === 'pending' && (
                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  setApproveTarget(req);
                                  setApproveName(req.realName);
                                  setApprovePasscode(generatePasscode());
                                  setApproveNote('');
                                  setApproveError('');
                                }}
                                className="px-4 py-2 rounded-lg bg-[#CFA35B] text-[#0B0D11] text-xs font-semibold hover:bg-[#DFB772] whitespace-nowrap"
                              >
                                Approve &amp; Assign Passcode
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleRejectRequest(req)}
                                className="px-3.5 py-2 rounded-lg bg-[#0B0D11] border border-white/10 text-xs text-[#9CA3AF] hover:text-red-300 hover:border-red-500/30 whitespace-nowrap"
                              >
                                Reject
                              </button>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                    </>
                  )}
                </div>
              )}

              {/* SESSIONS & LOGS TAB */}
              {tab === 'sessions' && (
                <div className="grid lg:grid-cols-2 gap-6">
                  <section className="rounded-xl bg-[#12151C] border border-white/8 overflow-hidden">
                    <div className="px-5 py-4 border-b border-white/8 flex items-center justify-between gap-2">
                      <div>
                        <h2 className="text-sm font-semibold text-[#F2F4F7]">Active Login Sessions</h2>
                        <p className="text-[11px] text-[#9CA3AF]">
                          {data.sessions.length} active · default {data.settings.defaultSessionDays} days
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleRevokeSession('all-users')}
                        className="px-3 py-1.5 rounded-lg text-xs font-medium text-red-300 hover:bg-red-500/10 whitespace-nowrap"
                      >
                        Revoke All VIPs
                      </button>
                    </div>
                    <div className="divide-y divide-white/6 max-h-[460px] overflow-y-auto">
                      {data.sessions.map((s) => (
                        <div key={s.id} className="px-5 py-3.5 flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-[#F2F4F7] flex items-center gap-1">
                              <span className="truncate">{s.userName}</span>
                              {s.role === 'user' && <VerifiedBadge className="w-3.5 h-3.5" />}
                            </div>
                            <div className="text-[11px] text-[#9CA3AF] tabular-nums">
                              {s.userAgentLabel} · {formatRemainingTime(s.expiresAt)}
                            </div>
                          </div>
                          {!(s.role === 'admin' && s.userId === session.userId) && (
                            <button
                              type="button"
                              onClick={() => void handleRevokeSession(s.id)}
                              className="px-2.5 py-1.5 rounded-lg text-[11px] font-medium text-red-300 hover:bg-red-500/10 shrink-0"
                            >
                              Revoke
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </section>

                  <section className="rounded-xl bg-[#12151C] border border-white/8 overflow-hidden">
                    <div className="px-5 py-4 border-b border-white/8 flex items-center justify-between gap-3">
                      <div>
                        <h2 className="text-sm font-semibold text-[#F2F4F7]">Security &amp; Activity Log</h2>
                        <p className="text-[11px] text-[#9CA3AF]">Latest sign-ins, edits, and access changes</p>
                      </div>
                      {data.activityLogs.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteLogId('ALL')}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-red-300 hover:bg-red-500/10 whitespace-nowrap shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Clear All
                        </button>
                      )}
                    </div>
                    <div className="divide-y divide-white/6 max-h-[460px] overflow-y-auto">
                      {data.activityLogs.length === 0 ? (
                        <div className="p-6 text-center text-xs text-[#6B7280]">
                          No activity logs yet.
                        </div>
                      ) : (
                        data.activityLogs.map((log) => (
                          <div key={log.id} className="px-5 py-3 flex items-start justify-between gap-3 text-xs">
                            <div className="min-w-0 flex-1 break-words">
                              <span className="font-medium text-[#E5E7EB]">{log.actor}</span>
                              <span className="text-[#6B7280] mx-1.5">·</span>
                              <span className="text-[#9CA3AF]">{log.message}</span>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <span className="text-[11px] text-[#6B7280] tabular-nums whitespace-nowrap">
                                {formatRelativeDate(log.createdAt)}
                              </span>
                              <button
                                type="button"
                                aria-label="Delete log entry"
                                onClick={() => setConfirmDeleteLogId(log.id)}
                                className="p-1 rounded-md text-[#6B7280] hover:text-red-300 hover:bg-red-500/10 transition-colors"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </section>
                </div>
              )}

              {/* SETTINGS TAB */}
              {tab === 'settings' && settingsDraft && (
                <div className="grid lg:grid-cols-12 gap-6 items-start">
                  <form
                    onSubmit={handleSaveSettings}
                    className="lg:col-span-7 rounded-xl bg-[#12151C] border border-white/8 p-6 space-y-5"
                  >
                    <div>
                      <h2 className="font-display text-lg font-semibold text-[#F2F4F7]">
                        Vault Personalization
                      </h2>
                      <p className="text-xs text-[#9CA3AF] mt-0.5">
                        Customize branding, session length, and weekly passcode reminder timing.
                      </p>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-[#CBD2DC] mb-1.5">Vault Name</label>
                      <input
                        type="text"
                        required
                        minLength={2}
                        maxLength={60}
                        value={settingsDraft.vaultName}
                        onChange={(e) =>
                          setSettingsDraft({ ...settingsDraft, vaultName: e.target.value })
                        }
                        className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B0D11] border border-white/10 text-sm text-[#F2F4F7] focus:outline-none focus:border-[#CFA35B]"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-[#CBD2DC] mb-1.5">
                        Welcome Subtitle
                      </label>
                      <input
                        type="text"
                        maxLength={220}
                        value={settingsDraft.welcomeSubtitle}
                        onChange={(e) =>
                          setSettingsDraft({ ...settingsDraft, welcomeSubtitle: e.target.value })
                        }
                        className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B0D11] border border-white/10 text-sm text-[#F2F4F7] focus:outline-none focus:border-[#CFA35B]"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-[#CBD2DC] mb-1.5">
                        Signup Identity Notice
                      </label>
                      <textarea
                        rows={3}
                        maxLength={320}
                        value={settingsDraft.signupNotice}
                        onChange={(e) =>
                          setSettingsDraft({ ...settingsDraft, signupNotice: e.target.value })
                        }
                        className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B0D11] border border-white/10 text-sm text-[#F2F4F7] focus:outline-none focus:border-[#CFA35B] resize-none"
                      />
                    </div>

                    <div className="grid sm:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-medium text-[#CBD2DC] mb-1.5">
                          Login Session Length (days)
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={30}
                          value={settingsDraft.defaultSessionDays}
                          onChange={(e) =>
                            setSettingsDraft({
                              ...settingsDraft,
                              defaultSessionDays: Number(e.target.value) || 7,
                            })
                          }
                          className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B0D11] border border-white/10 text-sm text-[#F2F4F7] tabular-nums focus:outline-none focus:border-[#CFA35B]"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-[#CBD2DC] mb-1.5">
                          Password Check-in Every (days)
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={30}
                          value={settingsDraft.reminderIntervalDays}
                          onChange={(e) =>
                            setSettingsDraft({
                              ...settingsDraft,
                              reminderIntervalDays: Number(e.target.value) || 7,
                            })
                          }
                          className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B0D11] border border-white/10 text-sm text-[#F2F4F7] tabular-nums focus:outline-none focus:border-[#CFA35B]"
                        />
                      </div>
                    </div>

                    <div className="flex items-center justify-between pt-2">
                      <div>
                        <div className="text-xs font-medium text-[#E5E7EB]">
                          Allow “Not VIP? Sign up” Requests
                        </div>
                        <div className="text-[11px] text-[#6B7280]">
                          Let visitors submit real identity requests for your review.
                        </div>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={settingsDraft.allowSignups}
                        onClick={() =>
                          setSettingsDraft({
                            ...settingsDraft,
                            allowSignups: !settingsDraft.allowSignups,
                          })
                        }
                        className={`w-11 h-6 rounded-full p-0.5 transition-colors shrink-0 ${
                          settingsDraft.allowSignups ? 'bg-[#CFA35B]' : 'bg-[#2A3140]'
                        }`}
                      >
                        <div
                          className={`w-5 h-5 rounded-full bg-white transition-transform ${
                            settingsDraft.allowSignups ? 'translate-x-5' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </div>

                    <div className="pt-2 border-t border-white/8 flex justify-end">
                      <button
                        type="submit"
                        disabled={savingSettings}
                        className="px-5 py-2.5 rounded-lg bg-[#CFA35B] text-[#0B0D11] text-sm font-semibold hover:bg-[#DFB772] disabled:opacity-50"
                      >
                        {savingSettings ? 'Saving...' : 'Save Settings'}
                      </button>
                    </div>
                  </form>

                  <div className="lg:col-span-5 space-y-5">
                    <div className="rounded-xl bg-[#12151C] border border-white/8 p-6 space-y-3">
                      <div className="flex items-center gap-2.5">
                        <Lock className="w-4 h-4 text-[#CFA35B]" />
                        <h3 className="text-sm font-semibold text-[#F2F4F7]">Server-Locked Owner Admin</h3>
                      </div>
                      <p className="text-xs text-[#9CA3AF] leading-relaxed">
                        Admin ownership is permanently locked to the first verified Google account that signed in. Other Google accounts cannot claim admin access.
                      </p>
                      <div className="px-3.5 py-2.5 rounded-lg bg-[#0B0D11] border border-white/8 text-xs font-mono text-[#E5E7EB] break-all">
                        {data.admin.email}
                      </div>
                      <div className="text-[11px] text-[#6B7280] tabular-nums">
                        Locked {formatRelativeDate(data.admin.lockedAt)}
                      </div>
                      <div className="pt-2 flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setProfileTab('password');
                            setProfileOpen(true);
                          }}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0B0D11] border border-white/10 text-xs font-medium text-[#E5E7EB] hover:border-[#CFA35B]/40"
                        >
                          <KeyRound className="w-3.5 h-3.5 text-[#CFA35B]" />
                          {data.admin.hasPasscode ? 'Change Admin Passcode' : 'Set Optional Passcode'}
                        </button>
                        <button
                          type="button"
                          disabled={syncingCloud}
                          onClick={() => void handleSyncSnapshot()}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0B0D11] border border-white/10 text-xs font-medium text-[#E5E7EB] hover:border-[#CFA35B]/40 disabled:opacity-50"
                        >
                          <CloudUpload className="w-3.5 h-3.5 text-[#CFA35B]" />
                          {syncingCloud ? 'Syncing...' : 'Sync Cloud Backup'}
                        </button>
                      </div>
                    </div>

                    {/* TMDB API Integration Card */}
                    <form
                      onSubmit={handleSaveTmdbKey}
                      className="rounded-xl bg-[#12151C] border border-white/8 p-6 space-y-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                          <Film className="w-4 h-4 text-[#CFA35B]" />
                          <h3 className="text-sm font-semibold text-[#F2F4F7]">TMDB API Key</h3>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${
                            data.settings.tmdbConfigured
                              ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                              : 'bg-white/5 text-[#9CA3AF] border border-white/10'
                          }`}
                        >
                          {data.settings.tmdbConfigured
                            ? `Connected ${data.settings.tmdbKeyHint || ''}`
                            : 'Not set'}
                        </span>
                      </div>
                      <p className="text-xs text-[#9CA3AF] leading-relaxed">
                        Paste your free TMDB <strong className="text-[#E5E7EB]">v3 API Key</strong> or <strong className="text-[#E5E7EB]">v4 Read Access Token</strong> to search movies &amp; web series and auto-fill posters, genres, ratings, and seasons. Stored securely on the server only — never sent to users.
                      </p>
                      <input
                        type="password"
                        value={tmdbKeyInput}
                        onChange={(e) => setTmdbKeyInput(e.target.value)}
                        placeholder={
                          data.settings.tmdbConfigured
                            ? 'Enter new key to replace current...'
                            : 'Paste TMDB API Key or Bearer Token'
                        }
                        className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B0D11] border border-white/10 text-xs font-mono text-[#F2F4F7] placeholder:text-[#4B5563] focus:outline-none focus:border-[#CFA35B]"
                      />
                      <div className="flex items-center justify-between gap-2 pt-1">
                        {data.settings.tmdbConfigured ? (
                          <button
                            type="button"
                            disabled={savingTmdb}
                            onClick={() => void handleClearTmdbKey()}
                            className="px-3 py-2 rounded-lg text-xs text-red-300 hover:bg-red-500/10 disabled:opacity-50"
                          >
                            Remove Key
                          </button>
                        ) : (
                          <span />
                        )}
                        <button
                          type="submit"
                          disabled={savingTmdb || !tmdbKeyInput.trim()}
                          className="px-4 py-2 rounded-lg bg-[#CFA35B] text-[#0B0D11] text-xs font-semibold hover:bg-[#DFB772] disabled:opacity-50"
                        >
                          {savingTmdb ? 'Saving...' : 'Save TMDB Key'}
                        </button>
                      </div>
                    </form>
                  </div>
                </div>
              )}
            </>
          )}
        </main>
      </div>

      {/* Create / Edit VIP User Modal */}
      {userModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setUserModalOpen(false);
          }}
        >
          <div className="w-full max-w-md bg-[#12151C] border border-white/10 rounded-xl shadow-2xl overflow-hidden">
            <div className="px-6 py-4 border-b border-white/8 flex items-center justify-between">
              <h2 className="font-display text-base font-semibold text-[#F2F4F7]">
                {editingUser ? `Edit ${editingUser.name}` : 'Create VIP User'}
              </h2>
              <button
                type="button"
                onClick={() => setUserModalOpen(false)}
                className="p-1.5 text-[#9CA3AF] hover:text-[#F2F4F7]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveUser} className="p-6 space-y-4">
              {uError && (
                <div className="px-3.5 py-2.5 rounded-lg bg-red-500/10 border border-red-500/25 text-xs text-red-200">
                  {uError}
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-[#CBD2DC] mb-1.5">Display Name</label>
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={80}
                  value={uName}
                  onChange={(e) => setUName(e.target.value)}
                  placeholder="Member name"
                  className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B0D11] border border-white/10 text-sm text-[#F2F4F7] focus:outline-none focus:border-[#CFA35B]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#CBD2DC] mb-1.5">
                  {editingUser ? 'New Passcode (leave blank to keep current)' : 'VIP Access Passcode'}
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    required={!editingUser}
                    minLength={editingUser ? 0 : 4}
                    maxLength={100}
                    value={uPasscode}
                    onChange={(e) => setUPasscode(e.target.value)}
                    placeholder={editingUser ? 'Optional reset' : 'Enter unique passcode'}
                    className="flex-1 px-3.5 py-2.5 rounded-lg bg-[#0B0D11] border border-white/10 text-sm font-mono text-[#F2F4F7] focus:outline-none focus:border-[#CFA35B]"
                  />
                  <button
                    type="button"
                    onClick={() => setUPasscode(generatePasscode())}
                    title="Generate passcode"
                    className="p-2.5 rounded-lg bg-[#0B0D11] border border-white/10 text-[#CFA35B] hover:border-[#CFA35B]/50"
                  >
                    <RefreshCw className="w-4 h-4" />
                  </button>
                  {uPasscode && (
                    <button
                      type="button"
                      onClick={() => copyText(uPasscode, 'Passcode')}
                      title="Copy passcode"
                      className="p-2.5 rounded-lg bg-[#0B0D11] border border-white/10 text-[#E5E7EB] hover:border-white/25"
                    >
                      <Copy className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#CBD2DC] mb-1.5">
                  Real Identity Note <span className="text-[#6B7280]">(email / phone / handle)</span>
                </label>
                <input
                  type="text"
                  maxLength={140}
                  value={uIdentity}
                  onChange={(e) => setUIdentity(e.target.value)}
                  placeholder="How you verified this person"
                  className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B0D11] border border-white/10 text-sm text-[#F2F4F7] focus:outline-none focus:border-[#CFA35B]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#CBD2DC] mb-1.5">
                  Description <span className="text-[#6B7280]">(optional)</span>
                </label>
                <input
                  type="text"
                  maxLength={160}
                  value={uGreeting}
                  onChange={(e) => setUGreeting(e.target.value)}
                  placeholder="Short bio or note (user can set Public/Private)"
                  className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B0D11] border border-white/10 text-sm text-[#F2F4F7] focus:outline-none focus:border-[#CFA35B]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#CBD2DC] mb-2">Profile Color</label>
                <div className="flex items-center gap-2">
                  {AVATAR_COLORS.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      onClick={() => setUColor(hex)}
                      className={`w-7 h-7 rounded-lg ${
                        uColor === hex ? 'ring-2 ring-white ring-offset-2 ring-offset-[#12151C]' : 'opacity-75'
                      }`}
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                </div>
              </div>

              {/* Profile Pic Upload / Default + Separate Exclusive Pics & Outer Frames */}
              <div className="space-y-3 p-3.5 rounded-xl bg-[#0B0D11] border border-white/8">
                <div className="flex items-center gap-3">
                  <AvatarDisplay
                    src={uAvatarUrl}
                    html={uAvatarHtml}
                    frameHtml={uAvatarFrameHtml}
                    name={uName || 'VIP'}
                    color={uColor}
                    className="w-12 h-12 ring-1 ring-white/10"
                    textClassName="text-sm"
                    roundedClass="rounded-xl"
                  />
                  <div className="flex-1 min-w-0 space-y-1.5">
                    <div className="text-xs font-medium text-[#CBD2DC]">Profile Picture</div>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        ref={uAvatarFileRef}
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        className="hidden"
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          e.target.value = '';
                          if (!file) return;
                          setUAvatarUploading(true);
                          try {
                            const url = await compressAvatarImage(file, 256, 0.82);
                            setUAvatarUrl(url);
                            setUAvatarHtml('');
                          } catch (err) {
                            setUError(err instanceof Error ? err.message : 'Could not process image.');
                          } finally {
                            setUAvatarUploading(false);
                          }
                        }}
                      />
                      <button
                        type="button"
                        disabled={uAvatarUploading}
                        onClick={() => uAvatarFileRef.current?.click()}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#161B25] border border-white/12 text-[11px] font-medium text-[#E5E7EB] hover:border-[#CFA35B]/50 disabled:opacity-50"
                      >
                        <Upload className="w-3 h-3 text-[#CFA35B]" />
                        {uAvatarUploading ? 'Resizing...' : 'Upload Pic'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setUAvatarUrl('');
                          setUAvatarHtml('');
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-[#161B25] border border-white/10 text-[11px] text-[#9CA3AF] hover:text-[#F2F4F7]"
                      >
                        Default Pic
                      </button>
                    </div>
                  </div>
                </div>

                {data?.avatars && data.avatars.some((a) => a.kind !== 'frame') && (
                  <div className="pt-2 border-t border-white/8 space-y-1.5">
                    <div className="text-[11px] text-[#9CA3AF]">Exclusive Profile Pics</div>
                    <div className="flex flex-wrap gap-2">
                      {data.avatars
                        .filter((a) => a.kind !== 'frame')
                        .map((av) => {
                          const selected =
                            uAvatarUrl === av.imageUrl &&
                            (uAvatarHtml || '') === (av.customHtml || '');
                          return (
                            <button
                              key={av.id}
                              type="button"
                              title={av.label}
                              onClick={() => {
                                setUAvatarUrl(av.imageUrl);
                                setUAvatarHtml(av.customHtml || '');
                              }}
                              className={`w-10 h-10 rounded-lg overflow-hidden border transition-all flex items-center justify-center bg-[#12151C] ${
                                selected
                                  ? 'border-[#CFA35B] ring-2 ring-[#CFA35B]/60'
                                  : 'border-white/10 hover:border-white/30'
                              }`}
                            >
                              <AvatarDisplay
                                src={av.imageUrl}
                                html={av.customHtml}
                                name={av.label}
                                className="w-full h-full"
                                roundedClass="rounded-lg"
                              />
                            </button>
                          );
                        })}
                    </div>
                  </div>
                )}

                {data?.avatars && data.avatars.some((a) => a.kind === 'frame') && (
                  <div className="pt-2 border-t border-white/8 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] text-[#9CA3AF]">Exclusive Outer Frames</span>
                      {uAvatarFrameHtml && (
                        <button
                          type="button"
                          onClick={() => setUAvatarFrameHtml('')}
                          className="text-[10px] text-red-300 hover:underline"
                        >
                          Remove frame
                        </button>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => setUAvatarFrameHtml('')}
                        className={`w-10 h-10 rounded-lg border text-[10px] font-medium flex items-center justify-center bg-[#12151C] ${
                          !uAvatarFrameHtml
                            ? 'border-[#CFA35B] text-[#CFA35B]'
                            : 'border-white/10 text-[#6B7280] hover:border-white/30'
                        }`}
                      >
                        None
                      </button>
                      {data.avatars
                        .filter((a) => a.kind === 'frame')
                        .map((fr) => {
                          const selected = (uAvatarFrameHtml || '') === (fr.customHtml || '');
                          return (
                            <button
                              key={fr.id}
                              type="button"
                              title={fr.label}
                              onClick={() => setUAvatarFrameHtml(fr.customHtml || '')}
                              className={`w-10 h-10 rounded-lg overflow-hidden border transition-all flex items-center justify-center bg-[#12151C] ${
                                selected
                                  ? 'border-[#CFA35B] ring-2 ring-[#CFA35B]/60'
                                  : 'border-white/10 hover:border-white/30'
                              }`}
                            >
                              <AvatarDisplay
                                frameOnly
                                frameHtml={fr.customHtml}
                                name={fr.label}
                                className="w-full h-full"
                                roundedClass="rounded-lg"
                              />
                            </button>
                          );
                        })}
                    </div>
                  </div>
                )}
              </div>

              <div className="pt-2 flex justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setUserModalOpen(false)}
                  className="px-4 py-2 text-xs text-[#9CA3AF] hover:text-[#F2F4F7]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={uSaving}
                  className="px-5 py-2.5 rounded-lg bg-[#CFA35B] text-[#0B0D11] text-xs font-semibold hover:bg-[#DFB772] disabled:opacity-50"
                >
                  {uSaving ? 'Saving...' : editingUser ? 'Save User' : 'Create User'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Approve Signup Request Modal */}
      {approveTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setApproveTarget(null);
          }}
        >
          <div className="w-full max-w-md bg-[#12151C] border border-white/10 rounded-xl shadow-2xl overflow-hidden">
            <div className="px-6 py-4 border-b border-white/8 flex items-center justify-between">
              <h2 className="font-display text-base font-semibold text-[#F2F4F7]">Approve VIP Request</h2>
              <button
                type="button"
                onClick={() => setApproveTarget(null)}
                className="p-1.5 text-[#9CA3AF] hover:text-[#F2F4F7]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleApproveRequest} className="p-6 space-y-4">
              <div className="px-3.5 py-2.5 rounded-lg bg-[#0B0D11] border border-white/8 text-xs text-[#CBD2DC]">
                <div className="font-medium text-[#F2F4F7]">{approveTarget.realName}</div>
                <div className="text-[#9CA3AF] mt-0.5">{approveTarget.contact}</div>
              </div>
              {approveError && (
                <div className="px-3.5 py-2.5 rounded-lg bg-red-500/10 border border-red-500/25 text-xs text-red-200">
                  {approveError}
                </div>
              )}
              <div>
                <label className="block text-xs font-medium text-[#CBD2DC] mb-1.5">Display Name</label>
                <input
                  type="text"
                  required
                  value={approveName}
                  onChange={(e) => setApproveName(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B0D11] border border-white/10 text-sm text-[#F2F4F7] focus:outline-none focus:border-[#CFA35B]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#CBD2DC] mb-1.5">Assign Passcode</label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    required
                    minLength={4}
                    value={approvePasscode}
                    onChange={(e) => setApprovePasscode(e.target.value)}
                    className="flex-1 px-3.5 py-2.5 rounded-lg bg-[#0B0D11] border border-white/10 text-sm font-mono text-[#F2F4F7] focus:outline-none focus:border-[#CFA35B]"
                  />
                  <button
                    type="button"
                    onClick={() => setApprovePasscode(generatePasscode())}
                    className="p-2.5 rounded-lg bg-[#0B0D11] border border-white/10 text-[#CFA35B]"
                  >
                    <RefreshCw className="w-4 h-4" />
                  </button>
                </div>
              </div>
              <div className="pt-2 flex justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setApproveTarget(null)}
                  className="px-4 py-2 text-xs text-[#9CA3AF]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={approveBusy}
                  className="px-5 py-2.5 rounded-lg bg-[#CFA35B] text-[#0B0D11] text-xs font-semibold hover:bg-[#DFB772] disabled:opacity-50"
                >
                  {approveBusy ? 'Approving...' : 'Approve & Copy Passcode'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {fileModalOpen && (
        <FileEditorModal
          editingFile={editingFile}
          initialFileType={fileModalInitialType}
          tmdbConfigured={Boolean(data?.settings.tmdbConfigured)}
          onOpenSettings={() => {
            setSelectedUserId(null);
            setTab('settings');
          }}
          onClose={() => {
            setFileModalOpen(false);
            setEditingFile(null);
          }}
          onSaved={loadDashboard}
        />
      )}

      {/* Confirm Delete File Modal */}
      {confirmDeleteFile && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-xs p-4"
          role="alertdialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget && !deletingFile) setConfirmDeleteFile(null);
          }}
        >
          <div className="w-full max-w-sm rounded-2xl bg-[#161B25] border border-white/15 p-5 shadow-2xl space-y-4">
            <div className="space-y-1.5">
              <h3 className="font-display text-base font-semibold text-[#F2F4F7]">
                Delete {confirmDeleteFile.fileType === 'movie' ? 'Movie' : confirmDeleteFile.fileType === 'series' ? 'Series' : 'APK'}?
              </h3>
              <p className="text-xs text-[#9CA3AF] leading-relaxed">
                Are you sure you want to permanently delete{' '}
                <strong className="text-[#F2F4F7]">“{confirmDeleteFile.name}”</strong>? This removes it for all users and cannot be undone.
              </p>
            </div>
            <div className="flex items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={deletingFile}
                onClick={() => setConfirmDeleteFile(null)}
                className="px-4 py-2 rounded-lg bg-[#0B0D11] border border-white/12 text-xs font-medium text-[#E5E7EB] hover:border-white/25 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingFile}
                onClick={() => void handleDeleteFile(confirmDeleteFile)}
                className="px-4 py-2 rounded-lg bg-red-500/90 hover:bg-red-500 text-white text-xs font-semibold disabled:opacity-50"
              >
                {deletingFile ? 'Deleting...' : 'Delete File'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Delete Activity Log Modal */}
      {confirmDeleteLogId && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-xs p-4"
          role="alertdialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget && !deletingLog) setConfirmDeleteLogId(null);
          }}
        >
          <div className="w-full max-w-sm rounded-2xl bg-[#161B25] border border-white/15 p-5 shadow-2xl space-y-4">
            <div className="space-y-1.5">
              <h3 className="font-display text-base font-semibold text-[#F2F4F7]">
                {confirmDeleteLogId === 'ALL' ? 'Clear All Activity Logs?' : 'Delete Log Entry?'}
              </h3>
              <p className="text-xs text-[#9CA3AF] leading-relaxed">
                {confirmDeleteLogId === 'ALL'
                  ? 'This will permanently remove every entry from the Security & Activity Log.'
                  : 'Are you sure you want to delete this Security & Activity Log entry?'}
              </p>
            </div>
            <div className="flex items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={deletingLog}
                onClick={() => setConfirmDeleteLogId(null)}
                className="px-4 py-2 rounded-lg bg-[#0B0D11] border border-white/12 text-xs font-medium text-[#E5E7EB] hover:border-white/25 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingLog}
                onClick={() => void handleConfirmDeleteLog()}
                className="px-4 py-2 rounded-lg bg-red-500/90 hover:bg-red-500 text-white text-xs font-semibold disabled:opacity-50"
              >
                {deletingLog
                  ? 'Deleting...'
                  : confirmDeleteLogId === 'ALL'
                    ? 'Clear All'
                    : 'Delete Entry'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Delete Notification Modal */}
      {confirmDeleteNotif && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-xs p-4"
          role="alertdialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setConfirmDeleteNotif(null);
          }}
        >
          <div className="w-full max-w-sm rounded-2xl bg-[#161B25] border border-white/15 p-5 shadow-2xl space-y-4">
            <div className="space-y-1.5">
              <h3 className="font-display text-base font-semibold text-[#F2F4F7]">Delete Notification?</h3>
              <p className="text-xs text-[#9CA3AF]">
                Permanently remove <strong className="text-[#F2F4F7]">“{confirmDeleteNotif.title}”</strong> for all users?
              </p>
            </div>
            <div className="flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setConfirmDeleteNotif(null)}
                className="px-4 py-2 rounded-lg bg-[#0B0D11] border border-white/12 text-xs font-medium text-[#E5E7EB]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDeleteNotif()}
                className="px-4 py-2 rounded-lg bg-red-500/90 hover:bg-red-500 text-white text-xs font-semibold"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Delete Member Request Modal */}
      {confirmDeleteMemberReq && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-xs p-4"
          role="alertdialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setConfirmDeleteMemberReq(null);
          }}
        >
          <div className="w-full max-w-sm rounded-2xl bg-[#161B25] border border-white/15 p-5 shadow-2xl space-y-4">
            <div className="space-y-1.5">
              <h3 className="font-display text-base font-semibold text-[#F2F4F7]">Delete Request?</h3>
              <p className="text-xs text-[#9CA3AF]">
                Remove the request from <strong className="text-[#F2F4F7]">@{confirmDeleteMemberReq.username}</strong>?
              </p>
            </div>
            <div className="flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setConfirmDeleteMemberReq(null)}
                className="px-4 py-2 rounded-lg bg-[#0B0D11] border border-white/12 text-xs font-medium text-[#E5E7EB]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDeleteMemberReq()}
                className="px-4 py-2 rounded-lg bg-red-500/90 hover:bg-red-500 text-white text-xs font-semibold"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {profileOpen && (
        <ProfileSettingsModal
          session={session}
          initialTab={profileTab}
          onClose={() => setProfileOpen(false)}
          onUpdated={async () => {
            await Promise.all([onSessionRefresh(), loadDashboard()]);
          }}
          onLogout={onLogout}
        />
      )}
    </div>
  );
}
