import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { StorefrontView } from '../../app/storefront-view';
import { buildAlternates, isUrlLocale, messages, URL_LOCALES } from '../../i18n/messages';

export function generateStaticParams() {
  return URL_LOCALES.map((locale) => ({ locale }));
}

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  if (!isUrlLocale(locale)) return {};
  return {
    title: messages[locale].meta.app.title,
    description: messages[locale].meta.app.description,
    alternates: buildAlternates('/app', locale),
  };
}

export default async function LocalizedAppPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isUrlLocale(locale)) notFound();
  return <StorefrontView locale={locale} />;
}
