import { useSyncExternalStore } from 'react';

interface LoadingEntry {
  id: string;
  label?: string;
}

let entries: LoadingEntry[] = [];
let seq = 0;
const listeners = new Set<() => void>();

interface Snapshot {
  isLoading: boolean;
  count: number;
  label: string | null;
}

let cachedSnapshot: Snapshot = {
  isLoading: false,
  count: 0,
  label: null,
};

function emitChange() {
  const latestLabel = entries.length > 0 ? entries[entries.length - 1].label || null : null;
  cachedSnapshot = {
    isLoading: entries.length > 0,
    count: entries.length,
    label: latestLabel,
  };
  listeners.forEach((listener) => listener());
}

export function beginGlobalLoading(label?: string): string {
  const id = `load_${++seq}_${Date.now()}`;
  entries = [...entries, { id, label }];
  emitChange();
  return id;
}

export function endGlobalLoading(id: string): void {
  const next = entries.filter((item) => item.id !== id);
  if (next.length !== entries.length) {
    entries = next;
    emitChange();
  }
}

export async function withGlobalLoading<T>(
  task: Promise<T> | (() => Promise<T>),
  label?: string
): Promise<T> {
  const id = beginGlobalLoading(label);
  try {
    const promise = typeof task === 'function' ? task() : task;
    return await promise;
  } finally {
    endGlobalLoading(id);
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): Snapshot {
  return cachedSnapshot;
}

export function useGlobalLoading(): Snapshot {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
