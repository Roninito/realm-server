import { AdminDashboard } from "./dashboard.js";
import { PeerDatabase } from "../database.js";

interface AdminWebSocketClient {
  ws: WebSocket;
  userId: number;
  isAdmin: boolean;
}

/**
 * Admin WebSocket handler for real-time dashboard updates
 */
export class AdminWebSocketHandler {
  private clients: Set<AdminWebSocketClient> = new Set();
  private dashboard: AdminDashboard;
  private db: PeerDatabase;
  private broadcastInterval: NodeJS.Timeout | null = null;

  constructor(dashboard: AdminDashboard, db: PeerDatabase) {
    this.dashboard = dashboard;
    this.db = db;
  }

  /**
   * Handle new admin WebSocket connection
   */
  handleConnection(ws: WebSocket, userId: number, isAdmin: boolean): void {
    const client: AdminWebSocketClient = { ws, userId, isAdmin };
    this.clients.add(client);

    // Send initial metrics
    this.sendMetrics(client);

    // Start periodic broadcasts if first client
    if (this.clients.size === 1) {
      this.startBroadcasting();
    }

    ws.onclose = () => {
      this.clients.delete(client);
      if (this.clients.size === 0) {
        this.stopBroadcasting();
      }
    };

    ws.onerror = (error) => {
      console.error("[admin-ws] WebSocket error:", error);
      this.clients.delete(client);
    };
  }

  /**
   * Broadcast metrics to all connected admin clients
   */
  broadcastMetrics(connectedCount: number): void {
    const metrics = this.dashboard.getMetrics();
    metrics.connected = connectedCount;

    const message = JSON.stringify({
      type: "metrics",
      data: metrics,
    });

    for (const client of this.clients) {
      if (client.ws.readyState === WebSocket.OPEN) {
        client.ws.send(message);
      }
    }
  }

  /**
   * Broadcast peer connection event
   */
  broadcastPeerConnected(callSign: string, wsAddress: string): void {
    const message = JSON.stringify({
      type: "peer_connected",
      data: {
        callSign,
        wsAddress,
        timestamp: new Date().toISOString(),
      },
    });

    this.broadcastToAll(message);
  }

  /**
   * Broadcast peer disconnection event
   */
  broadcastPeerDisconnected(callSign: string): void {
    const message = JSON.stringify({
      type: "peer_disconnected",
      data: {
        callSign,
        timestamp: new Date().toISOString(),
      },
    });

    this.broadcastToAll(message);
  }

  /**
   * Broadcast activity event
   */
  broadcastActivity(eventType: string, callSign: string | null, details: any): void {
    const message = JSON.stringify({
      type: "activity",
      data: {
        event: eventType,
        callSign,
        details,
        timestamp: new Date().toISOString(),
      },
    });

    this.broadcastToAll(message);
  }

  /**
   * Send metrics to a specific client
   */
  private sendMetrics(client: AdminWebSocketClient): void {
    const metrics = this.dashboard.getMetrics();
    const message = JSON.stringify({
      type: "metrics",
      data: metrics,
    });

    if (client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(message);
    }
  }

  /**
   * Broadcast message to all clients
   */
  private broadcastToAll(message: string): void {
    for (const client of this.clients) {
      if (client.ws.readyState === WebSocket.OPEN) {
        client.ws.send(message);
      }
    }
  }

  /**
   * Start periodic metric broadcasts
   */
  private startBroadcasting(): void {
    this.broadcastInterval = setInterval(() => {
      // Metrics will be updated with connected count by the server
      // This is just a heartbeat
      for (const client of this.clients) {
        if (client.ws.readyState === WebSocket.OPEN) {
          client.ws.send(JSON.stringify({ type: "ping" }));
        }
      }
    }, 5000);
  }

  /**
   * Stop periodic broadcasts
   */
  private stopBroadcasting(): void {
    if (this.broadcastInterval) {
      clearInterval(this.broadcastInterval);
      this.broadcastInterval = null;
    }
  }
}
