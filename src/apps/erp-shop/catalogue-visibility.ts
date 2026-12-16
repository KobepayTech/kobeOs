// These Johsport rows were bulk-imported with a photo UUID as their title
// and price 0. This is a presentation guard, not a catalogue mutation.
const importIdTitle = /^[0-9a-f]{8}([ -])[0-9a-f]{4}\1[0-9a-f]{4}\1[0-9a-f]{4}\1[0-9a-f]{12}(?:\s*\([0-9]+\))?$/i;

export function visiblePublicShopProducts<T extends { name: string; price: number | string }>(slug: string, products: T[]): T[] {
  if (slug !== 'johsport') return products;
  return products.filter(product => {
    const zero = product.price === 0 || (typeof product.price === 'string' && /^0+(?:\.0+)?$/.test(product.price.trim()));
    return !zero || !importIdTitle.test(product.name.trim());
  });
}
