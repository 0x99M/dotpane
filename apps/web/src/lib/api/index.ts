import { ApiClient } from './client.ts';

/** The browser's client (same origin, `/api`). */
export const api = new ApiClient();

export { ApiClient, ApiError, errorMessage, isApiError } from './client.ts';
export { endpoints } from './endpoints.ts';
