import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ThemeProvider } from './contexts/ThemeContext';
import { AuthProvider } from './contexts/AuthContext';
import ProtectedRoute from './components/ProtectedRoute';
import AdminLayout from './components/AdminLayout';
import AdminLoginPage from './pages/AdminLoginPage';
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
            <Route path="/login" element={<AdminLoginPage />} />
            <Route path="/" element={<ProtectedModule><DashboardAnalyticsPage /></ProtectedModule>} />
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
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </ThemeProvider>
  );
}

