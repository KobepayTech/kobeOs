import '@testing-library/jest-dom/vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { publicApi } from './api';
import CargoTzTrack from './CargoTzTrack';

vi.mock('./api', () => ({ publicApi: vi.fn() }));
const mock = vi.mocked(publicApi);
function parcel(trackingNumber: string, status = 'IN_TRANSIT') {
  return { trackingNumber, status, origin: 'Dar es Salaam', destination: 'Mbeya',
    cartonNumber: 1, cartonCount: 1, timeline: [{ status: 'RECEIVED_AT_SHOP', at: '2026-12-11T00:00:00.000Z' }] };
}

describe('CargoTZ recipient tracking', () => {
  beforeEach(() => mock.mockReset());

  it('only shows the most recent lookup even if an older response comes back later', async () => {
    let resolveOld!: (data: ReturnType<typeof parcel>) => void;
    mock.mockImplementationOnce(() => new Promise(resolve => { resolveOld = resolve; }));
    mock.mockResolvedValueOnce(parcel('22222222222'));
    render(<CargoTzTrack tracking="11111111111" />);
    fireEvent.change(screen.getByRole('textbox', { name: 'Tracking number' }), { target: { value: '22222222222' } });
    fireEvent.click(screen.getByRole('button', { name: 'Track' }));
    expect(await screen.findByText('22222222222')).toBeVisible();
    await act(async () => resolveOld(parcel('11111111111')));
    expect(screen.queryByText('11111111111')).not.toBeInTheDocument();
    expect(mock.mock.calls[0][1]?.signal?.aborted).toBe(true);
  });

  it('separates an unavailable service from an unknown tracking number', async () => {
    mock.mockRejectedValueOnce(new TypeError('network disconnected'));
    mock.mockRejectedValueOnce(Object.assign(new Error('unknown'), { status: 404 }));
    render(<CargoTzTrack tracking="11111111111" />);
    expect(await screen.findByRole('alert')).toHaveTextContent('temporarily unavailable');
    fireEvent.click(screen.getByRole('button', { name: 'Track' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Tracking number not found');
  });

  it('does not show skipped milestones as scanned after delivery', async () => {
    mock.mockResolvedValueOnce(parcel('11111111111', 'DELIVERED'));
    render(<CargoTzTrack tracking="11111111111" />);
    const packed = (await screen.findByText('Packed')).parentElement!;
    expect(packed).toHaveTextContent('No scan recorded');
    expect(packed.closest('[aria-current]')).toBeNull();
    expect(document.querySelector('[aria-current="step"]')).toHaveTextContent('Delivered');
  });
});
