import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { Check, Copy, Eye, EyeOff, Globe, KeyRound, Lock, LogOut, Trash2, Upload, User, X } from 'lucide-react';
import { api, formatRemainingTime, getInitials } from '../lib/api';
import { compressAvatarImage } from '../lib/image';
import type { AvatarItem, SessionInfo } from '../types';
import { VerifiedBadge } from './VerifiedBadge';
import { AvatarDisplay } from './AvatarDisplay';

const ACCENT_OPTIONS = ['#CFA35B', '#5B8FB9', '#6B9E78', '#A67C6D', '#8C7BAE', '#5A9B9B'];

type PendingAvatarConfirm =
  | { kind: 'exclusive'; targetUrl: string; targetHtml: string; label: string }
  | { kind: 'color'; hex: string }
  | { kind: 'upload' }
  | { kind: 'remove' };

interface ProfileSettingsModalProps {
  session: SessionInfo;
  onClose: () => void;
  onUpdated: () => Promise<void>;
  onLogout: () => Promise<void>;
  initialTab?: 'profile' | 'password';
}

export function ProfileSettingsModal({
  session,
  onClose,
  onUpdated,
  onLogout,
  initialTab = 'profile',
}: ProfileSettingsModalProps) {
  const [tab, setTab] = useState<'profile' | 'password'>(initialTab);
  const [name, setName] = useState(session.name);
  const [greetingNote, setGreetingNote] = useState(session.greetingNote || '');
  const [descriptionPublic, setDescriptionPublic] = useState(session.descriptionPublic !== false);
  const [avatarColor, setAvatarColor] = useState(session.avatarColor || '#CFA35B');
  const [avatarUrl, setAvatarUrl] = useState(session.avatarUrl || '');
  const [avatarHtml, setAvatarHtml] = useState(session.avatarHtml || '');
  const [avatarFrameHtml, setAvatarFrameHtml] = useState(session.avatarFrameHtml || '');
  const [savedAvatars, setSavedAvatars] = useState<string[]>(
    Array.isArray(session.savedAvatars) ? session.savedAvatars : []
  );
  const [avatars, setAvatars] = useState<AvatarItem[]>([]);
  const [loadingAvatars, setLoadingAvatars] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<PendingAvatarConfirm | null>(null);
  const [copiedId, setCopiedId] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  useEffect(() => {
    if (session.role !== 'user') return;
    let active = true;
    setLoadingAvatars(true);
    api
      .getAvatars()
      .then((res) => {
        if (active) setAvatars(res.avatars);
      })
      .catch(() => {
        // Gallery is optional; user can still upload their own
      })
      .finally(() => {
        if (active) setLoadingAvatars(false);
      });
    return () => {
      active = false;
    };
  }, [session.role]);

  const exclusivePics = avatars.filter((a) => a.kind !== 'frame');
  const outerFrames = avatars.filter((a) => a.kind === 'frame');

  const isExclusivePic = (url: string, html: string) =>
    exclusivePics.some((a) => a.imageUrl === url && (a.customHtml || '') === (html || ''));

  const hasCustomUploadedPic =
    session.role === 'user' &&
    !loadingAvatars &&
    Boolean(avatarUrl) &&
    !avatarHtml &&
    !isExclusivePic(avatarUrl, avatarHtml);

  function addCurrentToSavedList(url: string) {
    if (!url || isExclusivePic(url, '')) return;
    setSavedAvatars((prev) => [url, ...prev.filter((u) => u !== url)].slice(0, 6));
  }

  function removeFromSavedList(url: string) {
    setSavedAvatars((prev) => prev.filter((u) => u !== url));
  }

  async function handleAvatarUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    setSuccess('');
    setUploadingAvatar(true);
    try {
      const dataUrl = await compressAvatarImage(file, 256, 0.82);
      setAvatarUrl(dataUrl);
      setAvatarHtml('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not process image.');
    } finally {
      setUploadingAvatar(false);
    }
  }

  function handleSelectExclusivePic(av: AvatarItem) {
    if (avatarUrl === av.imageUrl && (avatarHtml || '') === (av.customHtml || '')) return;
    if (hasCustomUploadedPic) {
      setPendingConfirm({
        kind: 'exclusive',
        targetUrl: av.imageUrl,
        targetHtml: av.customHtml || '',
        label: av.label,
      });
      return;
    }
    setAvatarUrl(av.imageUrl);
    setAvatarHtml(av.customHtml || '');
  }

  function handleSelectColor(hex: string) {
    if (hasCustomUploadedPic) {
      setPendingConfirm({ kind: 'color', hex });
      return;
    }
    setAvatarColor(hex);
  }

  function handleUploadButtonClick() {
    if (hasCustomUploadedPic) {
      setPendingConfirm({ kind: 'upload' });
      return;
    }
    fileInputRef.current?.click();
  }

  function handleRemoveButtonClick() {
    if (hasCustomUploadedPic) {
      setPendingConfirm({ kind: 'remove' });
      return;
    }
    setAvatarUrl('');
    setAvatarHtml('');
  }

  async function handleSaveProfile(e: FormEvent) {
    e.preventDefault();
    setError('');
    setSuccess('');
    setSaving(true);
    try {
      await api.updateProfile({
        name: name.trim(),
        greetingNote: session.role === 'user' ? greetingNote.trim() : undefined,
        descriptionPublic: session.role === 'user' ? descriptionPublic : undefined,
        avatarColor: session.role === 'user' ? avatarColor : undefined,
        avatarUrl: session.role === 'user' ? avatarUrl : undefined,
        avatarHtml: session.role === 'user' ? avatarHtml : undefined,
        avatarFrameHtml: session.role === 'user' ? avatarFrameHtml : undefined,
        savedAvatars: session.role === 'user' ? savedAvatars : undefined,
      });
      await onUpdated();
      setSuccess('Profile updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update profile.');
    } finally {
      setSaving(false);
    }
  }

  async function handleChangePassword(e: FormEvent) {
    e.preventDefault();
    setError('');
    setSuccess('');
    if (newPassword.trim().length < 4) {
      setError('New passcode must be at least 4 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('New passcodes do not match.');
      return;
    }
    setSaving(true);
    try {
      await api.changePassword({
        currentPassword: currentPassword.trim(),
        newPassword: newPassword.trim(),
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      await onUpdated();
      setSuccess(
        session.role === 'admin'
          ? 'Admin passcode updated. Remember it for quick login!'
          : 'Your VIP passcode has been changed. Keep it somewhere safe!'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not change passcode.');
    } finally {
      setSaving(false);
    }
  }

  const previewSrc = session.role === 'user' ? avatarUrl : session.picture;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Profile Settings"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="relative w-full max-w-lg max-h-[90vh] overflow-y-auto bg-[#12151C] border border-white/10 rounded-xl shadow-2xl">
        <div className="sticky top-0 z-10 bg-[#12151C] flex items-center justify-between px-6 py-4 border-b border-white/8">
          <div className="flex items-center gap-3 min-w-0">
            <AvatarDisplay
              src={previewSrc}
              html={session.role === 'user' ? avatarHtml : ''}
              frameHtml={session.role === 'user' ? avatarFrameHtml : ''}
              name={name || session.name}
              color={session.role === 'user' ? avatarColor : '#CFA35B'}
              className="w-10 h-10"
              textClassName="text-sm"
              roundedClass="rounded-lg"
            />
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-[#F2F4F7] flex items-center gap-1.5 truncate">
                <span className="truncate">Profile Settings</span>
                {session.role === 'user' && <VerifiedBadge className="w-4 h-4" />}
              </h2>
              <p className="text-xs text-[#9CA3AF] tabular-nums">
                {session.role === 'admin' ? 'Owner' : 'Verified VIP Member'} · {formatRemainingTime(session.sessionExpiresAt)}
              </p>
              {session.username && (
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(`@${session.username}`);
                    setCopiedId(true);
                    setTimeout(() => setCopiedId(false), 1800);
                  }}
                  className="mt-1 inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-[#0B0D11] border border-white/10 hover:border-[#CFA35B]/50 text-[11px] font-mono text-[#CFA35B] transition-colors"
                  title="Copy user ID"
                >
                  <span>@{session.username}</span>
                  {copiedId ? (
                    <Check className="w-3 h-3 text-emerald-300" />
                  ) : (
                    <Copy className="w-3 h-3 text-[#9CA3AF]" />
                  )}
                </button>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="p-2 rounded-lg text-[#9CA3AF] hover:text-[#F2F4F7] hover:bg-white/5 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-6 pt-4">
          <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#0B0D11] border border-white/8">
            <button
              type="button"
              onClick={() => {
                setTab('profile');
                setError('');
                setSuccess('');
              }}
              className={`inline-flex items-center gap-2 px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                tab === 'profile'
                  ? 'bg-[#1C212C] text-[#F2F4F7]'
                  : 'text-[#9CA3AF] hover:text-[#F2F4F7]'
              }`}
            >
              <User className="w-3.5 h-3.5" />
              Profile
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('password');
                setError('');
                setSuccess('');
              }}
              className={`inline-flex items-center gap-2 px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                tab === 'password'
                  ? 'bg-[#1C212C] text-[#F2F4F7]'
                  : 'text-[#9CA3AF] hover:text-[#F2F4F7]'
              }`}
            >
              <KeyRound className="w-3.5 h-3.5" />
              Passcode
            </button>
          </div>
        </div>

        <div className="p-6">
          {error && (
            <div className="mb-4 px-3.5 py-2.5 rounded-lg bg-red-500/10 border border-red-500/25 text-xs text-red-200">
              {error}
            </div>
          )}
          {success && (
            <div className="mb-4 px-3.5 py-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-xs text-emerald-200 flex items-center gap-2">
              <Check className="w-3.5 h-3.5 shrink-0" />
              <span>{success}</span>
            </div>
          )}

          {tab === 'profile' ? (
            <form onSubmit={handleSaveProfile} className="space-y-4">
              {session.role === 'user' && (
                <div className="p-3.5 rounded-xl bg-[#0B0D11] border border-white/8 space-y-3">
                  <div className="flex items-center gap-3.5">
                    <AvatarDisplay
                      src={avatarUrl}
                      html={avatarHtml}
                      frameHtml={avatarFrameHtml}
                      name={name || session.name}
                      color={avatarColor}
                      className="w-14 h-14 ring-1 ring-white/10"
                      textClassName="text-base"
                      roundedClass="rounded-xl"
                    />
                    <div className="flex-1 min-w-0 space-y-2">
                      <div className="text-xs font-medium text-[#CBD2DC]">Profile Picture</div>
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          ref={fileInputRef}
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          onChange={(e) => void handleAvatarUpload(e)}
                          className="hidden"
                        />
                        <button
                          type="button"
                          disabled={uploadingAvatar}
                          onClick={handleUploadButtonClick}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#161B25] border border-white/12 text-xs font-medium text-[#E5E7EB] hover:border-[#CFA35B]/50 disabled:opacity-50"
                        >
                          <Upload className="w-3.5 h-3.5 text-[#CFA35B]" />
                          {uploadingAvatar ? 'Resizing...' : 'Upload My Own'}
                        </button>
                        {(avatarUrl || avatarHtml) && (
                          <button
                            type="button"
                            onClick={handleRemoveButtonClick}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs text-[#9CA3AF] hover:text-red-300 hover:bg-red-500/10"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Remove
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {savedAvatars.length > 0 && (
                    <div className="pt-2 border-t border-white/8 space-y-2">
                      <div className="text-[11px] text-[#9CA3AF]">My Uploaded Pics</div>
                      <div className="flex flex-wrap gap-2">
                        {savedAvatars.map((url, idx) => {
                          const selected = avatarUrl === url && !avatarHtml;
                          return (
                            <div key={`${url.slice(0, 32)}-${idx}`} className="relative group">
                              <button
                                type="button"
                                onClick={() => {
                                  setAvatarUrl(url);
                                  setAvatarHtml('');
                                }}
                                className={`w-12 h-12 rounded-lg overflow-hidden border transition-all ${
                                  selected
                                    ? 'border-[#CFA35B] ring-2 ring-[#CFA35B]/60'
                                    : 'border-white/10 hover:border-white/30'
                                }`}
                              >
                                <img
                                  src={url}
                                  alt="Saved upload"
                                  className="w-full h-full object-cover"
                                />
                              </button>
                              <button
                                type="button"
                                aria-label="Remove saved pic"
                                onClick={() => removeFromSavedList(url)}
                                className="absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-black/85 border border-white/20 text-[#CBD2DC] hover:text-red-300 flex items-center justify-center"
                              >
                                <X className="w-2.5 h-2.5" />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {loadingAvatars ? (
                    <div className="text-[11px] text-[#6B7280]">Loading exclusive profile pics...</div>
                  ) : exclusivePics.length > 0 ? (
                    <div className="pt-2 border-t border-white/8 space-y-2">
                      <div className="text-[11px] text-[#9CA3AF]">Choose Exclusive Profile Pic</div>
                      <div className="grid grid-cols-5 sm:grid-cols-6 gap-2">
                        {exclusivePics.map((av) => {
                          const selected =
                            avatarUrl === av.imageUrl &&
                            (avatarHtml || '') === (av.customHtml || '');
                          return (
                            <button
                              key={av.id}
                              type="button"
                              title={av.label}
                              onClick={() => handleSelectExclusivePic(av)}
                              className={`relative aspect-square rounded-lg overflow-hidden border transition-all flex items-center justify-center bg-[#12151C] ${
                                selected
                                  ? 'border-[#CFA35B] ring-2 ring-[#CFA35B]/60 scale-105'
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
                              {av.customHtml && (
                                <span className="absolute bottom-0.5 right-0.5 px-1 py-0 rounded bg-black/75 text-[8px] font-semibold text-[#CFA35B] leading-tight">
                                  FX
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ) : null}

                  {!loadingAvatars && outerFrames.length > 0 && (
                    <div className="pt-2 border-t border-white/8 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] text-[#9CA3AF]">Choose Outer Frame</span>
                        {avatarFrameHtml && (
                          <button
                            type="button"
                            onClick={() => setAvatarFrameHtml('')}
                            className="text-[10px] text-[#9CA3AF] hover:text-red-300"
                          >
                            Remove frame
                          </button>
                        )}
                      </div>
                      <div className="grid grid-cols-5 sm:grid-cols-6 gap-2">
                        <button
                          type="button"
                          onClick={() => setAvatarFrameHtml('')}
                          title="No Frame"
                          className={`aspect-square rounded-lg border text-[10px] font-medium flex items-center justify-center bg-[#12151C] ${
                            !avatarFrameHtml
                              ? 'border-[#CFA35B] text-[#CFA35B]'
                              : 'border-white/10 text-[#6B7280] hover:border-white/30'
                          }`}
                        >
                          None
                        </button>
                        {outerFrames.map((fr) => {
                          const selected = (avatarFrameHtml || '') === (fr.customHtml || '');
                          return (
                            <button
                              key={fr.id}
                              type="button"
                              title={fr.label}
                              onClick={() => setAvatarFrameHtml(fr.customHtml || '')}
                              className={`relative aspect-square rounded-lg overflow-hidden border transition-all flex items-center justify-center bg-[#12151C] ${
                                selected
                                  ? 'border-[#CFA35B] ring-2 ring-[#CFA35B]/60 scale-105'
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
              )}

              <div>
                <label className="block text-xs font-medium text-[#CBD2DC] mb-1.5">Display Name</label>
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={80}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B0D11] border border-white/10 text-sm text-[#F2F4F7] focus:outline-none focus:border-[#CFA35B]"
                />
              </div>

              {session.role === 'admin' && session.email && (
                <div>
                  <label className="block text-xs font-medium text-[#CBD2DC] mb-1.5">Locked Google Account</label>
                  <div className="px-3.5 py-2.5 rounded-lg bg-[#0B0D11]/60 border border-white/8 text-sm text-[#9CA3AF] font-mono">
                    {session.email}
                  </div>
                </div>
              )}

              {session.role === 'user' && (
                <>
                  <div className="space-y-2">
                    <label className="block text-xs font-medium text-[#CBD2DC]">
                      Description <span className="text-[#6B7280]">(optional)</span>
                    </label>
                    <input
                      type="text"
                      maxLength={160}
                      value={greetingNote}
                      onChange={(e) => setGreetingNote(e.target.value)}
                      placeholder="Write a short bio or note..."
                      className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B0D11] border border-white/10 text-sm text-[#F2F4F7] placeholder:text-[#4B5563] focus:outline-none focus:border-[#CFA35B]"
                    />
                    <div className="flex items-center justify-between gap-3 px-3 py-2 rounded-lg bg-[#0B0D11] border border-white/8">
                      <div className="flex items-center gap-2 min-w-0">
                        {descriptionPublic ? (
                          <Globe className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                        ) : (
                          <Lock className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                        )}
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-[#E5E7EB]">
                            {descriptionPublic ? 'Public Description' : 'Private Description'}
                          </div>
                          <div className="text-[10px] text-[#9CA3AF] truncate">
                            {descriptionPublic
                              ? 'Friends can see this on your chat profile card'
                              : 'Only visible to you'}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={descriptionPublic}
                        aria-label="Toggle public description"
                        onClick={() => setDescriptionPublic((v) => !v)}
                        className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border border-transparent transition-colors ${
                          descriptionPublic ? 'bg-emerald-500' : 'bg-[#2C3342]'
                        }`}
                      >
                        <span
                          className={`pointer-events-none inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
                            descriptionPublic ? 'translate-x-4' : 'translate-x-0.5'
                          }`}
                        />
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-[#CBD2DC] mb-2">Initials Accent Color</label>
                    <div className="flex items-center gap-2.5">
                      {ACCENT_OPTIONS.map((hex) => (
                        <button
                          key={hex}
                          type="button"
                          onClick={() => handleSelectColor(hex)}
                          aria-label={`Select color ${hex}`}
                          className={`w-8 h-8 rounded-lg transition-transform ${
                            avatarColor === hex ? 'ring-2 ring-white ring-offset-2 ring-offset-[#12151C] scale-105' : 'opacity-80 hover:opacity-100'
                          }`}
                          style={{ backgroundColor: hex }}
                        />
                      ))}
                    </div>
                  </div>
                </>
              )}

              <div className="pt-2 flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => {
                    void onLogout();
                  }}
                  className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-[#9CA3AF] hover:text-red-300 rounded-lg hover:bg-red-500/10 transition-colors"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Sign out
                </button>
                <button
                  type="submit"
                  disabled={saving || uploadingAvatar}
                  className="px-5 py-2.5 text-sm font-medium rounded-lg bg-[#CFA35B] text-[#0B0D11] hover:bg-[#DFB772] disabled:opacity-50 transition-colors"
                >
                  {saving ? 'Saving...' : 'Save Profile'}
                </button>
              </div>
            </form>
          ) : (
            <form onSubmit={handleChangePassword} className="space-y-4">
              {session.hasPassword && (
                <div>
                  <label className="block text-xs font-medium text-[#CBD2DC] mb-1.5">Current Passcode</label>
                  <div className="relative">
                    <input
                      type={showPasswords ? 'text' : 'password'}
                      required
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                      placeholder="Enter your current passcode"
                      className="w-full px-3.5 py-2.5 pr-10 rounded-lg bg-[#0B0D11] border border-white/10 text-sm text-[#F2F4F7] placeholder:text-[#4B5563] focus:outline-none focus:border-[#CFA35B]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPasswords((v) => !v)}
                      aria-label={showPasswords ? 'Hide passcode' : 'Show passcode'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-[#9CA3AF] hover:text-[#F2F4F7]"
                    >
                      {showPasswords ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              )}

              {session.role === 'admin' && !session.hasPassword && (
                <p className="text-xs text-[#9CA3AF] leading-relaxed">
                  You currently sign in with Google. Setting an optional master passcode lets you unlock the vault quickly with a password too.
                </p>
              )}

              <div>
                <label className="block text-xs font-medium text-[#CBD2DC] mb-1.5">New Passcode</label>
                <input
                  type={showPasswords ? 'text' : 'password'}
                  required
                  minLength={4}
                  maxLength={100}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Minimum 4 characters"
                  className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B0D11] border border-white/10 text-sm text-[#F2F4F7] placeholder:text-[#4B5563] focus:outline-none focus:border-[#CFA35B]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#CBD2DC] mb-1.5">Confirm New Passcode</label>
                <input
                  type={showPasswords ? 'text' : 'password'}
                  required
                  minLength={4}
                  maxLength={100}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter new passcode"
                  className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B0D11] border border-white/10 text-sm text-[#F2F4F7] placeholder:text-[#4B5563] focus:outline-none focus:border-[#CFA35B]"
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2.5 text-sm font-medium text-[#9CA3AF] hover:text-[#F2F4F7] rounded-lg hover:bg-white/5 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2.5 text-sm font-medium rounded-lg bg-[#CFA35B] text-[#0B0D11] hover:bg-[#DFB772] disabled:opacity-50 transition-colors"
                >
                  {saving ? 'Updating...' : 'Update Passcode'}
                </button>
              </div>
            </form>
          )}
        </div>

        {/* Confirmation popup when replacing/deleting a user's own uploaded profile pic */}
        {pendingConfirm && (
          <div
            className="absolute inset-0 z-30 flex items-center justify-center bg-black/80 backdrop-blur-xs p-5"
            role="alertdialog"
            aria-modal="true"
            onClick={(e) => {
              if (e.target === e.currentTarget) setPendingConfirm(null);
            }}
          >
            <div className="w-full max-w-sm rounded-xl bg-[#161B25] border border-white/15 p-5 shadow-2xl space-y-4">
              <div className="space-y-1.5">
                <h3 className="text-sm font-semibold text-[#F2F4F7]">
                  {pendingConfirm.kind === 'exclusive'
                    ? 'Replace your uploaded profile pic?'
                    : pendingConfirm.kind === 'color'
                      ? 'Use accent color instead of your pic?'
                      : pendingConfirm.kind === 'upload'
                        ? 'Replace your previous uploaded pic?'
                        : 'Delete your uploaded profile pic?'}
                </h3>
                <p className="text-xs text-[#9CA3AF] leading-relaxed">
                  {pendingConfirm.kind === 'exclusive'
                    ? `Do you want to keep your previous uploaded picture, or delete it and switch to "${pendingConfirm.label}"?`
                    : pendingConfirm.kind === 'color'
                      ? 'You currently have an uploaded profile picture. Keep your previous picture (update color behind it) or delete it to show your colored initials?'
                      : pendingConfirm.kind === 'upload'
                        ? 'Do you want to keep your previous uploaded picture, or delete it and upload a new one?'
                        : 'Do you want to keep your previous uploaded picture or delete it and show your initials?'}
                </p>
              </div>
              <div className="flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const action = pendingConfirm;
                    setPendingConfirm(null);
                    addCurrentToSavedList(avatarUrl);
                    if (action.kind === 'exclusive') {
                      setAvatarUrl(action.targetUrl);
                      setAvatarHtml(action.targetHtml);
                    } else if (action.kind === 'color') {
                      setAvatarColor(action.hex);
                    } else if (action.kind === 'upload') {
                      fileInputRef.current?.click();
                    } else {
                      setAvatarUrl('');
                      setAvatarHtml('');
                    }
                  }}
                  className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B0D11] border border-white/12 text-xs font-medium text-[#E5E7EB] hover:border-[#CFA35B]/50"
                >
                  {pendingConfirm.kind === 'upload'
                    ? 'Keep Previous & Upload New'
                    : pendingConfirm.kind === 'color'
                      ? 'Keep Pic & Update Color'
                      : pendingConfirm.kind === 'exclusive'
                        ? 'Keep Previous & Use'
                        : 'Keep in List & Clear'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const action = pendingConfirm;
                    setPendingConfirm(null);
                    removeFromSavedList(avatarUrl);
                    if (action.kind === 'exclusive') {
                      setAvatarUrl(action.targetUrl);
                      setAvatarHtml(action.targetHtml);
                    } else if (action.kind === 'color') {
                      setAvatarColor(action.hex);
                      setAvatarUrl('');
                      setAvatarHtml('');
                    } else if (action.kind === 'upload') {
                      setAvatarUrl('');
                      setAvatarHtml('');
                      fileInputRef.current?.click();
                    } else {
                      setAvatarUrl('');
                      setAvatarHtml('');
                    }
                  }}
                  className="w-full px-3.5 py-2.5 rounded-lg bg-red-500/90 text-white text-xs font-semibold hover:bg-red-500"
                >
                  {pendingConfirm.kind === 'upload'
                    ? 'Delete & Upload New'
                    : pendingConfirm.kind === 'exclusive' || pendingConfirm.kind === 'color'
                      ? 'Delete Previous & Use'
                      : 'Delete Previous Pic'}
                </button>
                <button
                  type="button"
                  onClick={() => setPendingConfirm(null)}
                  className="w-full px-3.5 py-2 rounded-lg text-xs font-medium text-[#9CA3AF] hover:text-[#F2F4F7] hover:bg-white/5"
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
