/**
 * Type definitions for Realm discovery server
 */

export interface PeerInfo {
  callSign: string;
  wsAddress: string;
  externalIp?: string;
  lastSeen: Date;
  registeredAt: Date;
}

export interface RealmMessage {
  type: 'register' | 'heartbeat' | 'update' | 'getPeer' | 'peerInfo' | 'webrtc-signal';
  callSign?: string;
  wsAddress?: string;
  token?: string;
  target?: string;
  requestId?: string;
  online?: boolean;
  // WebRTC signaling
  to?: string;
  from?: string;
  sdp?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit;
}

export interface RealmConfig {
  port?: number;
  dbPath?: string;
  heartbeatTimeout?: number; // ms before marking peer offline
}
