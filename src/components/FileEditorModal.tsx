import { useState } from 'react';
import type { FormEvent } from 'react';
import {
  Film,
  Link2,
  Loader2,
  Package,
  Plus,
  Search,
  Star,
  Trash2,
  Tv,
  Upload,
  X,
} from 'lucide-react';
import { api, formatFileSize } from '../lib/api';
import type {
  MediaDownloadLink,
  TmdbSearchResult,
  VaultFile,
  VaultFileType,
} from '../types';
import { AppIcon } from './AppIcon';

const PRESET_ICONS = [
  { label: 'Shield Key', url: '/src/assets/images/apk_icon_utility_1798656199468.jpg' },
  { label: 'Prism Glass', url: '/src/assets/images/apk_icon_media_1798656199598.jpg' },
  { label: 'Orbit Rings', url: '/src/assets/images/apk_icon_network_1798656199115.jpg' },
];

interface FileEditorModalProps {
  editingFile: VaultFile | null;
  initialFileType?: VaultFileType;
  tmdbConfigured?: boolean;
  onOpenSettings?: () => void;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

function makeLinkId(): string {
  return `lnk-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function FileEditorModal({
  editingFile,
  initialFileType = 'apk',
  tmdbConfigured = false,
  onOpenSettings,
  onClose,
  onSaved,
}: FileEditorModalProps) {
  const startType: VaultFileType = editingFile?.fileType || initialFileType;
  const [fileType, setFileType] = useState<VaultFileType>(startType);

  const [name, setName] = useState(editingFile?.name || '');
  const [version, setVersion] = useState(
    editingFile?.version || (startType === 'apk' ? '1.0.0' : '')
  );
  const [category, setCategory] = useState(
    editingFile?.category || (startType === 'apk' ? 'Utility' : startType === 'series' ? 'Series' : 'Movie')
  );
  const [description, setDescription] = useState(editingFile?.description || '');
  const [externalUrl, setExternalUrl] = useState(editingFile?.externalUrl || '');
  const [iconUrl, setIconUrl] = useState(
    editingFile?.iconUrl || (startType === 'apk' ? PRESET_ICONS[0].url : '')
  );
  const [iconFile, setIconFile] = useState<File | null>(null);
  const [iconPreview, setIconPreview] = useState(
    editingFile?.iconUrl || (startType === 'apk' ? PRESET_ICONS[0].url : '')
  );
  const [apkFile, setApkFile] = useState<File | null>(null);
  const [removeDirectFile, setRemoveDirectFile] = useState(false);

  // Movie / Series metadata
  const [tmdbId, setTmdbId] = useState<number | null>(editingFile?.tmdbId ?? null);
  const [releaseYear, setReleaseYear] = useState(editingFile?.releaseYear || '');
  const [rating, setRating] = useState<number | null>(editingFile?.rating ?? null);
  const [runtime, setRuntime] = useState(editingFile?.runtime || '');
  const [language, setLanguage] = useState(editingFile?.language || '');
  const [tagline, setTagline] = useState(editingFile?.tagline || '');
  const [mediaStatus, setMediaStatus] = useState(editingFile?.mediaStatus || '');
  const [trailerUrl, setTrailerUrl] = useState(editingFile?.trailerUrl || '');
  const [trailerKey, setTrailerKey] = useState(editingFile?.trailerKey || '');
  const [castText, setCastText] = useState(
    Array.isArray(editingFile?.cast) ? editingFile.cast.join(', ') : ''
  );
  const [detectedSeasons, setDetectedSeasons] = useState<
    { seasonNumber: number; name: string; episodeCount: number }[]
  >([]);

  const [mediaLinks, setMediaLinks] = useState<MediaDownloadLink[]>(() => {
    if (editingFile?.mediaLinks && editingFile.mediaLinks.length > 0) {
      return editingFile.mediaLinks;
    }
    if (startType === 'series') {
      return [{ id: makeLinkId(), label: 'S1 E1', url: '', season: 1, episode: 1, quality: '1080p' }];
    }
    if (startType === 'movie') {
      return [{ id: makeLinkId(), label: 'Full Movie', url: '', part: '', quality: '1080p' }];
    }
    return [];
  });

  // TMDB Search state
  const [tmdbQuery, setTmdbQuery] = useState('');
  const [tmdbResults, setTmdbResults] = useState<TmdbSearchResult[]>([]);
  const [tmdbSearching, setTmdbSearching] = useState(false);
  const [tmdbSelectingId, setTmdbSelectingId] = useState<number | null>(null);
  const [tmdbError, setTmdbError] = useState('');

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const isMedia = fileType === 'movie' || fileType === 'series';

  function switchType(next: VaultFileType) {
    setFileType(next);
    setError('');
    if (next === 'apk') {
      if (!iconUrl) {
        setIconUrl(PRESET_ICONS[0].url);
        setIconPreview(PRESET_ICONS[0].url);
      }
      if (!category || category === 'Movie' || category === 'Series') setCategory('Utility');
      if (!version) setVersion('1.0.0');
    } else if (next === 'movie') {
      if (category === 'Utility' || category === 'Series') setCategory('Movie');
      if (mediaLinks.length === 0) {
        setMediaLinks([{ id: makeLinkId(), label: 'Full Movie', url: externalUrl, part: '', quality: '1080p' }]);
      }
    } else {
      if (category === 'Utility' || category === 'Movie') setCategory('Series');
      if (mediaLinks.length === 0) {
        setMediaLinks([{ id: makeLinkId(), label: 'S1 E1', url: externalUrl, season: 1, episode: 1, quality: '1080p' }]);
      }
    }
  }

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

  async function handleTmdbSearch() {
    const q = tmdbQuery.trim();
    if (q.length < 2) return;
    setTmdbError('');
    setTmdbSearching(true);
    try {
      const res = await api.searchTmdb(q);
      setTmdbResults(res.results);
      if (res.results.length === 0) {
        setTmdbError('No matching movies or series found on TMDB.');
      }
    } catch (err) {
      setTmdbError(err instanceof Error ? err.message : 'TMDB search failed.');
    } finally {
      setTmdbSearching(false);
    }
  }

  async function handlePickTmdbResult(item: TmdbSearchResult) {
    setTmdbError('');
    setTmdbSelectingId(item.tmdbId);
    const detectedType: VaultFileType = item.mediaType === 'tv' ? 'series' : 'movie';
    try {
      const { details } = await api.getTmdbDetails(item.mediaType, item.tmdbId);
      setFileType(detectedType);
      setTmdbId(details.tmdbId);
      setName(details.title || item.title);
      setReleaseYear(details.year || item.year);
      setVersion(details.year || item.year);
      setRating(details.rating ?? item.rating ?? null);
      setRuntime(details.runtime || '');
      setLanguage(details.language || '');
      setTagline(details.tagline || '');
      setMediaStatus(details.status || '');
      setTrailerUrl(details.trailerUrl || '');
      setTrailerKey(details.trailerKey || '');
      setCastText(Array.isArray(details.cast) ? details.cast.join(', ') : '');
      setDescription(details.overview || item.overview);
      if (details.genres && details.genres.length > 0) {
        setCategory(details.genres.slice(0, 2).join(', '));
      } else {
        setCategory(detectedType === 'series' ? 'Series' : 'Movie');
      }
      if (details.posterUrl || item.posterUrl) {
        const poster = details.posterUrl || item.posterUrl;
        setIconFile(null);
        setIconUrl(poster);
        setIconPreview(poster);
      }
      if (detectedType === 'series' && details.seasons) {
        setDetectedSeasons(details.seasons);
        if (mediaLinks.length === 0 || (mediaLinks.length === 1 && !mediaLinks[0].url)) {
          setMediaLinks([
            { id: makeLinkId(), label: 'S1 E1', url: '', season: 1, episode: 1, quality: '1080p' },
          ]);
        }
      } else {
        setDetectedSeasons([]);
        if (mediaLinks.length === 0 || (mediaLinks.length === 1 && !mediaLinks[0].url)) {
          setMediaLinks([
            { id: makeLinkId(), label: 'Full Movie', url: '', part: '', quality: '1080p' },
          ]);
        }
      }
      setTmdbResults([]);
      setTmdbQuery('');
    } catch {
      // Fallback to basic search card data if details call fails
      setFileType(detectedType);
      setTmdbId(item.tmdbId);
      setName(item.title);
      setReleaseYear(item.year);
      setVersion(item.year);
      setRating(item.rating ?? null);
      setDescription(item.overview);
      setCategory(detectedType === 'series' ? 'Series' : 'Movie');
      if (item.posterUrl) {
        setIconFile(null);
        setIconUrl(item.posterUrl);
        setIconPreview(item.posterUrl);
      }
      setTmdbResults([]);
    } finally {
      setTmdbSelectingId(null);
    }
  }

  function updateMediaLink(id: string, patch: Partial<MediaDownloadLink>) {
    setMediaLinks((prev) => prev.map((l) => (l.id === id ? { ...l, ...patch } : l)));
  }

  function removeMediaLink(id: string) {
    setMediaLinks((prev) => prev.filter((l) => l.id !== id));
  }

  function addMoviePartLink() {
    const nextNum = mediaLinks.length + 1;
    setMediaLinks((prev) => [
      ...prev,
      {
        id: makeLinkId(),
        label: nextNum === 1 ? 'Full Movie' : `Part ${nextNum}`,
        url: '',
        part: nextNum === 1 ? '' : `Part ${nextNum}`,
        quality: '1080p',
      },
    ]);
  }

  function addSeriesEpisodeLink(nextSeason = false) {
    const last = mediaLinks[mediaLinks.length - 1];
    const season = nextSeason ? (last?.season || 1) + 1 : last?.season || 1;
    const episode = nextSeason ? 1 : (last?.episode || 0) + 1;
    setMediaLinks((prev) => [
      ...prev,
      {
        id: makeLinkId(),
        label: `S${season} E${episode}`,
        url: '',
        season,
        episode,
        quality: last?.quality || '1080p',
      },
    ]);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');

    const cleanedLinks = isMedia
      ? mediaLinks
          .map((l) => ({
            ...l,
            label:
              l.label.trim() ||
              (fileType === 'series'
                ? `S${l.season || 1} E${l.episode || 1}`
                : l.part?.trim() || 'Download'),
            url: l.url.trim(),
          }))
          .filter((l) => l.url.length > 0)
      : [];

    if (isMedia) {
      const bad = cleanedLinks.find((l) => !/^https?:\/\//i.test(l.url));
      if (bad) {
        setError(`Download link for "${bad.label}" must start with https:// or http://`);
        return;
      }
    }

    setSaving(true);
    try {
      const fd = new FormData();
      fd.append('fileType', fileType);
      fd.append('name', name.trim());
      fd.append('version', version.trim() || (fileType === 'apk' ? '1.0.0' : releaseYear.trim()));
      fd.append(
        'category',
        category.trim() || (fileType === 'movie' ? 'Movie' : fileType === 'series' ? 'Series' : 'General')
      );
      fd.append('description', description.trim());
      fd.append(
        'externalUrl',
        isMedia ? cleanedLinks[0]?.url || externalUrl.trim() : externalUrl.trim()
      );
      fd.append('iconUrl', iconUrl.trim());
      if (isMedia) {
        fd.append('mediaLinks', JSON.stringify(cleanedLinks));
        fd.append('tmdbId', tmdbId ? String(tmdbId) : '');
        fd.append('releaseYear', releaseYear.trim());
        fd.append('rating', rating !== null ? String(rating) : '');
        fd.append('runtime', runtime.trim());
        fd.append('language', language.trim());
        fd.append('tagline', tagline.trim());
        fd.append('mediaStatus', mediaStatus.trim());
        fd.append('trailerUrl', trailerUrl.trim());
        fd.append('trailerKey', trailerKey.trim());
        const castArr = castText
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(0, 8);
        fd.append('cast', JSON.stringify(castArr));
      }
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
      setError(err instanceof Error ? err.message : 'Could not save item.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label={editingFile ? 'Edit File' : 'Publish File'}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-2xl bg-[#12151C] border border-white/10 rounded-xl shadow-2xl my-8 overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/8">
          <div>
            <h2 className="font-display text-lg font-semibold text-[#F2F4F7]">
              {editingFile
                ? `Edit ${fileType === 'movie' ? 'Movie' : fileType === 'series' ? 'Series' : 'APK'}`
                : 'Files Publish'}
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
          {/* Type Switcher */}
          <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-[#0B0D11] border border-white/8">
            <button
              type="button"
              onClick={() => switchType('apk')}
              className={`inline-flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-medium transition-colors ${
                fileType === 'apk'
                  ? 'bg-[#1D2432] text-[#F2F4F7]'
                  : 'text-[#9CA3AF] hover:text-[#F2F4F7]'
              }`}
            >
              <Package className="w-3.5 h-3.5 text-[#CFA35B]" />
              APK
            </button>
            <button
              type="button"
              onClick={() => switchType('movie')}
              className={`inline-flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-medium transition-colors ${
                fileType === 'movie'
                  ? 'bg-[#1D2432] text-[#F2F4F7]'
                  : 'text-[#9CA3AF] hover:text-[#F2F4F7]'
              }`}
            >
              <Film className="w-3.5 h-3.5 text-[#CFA35B]" />
              Movie
            </button>
            <button
              type="button"
              onClick={() => switchType('series')}
              className={`inline-flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-medium transition-colors ${
                fileType === 'series'
                  ? 'bg-[#1D2432] text-[#F2F4F7]'
                  : 'text-[#9CA3AF] hover:text-[#F2F4F7]'
              }`}
            >
              <Tv className="w-3.5 h-3.5 text-[#CFA35B]" />
              Series
            </button>
          </div>

          {error && (
            <div className="px-4 py-2.5 rounded-lg bg-red-500/10 border border-red-500/25 text-xs text-red-200">
              {error}
            </div>
          )}

          {/* TMDB Search Box for Movies & Series */}
          {isMedia && (
            <div className="rounded-xl bg-[#0B0D11] border border-white/10 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold text-[#F2F4F7] flex items-center gap-1.5">
                  <Search className="w-3.5 h-3.5 text-[#CFA35B]" />
                  Search TMDB (auto-detects Movie or Series)
                </div>
                {!tmdbConfigured && onOpenSettings && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenSettings();
                    }}
                    className="text-[11px] text-[#CFA35B] hover:underline"
                  >
                    Add TMDB API Key in Settings →
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="search"
                  value={tmdbQuery}
                  onChange={(e) => setTmdbQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleTmdbSearch();
                    }
                  }}
                  placeholder="Type movie or web series name..."
                  className="flex-1 px-3.5 py-2 rounded-lg bg-[#12151C] border border-white/10 text-xs text-[#F2F4F7] placeholder:text-[#6B7280] focus:outline-none focus:border-[#CFA35B]"
                />
                <button
                  type="button"
                  disabled={tmdbSearching || tmdbQuery.trim().length < 2}
                  onClick={() => void handleTmdbSearch()}
                  className="px-4 py-2 rounded-lg bg-[#CFA35B] text-[#0B0D11] text-xs font-semibold hover:bg-[#DFB772] disabled:opacity-50 inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  {tmdbSearching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
                  Search
                </button>
              </div>

              {tmdbError && (
                <div className="text-[11px] text-red-300">{tmdbError}</div>
              )}

              {tmdbResults.length > 0 && (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 max-h-64 overflow-y-auto pt-1">
                  {tmdbResults.map((item) => (
                    <button
                      key={`${item.mediaType}-${item.tmdbId}`}
                      type="button"
                      disabled={tmdbSelectingId !== null}
                      onClick={() => void handlePickTmdbResult(item)}
                      className="text-left rounded-lg bg-[#12151C] border border-white/10 hover:border-[#CFA35B] overflow-hidden transition-colors flex flex-col"
                    >
                      <div className="relative aspect-[2/3] w-full bg-[#181C26]">
                        {item.posterUrl ? (
                          <img
                            src={item.posterUrl}
                            alt={item.title}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-[#4B5563]">
                            {item.mediaType === 'tv' ? <Tv className="w-6 h-6" /> : <Film className="w-6 h-6" />}
                          </div>
                        )}
                        <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/75 text-[9px] font-semibold uppercase text-[#CFA35B]">
                          {item.mediaType === 'tv' ? 'Series' : 'Movie'}
                        </span>
                        {tmdbSelectingId === item.tmdbId && (
                          <div className="absolute inset-0 bg-black/60 flex items-center justify-center">
                            <Loader2 className="w-5 h-5 text-[#CFA35B] animate-spin" />
                          </div>
                        )}
                      </div>
                      <div className="p-2 space-y-0.5">
                        <div className="text-[11px] font-semibold text-[#F2F4F7] line-clamp-1">
                          {item.title}
                        </div>
                        <div className="text-[10px] text-[#9CA3AF] flex items-center justify-between tabular-nums">
                          <span>{item.year || '—'}</span>
                          {item.rating > 0 && (
                            <span className="inline-flex items-center gap-0.5 text-[#CFA35B]">
                              <Star className="w-2.5 h-2.5 fill-current" />
                              {item.rating}
                            </span>
                          )}
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              )}

              {detectedSeasons.length > 0 && fileType === 'series' && (
                <div className="text-[11px] text-[#9CA3AF] pt-1">
                  Detected seasons:{' '}
                  {detectedSeasons.map((s) => `${s.name} (${s.episodeCount} ep)`).join(' · ')}
                </div>
              )}
            </div>
          )}

          {/* Icon / Poster Selection */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-4">
            {isMedia ? (
              <div className="w-16 h-24 rounded-xl overflow-hidden border border-white/10 bg-[#0B0D11] flex items-center justify-center shrink-0">
                {iconPreview ? (
                  <img
                    src={iconPreview}
                    alt={name || 'Poster'}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                ) : fileType === 'series' ? (
                  <Tv className="w-6 h-6 text-[#6B7280]" />
                ) : (
                  <Film className="w-6 h-6 text-[#6B7280]" />
                )}
              </div>
            ) : (
              <AppIcon src={iconPreview} name={name || 'App'} className="w-16 h-16" />
            )}

            <div className="flex-1 space-y-2.5">
              <div className="text-xs font-medium text-[#CBD2DC]">
                {isMedia ? 'Poster Image URL or Upload' : 'App Icon'}{' '}
                <span className="text-[#6B7280]">(max 400 KB upload)</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {!isMedia &&
                  PRESET_ICONS.map((preset) => (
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
                  <span>{isMedia ? 'Upload Poster' : 'Upload Icon'}</span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    onChange={(e) => handleIconPick(e.target.files?.[0] || null)}
                  />
                </label>
              </div>
              {isMedia && (
                <input
                  type="url"
                  value={iconUrl.startsWith('data:') ? '' : iconUrl}
                  onChange={(e) => {
                    setIconFile(null);
                    setIconUrl(e.target.value);
                    setIconPreview(e.target.value);
                  }}
                  placeholder="https://image.tmdb.org/t/p/w500/..."
                  className="w-full px-3 py-2 rounded-lg bg-[#0B0D11] border border-white/10 text-xs text-[#F2F4F7] placeholder:text-[#4B5563] focus:outline-none focus:border-[#CFA35B]"
                />
              )}
            </div>
          </div>

          {/* Core Metadata */}
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#CBD2DC] mb-1.5">
                {isMedia ? 'Title (add Part 1 / Part 2 / Dub if needed)' : 'App Name'}
              </label>
              <input
                type="text"
                required
                minLength={2}
                maxLength={100}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={isMedia ? 'e.g. Dune: Part Two' : 'e.g. Keystone Pro'}
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B0D11] border border-white/10 text-sm text-[#F2F4F7] placeholder:text-[#4B5563] focus:outline-none focus:border-[#CFA35B]"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#CBD2DC] mb-1.5">
                  {isMedia ? 'Year' : 'Version'}
                </label>
                {isMedia ? (
                  <input
                    type="text"
                    maxLength={10}
                    value={releaseYear}
                    onChange={(e) => setReleaseYear(e.target.value)}
                    placeholder="2026"
                    className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B0D11] border border-white/10 text-sm text-[#F2F4F7] font-mono placeholder:text-[#4B5563] focus:outline-none focus:border-[#CFA35B]"
                  />
                ) : (
                  <input
                    type="text"
                    maxLength={32}
                    value={version}
                    onChange={(e) => setVersion(e.target.value)}
                    placeholder="1.0.0"
                    className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B0D11] border border-white/10 text-sm text-[#F2F4F7] font-mono placeholder:text-[#4B5563] focus:outline-none focus:border-[#CFA35B]"
                  />
                )}
              </div>
              <div>
                <label className="block text-xs font-medium text-[#CBD2DC] mb-1.5">
                  {isMedia ? 'Genre' : 'Category'}
                </label>
                <input
                  type="text"
                  maxLength={40}
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  placeholder={isMedia ? 'Action, Sci-Fi' : 'Utility'}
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
              placeholder={
                isMedia
                  ? 'Overview, audio languages, subtitle notes...'
                  : 'Release notes, changelog, or installation instructions...'
              }
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B0D11] border border-white/10 text-sm text-[#F2F4F7] placeholder:text-[#4B5563] focus:outline-none focus:border-[#CFA35B] resize-none"
            />
          </div>

          {/* Extra Movie / Series Details (auto-filled from TMDB, editable) */}
          {isMedia && (
            <div className="rounded-xl bg-[#0B0D11] border border-white/8 p-4 space-y-3">
              <div className="text-xs font-semibold text-[#F2F4F7]">
                Extra Details &amp; Trailer <span className="text-[#6B7280] font-normal">(auto-filled from TMDB)</span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-[11px] text-[#9CA3AF] mb-1">Runtime / Seasons</label>
                  <input
                    type="text"
                    maxLength={60}
                    value={runtime}
                    onChange={(e) => setRuntime(e.target.value)}
                    placeholder={fileType === 'series' ? '2 Seasons · 16 Ep' : '2h 15m'}
                    className="w-full px-2.5 py-1.5 rounded-md bg-[#12151C] border border-white/10 text-xs text-[#F2F4F7] placeholder:text-[#4B5563] focus:outline-none focus:border-[#CFA35B]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#9CA3AF] mb-1">Language</label>
                  <input
                    type="text"
                    maxLength={40}
                    value={language}
                    onChange={(e) => setLanguage(e.target.value)}
                    placeholder="Hindi / English"
                    className="w-full px-2.5 py-1.5 rounded-md bg-[#12151C] border border-white/10 text-xs text-[#F2F4F7] placeholder:text-[#4B5563] focus:outline-none focus:border-[#CFA35B]"
                  />
                </div>
                <div className="col-span-2 sm:col-span-1">
                  <label className="block text-[11px] text-[#9CA3AF] mb-1">Status</label>
                  <input
                    type="text"
                    maxLength={40}
                    value={mediaStatus}
                    onChange={(e) => setMediaStatus(e.target.value)}
                    placeholder="Released"
                    className="w-full px-2.5 py-1.5 rounded-md bg-[#12151C] border border-white/10 text-xs text-[#F2F4F7] placeholder:text-[#4B5563] focus:outline-none focus:border-[#CFA35B]"
                  />
                </div>
              </div>
              <div className="grid sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] text-[#9CA3AF] mb-1">Tagline</label>
                  <input
                    type="text"
                    maxLength={160}
                    value={tagline}
                    onChange={(e) => setTagline(e.target.value)}
                    placeholder="Short movie tagline..."
                    className="w-full px-2.5 py-1.5 rounded-md bg-[#12151C] border border-white/10 text-xs text-[#F2F4F7] placeholder:text-[#4B5563] focus:outline-none focus:border-[#CFA35B]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#9CA3AF] mb-1">Rating (0–10)</label>
                  <input
                    type="number"
                    step="0.1"
                    min={0}
                    max={10}
                    value={rating ?? ''}
                    onChange={(e) => {
                      const val = e.target.value;
                      setRating(val === '' ? null : Number(val));
                    }}
                    placeholder="7.8"
                    className="w-full px-2.5 py-1.5 rounded-md bg-[#12151C] border border-white/10 text-xs text-[#F2F4F7] placeholder:text-[#4B5563] focus:outline-none focus:border-[#CFA35B] tabular-nums"
                  />
                </div>
              </div>
              <div>
                <label className="block text-[11px] text-[#9CA3AF] mb-1">Cast (comma-separated)</label>
                <input
                  type="text"
                  maxLength={400}
                  value={castText}
                  onChange={(e) => setCastText(e.target.value)}
                  placeholder="Actor One, Actor Two, Actor Three"
                  className="w-full px-2.5 py-1.5 rounded-md bg-[#12151C] border border-white/10 text-xs text-[#F2F4F7] placeholder:text-[#4B5563] focus:outline-none focus:border-[#CFA35B]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#9CA3AF] mb-1">
                  YouTube Trailer URL <span className="text-[#6B7280]">(optional)</span>
                </label>
                <input
                  type="url"
                  value={trailerUrl}
                  onChange={(e) => {
                    setTrailerUrl(e.target.value);
                    setTrailerKey('');
                  }}
                  placeholder="https://www.youtube.com/watch?v=..."
                  className="w-full px-2.5 py-1.5 rounded-md bg-[#12151C] border border-white/10 text-xs text-[#F2F4F7] placeholder:text-[#4B5563] focus:outline-none focus:border-[#CFA35B]"
                />
              </div>
            </div>
          )}

          {/* Movie / Series Download Links Builder */}
          {isMedia ? (
            <div className="space-y-3 rounded-xl bg-[#0B0D11] border border-white/8 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold text-[#F2F4F7]">
                  {fileType === 'series'
                    ? 'Season & Episode Download Links'
                    : 'Movie Download Links (Parts / Qualities)'}
                </div>
                <div className="flex items-center gap-2">
                  {fileType === 'series' ? (
                    <>
                      <button
                        type="button"
                        onClick={() => addSeriesEpisodeLink(false)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#161B25] border border-white/10 text-[11px] font-medium text-[#CFA35B] hover:border-[#CFA35B]/40"
                      >
                        <Plus className="w-3 h-3" />
                        Episode
                      </button>
                      <button
                        type="button"
                        onClick={() => addSeriesEpisodeLink(true)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#161B25] border border-white/10 text-[11px] font-medium text-[#E5E7EB] hover:border-white/25"
                      >
                        <Plus className="w-3 h-3" />
                        Season
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={addMoviePartLink}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#161B25] border border-white/10 text-[11px] font-medium text-[#CFA35B] hover:border-[#CFA35B]/40"
                    >
                      <Plus className="w-3 h-3" />
                      Add Part / Quality
                    </button>
                  )}
                </div>
              </div>

              {mediaLinks.length === 0 ? (
                <div className="text-[11px] text-[#6B7280] py-2">
                  No download links added yet. Click “+ Add” above.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {mediaLinks.map((lnk) => (
                    <div
                      key={lnk.id}
                      className="rounded-lg bg-[#12151C] border border-white/8 p-3 space-y-2"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        {fileType === 'series' && (
                          <>
                            <input
                              type="number"
                              min={1}
                              max={99}
                              value={lnk.season ?? 1}
                              onChange={(e) => {
                                const s = Math.max(1, Number(e.target.value) || 1);
                                updateMediaLink(lnk.id, {
                                  season: s,
                                  label: `S${s} E${lnk.episode ?? 1}`,
                                });
                              }}
                              aria-label="Season number"
                              className="w-16 px-2 py-1.5 rounded-md bg-[#0B0D11] border border-white/10 text-xs text-[#F2F4F7] tabular-nums"
                              placeholder="S#"
                            />
                            <input
                              type="number"
                              min={0}
                              max={999}
                              value={lnk.episode ?? 1}
                              onChange={(e) => {
                                const ep = Math.max(0, Number(e.target.value) || 0);
                                updateMediaLink(lnk.id, {
                                  episode: ep,
                                  label: ep === 0 ? `S${lnk.season ?? 1} Full` : `S${lnk.season ?? 1} E${ep}`,
                                });
                              }}
                              aria-label="Episode number"
                              className="w-16 px-2 py-1.5 rounded-md bg-[#0B0D11] border border-white/10 text-xs text-[#F2F4F7] tabular-nums"
                              placeholder="E#"
                            />
                          </>
                        )}
                        <input
                          type="text"
                          value={lnk.label}
                          onChange={(e) => updateMediaLink(lnk.id, { label: e.target.value })}
                          placeholder={fileType === 'series' ? 'S1 E1' : 'Part 1 / Full Movie'}
                          className="flex-1 min-w-[110px] px-2.5 py-1.5 rounded-md bg-[#0B0D11] border border-white/10 text-xs text-[#F2F4F7]"
                        />
                        <input
                          type="text"
                          value={lnk.quality || ''}
                          onChange={(e) => updateMediaLink(lnk.id, { quality: e.target.value })}
                          placeholder="1080p"
                          className="w-20 px-2.5 py-1.5 rounded-md bg-[#0B0D11] border border-white/10 text-xs text-[#F2F4F7]"
                        />
                        <button
                          type="button"
                          onClick={() => removeMediaLink(lnk.id)}
                          aria-label="Remove link"
                          className="p-1.5 rounded-md text-[#9CA3AF] hover:text-red-300 hover:bg-red-500/10"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <input
                        type="url"
                        value={lnk.url}
                        onChange={(e) => updateMediaLink(lnk.id, { url: e.target.value })}
                        placeholder="https://drive.google.com/... or Telegram / Mega link"
                        className="w-full px-3 py-1.5 rounded-md bg-[#0B0D11] border border-white/10 text-xs text-[#F2F4F7] placeholder:text-[#4B5563] focus:outline-none focus:border-[#CFA35B]"
                      />
                    </div>
                  ))}
                </div>
              )}
              {fileType === 'series' && (
                <p className="text-[10px] text-[#6B7280]">
                  Tip: Set Episode to <code className="text-[#9CA3AF]">0</code> for a full-season ZIP/pack link.
                </p>
              )}
            </div>
          ) : (
            <>
              {/* External Download Link (recommended for Vercel/free hosting) */}
              <div>
                <label className="block text-xs font-medium text-[#CBD2DC] mb-1.5">
                  Download Link <span className="text-[#CFA35B]">(Recommended — Google Drive, GitHub Releases, Telegram)</span>
                </label>
                <div className="relative">
                  <Link2 className="w-4 h-4 text-[#6B7280] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="url"
                    value={externalUrl}
                    onChange={(e) => setExternalUrl(e.target.value)}
                    placeholder="https://drive.google.com/... or https://github.com/.../releases/..."
                    className="w-full pl-10 pr-3.5 py-2.5 rounded-lg bg-[#0B0D11] border border-white/10 text-sm text-[#F2F4F7] placeholder:text-[#4B5563] focus:outline-none focus:border-[#CFA35B]"
                  />
                </div>
              </div>

              {/* Direct APK File Upload (local dev only) */}
              <div className="space-y-2">
                <label className="block text-xs font-medium text-[#CBD2DC]">
                  Direct APK File <span className="text-[#6B7280]">(local server only — use Download Link on Vercel)</span>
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
                            : 'Click to attach APK file (local server)'}
                      </div>
                      <div className="text-[11px] text-[#6B7280] tabular-nums">
                        {apkFile
                          ? formatFileSize(apkFile.size)
                          : !removeDirectFile && editingFile?.hasDirectFile
                            ? `${formatFileSize(editingFile.directFileSize)} · Click to replace`
                            : 'On Vercel free hosting, paste a Drive / GitHub Release link above'}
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
            </>
          )}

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
              {saving
                ? 'Publishing...'
                : editingFile
                  ? 'Save Changes'
                  : fileType === 'movie'
                    ? 'Publish Movie'
                    : fileType === 'series'
                      ? 'Publish Series'
                      : 'Publish APK'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
