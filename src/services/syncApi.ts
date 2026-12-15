import type { Envelope } from '../domain/sync/crypto';

/** HTTP client of the family sync relay (server/sync/arivo_sync.py, docs/sync-famille.md §5.3). */

export const DEFAULT_SYNC_SERVER = 'https://sync.evolueoo.com';

const TIMEOUT_MS = 30_000;

export class SyncApiError extends Error {
  constructor(
    readonly status: number,
    /** Server error code (unknown_device, revoked…), or "network" when it was not reached. */
    readonly code: string,
  ) {
    super(`sync ${status} ${code}`);
  }
}

export interface DeviceAccess {
  familyId: string;
  deviceId: string;
  deviceToken: string;
  serverEpoch: string;
}

export interface PushResult {
  accepted: string[];
  stale: string[];
  serverEpoch: string;
}

export interface PulledEnvelope extends Envelope {
  seq: number;
}

export interface PullResult {
  records: PulledEnvelope[];
  next: number;
  more: boolean;
  serverEpoch: string;
}

export interface DeviceInfo {
  id: string;
  label: string | null;
  createdAt: string;
  lastSeen: string;
  revoked: boolean;
  current: boolean;
}

export interface SyncApi {
  createFamily(familyId: string, authKey: string, label?: string): Promise<DeviceAccess>;
  joinWithInvite(invite: string, label?: string): Promise<DeviceAccess>;
  joinWithKey(familyId: string, authKey: string, label?: string): Promise<DeviceAccess>;
  /** Needs a device token. */
  invite(familyId: string): Promise<{ invite: string; expiresAt: string }>;
  push(records: Envelope[]): Promise<PushResult>;
  pull(after: number, limit: number): Promise<PullResult>;
  devices(): Promise<DeviceInfo[]>;
  revoke(deviceId: string): Promise<void>;
}

type Fetch = typeof fetch;

export function createSyncApi(serverUrl: string, token: string | null, fetchImpl: Fetch = fetch): SyncApi {
  const base = serverUrl.replace(/\/+$/, '');

  async function call(method: string, path: string, body?: unknown): Promise<any> {
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller && setTimeout(() => controller.abort(), TIMEOUT_MS);
    let res: Response;
    try {
      res = await fetchImpl(base + path, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller?.signal,
      });
    } catch {
      throw new SyncApiError(0, 'network');
    } finally {
      if (timer) clearTimeout(timer);
    }
    let data: any = null;
    try {
      data = await res.json();
    } catch {
      // A proxy error page: no JSON.
    }
    if (!res.ok || !data || typeof data !== 'object') throw new SyncApiError(res.status, typeof data?.error === 'string' ? data.error : 'http');
    if (typeof data.server_epoch !== 'string') throw new SyncApiError(res.status, 'bad_answer');
    return data;
  }

  const access = (d: any): DeviceAccess => ({
    familyId: String(d.family_id),
    deviceId: String(d.device_id),
    deviceToken: String(d.device_token),
    serverEpoch: d.server_epoch,
  });
  const withLabel = (body: Record<string, string>, label?: string) => (label ? { ...body, label } : body);

  return {
    createFamily: async (familyId, authKey, label) =>
      access(await call('POST', '/v1/families', withLabel({ family_id: familyId, auth_key: authKey }, label))),
    joinWithInvite: async (invite, label) => access(await call('POST', '/v1/join', withLabel({ invite }, label))),
    joinWithKey: async (familyId, authKey, label) =>
      access(await call('POST', '/v1/join', withLabel({ family_id: familyId, auth_key: authKey }, label))),
    invite: async (familyId) => {
      const d = await call('POST', `/v1/families/${encodeURIComponent(familyId)}/invites`);
      return { invite: String(d.invite), expiresAt: String(d.expires_at) };
    },
    push: async (records) => {
      const d = await call('POST', '/v1/push', { records });
      return { accepted: d.accepted ?? [], stale: d.stale ?? [], serverEpoch: d.server_epoch };
    },
    pull: async (after, limit) => {
      const d = await call('GET', `/v1/pull?after=${after}&limit=${limit}`);
      if (!Array.isArray(d.records) || !Number.isSafeInteger(d.next)) throw new SyncApiError(200, 'bad_answer');
      return { records: d.records, next: d.next, more: !!d.more, serverEpoch: d.server_epoch };
    },
    devices: async () => {
      const d = await call('GET', '/v1/devices');
      return (d.devices ?? []).map(
        (x: any): DeviceInfo => ({
          id: x.id,
          label: x.label ?? null,
          createdAt: x.created_at,
          lastSeen: x.last_seen,
          revoked: !!x.revoked,
          current: !!x.current,
        }),
      );
    },
    revoke: async (deviceId) => {
      await call('DELETE', `/v1/devices/${encodeURIComponent(deviceId)}`);
    },
  };
}
