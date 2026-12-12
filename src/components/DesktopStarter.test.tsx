import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { DesktopStarter } from './DesktopStarter';
import { setKobeLanguage } from '@/lib/kobe-language';

afterEach(() => setKobeLanguage('en'));

it('launches the real core work apps, billing, and the full catalog', () => {
  const onLaunch = vi.fn();
  render(<DesktopStarter onLaunch={onLaunch} />);
  for (const button of [/Manage properties/, /Run a shop/, /Run a hotel/, /Manage cargo/, /Plans & payments/, /All apps/]) {
    fireEvent.click(screen.getByRole('button', { name: button }));
  }
  expect(onLaunch.mock.calls.flat()).toEqual(['property', 'erp-dashboard', 'kobe-hotel', 'cargo-tz-ops', 'subscriptions', 'package-manager']);
});

it('offers business setup as an explicit action after a language switch', () => {
  setKobeLanguage('sw');
  const onLaunch = vi.fn();
  const event = vi.fn();
  window.addEventListener('kobeos:open-business-setup', event, { once: true });
  render(<DesktopStarter onLaunch={onLaunch} />);
  expect(screen.getByRole('heading', { name: 'Anzia hapa' })).toBeTruthy();
  expect(event).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Maandalizi ya biashara' }));
  expect(event).toHaveBeenCalledTimes(1);
  expect(onLaunch).not.toHaveBeenCalled();
});
