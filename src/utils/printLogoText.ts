// Resolve legacy defaults at display time without changing the saved business profile.
export function printLogoText(value: unknown): string {
  const text = String(value ?? '').trim();
  return !text || /^(?:al[-_ ]?(?:noor|ayham)|النور)$/i.test(text) ? 'AL-AYHAM' : text;
}
