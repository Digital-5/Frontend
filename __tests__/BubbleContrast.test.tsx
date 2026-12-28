import '../test/chatHost';
import { View } from 'react-native';
import { renderAsync, screen } from '@testing-library/react-native';
import { Ionicons } from '@expo/vector-icons';
import ChatHeader from '../src/components/ChatHeader';
import { PhotoBubble } from '../src/components/PhotoBubble';
import { SwipeToReplyRow } from '../src/components/SwipeToReplyRow';
import { DELIVERY_DENIED_HINT } from '../src/service/DeliveryDenied';
import type { ChatMessage } from '../src/service/Messenger';
import { palettes, type ThemeMode } from '../src/theme/lucidColors';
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

function compositeColor(color: string, backdrop: number[]) {
  const rgba = /^rgba\(([\d.]+),\s*([\d.]+),\s*([\d.]+),\s*([\d.]+)\)$/.exec(color);
  if (!rgba) return rgb(color);
  const [red, green, blue, alpha] = rgba.slice(1).map(Number);
  return blend([red, green, blue], backdrop, alpha);
}

function quoteOn(quote: RenderedNode, bubbleBackground: number[]) {
  return compositeColor(style(quote).backgroundColor, bubbleBackground);
}

async function renderPhotoBubble(mode: ThemeMode, overrides: Partial<ChatMessage>, verboseStatus?: boolean) {
  const message: ChatMessage = { id: 'photo', text: '', timestamp, isSent: true, ...overrides };
  await renderAsync(
    <ThemeContext.Provider value={mode}>
      <View style={{ backgroundColor: palettes[mode].surface }}>
        <PhotoBubble
          message={message}
          peer="peer"
          onLoad={async () => null}
          onRetry={async () => undefined}
          verboseStatus={verboseStatus}
        />
      </View>
    </ThemeContext.Provider>,
  );
  let bubble = time().parent;
  while (bubble && !style(bubble).backgroundColor) bubble = bubble.parent;
  if (!bubble) throw new Error('Timestamp is not inside a bubble with a background');
  return { bubble, surface: rgb(palettes[mode].surface) };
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
    ['uploading photo placeholder', { photo: { state: 'uploading', transfer: 'p' } }, 'Photo'],
    ['uploading photo timestamp', { photo: { state: 'uploading', transfer: 'p' } }, '12:00'],
    ['queued photo placeholder', { photo: { state: 'queued', transfer: 'p' } }, 'Photo'],
    ['queued photo timestamp', { photo: { state: 'queued', transfer: 'p' } }, '12:00'],
    ['waiting sent photo placeholder', { photo: { state: 'waiting', transfer: 'p' } }, 'Photo'],
    ['waiting sent photo timestamp', { photo: { state: 'waiting', transfer: 'p' } }, '12:00'],
    ['waiting received photo placeholder', { isSent: false, photo: { state: 'waiting', transfer: 'p' } }, 'Waiting for photo'],
    ['waiting received photo timestamp', { isSent: false, photo: { state: 'waiting', transfer: 'p' } }, '12:00'],
    ['delivered photo placeholder', { photo: { state: 'delivered', transfer: 'p' } }, 'Photo unavailable'],
    ['delivered photo timestamp', { photo: { state: 'delivered', transfer: 'p' } }, '12:00'],
    ['failed photo placeholder', { photo: { state: 'failed', transfer: 'p' } }, 'Photo'],
    ['failed photo retry hint', { photo: { state: 'failed', transfer: 'p' } }, '(not sent – tap to retry)'],
    ['failed photo timestamp', { photo: { state: 'failed', transfer: 'p' } }, '12:00'],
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
    ['time-outline', { photo: { state: 'uploading', transfer: 'p' } }],
    ['checkmark', { photo: { state: 'queued', transfer: 'p' } }],
    ['checkmark', { photo: { state: 'waiting', transfer: 'p' } }],
    ['checkmark-done', { photo: { state: 'delivered', transfer: 'p' } }],
  ] satisfies [string, Partial<ChatMessage>][])('keeps the %s visible at the rendered bubble opacity (%j)', async (name, message) => {
    const { bubble, surface } = await renderBubble(mode, message);
    const { backgroundColor, opacity = 1 } = style(bubble);
    const background = rgb(backgroundColor);
    const icon = screen.UNSAFE_getAllByType(Ionicons).find(node => node.props.name === name)!;
    expect(icon).toBeDefined();
    const glyph = blend(rgb(icon.props.color), background, style(icon).opacity ?? 1);
    expectContrast(blend(glyph, surface, opacity), blend(background, surface, opacity), 3);
  });

  it.each([
    ['failure', { failed: true }],
    ['failed photo', { photo: { state: 'failed', transfer: 'p' } }],
    ['denied photo', { photo: { state: 'permissionRequired', transfer: 'p' } }],
    ['uncertain delivery', { textOutcome: 'delivery uncertain' }],
    ['not sent', { textOutcome: 'not sent' }],
    ['held text', { held: true }],
    ['cancelled text', { cancelled: true }],
  ] satisfies [string, Partial<ChatMessage>][])('keeps the %s icon visible against its chip', async (_label, message) => {
    const { bubble } = await renderBubble(mode, message);
    const icon = screen.UNSAFE_getAllByType(Ionicons).find(node => node.props.name === 'alert-circle')!;
    expect(icon).toBeDefined();
    const bubbleBackground = rgb(style(bubble).backgroundColor);
    const chipStyle = style(icon.parent!);
    const chip = blend(rgb(chipStyle.backgroundColor), bubbleBackground, chipStyle.opacity ?? 1);
    expectContrast(blend(rgb(icon.props.color), chip, style(icon).opacity ?? 1), chip, 3);
    expectContrast(chip, bubbleBackground, 3);
  });

  it.each([
    ['uploading', 'Uploading', 'Sent photo, 12:00, sending'],
    ['queued', 'Queued', 'Sent photo, 12:00, Sent to server'],
    ['waiting', 'Queued', 'Sent photo, 12:00, Sent to server'],
    ['delivered', 'Saved on recipient’s device', 'Sent photo, 12:00, Saved on recipient’s device'],
  ] as const)('hides %s photo happy-path caption by default and shows it readably when verboseStatus is true', async (state, caption, a11yLabel) => {
    await renderPhotoBubble(mode, { photo: { state, transfer: 'p' } });
    expect(screen.queryByText(caption)).toBeNull();
    expect(screen.getByLabelText(a11yLabel)).toBeTruthy();

    const verbose = await renderPhotoBubble(mode, { photo: { state, transfer: 'p' } }, true);
    expectBubbleTextContrast(screen.getByText(caption), verbose);
    expect(screen.getByLabelText(a11yLabel)).toBeTruthy();
  });

  it.each([
    ['failed', '(not sent – tap to retry)', 'Sent photo, 12:00, failed'],
    ['expired', '(delivery unconfirmed – tap to retry)', 'Sent photo, 12:00, Delivery unconfirmed'],
    ['cancelled', '(not sent)', 'Sent photo, 12:00, Transfer stopped'],
    ['permissionRequired', DELIVERY_DENIED_HINT, 'Sent photo, 12:00, Delivery not allowed'],
  ] as const)('keeps %s photo failure caption visible and readable by default', async (state, caption, a11yLabel) => {
    const rendered = await renderPhotoBubble(mode, { photo: { state, transfer: 'p' } });
    expectBubbleTextContrast(screen.getByText(caption), rendered);
    expect(screen.getByLabelText(a11yLabel)).toBeTruthy();
    for (const happy of ['Uploading', 'Queued', 'Saved on recipient’s device']) {
      expect(screen.queryByText(happy)).toBeNull();
    }
  });

  it.each([
    ['sent', { isSent: true, photo: { state: 'delivered', transfer: 'p' } }],
    ['pending', { isSent: true, photo: { state: 'uploading', transfer: 'p' } }],
    ['failed', { isSent: true, photo: { state: 'failed', transfer: 'p' } }],
    ['received', { isSent: false, photo: { state: 'delivered', transfer: 'p' } }],
  ] satisfies [string, Partial<ChatMessage>][])('keeps %s PhotoBubble caption text readable (>= 4.5:1)', async (_label, message) => {
    const caption = 'Photo caption text';
    const rendered = await renderPhotoBubble(mode, { ...message, caption });
    expectBubbleTextContrast(screen.getByText(caption), rendered);
  });

  it('does not show outgoing verbose captions on received photos', async () => {
    await renderPhotoBubble(mode, { isSent: false, photo: { state: 'delivered', transfer: 'p' } }, true);
    expect(screen.queryByText('Saved on recipient’s device')).toBeNull();
    expect(screen.getByLabelText('Received photo, 12:00, Saved on this device')).toBeTruthy();
  });

  it.each([
    ['sending', 'time-outline', { pending: true }],
    ['sent', 'checkmark', {}],
    ['delivered', 'checkmark-done', { photo: { state: 'delivered', transfer: 'p' } }],
    ['failed', 'alert-circle', { failed: true }],
  ] satisfies [string, string, Partial<ChatMessage>][])('hides decorative %s MessageMeta glyph from the accessibility tree', async (_status, iconName, message) => {
    await renderBubble(mode, message);
    const icon = screen.UNSAFE_getAllByType(Ionicons).find(node => node.props.name === iconName)!;
    expect(icon).toBeDefined();
    expect(icon.props.accessible).toBe(false);
    expect(icon.props.accessibilityElementsHidden).toBe(true);
    expect(icon.props.importantForAccessibility).toBe('no-hide-descendants');
    expect(icon.props['aria-hidden']).toBe(true);
  });

  it('keeps ChatHeader @username, unverified shield, and required shield border readable over scrolled received bubbles', async () => {
    const scrolledBackdrop = rgb(palettes[mode].receivedBubble);
    await renderAsync(
      <ThemeContext.Provider value={mode}>
        <ChatHeader
          profilePicture={1}
          chatPartnerName="Alice"
          username="alice"
          onBack={jest.fn()}
          onOpenProfile={jest.fn()}
          identityStatus="unverified"
          onPressIdentity={jest.fn()}
        />
      </ThemeContext.Provider>,
    );
    const usernameNode = screen.getByText('@alice');
    let glassContainer = usernameNode.parent;
    while (glassContainer && !style(glassContainer).backgroundColor) glassContainer = glassContainer.parent;
    if (!glassContainer) throw new Error('ChatHeader has no glass background');
    const glassOverBubble = compositeColor(style(glassContainer).backgroundColor, scrolledBackdrop);
    expectContrast(textOn(usernameNode, glassOverBubble), glassOverBubble, 4.5);

    const unverifiedIcon = screen.UNSAFE_getAllByType(Ionicons).find(node => node.props.name === 'shield-outline')!;
    expect(unverifiedIcon).toBeDefined();
    expectContrast(rgb(unverifiedIcon.props.color), glassOverBubble, 3);

    await renderAsync(
      <ThemeContext.Provider value={mode}>
        <ChatHeader
          profilePicture={1}
          chatPartnerName="Alice"
          username="alice"
          onBack={jest.fn()}
          onOpenProfile={jest.fn()}
          identityStatus="required"
          onPressIdentity={jest.fn()}
        />
      </ThemeContext.Provider>,
    );
    const requiredButton = screen.getByRole('button', { name: /required/i });
    const requiredBorder = rgb(style(requiredButton).borderColor);
    expectContrast(requiredBorder, glassOverBubble, 3);
  });

  it('keeps composer photo icon readable on glassSurface over scrolled received bubbles', async () => {
    await renderBubble(mode, { isSent: false });
    const photoButton = screen.getByLabelText('Choose a photo');
    let composerGlass = photoButton.parent;
    while (composerGlass && !style(composerGlass).backgroundColor) composerGlass = composerGlass.parent;
    if (!composerGlass) throw new Error('Composer has no glass background');
    const glassOverBubble = compositeColor(style(composerGlass).backgroundColor, rgb(palettes[mode].receivedBubble));
    const photoIcon = screen.UNSAFE_getByProps({ name: 'image' });
    expectContrast(rgb(photoIcon.props.color), glassOverBubble, 3);
  });

  it('keeps highlighted message border contrast >= WCAG 1.4.11 non-text threshold over chat surface', async () => {
    await renderAsync(
      <ThemeContext.Provider value={mode}>
        <SwipeToReplyRow onReply={jest.fn()} highlighted>
          <View />
        </SwipeToReplyRow>
      </ThemeContext.Provider>,
    );
    const surface = rgb(palettes[mode].surface);
    const highlightedRow = screen.UNSAFE_getAllByType(View).find(node => {
      const s = style(node);
      return s.borderColor && s.borderColor !== 'transparent' && s.backgroundColor === palettes[mode].messageHighlight;
    });
    if (!highlightedRow) throw new Error('Highlighted SwipeToReplyRow not found');
    const borderColor = compositeColor(style(highlightedRow).borderColor, surface);
    expectContrast(borderColor, surface, mode === 'light' ? 3.5 : 3);
  });
});
