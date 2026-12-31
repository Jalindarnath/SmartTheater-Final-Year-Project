/**
 * Centralized IST date/time formatting, INR currency formatting, and canonical SRS enums.
 */

export const ROLES = {
  CUSTOMER: 'Customer',
  SUPPORT_STAFF: 'Support Staff',
  ADMINISTRATOR: 'Administrator',
  SUPER_ADMIN: 'Super Admin',
  THEATER_ADMIN: 'Theater Admin',
  THEATER_MANAGER: 'Theater Manager',
  BOOKING_STAFF: 'Booking Staff',
  TICKET_VALIDATOR: 'Ticket Validator',
};

export const SEAT_STATES = {
  AVAILABLE: 'Available',
  LOCKED_TEMPORARY: 'Locked_Temporary',
  BOOKING_PENDING: 'Booking_Pending',
  BOOKED: 'Booked',
  MAINTENANCE_BLOCKED: 'Maintenance_Blocked',
};

export const TICKET_STATES = [
  'Submitted',
  'PII_Sanitized',
  'Classified',
  'Auto_Routed',
  'Manual_Triage',
  'In_Progress',
  'Escalated',
  'Resolved',
  'Closed',
];

export const TICKET_PRIORITIES = [
  'P1-CRITICAL',
  'P2-HIGH',
  'P3-MEDIUM',
  'P4-LOW',
];

export const TICKET_CATEGORIES = [
  'Booking',
  'Discounts',
  'Payment',
  'Refund',
  'Seating',
  'Technical Issues',
];

export const TICKET_CATEGORY_DEPARTMENTS = {
  Booking: 'Booking Operations',
  Discounts: 'Customer Experience',
  Payment: 'Finance & Payments',
  Refund: 'Finance & Payments',
  Seating: 'Theater Operations',
  'Technical Issues': 'Technical Support',
};

export const STAFF_DEPARTMENTS = [
  'Booking Operations',
  'Customer Experience',
  'Finance & Payments',
  'Theater Operations',
  'Technical Support',
];

export const BOOKING_STATUSES = ['Pending', 'Confirmed', 'Cancelled', 'Expired'];
export const PAYMENT_STATUSES = ['Pending', 'Success', 'Failed', 'Refunded'];
export const REFUND_STATUSES = ['Pending', 'Approved', 'Rejected'];

const IST_TZ = 'Asia/Kolkata';

const inrWholeFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

const inrDecimalFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/**
 * Format an amount in Indian Rupees (INR).
 * Trims `.00` when exact unless `alwaysShowPaise` is true.
 */
export function formatINR(amount, { alwaysShowPaise = false } = {}) {
  const num = Number(amount);
  if (!Number.isFinite(num)) return '₹0';
  if (!alwaysShowPaise && Math.abs(num - Math.round(num)) < 0.005) {
    return inrWholeFormatter.format(Math.round(num));
  }
  return inrDecimalFormatter.format(num);
}

function parseDate(value) {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Format an ISO timestamp as IST date: e.g. "Mon, 7 Dec 2026".
 */
export function formatISTDate(value, { includeWeekday = true, includeYear = true } = {}) {
  const d = parseDate(value);
  if (!d) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: IST_TZ,
    weekday: includeWeekday ? 'short' : undefined,
    day: 'numeric',
    month: 'short',
    year: includeYear ? 'numeric' : undefined,
  }).format(d);
}

/**
 * Format an ISO timestamp as IST clock time: e.g. "7:30 PM".
 */
export function formatISTTime(value) {
  const d = parseDate(value);
  if (!d) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: IST_TZ,
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(d);
}

/**
 * Format an ISO timestamp as combined IST date + time: e.g. "Mon, 7 Dec 2026, 7:30 PM IST".
 */
export function formatISTDateTime(value, { showZone = false } = {}) {
  const d = parseDate(value);
  if (!d) return '—';
  const datePart = formatISTDate(d);
  const timePart = formatISTTime(d);
  return showZone ? `${datePart}, ${timePart} IST` : `${datePart}, ${timePart}`;
}

/**
 * Return YYYY-MM-DD in Asia/Kolkata timezone for API query filters (`?date=`).
 */
export function toISTDateKey(value = new Date()) {
  const d = parseDate(value);
  if (!d) return '';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: IST_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(d);
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return `${map.year}-${map.month}-${map.day}`;
}

/**
 * Generate next `count` IST calendar day objects for date tabs.
 */
export function getNextDaysIST(count = 7) {
  const now = Date.now();
  return Array.from({ length: count }, (_, idx) => {
    const dt = new Date(now + idx * 86400_000);
    const dateKey = toISTDateKey(dt);
    const weekday = new Intl.DateTimeFormat('en-IN', { timeZone: IST_TZ, weekday: 'short' }).format(dt);
    const dayNum = new Intl.DateTimeFormat('en-IN', { timeZone: IST_TZ, day: 'numeric' }).format(dt);
    const monthShort = new Intl.DateTimeFormat('en-IN', { timeZone: IST_TZ, month: 'short' }).format(dt);
    return {
      dateKey,
      weekday: idx === 0 ? 'Today' : weekday,
      dayNum,
      monthShort,
      label: `${dayNum} ${monthShort}`,
      subLabel: idx === 0 ? 'Today' : idx === 1 ? 'Tomorrow' : weekday,
    };
  });
}

export function formatDuration(minutes) {
  const total = Number(minutes);
  if (!Number.isFinite(total) || total <= 0) return '—';
  const hrs = Math.floor(total / 60);
  const mins = total % 60;
  return hrs > 0 ? `${hrs}h ${mins}m` : `${mins}m`;
}

export function formatCountdown(seconds) {
  const safe = Math.max(0, Math.floor(Number(seconds) || 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function getRemainingSeconds(expiresAt) {
  const d = parseDate(expiresAt);
  if (!d) return 0;
  return Math.max(0, Math.floor((d.getTime() - Date.now()) / 1000));
}

export function isWithinCancellationCutoff(showDatetime, cutoffHours = 2) {
  const d = parseDate(showDatetime);
  if (!d) return true;
  const cutoffMs = d.getTime() - Number(cutoffHours || 2) * 3600_000;
  return Date.now() > cutoffMs;
}

export function formatSlaRemaining(slaDueAt, status) {
  if (status === 'Resolved' || status === 'Closed') return 'Completed';
  const d = parseDate(slaDueAt);
  if (!d) return '—';
  const diffMs = d.getTime() - Date.now();
  const absMins = Math.floor(Math.abs(diffMs) / 60_000);
  const hrs = Math.floor(absMins / 60);
  const mins = absMins % 60;
  const formatted = hrs > 0 ? `${hrs}h ${mins}m` : `${mins}m`;
  return diffMs < 0 ? `Overdue by ${formatted}` : `${formatted} left`;
}

