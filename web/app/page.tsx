import type { Metadata } from 'next';
import { buildAlternates, messages } from './i18n/messages';
import { LandingView } from './landing/landing-view';

export const metadata: Metadata = {
  title: messages['pt-BR'].meta.landing.title,
  description: messages['pt-BR'].meta.landing.description,
  alternates: buildAlternates('/', 'pt-BR'),
};

export default function LandingPage() {
  return <LandingView locale="pt-BR" />;
}
