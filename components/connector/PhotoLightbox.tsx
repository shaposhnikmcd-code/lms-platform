'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/// Перегляд фото на весь екран: гортання (стрілки, ←/→, свайп), збільшення (клік, подвійний тап,
/// pinch, коліщатко миші / трекпад-pinch у точку під курсором) з перетягуванням, закриття (хрестик, Esc, клік по тлу). Без залежностей.

export interface PhotoLightboxLabels {
  dialog: string;
  close: string;
  prev: string;
  next: string;
  zoomIn: string;
  zoomOut: string;
  /// Підпис мініатюри; `{n}` — номер фото.
  goTo: string;
}

interface Props {
  images: string[];
  startIndex?: number;
  alt: string;
  labels: PhotoLightboxLabels;
  onClose: () => void;
}

const MAX_SCALE = 4;
const CLICK_SCALE = 2;
const MOVE_THRESHOLD = 6;
const SWIPE_DISTANCE = 50;
const DOUBLE_TAP_MS = 320;

interface Gesture {
  pointers: Map<number, { x: number; y: number }>;
  startX: number;
  startY: number;
  startPan: { x: number; y: number };
  moved: boolean;
  pinchDist: number;
  pinchScale: number;
  lastTap: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export default function PhotoLightbox({ images, startIndex = 0, alt, labels, onClose }: Props) {
  const count = images.length;
  const [index, setIndex] = useState(() => clamp(startIndex, 0, Math.max(0, count - 1)));
  const [scale, setScale] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const [mounted, setMounted] = useState(false);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const g = useRef<Gesture>({
    pointers: new Map(), startX: 0, startY: 0, startPan: { x: 0, y: 0 },
    moved: false, pinchDist: 0, pinchScale: 1, lastTap: 0,
  });
  /// Свіжі значення для обробників подій без перепідписки.
  const live = useRef({ scale, pan });
  live.current = { scale, pan };

  useEffect(() => setMounted(true), []);

  const clampPan = useCallback((p: { x: number; y: number }, s: number) => {
    const img = imgRef.current;
    if (!img || s <= 1) return { x: 0, y: 0 };
    const maxX = (img.offsetWidth * (s - 1)) / 2;
    const maxY = (img.offsetHeight * (s - 1)) / 2;
    return { x: clamp(p.x, -maxX, maxX), y: clamp(p.y, -maxY, maxY) };
  }, []);

  const resetZoom = useCallback(() => { setScale(1); setPan({ x: 0, y: 0 }); }, []);

  const go = useCallback((delta: number) => {
    if (count < 2) return;
    setIndex((i) => (i + delta + count) % count);
    resetZoom();
  }, [count, resetZoom]);

  const zoomAt = useCallback((clientX: number | null, clientY: number | null) => {
    if (live.current.scale > 1) { resetZoom(); return; }
    const img = imgRef.current;
    let p = { x: 0, y: 0 };
    if (img && clientX !== null && clientY !== null) {
      const r = img.getBoundingClientRect();
      p = { x: clientX - (r.left + r.width / 2), y: clientY - (r.top + r.height / 2) };
    }
    const next = { x: -(CLICK_SCALE - 1) * p.x, y: -(CLICK_SCALE - 1) * p.y };
    setScale(CLICK_SCALE);
    setPan(clampPan(next, CLICK_SCALE));
  }, [clampPan, resetZoom]);

  // Скрол сторінки під вікном заблоковано; фокус — усередині, після закриття — на попередньому елементі.
  useEffect(() => {
    const prevFocus = document.activeElement as HTMLElement | null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
      prevFocus?.focus?.();
    };
  }, []);

  useEffect(() => {
    if (mounted) dialogRef.current?.focus();
  }, [mounted]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); onClose(); return; }
      if (e.key === 'ArrowLeft') { e.preventDefault(); go(-1); return; }
      if (e.key === 'ArrowRight') { e.preventDefault(); go(1); return; }
      if (e.key === 'Tab') {
        const nodes = dialogRef.current?.querySelectorAll<HTMLElement>('button:not([disabled])');
        if (!nodes || nodes.length === 0) { e.preventDefault(); return; }
        const first = nodes[0];
        const last = nodes[nodes.length - 1];
        const active = document.activeElement;
        if (e.shiftKey && (active === first || active === dialogRef.current)) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [go, onClose]);

  // Коліщатко / трекпад-pinch (wheel + ctrlKey): плавне збільшення ×1…×4 у точку під курсором.
  // Слухач не пасивний — інакше preventDefault не зупинить прокрутку сторінки під вікном.
  useEffect(() => {
    const el = dialogRef.current;
    if (!mounted || !el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const img = imgRef.current;
      if (!img) return;
      const { scale: s, pan: p } = live.current;
      let dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 100 : e.deltaY;
      dy = clamp(dy, -120, 120);
      const k = e.ctrlKey ? 0.012 : 0.0018;
      const next = clamp(s * Math.exp(-dy * k), 1, MAX_SCALE);
      if (next === s) return;
      if (next < 1.02) { resetZoom(); return; }
      // Центр фото без transform = центр сцени (фото центроване); так не залежимо від анімації.
      const r = (img.parentElement ?? img).getBoundingClientRect();
      const dx0 = e.clientX - (r.left + r.width / 2 + p.x);
      const dy0 = e.clientY - (r.top + r.height / 2 + p.y);
      const ratio = 1 - next / s;
      const np = clampPan({ x: p.x + dx0 * ratio, y: p.y + dy0 * ratio }, next);
      live.current = { scale: next, pan: np };
      setScale(next);
      setPan(np);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [mounted, clampPan, resetZoom]);

  const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

  const onPointerDown = (e: React.PointerEvent<HTMLImageElement>) => {
    const s = g.current;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    s.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (s.pointers.size === 1) {
      s.startX = e.clientX; s.startY = e.clientY;
      s.startPan = live.current.pan;
      s.moved = false;
      setDragging(true);
    } else if (s.pointers.size === 2) {
      const [a, b] = Array.from(s.pointers.values());
      s.pinchDist = dist(a, b);
      s.pinchScale = live.current.scale;
      s.moved = true;
    }
  };

  const onPointerMove = (e: React.PointerEvent<HTMLImageElement>) => {
    const s = g.current;
    if (!s.pointers.has(e.pointerId)) return;
    s.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (s.pointers.size >= 2) {
      const [a, b] = Array.from(s.pointers.values());
      if (s.pinchDist > 0) {
        const next = clamp(s.pinchScale * (dist(a, b) / s.pinchDist), 1, MAX_SCALE);
        setScale(next);
        setPan((p) => clampPan(p, next));
      }
      return;
    }
    const dx = e.clientX - s.startX;
    const dy = e.clientY - s.startY;
    if (!s.moved && Math.hypot(dx, dy) > MOVE_THRESHOLD) s.moved = true;
    if (s.moved && live.current.scale > 1) {
      setPan(clampPan({ x: s.startPan.x + dx, y: s.startPan.y + dy }, live.current.scale));
    }
  };

  const onPointerUp = (e: React.PointerEvent<HTMLImageElement>) => {
    const s = g.current;
    if (!s.pointers.has(e.pointerId)) return;
    const wasPinch = s.pointers.size >= 2;
    s.pointers.delete(e.pointerId);
    if (wasPinch) {
      if (s.pointers.size === 1) {
        // Один палець лишився — далі тягнемо від його поточного місця.
        const rest = Array.from(s.pointers.values())[0];
        s.startX = rest.x; s.startY = rest.y; s.startPan = live.current.pan;
      }
      if (live.current.scale < 1.05) resetZoom();
      return;
    }
    setDragging(false);
    const dx = e.clientX - s.startX;
    const dy = e.clientY - s.startY;
    if (!s.moved) {
      // Клік мишею — збільшити/повернути; на дотик — подвійний тап.
      if (e.pointerType === 'mouse') { zoomAt(e.clientX, e.clientY); return; }
      const now = Date.now();
      if (now - s.lastTap < DOUBLE_TAP_MS) { s.lastTap = 0; zoomAt(e.clientX, e.clientY); }
      else s.lastTap = now;
      return;
    }
    if (live.current.scale <= 1 && Math.abs(dx) > SWIPE_DISTANCE && Math.abs(dx) > Math.abs(dy) * 1.2) {
      go(dx < 0 ? 1 : -1);
    }
  };

  const onPointerCancel = (e: React.PointerEvent<HTMLImageElement>) => {
    g.current.pointers.delete(e.pointerId);
    setDragging(false);
  };

  if (!mounted || count === 0) return null;

  const zoomed = scale > 1;
  const ctrl = 'inline-flex h-12 w-12 items-center justify-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/25 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#F2C76D]';

  return createPortal(
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={labels.dialog}
      tabIndex={-1}
      className="fixed inset-0 z-[10000] flex flex-col outline-none"
      style={{ background: 'rgba(8,10,14,0.97)' }}
      data-photo-lightbox
    >
      {/* Верх: лічильник, збільшення, закрити */}
      <div className="relative z-10 flex items-center justify-between px-4 pt-3 sm:px-6">
        <span className="min-w-[64px] text-[15px] font-semibold tabular-nums text-white/85" aria-live="polite">
          {count > 1 ? `${index + 1} / ${count}` : ''}
        </span>
        <div className="flex items-center gap-2">
          <button type="button" className={ctrl} onClick={() => (zoomed ? resetZoom() : zoomAt(null, null))} aria-label={zoomed ? labels.zoomOut : labels.zoomIn}>
            <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="11" cy="11" r="7" /><path d="M21 21l-4.3-4.3M8 11h6" />{!zoomed && <path d="M11 8v6" />}
            </svg>
          </button>
          <button type="button" className={ctrl} onClick={onClose} aria-label={labels.close}>
            <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M5 5l14 14M19 5L5 19" /></svg>
          </button>
        </div>
      </div>

      {/* Сцена: клік по тлу закриває, по фото — збільшує */}
      <div
        className={`absolute inset-0 flex items-center justify-center overflow-hidden px-2 pt-[60px] sm:px-16 ${count > 1 ? 'pb-[60px] sm:pb-[108px]' : 'pb-[60px]'}`}
        onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          ref={imgRef}
          src={images[index]}
          alt={alt}
          draggable={false}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerCancel}
          className="max-h-full max-w-full select-none object-contain"
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${scale})`,
            transition: dragging ? 'none' : 'transform 0.2s ease-out',
            touchAction: 'none',
            cursor: zoomed ? (dragging ? 'grabbing' : 'grab') : 'zoom-in',
          }}
        />
        {count > 1 && (
          <>
            <button type="button" className={`${ctrl} absolute left-2 top-1/2 -translate-y-1/2 sm:left-4`} onClick={() => go(-1)} aria-label={labels.prev}>
              <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M15 5l-7 7 7 7" /></svg>
            </button>
            <button type="button" className={`${ctrl} absolute right-2 top-1/2 -translate-y-1/2 sm:right-4`} onClick={() => go(1)} aria-label={labels.next}>
              <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 5l7 7-7 7" /></svg>
            </button>
          </>
        )}
      </div>

      {/* Мініатюри — лише на десктопі */}
      {count > 1 && (
        <div className="absolute inset-x-0 bottom-0 z-10 hidden justify-center gap-2.5 px-6 pb-4 pt-2 sm:flex">
          {images.map((src, i) => (
            <button
              key={src}
              type="button"
              onClick={() => { setIndex(i); resetZoom(); }}
              aria-label={labels.goTo.replace('{n}', String(i + 1))}
              aria-current={i === index}
              className="relative h-[64px] w-[52px] overflow-hidden rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-[#F2C76D]"
              style={{ border: i === index ? '2px solid #F2C76D' : '2px solid transparent', opacity: i === index ? 1 : 0.6 }}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={src} alt="" className="h-full w-full object-cover" draggable={false} />
            </button>
          ))}
        </div>
      )}
    </div>,
    document.body,
  );
}
