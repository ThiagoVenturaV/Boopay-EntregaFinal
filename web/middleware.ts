import { NextResponse, type NextRequest } from 'next/server';

const SUPPORTED = ['en', 'es'] as const;

function detectAcceptLanguage(header: string | null): 'pt-BR' | 'en' | 'es' {
  if (!header) return 'pt-BR';
  const parts = header
    .toLowerCase()
    .split(',')
    .map((item) => item.split(';')[0].trim())
    .filter(Boolean);
  for (const tag of parts) {
    if (tag.startsWith('pt')) return 'pt-BR';
    if (tag.startsWith('en')) return 'en';
    if (tag.startsWith('es')) return 'es';
  }
  return 'pt-BR';
}

export function middleware(request: NextRequest) {
  const cookieLocale = request.cookies.get('boopay_locale')?.value;
  if (cookieLocale === 'pt-BR') return NextResponse.next();

  const target =
    cookieLocale && (SUPPORTED as readonly string[]).includes(cookieLocale)
      ? cookieLocale
      : detectAcceptLanguage(request.headers.get('accept-language'));

  if (target === 'pt-BR') return NextResponse.next();

  const url = request.nextUrl.clone();
  url.pathname = url.pathname === '/' ? `/${target}` : `/${target}${url.pathname}`;
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ['/', '/app', '/cadastro'],
};
