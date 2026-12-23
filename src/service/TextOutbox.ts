import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import * as api from './api';
import { isRecoverableWrite } from './ChunkedValue';
import { committed, updateFile } from './ChatFiles';
import { DeliveryDeniedError } from './DeliveryDenied';
import { getApiUrl } from './config';
import { scope } from './PhotoJobs';

// All mutations run inside Messenger.exclusive. LocalStore encrypts and atomically
// publishes the whole record. Never put an auth token or raw sender secret in it.
type Envelope = Parameters<typeof api.sendEnvelope>[1];
type Binding = { sender: string; relay: string; fingerprint: string; envelope: Envelope };
type State = { phase: 'commit'; session: string; previous: string | null } | { phase: 'ready' } |
  { phase: 'attempted'; keyed: boolean } | { phase: 'denied'; reason?: 'inbox full' } | { phase: 'finished'; outcome: Outcome; wireId?: string };
type Entry = api.TextRetry & Binding & { state: State; manualOnly?: boolean; operationId?: string };
export type Outcome = 'sent' | 'not sent' | 'delivery uncertain' | 'held';
type Ports = {
  sender: () => Promise<string>;
  contact: (peer: string) => Promise<{ fingerprint?: string; trustRequired?: boolean } | undefined>;
  session: (peer: string) => Promise<string | null>;
  sessionKey: (peer: string) => Promise<string | null>;
  install: (peer: string, session: string) => Promise<void>;
  show: (peer: string, id: string, outcome: Outcome | 'retryable' | 'denied' | 'inbox full' | 'manual uncertain', wireId?: string) => Promise<void>;
  changed: (peer: string, definitelyRejectedId?: string) => Promise<void>;
  token: () => Promise<string>;
};

export const identityTag = (identity: string) => bytesToHex(sha256(utf8ToBytes(identity)));
const key = (self: string) => `text_outbox_v1_${scope(self)}`;
export const entries = (self: string) => committed<Entry[]>(key(self), []);
const put = (self: string, item: Entry) => updateFile<Entry[]>(key(self), [], old =>
  old.some(e => e.id === item.id) ? old.map(e => e.id === item.id ? item : e) : [...old, item]);
const expired = (item: Entry) => Date.now() < item.createdAt || Date.now() - item.createdAt >= api.RETRY_WINDOW_SECONDS * 1000;

export function textOutbox(ports: Ports) {
  async function publish(self: string, item: Entry, outcome: Outcome, wireId?: string) {
    await ports.show(item.envelope.recipientUserId, item.id, outcome, wireId);
    await updateFile<Entry[]>(key(self), [], old => old.filter(e => e.id !== item.id));
  }
  async function finish(self: string, item: Entry, outcome: Outcome, wireId?: string) {
    await put(self, { ...item, state: { phase: 'finished', outcome, ...(wireId ? { wireId } : {}) } });
    await publish(self, item, outcome, wireId);
  }
  async function boundContact(item: Entry) {
    if (item.relay !== getApiUrl() || item.sender !== await ports.sender()) return;
    const contact = await ports.contact(item.envelope.recipientUserId);
    if (contact?.fingerprint === item.fingerprint) return contact;
  }
  async function commit(self: string, item: Entry) {
    if (item.state.phase !== 'commit') return;
    if (!await boundContact(item)) return finish(self, item, 'not sent');
    // The queue barrier prevents *any* later session consumer until this write
    // and the transition to ready commit. This also repairs a torn chunked session.
    const peer = item.envelope.recipientUserId;
    const current = await ports.session(peer);
    if (!isRecoverableWrite(item.state.previous, item.state.session, current)) return finish(self, item, 'not sent');
    if (current !== item.state.session) await ports.install(peer, item.state.session);
    await put(self, { ...item, state: { phase: 'ready' } });
  }
  async function recover(self: string) {
    for (const item of await entries(self)) {
      if (item.manualOnly && item.state.phase === 'attempted') {
        if (expired(item) || !item.state.keyed) await finish(self, item, 'delivery uncertain');
        else await ports.show(item.envelope.recipientUserId, item.id, 'manual uncertain');
      } else if (item.state.phase === 'denied') {
        if (expired(item)) await finish(self, item, 'not sent');
        else await ports.show(item.envelope.recipientUserId, item.id, item.state.reason ?? 'denied');
      } else if (item.state.phase === 'finished') await publish(self, item, item.state.outcome, item.state.wireId);
      else if (item.state.phase === 'commit') await commit(self, item);
    }
  }
  async function post(self: string, item: Entry, reviewed = false): Promise<void> {
    const { id, createdAt, envelope, state } = item;
    if (state.phase !== 'ready' && state.phase !== 'attempted' && state.phase !== 'denied') throw new Error('Incomplete text journal');
    const uncertain = state.phase === 'attempted';
    const unknown = item.manualOnly ? 'manual uncertain' : 'delivery uncertain';
    const stop = () => finish(self, item, uncertain ? 'delivery uncertain' : 'not sent');
    if (expired(item) || (state.phase === 'attempted' && !state.keyed)) return stop();
    const contact = await boundContact(item);
    if (!contact || (!reviewed && contact.trustRequired) ||
        await ports.sessionKey(envelope.recipientUserId) !== envelope.recipientIdentityKey) return stop();
    let token: string, keyed: boolean;
    try {
      token = await ports.token();
      if (item.relay !== getApiUrl()) return stop();
      keyed = await api.textReplaySupported(token);
    } catch (error) {
      await ports.show(envelope.recipientUserId, id, uncertain ? unknown : state.phase === 'denied' ? state.reason ?? 'denied' : 'retryable');
      throw error; // authentication/transport errors do not authorize a legacy POST
    }
    if (uncertain && !keyed) return stop();
    // Publish before entering fetch: a cold start cannot tell whether it ran.
    if (!uncertain) await put(self, { ...item, state: { phase: 'attempted', keyed } });
    if (expired(item) || item.relay !== getApiUrl()) return stop();
    let accepted: Awaited<ReturnType<typeof api.sendEnvelope>>;
    try {
      accepted = keyed
        ? await api.sendEnvelope(token, envelope, { id: item.operationId ?? id, createdAt })
        : await api.sendEnvelope(token, envelope);
    } catch (error) {
      if (api.hasCode(error, api.TRANSFER_IN_PROGRESS) || api.hasCode(error, 'ACCOUNT_INACTIVE')) {
        // Only a definite first-attempt rejection proves no enqueue; a later
        // lock must not erase uncertainty about an earlier accepted request.
        if (!uncertain) await put(self, item);
        if (api.hasCode(error, 'ACCOUNT_INACTIVE')) throw error;
        return;
      }
      if (api.hasCode(error, api.IDENTITY_CHANGED)) {
        // Install the barrier before changing any chat row or deleting retry evidence.
        await ports.changed(envelope.recipientUserId, uncertain ? undefined : id);
        return;
      } else if (api.hasCode(error, 'INBOX_FULL') && error.status === 429) {
        // A full inbox needs user-paced retries, not another POST on every poll.
        await put(self, { ...item, manualOnly: true, state: uncertain ? state : { phase: 'denied', reason: 'inbox full' } });
        await ports.show(envelope.recipientUserId, id, uncertain ? 'manual uncertain' : 'inbox full');
      } else if (error instanceof api.ApiError && error.status === 403) {
        // A denial on replay cannot disprove the earlier acceptance. Never turn
        // that plaintext into a new send, even after verification or regrant.
        if (uncertain) await finish(self, item, 'delivery uncertain');
        else {
          await put(self, { ...item, manualOnly: true, state: { phase: 'denied' } });
          await ports.show(envelope.recipientUserId, id, 'denied');
        }
        throw new DeliveryDeniedError();
      } else if (error instanceof api.ApiError && error.status >= 400 && error.status < 500) {
        await finish(self, item, uncertain || error.status === 410 || error.code === 'IDEMPOTENCY_CONFLICT' ? 'delivery uncertain' : 'not sent');
      } else if (!keyed) await finish(self, item, 'delivery uncertain');
      else await ports.show(envelope.recipientUserId, id, unknown);
      throw error;
    }
    const wireId = accepted && Number.isSafeInteger(accepted.id) && accepted.id > 0
      ? String(accepted.id)
      : undefined;
    await finish(self, item, 'sent', wireId);
  }
  async function retry(self: string, peer: string, id: string) {
    const item = (await entries(self)).find(e => e.id === id && e.envelope.recipientUserId === peer);
    if (item) await post(self, item);
  }
  return { recover, retry,
    async discard(self: string, peer: string, id?: string) {
      const matches = (item: Entry) => item.envelope.recipientUserId === peer && (id === undefined || item.id === id);
      if ((await entries(self)).some(matches)) await updateFile<Entry[]>(key(self), [], old => old.filter(item => !matches(item)));
    },
    async stage(self: string, metadata: api.TextRetry & { operationId?: string }, binding: Binding, session: string, reviewed = false) {
      const peer = binding.envelope.recipientUserId;
      const item: Entry = { ...metadata, ...binding, state: { phase: 'commit', session, previous: await ports.session(peer) } };
      try { await put(self, item); }
      catch (error) { await ports.show(peer, item.id, 'not sent'); throw error; }
      await commit(self, item);
      const ready = (await entries(self)).find(e => e.id === item.id);
      if (ready) await post(self, ready, reviewed);
    },
    async flush(self: string) {
      for (const item of await entries(self)) {
        // Rejecting one POST must not starve unrelated peers or inbox fetch.
        // All commit records were drained by the exclusive() barrier.
        if (item.manualOnly || item.state.phase === 'denied') continue; // only a user action resumes it
        await retry(self, item.envelope.recipientUserId, item.id).catch(error => {
          if (api.hasCode(error, 'ACCOUNT_INACTIVE')) throw error;
        });
      }
    },
    async invalidate(self: string, peer: string, definitelyRejectedId?: string) {
      for (const item of await entries(self)) if (item.envelope.recipientUserId === peer) {
        if (item.state.phase === 'finished') await publish(self, item, item.state.outcome, item.state.wireId);
        else if (item.state.phase === 'attempted' && item.id !== definitelyRejectedId) await finish(self, item, 'delivery uncertain');
        else if (item.manualOnly || item.state.phase === 'denied' || expired(item) || item.relay !== getApiUrl() || item.sender !== await ports.sender()) await finish(self, item, 'not sent');
        else await finish(self, item, 'held'); // positively unaccepted, never an ambiguous replay
      }
    },
  };
}
