/**
 * HTML template generators for admin dashboard (HTMX fragments)
 */

export function metricsCardsHTML(metrics: {
  connected: number;
  online: number;
  totalUsers: number;
  uptime: number;
  messagesRelayed: number;
}): string {
  const uptimeHours = Math.floor(metrics.uptime / 3600);
  const uptimeMinutes = Math.floor((metrics.uptime % 3600) / 60);
  const uptimeStr = `${uptimeHours}h ${uptimeMinutes}m`;

  return `
    <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-4 mb-6">
      <div class="bg-gray-800 rounded-lg p-4 border border-gray-700">
        <div class="text-sm text-gray-400 mb-1">Active Connections</div>
        <div class="text-2xl font-bold text-blue-400">${metrics.connected}</div>
      </div>
      <div class="bg-gray-800 rounded-lg p-4 border border-gray-700">
        <div class="text-sm text-gray-400 mb-1">Online Peers</div>
        <div class="text-2xl font-bold text-green-400">${metrics.online}</div>
      </div>
      <div class="bg-gray-800 rounded-lg p-4 border border-gray-700">
        <div class="text-sm text-gray-400 mb-1">Total Users</div>
        <div class="text-2xl font-bold text-purple-400">${metrics.totalUsers}</div>
      </div>
      <div class="bg-gray-800 rounded-lg p-4 border border-gray-700">
        <div class="text-sm text-gray-400 mb-1">Uptime</div>
        <div class="text-2xl font-bold text-yellow-400">${uptimeStr}</div>
      </div>
      <div class="bg-gray-800 rounded-lg p-4 border border-gray-700">
        <div class="text-sm text-gray-400 mb-1">Messages Relayed</div>
        <div class="text-2xl font-bold text-indigo-400">${metrics.messagesRelayed}</div>
      </div>
    </div>
  `;
}

export function connectionsTable(connections: Array<{ callSign: string; wsAddress: string; connectedAt: Date }>): string {
  if (connections.length === 0) {
    return `<div class="text-gray-400 text-center py-8">No active connections</div>`;
  }

  const rows = connections.map(conn => {
    const connectedAt = new Date(conn.connectedAt).toLocaleString();
    return `
      <tr class="border-b border-gray-700 hover:bg-gray-800">
        <td class="px-4 py-3 text-gray-200">${conn.callSign}</td>
        <td class="px-4 py-3 text-gray-400 text-sm">${conn.wsAddress}</td>
        <td class="px-4 py-3 text-gray-400 text-sm">${connectedAt}</td>
        <td class="px-4 py-3">
          <button 
            hx-post="/api/admin/peers/${conn.callSign}/kick"
            hx-confirm="Disconnect ${conn.callSign}?"
            hx-target="#connections-table"
            hx-swap="outerHTML"
            class="px-3 py-1 bg-red-600 hover:bg-red-700 text-white rounded text-sm"
          >
            Kick
          </button>
        </td>
      </tr>
    `;
  }).join('');

  return `
    <table class="w-full text-left" id="connections-table">
      <thead>
        <tr class="border-b border-gray-700">
          <th class="px-4 py-3 text-gray-300 font-semibold">Call Sign</th>
          <th class="px-4 py-3 text-gray-300 font-semibold">WS Address</th>
          <th class="px-4 py-3 text-gray-300 font-semibold">Connected At</th>
          <th class="px-4 py-3 text-gray-300 font-semibold">Actions</th>
        </tr>
      </thead>
      <tbody>
        ${rows}
      </tbody>
    </table>
  `;
}

export function peersTable(peers: Array<{
  callSign: string;
  wsAddress: string;
  externalIp?: string;
  lastSeen: Date;
  registeredAt: Date;
  isOnline: boolean;
}>): string {
  if (peers.length === 0) {
    return `<div class="text-gray-400 text-center py-8">No peers registered</div>`;
  }

  const rows = peers.map(peer => {
    const lastSeen = new Date(peer.lastSeen).toLocaleString();
    const registeredAt = new Date(peer.registeredAt).toLocaleString();
    const statusBadge = peer.isOnline
      ? '<span class="px-2 py-1 bg-green-600 text-white rounded text-xs">Online</span>'
      : '<span class="px-2 py-1 bg-gray-600 text-white rounded text-xs">Offline</span>';

    return `
      <tr class="border-b border-gray-700 hover:bg-gray-800">
        <td class="px-4 py-3 text-gray-200">${peer.callSign}</td>
        <td class="px-4 py-3 text-gray-400 text-sm">${peer.wsAddress}</td>
        <td class="px-4 py-3 text-gray-400 text-sm">${peer.externalIp || 'N/A'}</td>
        <td class="px-4 py-3 text-gray-400 text-sm">${lastSeen}</td>
        <td class="px-4 py-3 text-gray-400 text-sm">${registeredAt}</td>
        <td class="px-4 py-3">${statusBadge}</td>
        <td class="px-4 py-3">
          <button 
            hx-post="/api/admin/peers/${peer.callSign}/remove"
            hx-confirm="Remove ${peer.callSign}?"
            hx-target="closest tr"
            hx-swap="outerHTML"
            class="px-3 py-1 bg-red-600 hover:bg-red-700 text-white rounded text-sm"
          >
            Remove
          </button>
        </td>
      </tr>
    `;
  }).join('');

  return `
    <table class="w-full text-left">
      <thead>
        <tr class="border-b border-gray-700">
          <th class="px-4 py-3 text-gray-300 font-semibold">Call Sign</th>
          <th class="px-4 py-3 text-gray-300 font-semibold">WS Address</th>
          <th class="px-4 py-3 text-gray-300 font-semibold">External IP</th>
          <th class="px-4 py-3 text-gray-300 font-semibold">Last Seen</th>
          <th class="px-4 py-3 text-gray-300 font-semibold">Registered</th>
          <th class="px-4 py-3 text-gray-300 font-semibold">Status</th>
          <th class="px-4 py-3 text-gray-300 font-semibold">Actions</th>
        </tr>
      </thead>
      <tbody>
        ${rows}
      </tbody>
    </table>
  `;
}

export function activityLog(activities: Array<{
  id: number;
  eventType: string;
  callSign: string | null;
  details: any;
  timestamp: Date;
}>): string {
  if (activities.length === 0) {
    return `<div class="text-gray-400 text-center py-8">No activity</div>`;
  }

  const items = activities.map(activity => {
    const timestamp = new Date(activity.timestamp).toLocaleString();
    const details = activity.details ? JSON.stringify(activity.details) : '';
    
    let eventColor = 'bg-gray-600';
    if (activity.eventType.includes('connect')) eventColor = 'bg-green-600';
    if (activity.eventType.includes('disconnect')) eventColor = 'bg-red-600';
    if (activity.eventType.includes('register')) eventColor = 'bg-blue-600';
    if (activity.eventType.includes('login') || activity.eventType.includes('signup')) eventColor = 'bg-purple-600';

    return `
      <div class="border-b border-gray-700 py-2 px-4 hover:bg-gray-800">
        <div class="flex items-center gap-3">
          <span class="px-2 py-1 ${eventColor} text-white rounded text-xs">${activity.eventType}</span>
          <span class="text-gray-300">${activity.callSign || 'N/A'}</span>
          <span class="text-gray-500 text-sm ml-auto">${timestamp}</span>
        </div>
        ${details ? `<div class="text-gray-400 text-xs mt-1 ml-20">${details}</div>` : ''}
      </div>
    `;
  }).join('');

  return `
    <div class="bg-gray-800 rounded-lg border border-gray-700" style="max-height: 400px; overflow-y: auto;">
      ${items}
    </div>
  `;
}

export function usersTable(users: Array<{
  id: number;
  email: string;
  callSign: string;
  createdAt: Date;
  lastLogin: Date | null;
  isAdmin: boolean;
}>, currentUserId?: number): string {
  if (users.length === 0) {
    return `<div class="text-gray-400 text-center py-8">No users</div>`;
  }

  const rows = users.map(user => {
    const createdAt = new Date(user.createdAt).toLocaleString();
    const lastLogin = user.lastLogin ? new Date(user.lastLogin).toLocaleString() : 'Never';
    const adminBadge = user.isAdmin
      ? '<span class="px-2 py-1 bg-purple-600 text-white rounded text-xs">Admin</span>'
      : '<span class="px-2 py-1 bg-gray-600 text-white rounded text-xs">User</span>';
    
    const isCurrentUser = currentUserId && user.id === currentUserId;
    const toggleButton = isCurrentUser
      ? '<span class="text-gray-500 text-xs">(You)</span>'
      : `<button 
            hx-post="/api/admin/users/${user.id}/toggle-admin"
            hx-confirm="${user.isAdmin ? 'Remove admin privileges from' : 'Grant admin privileges to'} ${user.callSign}?"
            hx-target="#users-table"
            hx-swap="outerHTML"
            class="px-3 py-1 ${user.isAdmin ? 'bg-yellow-600 hover:bg-yellow-700' : 'bg-green-600 hover:bg-green-700'} text-white rounded text-sm"
          >
            ${user.isAdmin ? 'Demote' : 'Promote'}
          </button>`;

    return `
      <tr class="border-b border-gray-700 hover:bg-gray-800">
        <td class="px-4 py-3 text-gray-200">${user.email}</td>
        <td class="px-4 py-3 text-gray-200">${user.callSign}</td>
        <td class="px-4 py-3 text-gray-400 text-sm">${createdAt}</td>
        <td class="px-4 py-3 text-gray-400 text-sm">${lastLogin}</td>
        <td class="px-4 py-3">${adminBadge}</td>
        <td class="px-4 py-3">${toggleButton}</td>
      </tr>
    `;
  }).join('');

  return `
    <table class="w-full text-left" id="users-table">
      <thead>
        <tr class="border-b border-gray-700">
          <th class="px-4 py-3 text-gray-300 font-semibold">Email</th>
          <th class="px-4 py-3 text-gray-300 font-semibold">Call Sign</th>
          <th class="px-4 py-3 text-gray-300 font-semibold">Created</th>
          <th class="px-4 py-3 text-gray-300 font-semibold">Last Login</th>
          <th class="px-4 py-3 text-gray-300 font-semibold">Role</th>
          <th class="px-4 py-3 text-gray-300 font-semibold">Actions</th>
        </tr>
      </thead>
      <tbody>
        ${rows}
      </tbody>
    </table>
  `;
}

export function databaseStats(stats: {
  peers: number;
  users: number;
  activeSessions: number;
  activityLogEntries: number;
}): string {
  return `
    <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
      <div class="bg-gray-800 rounded-lg p-4 border border-gray-700">
        <div class="text-sm text-gray-400 mb-1">Peers</div>
        <div class="text-2xl font-bold text-blue-400">${stats.peers}</div>
      </div>
      <div class="bg-gray-800 rounded-lg p-4 border border-gray-700">
        <div class="text-sm text-gray-400 mb-1">Users</div>
        <div class="text-2xl font-bold text-purple-400">${stats.users}</div>
      </div>
      <div class="bg-gray-800 rounded-lg p-4 border border-gray-700">
        <div class="text-sm text-gray-400 mb-1">Active Sessions</div>
        <div class="text-2xl font-bold text-green-400">${stats.activeSessions}</div>
      </div>
      <div class="bg-gray-800 rounded-lg p-4 border border-gray-700">
        <div class="text-sm text-gray-400 mb-1">Activity Log Entries</div>
        <div class="text-2xl font-bold text-yellow-400">${stats.activityLogEntries}</div>
      </div>
    </div>
  `;
}


export function databaseStats(stats: {
  peers: number;
  users: number;
  activeSessions: number;
  activityLogEntries: number;
}): string {
  return `
    <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
      <div class="bg-gray-800 rounded-lg p-4 border border-gray-700">
        <div class="text-sm text-gray-400 mb-1">Peers</div>
        <div class="text-2xl font-bold text-blue-400">${stats.peers}</div>
      </div>
      <div class="bg-gray-800 rounded-lg p-4 border border-gray-700">
        <div class="text-sm text-gray-400 mb-1">Users</div>
        <div class="text-2xl font-bold text-purple-400">${stats.users}</div>
      </div>
      <div class="bg-gray-800 rounded-lg p-4 border border-gray-700">
        <div class="text-sm text-gray-400 mb-1">Active Sessions</div>
        <div class="text-2xl font-bold text-green-400">${stats.activeSessions}</div>
      </div>
      <div class="bg-gray-800 rounded-lg p-4 border border-gray-700">
        <div class="text-sm text-gray-400 mb-1">Activity Log Entries</div>
        <div class="text-2xl font-bold text-yellow-400">${stats.activityLogEntries}</div>
      </div>
    </div>
  `;
}
