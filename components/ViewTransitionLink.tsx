"use client";

import type { ComponentProps, MouseEvent } from "react";
import { IntlLink } from "@/i18n/navigation-base";
import { useViewTransitionNav } from "@/components/ViewTransitions";

/**
 * `Link` з `@/i18n/navigation` — той самий next-intl Link (пропси, prefetch, мова),
 * плюс перехресне згасання сторінок (components/ViewTransitions.tsx).
 *
 * Перехоплює ЛИШЕ звичайний лівий клік (без Ctrl/⌘/Shift/Alt, без `target`,
 * без `download`) по внутрішній адресі ІНШОЇ сторінки. Власний `onClick` викликача
 * іде першим; якщо він сам скасував перехід (`preventDefault`) — не втручаємось.
 * Ми робимо `preventDefault`, і Next Link бачить це й свого переходу не починає.
 * Поза провайдером (адмінка) — звичайний Link.
 */
type Props = ComponentProps<typeof IntlLink>;

export default function Link(props: Props) {
  const vt = useViewTransitionNav();
  const { onClick } = props;

  const handleClick = (e: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e);
    if (!vt || e.defaultPrevented) return;
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.currentTarget;
    if ((a.target && a.target !== "_self") || a.hasAttribute("download")) return;
    // Next Link з `replace`/`scroll={false}` — особливий перехід; лишаємо його Next.
    if (props.replace || props.scroll === false) return;
    let url: URL;
    try {
      url = new URL(a.href, window.location.href);
    } catch {
      return;
    }
    if (vt.navigate(url)) e.preventDefault();
  };

  return <IntlLink {...props} onClick={handleClick} />;
}
