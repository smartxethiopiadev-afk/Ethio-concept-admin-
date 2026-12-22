export const CURRICULUM_SUBJECTS: readonly string[] = [
  'Mathematics',
  'Physics',
  'Chemistry',
  'Biology',
  'English',
  'Economics',
  'History',
  'Geography',
  'Citizenship',
  'Information Technology',
  'Amharic',
  'Agriculture',
  'Aptitude / SAT',
];

export const STREAM_OPTIONS = [
  {value: 'General', label: 'General (Natural & Social)'},
  {value: 'Natural', label: 'Natural Science'},
  {value: 'Social', label: 'Social Science'},
] as const;

export const TOTAL_UNITS_PER_SUBJECT = 10;

export const STANDARD_UNIT_NUMBERS: readonly number[] = [
  1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
];

export function normalizeSubjectName(subject?: string | null): string {
  const raw = String(subject || '').trim();
  if (!raw) return '';
  const lower = raw.toLowerCase();
  if (lower === 'general' || lower === 'common' || lower === 'none') {
    return '';
  }
  if (
    lower === 'ict' ||
    lower === 'it' ||
    lower === 'info tech' ||
    lower === 'information tech' ||
    lower === 'information_technology'
  ) {
    return 'Information Technology';
  }
  return raw;
}

export function isSharedStream(stream?: string | null): boolean {
  const norm = String(stream || '').trim().toLowerCase();
  return (
    !norm ||
    norm === 'general' ||
    norm === 'common' ||
    norm === 'both' ||
    norm === 'all'
  );
}

export function formatStreamLabel(stream?: string | null): string {
  if (isSharedStream(stream)) return 'General (Natural & Social)';
  const norm = String(stream || '').trim().toLowerCase();
  if (norm.startsWith('nat')) return 'Natural';
  if (norm.startsWith('soc')) return 'Social';
  return String(stream || '').trim();
}

export function matchesStreamFilter(
  itemStream: string | null | undefined,
  filterStream: string
): boolean {
  if (!filterStream || filterStream === 'all') return true;
  const f = filterStream.trim().toLowerCase();
  const s = String(itemStream || '').trim().toLowerCase();
  if (f === 'general' || f === 'common' || f === 'both') {
    return isSharedStream(itemStream);
  }
  if (f.startsWith('nat')) {
    return isSharedStream(itemStream) || s.startsWith('nat');
  }
  if (f.startsWith('soc')) {
    return isSharedStream(itemStream) || s.startsWith('soc');
  }
  return s === f;
}

export function isSafeHttpUrl(url?: string | null): boolean {
  const raw = String(url || '').trim();
  if (!raw) return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function getPdfEmbedUrl(url: string): string {
  const raw = url.trim();
  if (!isSafeHttpUrl(raw)) return '';
  // Convert Google Drive view links into embeddable preview URLs
  const driveMatch = raw.match(
    /^https?:\/\/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/i
  );
  if (driveMatch) {
    return `https://drive.google.com/file/d/${driveMatch[1]}/preview`;
  }
  // Convert Google Docs viewer links if already absolute
  return raw;
}

export function isDirectPdfUrl(url?: string | null): boolean {
  const raw = String(url || '').trim().toLowerCase();
  if (!raw) return false;
  return (
    raw.includes('.pdf') ||
    raw.includes('drive.google.com/file/d/') ||
    raw.includes('huggingface.co/')
  );
}
