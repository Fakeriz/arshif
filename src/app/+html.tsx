import { ScrollViewStyleReset } from 'expo-router/html';
import type { PropsWithChildren } from 'react';

const TITLE = 'Arshif: Catatan keuangan pribadi lintas mata uang';
const DESCRIPTION = 'Catat pemasukan, pengeluaran, struk belanja, mutasi PDF, anggaran, dan aset dalam IDR, MYR, TRY, serta USD.';
const THEME_BOOTSTRAP = `(function(){try{var m=localStorage.getItem('arshif.themeMode');var dark=m==='dark'||(m!=='light'&&matchMedia('(prefers-color-scheme:dark)').matches);var bg=dark?'#0D0D0D':'#E5E5E2';var r=document.documentElement;r.style.colorScheme=dark?'dark':'light';r.style.backgroundColor=bg;var tc=document.querySelector('meta[name="theme-color"]');if(tc)tc.setAttribute('content',bg);}catch(e){}})();`;

/**
 * Shell HTML statis untuk Expo Web: menyetel metadata sosial, warna latar, dan color-scheme lebih awal
 * agar tidak terjadi kilasan tema sebelum bundel JS dimuat.
 */
export default function Root({ children }: PropsWithChildren) {
  return (
    <html lang="id">
      <head>
        <meta charSet="utf-8" />
        <meta httpEquiv="X-UA-Compatible" content="IE=edge" />
        <meta name="viewport" content="width=device-width, initial-scale=1, shrink-to-fit=no, viewport-fit=cover" />
        <title>{TITLE}</title>
        <meta name="description" content={DESCRIPTION} />
        <meta name="theme-color" content="#E5E5E2" />
        <meta property="og:type" content="website" />
        <meta property="og:site_name" content="Arshif" />
        <meta property="og:title" content={TITLE} />
        <meta property="og:description" content={DESCRIPTION} />
        <meta name="twitter:card" content="summary" />
        <meta name="twitter:title" content={TITLE} />
        <meta name="twitter:description" content={DESCRIPTION} />
        <ScrollViewStyleReset />
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOTSTRAP }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
