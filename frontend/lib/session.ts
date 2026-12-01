"use client";

import { ApiError, api } from "./api";
import { createStore } from "./store";
import type { MeInfo, StatusInfo } from "./types";

interface SessionState {
  me: MeInfo | null;
  status: StatusInfo | null;
  backendDown: boolean;
  loaded: boolean;
}

export const session = createStore<SessionState>({ me: null, status: null, backendDown: false, loaded: false });

export async function refreshSession(): Promise<void> {
  try {
    const [me, status] = await Promise.all([api<MeInfo>("/api/me"), api<StatusInfo>("/api/status")]);
    session.set({ me, status, backendDown: false, loaded: true });
  } catch (err) {
    session.set({ backendDown: err instanceof ApiError ? err.status === 0 || err.status >= 500 : true, loaded: true });
  }
}

export async function signOut(revoke = false): Promise<void> {
  try {
    await api("/api/auth/logout", { body: { revoke } });
  } finally {
    await refreshSession();
  }
}
