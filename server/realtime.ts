import { WebSocketServer, type WebSocket } from "ws";
import type { Server } from "http";
import type { MatchWithTeamsAndMarkets } from "@shared/schema";
import { storage } from "./storage";

interface MatchLiveMetadata {
  minute?: number | null;
  statusText?: string | null;
  source?: string | null;
  lastUpdate?: string | null;
}

export type RealtimeEvent =
  | { type: "match-bootstrap"; matches: MatchWithTeamsAndMarkets[] }
  | { type: "match-updated"; match: MatchWithTeamsAndMarkets }
  | { type: "match-removed"; matchId: number };

class RealtimeHub {
  private wss: WebSocketServer | undefined;
  private liveMetadata = new Map<number, MatchLiveMetadata>();

  attach(server: Server) {
    if (this.wss) {
      return this.wss;
    }

    this.wss = new WebSocketServer({ server, path: "/ws" });

    this.wss.on("connection", (socket) => {
      void this.handleConnection(socket);
    });

    return this.wss;
  }

  private async handleConnection(socket: WebSocket) {
    try {
      const matches = await storage.getMatchesWithDetails();
      const payload = matches.map((match) =>
        this.applyMetadata(match.id, match)
      );
      this.send(socket, { type: "match-bootstrap", matches: payload });
    } catch (error) {
      console.error("Failed to send bootstrap payload", error);
      socket.close();
    }
  }

  broadcast(event: RealtimeEvent) {
    if (!this.wss) return;
    const payload = JSON.stringify(event);
    this.wss.clients.forEach((client) => {
      if (client.readyState === client.OPEN) {
        client.send(payload);
      }
    });
  }

  updateMatchMetadata(matchId: number, metadata: MatchLiveMetadata | undefined) {
    if (!metadata) return;

    const current = this.liveMetadata.get(matchId) ?? {};
    const next: MatchLiveMetadata = {
      ...current,
      ...this.filterUndefined(metadata),
      lastUpdate: metadata.lastUpdate ?? new Date().toISOString(),
    };
    this.liveMetadata.set(matchId, next);
  }

  clearMatchMetadata(matchId: number) {
    this.liveMetadata.delete(matchId);
  }

  applyMetadata(matchId: number, match: MatchWithTeamsAndMarkets) {
    const metadata = this.liveMetadata.get(matchId);
    if (!metadata) return match;

    return {
      ...match,
      liveMinute: metadata.minute ?? match.liveMinute ?? null,
      liveStatusText: metadata.statusText ?? match.liveStatusText ?? null,
      liveSource: metadata.source ?? match.liveSource ?? null,
      liveLastUpdate: metadata.lastUpdate ?? match.liveLastUpdate ?? null,
    };
  }

  private filterUndefined(metadata: MatchLiveMetadata): MatchLiveMetadata {
    const cleaned: MatchLiveMetadata = {};
    if (metadata.minute !== undefined) cleaned.minute = metadata.minute;
    if (metadata.statusText !== undefined) cleaned.statusText = metadata.statusText;
    if (metadata.source !== undefined) cleaned.source = metadata.source;
    if (metadata.lastUpdate !== undefined) cleaned.lastUpdate = metadata.lastUpdate;
    return cleaned;
  }

  private send(socket: WebSocket, event: RealtimeEvent) {
    if (socket.readyState === socket.OPEN) {
      socket.send(JSON.stringify(event));
    }
  }
}

export const realtime = new RealtimeHub();

export function setupRealtime(server: Server) {
  realtime.attach(server);
}

export async function broadcastMatchSnapshot(
  matchId: number,
  options?: {
    reason?: string;
    liveMinute?: number | null;
    liveStatusText?: string | null;
    liveSource?: string | null;
  },
) {
  const match = await storage.getMatchWithDetails(matchId);
  if (!match) return;

  realtime.updateMatchMetadata(matchId, {
    minute: options?.liveMinute,
    statusText: options?.liveStatusText,
    source: options?.liveSource,
    lastUpdate: new Date().toISOString(),
  });

  const payload = realtime.applyMetadata(matchId, match);
  realtime.broadcast({ type: "match-updated", match: payload });
}

export function broadcastMatchRemoval(matchId: number) {
  realtime.clearMatchMetadata(matchId);
  realtime.broadcast({ type: "match-removed", matchId });
}
