export type ReplyOwner = 'self' | 'peer';

export type ReplyRef = {
  id?: string;
  /** Sender-relative author of the quoted message: 'self' = reply sender, 'peer' = reply recipient. */
  owner?: ReplyOwner;
  author: string;
  snippet: string;
};

export const REPLY_PREFIX = 'D5:reply:';
const REPLY_ESCAPE = 'D5:rtext:';

const MAX_ID_LENGTH = 128;
const MAX_AUTHOR_LENGTH = 60;
const MAX_SNIPPET_LENGTH = 140;

const isReplyOwner = (value: unknown): value is ReplyOwner =>
  value === 'self' || value === 'peer';

/**
 * Formats a safe wire fallback for `r.a` (read only by older clients without `r.o`).
 * Only emits a public `@username` or empty string — never a private local contact alias.
 */
export function formatReplyFallbackAuthor(username?: string | null): string {
  const clean = typeof username === 'string' ? username.trim().replace(/^@+/, '') : '';
  return clean ? `@${clean}`.slice(0, MAX_AUTHOR_LENGTH) : '';
}

/**
 * Resolves the quote author label locally on the viewing device using the reply's direction
 * (`isSent`) and sender-relative `owner`, falling back to legacy `author` when `owner` is absent.
 */
export function resolveReplyAuthor(
  replyTo: Pick<ReplyRef, 'owner' | 'author'>,
  isSent: boolean,
  chatPartnerName: string,
): string {
  if (replyTo.owner === 'self') return isSent ? 'You' : (chatPartnerName || replyTo.author);
  if (replyTo.owner === 'peer') return isSent ? (chatPartnerName || replyTo.author) : 'You';
  return replyTo.author;
}

export function encodeReply(text: string, replyTo: ReplyRef): string {
  return (
    REPLY_PREFIX +
    JSON.stringify({
      v: 1,
      t: text,
      r: {
        ...(replyTo.id && replyTo.id.length <= MAX_ID_LENGTH ? { i: replyTo.id } : {}),
        ...(isReplyOwner(replyTo.owner) ? { o: replyTo.owner } : {}),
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
      const { i, o, a, s } = r as { i?: unknown; o?: unknown; a?: unknown; s?: unknown };
      if (
        typeof a !== 'string' ||
        typeof s !== 'string' ||
        (i !== undefined && typeof i !== 'string') ||
        (o !== undefined && !isReplyOwner(o))
      ) {
        return { text };
      }
      const replyTo: ReplyRef = {
        ...(i && i.length <= MAX_ID_LENGTH ? { id: i } : {}),
        ...(isReplyOwner(o) ? { owner: o } : {}),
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
