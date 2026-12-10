/**
 * Barcode scan policies shared by USB/Bluetooth keyboard-wedge readers and
 * mobile/laptop cameras. Never alter the characters of the scanned code:
 * leading zeros, hyphens and case may identify a specific catalogued barcode.
 */
export class CameraBarcodeGate {
  private lastCode = '';
  private lastSeenAt = -Infinity;
  private lastAcceptedAt = -Infinity;

  /**
   * Same code must leave the frame for at least 1.2 seconds before another
   * accepted scan. Distinct codes remain eligible after a short noise guard.
   */
  accept(rawCode: string, now: number = Date.now()): boolean {
    const code = rawCode.trim();
    if (!code) return false;
    const same = code === this.lastCode;
    const quietGap = now - this.lastSeenAt;
    this.lastSeenAt = now;
    if (same && quietGap < 1200) return false;
    if (same && now - this.lastAcceptedAt < 900) return false;
    if (!same && now - this.lastAcceptedAt < 250) return false;
    this.lastCode = code;
    this.lastAcceptedAt = now;
    return true;
  }

  reset(): void {
    this.lastCode = '';
    this.lastSeenAt = -Infinity;
    this.lastAcceptedAt = -Infinity;
  }
}

export class KeyboardBarcodeBurst {
  private buffer = '';
  private previousAt = -Infinity;
  private firstAt = -Infinity;
  constructor(
    private readonly minChars = 3,
    private readonly maxIntervalMs = 125,
  ) {}

  reset(): void {
    this.buffer = '';
    this.previousAt = -Infinity;
    this.firstAt = -Infinity;
  }

  /** Return a scan only on a timely Enter/Tab suffix; never on ordinary typing. */
  feed(key: string, now: number): string | null {
    const elapsed = now - this.previousAt;
    if (key === 'Enter' || key === 'Tab') {
      const barcode = this.buffer.trim();
      const firstAt = this.firstAt;
      this.reset();
      if (barcode.length >= this.minChars && elapsed >= 0 &&
          elapsed <= this.maxIntervalMs &&
          now - firstAt <= (barcode.length + 1) * this.maxIntervalMs) {
        return barcode;
      }
      return null;
    }

    if (key.length !== 1 || now - this.previousAt > this.maxIntervalMs ||
        now < this.previousAt) this.reset();
    if (key.length !== 1) return null;
    if (!this.buffer) this.firstAt = now;
    // Limit the capture size so a stuck keyboard cannot accumulate endlessly.
    this.buffer = (this.buffer + key).slice(0, 128);
    this.previousAt = now;
    return null;
  }
}
