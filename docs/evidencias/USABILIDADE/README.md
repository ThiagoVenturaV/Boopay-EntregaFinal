# Usabilidade — leitura de código em 5/11/2026

Não houve passagem no navegador, teclado real, viewport estreito nem leitor de tela.

O que o código mostra:

- A conversa usa foco visível em `.boopay-chat-page :focus-visible`.
- Os campos de cupom da sacola e do checkout não tinham nome acessível. Passaram a ter `aria-label`, e o erro usa `role="alert"` ligado ao campo.
- Painel e perfil 360 usam a classe `ops-page`: alvo de toque com 44px, texto de campo em 16px e contorno no foco.
- Painel e perfil já tinham texto de carregamento e de erro. O perfil pede confirmação antes de apagar.

Não verificado: sessão expirada, foco preso no diálogo de checkout, ordem de tabulação da compra inteira, e leitura em celular.
