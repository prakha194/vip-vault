import { useMemo, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { Check, Plus, RotateCcw, Search, Upload, Users, X } from 'lucide-react';
import { api } from '../lib/api';
import { compressAvatarImage } from '../lib/image';
import type { FriendSearchResult, FriendSummary, GroupSummary, SessionInfo } from '../types';
import { AvatarDisplay } from './AvatarDisplay';
import { GroupAvatar } from './GroupAvatar';
import type { GroupCollageItem } from './GroupAvatar';

interface CreateGroupModalProps {
  session: SessionInfo;
  friends: FriendSummary[];
  onClose: () => void;
  onCreated: (group: GroupSummary) => void;
}

export function CreateGroupModal({
  session,
  friends,
  onClose,
  onCreated,
}: CreateGroupModalProps) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<FriendSearchResult[]>([]);
  const [searching, setSearching] = useState(false);

  const [avatarUrl, setAvatarUrl] = useState('');
  const [uploadingPic, setUploadingPic] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const fileRef = useRef<HTMLInputElement>(null);

  const selectedUsersMeta = useMemo(() => {
    const map = new Map<string, GroupCollageItem>();
    for (const f of friends) {
      map.set(f.id, { url: f.avatarUrl || '', color: f.avatarColor || '#CFA35B', name: f.name });
    }
    for (const r of searchResults) {
      if (!map.has(r.id)) {
        map.set(r.id, { url: r.avatarUrl || '', color: r.avatarColor || '#CFA35B', name: r.name });
      }
    }
    return selectedIds
      .map((id) => map.get(id))
      .filter((x): x is GroupCollageItem => Boolean(x));
  }, [friends, searchResults, selectedIds]);

  const liveCollage = useMemo<GroupCollageItem[]>(() => {
    if (selectedUsersMeta.length === 0) return [];
    return [
      {
        url: session.avatarUrl || '',
        color: session.avatarColor || '#CFA35B',
        name: session.name,
      },
      ...selectedUsersMeta,
    ].slice(0, 4);
  }, [selectedUsersMeta, session.avatarColor, session.avatarUrl, session.name]);

  function toggleInvite(userId: string) {
    setSelectedIds((prev) =>
      prev.includes(userId) ? prev.filter((id) => id !== userId) : [...prev, userId]
    );
  }

  async function handleSearch(q: string) {
    setSearchQuery(q);
    const clean = q.trim();
    if (!clean) {
      setSearchResults([]);
      return;
    }
    setSearching(true);
    try {
      const res = await api.searchUsersForFriend(clean);
      setSearchResults(res.results);
    } catch {
      setSearchResults([]);
    } finally {
      setSearching(false);
    }
  }

  async function handlePickPhoto(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    setUploadingPic(true);
    try {
      const dataUrl = await compressAvatarImage(file, 256, 0.82);
      setAvatarUrl(dataUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not process image.');
    } finally {
      setUploadingPic(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (name.trim().length < 2) {
      setError('Group name must be at least 2 characters.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const res = await api.createGroup({
        name: name.trim(),
        description: description.trim(),
        avatarUrl,
        inviteUserIds: selectedIds,
      });
      onCreated(res.group);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create group.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Create Group"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl bg-[#12151C] border border-white/12 shadow-2xl">
        <div className="sticky top-0 z-10 bg-[#12151C]/95 backdrop-blur-md px-5 py-4 border-b border-white/8 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-[#CFA35B]" />
            <h2 className="font-display text-base font-semibold text-[#F2F4F7]">Create Group</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-1.5 rounded-lg text-[#9CA3AF] hover:text-[#F2F4F7] hover:bg-white/6"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {error && (
            <div className="px-3 py-2 rounded-lg bg-red-500/10 border border-red-500/25 text-xs text-red-200">
              {error}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-[#CBD2DC] mb-1.5">Group Name</label>
            <input
              type="text"
              required
              minLength={2}
              maxLength={60}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Weekend Squad"
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#0B0D11] border border-white/10 text-sm text-[#F2F4F7] placeholder:text-[#4B5563] focus:outline-none focus:border-[#CFA35B]"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#CBD2DC] mb-1.5">
              Description <span className="text-[#6B7280]">(optional)</span>
            </label>
            <input
              type="text"
              maxLength={160}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="What is this group about?"
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#0B0D11] border border-white/10 text-sm text-[#F2F4F7] placeholder:text-[#4B5563] focus:outline-none focus:border-[#CFA35B]"
            />
          </div>

          {/* Invite Friends List + @username Search */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-medium text-[#CBD2DC]">Add Friends / Invite</label>
              <span className="text-[11px] text-[#CFA35B] tabular-nums">
                {selectedIds.length} invited
              </span>
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#6B7280] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => void handleSearch(e.target.value)}
                placeholder="Invite by @username or name..."
                className="w-full pl-9 pr-3 py-2 rounded-xl bg-[#0B0D11] border border-white/10 text-xs text-[#F2F4F7] placeholder:text-[#6B7280] focus:outline-none focus:border-[#CFA35B]"
              />
            </div>

            {searchQuery.trim() && (
              <div className="space-y-1.5 max-h-36 overflow-y-auto">
                {searching ? (
                  <div className="text-[11px] text-[#9CA3AF] px-1">Searching...</div>
                ) : searchResults.length === 0 ? (
                  <div className="text-[11px] text-[#6B7280] px-1">No matching members.</div>
                ) : (
                  searchResults.map((u) => {
                    const added = selectedIds.includes(u.id);
                    return (
                      <div
                        key={u.id}
                        className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-[#0B0D11] border border-white/8"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <AvatarDisplay
                            src={u.avatarUrl}
                            html={u.avatarHtml}
                            frameHtml={u.avatarFrameHtml}
                            name={u.name}
                            color={u.avatarColor}
                            className="w-8 h-8"
                            roundedClass="rounded-lg"
                          />
                          <div className="min-w-0">
                            <div className="text-xs font-medium text-[#F2F4F7] truncate">{u.name}</div>
                            <div className="text-[10px] font-mono text-[#CFA35B] truncate">@{u.username}</div>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => toggleInvite(u.id)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold shrink-0 ${
                            added
                              ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                              : 'bg-[#CFA35B] text-[#0B0D11]'
                          }`}
                        >
                          {added ? <Check className="w-3 h-3" /> : <Plus className="w-3 h-3" />}
                          {added ? 'Added' : 'Add'}
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            )}

            {friends.length > 0 && (
              <div className="space-y-1.5 max-h-44 overflow-y-auto pr-0.5">
                <div className="text-[10px] uppercase tracking-wider text-[#6B7280] font-semibold">
                  Your Friends
                </div>
                {friends.map((fr) => {
                  const added = selectedIds.includes(fr.id);
                  return (
                    <div
                      key={fr.id}
                      className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-[#0B0D11] border border-white/8"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <AvatarDisplay
                          src={fr.avatarUrl}
                          html={fr.avatarHtml}
                          frameHtml={fr.avatarFrameHtml}
                          name={fr.name}
                          color={fr.avatarColor}
                          className="w-8 h-8"
                          roundedClass="rounded-lg"
                        />
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-[#F2F4F7] truncate">{fr.name}</div>
                          <div className="text-[10px] font-mono text-[#9CA3AF] truncate">@{fr.username}</div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => toggleInvite(fr.id)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold shrink-0 ${
                          added
                            ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                            : 'bg-[#1A202C] border border-white/12 text-[#E5E7EB] hover:border-[#CFA35B]/50'
                        }`}
                      >
                        {added ? <Check className="w-3 h-3" /> : <Plus className="w-3 h-3" />}
                        {added ? 'Added' : 'Add'}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
            <p className="text-[10px] text-[#6B7280] leading-relaxed">
              Everyone invited gets a notification in their Bell. Inside groups, names &amp; @usernames are automatically masked (e.g. R****a) with unique temp IDs.
            </p>
          </div>

          {/* Group Profile Pic (at last section, with live collage mix preview) */}
          <div className="p-3.5 rounded-xl bg-[#0B0D11] border border-white/8 space-y-3">
            <div className="flex items-center gap-3.5">
              <GroupAvatar
                src={avatarUrl}
                name={name || 'Group'}
                collage={liveCollage}
                className="w-14 h-14 ring-1 ring-white/12"
                roundedClass="rounded-2xl"
              />
              <div className="flex-1 min-w-0 space-y-1.5">
                <div className="text-xs font-medium text-[#CBD2DC]">Group Profile Pic</div>
                <div className="text-[10px] text-[#9CA3AF]">
                  {avatarUrl
                    ? 'Custom photo selected'
                    : liveCollage.length > 0
                      ? 'Default: live mix of invited friends'
                      : 'Default: plain group icon'}
                </div>
                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={(e) => void handlePickPhoto(e)}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={uploadingPic}
                    onClick={() => fileRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#161B25] border border-white/12 text-[11px] font-medium text-[#E5E7EB] hover:border-[#CFA35B]/50 disabled:opacity-50"
                  >
                    <Upload className="w-3 h-3 text-[#CFA35B]" />
                    {uploadingPic ? 'Resizing...' : 'Choose from Gallery'}
                  </button>
                  {avatarUrl && (
                    <button
                      type="button"
                      onClick={() => setAvatarUrl('')}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] text-[#9CA3AF] hover:text-[#F2F4F7] hover:bg-white/6"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Default
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>

          <div className="pt-1 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg text-xs font-medium text-[#9CA3AF] hover:text-[#F2F4F7] hover:bg-white/5"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || uploadingPic || name.trim().length < 2}
              className="px-5 py-2 rounded-lg bg-[#CFA35B] text-[#0B0D11] text-xs font-semibold hover:bg-[#DFB772] disabled:opacity-50"
            >
              {saving ? 'Creating...' : 'Create Group'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
