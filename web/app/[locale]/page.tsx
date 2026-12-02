import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { buildAlternates, isUrlLocale, messages, URL_LOCALES } from '../i18n/messages';
import { LandingView } from '../landing/landing-view';

export function generateStaticParams() {
  return URL_LOCALES.map((locale) => ({ locale }));
}

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  if (!isUrlLocale(locale)) return {};
  return {
    title: messages[locale].meta.landing.title,
    description: messages[locale].meta.landing.description,
    alternates: buildAlternates('/', locale),
  };
}

export default async function LocalizedLandingPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isUrlLocale(locale)) notFound();
  return <LandingView locale={locale} />;
}
