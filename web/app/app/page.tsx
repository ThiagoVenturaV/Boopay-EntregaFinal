import type { Metadata } from 'next';
import { buildAlternates, messages } from '../i18n/messages';
import { StorefrontView } from './storefront-view';

export const metadata: Metadata = {
  title: messages['pt-BR'].meta.app.title,
  description: messages['pt-BR'].meta.app.description,
  alternates: buildAlternates('/app', 'pt-BR'),
};

export default function Storefront() {
  return <StorefrontView locale="pt-BR" />;
}
