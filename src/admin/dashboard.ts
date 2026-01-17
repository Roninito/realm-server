import { PeerDatabase } from "../database.js";
import { AuthService } from "../auth.js";
import * as templates from "./templates.js";

interface ServerMetrics {
  connected: number;
  online: number;
  totalUsers: number;
  uptime: number;
  messagesRelayed: number;
  startTime: number;
}

export class AdminDashboard {
  private db: PeerDatabase;
  private auth: AuthService;
  private startTime: number;
  private messagesRelayed: number = 0;

  constructor(db: PeerDatabase, auth: AuthService) {
    this.db = db;
    this.auth = auth;
    this.startTime = Date.now();
  }

  /**
   * Get current server metrics
   */
  getMetrics(): ServerMetrics {
    const onlinePeers = this.db.getOnlinePeers(60000);
    const allUsers = this.db.getAllUsers();

    return {
      connected: 0, // Will be set by server
      online: onlinePeers.length,
      totalUsers: allUsers.length,
      uptime: Math.floor((Date.now() - this.startTime) / 1000),
      messagesRelayed: this.messagesRelayed,
      startTime: this.startTime,
    };
  }

  /**
   * Increment messages relayed counter
   */
  incrementMessagesRelayed(): void {
    this.messagesRelayed++;
  }

  /**
   * Get active connections (from server's peer map)
   */
  getActiveConnections(peers: Map<string, { callSign: string; ws: WebSocket; connectedAt?: Date }>): Array<{ callSign: string; wsAddress: string; connectedAt: Date }> {
    const connections: Array<{ callSign: string; wsAddress: string; connectedAt: Date }> = [];
    
    // Get peer info from database
    const allPeers = this.db.getAllPeers();
    const peerMap = new Map(allPeers.map(p => [p.callSign, p]));

    for (const [callSign, peer] of peers.entries()) {
      const peerInfo = peerMap.get(callSign);
      if (peerInfo) {
        connections.push({
          callSign,
          wsAddress: peerInfo.wsAddress,
          connectedAt: peer.connectedAt || new Date(),
        });
      }
    }

    return connections;
  }

  /**
   * Get all peers with online status
   */
  getAllPeersWithStatus(): Array<{
    callSign: string;
    wsAddress: string;
    externalIp?: string;
    lastSeen: Date;
    registeredAt: Date;
    isOnline: boolean;
  }> {
    const allPeers = this.db.getAllPeers();
    const onlinePeers = this.db.getOnlinePeers(60000);
    const onlineSet = new Set(onlinePeers.map(p => p.callSign));

    return allPeers.map(peer => ({
      ...peer,
      isOnline: onlineSet.has(peer.callSign),
    }));
  }

  /**
   * Get recent activity log
   */
  getActivityLog(limit: number = 50): Array<{
    id: number;
    eventType: string;
    callSign: string | null;
    details: any;
    timestamp: Date;
  }> {
    return this.db.getActivityLog(limit);
  }

  /**
   * Get all users
   */
  getAllUsers(): Array<{
    id: number;
    email: string;
    callSign: string;
    createdAt: Date;
    lastLogin: Date | null;
    isAdmin: boolean;
  }> {
    return this.db.getAllUsers().map(user => ({
      id: user.id,
      email: user.email,
      callSign: user.callSign,
      createdAt: new Date(user.createdAt),
      lastLogin: user.lastLogin ? new Date(user.lastLogin) : null,
      isAdmin: user.isAdmin === 1,
    }));
  }

  /**
   * Get database statistics
   */
  getDatabaseStats(): any {
    return this.db.getDatabaseStats();
  }
}
