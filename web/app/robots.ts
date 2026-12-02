import type { MetadataRoute } from 'next';

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: '*',
        allow: ['/', '/en', '/es', '/app', '/en/app', '/es/app', '/cadastro', '/en/cadastro', '/es/cadastro', '/llms.txt', '/.well-known/webmcp.json'],
        disallow: ['/admin', '/api/portal/', '/demo/admin'],
      },
    ],
    sitemap: 'https://boopay.vercel.app/sitemap.xml',
  };
}
