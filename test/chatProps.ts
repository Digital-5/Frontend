import type ChatView from '../src/views/ChatView';

export const chatProps: Parameters<typeof ChatView>[0] = {
  peer: 'peer', messages: [], loadingMessages: false,
  onBack: jest.fn(), onSend: jest.fn(), onChoosePhoto: jest.fn(), onLoadPhoto: async () => null,
  onRetry: jest.fn(), onRename: jest.fn(), onReadProtection: jest.fn(), onRequestDelivery: jest.fn(),
  onReadGrant: jest.fn(), onSetGrant: jest.fn(),
  trust: {
    isRequired: false, isVerified: false, hasHeld: false,
    onCancelHeld: jest.fn(), onCompare: jest.fn(), onMatch: jest.fn(), onMismatch: jest.fn(),
    onClearVerification: jest.fn(), onVerifyQr: jest.fn(),
  },
};
