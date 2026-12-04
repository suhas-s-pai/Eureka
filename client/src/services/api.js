import axios from 'axios';
import { supabase } from './supabase';

const api = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL || '/api',
  timeout: 20000,
});

api.interceptors.request.use(async (config) => {
  if (supabase) {
    const { data } = await supabase.auth.getSession();
    const token = data?.session?.access_token;
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    const data = error?.response?.data;
    let message = data?.message || error?.message || 'An unexpected error occurred';
    if (Array.isArray(data?.details) && data.details.length > 0) {
      const detailText = data.details.map((d) => `${d.field}: ${d.message}`).join('; ');
      message = `${message} (${detailText})`;
    }
    return Promise.reject(new Error(message));
  }
);

export default api;
