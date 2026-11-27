/// Юніт-тести перекладів «Поліграфії» (`lib/printTranslations.ts`).
/// Запуск: `npm run test:printtranslations`.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  missingTranslations,
  describeMissingTranslations,
  ukTextsChanged,
  translationsGotWorse,
  printNotifyEmails,
} from './printTranslations';

test('усе перекладено — нічого не бракує', () => {
  const m = missingTranslations({
    titleUk: 'Наліпки', titleEn: 'Stickers', titlePl: 'Naklejki',
    descriptionUk: 'Опис', descriptionEn: 'Desc', descriptionPl: 'Opis',
  });
  assert.deepEqual(m, { en: [], pl: [] });
  assert.equal(describeMissingTranslations(m), '');
});

test('бракує EN назви й опису та PL опису', () => {
  const m = missingTranslations({
    titleUk: 'Наліпки', titleEn: '  ', titlePl: 'Naklejki',
    descriptionUk: 'Опис', descriptionEn: null, descriptionPl: '',
  });
  assert.deepEqual(m, { en: ['title', 'description'], pl: ['description'] });
  assert.equal(describeMissingTranslations(m), 'EN: назва, опис · PL: опис');
});

test('порожній український опис і тексти паузи — перекладати нічого', () => {
  const m = missingTranslations({
    titleUk: 'Наліпки', titleEn: 'Stickers', titlePl: 'Naklejki',
    descriptionUk: '', pausedLabel: null, pausedNote: '',
  });
  assert.deepEqual(m, { en: [], pl: [] });
});

test('тексти паузи: бракує лише коли українське непорожнє', () => {
  const m = missingTranslations({ pausedLabel: 'Скоро буде', pausedLabelEn: 'Soon', pausedNote: 'Партія в грудні' });
  assert.deepEqual(m, { en: ['pausedNote'], pl: ['pausedLabel', 'pausedNote'] });
  assert.equal(describeMissingTranslations(m), 'EN: пояснення паузи · PL: текст кнопки паузи, пояснення паузи');
});

test('зміна українських текстів: новий товар — так; ціна/переклад/пробіли — ні', () => {
  const before = { titleUk: 'A', descriptionUk: 'Б', titleEn: null, pausedLabel: null, pausedNote: null };
  assert.equal(ukTextsChanged(null, before), true);
  assert.equal(ukTextsChanged(before, { ...before, titleEn: 'A' }), false);
  assert.equal(ukTextsChanged(before, { ...before, titleUk: 'A ' }), false);
  assert.equal(ukTextsChanged(before, { ...before, descriptionUk: 'Новий' }), true);
  assert.equal(ukTextsChanged(before, { ...before, pausedNote: 'Пояснення' }), true);
});

test('переклади погіршились: стерли переклад — так; не чіпали/покращили/новий — ні', () => {
  const full = { titleUk: 'A', titleEn: 'A', titlePl: 'A', descriptionUk: 'Б', descriptionEn: 'B', descriptionPl: 'B' };
  assert.equal(translationsGotWorse(full, { ...full, descriptionPl: '' }), true);
  assert.equal(translationsGotWorse(full, { ...full, titleEn: '  ' }), true);
  assert.equal(translationsGotWorse(full, full), false);
  const partial = { ...full, titleEn: '', descriptionPl: null };
  assert.equal(translationsGotWorse(partial, partial), false);
  assert.equal(translationsGotWorse(partial, { ...partial, titleEn: 'A' }), false);
  assert.equal(translationsGotWorse(partial, { ...partial, descriptionEn: '' }), true);
  assert.equal(translationsGotWorse(null, { ...full, titleEn: '' }), false);
});

test('адресати: env через кому без дублів, без env — edu@', () => {
  assert.deepEqual(printNotifyEmails('A@x.ua, b@x.ua ,a@x.ua,'), ['a@x.ua', 'b@x.ua']);
  assert.deepEqual(printNotifyEmails(''), ['edu@uimp.com.ua']);
  assert.deepEqual(printNotifyEmails(undefined), ['edu@uimp.com.ua']);
});
