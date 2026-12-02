'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Schibsted_Grotesk } from 'next/font/google';
import { HandsFreeVoice, type VoiceSnapshot } from './hands-free-voice';
import { confirmCheckoutPayment } from './checkout-confirm';
import { OfferQuestion } from './offer-question';
import {
  authHeaders,
  clearDemoAuth,
  loadDemoSession,
  loginDemoOperator,
} from './demo-auth';
import { DemoLoginLoading, DemoLoginScreen } from './demo-login';
import './demo-shell.css';

const grotesk = Schibsted_Grotesk({
  subsets: ['latin'],
  weight: ['400', '500', '700'],
  variable: '--font-grotesk',
});
import {
  AlertCircle,
  ArrowRight,
  ArrowUp,
  AudioLines,
  Bot,
  Check,
  ChevronRight,
  HelpCircle,
  History,
  Loader2,
  MapPin,
  Menu,
  MessageSquare,
  Mic,
  PanelLeftClose,
  PanelLeftOpen,
  MicOff,
  Package,
  Plus,
  Radio,
  RotateCcw,
  ShieldCheck,
  ShoppingBag,
  Square,
  Truck,
  Trash2,
  Volume2,
  X,
  Zap,
} from 'lucide-react';

export interface CatalogProduct {
  offerId?: string;
  id: string;
  sku: string;
  name: string;
  brand: string;
  category: string;
  priceCents: number;
  originalPriceCents?: number;
  stock: number;
  inStock: boolean;
  imageUrl: string;
  description: string;
  highlights: string[];
  attributes: Record<string, string>;
  geoScore: number;
  geoSignals: string[];
  whyRecommended: string;
  source: 'demo' | 'woocommerce' | 'shopify' | 'vtex';
}

export interface CatalogBundleItem {
  productId: string;
  name: string;
  brand: string;
  priceCents: number;
  qty: number;
  imageUrl: string;
  category: string;
}

export interface CatalogBundle {
  id: string;
  title: string;
  subtitle: string;
  goal: string;
  badge: string;
  discountPct: number;
  originalTotalCents: number;
  bundlePriceCents: number;
  items: CatalogBundleItem[];
  whyRecommended: string;
  source: 'demo' | 'ai_curated';
}

export interface QuoteLine {
  productId?: string;
  productRef?: string;
  sku?: string;
  name: string;
  brand: string;
  category: string;
  imageUrl: string;
  qty: number;
  priceCents?: number;
  unitPriceCents?: number;
  totalCents?: number;
  subtotalCents?: number;
  lineTotalCents?: number;
  discountCents?: number;
  bundleId?: string | null;
}

export interface CartSnapshot {
  conversationId: string;
  cartVersion: number;
  source: string;
  lines: QuoteLine[];
  subtotalCents: number;
  discountCents: number;
  shippingCents: number;
  totalCents: number;
  itemCount: number;
  quoteHash: string;
}

export interface CheckoutSessionView {
  id: string;
  conversationId: string;
  tenantId: string;
  protocol: 'chat' | 'acp' | 'ucp';
  surface: string;
  status: string;
  deliveryType: 'express' | 'standard' | 'pickup' | null;
  cep: string | null;
  paymentMethod: 'pix_sandbox' | 'card_sandbox' | 'google_pay_sandbox' | null;
  subtotalCents: number;
  discountCents: number;
  shippingCents: number;
  taxCents: number;
  totalCents: number;
  lines: QuoteLine[];
  quoteVersion: number;
  quoteHash: string;
  confirmedAt: string | null;
  orderId: string | null;
}

export interface OrderView {
  id: string;
  conversationId: string;
  checkoutSessionId: string;
  source: string;
  externalOrderId: string | null;
  protocol: string;
  surface: string;
  status: string;
  steps: Array<{
    code: string;
    label: string;
    description: string;
    done: boolean;
    current: boolean;
  }>;
  simulated: boolean;
  deliveryType: string;
  paymentMethod: string;
  paymentStatus: string;
  subtotalCents: number;
  discountCents: number;
  shippingCents: number;
  totalCents: number;
  lines: QuoteLine[];
  quoteHash: string;
  confirmedAt: string;
  createdAt: string;
}

export interface GeoAuditPayload {
  storeName: string;
  overallScore: number;
  eligibleCount: number;
  totalCount: number;
  protocols: string[];
  highlights: string[];
}

export interface ChatTurnMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
  streaming?: boolean;
  toolBanner?: string | null;
  error?: string | null;
  retryPrompt?: string;
  products?: CatalogProduct[];
  kit?: CatalogBundle | null;
  cartWidget?: CartSnapshot | null;
  checkoutWidget?: CheckoutSessionView | null;
  orderWidget?: OrderView | null;
  geoAudit?: GeoAuditPayload | null;
}

type DialogType =
  | null
  | 'menu'
  | 'kit'
  | 'product'
  | 'checkout'
  | 'profile'
  | 'help'
  | 'voice'
  | 'new';

type PaymentMethodType =
  | 'stripe'
  | 'pix_sandbox'
  | 'card_sandbox'
  | 'google_pay_sandbox'
  | 'apple_pay'
  | 'google_pay'
  | 'samsung_pay';

type StoreConnectorId = 'demo';
const storeSource: StoreConnectorId = 'demo';

const shoppingGoals = [
  { title: 'Corrida e academia', image: 'pulse-runner', prompt: 'Quero montar um kit de corrida de rua e academia' },
  { title: 'Viagem e trabalho', image: 'commuter-backpack', prompt: 'Preciso de um kit para viagem e rotina híbrida' },
  { title: 'Home office', image: 'mech-keyboard', prompt: 'Me recomende um kit para meu setup home office' },
  { title: 'Presentes', image: 'coffee-kit', prompt: 'Quero ver presentes e kits especiais com desconto' },
];

function formatBRL(cents: number): string {
  const safe = Number.isFinite(cents) ? cents : 0;
  return (safe / 100).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  });
}

function renderFormattedLine(line: string): React.ReactNode[] {
  const parts = line.split(/(\*\*[^*]+\*\*|~~[^~]+~~|`[^`]+`)/g);
  return parts.map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return <strong key={i}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('~~') && part.endsWith('~~')) {
      return <del key={i}>{part.slice(2, -2)}</del>;
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return <code key={i}>{part.slice(1, -1)}</code>;
    }
    return <React.Fragment key={i}>{part}</React.Fragment>;
  });
}

function makeClientKey(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function formatCheckoutErrorCopy(rawError?: string | null): string {
  const code = (rawError || '').trim();
  if (!code) {
    return 'Não foi possível concluir o pedido agora. Revise os dados e tente novamente.';
  }
  switch (code) {
    case 'explicit_human_confirmation_required':
      return 'Por segurança, marque a caixa de confirmação explícita antes de autorizar o pagamento.';
    case 'stale_quote':
      return 'A cotação da sacola foi atualizada. Abra a revisão novamente para conferir o novo total.';
    case 'empty_cart':
      return 'Sua sacola está vazia. Adicione um item ou combo antes de avançar para o pagamento.';
    case 'checkout_requires_information':
      return 'Confirme a opção de entrega e selecione o meio de pagamento antes de concluir.';
    case 'stripe_not_initialized':
      return 'O pagamento ainda não foi iniciado. Confira o e-mail e tente novamente.';
    case 'internal_error':
      return 'Não foi possível validar a sessão de checkout no servidor. Feche e reabra a revisão para atualizar a cotação.';
    default:
      return code;
  }
}

export default function BoopayConversationalCheckoutPage() {
  const [showCartPanel, setShowCartPanel] = useState(false);
  const [isSidebarOpen, setIsSidebarOpen] = useState<boolean>(true);
  const [conversations, setConversations] = useState<Array<{
    id: string;
    title: string;
    updatedAt: string;
    preview: string;
    itemCount: number;
    totalCents: number;
  }>>([]);
  const [activeConvId, setActiveConvId] = useState<string>('');
  const [authReady, setAuthReady] = useState(false);
  const [operatorToken, setOperatorToken] = useState<string | null>(null);
  const [operatorEmail, setOperatorEmail] = useState('');
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loginBusy, setLoginBusy] = useState(false);
  const [voiceSnap, setVoiceSnap] = useState<VoiceSnapshot>({
    available: false,
    ttsAvailable: false,
    handsFree: false,
    dictating: false,
    listening: false,
    speaking: false,
    error: '',
  });
  const voiceRef = useRef<HandsFreeVoice | null>(null);
  const composerTextRef = useRef('');
  const sendMessageRef = useRef<(text: string, cepOverride?: string) => Promise<string>>(async () => '');
  const streamingRef = useRef(false);
  const pendingVoiceRef = useRef('');
  const storeId = storeSource;
  const [conversationId, setConversationId] = useState<string>('');
  const [cdpConsent, setCdpConsent] = useState({ profiling: false, analytics: false, marketing: false });
  const [cdpObservationToken, setCdpObservationToken] = useState<string | null>(null);
  const [cdpConsentSaving, setCdpConsentSaving] = useState(false);
  const [cdpConsentError, setCdpConsentError] = useState<string | null>(null);
  const [cart, setCart] = useState<CartSnapshot | null>(null);
  const [checkoutSession, setCheckoutSession] = useState<CheckoutSessionView | null>(null);
  const [latestOrder, setLatestOrder] = useState<OrderView | null>(null);
  const [messages, setMessages] = useState<ChatTurnMessage[]>([]);
  const [composerText, setComposerText] = useState<string>('');
  const [isStreaming, setIsStreaming] = useState<boolean>(false);
  const [isMutatingCart, setIsMutatingCart] = useState<boolean>(false);
  const [activeDialog, setActiveDialog] = useState<DialogType>(null);
  const [selectedProduct, setSelectedProduct] = useState<CatalogProduct | null>(null);

  // Buyer profile & checkout form state
  const [postalCode, setPostalCode] = useState('');
  const [addressLine, setAddressLine] = useState('');
  const [addressNumber, setAddressNumber] = useState('');
  const [district, setDistrict] = useState('');
  const [city, setCity] = useState('');
  const [stateCode, setStateCode] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [deliveryMethod, setDeliveryMethod] = useState<'express' | 'standard' | 'pickup'>('express');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethodType>('stripe');
  const [demoPayment, setDemoPayment] = useState<{ cards: { brand: string; last4: string }[]; stripeSetupEnabled: boolean } | null>(null);
  const [selectedDemoCard, setSelectedDemoCard] = useState(0);
  const [pixVisible, setPixVisible] = useState(false);
  const [setupLink, setSetupLink] = useState('');
  const [setupPending, setSetupPending] = useState(false);
  const checkoutPanel = useRef<HTMLElement>(null);
  const [customerEmail, setCustomerEmail] = useState('');
  const [checkoutStep, setCheckoutStep] = useState<'delivery' | 'payment' | 'review'>('delivery');
  const [explicitHumanCheck, setExplicitHumanCheck] = useState<boolean>(false);
  const [checkoutLoading, setCheckoutLoading] = useState<boolean>(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [cartError, setCartError] = useState<string | null>(null);
  const [cepLoading, setCepLoading] = useState<boolean>(false);
  const [cepError, setCepError] = useState<string | null>(null);
  const [onboardOpen, setOnboardOpen] = useState(true);

  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const followingLatest = useRef(true);
  const composerInputRef = useRef<HTMLTextAreaElement | null>(null);
  const cartMutationQueueRef = useRef<Promise<unknown>>(Promise.resolve());
  const sessionPromiseRef = useRef<Promise<string> | null>(null);

  const scrollToBottom = useCallback(() => {
    requestAnimationFrame(() => {
      if (chatScrollRef.current && followingLatest.current) {
        chatScrollRef.current.scrollTo({
          top: chatScrollRef.current.scrollHeight,
          behavior: 'instant',
        });
      }
    });
  }, []);

  const deliverVoiceTurn = useCallback((text: string) => {
    void sendMessageRef.current(text);
  }, []);

  const messagesRef = useRef<ChatTurnMessage[]>([]);

  useEffect(() => {
    const voice = new HandsFreeVoice({
      onSnapshot: setVoiceSnap,
      onInterim: setComposerText,
      onSend: (text) => {
        setComposerText('');
        if (streamingRef.current) {
          pendingVoiceRef.current = text;
          return;
        }
        deliverVoiceTurn(text);
      },
    });
    voiceRef.current = voice;
    setVoiceSnap(voice.snapshot());
    return () => {
      voice.destroy();
      voiceRef.current = null;
    };
  }, [deliverVoiceTurn]);

  useEffect(() => {
    streamingRef.current = isStreaming;
    if (isStreaming || !pendingVoiceRef.current) return;
    const text = pendingVoiceRef.current;
    pendingVoiceRef.current = '';
    deliverVoiceTurn(text);
  }, [deliverVoiceTurn, isStreaming]);

  useEffect(() => {
    composerTextRef.current = composerText;
  }, [composerText]);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  const toggleHandsFree = useCallback(() => {
    const voice = voiceRef.current;
    if (!voice) return;
    if (activeDialog === 'voice') setActiveDialog(null);
    const active = voice.toggleHandsFree();
    if (active) {
      const lastAssistant = [...messagesRef.current].reverse().find((m) => m.role === 'assistant');
      if (lastAssistant?.content.trim() && !streamingRef.current) {
        voice.speak(lastAssistant.content);
      } else {
        voice.speak('Modo de voz ativado. Como posso ajudar você hoje?');
      }
    }
  }, [activeDialog]);

  const toggleDictation = useCallback(() => {
    const voice = voiceRef.current;
    if (!voice) return;
    if (activeDialog === 'voice') setActiveDialog(null);
    if (voice.handsFree) voice.disableHandsFree();
    voice.toggleDictation(composerTextRef.current);
  }, [activeDialog]);

  const startDictationFromModal = useCallback(() => {
    setActiveDialog(null);
    voiceRef.current?.startDictation(composerTextRef.current);
  }, []);

  const speakMessage = useCallback((text: string) => {
    const voice = voiceRef.current;
    if (!voice?.ttsAvailable) return;
    if (voice.isSpeaking) voice.stopSpeaking();
    else voice.speak(text);
  }, []);


  // Atalho global Ctrl+B / Cmd+B para alternar barra lateral
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        setIsSidebarOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.has('billing')) {
      params.delete('billing');
      const next = `${window.location.pathname}${params.toString() ? `?${params}` : ''}${window.location.hash}`;
      window.history.replaceState({}, '', next);
    }
    let cancelled = false;
    void loadDemoSession().then((session) => {
      if (cancelled) return;
      if (session) {
        setOperatorToken(session.token);
        setOperatorEmail(session.email);
      }
      setAuthReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const ensureSession = useCallback(
    async (forceNew = false, targetStoreId: StoreConnectorId = storeId): Promise<string> => {
      if (!forceNew && conversationId) {
        return conversationId;
      }
      if (!forceNew && sessionPromiseRef.current) {
        return sessionPromiseRef.current;
      }

      const promise = (async () => {
        const storedId =
          !forceNew && typeof window !== 'undefined'
            ? window.localStorage.getItem('boopay_conversation_id')
            : null;

        let sessionData: { conversationId: string; cart?: CartSnapshot | null } | null = null;
        const requestSession = (id?: string) => fetch('/api/conversations', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...authHeaders(operatorToken),
          },
          body: JSON.stringify({
            conversationId: id,
            storeSource: targetStoreId,
            cep: postalCode,
          }),
        });
        let sessionRes = await requestSession(storedId || undefined);
        if (storedId && sessionRes.status === 404) sessionRes = await requestSession();
        if (!sessionRes.ok) {
          throw new Error(`session_http_${sessionRes.status}`);
        }
        sessionData = await sessionRes.json();
        if (!sessionData?.conversationId) {
          throw new Error('session_missing_conversation');
        }
        setConversationId(sessionData.conversationId);
        setCart(sessionData.cart || null);

        if (typeof window !== 'undefined') {
          window.localStorage.setItem('boopay_conversation_id', sessionData.conversationId);
          const consentKey = `boopay_cdp_${sessionData.conversationId}`;
          let observationToken: string | null = null;
          let storedConsent = { profiling: false, analytics: false, marketing: false };
          try {
            observationToken = window.sessionStorage.getItem(`${consentKey}_token`);
            if (observationToken) {
              storedConsent = {
                profiling: window.sessionStorage.getItem(`${consentKey}_profiling`) === 'true',
                analytics: window.sessionStorage.getItem(`${consentKey}_analytics`) === 'true',
                marketing: window.sessionStorage.getItem(`${consentKey}_marketing`) === 'true',
              };
            }
          } catch {
            setCdpConsentError('Não foi possível restaurar as escolhas de privacidade desta aba.');
          }
          setCdpObservationToken(observationToken);
          setCdpConsent(storedConsent);
        } else {
          setCdpObservationToken(null);
          setCdpConsent({ profiling: false, analytics: false, marketing: false });
        }

        if (forceNew) {
          setOnboardOpen(true);
          setMessages([]);
          setCheckoutSession(null);
          setLatestOrder(null);
        }

        return String(sessionData.conversationId);
      })();

      sessionPromiseRef.current = promise;
      try {
        return await promise;
      } finally {
        sessionPromiseRef.current = null;
      }
    },
    [conversationId, operatorToken, postalCode, storeId]
  );

  const saveCdpConsent = useCallback(async (next: typeof cdpConsent) => {
    setCdpConsentSaving(true);
    setCdpConsentError(null);
    try {
      const activeConvId = await ensureSession(false, storeId);
      const response = await fetch(`/api/conversations/${encodeURIComponent(activeConvId)}/consent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(next),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const result = await response.json() as {
        observationToken: string | null;
        consent: typeof cdpConsent;
      };
      setCdpConsent(result.consent);
      setCdpObservationToken(result.observationToken);
      const consentKey = `boopay_cdp_${activeConvId}`;
      try {
        if (result.observationToken) {
          window.sessionStorage.setItem(`${consentKey}_token`, result.observationToken);
          window.sessionStorage.setItem(`${consentKey}_profiling`, String(result.consent.profiling));
          window.sessionStorage.setItem(`${consentKey}_analytics`, String(result.consent.analytics));
          window.sessionStorage.setItem(`${consentKey}_marketing`, String(result.consent.marketing));
        } else {
          window.sessionStorage.removeItem(`${consentKey}_token`);
          window.sessionStorage.removeItem(`${consentKey}_profiling`);
          window.sessionStorage.removeItem(`${consentKey}_analytics`);
          window.sessionStorage.removeItem(`${consentKey}_marketing`);
        }
      } catch {
        setCdpConsentError('Escolha registrada, mas não será mantida nesta aba após recarregar.');
      }
    } catch {
      setCdpConsentError('Não foi possível registrar sua escolha de privacidade.');
    } finally {
      setCdpConsentSaving(false);
    }
  }, [ensureSession, storeId]);

  useEffect(() => {
    if (!operatorToken) return;
    void ensureSession(false, storeId).catch(() => {});
  }, [ensureSession, operatorToken, storeId]);

  // Sequential Cart Mutation Queue
  const enqueueCartMutation = useCallback(
    (
      action: 'add' | 'set_qty' | 'remove' | 'clear' | 'add_bundle',
      payload: { productRef?: string; qty?: number; bundleId?: string }
    ) => {
      setIsMutatingCart(true);
      setCartError(null);
      cartMutationQueueRef.current = cartMutationQueueRef.current
        .then(async () => {
          const activeConvId = await ensureSession(false, storeId);
          const res = await fetch('/api/cart', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              conversationId: activeConvId,
              requestId: makeClientKey(`cart-${action}`),
              action,
              ...payload,
            }),
          });
          if (!res.ok) {
            setCartError(
              'Não foi possível sincronizar a sacola com o servidor. Os valores anteriores foram mantidos — tente novamente.'
            );
            return;
          }
          const updatedCart: CartSnapshot = await res.json();
          setCart(updatedCart);
        })
        .catch((err) => {
          console.error('Falha ao atualizar sacola:', err);
          setCartError(
            'Falha de conexão ao atualizar a sacola. Verifique sua rede e tente novamente.'
          );
        })
        .finally(() => {
          setIsMutatingCart(false);
        });
    },
    [ensureSession, storeId]
  );

  // Send message to Conversational Agent (SSE streaming via POST /api/chat/stream)
  const sendMessage = useCallback(
    async (rawText: string, cepOverride?: string) => {
      const text = rawText.trim();
      if (!text || isStreaming) return '';
      let spoken = '';
      let receivedSignal = false;

      const userTurnId = makeClientKey('user-msg');
      const assistantTurnId = makeClientKey('assistant-msg');
      const nowIso = new Date().toISOString();

      setOnboardOpen(false);
      setComposerText('');
      setIsStreaming(true);
      followingLatest.current = true;

      setMessages((prev) => [
        ...prev,
        {
          id: userTurnId,
          role: 'user',
          content: text,
          createdAt: nowIso,
        },
        {
          id: assistantTurnId,
          role: 'assistant',
          content: '',
          createdAt: nowIso,
          streaming: true,
          toolBanner: 'Consultando catálogo e cotações em tempo real...',
          error: null,
          retryPrompt: text,
        },
      ]);
      scrollToBottom();

      try {
        const activeConvId = await ensureSession(false, storeId);
        const response = await fetch('/api/chat/stream', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(cdpObservationToken ? { 'X-Boopay-Session': cdpObservationToken } : {}),
          },
          body: JSON.stringify({
            conversationId: activeConvId,
            requestId: makeClientKey('turn'),
            message: text,
            storeSource: storeId,
            cep: cepOverride ?? postalCode,
          }),
        });

        if (!response.ok || !response.body) {
          throw new Error(`HTTP ${response.status}`);
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          const blocks = buffer.split('\n\n');
          buffer = blocks.pop() || '';

          for (const block of blocks) {
            const lines = block.split('\n');
            let eventType = 'message';
            let dataRaw = '';
            for (const line of lines) {
              if (line.startsWith('event:')) {
                eventType = line.slice(6).trim();
              } else if (line.startsWith('data:')) {
                dataRaw += line.slice(5).trim();
              }
            }
            if (!dataRaw) continue;
            let parsed: Record<string, unknown>;
            try {
              parsed = JSON.parse(dataRaw);
            } catch {
              continue;
            }

            if (eventType === 'tool-start') {
              const label = String(
                parsed.label || parsed.name || 'Sincronizando catálogo e preços...'
              );
              setMessages((prev) =>
                prev.map((m) => (m.id === assistantTurnId ? { ...m, toolBanner: label } : m))
              );
            } else if (eventType === 'tool-end') {
              setMessages((prev) =>
                prev.map((m) => (m.id === assistantTurnId ? { ...m, toolBanner: null } : m))
              );
            } else if (eventType === 'token') {
              const delta = String(parsed.texto || '');
              if (delta) receivedSignal = true;
              spoken += delta;
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantTurnId ? { ...m, content: m.content + delta } : m
                )
              );
              scrollToBottom();
            } else if (eventType === 'cart_updated') {
              const updatedCart = parsed.carrinho as CartSnapshot;
              if (updatedCart) {
                receivedSignal = true;
                setCart(updatedCart);
              }
            } else if (eventType === 'ui') {
              receivedSignal = true;
              const tipo = String(parsed.tipo || '');
              const dados = parsed.dados as Record<string, unknown>;

              if (tipo === 'product_list') {
                const items = (dados.items as CatalogProduct[]) || [];
                setMessages((prev) =>
                  prev.map((m) => (m.id === assistantTurnId ? { ...m, products: items } : m))
                );
              } else if (tipo === 'product_card') {
                const item = dados as unknown as CatalogProduct;
                setMessages((prev) =>
                  prev.map((m) =>
                    m.id === assistantTurnId
                      ? { ...m, products: [...(m.products || []), item] }
                      : m
                  )
                );
              } else if (tipo === 'kit_card') {
                const kit = dados as unknown as CatalogBundle;
                setMessages((prev) =>
                  prev.map((m) => (m.id === assistantTurnId ? { ...m, kit } : m))
                );
              } else if (tipo === 'cart') {
                const snap = dados as unknown as CartSnapshot;
                setCart(snap);
                setMessages((prev) =>
                  prev.map((m) => (m.id === assistantTurnId ? { ...m, cartWidget: snap } : m))
                );
              } else if (tipo === 'checkout') {
                const session = dados as unknown as CheckoutSessionView;
                setCheckoutSession(session);
                setMessages((prev) =>
                  prev.map((m) =>
                    m.id === assistantTurnId ? { ...m, checkoutWidget: session } : m
                  )
                );
              } else if (tipo === 'order_tracking') {
                const order = dados as unknown as OrderView;
                setLatestOrder(order);
                setMessages((prev) =>
                  prev.map((m) => (m.id === assistantTurnId ? { ...m, orderWidget: order } : m))
                );
              } else if (tipo === 'geo_audit') {
                const geoAudit = dados as unknown as GeoAuditPayload;
                setMessages((prev) =>
                  prev.map((m) => (m.id === assistantTurnId ? { ...m, geoAudit } : m))
                );
              }
              scrollToBottom();
            } else if (eventType === 'error') {
              receivedSignal = true;
              const streamErrCopy =
                typeof parsed.message === 'string' && parsed.message.trim()
                  ? parsed.message.trim()
                  : 'O motor conversacional encontrou uma instabilidade ao processar este turno.';
              const recoveryCopy =
                'Não foi possível concluir a resposta do assistente agora. Seus itens e a cotação da sacola permanecem preservados.';
              spoken = spoken || recoveryCopy;
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantTurnId
                    ? {
                        ...m,
                        streaming: false,
                        toolBanner: null,
                        content: m.content || recoveryCopy,
                        error: streamErrCopy,
                        retryPrompt: text,
                      }
                    : m
                )
              );
            } else if (eventType === 'done') {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantTurnId ? { ...m, streaming: false, toolBanner: null } : m
                )
              );
            }
          }
        }

        setMessages((prev) =>
          prev.map((m) => {
            if (m.id !== assistantTurnId) return m;
            if (!receivedSignal && !m.content && !m.error) {
              return {
                ...m,
                streaming: false,
                toolBanner: null,
                content:
                  'O atendimento não retornou novos itens neste turno. Você pode reenviar sua mensagem ou escolher uma sugestão abaixo.',
                error: 'Resposta vazia do servidor conversacional.',
                retryPrompt: text,
              };
            }
            return { ...m, streaming: false, toolBanner: null };
          })
        );
      } catch (err) {
        console.error('Erro no streaming do chat:', err);
        const fallback =
          'Não consegui conectar ao motor conversacional neste instante. Sua sacola e os preços cotados continuam salvos — tente reenviar sua mensagem.';
        spoken = spoken || fallback;
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantTurnId
              ? {
                  ...m,
                  streaming: false,
                  toolBanner: null,
                  content: m.content || fallback,
                  error:
                    err instanceof Error && err.message.startsWith('HTTP ')
                      ? `Serviço temporariamente indisponível (${err.message}).`
                      : 'Conexão interrompida durante o atendimento.',
                  retryPrompt: text,
                }
              : m
          )
        );
      } finally {
        setIsStreaming(false);
        scrollToBottom();
      }
      const reply = spoken || 'Pronto. Atualizei o atendimento.';
      if (voiceRef.current?.handsFree) voiceRef.current.speak(reply);
      return reply;
    },
    [cdpObservationToken, ensureSession, isStreaming, postalCode, scrollToBottom, storeId]
  );
  sendMessageRef.current = sendMessage;

  // CEP lookup via backend /api/cep/:cep
  const handleCepLookup = useCallback(async (rawCep: string) => {
    setPostalCode(rawCep);
    setCepError(null);
    const clean = rawCep.replace(/\D/g, '');
    if (clean.length !== 8) return;
    setCepLoading(true);
    try {
      const res = await fetch(`/api/cep/${clean}`);
      if (res.ok) {
        const data = await res.json();
        if (data.logradouro) setAddressLine(data.logradouro);
        if (data.bairro) setDistrict(data.bairro);
        if (data.cidade) setCity(data.cidade);
        if (data.estado) setStateCode(data.estado);
      } else {
        setCepError('Não foi possível consultar o CEP automaticamente. Você pode preencher o endereço manualmente.');
      }
    } catch {
      setCepError('Consulta de CEP indisponível no momento. Preencha os campos de endereço abaixo.');
    } finally {
      setCepLoading(false);
    }
  }, []);

  const openOnboarding = () => {
    setActiveDialog(null);
    setOnboardOpen(true);
    requestAnimationFrame(() => {
      const firstGoal = document.querySelector<HTMLButtonElement>('#onboard-goals button');
      firstGoal?.scrollIntoView({ block: 'center', behavior: 'instant' });
      firstGoal?.focus({ preventScroll: true });
    });
  };

  const loadDemoPayments = useCallback(async (id: string) => {
    if (!operatorToken) return null;
    try {
      const response = await fetch('/api/demo/checkout/' + encodeURIComponent(id) + '/payment-options', {
        headers: authHeaders(operatorToken), cache: 'no-store', signal: AbortSignal.timeout(11000)
      });
      return response.ok ? await response.json() as NonNullable<typeof demoPayment> : null;
    } catch {
      return null;
    }
  }, [operatorToken]);

  useEffect(() => {
    if (activeDialog === 'checkout') checkoutPanel.current?.scrollIntoView({ block: 'start', behavior: 'instant' });
  }, [activeDialog, checkoutStep]);

  async function prepareNewCard() {
    if (!checkoutSession || setupPending) return;
    setSetupPending(true);
    setCheckoutError(null);
    try {
      const response = await fetch('/api/demo/checkout/' + encodeURIComponent(checkoutSession.id) + '/card-setup', {
        method: 'POST', headers: authHeaders(operatorToken), signal: AbortSignal.timeout(11000)
      });
      if (!response.ok) throw new Error('setup_failed');
      const { url } = await response.json() as { url: string };
      const checkout = new URL(url);
      if (checkout.origin !== 'https://checkout.stripe.com') throw new Error('invalid_stripe_origin');
      setSetupLink(checkout.href);
    } catch {
      setCheckoutError('Não foi possível abrir o cadastro de cartão na Stripe. Tente novamente.');
    } finally {
      setSetupPending(false);
    }
  }

  const openInvisibleCheckout = useCallback(async () => {
    if (!cart || cart.lines.length === 0) return;
    setCheckoutError(null);
    setExplicitHumanCheck(false);
    setCheckoutStep('delivery');
    setCheckoutSession(null);
    setDemoPayment(null);
    setSelectedDemoCard(0);
    setSetupLink('');
    setPixVisible(false);
    setPaymentMethod('stripe');
    setActiveDialog('checkout');
    setCheckoutLoading(true);

    try {
      const activeConvId = await ensureSession(false, storeId);
      const res = await fetch('/api/checkout/sessions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(cdpObservationToken ? { 'X-Boopay-Session': cdpObservationToken } : {}),
        },
        body: JSON.stringify({
          conversationId: activeConvId,
          protocol: 'chat',
          surface: 'nextjs-chat',
        }),
      });
      if (res.ok) {
        const session: CheckoutSessionView = await res.json();
        setCheckoutSession(session);
        const options = await loadDemoPayments(session.id);
        setDemoPayment(options);
        if (options) setPaymentMethod('card_sandbox');
      } else {
        setCheckoutError(
          'Não foi possível iniciar a sessão de checkout. Confira se há itens na sacola e tente novamente.'
        );
      }
    } catch {
      setCheckoutError(
        'Falha de conexão ao abrir a revisão do pedido. Verifique sua rede e tente novamente.'
      );
    } finally {
      setCheckoutLoading(false);
    }
  }, [cart, cdpObservationToken, ensureSession, loadDemoPayments, storeId]);

  // Sync checkout step changes
  const syncCheckoutStep = useCallback(
    async (nextStep: 'delivery' | 'payment' | 'review') => {
      if (!checkoutSession) return;
      setCheckoutLoading(true);
      setCheckoutError(null);
      try {
        if (checkoutStep === 'delivery') {
          const res = await fetch(`/api/checkout/sessions/${checkoutSession.id}/delivery`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              deliveryType: deliveryMethod,
              cep: postalCode,
              address: {
                cep: postalCode,
                logradouro: addressLine,
                numero: addressNumber,
                bairro: district,
                cidade: city,
                estado: stateCode,
              },
            }),
          });
          if (!res.ok) {
            setCheckoutError(
              'Não foi possível salvar os dados de entrega e recalcular o frete. Confira o CEP e o endereço.'
            );
            return;
          }
          setCheckoutSession(await res.json());
        } else if (checkoutStep === 'payment') {
          const res = await fetch(`/api/checkout/sessions/${checkoutSession.id}/payment`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', ...authHeaders(operatorToken) },
            body: JSON.stringify({
              paymentMethod,
              paymentToken: `tok_boopay_${paymentMethod}`,
            }),
          });
          if (!res.ok) {
            setCheckoutError(
              'Não foi possível vincular o meio de pagamento selecionado à cotação atual. Tente novamente.'
            );
            return;
          }
          setCheckoutSession(await res.json());
        }
        setCheckoutStep(nextStep);
      } catch {
        setCheckoutError(
          'Falha de conexão ao sincronizar a cotação com o servidor. Tente novamente em instantes.'
        );
      } finally {
        setCheckoutLoading(false);
      }
    },
    [
      addressLine,
      addressNumber,
      checkoutSession,
      checkoutStep,
      operatorToken,
      city,
      deliveryMethod,
      district,
      paymentMethod,
      postalCode,
      stateCode,
    ]
  );

  // Confirm order with explicit human confirmation guard-rail
  const confirmInvisibleOrder = useCallback(async () => {
    if (!checkoutSession) return;
    if (!explicitHumanCheck) {
      setCheckoutError(
        'Por segurança, marque a caixa de confirmação explícita antes de autorizar o pagamento.'
      );
      return;
    }

    setCheckoutLoading(true);
    setCheckoutError(null);

    try {
      const result = await confirmCheckoutPayment({
        session: checkoutSession,
        paymentMethod,
        customerEmail,
        fetch,
        authorizationToken: operatorToken,
      });
      if (result.session) setCheckoutSession(result.session);
      if (!result.ok || !result.order) {
        setCheckoutError(formatCheckoutErrorCopy(result.error));
        return;
      }

      const confirmedOrder = result.order;
      setLatestOrder(confirmedOrder);
      setActiveDialog(null);

      const activeConvId = await ensureSession(false, storeId);
      const cartRes = await fetch(`/api/cart?conversationId=${encodeURIComponent(activeConvId)}`);
      if (cartRes.ok) {
        setCart(await cartRes.json());
      }

      const paymentStatus = confirmedOrder.paymentStatus;
      setMessages((prev) => [
        ...prev,
        {
          id: makeClientKey('order-confirmed'),
          role: 'assistant',
          content: paymentStatus === 'PAID_SANDBOX'
            ? `Pedido **${confirmedOrder.id}** registrado sem cobrança.`
            : paymentStatus === 'PAID_STRIPE'
              ? `Pagamento aprovado para o pedido **${confirmedOrder.id}**.`
              : `Pedido **${confirmedOrder.id}** registrado. Aguardando confirmação do pagamento.`,
          createdAt: new Date().toISOString(),
          orderWidget: confirmedOrder,
        },
      ]);
      scrollToBottom();
    } catch {
      setCheckoutError('Falha de rede ao confirmar o pedido.');
    } finally {
      setCheckoutLoading(false);
    }
  }, [
    checkoutSession,
    customerEmail,
    ensureSession,
    explicitHumanCheck,
    operatorToken,
    paymentMethod,
    scrollToBottom,
    storeId,
  ]);

  // Advance order stage
  const submitDemoLogin = useCallback(async (event: React.FormEvent) => {
    event.preventDefault();
    setLoginBusy(true);
    setLoginError(null);
    try {
      const session = await loginDemoOperator(loginEmail, loginPassword);
      setOperatorToken(session.token);
      setOperatorEmail(session.email);
      setLoginPassword('');
    } catch (err) {
      const code = err instanceof Error ? err.message : 'login_failed';
      setLoginError(
        code === 'demo_auth_disabled'
          ? 'O acesso está indisponível no momento.'
          : code === 'invalid_demo_credentials'
            ? 'E-mail ou senha inválidos.'
            : 'Não foi possível entrar. Confira e-mail, senha e tente de novo.'
      );
    } finally {
      setLoginBusy(false);
    }
  }, [loginEmail, loginPassword]);

  const logoutDemo = useCallback(() => {
    clearDemoAuth();
    setOperatorToken(null);
    setOperatorEmail('');
    setConversationId('');
    setCart(null);
    setCheckoutSession(null);
    setLatestOrder(null);
    setMessages([]);
    setOnboardOpen(true);
  }, []);

  const itemCount = cart?.itemCount || 0;

  if (!authReady) {
    return <DemoLoginLoading />;
  }

  if (!operatorToken) {
    return (
      <DemoLoginScreen
        email={loginEmail}
        password={loginPassword}
        busy={loginBusy}
        error={loginError}
        onEmailChange={setLoginEmail}
        onPasswordChange={setLoginPassword}
        onSubmit={submitDemoLogin}
      />
    );
  }

  return (
    <div className={`boopay-chat-page bp-shell ${grotesk.variable} ${activeDialog && activeDialog !== 'checkout' ? 'has-dialog' : ''}`}>
      <a className="skip-link" href="#chat-prompt">
        Ir para a conversa
      </a>

      <div className={`workspace app ${showCartPanel ? 'with-cart' : ''} ${isSidebarOpen ? '' : 'sidebar-collapsed'}`}>

        {/* ==================== COLUNA ESQUERDA: RAIL ==================== */}
        <aside
          className={`rail ${isSidebarOpen ? '' : 'is-collapsed'}`}
          aria-label="Navegação Boopay"
        >
          <div className="rail-top">
            <div className="sidebar-top-row">
              <a
                className="brand brand-plate"
                href="/"
                aria-label="Boopay, início"
              >
                <img
                  src="/brand/boopay-lime-dark-transparent.svg"
                  alt="Boopay"
                  width={132}
                  height={28}
                />
              </a>

            </div>

            <button
              className="new-care"
              type="button"
              onClick={() => {
                const newId = `conv-${Date.now()}`;
                const newConv = {
                  id: newId,
                  title: 'Nova conversa',
                  updatedAt: 'Agora',
                  preview: 'Agora',
                  itemCount: 0,
                  totalCents: 0,
                };
                setConversations((prev) => [newConv, ...prev]);
                setActiveConvId(newId);
                void ensureSession(true, storeId);
              }}
              title="Nova conversa"
            >
              <span className="new-care-icon"><Plus size={16} /></span>
              <span>Nova conversa</span>
            </button>
          </div>

          {/* LISTA DE CONVERSAS FEITAS (HISTÓRICO) */}
          <div className="sidebar-history-container">
            <div className="sidebar-history-header">
              <span className="eyebrow rail-eyebrow" style={{ margin: 0 }}>Conversas</span>
              <span className="geo-score-badge" style={{ fontSize: 10 }}>{conversations.length}</span>
            </div>

            <div className="sidebar-history-list" role="list">
              {conversations.length === 0 ? (
                <p className="history-empty">Nenhuma conversa ainda.</p>
              ) : (
                conversations.map((c) => {
                  const isActive = activeConvId === c.id;
                  return (
                    <div
                      key={c.id}
                      className={`sidebar-conv-item ${isActive ? 'is-active' : ''}`}
                      onClick={() => setActiveConvId(c.id)}
                      role="button"
                      tabIndex={0}
                    >
                      <MessageSquare size={15} className="sidebar-conv-icon" />
                      <div className="sidebar-conv-info">
                        <span className="sidebar-conv-title">{c.title}</span>
                        <span className="sidebar-conv-meta">
                          {c.itemCount > 0 ? `${c.itemCount} itens` : c.updatedAt} · {c.preview}
                        </span>
                      </div>
                      <button
                        type="button"
                        className="sidebar-conv-del"
                        title="Excluir conversa"
                        onClick={(e) => {
                          e.stopPropagation();
                          setConversations((prev) => prev.filter((item) => item.id !== c.id));
                        }}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          <div className="rail-bottom">
            <button type="button" className="rail-suggestions" onClick={openOnboarding}>
              <Zap size={16} /> Começar
            </button>
            <button
              className="profile rail-user"
              type="button"
              onClick={() => setActiveDialog('profile')}
            >
              <span className="avatar avatar-sm">
                {customerName
                  .split(/\s+/)
                  .filter(Boolean)
                  .slice(0, 2)
                  .map((part) => part[0]?.toUpperCase() ?? '')
                  .join('') || '·'}
              </span>
              <span className="rail-user-copy">
                <strong>{customerName || 'Seu perfil'}</strong>
                <small>
                  {postalCode
                    ? `CEP ${postalCode}${city ? ` · ${city}/${stateCode}` : ''}`
                    : 'Endereço não informado'}
                </small>
              </span>
              <ChevronRight size={16} className="rail-user-chev" />
            </button>

          </div>
        </aside>

        {/* ==================== COLUNA CENTRAL: CHAT SHELL ==================== */}
        <section className="chat-shell" aria-label="Conversa Boopay">
          <header className="chat-header">
            <button
              className="sidebar-toggle-header-btn"
              type="button"
              onClick={() => setIsSidebarOpen((prev) => !prev)}
              title={isSidebarOpen ? 'Recolher barra lateral (Ctrl+B)' : 'Abrir barra lateral (Ctrl+B)'}
              aria-label="Alternar barra lateral"
            >
              {isSidebarOpen ? <PanelLeftClose size={18} /> : <PanelLeftOpen size={18} />}
            </button>

            <button
              className="icon-button icon-btn mobile-menu"
              type="button"
              title="Abrir navegação"
              aria-label="Abrir navegação"
              onClick={() => setActiveDialog('menu')}
            >
              <Menu size={20} />
            </button>

            <div className="chat-heading">
              <div>
                <h1>Conversa</h1>
                <p>O preço é o da loja. O pedido só entra depois da confirmação.</p>
              </div>
            </div>

            <div className="header-actions">
              <button
                className="location delivery-pill"
                type="button"
                onClick={() => setActiveDialog('profile')}
                title="Entrega"
              >
                {postalCode
                  ? `CEP ${postalCode}${city ? ` · ${city}` : ''}`
                  : 'Informar CEP'}
              </button>

              <button
                className="icon-button icon-btn desktop-cart-toggle"
                type="button"
                aria-label="Alternar painel da sacola"
                aria-expanded={showCartPanel}
                aria-controls="cart-panel"
                onClick={() => setShowCartPanel(open => !open)}
              >
                <ShoppingBag size={20} />
                {itemCount > 0 && <span className="kit-badge">{itemCount}</span>}
              </button>
              <button
                className="icon-button icon-btn mobile-kit-btn"
                type="button"
                onClick={() => setActiveDialog('kit')}
                title="Abrir sua sacola"
                aria-label={`Abrir sua sacola, ${itemCount} itens`}
              >
                <ShoppingBag size={20} />
                {itemCount > 0 && <span className="kit-badge">{itemCount}</span>}
              </button>
            </div>
          </header>

          <main
            className="chat-scroll"
            ref={chatScrollRef}
            onScroll={event => {
              const { scrollHeight, clientHeight, scrollTop } = event.currentTarget;
              followingLatest.current = scrollHeight - clientHeight - scrollTop < 48;
            }}
            onKeyDown={event => {
              if (event.target !== event.currentTarget || (event.key !== 'Home' && event.key !== 'End')) return;
              event.preventDefault();
              const atEnd = event.key === 'End';
              followingLatest.current = atEnd;
              event.currentTarget.scrollTo({ top: atEnd ? event.currentTarget.scrollHeight : 0, behavior: 'instant' });
            }}
            tabIndex={0}
            aria-label="Histórico da conversa"
          >
            {onboardOpen && (
              <section className="welcome" aria-labelledby="welcome-title">
                <div className="welcome-heading">
                  <h2 id="welcome-title">O que você procura?</h2>
                  <button type="button" className="onboarding-close" aria-label="Fechar sugestões de compra"
                    title="Fechar sugestões de compra"
                    onClick={() => {
                      setOnboardOpen(false);
                      composerInputRef.current?.focus();
                    }}>
                    <X size={20} aria-hidden="true" />
                  </button>
                </div>
                <p className="welcome-lede">Escolha um tema para ver recomendações ou escreva sua mensagem.</p>
                <div className="shopping-goals" id="onboard-goals">
                  {shoppingGoals.map(goal => (
                    <button key={goal.image} type="button" className="shopping-goal"
                      disabled={isStreaming} onClick={() => void sendMessage(goal.prompt)}>
                      <img src={`/products/${goal.image}.png`} alt="" width={48} height={48} />
                      <span>{goal.title}</span>
                      <ArrowRight size={16} aria-hidden="true" />
                    </button>
                  ))}
                </div>

                <div className="trust-row">
                  <span className="trust-item"><ShieldCheck size={15} /> Preço e estoque consultados na loja</span>
                  <span className="trust-item"><Check size={15} /> Confirmação segura no chat</span>
                  <button
                    className="trust-item"
                    type="button"
                    onClick={() => setActiveDialog('help')}
                  >
                    <Zap size={15} /> Como funciona a compra
                  </button>
                </div>
              </section>
            )}

            <div className="thread" role="log" aria-label="Mensagens" aria-live="off">
              {messages.map((message) => (
                <article
                  key={message.id}
                  className={`message msg ${
                    message.role === 'user' ? 'user-message msg-user' : 'msg-assistant'
                  }`}
                  data-status={message.streaming ? 'streaming' : 'complete'}
                >
                  {message.role === 'user' ? (
                    <>
                      <div className="user-bubble">{message.content}</div>
                      <span className="msg-meta">Agora</span>
                    </>
                  ) : (
                    <>
                      <span className="agent-avatar" aria-hidden="true">
                        <img
                          src="/brand/boo-ghost.svg"
                          alt=""
                          width={34}
                          height={26}
                        />
                      </span>
                      <div className="assistant-body">
                        <div className="assistant-meta">
                          <strong>Assistente Boopay</strong>
                          <span>Agora</span>
                          {voiceSnap.ttsAvailable && message.content.trim() && !message.streaming && (
                            <button
                              type="button"
                              className="assistant-speak-btn"
                              onClick={() => speakMessage(message.content)}
                              aria-label={
                                voiceSnap.speaking ? 'Parar leitura em voz alta' : 'Ouvir resposta em voz alta'
                              }
                              title={
                                voiceSnap.speaking ? 'Parar leitura em voz alta' : 'Ouvir resposta em voz alta'
                              }
                            >
                              {voiceSnap.speaking ? <Square size={14} /> : <Volume2 size={14} />}
                            </button>
                          )}
                        </div>

                        <div className="assistant-content">
                          {message.toolBanner && (
                            <ul className="tool-list" aria-label="Atividades do agente">
                              <li>
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                                  <Loader2 size={13} className="spin" />
                                  <Zap size={13} />
                                  {message.toolBanner}
                                </span>
                              </li>
                            </ul>
                          )}

                          {message.streaming && !message.content && !message.toolBanner && (
                            <p style={{ margin: '0 0 6px', fontSize: 13, color: 'var(--muted)', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                              <Loader2 size={14} className="spin" /> Sincronizando resposta do assistente…
                            </p>
                          )}

                          {message.content && (
                            <div className="prose assistant-text">
                              {message.content.split('\n').map((line, idx) => (
                                <p key={idx}>{renderFormattedLine(line)}</p>
                              ))}
                            </div>
                          )}

                          {message.error && (
                            <div
                              className="input-error"
                              role="alert"
                              style={{
                                marginTop: message.content ? 10 : 0,
                                display: 'flex',
                                flexWrap: 'wrap',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                gap: 10,
                              }}
                            >
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                                <AlertCircle size={15} /> {message.error}
                              </span>
                              {message.retryPrompt && (
                                <button
                                  type="button"
                                  className="button button-secondary button-sm"
                                  disabled={isStreaming}
                                  onClick={() => void sendMessage(message.retryPrompt!)}
                                >
                                  <RotateCcw size={13} style={{ marginRight: 6 }} /> Tentar novamente
                                </button>
                              )}
                            </div>
                          )}

                          {/* Horizontal Product Rail */}
                          {message.products && message.products.length > 0 && (
                            <div className="product-rail">
                              {message.products.map((prod) => (
                                <article key={prod.id} className="product-card">
                                  <button
                                    className="product-media"
                                    type="button"
                                    onClick={() => {
                                      setSelectedProduct(prod);
                                      setActiveDialog('product');
                                    }}
                                  >
                                    <img
                                      src={prod.imageUrl}
                                      alt={prod.name}
                                      width={112}
                                      height={112}
                                    />
                                  </button>
                                  <span className="product-brand">
                                    {prod.brand} · {prod.category}
                                  </span>
                                  <h3 className="product-name">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setSelectedProduct(prod);
                                        setActiveDialog('product');
                                      }}
                                    >
                                      {prod.name}
                                    </button>
                                  </h3>
                                  <div className="product-price-row">
                                    <strong className="product-price">
                                      {formatBRL(prod.priceCents)}
                                    </strong>
                                  </div>
                                  <button
                                    className="product-add"
                                    type="button"
                                    onClick={() =>
                                      enqueueCartMutation('add', {
                                        productRef: prod.id,
                                        qty: 1,
                                      })
                                    }
                                  >
                                    + Adicionar
                                  </button>
                                </article>
                              ))}
                            </div>
                          )}

                          {/* Kit / Bundle Agent Widget */}
                          {message.kit && (
                            <section className="agent-widget kit-card">
                              <div className="agent-widget-head">
                                <div className="widget-kicker-row">
                                  <span className="widget-kicker">
                                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><Zap size={12} /> {message.kit.badge}</span>
                                  </span>
                                  <span className="geo-score-badge">
                                    -{message.kit.discountPct}% OFF
                                  </span>
                                </div>
                                <h3>{message.kit.title}</h3>
                                <p>{message.kit.subtitle}</p>
                              </div>

                              {message.kit.items && message.kit.items.length > 0 && (
                                <div className="product-rail">
                                  {message.kit.items.map((prod) => (
                                    <article key={prod.productId} className="product-card">
                                      <div className="product-media">
                                        <img
                                          src={prod.imageUrl}
                                          alt={prod.name}
                                          width={112}
                                          height={112}
                                        />
                                      </div>
                                      <span className="product-brand">{prod.brand}</span>
                                      <h3 className="product-name">
                                        <button type="button">{prod.name}</button>
                                      </h3>
                                      <div className="product-price-row">
                                        <strong className="product-price">
                                          {formatBRL(prod.priceCents)}
                                        </strong>
                                      </div>
                                    </article>
                                  ))}
                                </div>
                              )}

                              <div className="agent-widget-foot">
                                <div>
                                  <strong>{formatBRL(message.kit.bundlePriceCents)}</strong>
                                  {message.kit.originalTotalCents && (
                                    <small
                                      style={{
                                        marginLeft: 8,
                                        textDecoration: 'line-through',
                                        color: 'var(--muted)',
                                      }}
                                    >
                                      {formatBRL(message.kit.originalTotalCents)}
                                    </small>
                                  )}
                                </div>
                                <button
                                  className="button button-primary"
                                  type="button"
                                  onClick={() =>
                                    enqueueCartMutation('add_bundle', {
                                      bundleId: message.kit!.id,
                                    })
                                  }
                                >
                                  Adicionar combo à sacola +
                                </button>
                              </div>
                            </section>
                          )}

                          {/* Inline Checkout Session Widget */}
                          {message.checkoutWidget && (
                            <section className="agent-widget checkout-agent-widget">
                              <div className="agent-widget-head">
                                <div className="widget-kicker-row">
                                  <span className="widget-kicker">
                                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><ShieldCheck size={14} /> Compra Segura Boopay</span>
                                  </span>
                                  <span className="status-pill">
                                    Pronto para Revisão
                                  </span>
                                </div>
                                <h3>Cotação Pronta para Pagamento</h3>
                                <p>
                                  {(message.checkoutWidget.lines?.reduce((acc, l) => acc + l.qty, 0) || itemCount)} {(message.checkoutWidget.lines?.reduce((acc, l) => acc + l.qty, 0) || itemCount) === 1 ? 'item' : 'itens'} · Frete:{' '}
                                  <strong>
                                    {(message.checkoutWidget.shippingCents || 0) === 0
                                      ? 'Grátis'
                                      : formatBRL(message.checkoutWidget.shippingCents)}
                                  </strong>{' '}
                                  · Total:{' '}
                                  <strong>{formatBRL(message.checkoutWidget.totalCents)}</strong>
                                </p>
                              </div>
                              <div className="agent-widget-foot" style={{ flexWrap: 'wrap', gap: 10 }}>
                                <span style={{ fontSize: 12, color: 'var(--muted)' }}>
                                  Confirmação explícita obrigatória na etapa final
                                </span>
                                <button
                                  className="button button-primary"
                                  type="button"
                                  disabled={checkoutLoading || isMutatingCart}
                                  onClick={() => void openInvisibleCheckout()}
                                >
                                  {checkoutLoading
                                    ? 'Abrindo revisão…'
                                    : <>Revisar e pagar · {formatBRL(message.checkoutWidget.totalCents)} <ArrowRight size={16} style={{ marginLeft: 6 }} /></>}
                                </button>
                              </div>
                            </section>
                          )}

                          {/* Inline Order Tracking Widget */}
                          {message.orderWidget && (
                            <section className="agent-widget order-tracking-widget">
                              <div className="agent-widget-head">
                                <div className="widget-kicker-row">
                                  <span className="widget-kicker">
                                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Package size={15} /> Acompanhamento do pedido</span>
                                  </span>
                                  <span className="geo-score-badge">
                                    {message.orderWidget.status}
                                  </span>
                                </div>
                                <h3>
                                  Pedido {message.orderWidget.id} ·{' '}
                                  {formatBRL(message.orderWidget.totalCents)}
                                </h3>
                                <p>
                                  Código de rastreamento: {message.orderWidget.externalOrderId}
                                </p>
                              </div>

                              <ol className="tracking-events">
                                {message.orderWidget.steps.map((ev) => (
                                  <li
                                    key={ev.code}
                                    className={ev.done || ev.current ? 'complete' : ''}
                                  >
                                    <span>{ev.done ? <Check size={13} /> : ev.current ? <Truck size={13} /> : '•'}</span>
                                    <div>
                                      <strong>{ev.label}</strong>
                                      <small style={{ display: 'block' }}>
                                        {ev.description}
                                      </small>
                                    </div>
                                  </li>
                                ))}
                              </ol>

                            </section>
                          )}

                          {/* Inline Catalog Status Widget */}
                          {message.geoAudit && (
                            <section className="agent-widget">
                              <div className="agent-widget-head">
                                <div className="widget-kicker-row">
                                  <span className="widget-kicker">
                                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Bot size={15} /> Catálogo Boopay</span>
                                  </span>
                                  <span className="status-pill">
                                    Disponibilidade
                                  </span>
                                </div>
                                <h3>
                                  {message.geoAudit.eligibleCount} de{' '}
                                  {message.geoAudit.totalCount} produtos disponíveis
                                </h3>
                                <p>
                                  Disponibilidade consultada no catálogo.
                                </p>
                              </div>
                            </section>
                          )}
                        </div>
                      </div>
                    </>
                  )}
                </article>
              ))}
            {activeDialog === 'checkout' && (
              <section ref={checkoutPanel} className="checkout-inline" aria-label="Checkout na conversa" onFocus={event => {
                if (event.target instanceof HTMLInputElement) voiceRef.current?.disable();
              }}>
              <div className="checkout-widget">
                <div className="widget-head">
                  <div className="checkout-top">
                    <div>
                      <span className="widget-kicker">
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><ShieldCheck size={14} /> Ambiente Seguro Criptografado</span>
                      </span>
                      <h3>Finalização do pedido</h3>
                    </div>
                    <button type="button" className="onboarding-close" aria-label="Fechar checkout"
                    onClick={() => setActiveDialog(null)}><X size={18} /></button>
                  </div>

                  <div className="checkout-steps" aria-label="Etapas do checkout">
                    <div
                      className={`checkout-step ${
                        checkoutStep === 'delivery' ? 'is-active' : 'is-done'
                      }`}
                    >
                      <i>{checkoutStep === 'delivery' ? '1' : <Check size={12} />}</i>
                      <span>Entrega</span>
                    </div>
                    <span className="checkout-step-line" aria-hidden="true" />
                    <div
                      className={`checkout-step ${
                        checkoutStep === 'payment'
                          ? 'is-active'
                          : checkoutStep === 'review'
                          ? 'is-done'
                          : ''
                      }`}
                    >
                      <i>{checkoutStep === 'review' ? <Check size={12} /> : '2'}</i>
                      <span>Pagamento</span>
                    </div>
                    <span className="checkout-step-line" aria-hidden="true" />
                    <div
                      className={`checkout-step ${
                        checkoutStep === 'review' ? 'is-active' : ''
                      }`}
                    >
                      <i>3</i>
                      <span>Revisão</span>
                    </div>
                  </div>
                </div>

                <div className="checkout-body">
                  {checkoutError && (
                    <div className="input-error" role="alert"><AlertCircle size={15} style={{ marginRight: 6 }} /> {checkoutError}</div>
                  )}

                  {checkoutStep === 'delivery' && (
                    <>
                      <div className="checkout-section-title">
                        <h4>Como você quer receber?</h4>
                        <span>{itemCount} itens</span>
                      </div>

                      <div className="option-stack">
                        <label className="option-card">
                          <input
                            type="radio"
                            name="delivery"
                            checked={deliveryMethod === 'express'}
                            onChange={() => setDeliveryMethod('express')}
                          />
                          <span className="option-radio" />
                          <span className="option-copy">
                            <strong>Entrega Expressa Boopay (até 2h)</strong>
                            <small>Rastreio em tempo real na conversa</small>
                          </span>
                          <span className="option-price">R$ 18,90</span>
                        </label>

                        <label className="option-card">
                          <input
                            type="radio"
                            name="delivery"
                            checked={deliveryMethod === 'standard'}
                            onChange={() => setDeliveryMethod('standard')}
                          />
                          <span className="option-radio" />
                          <span className="option-copy">
                            <strong>Entrega Padrão (1–2 dias úteis)</strong>
                            <small>Grátis acima de R$ 299,00</small>
                          </span>
                          <span className="option-price">Grátis</span>
                        </label>

                        <label className="option-card">
                          <input
                            type="radio"
                            name="delivery"
                            checked={deliveryMethod === 'pickup'}
                            onChange={() => setDeliveryMethod('pickup')}
                          />
                          <span className="option-radio" />
                          <span className="option-copy">
                            <strong>Retirada Rápida no Hub Parceiro</strong>
                            <small>Pronto em 30 minutos</small>
                          </span>
                          <span className="option-price is-free">Grátis</span>
                        </label>
                      </div>

                      <div className="checkout-field-grid">
                        <label className="checkout-field">
                          CEP {cepLoading ? '(Buscando ViaCEP...)' : ''}
                          <input
                            value={postalCode}
                            onChange={(e) => void handleCepLookup(e.target.value)}
                            placeholder="00000-000"
                          />
                        </label>
                        <label className="checkout-field">
                          Bairro
                          <input
                            value={district}
                            onChange={(e) => setDistrict(e.target.value)}
                          />
                        </label>
                        <label className="checkout-field full">
                          Logradouro e número
                          <input
                            value={`${addressLine}, ${addressNumber}`}
                            onChange={(e) => setAddressLine(e.target.value)}
                          />
                        </label>
                        <label className="checkout-field">
                          Cidade
                          <input
                            value={city}
                            onChange={(e) => setCity(e.target.value)}
                          />
                        </label>
                        <label className="checkout-field">
                          UF
                          <input
                            value={stateCode}
                            onChange={(e) => setStateCode(e.target.value)}
                            maxLength={2}
                          />
                        </label>
                      </div>

                      {cepError && (
                        <p className="coupon-error-text" style={{ marginTop: 6 }}>
                          {cepError}
                        </p>
                      )}

                      <div className="checkout-actions">
                        <button
                          className="button button-primary"
                          type="button"
                          disabled={checkoutLoading}
                          onClick={() => void syncCheckoutStep('payment')}
                        >
                          {checkoutLoading
                            ? 'Calculando frete e cotação…'
                            : <>Continuar para Pagamento <ArrowRight size={16} style={{ marginLeft: 6 }} /></>}
                        </button>
                      </div>
                    </>
                  )}

                  {checkoutStep === 'payment' && (
                    <>
                      <div className="checkout-section-title">
                        <h4>Como você quer pagar?</h4>
                        <span>Ambiente Criptografado</span>
                      </div>

                      {demoPayment ? (
                        <div className="option-stack">
                          {demoPayment.cards.map((card, index) => (
                            <label className="option-card" key={card.brand + card.last4 + index}>
                              <input type="radio" name="payment" checked={paymentMethod === 'card_sandbox' && selectedDemoCard === index}
                                onChange={() => { setPaymentMethod('card_sandbox'); setSelectedDemoCard(index); setPixVisible(false); }} />
                              <span className="option-radio" />
                              <span className="option-copy"><strong>{card.brand.toUpperCase()} final {card.last4}</strong>
                                <small>Cartão de teste · sem cobrança</small></span>
                            </label>
                          ))}
                          <label className="option-card">
                            <input type="radio" name="payment" checked={paymentMethod === 'pix_sandbox'}
                              onChange={() => { setPaymentMethod('pix_sandbox'); setPixVisible(false); }} />
                            <span className="option-radio" />
                            <span className="option-copy"><strong>Pix</strong><small>Pagamento de demonstração</small></span>
                          </label>
                          {paymentMethod === 'pix_sandbox' && (pixVisible ? (
                            <div className="demo-pix" role="status">
                              <img src="/brand/wallets/pix-demonstracao.png" alt="QR Code Pix de demonstração" width={160} height={160} />
                              <p>QR Code de demonstração. A confirmação não movimenta dinheiro.</p>
                            </div>
                          ) : <button type="button" className="button button-secondary" onClick={() => setPixVisible(true)}>Gerar Pix</button>)}
                          {demoPayment.stripeSetupEnabled && <>
                            <button type="button" className="button button-secondary" disabled={setupPending}
                              onClick={() => void prepareNewCard()}>{setupPending ? 'Preparando Stripe…' : 'Cadastrar cartão de teste'}</button>
                            {setupLink && <>
                              <a className="button button-secondary" href={setupLink} target="_blank" rel="noopener noreferrer">Abrir cadastro na Stripe</a>
                              <button type="button" className="button button-secondary" onClick={async () => {
                                if (!checkoutSession) return;
                                const options = await loadDemoPayments(checkoutSession.id);
                                if (options) { setDemoPayment(options); setSelectedDemoCard(0); }
                              }}>Atualizar cartões</button>
                            </>}
                          </>}
                        </div>
                      ) : (
                        <label className="checkout-field" htmlFor="checkout-email">
                          E-mail para o Stripe
                          <input id="checkout-email" type="email" autoComplete="email" value={customerEmail}
                            onChange={event => setCustomerEmail(event.target.value)} />
                        </label>
                      )}

                      <div className="checkout-actions">
                        <button
                          className="button button-secondary"
                          type="button"
                          onClick={() => setCheckoutStep('delivery')}
                        >
                          Voltar
                        </button>
                        <button
                          className="button button-primary"
                          type="button"
                          disabled={checkoutLoading || (paymentMethod === 'pix_sandbox' && !pixVisible)}
                          onClick={() => void syncCheckoutStep('review')}
                        >
                          {checkoutLoading
                            ? 'Validando pagamento…'
                            : <>Ir para revisão <ArrowRight size={16} style={{ marginLeft: 6 }} /></>}
                        </button>
                      </div>
                    </>
                  )}

                  {checkoutStep === 'review' && (
                    <>
                      <div className="checkout-section-title">
                        <h4>Revise e autorize seu pedido</h4>
                        <span>{itemCount} itens</span>
                      </div>

                      <div className="review-box">
                        <div className="review-row">
                          <span>Subtotal da Compra</span>
                          <strong>{formatBRL(checkoutSession?.subtotalCents ?? 0)}</strong>
                        </div>
                        {(checkoutSession?.discountCents ?? 0) > 0 && (
                          <div className="review-row">
                            <span>Desconto do Combo</span>
                            <strong>− {formatBRL(checkoutSession?.discountCents ?? 0)}</strong>
                          </div>
                        )}
                        <div className="review-row">
                          <span>Frete ({deliveryMethod})</span>
                          <strong>
                            {(checkoutSession?.shippingCents || 0) === 0
                              ? 'Grátis'
                              : formatBRL(checkoutSession?.shippingCents || 0)}
                          </strong>
                        </div>
                        <div className="review-row">
                          <span>Forma de Pagamento</span>
                          <strong className="review-payment-display">
                            {paymentMethod === 'pix_sandbox' && (
                              <>
                                <img src="/brand/wallets/pix.svg" alt="Pix" width={42} height={18} />
                                <span>Pix</span>
                              </>
                            )}
                            {paymentMethod === 'apple_pay' && (
                              <>
                                <img src="/brand/wallets/apple-pay.svg" alt="Apple Pay" width={48} height={20} />
                                <span>Apple Pay</span>
                              </>
                            )}
                            {paymentMethod === 'google_pay' && (
                              <>
                                <img src="/brand/wallets/google-pay.svg" alt="Google Pay" width={52} height={20} />
                                <span>Google Pay</span>
                              </>
                            )}
                            {paymentMethod === 'samsung_pay' && (
                              <>
                                <img src="/brand/wallets/samsung-pay.svg" alt="Samsung Pay" width={64} height={20} />
                                <span>Samsung Pay</span>
                              </>
                            )}
                            {paymentMethod === 'stripe' && (
                              <span>Stripe</span>
                            )}
                            {paymentMethod === 'card_sandbox' && (
                              <>
                                <img src="/brand/wallets/visa.svg" alt="Visa" width={32} height={18} />
                                <span>Cartão</span>
                              </>
                            )}
                          </strong>
                        </div>
                        <div className="review-row total">
                          <span>Total a Pagar</span>
                          <strong>{formatBRL(checkoutSession?.totalCents ?? 0)}</strong>
                        </div>
                      </div>

                      <label
                        className="attachment-consent"
                        style={{
                          marginTop: 12,
                          padding: 12,
                          borderRadius: 12,
                          background: 'var(--green-soft)',
                          border: '1px solid var(--green)',
                          display: 'flex',
                          gap: 10,
                          alignItems: 'flex-start',
                          cursor: 'pointer',
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={explicitHumanCheck}
                          onChange={(e) => setExplicitHumanCheck(e.target.checked)}
                        />
                        <span>
                          <strong>Confirmação do Pedido:</strong> Confirmo que
                          revisei os itens, o endereço ({postalCode}) e autorizo o fechamento
                          do pedido no valor de{' '}
                          <strong>{formatBRL(checkoutSession?.totalCents ?? 0)}</strong>.
                        </span>
                      </label>

                      <div className="checkout-actions">
                        <button
                          className="button button-secondary"
                          type="button"
                          onClick={() => setCheckoutStep('payment')}
                        >
                          Voltar
                        </button>
                        <button
                          className="button button-primary"
                          type="button"
                          disabled={checkoutLoading}
                          onClick={() => void confirmInvisibleOrder()}
                        >
                          {checkoutLoading
                            ? 'Confirmando pagamento seguro…'
                            : <>{paymentMethod === 'stripe' ? `Confirmar e pagar ${formatBRL(checkoutSession?.totalCents ?? 0)}` : 'Confirmar sem cobrança'} <Check size={16} style={{ marginLeft: 6 }} /></>}
                        </button>
                      </div>
                    </>
                  )}
                </div>
              </div>
            </section>
          )}
            </div>
          </main>

          {/* ==================== COMPOSER AREA ==================== */}
          <div className="composer-area">


            {voiceSnap.handsFree && (
              <div className="live-audio-dock hands-free-bar" role="status">
                <div className="live-audio-dock-head">
                  <div className="live-audio-status">
                    <AudioLines size={16} className={voiceSnap.speaking ? 'pm-spinner' : undefined} />
                    <span>
                      <strong>Mãos livres ativo.</strong>{' '}
                      {voiceSnap.speaking
                        ? 'Boopay falando. Fale para interromper.'
                        : voiceSnap.listening
                          ? 'Ouvindo você.'
                          : 'Aguardando sua voz.'}
                    </span>
                  </div>
                  <div className="hands-free-actions">
                    {voiceSnap.speaking && (
                      <button
                        type="button"
                        className="live-cancel-speech-btn"
                        onClick={() => voiceRef.current?.stopSpeaking()}
                      >
                        Silenciar
                      </button>
                    )}
                    <button
                      type="button"
                      className="live-cancel-speech-btn"
                      onClick={() => voiceRef.current?.disable()}
                    >
                      Desativar
                    </button>
                  </div>
                </div>
              </div>
            )}
            {voiceSnap.dictating && (
              <p className="voice-status" role="status">
                {voiceSnap.listening
                  ? 'Ouvindo… o texto entra no campo para você revisar antes de enviar.'
                  : 'Concluindo ditado…'}
              </p>
            )}
            {voiceSnap.error && <p className="hands-free-error">{voiceSnap.error}</p>}
            {latestOrder && !messages.some(message => message.orderWidget?.id === latestOrder.id) && (
              <div className="order-actions" aria-label="Pós-venda">
                <span>
                  <strong>{latestOrder.id}</strong> · {latestOrder.status}
                </span>
              </div>
            )}
            {!latestOrder && itemCount > 0 && (
              <div className="order-actions" aria-label="Atalho de pagamento pronto">
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <ShieldCheck size={14} style={{ color: 'var(--green)' }} />
                  <strong>Sacola pronta ({itemCount} {itemCount === 1 ? 'item' : 'itens'})</strong>
                  <span>· Total: <strong>{formatBRL(cart?.totalCents ?? 0)}</strong></span>
                </span>
                <button
                  type="button"
                  className="button button-primary button-sm"
                  disabled={isMutatingCart || checkoutLoading}
                  onClick={() => void openInvisibleCheckout()}
                >
                  {isMutatingCart
                    ? 'Atualizando cotação…'
                    : <>Revisar e pagar {formatBRL(cart?.totalCents ?? 0)} <ArrowRight size={15} style={{ marginLeft: 5 }} /></>}
                </button>
              </div>
            )}

            <form
              className="composer"
              onSubmit={(e) => {
                e.preventDefault();
                void sendMessage(composerText);
              }}
            >
              <button
                className={`composer-icon ${voiceSnap.dictating || (voiceSnap.listening && !voiceSnap.handsFree) ? 'is-listening' : ''}`}
                type="button"
                onClick={toggleDictation}
                disabled={isStreaming || !voiceSnap.available}
                title={
                  voiceSnap.dictating || (voiceSnap.listening && !voiceSnap.handsFree)
                    ? 'Parar ditado'
                    : 'Falar em vez de escrever'
                }
                aria-label={
                  voiceSnap.dictating || (voiceSnap.listening && !voiceSnap.handsFree)
                    ? 'Parar ditado'
                    : 'Falar em vez de escrever'
                }
                aria-pressed={voiceSnap.dictating || (voiceSnap.listening && !voiceSnap.handsFree)}
              >
                {voiceSnap.dictating || (voiceSnap.listening && !voiceSnap.handsFree) ? (
                  <MicOff size={18} />
                ) : (
                  <Mic size={18} />
                )}
              </button>

              <button
                className={`composer-icon hands-free-btn ${voiceSnap.handsFree ? 'is-hands-free' : ''} ${voiceSnap.speaking && voiceSnap.handsFree ? 'is-speaking' : ''}`}
                type="button"
                onClick={toggleHandsFree}
                disabled={isStreaming || !voiceSnap.available}
                title={
                  voiceSnap.handsFree
                    ? 'Desativar modo mãos livres'
                    : 'Ativar modo mãos livres (conversa contínua por voz)'
                }
                aria-label={
                  voiceSnap.handsFree
                    ? 'Desativar modo mãos livres'
                    : 'Ativar modo mãos livres'
                }
                aria-pressed={voiceSnap.handsFree}
              >
                <AudioLines size={18} />
              </button>

              <label className="sr-only" htmlFor="chat-prompt">
                Escreva sua mensagem
              </label>
              <textarea
                ref={composerInputRef}
                id="chat-prompt"
                name="message"
                value={composerText}
                readOnly={voiceSnap.listening}
                onChange={(e) => setComposerText(e.target.value)}
                onKeyDown={(e) => {
                  if (voiceSnap.speaking) voiceRef.current?.stopSpeaking();
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void sendMessage(composerText);
                  }
                }}
                rows={1}
                maxLength={4000}
                placeholder="Mensagem"
              />

              <button
                className="send-button"
                type="submit"
                disabled={isStreaming || !composerText.trim()}
                aria-label="Enviar mensagem"
                title="Enviar mensagem"
              >
                <ArrowUp size={18} />
              </button>
            </form>

            <p className="composer-note">
              <ShieldCheck size={14} style={{ marginRight: 6, display: 'inline-block', verticalAlign: 'middle' }} /> Revise o total antes de confirmar a compra.
            </p>
          </div>
        </section>

        {/* ==================== COLUNA DIREITA: SACOLA & CONTEXTO ==================== */}
        <aside id="cart-panel" className="context" aria-label="Sacola e entrega">
          <div className="context-scroll">
            {/* PAINEL 1: SUA SACOLA */}
            <section className="panel-card" aria-label="Resumo da sacola">
              <header className="panel-head">
                <h2>Sua sacola</h2>
                <span className="panel-count" title={isMutatingCart ? 'Sincronizando cotação com o servidor' : undefined}>
                  {isMutatingCart ? 'Sincronizando…' : itemCount}
                </span>
              </header>

              {cartError && (
                <div className="input-error" role="alert" style={{ marginBottom: 10, fontSize: 12 }}>
                  <AlertCircle size={14} style={{ marginRight: 6 }} /> {cartError}
                </div>
              )}

              {itemCount === 0 ? (
                <div className="kit-empty">
                  <span className="kit-empty-icon"><ShoppingBag size={40} strokeWidth={1.5} /></span>
                  <strong>Sua sacola ainda está vazia</strong>
                  <p>
                    Adicione produtos para revisar seu pedido.
                  </p>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8, width: '100%' }}>
                    <button
                      className="button button-primary button-sm"
                      type="button"
                      disabled={isStreaming}
                      onClick={openOnboarding}
                    >
                      Ver sugestões de compra <ArrowRight size={14} style={{ marginLeft: 5 }} />
                    </button>
                    <button
                      className="button button-secondary button-sm"
                      type="button"
                      onClick={() => composerInputRef.current?.focus()}
                    >
                      Digitar no chat
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <ul className="kit-lines">
                    {cart?.lines.map((line) => {
                      const refId = line.productRef || line.productId || line.name;
                      const unitCents = line.priceCents ?? line.unitPriceCents ?? 0;
                      const lineTotal =
                        line.lineTotalCents ??
                        line.totalCents ??
                        line.subtotalCents ??
                        unitCents * line.qty;
                      return (
                        <li key={refId} className="kit-line">
                          <div className="kit-line-media">
                            <img
                              src={line.imageUrl}
                              alt={line.name}
                              width={46}
                              height={46}
                            />
                          </div>
                          <div className="kit-line-copy">
                            <div className="kit-line-top">
                              <span className="kit-line-name">{line.name}</span>
                              <button
                                className="kit-line-remove"
                                type="button"
                                title="Remover da sacola"
                                onClick={() =>
                                  enqueueCartMutation('remove', {
                                    productRef: refId,
                                  })
                                }
                              >
                                <X size={15} />
                              </button>
                            </div>
                            {line.bundleId && (
                              <small className="kit-origin">Item de combo promocional</small>
                            )}
                            <div className="kit-line-bottom">
                              <strong className="kit-line-price">
                                {formatBRL(lineTotal)}
                              </strong>
                              <div className="qty">
                                <button
                                  type="button"
                                  title="Diminuir quantidade"
                                  onClick={() =>
                                    enqueueCartMutation('set_qty', {
                                      productRef: refId,
                                      qty: line.qty - 1,
                                    })
                                  }
                                >
                                  −
                                </button>
                                <output>{line.qty}</output>
                                <button
                                  type="button"
                                  title="Aumentar quantidade"
                                  onClick={() =>
                                    enqueueCartMutation('add', {
                                      productRef: refId,
                                      qty: 1,
                                    })
                                  }
                                >
                                  +
                                </button>
                              </div>
                            </div>
                          </div>
                        </li>
                      );
                    })}
                  </ul>

                  <div className="kit-summary">
                    <div className="summary-row">
                      <span>Subtotal ({itemCount} itens)</span>
                      <strong>{formatBRL(cart?.subtotalCents || 0)}</strong>
                    </div>
                    {(cart?.discountCents || 0) > 0 && (
                      <div className="summary-row kit-discount">
                        <span>Desconto do combo</span>
                        <strong>− {formatBRL(cart?.discountCents || 0)}</strong>
                      </div>
                    )}
                    <div className="summary-row">
                      <span>Frete estimado</span>
                      <strong>
                        {(cart?.shippingCents || 0) === 0
                          ? 'Grátis'
                          : formatBRL(cart?.shippingCents || 0)}
                      </strong>
                    </div>
                    <div className="summary-row total">
                      <span>Total</span>
                      <strong>{formatBRL(cart?.totalCents ?? 0)}</strong>
                    </div>
                  </div>

                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      padding: '8px 10px',
                      borderRadius: 10,
                      background: 'var(--green-soft)',
                      color: 'var(--green)',
                      fontSize: 11,
                      fontWeight: 700,
                    }}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                      <ShieldCheck size={14} /> Cotação atualizada
                    </span>
                    <span>Pronto para revisão</span>
                  </div>

                  <button
                    type="button"
                    className="button button-primary panel-cta"
                    disabled={isMutatingCart || checkoutLoading}
                    onClick={() => void openInvisibleCheckout()}
                  >
                    {isMutatingCart
                      ? 'Atualizando cotação…'
                      : checkoutLoading
                      ? 'Abrindo checkout seguro…'
                      : <>Revisar e pagar · {formatBRL(cart?.totalCents ?? 0)} <ArrowRight size={16} style={{ marginLeft: 6 }} /></>}
                  </button>
                  <p className="panel-note">
                    Você revisa entrega, pagamento e confirma o valor exato antes de qualquer cobrança.
                  </p>
                </>
              )}
            </section>

            <button type="button" className="cart-delivery" onClick={() => setActiveDialog('profile')}>
              <MapPin size={16} />
              <span>{postalCode ? `Entrega para ${postalCode}` : 'Informar CEP de entrega'}</span>
              <ChevronRight size={16} />
            </button>
          </div>
        </aside>
      </div>

      {/* ==================== DIALOG MODALS ==================== */}
      {activeDialog && activeDialog !== 'checkout' && (
        <div
          className="dialog-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setActiveDialog(null);
          }}
        >
          <dialog open className="dialog" aria-labelledby="modal-title">
            <div className="dialog-shell">
              <header className="dialog-header">
                <div>
                  <p>Boopay</p>
                  <h2 id="modal-title">
                    {activeDialog === 'product' && 'Detalhes do Produto'}
                    {activeDialog === 'profile' && 'Preferências de Entrega & Pagamento'}
                    {activeDialog === 'help' && 'Como Funciona o Boopay'}
                    {activeDialog === 'voice' && 'Ditado por voz'}
                    {activeDialog === 'new' && 'Iniciar nova conversa?'}
                    {activeDialog === 'menu' && 'Navegação Boopay'}
                    {activeDialog === 'kit' && 'Sua sacola'}
                  </h2>
                </div>
                <button
                  className="icon-button"
                  type="button"
                  onClick={() => setActiveDialog(null)}
                  aria-label="Fechar"
                >
                  <X size={18} />
                </button>
              </header>

              <div className="dialog-body">
                {/* MODAL: DETALHE DO PRODUTO */}
                {activeDialog === 'product' && selectedProduct && (
                  <div className="detail-product">
                    <div className="detail-media">
                      <img
                        src={selectedProduct.imageUrl}
                        alt={selectedProduct.name}
                        width={180}
                        height={180}
                      />
                    </div>
                    <div>
                      <p className="detail-brand">
                        {selectedProduct.brand} · {selectedProduct.category}
                      </p>
                      <h3 className="detail-name">{selectedProduct.name}</h3>
                      <p className="detail-price">
                        {formatBRL(selectedProduct.priceCents)}
                      </p>
                      <p className="detail-desc">{selectedProduct.description}</p>
                      <p className="detail-desc" style={{ marginTop: 8 }}>
                        <strong>Por que recomendamos:</strong>{' '}
                        {selectedProduct.whyRecommended}
                      </p>
                      {selectedProduct.offerId && (
                        <OfferQuestion key={selectedProduct.offerId} offerId={selectedProduct.offerId} />
                      )}
                      <div className="detail-actions" style={{ marginTop: 14 }}>
                        <button
                          className="button button-primary"
                          type="button"
                          onClick={() => {
                            enqueueCartMutation('add', {
                              productRef: selectedProduct.id,
                              qty: 1,
                            });
                            setActiveDialog(null);
                          }}
                        >
                          + Adicionar à sacola
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {/* MODAL: PERFIL */}
                {activeDialog === 'profile' && (
                  <form
                    className="profile-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      setActiveDialog(null);
                    }}
                  >
                    <label htmlFor="postal-code">CEP de Entrega</label>
                    <input
                      id="postal-code"
                      value={postalCode}
                      onChange={(e) => void handleCepLookup(e.target.value)}
                      placeholder="00000-000"
                    />
                    <label htmlFor="customer-name">Seu Nome</label>
                    <input
                      id="customer-name"
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                    />
                    <button className="primary" type="submit">
                      Salvar preferências <Check size={16} style={{ marginLeft: 6 }} />
                    </button>
                  </form>
                )}
                {activeDialog === 'profile' && (
                  <div className="profile-settings">
                    <details className="rail-privacy">
                      <summary>Privacidade</summary>
                      <p>
                        Escolha como seus dados podem ser usados nesta conversa.
                      </p>
                      <label style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                        <input
                          type="checkbox"
                          checked={cdpConsent.profiling}
                          disabled={cdpConsentSaving}
                          onChange={event => void saveCdpConsent({ ...cdpConsent, profiling: event.target.checked })}
                        />
                        <span>Perfil e personalização</span>
                      </label>
                      <label style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                        <input
                          type="checkbox"
                          checked={cdpConsent.analytics}
                          disabled={cdpConsentSaving}
                          onChange={event => void saveCdpConsent({ ...cdpConsent, analytics: event.target.checked })}
                        />
                        <span>Análise da jornada</span>
                      </label>
                      <label style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                        <input
                          type="checkbox"
                          checked={cdpConsent.marketing}
                          disabled={cdpConsentSaving}
                          onChange={event => void saveCdpConsent({ ...cdpConsent, marketing: event.target.checked })}
                        />
                        <span>Marketing personalizado</span>
                      </label>
                      {cdpConsentSaving && <p role="status">Salvando escolha.</p>}
                      {cdpConsentError && <p role="alert">{cdpConsentError}</p>}
                    </details>
                    <div className="rail-account">
                      <span className="rail-account-email">{operatorEmail}</span>
                      <button type="button" className="button button-secondary" onClick={() => {
                        setActiveDialog(null);
                        logoutDemo();
                      }}>Sair da conta</button>
                    </div>
                  </div>
                )}

                {/* MODAL: HELP / COMO FUNCIONA */}
                {activeDialog === 'help' && (
                  <div className="help-content">
                    <p>Conte o que procura e compare as opções. Quando escolher um produto, adicione à sacola.</p>
                    <p>Revise os itens, a entrega e o total antes de confirmar o pedido.</p>
                    <p>Para consultar o status, pergunte sobre o pedido na conversa.</p>
                    <button
                      className="secondary"
                      type="button"
                      onClick={() => setActiveDialog(null)}
                    >
                      Voltar à conversa
                    </button>
                  </div>
                )}

                {/* MODAL: VOZ */}
                {activeDialog === 'voice' && (
                  <div className="help-content">
                    <p>
                      Seu navegador pode enviar o áudio ao serviço de reconhecimento do Chrome ou
                      Safari. A disponibilidade depende do navegador, das permissões e da conexão.
                      Não usamos chaves de STT/TTS no servidor: o áudio permanece no cliente.
                    </p>
                    <p>
                      No <strong>ditado</strong>, o texto entra na mensagem para você revisar. Nada
                      é enviado automaticamente. No <strong>mãos livres</strong>, a conversa segue
                      por voz com resposta falada; a compra ainda exige confirmação explícita no
                      checkout.
                    </p>
                    <div className="option-stack" style={{ gap: 10 }}>
                      <button
                        type="button"
                        className="button button-primary"
                        disabled={!voiceSnap.available}
                        onClick={startDictationFromModal}
                      >
                        <Mic size={16} style={{ marginRight: 8 }} /> Iniciar ditado
                      </button>
                      <button
                        type="button"
                        className="button button-secondary"
                        disabled={!voiceSnap.available}
                        onClick={toggleHandsFree}
                      >
                        <AudioLines size={16} style={{ marginRight: 8 }} /> Ativar conversa por voz
                        (mãos livres)
                      </button>
                      {!voiceSnap.available && (
                        <p role="status">
                          Este navegador não oferece reconhecimento de voz. Continue escrevendo a
                          mensagem.
                        </p>
                      )}
                      <button
                        type="button"
                        className="button button-secondary"
                        onClick={() => setActiveDialog(null)}
                      >
                        Cancelar
                      </button>
                    </div>
                  </div>
                )}

                {/* MODAL: NOVA CONVERSA */}
                {activeDialog === 'new' && (
                  <div>
                    <p>
                      Deseja iniciar uma nova sessão conversacional com uma sacola limpa?
                    </p>
                    <div className="dialog-actions" style={{ marginTop: 16 }}>
                      <button
                        className="secondary"
                        type="button"
                        onClick={() => setActiveDialog(null)}
                      >
                        Manter conversa
                      </button>
                      <button
                        className="primary"
                        type="button"
                        onClick={() => {
                          setActiveDialog(null);
                          void ensureSession(true, storeId);
                        }}
                      >
                        Nova conversa +
                      </button>
                    </div>
                  </div>
                )}

                {/* MODAL: MENU MOBILE */}
                {activeDialog === 'menu' && (
                  <div className="mobile-menu-content" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <p style={{ margin: '0 0 4px', fontSize: 13, color: 'var(--muted)' }}>
                      Acesse recursos e atalhos rápidos do Boopay:
                    </p>
                    <button className="button button-secondary" type="button" onClick={openOnboarding}>
                      Ver sugestões de compra
                    </button>
                    <button
                      className="button button-secondary"
                      type="button"
                      style={{ justifyContent: 'flex-start', padding: '12px 14px', width: '100%' }}
                      onClick={() => {
                        setActiveDialog(null);
                        setIsSidebarOpen(true);
                      }}
                    >
                      <History size={16} style={{ marginRight: 8 }} /> Histórico de Conversas (Ctrl+B)
                    </button>
                    <button
                      className="button button-secondary"
                      type="button"
                      style={{ justifyContent: 'flex-start', padding: '12px 14px', width: '100%' }}
                      onClick={() => {
                        setActiveDialog(null);
                        void ensureSession(true, storeId);
                      }}
                    >
                      <Plus size={16} style={{ marginRight: 8 }} /> Iniciar Nova Conversa
                    </button>
                    <button
                      className="button button-secondary"
                      type="button"
                      style={{ justifyContent: 'flex-start', padding: '12px 14px', width: '100%' }}
                      onClick={() => setActiveDialog('profile')}
                    >
                      <MapPin size={16} style={{ marginRight: 8 }} /> Endereço &amp; Preferências
                    </button>
                    <button
                      className="button button-secondary"
                      type="button"
                      style={{ justifyContent: 'flex-start', padding: '12px 14px', width: '100%' }}
                      onClick={() => setActiveDialog('kit')}
                    >
                      <ShoppingBag size={16} style={{ marginRight: 8 }} /> Ver Sacola ({itemCount} {itemCount === 1 ? 'item' : 'itens'})
                    </button>
                    <button
                      className="button button-secondary"
                      type="button"
                      style={{ justifyContent: 'flex-start', padding: '12px 14px', width: '100%' }}
                      onClick={() => setActiveDialog('help')}
                    >
                      <HelpCircle size={16} style={{ marginRight: 8 }} /> Central de Ajuda
                    </button>
                    <button
                      className="button button-secondary"
                      type="button"
                      style={{ justifyContent: 'flex-start', padding: '12px 14px', width: '100%' }}
                      onClick={() => setActiveDialog('voice')}
                    >
                      <Radio size={16} style={{ marginRight: 8 }} /> Ditado e voz ao vivo
                    </button>
                    <button
                      className="button button-primary"
                      type="button"
                      style={{ marginTop: 8 }}
                      onClick={() => setActiveDialog(null)}
                    >
                      Fechar Menu
                    </button>
                  </div>
                )}

                {/* MODAL: KIT MOBILE */}
                {activeDialog === 'kit' && (
                  <div className="help-content">
                    {itemCount === 0 ? (
                      <>
                        <p>
                          Sua sacola ainda está vazia. Peça uma recomendação no chat ou escolha um combo com desconto automático.
                        </p>
                        <button
                          className="primary"
                          type="button"
                          onClick={() => {
                            setActiveDialog(null);
                            openOnboarding();
                          }}
                        >
                          Ver sugestões de compra <ArrowRight size={16} style={{ marginLeft: 6 }} />
                        </button>
                      </>
                    ) : (
                      <>
                        <p>
                          Sacola pronta: <strong>{itemCount} {itemCount === 1 ? 'item' : 'itens'}</strong> · Total:{' '}
                          <strong>{formatBRL(cart?.totalCents || 0)}</strong>
                        </p>
                        <button
                          className="primary"
                          type="button"
                          disabled={isMutatingCart || checkoutLoading}
                          onClick={() => void openInvisibleCheckout()}
                        >
                          {isMutatingCart
                            ? 'Atualizando cotação…'
                            : <>Revisar e pagar · {formatBRL(cart?.totalCents || 0)} <ArrowRight size={16} style={{ marginLeft: 6 }} /></>}
                        </button>
                      </>
                    )}
                    <button
                      className="secondary"
                      type="button"
                      onClick={() => setActiveDialog(null)}
                    >
                      Voltar à conversa
                    </button>
                  </div>
                )}
              </div>
            </div>
          </dialog>
        </div>
      )}
    </div>
  );
}
