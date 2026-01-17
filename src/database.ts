import { Database } from "bun:sqlite";
import type { PeerInfo } from "./types.js";

/**
 * Database manager for peer registry
 */
export class PeerDatabase {
  private db: Database;

  constructor(dbPath: string = "realm.db") {
    this.db = new Database(dbPath);
    this.initSchema();
  }

  private initSchema() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS peers (
        callSign TEXT PRIMARY KEY,
        wsAddress TEXT NOT NULL,
        externalIp TEXT,
        lastSeen TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        registeredAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );

      CREATE INDEX IF NOT EXISTS idx_last_seen ON peers(lastSeen);

      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email TEXT UNIQUE NOT NULL,
        callSign TEXT UNIQUE NOT NULL,
        passwordHash TEXT NOT NULL,
        token TEXT UNIQUE,
        createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        lastLogin TIMESTAMP,
        isAdmin BOOLEAN DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS sessions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        userId INTEGER NOT NULL,
        token TEXT UNIQUE NOT NULL,
        expiresAt TIMESTAMP NOT NULL,
        createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (userId) REFERENCES users(id)
      );

      CREATE TABLE IF NOT EXISTS activity_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        eventType TEXT NOT NULL,
        callSign TEXT,
        details TEXT,
        timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );

      CREATE INDEX IF NOT EXISTS idx_activity_timestamp ON activity_log(timestamp);
      CREATE INDEX IF NOT EXISTS idx_sessions_token ON sessions(token);
      CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expiresAt);
    `);
  }

  /**
   * Register or update a peer
   */
  registerPeer(callSign: string, wsAddress: string, externalIp?: string): void {
    const stmt = this.db.prepare(`
      INSERT INTO peers (callSign, wsAddress, externalIp, lastSeen, registeredAt)
      VALUES (?, ?, ?, CURRENT_TIMESTAMP, COALESCE((SELECT registeredAt FROM peers WHERE callSign = ?), CURRENT_TIMESTAMP))
      ON CONFLICT(callSign) DO UPDATE SET
        wsAddress = excluded.wsAddress,
        externalIp = excluded.externalIp,
        lastSeen = CURRENT_TIMESTAMP
    `);
    stmt.run(callSign, wsAddress, externalIp || null, callSign);
  }

  /**
   * Update last seen timestamp
   */
  updateLastSeen(callSign: string): void {
    const stmt = this.db.prepare(`
      UPDATE peers SET lastSeen = CURRENT_TIMESTAMP WHERE callSign = ?
    `);
    stmt.run(callSign);
  }

  /**
   * Get peer info if online (within timeout)
   */
  getPeer(callSign: string, timeoutMs: number = 60000): PeerInfo | null {
    const stmt = this.db.prepare(`
      SELECT callSign, wsAddress, externalIp, lastSeen, registeredAt
      FROM peers
      WHERE callSign = ? AND (julianday('now') - julianday(lastSeen)) * 86400000 < ?
    `);
    const row = stmt.get(callSign, timeoutMs) as any;
    
    if (!row) return null;

    return {
      callSign: row.callSign,
      wsAddress: row.wsAddress,
      externalIp: row.externalIp || undefined,
      lastSeen: new Date(row.lastSeen),
      registeredAt: new Date(row.registeredAt),
    };
  }

  /**
   * Get all online peers
   */
  getOnlinePeers(timeoutMs: number = 60000): PeerInfo[] {
    const stmt = this.db.prepare(`
      SELECT callSign, wsAddress, externalIp, lastSeen, registeredAt
      FROM peers
      WHERE (julianday('now') - julianday(lastSeen)) * 86400000 < ?
      ORDER BY lastSeen DESC
    `);
    const rows = stmt.all(timeoutMs) as any[];

    return rows.map(row => ({
      callSign: row.callSign,
      wsAddress: row.wsAddress,
      externalIp: row.externalIp || undefined,
      lastSeen: new Date(row.lastSeen),
      registeredAt: new Date(row.registeredAt),
    }));
  }

  /**
   * Remove old offline peers (cleanup)
   */
  cleanupOfflinePeers(timeoutMs: number = 300000): number {
    const stmt = this.db.prepare(`
      DELETE FROM peers
      WHERE (julianday('now') - julianday(lastSeen)) * 86400000 >= ?
    `);
    const result = stmt.run(timeoutMs);
    return result.changes || 0;
  }

  /**
   * Close database connection
   */
  close(): void {
    this.db.close();
  }

  // ========== User Management Methods ==========

  /**
   * Create a new user
   */
  createUser(email: string, callSign: string, passwordHash: string, token: string, isAdmin: boolean = false): number {
    try {
      const stmt = this.db.prepare(`
        INSERT INTO users (email, callSign, passwordHash, token, isAdmin)
        VALUES (?, ?, ?, ?, ?)
      `);
      const result = stmt.run(email, callSign, passwordHash, token, isAdmin ? 1 : 0);
      
      // Bun's SQLite returns lastInsertRowId as a number or BigInt
      const lastId = result.lastInsertRowId;
      const userId = typeof lastId === 'bigint' ? Number(lastId) : Number(lastId);
      
      // Verify user was actually created by querying it
      const createdUser = this.getUserByEmail(email);
      if (!createdUser) {
        throw new Error("User was not created - insert may have failed silently");
      }
      
      if (!userId || userId === 0 || isNaN(userId)) {
        // If lastInsertRowId is invalid but user exists, use the actual ID
        if (createdUser.id) {
          console.log("[db] Using user ID from database:", createdUser.id);
          return Number(createdUser.id);
        }
        console.error("[db] Failed to create user. lastInsertRowId:", lastId, "type:", typeof lastId);
        throw new Error(`Failed to create user: invalid userId ${userId} (lastInsertRowId: ${lastId})`);
      }
      
      return userId;
    } catch (error) {
      console.error("[db] Error in createUser:", error);
      throw error;
    }
  }

  /**
   * Get user by email
   */
  getUserByEmail(email: string): any | null {
    const stmt = this.db.prepare(`SELECT * FROM users WHERE email = ?`);
    return stmt.get(email) as any || null;
  }

  /**
   * Get user by call sign
   */
  getUserByCallSign(callSign: string): any | null {
    const stmt = this.db.prepare(`SELECT * FROM users WHERE callSign = ?`);
    return stmt.get(callSign) as any || null;
  }

  /**
   * Get user by token
   */
  getUserByToken(token: string): any | null {
    const stmt = this.db.prepare(`SELECT * FROM users WHERE token = ?`);
    return stmt.get(token) as any || null;
  }

  /**
   * Update user last login
   */
  updateLastLogin(userId: number): void {
    const stmt = this.db.prepare(`UPDATE users SET lastLogin = CURRENT_TIMESTAMP WHERE id = ?`);
    stmt.run(userId);
  }

  /**
   * Get all users
   */
  getAllUsers(): any[] {
    const stmt = this.db.prepare(`SELECT id, email, callSign, createdAt, lastLogin, isAdmin FROM users ORDER BY createdAt DESC`);
    return stmt.all() as any[];
  }

  /**
   * Check if any admin users exist
   */
  hasAdminUsers(): boolean {
    const stmt = this.db.prepare(`SELECT COUNT(*) as count FROM users WHERE isAdmin = 1`);
    const result = stmt.get() as any;
    return (result?.count || 0) > 0;
  }

  /**
   * Update user admin status
   */
  setUserAdminStatus(userId: number, isAdmin: boolean): boolean {
    const stmt = this.db.prepare(`UPDATE users SET isAdmin = ? WHERE id = ?`);
    const result = stmt.run(isAdmin ? 1 : 0, userId);
    return (result.changes || 0) > 0;
  }

  /**
   * Get user by ID
   */
  getUserById(userId: number): any | null {
    const stmt = this.db.prepare(`SELECT * FROM users WHERE id = ?`);
    return stmt.get(userId) as any || null;
  }

  /**
   * Get user's peers
   */
  getUserPeers(callSign: string): PeerInfo[] {
    const stmt = this.db.prepare(`
      SELECT callSign, wsAddress, externalIp, lastSeen, registeredAt
      FROM peers
      WHERE callSign = ?
      ORDER BY lastSeen DESC
    `);
    const rows = stmt.all(callSign) as any[];
    return rows.map(row => ({
      callSign: row.callSign,
      wsAddress: row.wsAddress,
      externalIp: row.externalIp || undefined,
      lastSeen: new Date(row.lastSeen),
      registeredAt: new Date(row.registeredAt),
    }));
  }

  // ========== Session Management Methods ==========

  /**
   * Create a session
   */
  createSession(userId: number, token: string, expiresAt: Date): void {
    const stmt = this.db.prepare(`
      INSERT INTO sessions (userId, token, expiresAt)
      VALUES (?, ?, ?)
    `);
    stmt.run(userId, token, expiresAt.toISOString());
  }

  /**
   * Validate session token
   */
  validateSession(token: string): any | null {
    const stmt = this.db.prepare(`
      SELECT s.*, u.email, u.callSign, u.isAdmin
      FROM sessions s
      JOIN users u ON s.userId = u.id
      WHERE s.token = ? AND s.expiresAt > datetime('now')
    `);
    return stmt.get(token) as any || null;
  }

  /**
   * Delete session
   */
  deleteSession(token: string): void {
    const stmt = this.db.prepare(`DELETE FROM sessions WHERE token = ?`);
    stmt.run(token);
  }

  /**
   * Clean expired sessions
   */
  cleanupExpiredSessions(): number {
    const stmt = this.db.prepare(`DELETE FROM sessions WHERE expiresAt < datetime('now')`);
    const result = stmt.run();
    return result.changes || 0;
  }

  /**
   * Clean all sessions (for server restart)
   */
  cleanupAllSessions(): number {
    const stmt = this.db.prepare(`DELETE FROM sessions`);
    const result = stmt.run();
    return result.changes || 0;
  }

  // ========== Activity Logging Methods ==========

  /**
   * Log an activity event
   */
  logActivity(eventType: string, callSign: string | null, details: string | null): void {
    const stmt = this.db.prepare(`
      INSERT INTO activity_log (eventType, callSign, details)
      VALUES (?, ?, ?)
    `);
    stmt.run(eventType, callSign, details);
  }

  /**
   * Get activity log
   */
  getActivityLog(limit: number = 100, filters?: { eventType?: string; callSign?: string }): any[] {
    let query = `SELECT * FROM activity_log WHERE 1=1`;
    const params: any[] = [];

    if (filters?.eventType) {
      query += ` AND eventType = ?`;
      params.push(filters.eventType);
    }
    if (filters?.callSign) {
      query += ` AND callSign = ?`;
      params.push(filters.callSign);
    }

    query += ` ORDER BY timestamp DESC LIMIT ?`;
    params.push(limit);

    const stmt = this.db.prepare(query);
    const rows = stmt.all(...params) as any[];
    return rows.map(row => ({
      id: row.id,
      eventType: row.eventType,
      callSign: row.callSign,
      details: row.details ? JSON.parse(row.details) : null,
      timestamp: new Date(row.timestamp),
    }));
  }

  /**
   * Get all peers (online and offline)
   */
  getAllPeers(): PeerInfo[] {
    const stmt = this.db.prepare(`
      SELECT callSign, wsAddress, externalIp, lastSeen, registeredAt
      FROM peers
      ORDER BY lastSeen DESC
    `);
    const rows = stmt.all() as any[];
    return rows.map(row => ({
      callSign: row.callSign,
      wsAddress: row.wsAddress,
      externalIp: row.externalIp || undefined,
      lastSeen: new Date(row.lastSeen),
      registeredAt: new Date(row.registeredAt),
    }));
  }

  /**
   * Remove a peer
   */
  removePeer(callSign: string): boolean {
    const stmt = this.db.prepare(`DELETE FROM peers WHERE callSign = ?`);
    const result = stmt.run(callSign);
    return (result.changes || 0) > 0;
  }

  /**
   * Get database statistics
   */
  getDatabaseStats(): any {
    const peersCount = this.db.prepare(`SELECT COUNT(*) as count FROM peers`).get() as any;
    const usersCount = this.db.prepare(`SELECT COUNT(*) as count FROM users`).get() as any;
    const sessionsCount = this.db.prepare(`SELECT COUNT(*) as count FROM sessions WHERE expiresAt > datetime('now')`).get() as any;
    const activityCount = this.db.prepare(`SELECT COUNT(*) as count FROM activity_log`).get() as any;

    return {
      peers: peersCount?.count || 0,
      users: usersCount?.count || 0,
      activeSessions: sessionsCount?.count || 0,
      activityLogEntries: activityCount?.count || 0,
    };
  }
}
