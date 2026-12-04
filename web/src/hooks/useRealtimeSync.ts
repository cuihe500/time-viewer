import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { itemKeys } from "@/api/items";
import { peopleKeys } from "@/api/people";
import { projectKeys } from "@/api/projects";
import { reminderKeys } from "@/api/reminders";
import type { components } from "@/api/schema";

export type RealtimeEvent = components["schemas"]["RealtimeEvent"];
export type RealtimeStatus = "connecting" | "live" | "reconnecting" | "offline";

export interface CollabToast {
  id: string;
  actorName: string;
  summary: string;
  itemId?: string;
}

const STREAM_EVENTS: ReadonlyArray<RealtimeEvent["type"]> = [
  "item.created",
  "item.updated",
  "item.deleted",
  "item.rescheduled",
  "comment.created",
  "dependency.changed",
  "project.updated",
  "project.member_joined",
];

export function useRealtimeSync(currentUserId: string) {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<RealtimeStatus>(() =>
    typeof navigator !== "undefined" && !navigator.onLine ? "offline" : "connecting",
  );
  const [toast, setToast] = useState<CollabToast | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const dismissToast = useCallback(() => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToast(null);
  }, []);

  useEffect(() => {
    const onOffline = () => setStatus("offline");
    const onOnline = () => setStatus("reconnecting");
    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);
    return () => {
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnline);
    };
  }, []);

  useEffect(() => {
    if (!currentUserId || typeof EventSource === "undefined") {
      return;
    }

    const es = new EventSource("/api/v1/events/stream", { withCredentials: true });

    const onConnected = () => {
      setStatus("live");
    };

    const handleDomainEvent = (rawEvent: MessageEvent) => {
      setStatus("live");
      let ev: RealtimeEvent | null = null;
      try {
        ev = JSON.parse(String(rawEvent.data)) as RealtimeEvent;
      } catch {
        return;
      }
      if (!ev) return;

      if (ev.type.startsWith("project.")) {
        void queryClient.invalidateQueries({ queryKey: projectKeys.all });
      }
      if (
        ev.type.startsWith("item.") ||
        ev.type === "comment.created" ||
        ev.type === "dependency.changed"
      ) {
        void queryClient.invalidateQueries({ queryKey: itemKeys.all });
        void queryClient.invalidateQueries({ queryKey: peopleKeys.all });
        void queryClient.invalidateQueries({ queryKey: reminderKeys.all });
      }

      // Surface subtle real-time toast only when ANOTHER collaborator triggered the event.
      if (ev.actor_id && ev.actor_id !== currentUserId && ev.summary) {
        if (toastTimerRef.current !== null) {
          window.clearTimeout(toastTimerRef.current);
        }
        setToast({
          id: ev.id,
          actorName: ev.actor_name || "协作者",
          summary: ev.summary,
          itemId: ev.item_id,
        });
        toastTimerRef.current = window.setTimeout(() => {
          setToast(null);
          toastTimerRef.current = null;
        }, 6500);
      }
    };

    es.addEventListener("connected", onConnected);
    for (const evType of STREAM_EVENTS) {
      es.addEventListener(evType, handleDomainEvent as EventListener);
    }

    es.onopen = () => setStatus("live");
    es.onerror = () => {
      setStatus(typeof navigator !== "undefined" && !navigator.onLine ? "offline" : "reconnecting");
    };

    return () => {
      es.removeEventListener("connected", onConnected);
      for (const evType of STREAM_EVENTS) {
        es.removeEventListener(evType, handleDomainEvent as EventListener);
      }
      es.close();
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
    };
  }, [currentUserId, queryClient]);

  return { status, toast, dismissToast };
}
