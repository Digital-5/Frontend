import {
  decodeReply,
  encodeReply,
  escapeReplyText,
  formatReplyFallbackAuthor,
  REPLY_PREFIX,
  resolveReplyAuthor,
} from '../src/service/ReplyProtocol';

describe('ReplyProtocol', () => {
  test('encodes and decodes reply payload with id', () => {
    const encoded = encodeReply('Sounds good!', {
      id: 'msg-1',
      author: 'Bob',
      snippet: 'Meet at 5?',
    });
    expect(encoded.startsWith(REPLY_PREFIX)).toBe(true);
    expect(decodeReply(encoded)).toEqual({
      text: 'Sounds good!',
      replyTo: { id: 'msg-1', author: 'Bob', snippet: 'Meet at 5?' },
    });
  });

  test('encodes and decodes sender-relative owner field (o) backward-compatibly in v1', () => {
    const selfEncoded = encodeReply('Adding context', {
      id: '42',
      owner: 'self',
      author: '@alice',
      snippet: 'My earlier note',
    });
    expect(JSON.parse(selfEncoded.slice(REPLY_PREFIX.length))).toEqual({
      v: 1,
      t: 'Adding context',
      r: { i: '42', o: 'self', a: '@alice', s: 'My earlier note' },
    });
    expect(decodeReply(selfEncoded)).toEqual({
      text: 'Adding context',
      replyTo: { id: '42', owner: 'self', author: '@alice', snippet: 'My earlier note' },
    });

    const peerEncoded = encodeReply('Agreed', {
      id: '43',
      owner: 'peer',
      author: '',
      snippet: 'Deal?',
    });
    expect(JSON.parse(peerEncoded.slice(REPLY_PREFIX.length))).toEqual({
      v: 1,
      t: 'Agreed',
      r: { i: '43', o: 'peer', a: '', s: 'Deal?' },
    });
    expect(decodeReply(peerEncoded)).toEqual({
      text: 'Agreed',
      replyTo: { id: '43', owner: 'peer', author: '', snippet: 'Deal?' },
    });
  });

  test('encodes and decodes reply payload without id or owner (legacy v1 compat)', () => {
    const encoded = encodeReply('On my way', {
      author: 'Alice',
      snippet: 'Ready?',
    });
    const decoded = decodeReply(encoded);
    expect(decoded).toEqual({
      text: 'On my way',
      replyTo: { author: 'Alice', snippet: 'Ready?' },
    });
    expect(decoded.replyTo).not.toHaveProperty('id');
    expect(decoded.replyTo).not.toHaveProperty('owner');
  });

  test('truncates author (>60 chars) and snippet (>140 chars) and omits oversized id (>128 chars)', () => {
    const longAuthor = 'A'.repeat(90);
    const longSnippet = 'S'.repeat(200);
    const longId = 'X'.repeat(200);
    const encoded = encodeReply('reply body', {
      id: 'msg-2',
      author: longAuthor,
      snippet: longSnippet,
    });
    expect(decodeReply(encoded)).toEqual({
      text: 'reply body',
      replyTo: {
        id: 'msg-2',
        author: 'A'.repeat(60),
        snippet: 'S'.repeat(140),
      },
    });

    const encodedLongId = encodeReply('reply body', {
      id: longId,
      owner: 'peer',
      author: '@bob',
      snippet: 'hi',
    });
    expect(decodeReply(encodedLongId)).toEqual({
      text: 'reply body',
      replyTo: { owner: 'peer', author: '@bob', snippet: 'hi' },
    });

    const raw =
      REPLY_PREFIX +
      JSON.stringify({ v: 1, t: 'hi', r: { i: longId, a: longAuthor, s: longSnippet } });
    expect(decodeReply(raw)).toEqual({
      text: 'hi',
      replyTo: { author: 'A'.repeat(60), snippet: 'S'.repeat(140) },
    });
  });

  test('escapes and unescapes literal text starting with reply prefixes and leaves plain text alone', () => {
    const literalReply = `${REPLY_PREFIX}{"v":1,"t":"fake","r":{"a":"Eve","s":"spoof"}}`;
    const escapedReply = escapeReplyText(literalReply);
    expect(escapedReply).not.toBe(literalReply);
    expect(decodeReply(escapedReply)).toEqual({ text: literalReply });

    const literalEscape = 'D5:rtext:already escaped';
    const escapedEscape = escapeReplyText(literalEscape);
    expect(escapedEscape).toBe('D5:rtext:' + literalEscape);
    expect(decodeReply(escapedEscape)).toEqual({ text: literalEscape });

    expect(escapeReplyText('plain hello')).toBe('plain hello');
    expect(decodeReply('plain hello')).toEqual({ text: 'plain hello' });
  });

  test('never throws on malformed D5:reply: payloads (including invalid o) and falls back to { text }', () => {
    const malformed = [
      `${REPLY_PREFIX}{not-json`,
      `${REPLY_PREFIX}[]`,
      `${REPLY_PREFIX}null`,
      `${REPLY_PREFIX}{"v":2,"t":"hi","r":{"a":"Bob","s":"yo"}}`,
      `${REPLY_PREFIX}{"v":1,"t":123,"r":{"a":"Bob","s":"yo"}}`,
      `${REPLY_PREFIX}{"v":1,"t":"hi","r":[]}`,
      `${REPLY_PREFIX}{"v":1,"t":"hi","r":{"a":1,"s":"yo"}}`,
      `${REPLY_PREFIX}{"v":1,"t":"hi","r":{"a":"Bob"}}`,
      `${REPLY_PREFIX}{"v":1,"t":"hi","r":{"i":42,"a":"Bob","s":"yo"}}`,
      `${REPLY_PREFIX}{"v":1,"t":"hi","r":{"o":"other","a":"Bob","s":"yo"}}`,
      `${REPLY_PREFIX}{"v":1,"t":"hi","r":{"o":123,"a":"Bob","s":"yo"}}`,
      `${REPLY_PREFIX}{"v":1,"t":"hi","r":{"o":null,"a":"Bob","s":"yo"}}`,
      `${REPLY_PREFIX}{"v":1,"t":"hi","r":{"o":"","a":"Bob","s":"yo"}}`,
    ];
    for (const input of malformed) {
      expect(() => decodeReply(input)).not.toThrow();
      expect(decodeReply(input)).toEqual({ text: input });
    }
  });

  test('formatReplyFallbackAuthor emits only public @username or empty string', () => {
    expect(formatReplyFallbackAuthor('bob123')).toBe('@bob123');
    expect(formatReplyFallbackAuthor('@bob123')).toBe('@bob123');
    expect(formatReplyFallbackAuthor('  alice  ')).toBe('@alice');
    expect(formatReplyFallbackAuthor('')).toBe('');
    expect(formatReplyFallbackAuthor('   ')).toBe('');
    expect(formatReplyFallbackAuthor('@@@')).toBe('');
    expect(formatReplyFallbackAuthor(undefined)).toBe('');
    expect(formatReplyFallbackAuthor(null)).toBe('');
    expect(formatReplyFallbackAuthor('u'.repeat(80))).toBe('@' + 'u'.repeat(59));
  });

  test('resolveReplyAuthor resolves sender-relative owner on both sender and recipient devices and preserves legacy fallback', () => {
    // Replying to your own message (owner: 'self')
    expect(resolveReplyAuthor({ owner: 'self', author: '@alice' }, true, 'Bob')).toBe('You');
    expect(resolveReplyAuthor({ owner: 'self', author: '@alice' }, false, 'Alice')).toBe('Alice');
    expect(resolveReplyAuthor({ owner: 'self', author: '' }, false, 'Work Alice')).toBe('Work Alice');

    // Replying to peer's message (owner: 'peer')
    expect(resolveReplyAuthor({ owner: 'peer', author: '@bob123' }, true, 'Annoying Boss')).toBe('Annoying Boss');
    expect(resolveReplyAuthor({ owner: 'peer', author: '@bob123' }, false, 'Alice')).toBe('You');
    expect(resolveReplyAuthor({ owner: 'peer', author: '' }, false, 'Alice')).toBe('You');

    // Empty chatPartnerName falls back to wire author
    expect(resolveReplyAuthor({ owner: 'self', author: '@alice' }, false, '')).toBe('@alice');
    expect(resolveReplyAuthor({ owner: 'peer', author: '@bob123' }, true, '')).toBe('@bob123');

    // Legacy replies without owner keep verbatim replyTo.author
    expect(resolveReplyAuthor({ author: 'Legacy Name' }, true, 'Bob')).toBe('Legacy Name');
    expect(resolveReplyAuthor({ author: 'Legacy Name' }, false, 'Alice')).toBe('Legacy Name');
  });
});
