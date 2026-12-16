import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import PropertyMarketplace from './PropertyMarketplace';
import { publicApi } from './api';

vi.mock('./api', () => ({ publicApi: vi.fn(), publicAssetUrl: (url: string) => url }));
const sample = (status: string, business: null | { name: string }, storefront: null | { slug: string; name: string }) => ({
  id: status + (business?.name || ''), publicCode: business ? 'P-' + business.name : 'EMPTY', unitNumber:'1',
  status, business, storefront, floor: null, vacancy: null,
});

describe('published merchant links on the public Property marketplace', () => {
  afterEach(cleanup);
  it('routes published shops to the existing storefront and preserves fallback for unpublished shops', async () => {
    vi.mocked(publicApi).mockResolvedValue({
      site: { name:'Synthetic Market', brandColor:'#123456', slug:'market' },
      stats:{totalShops:4,openBusinesses:2,availableSpaces:1,products:0},
      floors:[], categories:[], products:[],
      shops:[
        sample('CLAIMED',{name:'Published'}, {slug:'published-store',name:'Published'}),
        sample('CLAIMED',{name:'Lite'},null),
        sample('AVAILABLE',null,null),
      ],
    });
    render(<PropertyMarketplace slug="market" />);
    expect((await screen.findByRole('link',{name:/Published/})).getAttribute('href')).toBe('https://kobeapptz.com/shop/published-store');
    expect(screen.getByRole('link',{name:/Lite/}).getAttribute('href')).toBe('/shop/P-Lite');
    expect(screen.queryByRole('link',{name:/EMPTY/})).toBeNull();
  });
});
