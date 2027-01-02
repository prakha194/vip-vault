/**
 * Lightweight local cache & media helpers for fast, smooth DM and Group chat loading
 * on slow mobile networks.
 */

const MAX_CACHED_MESSAGES = 60;

export function loadChatCache<T>(key: string): T | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function saveChatCache<T>(key: string, value: T): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore quota / private mode storage failures
  }
}

export function saveMessageListCache<T extends { imageUrl?: string }>(
  key: string,
  messages: T[]
): void {
  const sliced = messages.slice(-MAX_CACHED_MESSAGES);
  try {
    window.localStorage.setItem(key, JSON.stringify(sliced));
  } catch {
    // If embedded base64 images blow localStorage quota, keep text + metadata cached
    try {
      const lite = sliced.map((m) =>
        m.imageUrl && m.imageUrl.length > 25_000 ? { ...m, imageUrl: '' } : m
      );
      window.localStorage.setItem(key, JSON.stringify(lite));
    } catch {
      // Ignore storage failures
    }
  }
}

export function downloadChatImage(imageUrl: string, baseName = 'keystone-photo'): void {
  if (!imageUrl) return;
  try {
    const mimeMatch = imageUrl.match(/^data:image\/([a-zA-Z0-9+.-]+);base64,/i);
    const ext =
      mimeMatch && mimeMatch[1]
        ? mimeMatch[1].toLowerCase() === 'jpeg'
          ? 'jpg'
          : mimeMatch[1].toLowerCase()
        : 'jpg';
    const fileName = `${baseName}-${Date.now()}.${ext}`;

    const a = document.createElement('a');
    if (imageUrl.startsWith('data:')) {
      const [header, b64] = imageUrl.split(',');
      const mime = header.match(/data:([^;]+);/)?.[1] || 'image/jpeg';
      const bin = window.atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const blob = new Blob([bytes], { type: mime });
      const blobUrl = URL.createObjectURL(blob);
      a.href = blobUrl;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 2500);
      return;
    }

    a.href = imageUrl;
    a.download = fileName;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    document.body.appendChild(a);
    a.click();
    a.remove();
  } catch {
    // Silent fallback
  }
}
