import { reactive, readonly } from 'vue';

import { apiFetch, ApiError } from '../api/client';

export interface AuthDepartment {
  id: string;
  name: string;
  path: string;
}

export interface AuthMe {
  employeeId: string;
  name: string;
  roles: { platformAdmin: boolean; knowledgeAdmin: boolean };
  directDepartments: AuthDepartment[];
  csrfToken: string | null;
}

interface AuthState {
  user: AuthMe | null;
  loading: boolean;
}

const state = reactive<AuthState>({ user: null, loading: false });
let loaded = false;

export async function loadMe(force = false): Promise<AuthMe | null> {
  if (loaded && !force) {
    return state.user;
  }
  state.loading = true;
  try {
    state.user = await apiFetch<AuthMe>('/auth/me');
  } catch (error) {
    if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
      state.user = null;
    } else {
      throw error;
    }
  } finally {
    state.loading = false;
    loaded = true;
  }
  return state.user;
}

export async function devLogin(unionId: string): Promise<AuthMe> {
  const user = await apiFetch<AuthMe>('/auth/dev-login', {
    method: 'POST',
    body: JSON.stringify({ unionId }),
  });
  state.user = user;
  loaded = true;
  return user;
}

export async function logout(): Promise<void> {
  try {
    await apiFetch<void>('/auth/logout', {
      method: 'POST',
      headers: csrfHeaders(),
    });
  } catch {
    // Session already expired or CSRF failed; still leave the UI signed out.
  } finally {
    // Local state is cleared even if the server call failed; the server-side
    // TTL cleans up a session that could not be deleted.
    state.user = null;
    loaded = true;
  }
}

/** Drops the in-memory session after the server reports it is gone. */
export function clearSession(): void {
  state.user = null;
  loaded = true;
}

/** Headers for authenticated writes; empty when there is no CSRF token. */
export function csrfHeaders(): Record<string, string> {
  return state.user?.csrfToken ? { 'x-csrf-token': state.user.csrfToken } : {};
}

export function useAuth() {
  return {
    state: readonly(state),
    loadMe,
    devLogin,
    logout,
  };
}

/** Test helper: replaces the in-memory session without hitting the API. */
export function setSessionForTest(user: AuthMe | null): void {
  state.user = user;
  loaded = true;
}
