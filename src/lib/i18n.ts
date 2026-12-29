import type { Lang, Priority, SectionId, ShootStatus, UserRole } from '../types';

export const STATUS_ORDER: ShootStatus[] = [
  'not_started',
  'in_progress',
  'shot',
  'needs_reshoot',
  'approved',
];

export const PRIORITY_ORDER: Priority[] = ['high', 'medium', 'low'];

export const STATUS_LABELS: Record<
  ShootStatus,
  { ar: string; en: string; textClass: string; barClass: string; washClass: string }
> = {
  not_started: {
    ar: 'لم يبدأ',
    en: 'Not Started',
    textClass: 'text-[#52625F]',
    barClass: 'bg-[#8E9C98]',
    washClass: 'bg-[#EEF1EE]',
  },
  in_progress: {
    ar: 'قيد التصوير',
    en: 'In Progress',
    textClass: 'text-[#8B5C0C]',
    barClass: 'bg-[#C48E29]',
    washClass: 'bg-[#FAF2E1]',
  },
  shot: {
    ar: 'تم التصوير',
    en: 'Shot',
    textClass: 'text-[#1E5C8A]',
    barClass: 'bg-[#2E74A8]',
    washClass: 'bg-[#E6F0F8]',
  },
  needs_reshoot: {
    ar: 'يحتاج إعادة',
    en: 'Needs Reshoot',
    textClass: 'text-[#9B2C3C]',
    barClass: 'bg-[#BD3E50]',
    washClass: 'bg-[#F9E8EB]',
  },
  approved: {
    ar: 'معتمد',
    en: 'Approved',
    textClass: 'text-[#1F6546]',
    barClass: 'bg-[#2D825D]',
    washClass: 'bg-[#E5F2EC]',
  },
};

export const PRIORITY_LABELS: Record<Priority, { ar: string; en: string; textClass: string }> = {
  high: { ar: 'عالية', en: 'High', textClass: 'text-[#9B2C3C]' },
  medium: { ar: 'متوسطة', en: 'Medium', textClass: 'text-[#8B5C0C]' },
  low: { ar: 'منخفضة', en: 'Low', textClass: 'text-[#5B6B68]' },
};

export const ROLE_LABELS: Record<UserRole, { ar: string; en: string }> = {
  owner: { ar: 'مالك المشروع', en: 'Owner' },
  editor: { ar: 'محرر', en: 'Editor' },
  viewer: { ar: 'مشاهد', en: 'Viewer' },
};

export const ROLE_DESCRIPTIONS: Record<Exclude<UserRole, 'owner'>, { ar: string; en: string }> = {
  editor: {
    ar: 'يمكنك إضافة وتعديل الخطط والأماكن واللقطات والمهام والملاحظات ورفع الصور والملفات مع الفريق.',
    en: 'You can add and edit plans, locations, shots, tasks, notes, and upload photos and files with the team.',
  },
  viewer: {
    ar: 'يمكنك تصفح الخطط والصور والألبومات والملاحظات والملفات بوضوح (قراءة فقط بدون تعديل أو حذف).',
    en: 'You can browse plans, photos, albums, notes, and files (read-only access without editing or deleting).',
  },
};

export const DEFAULT_SECTION_LABELS: Record<SectionId, { ar: string; en: string }> = {
  overview: { ar: 'الرئيسية', en: 'Overview' },
  plans: { ar: 'خطط التصوير', en: 'Shoot Plans' },
  locations: { ar: 'الأماكن والغرف', en: 'Locations' },
  gallery: { ar: 'معرض الصور', en: 'Gallery' },
  shots: { ar: 'اللقطات', en: 'Shots' },
  tasks: { ar: 'المهام', en: 'Tasks' },
  calendar: { ar: 'التقويم', en: 'Calendar' },
  notes: { ar: 'الملاحظات', en: 'Notes' },
  files: { ar: 'الملفات', en: 'Files' },
  settings: { ar: 'الإعدادات', en: 'Settings' },
};

export const SHOT_TYPE_SUGGESTIONS: Record<Lang, string[]> = {
  ar: ['واسعة', 'متوسطة', 'قريبة', 'تفصيلية', 'علوية', 'بانوراما / ٣٦٠°', 'مدخل / ممر', 'حركة'],
  en: ['Wide', 'Medium', 'Close-up', 'Detail', 'Overhead', 'Panorama / 360°', 'Establishing', 'Motion'],
};

export const ANGLE_SUGGESTIONS: Record<Lang, string[]> = {
  ar: ['مستوى العين', 'منخفضة', 'مرتفعة', 'جانبية', 'مواجهة مباشرة', 'زاوية مائلة'],
  en: ['Eye level', 'Low angle', 'High angle', 'Side profile', 'Straight-on', 'Three-quarter'],
};

export const LENS_SUGGESTIONS = ['14mm', '16mm', '24mm', '35mm', '50mm', '85mm', '24-70mm', '70-200mm'];

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / Math.pow(1024, i);
  return `${val >= 10 || i === 0 ? Math.round(val) : val.toFixed(1)} ${units[i]}`;
}

export function formatDateTime(iso: string, lang: Lang): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat(lang === 'ar' ? 'ar-SA-u-nu-latn' : 'en-GB', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

export function formatShortDate(dateStr: string, lang: Lang): string {
  if (!dateStr) return '—';
  const parts = dateStr.split('-');
  if (parts.length !== 3) return dateStr;
  const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  if (Number.isNaN(d.getTime())) return dateStr;
  return new Intl.DateTimeFormat(lang === 'ar' ? 'ar-SA-u-nu-latn' : 'en-GB', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }).format(d);
}

export function getMonthLabel(year: number, monthIndex: number, lang: Lang): string {
  const d = new Date(year, monthIndex, 1);
  return new Intl.DateTimeFormat(lang === 'ar' ? 'ar-SA-u-nu-latn' : 'en-US', {
    month: 'long',
    year: 'numeric',
  }).format(d);
}

export function t(lang: Lang, ar: string, en: string): string {
  return lang === 'ar' ? ar : en;
}
