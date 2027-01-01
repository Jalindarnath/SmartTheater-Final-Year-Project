/**
 * Central SmartTheater API Client
 * Reads standardized {"error": {"code", "message", "details"}} envelopes,
 * exposes pagination headers (X-Total-Count, X-Page, X-Page-Size),
 * rate-limit Retry-After headers, and WebSocket URL construction.
 */

export const BASE_URL = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/+$/, '');
export const TOKEN_STORAGE_KEY = 'smarttheater_token';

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
  if (explicitWs) {
    return `${explicitWs}${cleanPath}`;
  }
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

function extractFieldErrors(details) {
  const map = {};
  if (!details || !Array.isArray(details.errors)) return map;
  for (const err of details.errors) {
    const loc = Array.isArray(err.loc) ? err.loc : [];
    const field = loc[loc.length - 1];
    if (field && err.msg) {
      map[String(field)] = err.msg;
    }
  }
  return map;
}

function getAuthHeaders(extraHeaders = {}, includeJsonContentType = true) {
  const token = getStoredToken();
  const headers = {};
  if (includeJsonContentType) {
    headers['Content-Type'] = 'application/json';
  }
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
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
  const fieldErrors = extractFieldErrors(details);

  return new ApiError({
    status: response.status,
    code,
    message,
    details,
    retryAfter,
    fieldErrors,
    requestId,
  });
}

const SKIP_401_PATHS = [
  '/auth/login',
  '/auth/customer/login',
  '/auth/theater/login',
  '/auth/super-admin/login',
  '/auth/register',
  '/auth/forgot-password',
  '/auth/reset-password',
];

async function executeFetch(endpoint, options = {}, { rawResponse = false } = {}) {
  const url = `${BASE_URL}${endpoint}`;
  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;
  const config = {
    ...options,
    headers: getAuthHeaders(options.headers || {}, !isFormData),
  };

  let response;
  try {
    response = await fetch(url, config);
  } catch (networkErr) {
    throw new ApiError({
      status: 0,
      code: 'NETWORK_ERROR',
      message: networkErr?.message || 'Unable to reach SmartTheater API server.',
    });
  }

  if (!response.ok) {
    const apiErr = await parseErrorResponse(response);
    if (
      response.status === 401 &&
      unauthorizedHandler &&
      !SKIP_401_PATHS.some((p) => endpoint.startsWith(p))
    ) {
      unauthorizedHandler(apiErr);
    }
    throw apiErr;
  }

  if (rawResponse) {
    return response;
  }
  if (response.status === 204) {
    return null;
  }
  return response.json();
}

export async function request(endpoint, options = {}) {
  return executeFetch(endpoint, options);
}

export async function requestWithMeta(endpoint, options = {}) {
  const response = await executeFetch(endpoint, options, { rawResponse: true });
  const items = response.status === 204 ? [] : await response.json();
  const totalHeader = response.headers.get('X-Total-Count');
  const pageHeader = response.headers.get('X-Page');
  const pageSizeHeader = response.headers.get('X-Page-Size');
  return {
    items,
    total: totalHeader !== null ? Number(totalHeader) : Array.isArray(items) ? items.length : 0,
    page: pageHeader !== null ? Number(pageHeader) : 1,
    pageSize: pageSizeHeader !== null ? Number(pageSizeHeader) : Array.isArray(items) ? items.length : 20,
    requestId: response.headers.get('X-Request-ID'),
  };
}

export async function requestBlob(endpoint, options = {}) {
  const response = await executeFetch(endpoint, options, { rawResponse: true });
  return {
    blob: await response.blob(),
    contentType: response.headers.get('Content-Type') || 'application/octet-stream',
    contentDisposition: response.headers.get('Content-Disposition') || '',
  };
}

export const api = {
  // Health
  getHealth: () => request('/health'),
  getReady: () => request('/ready'),

  // Auth & Profile
  login: (email, password) =>
    request('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  customerLogin: (email, password) =>
    request('/auth/customer/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  theaterLogin: (email, password) =>
    request('/auth/theater/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  register: (payload) =>
    request('/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  logout: () => request('/auth/logout', { method: 'POST' }),
  getMe: () => request('/auth/me'),
  updateMe: (payload) =>
    request('/auth/me', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  changePassword: (payload) =>
    request('/auth/change-password', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getMyPreferences: () => request('/auth/me/preferences'),
  updateMyPreferences: (payload) =>
    request('/auth/me/preferences', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  exportMyData: () => request('/auth/me/export', { method: 'POST' }),
  deleteMyAccount: () => request('/auth/me', { method: 'DELETE' }),
  forgotPassword: (email) =>
    request('/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),
  resetPassword: (token, new_password) =>
    request('/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify({ token, new_password }),
    }),

  // Movies & Semantic Search
  getCities: () => request('/movies/cities'),
  discoverTheaters: (city, refresh = false) => {
    const query = toQueryString({ city, refresh: refresh ? 'true' : undefined });
    return request(`/theaters/discover?${query}`);
  },
  getMovies: (params = {}) => {
    const query = toQueryString(params);
    return request(`/movies${query ? `?${query}` : ''}`);
  },
  getMoviesPaginated: (params = {}) => {
    const query = toQueryString(params);
    return requestWithMeta(`/movies${query ? `?${query}` : ''}`);
  },
  searchMoviesSemantic: (q, limit = 8) => {
    const query = toQueryString({ q, limit });
    return request(`/movies/search/semantic?${query}`);
  },
  getMovieDetail: (id) => request(`/movies/${id}`),
  getMovieShows: (id, params = {}) => {
    const query = toQueryString(params);
    return request(`/movies/${id}/shows${query ? `?${query}` : ''}`);
  },

  // Shows & Seat Locks
  getShowSeats: (showId) => request(`/shows/${showId}/seats`),
  lockSeats: (showId, seatIds) =>
    request(`/shows/${showId}/seat-locks`, {
      method: 'POST',
      body: JSON.stringify({ seat_ids: seatIds }),
    }),
  releaseSeatLocks: (showId, seatIds = null) =>
    request(`/shows/${showId}/seat-locks`, {
      method: 'DELETE',
      body: JSON.stringify(seatIds ? { seat_ids: seatIds } : {}),
    }),

  // Bookings & Payments
  createBooking: (payload) =>
    request('/bookings', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getMyBookings: (params = {}) => {
    const query = toQueryString(params);
    return requestWithMeta(`/bookings${query ? `?${query}` : ''}`);
  },
  getBookingDetail: (bookingId) => request(`/bookings/${bookingId}`),
  getStaffBookings: (params = {}) => {
    const query = toQueryString(params);
    return requestWithMeta(`/admin/bookings${query ? `?${query}` : ''}`);
  },
  getStaffPayments: (params = {}) => {
    const query = toQueryString(params);
    return requestWithMeta(`/admin/payments${query ? `?${query}` : ''}`);
  },
  getBookingTicket: (bookingId) => request(`/bookings/${bookingId}/ticket`),
  cancelBooking: (bookingId) =>
    request(`/bookings/${bookingId}/cancel`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),
  createPaymentOrder: (bookingId) =>
    request(`/bookings/${bookingId}/payment-order`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),
  mockPayBooking: (bookingId, outcome = 'success') =>
    request(`/bookings/${bookingId}/mock-pay`, {
      method: 'POST',
      body: JSON.stringify({ outcome }),
    }),
  verifyPayment: (payload) =>
    request('/payments/verify', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Refunds
  getMyRefundRequests: (params = {}) => {
    const query = toQueryString(params);
    return requestWithMeta(`/refund-requests/mine${query ? `?${query}` : ''}`);
  },
  getStaffRefundRequests: (params = {}) => {
    const query = toQueryString(params);
    return requestWithMeta(`/refund-requests${query ? `?${query}` : ''}`);
  },
  decideRefundRequest: (refundId, action, note = '') =>
    request(`/refund-requests/${refundId}`, {
      method: 'PATCH',
      body: JSON.stringify({ action, note: note || undefined }),
    }),

  // Support Tickets (Customer)
  preprocessTicket: (subject, description) =>
    request('/support-tickets/preprocess', {
      method: 'POST',
      body: JSON.stringify({ subject, description }),
    }),
  submitTicket: (payload, { debug = false } = {}) =>
    request(`/support-tickets${debug ? '?debug=true' : ''}`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getMyTickets: (params = {}) => {
    const query = toQueryString(params);
    return requestWithMeta(`/support-tickets${query ? `?${query}` : ''}`);
  },
  getTicketDetail: (ticketId) => request(`/support-tickets/${ticketId}`),

  // Support Tickets (Staff)
  getStaffTickets: (params = {}) => {
    const query = toQueryString(params);
    return requestWithMeta(`/support-tickets/staff/all${query ? `?${query}` : ''}`);
  },
  getStaffNotifications: (unreadOnly = false) => {
    const query = toQueryString({ unread_only: unreadOnly ? 'true' : undefined });
    return request(`/support-tickets/staff/notifications${query ? `?${query}` : ''}`);
  },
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
  assignTicketCategory: (ticketId, category, reason = '') =>
    request(`/support-tickets/${ticketId}/assign-category`, {
      method: 'PATCH',
      body: JSON.stringify({ category, reason: reason || undefined }),
    }),
  correctTicketCategory: (ticketId, category, reason = '') =>
    request(`/support-tickets/${ticketId}/correct-category`, {
      method: 'PATCH',
      body: JSON.stringify({ category, reason: reason || undefined }),
    }),

  // Analytics (Admin/Staff)
  getAnalytics: (params = {}) => {
    const query = toQueryString(params);
    return request(`/admin/analytics${query ? `?${query}` : ''}`);
  },
  exportAnalyticsCsv: (params = {}) => {
    const query = toQueryString(params);
    return requestBlob(`/admin/analytics/export${query ? `?${query}` : ''}`);
  },

  // Theater Storefronts & Partner Registration
  getTheaterStorefront: (slug) => request(`/theaters/slug/${encodeURIComponent(slug)}`),
  getTheaterAnnouncements: (slug) => request(`/theaters/slug/${encodeURIComponent(slug)}/announcements`),
  getTheaterPolicy: (theaterId) => request(`/theaters/${encodeURIComponent(theaterId)}/policy`),
  registerTheater: (payload) =>
    request('/theaters/register', { method: 'POST', body: JSON.stringify(payload) }),

  // Receipt, Reschedule, Notifications & Reviews
  getBookingReceiptHtml: async (bookingId) => {
    const res = await executeFetch(`/bookings/${encodeURIComponent(bookingId)}/receipt?format=html`, { method: 'GET' }, { rawResponse: true });
    return res.text();
  },
  rescheduleBooking: (bookingId, payload) =>
    request(`/bookings/${encodeURIComponent(bookingId)}/reschedule`, { method: 'POST', body: JSON.stringify(payload) }),
  getNotifications: (unreadOnly = false) => {
    const query = toQueryString({ unread_only: unreadOnly ? 'true' : undefined });
    return request(`/notifications${query ? `?${query}` : ''}`);
  },
  markNotificationRead: (id) => request(`/notifications/${encodeURIComponent(id)}/read`, { method: 'PATCH' }),
  markAllNotificationsRead: () => request('/notifications/read-all', { method: 'POST' }),
  getMovieReviews: (movieId) => request(`/movies/${encodeURIComponent(movieId)}/reviews`),
  submitMovieReview: (movieId, payload) =>
    request(`/movies/${encodeURIComponent(movieId)}/reviews`, { method: 'POST', body: JSON.stringify(payload) }),

  // Admin Operations CRUD & ML Ops
  createAdminMovie: (payload) => request('/admin/movies', { method: 'POST', body: JSON.stringify(payload) }),
  updateAdminMovie: (movieId, payload) =>
    request(`/admin/movies/${movieId}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  deleteAdminMovie: (movieId) => request(`/admin/movies/${movieId}`, { method: 'DELETE' }),

  getAdminTheaters: () => request('/admin/theaters'),
  createAdminTheater: (payload) => request('/admin/theaters', { method: 'POST', body: JSON.stringify(payload) }),

  getAdminScreens: () => request('/admin/screens'),
  createAdminScreen: (payload) => request('/admin/screens', { method: 'POST', body: JSON.stringify(payload) }),
  updateAdminScreen: (screenId, payload) =>
    request(`/admin/screens/${screenId}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  deleteAdminScreen: (screenId) => request(`/admin/screens/${screenId}`, { method: 'DELETE' }),

  getAdminShows: (params = {}) => {
    const query = toQueryString(params);
    return requestWithMeta(`/admin/shows${query ? `?${query}` : ''}`);
  },
  createAdminShow: (payload) => request('/admin/shows', { method: 'POST', body: JSON.stringify(payload) }),
  updateAdminShow: (showId, payload) =>
    request(`/admin/shows/${showId}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  deleteAdminShow: (showId) => request(`/admin/shows/${showId}`, { method: 'DELETE' }),
  blockShowSeat: (showId, seatId) =>
    request(`/admin/shows/${showId}/seats/${seatId}/block`, { method: 'PATCH', body: JSON.stringify({}) }),
  releaseShowSeat: (showId, seatId) =>
    request(`/admin/shows/${showId}/seats/${seatId}/release`, { method: 'PATCH', body: JSON.stringify({}) }),

  getAdminDiscounts: (params = {}) => {
    const query = toQueryString(params);
    return requestWithMeta(`/admin/discount-codes${query ? `?${query}` : ''}`);
  },
  createAdminDiscount: (payload) =>
    request('/admin/discount-codes', { method: 'POST', body: JSON.stringify(payload) }),
  updateAdminDiscount: (codeId, payload) =>
    request(`/admin/discount-codes/${codeId}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  deleteAdminDiscount: (codeId) => request(`/admin/discount-codes/${codeId}`, { method: 'DELETE' }),

  getAdminStaff: (params = {}) => {
    const query = toQueryString(params);
    return requestWithMeta(`/admin/staff${query ? `?${query}` : ''}`);
  },
  createAdminStaff: (payload) => request('/admin/staff', { method: 'POST', body: JSON.stringify(payload) }),
  updateAdminStaff: (userId, payload) =>
    request(`/admin/staff/${userId}`, { method: 'PATCH', body: JSON.stringify(payload) }),

  getModelMetrics: () => request('/admin/model/metrics'),
  retrainModel: () => request('/admin/model/retrain', { method: 'POST', body: JSON.stringify({}) }),
  exportFeedback: (format = 'csv') => requestBlob(`/admin/feedback/export?format=${encodeURIComponent(format)}`),
  getAdminRules: () => request('/admin/rules'),
  updateAdminRules: (payload) => request('/admin/rules', { method: 'PUT', body: JSON.stringify(payload) }),
};
