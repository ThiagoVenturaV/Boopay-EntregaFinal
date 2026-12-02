import type { MetadataRoute } from 'next';

const BASE = 'https://boopay.vercel.app';

export default function sitemap(): MetadataRoute.Sitemap {
  const routes = ['', '/app', '/cadastro'];
  const lastModified = new Date();
  return routes.flatMap((route) => {
    const alternates = {
      languages: {
        'pt-BR': `${BASE}${route || '/'}`,
        en: `${BASE}/en${route}`,
        es: `${BASE}/es${route}`,
      },
    };
    return [
      { url: `${BASE}${route || '/'}`, lastModified, changeFrequency: 'weekly', priority: route === '' ? 1 : 0.8, alternates },
      { url: `${BASE}/en${route}`, lastModified, changeFrequency: 'weekly', priority: route === '' ? 0.9 : 0.7, alternates },
      { url: `${BASE}/es${route}`, lastModified, changeFrequency: 'weekly', priority: route === '' ? 0.9 : 0.7, alternates },
    ];
  });
}
