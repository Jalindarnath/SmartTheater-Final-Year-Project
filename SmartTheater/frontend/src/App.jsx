import React from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { ThemeProvider } from './contexts/ThemeContext';
import { AuthProvider } from './contexts/AuthContext';
import { BookingProvider } from './contexts/BookingContext';
import { CityProvider } from './contexts/CityContext';
import Navbar from './components/Navbar';
import Footer from './components/Footer';
import CitySelectorModal from './components/CitySelectorModal';
import ProtectedRoute from './components/ProtectedRoute';
import { ROLES } from './utils/formatters';

// Pages
import HomePage from './pages/HomePage';
import MovieDetailsPage from './pages/MovieDetailsPage';
import SeatSelectionPage from './pages/SeatSelectionPage';
import CheckoutPage from './pages/CheckoutPage';
import ConfirmationPage from './pages/ConfirmationPage';
import MyBookingsPage from './pages/MyBookingsPage';
import SupportPage from './pages/SupportPage';
import SupportDashboardPage from './pages/SupportDashboardPage';
import AdminAnalyticsPage from './pages/AdminAnalyticsPage';
import LoginPage from './pages/LoginPage';
import RegisterPage from './pages/RegisterPage';
import ForgotPasswordPage from './pages/ForgotPasswordPage';
import ResetPasswordPage from './pages/ResetPasswordPage';
import AccessDeniedPage from './pages/AccessDeniedPage';
import NotFoundPage from './pages/NotFoundPage';
import ProfilePage from './pages/ProfilePage';
import HoldExpiredPage from './pages/HoldExpiredPage';
import TheaterStorefrontPage from './pages/TheaterStorefrontPage';
import RegisterTheaterPage from './pages/RegisterTheaterPage';

export default function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <CityProvider>
          <BookingProvider>
          <BrowserRouter>
            <div style={{ display: 'flex', flexDirection: 'column', minHeight: '100vh', background: 'var(--bg-base)' }}>
              <Navbar />
              <CitySelectorModal />
              <main style={{ flex: 1 }}>
                <Routes>
                  {/* Public Discovery & Auth */}
                  <Route path="/" element={<HomePage />} />
                  <Route path="/movies" element={<HomePage />} />
                  <Route path="/movie/:id" element={<MovieDetailsPage />} />
                  <Route path="/theater/:slug" element={<TheaterStorefrontPage />} />
                  <Route path="/register-theater" element={<RegisterTheaterPage />} />
                  <Route path="/booking/seats/:showId" element={<SeatSelectionPage />} />
                  <Route path="/booking/hold-expired" element={<HoldExpiredPage />} />
                  <Route path="/login" element={<LoginPage />} />
                  <Route path="/register" element={<RegisterPage />} />
                  <Route path="/forgot-password" element={<ForgotPasswordPage />} />
                  <Route path="/reset-password" element={<ResetPasswordPage />} />
                  <Route path="/access-denied" element={<AccessDeniedPage />} />

                  {/* Authenticated Customer Flows */}
                  <Route
                    path="/booking/checkout"
                    element={
                      <ProtectedRoute>
                        <CheckoutPage />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/booking/confirmation/:bookingId"
                    element={
                      <ProtectedRoute>
                        <ConfirmationPage />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/my-bookings"
                    element={
                      <ProtectedRoute>
                        <MyBookingsPage />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/profile"
                    element={
                      <ProtectedRoute>
                        <ProfilePage />
                      </ProtectedRoute>
                    }
                  />

                  {/* Customer Support Hub */}
                  <Route path="/support" element={<SupportPage />} />

                  {/* Dedicated Support Dashboard & Legacy Staff Aliases */}
                  <Route
                    path="/support/dashboard"
                    element={
                      <ProtectedRoute roles={[ROLES.SUPPORT_STAFF, ROLES.ADMINISTRATOR]}>
                        <SupportDashboardPage />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/staff/tickets"
                    element={
                      <ProtectedRoute roles={[ROLES.SUPPORT_STAFF, ROLES.ADMINISTRATOR]}>
                        <Navigate to="/support/dashboard" replace />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/staff/refunds"
                    element={
                      <ProtectedRoute roles={[ROLES.SUPPORT_STAFF, ROLES.ADMINISTRATOR]}>
                        <Navigate to="/support/dashboard?tab=refunds" replace />
                      </ProtectedRoute>
                    }
                  />

                  {/* Admin Platform & AI Analytics */}
                  <Route
                    path="/admin/analytics"
                    element={
                      <ProtectedRoute roles={[ROLES.ADMINISTRATOR, ROLES.SUPPORT_STAFF]}>
                        <AdminAnalyticsPage />
                      </ProtectedRoute>
                    }
                  />

                  {/* Fallback 404 */}
                  <Route path="*" element={<NotFoundPage />} />
                </Routes>
              </main>
              <Footer />
            </div>
          </BrowserRouter>
        </BookingProvider>
        </CityProvider>
      </AuthProvider>
    </ThemeProvider>
  );
}
