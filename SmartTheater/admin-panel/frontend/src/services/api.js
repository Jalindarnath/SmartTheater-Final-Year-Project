export const BASE_URL = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/+$/, '');
export const TOKEN_STORAGE_KEY = 'smarttheater_admin_token';

let unauthorizedHandler = null;

export function setUnauthorizedHandler(fn) {
  unauthorizedHandler = typeof fn === 'function' ? fn : null;
}

export class ApiError extends Error {
  constructor({ status, code, message, details = null, retryAfter = null, fieldErrors = {}, requestId = null }) {
    super(message || 'API request failed');
    this.name = 'ApiError';
    this.status = status;
    this.code = code || 'API_ERROR';
    this.details = details;
    this.retryAfter = retryAfter;
    this.fieldErrors = fieldErrors;
    this.requestId = requestId;
  }
}

export function getStoredToken() {
  return localStorage.getItem(TOKEN_STORAGE_KEY);
}

export function setStoredToken(token) {
  if (token) {
    localStorage.setItem(TOKEN_STORAGE_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
  }
}

export function buildWebSocketUrl(pathWithQuery) {
  const cleanPath = pathWithQuery.startsWith('/') ? pathWithQuery : `/${pathWithQuery}`;
  const explicitWs = (import.meta.env.VITE_WS_BASE_URL || '').trim().replace(/\/+$/, '');
  if (explicitWs) return `${explicitWs}${cleanPath}`;
  const apiBase = BASE_URL.startsWith('http')
    ? BASE_URL.replace(/^http/, 'ws')
    : `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}${BASE_URL}`;
  return `${apiBase}${cleanPath}`;
}

export function toQueryString(params = {}) {
  const sp = new URLSearchParams();
  Object.entries(params).forEach(([key, val]) => {
    if (val !== undefined && val !== null && val !== '') {
      sp.set(key, String(val));
    }
  });
  return sp.toString();
}

function getAuthHeaders(extraHeaders = {}, includeJsonContentType = true) {
  const token = getStoredToken();
  const headers = {};
  if (includeJsonContentType) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  return { ...headers, ...extraHeaders };
}

async function parseErrorResponse(response) {
  const retryAfterHeader = response.headers.get('Retry-After');
  const retryAfter = retryAfterHeader ? Number(retryAfterHeader) || retryAfterHeader : null;
  const requestId = response.headers.get('X-Request-ID');
  let errJson = null;
  try {
    errJson = await response.json();
  } catch {
    errJson = null;
  }
  const envelope = errJson && typeof errJson === 'object' ? errJson.error : null;
  const code = envelope?.code || errJson?.code || `HTTP_${response.status}`;
  let message =
    envelope?.message ||
    (typeof errJson?.detail === 'string' ? errJson.detail : null) ||
    errJson?.message ||
    response.statusText ||
    'API request failed';
  if (response.status === 429 && retryAfter) {
    message = `${message} (Retry after ${retryAfter}s)`;
  }
  const details = envelope?.details || (typeof errJson?.detail === 'object' ? errJson.detail : null);
  return new ApiError({ status: response.status, code, message, details, retryAfter, requestId });
}

const SKIP_401_PATHS = ['/auth/login', '/auth/theater/login', '/auth/super-admin/login'];

async function executeFetch(endpoint, options = {}, { rawResponse = false } = {}) {
  const url = `${BASE_URL}${endpoint}`;
  const config = {
    ...options,
    headers: getAuthHeaders(options.headers || {}),
  };

  let response;
  try {
    response = await fetch(url, config);
  } catch (networkErr) {
    throw new ApiError({
      status: 0,
      code: 'NETWORK_ERROR',
      message: networkErr?.message || 'Unable to reach SmartTheater backend API.',
    });
  }

  if (!response.ok) {
    const apiErr = await parseErrorResponse(response);
    const shouldClear =
      response.status === 401 && !SKIP_401_PATHS.some((p) => endpoint.startsWith(p));
    if (shouldClear && unauthorizedHandler) {
      unauthorizedHandler(apiErr);
    }
    throw apiErr;
  }

  if (rawResponse) return response;
  if (response.status === 204) return null;
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

const request = (endpoint, options = {}) => executeFetch(endpoint, options);

async function requestWithMeta(endpoint, options = {}) {
  const response = await executeFetch(endpoint, options, { rawResponse: true });
  const text = await response.text();
  const items = text ? JSON.parse(text) : [];
  return {
    items,
    total: Number(response.headers.get('X-Total-Count') ?? (Array.isArray(items) ? items.length : 0)),
    page: Number(response.headers.get('X-Page') ?? 1),
    pageSize: Number(response.headers.get('X-Page-Size') ?? (Array.isArray(items) ? items.length : 20)),
  };
}

async function requestBlob(endpoint) {
  const response = await executeFetch(endpoint, { method: 'GET' }, { rawResponse: true });
  return response.blob();
}

export const adminApi = {
  // Auth
  login: (email, password) =>
    request('/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) }),
  theaterLogin: (email, password) =>
    request('/auth/theater/login', { method: 'POST', body: JSON.stringify({ email, password }) }),
  superAdminLogin: (email, password) =>
    request('/auth/super-admin/login', { method: 'POST', body: JSON.stringify({ email, password }) }),
  logout: () => request('/auth/logout', { method: 'POST' }),
  getMe: () => request('/auth/me'),

  // 1. Dashboard & Analytics + ML Ops
  getAnalytics: (params = {}) => {
    const q = toQueryString(params);
    return request(`/admin/analytics${q ? `?${q}` : ''}`);
  },
  exportAnalyticsCsv: (params = {}) => {
    const q = toQueryString(params);
    return requestBlob(`/admin/analytics/export${q ? `?${q}` : ''}`);
  },
  getModelMetrics: () => request('/admin/model/metrics'),
  retrainModel: () => request('/admin/model/retrain', { method: 'POST', body: JSON.stringify({}) }),
  exportFeedback: (format = 'csv') => requestBlob(`/admin/feedback/export?format=${encodeURIComponent(format)}`),
  getRules: () => request('/admin/rules'),
  updateRules: (payload) => request('/admin/rules', { method: 'PUT', body: JSON.stringify(payload) }),

  // 2. Staff Management
  getStaff: (params = {}) => {
    const q = toQueryString(params);
    return requestWithMeta(`/admin/staff${q ? `?${q}` : ''}`);
  },
  createStaff: (payload) => request('/admin/staff', { method: 'POST', body: JSON.stringify(payload) }),
  updateStaff: (userId, payload) =>
    request(`/admin/staff/${userId}`, { method: 'PATCH', body: JSON.stringify(payload) }),

  // 3. Movie Management
  getMovies: (params = {}) => {
    const q = toQueryString(params);
    return requestWithMeta(`/admin/movies${q ? `?${q}` : ''}`);
  },
  createMovie: (payload) => request('/admin/movies', { method: 'POST', body: JSON.stringify(payload) }),
  updateMovie: (movieId, payload) =>
    request(`/admin/movies/${movieId}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  deleteMovie: (movieId) => request(`/admin/movies/${movieId}`, { method: 'DELETE' }),

  // 4. Theater, Screen & Seat Management
  getTheaters: () => request('/admin/theaters'),
  getMyTheater: (theaterId) => {
    const q = toQueryString({ theater_id: theaterId });
    return request(`/admin/theaters/my${q ? `?${q}` : ''}`);
  },
  updateMyTheater: (payload, theaterId) => {
    const q = toQueryString({ theater_id: theaterId });
    return request(`/admin/theaters/my${q ? `?${q}` : ''}`, { method: 'PATCH', body: JSON.stringify(payload) });
  },
  updateTheaterStatus: (theaterId, payload) =>
    request(`/admin/theaters/${theaterId}/status`, { method: 'PATCH', body: JSON.stringify(payload) }),
  createCounterBooking: (payload) =>
    request('/admin/bookings/counter', { method: 'POST', body: JSON.stringify(payload) }),
  validateQrTicket: (payload) =>
    request('/admin/tickets/validate-qr', { method: 'POST', body: JSON.stringify(payload) }),
  discoverTheaters: (city, refresh = false) => {
    const q = toQueryString({ city, refresh: refresh ? 'true' : undefined });
    return request(`/theaters/discover?${q}`);
  },
  importTheaters: (payload) =>
    request('/admin/theaters/import', { method: 'POST', body: JSON.stringify(payload) }),
  createTheater: (payload) => request('/admin/theaters', { method: 'POST', body: JSON.stringify(payload) }),
  updateTheater: (theaterId, payload) =>
    request(`/admin/theaters/${theaterId}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  getScreens: () => request('/admin/screens'),
  createScreen: (payload) => request('/admin/screens', { method: 'POST', body: JSON.stringify(payload) }),
  updateScreen: (screenId, payload) =>
    request(`/admin/screens/${screenId}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  deleteScreen: (screenId) => request(`/admin/screens/${screenId}`, { method: 'DELETE' }),
  getScreenSeats: (screenId) => request(`/admin/screens/${screenId}/seats`),
  updateScreenSeat: (screenId, seatId, payload) =>
    request(`/admin/screens/${screenId}/seats/${seatId}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  updateScreenRowType: (screenId, payload) =>
    request(`/admin/screens/${screenId}/row-type`, { method: 'PATCH', body: JSON.stringify(payload) }),

  // 5 & 6. Shows & Pricing + Show Seat Maintenance
  getShows: (params = {}) => {
    const q = toQueryString(params);
    return requestWithMeta(`/admin/shows${q ? `?${q}` : ''}`);
  },
  createShow: (payload) => request('/admin/shows', { method: 'POST', body: JSON.stringify(payload) }),
  updateShow: (showId, payload) =>
    request(`/admin/shows/${showId}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  bulkUpdateShowPricing: (payload) =>
    request('/admin/shows/bulk-pricing', { method: 'PATCH', body: JSON.stringify(payload) }),
  deleteShow: (showId) => request(`/admin/shows/${showId}`, { method: 'DELETE' }),
  getShowSeats: (showId) => request(`/shows/${showId}/seats`),
  blockShowSeat: (showId, seatId) =>
    request(`/admin/shows/${showId}/seats/${seatId}/block`, { method: 'PATCH', body: JSON.stringify({}) }),
  releaseShowSeat: (showId, seatId) =>
    request(`/admin/shows/${showId}/seats/${seatId}/release`, { method: 'PATCH', body: JSON.stringify({}) }),

  // 7. Booking & Payment Management
  getBookings: (params = {}) => {
    const q = toQueryString(params);
    return requestWithMeta(`/admin/bookings${q ? `?${q}` : ''}`);
  },
  adminCancelBooking: (bookingId) =>
    request(`/admin/bookings/${bookingId}/cancel`, { method: 'POST', body: JSON.stringify({}) }),
  getPayments: (params = {}) => {
    const q = toQueryString(params);
    return requestWithMeta(`/admin/payments${q ? `?${q}` : ''}`);
  },

  // 8. Refund Management
  getRefundRequests: (params = {}) => {
    const q = toQueryString(params);
    return requestWithMeta(`/refund-requests${q ? `?${q}` : ''}`);
  },
  decideRefund: (refundId, action, note = '') =>
    request(`/refund-requests/${refundId}`, {
      method: 'PATCH',
      body: JSON.stringify({ action, note: note || undefined }),
    }),

  // 9. Discounts & Coupons
  getDiscounts: (params = {}) => {
    const q = toQueryString(params);
    return requestWithMeta(`/admin/discount-codes${q ? `?${q}` : ''}`);
  },
  createDiscount: (payload) =>
    request('/admin/discount-codes', { method: 'POST', body: JSON.stringify(payload) }),
  updateDiscount: (codeId, payload) =>
    request(`/admin/discount-codes/${codeId}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  deleteDiscount: (codeId) => request(`/admin/discount-codes/${codeId}`, { method: 'DELETE' }),

  // 10. Customer Management
  getCustomers: (params = {}) => {
    const q = toQueryString(params);
    return requestWithMeta(`/admin/customers${q ? `?${q}` : ''}`);
  },
  getCustomerDetail: (customerId) => request(`/admin/customers/${customerId}`),
  updateCustomer: (customerId, payload) =>
    request(`/admin/customers/${customerId}`, { method: 'PATCH', body: JSON.stringify(payload) }),

  // 11. Support Ticket Management
  getTickets: (params = {}) => {
    const q = toQueryString(params);
    return requestWithMeta(`/support-tickets/staff/all${q ? `?${q}` : ''}`);
  },
  getTicketDetail: (ticketId) => request(`/support-tickets/${ticketId}`),
  updateTicket: (ticketId, payload) =>
    request(`/support-tickets/${ticketId}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  takeTicket: (ticketId, payload = {}) =>
    request(`/support-tickets/${ticketId}/take`, { method: 'PATCH', body: JSON.stringify(payload) }),
  acknowledgeTicket: (ticketId, payload = {}) =>
    request(`/support-tickets/${ticketId}/acknowledge`, { method: 'PATCH', body: JSON.stringify(payload) }),
  resolveTicket: (ticketId, payload = {}) =>
    request(`/support-tickets/${ticketId}/resolve`, { method: 'PATCH', body: JSON.stringify(payload) }),
  closeTicket: (ticketId, payload = {}) =>
    request(`/support-tickets/${ticketId}/close`, { method: 'PATCH', body: JSON.stringify(payload) }),
  reopenTicket: (ticketId, payload = {}) =>
    request(`/support-tickets/${ticketId}/reopen`, { method: 'PATCH', body: JSON.stringify(payload) }),
  correctTicketCategory: (ticketId, category, reason = '') =>
    request(`/support-tickets/${ticketId}/correct-category`, {
      method: 'PATCH',
      body: JSON.stringify({ category, reason: reason || undefined }),
    }),
  assignTicketCategory: (ticketId, category, reason = '') =>
    request(`/support-tickets/${ticketId}/assign-category`, {
      method: 'PATCH',
      body: JSON.stringify({ category, reason: reason || undefined }),
    }),
  getTicketNotifications: (unreadOnly = false) => {
    const q = toQueryString({ unread_only: unreadOnly ? 'true' : undefined });
    return request(`/support-tickets/staff/notifications${q ? `?${q}` : ''}`);
  },

  // 12. Activity Logs
  getActivityLogs: (params = {}) => {
    const q = toQueryString(params);
    return requestWithMeta(`/admin/activity-logs${q ? `?${q}` : ''}`);
  },

  // 13. Policies, Blackouts, Announcements, Closing Reports, Reconciliation & Monitoring
  getPolicies: (theaterId) => {
    const q = toQueryString({ theater_id: theaterId });
    return request(`/admin/policies${q ? `?${q}` : ''}`);
  },
  updatePolicies: (payload) =>
    request('/admin/policies', { method: 'PUT', body: JSON.stringify(payload) }),
  getBlackouts: (theaterId) => {
    const q = toQueryString({ theater_id: theaterId });
    return request(`/admin/blackouts${q ? `?${q}` : ''}`);
  },
  createBlackout: (payload) =>
    request('/admin/blackouts', { method: 'POST', body: JSON.stringify(payload) }),
  deleteBlackout: (id) => request(`/admin/blackouts/${id}`, { method: 'DELETE' }),
  getAnnouncements: (theaterId) => {
    const q = toQueryString({ theater_id: theaterId });
    return request(`/admin/announcements${q ? `?${q}` : ''}`);
  },
  createAnnouncement: (payload) =>
    request('/admin/announcements', { method: 'POST', body: JSON.stringify(payload) }),
  deleteAnnouncement: (id) => request(`/admin/announcements/${id}`, { method: 'DELETE' }),
  getDailyClosingReport: (params = {}) => {
    const q = toQueryString(params);
    return request(`/admin/reports/daily-closing${q ? `?${q}` : ''}`);
  },
  exportDailyClosingCsv: (params = {}) => {
    const q = toQueryString({ ...params, format: 'csv' });
    return requestBlob(`/admin/reports/daily-closing${q ? `?${q}` : ''}`);
  },
  reconcilePayments: (theaterId) => {
    const q = toQueryString({ theater_id: theaterId });
    return request(`/admin/payments/reconcile${q ? `?${q}` : ''}`, { method: 'POST' });
  },
  triggerLifecycleSweep: () => request('/admin/shows/lifecycle-sweep', { method: 'POST' }),
  getOpsStatus: () => request('/admin/ops/status'),
  getNotifications: () => request('/notifications'),
  markAllNotificationsRead: () => request('/notifications/read-all', { method: 'POST' }),

  // 14. Super Admin Platform Governance
  getPlatformOverview: () => request('/admin/platform/overview'),
  getPlatformTheaters: (params = {}) => {
    const q = toQueryString(params);
    return request(`/admin/platform/theaters${q ? `?${q}` : ''}`);
  },
  broadcastPlatformNotification: (payload) =>
    request('/admin/platform/broadcast', { method: 'POST', body: JSON.stringify(payload) }),
  getPlatformMoviesAudit: () => request('/admin/platform/movies-audit'),

  // 15. Bank Payout Accounts & Razorpay Route Settlements
  getPayoutAccount: (theaterId) => {
    const q = toQueryString({ theater_id: theaterId });
    return request(`/admin/payout-account${q ? `?${q}` : ''}`);
  },
  updatePayoutAccount: (payload) =>
    request('/admin/payout-account', { method: 'PUT', body: JSON.stringify(payload) }),
  updatePayoutKyc: (theaterId, kycStatus) =>
    request(`/admin/payout-account/${theaterId}/kyc`, {
      method: 'PATCH',
      body: JSON.stringify({ kyc_status: kycStatus }),
    }),
  getSettlements: (theaterId) => {
    const q = toQueryString({ theater_id: theaterId });
    return request(`/admin/settlements${q ? `?${q}` : ''}`);
  },
};

