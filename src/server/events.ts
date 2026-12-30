import { EventEmitter } from "node:events";

import { afterCommit } from "@/server/db";

/**
 * In-process live updates. Every change publishes a small "something changed"
 * event; open browsers refetch what they show. Only one Node process runs in
 * the container, so an EventEmitter is all the fan-out needed.
 */
export interface LiveEvent {
  workspaceId: string;
  /** Set for changes inside a project, so private projects only notify their members. */
  projectId?: string;
  /** e.g. `project:<id>`, `issue:<id>`, `comments:<issueId>`, `workspace:<id>` */
  topics: string[];
}

const globalForEvents = globalThis as unknown as { __projectflowBus?: EventEmitter };

export function bus(): EventEmitter {
  if (!globalForEvents.__projectflowBus) {
    const emitter = new EventEmitter();
    emitter.setMaxListeners(0);
    globalForEvents.__projectflowBus = emitter;
  }
  return globalForEvents.__projectflowBus;
}

/** Tell open browsers about a change, once it is committed and they can read it. */
export function publish(event: LiveEvent) {
  afterCommit(() => bus().emit("change", event));
}
