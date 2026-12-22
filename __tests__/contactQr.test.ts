import { CONTACT_QR_PREFIX, encodeContactQr, parseContactQr } from '../src/service/contactQr';

const SAMPLE_SAFETY =
  '01234 56789 abcde f0123 45678 9abcd ef012 34567 89abc def01 23456 789ab';
const SAMPLE_HEX = SAMPLE_SAFETY.replace(/\s+/g, '');

describe('contactQr', () => {
  test('encodes and parses roundtrip without safety number', () => {
    const encoded = encodeContactQr('alice123');
    expect(encoded).toBe(`${CONTACT_QR_PREFIX}u=alice123`);
    expect(parseContactQr(encoded)).toEqual({ username: 'alice123' });
  });

  test('encodes and parses roundtrip with safety number', () => {
    const encoded = encodeContactQr('alice123', SAMPLE_SAFETY);
    expect(encoded).toBe(`${CONTACT_QR_PREFIX}u=alice123&fp=${SAMPLE_HEX}`);
    expect(parseContactQr(encoded)).toEqual({
      username: 'alice123',
      safetyNumber: SAMPLE_SAFETY,
    });
  });

  test('normalizes uppercase username and safety number', () => {
    const encoded = encodeContactQr('  ALICE99 ', SAMPLE_SAFETY.toUpperCase());
    expect(encoded).toBe(`${CONTACT_QR_PREFIX}u=alice99&fp=${SAMPLE_HEX}`);
    expect(parseContactQr(`  ${CONTACT_QR_PREFIX}u=ALICE99&fp=${SAMPLE_HEX.toUpperCase()}  `)).toEqual({
      username: 'alice99',
      safetyNumber: SAMPLE_SAFETY,
    });
  });

  test('ignores missing or incomplete safety number during encode', () => {
    expect(encodeContactQr('alice', '')).toBe(`${CONTACT_QR_PREFIX}u=alice`);
    expect(encodeContactQr('alice', '12345 67890')).toBe(`${CONTACT_QR_PREFIX}u=alice`);
  });

  test('throws on invalid username during encode', () => {
    expect(() => encodeContactQr('ab')).toThrow('Invalid username for contact QR code.');
    expect(() => encodeContactQr('alice_bob')).toThrow('Invalid username for contact QR code.');
    expect(() => encodeContactQr('a'.repeat(31))).toThrow('Invalid username for contact QR code.');
  });

  test('rejects d5-transfer codes, URLs, and plain strings', () => {
    expect(parseContactQr('d5-transfer:v1:abcdef')).toBeNull();
    expect(parseContactQr('https://example.com/?u=alice')).toBeNull();
    expect(parseContactQr('alice123')).toBeNull();
    expect(parseContactQr('')).toBeNull();
  });

  test('rejects invalid usernames during parse', () => {
    expect(parseContactQr(`${CONTACT_QR_PREFIX}u=abc`)).toBeNull();
    expect(parseContactQr(`${CONTACT_QR_PREFIX}u=${'a'.repeat(31)}`)).toBeNull();
    expect(parseContactQr(`${CONTACT_QR_PREFIX}u=alice-bob`)).toBeNull();
    expect(parseContactQr(`${CONTACT_QR_PREFIX}fp=${SAMPLE_HEX}`)).toBeNull();
  });

  test('rejects malformed fp during parse', () => {
    expect(parseContactQr(`${CONTACT_QR_PREFIX}u=alice&fp=12345`)).toBeNull();
    expect(parseContactQr(`${CONTACT_QR_PREFIX}u=alice&fp=${'z'.repeat(60)}`)).toBeNull();
    expect(parseContactQr(`${CONTACT_QR_PREFIX}u=alice&fp=${SAMPLE_SAFETY}`)).toBeNull();
    expect(parseContactQr(`${CONTACT_QR_PREFIX}u=alice&fp=`)).toBeNull();
  });
});
