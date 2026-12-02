export type VoiceSnapshot = {
  available: boolean;
  ttsAvailable: boolean;
  handsFree: boolean;
  dictating: boolean;
  listening: boolean;
  speaking: boolean;
  error: string;
};

type RecognitionResult = {
  readonly isFinal: boolean;
  readonly 0: { transcript: string };
};

type BrowserRecognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onresult: ((event: { results: ArrayLike<RecognitionResult> }) => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
};

type SpeechWindow = Window & {
  SpeechRecognition?: new () => BrowserRecognition;
  webkitSpeechRecognition?: new () => BrowserRecognition;
};

const FATAL_SPEECH_ERRORS = new Set([
  'not-allowed',
  'service-not-allowed',
  'audio-capture',
  'language-not-supported',
]);

const ERROR_COPY: Record<string, string> = {
  'not-allowed': 'Acesso ao microfone negado. Verifique a permissão do site no navegador.',
  'service-not-allowed': 'O reconhecimento de voz está bloqueado neste navegador.',
  'audio-capture': 'Nenhum microfone disponível. Verifique a conexão do dispositivo.',
  'no-speech': 'Não ouvimos sua voz. Toque no microfone para tentar novamente.',
  network: 'O serviço de voz não respondeu. Verifique a conexão e tente novamente.',
  'language-not-supported': 'O serviço de voz deste navegador não oferece suporte a português.',
};

type VoiceHooks = {
  onSnapshot: (snapshot: VoiceSnapshot) => void;
  onInterim: (text: string) => void;
  onSend: (text: string) => void;
};

/**
 * Live voice for the product console — Web Speech API (STT) + speechSynthesis (TTS).
 * Mirrors Precinho: push-to-talk dictation (fills composer, no auto-send) and
 * hands-free continuous chat with barge-in + spoken replies.
 * Uses the browser's speech services without sending audio to Boopay's API.
 */
export class HandsFreeVoice {
  private recognition?: BrowserRecognition;
  private currentUtterance?: SpeechSynthesisUtterance;
  private currentSpokenText = '';
  private speakStartedAt = 0;
  private silenceTimer?: ReturnType<typeof setTimeout>;
  private reconnectTimer?: ReturnType<typeof setTimeout>;
  private bargeInTimer?: ReturnType<typeof setTimeout>;
  private handsFreeActive = false;
  private dictating = false;
  private lastTranscribed = '';
  private fatalError = false;
  private listening = false;
  private error = '';
  private dictationBase = '';

  readonly available: boolean;
  readonly ttsAvailable: boolean;

  constructor(private readonly hooks: VoiceHooks) {
    const view = typeof window !== 'undefined' ? (window as SpeechWindow) : null;
    this.available = !!(view?.SpeechRecognition ?? view?.webkitSpeechRecognition);
    this.ttsAvailable = !!view?.speechSynthesis;
  }

  get handsFree(): boolean {
    return this.handsFreeActive;
  }

  get isDictating(): boolean {
    return this.dictating;
  }

  get isSpeaking(): boolean {
    return !!this.currentUtterance;
  }

  snapshot(): VoiceSnapshot {
    return {
      available: this.available,
      ttsAvailable: this.ttsAvailable,
      handsFree: this.handsFreeActive,
      dictating: this.dictating,
      listening: this.listening,
      speaking: !!this.currentUtterance,
      error: this.error,
    };
  }

  /** Push-to-talk: fills composer via onInterim; does not auto-send. */
  startDictation(composerBefore = ''): void {
    if (this.listening || this.recognition) return;
    if (this.handsFreeActive) this.disableHandsFree(false);
    this.dictating = true;
    this.dictationBase = composerBefore.trim();
    this.error = '';
    this.fatalError = false;
    this.publish();
    this.beginRecognition({
      onText: (text) => {
        const merged = [this.dictationBase, text].filter(Boolean).join(' ').slice(0, 4000);
        this.hooks.onInterim(merged);
      },
      onFinal: undefined,
    });
  }

  stopDictation(): void {
    if (!this.dictating && !this.listening) return;
    this.dictating = false;
    this.stopRecognition();
    this.publish();
  }

  toggleDictation(composerBefore = ''): boolean {
    if (this.dictating || (this.listening && !this.handsFreeActive)) {
      this.stopDictation();
      return false;
    }
    this.startDictation(composerBefore);
    return true;
  }

  toggleHandsFree(): boolean {
    if (this.handsFreeActive) {
      this.disableHandsFree();
      return false;
    }
    this.enableHandsFree();
    return true;
  }

  enableHandsFree(): void {
    this.dictating = false;
    this.handsFreeActive = true;
    this.fatalError = false;
    this.error = '';
    this.publish();
    this.listenHandsFree();
  }

  disableHandsFree(publish = true): void {
    clearTimeout(this.reconnectTimer);
    clearTimeout(this.bargeInTimer);
    this.handsFreeActive = false;
    this.stopSpeaking();
    this.abort();
    if (publish) {
      this.error = '';
      this.publish();
    }
  }

  disable(): void {
    this.dictating = false;
    this.disableHandsFree();
  }

  destroy(): void {
    this.disable();
  }

  speak(text: string, onEnd?: () => void): void {
    const view = window as SpeechWindow;
    if (!view.speechSynthesis || typeof SpeechSynthesisUtterance === 'undefined') {
      onEnd?.();
      this.scheduleListen(250);
      return;
    }
    this.stopSpeaking();
    const clean = text
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/[*_#`~>•]/g, ' ')
      .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '')
      .replace(/R\$\s*(\d+)[,.](\d{2})/g, '$1 reais e $2 centavos')
      .replace(/\s+/g, ' ')
      .trim();
    if (!clean) {
      onEnd?.();
      this.scheduleListen(250);
      return;
    }

    const utterance = new SpeechSynthesisUtterance(clean);
    this.currentUtterance = utterance;
    this.currentSpokenText = normalizeForComparison(clean);
    this.speakStartedAt = Date.now();
    utterance.lang = 'pt-BR';
    utterance.rate = 1.08;
    const voices = view.speechSynthesis.getVoices?.() ?? [];
    const ptVoice =
      voices.find((voice) => voice.lang?.toLowerCase().startsWith('pt-br')) ??
      voices.find((voice) => voice.lang?.toLowerCase().startsWith('pt'));
    if (ptVoice) utterance.voice = ptVoice;

    const scheduleBargeInListening = () => {
      if (!this.handsFreeActive) return;
      clearTimeout(this.bargeInTimer);
      this.bargeInTimer = setTimeout(() => {
        if (this.handsFreeActive) this.listenHandsFree();
      }, 350);
    };

    const finish = () => {
      if (this.currentUtterance !== utterance) return;
      clearTimeout(this.bargeInTimer);
      this.currentUtterance = undefined;
      this.currentSpokenText = '';
      this.publish();
      onEnd?.();
      this.scheduleListen(250);
    };
    utterance.onstart = () => {
      if (this.currentUtterance !== utterance) return;
      this.speakStartedAt = Date.now();
      this.publish();
      scheduleBargeInListening();
    };
    utterance.onend = finish;
    utterance.onerror = finish;
    this.publish();
    try {
      view.speechSynthesis.resume?.();
      view.speechSynthesis.speak(utterance);
      scheduleBargeInListening();
    } catch {
      finish();
    }
  }

  stopSpeaking(): void {
    clearTimeout(this.bargeInTimer);
    if (this.currentUtterance) {
      this.currentUtterance.onstart = null;
      this.currentUtterance.onend = null;
      this.currentUtterance.onerror = null;
      this.currentUtterance = undefined;
    }
    this.currentSpokenText = '';
    const synth = window.speechSynthesis;
    if (synth && (synth.speaking || synth.pending)) {
      try {
        synth.cancel();
      } catch {
        // browsers throw if cancel races a missing utterance
      }
    }
    this.publish();
  }

  private listenHandsFree(): void {
    if (!this.handsFreeActive || this.listening || this.recognition) return;
    this.beginRecognition({
      onText: (text) => this.hooks.onInterim(text),
      onFinal: (text) => {
        if (text && this.handsFreeActive) this.hooks.onSend(text);
      },
    });
  }

  private beginRecognition(opts: {
    onText: (text: string) => void;
    onFinal?: (text: string) => void;
  }): void {
    clearTimeout(this.reconnectTimer);
    this.lastTranscribed = '';
    this.fatalError = false;
    const view = window as SpeechWindow;
    const Recognition = view.SpeechRecognition ?? view.webkitSpeechRecognition;
    if (!Recognition) {
      this.handsFreeActive = false;
      this.dictating = false;
      this.publish('O modo de voz não está disponível neste navegador. Você pode continuar escrevendo.');
      return;
    }
    if (!window.isSecureContext) {
      this.handsFreeActive = false;
      this.dictating = false;
      this.publish('O microfone precisa de HTTPS ou localhost.');
      return;
    }

    const recognition = new Recognition();
    this.recognition = recognition;
    recognition.lang = 'pt-BR';
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.onstart = () => {
      if (this.recognition !== recognition) return;
      this.listening = true;
      this.error = '';
      this.publish();
    };
    recognition.onresult = (event) => {
      if (this.recognition !== recognition) return;
      const raw = Array.from(event.results)
        .map((result) => result[0].transcript)
        .join(' ')
        .trim();
      const text = cleanVoiceTranscript(raw);
      if (!text) return;
      if (this.currentUtterance) {
        if (isLikelySpeakerEcho(text, this.currentSpokenText, this.speakStartedAt)) return;
        this.stopSpeaking();
      }
      this.lastTranscribed = text;
      opts.onText(text);
      clearTimeout(this.silenceTimer);
      const hasFinal = Array.from(event.results).some((result) => result.isFinal);
      if (!hasFinal || !opts.onFinal) return;
      this.silenceTimer = setTimeout(() => {
        if (!this.lastTranscribed) return;
        const sending = this.lastTranscribed;
        this.lastTranscribed = '';
        this.stopRecognition();
        opts.onFinal?.(sending);
      }, 1100);
    };
    recognition.onerror = ({ error }) => {
      if (this.recognition !== recognition || error === 'aborted') return;
      if (error === 'no-speech' && this.handsFreeActive) return;
      if (FATAL_SPEECH_ERRORS.has(error)) {
        this.fatalError = true;
        this.handsFreeActive = false;
        this.dictating = false;
      }
      this.publish(ERROR_COPY[error] ?? 'Não foi possível reconhecer a voz. Tente novamente.');
    };
    recognition.onend = () => {
      if (this.recognition !== recognition) return;
      this.recognition = undefined;
      this.listening = false;
      const wasDictating = this.dictating;
      this.dictating = false;
      this.publish();

      if (this.lastTranscribed && opts.onFinal) {
        const text = this.lastTranscribed;
        this.lastTranscribed = '';
        opts.onFinal(text);
        this.scheduleListen(400);
        return;
      }

      if (wasDictating) {
        // Leave final draft in composer; user reviews before send.
        return;
      }

      if (this.handsFreeActive && !this.fatalError) this.scheduleListen(300);
    };
    try {
      recognition.start();
    } catch {
      this.abort();
      this.publish('Não foi possível iniciar o microfone. Tente novamente.');
    }
  }

  private scheduleListen(delay: number): void {
    if (!this.handsFreeActive) return;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => this.listenHandsFree(), delay);
  }

  private stopRecognition(): void {
    clearTimeout(this.silenceTimer);
    clearTimeout(this.reconnectTimer);
    if (!this.recognition) {
      this.listening = false;
      return;
    }
    try {
      this.recognition.stop();
    } catch {
      this.abort();
    }
  }

  private abort(): void {
    clearTimeout(this.silenceTimer);
    clearTimeout(this.reconnectTimer);
    const recognition = this.recognition;
    this.recognition = undefined;
    this.listening = false;
    this.dictating = false;
    if (!recognition) return;
    recognition.onstart = null;
    recognition.onresult = null;
    recognition.onerror = null;
    recognition.onend = null;
    try {
      recognition.abort();
    } catch {
      return;
    }
  }

  private publish(error?: string): void {
    if (error !== undefined) this.error = error;
    this.hooks.onSnapshot(this.snapshot());
  }
}

/** Exported for unit tests — Pix STT corrections. */
export function cleanVoiceTranscript(raw: string): string {
  return raw
    .replace(/\b(pagar\s+(?:no|com|via)?\s*)(?:picos|pics|piks|pique|piki|pick|fix)\b/gi, '$1pix')
    .replace(/\b(pagamento\s+(?:no|com|via)?\s*)(?:picos|pics|piks|pique|piki|pick|fix)\b/gi, '$1pix')
    .replace(/\b(via|no|com)\s+(?:picos|pics|piks|pique|piki|pick)\b/gi, '$1 pix');
}

export function normalizeForComparison(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isLikelySpeakerEcho(transcript: string, spoken: string, startedAt: number): boolean {
  const norm = normalizeForComparison(transcript);
  if (!norm) return true;
  const words = norm.split(' ').filter(Boolean);
  const hasBargeInCommand =
    /\b(para|parar|silencio|espera|adicion\w*|coloc\w*|coloqu\w*|inclu\w*|quero|preciso|procuro|busque|nao|sim|ok|fechar|finalizar|comprar|carrinho|sacola|pagar|pix)\b/.test(
      norm
    );
  if (hasBargeInCommand && !(words.length >= 3 && spoken.includes(norm))) return false;
  if (spoken && words.length >= 2 && spoken.includes(norm)) return true;
  if (Date.now() - startedAt < 500 && words.length === 1 && spoken.includes(norm)) return true;
  return false;
}
