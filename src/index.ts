#!/usr/bin/env bun

import { PeerDatabase } from "./database.js";
import { AuthService } from "./auth.js";
import { AdminDashboard } from "./admin/dashboard.js";
import { AdminWebSocketHandler } from "./admin/websocket.js";
import * as templates from "./admin/templates.js";
import type { RealmConfig, RealmMessage, PeerInfo } from "./types.js";
import { join } from "path";

interface ConnectedPeer {
  callSign: string;
  ws: WebSocket;
  connectedAt?: Date;
}

/**
 * Realm Discovery Server
 * 
 * A lightweight WebSocket server that facilitates peer discovery
 * for Ronin instances. Acts as a registry for call signs and
 * their current WebSocket addresses.
 */
export class RealmServer {
  private db: PeerDatabase;
  private auth: AuthService;
  private dashboard: AdminDashboard;
  private adminWS: AdminWebSocketHandler;
  private peers: Map<string, ConnectedPeer> = new Map();
  private config: Required<RealmConfig>;
  private server: ReturnType<typeof Bun.serve> | null = null;
  private cleanupInterval: NodeJS.Timeout | null = null;

  constructor(config: RealmConfig = {}) {
    this.config = {
      port: config.port || 3033,
      dbPath: config.dbPath || "realm.db",
      heartbeatTimeout: config.heartbeatTimeout || 60000, // 60 seconds
    };
    this.db = new PeerDatabase(this.config.dbPath);
    this.auth = new AuthService(this.db);
    this.dashboard = new AdminDashboard(this.db, this.auth);
    this.adminWS = new AdminWebSocketHandler(this.dashboard, this.db);
  }

  /**
   * Extract token from Authorization header
   */
  private getToken(req: Request): string | null {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return null;
    }
    return authHeader.substring(7);
  }

  /**
   * Authenticate request and return user info
   */
  private authenticate(req: Request): { valid: boolean; user?: any } {
    const token = this.getToken(req);
    if (!token) {
      return { valid: false };
    }
    return this.auth.validateToken(token);
  }

  /**
   * Start the Realm server
   */
  start(): void {
    console.log(`🚀 Starting Realm discovery server on port ${this.config.port}...`);
    
    // Cleanup all sessions on startup (force re-authentication after restart)
    const cleanedSessions = this.db.cleanupAllSessions();
    if (cleanedSessions > 0) {
      console.log(`🧹 Cleaned up ${cleanedSessions} session(s) on startup`);
    }

    this.server = Bun.serve({
      port: this.config.port,
      fetch: async (req, server) => {
        const url = new URL(req.url);
        const path = url.pathname;

        // Public static files
        if (path === "/signup" || path === "/signup.html") {
          const file = Bun.file(join(import.meta.dir, "../public/signup.html"));
          return new Response(file, { headers: { "Content-Type": "text/html" } });
        }
        if (path === "/login" || path === "/login.html") {
          const file = Bun.file(join(import.meta.dir, "../public/login.html"));
          return new Response(file, { headers: { "Content-Type": "text/html" } });
        }

        // Public API endpoints
        if (path === "/health") {
          return Response.json({ status: "ok", peers: this.peers.size });
        }
        if (path === "/api/peers") {
          const onlinePeers = this.db.getOnlinePeers(this.config.heartbeatTimeout);
          return Response.json({ peers: onlinePeers });
        }
        if (path === "/api/stats") {
          return Response.json({
            connected: this.peers.size,
            online: this.db.getOnlinePeers(this.config.heartbeatTimeout).length,
          });
        }

        // Authentication endpoints
        if (path === "/api/auth/signup" && req.method === "POST") {
          try {
            const contentType = req.headers.get("content-type") || "";
            let body: any;
            
            if (contentType.includes("application/json")) {
              body = await req.json();
            } else {
              const formData = await req.formData();
              body = {
                email: formData.get("email"),
                callSign: formData.get("callSign"),
                password: formData.get("password"),
              };
            }

            if (!body.email || !body.callSign || !body.password) {
              return Response.json({ success: false, error: "Missing required fields" }, { status: 400 });
            }

            const result = await this.auth.signup(body.email, body.callSign, body.password);
            if (result.success) {
              return Response.json({ success: true, token: result.token, redirect: "/realm?token=" + result.token });
            }
            return Response.json({ success: false, error: result.error }, { status: 400 });
          } catch (error) {
            console.error("Signup error:", error);
            return Response.json({ success: false, error: error instanceof Error ? error.message : "Invalid request" }, { status: 400 });
          }
        }

        if (path === "/api/auth/login" && req.method === "POST") {
          try {
            const contentType = req.headers.get("content-type") || "";
            let body: any;
            
            if (contentType.includes("application/json")) {
              body = await req.json();
            } else {
              const formData = await req.formData();
              body = {
                emailOrCallSign: formData.get("emailOrCallSign"),
                password: formData.get("password"),
              };
            }

            if (!body.emailOrCallSign || !body.password) {
              return Response.json({ success: false, error: "Missing required fields" }, { status: 400 });
            }

            const result = await this.auth.login(body.emailOrCallSign, body.password);
            if (result.success) {
              // Check if this is an HTMX request
              const isHtmx = req.headers.get("HX-Request") === "true";
              if (isHtmx) {
                // For HTMX, use HX-Redirect header which HTMX will automatically follow
                return new Response(`
                  <div class="text-green-400 text-sm mb-4">✓ Login successful! Redirecting...</div>
                  <script>
                    localStorage.setItem('token', '${result.token}');
                    window.location.href = '/realm?token=${result.token}';
                  </script>
                `, {
                  status: 200,
                  headers: {
                    "HX-Redirect": `/realm?token=${result.token}`,
                    "Content-Type": "text/html",
                  },
                });
              }
              // For regular AJAX/JSON requests
              return Response.json({ success: true, token: result.token, user: result.user, redirect: "/realm?token=" + result.token });
            }
            return Response.json({ success: false, error: result.error }, { status: 401 });
          } catch (error) {
            console.error("Login error:", error);
            return Response.json({ success: false, error: error instanceof Error ? error.message : "Invalid request" }, { status: 400 });
          }
        }

        if (path === "/api/auth/logout" && req.method === "POST") {
          const token = this.getToken(req);
          if (token) {
            this.auth.logout(token);
          }
          return Response.json({ success: true });
        }

        if (path === "/api/auth/me" && req.method === "GET") {
          const auth = this.authenticate(req);
          if (!auth.valid) {
            return Response.json({ error: "Unauthorized" }, { status: 401 });
          }
          return Response.json({ user: auth.user });
        }

        // Check if setup is needed
        if (path === "/api/auth/needs-setup" && req.method === "GET") {
          const needsSetup = !this.db.hasAdminUsers();
          return Response.json({ needsSetup });
        }

        // Initial admin setup endpoint
        if (path === "/api/auth/setup" && req.method === "POST") {
          // Only allow if no admin users exist
          if (this.db.hasAdminUsers()) {
            return Response.json({ success: false, error: "Admin users already exist" }, { status: 403 });
          }

          try {
            // Parse form data (HTMX sends as form-urlencoded)
            const contentType = req.headers.get("content-type") || "";
            let body: any;
            
            if (contentType.includes("application/json")) {
              body = await req.json();
            } else if (contentType.includes("application/x-www-form-urlencoded") || contentType.includes("multipart/form-data")) {
              // Parse form data
              try {
                const formData = await req.formData();
                body = {
                  email: String(formData.get("email") || "").trim(),
                  callSign: String(formData.get("callSign") || "").trim(),
                  password: String(formData.get("password") || ""),
                  confirmPassword: String(formData.get("confirmPassword") || ""),
                };
              } catch (formError) {
                // Fallback: try parsing as URL-encoded string
                const text = await req.text();
                const params = new URLSearchParams(text);
                body = {
                  email: params.get("email") || "",
                  callSign: params.get("callSign") || "",
                  password: params.get("password") || "",
                  confirmPassword: params.get("confirmPassword") || "",
                };
              }
            } else {
              // Try to parse as JSON anyway
              try {
                body = await req.json();
              } catch {
                // Last resort: parse URL-encoded
                const text = await req.text();
                const params = new URLSearchParams(text);
                body = {
                  email: params.get("email") || "",
                  callSign: params.get("callSign") || "",
                  password: params.get("password") || "",
                  confirmPassword: params.get("confirmPassword") || "",
                };
              }
            }

            console.log("[setup] Received body:", { email: body.email, callSign: body.callSign, hasPassword: !!body.password, contentType });

            if (!body.email || !body.callSign || !body.password) {
              console.log("[setup] Missing fields:", { email: !!body.email, callSign: !!body.callSign, password: !!body.password });
              return Response.json({ success: false, error: `Missing required fields: email=${!!body.email}, callSign=${!!body.callSign}, password=${!!body.password}` }, { status: 400 });
            }

            if (body.password !== body.confirmPassword) {
              return Response.json({ success: false, error: "Passwords do not match" }, { status: 400 });
            }
            const result = await this.auth.createInitialAdmin(body.email, body.callSign, body.password);
            if (result.success) {
              return Response.json({ success: true, token: result.token, redirect: "/realm?token=" + result.token });
            }
            console.log("[setup] Auth service error:", result.error);
            return Response.json({ success: false, error: result.error }, { status: 400 });
          } catch (error) {
            console.error("[setup] Exception:", error);
            return Response.json({ success: false, error: error instanceof Error ? error.message : "Invalid request" }, { status: 400 });
          }
        }

        // Admin dashboard page (GET only - HTML page)
        if (path === "/realm" && req.method === "GET") {
          // Check if setup is needed
          const needsSetup = !this.db.hasAdminUsers();
          if (needsSetup) {
            const file = Bun.file(join(import.meta.dir, "../public/setup.html"));
            return new Response(file, { headers: { "Content-Type": "text/html" } });
          }

          // Check for token in query params (from login redirect)
          const url = new URL(req.url);
          const tokenParam = url.searchParams.get("token");
          if (tokenParam) {
            // Token provided in URL, serve dashboard and let client-side JS handle it
            const file = Bun.file(join(import.meta.dir, "../public/realm.html"));
            return new Response(file, { headers: { "Content-Type": "text/html" } });
          }

          // Check authentication via header
          const auth = this.authenticate(req);
          if (!auth.valid) {
            return Response.redirect("/login", 302);
          }
          
          // Authenticated, serve dashboard
          const file = Bun.file(join(import.meta.dir, "../public/realm.html"));
          return new Response(file, { headers: { "Content-Type": "text/html" } });
        }

        // Admin API endpoints (protected)
        if (path.startsWith("/api/admin/")) {
          const auth = this.authenticate(req);
          if (!auth.valid) {
            return Response.json({ error: "Unauthorized" }, { status: 401 });
          }

          // Admin endpoints
          if (path === "/api/admin/metrics" && req.method === "GET") {
            // Metrics are viewable by all authenticated users
            const metrics = this.dashboard.getMetrics();
            metrics.connected = this.peers.size;
            return new Response(templates.metricsCardsHTML(metrics), {
              headers: { "Content-Type": "text/html" },
            });
          }

          if (path === "/api/admin/connections" && req.method === "GET") {
            if (!auth.user?.isAdmin) {
              return Response.json({ error: "Admin privileges required" }, { status: 403 });
            }
            const connections = this.dashboard.getActiveConnections(this.peers);
            return new Response(templates.connectionsTable(connections), {
              headers: { "Content-Type": "text/html" },
            });
          }

          if (path === "/api/admin/peers" && req.method === "GET") {
            if (!auth.user?.isAdmin) {
              return Response.json({ error: "Admin privileges required" }, { status: 403 });
            }
            const peers = this.dashboard.getAllPeersWithStatus();
            return new Response(templates.peersTable(peers), {
              headers: { "Content-Type": "text/html" },
            });
          }

          if (path === "/api/admin/activity" && req.method === "GET") {
            if (!auth.user?.isAdmin) {
              return Response.json({ error: "Admin privileges required" }, { status: 403 });
            }
            const activities = this.dashboard.getActivityLog(50);
            return new Response(templates.activityLog(activities), {
              headers: { "Content-Type": "text/html" },
            });
          }

          if (path === "/api/admin/users" && req.method === "GET") {
            if (!auth.user?.isAdmin) {
              return Response.json({ error: "Admin privileges required" }, { status: 403 });
            }
            const users = this.dashboard.getAllUsers();
            return new Response(templates.usersTable(users, auth.user.id), {
              headers: { "Content-Type": "text/html" },
            });
          }

          if (path === "/api/admin/db/stats" && req.method === "GET") {
            if (!auth.user?.isAdmin) {
              return Response.json({ error: "Admin privileges required" }, { status: 403 });
            }
            const stats = this.dashboard.getDatabaseStats();
            return new Response(templates.databaseStats(stats), {
              headers: { "Content-Type": "text/html" },
            });
          }

          if (path.startsWith("/api/admin/peers/") && path.endsWith("/kick") && req.method === "POST") {
            if (!auth.user?.isAdmin) {
              return Response.json({ error: "Admin privileges required" }, { status: 403 });
            }
            const callSign = path.split("/")[4];
            const peer = this.peers.get(callSign);
            if (peer) {
              peer.ws.close();
              this.peers.delete(callSign);
              this.db.logActivity("admin_kick_peer", callSign, JSON.stringify({ admin: auth.user?.callSign }));
              this.adminWS.broadcastPeerDisconnected(callSign);
            }
            const connections = this.dashboard.getActiveConnections(this.peers);
            return new Response(templates.connectionsTable(connections), {
              headers: { "Content-Type": "text/html" },
            });
          }

          if (path.startsWith("/api/admin/peers/") && path.endsWith("/remove") && req.method === "POST") {
            if (!auth.user?.isAdmin) {
              return Response.json({ error: "Admin privileges required" }, { status: 403 });
            }
            const callSign = path.split("/")[4];
            const removed = this.db.removePeer(callSign);
            if (removed) {
              this.peers.delete(callSign);
              this.db.logActivity("admin_remove_peer", callSign, JSON.stringify({ admin: auth.user?.callSign }));
            }
            const peers = this.dashboard.getAllPeersWithStatus();
            return new Response(templates.peersTable(peers), {
              headers: { "Content-Type": "text/html" },
            });
          }

          if (path === "/api/admin/cleanup" && req.method === "POST") {
            if (!auth.user?.isAdmin) {
              return Response.json({ error: "Admin privileges required" }, { status: 403 });
            }
            const removed = this.db.cleanupOfflinePeers(this.config.heartbeatTimeout * 5);
            this.db.logActivity("admin_cleanup", null, JSON.stringify({ removed, admin: auth.user?.callSign }));
            const peers = this.dashboard.getAllPeersWithStatus();
            return new Response(templates.peersTable(peers), {
              headers: { "Content-Type": "text/html" },
            });
          }

          // User management endpoints (admin only)
          if (path.startsWith("/api/admin/users/") && path.endsWith("/toggle-admin") && req.method === "POST") {
            if (!auth.user?.isAdmin) {
              return Response.json({ error: "Admin privileges required" }, { status: 403 });
            }
            const userId = parseInt(path.split("/")[4]);
            const targetUser = this.db.getUserById(userId);
            if (!targetUser) {
              return Response.json({ error: "User not found" }, { status: 404 });
            }
            // Prevent demoting yourself
            if (targetUser.id === auth.user.id) {
              return Response.json({ error: "Cannot change your own admin status" }, { status: 400 });
            }
            const newAdminStatus = !targetUser.isAdmin;
            this.db.setUserAdminStatus(userId, newAdminStatus);
            this.db.logActivity("admin_toggle_user", targetUser.callSign, JSON.stringify({ 
              admin: auth.user?.callSign, 
              newStatus: newAdminStatus 
            }));
            const users = this.dashboard.getAllUsers();
            return new Response(templates.usersTable(users, auth.user.id), {
              headers: { "Content-Type": "text/html" },
            });
          }
        }

        // Admin WebSocket upgrade
        if (path === "/ws/admin") {
          try {
            // Check for token in query params or Authorization header
            const url = new URL(req.url);
            const tokenParam = url.searchParams.get("token");
            const token = this.getToken(req) || tokenParam;
            
            if (!token) {
              console.log("[ws/admin] No token provided");
              return new Response("Unauthorized: No token provided", { status: 401 });
            }
            
            const auth = this.auth.validateToken(token);
            if (!auth.valid || !auth.user) {
              console.log("[ws/admin] Invalid token");
              return new Response("Unauthorized: Invalid token", { status: 401 });
            }
            
            if (!auth.user.isAdmin) {
              console.log("[ws/admin] User is not admin:", auth.user.callSign);
              return new Response("Forbidden: Admin access required", { status: 403 });
            }
            
            console.log("[ws/admin] Upgrading connection for admin:", auth.user.callSign);
            if (server.upgrade(req, { data: { userId: auth.user.id, isAdmin: auth.user.isAdmin } })) {
              return;
            }
            console.error("[ws/admin] Upgrade failed");
            return new Response("WebSocket upgrade failed", { status: 400 });
          } catch (error) {
            console.error("[ws/admin] Error during upgrade:", error);
            return new Response("Internal server error", { status: 500 });
          }
        }

        // Peer WebSocket upgrade - check for WebSocket upgrade request
        const upgradeHeader = req.headers.get("upgrade");
        if (upgradeHeader?.toLowerCase() === "websocket" && path !== "/ws/admin" && path !== "/realm" && !path.startsWith("/api/") && !path.startsWith("/public/") && !path.startsWith("/signup") && !path.startsWith("/login") && path !== "/health" && path !== "/api/peers" && path !== "/api/stats") {
          // This is likely a peer WebSocket connection
          console.log(`[ws/peer] WebSocket upgrade attempt: ${path}`);
          try {
            const upgraded = server.upgrade(req, {
              data: { isPeer: true, path: path }
            });
            if (upgraded) {
              console.log(`[ws/peer] WebSocket upgrade initiated successfully`);
              return;
            } else {
              console.log(`[ws/peer] WebSocket upgrade returned false`);
            }
          } catch (error) {
            console.error(`[ws/peer] Error during upgrade:`, error);
            return new Response("WebSocket upgrade failed", { status: 500 });
          }
        }

        return new Response("Not Found", { status: 404 });
      },
      websocket: {
        open: (ws, req) => {
          try {
            console.log(`[ws] WebSocket opened, data:`, ws.data);
            
            // Get path from stored data or from req if available
            const wsData = ws.data as { userId?: number; isAdmin?: boolean; isPeer?: boolean; path?: string };
            const pathname = wsData.path || (req?.url ? new URL(req.url).pathname : '/');
            console.log(`[ws] Path: ${pathname}`);
            
            if (pathname === "/ws/admin" || wsData.userId) {
              // Admin WebSocket connection
              const data = ws.data as { userId: number; isAdmin: boolean };
              this.adminWS.handleConnection(ws, data.userId, data.isAdmin);
              // Send initial metrics
              this.adminWS.broadcastMetrics(this.peers.size);
            } else {
              // Peer WebSocket connection
              console.log(`📡 New peer WebSocket connection from: ${pathname}`);
              console.log(`[ws/peer] Connection ready, waiting for register message...`);
              // Set a timeout to close if no register message received
              const registerTimeout = setTimeout(() => {
                if (!Array.from(this.peers.values()).some(p => p.ws === ws)) {
                  console.log(`[ws/peer] No register message received within 10 seconds, closing connection`);
                  ws.close();
                }
              }, 10000);
              // Store timeout reference (we'll clear it when registered)
              (ws as any).registerTimeout = registerTimeout;
              // Connection will be registered when "register" message is received
            }
          } catch (error) {
            console.error(`[ws] Error in open handler:`, error);
            ws.close(1011, "Server error during connection setup");
          }
        },
        message: (ws, message) => {
          try {
            const data = JSON.parse(message.toString()) as RealmMessage;
            
            // Check if this is an admin WebSocket (no message handling needed)
            if (ws.data && (ws.data as any).userId) {
              return; // Admin WS doesn't handle messages
            }

            // Handle peer messages
            console.log(`[ws/peer] Received message type: ${data.type}`);
            this.handleMessage(ws, data);
          } catch (error) {
            console.error("❌ Error parsing message:", error);
            console.error("   Message was:", message.toString().substring(0, 100));
            ws.send(JSON.stringify({ type: "error", message: "Invalid message format" }));
          }
        },
        close: (ws, code, message) => {
          console.log(`[ws] WebSocket closed, code: ${code}, message: ${message?.toString() || 'none'}, data:`, ws.data);
          
          // Clear registration timeout if set
          if ((ws as any).registerTimeout) {
            clearTimeout((ws as any).registerTimeout);
            delete (ws as any).registerTimeout;
          }
          
          // Check if admin WebSocket
          if (ws.data && (ws.data as any).userId) {
            return; // Admin WS cleanup handled by AdminWebSocketHandler
          }

          // Find and remove peer
          let found = false;
          for (const [callSign, peer] of this.peers.entries()) {
            if (peer.ws === ws) {
              this.peers.delete(callSign);
              this.db.logActivity("peer_disconnected", callSign, null);
              this.adminWS.broadcastPeerDisconnected(callSign);
              console.log(`👋 Peer disconnected: ${callSign}`);
              found = true;
              break;
            }
          }
          
          if (!found) {
            console.log(`👋 WebSocket closed before registration (connection never completed), code: ${code}`);
          }
        },
        error: (ws, error) => {
          const isAdmin = ws.data && (ws.data as any).userId;
          let pathname = 'unknown';
          try {
            if (ws.url) {
              const url = new URL(ws.url);
              pathname = url.pathname;
            }
          } catch (e) {
            // URL parsing failed, use default
          }
          
          if (isAdmin) {
            console.error(`❌ Admin WebSocket error on ${pathname}:`, error);
          } else {
            // Find which peer this is
            let peerCallSign = 'unknown';
            for (const [callSign, peer] of this.peers.entries()) {
              if (peer.ws === ws) {
                peerCallSign = callSign;
                break;
              }
            }
            console.error(`❌ Peer WebSocket error for ${peerCallSign} on ${pathname}:`, error);
          }
        },
      },
    });

    // Periodic cleanup of offline peers and expired sessions
    this.cleanupInterval = setInterval(() => {
      const removed = this.db.cleanupOfflinePeers(this.config.heartbeatTimeout * 5);
      if (removed > 0) {
        console.log(`🧹 Cleaned up ${removed} offline peer(s)`);
      }
      const expiredSessions = this.db.cleanupExpiredSessions();
      if (expiredSessions > 0) {
        console.log(`🧹 Cleaned up ${expiredSessions} expired session(s)`);
      }
      // Broadcast metrics update
      this.adminWS.broadcastMetrics(this.peers.size);
    }, 60000); // Every minute

    console.log(`✅ Realm server running on ws://localhost:${this.config.port}`);
    console.log(`   Health check: http://localhost:${this.config.port}/health`);
    console.log(`   Admin dashboard: http://localhost:${this.config.port}/realm`);
    console.log(`   Signup: http://localhost:${this.config.port}/signup`);
    console.log(`   Login: http://localhost:${this.config.port}/login`);
  }

  /**
   * Handle incoming WebSocket messages
   */
  private handleMessage(ws: WebSocket, msg: RealmMessage): void {
    switch (msg.type) {
      case "register":
        this.handleRegister(ws, msg);
        break;
      case "heartbeat":
        this.handleHeartbeat(ws, msg);
        break;
      case "update":
        this.handleUpdate(ws, msg);
        break;
      case "getPeer":
        this.handleGetPeer(ws, msg);
        break;
      case "webrtc-signal":
        this.handleWebRTCSignal(ws, msg);
        break;
      default:
        ws.send(JSON.stringify({ type: "error", message: `Unknown message type: ${msg.type}` }));
    }
  }

  /**
   * Handle peer registration
   */
  private handleRegister(ws: WebSocket, msg: RealmMessage): void {
    // Clear registration timeout if set
    if ((ws as any).registerTimeout) {
      clearTimeout((ws as any).registerTimeout);
      delete (ws as any).registerTimeout;
    }

    if (!msg.callSign || !msg.wsAddress) {
      console.error(`[ws/peer] Register failed: missing callSign or wsAddress. callSign: ${msg.callSign}, wsAddress: ${msg.wsAddress}`);
      ws.send(JSON.stringify({ type: "error", message: "callSign and wsAddress required" }));
      return;
    }

    console.log(`[ws/peer] Processing registration for: ${msg.callSign} at ${msg.wsAddress}`);

    // Extract external IP from wsAddress if present
    const externalIp = msg.wsAddress.match(/ws:\/\/([^:]+)/)?.[1];

    // Register in database
    this.db.registerPeer(msg.callSign, msg.wsAddress, externalIp);

    // Store connection
    this.peers.set(msg.callSign, { callSign: msg.callSign, ws, connectedAt: new Date() });

    // Log activity
    this.db.logActivity("peer_registered", msg.callSign, JSON.stringify({ wsAddress: msg.wsAddress }));

    // Broadcast to admin dashboard
    this.adminWS.broadcastPeerConnected(msg.callSign, msg.wsAddress);
    this.adminWS.broadcastMetrics(this.peers.size);

    console.log(`✅ Peer registered: ${msg.callSign} at ${msg.wsAddress}`);

    ws.send(JSON.stringify({
      type: "registered",
      callSign: msg.callSign,
    }));
  }

  /**
   * Handle heartbeat
   */
  private handleHeartbeat(ws: WebSocket, msg: RealmMessage): void {
    if (!msg.callSign) {
      ws.send(JSON.stringify({ type: "error", message: "callSign required" }));
      return;
    }

    this.db.updateLastSeen(msg.callSign);
    // Silent acknowledgment (no response needed for heartbeats)
  }

  /**
   * Handle peer update (IP change)
   */
  private handleUpdate(ws: WebSocket, msg: RealmMessage): void {
    if (!msg.callSign || !msg.wsAddress) {
      ws.send(JSON.stringify({ type: "error", message: "callSign and wsAddress required" }));
      return;
    }

    const externalIp = msg.wsAddress.match(/ws:\/\/([^:]+)/)?.[1];
    this.db.registerPeer(msg.callSign, msg.wsAddress, externalIp);

    console.log(`🔄 Peer updated: ${msg.callSign} at ${msg.wsAddress}`);
  }

  /**
   * Handle peer discovery request
   */
  private handleGetPeer(ws: WebSocket, msg: RealmMessage): void {
    if (!msg.target || !msg.requestId) {
      ws.send(JSON.stringify({ type: "error", message: "target and requestId required" }));
      return;
    }

    const peer = this.db.getPeer(msg.target, this.config.heartbeatTimeout);

    ws.send(JSON.stringify({
      type: "peerInfo",
      requestId: msg.requestId,
      callSign: msg.target,
      wsAddress: peer?.wsAddress,
      online: !!peer,
    }));
  }

  /**
   * Handle WebRTC signaling (relay SDP/ICE between peers)
   */
  private handleWebRTCSignal(ws: WebSocket, msg: RealmMessage): void {
    if (!msg.to || !msg.from) {
      ws.send(JSON.stringify({ type: "error", message: "to and from required" }));
      return;
    }

    const targetPeer = this.peers.get(msg.to);
    if (!targetPeer) {
      ws.send(JSON.stringify({
        type: "error",
        message: `Peer ${msg.to} not connected to Realm`,
      }));
      return;
    }

    // Relay signal to target peer
    targetPeer.ws.send(JSON.stringify({
      type: "webrtc-signal",
      from: msg.from,
      to: msg.to,
      sdp: msg.sdp,
      candidate: msg.candidate,
    }));

    // Increment messages relayed counter
    this.dashboard.incrementMessagesRelayed();
    this.adminWS.broadcastMetrics(this.peers.size);

    // Log activity
    this.db.logActivity("webrtc_signal", msg.from, JSON.stringify({ to: msg.to }));

    console.log(`📡 WebRTC signal relayed: ${msg.from} → ${msg.to}`);
  }

  /**
   * Stop the server
   */
  stop(): void {
    if (this.cleanupInterval) {
      clearInterval(this.cleanupInterval);
    }
    if (this.server) {
      this.server.stop();
    }
    this.db.close();
    console.log("🛑 Realm server stopped");
  }
}

// Run server if executed directly
if (import.meta.main) {
  const port = process.env.PORT ? parseInt(process.env.PORT) : 3033;
  const dbPath = process.env.DB_PATH || "realm.db";

  const server = new RealmServer({ port, dbPath });
  server.start();

  // Graceful shutdown
  process.on("SIGINT", () => {
    server.stop();
    process.exit(0);
  });
  process.on("SIGTERM", () => {
    server.stop();
    process.exit(0);
  });
}
