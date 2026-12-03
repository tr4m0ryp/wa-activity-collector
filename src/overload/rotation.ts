import type { WASocket } from '@whiskeysockets/baileys';
import type { SocketSlot, EmitterFn, EmitResult } from './types.js';

const THROTTLE_BACKOFF_MS = 10_000;

export class SenderRotation {
  private slots: SocketSlot[] = [];
  private cursor = 0;

  addSlot(accountId: number, getSock: () => WASocket | null) {
    this.slots.push({
      accountId,
      getSock,
      lastUsedAt: 0,
      throttledUntil: 0,
    });
  }

  removeSlot(accountId: number) {
    this.slots = this.slots.filter((s) => s.accountId !== accountId);
    if (this.cursor >= this.slots.length) this.cursor = 0;
  }

  get slotCount(): number {
    return this.slots.length;
  }

  /**
   * Pick the next available socket (round-robin, skipping throttled slots).
   * Returns null when every slot is either throttled or disconnected.
   */
  private nextAvailable(): { slot: SocketSlot; sock: WASocket } | null {
    const now = Date.now();
    const len = this.slots.length;
    for (let i = 0; i < len; i++) {
      const idx = (this.cursor + i) % len;
      const slot = this.slots[idx];
      if (slot.throttledUntil > now) continue;
      const sock = slot.getSock();
      if (!sock) continue;
      this.cursor = (idx + 1) % len;
      slot.lastUsedAt = now;
      return { slot, sock };
    }
    return null;
  }

  /**
   * Send one emission through the next available rotated socket. Detects
   * WhatsApp throttle responses (status 428/515) and backs off that slot.
   */
  async emit(
    emitter: EmitterFn,
    targetJid: string,
  ): Promise<{ result: EmitResult; accountId: number } | null> {
    const pick = this.nextAvailable();
    if (!pick) return null;
    const { slot, sock } = pick;
    const result = await emitter(sock, targetJid);
    if (!result.success && result.error) {
      const errStr = result.error.toLowerCase();
      if (errStr.includes('428') || errStr.includes('515') || errStr.includes('rate')) {
        slot.throttledUntil = Date.now() + THROTTLE_BACKOFF_MS;
      }
    }
    return { result, accountId: slot.accountId };
  }

  /**
   * True when at least one slot is usable right now.
   */
  hasAvailable(): boolean {
    const now = Date.now();
    return this.slots.some((s) => s.throttledUntil <= now && s.getSock() !== null);
  }

  throttledCount(): number {
    const now = Date.now();
    return this.slots.filter((s) => s.throttledUntil > now).length;
  }

  reset() {
    this.slots = [];
    this.cursor = 0;
  }
}
