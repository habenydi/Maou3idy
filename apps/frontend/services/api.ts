'use client';
import axios from 'axios';
import { refreshSession } from '@/lib/authRefresh';

const API_BASE_URL = process.env.NEXT_PUBLIC_URL;

const api = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
  },
  withCredentials: true,
});

// Response interceptor - handle 401 by redirecting to login
api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const original = error.config;
    // Try one refresh + retry before giving up; a failed refresh falls through to login.
    if (
      error.response?.status === 401 &&
      typeof window !== 'undefined' &&
      original &&
      !original._retried
    ) {
      original._retried = true;
      if (await refreshSession()) return api(original);
    }
    if (error.response?.status === 401) {
      // Clear session and redirect to login
      if (typeof window !== 'undefined') {
        window.location.href = '/login';
      }
    }
    return Promise.reject(error);
  }
);

function getStoredToken(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem('access_token') || localStorage.getItem('token');
}

function unwrap<T>(request: Promise<{ data: T }>) {
  return request.then((response) => response.data);
}

export default api;

export { getStoredToken, unwrap };
