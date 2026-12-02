import type { Metadata } from 'next';

export type Locale = 'pt-BR' | 'en' | 'es';
export type UrlLocale = 'en' | 'es';
export type LocalizedPath = '/' | '/app' | '/cadastro';

export const URL_LOCALES: readonly UrlLocale[] = ['en', 'es'];
export const SITE_URL = 'https://boopay.vercel.app';

export function isUrlLocale(value: string): value is UrlLocale {
  return value === 'en' || value === 'es';
}

export function localePath(locale: Locale, path: LocalizedPath): string {
  if (locale === 'pt-BR') return path;
  return path === '/' ? `/${locale}` : `/${locale}${path}`;
}

export function buildAlternates(path: LocalizedPath, locale: Locale): Metadata['alternates'] {
  return {
    canonical: `${SITE_URL}${localePath(locale, path)}`,
    languages: {
      'pt-BR': `${SITE_URL}${localePath('pt-BR', path)}`,
      en: `${SITE_URL}${localePath('en', path)}`,
      es: `${SITE_URL}${localePath('es', path)}`,
      'x-default': `${SITE_URL}${localePath('pt-BR', path)}`,
    },
  };
}

export type AppMessages = {
  meta: {
    landing: { title: string; description: string };
    app: { title: string; description: string };
    cadastro: { title: string; description: string };
  };
  landing: {
    nav: {
      journey: string;
      merchant: string;
      pricing: string;
      shops: string;
      enter: string;
      homeAria: string;
      navAria: string;
      footerAria: string;
    };
    hero: {
      title: string;
      titleLines: string[];
      lede: string;
      primary: string;
      secondary: string;
      walletsLabel: string;
      walletsAria: string;
      imageAlt: string;
      facts: [string, string][];
    };
    journey: {
      kicker: string;
      title: string;
      steps: { title: string; body: string }[];
      aside: string;
      asideAction: string;
      convoAria: string;
      liveLabel: string;
      userMsg: string;
      booMsg: string;
      railNames: [string, string, string];
      soldBy: string;
      pdpName: string;
      guideLabel: string;
      guideBody: string;
      bagItemCount: string;
      bagItemTitle: string;
      bagItemVariant: string;
      bagShipping: string;
      bagTotal: string;
      bagConfirm: string;
      bagNote: string;
    };
    merchant: {
      kicker: string;
      title: string;
      body: string;
      imageAlt: string;
      filmCaption: string;
      platformsLabel: string;
      platformState: string;
      photoAlt: string;
      photoCaption: string;
      pointsLabel: string;
      points: string[];
    };
    paywall: {
      kicker: string;
      title: string;
      ledeStart: string;
      ledeEnd: string;
      periodGroupAria: string;
      monthly: string;
      annual: string;
      annualSuffix: string;
      monthlySuffix: string;
      featuredFlag: string;
      implementationLabel: string;
      onceLabel: string;
      takeRateLabel: string;
      perSaleLabel: string;
      unlock: string;
      opening: string;
      soonTitle: string;
      soonBody: string;
      soonBadge: string;
      footnote: string;
      stripeUnavailable: string;
      checkoutError: string;
      currencyLocale: string;
    };
    close: {
      kicker: string;
      title: string;
      body: string;
      action: string;
      imageAlt: string;
    };
    footer: {
      tagline: string;
      about: string;
      poweredByPrefix: string;
      poweredBySuffix: string;
      navHeading: string;
      ecosystemHeading: string;
      aiDataLabel: string;
      webmcpLabel: string;
      apiDocsLabel: string;
      accountLabel: string;
      location: string;
      rights: string;
    };
  };
  app: {
    pageLabel: string;
    skipLink: string;
    historyLabel: string;
    homeAria: string;
    closeHistory: string;
    newConversation: string;
    newConversationTitle: string;
    conversationsHeading: string;
    noConversations: string;
    myAccount: string;
    startBtn: string;
    chatRegionAria: string;
    toggleSidebar: string;
    openConversations: string;
    chatHeading: string;
    toggleBagPanel: string;
    bagLabel: string;
    messagesRegionAria: string;
    welcomeTitle: string;
    closeSuggestions: string;
    welcomeLede: string;
    suggestions: { title: string; image: string; query: string }[];
    seeSuggestions: string;
    prevSearchAria: string;
    prevMessageAria: string;
    resultsRegionAria: string;
    viewOffers: string;
    assistantName: string;
    oneOfferFound: string;
    manyOffersFound: string;
    noOffersForQuery: string;
    consultingStores: string;
    offersFoundDefault: string;
    noProductsFound: string;
    offersListAria: string;
    askStore: string;
    closeQuestion: string;
    askAboutPrefix: string;
    addToBag: string;
    removeFromBag: string;
    addToBagAria: string;
    removeFromBagAria: string;
    unavailable: string;
    seeMoreOffers: string;
    yourBag: string;
    bagSellerLabel: string;
    bagSingleUnit: string;
    bagUnits: string;
    removeFromSellerBag: string;
    checkingOffers: string;
    reviewBag: string;
    subtotalPrefix: string;
    quoteDeliveryHint: string;
    quoteExternalHint: string;
    quotePendingHint: string;
    continueOnStoreSite: string;
    cartAsideAria: string;
    emptyBagTitle: string;
    emptyBagBody: string;
    seeBuyingSuggestions: string;
    reviewInChat: string;
    dictatingStatus: string;
    assistantSpeaking: string;
    liveVoiceActive: string;
    stopDictation: string;
    dictateMessage: string;
    disableVoice: string;
    enableVoice: string;
    messagePlaceholder: string;
    sendMessageAria: string;
    emptyBagNotice: string;
    privateDataNotice: string;
    voiceConfirmNotice: string;
    assistantUnavailable: string;
    catalogUnavailable: string;
    quoteExpired: string;
    quoteUnavailable: string;
    externalCheckoutStale: string;
    externalCheckoutError: string;
    orderNotFound: string;
    ordersUnavailable: string;
    openBagSummary: string;
    cancelNotFound: string;
    cancelDone: string;
    cancelSubmitted: string;
    openBagPayment: string;
    paymentSubmitted: string;
    paymentSelectDelivery: string;
    paymentStoreSite: string;
    paymentUnavailable: string;
    paymentFillVault: string;
    paymentOptionsText: { bank_transfer: string; store_payment: string; vtex_manual: string };
    declineNotice: string;
    confirmHelpNotice: string;
    reviewBagDeliveryNotice: string;
    askPostcode: string;
    askFullAddress: string;
    confirmFollowUp: string;
    confirmNeedFreight: string;
    bagEmptyError: string;
    bagAmbiguousError: string;
    bagStaleError: string;
    bagTooManyError: string;
    bagGenericError: string;
    specifyOfferNotice: string;
    questionUnavailable: string;
    waitReviewNotice: string;
    informOfferNotice: string;
    removedFromBagSuffix: string;
    chooseAvailableQty: string;
    unitSingle: string;
    unitPlural: string;
    inBagSuffix: string;
    storeBagPrefix: string;
    voiceFoundOne: string;
    voiceFoundMany: string;
    voiceForPrice: string;
    deliveryCommandLabel: string;
    currencyLocale: string;
  };
  cadastro: {
    homeAria: string;
    titles: { profile: string; register: string; login: string; reset: string };
    loading: string;
    goToChat: string;
    logout: string;
    emailLabel: string;
    passwordLabel: string;
    wait: string;
    createAccount: string;
    signIn: string;
    sendReset: string;
    orDivider: string;
    continueWithGoogle: string;
    alreadyHaveAccount: string;
    forgotPassword: string;
    unavailableOnLoad: string;
    resetNotice: string;
    verifyEmailNotice: string;
    errors: {
      exists: string;
      invalid: string;
      weakPassword: string;
      popupBlocked: string;
      popupClosed: string;
      tooManyRequests: string;
      unverified: string;
      fallback: string;
    };
  };
};

export const messages: Record<Locale, AppMessages> = {
  'pt-BR': {
    meta: {
      landing: {
        title: 'Boopay',
        description: 'Você diz o que precisa. O Boopay mostra o preço da loja e só cobra depois do seu sim.',
      },
      app: {
        title: 'Boopay Compras',
        description: 'Converse com o Boopay para encontrar produtos das lojas conectadas e revisar seu pedido.',
      },
      cadastro: {
        title: 'Minha conta | Boopay',
        description: 'Crie ou acesse sua conta de comprador no Boopay.',
      },
    },
    landing: {
      nav: {
        journey: 'A compra',
        merchant: 'Sua loja',
        pricing: 'Preço',
        shops: 'Área do lojista',
        enter: 'Abrir o app',
        homeAria: 'Boopay',
        navAria: 'Principal',
        footerAria: 'Rodapé',
      },
      hero: {
        title: 'A sua loja vende dentro da conversa.',
        titleLines: ['A sua loja', 'vende dentro', 'da conversa.'],
        lede: 'O cliente diz o que precisa, encontra as ofertas da sua loja e revisa a entrega na conversa antes de confirmar a compra.',
        primary: 'Abrir o app',
        secondary: 'Ver como funciona',
        walletsLabel: 'Recebe com',
        walletsAria: 'Meios de pagamento',
        imageAlt: 'Mascote do Boopay, um fantasminha verde.',
        facts: [
          ['Preço', 'Sempre o da prateleira da loja'],
          ['Pedido', 'Só entra depois do sim do cliente'],
          ['Operação', 'Volta para o sistema que a loja já usa'],
        ],
      },
      journey: {
        kicker: 'A compra na prática',
        title: 'Da primeira pergunta à revisão da compra.',
        steps: [
          { title: 'Descrever.', body: 'O cliente busca o que precisa e tira dúvidas com a orientação da loja.' },
          { title: 'Escolher.', body: 'Ele compara ofertas, vê o vendedor de cada uma e escolhe a variante certa.' },
          { title: 'Revisar.', body: 'A sacola separa os itens por loja. O cliente confere o frete e o total antes de confirmar.' },
        ],
        aside: 'Sua loja publica os preços, define as orientações de atendimento e escolhe como receber a compra.',
        asideAction: 'Abrir o app',
        convoAria: 'Conversa de compra',
        liveLabel: 'Casa Boopay · ao vivo',
        userMsg: 'Preciso de um tênis para corrida noturna. Leve, até quinhentos reais.',
        booMsg: 'Achei três opções na Casa Boopay. O Pulse Carbon Pro é o mais leve.',
        railNames: ['Pulse Carbon Pro', 'Corta-vento refletivo', 'Smartband GPS'],
        soldBy: 'Vendido por Casa Boopay',
        pdpName: 'Tênis Pulse Carbon Pro',
        guideLabel: 'Orientação da loja',
        guideBody: 'A forma é justa: se estiver entre dois números, escolha o maior.',
        bagItemCount: '1 item',
        bagItemTitle: 'Tênis Pulse Carbon Pro',
        bagItemVariant: 'Tamanho 41',
        bagShipping: 'Frete expresso · amanhã',
        bagTotal: 'Total',
        bagConfirm: 'Confirmar compra',
        bagNote: 'O pedido só entra depois do seu sim.',
      },
      merchant: {
        kicker: 'Para lojistas',
        title: 'A prateleira da sua loja, na conversa.',
        body: 'Conecte sua plataforma, revise o catálogo e publique as ofertas que quer disponibilizar no Boopay.',
        imageAlt: 'Pessoa em um estoque escuro, olhando caixas sob uma faixa de luz verde.',
        filmCaption: 'Estoque, preço e disponibilidade vêm da sua plataforma.',
        platformsLabel: 'Plataformas',
        platformState: 'Catálogo e pedidos',
        photoAlt: 'Mãos fechando um pacote para envio.',
        photoCaption: 'O pedido confirmado volta para o sistema que a loja já opera.',
        pointsLabel: 'O que a sua equipe controla',
        points: [
          'Catálogos de WooCommerce, Shopify e VTEX.',
          'Preço e disponibilidade vinculados à oferta de cada vendedor.',
          'Orientações de atendimento publicadas pela sua equipe.',
        ],
      },
      paywall: {
        kicker: 'Planos & take rate',
        title: 'Entre no Boopay',
        ledeStart: 'Você paga a implementação e a recorrência. Em cada venda traqueada entra o ',
        ledeEnd: ': a comissão percentual sobre o pedido. Não é split de pagamento; é taxa sobre o GMV atribuído.',
        periodGroupAria: 'Período da recorrência',
        monthly: 'Mensal',
        annual: 'Anual',
        annualSuffix: '/ano',
        monthlySuffix: '/mês',
        featuredFlag: 'Mais completo',
        implementationLabel: 'Implementação',
        onceLabel: 'uma vez',
        takeRateLabel: 'Take rate',
        perSaleLabel: 'por venda',
        unlock: 'Desbloquear',
        opening: 'Abrindo…',
        soonTitle: 'App da loja',
        soonBody: 'iOS e Android com o mesmo checkout conversacional',
        soonBadge: 'Em breve',
        footnote: 'Números ilustrativos até a tabela comercial fechar. O take rate incide sobre vendas traqueadas pelo Boopay; a implementação é cobrada uma vez. Pagamento processado pelo Stripe.',
        stripeUnavailable: 'O pagamento está temporariamente indisponível. Tente novamente em instantes.',
        checkoutError: 'Não abriu o Checkout. Tente de novo.',
        currencyLocale: 'pt-BR',
      },
      close: {
        kicker: 'Fechamento',
        title: 'A compra termina na sua loja.',
        body: 'O comprador revisa os itens antes de confirmar. Se você habilitar o checkout da sua loja, ele pode continuar por lá.',
        action: 'Abrir o app',
        imageAlt: 'Pacote fechado na porta de uma loja à noite, com uma faixa de luz verde.',
      },
      footer: {
        tagline: 'A conversa da loja vira pedido.',
        about: 'O Boopay leva o catálogo da loja para a conversa e devolve o pedido pago ao sistema que ela já opera.',
        poweredByPrefix: 'A Boopay é powered by ',
        poweredBySuffix: '.',
        navHeading: 'Navegação',
        ecosystemHeading: 'Ecossistema & IA',
        aiDataLabel: 'Dados para IA',
        webmcpLabel: 'WebMCP (Agentes)',
        apiDocsLabel: 'API OpenAPI',
        accountLabel: 'Minha conta',
        location: 'Recife · Pernambuco · Brasil',
        rights: '© 2026 Boopay. Todos os direitos reservados.',
      },
    },
    app: {
      pageLabel: 'Boopay Compras',
      skipLink: 'Ir para a conversa',
      historyLabel: 'Histórico de conversas',
      homeAria: 'Boopay, início',
      closeHistory: 'Fechar conversas',
      newConversation: 'Nova conversa',
      newConversationTitle: 'Nova conversa',
      conversationsHeading: 'Conversas',
      noConversations: 'Nenhuma conversa ainda.',
      myAccount: 'Minha conta',
      startBtn: 'Começar',
      chatRegionAria: 'Conversa de compra',
      toggleSidebar: 'Alternar barra lateral',
      openConversations: 'Conversas',
      chatHeading: 'Conversa',
      toggleBagPanel: 'Alternar painel da sacola',
      bagLabel: 'Sacola',
      messagesRegionAria: 'Mensagens da conversa',
      welcomeTitle: 'O que você procura?',
      closeSuggestions: 'Fechar sugestões de compra',
      welcomeLede: 'Escolha um tema para ver recomendações ou escreva sua mensagem.',
      suggestions: [
        { title: 'Corrida e academia', image: 'pulse-runner', query: 'tênis de corrida' },
        { title: 'Viagem e trabalho', image: 'commuter-backpack', query: 'mochila' },
        { title: 'Home office', image: 'mech-keyboard', query: 'teclado' },
        { title: 'Presentes', image: 'coffee-kit', query: 'café' },
      ],
      seeSuggestions: 'Ver sugestões',
      prevSearchAria: 'Busca anterior',
      prevMessageAria: 'Mensagem anterior',
      resultsRegionAria: 'Resultados da busca',
      viewOffers: 'Ver ofertas',
      assistantName: 'Assistente Boopay',
      oneOfferFound: ' oferta encontrada.',
      manyOffersFound: ' ofertas encontradas.',
      noOffersForQuery: 'Poxa, não encontramos ofertas para essa busca.',
      consultingStores: 'Consultando as lojas…',
      offersFoundDefault: 'Veja as ofertas encontradas.',
      noProductsFound: 'Poxa, não encontramos esse produto no catálogo no momento. Tente outro nome, categoria ou modelo parecido.',
      offersListAria: 'Ofertas',
      askStore: 'Perguntar à loja',
      closeQuestion: 'Fechar pergunta',
      askAboutPrefix: 'Perguntar à ',
      addToBag: 'Adicionar à sacola',
      removeFromBag: 'Remover',
      addToBagAria: 'Adicionar à sacola: ',
      removeFromBagAria: 'Remover da sacola: ',
      unavailable: 'Indisponível',
      seeMoreOffers: 'Ver mais ofertas',
      yourBag: 'Sua sacola',
      bagSellerLabel: 'Sacola da ',
      bagSingleUnit: '1 un.',
      bagUnits: ' un.',
      removeFromSellerBag: 'Remover ',
      checkingOffers: 'Conferindo ofertas…',
      reviewBag: 'Revisar sacola',
      subtotalPrefix: 'Subtotal da ',
      quoteDeliveryHint: 'Informe o destino para consultar o frete.',
      quoteExternalHint: 'Confira frete e total no checkout da loja.',
      quotePendingHint: 'Frete e pagamento aguardam cotação da loja.',
      continueOnStoreSite: 'Continuar no site da loja',
      cartAsideAria: 'Sacola e entrega',
      emptyBagTitle: 'Sua sacola ainda está vazia',
      emptyBagBody: 'Adicione produtos para revisar seu pedido.',
      seeBuyingSuggestions: 'Ver sugestões de compra',
      reviewInChat: 'Revisar na conversa',
      dictatingStatus: 'Ditando. Revise a mensagem antes de enviar.',
      assistantSpeaking: 'Assistente falando',
      liveVoiceActive: 'Voz ao vivo ativada',
      stopDictation: 'Parar ditado',
      dictateMessage: 'Ditar mensagem',
      disableVoice: 'Desativar voz ao vivo',
      enableVoice: 'Ativar voz ao vivo',
      messagePlaceholder: 'Mensagem',
      sendMessageAria: 'Enviar mensagem',
      emptyBagNotice: 'Sua sacola está vazia.',
      privateDataNotice: 'Use o cofre do pedido para informar dados pessoais.',
      voiceConfirmNotice: 'Para concluir a compra, revise o cofre e escreva “Confirmo o pedido”.',
      assistantUnavailable: 'O assistente está indisponível agora. Tente novamente em instantes.',
      catalogUnavailable: 'Não foi possível consultar as lojas. Tente novamente.',
      quoteExpired: 'O preço ou a disponibilidade mudou. Remova a oferta da sacola, pesquise novamente e selecione a versão atualizada.',
      quoteUnavailable: 'Não foi possível revisar esta sacola. Tente novamente.',
      externalCheckoutStale: 'Não foi possível abrir o checkout da loja. Confira a oferta e revise a sacola novamente.',
      externalCheckoutError: 'Não foi possível abrir o checkout da loja. Tente novamente.',
      orderNotFound: 'Não encontrei esse pedido nesta sessão. Confira a referência Boopay ou peça para ver seus pedidos recentes.',
      ordersUnavailable: 'Não foi possível consultar os pedidos. Tente novamente.',
      openBagSummary: 'Abra a revisão da sacola para consultar os valores.',
      cancelNotFound: 'Não encontrei uma revisão ativa para cancelar.',
      cancelDone: 'Revisão cancelada. Os produtos continuam na sua sacola.',
      cancelSubmitted: 'Essa revisão já foi encaminhada. Consulte seus pedidos para acompanhar a compra.',
      openBagPayment: 'Abra a revisão da sua sacola para ver as formas de pagamento.',
      paymentSubmitted: 'Essa revisão já foi encaminhada. Consulte seus pedidos para acompanhar o pagamento.',
      paymentSelectDelivery: 'Selecione a entrega para consultar as opções desta revisão.',
      paymentStoreSite: ' Você também pode continuar no site da loja.',
      paymentUnavailable: 'A loja não disponibilizou uma forma de pagamento para esta revisão.',
      paymentFillVault: ' Preencha o cofre e confira o total para confirmar.',
      paymentOptionsText: {
        bank_transfer: 'Esta revisão permite confirmar o pedido por transferência bancária.',
        store_payment: 'Esta revisão permite confirmar o pedido com pagamento pendente na loja.',
        vtex_manual: 'Esta revisão permite confirmar o pedido por nota promissória, com pagamento pendente na loja.',
      },
      declineNotice: 'Você pode continuar revisando a sacola.',
      confirmHelpNotice: 'Revise o total, preencha o cofre e escreva “Confirmo o pedido” quando estiver pronto.',
      reviewBagDeliveryNotice: 'Revise a sacola da loja para consultar o frete.',
      askPostcode: 'Qual é o CEP de entrega?',
      askFullAddress: 'Qual é o CEP, a cidade e a UF da entrega?',
      confirmFollowUp: 'Acompanhe o resultado da confirmação na revisão da sacola.',
      confirmNeedFreight: 'Revise uma sacola e escolha o frete para confirmar o pedido.',
      bagEmptyError: 'Sua sacola está vazia.',
      bagAmbiguousError: 'Indique a loja ou o número da sacola que você quer revisar.',
      bagStaleError: 'O preço ou a disponibilidade mudou. Pesquise novamente e atualize a oferta na sacola.',
      bagTooManyError: 'A revisão aceita até 20 ofertas por sacola.',
      bagGenericError: 'Não foi possível revisar esta sacola. Tente novamente.',
      specifyOfferNotice: 'Diga de qual oferta você está falando. Exemplo: “Perguntar SKU da loja: qual é a garantia?”.',
      questionUnavailable: 'Não foi possível consultar a loja agora. Tente novamente.',
      waitReviewNotice: 'Aguarde a revisão da sacola antes de alterar os itens.',
      informOfferNotice: 'Informe o nome ou SKU da oferta e, se houver mais de uma opção, o vendedor.',
      removedFromBagSuffix: ' foi removido da sacola.',
      chooseAvailableQty: 'Escolha uma oferta disponível e informe de 1 a 10 unidades.',
      unitSingle: ' unidade de ',
      unitPlural: ' unidades de ',
      inBagSuffix: ' na sacola.',
      storeBagPrefix: ' · Sacola ',
      voiceFoundOne: 'Encontrei 1 oferta: ',
      voiceFoundMany: ' ofertas: ',
      voiceForPrice: ', por ',
      deliveryCommandLabel: 'Cotar frete',
      currencyLocale: 'pt-BR',
    },
    cadastro: {
      homeAria: 'Boopay, início',
      titles: {
        profile: 'Minha conta',
        register: 'Crie sua conta',
        login: 'Entre na sua conta',
        reset: 'Recupere sua senha',
      },
      loading: 'Carregando…',
      goToChat: 'Ir para a conversa',
      logout: 'Sair da conta',
      emailLabel: 'E-mail',
      passwordLabel: 'Senha',
      wait: 'Aguarde…',
      createAccount: 'Criar conta',
      signIn: 'Entrar',
      sendReset: 'Enviar link de recuperação',
      orDivider: 'ou',
      continueWithGoogle: 'Continuar com Google',
      alreadyHaveAccount: 'Já tenho conta',
      forgotPassword: 'Esqueci minha senha',
      unavailableOnLoad: 'O acesso à conta está temporariamente indisponível.',
      resetNotice: 'Se o endereço estiver cadastrado, você receberá um e-mail para redefinir a senha.',
      verifyEmailNotice: 'Enviamos um link para o seu e-mail. Depois de confirmar o endereço, volte para entrar.',
      errors: {
        exists: 'Se você já tem uma conta, tente entrar ou recuperar a senha.',
        invalid: 'E-mail ou senha inválidos.',
        weakPassword: 'Escolha uma senha mais forte.',
        popupBlocked: 'Permita a abertura da janela do Google e tente novamente.',
        popupClosed: 'A janela do Google foi fechada. Tente novamente quando quiser.',
        tooManyRequests: 'Aguarde alguns minutos e tente novamente.',
        unverified: 'Confirme seu e-mail antes de entrar.',
        fallback: 'Não foi possível concluir. Tente novamente em instantes.',
      },
    },
  },
  en: {
    meta: {
      landing: {
        title: 'Boopay — Conversational Commerce',
        description: 'Say what you need. Boopay shows your store shelf price and only charges after your explicit confirmation.',
      },
      app: {
        title: 'Boopay Shopping',
        description: 'Chat with Boopay to discover products from connected stores and review your order before confirming.',
      },
      cadastro: {
        title: 'My account | Boopay',
        description: 'Create or sign in to your Boopay buyer account.',
      },
    },
    landing: {
      nav: {
        journey: 'Shopping',
        merchant: 'Your store',
        pricing: 'Pricing',
        shops: 'Merchant portal',
        enter: 'Open app',
        homeAria: 'Boopay',
        navAria: 'Primary',
        footerAria: 'Footer',
      },
      hero: {
        title: 'Your store sells right inside the conversation.',
        titleLines: ['Your store', 'sells inside', 'the chat.'],
        lede: 'Shoppers say what they need, find your store offers, and review delivery right in the conversation before confirming.',
        primary: 'Open app',
        secondary: 'See how it works',
        walletsLabel: 'Accepts',
        walletsAria: 'Payment methods',
        imageAlt: 'Boopay mascot, a green friendly ghost.',
        facts: [
          ['Price', 'Always your live store shelf price'],
          ['Order', 'Only placed after explicit confirmation'],
          ['Operations', 'Syncs back into your existing store system'],
        ],
      },
      journey: {
        kicker: 'Shopping in practice',
        title: 'From the first question to order review.',
        steps: [
          { title: 'Describe.', body: 'The shopper searches naturally and gets answers guided by your store playbook.' },
          { title: 'Choose.', body: 'They compare offers, see each seller, and pick the right variant.' },
          { title: 'Review.', body: 'The bag groups items by store. They check shipping and total before confirming.' },
        ],
        aside: 'Your store publishes prices, sets support guidelines, and chooses how to receive the order.',
        asideAction: 'Open app',
        convoAria: 'Shopping conversation',
        liveLabel: 'Casa Boopay · live',
        userMsg: 'I need a lightweight night-running shoe under R$ 500.',
        booMsg: 'I found three options at Casa Boopay. Pulse Carbon Pro is the lightest.',
        railNames: ['Pulse Carbon Pro', 'Reflective Windbreaker', 'GPS Smartband'],
        soldBy: 'Sold by Casa Boopay',
        pdpName: 'Pulse Carbon Pro Shoe',
        guideLabel: 'Store guidance',
        guideBody: 'Snug fit: if you are between two sizes, pick the larger one.',
        bagItemCount: '1 item',
        bagItemTitle: 'Pulse Carbon Pro Shoe',
        bagItemVariant: 'Size 41',
        bagShipping: 'Express shipping · tomorrow',
        bagTotal: 'Total',
        bagConfirm: 'Confirm purchase',
        bagNote: 'The order is only placed after your yes.',
      },
      merchant: {
        kicker: 'For merchants',
        title: 'Your store shelf, inside the chat.',
        body: 'Connect your platform, review your catalog, and publish the offers you want available on Boopay.',
        imageAlt: 'Person in a dark stockroom inspecting boxes under a green light strip.',
        filmCaption: 'Inventory, pricing, and availability come directly from your platform.',
        platformsLabel: 'Platforms',
        platformState: 'Catalog & orders',
        photoAlt: 'Hands sealing a parcel for shipping.',
        photoCaption: 'Confirmed orders return straight to the system your store already runs.',
        pointsLabel: 'What your team controls',
        points: [
          'Catalogs from WooCommerce, Shopify, and VTEX.',
          'Price and availability tied directly to each seller offer.',
          'Support guidelines published by your own team.',
        ],
      },
      paywall: {
        kicker: 'Plans & take rate',
        title: 'Join Boopay',
        ledeStart: 'You pay onboarding and a recurring plan. On each tracked sale, a ',
        ledeEnd: ' applies: a percentage fee on the order. Not a payment split — a fee on attributed GMV.',
        periodGroupAria: 'Billing period',
        monthly: 'Monthly',
        annual: 'Annual',
        annualSuffix: '/yr',
        monthlySuffix: '/mo',
        featuredFlag: 'Most complete',
        implementationLabel: 'Onboarding',
        onceLabel: 'one-time',
        takeRateLabel: 'Take rate',
        perSaleLabel: 'per sale',
        unlock: 'Unlock',
        opening: 'Opening…',
        soonTitle: 'Store app',
        soonBody: 'iOS and Android with the same conversational checkout',
        soonBadge: 'Coming soon',
        footnote: 'Illustrative numbers until final commercial terms close. Take rate applies to Boopay-tracked sales; onboarding is charged once. Payments processed by Stripe.',
        stripeUnavailable: 'Payments are temporarily unavailable. Please try again shortly.',
        checkoutError: 'Could not open Checkout. Please try again.',
        currencyLocale: 'en-US',
      },
      close: {
        kicker: 'Closing',
        title: 'The purchase finishes in your store.',
        body: 'The buyer reviews items before confirming. If you enable your store checkout, they can continue there.',
        action: 'Open app',
        imageAlt: 'Sealed package at a store doorstep at night with a green light strip.',
      },
      footer: {
        tagline: 'Store conversations become orders.',
        about: 'Boopay brings your store catalog into the conversation and returns paid orders to the system you already operate.',
        poweredByPrefix: 'Boopay is powered by ',
        poweredBySuffix: '.',
        navHeading: 'Navigation',
        ecosystemHeading: 'Ecosystem & AI',
        aiDataLabel: 'AI Data (llms.txt)',
        webmcpLabel: 'WebMCP (Agents)',
        apiDocsLabel: 'OpenAPI Docs',
        accountLabel: 'My account',
        location: 'Recife · Pernambuco · Brazil',
        rights: '© 2026 Boopay. All rights reserved.',
      },
    },
    app: {
      pageLabel: 'Boopay Shopping',
      skipLink: 'Go to conversation',
      historyLabel: 'Conversation history',
      homeAria: 'Boopay, home',
      closeHistory: 'Close conversations',
      newConversation: 'New chat',
      newConversationTitle: 'New chat',
      conversationsHeading: 'Chats',
      noConversations: 'No conversations yet.',
      myAccount: 'My account',
      startBtn: 'Get started',
      chatRegionAria: 'Shopping conversation',
      toggleSidebar: 'Toggle sidebar',
      openConversations: 'Chats',
      chatHeading: 'Chat',
      toggleBagPanel: 'Toggle bag panel',
      bagLabel: 'Bag',
      messagesRegionAria: 'Conversation messages',
      welcomeTitle: 'What are you looking for?',
      closeSuggestions: 'Close shopping suggestions',
      welcomeLede: 'Pick a topic for recommendations or type your message.',
      suggestions: [
        { title: 'Running & gym', image: 'pulse-runner', query: 'tênis de corrida' },
        { title: 'Travel & work', image: 'commuter-backpack', query: 'mochila' },
        { title: 'Home office', image: 'mech-keyboard', query: 'teclado' },
        { title: 'Gifts', image: 'coffee-kit', query: 'café' },
      ],
      seeSuggestions: 'View suggestions',
      prevSearchAria: 'Previous search',
      prevMessageAria: 'Previous message',
      resultsRegionAria: 'Search results',
      viewOffers: 'View offers',
      assistantName: 'Boopay Assistant',
      oneOfferFound: ' offer found.',
      manyOffersFound: ' offers found.',
      noOffersForQuery: 'Sorry, we could not find any offers for that search.',
      consultingStores: 'Checking stores…',
      offersFoundDefault: 'Here are the offers we found.',
      noProductsFound: 'Sorry, we could not find that product in the catalog right now. Try another name, category, or similar item.',
      offersListAria: 'Offers',
      askStore: 'Ask store',
      closeQuestion: 'Close question',
      askAboutPrefix: 'Ask ',
      addToBag: 'Add to bag',
      removeFromBag: 'Remove',
      addToBagAria: 'Add to bag: ',
      removeFromBagAria: 'Remove from bag: ',
      unavailable: 'Unavailable',
      seeMoreOffers: 'See more offers',
      yourBag: 'Your bag',
      bagSellerLabel: 'Bag from ',
      bagSingleUnit: '1 pc.',
      bagUnits: ' pcs.',
      removeFromSellerBag: 'Remove ',
      checkingOffers: 'Checking offers…',
      reviewBag: 'Review bag',
      subtotalPrefix: 'Subtotal for ',
      quoteDeliveryHint: 'Enter your destination to check shipping.',
      quoteExternalHint: 'Check shipping and total on the store checkout.',
      quotePendingHint: 'Shipping and payment are awaiting store quote.',
      continueOnStoreSite: 'Continue on store website',
      cartAsideAria: 'Bag and delivery',
      emptyBagTitle: 'Your bag is still empty',
      emptyBagBody: 'Add products to review your order.',
      seeBuyingSuggestions: 'View shopping suggestions',
      reviewInChat: 'Review in chat',
      dictatingStatus: 'Dictating. Review your message before sending.',
      assistantSpeaking: 'Assistant speaking',
      liveVoiceActive: 'Live voice active',
      stopDictation: 'Stop dictation',
      dictateMessage: 'Dictate message',
      disableVoice: 'Disable live voice',
      enableVoice: 'Enable live voice',
      messagePlaceholder: 'Message',
      sendMessageAria: 'Send message',
      emptyBagNotice: 'Your bag is empty.',
      privateDataNotice: 'Use the order vault to enter personal details.',
      voiceConfirmNotice: 'To complete the purchase, review the vault and type “Confirmo o pedido”.',
      assistantUnavailable: 'The assistant is unavailable right now. Please try again shortly.',
      catalogUnavailable: 'Could not query the stores. Please try again.',
      quoteExpired: 'Price or availability changed. Remove the offer from your bag, search again, and select the updated offer.',
      quoteUnavailable: 'Could not review this bag. Please try again.',
      externalCheckoutStale: 'Could not open the store checkout. Check the offer and review your bag again.',
      externalCheckoutError: 'Could not open the store checkout. Please try again.',
      orderNotFound: 'Could not find that order in this session. Check the Boopay reference or ask to see your recent orders.',
      ordersUnavailable: 'Could not check your orders. Please try again.',
      openBagSummary: 'Open bag review to check totals.',
      cancelNotFound: 'No active review found to cancel.',
      cancelDone: 'Review canceled. Your products are still in your bag.',
      cancelSubmitted: 'This review was already submitted. Check your orders to track it.',
      openBagPayment: 'Open your bag review to see payment options.',
      paymentSubmitted: 'This review was already submitted. Check your orders to track payment.',
      paymentSelectDelivery: 'Select delivery to check payment options for this review.',
      paymentStoreSite: ' You can also continue on the store website.',
      paymentUnavailable: 'The store has not enabled a payment method for this review.',
      paymentFillVault: ' Fill out the vault and verify the total to confirm.',
      paymentOptionsText: {
        bank_transfer: 'This review allows confirming the order by bank transfer.',
        store_payment: 'This review allows confirming the order with payment pending at the store.',
        vtex_manual: 'This review allows confirming the order by promissory note, with payment pending at the store.',
      },
      declineNotice: 'You can keep reviewing your bag.',
      confirmHelpNotice: 'Review the total, fill out the vault, and type “Confirmo o pedido” when ready.',
      reviewBagDeliveryNotice: 'Review the store bag to check shipping.',
      askPostcode: 'What is the delivery postal code?',
      askFullAddress: 'What are the postal code, city, and state for delivery?',
      confirmFollowUp: 'Follow the confirmation status in the bag review.',
      confirmNeedFreight: 'Review a bag and select shipping to confirm your order.',
      bagEmptyError: 'Your bag is empty.',
      bagAmbiguousError: 'Specify which store or bag number you want to review.',
      bagStaleError: 'Price or availability changed. Search again and update the offer in your bag.',
      bagTooManyError: 'A review accepts up to 20 offers per bag.',
      bagGenericError: 'Could not review this bag. Please try again.',
      specifyOfferNotice: 'Say which offer you mean. Example: “Ask store SKU: what is the warranty?”.',
      questionUnavailable: 'Could not reach the store right now. Please try again.',
      waitReviewNotice: 'Wait for the bag review to finish before changing items.',
      informOfferNotice: 'Provide the offer name or SKU and, if needed, the seller.',
      removedFromBagSuffix: ' was removed from your bag.',
      chooseAvailableQty: 'Choose an available offer and specify 1 to 10 units.',
      unitSingle: ' unit of ',
      unitPlural: ' units of ',
      inBagSuffix: ' added to bag.',
      storeBagPrefix: ' · Bag ',
      voiceFoundOne: 'Found 1 offer: ',
      voiceFoundMany: ' offers: ',
      voiceForPrice: ', for ',
      deliveryCommandLabel: 'Quote shipping',
      currencyLocale: 'en-US',
    },
    cadastro: {
      homeAria: 'Boopay, home',
      titles: {
        profile: 'My account',
        register: 'Create your account',
        login: 'Sign in',
        reset: 'Reset your password',
      },
      loading: 'Loading…',
      goToChat: 'Go to chat',
      logout: 'Sign out',
      emailLabel: 'Email',
      passwordLabel: 'Password',
      wait: 'Please wait…',
      createAccount: 'Create account',
      signIn: 'Sign in',
      sendReset: 'Send recovery link',
      orDivider: 'or',
      continueWithGoogle: 'Continue with Google',
      alreadyHaveAccount: 'I already have an account',
      forgotPassword: 'Forgot my password',
      unavailableOnLoad: 'Account access is temporarily unavailable.',
      resetNotice: 'If that address is registered, you will receive an email to reset your password.',
      verifyEmailNotice: 'We sent a verification link to your email. Confirm it and come back to sign in.',
      errors: {
        exists: 'If you already have an account, try signing in or resetting your password.',
        invalid: 'Invalid email or password.',
        weakPassword: 'Choose a stronger password.',
        popupBlocked: 'Allow the Google popup window and try again.',
        popupClosed: 'The Google sign-in window was closed. Try again anytime.',
        tooManyRequests: 'Please wait a few minutes and try again.',
        unverified: 'Verify your email before signing in.',
        fallback: 'Could not complete the request. Please try again shortly.',
      },
    },
  },
  es: {
    meta: {
      landing: {
        title: 'Boopay — Comercio Conversacional',
        description: 'Di lo que necesitas. Boopay muestra el precio de la tienda y solo cobra después de tu confirmación.',
      },
      app: {
        title: 'Boopay Compras',
        description: 'Chatea con Boopay para encontrar productos de tiendas conectadas y revisar tu pedido antes de confirmar.',
      },
      cadastro: {
        title: 'Mi cuenta | Boopay',
        description: 'Crea o inicia sesión en tu cuenta de comprador en Boopay.',
      },
    },
    landing: {
      nav: {
        journey: 'La compra',
        merchant: 'Tu tienda',
        pricing: 'Precios',
        shops: 'Portal de tiendas',
        enter: 'Abrir la app',
        homeAria: 'Boopay',
        navAria: 'Principal',
        footerAria: 'Pie de página',
      },
      hero: {
        title: 'Tu tienda vende dentro de la conversación.',
        titleLines: ['Tu tienda', 'vende dentro', 'del chat.'],
        lede: 'El cliente dice lo que necesita, encuentra las ofertas de tu tienda y revisa el envío en la conversación antes de confirmar.',
        primary: 'Abrir la app',
        secondary: 'Ver cómo funciona',
        walletsLabel: 'Acepta',
        walletsAria: 'Medios de pago',
        imageAlt: 'Mascota de Boopay, un fantasmita verde.',
        facts: [
          ['Precio', 'Siempre el de la tienda en tiempo real'],
          ['Pedido', 'Solo entra tras el sí del cliente'],
          ['Operación', 'Vuelve al sistema que tu tienda ya usa'],
        ],
      },
      journey: {
        kicker: 'La compra en la práctica',
        title: 'De la primera pregunta a la revisión de compra.',
        steps: [
          { title: 'Describir.', body: 'El cliente busca lo que necesita y resuelve dudas con la guía de tu tienda.' },
          { title: 'Elegir.', body: 'Compara ofertas, ve el vendedor de cada una y elige la variante correcta.' },
          { title: 'Revisar.', body: 'La bolsa separa los artículos por tienda. Revisa el envío y el total antes de confirmar.' },
        ],
        aside: 'Tu tienda publica los precios, define las guías de atención y elige cómo recibir la compra.',
        asideAction: 'Abrir la app',
        convoAria: 'Conversación de compra',
        liveLabel: 'Casa Boopay · en vivo',
        userMsg: 'Necesito unas zapatillas ligeras para correr de noche, hasta R$ 500.',
        booMsg: 'Encontré tres opciones en Casa Boopay. Pulse Carbon Pro es la más ligera.',
        railNames: ['Pulse Carbon Pro', 'Cortavientos reflectante', 'Smartband GPS'],
        soldBy: 'Vendido por Casa Boopay',
        pdpName: 'Zapatillas Pulse Carbon Pro',
        guideLabel: 'Guía de la tienda',
        guideBody: 'Horma ajustada: si estás entre dos tallas, elige la mayor.',
        bagItemCount: '1 artículo',
        bagItemTitle: 'Zapatillas Pulse Carbon Pro',
        bagItemVariant: 'Talla 41',
        bagShipping: 'Envío exprés · mañana',
        bagTotal: 'Total',
        bagConfirm: 'Confirmar compra',
        bagNote: 'El pedido solo entra después de tu sí.',
      },
      merchant: {
        kicker: 'Para tiendas',
        title: 'El catálogo de tu tienda, en el chat.',
        body: 'Conecta tu plataforma, revisa el catálogo y publica las ofertas que quieras ofrecer en Boopay.',
        imageAlt: 'Persona en un almacén oscuro mirando cajas bajo una franja de luz verde.',
        filmCaption: 'Stock, precio y disponibilidad vienen directo de tu plataforma.',
        platformsLabel: 'Plataformas',
        platformState: 'Catálogo y pedidos',
        photoAlt: 'Manos cerrando un paquete para envío.',
        photoCaption: 'El pedido confirmado vuelve al sistema que tu tienda ya opera.',
        pointsLabel: 'Lo que tu equipo controla',
        points: [
          'Catálogos de WooCommerce, Shopify y VTEX.',
          'Precio y disponibilidad vinculados a la oferta de cada vendedor.',
          'Guías de atención publicadas por tu equipo.',
        ],
      },
      paywall: {
        kicker: 'Planes y take rate',
        title: 'Únete a Boopay',
        ledeStart: 'Pagas la implementación y la recurrencia. En cada venta atribuida aplica el ',
        ledeEnd: ': la comisión porcentual sobre el pedido. No es split de pago; es tarifa sobre el GMV atribuido.',
        periodGroupAria: 'Período de facturación',
        monthly: 'Mensual',
        annual: 'Anual',
        annualSuffix: '/año',
        monthlySuffix: '/mes',
        featuredFlag: 'Más completo',
        implementationLabel: 'Implementación',
        onceLabel: 'única vez',
        takeRateLabel: 'Take rate',
        perSaleLabel: 'por venta',
        unlock: 'Desbloquear',
        opening: 'Abriendo…',
        soonTitle: 'App de la tienda',
        soonBody: 'iOS y Android con el mismo checkout conversacional',
        soonBadge: 'Próximamente',
        footnote: 'Números ilustrativos hasta cerrar los términos comerciales. El take rate aplica sobre ventas atribuidas a Boopay; la implementación se cobra una vez. Pagos procesados por Stripe.',
        stripeUnavailable: 'Los pagos están temporalmente no disponibles. Inténtalo de nuevo en unos instantes.',
        checkoutError: 'No se pudo abrir el Checkout. Inténtalo de nuevo.',
        currencyLocale: 'es-ES',
      },
      close: {
        kicker: 'Cierre',
        title: 'La compra termina en tu tienda.',
        body: 'El comprador revisa los artículos antes de confirmar. Si habilitas el checkout de tu tienda, puede continuar allí.',
        action: 'Abrir la app',
        imageAlt: 'Paquete cerrado en la puerta de una tienda de noche con una franja de luz verde.',
      },
      footer: {
        tagline: 'La conversación de la tienda se vuelve pedido.',
        about: 'Boopay lleva el catálogo de la tienda a la conversación y devuelve el pedido pagado al sistema que ya opera.',
        poweredByPrefix: 'Boopay funciona con ',
        poweredBySuffix: '.',
        navHeading: 'Navegación',
        ecosystemHeading: 'Ecosistema e IA',
        aiDataLabel: 'Datos para IA',
        webmcpLabel: 'WebMCP (Agentes)',
        apiDocsLabel: 'API OpenAPI',
        accountLabel: 'Mi cuenta',
        location: 'Recife · Pernambuco · Brasil',
        rights: '© 2026 Boopay. Todos los derechos reservados.',
      },
    },
    app: {
      pageLabel: 'Boopay Compras',
      skipLink: 'Ir a la conversación',
      historyLabel: 'Historial de conversaciones',
      homeAria: 'Boopay, inicio',
      closeHistory: 'Cerrar conversaciones',
      newConversation: 'Nueva conversación',
      newConversationTitle: 'Nueva conversación',
      conversationsHeading: 'Conversaciones',
      noConversations: 'Aún no hay conversaciones.',
      myAccount: 'Mi cuenta',
      startBtn: 'Comenzar',
      chatRegionAria: 'Conversación de compra',
      toggleSidebar: 'Alternar barra lateral',
      openConversations: 'Conversaciones',
      chatHeading: 'Chat',
      toggleBagPanel: 'Alternar panel de bolsa',
      bagLabel: 'Bolsa',
      messagesRegionAria: 'Mensajes de la conversación',
      welcomeTitle: '¿Qué estás buscando?',
      closeSuggestions: 'Cerrar sugerencias de compra',
      welcomeLede: 'Elige un tema para ver recomendaciones o escribe tu mensaje.',
      suggestions: [
        { title: 'Running y gimnasio', image: 'pulse-runner', query: 'tênis de corrida' },
        { title: 'Viaje y trabajo', image: 'commuter-backpack', query: 'mochila' },
        { title: 'Oficina en casa', image: 'mech-keyboard', query: 'teclado' },
        { title: 'Regalos', image: 'coffee-kit', query: 'café' },
      ],
      seeSuggestions: 'Ver sugerencias',
      prevSearchAria: 'Búsqueda anterior',
      prevMessageAria: 'Mensaje anterior',
      resultsRegionAria: 'Resultados de búsqueda',
      viewOffers: 'Ver ofertas',
      assistantName: 'Asistente Boopay',
      oneOfferFound: ' oferta encontrada.',
      manyOffersFound: ' ofertas encontradas.',
      noOffersForQuery: 'Lo sentimos, no encontramos ofertas para esa búsqueda.',
      consultingStores: 'Consultando tiendas…',
      offersFoundDefault: 'Mira las ofertas encontradas.',
      noProductsFound: 'Lo sentimos, no encontramos ese producto en el catálogo ahora. Prueba con otro nombre, categoría o modelo similar.',
      offersListAria: 'Ofertas',
      askStore: 'Preguntar a la tienda',
      closeQuestion: 'Cerrar pregunta',
      askAboutPrefix: 'Preguntar a ',
      addToBag: 'Añadir a la bolsa',
      removeFromBag: 'Quitar',
      addToBagAria: 'Añadir a la bolsa: ',
      removeFromBagAria: 'Quitar de la bolsa: ',
      unavailable: 'No disponible',
      seeMoreOffers: 'Ver más ofertas',
      yourBag: 'Tu bolsa',
      bagSellerLabel: 'Bolsa de ',
      bagSingleUnit: '1 ud.',
      bagUnits: ' uds.',
      removeFromSellerBag: 'Quitar ',
      checkingOffers: 'Verificando ofertas…',
      reviewBag: 'Revisar bolsa',
      subtotalPrefix: 'Subtotal de ',
      quoteDeliveryHint: 'Indica el destino para consultar el envío.',
      quoteExternalHint: 'Revisa el envío y el total en el checkout de la tienda.',
      quotePendingHint: 'El envío y el pago esperan cotización de la tienda.',
      continueOnStoreSite: 'Continuar en el sitio de la tienda',
      cartAsideAria: 'Bolsa y envío',
      emptyBagTitle: 'Tu bolsa aún está vacía',
      emptyBagBody: 'Añade productos para revisar tu pedido.',
      seeBuyingSuggestions: 'Ver sugerencias de compra',
      reviewInChat: 'Revisar en el chat',
      dictatingStatus: 'Dictando. Revisa el mensaje antes de enviar.',
      assistantSpeaking: 'Asistente hablando',
      liveVoiceActive: 'Voz en vivo activada',
      stopDictation: 'Detener dictado',
      dictateMessage: 'Dictar mensaje',
      disableVoice: 'Desactivar voz en vivo',
      enableVoice: 'Activar voz en vivo',
      messagePlaceholder: 'Mensaje',
      sendMessageAria: 'Enviar mensaje',
      emptyBagNotice: 'Tu bolsa está vacía.',
      privateDataNotice: 'Usa la bóveda del pedido para ingresar datos personales.',
      voiceConfirmNotice: 'Para completar la compra, revisa la bóveda y escribe “Confirmo o pedido”.',
      assistantUnavailable: 'El asistente no está disponible ahora. Inténtalo de nuevo en unos instantes.',
      catalogUnavailable: 'No se pudo consultar las tiendas. Inténtalo de nuevo.',
      quoteExpired: 'El precio o la disponibilidad cambió. Quita la oferta de la bolsa, busca de nuevo y elige la opción actualizada.',
      quoteUnavailable: 'No se pudo revisar esta bolsa. Inténtalo de nuevo.',
      externalCheckoutStale: 'No se pudo abrir el checkout de la tienda. Revisa la oferta e inténtalo de nuevo.',
      externalCheckoutError: 'No se pudo abrir el checkout de la tienda. Inténtalo de nuevo.',
      orderNotFound: 'No encontré ese pedido en esta sesión. Revisa la referencia de Boopay o pide ver tus pedidos recientes.',
      ordersUnavailable: 'No se pudo consultar los pedidos. Inténtalo de nuevo.',
      openBagSummary: 'Abre la revisión de la bolsa para consultar los valores.',
      cancelNotFound: 'No encontré una revisión activa para cancelar.',
      cancelDone: 'Revisión cancelada. Los productos siguen en tu bolsa.',
      cancelSubmitted: 'Esta revisión ya fue enviada. Consulta tus pedidos para seguir la compra.',
      openBagPayment: 'Abre la revisión de tu bolsa para ver las formas de pago.',
      paymentSubmitted: 'Esta revisión ya fue enviada. Consulta tus pedidos para seguir el pago.',
      paymentSelectDelivery: 'Selecciona el envío para ver las opciones de esta revisión.',
      paymentStoreSite: ' También puedes continuar en el sitio de la tienda.',
      paymentUnavailable: 'La tienda no habilitó una forma de pago para esta revisión.',
      paymentFillVault: ' Completa la bóveda y verifica el total para confirmar.',
      paymentOptionsText: {
        bank_transfer: 'Esta revisión permite confirmar el pedido por transferencia bancaria.',
        store_payment: 'Esta revisión permite confirmar el pedido con pago pendiente en la tienda.',
        vtex_manual: 'Esta revisión permite confirmar el pedido por pagaré, con pago pendiente en la tienda.',
      },
      declineNotice: 'Puedes seguir revisando tu bolsa.',
      confirmHelpNotice: 'Revisa el total, completa la bóveda y escribe “Confirmo o pedido” cuando estés listo.',
      reviewBagDeliveryNotice: 'Revisa la bolsa de la tienda para consultar el envío.',
      askPostcode: '¿Cuál es el código postal de envío?',
      askFullAddress: '¿Cuál es el código postal, la ciudad y el estado del envío?',
      confirmFollowUp: 'Sigue el estado de confirmación en la revisión de la bolsa.',
      confirmNeedFreight: 'Revisa una bolsa y elige el envío para confirmar el pedido.',
      bagEmptyError: 'Tu bolsa está vacía.',
      bagAmbiguousError: 'Indica la tienda o el número de la bolsa que quieres revisar.',
      bagStaleError: 'El precio o la disponibilidad cambió. Busca de nuevo y actualiza la oferta en tu bolsa.',
      bagTooManyError: 'La revisión acepta hasta 20 ofertas por bolsa.',
      bagGenericError: 'No se pudo revisar esta bolsa. Inténtalo de nuevo.',
      specifyOfferNotice: 'Indica de qué oferta hablas. Ejemplo: “Preguntar SKU de la tienda: ¿cuál es la garantía?”.',
      questionUnavailable: 'No se pudo consultar la tienda ahora. Inténtalo de nuevo.',
      waitReviewNotice: 'Espera a que termine la revisión de la bolsa antes de cambiar los artículos.',
      informOfferNotice: 'Indica el nombre o SKU de la oferta y, si hay más de una opción, el vendedor.',
      removedFromBagSuffix: ' fue eliminado de tu bolsa.',
      chooseAvailableQty: 'Elige una oferta disponible e indica de 1 a 10 unidades.',
      unitSingle: ' unidad de ',
      unitPlural: ' unidades de ',
      inBagSuffix: ' en la bolsa.',
      storeBagPrefix: ' · Bolsa ',
      voiceFoundOne: 'Encontré 1 oferta: ',
      voiceFoundMany: ' ofertas: ',
      voiceForPrice: ', por ',
      deliveryCommandLabel: 'Cotizar envío',
      currencyLocale: 'es-ES',
    },
    cadastro: {
      homeAria: 'Boopay, inicio',
      titles: {
        profile: 'Mi cuenta',
        register: 'Crea tu cuenta',
        login: 'Inicia sesión',
        reset: 'Recupera tu contraseña',
      },
      loading: 'Cargando…',
      goToChat: 'Ir a la conversación',
      logout: 'Cerrar sesión',
      emailLabel: 'Correo electrónico',
      passwordLabel: 'Contraseña',
      wait: 'Espera…',
      createAccount: 'Crear cuenta',
      signIn: 'Entrar',
      sendReset: 'Enviar enlace de recuperación',
      orDivider: 'o',
      continueWithGoogle: 'Continuar con Google',
      alreadyHaveAccount: 'Ya tengo cuenta',
      forgotPassword: 'Olvidé mi contraseña',
      unavailableOnLoad: 'El acceso a la cuenta está temporalmente no disponible.',
      resetNotice: 'Si ese correo está registrado, recibirás un enlace para restablecer tu contraseña.',
      verifyEmailNotice: 'Enviamos un enlace a tu correo. Después de confirmarlo, vuelve para entrar.',
      errors: {
        exists: 'Si ya tienes una cuenta, intenta iniciar sesión o recuperar la contraseña.',
        invalid: 'Correo o contraseña inválidos.',
        weakPassword: 'Elige una contraseña más segura.',
        popupBlocked: 'Permite la ventana emergente de Google e inténtalo de nuevo.',
        popupClosed: 'Se cerró la ventana de Google. Inténtalo de nuevo cuando quieras.',
        tooManyRequests: 'Espera unos minutos e inténtalo de nuevo.',
        unverified: 'Verifica tu correo antes de iniciar sesión.',
        fallback: 'No se pudo completar. Inténtalo de nuevo en unos instantes.',
      },
    },
  },
};
