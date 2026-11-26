'use client';

import React, { useState } from 'react';
import Image from 'next/image';
import type { PrintProductPublic } from '@/lib/printProducts';

/// Товари каталогу «Поліграфія» (наліпки тощо) на сторінці розділу — під блоком гри.
/// Кожен товар — картка: галерея фото, назва, опис, ціна і «Замовити» (відкриває ту саму
/// форму замовлення, що й у гри, з цим товаром × 1). Товар на паузі показує текст адміна.

const sysFont = '-apple-system, BlinkMacSystemFont, sans-serif';

interface Props {
  products: PrintProductPublic[];
  currency: string;
  btnOrder: string;
  deliveryBadgeMain: string;
  deliveryBadgeNote: string;
  onOrder: (productId: string) => void;
}

const sectionStyle: React.CSSProperties = { background: '#FAF6F0', padding: '3.5rem 2rem 1rem' };
const innerStyle: React.CSSProperties = { maxWidth: '1100px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '2rem' };
const cardStyle: React.CSSProperties = {
  background: 'white',
  borderRadius: '20px',
  border: '1px solid rgba(28,58,46,0.07)',
  boxShadow: '0 2px 16px rgba(28,58,46,0.05)',
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 0.85fr) minmax(0, 1fr)',
  gap: '2.5rem',
  padding: '2rem',
  alignItems: 'center',
};
const mainImageWrap: React.CSSProperties = { position: 'relative', width: '100%', aspectRatio: '4 / 5', borderRadius: '14px', overflow: 'hidden', background: '#EFE7DA' };
const thumbsRow: React.CSSProperties = { display: 'flex', gap: '0.6rem', marginTop: '0.75rem', flexWrap: 'wrap' };
const titleStyle: React.CSSProperties = { fontFamily: sysFont, fontSize: 'clamp(1.6rem, 3vw, 2.2rem)', fontWeight: 700, color: '#1C3A2E', lineHeight: 1.15, margin: 0 };
const descStyle: React.CSSProperties = { color: '#3d4f47', fontSize: '0.95rem', lineHeight: 1.8, fontFamily: sysFont, whiteSpace: 'pre-line', margin: '1rem 0 0' };
const pricePanel: React.CSSProperties = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '1rem', flexWrap: 'wrap', margin: '1.5rem 0 1.25rem', padding: '1rem 1.25rem', borderRadius: '14px', background: '#FAF6F0', border: '1px solid rgba(28,58,46,0.08)' };
const priceVal: React.CSSProperties = { fontFamily: sysFont, fontSize: '2rem', fontWeight: 700, color: '#1C3A2E', lineHeight: 1 };
const priceCur: React.CSSProperties = { fontFamily: sysFont, fontSize: '1rem', color: '#B8891E', marginLeft: '0.4rem' };
const badgeStyle: React.CSSProperties = { display: 'flex', flexDirection: 'column', fontFamily: sysFont, fontSize: '0.75rem', color: '#5b6b63', lineHeight: 1.5, textAlign: 'right' };
const btnStyle: React.CSSProperties = { width: '100%', background: '#D4A017', color: 'white', border: 'none', borderRadius: '12px', padding: '1rem 1.5rem', fontFamily: sysFont, fontSize: '0.95rem', fontWeight: 700, letterSpacing: '0.12em', textTransform: 'uppercase', cursor: 'pointer' };
const btnPausedStyle: React.CSSProperties = { ...btnStyle, background: 'transparent', color: '#7a6a3a', border: '1px solid rgba(184,137,30,0.55)', cursor: 'default' };
const pausedNoteStyle: React.CSSProperties = { fontFamily: sysFont, fontSize: '0.85rem', color: '#5b6b63', textAlign: 'center', marginTop: '0.75rem' };

function ProductCard({ product, currency, btnOrder, deliveryBadgeMain, deliveryBadgeNote, onOrder }: Omit<Props, 'products'> & { product: PrintProductPublic }) {
  const [active, setActive] = useState(0);
  const images = product.images;
  const current = images[Math.min(active, images.length - 1)];

  return (
    <article style={cardStyle} className="print-product-card" data-print-product={product.slug}>
      <div>
        <div style={mainImageWrap}>
          {current && (
            <Image src={current} alt={product.title} fill sizes="(max-width: 768px) 100vw, 480px" style={{ objectFit: 'cover' }} quality={85} />
          )}
        </div>
        {images.length > 1 && (
          <div style={thumbsRow}>
            {images.map((src, i) => (
              <button
                key={src}
                type="button"
                onClick={() => setActive(i)}
                aria-label={`${product.title} — ${i + 1}`}
                aria-pressed={i === active}
                style={{
                  position: 'relative', width: 64, height: 80, borderRadius: 10, overflow: 'hidden', padding: 0, cursor: 'pointer',
                  border: i === active ? '2px solid #D4A017' : '2px solid transparent',
                  opacity: i === active ? 1 : 0.75, background: '#EFE7DA',
                }}
              >
                <Image src={src} alt="" fill sizes="64px" style={{ objectFit: 'cover' }} />
              </button>
            ))}
          </div>
        )}
      </div>
      <div>
        <h2 style={titleStyle}>{product.title}</h2>
        {product.description && <p style={descStyle}>{product.description}</p>}
        <div style={pricePanel}>
          <div>
            <span style={priceVal}>{product.price}</span>
            <span style={priceCur}>{currency}</span>
          </div>
          <div style={badgeStyle}>
            <span>{deliveryBadgeMain}</span>
            <span>{deliveryBadgeNote}</span>
          </div>
        </div>
        {product.paused ? (
          <>
            <button type="button" style={btnPausedStyle} disabled aria-disabled="true" data-sales-paused="true">
              {product.pausedLabel}
            </button>
            {product.pausedNote && <p style={pausedNoteStyle}>{product.pausedNote}</p>}
          </>
        ) : (
          <button type="button" style={btnStyle} onClick={() => onOrder(product.id)}>
            {btnOrder}
          </button>
        )}
      </div>
    </article>
  );
}

export default function PrintProductsSection({ products, ...rest }: Props) {
  if (products.length === 0) return null;
  return (
    <section style={sectionStyle} id="print-products">
      <div style={innerStyle}>
        {products.map((p) => (
          <ProductCard key={p.id} product={p} {...rest} />
        ))}
      </div>
    </section>
  );
}
