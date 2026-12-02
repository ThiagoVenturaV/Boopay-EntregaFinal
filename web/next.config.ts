import type { NextConfig } from 'next';

const backendOrigin = process.env.BOOPAY_API_URL || 'http://127.0.0.1:3333';
const merchantImages = (process.env.BOOPAY_STOREFRONT_IMAGE_ORIGINS ?? '').split(',').flatMap(value => {
  const url = URL.parse(value.trim());
  return url && url.protocol === 'https:' && !url.port && !url.username && !url.password &&
    /^[a-z0-9.-]+\.[a-z]{2,63}$/.test(url.hostname) &&
    url.pathname === '/' && !url.search && !url.hash ? [url.origin] : [];
});
const imageSources = ["'self'", 'data:', 'blob:', 'https://cdn.shopify.com',
  'https://*.vtexassets.com', 'https://*.vteximg.com.br', 'https://vlibras.gov.br', ...new Set(merchantImages)].join(' ');

const nextConfig: NextConfig = {
  devIndicators: false,
  async headers() {
    if (process.env.NODE_ENV !== 'production') return [];
    const coop = [{ key: 'Cross-Origin-Opener-Policy', value: 'same-origin-allow-popups' }];
    const csp = [{ key: 'Content-Security-Policy', value: [
      "script-src 'self' 'unsafe-inline' https://vlibras.gov.br", "connect-src 'self' https://vlibras.gov.br", 'img-src ' + imageSources,
      "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'"
    ].join('; ') }];
    return [
      { source: '/cadastro', headers: coop },
      { source: '/:locale(en|es)/cadastro', headers: coop },
      { source: '/app', headers: csp },
      { source: '/:locale(en|es)/app', headers: csp },
    ];
  },
  async redirects() {
    return [
      { source: '/demo', destination: '/demo/app', permanent: false },
      { source: '/demo/lojas', destination: '/app', permanent: false },
      { source: '/demo/lojas/:path*', destination: '/app', permanent: false },
    ];
  },
  async rewrites() {
    return [
      {
        source: '/api/:path*',
        destination: `${backendOrigin}/api/:path*`,
      },
      {
        source: '/health',
        destination: `${backendOrigin}/health`,
      },
    ];
  },
};

export default nextConfig;
