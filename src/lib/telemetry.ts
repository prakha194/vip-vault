import type { TelemetryEventType } from '../types';

interface NavigatorBatteryManager {
  level: number;
  charging: boolean;
}

interface NavigatorConnection {
  type?: string;
  effectiveType?: string;
  downlink?: number;
  rtt?: number;
  saveData?: boolean;
}

interface NavigatorUAData {
  model?: string;
  platform?: string;
  mobile?: boolean;
  getHighEntropyValues?: (hints: string[]) => Promise<{
    model?: string;
    platform?: string;
    platformVersion?: string;
  }>;
}

interface ExtendedNavigator extends Navigator {
  getBattery?: () => Promise<NavigatorBatteryManager>;
  connection?: NavigatorConnection;
  mozConnection?: NavigatorConnection;
  webkitConnection?: NavigatorConnection;
  userAgentData?: NavigatorUAData;
}

export interface ClientDeviceContext {
  batteryPercent: number | null;
  batteryCharging: boolean | null;
  networkType: string;
  effectiveType: string;
  downlinkMbps: number | null;
  rttMs: number | null;
  saveData: boolean | null;
  deviceModel: string;
  devicePlatform: string;
}

let cachedModelInfo: { model: string; platform: string } | null = null;
let cachedBattery: { percent: number | null; charging: boolean | null } | null = null;

export async function getDeviceModelHints(): Promise<{ model: string; platform: string }> {
  if (cachedModelInfo) return cachedModelInfo;
  const nav = navigator as ExtendedNavigator;
  let model = '';
  let platform = '';
  try {
    if (nav.userAgentData?.getHighEntropyValues) {
      const vals = await nav.userAgentData.getHighEntropyValues([
        'model',
        'platform',
        'platformVersion',
      ]);
      if (typeof vals.model === 'string' && vals.model.trim()) {
        model = vals.model.trim().slice(0, 60);
      }
      if (typeof vals.platform === 'string' && vals.platform.trim()) {
        const ver =
          typeof vals.platformVersion === 'string' && vals.platformVersion.trim()
            ? ` ${vals.platformVersion.split('.')[0]}`
            : '';
        platform = `${vals.platform.trim()}${ver}`.slice(0, 40);
      }
    } else if (nav.userAgentData?.platform) {
      platform = nav.userAgentData.platform.trim().slice(0, 40);
    }
  } catch {
    // High-entropy hints blocked or unsupported
  }
  cachedModelInfo = { model, platform };
  return cachedModelInfo;
}

export async function collectDeviceContext(): Promise<ClientDeviceContext> {
  const nav = navigator as ExtendedNavigator;
  let batteryPercent: number | null = cachedBattery?.percent ?? null;
  let batteryCharging: boolean | null = cachedBattery?.charging ?? null;

  if (typeof nav.getBattery === 'function') {
    try {
      const bat = await nav.getBattery();
      if (typeof bat.level === 'number' && Number.isFinite(bat.level)) {
        batteryPercent = Math.round(Math.max(0, Math.min(1, bat.level)) * 100);
      }
      if (typeof bat.charging === 'boolean') {
        batteryCharging = bat.charging;
      }
      cachedBattery = { percent: batteryPercent, charging: batteryCharging };
    } catch {
      // Blocked or unsupported browser
    }
  }

  const conn = nav.connection || nav.mozConnection || nav.webkitConnection;
  const networkType = typeof conn?.type === 'string' && conn.type ? conn.type : '';
  const effectiveType =
    typeof conn?.effectiveType === 'string' && conn.effectiveType ? conn.effectiveType : '';
  const downlinkMbps =
    typeof conn?.downlink === 'number' && Number.isFinite(conn.downlink)
      ? Math.round(conn.downlink * 10) / 10
      : null;
  const rttMs =
    typeof conn?.rtt === 'number' && Number.isFinite(conn.rtt) ? Math.round(conn.rtt) : null;
  const saveData = typeof conn?.saveData === 'boolean' ? conn.saveData : null;
  const { model, platform } = await getDeviceModelHints();

  return {
    batteryPercent,
    batteryCharging,
    networkType,
    effectiveType,
    downlinkMbps,
    rttMs,
    saveData,
    deviceModel: model,
    devicePlatform: platform,
  };
}

export interface TelemetryPayload {
  type: TelemetryEventType;
  label: string;
  query?: string;
  targetId?: string;
}

export async function sendTelemetryEvent(payload: TelemetryPayload): Promise<void> {
  try {
    const device = await collectDeviceContext();
    await fetch('/api/telemetry', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'KeystoneVault',
      },
      credentials: 'include',
      keepalive: payload.type === 'page_close',
      body: JSON.stringify({
        ...payload,
        ...device,
      }),
    });
  } catch {
    // Telemetry must never break the user experience
  }
}

export function sendCloseBeacon(cachedDevice: ClientDeviceContext | null, label = 'Closed vault'): void {
  try {
    const nav = navigator as ExtendedNavigator;
    const conn = nav.connection || nav.mozConnection || nav.webkitConnection;
    const body = JSON.stringify({
      type: 'page_close',
      label,
      batteryPercent: cachedDevice?.batteryPercent ?? null,
      batteryCharging: cachedDevice?.batteryCharging ?? null,
      networkType: (typeof conn?.type === 'string' && conn.type) || cachedDevice?.networkType || '',
      effectiveType:
        (typeof conn?.effectiveType === 'string' && conn.effectiveType) ||
        cachedDevice?.effectiveType ||
        '',
      downlinkMbps:
        typeof conn?.downlink === 'number' && Number.isFinite(conn.downlink)
          ? Math.round(conn.downlink * 10) / 10
          : (cachedDevice?.downlinkMbps ?? null),
      rttMs:
        typeof conn?.rtt === 'number' && Number.isFinite(conn.rtt)
          ? Math.round(conn.rtt)
          : (cachedDevice?.rttMs ?? null),
      saveData:
        typeof conn?.saveData === 'boolean' ? conn.saveData : (cachedDevice?.saveData ?? null),
      deviceModel: cachedDevice?.deviceModel || cachedModelInfo?.model || '',
      devicePlatform: cachedDevice?.devicePlatform || cachedModelInfo?.platform || '',
    });

    // Prefer fetch keepalive so X-Requested-With, cookies, and JSON content-type are sent reliably on Android Chrome
    try {
      void fetch('/api/telemetry', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'KeystoneVault',
        },
        credentials: 'include',
        keepalive: true,
        body,
      });
      return;
    } catch {
      // Fallback to sendBeacon below
    }

    if (typeof navigator.sendBeacon === 'function') {
      const blob = new Blob([body], { type: 'application/json' });
      navigator.sendBeacon('/api/telemetry', blob);
    }
  } catch {
    // Ignore unload errors
  }
}

export async function sendHeartbeat(): Promise<void> {
  try {
    const device = await collectDeviceContext();
    await fetch('/api/telemetry', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'KeystoneVault',
      },
      credentials: 'include',
      body: JSON.stringify({
        type: 'heartbeat',
        label: 'Active',
        ...device,
      }),
    });
  } catch {
    // Ignore background heartbeat failures
  }
}

export function formatNetworkLabel(
  networkType: string,
  effectiveType: string,
  downlinkMbps?: number | null,
  carrierLabel?: string
): string {
  const typeClean = networkType.trim();
  const effClean = effectiveType.trim().toUpperCase();
  const parts: string[] = [];
  if (carrierLabel && carrierLabel.trim()) {
    parts.push(carrierLabel.trim());
  }
  if (typeClean && typeClean !== 'unknown') {
    parts.push(typeClean.charAt(0).toUpperCase() + typeClean.slice(1));
  }
  if (effClean && effClean !== 'UNKNOWN') {
    parts.push(effClean);
  }
  let base = parts.join(' · ');
  if (!base) base = 'Unavailable';
  if (typeof downlinkMbps === 'number' && downlinkMbps > 0) {
    base = `${base} (${downlinkMbps} Mbps)`;
  }
  return base;
}

export function formatBatteryLabel(percent: number | null, charging: boolean | null): string {
  if (percent === null || percent === undefined) return 'Unavailable';
  return `${percent}%${charging ? ' ⚡' : ''}`;
}

export function splitDeviceLabel(rawLabel?: string | null): { model: string; device: string } {
  const clean = (rawLabel || '').trim();
  if (!clean) return { model: 'Unavailable', device: 'Unavailable' };

  const parts = clean
    .split('·')
    .map((p) => p.trim())
    .filter(Boolean);

  if (parts.length >= 3) {
    // Format from formatDeviceLabel with Client Hints / UA model:
    // e.g. "I2407 · Android 16 · Chrome" -> model: "I2407", device: "Android 16 · Chrome"
    return {
      model: parts[0],
      device: parts.slice(1).join(' · '),
    };
  }

  if (parts.length === 2) {
    // Could be "Chrome · Android" or "Safari · iPhone" or "SM-S928B · Android"
    const [a, b] = parts;
    const isBrowserFirst = /^(chrome|safari|firefox|edge|opera|brave|samsung internet|browser)/i.test(a);
    if (isBrowserFirst) {
      return {
        model: /iphone|ipad/i.test(b) ? b : 'Unavailable',
        device: `${b} · ${a}`,
      };
    }
    return { model: a, device: b };
  }

  return { model: 'Unavailable', device: clean };
}

export function resolvePhoneBrand(model: string): string {
  const m = model.trim().toUpperCase();
  if (!m || m === 'UNAVAILABLE' || m === 'HIDDEN BY FIREFOX' || m === 'HIDDEN BY SAFARI') {
    return '';
  }
  if (/^SM-|^GT-|^SCH-|^SGH-|^SC-/.test(m)) return 'Samsung';
  if (/^I\d{4}/.test(m)) return 'iQOO / vivo';
  if (/^V\d{4}|^PD\d{4}|^VIV/.test(m)) return 'vivo';
  if (/^CPH|^P[A-Z]{2}\d{2}|^OPD|^PBD|^PF|^PG|^PH/.test(m)) return 'Oppo';
  if (/^RMX/.test(m)) return 'Realme';
  if (/^PIXEL/.test(m)) return 'Google';
  if (/^IPHONE|^IPAD/.test(m)) return 'Apple';
  if (/^(ONEPLUS|KB\d|LE\d|IN\d|BE\d|DN\d|GM\d|HD\d|MT\d|NE\d|DE\d|IV\d|PJ\d)/.test(m)) return 'OnePlus';
  if (/^(M\d{4}|21\d{2}|22\d{2}|23\d{2}|24\d{2}|25\d{2}|REDMI|POCO|XIAOMI|MI\s)/.test(m)) return 'Xiaomi / Redmi';
  if (/^XT\d|MOTO/.test(m)) return 'Motorola';
  if (/^A0\d{2}|^A1\d{2}|^AIN/.test(m)) return 'Nothing';
  if (/^X\d{3,4}/.test(m)) return 'Infinix';
  if (/^(KI|CL|BF|CH|LG|LI|KL)\d/.test(m)) return 'Tecno';
  if (/^ASUS_|^ZS|^AI2/.test(m)) return 'ASUS';
  if (/^XQ-|^SO-/.test(m)) return 'Sony';
  if (/^NOA|^NOKIA|^TA-/.test(m)) return 'Nokia';
  if (/^LAVA|^LZX|^LXX/.test(m)) return 'Lava';
  return '';
}

export function formatModelWithBrand(model: string): string {
  const clean = model.trim();
  if (!clean) return 'Unavailable';
  const brand = resolvePhoneBrand(clean);
  if (!brand) return clean;
  if (clean.toLowerCase().includes(brand.toLowerCase().split(' ')[0])) return clean;
  return `${clean} / ${brand}`;
}
