import type { WASocket } from '@whiskeysockets/baileys';

export type EmitterType = 'reaction' | 'send-delete' | 'edit-churn';

export type RateTier = 'slow' | 'medium' | 'fast' | 'storm' | 'max';

export const RATE_HZ: Record<RateTier, number> = {
  slow: 2,
  medium: 5,
  fast: 10,
  storm: 50,
  max: 100,
};

export interface CampaignConfig {
  targetJid: string;
  rateTier: RateTier;
  enabledEmitters: EmitterType[];
  durationMs: number;
  maxTotalBytes: number;
}

export interface EmitResult {
  type: EmitterType;
  bytesEstimate: number;
  success: boolean;
  error?: string;
}

export type EmitterFn = (
  sock: WASocket,
  targetJid: string,
) => Promise<EmitResult>;

export interface CampaignStatus {
  running: boolean;
  startedAt: number | null;
  elapsedMs: number;
  totalSent: number;
  totalBytes: number;
  throttleEvents: number;
  rateAchieved: number;
  activeSenders: number;
  byType: Record<EmitterType, { sent: number; bytes: number; errors: number }>;
}

export interface SocketSlot {
  accountId: number;
  getSock: () => WASocket | null;
  lastUsedAt: number;
  throttledUntil: number;
}
