'use client';

import { useEffect, useState } from 'react';
import { SITE_PAGES, type SitePageKey } from '@/lib/sitePagesRules';

type Theme = 'dark' | 'light';

/// «Сторінки сайту» на головній адмінки: сховати порожню сторінку з меню сайту і повернути.
/// Схована сторінка зникає з меню й мапи сайту, а за прямим посиланням відповідає «не знайдено».
export default function SitePagesPanel({ theme = 'light' }: { theme?: Theme }) {
  const dark = theme === 'dark';
  const [pages, setPages] = useState<Record<SitePageKey, boolean> | null>(null);
  const [busy, setBusy] = useState<SitePageKey | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/admin/site-pages')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d) => setPages(d.pages))
      .catch(() => setError('Не вдалося завантажити'));
  }, []);

  async function toggle(key: SitePageKey, visible: boolean) {
    setBusy(key);
    setError(null);
    try {
      const res = await fetch('/api/admin/site-pages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key, visible }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Помилка');
      setPages(data.pages);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Помилка');
    } finally {
      setBusy(null);
    }
  }

  const muted = dark ? 'text-slate-500' : 'text-stone-500';

  return (
    <div>
      <h3 className={`text-[13px] font-semibold tracking-tight ${dark ? 'text-white' : 'text-stone-900'}`}>Сторінки сайту</h3>
      <p className={`text-[11px] mt-0.5 mb-2.5 ${muted}`}>Вимкнена сторінка зникає з меню сайту і не відкривається за посиланням.</p>
      <ul className="space-y-1.5">
        {SITE_PAGES.map((p) => {
          const on = pages ? pages[p.key] : true;
          return (
            <li key={p.key} className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <span className={`text-[12.5px] font-medium ${dark ? 'text-slate-100' : 'text-stone-900'}`}>{p.label}</span>
                <span className={`ml-2 text-[10.5px] ${on ? (dark ? 'text-emerald-300' : 'text-emerald-700') : muted}`}>
                  {pages ? (on ? 'на сайті' : 'сховано') : '…'}
                </span>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={on}
                aria-label={`Показувати сторінку «${p.label}»`}
                disabled={!pages || busy !== null}
                onClick={() => toggle(p.key, !on)}
                className={`relative h-5 w-9 flex-shrink-0 rounded-full transition-colors disabled:opacity-50 ${
                  on ? (dark ? 'bg-amber-400' : 'bg-amber-600') : dark ? 'bg-white/15' : 'bg-stone-300'
                }`}
              >
                <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${on ? 'left-[18px]' : 'left-0.5'}`} />
              </button>
            </li>
          );
        })}
      </ul>
      {error && <p className={`text-[11px] mt-2 ${dark ? 'text-rose-300' : 'text-rose-700'}`}>✕ {error}</p>}
    </div>
  );
}
