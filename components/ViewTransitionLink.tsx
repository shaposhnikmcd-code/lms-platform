"use client";

import type { ComponentProps, MouseEvent, PointerEvent } from "react";
import { IntlLink } from "@/i18n/navigation-base";
import { useViewTransitionNav } from "@/components/ViewTransitions";

/**
 * `Link` з `@/i18n/navigation` — той самий next-intl Link (пропси, prefetch, мова),
 * плюс перехресне згасання сторінок (components/ViewTransitions.tsx).
 *
 * Перехоплює ЛИШЕ звичайний лівий клік (без Ctrl/⌘/Shift/Alt, без `target`,
 * без `download`) по внутрішній адресі ІНШОЇ сторінки. Власні `onPointerDown` і
 * `onClick` викликача ідуть першими; якщо вони самі скасували подію
 * (`preventDefault`) — не втручаємось.
 * На `pointerdown` підсвічуємо пункт меню заздалегідь (~80–120 мс до `click`),
 * а на `click` робимо `preventDefault` і ведемо перехід через ViewTransitions.
 * Поза провайдером (адмінка) — звичайний Link.
 */
type Props = ComponentProps<typeof IntlLink>;

function resolveInternalUrl(
  e: MouseEvent<HTMLAnchorElement> | PointerEvent<HTMLAnchorElement>,
  props: Props,
): URL | null {
  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return null;
  const a = e.currentTarget;
  if ((a.target && a.target !== "_self") || a.hasAttribute("download")) return null;
  // Next Link з `replace`/`scroll={false}` — особливий перехід; лишаємо його Next.
  if (props.replace || props.scroll === false) return null;
  try {
    return new URL(a.href, window.location.href);
  } catch {
    return null;
  }
}

export default function Link(props: Props) {
  const vt = useViewTransitionNav();
  const { onClick, onPointerDown } = props;

  const handlePointerDown = (e: PointerEvent<HTMLAnchorElement>) => {
    onPointerDown?.(e);
    if (!vt || e.defaultPrevented) return;
    const url = resolveInternalUrl(e, props);
    if (url) vt.highlight(url);
  };

  const handleClick = (e: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e);
    if (!vt || e.defaultPrevented) return;
    const url = resolveInternalUrl(e, props);
    if (url && vt.navigate(url)) e.preventDefault();
  };

  return <IntlLink {...props} onPointerDown={handlePointerDown} onClick={handleClick} />;
}
