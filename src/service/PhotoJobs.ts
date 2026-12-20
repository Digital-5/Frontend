import * as Local from './LocalStore';
import type { PhotoDescriptor } from './PhotoProtocol';
import type { sendEnvelope } from './api';

type BoundEnvelope = Parameters<typeof sendEnvelope>[1];

export type PhotoView = {
  state: 'uploading' | 'queued' | 'expired' | 'delivered' | 'failed' | 'waiting' | 'cancelled' | 'permissionRequired';
  transfer: string;
  expiresAt?: number;
};

// LocalStore uses its key both as a filename and as a SecureStore migration key.
// Length-prefix safe components to avoid path traversal and tuple collisions.
export function scope(value: string): string {
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(value)) throw new Error('Invalid photo identifier');
  return `${value.length}_${value}`;
}
export const mediaKey = (self: string, peer: string, id: string) => `image_${scope(self)}_${scope(peer)}_${scope(id)}`;

type Receipt = Pick<PhotoDescriptor, 'transfer' | 'proof'>;
export type Outgoing = {
  peer: string; descriptor: PhotoDescriptor; timestamp: number; receiptHash: string; previous: Receipt[];
  phase: 'upload' | 'encrypt' | 'commit' | 'post' | 'status' | 'expired' | 'idle';
  // Preserve the exact stage (including a committed envelope), but do not auto-send it.
  permissionDenied?: boolean;
  recipientIdentityKey: string; session?: string; envelope?: BoundEnvelope;
};
export type Incoming = { peer: string; localId: string; descriptor: PhotoDescriptor; saved: boolean };
export type Jobs = { out: Outgoing[]; incoming: Incoming[]; pendingPosts: { transfer: string; envelope: BoundEnvelope }[] };
const empty: Jobs = { out: [], incoming: [], pendingPosts: [] };
const jobKey = (self: string) => `photo_jobs_${scope(self)}`;
// All updates run inside Messenger.exclusive. LocalStore publishes writes in its
// cache *before* they reach disk: never treat a rejected index write as committed.
const confirmed = new Map<string, Jobs>();
export async function jobs(self: string): Promise<Jobs> {
  if (!confirmed.has(self)) confirmed.set(self, await Local.read(jobKey(self), empty));
  return confirmed.get(self)!;
}
export async function editJobs(self: string, edit: (old: Jobs) => Jobs) {
  const next = edit(await jobs(self));
  await Local.write(jobKey(self), next);
  confirmed.set(self, next);
}
export async function putOut(self: string, job: Outgoing, superseded?: Outgoing) {
  await editJobs(self, old => ({ ...old,
    out: [...old.out.filter(j => j.peer !== job.peer || j.descriptor.id !== job.descriptor.id), job],
    pendingPosts: superseded?.phase === 'post' && !superseded.permissionDenied && superseded.envelope ? [...old.pendingPosts,
      { transfer: superseded.descriptor.transfer, envelope: superseded.envelope }] : old.pendingPosts,
  }));
}
export const uploadKey = (self: string, transfer: string) => `upload_${scope(self)}_${scope(transfer)}`;
export { fromByteArray as pack, toByteArray as unpack } from 'base64-js';
