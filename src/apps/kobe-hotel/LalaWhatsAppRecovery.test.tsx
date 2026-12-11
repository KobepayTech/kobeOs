// @vitest-environment-options {"url":"https://owner.example.test/"}
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LalaWhatsAppSetup } from './LalaWhatsAppSetup';
import { api } from '@/lib/api';

vi.mock('@/lib/api', () => ({ api: vi.fn() }));
type SdkCallback = (response: { authResponse?: { code?: string } }) => void;
const callbacks: SdkCallback[] = [];
const init = vi.fn();
const login = vi.fn((callback: SdkCallback) => callbacks.push(callback));
const host = window as Window & { FB?: { init: typeof init; login: typeof login } };
const finish = { type: 'WA_EMBEDDED_SIGNUP', event: 'FINISH',
  data: { waba_id: '123456', phone_number_id: '654321' } };
const send = (data: unknown) => window.dispatchEvent(new MessageEvent('message', {
  origin: 'https://www.facebook.com', data,
}));

describe('Lala WhatsApp signup recovery in the hotel-owner panel', () => {
  let sessions = 0;
  let connection: null | {
    active: boolean;
    displayPhone: string;
    expiresAt: string;
    credentialStatus: 'valid' | 'expiring' | 'reconnect';
  };
  beforeEach(() => {
    callbacks.length = 0; sessions = 0; connection = null;
    host.FB = { init, login };
    vi.mocked(api).mockImplementation(async (path, initOptions) => {
      if (path.endsWith('/session')) return { session: `session-${++sessions}`, expiresAt: Date.now() + 600_000 };
      if (path.endsWith('/connect')) {
        expect(JSON.parse(String(initOptions?.body))).toMatchObject({ session: `session-${sessions}`, phoneId: '654321' });
        return connection = { active: true, displayPhone: '+255 700 111 222', expiresAt: '2032-08-01T00:00:00Z', credentialStatus: 'valid' };
      }
      return { config: { appId: '123456', configId: '654321', version: 'v27.0' }, connection };
    });
  });
  afterEach(() => { delete host.FB; vi.clearAllMocks(); });
  async function ready(name = 'Create WhatsApp bot') {
    const button = screen.getByRole('button', { name });
    await waitFor(() => expect(button).not.toBeDisabled());
    return button;
  }
  function connectCalls() {
    return vi.mocked(api).mock.calls.filter(([path]) => path.endsWith('/connect'));
  }
  it('restarts after closing the Meta popup, then completes using a fresh session', async () => {
    render(<LalaWhatsAppSetup hotelId="hotel-one" />);
    fireEvent.click(await ready());
    act(() => { send({ ...finish, event: 'CANCEL' }); });
    expect(screen.getByRole('alert')).toHaveTextContent('Setup was interrupted');
    fireEvent.click(await ready());
    expect(sessions).toBe(2);
    act(() => { callbacks[0]({ authResponse: { code: 'old-code-ignored' } }); });
    expect(connectCalls()).toHaveLength(0);
    act(() => { send(finish); callbacks[1]({ authResponse: { code: 'fresh-code-used' } }); });
    expect(await screen.findByText(/700 111 222 · Connected/)).toBeVisible();
    expect(connectCalls()).toHaveLength(1);
    expect(connectCalls()[0][1]?.body).toContain('fresh-code-used');
  });

  it('can stop a silent or blocked popup without waiting for the timeout', async () => {
    render(<LalaWhatsAppSetup hotelId="hotel-one" />);
    fireEvent.click(await ready());
    fireEvent.click(screen.getByRole('button', { name: 'Stop setup' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Setup stopped');
    await ready();
    expect(sessions).toBe(2);
    expect(connectCalls()).toHaveLength(0);
  });

  it('shows the reconnect action instead of claiming a dead bot is connected', async () => {
    connection = { active: false, displayPhone: '+255 700 111 222',
      expiresAt: '2024-08-01T00:00:00Z', credentialStatus: 'reconnect' };
    render(<LalaWhatsAppSetup hotelId="hotel-one" />);
    expect(await screen.findByText(/Reconnect required/)).toBeVisible();
    expect(await ready('Reconnect WhatsApp')).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Resume bot' })).toBeDisabled();
  });

  it('warns owners before expiration if automated renewal has not happened yet', async () => {
    connection = { active: true, displayPhone: '+255 700 111 222',
      expiresAt: '2032-08-01T00:00:00Z', credentialStatus: 'expiring' };
    render(<LalaWhatsAppSetup hotelId="hotel-one" />);
    expect(await screen.findByText(/Lala tries to renew it automatically/)).toBeVisible();
    expect(await ready('Reconnect WhatsApp')).toBeEnabled();
  });
});
