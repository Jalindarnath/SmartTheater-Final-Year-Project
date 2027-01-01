import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api } from '../services/api';
import {
  ALL_INDIAN_CITIES,
  detectNearestIndianCity,
  matchCityName,
} from '../data/indianCities';

const CITY_STORAGE_KEY = 'smarttheater_city';

const CityContext = createContext(null);

function reverseGeocodeWithTimeout(lat, lon, timeoutMs = 5000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(
    `https://nominatim.openstreetmap.org/reverse?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}&format=json&zoom=10&addressdetails=1`,
    {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    },
  )
    .then((res) => (res.ok ? res.json() : null))
    .finally(() => clearTimeout(timer));
}

export function CityProvider({ children }) {
  const [theaterCities, setTheaterCities] = useState([]);
  const [currentCity, setCurrentCityState] = useState(() => {
    try {
      return localStorage.getItem(CITY_STORAGE_KEY) || 'Nashik';
    } catch {
      return 'Nashik';
    }
  });
  const [cityModalOpen, setCityModalOpen] = useState(false);

  useEffect(() => {
    let active = true;
    api
      .getCities()
      .then((list) => {
        if (!active || !Array.isArray(list)) return;
        setTheaterCities(list);
      })
      .catch(() => {
        // Keep full Indian city catalog even if backend is temporarily unreachable
      });
    return () => {
      active = false;
    };
  }, []);

  // Merge all BookMyShow-style Indian cities with any custom DB theater cities
  const cities = useMemo(() => {
    const merged = new Set(ALL_INDIAN_CITIES);
    theaterCities.forEach((c) => {
      if (c) merged.add(c);
    });
    return Array.from(merged).sort((a, b) => a.localeCompare(b));
  }, [theaterCities]);

  const activeTheaterCities = useMemo(() => new Set(theaterCities), [theaterCities]);

  const setCity = useCallback((city, options = {}) => {
    if (!city) return;
    setCurrentCityState(city);
    setCityModalOpen(false);
    try {
      localStorage.setItem(CITY_STORAGE_KEY, city);
    } catch {
      // Ignore storage errors
    }
    // Best-effort preference sync when authenticated (silently skipped if logged out)
    if (!options.skipPersist && localStorage.getItem('smarttheater_token')) {
      api
        .getMyPreferences()
        .then((prefs) => api.updateMyPreferences({ ...prefs, preferred_city: city }))
        .catch(() => {});
    }
  }, []);

  const openCityModal = useCallback(() => setCityModalOpen(true), []);
  const closeCityModal = useCallback(() => setCityModalOpen(false), []);
  const promptCitySelection = useCallback(() => setCityModalOpen(true), []);

  const detectCity = useCallback(async () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      throw new Error('Geolocation is not supported by your browser.');
    }

    const position = await new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(resolve, reject, {
        enableHighAccuracy: false,
        timeout: 10000,
        maximumAge: 300000,
      });
    }).catch((geoErr) => {
      if (geoErr?.code === 1) {
        throw new Error('Location permission denied. Please allow location access or search your city manually.');
      }
      if (geoErr?.code === 3) {
        throw new Error('Location detection timed out. Please try again or search manually.');
      }
      throw new Error('Unable to detect your location. Please search and select your city.');
    });

    const { latitude, longitude } = position.coords;

    // 1. Try OpenStreetMap Nominatim reverse geocoding first
    try {
      const geoData = await reverseGeocodeWithTimeout(latitude, longitude, 5000);
      const addr = geoData?.address || {};
      const candidates = [
        addr.city,
        addr.town,
        addr.municipality,
        addr.state_district,
        addr.county,
        addr.suburb,
        addr.state,
      ].filter(Boolean);
      for (const candidate of candidates) {
        const matched = matchCityName(candidate, cities);
        if (matched) {
          return { city: matched, source: 'gps' };
        }
      }
    } catch {
      // Fall back to offline nearest-city coordinates below
    }

    // 2. Fallback: nearest major Indian city by coordinates (works offline too)
    const nearest = detectNearestIndianCity(latitude, longitude);
    return { city: nearest.city, source: 'nearest', distanceKm: nearest.distanceKm };
  }, [cities]);

  return (
    <CityContext.Provider
      value={{
        currentCity,
        cities,
        activeTheaterCities,
        theaterCities,
        setCity,
        cityModalOpen,
        openCityModal,
        closeCityModal,
        promptCitySelection,
        detectCity,
      }}
    >
      {children}
    </CityContext.Provider>
  );
}

export function useCity() {
  const ctx = useContext(CityContext);
  if (!ctx) {
    return {
      currentCity: 'Nashik',
      cities: ALL_INDIAN_CITIES,
      activeTheaterCities: new Set(),
      theaterCities: [],
      setCity: () => {},
      cityModalOpen: false,
      openCityModal: () => {},
      closeCityModal: () => {},
      promptCitySelection: () => {},
      detectCity: async () => ({ city: 'Nashik', source: 'fallback' }),
    };
  }
  return ctx;
}
