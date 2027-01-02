import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent, ReactNode, TouchEvent } from 'react';
import {
  Check,
  CornerUpLeft,
  Download,
  Image as ImageIcon,
  Info,
  Lock,
  LogOut,
  Plus,
  Send,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import { downloadChatImage, loadChatCache, saveMessageListCache } from '../lib/chatUtils';
import { compressChatImage } from '../lib/image';
import type { GroupMemberSummary, GroupMessageItem, GroupSummary, SessionInfo } from '../types';
import { GroupAvatar } from './GroupAvatar';

const DEFAULT_EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🔥'];
const MORE_EMOJIS = [
  '😍', '🥰', '😘', '😎', '🤩', '🥳', '😁', '😄',
  '😅', '🤣', '😭', '😤', '🤯', '😱', '🤔', '🫡',
  '👏', '🙏', '💯', '✨', '🎉', '💥', '⭐', '💎',
  '🤝', '👀', '💀', '🙈', '😴', '🫶', '💪', '⚡',
  '🌹', '🍿', '🎬', '🎮', '📱', '👑', '🏆', '✅',
  '❌', '❓', '😇', '😏', '😌', '🤫', '😬', '🤗',
];

function formatMsgTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function getMessagesSignature(list: GroupMessageItem[]): string {
  return list
    .map((m) => `${m.id}:${JSON.stringify(m.reactions || {})}`)
    .join('|');
}

function renderTextWithMentions(
  text: string,
  validCodes: Set<string>,
  isMine: boolean
): ReactNode {
  const parts = text.split(/(\s+)/);
  return parts.map((part, idx) => {
    if (/^@all$/i.test(part)) {
      return (
        <span
          key={idx}
          className={`px-1 rounded font-semibold ${
            isMine ? 'bg-black/20 text-[#0B0D11]' : 'bg-[#CFA35B]/25 text-[#FDE68A]'
          }`}
        >
          {part}
        </span>
      );
    }
    if (part.startsWith('@') && part.length > 1) {
      const code = part.slice(1).replace(/[.,!?]+$/, '').toLowerCase();
      if (validCodes.has(code)) {
        return (
          <span
            key={idx}
            className={`px-1 rounded font-semibold font-mono ${
              isMine ? 'bg-black/20 text-[#0B0D11]' : 'bg-sky-500/25 text-sky-200'
            }`}
          >
            {part}
          </span>
        );
      }
    }
    return <span key={idx}>{part}</span>;
  });
}

interface GroupChatModalProps {
  session: SessionInfo;
  group: GroupSummary;
  onClose: () => void;
  onMessagesRead?: () => void;
  onLeftGroup?: () => void;
  onGroupsChanged?: () => void;
}

export function GroupChatModal({
  session,
  group,
  onClose,
  onMessagesRead,
  onLeftGroup,
  onGroupsChanged,
}: GroupChatModalProps) {
  const cacheKey = `vault_grp_cache_${session.userId}_${group.id}`;
  const [messages, setMessages] = useState<GroupMessageItem[]>(
    () => loadChatCache<GroupMessageItem[]>(cacheKey) || []
  );
  const [loading, setLoading] = useState(() => (loadChatCache<GroupMessageItem[]>(cacheKey)?.length ?? 0) === 0);
  const [error, setError] = useState('');
  const [text, setText] = useState('');
  const [pendingImage, setPendingImage] = useState('');
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [sending, setSending] = useState(false);

  const [replyTo, setReplyTo] = useState<GroupMessageItem | null>(null);
  const [activeEmojiMsgId, setActiveEmojiMsgId] = useState<string | null>(null);
  const [showMoreEmojis, setShowMoreEmojis] = useState(false);
  const [lightboxImg, setLightboxImg] = useState('');

  // Header action modals
  const [infoOpen, setInfoOpen] = useState(false);
  const [deleteMenuOpen, setDeleteMenuOpen] = useState(false);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedMsgIds, setSelectedMsgIds] = useState<string[]>([]);
  const [deleting, setDeleting] = useState(false);

  // Group profile / members sheet
  const [profileOpen, setProfileOpen] = useState(false);
  const [leaveConfirm, setLeaveConfirm] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [friendStatusMsg, setFriendStatusMsg] = useState('');
  const [pendingFriendMap, setPendingFriendMap] = useState<Record<string, 'outgoing' | 'friends'>>({});

  // Swipe-to-reply state
  const [swipeId, setSwipeId] = useState<string | null>(null);
  const [swipeOffset, setSwipeOffset] = useState(0);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);

  const endRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const initialScrollDoneRef = useRef(false);
  const lastSigRef = useRef('');
  const onMessagesReadRef = useRef(onMessagesRead);

  useEffect(() => {
    onMessagesReadRef.current = onMessagesRead;
  }, [onMessagesRead]);

  const validTempCodes = useMemo(
    () => new Set(group.members.map((m) => m.tempId.toLowerCase())),
    [group.members]
  );

  // Show @mention quick bar when user types '@' near the end of input
  const mentionSuggestions = useMemo(() => {
    const match = text.match(/(?:^|\s)@([a-zA-Z0-9]*)$/);
    if (!match) return [];
    const q = match[1].toLowerCase();
    const list: { code: string; label: string; sub: string }[] = [];
    if ('all'.startsWith(q)) {
      list.push({ code: 'all', label: '@all', sub: 'Notify everyone' });
    }
    for (const m of group.members) {
      if (m.isMe) continue;
      if (m.tempId.toLowerCase().startsWith(q) || m.maskedName.toLowerCase().startsWith(q)) {
        list.push({ code: m.tempId, label: `@${m.tempId}`, sub: m.maskedName });
      }
    }
    return list.slice(0, 6);
  }, [group.members, text]);

  function insertMention(code: string) {
    setText((prev) => prev.replace(/@([a-zA-Z0-9]*)$/, `@${code} `));
    inputRef.current?.focus();
  }

  const loadMessages = useCallback(async (silent = false) => {
    try {
      const res = await api.getGroupMessages(group.id);
      const nextSig = getMessagesSignature(res.messages);
      if (!silent || nextSig !== lastSigRef.current) {
        lastSigRef.current = nextSig;
        setMessages(res.messages);
        saveMessageListCache(cacheKey, res.messages);
      }
      setError('');
      if (!silent) onMessagesReadRef.current?.();
    } catch (err) {
      if (!silent) setError(err instanceof Error ? err.message : 'Could not load group chat.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [group.id, cacheKey]);

  useEffect(() => {
    initialScrollDoneRef.current = false;
    const cached = loadChatCache<GroupMessageItem[]>(cacheKey) || [];
    setMessages(cached);
    lastSigRef.current = getMessagesSignature(cached);
    setLoading(cached.length === 0);
    void loadMessages(false);
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadMessages(true);
      }
    }, 4500);
    return () => window.clearInterval(timer);
  }, [cacheKey, loadMessages]);

  useEffect(() => {
    if (messages.length > 0 && !initialScrollDoneRef.current) {
      initialScrollDoneRef.current = true;
      endRef.current?.scrollIntoView({ behavior: 'auto' });
    }
  }, [messages]);

  async function handlePhotoPick(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    setUploadingPhoto(true);
    try {
      const dataUrl = await compressChatImage(file, 760, 0.78);
      setPendingImage(dataUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not process photo.');
    } finally {
      setUploadingPhoto(false);
    }
  }

  async function handleSend(e: FormEvent) {
    e.preventDefault();
    if (!text.trim() && !pendingImage) return;
    setSending(true);
    setError('');
    try {
      const res = await api.sendGroupMessage(group.id, {
        text: text.trim(),
        imageUrl: pendingImage || undefined,
        replyToId: replyTo?.id,
      });
      setMessages((prev) => {
        const next = [...prev, res.message];
        lastSigRef.current = getMessagesSignature(next);
        saveMessageListCache(cacheKey, next);
        return next;
      });
      setText('');
      setPendingImage('');
      setReplyTo(null);
      setTimeout(() => endRef.current?.scrollIntoView({ behavior: 'smooth' }), 60);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send message.');
    } finally {
      setSending(false);
    }
  }

  async function handleReact(msgId: string, emoji: string) {
    setActiveEmojiMsgId(null);
    setShowMoreEmojis(false);
    try {
      const res = await api.reactGroupMessage(group.id, msgId, emoji);
      setMessages((prev) => {
        const next = prev.map((m) => (m.id === msgId ? res.message : m));
        lastSigRef.current = getMessagesSignature(next);
        saveMessageListCache(cacheKey, next);
        return next;
      });
    } catch {
      // Non-blocking
    }
  }

  async function handleDeleteAllForMe() {
    setDeleting(true);
    try {
      await api.deleteGroupMessages(group.id, { mode: 'all' });
      setMessages([]);
      lastSigRef.current = '';
      saveMessageListCache(cacheKey, []);
      setDeleteMenuOpen(false);
      setSelectMode(false);
      setSelectedMsgIds([]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete messages.');
    } finally {
      setDeleting(false);
    }
  }

  async function handleDeleteSelectedForMe() {
    if (selectedMsgIds.length === 0) return;
    setDeleting(true);
    try {
      await api.deleteGroupMessages(group.id, { mode: 'selected', messageIds: selectedMsgIds });
      const removeSet = new Set(selectedMsgIds);
      setMessages((prev) => {
        const next = prev.filter((m) => !removeSet.has(m.id));
        lastSigRef.current = getMessagesSignature(next);
        saveMessageListCache(cacheKey, next);
        return next;
      });
      setSelectMode(false);
      setSelectedMsgIds([]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete selected messages.');
    } finally {
      setDeleting(false);
    }
  }

  async function handleAddFriendFromGroup(member: GroupMemberSummary) {
    setFriendStatusMsg('');
    try {
      if (member.relation === 'incoming' && member.friendshipId) {
        await api.respondFriendRequest(member.friendshipId, 'accept');
        setPendingFriendMap((prev) => ({ ...prev, [member.userId]: 'friends' }));
        setFriendStatusMsg(`You are now friends with @${member.tempId}!`);
      } else {
        await api.sendFriendRequest(member.userId);
        setPendingFriendMap((prev) => ({ ...prev, [member.userId]: 'outgoing' }));
        setFriendStatusMsg(`Friend request sent to @${member.tempId}!`);
      }
      onGroupsChanged?.();
    } catch (err) {
      setFriendStatusMsg(err instanceof Error ? err.message : 'Could not send request.');
    }
  }

  async function handleLeaveGroup() {
    setLeaving(true);
    try {
      await api.leaveGroup(group.id);
      try {
        window.localStorage.removeItem(cacheKey);
      } catch {
        // ignore
      }
      setLeaveConfirm(false);
      setProfileOpen(false);
      onLeftGroup?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not leave group.');
    } finally {
      setLeaving(false);
    }
  }

  function toggleSelectMsg(id: string) {
    setSelectedMsgIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  function handleTouchStart(msgId: string, e: TouchEvent) {
    if (selectMode) return;
    const t = e.touches[0];
    touchStartRef.current = { x: t.clientX, y: t.clientY };
    setSwipeId(msgId);
    setSwipeOffset(0);
  }

  function handleTouchMove(msgId: string, e: TouchEvent) {
    if (selectMode || !touchStartRef.current || swipeId !== msgId) return;
    const t = e.touches[0];
    const dx = t.clientX - touchStartRef.current.x;
    const dy = Math.abs(t.clientY - touchStartRef.current.y);
    if (dy > 32) {
      setSwipeOffset(0);
      return;
    }
    if (dx > 0) setSwipeOffset(Math.min(68, dx));
  }

  function handleTouchEnd(msg: GroupMessageItem) {
    if (swipeId === msg.id && swipeOffset >= 44) {
      setReplyTo(msg);
      setActiveEmojiMsgId(null);
    }
    touchStartRef.current = null;
    setSwipeId(null);
    setSwipeOffset(0);
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-xs p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Group chat ${group.name}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full sm:max-w-lg h-full sm:h-[82vh] bg-[#0F1218] sm:border border-white/12 sm:rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-3.5 py-2.5 bg-[#12151C] border-b border-white/8 flex items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setProfileOpen(true)}
            aria-label={`View ${group.name} info`}
            className="flex items-center gap-2.5 min-w-0 text-left rounded-xl p-1 -m-1 hover:bg-white/5 transition-colors flex-1"
          >
            <GroupAvatar
              src={group.avatarUrl}
              name={group.name}
              collage={group.collageAvatars}
              className="w-10 h-10"
              roundedClass="rounded-xl"
            />
            <div className="min-w-0">
              <div className="text-sm font-semibold text-[#F2F4F7] truncate">{group.name}</div>
              <div className="text-[11px] text-[#9CA3AF] flex items-center gap-1.5 truncate">
                <span>{group.memberCount} members</span>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-0.5 text-emerald-300/90">
                  <Lock className="w-2.5 h-2.5" />
                  Masked
                </span>
              </div>
            </div>
          </button>

          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={() => setDeleteMenuOpen(true)}
              aria-label="Delete messages"
              title="Delete messages"
              className="p-2 rounded-lg text-[#9CA3AF] hover:text-red-300 hover:bg-red-500/10"
            >
              <Trash2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setInfoOpen(true)}
              aria-label="Chat tips"
              title="Chat tips"
              className="p-2 rounded-lg text-[#9CA3AF] hover:text-[#CFA35B] hover:bg-white/6"
            >
              <Info className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close chat"
              className="p-2 rounded-lg text-[#9CA3AF] hover:text-[#F2F4F7] hover:bg-white/6"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Messages Area */}
        <div
          className="flex-1 overflow-y-auto px-3.5 py-4 space-y-3"
          onClick={() => {
            if (activeEmojiMsgId) {
              setActiveEmojiMsgId(null);
              setShowMoreEmojis(false);
            }
          }}
        >
          {loading ? (
            <div className="text-center py-12 text-xs text-[#9CA3AF]">Loading group messages...</div>
          ) : messages.length === 0 ? (
            <div className="text-center py-12 space-y-2">
              <Lock className="w-6 h-6 text-[#CFA35B] mx-auto opacity-80" />
              <div className="text-sm font-medium text-[#CBD2DC]">Welcome to {group.name}</div>
              <p className="text-[11px] text-[#6B7280] max-w-xs mx-auto">
                Identities are masked inside this group. Type <span className="text-[#CFA35B]">@all</span> to mention everyone, or <span className="text-sky-300">@Re1</span> style codes for specific members.
              </p>
            </div>
          ) : (
            messages.map((m) => {
              const isMine = m.senderId === session.userId;
              const isSwiping = swipeId === m.id && swipeOffset > 0;
              const showPicker = activeEmojiMsgId === m.id && !selectMode;
              const isSelected = selectedMsgIds.includes(m.id);
              const reactionEntries = Object.entries(m.reactions || {}).filter(
                ([, users]) => Array.isArray(users) && users.length > 0
              );

              return (
                <div
                  key={m.id}
                  className={`flex flex-col ${isMine ? 'items-end' : 'items-start'} relative`}
                >
                  {showPicker && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className={`mb-1.5 z-20 rounded-2xl bg-[#1A202C] border border-white/15 shadow-2xl p-1.5 ${
                        showMoreEmojis ? 'w-[260px]' : ''
                      }`}
                    >
                      <div className="flex items-center gap-0.5">
                        {DEFAULT_EMOJIS.map((em) => (
                          <button
                            key={em}
                            type="button"
                            onClick={() => void handleReact(m.id, em)}
                            className="w-8 h-8 rounded-xl hover:bg-white/10 text-base flex items-center justify-center transition-transform active:scale-125"
                          >
                            {em}
                          </button>
                        ))}
                        <button
                          type="button"
                          onClick={() => setShowMoreEmojis((v) => !v)}
                          aria-label="More emojis"
                          className={`w-8 h-8 rounded-xl flex items-center justify-center transition-colors ${
                            showMoreEmojis
                              ? 'bg-[#CFA35B] text-[#0B0D11]'
                              : 'bg-white/8 text-[#E5E7EB] hover:bg-white/15'
                          }`}
                        >
                          <Plus className="w-4 h-4" />
                        </button>
                      </div>
                      {showMoreEmojis && (
                        <div className="mt-1.5 pt-1.5 border-t border-white/10 grid grid-cols-6 gap-0.5 max-h-40 overflow-y-auto">
                          {MORE_EMOJIS.map((em) => (
                            <button
                              key={em}
                              type="button"
                              onClick={() => void handleReact(m.id, em)}
                              className="w-9 h-9 rounded-lg hover:bg-white/10 text-base flex items-center justify-center"
                            >
                              {em}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  <div
                    className={`relative flex items-center gap-1.5 max-w-[88%] ${
                      isMine ? 'flex-row-reverse' : 'flex-row'
                    }`}
                    onTouchStart={(e) => handleTouchStart(m.id, e)}
                    onTouchMove={(e) => handleTouchMove(m.id, e)}
                    onTouchEnd={() => handleTouchEnd(m)}
                    style={{
                      transform: isSwiping ? `translateX(${swipeOffset}px)` : undefined,
                      transition: isSwiping ? 'none' : 'transform 160ms ease-out',
                    }}
                  >
                    {selectMode && (
                      <button
                        type="button"
                        onClick={() => toggleSelectMsg(m.id)}
                        aria-label="Select message"
                        className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 ${
                          isSelected
                            ? 'bg-red-500 border-red-400 text-white'
                            : 'border-white/30 bg-[#12151C]'
                        }`}
                      >
                        {isSelected && <Check className="w-3 h-3" />}
                      </button>
                    )}

                    {isSwiping && swipeOffset > 14 && (
                      <div className="absolute -left-7 top-1/2 -translate-y-1/2 text-[#CFA35B]">
                        <CornerUpLeft className="w-4 h-4" />
                      </div>
                    )}

                    <div
                      role="button"
                      tabIndex={0}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (selectMode) {
                          toggleSelectMsg(m.id);
                          return;
                        }
                        setActiveEmojiMsgId(showPicker ? null : m.id);
                        setShowMoreEmojis(false);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          if (selectMode) toggleSelectMsg(m.id);
                          else setActiveEmojiMsgId(showPicker ? null : m.id);
                        }
                      }}
                      className={`rounded-2xl px-3.5 py-2 space-y-1 cursor-pointer select-none ${
                        isSelected ? 'ring-2 ring-red-400' : ''
                      } ${
                        isMine
                          ? 'bg-[#CFA35B] text-[#0B0D11] rounded-br-sm'
                          : 'bg-[#191E29] text-[#F2F4F7] border border-white/8 rounded-bl-sm'
                      }`}
                    >
                      {!isMine && (
                        <div className="flex items-center gap-1.5 text-[10px]">
                          <span
                            className="font-semibold"
                            style={{ color: m.senderAvatarColor || '#93C5FD' }}
                          >
                            {m.senderMaskedName}
                          </span>
                          <span className="px-1 py-0 rounded bg-white/8 font-mono text-[9px] text-[#CFA35B]">
                            @{m.senderTempId}
                          </span>
                        </div>
                      )}

                      {m.replyToId && (m.replyToText || m.replyToHasImage) && (
                        <div
                          className={`rounded-lg px-2.5 py-1.5 text-[11px] border-l-2 ${
                            isMine
                              ? 'bg-black/15 border-black/50 text-[#0B0D11]/85'
                              : 'bg-white/6 border-[#CFA35B] text-[#CBD2DC]'
                          }`}
                        >
                          <div className="font-semibold text-[10px] truncate">
                            {m.replyToSenderLabel || 'Reply'}
                          </div>
                          <div className="truncate max-w-[200px]">
                            {m.replyToText || (m.replyToHasImage ? '📷 Photo' : '')}
                          </div>
                        </div>
                      )}

                      {m.imageUrl && (
                        <img
                          src={m.imageUrl}
                          alt="Shared photo"
                          onClick={(e) => {
                            if (selectMode) return;
                            e.stopPropagation();
                            setLightboxImg(m.imageUrl);
                          }}
                          className="rounded-xl max-w-[220px] max-h-[260px] object-cover cursor-zoom-in block"
                        />
                      )}

                      {m.text && (
                        <p className="text-[13px] leading-relaxed whitespace-pre-wrap break-words">
                          {renderTextWithMentions(m.text, validTempCodes, isMine)}
                        </p>
                      )}

                      <div
                        className={`text-[9px] tabular-nums text-right ${
                          isMine ? 'text-[#0B0D11]/65' : 'text-[#6B7280]'
                        }`}
                      >
                        {formatMsgTime(m.createdAt)}
                      </div>
                    </div>

                    {!selectMode && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setReplyTo(m);
                        }}
                        aria-label="Reply"
                        className="p-1.5 rounded-full text-[#6B7280] hover:text-[#CFA35B] hover:bg-white/6 shrink-0"
                      >
                        <CornerUpLeft className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  {reactionEntries.length > 0 && (
                    <div className="flex flex-wrap gap-1 mt-1 px-1">
                      {reactionEntries.map(([em, users]) => {
                        const mine = users.includes(session.userId);
                        return (
                          <button
                            key={em}
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleReact(m.id, em);
                            }}
                            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[11px] border transition-colors ${
                              mine
                                ? 'bg-[#CFA35B]/20 border-[#CFA35B]/60 text-[#FDE68A]'
                                : 'bg-[#161B25] border-white/10 text-[#CBD2DC]'
                            }`}
                          >
                            <span>{em}</span>
                            {users.length > 1 && (
                              <span className="text-[10px] tabular-nums">{users.length}</span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })
          )}
          <div ref={endRef} />
        </div>

        {/* Select-to-Delete Bar OR Composer */}
        {selectMode ? (
          <div className="p-3 bg-[#12151C] border-t border-white/10 flex items-center justify-between gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setSelectMode(false);
                setSelectedMsgIds([]);
              }}
              className="px-3 py-2 rounded-lg text-xs font-medium text-[#CBD2DC] hover:bg-white/6"
            >
              Cancel
            </button>
            <span className="text-xs text-[#9CA3AF] tabular-nums">
              {selectedMsgIds.length} selected
            </span>
            <button
              type="button"
              disabled={deleting || selectedMsgIds.length === 0}
              onClick={() => void handleDeleteSelectedForMe()}
              className="px-3.5 py-2 rounded-lg bg-red-500 text-white text-xs font-semibold hover:bg-red-400 disabled:opacity-45"
            >
              {deleting ? 'Deleting...' : `Delete (${selectedMsgIds.length})`}
            </button>
          </div>
        ) : (
          <div className="p-3 bg-[#12151C] border-t border-white/8 space-y-2 shrink-0">
            {error && (
              <div className="px-3 py-1.5 rounded-lg bg-red-500/10 border border-red-500/25 text-[11px] text-red-200">
                {error}
              </div>
            )}

            {mentionSuggestions.length > 0 && (
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                {mentionSuggestions.map((s) => (
                  <button
                    key={s.code}
                    type="button"
                    onClick={() => insertMention(s.code)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#1A202C] border border-white/12 hover:border-[#CFA35B]/60 text-[11px] whitespace-nowrap shrink-0"
                  >
                    <span className="font-mono font-semibold text-[#CFA35B]">{s.label}</span>
                    <span className="text-[#9CA3AF] text-[10px]">{s.sub}</span>
                  </button>
                ))}
              </div>
            )}

            {replyTo && (
              <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#0B0D11] border-l-2 border-[#CFA35B] text-[11px]">
                <div className="min-w-0">
                  <div className="text-[#CFA35B] font-semibold">
                    Replying to {replyTo.senderId === session.userId ? 'yourself' : `@${replyTo.senderTempId}`}
                  </div>
                  <div className="text-[#9CA3AF] truncate">
                    {replyTo.text || (replyTo.imageUrl ? '📷 Photo' : '')}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setReplyTo(null)}
                  className="p-1 text-[#9CA3AF] hover:text-[#F2F4F7]"
                  aria-label="Cancel reply"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {pendingImage && (
              <div className="relative inline-block">
                <img
                  src={pendingImage}
                  alt="Upload preview"
                  className="h-20 w-auto rounded-lg border border-white/15 object-cover"
                />
                <button
                  type="button"
                  onClick={() => setPendingImage('')}
                  className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-black/85 border border-white/25 text-white flex items-center justify-center"
                  aria-label="Remove photo"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            )}

            <form onSubmit={handleSend} className="flex items-center gap-2">
              <input
                ref={fileRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(e) => void handlePhotoPick(e)}
                className="hidden"
              />
              <button
                type="button"
                disabled={uploadingPhoto}
                onClick={() => fileRef.current?.click()}
                aria-label="Send photo"
                className="w-10 h-10 rounded-xl bg-[#0B0D11] border border-white/10 text-[#CFA35B] hover:border-[#CFA35B]/50 flex items-center justify-center shrink-0 disabled:opacity-50"
              >
                <ImageIcon className="w-4 h-4" />
              </button>
              <input
                ref={inputRef}
                type="text"
                value={text}
                onChange={(e) => setText(e.target.value)}
                maxLength={2000}
                placeholder={uploadingPhoto ? 'Compressing photo...' : 'Message (@all or @Re1)...'}
                className="flex-1 min-w-0 px-3.5 py-2.5 rounded-xl bg-[#0B0D11] border border-white/10 text-sm text-[#F2F4F7] placeholder:text-[#6B7280] focus:outline-none focus:border-[#CFA35B]"
              />
              <button
                type="submit"
                disabled={sending || uploadingPhoto || (!text.trim() && !pendingImage)}
                aria-label="Send message"
                className="w-10 h-10 rounded-xl bg-[#CFA35B] text-[#0B0D11] hover:bg-[#DFB772] flex items-center justify-center shrink-0 disabled:opacity-45"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>
          </div>
        )}
      </div>

      {/* Photo Lightbox with Download button next to X */}
      {lightboxImg && (
        <div
          className="fixed inset-0 z-[60] bg-black/95 flex items-center justify-center p-4"
          onClick={() => setLightboxImg('')}
        >
          <div
            className="absolute top-4 right-4 flex items-center gap-2"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => downloadChatImage(lightboxImg, group.name.replace(/\s+/g, '-').toLowerCase())}
              aria-label="Download image"
              title="Download image"
              className="p-2 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center gap-1.5 px-3 text-xs font-medium"
            >
              <Download className="w-4 h-4" />
              Download
            </button>
            <button
              type="button"
              onClick={() => setLightboxImg('')}
              aria-label="Close photo"
              className="p-2 rounded-full bg-white/15 hover:bg-white/25 text-white"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
          <img
            src={lightboxImg}
            alt="Full photo"
            className="max-w-full max-h-[88vh] rounded-xl object-contain"
          />
        </div>
      )}

      {/* Chat Info / Tips Modal */}
      {infoOpen && (
        <div
          className="fixed inset-0 z-[60] bg-black/75 flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setInfoOpen(false);
          }}
        >
          <div className="w-full max-w-xs rounded-2xl bg-[#141821] border border-white/12 p-5 space-y-3 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#F2F4F7] flex items-center gap-1.5">
                <Info className="w-4 h-4 text-[#CFA35B]" />
                Group Chat Tips
              </h3>
              <button
                type="button"
                onClick={() => setInfoOpen(false)}
                className="p-1 rounded-lg text-[#9CA3AF] hover:text-[#F2F4F7]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <ul className="text-xs text-[#CBD2DC] space-y-2 leading-relaxed">
              <li>• <strong>Slide right</strong> on any message to reply (or tap the reply arrow).</li>
              <li>• <strong>Tap a message</strong> to react with emojis (tap <strong>+</strong> for more).</li>
              <li>• <strong>Tap an image</strong> to open it, then click <strong>Download</strong> near the top <strong>X</strong> button to save it.</li>
              <li>• Type <strong className="text-[#CFA35B]">@all</strong> to mention everyone, or <strong className="text-sky-300">@Re1</strong> style temp codes to mention a specific member.</li>
              <li>• Names &amp; @usernames are masked inside groups for privacy.</li>
            </ul>
          </div>
        </div>
      )}

      {/* Delete Options Modal (Delete for me only) */}
      {deleteMenuOpen && (
        <div
          className="fixed inset-0 z-[60] bg-black/75 flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setDeleteMenuOpen(false);
          }}
        >
          <div className="w-full max-w-xs rounded-2xl bg-[#141821] border border-white/12 p-5 space-y-3 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#F2F4F7]">Delete Messages</h3>
              <button
                type="button"
                onClick={() => setDeleteMenuOpen(false)}
                className="p-1 rounded-lg text-[#9CA3AF] hover:text-[#F2F4F7]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-[11px] text-[#9CA3AF]">
              Deleted messages are removed <strong>only for you</strong> — other members keep their copy.
            </p>
            <div className="flex flex-col gap-2">
              <button
                type="button"
                onClick={() => {
                  setDeleteMenuOpen(false);
                  setSelectMode(true);
                  setSelectedMsgIds([]);
                }}
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B0D11] border border-white/12 text-xs font-medium text-[#E5E7EB] hover:border-[#CFA35B]/50"
              >
                Select to Delete
              </button>
              <button
                type="button"
                disabled={deleting || messages.length === 0}
                onClick={() => void handleDeleteAllForMe()}
                className="w-full px-3.5 py-2.5 rounded-lg bg-red-500/90 text-white text-xs font-semibold hover:bg-red-500 disabled:opacity-45"
              >
                {deleting ? 'Clearing...' : 'Delete All (For Me)'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Group Profile Details + Masked Members List (Add Friend & Leave Group, NO Block) */}
      {profileOpen && (
        <div
          className="fixed inset-0 z-[60] bg-black/80 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setProfileOpen(false);
              setLeaveConfirm(false);
            }
          }}
        >
          <div className="w-full max-w-sm max-h-[86vh] overflow-y-auto rounded-2xl bg-[#141821] border border-white/12 shadow-2xl">
            <div className="relative h-16 bg-gradient-to-r from-[#1F2633] via-[#262018] to-[#1A1F2B]">
              <button
                type="button"
                onClick={() => {
                  setProfileOpen(false);
                  setLeaveConfirm(false);
                }}
                aria-label="Close group profile"
                className="absolute top-2.5 right-2.5 p-1.5 rounded-full bg-black/50 text-[#E5E7EB] hover:bg-black/75"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="px-5 pb-5 -mt-10 space-y-4">
              <div className="flex flex-col items-center text-center space-y-1.5">
                <GroupAvatar
                  src={group.avatarUrl}
                  name={group.name}
                  collage={group.collageAvatars}
                  className="w-20 h-20 ring-4 ring-[#141821]"
                  roundedClass="rounded-2xl"
                />
                <h3 className="font-display text-lg font-semibold text-[#F2F4F7]">{group.name}</h3>
                <div className="text-[11px] text-[#9CA3AF]">
                  {group.memberCount} members · Masked privacy mode
                </div>
              </div>

              {group.description && (
                <div className="rounded-xl bg-[#0B0D11] border border-white/8 p-3 space-y-1">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-[#6B7280]">
                    Description
                  </div>
                  <p className="text-xs text-[#CBD2DC] leading-relaxed">{group.description}</p>
                </div>
              )}

              {friendStatusMsg && (
                <div className="px-3 py-2 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-[11px] text-emerald-200">
                  {friendStatusMsg}
                </div>
              )}

              <div className="space-y-2">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-[#6B7280]">
                  Members ({group.members.length})
                </div>
                <div className="space-y-1.5 max-h-56 overflow-y-auto pr-0.5">
                  {group.members.map((m) => {
                    const effectiveRel = pendingFriendMap[m.userId] || m.relation;
                    return (
                      <div
                        key={m.userId}
                        className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#0B0D11] border border-white/8"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="relative shrink-0">
                            <div
                              className="w-9 h-9 rounded-lg flex items-center justify-center text-xs font-bold text-[#0B0D11]"
                              style={{ backgroundColor: m.avatarColor || '#CFA35B' }}
                            >
                              {m.maskedName.slice(0, 1).toUpperCase()}
                            </div>
                            <span
                              className={`w-2.5 h-2.5 rounded-full border-2 border-[#0B0D11] absolute -bottom-0.5 -right-0.5 ${
                                m.isOnline ? 'bg-emerald-400' : 'bg-[#4B5563]'
                              }`}
                            />
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 text-xs font-semibold text-[#F2F4F7]">
                              <span className="truncate">{m.maskedName}</span>
                              <span className="px-1.5 py-0 rounded bg-[#1A202C] border border-white/10 font-mono text-[10px] text-[#CFA35B] shrink-0">
                                {m.tempId}
                              </span>
                            </div>
                            <div className="text-[10px] font-mono text-[#9CA3AF] truncate">
                              {m.maskedUsername}
                              {m.isMe ? ' · You' : ''}
                              {m.isCreator ? ' · Admin' : ''}
                            </div>
                          </div>
                        </div>

                        {m.isMe ? null : effectiveRel === 'friends' ? (
                          <span className="text-[10px] font-medium text-emerald-300 px-2 py-1 rounded-md bg-emerald-500/10 shrink-0">
                            Friends
                          </span>
                        ) : effectiveRel === 'outgoing' ? (
                          <span className="text-[10px] font-medium text-amber-200 px-2 py-1 rounded-md bg-amber-500/10 shrink-0">
                            Pending
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void handleAddFriendFromGroup(m)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#CFA35B] text-[#0B0D11] text-[10px] font-semibold hover:bg-[#DFB772] shrink-0"
                          >
                            <UserPlus className="w-3 h-3" />
                            {effectiveRel === 'incoming' ? 'Accept' : 'Add Friend'}
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {leaveConfirm ? (
                <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 space-y-2.5">
                  <p className="text-xs text-red-100">
                    Leave <strong>{group.name}</strong>? You will need a new invite to rejoin.
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={leaving}
                      onClick={() => void handleLeaveGroup()}
                      className="flex-1 py-2 rounded-lg bg-red-500 text-white text-xs font-semibold hover:bg-red-400 disabled:opacity-50"
                    >
                      {leaving ? 'Leaving...' : 'Confirm Leave'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setLeaveConfirm(false)}
                      className="px-3.5 py-2 rounded-lg bg-[#0B0D11] text-xs text-[#CBD2DC]"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setLeaveConfirm(true)}
                  className="w-full py-2.5 rounded-xl bg-red-500/10 border border-red-500/25 hover:bg-red-500/20 text-red-300 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Leave Group
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
