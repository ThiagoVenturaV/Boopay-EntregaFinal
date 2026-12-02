'use client';

import { useEffect, useRef, useState } from 'react';
import { Schibsted_Grotesk } from 'next/font/google';
import { ArrowRight, ArrowUp, AudioLines, Menu, MessageSquare, Mic, MicOff, Package, PanelLeftClose, PanelLeftOpen, Plus, ShoppingBag, X, Zap } from 'lucide-react';
import { DeliveryQuote, type DeliveryCommand } from './delivery-quote';
import { OrderHistory, type HistoryOrder } from './order-history';
import { answerOfferQuestion, OfferQuestion } from '../demo/offer-question';
import { HandsFreeVoice, type VoiceSnapshot } from '../demo/hands-free-voice';
import { normalizeMessage, parseChatMessage } from './chat-message';
import { LocaleSwitcher } from '../i18n/locale-switcher';
import { localePath, messages, type Locale } from '../i18n/messages';
import type { StorefrontIntent as ModelIntent, CheckoutPaymentOptions } from '../../../src/commerce/storefront-wire';
import type { CheckoutProtocol } from '../../../src/commerce/protocol-version';
import '../demo/demo-shell.css';
import styles from './storefront.module.css';

const grotesk = Schibsted_Grotesk({ subsets: ['latin'], weight: ['400', '500', '700'], variable: '--font-grotesk' });

type Offer = {
  offerId: string;
  variantId: number | null;
  revision: string;
  merchantId: number;
  checkoutGroup?: string;
  seller: string;
  name: string;
  imageUrl?: string | null;
  sku: string;
  attributes: Record<string, string>;
  priceCents: number;
  inStock: boolean;
};

type Quote = {
  quoteId: string; seller: string; subtotalCents: number; externalCheckoutAvailable: boolean;
  deliveryQuoteAvailable: boolean; deliveryQuoteMode?: 'address' | 'postcode' | null; protocol?: CheckoutProtocol
};
type CheckoutResult = { status: 'opened'; index: number; quote: Quote }
  | { status: 'empty' | 'ambiguous' | 'stale' | 'too_many_lines' };
type CheckoutSummary = { seller: string; subtotalCents: number; shippingCents: number | null; totalCents: number | null };
const offerKey = (offer: Offer) => offer.offerId + ':' + (offer.variantId ?? '');
const checkoutGroup = (offer: Offer) => offer.checkoutGroup ?? 'merchant:' + offer.merchantId;

type Results = { items: Offer[]; hasMore: boolean };
const reais = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

function renderInlineBold(text: string) {
  return text.split(/(\*\*[^*\n]+\*\*)/g).map((part, index) =>
    part.startsWith('**') && part.endsWith('**') && part.length > 4
      ? <strong key={index}>{part.slice(2, -2)}</strong>
      : part);
}

type Turn =
  | { kind: 'search'; query: string; count: number; answer?: string }
  | { kind: 'chat'; user: string; assistant: string };
type BagItem = Offer & { quantity: number };
type OfferSearch = Omit<Extract<ModelIntent, { kind: 'search' }>, 'kind'>;
type Conversation = { id: number; title: string; turns: Turn[]; submitted: OfferSearch | null; searchMessage: string;
  searchAnswer: string; results: Offer[]; page: number; hasMore: boolean; afterSearchTurns: Turn[];
  chatMessage: string; chatNotice: string; bag: BagItem[] };
const newConversation = (id: number, defaultTitle: string): Conversation => ({
  id, title: defaultTitle, turns: [], submitted: null, searchMessage: '', searchAnswer: '', results: [],
  page: 1, hasMore: false, afterSearchTurns: [], chatMessage: '', chatNotice: '', bag: []
});
function conversationTitle(turns: Turn[], searchMessage: string, chatMessage: string, fallback: string) {
  const first = turns[0];
  if (first) return (first.kind === 'search' ? first.query : first.user) || fallback;
  return searchMessage || chatMessage || fallback;
}
function matchesOffer(offer: Offer, query: string) {
  return [offer.name, offer.sku, offer.name + ' da ' + offer.seller, offer.sku + ' da ' + offer.seller]
    .some(value => normalizeMessage(value) === query);
}
function matchingOffers<T extends Offer>(offers: T[], reference: string, focusedOffer: string | null): T[] {
  const ordinal = /^(?:o |a )?(?:oferta|item|produto) (\d+)$/.exec(reference);
  if (ordinal) return offers.slice(Number(ordinal[1]) - 1, Number(ordinal[1]));
  const exact = offers.filter(offer => matchesOffer(offer, reference));
  if (exact.length) return exact;
  if (!/^(?:d?est[ea]|d?ess[ea])(?: (?:item|produto|oferta))?$/.test(reference)) return [];
  return focusedOffer ? offers.filter(offer => offerKey(offer) === focusedOffer) : offers.length === 1 ? offers : [];
}

function offerContext({ name, sku, seller }: Offer) {
  return { name: name.slice(0, 120), sku: sku.slice(0, 120), seller: seller.slice(0, 120) };
}

function revealInTranscript(transcript: HTMLElement | null, turn: HTMLElement | null, align: 'start' | 'nearest') {
  if (!transcript || !turn) return;
  const viewport = transcript.getBoundingClientRect();
  const message = turn.getBoundingClientRect();
  const top = message.top - viewport.top - 14;
  if (align === 'start' || top < 0) transcript.scrollBy({ top });
  else if (message.bottom > viewport.bottom) transcript.scrollBy({ top: message.bottom - viewport.bottom + 14 });
}

function ProductPhoto({ url, name }: { url?: string | null; name: string }) {
  const [failed, setFailed] = useState<string>();
  return <div className="product-media">
    {url && url !== failed ? <img src={url} alt={name} width={180} height={180} referrerPolicy="no-referrer"
      onError={() => setFailed(url)} /> : <Package size={34} aria-hidden="true" />}
  </div>;
}

function Ghost() {
  return <span className="agent-avatar" aria-hidden="true">
    <img src="/brand/boo-ghost.svg" width={34} height={26} alt="" />
  </span>;
}

export function StorefrontView({ locale = 'pt-BR' }: { locale?: Locale }) {
  const t = messages[locale].app;
  const homeHref = localePath(locale, '/');
  const cadastroHref = localePath(locale, '/cadastro');

  const [query, setQuery] = useState('');
  const [submitted, setSubmitted] = useState<OfferSearch | null>(null);
  const [searchMessage, setSearchMessage] = useState('');
  const [results, setResults] = useState<Offer[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [searchAnswer, setSearchAnswer] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [focusedOffer, setFocusedOffer] = useState<string | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [afterSearchTurns, setAfterSearchTurns] = useState<Turn[]>([]);
  const [conversationId, setConversationId] = useState(1);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const nextId = useRef(2);
  const [showSuggestions, setShowSuggestions] = useState(true);
  const [mobileHistory, setMobileHistory] = useState(false);
  const [desktopHistory, setDesktopHistory] = useState(true);
  const [showCartPanel, setShowCartPanel] = useState(false);
  const composer = useRef<HTMLTextAreaElement>(null);
  const voice = useRef<HandsFreeVoice>(null);
  const [voiceStatus, setVoiceStatus] = useState<VoiceSnapshot>();
  const voiceMessage = useRef<(text: string) => void>(() => {});
  const transcript = useRef<HTMLDivElement>(null);
  const latestSearch = useRef<HTMLElement>(null);
  const latestMessage = useRef<HTMLDivElement>(null);
  const railDrag = useRef<{ active: boolean; moved: boolean; startX: number; scrollLeft: number }>({
    active: false, moved: false, startX: 0, scrollLeft: 0
  });
  const [chatNotice, setChatNotice] = useState('');
  const [chatMessage, setChatMessage] = useState('');
  const [orderHistory, setOrderHistory] = useState<HistoryOrder[] | null>(null);
  const [confirmation, setConfirmation] = useState<{ group: string; request: number } | null>(null);
  const [deliveryCommand, setDeliveryCommand] = useState<{ group: string; command: DeliveryCommand } | null>(null);
  const deliveryCommandId = useRef(0);

  const [bag, setBag] = useState<BagItem[]>([]);
  const [quotes, setQuotes] = useState<Record<string, Quote>>({});
  const [deliveryReviews, setDeliveryReviews] = useState<Record<string, { quoteId: string; reviewId: string | null }>>({});
  const [quotePending, setQuotePending] = useState<string | null>(null);
  const [quoteError, setQuoteError] = useState('');
  const [activeCheckoutGroup, setActiveCheckoutGroup] = useState<string | null>(null);
  const [buyerProfile, setBuyerProfile] = useState<{ email: string; name?: string } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/buyers/session', { signal: controller.signal, cache: 'no-store' })
      .then(res => (res.ok ? res.json() : null))
      .then((data: { email?: string; name?: string } | null) => {
        if (!controller.signal.aborted && data?.email) {
          setBuyerProfile({ email: data.email, name: data.name });
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, []);

  useEffect(() => {
    let mounted = true;
    const controller = new HandsFreeVoice({
      onSnapshot: snapshot => { if (mounted) setVoiceStatus(snapshot); },
      onInterim: text => {
        if (controller.isDictating && parseChatMessage(text).kind !== 'private') setQuery(text.slice(0, 200));
      },
      onSend: text => voiceMessage.current(text.slice(0, 200))
    });
    voice.current = controller;
    setVoiceStatus(controller.snapshot());
    return () => {
      mounted = false;
      controller.destroy();
      voice.current = null;
    };
  }, []);

  useEffect(() => {
    if (submitted !== null) revealInTranscript(transcript.current, latestSearch.current, 'start');
  }, [submitted, searchMessage, turns.length]);

  useEffect(() => {
    if (chatMessage || chatNotice) revealInTranscript(transcript.current, latestMessage.current, 'nearest');
  }, [chatMessage, chatNotice, afterSearchTurns.length, orderHistory]);

  const bagQuantity = bag.reduce((total, item) => total + item.quantity, 0);
  const groups = new Map<string, BagItem[]>();
  for (const offer of bag) {
    const key = checkoutGroup(offer);
    groups.set(key, [...(groups.get(key) ?? []), offer]);
  }
  const groupsBySeller = new Map<string, number>();
  for (const items of groups.values()) {
    const seller = items[0].seller;
    groupsBySeller.set(seller, (groupsBySeller.get(seller) ?? 0) + 1);
  }

  function openConversation(conversation: Conversation) {
    if (pending || quotePending !== null || conversation.id === conversationId) return;
    const hasHistory = turns.length > 0 || submitted !== null || afterSearchTurns.length > 0
      || Boolean(chatMessage) || Boolean(chatNotice) || bag.length > 0;
    const title = conversationTitle(turns, searchMessage, chatMessage, t.viewOffers);
    setConversations(previous => !hasHistory ? previous
      : [{ id: conversationId, title, turns, submitted, searchMessage, searchAnswer, results, page, hasMore,
          afterSearchTurns, chatMessage, chatNotice, bag },
        ...previous.filter(item => item.id !== conversationId)].slice(0, 20));
    setConversationId(conversation.id);
    setQuery('');
    setSubmitted(conversation.submitted);
    setSearchMessage(conversation.searchMessage);
    setSearchAnswer(conversation.searchAnswer);
    setTurns(conversation.turns);
    setAfterSearchTurns(conversation.afterSearchTurns);
    setResults(conversation.results);
    setPage(conversation.page);
    setHasMore(conversation.hasMore);
    setBag(conversation.bag);
    setQuotes({});
    setDeliveryReviews({});
    setActiveCheckoutGroup(null);
    setSelected(null);
    setFocusedOffer(null);
    setError('');
    setQuoteError('');
    setChatNotice(conversation.chatNotice);
    setChatMessage(conversation.chatMessage);
    setOrderHistory(null);
    setConfirmation(null);
    setDeliveryCommand(null);
    setShowSuggestions(conversation.submitted === null && conversation.turns.length === 0
      && !conversation.chatMessage && !conversation.chatNotice);
    setMobileHistory(false);
    voice.current?.disable();
    composer.current?.focus({ preventScroll: true });
    transcript.current?.scrollTo({ top: 0 });
  }

  function toggleOffer(offer: Offer) {
    if (pending || quotePending !== null) return;
    const key = offerKey(offer);
    setBag(previous => previous.some(item => offerKey(item) === key)
      ? previous.filter(item => offerKey(item) !== key)
      : [...previous, { ...offer, quantity: 1 }]);
    clearQuote(checkoutGroup(offer));
    setQuoteError('');
  }

  function clearQuote(group: string) {
    setDeliveryCommand(current => current?.group === group ? null : current);
    setConfirmation(current => current?.group === group ? null : current);
    setDeliveryReviews(previous => {
      const next = { ...previous };
      delete next[group];
      return next;
    });
    setQuotes(previous => {
      const next = { ...previous };
      delete next[group];
      return next;
    });
  }

  async function review(group: string, offers: BagItem[]) {
    if (pending || quotePending !== null) return;
    setQuoteError('');
    clearQuote(group);
    setQuotePending(group);
    setActiveCheckoutGroup(group);
    try {
      const lines = offers.map(({ offerId, variantId, revision, quantity }) => ({ offerId, variantId, revision, quantity }));
      const response = await fetch('/api/storefront/quotes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lines }),
        signal: AbortSignal.timeout(10000)
      });
      if (response.status === 409) {
        setQuoteError(t.quoteExpired);
        return;
      }
      if (!response.ok) throw new Error('quote_unavailable');
      const quote = await response.json() as Quote;
      setQuotes(previous => ({ ...previous, [group]: quote }));
    } catch {
      setQuoteError(t.quoteUnavailable);
    } finally {
      setQuotePending(null);
    }
  }

  async function externalCheckout(group: string, quote: Quote) {
    if (pending || quotePending !== null) return;
    setQuoteError('');
    setQuotePending(group);
    try {
      const response = await fetch('/api/storefront/quotes/' + encodeURIComponent(quote.quoteId) + '/external-checkout', {
        method: 'POST', signal: AbortSignal.timeout(10000)
      });
      if (!response.ok) {
        clearQuote(group);
        setQuoteError(t.externalCheckoutStale);
        return;
      }
      const data = await response.json() as { url: string };
      const destination = new URL(data.url);
      if (destination.protocol !== 'https:') throw new Error('invalid_checkout_destination');
      window.location.assign(destination.href);
    } catch {
      setQuoteError(t.externalCheckoutError);
    } finally {
      setQuotePending(null);
    }
  }

  async function search(criteria: OfferSearch, nextPage: number, message = criteria.query, found?: Results, answer = '', skipChatArchive = false) {
    if (pending) return;
    setPending(true);
    setError('');
    if (nextPage === 1) {
      const archived: Turn[] = [];
      if (submitted !== null) {
        archived.push({ kind: 'search', query: searchMessage, count: results.length, answer: searchAnswer || undefined });
        archived.push(...afterSearchTurns);
      }
      if (!skipChatArchive && (chatMessage || chatNotice)) {
        archived.push({ kind: 'chat', user: chatMessage, assistant: chatNotice });
      }
      if (archived.length) setTurns(previous => [...previous, ...archived].slice(-40));
      setAfterSearchTurns([]);
      setSearchAnswer(answer);
      setChatMessage('');
      setChatNotice('');
      setSubmitted(criteria);
      setSearchMessage(message);
      setShowSuggestions(false);
      setResults([]);
      setPage(1);
      setHasMore(false);
      setSelected(null);
      setFocusedOffer(null);
    }
    try {
      const data = found ?? await (async () => {
        const params = new URLSearchParams({ q: criteria.query, page: String(nextPage) });
        if (criteria.maxPriceCents !== undefined) params.set('maxPriceCents', String(criteria.maxPriceCents));
        if (criteria.inStockOnly) params.set('inStockOnly', 'true');
        if (criteria.sort) params.set('sort', criteria.sort);
        const response = await fetch('/api/storefront/offers?' + params, { signal: AbortSignal.timeout(10000) });
        if (!response.ok) throw new Error('catalog_unavailable');
        return await response.json() as Results;
      })();
      setResults(previous => nextPage === 1 ? data.items : [...previous, ...data.items]);
      setPage(nextPage);
      setHasMore(data.hasMore);
    } catch {
      setError(t.catalogUnavailable);
    } finally {
      setPending(false);
    }
  }

  async function sendMessage(message: string, fromVoice = false) {
    const text = message.trim();
    if (!text || pending || quotePending !== null) return;
    const localIntent = parseChatMessage(text);
    setQuery('');
    setShowSuggestions(false);
    if (chatMessage || chatNotice) {
      const entry: Turn = { kind: 'chat', user: chatMessage, assistant: chatNotice };
      if (submitted !== null) setAfterSearchTurns(previous => [...previous, entry].slice(-40));
      else setTurns(previous => [...previous, entry].slice(-40));
    }
    setChatNotice('');
    setChatMessage('');
    setOrderHistory(null);
    if (localIntent.kind === 'private') {
      setChatNotice(t.privateDataNotice);
      return;
    }
    if (fromVoice && localIntent.kind === 'confirm') {
      setChatNotice(t.voiceConfirmNotice);
      return;
    }
    let intent: ModelIntent | Extract<ReturnType<typeof parseChatMessage>, { kind: 'confirm' | 'confirmationHelp' | 'decline' }>;
    let found: Results | undefined;
    let searchNarrative = '';
    let checkoutResult: CheckoutResult | undefined;
    let checkoutSummary: CheckoutSummary | null | undefined;
    let paymentOptions: CheckoutPaymentOptions | undefined;
    let checkoutCancellation: 'missing' | 'canceled' | 'submitted' | undefined;
    let orders: HistoryOrder[] | undefined;
    const checkout = activeCheckoutGroup ? quotes[activeCheckoutGroup] : undefined;
    const deliveryReview = activeCheckoutGroup ? deliveryReviews[activeCheckoutGroup] : undefined;
    const focused = results.find(offer => offerKey(offer) === focusedOffer);
    const chatBags = [...groups].slice(0, 12);
    if (localIntent.kind === 'confirm' || localIntent.kind === 'confirmationHelp' || localIntent.kind === 'decline') {
      intent = localIntent;
    } else {
      setPending(true);
      try {
        const response = await fetch('/api/storefront/chat/turn', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: text,
            lastSearch: submitted ?? undefined,
            offers: results.slice(0, 12).map(offerContext),
            focusedOffer: focused && offerContext(focused),
            bags: chatBags.map(([, items]) => ({
              seller: items[0].seller.slice(0, 120),
              lines: items.slice(0, 21).map(({ offerId, variantId, revision, quantity }) => ({ offerId, variantId, revision, quantity }))
            })),
            checkoutReference: checkout && { quoteId: checkout.quoteId, protocol: checkout.protocol,
              reviewId: deliveryReview?.quoteId === checkout.quoteId ? deliveryReview.reviewId ?? undefined : undefined },
            checkout: checkout && { seller: checkout.seller.slice(0, 120), protocol: checkout.protocol, deliveryMode: checkout.deliveryQuoteMode }
          }),
          signal: AbortSignal.timeout(18000)
        });
        if (!response.ok) throw new Error('assistant_unavailable');
        const turn = await response.json() as {
          intent: ModelIntent; found?: Results; answer?: string; checkoutResult?: CheckoutResult;
          checkoutSummary?: CheckoutSummary | null; checkoutCancellation?: typeof checkoutCancellation;
          paymentOptions?: CheckoutPaymentOptions; orders?: HistoryOrder[]
        };
        intent = turn.intent;
        found = turn.found;
        searchNarrative = turn.answer || '';
        checkoutResult = turn.checkoutResult;
        checkoutSummary = turn.checkoutSummary;
        paymentOptions = turn.paymentOptions;
        checkoutCancellation = turn.checkoutCancellation;
        orders = turn.orders;
      } catch {
        setChatMessage(localIntent.kind === 'delivery' ? t.deliveryCommandLabel : text);
        setChatNotice(t.assistantUnavailable);
        return;
      } finally {
        setPending(false);
      }
    }
    if (intent.kind === 'search') {
      const { kind: _kind, ...criteria } = intent;
      void search(criteria, 1, text, found, searchNarrative, true);
      return;
    }
    setChatMessage(intent.kind === 'delivery' ? t.deliveryCommandLabel : text);
    if (intent.kind === 'answer') {
      setChatNotice(intent.text);
      return;
    }
    if (intent.kind === 'orders' || intent.kind === 'order_status') {
      if (intent.kind === 'order_status' && orders?.length === 0) {
        setChatNotice(t.orderNotFound);
        return;
      }
      if (orders) setOrderHistory(orders);
      else setChatNotice(t.ordersUnavailable);
      return;
    }
    if (intent.kind === 'checkout_summary') {
      if (!checkoutSummary) {
        setChatNotice(t.openBagSummary);
        return;
      }
      const { seller, subtotalCents, shippingCents, totalCents } = checkoutSummary;
      const subtotal = `${seller}. Subtotal: ${reais.format(subtotalCents / 100)}.`;
      setChatNotice(totalCents !== null && shippingCents !== null
        ? `${subtotal} ${reais.format(shippingCents / 100)} → ${reais.format(totalCents / 100)}.`
        : `${subtotal} ${t.quoteDeliveryHint}`);
      return;
    }
    if (intent.kind === 'checkout_cancel') {
      if (checkoutCancellation === 'canceled' && activeCheckoutGroup) {
        clearQuote(activeCheckoutGroup);
        setActiveCheckoutGroup(null);
        setChatNotice(t.cancelDone);
      } else if (checkoutCancellation === 'submitted') {
        setChatNotice(t.cancelSubmitted);
      } else {
        setChatNotice(t.cancelNotFound);
      }
      return;
    }
    if (intent.kind === 'checkout_payment_options') {
      if (!paymentOptions || paymentOptions.status === 'missing') {
        setChatNotice(t.openBagPayment);
      } else if (paymentOptions.status === 'submitted') {
        setChatNotice(t.paymentSubmitted);
      } else {
        const external = paymentOptions.external ? t.paymentStoreSite : '';
        if (paymentOptions.status === 'needs_delivery') {
          setChatNotice(t.paymentSelectDelivery + external);
        } else if (paymentOptions.paymentMode) {
          setChatNotice(t.paymentOptionsText[paymentOptions.paymentMode] + t.paymentFillVault + external);
        } else {
          setChatNotice(paymentOptions.external ? t.paymentStoreSite.trim() : t.paymentUnavailable);
        }
      }
      return;
    }
    if (intent.kind === 'confirmationHelp' || intent.kind === 'decline') {
      setChatNotice(intent.kind === 'decline' ? t.declineNotice : t.confirmHelpNotice);
      return;
    }

    const deliveryGroups = Object.keys(quotes).filter(group => quotes[group].deliveryQuoteAvailable);
    const checkoutGroupForMessage = activeCheckoutGroup
      ? deliveryGroups.find(group => group === activeCheckoutGroup)
      : deliveryGroups.length === 1 ? deliveryGroups[0] : undefined;

    if (intent.kind === 'deliveryHelp' || intent.kind === 'delivery' || intent.kind === 'rate') {
      if (!checkoutGroupForMessage) {
        setChatNotice(t.reviewBagDeliveryNotice);
        return;
      }
      if (intent.kind === 'deliveryHelp') {
        const mode = quotes[checkoutGroupForMessage].deliveryQuoteMode;
        setChatNotice(mode === 'postcode' ? t.askPostcode : t.askFullAddress);
        return;
      }
      const id = ++deliveryCommandId.current;
      setDeliveryCommand({ group: checkoutGroupForMessage, command: intent.kind === 'delivery'
        ? { id, kind: 'quote', destination: { postcode: intent.postcode, city: intent.city, state: intent.state } }
        : { id, kind: 'select', choices: intent.choices } });
      return;
    }
    if (intent.kind === 'confirm') {
      if (checkoutGroupForMessage) {
        setConfirmation(current => ({ group: checkoutGroupForMessage, request: (current?.request || 0) + 1 }));
        setChatNotice(t.confirmFollowUp);
      } else {
        setChatNotice(t.confirmNeedFreight);
      }
      return;
    }
    if (intent.kind === 'acp_create_checkout' || intent.kind === 'ucp_create_checkout') {
      if (checkoutResult?.status === 'opened') {
        const [group] = chatBags[checkoutResult.index];
        clearQuote(group);
        setQuoteError('');
        setActiveCheckoutGroup(group);
        setQuotes(previous => ({ ...previous, [group]: checkoutResult.quote }));
        return;
      }
      const errMap = {
        empty: t.bagEmptyError,
        ambiguous: t.bagAmbiguousError,
        stale: t.bagStaleError,
        too_many_lines: t.bagTooManyError
      };
      setChatNotice(checkoutResult ? errMap[checkoutResult.status] : t.bagGenericError);
      return;
    }
    if (intent.kind === 'question') {
      const offers = matchingOffers(results, normalizeMessage(intent.reference), focusedOffer);
      if (offers.length !== 1) {
        setFocusedOffer(null);
        setChatNotice(t.specifyOfferNotice);
        return;
      }
      setFocusedOffer(offerKey(offers[0]));
      setPending(true);
      void answerOfferQuestion(offers[0].offerId, intent.question, 'storefront', intent.topic)
        .then(setChatNotice, () => setChatNotice(t.questionUnavailable))
        .finally(() => setPending(false));
      return;
    }
    if (intent.kind !== 'add' && intent.kind !== 'remove') return;
    if (quotePending !== null) {
      setChatNotice(t.waitReviewNotice);
      return;
    }
    const choices = matchingOffers(intent.kind === 'add' ? results : bag, normalizeMessage(intent.reference), focusedOffer);
    if (choices.length !== 1) {
      setFocusedOffer(null);
      setChatNotice(t.informOfferNotice);
      return;
    }
    const [offer] = choices;
    const key = offerKey(offer);
    if (intent.kind === 'remove') {
      setBag(previous => previous.filter(item => offerKey(item) !== key));
      setChatNotice(offer.name + t.removedFromBagSuffix);
    } else {
      if (!offer.inStock || intent.quantity < 1 || intent.quantity > 10) {
        setChatNotice(t.chooseAvailableQty);
        return;
      }
      const item = { ...offer, quantity: intent.quantity };
      setFocusedOffer(key);
      setBag(previous => previous.some(line => offerKey(line) === key)
        ? previous.map(line => offerKey(line) === key ? item : line) : [...previous, item]);
      setChatNotice(intent.quantity + (intent.quantity === 1 ? t.unitSingle : t.unitPlural) + offer.name + t.inBagSuffix);
    }
    clearQuote(checkoutGroup(offer));
    setQuoteError('');
  }

  useEffect(() => {
    voiceMessage.current = text => {
      if (!pending && quotePending === null) void sendMessage(text, true);
    };
  });

  useEffect(() => {
    const controller = voice.current;
    if (!controller?.handsFree || pending) return;
    const response = chatNotice || (!chatMessage && submitted !== null
      ? error || searchAnswer || (results.length
        ? (results.length === 1 ? t.voiceFoundOne : results.length + t.voiceFoundMany)
          + results.slice(0, 3).map(offer => offer.name + t.voiceForPrice + reais.format(offer.priceCents / 100)).join('; ')
        : t.noProductsFound)
      : '');
    if (response) controller.speak(response);
  }, [chatNotice, chatMessage, pending, submitted, results, error, searchAnswer, t]);

  function reopenSuggestions() {
    setShowSuggestions(true);
    setMobileHistory(false);
    requestAnimationFrame(() => {
      transcript.current?.scrollTo({ top: 0 });
      transcript.current?.querySelector<HTMLButtonElement>('#onboard-goals button')?.focus({ preventScroll: true });
    });
  }

  function revealBag() {
    if (!bagQuantity) {
      setChatNotice(t.emptyBagNotice);
      return;
    }
    const bagEl = transcript.current?.querySelector<HTMLElement>('#buyer-bag') ?? null;
    revealInTranscript(transcript.current, bagEl, 'start');
    bagEl?.focus({ preventScroll: true });
  }

  const dictating = voiceStatus?.dictating === true;
  const handsFree = voiceStatus?.handsFree === true;
  const voiceText = voiceStatus?.error || (dictating ? t.dictatingStatus
    : handsFree ? (voiceStatus?.speaking ? t.assistantSpeaking : t.liveVoiceActive) : '');

  const activeInSidebar = submitted !== null || turns.length > 0 || Boolean(chatMessage);
  const renderTurn = (turn: Turn, key: string | number) => (
    <section key={key} aria-label={turn.kind === 'search' ? t.prevSearchAria : t.prevMessageAria} className={styles.turn}>
      {(turn.kind === 'search' ? (turn.query || t.viewOffers) : turn.user) && (
        <div className="message msg-user">
          <p className="user-bubble">{turn.kind === 'search' ? (turn.query || t.viewOffers) : turn.user}</p>
        </div>
      )}
      {(turn.kind === 'search' || turn.assistant) && (
        <div className="message msg-assistant">
          <Ghost />
          <div className="assistant-body">
            <div className="assistant-meta"><strong>{t.assistantName}</strong></div>
            <p>{turn.kind === 'search'
              ? (turn.answer ? renderInlineBold(turn.answer)
                : turn.count ? (turn.count === 1 ? '1' + t.oneOfferFound : turn.count + t.manyOffersFound)
                  : t.noOffersForQuery)
              : renderInlineBold(turn.assistant)}</p>
          </div>
        </div>
      )}
    </section>
  );

  const accountLabel = buyerProfile ? (buyerProfile.name?.trim() || buyerProfile.email.split('@')[0] || t.myAccount) : t.myAccount;

  return (
    <main className={'boopay-chat-page bp-shell ' + grotesk.variable} aria-label={t.pageLabel}>
      <a className="skip-link" href="#chat-prompt">{t.skipLink}</a>
      <div className={'workspace app ' + styles.app + (desktopHistory ? '' : ' sidebar-collapsed') + (showCartPanel ? ' with-cart' : '')}>
        <aside id="purchase-history" className={'rail ' + styles.history + (desktopHistory ? '' : ' is-collapsed')}
          data-open={mobileHistory} aria-label={t.historyLabel}>
          <div className="rail-top">
            <div className="sidebar-top-row">
              <a className="brand brand-plate" href={homeHref} aria-label={t.homeAria}>
                <img src="/brand/boopay-lime-dark-transparent.svg" width={132} height={28} alt="Boopay" />
              </a>
              <button type="button" className={styles.closeHistory} aria-label={t.closeHistory}
                onClick={() => setMobileHistory(false)}><X size={20} aria-hidden="true" /></button>
            </div>
            <button className="new-care" type="button" disabled={pending || quotePending !== null}
              onClick={() => openConversation(newConversation(nextId.current++, t.newConversationTitle))}>
              <span className="new-care-icon"><Plus size={16} aria-hidden="true" /></span> {t.newConversation}
            </button>
          </div>
          <div className="sidebar-history-container">
            <div className="sidebar-history-header"><h2 className="eyebrow rail-eyebrow">{t.conversationsHeading}</h2></div>
            <div className="sidebar-history-list">
              {activeInSidebar && <p className="sidebar-conv-item is-active">{conversationTitle(turns, searchMessage, chatMessage, t.viewOffers)}</p>}
              {conversations.filter(item => item.id !== conversationId).map(item => (
                <button className="sidebar-conv-item" key={item.id} type="button" disabled={pending || quotePending !== null}
                  onClick={() => openConversation(item)}><MessageSquare size={15} aria-hidden="true" /> {item.title}</button>
              ))}
              {!conversations.length && !activeInSidebar && <p className="history-empty">{t.noConversations}</p>}
            </div>
          </div>
          <div className="rail-bottom">
            <div className={styles.langRow}>
              <LocaleSwitcher locale={locale} path="/app" variant="app" />
            </div>
            <a className="rail-suggestions" href={cadastroHref} title={buyerProfile?.email}>{accountLabel}</a>
            <button type="button" className="rail-suggestions" onClick={reopenSuggestions}>
              <Zap size={16} aria-hidden="true" /> {t.startBtn}
            </button>
          </div>
        </aside>
        {mobileHistory && <button type="button" className={styles.historyBackdrop} tabIndex={-1}
          aria-label={t.closeHistory} onClick={() => setMobileHistory(false)} />}
        <section className="chat-shell" aria-label={t.chatRegionAria}>
          <header className="chat-header">
            <button type="button" className="sidebar-toggle-header-btn" aria-controls="purchase-history"
              aria-expanded={desktopHistory} aria-label={t.toggleSidebar} onClick={() => setDesktopHistory(value => !value)}>
              {desktopHistory ? <PanelLeftClose size={18} aria-hidden="true" /> : <PanelLeftOpen size={18} aria-hidden="true" />}
            </button>
            <button type="button" className="icon-button icon-btn mobile-menu" aria-controls="purchase-history"
              aria-expanded={mobileHistory} aria-label={t.openConversations} onClick={() => setMobileHistory(value => !value)}>
              <Menu size={20} aria-hidden="true" />
            </button>
            <div className="chat-heading"><div><h1>{t.chatHeading}</h1></div></div>
            <div className="header-actions">
              <button type="button" className="icon-button icon-btn desktop-cart-toggle" aria-expanded={showCartPanel}
                aria-controls="cart-panel" aria-label={t.toggleBagPanel} onClick={() => setShowCartPanel(open => !open)}>
                <ShoppingBag size={20} aria-hidden="true" />
                {bagQuantity > 0 && <span className="kit-badge" aria-hidden="true">{bagQuantity}</span>}
              </button>
              <button type="button" className="icon-button icon-btn mobile-kit-btn" aria-label={`${t.bagLabel} (${bagQuantity})`} onClick={revealBag}>
                <ShoppingBag size={20} aria-hidden="true" />
                {bagQuantity > 0 && <span className="kit-badge" aria-hidden="true">{bagQuantity}</span>}
              </button>
            </div>
          </header>
          <div ref={transcript} className="chat-scroll" tabIndex={0} role="region" aria-label={t.messagesRegionAria}
            onFocus={event => {
              if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement ||
                event.target instanceof HTMLTextAreaElement) voice.current?.disable();
            }}>
              {showSuggestions && <section className="welcome" aria-labelledby="welcome-title">
                <div className="welcome-heading">
                  <h2 id="welcome-title">{t.welcomeTitle}</h2>
                  <button className="onboarding-close" type="button" aria-label={t.closeSuggestions} onClick={() => {
                    setShowSuggestions(false);
                    composer.current?.focus({ preventScroll: true });
                  }}><X size={20} aria-hidden="true" /></button>
                </div>
                <p className="welcome-lede">{t.welcomeLede}</p>
                <div className="shopping-goals" id="onboard-goals">
                  {t.suggestions.map(suggestion => <button className="shopping-goal" type="button" key={suggestion.query} disabled={pending}
                    onClick={() => void search({ query: suggestion.query }, 1)}>
                    <img src={'/products/' + suggestion.image + '.png'} width={48} height={48} alt="" />
                    <span>{suggestion.title}</span><ArrowRight size={16} aria-hidden="true" />
                  </button>)}
                </div>
              </section>}
            <div className="thread">
              {!showSuggestions && submitted === null && turns.length === 0 && !chatMessage && !chatNotice && <button type="button" className="button button-secondary"
                onClick={reopenSuggestions}>{t.seeSuggestions}</button>}
              {turns.map((turn, index) => renderTurn(turn, 'before-' + index))}

              {submitted !== null && (
                <section ref={latestSearch} className={styles.turn} aria-label={t.resultsRegionAria}>
                  <div className="message msg-user"><p className="user-bubble">{searchMessage || t.viewOffers}</p></div>
                  <div className="message msg-assistant">
                    <Ghost />
                    <div className="assistant-body">
                      <div className="assistant-meta"><strong>{t.assistantName}</strong></div>
                      {error ? <p role="alert">{error}</p> : (
                        <p role="status" className={styles.muted}>
                          {pending ? t.consultingStores : searchAnswer ? renderInlineBold(searchAnswer) :
                            (results.length ? t.offersFoundDefault : t.noProductsFound)}
                        </p>
                      )}
                    {results.length > 0 && <ul className={'product-rail ' + styles.offers} tabIndex={0} aria-label={t.offersListAria}
                      onDragStart={event => event.preventDefault()}
                      onMouseDown={event => {
                        if (event.button !== 0) return;
                        if ((event.target as HTMLElement).closest('button, a, input, textarea, select, label')) return;
                        railDrag.current = {
                          active: true, moved: false, startX: event.clientX, scrollLeft: event.currentTarget.scrollLeft
                        };
                      }}
                      onMouseMove={event => {
                        const drag = railDrag.current;
                        if (!drag.active) return;
                        const delta = event.clientX - drag.startX;
                        if (Math.abs(delta) > 4) {
                          drag.moved = true;
                          event.currentTarget.classList.add('is-dragging');
                        }
                        if (drag.moved) {
                          event.preventDefault();
                          event.currentTarget.scrollLeft = drag.scrollLeft - delta;
                        }
                      }}
                      onMouseUp={event => {
                        railDrag.current.active = false;
                        event.currentTarget.classList.remove('is-dragging');
                      }}
                      onMouseLeave={event => {
                        railDrag.current.active = false;
                        event.currentTarget.classList.remove('is-dragging');
                      }}
                      onClickCapture={event => {
                        if (railDrag.current.moved) {
                          railDrag.current.moved = false;
                          event.preventDefault();
                          event.stopPropagation();
                        }
                      }}>
                      {results.map(offer => {
                        const key = offerKey(offer);
                        const expanded = selected === key;
                        const added = bag.some(item => offerKey(item) === key);
                        return (
                          <li key={key}>
                            <article className={'product-card ' + styles.offer}>
                              <ProductPhoto url={offer.imageUrl} name={offer.name} />
                              <div className={styles.offerDescription}>
                                <p className="product-brand">{offer.seller}</p>
                                <h2 className="product-name">{offer.name}</h2>
                                {Object.entries(offer.attributes).map(([name, value]) => (
                                  <p className={styles.muted} key={name}>{name.replace(/^pa_/, '').replaceAll('_', ' ')} · {value}</p>
                                ))}
                              </div>
                              <div className="product-price-row">
                                <strong className="product-price">{reais.format(offer.priceCents / 100)}</strong>
                                {!offer.inStock && <span className={styles.muted}>{t.unavailable}</span>}
                              </div>
                              <div className={styles.actions}>
                                <button className="button button-secondary" type="button" aria-expanded={expanded} aria-label={`${t.askAboutPrefix}${offer.seller}: ${offer.name}`}
                                  onClick={() => setSelected(expanded ? null : key)}>
                                  {expanded ? t.closeQuestion : t.askStore}
                                </button>
                                <button className="product-add" type="button" disabled={quotePending !== null || (!offer.inStock && !added)}
                                  aria-label={(added ? t.removeFromBagAria : t.addToBagAria) + offer.name + ', ' + offer.seller}
                                  onClick={() => toggleOffer(offer)}>
                                  {added ? t.removeFromBag : t.addToBag}
                                </button>
                              </div>
                              {expanded && <OfferQuestion offerId={offer.offerId} scope="storefront" />}
                            </article>
                          </li>
                        );
                      })}
                    </ul>}
                    {hasMore && <button type="button" className="button button-secondary" disabled={pending}
                      onClick={() => void search(submitted, page + 1)}>{t.seeMoreOffers}</button>}
                    </div>
                  </div>
                </section>
              )}
              {afterSearchTurns.map((turn, index) => renderTurn(turn, 'after-' + index))}
              <div ref={latestMessage} className={styles.turn}>
                {chatMessage && <div className="message msg-user"><p className="user-bubble">{chatMessage}</p></div>}
                {chatNotice && <div className="message msg-assistant" role="status">
                  <Ghost />
                  <div className="assistant-body">
                    <div className="assistant-meta"><strong>{t.assistantName}</strong></div>
                    <p>{renderInlineBold(chatNotice)}</p>
                  </div>
                </div>}
                {orderHistory &&
                  <div className="message msg-assistant">
                    <Ghost />
                    <div className="assistant-body">
                      <div className="assistant-meta"><strong>{t.assistantName}</strong></div>
                      <OrderHistory orders={orderHistory} />
                    </div>
                  </div>}
              </div>
              {groups.size > 0 && (
                <section className={styles.bag} aria-labelledby="bag-title" id="buyer-bag" tabIndex={-1}>
                  <h2 id="bag-title">{t.yourBag}</h2>
                  {Array.from(groups, ([group, items], index) => {
                    const seller = items[0].seller;
                    const label = groupsBySeller.get(seller) === 1 ? seller : seller + t.storeBagPrefix + (index + 1);
                    const quote = quotes[group];
                    return <section className={styles.bagGroup} key={group} aria-label={t.bagSellerLabel + label}>
                      <h3>{label}</h3>
                      <ul>
                        {items.map(item => (
                          <li key={offerKey(item)}>
                            <span>{item.name}{item.sku ? ' · ' + item.sku : ''}{item.quantity > 1 ? ' · ' + item.quantity + t.unitPlural.trimEnd() : ''}</span>
                            <button type="button" disabled={quotePending !== null} onClick={() => toggleOffer(item)}
                              aria-label={t.removeFromSellerBag + item.name + ' (' + item.seller + ')'}>{t.removeFromBag}</button>
                          </li>
                        ))}
                      </ul>
                      <button className="button button-secondary" type="button" disabled={quotePending !== null} onClick={() => void review(group, items)}>
                        {quotePending === group ? t.checkingOffers : t.reviewBag}
                      </button>
                      {quote && (
                        <div className={styles.quote}>
                          <p role="status">
                            {t.subtotalPrefix}{quote.seller} {reais.format(quote.subtotalCents / 100)}.
                            {' '}{quote.deliveryQuoteAvailable
                              ? t.quoteDeliveryHint
                              : quote.externalCheckoutAvailable ? t.quoteExternalHint
                                : t.quotePendingHint}
                          </p>
                          {quote.deliveryQuoteAvailable && (
                            <DeliveryQuote key={quote.quoteId} quoteId={quote.quoteId} mode={quote.deliveryQuoteMode} protocol={quote.protocol}
                              onReviewChange={reviewId => setDeliveryReviews(previous => ({
                                ...previous, [group]: { quoteId: quote.quoteId, reviewId }
                              }))}
                              confirmRequest={confirmation?.group === group ? confirmation.request : 0}
                              command={deliveryCommand?.group === group ? deliveryCommand.command : undefined} />
                          )}
                          {quote.externalCheckoutAvailable && (
                            <button type="button" disabled={quotePending !== null}
                              onClick={() => void externalCheckout(group, quote)}>{t.continueOnStoreSite}</button>
                          )}
                        </div>
                      )}
                    </section>
                  })}
                  {quoteError && <p role="alert">{quoteError}</p>}
                </section>
              )}
            </div>
          </div>
          <footer className="composer-area">
            {voiceText && <p className={styles.voiceStatus} role="status">{voiceText}</p>}
            <form className={'composer ' + styles.composer} onSubmit={event => {
              event.preventDefault();
              if (dictating) voice.current?.stopDictation();
              void sendMessage(query);
            }}>
              <button className={'composer-icon' + (dictating ? ' is-listening' : '')} type="button" aria-pressed={dictating}
                aria-label={dictating ? t.stopDictation : t.dictateMessage}
                title={dictating ? t.stopDictation : t.dictateMessage} onClick={() => {
                  if (voice.current?.handsFree) voice.current.disableHandsFree();
                  voice.current?.toggleDictation(query);
                }}>
                {dictating ? <MicOff size={18} aria-hidden="true" /> : <Mic size={18} aria-hidden="true" />}
              </button>
              <button className={'composer-icon hands-free-btn' + (handsFree ? ' is-hands-free' : '')} type="button"
                aria-pressed={handsFree} aria-label={handsFree ? t.disableVoice : t.enableVoice}
                title={handsFree ? t.disableVoice : t.enableVoice} onClick={() => {
                  if (voice.current?.isDictating) voice.current.disable();
                  voice.current?.toggleHandsFree();
                }}><AudioLines size={18} aria-hidden="true" /></button>
              <textarea id="chat-prompt" ref={composer} aria-label={t.messagePlaceholder} rows={1} value={query} maxLength={200}
                onChange={event => setQuery(event.target.value)} placeholder={t.messagePlaceholder} onKeyDown={event => {
                  if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    event.currentTarget.form?.requestSubmit();
                  }
                }} />
              <button type="submit" className="send-button" disabled={pending || quotePending !== null || !query.trim()} aria-label={t.sendMessageAria}>
                <ArrowUp size={18} aria-hidden="true" />
              </button>
            </form>
          </footer>
        </section>
        <aside className="context" id="cart-panel" aria-label={t.cartAsideAria}>
          <div className="context-scroll">
            <section className="panel-card">
              <header className="panel-head"><h2>{t.yourBag}</h2><span className="panel-count">{bagQuantity}</span></header>
              {bagQuantity === 0 ? <div className="kit-empty">
                <span className="kit-empty-icon"><ShoppingBag size={40} strokeWidth={1.5} aria-hidden="true" /></span>
                <strong>{t.emptyBagTitle}</strong>
                <p>{t.emptyBagBody}</p>
                <button className="button button-primary" type="button" onClick={reopenSuggestions}>
                  {t.seeBuyingSuggestions} <ArrowRight size={14} aria-hidden="true" />
                </button>
              </div> : <>
                <ul className="kit-lines">
                  {bag.map(item => <li className="kit-line" key={offerKey(item)}>
                    <span className="kit-line-name">{item.name} · {item.quantity}{item.quantity === 1 ? ' ' + t.bagSingleUnit.replace('1 ', '') : t.bagUnits}</span>
                  </li>)}
                </ul>
                <button className="button button-primary" type="button" onClick={revealBag}>{t.reviewInChat}</button>
              </>}
            </section>
          </div>
        </aside>
      </div>
    </main>
  );
}
