import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ThemeProvider } from './contexts/ThemeContext';
import { AuthProvider } from './contexts/AuthContext';
import ProtectedRoute from './components/ProtectedRoute';
import AdminLayout from './components/AdminLayout';
import AdminLoginPage from './pages/AdminLoginPage';
import TheaterLoginPage from './pages/TheaterLoginPage';
import DashboardAnalyticsPage from './pages/DashboardAnalyticsPage';
import StaffManagementPage from './pages/StaffManagementPage';
import MovieManagementPage from './pages/MovieManagementPage';
import ScreenSeatManagementPage from './pages/ScreenSeatManagementPage';
import ShowManagementPage from './pages/ShowManagementPage';
import PricingManagementPage from './pages/PricingManagementPage';
import BookingPaymentManagementPage from './pages/BookingPaymentManagementPage';
import RefundManagementPage from './pages/RefundManagementPage';
import DiscountsCouponsPage from './pages/DiscountsCouponsPage';
import CustomerManagementPage from './pages/CustomerManagementPage';
import SupportTicketsAdminPage from './pages/SupportTicketsAdminPage';
import ActivityLogsPage from './pages/ActivityLogsPage';
import TheaterProfilePage from './pages/TheaterProfilePage';
import CounterBookingPage from './pages/CounterBookingPage';
import QRValidatorPage from './pages/QRValidatorPage';
import TheaterOpsPage from './pages/TheaterOpsPage';
import PlatformGovernancePage from './pages/PlatformGovernancePage';
import { SUPER_ADMIN_ROLES } from './utils/formatters';

function ProtectedModule({ children }) {
  return (
    <ProtectedRoute>
      <AdminLayout>{children}</AdminLayout>
    </ProtectedRoute>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/theater-login" element={<TheaterLoginPage />} />
            <Route path="/super-admin-login" element={<AdminLoginPage />} />
            <Route path="/login" element={<TheaterLoginPage />} />
            <Route path="/" element={<ProtectedModule><DashboardAnalyticsPage /></ProtectedModule>} />
            <Route path="/theater-profile" element={<ProtectedModule><TheaterProfilePage /></ProtectedModule>} />
            <Route path="/theater-ops" element={<ProtectedModule><TheaterOpsPage /></ProtectedModule>} />
            <Route path="/counter-booking" element={<ProtectedModule><CounterBookingPage /></ProtectedModule>} />
            <Route path="/qr-validator" element={<ProtectedModule><QRValidatorPage /></ProtectedModule>} />
            <Route path="/staff" element={<ProtectedModule><StaffManagementPage /></ProtectedModule>} />
            <Route path="/movies" element={<ProtectedModule><MovieManagementPage /></ProtectedModule>} />
            <Route path="/screens" element={<ProtectedModule><ScreenSeatManagementPage /></ProtectedModule>} />
            <Route path="/shows" element={<ProtectedModule><ShowManagementPage /></ProtectedModule>} />
            <Route path="/pricing" element={<ProtectedModule><PricingManagementPage /></ProtectedModule>} />
            <Route path="/bookings" element={<ProtectedModule><BookingPaymentManagementPage /></ProtectedModule>} />
            <Route path="/refunds" element={<ProtectedModule><RefundManagementPage /></ProtectedModule>} />
            <Route path="/discounts" element={<ProtectedModule><DiscountsCouponsPage /></ProtectedModule>} />
            <Route path="/customers" element={<ProtectedModule><CustomerManagementPage /></ProtectedModule>} />
            <Route path="/tickets" element={<ProtectedModule><SupportTicketsAdminPage /></ProtectedModule>} />
            <Route path="/activity-logs" element={<ProtectedModule><ActivityLogsPage /></ProtectedModule>} />
            <Route
              path="/platform"
              element={
                <ProtectedRoute allowedRoles={SUPER_ADMIN_ROLES}>
                  <AdminLayout><PlatformGovernancePage /></AdminLayout>
                </ProtectedRoute>
              }
            />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </ThemeProvider>
  );
}

