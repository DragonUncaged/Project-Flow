"use client";

import { useEffect } from "react";
import { useQueryClient, type QueryKey } from "@tanstack/react-query";

/**
 * One shared EventSource per tab. Hooks register interest in a topic
 * (`project:<id>`, `issue:<id>`, `comments:<id>`, `workspace:<id>`) and the
 * matching React Query cache entries are invalidated when it changes.
 */
type Listener = (topics: string[]) => void;

let source: EventSource | null = null;
const listeners = new Set<Listener>();

function ensureSource() {
  if (source || typeof window === "undefined") return;
  source = new EventSource("/api/events");
  source.onmessage = (message) => {
    try {
      const { topics } = JSON.parse(message.data) as { topics: string[] };
      listeners.forEach((listener) => listener(topics));
    } catch {
      // ignore malformed events
    }
  };
}

function subscribe(listener: Listener) {
  listeners.add(listener);
  ensureSource();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && source) {
      source.close();
      source = null;
    }
  };
}

export function useLiveInvalidate(topic: string | null, queryKey: QueryKey) {
  const queryClient = useQueryClient();
  const keyString = JSON.stringify(queryKey);

  useEffect(() => {
    if (!topic) return;
    const key = JSON.parse(keyString) as QueryKey;
    return subscribe((topics) => {
      if (topics.includes(topic)) queryClient.invalidateQueries({ queryKey: key });
    });
  }, [topic, keyString, queryClient]);
}
