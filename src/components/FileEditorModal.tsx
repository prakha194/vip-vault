import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link2, Upload, X } from 'lucide-react';
import { api, formatFileSize } from '../lib/api';
import type { VaultFile } from '../types';
import { AppIcon } from './AppIcon';

const PRESET_ICONS = [
  { label: 'Shield Key', url: '/src/assets/images/apk_icon_utility_1798656199468.jpg' },
  { label: 'Prism Glass', url: '/src/assets/images/apk_icon_media_1798656199598.jpg' },
  { label: 'Orbit Rings', url: '/src/assets/images/apk_icon_network_1798656199115.jpg' },
];

interface FileEditorModalProps {
  editingFile: VaultFile | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

export function FileEditorModal({ editingFile, onClose, onSaved }: FileEditorModalProps) {
  const [name, setName] = useState(editingFile?.name || '');
  const [version, setVersion] = useState(editingFile?.version || '1.0.0');
  const [category, setCategory] = useState(editingFile?.category || 'Utility');
  const [description, setDescription] = useState(editingFile?.description || '');
  const [externalUrl, setExternalUrl] = useState(editingFile?.externalUrl || '');
  const [iconUrl, setIconUrl] = useState(editingFile?.iconUrl || PRESET_ICONS[0].url);
  const [iconFile, setIconFile] = useState<File | null>(null);
  const [iconPreview, setIconPreview] = useState(editingFile?.iconUrl || PRESET_ICONS[0].url);
  const [apkFile, setApkFile] = useState<File | null>(null);
  const [removeDirectFile, setRemoveDirectFile] = useState(false);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  function handleIconPick(file: File | null) {
    setIconFile(file);
    if (file) {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') setIconPreview(reader.result);
      };
      reader.readAsDataURL(file);
    } else {
      setIconPreview(iconUrl);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      const fd = new FormData();
      fd.append('name', name.trim());
      fd.append('version', version.trim() || '1.0.0');
      fd.append('category', category.trim() || 'General');
      fd.append('description', description.trim());
      fd.append('externalUrl', externalUrl.trim());
      fd.append('iconUrl', iconUrl.trim());
      if (removeDirectFile) fd.append('removeDirectFile', 'true');
      if (iconFile) fd.append('iconFile', iconFile);
      if (apkFile) fd.append('apkFile', apkFile);

      if (editingFile) {
        await api.updateFile(editingFile.id, fd);
      } else {
        await api.publishFile(fd);
      }
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save release.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label={editingFile ? 'Edit Release' : 'Upload APK Release'}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-xl bg-[#12151C] border border-white/10 rounded-xl shadow-2xl my-8 overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/8">
          <div>
            <h2 className="font-display text-lg font-semibold text-[#F2F4F7]">
              {editingFile ? 'Edit APK Release' : 'Publish New APK'}
            </h2>
            <p className="text-xs text-[#9CA3AF]">
              Visible to all VIP members by default. Toggle individual users from the ⋮ menu after publishing.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-2 rounded-lg text-[#9CA3AF] hover:text-[#F2F4F7] hover:bg-white/5"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5 max-h-[80vh] overflow-y-auto">
          {error && (
            <div className="px-4 py-2.5 rounded-lg bg-red-500/10 border border-red-500/25 text-xs text-red-200">
              {error}
            </div>
          )}

          {/* Icon Selection / Upload */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-4">
            <AppIcon src={iconPreview} name={name || 'App'} className="w-16 h-16" />
            <div className="flex-1 space-y-2.5">
              <div className="text-xs font-medium text-[#CBD2DC]">App Icon</div>
              <div className="flex flex-wrap items-center gap-2">
                {PRESET_ICONS.map((preset) => (
                  <button
                    key={preset.url}
                    type="button"
                    onClick={() => {
                      setIconFile(null);
                      setIconUrl(preset.url);
                      setIconPreview(preset.url);
                    }}
                    className={`w-9 h-9 rounded-lg overflow-hidden border transition-colors ${
                      !iconFile && iconUrl === preset.url
                        ? 'border-[#CFA35B] ring-1 ring-[#CFA35B]/60'
                        : 'border-white/10 opacity-75 hover:opacity-100'
                    }`}
                    title={preset.label}
                  >
                    <img
                      src={preset.url}
                      alt={preset.label}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  </button>
                ))}
                <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#0B0D11] border border-white/10 text-xs font-medium text-[#E5E7EB] hover:border-[#CFA35B]/50 cursor-pointer transition-colors">
                  <Upload className="w-3.5 h-3.5 text-[#CFA35B]" />
                  <span>Upload Icon</span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    onChange={(e) => handleIconPick(e.target.files?.[0] || null)}
                  />
                </label>
              </div>
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#CBD2DC] mb-1.5">App Name</label>
              <input
                type="text"
                required
                minLength={2}
                maxLength={100}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Keystone Pro"
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B0D11] border border-white/10 text-sm text-[#F2F4F7] placeholder:text-[#4B5563] focus:outline-none focus:border-[#CFA35B]"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#CBD2DC] mb-1.5">Version</label>
                <input
                  type="text"
                  maxLength={32}
                  value={version}
                  onChange={(e) => setVersion(e.target.value)}
                  placeholder="1.0.0"
                  className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B0D11] border border-white/10 text-sm text-[#F2F4F7] font-mono placeholder:text-[#4B5563] focus:outline-none focus:border-[#CFA35B]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#CBD2DC] mb-1.5">Category</label>
                <input
                  type="text"
                  maxLength={40}
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  placeholder="Utility"
                  className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B0D11] border border-white/10 text-sm text-[#F2F4F7] placeholder:text-[#4B5563] focus:outline-none focus:border-[#CFA35B]"
                />
              </div>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#CBD2DC] mb-1.5">
              Description <span className="text-[#6B7280]">(optional)</span>
            </label>
            <textarea
              rows={3}
              maxLength={600}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Release notes, changelog, or installation instructions..."
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B0D11] border border-white/10 text-sm text-[#F2F4F7] placeholder:text-[#4B5563] focus:outline-none focus:border-[#CFA35B] resize-none"
            />
          </div>

          {/* Direct APK File Upload */}
          <div className="space-y-2">
            <label className="block text-xs font-medium text-[#CBD2DC]">
              Direct APK File <span className="text-[#6B7280]">(.apk, .xapk, .apks, .aab, .zip — up to 150 MB)</span>
            </label>
            <label className="flex items-center justify-between gap-3 px-4 py-3.5 rounded-xl bg-[#0B0D11] border border-dashed border-white/15 hover:border-[#CFA35B]/55 cursor-pointer transition-colors">
              <div className="flex items-center gap-3 min-w-0">
                <Upload className="w-4 h-4 text-[#CFA35B] shrink-0" />
                <div className="min-w-0">
                  <div className="text-xs font-medium text-[#E5E7EB] truncate">
                    {apkFile
                      ? apkFile.name
                      : !removeDirectFile && editingFile?.hasDirectFile
                        ? `Current: ${editingFile.directFileName}`
                        : 'Click to upload APK file directly'}
                  </div>
                  <div className="text-[11px] text-[#6B7280] tabular-nums">
                    {apkFile
                      ? formatFileSize(apkFile.size)
                      : !removeDirectFile && editingFile?.hasDirectFile
                        ? `${formatFileSize(editingFile.directFileSize)} · Click to replace`
                        : 'Stored securely & served only to allowed VIP members'}
                  </div>
                </div>
              </div>
              <input
                type="file"
                accept=".apk,.xapk,.apks,.aab,.zip"
                className="hidden"
                onChange={(e) => {
                  const chosen = e.target.files?.[0] || null;
                  setApkFile(chosen);
                  if (chosen) setRemoveDirectFile(false);
                }}
              />
            </label>
            {editingFile?.hasDirectFile && !apkFile && !removeDirectFile && (
              <button
                type="button"
                onClick={() => setRemoveDirectFile(true)}
                className="text-[11px] text-red-300 hover:text-red-200"
              >
                Remove attached direct file
              </button>
            )}
          </div>

          {/* External Download Link */}
          <div>
            <label className="block text-xs font-medium text-[#CBD2DC] mb-1.5">
              Download Link <span className="text-[#6B7280]">(optional external mirror URL)</span>
            </label>
            <div className="relative">
              <Link2 className="w-4 h-4 text-[#6B7280] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="url"
                value={externalUrl}
                onChange={(e) => setExternalUrl(e.target.value)}
                placeholder="https://example.com/releases/app.apk"
                className="w-full pl-10 pr-3.5 py-2.5 rounded-lg bg-[#0B0D11] border border-white/10 text-sm text-[#F2F4F7] placeholder:text-[#4B5563] focus:outline-none focus:border-[#CFA35B]"
              />
            </div>
          </div>

          <div className="pt-2 flex items-center justify-end gap-3 border-t border-white/8">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 text-sm font-medium text-[#9CA3AF] hover:text-[#F2F4F7] rounded-lg hover:bg-white/5 transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || !name.trim()}
              className="px-5 py-2.5 text-sm font-semibold rounded-lg bg-[#CFA35B] text-[#0B0D11] hover:bg-[#DFB772] disabled:opacity-50 transition-colors"
            >
              {saving ? 'Publishing...' : editingFile ? 'Save Changes' : 'Publish APK'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
