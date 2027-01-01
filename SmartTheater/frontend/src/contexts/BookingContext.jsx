import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { api, BASE_URL, getStoredToken } from '../services/api';
import { formatCountdown, getRemainingSeconds } from '../utils/formatters';

const BookingContext = createContext(null);

export function BookingProvider({ children }) {
  const [selectedMovie, setSelectedMovie] = useState(null);
  const [selectedShow, setSelectedShow] = useState(null);
  const [selectedSeats, setSelectedSeats] = useState([]);

  const [activeLock, setActiveLock] = useState(null); // { showId, seatIds, seatLabels, expiresAt }
  const [holdSecondsRemaining, setHoldSecondsRemaining] = useState(0);
  const [isHoldActive, setIsHoldActive] = useState(false);
  const [holdExpired, setHoldExpired] = useState(false);
  const [hasPaymentOrder, setHasPaymentOrder] = useState(false);

  const activeLockRef = useRef(null);
  const hasPaymentOrderRef = useRef(false);

  useEffect(() => {
    activeLockRef.current = activeLock;
  }, [activeLock]);

  useEffect(() => {
    hasPaymentOrderRef.current = hasPaymentOrder;
  }, [hasPaymentOrder]);

  // Real countdown synchronized with server expires_at
  useEffect(() => {
    if (!isHoldActive || !activeLock?.expiresAt) {
      return undefined;
    }

    const syncTick = () => {
      const rem = getRemainingSeconds(activeLock.expiresAt);
      setHoldSecondsRemaining(rem);
      if (rem <= 0) {
        setIsHoldActive(false);
        setHoldExpired(true);
      }
    };

    syncTick();
    const timer = setInterval(syncTick, 1000);
    return () => clearInterval(timer);
  }, [isHoldActive, activeLock]);

  // Release unpromoted Redis hold on tab close / reload
  useEffect(() => {
    const handlePageHide = () => {
      const lock = activeLockRef.current;
      if (!lock || hasPaymentOrderRef.current) return;
      const token = getStoredToken();
      if (!token) return;
      try {
        fetch(`${BASE_URL}/shows/${lock.showId}/seat-locks`, {
          method: 'DELETE',
          keepalive: true,
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ seat_ids: lock.seatIds }),
        });
      } catch {
        // Best effort unload cleanup
      }
    };
    window.addEventListener('pagehide', handlePageHide);
    return () => window.removeEventListener('pagehide', handlePageHide);
  }, []);

  const toggleSeat = (seat) => {
    setSelectedSeats((prev) => {
      const exists = prev.some((s) => s.id === seat.id);
      if (exists) {
        return prev.filter((s) => s.id !== seat.id);
      }
      if (prev.length >= 10) {
        return prev;
      }
      return [...prev, seat];
    });
  };

  const acquireSeatLocks = useCallback(async (showId, seats) => {
    const seatIds = seats.map((s) => s.id);
    const lockRes = await api.lockSeats(showId, seatIds);
    const rem = getRemainingSeconds(lockRes.expires_at);
    const lockObj = {
      showId,
      seatIds: lockRes.seat_ids || seatIds,
      seatLabels: lockRes.seat_labels || seats.map((s) => s.seat_label),
      expiresAt: lockRes.expires_at,
    };
    setActiveLock(lockObj);
    setHoldSecondsRemaining(rem);
    setIsHoldActive(rem > 0);
    setHoldExpired(rem <= 0);
    setHasPaymentOrder(false);
    return lockRes;
  }, []);

  const releaseActiveLock = useCallback(async () => {
    const lock = activeLockRef.current;
    setActiveLock(null);
    setIsHoldActive(false);
    setHoldSecondsRemaining(0);
    setHasPaymentOrder(false);
    if (lock?.showId && lock?.seatIds?.length) {
      try {
        await api.releaseSeatLocks(lock.showId, lock.seatIds);
      } catch {
        // Lock may have already expired or moved to Booking_Pending
      }
    }
  }, []);

  const markHoldPromotedToOrder = useCallback(() => {
    setHasPaymentOrder(true);
  }, []);

  const clearHoldExpired = useCallback(() => {
    setHoldExpired(false);
  }, []);

  const clearBooking = useCallback(() => {
    setSelectedMovie(null);
    setSelectedShow(null);
    setSelectedSeats([]);
    setActiveLock(null);
    setIsHoldActive(false);
    setHoldSecondsRemaining(0);
    setHoldExpired(false);
    setHasPaymentOrder(false);
  }, []);

  const isWeekendIST = (() => {
    const dtStr = selectedShow?.show_datetime;
    if (!dtStr) return false;
    try {
      const wkDay = new Intl.DateTimeFormat('en-US', {
        weekday: 'short',
        timeZone: 'Asia/Kolkata',
      }).format(new Date(dtStr));
      return wkDay === 'Sat' || wkDay === 'Sun';
    } catch {
      return false;
    }
  })();
  const weekendMultiplier = isWeekendIST
    ? Number(selectedShow?.weekend_multiplier ?? 1.0) || 1.0
    : 1.0;

  const ticketSubtotal = +selectedSeats
    .reduce((sum, s) => sum + +(Number(s.price || 0) * weekendMultiplier).toFixed(2), 0)
    .toFixed(2);
  const feeRate = Number(selectedShow?.convenience_fee ?? 40.0);
  const gstRate = Number(selectedShow?.gst_rate ?? 0.18);
  const convenienceFee = selectedSeats.length > 0 ? +feeRate.toFixed(2) : 0.0;
  const gstOnFee = convenienceFee > 0 ? +(convenienceFee * gstRate).toFixed(2) : 0.0;
  const totalAmount = +(ticketSubtotal + convenienceFee + gstOnFee).toFixed(2);

  const formattedTimer = () => formatCountdown(holdSecondsRemaining);

  return (
    <BookingContext.Provider
      value={{
        selectedMovie,
        setSelectedMovie,
        selectedShow,
        setSelectedShow,
        selectedSeats,
        setSelectedSeats,
        toggleSeat,
        activeLock,
        holdSecondsRemaining,
        formattedTimer,
        weekendMultiplier,
        isHoldActive,
        holdExpired,
        hasPaymentOrder,
        acquireSeatLocks,
        releaseActiveLock,
        markHoldPromotedToOrder,
        clearHoldExpired,
        clearBooking,
        ticketSubtotal,
        convenienceFee,
        gstOnFee,
        totalAmount,
      }}
    >
      {children}
    </BookingContext.Provider>
  );
}

export function useBooking() {
  const context = useContext(BookingContext);
  if (!context) throw new Error('useBooking must be used within BookingProvider');
  return context;
}
