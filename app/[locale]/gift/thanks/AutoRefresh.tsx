'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

/// Перечитує сторінку кожні 4 секунди (до 2 хвилин), поки оплата не підтвердиться.
export default function AutoRefresh() {
  const router = useRouter();
  useEffect(() => {
    let n = 0;
    const timer = setInterval(() => {
      n += 1;
      if (n > 30) clearInterval(timer);
      else router.refresh();
    }, 4000);
    return () => clearInterval(timer);
  }, [router]);
  return null;
}
