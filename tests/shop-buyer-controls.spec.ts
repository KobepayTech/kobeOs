import { expect, test } from '@playwright/test';

for (const viewport of [{width:390,height:844},{width:1440,height:900}]) {
  test.describe(`Buyer controls ${viewport.width}`, () => {
    const mobile = viewport.width < 500;
    test.use({ viewport, isMobile: mobile, hasTouch: mobile, serviceWorkers: 'block' });
    test('keeps genuine Buy selections and Likes across refresh with honest checkout', async ({ page, baseURL }) => {
      const origin = new URL(baseURL!).origin;
      const variant = { id: 'red-large', name: 'Red Large', attributes: { Color: 'Red', Size: 'L' } };
      const products = [
        { id:'shirt', name:'Test shirt', sku:'SHIRT', category:'Shirts', currency:'TZS',price:25000,stock:4,variants:[variant,{ id:'blue-small',name:'Blue Small',attributes:{ Color:'Blue', Size:'S' } }] },
        { id:'cap', name:'Test cap', sku:'CAP', category:'Caps', currency:'TZS',price:8000,stock:6,variants:[] },
        { id:'unknown', name:'Unknown option fixture', sku:'OLD', category:'Shirts', currency:'TZS',price:5000,stock:4 },
      ];
      let outage = false;
      const writes: string[] = [];
      await page.route('**/*', route => {
        const request=route.request(), url = new URL(request.url());
        if (url.origin !== origin) return route.abort();
        if (!url.pathname.startsWith('/api/')) return route.continue();
        if (request.method() !== 'GET') { writes.push(url.pathname); return route.abort(); }
        if (url.pathname === '/api/public-shop-snapshot/johsport') return route.fulfill({json:{slug:'johsport', name:'Synthetic shop', publishedAt:Date.now(), products}});
        if (outage) return route.fulfill({status:503,json:{}});
        if (url.pathname.endsWith('/commerce-public/resolve/johsport')) return route.fulfill({json:{kind:'business',id:'shop',slug:'johsport',name:'Synthetic shop'}});
        if (url.pathname.endsWith('/store/johsport')) return route.fulfill({json:{
          settings:{id:'shop',storeName:'Synthetic shop',domainSlug:'johsport',isPublished:true,template:'modern'},products,
        }});
        return route.fulfill({json:[]});
      });
      await page.goto('/shop/johsport?view=feed');
      const feed = page.getByRole('region',{name:'Swipe to discover products'});
      await expect(feed).toBeVisible();
      expect(await feed.boundingBox()).toEqual({x:0,y:0,...viewport});
      expect((await page.getByRole('button',{name:'Shopping bag, 0 items'}).boundingBox())!.y).toBeLessThan(60);
      const like = page.getByRole('button',{name:'Like Test shirt'});
      const buy = page.getByRole('button',{name:'Buy Test shirt'});
      const likeBox = (await like.boundingBox())!;
      const buyBox = (await buy.boundingBox())!;
      expect(buyBox.x).toBeGreaterThan(viewport.width * 0.7);
      expect(buyBox.y).toBeGreaterThan(likeBox.y + likeBox.height);
      expect(buyBox.y + buyBox.height).toBeLessThan((await page.locator('[data-discover-bottom]').boundingBox())!.y);
      expect(await buy.evaluate(el=>getComputedStyle(el).backgroundColor)).toBe('rgb(185, 28, 28)');
      await like.click();
      await page.getByRole('button',{name:'Buy Test shirt'}).click();
      await expect(page.getByRole('button',{name:'Add to cart',exact:true})).toBeDisabled();
      await page.getByRole('combobox',{name:/size \/ colour/i}).selectOption('red-large');
      await expect(page.getByRole('button',{name:'Decrease quantity'})).toBeDisabled();
      await page.getByRole('button',{name:'Increase quantity'}).click();
      await page.getByRole('button',{name:'Add to cart',exact:true}).click();
      await expect(page.getByRole('button',{name:'Shopping bag, 2 items'})).toBeVisible();
      await page.getByRole('button',{name:'Buy Test shirt'}).click();
      await page.getByRole('combobox',{name:/size \/ colour/i}).selectOption('blue-small');
      await page.getByRole('button',{name:'Increase quantity'}).click({clickCount:2});
      await page.getByRole('button',{name:'Add to cart',exact:true}).click();
      await page.reload();
      await expect(page.getByRole('button',{name:'Like Test shirt'})).toHaveAttribute('aria-pressed','true');
      await page.getByRole('button',{name:'Shopping bag, 5 items'}).click();
      await expect(page.getByRole('dialog').getByText(/2 × Test shirt/)).toBeVisible();
      await expect(page.getByRole('dialog').getByText(/Size: L/)).toBeVisible();
      await expect(page.getByRole('dialog').getByText(/3 × Test shirt/)).toBeVisible();
      await expect(page.getByRole('dialog').getByText(/Color: Blue.*Size: S/)).toBeVisible();
      const red = page.getByRole('group',{name:/Quantity for Test shirt.*Red Large/});
      const blue = page.getByRole('group',{name:/Quantity for Test shirt.*Blue Small/});
      await red.getByRole('button',{name:'Decrease quantity'}).click();
      await expect(red.getByRole('button',{name:'Decrease quantity'})).toBeDisabled();
      await expect(blue.getByLabel('Quantity',{exact:true})).toHaveText('3');
      await red.getByRole('button',{name:'Increase quantity'}).click();
      await expect(red.getByLabel('Quantity',{exact:true})).toHaveText('2');

      await expect(page.getByRole('button',{name:'Checkout',exact:true})).toHaveCount(0);
      await page.keyboard.press('Escape');

      if (mobile) {
        const cdp = await page.context().newCDPSession(page);
        await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:330,y:280}]});
        for (const x of [280,225,160,90,32]) {
          await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:282}]});
        }
        await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
      } else { await feed.focus(); await page.keyboard.press('ArrowRight'); }
      expect(await feed.evaluate(el=>el.scrollTop)).toBe(0);
      await page.getByRole('button',{name:'Categories',exact:true}).click();
      await expect(page.getByRole('button',{name:'Shirts',exact:true})).toHaveAttribute('aria-pressed','true');
      await page.getByRole('button',{name:'Caps',exact:true}).click();
      await expect(page.getByRole('heading',{name:'Test cap'})).toBeVisible();
      await page.getByRole('button',{name:'Buy Test cap'}).click();
      await page.getByRole('button',{name:'Add to cart',exact:true}).click();
      await page.getByRole('button',{name:'Shopping bag, 6 items'}).click();
      await expect(page.getByRole('dialog').getByText('1 × Test cap')).toBeVisible();
      await expect(page.getByRole('button',{name:'Checkout',exact:true})).toHaveCount(0);
      await page.keyboard.press('Escape');

      outage = true;
      await page.reload();
      await expect(page.getByText('Synthetic shop · Browse only')).toBeVisible();
      await page.getByRole('button',{name:'Shopping bag, 6 items'}).click();
      await expect(page.getByRole('dialog').getByText(/2 × Test shirt/)).toBeVisible();
      await expect(page.getByRole('dialog').getByText(/3 × Test shirt/)).toBeVisible();
      await expect(page.getByRole('dialog').getByText(/No order was sent/)).toBeVisible();
      const cap = page.getByRole('group',{name:'Quantity for Test cap',exact:true});
      await cap.getByRole('button',{name:'Increase quantity'}).click();
      await expect(cap.getByLabel('Quantity',{exact:true})).toHaveText('2');
      await page.reload();
      await expect(page.getByRole('button',{name:'Shopping bag, 7 items'})).toBeVisible();
      await page.getByRole('button',{name:'Shopping bag, 7 items'}).click();
      await cap.getByRole('button',{name:'Decrease quantity'}).click();
      await expect(page.getByRole('button',{name:'Checkout',exact:true})).toHaveCount(0);
      await page.keyboard.press('Escape');
      await page.getByRole('button',{name:'Grid',exact:true}).click();
      await page.getByRole('button',{name:/Unknown option fixture/}).click();
      await expect(page.getByText('Product options haven’t been verified.',{exact:false})).toBeVisible();
      await expect(page.getByRole('button',{name:'Add to cart',exact:true})).toHaveCount(0);
      outage = false;
      await page.goto('/shop/johsport?view=feed');
      await page.getByRole('button',{name:'Shopping bag, 6 items'}).click();
      await page.getByRole('listitem').filter({hasText:'Red Large'}).getByRole('button',{name:'Remove'}).click();
      await page.getByRole('listitem').filter({hasText:'Blue Small'}).getByRole('button',{name:'Remove'}).click();
      await page.getByRole('button',{name:'Checkout',exact:true}).click();
      await expect(page.getByRole('dialog').getByText('Test cap')).toBeVisible();
      await expect(page.getByRole('dialog').getByText('Test shirt')).toHaveCount(0);
      expect(writes).toEqual([]);
    });
  });
}
