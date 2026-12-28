import { committed, updateFile } from './ChatFiles';
import { scope } from './PhotoJobs';
import type * as Reply from './ReplyProtocol';

// All mutations run inside Messenger.exclusive. LocalStore encrypts and atomically
// publishes the whole record; wipeChatFiles() erases it on account move/reset.
// Never log plaintext messages, captions, or secrets from this queue.
type QueuedBinding = {
  relay: string;
  sender: string;
  expectedFingerprint?: string;
};

export type QueuedTextItem = QueuedBinding & {
  kind: 'text';
  id: string;
  peer: string;
  text: string;
  replyTo?: Reply.ReplyRef;
  queuedAt: number;
};

export type QueuedPhotoItem = QueuedBinding & {
  kind: 'photo';
  id: string;
  peer: string;
  caption?: string;
  queuedAt: number;
};

export type QueuedItem = QueuedTextItem | QueuedPhotoItem;

export const MAX_OFFLINE_QUEUE_ITEMS = 100;
export const MAX_OFFLINE_QUEUE_PHOTOS = 20;

const key = (self: string) => `offline_queue_v1_${scope(self)}`;

export async function readQueue(self: string): Promise<QueuedItem[]> {
  return [...(await committed<QueuedItem[]>(key(self), []))];
}

export async function enqueueItem(self: string, item: QueuedItem): Promise<void> {
  await updateFile<QueuedItem[]>(key(self), [], (old) => {
    if (old.some((existing) => existing.peer === item.peer && existing.id === item.id)) {
      return old.map((existing) => (existing.peer === item.peer && existing.id === item.id ? item : existing));
    }
    if (old.length >= MAX_OFFLINE_QUEUE_ITEMS) {
      throw new Error('Offline queue is full. Reconnect to send waiting messages.');
    }
    if (item.kind === 'photo' && old.filter((e) => e.kind === 'photo').length >= MAX_OFFLINE_QUEUE_PHOTOS) {
      throw new Error('Offline photo queue is full. Reconnect to send waiting photos.');
    }
    return [...old, item];
  });
}

export async function removeItem(self: string, peer: string, id: string): Promise<boolean> {
  const current = await committed<QueuedItem[]>(key(self), []);
  if (!current.some((item) => item.peer === peer && item.id === id)) return false;
  let removed = false;
  await updateFile<QueuedItem[]>(key(self), [], (old) => {
    const next = old.filter((item) => !(item.peer === peer && item.id === id));
    removed = next.length !== old.length;
    return next;
  });
  return removed;
}

export async function removePeer(self: string, peer: string): Promise<QueuedItem[]> {
  const current = await committed<QueuedItem[]>(key(self), []);
  if (!current.some((item) => item.peer === peer)) return [];
  let removed: QueuedItem[] = [];
  await updateFile<QueuedItem[]>(key(self), [], (old) => {
    removed = old.filter((item) => item.peer === peer);
    return old.filter((item) => item.peer !== peer);
  });
  return removed;
}

export async function hasQueuedItems(self: string): Promise<boolean> {
  return (await committed<QueuedItem[]>(key(self), [])).length > 0;
}
