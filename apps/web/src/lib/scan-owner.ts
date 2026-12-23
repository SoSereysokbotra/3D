import { useSyncExternalStore } from "react";

// Remembers which user id this browser's scans belong to, so the visitor can
// still delete them after a reload.
const KEY = "avatar-studio.user-id";
const listeners = new Set<() => void>();

export function setScanOwner(userId: string | null) {
  if (userId) localStorage.setItem(KEY, userId);
  else localStorage.removeItem(KEY);
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

export const useScanOwner = () =>
  useSyncExternalStore(
    subscribe,
    () => localStorage.getItem(KEY),
    () => null,
  );
