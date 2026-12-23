import '../test/chatHost';
import { renderAsync, screen } from '@testing-library/react-native';
import { Ionicons } from '@expo/vector-icons';
import type { ChatMessage } from '../src/service/Messenger';
import type { ThemeMode } from '../src/theme/lucidColors';
import { ThemeContext } from '../src/theme/useTheme';
import ChatView from '../src/views/ChatView';
import { chatProps } from '../test/chatProps';

jest.mock('../src/components', () => ({ ChatHeader: () => null, Icon: 'Icon', IdentityChangedNotice: () => null, SafetyNumber: () => null }));
jest.mock('../src/service/config', () => ({ getApiUrl: () => 'fixture' }));

type RenderedNode = ReturnType<typeof screen.getByText>;
const style = (node: RenderedNode) => Object.assign({}, ...[node.props.style].flat(Infinity).filter(Boolean));
const rgb = (hex: string): number[] => {
  if (!/^#[\da-f]{6}$/i.test(hex)) throw new Error(`Expected a six-digit hex color, got ${hex}`);
  return [1, 3, 5].map(start => parseInt(hex.slice(start, start + 2), 16));
};
const blend = (front: number[], back: number[], alpha: number) =>
  front.map((channel, i) => channel * alpha + back[i] * (1 - alpha));
const luminance = (color: number[]) => color.reduce((sum, channel, i) => {
  const srgb = channel / 255;
  return sum + [0.2126, 0.7152, 0.0722][i] * (srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4);
}, 0);

function expectContrast(front: number[], back: number[], minimum: number) {
  const [dark, light] = [luminance(front), luminance(back)].sort((a, b) => a - b);
  expect((light + 0.05) / (dark + 0.05)).toBeGreaterThanOrEqual(minimum);
}

const body = 'Message body';
const timestamp = new Date(2026, 0, 1, 12, 0).getTime();
const time = () => screen.getByText('12:00');

async function renderBubble(mode: ThemeMode, overrides: Partial<ChatMessage> = {}) {
  await renderAsync(<ThemeContext.Provider value={mode}>
    <ChatView {...chatProps} messages={[{ id: 'bubble', text: body, timestamp, isSent: true, ...overrides }]} />
  </ThemeContext.Provider>);
  let bubble = time().parent;
  while (bubble && !style(bubble).backgroundColor) bubble = bubble.parent;
  if (!bubble) throw new Error('Timestamp is not inside a bubble with a background');
  let surface = bubble.parent;
  while (surface && !style(surface).backgroundColor) surface = surface.parent;
  if (!surface) throw new Error('Bubble is not inside a chat surface with a background');
  return { bubble, surface: rgb(style(surface).backgroundColor) };
}

function textOn(text: RenderedNode, background: number[]) {
  const { color, opacity = 1 } = style(text);
  return blend(rgb(color), background, opacity);
}

function expectBubbleTextContrast(text: RenderedNode, { bubble, surface }: Awaited<ReturnType<typeof renderBubble>>, quote?: RenderedNode) {
  const { backgroundColor, opacity = 1 } = style(bubble);
  const bubbleBackground = rgb(backgroundColor);
  const background = quote ? quoteOn(quote, bubbleBackground) : bubbleBackground;
  // Composite the text and its backdrop through bubble opacity separately.
  expectContrast(blend(textOn(text, background), surface, opacity), blend(background, surface, opacity), 4.5);
}

function quoteOn(quote: RenderedNode, bubbleBackground: number[]) {
  const { backgroundColor } = style(quote);
  const rgba = /^rgba\(([\d.]+),\s*([\d.]+),\s*([\d.]+),\s*([\d.]+)\)$/.exec(backgroundColor);
  if (!rgba) return rgb(backgroundColor);
  const [red, green, blue, alpha] = rgba.slice(1).map(Number);
  return blend([red, green, blue], bubbleBackground, alpha);
}

const reply = { author: 'Ada', snippet: 'Original message' };

describe.each(['dark', 'light'] as const)('%s chat bubble contrast', mode => {
  it.each([
    ['sent text', {}, body],
    ['sent photo placeholder', { photo: { state: 'delivered', transfer: 'p' } }, 'Photo unavailable'],
  ] satisfies [string, Partial<ChatMessage>, string][])('keeps %s readable', async (_label, message, label) => {
    const { bubble } = await renderBubble(mode, message);
    const background = rgb(style(bubble).backgroundColor);
    expectContrast(textOn(screen.getByText(label, { exact: false }), background), background, 4.5);
  });

  it.each([
    ['pending text body', { pending: true }, body],
    ['pending text timestamp', { pending: true }, '12:00'],
    ['queued photo placeholder', { photo: { state: 'queued', transfer: 'p' } }, 'Photo'],
    ['queued photo timestamp', { photo: { state: 'queued', transfer: 'p' } }, '12:00'],
  ] satisfies [string, Partial<ChatMessage>, string][])('keeps the %s readable', async (_label, message, label) => {
    const rendered = await renderBubble(mode, message);
    expectBubbleTextContrast(screen.getByText(label, { exact: label !== body }), rendered);
  });

  describe.each([
    ['sent', {}],
    ['pending', { pending: true }],
    ['failed', { failed: true }],
    ['received', { isSent: false }],
  ] satisfies [string, Partial<ChatMessage>][])('%s reply quote', (_label, message) => {
    it.each(Object.entries(reply))('keeps the %s readable', async (_field, label) => {
      const rendered = await renderBubble(mode, { ...message, replyTo: reply });
      const text = screen.getByText(label);
      expectBubbleTextContrast(text, rendered, text.parent!);
    });
  });

  it.each([
    ['sent', {}],
    ['failed text', { failed: true }],
    ['failed photo', { photo: { state: 'permissionRequired', transfer: 'p' } }],
    ['received', { isSent: false }],
  ] satisfies [string, Partial<ChatMessage>][])('keeps the %s timestamp readable', async (_label, message) => {
    const { bubble } = await renderBubble(mode, message);
    const background = rgb(style(bubble).backgroundColor);
    expectContrast(textOn(time(), background), background, 4.5);
  });

  it.each([
    ['checkmark', {}],
    ['time-outline', { pending: true }],
    ['time-outline', { photo: { state: 'queued', transfer: 'p' } }],
  ] satisfies [string, Partial<ChatMessage>][])('keeps the %s visible at the rendered bubble opacity (%j)', async (name, message) => {
    const { bubble, surface } = await renderBubble(mode, message);
    const { backgroundColor, opacity = 1 } = style(bubble);
    const background = rgb(backgroundColor);
    const icon = screen.UNSAFE_getAllByType(Ionicons).find(node => node.props.name === name)!;
    const glyph = blend(rgb(icon.props.color), background, style(icon).opacity ?? 1);
    expectContrast(blend(glyph, surface, opacity), blend(background, surface, opacity), 3);
  });

  it.each([
    ['failure', { failed: true }],
    ['failed photo', { photo: { state: 'permissionRequired', transfer: 'p' } }],
    ['uncertain delivery', { textOutcome: 'delivery uncertain' }],
    ['not sent', { textOutcome: 'not sent' }],
  ] satisfies [string, Partial<ChatMessage>][])('keeps the %s icon visible against its chip', async (_label, message) => {
    const { bubble } = await renderBubble(mode, message);
    const icon = screen.UNSAFE_getAllByType(Ionicons).find(node => node.props.name === 'alert-circle')!;
    const bubbleBackground = rgb(style(bubble).backgroundColor);
    const chipStyle = style(icon.parent!);
    const chip = blend(rgb(chipStyle.backgroundColor), bubbleBackground, chipStyle.opacity ?? 1);
    expectContrast(blend(rgb(icon.props.color), chip, style(icon).opacity ?? 1), chip, 3);
    expectContrast(chip, bubbleBackground, 3);
  });
});
