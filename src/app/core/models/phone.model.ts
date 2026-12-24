export function normalizePhoneDigits(raw?: string | null): string {
  if (!raw) {
    return '';
  }
  const withoutExt = String(raw).split(/\b(?:ext|x)\b\.?/i)[0] ?? '';
  const digits = withoutExt.replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('1')) {
    return digits.slice(1);
  }
  return digits.slice(0, 10);
}

export function formatPhoneNumber(raw?: string | null): string {
  const digits = normalizePhoneDigits(raw);
  if (digits.length === 0) {
    return '';
  }
  if (digits.length <= 3) {
    return `(${digits}`;
  }
  if (digits.length <= 6) {
    return `(${digits.slice(0, 3)}) ${digits.slice(3)}`;
  }
  return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6, 10)}`;
}
