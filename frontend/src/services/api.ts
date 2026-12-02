import axios from 'axios';

const env: Record<string, string | undefined> = (window as unknown as { ENV?: Record<string, string> }).ENV || {};
export const BASE_URL = env.VITE_API_URL || import.meta.env.VITE_API_URL || (typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3001');
export const API_URL = `${BASE_URL}/api`;

const api = axios.create({
    baseURL: API_URL,
});

api.interceptors.request.use((config) => {
    const token = localStorage.getItem('squad_token');
    if (token) {
        config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
});

export const SESSION_EXPIRED_EVENT = 'squad:session-expired';

/** Returns the JWT `exp` claim in ms since epoch, or null if it can't be read. */
export const getTokenExpiry = (token: string): number | null => {
    try {
        const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
        return typeof payload.exp === 'number' ? payload.exp * 1000 : null;
    } catch {
        return null;
    }
};

api.interceptors.response.use(
    (response) => response,
    (error) => {
        const status = error?.response?.status;
        const url: string = error?.config?.url ?? '';
        // 401 = missing/expired/invalid token. Login failures also return 401 and are handled by the form.
        if (status === 401 && !url.includes('/auth/login') && localStorage.getItem('squad_token')) {
            window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
        }
        return Promise.reject(error);
    }
);

export default api;
