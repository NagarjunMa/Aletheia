"use client";

import { useSyncExternalStore } from "react";

// Storage can be blocked, so the in-memory value keeps the session consistent.
const memory = new Map<string, string>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

export function readStoredValue(key: string): string {
  const held = memory.get(key);
  if (held !== undefined) return held;
  try {
    return window.localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

function persist(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // The choice is then forgotten on the next visit.
  }
}

export function writeStoredValue(key: string, value: string) {
  memory.set(key, value);
  persist(key, value);
  listeners.forEach((listener) => listener());
}

/** Remembers a value for the next visit without changing what is on screen. */
export function writeForNextVisit(key: string, value: string) {
  memory.set(key, readStoredValue(key));
  persist(key, value);
}

/** Per-browser convenience value; null on the server and first render. */
export function useStoredValue(key: string): string | null {
  return useSyncExternalStore<string | null>(
    subscribe,
    () => readStoredValue(key),
    () => null,
  );
}
