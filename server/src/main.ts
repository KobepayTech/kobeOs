import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { ValidationPipe, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { static as expressStatic } from 'express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { join, basename, extname } from 'path';
import { existsSync } from 'fs';
import { AppModule } from './app.module';
import { HttpExceptionFilter } from './common/http-exception.filter';
import { buildOriginPredicate } from './common/cors';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: true, rawBody: true });
  const config = app.get(ConfigService);

  // A deployed PWA can otherwise remain pinned to an old precache for hours
  // when a CDN applies a blanket cache rule to sw.js. This maintenance page is
  // deliberately under /api/ (which the service worker never intercepts) and
  // clears only service-worker/CacheStorage state in the requesting browser.
  app.use('/api/pwa-refresh', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader('CDN-Cache-Control', 'no-store');
    res.type('html').send(`<!doctype html><meta charset="utf-8"><title>Updating KobeOS</title>
      <body style="font-family:system-ui;padding:2rem">Updating KobeOS…
      <script>
        Promise.all([
          'serviceWorker' in navigator
            ? navigator.serviceWorker.getRegistrations().then((items) => Promise.all(items.map((item) => item.unregister())))
            : Promise.resolve(),
          'caches' in window
            ? caches.keys().then((keys) => Promise.all(keys.map((key) => caches.delete(key))))
            : Promise.resolve(),
        ]).finally(() => location.replace('/?updated=' + Date.now()));
      </script></body>`);
  });

  // Prevent accidental schema sync in production — use migrations instead.
  if (
    config.get('DB_SYNCHRONIZE') === 'true' &&
    config.get('NODE_ENV') === 'production'
  ) {
    throw new Error(
      'DB_SYNCHRONIZE must not be enabled in production. Run migrations instead.',
    );
  }

  // Allow base64-encoded uploads (camera captures, small file blobs) up to 25 MB.
  app.useBodyParser('json', { limit: '25mb' });
  app.useBodyParser('urlencoded', { extended: true, limit: '25mb' });

  // ── Serve the storefront SPA for *.kobeapptz.com ──────────────────────────
  // The wildcard Cloudflare tunnel routes *.kobeapptz.com to this server.
  // We must serve the built SPA (index.html + assets) so customer stores
  // render. The SPA's main.tsx detects the tenant subdomain and routes to
  // the ErpShop storefront component.
  //
  // Expected: run `npm run build` at repo root first → dist/ folder created.
  // Resolve the SPA build across deployments: explicit override first
  // (KOBEOS_SPA_PATH), then the bundled desktop location (KOBEOS_RESOURCES_PATH/
  // dist), then the monorepo/dev and cwd fallbacks. First candidate that
  // actually contains index.html wins.
  const spaCandidates = [
    process.env.KOBEOS_SPA_PATH,
    process.env.KOBEOS_RESOURCES_PATH ? join(process.env.KOBEOS_RESOURCES_PATH, 'dist') : null,
    join(__dirname, '..', '..', 'dist'),
    join(process.cwd(), 'dist'),
    join(process.cwd(), '..', 'dist'),
  ].filter((p): p is string => !!p);
  const spaPath = spaCandidates.find((p) => existsSync(join(p, 'index.html'))) ?? spaCandidates[0];
  if (existsSync(join(spaPath, 'index.html'))) {
    app.use(expressStatic(spaPath, {
      index: false,
      setHeaders: (res, filePath) => {
        const name = basename(filePath);
        if (name === 'sw.js' || name === 'registerSW.js' || name === 'index.html') {
          res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
          res.setHeader('CDN-Cache-Control', 'no-store');
        }
      },
    }));
    Logger.log(`Serving SPA static files from ${spaPath}`, 'Bootstrap');
  } else {
    Logger.warn(
      `SPA dist/ not found. Tried: ${spaCandidates.join(' | ')}. ` +
      `Build the frontend ('npm run build' at repo root) or set KOBEOS_SPA_PATH. ` +
      `API routes still work — only customer-facing shops will be unavailable.`,
      'Bootstrap',
    );
  }

  // API routes live under /api/* — this is set BEFORE the SPA fallback
  // so /api/store/:slug/* resolves to Nest controllers, not index.html.
  app.setGlobalPrefix('api');
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  app.useGlobalFilters(new HttpExceptionFilter());

  const cors = buildOriginPredicate();
  // Developer API preflights cannot carry the project Authorization header,
  // and third-party web apps are intentionally outside KobeOS's first-party
  // origin list. Use a request-aware CORS policy so only /developer/v1 can
  // reflect a third-party origin. The controller still validates every actual
  // request against the API key project's allowedOrigins list.
  app.enableCors((req, callback) => {
    const path = typeof req.path === 'string' ? req.path : req.url;
    if (path.startsWith('/api/developer/v1')) {
      callback(null, {
        origin: true,
        credentials: false,
        methods: ['POST', 'OPTIONS'],
        allowedHeaders: ['Authorization', 'Content-Type'],
        maxAge: 86_400,
      });
      return;
    }
    callback(null, { origin: cors.predicate, credentials: true });
  });
  // Log the effective CORS config at boot so a misconfig is loud
  // instead of silently 4xx'ing every browser fetch (which the SPA
  // then reports as "Backend unreachable" via OfflineWriteQueuedError).
  if (!cors.baseDomain && cors.explicit.every((o) => o.includes('localhost'))) {
    Logger.warn(
      'CORS: no TENANT_BASE_DOMAIN set and CORS_ORIGIN is localhost-only. ' +
      'Browsers hitting this API from any non-localhost origin will fail preflight.',
      'Bootstrap',
    );
  } else {
    Logger.log(
      `CORS: explicit=[${cors.explicit.join(', ')}]` +
      (cors.baseDomain ? `, wildcard=*.${cors.baseDomain} + apex ${cors.baseDomain}` : ''),
      'Bootstrap',
    );
  }

  // Swagger API explorer — available at /api/docs in all environments.
  const swaggerConfig = new DocumentBuilder()
    .setTitle('KobeOS API')
    .setDescription('REST API for KobeOS — ERP, cargo, hotel, payments, and productivity modules')
    .setVersion('1.0')
    .addBearerAuth()
    .build();
  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('api/docs', app, document);

  // SPA catch-all: return index.html for any route that isn't /api/* or a
  // static asset. This lets React Router handle /shop/:slug, /m/:slug, etc.
  //
  // The SPA is built with a RELATIVE base ('./assets/…') so Electron can load
  // it over file://. That means on a DEEP route (e.g. /m/johsport) the browser
  // requests /m/assets/index-*.js — which is NOT under top-level /assets/ and
  // would otherwise fall through to index.html (served as text/html), breaking
  // the module script and blanking the page. So: resolve any nested /assets/
  // request — and any relatively-referenced top-level file (registerSW.js,
  // manifest.webmanifest, icons…) — to the real file before the HTML fallback.
  app.use((req, res, next) => {
    if (req.path.startsWith('/api/') || req.path.startsWith('/assets/')) {
      return next();
    }
    // Nested "/assets/…" from a deep route → serve the real hashed asset.
    const assetIdx = req.path.indexOf('/assets/');
    if (assetIdx > 0) {
      const real = join(spaPath, req.path.slice(assetIdx));
      if (existsSync(real)) return res.sendFile(real);
    }
    // A relatively-referenced top-level static file that resolved under a
    // deep route (e.g. /m/registerSW.js → registerSW.js).
    const ext = extname(req.path);
    if (ext && ext !== '.html') {
      const flat = join(spaPath, basename(req.path));
      if (existsSync(flat)) return res.sendFile(flat);
    }
    const indexPath = join(spaPath, 'index.html');
    if (existsSync(indexPath)) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.setHeader('CDN-Cache-Control', 'no-store');
      res.sendFile(indexPath);
    } else {
      next();
    }
  });

  const port = Number(config.get('PORT', 3000));
  await app.listen(port);
  Logger.log(`KOBE OS API listening on http://localhost:${port}/api`, 'Bootstrap');
  Logger.log(`Swagger docs at http://localhost:${port}/api/docs`, 'Bootstrap');
}

bootstrap();
