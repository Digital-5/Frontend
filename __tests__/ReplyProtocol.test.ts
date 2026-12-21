import { decodeReply, encodeReply, escapeReplyText, REPLY_PREFIX } from '../src/service/ReplyProtocol';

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

  test('encodes and decodes reply payload without id', () => {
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
  });

  test('truncates author (>60 chars) and snippet (>140 chars) on encode and decode', () => {
    const longAuthor = 'A'.repeat(90);
    const longSnippet = 'S'.repeat(200);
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

    const raw =
      REPLY_PREFIX +
      JSON.stringify({ v: 1, t: 'hi', r: { a: longAuthor, s: longSnippet } });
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

  test('never throws on malformed D5:reply: payloads and falls back to { text }', () => {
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
    ];
    for (const input of malformed) {
      expect(() => decodeReply(input)).not.toThrow();
      expect(decodeReply(input)).toEqual({ text: input });
    }
  });
});
