/** Extracts the list from either a bare array or a `{ data: [...] }` paginated payload. */
export const unwrapList = <T>(payload: unknown): T[] => {
    if (Array.isArray(payload)) return payload as T[];
    if (payload && typeof payload === 'object' && Array.isArray((payload as { data?: unknown }).data)) {
        return (payload as { data: T[] }).data;
    }
    return [];
};

/** Reads the backend's `{ error }` message from an axios-style error, falling back to `fallback`. */
export const getErrorMessage = (err: unknown, fallback: string): string => {
    if (err && typeof err === 'object' && 'response' in err) {
        return (err as { response?: { data?: { error?: string } } }).response?.data?.error ?? fallback;
    }
    return fallback;
};
