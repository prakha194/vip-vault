import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent, TouchEvent } from 'react';
import {
  Check,
  Copy,
  CornerUpLeft,
  Image as ImageIcon,
  Lock,
  Plus,
  Send,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import { compressChatImage } from '../lib/image';
import type { DirectMessageItem, FriendSummary, SessionInfo } from '../types';
import { AvatarDisplay } from './AvatarDisplay';
import { VerifiedBadge } from './VerifiedBadge';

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

function getMessagesSignature(list: DirectMessageItem[]): string {
  return list
    .map((m) => `${m.id}:${m.readAt || ''}:${JSON.stringify(m.reactions || {})}`)
    .join('|');
}

interface FriendChatModalProps {
  session: SessionInfo;
  friend: FriendSummary;
  onClose: () => void;
  onMessagesRead?: () => void;
}

export function FriendChatModal({ session, friend, onClose, onMessagesRead }: FriendChatModalProps) {
  const [messages, setMessages] = useState<DirectMessageItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [text, setText] = useState('');
  const [pendingImage, setPendingImage] = useState('');
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [sending, setSending] = useState(false);

  const [replyTo, setReplyTo] = useState<DirectMessageItem | null>(null);
  const [activeEmojiMsgId, setActiveEmojiMsgId] = useState<string | null>(null);
  const [showMoreEmojis, setShowMoreEmojis] = useState(false);
  const [lightboxImg, setLightboxImg] = useState('');
  const [profileCardOpen, setProfileCardOpen] = useState(false);
  const [copiedFriendId, setCopiedFriendId] = useState(false);

  // Swipe-to-reply state
  const [swipeId, setSwipeId] = useState<string | null>(null);
  const [swipeOffset, setSwipeOffset] = useState(0);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);

  const endRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const initialScrollDoneRef = useRef(false);
  const lastSigRef = useRef('');
  const onMessagesReadRef = useRef(onMessagesRead);

  useEffect(() => {
    onMessagesReadRef.current = onMessagesRead;
  }, [onMessagesRead]);

  const loadMessages = useCallback(async (silent = false) => {
    try {
      const res = await api.getDirectMessages(friend.id);
      const nextSig = getMessagesSignature(res.messages);
      if (!silent || nextSig !== lastSigRef.current) {
        lastSigRef.current = nextSig;
        setMessages(res.messages);
      }
      setError('');
      const hasUnreadIncoming = res.messages.some(
        (m) => m.recipientId === session.userId && !m.readAt
      );
      if (!silent || hasUnreadIncoming) {
        onMessagesReadRef.current?.();
      }
    } catch (err) {
      if (!silent) setError(err instanceof Error ? err.message : 'Could not load chat.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [friend.id, session.userId]);

  useEffect(() => {
    initialScrollDoneRef.current = false;
    lastSigRef.current = '';
    setLoading(true);
    void loadMessages(false);
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadMessages(true);
      }
    }, 4000);
    return () => window.clearInterval(timer);
  }, [loadMessages]);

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
      const res = await api.sendDirectMessage(friend.id, {
        text: text.trim(),
        imageUrl: pendingImage || undefined,
        replyToId: replyTo?.id,
      });
      setMessages((prev) => [...prev, res.message]);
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
      const res = await api.reactDirectMessage(friend.id, msgId, emoji);
      setMessages((prev) => prev.map((m) => (m.id === msgId ? res.message : m)));
    } catch {
      // Non-blocking
    }
  }

  function handleTouchStart(msgId: string, e: TouchEvent) {
    const t = e.touches[0];
    touchStartRef.current = { x: t.clientX, y: t.clientY };
    setSwipeId(msgId);
    setSwipeOffset(0);
  }

  function handleTouchMove(msgId: string, e: TouchEvent) {
    if (!touchStartRef.current || swipeId !== msgId) return;
    const t = e.touches[0];
    const dx = t.clientX - touchStartRef.current.x;
    const dy = Math.abs(t.clientY - touchStartRef.current.y);
    if (dy > 32) {
      setSwipeOffset(0);
      return;
    }
    if (dx > 0) {
      setSwipeOffset(Math.min(68, dx));
    }
  }

  function handleTouchEnd(msg: DirectMessageItem) {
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
      aria-label={`Chat with ${friend.name}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full sm:max-w-lg h-full sm:h-[82vh] bg-[#0F1218] sm:border border-white/12 sm:rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-4 py-3 bg-[#12151C] border-b border-white/8 flex items-center justify-between gap-3 shrink-0">
          <button
            type="button"
            onClick={() => setProfileCardOpen(true)}
            aria-label={`View ${friend.name}'s profile`}
            className="flex items-center gap-3 min-w-0 text-left rounded-xl p-1 -m-1 hover:bg-white/5 transition-colors flex-1"
          >
            <div className="relative shrink-0">
              <AvatarDisplay
                src={friend.avatarUrl}
                html={friend.avatarHtml}
                frameHtml={friend.avatarFrameHtml}
                name={friend.name}
                color={friend.avatarColor}
                className="w-10 h-10"
                textClassName="text-xs"
                roundedClass="rounded-xl"
              />
              <span
                className={`w-2.5 h-2.5 rounded-full border-2 border-[#12151C] absolute -bottom-0.5 -right-0.5 ${
                  friend.isOnline ? 'bg-emerald-400' : 'bg-[#4B5563]'
                }`}
              />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-semibold text-[#F2F4F7] flex items-center gap-1 min-w-0">
                <span className="truncate">{friend.name}</span>
                <VerifiedBadge className="w-3.5 h-3.5" />
              </div>
              <div className="text-[11px] text-[#9CA3AF] flex items-center gap-1.5 truncate">
                <span className="font-mono text-[#CFA35B]">@{friend.username}</span>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-0.5 text-emerald-300/90">
                  <Lock className="w-2.5 h-2.5" />
                  Tap for info
                </span>
              </div>
            </div>
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close chat"
            className="p-2 rounded-lg text-[#9CA3AF] hover:text-[#F2F4F7] hover:bg-white/6 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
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
            <div className="text-center py-12 text-xs text-[#9CA3AF]">Loading secure messages...</div>
          ) : messages.length === 0 ? (
            <div className="text-center py-12 space-y-2">
              <Lock className="w-6 h-6 text-[#CFA35B] mx-auto opacity-80" />
              <div className="text-sm font-medium text-[#CBD2DC]">Say hi to {friend.name}</div>
              <p className="text-[11px] text-[#6B7280] max-w-xs mx-auto">
                Messages are encrypted at rest. Swipe right on any message to reply, or tap a message to react with emoji.
              </p>
            </div>
          ) : (
            messages.map((m) => {
              const isMine = m.senderId === session.userId;
              const isSwiping = swipeId === m.id && swipeOffset > 0;
              const showPicker = activeEmojiMsgId === m.id;
              const reactionEntries = Object.entries(m.reactions || {}).filter(
                ([, users]) => Array.isArray(users) && users.length > 0
              );

              return (
                <div
                  key={m.id}
                  className={`flex flex-col ${isMine ? 'items-end' : 'items-start'} relative`}
                >
                  {/* Reaction Picker Popover */}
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

                  {/* Swipeable Bubble Row */}
                  <div
                    className={`relative flex items-center gap-1.5 max-w-[85%] ${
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
                        setActiveEmojiMsgId(showPicker ? null : m.id);
                        setShowMoreEmojis(false);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          setActiveEmojiMsgId(showPicker ? null : m.id);
                        }
                      }}
                      className={`rounded-2xl px-3.5 py-2 space-y-1.5 cursor-pointer select-none ${
                        isMine
                          ? 'bg-[#CFA35B] text-[#0B0D11] rounded-br-sm'
                          : 'bg-[#191E29] text-[#F2F4F7] border border-white/8 rounded-bl-sm'
                      }`}
                    >
                      {(m.replyToId && (m.replyToText || m.replyToHasImage)) && (
                        <div
                          className={`rounded-lg px-2.5 py-1.5 text-[11px] border-l-2 ${
                            isMine
                              ? 'bg-black/15 border-black/50 text-[#0B0D11]/85'
                              : 'bg-white/6 border-[#CFA35B] text-[#CBD2DC]'
                          }`}
                        >
                          <div className="font-semibold text-[10px] truncate">
                            {m.replyToSenderName || 'Reply'}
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
                            e.stopPropagation();
                            setLightboxImg(m.imageUrl);
                          }}
                          className="rounded-xl max-w-[220px] max-h-[260px] object-cover cursor-zoom-in block"
                        />
                      )}

                      {m.text && (
                        <p className="text-[13px] leading-relaxed whitespace-pre-wrap break-words">
                          {m.text}
                        </p>
                      )}

                      <div
                        className={`text-[9px] tabular-nums text-right ${
                          isMine ? 'text-[#0B0D11]/65' : 'text-[#6B7280]'
                        }`}
                      >
                        {formatMsgTime(m.createdAt)}
                        {isMine && m.readAt ? ' · Read' : ''}
                      </div>
                    </div>

                    {/* Desktop/Quick Reply icon button */}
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
                  </div>

                  {/* Reaction Badges */}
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

        {/* Composer */}
        <div className="p-3 bg-[#12151C] border-t border-white/8 space-y-2 shrink-0">
          {error && (
            <div className="px-3 py-1.5 rounded-lg bg-red-500/10 border border-red-500/25 text-[11px] text-red-200">
              {error}
            </div>
          )}

          {replyTo && (
            <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#0B0D11] border-l-2 border-[#CFA35B] text-[11px]">
              <div className="min-w-0">
                <div className="text-[#CFA35B] font-semibold">
                  Replying to {replyTo.senderId === session.userId ? 'yourself' : friend.name}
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
              type="text"
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={2000}
              placeholder={uploadingPhoto ? 'Compressing photo...' : `Message ${friend.name}...`}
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
      </div>

      {/* Photo Lightbox */}
      {lightboxImg && (
        <div
          className="fixed inset-0 z-[60] bg-black/95 flex items-center justify-center p-4"
          onClick={() => setLightboxImg('')}
        >
          <button
            type="button"
            onClick={() => setLightboxImg('')}
            aria-label="Close photo"
            className="absolute top-4 right-4 p-2 rounded-full bg-white/10 text-white"
          >
            <X className="w-5 h-5" />
          </button>
          <img
            src={lightboxImg}
            alt="Full photo"
            className="max-w-full max-h-[90vh] rounded-xl object-contain"
          />
        </div>
      )}

      {/* Friend Profile Card Modal */}
      {profileCardOpen && (
        <div
          className="fixed inset-0 z-[60] bg-black/80 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`${friend.name}'s profile`}
          onClick={(e) => {
            if (e.target === e.currentTarget) setProfileCardOpen(false);
          }}
        >
          <div className="w-full max-w-xs rounded-2xl bg-[#141821] border border-white/12 shadow-2xl overflow-hidden">
            <div className="relative h-16 bg-gradient-to-r from-[#1F2633] via-[#262018] to-[#1A1F2B]">
              <button
                type="button"
                onClick={() => setProfileCardOpen(false)}
                aria-label="Close profile card"
                className="absolute top-2.5 right-2.5 p-1.5 rounded-full bg-black/50 text-[#E5E7EB] hover:bg-black/75"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="px-5 pb-5 -mt-10 flex flex-col items-center text-center space-y-3">
              <div className="relative">
                <AvatarDisplay
                  src={friend.avatarUrl}
                  html={friend.avatarHtml}
                  frameHtml={friend.avatarFrameHtml}
                  name={friend.name}
                  color={friend.avatarColor}
                  className="w-20 h-20 ring-4 ring-[#141821]"
                  textClassName="text-xl"
                  roundedClass="rounded-2xl"
                />
                <span
                  className={`w-4 h-4 rounded-full border-[3px] border-[#141821] absolute -bottom-0.5 -right-0.5 ${
                    friend.isOnline ? 'bg-emerald-400' : 'bg-[#4B5563]'
                  }`}
                />
              </div>

              <div className="space-y-1 min-w-0 w-full">
                <h3 className="font-display text-lg font-semibold text-[#F2F4F7] flex items-center justify-center gap-1.5">
                  <span className="truncate">{friend.name}</span>
                  <VerifiedBadge className="w-4 h-4" />
                </h3>
                <div className="text-[11px] font-medium text-[#9CA3AF]">
                  {friend.isOnline ? (
                    <span className="text-emerald-400">● Online now</span>
                  ) : (
                    <span>Offline</span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(`@${friend.username}`);
                    setCopiedFriendId(true);
                    setTimeout(() => setCopiedFriendId(false), 1800);
                  }}
                  className="mt-1 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#0B0D11] border border-white/10 hover:border-[#CFA35B]/50 text-xs font-mono text-[#CFA35B] transition-colors"
                >
                  <span>@{friend.username}</span>
                  {copiedFriendId ? (
                    <Check className="w-3.5 h-3.5 text-emerald-300" />
                  ) : (
                    <Copy className="w-3.5 h-3.5 text-[#9CA3AF]" />
                  )}
                </button>
              </div>

              <div className="w-full rounded-xl bg-[#0B0D11] border border-white/8 p-3 text-left space-y-1">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-[#6B7280]">
                  Description
                </div>
                <p className="text-xs text-[#CBD2DC] leading-relaxed break-words">
                  {friend.description?.trim() ? friend.description : (
                    <span className="text-[#6B7280] italic">No public description</span>
                  )}
                </p>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
