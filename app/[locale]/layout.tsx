import { NextIntlClientProvider } from "next-intl";
import { getMessages, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { routing } from "@/i18n/routing";
import SessionProviderWrapper from "@/components/SessionProviderWrapper";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import CookieBanner from "@/components/CookieBanner";
import { getHiddenSitePaths } from "@/lib/sitePages";
import HtmlLang from "@/components/HtmlLang";
import ViewTransitions from "@/components/ViewTransitions";
import { HTML_LANG, normalizeLocale } from "@/lib/seo";
import "../globals.css";

// Усі три мови збираються під час білду: без цього Next не знав, які `locale`
// бувають, і рендерив кожну публічну сторінку функцією на кожен запит (ƒ),
// навіть там, де стоїть `revalidate` (ISR не працював).
export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}

export default async function LocaleLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;

  if (!routing.locales.includes(locale as "uk" | "pl" | "en")) {
    notFound();
  }
  // До БУДЬ-ЯКОГО виклику next-intl: інакше він читає мову із заголовків запиту,
  // і все дерево стає динамічним.
  setRequestLocale(locale);

  // Свідомо НЕ викликаємо getServerSession() — це робило весь tree dynamic
  // і ламало ISR для маркетингових сторінок. SessionProvider підтягне session
  // client-side через /api/auth/session при потребі (useSession в Navbar/AuthButtons).
  const messages = await getMessages({ locale });
  // Сторінки, які адмін сховав із меню. Читання кешоване з тегом — layout лишається статичним.
  const hiddenPaths = await getHiddenSitePaths();

  return (
    <NextIntlClientProvider locale={locale} messages={messages}>
      <HtmlLang lang={HTML_LANG[normalizeLocale(locale)]} />
      <SessionProviderWrapper>
        {/* Перехресне згасання сторінок (View Transitions): перехоплює кліки по Link
            з @/i18n/navigation, шапка нерухома, пігулка меню пливе (components/ViewTransitions.tsx). */}
        <ViewTransitions>
          <Navbar hiddenPaths={hiddenPaths} />
          <main className="flex-1">{children}</main>
          <Footer />
          <CookieBanner />
        </ViewTransitions>
      </SessionProviderWrapper>
    </NextIntlClientProvider>
  );
}
