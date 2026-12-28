import crypto from 'crypto';
import { AccessToken } from 'livekit-server-sdk';

export interface LiveKitIntegrationStatus {
  configured: boolean;
  urlConfigured: boolean;
  apiKeyConfigured: boolean;
  apiSecretConfigured: boolean;
}

export function getLiveKitConfig() {
  const url = process.env.LIVEKIT_URL?.trim() || '';
  const apiKey = process.env.LIVEKIT_API_KEY?.trim() || '';
  const apiSecret = process.env.LIVEKIT_API_SECRET?.trim() || '';
  const validUrl = /^wss?:\/\//i.test(url);

  return {
    url,
    apiKey,
    apiSecret,
    configured: Boolean(validUrl && apiKey && apiSecret),
  };
}

export function getLiveKitStatus(): LiveKitIntegrationStatus {
  const cfg = getLiveKitConfig();
  return {
    configured: cfg.configured,
    urlConfigured: Boolean(/^wss?:\/\//i.test(cfg.url)),
    apiKeyConfigured: Boolean(cfg.apiKey),
    apiSecretConfigured: Boolean(cfg.apiSecret),
  };
}

export function buildLiveKitRoomName(callId: string): string {
  const safeCallId = callId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || 'default';
  return `caredesk-${safeCallId}`;
}

export async function createLiveKitRoomToken(params: {
  callId: string;
  role: 'patient' | 'staff';
  participantName: string;
}): Promise<{ token: string; url: string; roomName: string }> {
  const cfg = getLiveKitConfig();
  if (!cfg.configured) {
    throw new Error('LiveKit Cloud is not configured; using direct browser voice instead.');
  }

  const roomName = buildLiveKitRoomName(params.callId);
  const identity = `${params.role}-${crypto.randomBytes(4).toString('hex')}`;
  const displayName = params.participantName.trim().slice(0, 60) || (params.role === 'staff' ? 'Hospital Staff' : 'Patient');

  const at = new AccessToken(cfg.apiKey, cfg.apiSecret, {
    identity,
    name: displayName,
    ttl: '2h',
  });

  at.addGrant({
    room: roomName,
    roomJoin: true,
    canPublish: true,
    canSubscribe: true,
    canPublishData: false,
  });

  const token = await at.toJwt();
  return {
    token,
    url: cfg.url,
    roomName,
  };
}
