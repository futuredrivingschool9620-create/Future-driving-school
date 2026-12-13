const PRODUCTION_API = 'https://future-driving-school-client.vercel.app/api';

export const API_BASE = typeof window !== 'undefined' && window.location.protocol === 'file:'
  ? PRODUCTION_API
  : import.meta.env?.VITE_API_URL || (import.meta.env?.DEV ? 'http://localhost:3001/api' : '/api');
