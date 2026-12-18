/// Helper для invalidate ISR-кеша сторінки на всіх локалях одразу.

import { revalidatePath } from 'next/cache';

/// Інвалідувати одну сторінку на всіх локалях. `path` без ведучого `/[locale]`.
/// Приклад: `revalidateLocalized('/courses')` → refresh `/courses`, `/en/courses`, `/pl/courses`.
///
/// ⚠️ ЧЕРЕЗ ШАБЛОН МАРШРУТУ `/[locale]/…` + `'page'`, А НЕ ЧЕРЕЗ `/uk/…`. Кеш-запис
/// сторінки несе тег шаблону (`_N_T_/[locale]/courses/page`) — однаковий для всіх мов —
/// і тег адреси, з якої його перезібрали. А адреса в мови за замовчуванням буває двох
/// видів: `/uk/courses` (білд) і `/courses` (перезбір після запиту без префікса,
/// `localePrefix: 'as-needed'`). Старий варіант `revalidatePath('/uk/courses', 'page')`
/// давав тег `_N_T_/uk/courses/page`, якого немає в жодної сторінки, — тобто не скидав
/// нічого; поки сторінки рендерились на кожен запит, цього не було видно. Перевірено на
/// `next start`: шаблон скидає `/courses`, `/en/courses`, `/pl/courses` одним викликом.
export function revalidateLocalized(path: string): void {
  const clean = path === '/' || path === '' ? '' : path.startsWith('/') ? path : `/${path}`;
  try {
    revalidatePath(`/[locale]${clean}`, 'page');
  } catch {
    // revalidatePath не повинен валити мутацію адмінки.
  }
}
