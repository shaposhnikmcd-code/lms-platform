'use client';

import { useState, useRef, useMemo } from 'react';
import { useSession } from 'next-auth/react';
import { FaTimes, FaShoppingCart, FaEnvelope, FaUser, FaMinus, FaPlus } from 'react-icons/fa';
import UkraineDelivery from './_components/UkraineDelivery';
import EuDelivery from './_components/EuDelivery';
import DeliveryInfo from './_components/DeliveryInfo';
import DeliveryTypeSelector from './_components/DeliveryTypeSelector';
import DeliveryCostSummary from './_components/DeliveryCostSummary';
import PhoneInput from './_components/PhoneInput';
import CountrySelector from './_components/CountrySelector';
import { ALL_COUNTRIES, COUNTRY_PHONE } from './_constants/countries';

const capitalizeWords = (s: string) =>
  s.replace(/(^|[\s\-'’])(\p{L})/gu, (_, sep, ch) => sep + ch.toLocaleUpperCase('uk-UA'));

interface FormLabels {
  title: string;
  subtitle: string;
  emailLabel: string;
  nameLabel: string;
  namePlaceholder: string;
  phoneLabel: string;
  phonePlaceholder: string;
  countryLabel: string;
  callMe: string;
  btnSubmit: string;
  btnLoading: string;
  errorMsg: string;
  agree: string;
  cityLabel: string;
  cityPlaceholder: string;
  cityPlaceholderEu: string;
  branchLabel: string;
  branchLabelEu: string;
  branchPlaceholder: string;
  branchPlaceholderEu: string;
  branchSelectCity: string;
  notFound: string;
  deliveryTitle: string;
  deliveryText: string;
  deliveryContact: string;
  countries: { code: string; name: string }[];
  deliveryType: string;
  deliveryWarehouse: string;
  deliveryCourier: string;
  gameLabel: string;
  total: string;
  calculating: string;
  selectCity: string;
  selectBranch: string;
  novaPoshtaDelivery: string;
  /// Приписка біля рядка доставки — доставка не входить в онлайн-оплату.
  deliveryOnReceipt: string;
  /// Нота під підсумком для України (аналог `euPickupNote` для ЄС).
  uaPickupNote: string;
  euPickupNote: string;
  currency?: string;
  courierAddressTitle: string;
  streetLabel: string;
  houseLabel: string;
  corpusLabel: string;
  apartmentLabel: string;
  apartmentOrOfficeLabel: string;
  optional: string;
  enterStreet: string;
  firstSelectCity: string;
  firstSelectStreet: string;
  streetsNotFound: string;
  buildingsNotFound: string;
  exampleHouse: string;
  exampleCorpus: string;
  exampleApt: string;
  nameUkrainianError: string;
  nameFullError: string;
  /// Заголовок блоку з товарами й кількістю. Необов'язковий — щоб старі набори текстів
  /// не ламались.
  itemsTitle?: string;
  itemsEmpty?: string;
}

/// Товар, який можна покласти в замовлення. `key` — 'connector' або id товару каталогу
/// «Поліграфія» (те саме значення йде в `items[].productId` запиту).
export interface OrderCatalogItem {
  key: string;
  title: string;
  price: number;
}

const CONNECTOR_KEY = 'connector';
const ITEM_MAX_QTY = 20;

interface OrderFormProps {
  isOpen: boolean;
  onClose: () => void;
  labels?: FormLabels;
  /// Поточна ціна гри (override з адмінки або дефолт). Якщо не передано — fallback 1099.
  gamePrice?: number;
  /// Що можна замовити в цій формі. Не передано — лише гра «Конектор» (як було).
  /// Товари на паузі сюди не кладуть.
  catalog?: OrderCatalogItem[];
  /// Початкова кількість по ключах; не передано — 1 × перший товар каталогу.
  initialItems?: Record<string, number>;
}

const GAME_PRICE_FALLBACK = 1099;
const ADMIN_TEST_PRICE = 1;

const defaultLabels: FormLabels = {
  title: "Форма замовлення",
  subtitle: "Психологічна гра для пар",
  emailLabel: "Email",
  nameLabel: "Прізвище, Ім'я та по Батькові",
  namePlaceholder: "Прізвище Ім'я По батькові",
  phoneLabel: "Номер телефону",
  phonePlaceholder: "+380 (__) ___-__-__",
  countryLabel: "Країна доставки",
  callMe: "Я хочу, щоб мені перетелефонували",
  btnSubmit: "Замовити та оплатити",
  btnLoading: "Обробка...",
  errorMsg: "✗ Помилка при оформленні замовлення. Спробуйте ще раз.",
  agree: "Натискаючи \"Замовити\", ви погоджуєтесь з умовами обробки персональних даних",
  cityLabel: "Населений пункт",
  cityPlaceholder: "Введіть назву міста або села",
  cityPlaceholderEu: "Введіть назву міста",
  branchLabel: "Відділення Нової Пошти",
  branchLabelEu: "Відділення Nova Post",
  branchPlaceholder: "Почніть вводити адресу або номер",
  branchPlaceholderEu: "Почніть вводити адресу відділення",
  branchSelectCity: "Спочатку оберіть місто",
  notFound: "Відділень не знайдено",
  deliveryTitle: "Доставка Nova Post",
  deliveryText: "Доставляємо до відділень Nova Post в: Україні, Польщі, Німеччині, Чехії, Литві, Латвії, Естонії, Італії, Іспанії, Словаччині, Угорщині, Румунії, Молдові, Франції, Великій Британії, Австрії, Нідерландах.",
  deliveryContact: "Якщо вашої країни немає у списку — напишіть нам:",
  countries: ALL_COUNTRIES,
  deliveryType: "Тип доставки",
  deliveryWarehouse: "📦 До відділення НП",
  deliveryCourier: "🚗 Кур'єром за адресою",
  gameLabel: "Гра «Конектор»",
  total: "Разом",
  calculating: "Розраховуємо...",
  selectCity: "Оберіть місто",
  selectBranch: "Оберіть відділення",
  novaPoshtaDelivery: "Доставка Нова Пошта",
  deliveryOnReceipt: "при отриманні",
  uaPickupNote: "Вартість доставки оплачується при отриманні за тарифами Нової Пошти.",
  euPickupNote: "Вартість доставки оплачується окремо при отриманні у відділенні Nova Post.",
  courierAddressTitle: "Адреса доставки кур'єром",
  streetLabel: "Вулиця",
  houseLabel: "Будинок",
  corpusLabel: "Корпус",
  apartmentLabel: "Квартира",
  apartmentOrOfficeLabel: "Квартира / офіс",
  optional: "(необов'язково)",
  enterStreet: "Введіть назву вулиці",
  firstSelectCity: "Спочатку оберіть місто",
  firstSelectStreet: "Спочатку вулицю",
  streetsNotFound: "Вулиць не знайдено",
  buildingsNotFound: "Будинків не знайдено",
  exampleHouse: "напр. 12",
  exampleCorpus: "напр. А",
  exampleApt: "напр. 45",
  nameUkrainianError: "Введіть ПІБ українськими літерами",
  nameFullError: "Введіть повне ПІБ: Прізвище Ім'я По батькові",
};

export default function OrderForm({ isOpen, onClose, labels, gamePrice, catalog, initialItems }: OrderFormProps) {
  const l = labels ?? defaultLabels;
  const resolvedGamePrice = typeof gamePrice === 'number' && gamePrice > 0 ? gamePrice : GAME_PRICE_FALLBACK;
  const { data: session } = useSession();
  const sessionRole = (session?.user as any)?.role;
  const isAdmin = sessionRole === 'ADMIN' || sessionRole === 'MANAGER';

  const [formData, setFormData] = useState({
    email: '', fullName: '', phone: '',
    country: 'UA', city: '', postOffice: '', callMe: false,
  });

  const [phoneCountry, setPhoneCountry] = useState('UA');

  const [courierAddress, setCourierAddress] = useState({
    street: '', building: '', corpus: '', apartment: '',
  });

  const [selectedCityRef, setSelectedCityRef] = useState('');
  const [deliveryType, setDeliveryType] = useState<'warehouse' | 'courier'>('warehouse');
  const [deliveryCost, setDeliveryCost] = useState<number | null>(null);
  const [loadingDeliveryCost, setLoadingDeliveryCost] = useState(false);

  const [cities, setCities] = useState<any[]>([]);
  const [branches, setBranches] = useState<any[]>([]);
  const [loadingCities, setLoadingCities] = useState(false);
  const [loadingBranches, setLoadingBranches] = useState(false);
  const [showCities, setShowCities] = useState(false);
  const [showBranches, setShowBranches] = useState(false);

  const [euCities, setEuCities] = useState<string[]>([]);
  const [showEuCities, setShowEuCities] = useState(false);
  const [euDivisions, setEuDivisions] = useState<any[]>([]);
  const [loadingEu, setLoadingEu] = useState(false);
  const [showEuDivisions, setShowEuDivisions] = useState(false);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitStatus, setSubmitStatus] = useState<'error' | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);

  const [promoCode, setPromoCode] = useState('');
  const [promoApplied, setPromoApplied] = useState(false);
  const [promoLoading, setPromoLoading] = useState(false);
  const [promoError, setPromoError] = useState<string | null>(null);
  const [promoPrice, setPromoPrice] = useState<number | null>(null);

  const euCityDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const items: OrderCatalogItem[] = useMemo(
    () => (catalog && catalog.length > 0 ? catalog : [{ key: CONNECTOR_KEY, title: l.gameLabel, price: resolvedGamePrice }]),
    [catalog, l.gameLabel, resolvedGamePrice],
  );
  const [quantities, setQuantities] = useState<Record<string, number>>(() => {
    const init: Record<string, number> = {};
    for (const it of items) {
      const q = initialItems?.[it.key];
      if (typeof q === 'number' && q > 0) init[it.key] = Math.min(ITEM_MAX_QTY, Math.floor(q));
    }
    if (Object.keys(init).length === 0 && items[0]) init[items[0].key] = 1;
    return init;
  });
  const changeQty = (key: string, delta: number) =>
    setQuantities((prev) => ({ ...prev, [key]: Math.max(0, Math.min(ITEM_MAX_QTY, (prev[key] ?? 0) + delta)) }));

  const isUkraine = formData.country === 'UA';
  const baseGamePrice = isAdmin ? ADMIN_TEST_PRICE : resolvedGamePrice;
  const effectiveGamePrice = promoApplied && promoPrice !== null ? promoPrice : baseGamePrice;
  /// Ціна одиниці: гра — з урахуванням промокоду; товари каталогу — своя ціна
  /// (промокод Конектора на них не діє). Адмін/менеджер — 1 ₴ за одиницю, як рахує сервер.
  const unitPrice = (it: OrderCatalogItem) =>
    it.key === CONNECTOR_KEY ? effectiveGamePrice : (isAdmin ? ADMIN_TEST_PRICE : it.price);
  const chosen = items.filter((it) => (quantities[it.key] ?? 0) > 0);
  const hasConnector = chosen.some((it) => it.key === CONNECTOR_KEY);
  const summaryLines = chosen.map((it) => {
    const q = quantities[it.key];
    return { label: q > 1 ? `${it.title} × ${q}` : it.title, amount: unitPrice(it) * q };
  });
  /// Доставка НЕ входить в онлайн-оплату — покупець платить її при отриманні за тарифом
  /// Нової Пошти. Значення з калькулятора НП лишається суто довідковим: показуємо його
  /// в підсумку і кладемо в `ConnectorOrder.shippingCost`, щоб менеджер бачив орієнтир.
  /// Тому промокод його більше не обнуляє, і для адмін-тесту він теж реальний.
  const estimatedDeliveryCost = deliveryCost;
  /// Єдина сума, яка йде у WayForPay.
  const payableAmount = summaryLines.reduce((sum, line) => sum + line.amount, 0);

  const handleApplyPromo = async () => {
    if (!promoCode.trim()) return;
    setPromoLoading(true);
    setPromoError(null);
    try {
      const res = await fetch('/api/promo/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: promoCode.trim(), courseId: 'connector' }),
      });
      const data = await res.json();
      if (data.valid && typeof data.fixedPrice === 'number') {
        setPromoApplied(true);
        setPromoPrice(data.fixedPrice);
      } else {
        setPromoError(data.message || 'Промокод недійсний');
      }
    } catch {
      setPromoError('Помилка перевірки');
    } finally {
      setPromoLoading(false);
    }
  };

  const handleResetPromo = () => {
    setPromoApplied(false);
    setPromoPrice(null);
    setPromoCode('');
    setPromoError(null);
  };

  const buildCourierAddress = () => {
    return [
      courierAddress.street,
      courierAddress.building,
      courierAddress.corpus ? `корп. ${courierAddress.corpus}` : '',
      courierAddress.apartment ? `кв. ${courierAddress.apartment}` : '',
    ].filter(Boolean).join(', ');
  };

  const calculateDeliveryCost = async (cityRef: string, type: 'warehouse' | 'courier') => {
    if (!cityRef || !isUkraine) return;
    setLoadingDeliveryCost(true);
    setDeliveryCost(null);
    try {
      const serviceType = type === 'warehouse' ? 'WarehouseWarehouse' : 'WarehouseDoors';
      const res = await fetch('/api/nova-poshta/delivery-cost', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cityRef, serviceType }),
      });
      const data = await res.json();
      if (data.cost) setDeliveryCost(data.cost);
    } catch (e) { console.error(e); }
    finally { setLoadingDeliveryCost(false); }
  };

  const handleDeliveryTypeChange = (type: 'warehouse' | 'courier') => {
    setDeliveryType(type);
    setDeliveryCost(null);
    setFormData(prev => ({ ...prev, postOffice: '' }));
    setCourierAddress({ street: '', building: '', corpus: '', apartment: '' });
    if (type === 'courier' && selectedCityRef && isUkraine) {
      calculateDeliveryCost(selectedCityRef, 'courier');
    }
  };

  const validateFullName = (value: string, country: string): string | null => {
    if (country === 'UA') {
      const cyrillicOnly = /^[а-яА-ЯіІїЇєЄґҐʼ''\-\s]+$/;
      if (value && !cyrillicOnly.test(value)) {
        return l.nameUkrainianError;
      }
      const words = value.trim().split(/\s+/).filter(Boolean);
      if (value.trim() && words.length < 3) {
        return l.nameFullError;
      }
    }
    return null;
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { name, value, type } = e.target;
    const nextValue = name === 'fullName' ? capitalizeWords(value) : value;
    if (name === 'fullName') {
      setNameError(validateFullName(nextValue, formData.country));
    }
    setFormData(prev => ({
      ...prev,
      [name]: type === 'checkbox' ? (e.target as HTMLInputElement).checked : nextValue,
    }));
  };

  const handleCountrySelect = (code: string) => {
    setFormData(prev => ({ ...prev, country: code, city: '', postOffice: '' }));
    setNameError(validateFullName(formData.fullName, code));
    setCities([]); setBranches([]); setEuCities([]); setEuDivisions([]);
    setShowCities(false); setShowBranches(false); setShowEuCities(false); setShowEuDivisions(false);
    setSelectedCityRef(''); setDeliveryCost(null);
    setCourierAddress({ street: '', building: '', corpus: '', apartment: '' });
    setDeliveryType('warehouse');
  };

  const searchCities = async (query: string) => {
    if (!query || query.length < 2) { setShowCities(false); return; }
    setLoadingCities(true); setShowCities(true);
    try {
      const res = await fetch('/api/nova-poshta/cities', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cityName: query }),
      });
      const data = await res.json();
      setCities(data.cities || []);
    } catch (e) { console.error(e); }
    finally { setLoadingCities(false); }
  };

  const searchBranches = async (city: string, query: string) => {
    if (!city) return;
    setLoadingBranches(true); setShowBranches(true);
    try {
      const res = await fetch('/api/nova-poshta/warehouses', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cityName: city, searchString: query }),
      });
      const data = await res.json();
      setBranches(data.warehouses || []);
    } catch (e) { console.error(e); }
    finally { setLoadingBranches(false); }
  };

  const searchEuCities = (query: string) => {
    if (!query || query.length < 2) { setShowEuCities(false); return; }
    if (euCityDebounceRef.current) clearTimeout(euCityDebounceRef.current);
    setLoadingEu(true); setShowEuCities(true);
    euCityDebounceRef.current = setTimeout(async () => {
      try {
        const res = await fetch('/api/nova-poshta-eu/cities', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ countryCode: formData.country, search: query }),
        });
        const data = await res.json();
        setEuCities(data.cities || []);
      } catch (e) { console.error(e); }
      finally { setLoadingEu(false); }
    }, 500);
  };

  const searchEuDivisions = async (city: string, query: string) => {
    if (!city) return;
    setLoadingEu(true); setShowEuDivisions(true);
    try {
      const res = await fetch('/api/nova-poshta-eu', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ countryCode: formData.country, city, search: query }),
      });
      const data = await res.json();
      setEuDivisions(data.divisions || []);
    } catch (e) { console.error(e); }
    finally { setLoadingEu(false); }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const nameErr = validateFullName(formData.fullName, formData.country);
    if (nameErr) {
      setNameError(nameErr);
      return;
    }
    if (chosen.length === 0) return;
    setIsSubmitting(true);
    setSubmitStatus(null);
    try {
      const selectedCountry = ALL_COUNTRIES.find(c => c.code === formData.country);
      const deliveryAddress = deliveryType === 'courier' ? buildCourierAddress() : formData.postOffice;
      const phonePrefix = COUNTRY_PHONE[phoneCountry]?.prefix ?? '+380';
      const fullPhone = `${phonePrefix} ${formData.phone}`.trim();

      const orderRes = await fetch('/api/connector', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: formData.email, fullName: formData.fullName,
          phone: fullPhone,
          city: isUkraine ? formData.city : `${selectedCountry?.name}, ${formData.city}`,
          postOffice: deliveryAddress,
          amount: payableAmount,
          gamePrice: effectiveGamePrice,
          shippingCost: estimatedDeliveryCost ?? 0,
          callMe: formData.callMe,
          promoCode: promoApplied && hasConnector ? promoCode.trim() : undefined,
          items: chosen.map((it) => ({ productId: it.key, quantity: quantities[it.key] })),
        }),
      });
      if (!orderRes.ok) throw new Error('Order save error');
      const orderData = await orderRes.json();
      const orderReference = orderData.orderReference as string;
      if (!orderReference) throw new Error('Missing orderReference');

      const paymentRes = await fetch('/api/wayforpay', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderReference, amount: payableAmount, productName: 'Гра Конектор',
          productPrice: payableAmount, productCount: 1, clientEmail: formData.email,
        }),
      });
      if (!paymentRes.ok) throw new Error('Payment server error');

      const paymentData = await paymentRes.json();
      const form = document.createElement('form');
      form.method = 'POST';
      form.action = 'https://secure.wayforpay.com/pay';
      form.style.display = 'none';
      Object.entries(paymentData).forEach(([key, value]) => {
        if (Array.isArray(value)) {
          (value as string[]).forEach((v) => {
            const input = document.createElement('input');
            input.type = 'hidden'; input.name = key; input.value = String(v);
            form.appendChild(input);
          });
        } else {
          const input = document.createElement('input');
          input.type = 'hidden'; input.name = key; input.value = String(value);
          form.appendChild(input);
        }
      });
      document.body.appendChild(form);
      form.submit();
    } catch (error) {
      console.error('Payment error:', error);
      setSubmitStatus('error');
      setIsSubmitting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[9999] overflow-y-auto">
      <div className="fixed inset-0 bg-black/50 backdrop-blur-sm" onClick={onClose} />
      <div className="min-h-screen px-4 py-8 flex items-center justify-center">
        <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-2xl" onClick={(e) => e.stopPropagation()}>
          <button onClick={onClose} className="absolute top-4 right-4 text-gray-400 hover:text-gray-600 transition-colors z-10">
            <FaTimes size={20} />
          </button>
          <div className="p-8">
            <div className="text-center mb-8">
              <h2 className="text-3xl font-bold text-[#1C3A2E] mb-2">{l.title}</h2>
              {items.length === 1 && items[0].key === CONNECTOR_KEY && <p className="text-gray-500">{l.subtitle}</p>}
            </div>

            {submitStatus === 'error' && (
              <div className="mb-6 p-4 bg-red-50 border border-red-200 rounded-lg text-red-700 text-center">
                {l.errorMsg}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-6">

              {/* Склад замовлення: товар × кількість. Усе їде однією посилкою. */}
              <div data-order-items>
                <p className="block text-sm font-medium text-gray-700 mb-2">{l.itemsTitle ?? 'Ваше замовлення'}</p>
                <div className="border border-gray-200 rounded-xl divide-y divide-gray-100">
                  {items.map((it) => {
                    const q = quantities[it.key] ?? 0;
                    return (
                      <div key={it.key} className="flex items-center justify-between gap-3 px-4 py-3">
                        <div className="min-w-0">
                          <p className={`text-sm font-medium ${q > 0 ? 'text-[#1C3A2E]' : 'text-gray-400'}`}>{it.title}</p>
                          <p className="text-xs text-gray-500">{`${unitPrice(it)} ${l.currency ?? 'грн'}`}</p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button type="button" onClick={() => changeQty(it.key, -1)} disabled={q === 0}
                            aria-label={`${it.title}: −1`}
                            className="w-9 h-9 inline-flex items-center justify-center rounded-lg border border-gray-200 text-gray-600 hover:border-[#D4A017] hover:text-[#1C3A2E] transition-colors disabled:opacity-40 disabled:hover:border-gray-200">
                            <FaMinus size={11} />
                          </button>
                          <span className="w-7 text-center text-base font-semibold tabular-nums text-[#1C3A2E]" aria-live="polite">{q}</span>
                          <button type="button" onClick={() => changeQty(it.key, 1)} disabled={q >= ITEM_MAX_QTY}
                            aria-label={`${it.title}: +1`}
                            className="w-9 h-9 inline-flex items-center justify-center rounded-lg border border-gray-200 text-gray-600 hover:border-[#D4A017] hover:text-[#1C3A2E] transition-colors disabled:opacity-40 disabled:hover:border-gray-200">
                            <FaPlus size={11} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
                {chosen.length === 0 && (
                  <p className="mt-1 text-xs text-red-500">{l.itemsEmpty ?? 'Оберіть хоча б один товар'}</p>
                )}
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  {l.nameLabel} <span className="text-red-500">{"*"}</span>
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                    <FaUser className="text-gray-400" />
                  </div>
                  <input type="text" name="fullName" value={formData.fullName} onChange={handleChange} required
                    className={`block w-full pl-10 pr-3 py-3 border rounded-lg focus:outline-none focus:ring-2 focus:ring-[#D4A017] focus:border-transparent ${nameError ? 'border-red-400' : 'border-gray-200'}`}
                    placeholder={l.namePlaceholder} />
                </div>
                {nameError && (
                  <p className="mt-1 text-xs text-red-500">{nameError}</p>
                )}
              </div>

              <PhoneInput
                label={l.phoneLabel}
                phoneCountry={phoneCountry}
                phone={formData.phone}
                onPhoneCountryChange={(code) => {
                  setPhoneCountry(code);
                  setFormData(prev => ({ ...prev, phone: '' }));
                }}
                onPhoneChange={(value) => setFormData(prev => ({ ...prev, phone: value }))}
              />

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  {l.emailLabel} <span className="text-red-500">{"*"}</span>
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                    <FaEnvelope className="text-gray-400" />
                  </div>
                  <input type="email" name="email" value={formData.email} onChange={handleChange} required
                    className="block w-full pl-10 pr-3 py-3 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#D4A017] focus:border-transparent"
                    placeholder="username@gmail.com" />
                </div>
              </div>

              <CountrySelector
                label={l.countryLabel}
                selectedCode={formData.country}
                onSelect={handleCountrySelect}
                countries={l.countries}
              />

              <DeliveryTypeSelector
                deliveryType={deliveryType}
                onChange={handleDeliveryTypeChange}
                labels={l}
              />

              {isUkraine ? (
                <UkraineDelivery
                  city={formData.city} postOffice={formData.postOffice}
                  courierAddress={courierAddress}
                  cities={cities} branches={branches}
                  loadingCities={loadingCities} loadingBranches={loadingBranches}
                  showCities={showCities} showBranches={showBranches}
                  labels={l} deliveryType={deliveryType}
                  selectedCityRef={selectedCityRef}
                  onCityChange={(value) => {
                    setFormData(prev => ({ ...prev, city: value, postOffice: '' }));
                    setSelectedCityRef(''); setDeliveryCost(null);
                    searchCities(value);
                  }}
                  onCitySelect={(city) => {
                    setFormData(prev => ({ ...prev, city: city.Description, postOffice: '' }));
                    setShowCities(false); setCities([]);
                    setSelectedCityRef(city.Ref);
                    setDeliveryCost(null);
                    if (deliveryType === 'courier') calculateDeliveryCost(city.Ref, 'courier');
                  }}
                  onPostOfficeChange={(value) => {
                    setFormData(prev => ({ ...prev, postOffice: value }));
                    if (!value) setDeliveryCost(null);
                    if (formData.city && deliveryType === 'warehouse') searchBranches(formData.city, value);
                  }}
                  onPostOfficeSelect={(branch) => {
                    setFormData(prev => ({ ...prev, postOffice: branch.Description }));
                    setShowBranches(false); setBranches([]);
                    if (deliveryType === 'warehouse' && selectedCityRef) {
                      calculateDeliveryCost(selectedCityRef, 'warehouse');
                    }
                  }}
                  onPostOfficeFocus={() => {
                    if (formData.city && formData.city.length >= 2 && deliveryType === 'warehouse') {
                      searchBranches(formData.city, formData.postOffice);
                      setShowBranches(true);
                    }
                  }}
                  onCitiesClose={() => setShowCities(false)}
                  onBranchesClose={() => setShowBranches(false)}
                  onCourierAddressChange={(field, value) =>
                    setCourierAddress(prev => ({ ...prev, [field]: value }))
                  }
                />
              ) : (
                <EuDelivery
                  city={formData.city} postOffice={formData.postOffice}
                  euCities={euCities} euDivisions={euDivisions}
                  loadingEu={loadingEu} showEuCities={showEuCities} showEuDivisions={showEuDivisions}
                  labels={l}
                  deliveryType={deliveryType}
                  courierAddress={courierAddress}
                  onCityChange={(value) => {
                    setFormData(prev => ({ ...prev, city: value, postOffice: '' }));
                    setEuDivisions([]); setShowEuDivisions(false);
                    searchEuCities(value);
                  }}
                  onCitySelect={(city) => {
                    setFormData(prev => ({ ...prev, city, postOffice: '' }));
                    setShowEuCities(false); setEuCities([]);
                    if (deliveryType === 'warehouse') searchEuDivisions(city, '');
                  }}
                  onPostOfficeChange={(value) => {
                    setFormData(prev => ({ ...prev, postOffice: value }));
                    searchEuDivisions(formData.city, value);
                  }}
                  onPostOfficeFocus={() => {
                    if (formData.city) searchEuDivisions(formData.city, formData.postOffice);
                  }}
                  onDivisionSelect={(div) => {
                    setFormData(prev => ({ ...prev, postOffice: div.address || div.name || '' }));
                    setShowEuDivisions(false); setEuDivisions([]);
                  }}
                  onEuCitiesClose={() => setShowEuCities(false)}
                  onEuDivisionsClose={() => setShowEuDivisions(false)}
                  onCourierAddressChange={(field, value) =>
                    setCourierAddress(prev => ({ ...prev, [field]: value }))
                  }
                />
              )}

              {!isUkraine && <DeliveryInfo labels={l} />}

              {hasConnector && (
              <div>
                <label htmlFor="connector-promo" className="block text-sm font-medium text-gray-700 mb-1">
                  Промокод
                </label>
                <div className="flex gap-2">
                  <input
                    id="connector-promo"
                    type="text"
                    value={promoCode}
                    onChange={(e) => {
                      setPromoCode(e.target.value);
                      setPromoError(null);
                    }}
                    disabled={promoApplied}
                    placeholder="Введіть промокод"
                    className="flex-1 px-3 py-2.5 border border-gray-200 rounded-lg uppercase focus:outline-none focus:ring-2 focus:ring-[#D4A017] focus:border-transparent disabled:bg-gray-50 disabled:text-gray-500"
                  />
                  {promoApplied ? (
                    <button
                      type="button"
                      onClick={handleResetPromo}
                      className="px-4 py-2.5 bg-gray-100 text-gray-700 rounded-lg hover:bg-gray-200 transition-colors text-sm font-medium"
                    >
                      Скинути
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleApplyPromo}
                      disabled={promoLoading || !promoCode.trim()}
                      className="px-4 py-2.5 bg-[#D4A017] text-white rounded-lg hover:bg-[#b88913] transition-colors text-sm font-medium disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      {promoLoading ? '...' : 'Застосувати'}
                    </button>
                  )}
                </div>
                {promoError && <p className="text-red-500 text-sm mt-1">{promoError}</p>}
                {promoApplied && (
                  <p className="text-green-600 text-sm mt-1">
                    ✓ Промокод застосовано: {promoPrice} ₴
                  </p>
                )}
              </div>
              )}

              <DeliveryCostSummary
                isUkraine={isUkraine}
                deliveryCost={estimatedDeliveryCost}
                loadingDeliveryCost={loadingDeliveryCost}
                citySelected={!!selectedCityRef}
                lines={summaryLines}
                total={payableAmount}
                labels={l}
              />

              <div className="flex items-center">
                <input type="checkbox" name="callMe" id="callMe" checked={formData.callMe} onChange={handleChange}
                  className="w-4 h-4 text-[#D4A017] border-gray-300 rounded focus:ring-[#D4A017]" />
                <label htmlFor="callMe" className="ml-2 text-sm text-gray-600">{l.callMe}</label>
              </div>

              <button type="submit" disabled={isSubmitting || chosen.length === 0}
                className="w-full bg-[#D4A017] text-white font-bold py-4 px-6 rounded-xl hover:bg-[#b88913] transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 text-lg">
                {isSubmitting ? (
                  <>
                    <svg className="animate-spin h-5 w-5 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                    </svg>
                    <span>{l.btnLoading}</span>
                  </>
                ) : (
                  <>
                    <FaShoppingCart />
                    <span>{l.btnSubmit}</span>
                  </>
                )}
              </button>
              <p className="text-xs text-gray-400 text-center">{l.agree}</p>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}