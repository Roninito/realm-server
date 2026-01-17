# Realm Discovery Server

A lightweight WebSocket server that facilitates peer discovery for Ronin instances. Acts as a registry for call signs and their current WebSocket addresses.

## Features

- **Peer Registration**: Ronin instances register with their call sign and WebSocket address
- **Dynamic IP Tracking**: Automatically updates peer addresses when IPs change
- **Heartbeat Mechanism**: Tracks online/offline status via periodic heartbeats
- **Peer Discovery**: Query for peer information by call sign
- **WebRTC Signaling**: Relays WebRTC SDP offers/answers and ICE candidates between peers
- **SQLite Persistence**: Stores peer registry in SQLite database

## Installation

```bash
cd realm-server
bun install
```

## Usage

### Start Server

```bash
bun run src/index.ts
```

Or with environment variables:

```bash
PORT=3033 DB_PATH=realm.db bun run src/index.ts
```

### Environment Variables

- `PORT` - Server port (default: 3033)
- `DB_PATH` - SQLite database path (default: realm.db)

## API Endpoints

### WebSocket Messages

#### Register
```json
{
  "type": "register",
  "callSign": "Leerie",
  "wsAddress": "ws://192.168.1.100:4000",
  "token": "optional-auth-token"
}
```

#### Heartbeat
```json
{
  "type": "heartbeat",
  "callSign": "Leerie"
}
```

#### Update Address
```json
{
  "type": "update",
  "callSign": "Leerie",
  "wsAddress": "ws://192.168.1.101:4000"
}
```

#### Discover Peer
```json
{
  "type": "getPeer",
  "target": "Tyro",
  "requestId": "req-1234567890"
}
```

Response:
```json
{
  "type": "peerInfo",
  "requestId": "req-1234567890",
  "callSign": "Tyro",
  "wsAddress": "ws://192.168.1.102:4000",
  "online": true
}
```

#### WebRTC Signal (Relay)
```json
{
  "type": "webrtc-signal",
  "to": "Tyro",
  "from": "Leerie",
  "sdp": { ... },
  "candidate": { ... }
}
```

### HTTP Endpoints

- `GET /health` - Health check
- `GET /api/peers` - List all online peers
- `GET /api/stats` - Server statistics

## Database Schema

```sql
CREATE TABLE peers (
  callSign TEXT PRIMARY KEY,
  wsAddress TEXT NOT NULL,
  externalIp TEXT,
  lastSeen TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  registeredAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
```

## Notes

- Peers are marked offline if no heartbeat received within 60 seconds (configurable)
- Old offline peers are cleaned up after 5 minutes of inactivity
- The server only handles discovery and signaling - actual data transfer happens directly between peers
