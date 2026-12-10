import { useEffect, useRef } from 'react';
import { posSound } from './audio';
import { KeyboardBarcodeBurst } from './barcodeScanPolicy';

interface HardwareScannerOptions {
  onScan: (barcode: string) => void;
  enabled?: boolean;
  minChars?: number;
  maxIntervalMs?: number;
  playSound?: boolean;
  ignoreWithin?: string;
}

/**
 * USB and Bluetooth keyboard-wedge scanner input.
 * Normal form typing is never interpreted as a scan. In the dedicated barcode
 * field, let that field's own Enter/Tab handler submit the code exactly once.
 */
export function useHardwareBarcodeScanner({
  onScan,
  enabled = true,
  minChars = 3,
  maxIntervalMs = 125,
  playSound = true,
  ignoreWithin
}: HardwareScannerOptions) {
  const onScanRef = useRef(onScan);
  useEffect(() => { onScanRef.current = onScan; }, [onScan]);
  const burstRef = useRef(new KeyboardBarcodeBurst(minChars, maxIntervalMs));
  const lastKeyTimeRef = useRef(0);

  useEffect(() => {
    burstRef.current = new KeyboardBarcodeBurst(minChars, maxIntervalMs);
    if (!enabled) return;

    const clearBuffer = () => {
      burstRef.current.reset();
      lastKeyTimeRef.current = 0;
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (!e || typeof e.key !== 'string') return;
      if (ignoreWithin && (document.querySelector('[aria-modal="true"], [data-receipt-voucher-modal="true"], .account-transfer-overlay') || e.defaultPrevented || e.isComposing ||
          (e.target instanceof Element && e.target.closest(ignoreWithin)) || document.activeElement?.closest(ignoreWithin))) {
        clearBuffer();
        return;
      }

      if(e.ctrlKey||e.altKey||e.metaKey||e.repeat||e.isComposing||e.defaultPrevented){
        clearBuffer();
        return;
      }
      if (e.key === 'Shift' || e.key === 'Control' || e.key === 'Alt' || e.key === 'Meta') return;

      // A keyboard wedge focused on a text field behaves like normal input;
      // never add another invoice line from the same Enter event. The cashier
      // barcode input already handles its own Enter/Tab suffix.
      const target = e.target instanceof Element ? e.target : null;
      if (target?.closest('input,textarea,select,[contenteditable="true"],[contenteditable=""],[role="textbox"]')) {
        clearBuffer();
        return;
      }
      const now = Date.now();
      const elapsed = now - lastKeyTimeRef.current;
      lastKeyTimeRef.current = now;
      const barcode = burstRef.current.feed(e.key, now);

      if (barcode && barcode.length >= minChars && elapsed <= maxIntervalMs) {
        e.preventDefault();
        if (playSound) posSound.playSuccessBeep();
        onScanRef.current(barcode);
      }
    };
    if (ignoreWithin) document.addEventListener('focusin', clearBuffer);
    window.addEventListener('blur',clearBuffer);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('blur',clearBuffer);
      if (ignoreWithin) document.removeEventListener('focusin', clearBuffer);
      clearBuffer();
    };
  }, [enabled, minChars, maxIntervalMs, playSound, ignoreWithin]);
}
