import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Envelope } from '../../domain/sync/crypto';
import { SyncApiError, type DeviceAccess, type DeviceInfo, type PulledEnvelope, type SyncApi } from '../syncApi';

/** In-memory relay with the rules of server/sync/arivo_sync.py, for the engine tests. */
export class FakeSyncServer {
  epoch: string = randomUUID();
  families = new Map<string, { authHash: string; nextSeq: number }>();
  devices = new Map<string, { id: string; familyId: string; revoked: boolean }>();
  invites = new Map<string, string>();
  records = new Map<string, Map<string, PulledEnvelope>>();
  calls = 0;

  /** The server lost everything (§7.2). */
  wipe() {
    this.epoch = randomUUID();
    this.families.clear();
    this.devices.clear();
    this.invites.clear();
    this.records.clear();
  }

  api(token: string | null = null): SyncApi {
    const hash = (s: string) => createHash('sha256').update(s).digest('hex');
    const fail = (status: number, code: string): never => {
      throw new SyncApiError(status, code);
    };
    const device = () => {
      this.calls++;
      const d = token ? this.devices.get(hash(token)) : undefined;
      if (!d) return fail(401, 'unknown_device');
      if (d.revoked) return fail(403, 'revoked');
      return d;
    };
    const addDevice = (familyId: string): DeviceAccess => {
      const deviceToken = randomBytes(32).toString('base64url');
      const id = randomUUID();
      this.devices.set(hash(deviceToken), { id, familyId, revoked: false });
      return { familyId, deviceId: id, deviceToken, serverEpoch: this.epoch };
    };
    return {
      createFamily: async (familyId, authKey) => {
        const f = this.families.get(familyId);
        if (!f) this.families.set(familyId, { authHash: hash(authKey), nextSeq: 1 });
        else if (f.authHash !== hash(authKey)) fail(403, 'forbidden');
        return addDevice(familyId);
      },
      joinWithInvite: async (invite) => {
        const familyId = this.invites.get(invite);
        if (!familyId) return fail(403, 'bad_invite');
        this.invites.delete(invite);
        return addDevice(familyId);
      },
      joinWithKey: async (familyId, authKey) => {
        const f = this.families.get(familyId);
        if (!f) return fail(404, 'unknown_family');
        if (f.authHash !== hash(authKey)) fail(403, 'forbidden');
        return addDevice(familyId);
      },
      invite: async (familyId) => {
        if (device().familyId !== familyId) fail(403, 'forbidden');
        const invite = randomBytes(32).toString('base64url');
        this.invites.set(invite, familyId);
        return { invite, expiresAt: '' };
      },
      push: async (envelopes: Envelope[]) => {
        const d = device();
        const family = this.families.get(d.familyId)!;
        const records = this.records.get(d.familyId) ?? new Map<string, PulledEnvelope>();
        this.records.set(d.familyId, records);
        const accepted: string[] = [];
        const stale: string[] = [];
        for (const e of envelopes) {
          const old = records.get(e.kid);
          if (old && old.hlc >= e.hlc) {
            (old.hlc === e.hlc ? accepted : stale).push(e.kid);
            continue;
          }
          records.set(e.kid, { ...e, seq: family.nextSeq++ });
          accepted.push(e.kid);
        }
        return { accepted, stale, serverEpoch: this.epoch };
      },
      pull: async (after, limit) => {
        const d = device();
        const all = [...(this.records.get(d.familyId)?.values() ?? [])].filter((r) => r.seq > after).sort((a, b) => a.seq - b.seq);
        const records = all.slice(0, limit);
        return { records, next: records.length ? records[records.length - 1].seq : after, more: all.length > limit, serverEpoch: this.epoch };
      },
      devices: async () => {
        const me = device();
        return [...this.devices.values()]
          .filter((d) => d.familyId === me.familyId)
          .map((d): DeviceInfo => ({ id: d.id, label: null, createdAt: '', lastSeen: '', revoked: d.revoked, current: d.id === me.id }));
      },
      revoke: async (deviceId) => {
        const me = device();
        const d = [...this.devices.values()].find((x) => x.id === deviceId && x.familyId === me.familyId);
        if (!d) fail(404, 'unknown_device');
        d!.revoked = true;
      },
    };
  }
}
