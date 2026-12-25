import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { NextConfig } from 'next';

const config: NextConfig = {
  poweredByHeader: false,
  // CI type-checks in its own job (`next typegen`, then `npm run typecheck`), so its
  // browser-test builds skip Next's duplicate pass. Every other build, Vercel's included,
  // still fails on type errors.
  typescript: { ignoreBuildErrors: process.env.NEXT_SKIP_TYPECHECK === '1' },
  compiler: {
    // Generate the worker before deployment adapters package the build.
    async runAfterProductionCompile({ distDir, projectDir }) {
      const files = await readdir(join(distDir, 'static'), { recursive: true });
      const chunks = files
        .map((file) => file.replaceAll('\\', '/'))
        .filter((file) => /^(?:immutable\/)?chunks\/.*\.(js|css)$/.test(file))
        .map((file) => '/_next/static/' + file);
      if (!chunks.length) throw new Error('No client chunks found for offline startup');
      // Exports lay out and embed these typefaces, so they work offline too.
      const fonts = (await readdir(join(projectDir, 'public/fonts')))
        .filter((file) => /\.(otf|ttf)$/.test(file))
        .map((file) => '/fonts/' + file);
      const worker = await readFile(join(projectDir, 'scripts/service-worker.js'), 'utf8');
      // Next may reuse BUILD_ID with deployment IDs enabled.
      await writeFile(
        join(projectDir, 'public/sw.js'),
        `const build = ${JSON.stringify(crypto.randomUUID())};
const chunks = ${JSON.stringify(chunks)};
const fonts = ${JSON.stringify(fonts)};
${worker}`,
      );
    },
  },
  allowedDevOrigins: ['127.0.0.1', 'localhost'],
  devIndicators: false,
  async headers() {
    return [
      {
        source: '/sw.js',
        headers: [{ key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' }],
      },
      {
        // Each address carries the recording's version, so a copy never goes stale.
        source: '/sounds/:path*',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }],
      },
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
          {
            key: 'Content-Security-Policy',
            value: `default-src 'self'; script-src 'self' 'unsafe-inline' https://www.youtube.com/iframe_api https://www.youtube.com/s/player/${process.env.NODE_ENV === 'development' ? " 'unsafe-eval'" : ''}; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://*.mzstatic.com; font-src 'self'; connect-src 'self'; media-src 'self' blob: https://*.dzcdn.net; frame-src https://www.youtube-nocookie.com; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'`,
          },
        ],
      },
    ];
  },
};
export default config;
