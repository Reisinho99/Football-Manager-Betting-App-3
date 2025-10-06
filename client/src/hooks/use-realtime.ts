import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { MatchWithTeamsAndMarkets } from "@shared/schema";

interface MatchRealtimeBootstrap {
  type: "match-bootstrap";
  matches: MatchWithTeamsAndMarkets[];
}

interface MatchRealtimeUpdate {
  type: "match-updated";
  match: MatchWithTeamsAndMarkets;
}

interface MatchRealtimeRemoval {
  type: "match-removed";
  matchId: number;
}

type MatchRealtimeEvent =
  | MatchRealtimeBootstrap
  | MatchRealtimeUpdate
  | MatchRealtimeRemoval;

const statusOrder: Record<string, number> = {
  LIVE: 0,
  UPCOMING: 1,
  FINISHED: 2,
};

function sortMatches(matches: MatchWithTeamsAndMarkets[]): MatchWithTeamsAndMarkets[] {
  return [...matches].sort((a, b) => {
    const statusA = statusOrder[a.status] ?? 3;
    const statusB = statusOrder[b.status] ?? 3;
    if (statusA !== statusB) return statusA - statusB;

    const timeA = new Date(a.startTime).getTime();
    const timeB = new Date(b.startTime).getTime();
    return timeB - timeA;
  });
}

function upsertMatch(
  matches: MatchWithTeamsAndMarkets[],
  incoming: MatchWithTeamsAndMarkets
): MatchWithTeamsAndMarkets[] {
  const index = matches.findIndex((match) => match.id === incoming.id);
  if (index === -1) {
    return sortMatches([...matches, incoming]);
  }

  const next = [...matches];
  next[index] = {
    ...next[index],
    ...incoming,
  };
  return sortMatches(next);
}

export function useRealtimeMatches() {
  const queryClient = useQueryClient();
  const reconnectRef = useRef<number>();

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    let socket: WebSocket | null = null;
    let isUnmounting = false;

    const connect = () => {
      const protocol = window.location.protocol === "https:" ? "wss" : "ws";
      const url = `${protocol}://${window.location.host}/ws`;
      const ws = new WebSocket(url);
      socket = ws;

      ws.onmessage = (event) => {
        try {
          const message: MatchRealtimeEvent = JSON.parse(event.data);
          if (message.type === "match-bootstrap") {
            queryClient.setQueryData<MatchWithTeamsAndMarkets[]>(['/api/matches'], sortMatches(message.matches));
            return;
          }

          if (message.type === "match-updated") {
            queryClient.setQueryData<MatchWithTeamsAndMarkets[]>(['/api/matches'], (current = []) =>
              upsertMatch(current, message.match)
            );
            return;
          }

          if (message.type === "match-removed") {
            queryClient.setQueryData<MatchWithTeamsAndMarkets[]>(['/api/matches'], (current = []) =>
              sortMatches(current.filter((match) => match.id !== message.matchId))
            );
            return;
          }
        } catch (error) {
          console.warn("Realtime message parsing failed", error);
        }
      };

      ws.onclose = () => {
        if (!isUnmounting) {
          reconnectRef.current = window.setTimeout(connect, 2000);
        }
      };

      ws.onerror = () => {
        ws.close();
      };
    };

    connect();

    return () => {
      isUnmounting = true;
      if (reconnectRef.current) {
        window.clearTimeout(reconnectRef.current);
      }
      if (socket && socket.readyState === WebSocket.OPEN) {
        socket.close();
      }
    };
  }, [queryClient]);
}
