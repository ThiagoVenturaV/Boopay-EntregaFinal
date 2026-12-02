import type { Metadata } from 'next';
import { buildAlternates, messages } from '../i18n/messages';
import { BuyerAccount } from './buyer-account';

export const metadata: Metadata = {
  title: messages['pt-BR'].meta.cadastro.title,
  description: messages['pt-BR'].meta.cadastro.description,
  alternates: buildAlternates('/cadastro', 'pt-BR'),
};

export default function Page() {
  return <BuyerAccount locale="pt-BR" />;
}
