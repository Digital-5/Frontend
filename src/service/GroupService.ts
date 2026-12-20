import { call } from '../crypto/engine';
import * as api from './api';
import * as Local from './LocalStore';
import * as Messenger from './Messenger';
import type { ChatMessage } from './Messenger';
import * as Store from './StoreKeys';

export type GroupRole = 'ADMIN' | 'MEMBER';

export type GroupMember = {
  uid: string;
  role: GroupRole;
  invited: boolean;
  name?: string;
};

export type GroupChat = {
  groupId: string;
  name: string; // Client-only display name
  revision: number;
  members: GroupMember[];
  selfInvited: boolean;
  selfRole: GroupRole;
  lastMessage: string;
  updatedAt: number;
  unread: number;
};

type PeerProfileRecord = {
  profileKey: string;
  credential?: string;
};

type OutboxEntry = {
  groupId: string;
  msgId: string;
  pendingPeers: string[];
};

const GK = {
  profileKey: 'pg_profile_key',
  authCred: (day: number) => `pg_auth_${day}`,
  groupMk: (groupId: string) => `pg_gmk_${groupId.replace(/[^A-Za-z0-9._-]/g, '_')}`,
  serverParams: 'pg_server_params',
  peerProfiles: 'pg_peer_profiles',
  sharedWith: 'pg_pk_shared',
  groups: 'pg_groups',
  outbox: 'pg_outbox',
  chat: (groupId: string) => `chat_grp_${groupId.replace(/[^A-Za-z0-9._-]/g, '_')}`,
};

const encoder = new TextEncoder();

function toB64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(s);
}

function fromB64(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

function concatB64AndUtf8(b64Part: string, utf8Part: string): string {
  const a = fromB64(b64Part);
  const b = encoder.encode(utf8Part);
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return toB64(out);
}

const currentEpochDay = () => Math.floor(Date.now() / 86_400_000);
const newMsgId = () => `gm-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

async function getServerPublicParams(): Promise<string> {
  const cached = await Local.read<string | null>(GK.serverParams, null);
  if (cached) return cached;
  const wire = await api.fetchServerParams();
  const serialized = await call('parseServerPublicParams', {
    auth: wire.auth,
    profileKey: wire.profileKey,
  });
  await Local.write(GK.serverParams, serialized);
  return serialized;
}

async function getOrCreateOwnProfileKey(uid: string): Promise<string> {
  const existing = await Store.getValue(GK.profileKey);
  if (existing) return existing;
  const profileKey = await call('newProfileKey', {});
  const { version, commitment } = await call('profileKeyCommitment', { uid, profileKey });
  await api.commitProfileKey(await Messenger.getAuthToken(), version, commitment);
  await Store.saveValue(GK.profileKey, profileKey);
  return profileKey;
}

async function getTodayAuthCredential(uid: string): Promise<string> {
  const day = currentEpochDay();
  const key = GK.authCred(day);
  const cached = await Store.getValue(key);
  if (cached) return cached;
  const serverPublic = await getServerPublicParams();
  const wire = await api.fetchAuthCredential(await Messenger.getAuthToken(), day);
  const credential = await call('verifyAuthCredential', { serverPublic, uid, response: wire });
  await Store.saveValue(key, credential);
  // Best-effort cleanup of 2-days-old credential
  void Store.deleteValue(GK.authCred(day - 2)).catch(() => undefined);
  return credential;
}

async function getOrFetchProfileKeyCredential(uid: string, profileKey: string): Promise<string> {
  const map = await Local.read<Record<string, PeerProfileRecord>>(GK.peerProfiles, {});
  if (map[uid]?.profileKey === profileKey && map[uid].credential) {
    return map[uid].credential;
  }
  const serverPublic = await getServerPublicParams();
  const { version } = await call('profileKeyCommitment', { uid, profileKey });
  const { context, request } = await call('createProfileKeyRequest', { uid, profileKey });
  const response = await api.requestProfileKeyCredential(uid, version, request);
  const credential = await call('finishProfileKeyCredential', { serverPublic, context, response });
  await Local.write(GK.peerProfiles, { ...map, [uid]: { profileKey, credential } });
  return credential;
}

/** Ensures ServerPublicParams, own ProfileKeyCommitment, AuthCredential, and own ProfileKeyCredential exist. */
export async function ensureGroupCredentials(): Promise<void> {
  const account = await Messenger.getAccount();
  if (!account) return;
  await getServerPublicParams();
  const pk = await getOrCreateOwnProfileKey(account.userId);
  await getTodayAuthCredential(account.userId);
  await getOrFetchProfileKeyCredential(account.userId, pk);
}

/** Shares our own 32-byte ProfileKey with a trusted peer over pairwise E2E (once per peer). */
export async function shareProfileKeyIfNeeded(peerUserId: string): Promise<void> {
  const account = await Messenger.getAccount();
  if (!account || peerUserId === account.userId) return;
  const shared = await Local.read<Record<string, boolean>>(GK.sharedWith, {});
  if (shared[peerUserId]) return;
  const pk = await getOrCreateOwnProfileKey(account.userId);
  const frame = JSON.stringify({ _d5f: 1, t: 'profile_key', key: pk });
  await Messenger.sendRawPayload(peerUserId, frame);
  await Local.write(GK.sharedWith, { ...shared, [peerUserId]: true });
}

export async function getKnownPeerProfileKeys(): Promise<Record<string, boolean>> {
  const map = await Local.read<Record<string, PeerProfileRecord>>(GK.peerProfiles, {});
  const out: Record<string, boolean> = {};
  for (const [uid, rec] of Object.entries(map)) {
    if (rec?.profileKey) out[uid] = true;
  }
  return out;
}

export async function getGroups(): Promise<GroupChat[]> {
  const list = await Local.read<GroupChat[]>(GK.groups, []);
  return list.map((g) => ({ ...g, members: g.members.map((m) => ({ ...m })) }))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function getGroup(groupId: string): Promise<GroupChat | null> {
  const list = await getGroups();
  return list.find((g) => g.groupId === groupId) ?? null;
}

export async function getGroupMessages(groupId: string): Promise<ChatMessage[]> {
  return [...await Local.read<ChatMessage[]>(GK.chat(groupId), [])];
}

async function editGroups(edit: (groups: GroupChat[]) => GroupChat[]): Promise<void> {
  const current = await Local.read<GroupChat[]>(GK.groups, []);
  const next = edit(current.map((g) => ({ ...g, members: g.members.map((m) => ({ ...m })) })));
  await Local.write(GK.groups, next);
  Messenger.notifyChange();
}

async function editGroupMessages(groupId: string, edit: (messages: ChatMessage[]) => void): Promise<void> {
  const current = [...await Local.read<ChatMessage[]>(GK.chat(groupId), [])];
  edit(current);
  await Local.write(GK.chat(groupId), current);
  Messenger.notifyChange();
}

export async function markGroupRead(groupId: string): Promise<void> {
  await editGroups((groups) => groups.map((g) => (g.groupId === groupId ? { ...g, unread: 0 } : g)));
}

export async function renameGroup(groupId: string, name: string): Promise<void> {
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > 60) throw new Error('Enter a group name between 1 and 60 characters.');
  await editGroups((groups) => groups.map((g) => (g.groupId === groupId ? { ...g, name: trimmed } : g)));
}

async function resolveMemberName(uid: string): Promise<string> {
  const account = await Messenger.getAccount();
  if (account?.userId === uid) return account.username;
  const contacts = await Messenger.getContacts();
  const c = contacts.find((x) => x.userId === uid);
  return c?.name ?? c?.username ?? uid.slice(0, 8);
}

/** Creates a private group anonymously, directly adding peers with known ProfileKeys and inviting the rest. */
export async function createPrivateGroup(name: string, memberUserIds: string[]): Promise<GroupChat> {
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > 60) throw new Error('Enter a group name between 1 and 60 characters.');
  const account = await Messenger.getAccount();
  if (!account) throw new Error('Not registered');

  await ensureGroupCredentials();
  const serverPublic = await getServerPublicParams();
  const authCredential = await getTodayAuthCredential(account.userId);
  const ownPk = await getOrCreateOwnProfileKey(account.userId);
  const ownPkCred = await getOrFetchProfileKeyCredential(account.userId, ownPk);

  const peerMap = await Local.read<Record<string, PeerProfileRecord>>(GK.peerProfiles, {});
  const uniquePeers = [...new Set(memberUserIds.filter((id) => id !== account.userId))];

  const directMembers: { uid: string; profileKeyCredential: string; role: GroupRole }[] = [
    { uid: account.userId, profileKeyCredential: ownPkCred, role: 'ADMIN' },
  ];
  const toInvite: string[] = [];

  for (const uid of uniquePeers) {
    const rec = peerMap[uid];
    if (rec?.profileKey) {
      try {
        const cred = await getOrFetchProfileKeyCredential(uid, rec.profileKey);
        directMembers.push({ uid, profileKeyCredential: cred, role: 'MEMBER' });
        continue;
      } catch {
        // Commitment rotated or unavailable; fall back to invite
      }
    }
    toInvite.push(uid);
  }

  const createdCrypto = await call('createGroup', {
    serverPublic,
    authCredential,
    members: directMembers.map((m) => ({ profileKeyCredential: m.profileKeyCredential, role: m.role })),
  });

  const serverCreated = await api.createGroup({
    groupPublicParams: createdCrypto.groupPublicParams,
    auth: createdCrypto.auth,
    members: createdCrypto.members,
  });

  const { groupId, groupMasterKey } = createdCrypto;
  let revision = serverCreated.revision;
  await Store.saveValue(GK.groupMk(groupId), groupMasterKey);

  // Invite peers whose ProfileKey we do not yet know
  for (const uid of toInvite) {
    const { uidCiphertext } = await call('encryptGroupUid', { groupMasterKey, uid });
    const payloadB64 = concatB64AndUtf8(uidCiphertext, 'MEMBER');
    const { auth } = await call('groupAuthPresentation', {
      serverPublic,
      groupMasterKey,
      authCredential,
      action: 'INVITE_MEMBER',
      groupId,
      expectedRevision: revision,
      payloadB64,
    });
    const invRes = await api.inviteGroupMember(groupId, {
      expectedRevision: revision,
      auth,
      uidCiphertext,
      role: 'MEMBER',
    });
    revision = invRes.revision;
  }

  const groupMembers: GroupMember[] = await Promise.all([
    ...directMembers.map(async (m) => ({
      uid: m.uid, role: m.role, invited: false, name: await resolveMemberName(m.uid),
    })),
    ...toInvite.map(async (uid) => ({
      uid, role: 'MEMBER' as const, invited: true, name: await resolveMemberName(uid),
    })),
  ]);

  const group: GroupChat = {
    groupId,
    name: trimmed,
    revision,
    members: groupMembers,
    selfInvited: false,
    selfRole: 'ADMIN',
    lastMessage: 'Group created',
    updatedAt: Date.now(),
    unread: 0,
  };
  await editGroups((groups) => [group, ...groups.filter((g) => g.groupId !== groupId)]);

  // Fan out GroupMasterKey + local group name + our ProfileKey over pairwise PQXDH + DR
  const inviteFrame = JSON.stringify({
    _d5f: 1, t: 'grp_invite', gid: groupId, gmk: groupMasterKey, name: trimmed, profileKey: ownPk,
  });
  for (const uid of uniquePeers) {
    void Messenger.sendRawPayload(uid, inviteFrame).catch((e) =>
      console.warn(`Failed to deliver group invite to ${uid}`, e));
  }

  return group;
}

/** Fetches and decrypts the authoritative encrypted roster from the server anonymously. */
export async function refreshGroupRoster(groupId: string): Promise<GroupChat | null> {
  const account = await Messenger.getAccount();
  if (!account) return null;
  const groupMasterKey = await Store.getValue(GK.groupMk(groupId));
  if (!groupMasterKey) return null;

  const serverPublic = await getServerPublicParams();
  const authCredential = await getTodayAuthCredential(account.userId);
  const { auth } = await call('groupAuthPresentation', {
    serverPublic,
    groupMasterKey,
    authCredential,
    action: 'FETCH_MEMBERS',
    groupId,
    expectedRevision: 0,
  });

  const roster = await api.fetchGroupMembers(groupId, auth);
  const decrypted = await call('decryptGroupMembers', { groupMasterKey, members: roster.members });

  // Cache any newly learned peer ProfileKeys from the decrypted roster
  const peerMap = await Local.read<Record<string, PeerProfileRecord>>(GK.peerProfiles, {});
  let peerMapChanged = false;
  for (const m of decrypted.members) {
    if (m.profileKey && peerMap[m.uid]?.profileKey !== m.profileKey) {
      peerMap[m.uid] = { profileKey: m.profileKey };
      peerMapChanged = true;
    }
  }
  if (peerMapChanged) await Local.write(GK.peerProfiles, peerMap);

  const members: GroupMember[] = await Promise.all(
    decrypted.members.map(async (m) => ({
      uid: m.uid,
      role: m.role,
      invited: m.invited,
      name: await resolveMemberName(m.uid),
    })),
  );
  const selfEntry = members.find((m) => m.uid === account.userId);

  let updated: GroupChat | null = null;
  await editGroups((groups) => {
    const existing = groups.find((g) => g.groupId === groupId);
    const nextGroup: GroupChat = {
      groupId,
      name: existing?.name ?? `Group ${groupId.slice(0, 6)}`,
      revision: roster.revision,
      members,
      selfInvited: selfEntry ? selfEntry.invited : false,
      selfRole: selfEntry ? selfEntry.role : 'MEMBER',
      lastMessage: existing?.lastMessage ?? (selfEntry?.invited ? 'You were invited' : ''),
      updatedAt: existing?.updatedAt ?? Date.now(),
      unread: existing?.unread ?? 0,
    };
    updated = nextGroup;
    return [nextGroup, ...groups.filter((g) => g.groupId !== groupId)];
  });
  return updated;
}

/** Sends a group message to all full members via pairwise PQXDH + Double Ratchet fan-out. */
export async function sendGroupMessage(groupId: string, text: string): Promise<void> {
  const account = await Messenger.getAccount();
  if (!account) throw new Error('Not registered');
  const groupMasterKey = await Store.getValue(GK.groupMk(groupId));
  if (!groupMasterKey) throw new Error('Missing GroupMasterKey');

  const group = (await refreshGroupRoster(groupId).catch(() => getGroup(groupId))) ?? (await getGroup(groupId));
  if (!group) throw new Error('Group not found');
  if (group.selfInvited) throw new Error('Accept the group invite before sending messages.');

  const msgId = newMsgId();
  const timestamp = Date.now();
  const recipients = group.members.filter((m) => !m.invited && m.uid !== account.userId).map((m) => m.uid);

  const entry: ChatMessage = {
    id: msgId, text, isSent: true, timestamp, senderId: account.userId, senderName: account.username, pending: true,
  };
  await editGroupMessages(groupId, (msgs) => { msgs.push(entry); });
  await editGroups((groups) => groups.map((g) => (
    g.groupId === groupId ? { ...g, lastMessage: text, updatedAt: timestamp } : g
  )));

  const outbox = await Local.read<OutboxEntry[]>(GK.outbox, []);
  await Local.write(GK.outbox, [...outbox, { groupId, msgId, pendingPeers: [...recipients] }]);

  const frame = JSON.stringify({
    _d5f: 1, t: 'grp_msg', gid: groupId, gmk: groupMasterKey, msgId, text, ts: timestamp,
  });

  const failedPeers: string[] = [];
  for (const peerUid of recipients) {
    try {
      await Messenger.sendRawPayload(peerUid, frame);
    } catch {
      failedPeers.push(peerUid);
    }
  }

  const nextOutbox = (await Local.read<OutboxEntry[]>(GK.outbox, []))
    .filter((o) => o.msgId !== msgId);
  if (failedPeers.length > 0) {
    nextOutbox.push({ groupId, msgId, pendingPeers: failedPeers });
  }
  await Local.write(GK.outbox, nextOutbox);

  await editGroupMessages(groupId, (msgs) => {
    const idx = msgs.findIndex((m) => m.id === msgId);
    if (idx >= 0) {
      msgs[idx] = { ...msgs[idx], pending: undefined, ...(failedPeers.length > 0 ? { failed: true } : {}) };
    }
  });
  if (failedPeers.length > 0) {
    throw new Error(`Could not deliver to ${failedPeers.length} group member(s).`);
  }
}

/** Admin action: looks up username and adds directly (if ProfileKey known) or invites. */
export async function addOrInviteByUsername(groupId: string, username: string): Promise<void> {
  const account = await Messenger.getAccount();
  if (!account) throw new Error('Not registered');
  const groupMasterKey = await Store.getValue(GK.groupMk(groupId));
  if (!groupMasterKey) throw new Error('Missing GroupMasterKey');

  const peer = await api.lookupUsername(await Messenger.getAuthToken(), username.trim().toLowerCase());
  const latest = await refreshGroupRoster(groupId);
  if (!latest) throw new Error('Group not found');

  const serverPublic = await getServerPublicParams();
  const authCredential = await getTodayAuthCredential(account.userId);
  const peerMap = await Local.read<Record<string, PeerProfileRecord>>(GK.peerProfiles, {});
  const peerRec = peerMap[peer.userId];

  if (peerRec?.profileKey) {
    const pkCred = await getOrFetchProfileKeyCredential(peer.userId, peerRec.profileKey);
    const { uidCiphertext } = await call('encryptGroupUid', { groupMasterKey, uid: peer.userId });
    const payloadB64 = concatB64AndUtf8(uidCiphertext, 'MEMBER');
    const [{ auth }, { presentation }] = await Promise.all([
      call('groupAuthPresentation', {
        serverPublic, groupMasterKey, authCredential,
        action: 'ADD_MEMBER', groupId, expectedRevision: latest.revision, payloadB64,
      }),
      call('groupProfileKeyPresentation', {
        serverPublic, groupMasterKey, profileKeyCredential: pkCred,
        action: 'ADD_MEMBER', groupId, expectedRevision: latest.revision, payloadB64,
      }),
    ]);
    await api.addGroupMember(groupId, {
      expectedRevision: latest.revision, auth, member: presentation, role: 'MEMBER',
    });
  } else {
    const { uidCiphertext } = await call('encryptGroupUid', { groupMasterKey, uid: peer.userId });
    const payloadB64 = concatB64AndUtf8(uidCiphertext, 'MEMBER');
    const { auth } = await call('groupAuthPresentation', {
      serverPublic, groupMasterKey, authCredential,
      action: 'INVITE_MEMBER', groupId, expectedRevision: latest.revision, payloadB64,
    });
    await api.inviteGroupMember(groupId, {
      expectedRevision: latest.revision, auth, uidCiphertext, role: 'MEMBER',
    });
  }

  const ownPk = await getOrCreateOwnProfileKey(account.userId);
  const inviteFrame = JSON.stringify({
    _d5f: 1, t: 'grp_invite', gid: groupId, gmk: groupMasterKey, name: latest.name, profileKey: ownPk,
  });
  await Messenger.sendRawPayload(peer.userId, inviteFrame);
  await refreshGroupRoster(groupId);
}

/** Invited member accepts invitation by uploading their own ProfileKeyCredentialPresentation. */
export async function acceptGroupInvite(groupId: string): Promise<void> {
  const account = await Messenger.getAccount();
  if (!account) throw new Error('Not registered');
  const groupMasterKey = await Store.getValue(GK.groupMk(groupId));
  if (!groupMasterKey) throw new Error('Missing GroupMasterKey');

  const latest = await refreshGroupRoster(groupId);
  if (!latest) throw new Error('Group not found');

  const serverPublic = await getServerPublicParams();
  const authCredential = await getTodayAuthCredential(account.userId);
  const ownPk = await getOrCreateOwnProfileKey(account.userId);
  const ownPkCred = await getOrFetchProfileKeyCredential(account.userId, ownPk);
  const { uidCiphertext } = await call('encryptGroupUid', { groupMasterKey, uid: account.userId });

  const [{ auth }, { presentation }] = await Promise.all([
    call('groupAuthPresentation', {
      serverPublic, groupMasterKey, authCredential,
      action: 'UPDATE_PROFILE_KEY', groupId, expectedRevision: latest.revision, payloadB64: uidCiphertext,
    }),
    call('groupProfileKeyPresentation', {
      serverPublic, groupMasterKey, profileKeyCredential: ownPkCred,
      action: 'UPDATE_PROFILE_KEY', groupId, expectedRevision: latest.revision, payloadB64: uidCiphertext,
    }),
  ]);

  await api.updateGroupProfileKey(groupId, {
    expectedRevision: latest.revision, auth, profileKey: presentation,
  });
  await refreshGroupRoster(groupId);
}

/** Removes a target member (ADMIN) or leaves/declines invite (self). */
export async function removeOrLeaveGroup(groupId: string, targetUserId: string): Promise<boolean> {
  const account = await Messenger.getAccount();
  if (!account) throw new Error('Not registered');
  const groupMasterKey = await Store.getValue(GK.groupMk(groupId));
  if (!groupMasterKey) throw new Error('Missing GroupMasterKey');

  const latest = await refreshGroupRoster(groupId);
  if (!latest) throw new Error('Group not found');

  const serverPublic = await getServerPublicParams();
  const authCredential = await getTodayAuthCredential(account.userId);
  const { uidCiphertext } = await call('encryptGroupUid', { groupMasterKey, uid: targetUserId });
  const { auth } = await call('groupAuthPresentation', {
    serverPublic, groupMasterKey, authCredential,
    action: 'DELETE_MEMBER', groupId, expectedRevision: latest.revision, payloadB64: uidCiphertext,
  });

  await api.deleteGroupMember(groupId, {
    expectedRevision: latest.revision, auth, targetUidCiphertext: uidCiphertext,
  });

  const isSelf = targetUserId === account.userId;
  if (isSelf) {
    await Store.deleteValue(GK.groupMk(groupId));
    await editGroups((groups) => groups.filter((g) => g.groupId !== groupId));
    return true;
  }
  await refreshGroupRoster(groupId);
  return false;
}

// ---------------------------------------------------------------------------
// Incoming E2E Frame Dispatcher (registered with Messenger.pollMessages)
// ---------------------------------------------------------------------------

async function handleIncomingRawFrame(
  senderUserId: string,
  senderUsername: string | null | undefined,
  rawText: string,
): Promise<boolean> {
  if (!rawText.startsWith('{')) return false;
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(rawText) as Record<string, unknown>;
  } catch {
    return false;
  }
  if (parsed._d5f !== 1) return false;

  if (parsed.t === 'profile_key' && typeof parsed.key === 'string') {
    const map = await Local.read<Record<string, PeerProfileRecord>>(GK.peerProfiles, {});
    if (map[senderUserId]?.profileKey !== parsed.key) {
      await Local.write(GK.peerProfiles, { ...map, [senderUserId]: { profileKey: parsed.key } });
    }
    return true;
  }

  if (parsed.t === 'grp_invite' && typeof parsed.gid === 'string' && typeof parsed.gmk === 'string') {
    const groupId = parsed.gid;
    const gmk = parsed.gmk;
    if (typeof parsed.profileKey === 'string') {
      const map = await Local.read<Record<string, PeerProfileRecord>>(GK.peerProfiles, {});
      if (map[senderUserId]?.profileKey !== parsed.profileKey) {
        await Local.write(GK.peerProfiles, { ...map, [senderUserId]: { profileKey: parsed.profileKey } });
      }
    }
    await Store.saveValue(GK.groupMk(groupId), gmk);
    const localName = typeof parsed.name === 'string' && parsed.name.trim()
      ? parsed.name.trim()
      : `Group ${groupId.slice(0, 6)}`;
    await editGroups((groups) => {
      const existing = groups.find((g) => g.groupId === groupId);
      if (existing) return groups;
      return [{
        groupId,
        name: localName,
        revision: 0,
        members: [],
        selfInvited: true,
        selfRole: 'MEMBER',
        lastMessage: 'Group invitation',
        updatedAt: Date.now(),
        unread: 1,
      }, ...groups];
    });
    void refreshGroupRoster(groupId).catch(() => undefined);
    return true;
  }

  if (
    parsed.t === 'grp_msg'
    && typeof parsed.gid === 'string'
    && typeof parsed.gmk === 'string'
    && typeof parsed.msgId === 'string'
    && typeof parsed.text === 'string'
  ) {
    const groupId = parsed.gid;
    const gmk = parsed.gmk;
    const msgId = parsed.msgId;
    const text = parsed.text;
    const ts = typeof parsed.ts === 'number' ? parsed.ts : Date.now();

    const existingMk = await Store.getValue(GK.groupMk(groupId));
    if (!existingMk) {
      await Store.saveValue(GK.groupMk(groupId), gmk);
      void refreshGroupRoster(groupId).catch(() => undefined);
    }

    const senderName = senderUsername ?? (await resolveMemberName(senderUserId));
    let isDuplicate = false;
    await editGroupMessages(groupId, (msgs) => {
      if (msgs.some((m) => m.id === msgId)) {
        isDuplicate = true;
        return;
      }
      msgs.push({ id: msgId, text, isSent: false, timestamp: ts, senderId: senderUserId, senderName });
    });

    if (!isDuplicate) {
      await editGroups((groups) => {
        const existing = groups.find((g) => g.groupId === groupId);
        const nextGroup: GroupChat = existing
          ? { ...existing, lastMessage: `${senderName}: ${text}`, updatedAt: ts, unread: existing.unread + 1 }
          : {
            groupId,
            name: `Group ${groupId.slice(0, 6)}`,
            revision: 0,
            members: [],
            selfInvited: false,
            selfRole: 'MEMBER',
            lastMessage: `${senderName}: ${text}`,
            updatedAt: ts,
            unread: 1,
          };
        return [nextGroup, ...groups.filter((g) => g.groupId !== groupId)];
      });
    }
    return true;
  }

  return false;
}

Messenger.registerFrameHandler(handleIncomingRawFrame);
