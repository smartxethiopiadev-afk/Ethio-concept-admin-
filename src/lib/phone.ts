/**
 * Ethiopian phone number normalization helpers.
 * Treats 0911245890, +251911245890, 251911245890, 911245890,
 * and 0712883401, +251712883401, 251712883401, 712883401 identically.
 */
export function normalizeEthPhoneKey(raw: string | null | undefined): string {
  const digits = String(raw || '').replace(/\D+/g, '');
  if (!digits) return '';
  if (digits.startsWith('251') && digits.length >= 12) {
    return digits.slice(3, 12);
  }
  if (digits.startsWith('00251') && digits.length >= 14) {
    return digits.slice(5, 14);
  }
  if (digits.startsWith('0') && digits.length >= 10) {
    return digits.slice(1, 10);
  }
  if (digits.length === 9 && (digits.startsWith('9') || digits.startsWith('7'))) {
    return digits;
  }
  return digits;
}

export function looksLikePhoneQuery(query: string): boolean {
  const trimmed = query.trim();
  if (!trimmed) return false;
  const digits = trimmed.replace(/\D+/g, '');
  return digits.length >= 4 && /^[\d\s+\-()]+$/.test(trimmed);
}

export function phoneMatchesQuery(
  phone: string | null | undefined,
  query: string
): boolean {
  const q = query.trim();
  if (!q) return true;
  const rawPhone = String(phone || '');
  if (rawPhone.toLowerCase().includes(q.toLowerCase())) return true;

  const qDigits = q.replace(/\D+/g, '');
  if (qDigits.length < 4) return false;

  const phoneKey = normalizeEthPhoneKey(rawPhone);
  const queryKey = normalizeEthPhoneKey(q);

  if (phoneKey && queryKey && phoneKey.includes(queryKey)) return true;
  // Also handle partial queries like "251911" or "0911"
  const strippedQuery = qDigits.startsWith('00251')
    ? qDigits.slice(5)
    : qDigits.startsWith('251')
      ? qDigits.slice(3)
      : qDigits.startsWith('0')
        ? qDigits.slice(1)
        : qDigits;
  if (strippedQuery.length >= 3 && phoneKey.includes(strippedQuery)) return true;
  return false;
}
