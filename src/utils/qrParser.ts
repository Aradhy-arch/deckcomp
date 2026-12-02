import * as Clipboard from 'expo-clipboard';
import { ApiClient } from '../api/client';
import { DeviceConfig } from '../types';

export interface ParsedPairingQr {
  ip: string;
  port: number;
  pin?: string;
  hostname?: string;
  isExplicitQr: boolean;
}

const IPV4_REGEX = /^(\d{1,3}\.){3}\d{1,3}$/;

function isValidIpv4(ip: string): boolean {
  if (!IPV4_REGEX.test(ip)) return false;
  return ip.split('.').every((octet) => {
    const n = Number(octet);
    return n >= 0 && n <= 255;
  });
}

function parseQueryString(query: string): Record<string, string> {
  const params: Record<string, string> = {};
  const clean = query.startsWith('?') ? query.slice(1) : query;
  if (!clean) return params;
  for (const part of clean.split('&')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const k = decodeURIComponent(part.slice(0, eqIdx)).trim();
    const v = decodeURIComponent(part.slice(eqIdx + 1).replace(/\+/g, ' ')).trim();
    if (k) params[k] = v;
  }
  return params;
}

/**
 * Parses a QR payload scanned via Phone Camera / Google Lens or copied from the /pair web bridge.
 * Returns null for unrelated clipboard text (e.g. random links or plain notes).
 */
export function parsePairingQrPayload(rawText: string): ParsedPairingQr | null {
  if (!rawText || typeof rawText !== 'string') return null;
  const trimmed = rawText.trim();
  if (!trimmed || trimmed.length > 512) return null;

  // 1. JSON payload: {"ip":"...","port":8088,"pin":"123456","host":"..."}
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const obj = JSON.parse(trimmed);
      if (obj && typeof obj.ip === 'string' && isValidIpv4(obj.ip.trim())) {
        const portNum = Number(obj.port) || 8088;
        const pin = typeof obj.pin === 'string' && /^\d{4,10}$/.test(obj.pin.trim()) ? obj.pin.trim() : undefined;
        const hostname = typeof obj.host === 'string' ? obj.host.trim() : typeof obj.hostname === 'string' ? obj.hostname.trim() : undefined;
        return { ip: obj.ip.trim(), port: portNum, pin, hostname, isExplicitQr: true };
      }
    } catch {
      return null;
    }
  }

  // 2. HTTP or deckcomp:// URI payload
  const lower = trimmed.toLowerCase();
  if (lower.startsWith('http://') || lower.startsWith('https://') || lower.startsWith('deckcomp://')) {
    try {
      const qIdx = trimmed.indexOf('?');
      const basePart = qIdx >= 0 ? trimmed.slice(0, qIdx) : trimmed;
      const queryPart = qIdx >= 0 ? trimmed.slice(qIdx + 1) : '';
      const params = parseQueryString(queryPart);

      const withoutScheme = basePart.replace(/^[a-z]+:\/\//i, '');
      const slashIdx = withoutScheme.indexOf('/');
      const authority = slashIdx >= 0 ? withoutScheme.slice(0, slashIdx) : withoutScheme;
      const path = slashIdx >= 0 ? withoutScheme.slice(slashIdx).toLowerCase() : '';

      const isDeckCompLink =
        lower.startsWith('deckcomp://') ||
        path === '/pair' ||
        path.startsWith('/pair/') ||
        Boolean(params.pin);

      if (!isDeckCompLink) return null;

      let ipCandidate = params.ip || '';
      let portNum = Number(params.port) || 8088;

      if (!ipCandidate && authority) {
        const colonIdx = authority.lastIndexOf(':');
        if (colonIdx > 0) {
          ipCandidate = authority.slice(0, colonIdx);
          const parsedPort = Number(authority.slice(colonIdx + 1));
          if (parsedPort > 0 && parsedPort <= 65535) portNum = parsedPort;
        } else {
          ipCandidate = authority;
        }
      }

      ipCandidate = ipCandidate.trim();
      if (!isValidIpv4(ipCandidate)) return null;

      const pin = params.pin && /^\d{4,10}$/.test(params.pin) ? params.pin : undefined;
      const hostname = params.host || params.hostname || undefined;
      return { ip: ipCandidate, port: portNum, pin, hostname, isExplicitQr: true };
    } catch {
      return null;
    }
  }

  // 3. Bare IPv4 or IPv4:port string (e.g. "192.168.31.30:8088")
  const match = trimmed.match(/^(\d{1,3}(?:\.\d{1,3}){3})(?::(\d{1,5}))?$/);
  if (match && isValidIpv4(match[1])) {
    const portNum = match[2] ? Number(match[2]) : 8088;
    if (portNum > 0 && portNum <= 65535) {
      return { ip: match[1], port: portNum, isExplicitQr: false };
    }
  }

  return null;
}

export type QrConnectOutcome =
  | { status: 'paired'; device: DeviceConfig; hostname: string }
  | { status: 'needs_pin'; hostname: string; ip: string; port: number };

/**
 * Connects to the host decoded from a QR payload.
 * If a valid one-time QR PIN is included, completes verification in one step.
 * Otherwise falls back cleanly to requesting a desktop notification PIN.
 */
export async function connectWithQrPayload(
  payload: ParsedPairingQr,
  deviceUuid: string,
  fallbackLabel: string = 'Linux Host'
): Promise<QrConnectOutcome> {
  const client = new ApiClient({ hostIp: payload.ip, hostPort: payload.port });
  const health = await client.healthCheck();
  const resolvedName = health.hostname || payload.hostname || fallbackLabel;

  if (payload.pin) {
    try {
      const res = await client.verifyPairing(deviceUuid, payload.pin, 'DeckComp Phone');
      const device: DeviceConfig = {
        id: `dev_${payload.ip}_${payload.port}`,
        name: resolvedName || res.device_name || fallbackLabel,
        hostIp: payload.ip,
        hostPort: payload.port,
        isPaired: true,
        authToken: res.token,
        lastConnected: new Date().toISOString(),
      };
      return { status: 'paired', device, hostname: resolvedName };
    } catch {
      // If QR PIN expired or was already consumed, request a fresh desktop notification PIN
    }
  }

  await client.initiatePairing(deviceUuid, 'DeckComp Phone');
  return { status: 'needs_pin', hostname: resolvedName, ip: payload.ip, port: payload.port };
}

/**
 * Reads phone clipboard and returns a parsed DeckComp QR pairing payload if present.
 */
export async function readClipboardPairingQr(): Promise<ParsedPairingQr | null> {
  try {
    const clip = await Clipboard.getStringAsync();
    return parsePairingQrPayload(clip);
  } catch {
    return null;
  }
}
