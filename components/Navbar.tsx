"use client";

import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { Link, useRouter } from "@/i18n/navigation";
import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FaBars, FaTimes, FaChevronDown } from "react-icons/fa";
import AuthButtons from "@/components/AuthButtons";
import LanguageSwitcher from "@/components/LanguageSwitcher";
import { useIntentPrefetch } from "@/lib/useIntentPrefetch";
import { useViewTransitionNav } from "@/components/ViewTransitions";

export default function Navbar({ hiddenPaths = [] }: { hiddenPaths?: string[] }) {
  const pathname = usePathname();
  const router = useRouter();
  // Наведення гріє лише статичні сторінки з вимкненим авто-prefetch (lib/useIntentPrefetch.ts).
  const { intentProps } = useIntentPrefetch({ router });
  // Куди людина щойно клікнула — пігулка переходить туди в тому ж згасанні, що й
  // сторінка, не чекаючи адреси (components/ViewTransitions.tsx).
  const pendingHref = useViewTransitionNav()?.pendingHref ?? null;
  const activePathname = pendingHref ?? pathname;
  const [menuOpen, setMenuOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [morePos, setMorePos] = useState<{ top: number; right: number } | null>(null);
  const moreRef = useRef<HTMLDivElement | null>(null);
  const moreBtnRef = useRef<HTMLButtonElement | null>(null);
  const linksContainerRef = useRef<HTMLDivElement | null>(null);
  const measureRef = useRef<HTMLDivElement | null>(null);
  const [overflowCount, setOverflowCount] = useState(0);
  const t = useTranslations("Navigation");

  useEffect(() => { setMounted(true); }, []);

  const isActivePath = (path: string) => {
    const clean = activePathname.replace(/^\/(uk|pl|en)/, '') || '/';
    if (path === '/') return clean === '/';
    return clean === path || clean.startsWith(path + '/');
  };

  const linkClass = (path: string) =>
    `px-2 py-1 transition-all duration-300 rounded-md whitespace-nowrap ${
      isActivePath(path)
        ? "bg-[#1C3A2E] text-white"
        : "text-[#1C3A2E] hover:text-[#D4A843]"
    }`;

  // prefetch=false для рідко відвідуваних сторінок: клієнт все ще отримає їх
  // при кліку (лише +100-300 ms), але сервер не буде довбаним RSC-prefetch-ами
  // на кожен візит (було до 15 _rsc= на сторінку).
  // warmOnIntent — сторінка статична (ISR, віддається з CDN без функції й бази), тож
  // її можна передзавантажити на НАВЕДЕННЯ; авто-prefetch у видимій зоні лишається
  // вимкненим. /gift — динамічна (ціни й перемикачі на кожен запит), її не гріємо.
  type NavLink = { href: string; label: string; prefetch?: false; warmOnIntent?: true };

  // Порядок від найважливішого до найменш — overflow тікає у "Ще" з кінця.
  // Сторінки, сховані адміном («Сторінки сайту» на головній адмінки), у меню не потрапляють.
  const allLinks: NavLink[] = ([
    { href: "/", label: t("home") },
    { href: "/courses", label: t("courses") },
    { href: "/yearly-program", label: t("yearly-program") },
    { href: "/consultations", label: t("consultations") },
    { href: "/games", label: t("games") },
    { href: "/gift", label: t("gift"), prefetch: false },
    { href: "/news", label: t("news") },
    { href: "/contacts", label: t("contacts") },
    { href: "/charity", label: t("charity"), prefetch: false, warmOnIntent: true },
    { href: "/partners", label: t("partners"), prefetch: false, warmOnIntent: true },
    { href: "/additional-materials", label: t("additionalMaterials"), prefetch: false, warmOnIntent: true },
  ] as NavLink[]).filter((l) => !hiddenPaths.includes(l.href));

  const isActive = (path: string) => isActivePath(path);

  // Обробники пункту меню: передзавантаження на намір — лише warmOnIntent;
  // `onClick` — закрити меню. Підсвітку після кліку веде ViewTransitions.
  const navLinkProps = (link: NavLink, onClick?: () => void) => ({
    ...(link.warmOnIntent ? intentProps(link.href) : {}),
    ...(onClick ? { onClick } : {}),
  });

  const inlineCount = allLinks.length - overflowCount;
  const inlineLinks = allLinks.slice(0, inlineCount);
  const dropdownLinks = allLinks.slice(inlineCount);
  const showMore = dropdownLinks.length > 0;
  const isMoreActive = dropdownLinks.some((l) => isActivePath(l.href));
  // «Пігулка» активного пункту має власне імʼя переходу: браузер веде її від старого
  // пункту до нового, поки сторінка під нею згасає. Імʼя — рівно на ОДНОМУ видимому
  // елементі (два однакові імена скасували б перехід): активний пункт рядка або «Ще».
  const pillStyle = { viewTransitionName: "nav-pill" } as const;

  // Динамічний overflow: вимірюємо ширину кожного посилання + кнопки "Ще"
  // у прихованому контейнері, рахуємо скільки вліземо в доступну ширину.
  // ResizeObserver на реальному контейнері викликає перерахунок при resize/zoom.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const compute = () => {
      const container = linksContainerRef.current;
      const measure = measureRef.current;
      if (!container || !measure) return;
      const available = container.clientWidth;
      const children = Array.from(measure.children) as HTMLElement[];
      const linkWidths = children.slice(0, allLinks.length).map((el) => el.getBoundingClientRect().width);
      const moreWidth = children[allLinks.length]?.getBoundingClientRect().width ?? 0;
      const gap = 4; // gap-1 = 0.25rem

      const fullTotal = linkWidths.reduce((s, x) => s + x, 0) + gap * Math.max(0, linkWidths.length - 1);
      // -1 px tolerance проти sub-pixel округлень
      if (fullTotal <= available + 1) {
        setOverflowCount(0);
        return;
      }
      // Не вміщається все — потрібна кнопка "Ще". Знаходимо максимальне k.
      let kept = 0;
      let acc = moreWidth;
      for (let i = 0; i < linkWidths.length; i++) {
        const nextAcc = acc + linkWidths[i] + gap;
        if (nextAcc > available + 1) break;
        acc = nextAcc;
        kept = i + 1;
      }
      setOverflowCount(linkWidths.length - kept);
    };

    compute();
    const ro = new ResizeObserver(compute);
    if (linksContainerRef.current) ro.observe(linksContainerRef.current);
    window.addEventListener("resize", compute);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", compute);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allLinks.length, t]);

  // Закриваємо dropdown при кліку поза ним або Escape
  useEffect(() => {
    if (!moreOpen) return;
    const onClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (moreRef.current && moreRef.current.contains(target)) return;
      if (target instanceof Element && target.closest("[data-more-dropdown]")) return;
      setMoreOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMoreOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [moreOpen]);

  // Позиціювання Portal-дропдауну "Ще" — оновлюємо при resize/scroll.
  // На resize ref-кнопки може стати null (overflowCount→0 ховає "Ще"); guard'имо
  // кожен виклик, а в такому стані просто закриваємо dropdown.
  useEffect(() => {
    if (!moreOpen) return;
    const updatePos = () => {
      const btn = moreBtnRef.current;
      if (!btn) { setMoreOpen(false); return; }
      const r = btn.getBoundingClientRect();
      setMorePos({ top: r.bottom + 8, right: Math.max(8, window.innerWidth - r.right) });
    };
    updatePos();
    window.addEventListener("resize", updatePos);
    window.addEventListener("scroll", updatePos, true);
    return () => {
      window.removeEventListener("resize", updatePos);
      window.removeEventListener("scroll", updatePos, true);
    };
  }, [moreOpen]);

  // Закриваємо обидва меню при переході на іншу сторінку (інакше mobile panel
  // лишається відкритою при back/forward, а "Ще" — при client-nav без кліку).
  useEffect(() => {
    setMoreOpen(false);
    setMenuOpen(false);
  }, [pathname]);

  return (
    <>
      <nav className="bg-white shadow-md sticky top-0 z-50 backdrop-blur-sm bg-white/90">
        <div className="container mx-auto px-4">

          {/* Desktop — від xl (1280px) */}
          <div className="hidden xl:flex items-center h-16 gap-3">
            <Link href="/" className="flex items-center group flex-shrink-0">
              <div className="relative overflow-hidden rounded-full transition-transform duration-300 group-hover:scale-110">
                <Image src="/logo.jpg" alt="UIMP" width={40} height={40} className="rounded-full" />
              </div>
            </Link>
            <div
              ref={linksContainerRef}
              className="flex-1 min-w-0 flex items-center justify-end gap-1"
              style={{ fontSize: 'clamp(10px, 1vw, 14px)' }}
            >
              {inlineLinks.map((link) => (
                <Link
                  key={link.href}
                  href={link.href}
                  prefetch={link.prefetch}
                  {...navLinkProps(link)}
                  style={isActivePath(link.href) ? pillStyle : undefined}
                  className={linkClass(link.href)}
                >
                  {link.label}
                </Link>
              ))}
              {showMore && (
                <div className="relative" ref={moreRef}>
                  <button
                    ref={moreBtnRef}
                    type="button"
                    onClick={() => setMoreOpen((v) => !v)}
                    aria-haspopup="menu"
                    aria-expanded={moreOpen}
                    style={isMoreActive ? pillStyle : undefined}
                    className={`px-2 py-1 transition-all duration-300 rounded-md whitespace-nowrap inline-flex items-center gap-1 ${
                      isMoreActive || moreOpen
                        ? "bg-[#1C3A2E] text-white"
                        : "text-[#1C3A2E] hover:text-[#D4A843]"
                    }`}
                  >
                    <span>{t("more")}</span>
                    <FaChevronDown
                      size={10}
                      className={`transition-transform duration-200 ${moreOpen ? "rotate-180" : ""}`}
                    />
                  </button>
                  {mounted && moreOpen && morePos && createPortal(
                    <div
                      data-more-dropdown
                      role="menu"
                      className="bg-white rounded-lg border border-black/5 py-1"
                      style={{
                        position: 'fixed',
                        top: morePos.top,
                        right: morePos.right,
                        minWidth: 200,
                        boxShadow: '0 8px 24px rgba(0,0,0,0.12)',
                        zIndex: 9999,
                      }}
                    >
                      {dropdownLinks.map((link) => (
                        <Link
                          key={link.href}
                          href={link.href}
                          prefetch={link.prefetch}
                          role="menuitem"
                          {...navLinkProps(link, () => setMoreOpen(false))}
                          className={`block px-4 py-2 text-sm whitespace-nowrap transition-colors ${
                            isActivePath(link.href)
                              ? "bg-[#1C3A2E] text-white"
                              : "text-[#1C3A2E] hover:bg-[#E8F5E0] hover:text-[#D4A843]"
                          }`}
                        >
                          {link.label}
                        </Link>
                      ))}
                    </div>,
                    document.body
                  )}
                </div>
              )}
            </div>
            <div className="flex items-center gap-2 flex-shrink-0">
              <LanguageSwitcher />
              <AuthButtons />
            </div>
            {/* Прихований контейнер для вимірювання ширини посилань.
                Той самий fontSize/padding/whiteSpace — тому getBoundingClientRect
                повертає точну ширину inline-варіанту. */}
            <div
              ref={measureRef}
              aria-hidden="true"
              style={{
                position: 'absolute',
                visibility: 'hidden',
                pointerEvents: 'none',
                left: -99999,
                top: 0,
                display: 'flex',
                gap: 4,
                fontSize: 'clamp(10px, 1vw, 14px)',
                whiteSpace: 'nowrap',
              }}
            >
              {allLinks.map((link) => (
                <span key={link.href} className="px-2 py-1 rounded-md whitespace-nowrap">
                  {link.label}
                </span>
              ))}
              <span className="px-2 py-1 rounded-md inline-flex items-center gap-1 whitespace-nowrap">
                {t("more")}
                <FaChevronDown size={10} />
              </span>
            </div>
          </div>

          {/* Mobile/Tablet header — до xl */}
          <div className="flex xl:hidden items-center h-16 gap-3">
            <Link href="/" className="flex items-center group flex-shrink-0">
              <div className="relative overflow-hidden rounded-full transition-transform duration-300 group-hover:scale-110">
                <Image src="/logo.jpg" alt="UIMP" width={40} height={40} className="rounded-full" />
              </div>
            </Link>
            <div className="flex items-center gap-3 ml-auto flex-shrink-0">
              <LanguageSwitcher />
              <AuthButtons />
              <button
                onClick={() => setMenuOpen(prev => !prev)}
                className="p-2 rounded-lg text-[#1C3A2E] hover:bg-[#E8F5E0] transition-colors"
                aria-label="Меню"
              >
                {menuOpen ? <FaTimes size={20} /> : <FaBars size={20} />}
              </button>
            </div>
          </div>
        </div>
      </nav>

      {/* Overlay — поза nav, щоб уникнути stacking context конфліктів */}
      {menuOpen && (
        <div
          className="xl:hidden fixed inset-0 bg-black/40"
          style={{ top: '64px', zIndex: 55 }}
          onClick={() => setMenuOpen(false)}
        />
      )}

      {/* Right side panel — поза nav */}
      <div
        className="xl:hidden fixed top-16 right-0 h-[calc(100vh-64px)] bg-white shadow-2xl overflow-y-auto transition-transform duration-300 ease-in-out"
        style={{
          width: '280px',
          zIndex: 60,
          transform: menuOpen ? 'translateX(0)' : 'translateX(100%)',
          pointerEvents: menuOpen ? 'auto' : 'none',
          borderLeft: '1px solid rgba(28,58,46,0.1)',
        }}
      >
        <div className="px-4 py-4">
          {allLinks.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              prefetch={link.prefetch}
              {...navLinkProps(link, () => setMenuOpen(false))}
              style={{
                display: 'block',
                padding: '10px 14px',
                borderRadius: '10px',
                fontSize: '14px',
                fontWeight: isActive(link.href) ? 600 : 400,
                color: isActive(link.href) ? 'white' : '#1C3A2E',
                background: isActive(link.href) ? '#1C3A2E' : 'transparent',
                textDecoration: 'none',
                transition: 'all 0.2s ease',
                marginBottom: '2px',
              }}
            >
              {link.label}
            </Link>
          ))}
        </div>
      </div>
    </>
  );
}