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

export const SUPER_ADMIN_ROLES = [ROLES.ADMINISTRATOR, ROLES.SUPER_ADMIN];
export const THEATER_SCOPED_ROLES = [
  ROLES.THEATER_ADMIN,
  ROLES.THEATER_MANAGER,
  ROLES.BOOKING_STAFF,
  ROLES.TICKET_VALIDATOR,
];
export const ADMIN_PORTAL_ROLES = [
  ROLES.ADMINISTRATOR,
  ROLES.SUPER_ADMIN,
  ROLES.THEATER_ADMIN,
  ROLES.THEATER_MANAGER,
  ROLES.BOOKING_STAFF,
  ROLES.TICKET_VALIDATOR,
];

export const ALL_ROLES = [
  ROLES.CUSTOMER,
  ROLES.SUPPORT_STAFF,
  ROLES.TICKET_VALIDATOR,
  ROLES.BOOKING_STAFF,
  ROLES.THEATER_MANAGER,
  ROLES.THEATER_ADMIN,
  ROLES.SUPER_ADMIN,
  ROLES.ADMINISTRATOR,
];

export const SEAT_TYPE_LABELS = {
  standard: 'Silver',
  premium: 'Gold',
  recliner: 'Platinum',
};

export const TICKET_CATEGORIES = [
  'Booking',
  'Discounts',
  'Payment',
  'Refund',
  'Seating',
  'Technical Issues',
];

export const TICKET_PRIORITIES = ['P1-CRITICAL', 'P2-HIGH', 'P3-MEDIUM', 'P4-LOW'];

export const TICKET_STATES = [
  'Auto_Routed',
  'Manual_Triage',
  'In_Progress',
  'Escalated',
  'Resolved',
  'Closed',
];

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
export const SEAT_TYPES = ['standard', 'premium', 'recliner'];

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

export function formatINR(amount, { alwaysShowPaise = false } = {}) {
  const num = Number(amount);
  if (!Number.isFinite(num)) return '₹0';
  if (!alwaysShowPaise && Math.abs(num - Math.round(num)) < 0.005) {
    return inrWholeFormatter.format(Math.round(num));
  }
  return inrDecimalFormatter.format(num);
}

export function parseDate(value) {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  const raw = String(value).trim();
  const normalized =
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(raw) ? `${raw}Z` : raw;
  const d = new Date(normalized);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function formatISTDateTime(value, { showZone = false } = {}) {
  const d = parseDate(value);
  if (!d) return '—';
  const base = d.toLocaleString('en-IN', {
    timeZone: IST_TZ,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
  return showZone ? `${base} IST` : base;
}

export function formatISTDateInput(value) {
  const d = parseDate(value);
  if (!d) return '';
  return d.toLocaleDateString('en-CA', { timeZone: IST_TZ });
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

