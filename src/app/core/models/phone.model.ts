export interface CountryDialOption {
  code: string;
  iso: string;
  flag: string;
  label: string;
  dialCode: string;
  placeholder: string;
}

export const COUNTRY_DIAL_OPTIONS: CountryDialOption[] = [
  { code: 'DO', iso: 'DO', flag: '🇩🇴', label: 'República Dominicana', dialCode: '+1', placeholder: '(809) 555-0000' },
  { code: 'US', iso: 'US', flag: '🇺🇸', label: 'Estados Unidos', dialCode: '+1', placeholder: '(305) 555-0100' },
  { code: 'PR', iso: 'PR', flag: '🇵🇷', label: 'Puerto Rico', dialCode: '+1', placeholder: '(787) 555-0100' },
  { code: 'ES', iso: 'ES', flag: '🇪🇸', label: 'España', dialCode: '+34', placeholder: '612 345 678' },
  { code: 'CO', iso: 'CO', flag: '🇨🇴', label: 'Colombia', dialCode: '+57', placeholder: '300 123 4567' },
  { code: 'MX', iso: 'MX', flag: '🇲🇽', label: 'México', dialCode: '+52', placeholder: '55 1234 5678' },
  { code: 'VE', iso: 'VE', flag: '🇻🇪', label: 'Venezuela', dialCode: '+58', placeholder: '412 123 4567' },
  { code: 'PA', iso: 'PA', flag: '🇵🇦', label: 'Panamá', dialCode: '+507', placeholder: '6123 4567' },
  { code: 'CR', iso: 'CR', flag: '🇨🇷', label: 'Costa Rica', dialCode: '+506', placeholder: '8123 4567' },
  { code: 'AR', iso: 'AR', flag: '🇦🇷', label: 'Argentina', dialCode: '+54', placeholder: '11 1234 5678' },
  { code: 'CL', iso: 'CL', flag: '🇨🇱', label: 'Chile', dialCode: '+56', placeholder: '9 1234 5678' },
  { code: 'PE', iso: 'PE', flag: '🇵🇪', label: 'Perú', dialCode: '+51', placeholder: '912 345 678' },
  { code: 'GB', iso: 'GB', flag: '🇬🇧', label: 'Reino Unido', dialCode: '+44', placeholder: '7700 900123' },
  { code: 'FR', iso: 'FR', flag: '🇫🇷', label: 'Francia', dialCode: '+33', placeholder: '6 12 34 56 78' },
];

export const DEFAULT_COUNTRY_CODE = 'DO';

const NON_NANP_DIALS = [...new Set(COUNTRY_DIAL_OPTIONS.map((c) => c.dialCode).filter((d) => d !== '+1'))]
  .sort((a, b) => b.length - a.length);

export function getCountryOption(codeOrDial?: string | null): CountryDialOption {
  if (!codeOrDial) return COUNTRY_DIAL_OPTIONS[0];
  const byCode = COUNTRY_DIAL_OPTIONS.find((c) => c.code === codeOrDial || c.iso === codeOrDial);
  if (byCode) return byCode;
  const byDial = COUNTRY_DIAL_OPTIONS.find((c) => c.dialCode === codeOrDial);
  return byDial ?? COUNTRY_DIAL_OPTIONS[0];
}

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

export function formatNanpDigits(digits: string): string {
  const clean = digits.replace(/\D/g, '').slice(0, 10);
  if (clean.length === 0) return '';
  if (clean.length <= 3) return `(${clean}`;
  if (clean.length <= 6) return `(${clean.slice(0, 3)}) ${clean.slice(3)}`;
  return `(${clean.slice(0, 3)}) ${clean.slice(3, 6)}-${clean.slice(6, 10)}`;
}

function formatGroupedInternational(digits: string): string {
  const clean = digits.replace(/\D/g, '').slice(0, 12);
  if (clean.length <= 3) return clean;
  if (clean.length <= 6) return `${clean.slice(0, 3)} ${clean.slice(3)}`;
  if (clean.length <= 10) return `${clean.slice(0, 3)} ${clean.slice(3, 6)} ${clean.slice(6)}`;
  return `${clean.slice(0, 3)} ${clean.slice(3, 6)} ${clean.slice(6, 9)} ${clean.slice(9)}`;
}

export function splitPhoneWithCountry(raw?: string | null): {
  countryCode: string;
  dialCode: string;
  localNumber: string;
} {
  const text = (raw ?? '').trim();
  if (!text) {
    return { countryCode: DEFAULT_COUNTRY_CODE, dialCode: '+1', localNumber: '' };
  }

  const normalized = text.replace(/\s+/g, '');
  if (normalized.startsWith('+')) {
    for (const dial of NON_NANP_DIALS) {
      if (normalized.startsWith(dial)) {
        const option = COUNTRY_DIAL_OPTIONS.find((c) => c.dialCode === dial)!;
        const localDigits = normalized.slice(dial.length).replace(/\D/g, '');
        return {
          countryCode: option.code,
          dialCode: option.dialCode,
          localNumber: formatGroupedInternational(localDigits),
        };
      }
    }
    if (normalized.startsWith('+1')) {
      const localDigits = normalized.slice(2).replace(/\D/g, '');
      return {
        countryCode: DEFAULT_COUNTRY_CODE,
        dialCode: '+1',
        localNumber: formatNanpDigits(localDigits),
      };
    }
  }

  return {
    countryCode: DEFAULT_COUNTRY_CODE,
    dialCode: '+1',
    localNumber: formatNanpDigits(normalizePhoneDigits(text)),
  };
}

export function formatPhoneForCountry(raw?: string | null, dialCode = '+1'): string {
  if (!raw) return '';
  if (dialCode === '+1') {
    return formatNanpDigits(normalizePhoneDigits(raw));
  }
  const digits = String(raw).replace(/\D/g, '');
  return formatGroupedInternational(digits);
}

export function composeInternationalPhone(dialCode: string, localNumber: string): string {
  const digits = (localNumber ?? '').replace(/\D/g, '');
  if (!digits) return '';
  const cleanDial = (dialCode || '+1').trim();
  if (cleanDial === '+1') {
    return formatNanpDigits(digits);
  }
  return `${cleanDial} ${formatGroupedInternational(digits)}`;
}

export function formatPhoneNumber(raw?: string | null): string {
  const text = (raw ?? '').trim();
  if (!text) {
    return '';
  }
  if (text.startsWith('+')) {
    const split = splitPhoneWithCountry(text);
    if (split.dialCode !== '+1') {
      return split.localNumber ? `${split.dialCode} ${split.localNumber}` : '';
    }
    return split.localNumber;
  }
  return formatNanpDigits(normalizePhoneDigits(text));
}

export function normalizePhoneForWhatsApp(raw?: string | null): string {
  const text = (raw ?? '').trim();
  if (!text) return '';
  const digits = text.replace(/\D+/g, '');
  if (!digits) return '';
  if (text.startsWith('+')) {
    return digits;
  }
  return digits.length === 10 ? `1${digits}` : digits;
}

export function isValidPhoneNumber(localNumber?: string | null, dialCode = '+1'): boolean {
  const cleanDial = (dialCode || '+1').trim();
  if (cleanDial === '+1') {
    return normalizePhoneDigits(localNumber).length === 10;
  }
  const digits = (localNumber ?? '').replace(/\D/g, '');
  return digits.length >= 7 && digits.length <= 12;
}
