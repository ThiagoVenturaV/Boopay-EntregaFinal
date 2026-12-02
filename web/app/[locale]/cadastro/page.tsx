import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { BuyerAccount } from '../../cadastro/buyer-account';
import { buildAlternates, isUrlLocale, messages, URL_LOCALES } from '../../i18n/messages';

export function generateStaticParams() {
  return URL_LOCALES.map((locale) => ({ locale }));
}

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  if (!isUrlLocale(locale)) return {};
  return {
    title: messages[locale].meta.cadastro.title,
    description: messages[locale].meta.cadastro.description,
    alternates: buildAlternates('/cadastro', locale),
  };
}

export default async function LocalizedCadastroPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isUrlLocale(locale)) notFound();
  return <BuyerAccount locale={locale} />;
}
