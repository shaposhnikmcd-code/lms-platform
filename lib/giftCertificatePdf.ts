/// PDF подарункового сертифіката (A4 альбомний). pdf-lib + fontkit + qrcode — той самий
/// стек і ті самі шрифти з `public/fonts`, що й у сертифікатах про проходження курсів
/// (`lib/certificates`), без headless-браузера.
///
/// Два вигляди:
///  - курси / пакет — з кодом і QR, що веде на сторінку активації `/gift/<code>`;
///  - консультації — БЕЗ великого коду й QR (рішення Інституту 26.11.2026): щоб
///    скористатись, людина пише в підтримку, використання відмічає адмін. Унизу лишається
///    лише малий номер сертифіката — за ним підтримка знаходить його в адмінці й відрізняє
///    справжній файл від копії з чужим іменем.

import { PDFDocument, PDFFont, PDFPage, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import QRCode from 'qrcode';
import { loadFont, loadPublicAsset } from '@/lib/certificates/fonts';
import { giftConsultationsRightLine, giftConsultationsCount, giftValidityLine } from '@/lib/giftCertificateRules';

export interface GiftPdfInput {
  kind: 'COURSES' | 'BUNDLE' | 'CONSULTATIONS';
  code: string;
  /// Що подаровано: для курсів — список назв, для пакета — назва пакета.
  title: string;
  /// Рядки під заголовком (назви курсів). Порожньо — показується лише `title`.
  lines?: string[];
  /// CONSULTATIONS: скільки консультацій дає сертифікат (рядок унизу). Інші види — не потрібно.
  consultationsCount?: number;
  recipientName?: string | null;
  message?: string | null;
  expiresAt: Date | null;
  /// Строк дії в місяцях, зафіксований у сертифікаті, — для рядка «… протягом N місяців».
  validMonths: number;
  /// Повна адреса сторінки активації (для QR). Для консультацій не використовується.
  activationUrl: string;
  /// Коротка адреса для тексту під QR, напр. `uimp.com.ua/gift`.
  activationHost: string;
  supportEmail?: string;
}

const W = 841.89;
const H = 595.28;

const BG = rgb(0.071, 0.157, 0.122); // #12281F
const BG_PANEL = rgb(0.094, 0.196, 0.153);
const GOLD = rgb(0.831, 0.659, 0.263); // #D4A843
const GOLD_SOFT = rgb(0.949, 0.78, 0.427); // #F2C76D
const CREAM = rgb(0.961, 0.922, 0.839);
const CREAM_DIM = rgb(0.78, 0.76, 0.69);

/// Прибирає символи, яких немає у шрифті (емодзі тощо), — інакше в PDF буде «квадратик».
function clean(font: PDFFont, text: string): string {
  const set = new Set(font.getCharacterSet());
  let out = '';
  for (const ch of text.replace(/\s+/g, ' ')) {
    const cp = ch.codePointAt(0)!;
    if (set.has(cp)) out += ch;
  }
  return out.replace(/\s+/g, ' ').trim();
}

function wrap(font: PDFFont, text: string, size: number, maxWidth: number, maxLines: number): string[] {
  const words = text.split(' ').filter(Boolean);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (font.widthOfTextAtSize(next, size) <= maxWidth || !cur) {
      cur = next;
    } else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    let last = kept[maxLines - 1];
    while (last.length > 1 && font.widthOfTextAtSize(`${last}…`, size) > maxWidth) last = last.slice(0, -1);
    kept[maxLines - 1] = `${last.trimEnd()}…`;
    return kept;
  }
  return lines;
}

function centered(page: PDFPage, font: PDFFont, text: string, size: number, y: number, color = CREAM, cx = W / 2) {
  const w = font.widthOfTextAtSize(text, size);
  page.drawText(text, { x: cx - w / 2, y, size, font, color });
}

/// Рядок великими літерами з розрядкою (pdf-lib не має letter-spacing).
function spaced(page: PDFPage, font: PDFFont, text: string, size: number, y: number, gap: number, color = GOLD, cx = W / 2, leftX?: number) {
  const chars = [...text];
  const widths = chars.map((c) => font.widthOfTextAtSize(c, size));
  const total = widths.reduce((a, b) => a + b, 0) + gap * (chars.length - 1);
  let x = leftX ?? cx - total / 2;
  chars.forEach((c, i) => {
    page.drawText(c, { x, y, size, font, color });
    x += widths[i] + gap;
  });
}

export async function generateGiftCertificatePdf(input: GiftPdfInput): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  doc.setTitle('Подарунковий сертифікат UIMP');
  doc.setAuthor('Український інститут Душеопіки та Психотерапії');

  const serif = await doc.embedFont(loadFont('cormorantRegular'), { subset: false });
  const serifItalic = await doc.embedFont(loadFont('cormorantItalic'), { subset: false });
  const sans = await doc.embedFont(loadFont('interRegular'), { subset: false });
  const logo = await doc.embedPng(loadPublicAsset('logo-gold.png'));

  const page = doc.addPage([W, H]);
  const isConsult = input.kind === 'CONSULTATIONS';

  // Тло і подвійна золота рамка.
  page.drawRectangle({ x: 0, y: 0, width: W, height: H, color: BG });
  page.drawRectangle({ x: 22, y: 22, width: W - 44, height: H - 44, color: BG_PANEL, borderColor: GOLD, borderWidth: 1.4 });
  page.drawRectangle({ x: 30, y: 30, width: W - 60, height: H - 60, borderColor: GOLD, borderWidth: 0.4, opacity: 0 });

  // Лого + назва інституту.
  const logoH = 58;
  const logoW = (logo.width / logo.height) * logoH;
  page.drawImage(logo, { x: W / 2 - logoW / 2, y: H - 112, width: logoW, height: logoH });
  spaced(page, sans, 'УКРАЇНСЬКИЙ ІНСТИТУТ ДУШЕОПІКИ ТА ПСИХОТЕРАПІЇ', 8.5, H - 136, 1.6, GOLD);

  // Заголовок.
  centered(page, serif, 'Подарунковий сертифікат', 50, H - 200, CREAM);
  page.drawLine({ start: { x: W / 2 - 60, y: H - 222 }, end: { x: W / 2 + 60, y: H - 222 }, thickness: 1, color: GOLD });

  // Що подаровано. Довга назва (пакет) спершу зменшується, і лише потім обрізається.
  const contentWidth = isConsult ? W - 220 : W - 300;
  const titleText = clean(serif, input.title);
  let titleSize = 27;
  let titleLines = wrap(serif, titleText, titleSize, contentWidth, 2);
  for (const [size, maxLines] of [[27, 2], [22, 2], [19, 3]] as const) {
    titleSize = size;
    titleLines = wrap(serif, titleText, size, contentWidth, maxLines);
    if (!titleLines[titleLines.length - 1].endsWith('…')) break;
  }

  const courseLines = (input.lines ?? []).map((l) => clean(sans, l)).filter(Boolean);
  const courseSize = courseLines.length > 4 ? 10 : 11.5;
  const shown = courseLines.slice(0, 6).map((l) => (l.startsWith('+') ? l : `• ${l}`));
  if (courseLines.length > 6) shown[5] = `і ще ${courseLines.length - 5}`;

  const recipient = input.recipientName ? clean(serif, input.recipientName) : '';
  const message = input.message ? clean(serifItalic, input.message) : '';
  const messageLines = message ? wrap(serifItalic, `«${message}»`, 15, contentWidth - 40, 3) : [];

  // Короткий вміст (один курс без імені й побажання) не лишаємо притиснутим до заголовка:
  // блок опускається до середини вільного поля, але не більше ніж на 44 pt.
  const blockH =
    titleLines.length * (titleSize + 6) +
    (shown.length ? 2 + shown.length * (courseSize + 6) : 0) +
    (recipient ? 36 : 0) +
    (messageLines.length ? (recipient ? 0 : 10) + messageLines.length * 20 : 0);
  const top = H - 264;
  const floor = isConsult ? 130 : 172;
  const shift = Math.max(0, Math.min(44, (top + titleSize - floor - blockH) / 2));

  let y = top - shift;
  for (const line of titleLines) {
    centered(page, serif, line, titleSize, y, GOLD_SOFT);
    y -= titleSize + 6;
  }

  if (shown.length > 0) {
    y -= 2;
    for (const l of shown) {
      centered(page, sans, wrap(sans, l, courseSize, contentWidth, 1)[0], courseSize, y, CREAM);
      y -= courseSize + 6;
    }
  }

  // Для кого + побажання.
  if (recipient) {
    y -= 10;
    centered(page, serif, wrap(serif, `Для: ${recipient}`, 19, contentWidth, 1)[0], 19, y, CREAM);
    y -= 26;
  }
  if (messageLines.length) {
    y -= recipient ? 0 : 10;
    for (const l of messageLines) {
      centered(page, serifItalic, l, 15, y, CREAM_DIM);
      y -= 20;
    }
  }

  // Низ: строк дії та спосіб скористатись. Рядок строку — той самий, що й у листах.
  const support = input.supportEmail ?? 'edu@uimp.com.ua';
  const validLine = giftValidityLine({
    kind: input.kind,
    expiresAt: input.expiresAt,
    validMonths: input.validMonths,
    consultationsCount: input.consultationsCount,
  });

  if (isConsult) {
    if (validLine) centered(page, sans, validLine, 12, 96, GOLD_SOFT);
    centered(page, sans, `Щоб записатись на консультацію, напишіть нам: ${support}`, 11, 74, CREAM);
    centered(page, sans, giftConsultationsRightLine(giftConsultationsCount({ consultationsCount: input.consultationsCount })), 9.5, 54, CREAM_DIM);
    centered(page, sans, `№ ${input.code}`, 7, 38, CREAM_DIM);
  } else {
    // QR у кремовій плашці праворуч унизу, код під ним.
    const qrSize = 92;
    const boxX = W - 60 - qrSize - 16;
    const boxY = 62;
    const qrPng = await QRCode.toBuffer(input.activationUrl, {
      errorCorrectionLevel: 'M',
      margin: 0,
      width: 600,
      color: { dark: '#12281F', light: '#F5EBD6' },
    });
    const qr = await doc.embedPng(qrPng);
    page.drawRectangle({ x: boxX, y: boxY, width: qrSize + 16, height: qrSize + 16, color: CREAM, borderColor: GOLD, borderWidth: 1 });
    page.drawImage(qr, { x: boxX + 8, y: boxY + 8, width: qrSize, height: qrSize });
    const codeW = sans.widthOfTextAtSize(input.code, 10.5);
    page.drawText(input.code, { x: boxX + (qrSize + 16) / 2 - codeW / 2, y: boxY - 15, size: 10.5, font: sans, color: GOLD_SOFT });

    const leftX = 60;
    spaced(page, sans, 'КОД СЕРТИФІКАТА', 7.5, 150, 1.4, GOLD, 0, leftX);
    page.drawText(input.code, { x: leftX, y: 124, size: 21, font: sans, color: CREAM });
    if (validLine) page.drawText(validLine, { x: leftX, y: 100, size: 11.5, font: sans, color: GOLD_SOFT });
    page.drawText('Як скористатись: відскануйте QR-код або відкрийте', { x: leftX, y: 76, size: 10, font: sans, color: CREAM_DIM });
    page.drawText(`${input.activationHost} і введіть код сертифіката.`, { x: leftX, y: 62, size: 10, font: sans, color: CREAM_DIM });
  }

  return doc.save();
}
