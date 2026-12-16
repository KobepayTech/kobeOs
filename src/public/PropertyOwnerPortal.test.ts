import { createElement } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import PropertyOwnerPortal, { loadOwnerPortfolio } from './PropertyOwnerPortal';

vi.mock('@/lib/api', () => ({ accountApiBase: () => 'https://cloud.example.test/api' }));

describe('online property owner access', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
  it('renders sign-in without making a portfolio request', () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    render(createElement(PropertyOwnerPortal));
    expect(screen.getByRole('button', { name:'Sign in' })).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });
  const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
  it('never reads the portfolio if cloud sign-in fails', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(json({}, 401));
    vi.stubGlobal('fetch', fetchMock);
    await expect(loadOwnerPortfolio('owner@example.test', 'synthetic')).rejects.toThrow('Sign-in failed');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it('uses only the authenticated cloud endpoint and projects portfolio display fields', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(json({ accessToken:'synthetic' }))
      .mockResolvedValueOnce(json([{ id:'p1', name:'Test property', city:'Dar', tenantName:'Never displayed' }]));
    vi.stubGlobal('fetch', fetchMock);
    await expect(loadOwnerPortfolio('owner@example.test', 'synthetic')).resolves.toEqual([
      { id:'p1', name:'Test property', city:'Dar', type:undefined },
    ]);
    expect(fetchMock).toHaveBeenLastCalledWith('https://cloud.example.test/api/property/properties',
      expect.objectContaining({ headers:{ Authorization:'Bearer synthetic' }, cache:'no-store', credentials:'omit' }));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it('fails closed when the cloud portfolio request is denied', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(json({ accessToken:'synthetic' })).mockResolvedValueOnce(json([], 403));
    vi.stubGlobal('fetch', fetchMock);
    await expect(loadOwnerPortfolio('owner@example.test', 'synthetic')).rejects.toThrow('could not be loaded');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
