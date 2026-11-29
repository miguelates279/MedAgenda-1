import { parsePhoneNumberFromString } from 'libphonenumber-js/max';

export function trimRegistrationValue(value: unknown): unknown {
  return typeof value === 'string' ? value.trim() : value;
}

export function normalizeRegistrationPhone(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (!/^\+[\d\s().-]+$/.test(trimmed)) return trimmed;
  const phone = parsePhoneNumberFromString(trimmed, { extract: false });
  return phone?.isValid() ? phone.number : trimmed;
}

export function isValidRegistrationPhone(value: unknown): value is string {
  return typeof value === 'string' && /^\+[1-9]\d{6,14}$/.test(value) &&
    parsePhoneNumberFromString(value, { extract: false })?.isValid() === true;
}
