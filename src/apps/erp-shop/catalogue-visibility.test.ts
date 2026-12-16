import { describe, expect, it } from 'vitest';
import { visiblePublicShopProducts } from './catalogue-visibility';

const uuid = '0d66fe0b-e45c-4687-88ed-471bab228a90';
const rows = [
  { name: uuid, price: 0 },
  { name: '151bd3a0 92ae 4acb A382 E97afd2a9253(1)', price: '0.00' },
  { name: 'Free gift', price: 0 },
  { name: 'Plain red shirt', price: 20000 },
  { name: uuid, price: 25000 },
  { name: 'Shirt ' + uuid, price: 0 },
  { name: uuid, price: '' },
];
describe('Johsport public catalogue display', () => {
  it('excludes only zero-priced UUID-shaped rows and preserves genuine zero-price products', () => {
    expect(visiblePublicShopProducts('johsport', rows)).toEqual(rows.slice(2));
    expect(visiblePublicShopProducts('johsport', rows.slice(0, 2))).toEqual([]);
  });
  it('does not change other shops or mutate source records', () => {
    expect(visiblePublicShopProducts('other', rows)).toBe(rows);
    expect(rows).toHaveLength(7);
  });
});
