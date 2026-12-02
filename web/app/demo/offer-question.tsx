'use client';

import { useState, type FormEvent } from 'react';
import type { SalesTopic } from '../../../src/commerce/storefront-wire';

export async function answerOfferQuestion(offerId: string, question: string, scope: 'demo' | 'storefront', topic?: SalesTopic) {
  const result = await fetch(`/api/${scope === 'storefront' ? 'storefront/offers' : 'offers'}/${encodeURIComponent(offerId)}/sales-answer`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question, ...(scope === 'storefront' && topic && { topic }) }),
    signal: AbortSignal.timeout(8000)
  });
  if (!result.ok) throw new Error('offer_answer_unavailable');
  const { seller, answer } = await result.json() as { seller: string; answer: string | null };
  return answer ? `${seller} · ${answer}` : 'A loja ainda não publicou uma resposta para esta pergunta.';
}

export function OfferQuestion({ offerId, scope = 'demo' }: { offerId: string; scope?: 'demo' | 'storefront' }) {
  const [question, setQuestion] = useState('');
  const [response, setResponse] = useState('');
  const [pending, setPending] = useState(false);

  async function ask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!question.trim() || pending) return;
    setPending(true);
    setResponse('');
    try {
      setResponse(await answerOfferQuestion(offerId, question, scope));
    } catch {
      setResponse('Não foi possível consultar a loja agora. Tente novamente.');
    } finally {
      setPending(false);
    }
  }

  return (
    <form className="offer-question" onSubmit={ask}>
      <label htmlFor="offer-question">Pergunte à loja sobre este produto</label>
      <input id="offer-question" value={question} onChange={event => setQuestion(event.target.value)} required maxLength={500} />
      <button className="button" disabled={pending || !question.trim()} type="submit">
        {pending ? 'Consultando…' : 'Perguntar'}
      </button>
      <div className="detail-desc" role="status">{response}</div>
    </form>
  );
}
