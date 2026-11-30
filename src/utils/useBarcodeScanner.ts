import { useEffect, useRef } from 'react';
import { posSound } from './audio';

interface HardwareScannerOptions {
  onScan: (barcode: string) => void;
  enabled?: boolean;
  minChars?: number;
  maxIntervalMs?: number; // Maximum time between keystrokes to consider it a hardware scanner (default: 50ms)
  playSound?: boolean;
  ignoreWithin?: string;
}

/**
 * Hook to listen for hardware barcode scanners (USB / Bluetooth HID keyboard wedge scanners)
 * Hardware scanners type the full barcode sequence in tens of milliseconds and hit Enter.
 */
export function useHardwareBarcodeScanner({
  onScan,
  enabled = true,
  minChars = 3,
  maxIntervalMs = 60,
  playSound = true,
  ignoreWithin
}: HardwareScannerOptions) {
  const onScanRef = useRef(onScan);
  useEffect(() => { onScanRef.current = onScan; }, [onScan]);
  const bufferRef = useRef<string>('');
  const lastKeyTimeRef = useRef<number>(0);

  useEffect(() => {
    if (!enabled) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (!e || typeof e.key !== 'string') return;
      if (ignoreWithin && (document.querySelector('[aria-modal="true"], [data-receipt-voucher-modal="true"], .account-transfer-overlay') || e.defaultPrevented || e.isComposing ||
          (e.target instanceof Element && e.target.closest(ignoreWithin)) || document.activeElement?.closest(ignoreWithin))) {
        bufferRef.current = '';
        lastKeyTimeRef.current = 0;
        return;
      }

      if(e.ctrlKey||e.altKey||e.metaKey||e.repeat||e.isComposing||e.defaultPrevented){
        bufferRef.current='';lastKeyTimeRef.current=0;return;
      }
      // Don't intercept function keys or modifier keys
      if (e.key === 'Shift' || e.key === 'Control' || e.key === 'Alt' || e.key === 'Meta') {
        return;
      }

      const now = Date.now();
      const elapsed = now - lastKeyTimeRef.current;
      lastKeyTimeRef.current = now;

      // If key is Enter, evaluate if we have a scanned barcode
      if (e.key === 'Enter') {
        const barcode = (bufferRef.current || '').trim();
        bufferRef.current = '';

        if (barcode && barcode.length >= minChars && elapsed <= maxIntervalMs) {
          // If the event target is not an interactive input or textarea, prevent default submission
          const target = e.target as HTMLElement | null;
          const isTextarea = target?.tagName === 'TEXTAREA';
          if (!isTextarea) {
            e.preventDefault();
          }

          if (playSound) {
            posSound.playSuccessBeep();
          }
          onScanRef.current(barcode);
        }
        return;
      }

      // If elapsed time since last key is too long (user typing manually), reset buffer
      if (elapsed > maxIntervalMs && (bufferRef.current || '').length > 0) {
        bufferRef.current = '';
      }

      // Only accumulate printable single characters
      if (e.key.length === 1) {
        bufferRef.current = (bufferRef.current || '') + e.key;
      }
    };

    const clearBuffer = () => {
      bufferRef.current = '';
      lastKeyTimeRef.current = 0;
    };
    if (ignoreWithin) document.addEventListener('focusin', clearBuffer);
    window.addEventListener('blur',clearBuffer);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('blur',clearBuffer);
      if (ignoreWithin) {
        document.removeEventListener('focusin', clearBuffer);
        clearBuffer();
      }
    };
  }, [enabled, minChars, maxIntervalMs, playSound, ignoreWithin]);
}
