export type ReplyRef = { id?: string; author: string; snippet: string };

export const REPLY_PREFIX = 'D5:reply:';
const REPLY_ESCAPE = 'D5:rtext:';

const MAX_AUTHOR_LENGTH = 60;
const MAX_SNIPPET_LENGTH = 140;

export function encodeReply(text: string, replyTo: ReplyRef): string {
  return (
    REPLY_PREFIX +
    JSON.stringify({
      v: 1,
      t: text,
      r: {
        ...(replyTo.id ? { i: replyTo.id } : {}),
        a: replyTo.author.slice(0, MAX_AUTHOR_LENGTH),
        s: replyTo.snippet.slice(0, MAX_SNIPPET_LENGTH),
      },
    })
  );
}

export function escapeReplyText(text: string): string {
  return text.startsWith(REPLY_PREFIX) || text.startsWith(REPLY_ESCAPE)
    ? REPLY_ESCAPE + text
    : text;
}

export function decodeReply(text: string): { text: string; replyTo?: ReplyRef } {
  if (typeof text !== 'string') return { text: '' };
  if (text.startsWith(REPLY_ESCAPE)) return { text: text.slice(REPLY_ESCAPE.length) };
  if (text.startsWith(REPLY_PREFIX)) {
    try {
      const parsed: unknown = JSON.parse(text.slice(REPLY_PREFIX.length));
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { text };
      }
      const { v, t, r } = parsed as { v?: unknown; t?: unknown; r?: unknown };
      if (
        v !== 1 ||
        typeof t !== 'string' ||
        r === null ||
        typeof r !== 'object' ||
        Array.isArray(r)
      ) {
        return { text };
      }
      const { i, a, s } = r as { i?: unknown; a?: unknown; s?: unknown };
      if (
        typeof a !== 'string' ||
        typeof s !== 'string' ||
        (i !== undefined && typeof i !== 'string')
      ) {
        return { text };
      }
      const replyTo: ReplyRef = {
        ...(i ? { id: i } : {}),
        author: a.slice(0, MAX_AUTHOR_LENGTH),
        snippet: s.slice(0, MAX_SNIPPET_LENGTH),
      };
      return { text: t, replyTo };
    } catch {
      return { text };
    }
  }
  return { text };
}
