import type { Metadata } from 'next';
import { MahoragaWidget } from './mahoraga-widget';
import { WebMcpBridge } from './webmcp/webmcp-bridge';
import './globals.css';

export const metadata: Metadata = {
  title: 'Boopay',
  description:
    'Você diz o que precisa. O Boopay mostra o preço da loja e só cobra depois do seu sim.',
  icons: {
    icon: '/brand/boo-eyes.svg',
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="pt-BR">
      <body>
        {children}
        <WebMcpBridge />
        <MahoragaWidget />
      </body>
    </html>
  );
}
