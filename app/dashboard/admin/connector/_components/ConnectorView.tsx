'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  HiOutlineChevronLeft,
  HiOutlineChevronRight,
  HiOutlineArrowTopRightOnSquare,
  HiOutlinePhone,
  HiOutlineUserGroup,
  HiOutlineSquares2X2,
  HiOutlineQueueList,
} from 'react-icons/hi2';
import { useAdminTheme, type Theme, type Tone } from '../../_components/adminTheme';
import { AdminShell, AdminPanel } from '../../_components/AdminShell';
import SourceBadge, { type SaleSource } from '../../_components/SourceBadge';
import ManagersTab from './ManagersTab';
import ProductsTab from './ProductsTab';
import type { ConnectorSalesState } from '@/lib/connectorSales';

export type PaymentStatus = 'PENDING' | 'PAID' | 'FAILED' | 'REFUNDED';
export type OrderStatus = 'NEW' | 'PROCESSING' | 'SHIPPED' | 'DELIVERED' | 'CANCELLED';

export interface Row {
  id: string;
  createdAt: string;
  fullName: string;
  email: string;
  phone: string;
  city: string;
  postOffice: string;
  amount: number;
  gamePrice: number | null;
  shippingCost: number | null;
  actualShippingCost: number | null;
  paymentStatus: PaymentStatus;
  paidAt: string | null;
  orderStatus: OrderStatus;
  trackingNumber: string | null;
  managerNote: string | null;
  callMe: boolean;
  orderReference: string;
  isNonStandard: boolean;
  saleSource: SaleSource;
  /// Склад замовлення, якщо це не звичайне «1 × гра» (кілька ігор, наліпки). Інакше null.
  itemsBadge: string | null;
}

export interface SummaryData {
  total: number;
  paidCount: number;
  pendingPayment: number;
  awaitingManager: number;
  revenueTotal: number;
  statusCounts: Record<OrderStatus, number>;
  standardPrice: number;
}

// Тип доставки не зберігається в БД — детектимо з postOffice. Синхронно з Manager/Modal.
function detectDeliveryType(postOffice: string): 'warehouse' | 'courier' {
  const s = (postOffice ?? '').trim();
  if (!s) return 'warehouse';
  if (/(\s|^)(буд\.|корп\.|кв\.)/i.test(s)) return 'courier';
  if (/^Відділення|^Поштомат|Parcel Shop|Pick[-\s]?up|Nova Post/i.test(s)) return 'warehouse';
  if (/^(вул\.|просп\.|бул\.|пл\.|пр-т|пров\.)/i.test(s)) return 'courier';
  return 'warehouse';
}

const ORDER_STATUS_OPTIONS: { value: 'ALL' | OrderStatus; label: string }[] = [
  { value: 'ALL', label: 'Усі' },
  { value: 'NEW', label: 'Нові' },
  { value: 'PROCESSING', label: 'В обробці' },
  { value: 'SHIPPED', label: 'Відправлено' },
  { value: 'DELIVERED', label: 'Доставлено' },
  { value: 'CANCELLED', label: 'Скасовано' },
];

const PAYMENT_STATUS_OPTIONS: { value: 'ALL' | PaymentStatus; label: string }[] = [
  { value: 'ALL', label: 'Усі' },
  { value: 'PAID', label: 'Оплачено' },
  { value: 'PENDING', label: 'Очікує' },
  { value: 'FAILED', label: 'Невдало' },
  { value: 'REFUNDED', label: 'Повернено' },
];

export default function ConnectorView({
  rows,
  summary,
  sales: initialSales,
  gamePrice,
}: {
  rows: Row[];
  summary: SummaryData;
  sales: ConnectorSalesState;
  /// Актуальна ціна гри (CategoryPromoOverride «connector» або дефолт) — лише для показу.
  gamePrice: number;
}) {
  const { theme, setTheme } = useAdminTheme();
  const dark = theme === 'dark';

  const [view, setView] = useState<'orders' | 'managers' | 'products'>('orders');
  /// Стан продажу гри живе тут, щоб нагадування над таблицею й редагування гри на «Товарах» бачили одне й те саме.
  const [sales, setSales] = useState<ConnectorSalesState>(initialSales);
  /// «Змінити» у нагадуванні відкриває редагування гри на вкладці «Товари».
  const [openGameEditor, setOpenGameEditor] = useState(false);
  const [orderStatus, setOrderStatus] = useState<'ALL' | OrderStatus>('ALL');
  const [paymentStatus, setPaymentStatus] = useState<'ALL' | PaymentStatus>('ALL');
  const [search, setSearch] = useState('');
  const [pageSize, setPageSize] = useState(25);
  const [page, setPage] = useState(1);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (orderStatus !== 'ALL' && r.orderStatus !== orderStatus) return false;
      if (paymentStatus !== 'ALL' && r.paymentStatus !== paymentStatus) return false;
      if (q) {
        const hay = `${r.fullName} ${r.email} ${r.phone} ${r.city} ${r.orderReference}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [rows, orderStatus, paymentStatus, search]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  useEffect(() => {
    setPage(1);
  }, [orderStatus, paymentStatus, search, pageSize]);
  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const pageStart = (page - 1) * pageSize;
  const paged = filtered.slice(pageStart, pageStart + pageSize);

  return (
    <AdminShell
      theme={theme}
      setTheme={setTheme}
      eyebrow=""
      title="Конектор"
      subtitle="Замовлення гри й товарів поліграфії — статистика, історія, фільтри"
      maxWidth="max-w-7xl"
      compact
      rightSlot={
        <Link
          href="/dashboard/manager"
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-[12px] font-medium transition-colors ${
            dark
              ? 'bg-white/[0.04] border-white/[0.08] text-slate-300 hover:bg-white/[0.08] hover:text-white hover:border-amber-400/40'
              : 'bg-white/80 border-stone-300/60 text-stone-700 hover:bg-stone-100 hover:border-amber-600/50'
          }`}
        >
          <HiOutlineArrowTopRightOnSquare className="text-base" />
          Управління (Manager)
        </Link>
      }
    >
      {/* Tabs */}
      <div className="mb-3 flex items-center gap-1.5">
        <TabButton
          theme={theme}
          active={view === 'orders'}
          onClick={() => { setOpenGameEditor(false); setView('orders'); }}
          icon={<HiOutlineQueueList className="text-base" />}
          label="Замовлення"
        />
        <TabButton
          theme={theme}
          active={view === 'managers'}
          onClick={() => { setOpenGameEditor(false); setView('managers'); }}
          icon={<HiOutlineUserGroup className="text-base" />}
          label="Менеджери"
        />
        <TabButton
          theme={theme}
          active={view === 'products'}
          onClick={() => { setOpenGameEditor(false); setView('products'); }}
          icon={<HiOutlineSquares2X2 className="text-base" />}
          label="Товари"
        />
      </div>

      {view === 'managers' ? (
        <ManagersTab theme={theme} />
      ) : view === 'products' ? (
        <ProductsTab theme={theme} sales={sales} onSalesChange={setSales} gamePrice={gamePrice} openGame={openGameEditor} />
      ) : (
        <OrdersView
          theme={theme}
          sales={sales}
          onEditGame={() => { setOpenGameEditor(true); setView('products'); }}
          rows={rows}
          summary={summary}
          orderStatus={orderStatus}
          setOrderStatus={setOrderStatus}
          paymentStatus={paymentStatus}
          setPaymentStatus={setPaymentStatus}
          search={search}
          setSearch={setSearch}
          page={page}
          setPage={setPage}
          pageSize={pageSize}
          setPageSize={setPageSize}
          filtered={filtered}
          paged={paged}
          totalPages={totalPages}
          pageStart={pageStart}
        />
      )}
    </AdminShell>
  );
}

function TabButton({
  theme,
  active,
  onClick,
  icon,
  label,
}: {
  theme: Theme;
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
}) {
  const dark = theme === 'dark';
  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border text-[13px] font-medium transition-colors ${
        active
          ? dark
            ? 'bg-amber-500/15 border-amber-500/30 text-amber-200'
            : 'bg-amber-600 border-amber-600 text-white'
          : dark
            ? 'bg-white/[0.04] border-white/[0.08] text-slate-400 hover:bg-white/[0.08] hover:text-slate-200'
            : 'bg-white/80 border-stone-300/60 text-stone-600 hover:bg-stone-100 hover:text-stone-900'
      }`}
    >
      {icon}
      {label}
    </button>
  );
}

interface OrdersViewProps {
  theme: Theme;
  sales: ConnectorSalesState;
  onEditGame: () => void;
  rows: Row[];
  summary: SummaryData;
  orderStatus: 'ALL' | OrderStatus;
  setOrderStatus: (v: 'ALL' | OrderStatus) => void;
  paymentStatus: 'ALL' | PaymentStatus;
  setPaymentStatus: (v: 'ALL' | PaymentStatus) => void;
  search: string;
  setSearch: (v: string) => void;
  page: number;
  setPage: (v: number) => void;
  pageSize: number;
  setPageSize: (v: number) => void;
  filtered: Row[];
  paged: Row[];
  totalPages: number;
  pageStart: number;
}

function OrdersView({
  theme,
  sales,
  onEditGame,
  rows,
  summary,
  orderStatus,
  setOrderStatus,
  paymentStatus,
  setPaymentStatus,
  search,
  setSearch,
  page,
  setPage,
  pageSize,
  setPageSize,
  filtered,
  paged,
  totalPages,
  pageStart,
}: OrdersViewProps) {
  const dark = theme === 'dark';
  // Лічильники в кнопках: статуси — з summary (точні по всій базі); оплата — з рядків на клієнті,
  // лише коли завантажено всі замовлення (інакше лічильник збрехав би).
  const orderOptions = ORDER_STATUS_OPTIONS.map((o) => ({
    ...o,
    count: o.value === 'ALL' ? summary.total : summary.statusCounts[o.value],
  }));
  const allLoaded = rows.length >= summary.total;
  const paymentOptions = PAYMENT_STATUS_OPTIONS.map((o) => ({
    ...o,
    count: !allLoaded ? undefined : o.value === 'ALL' ? rows.length : rows.filter((r) => r.paymentStatus === o.value).length,
  }));
  return (
    <>
      {(sales.paused || sales.stock === 0) && (
        <div
          className={`mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border px-3 py-1.5 text-[12px] ${
            dark ? 'bg-rose-500/10 border-rose-500/25 text-rose-200' : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <span className="font-medium">
            {[sales.paused ? 'Продаж гри зупинено' : null, sales.stock === 0 ? 'Гра: немає в наявності' : null]
              .filter(Boolean)
              .join(' · ')}
          </span>
          <button
            type="button"
            onClick={onEditGame}
            className={`underline underline-offset-2 font-semibold ${dark ? 'hover:text-white' : 'hover:text-rose-950'}`}
          >
            Змінити
          </button>
        </div>
      )}

      {/* KPI: одна вузька смужка */}
      <div
        className={`mb-3 rounded-xl grid grid-cols-2 lg:grid-cols-5 overflow-hidden backdrop-blur-sm border divide-y lg:divide-y-0 lg:divide-x ${
          dark
            ? 'bg-white/[0.03] border-white/[0.06] divide-white/[0.06]'
            : 'bg-white/55 border-stone-300/50 divide-stone-300/40 shadow-[0_1px_2px_rgba(68,64,60,0.04)]'
        }`}
      >
        <Kpi theme={theme} label="Всього замовлень" value={summary.total.toLocaleString('uk-UA')} />
        <Kpi theme={theme} label="Оплачено" value={summary.paidCount.toLocaleString('uk-UA')} tone="success" />
        <Kpi
          theme={theme}
          label="Очікують оплати"
          value={summary.pendingPayment.toLocaleString('uk-UA')}
          tone={summary.pendingPayment > 0 ? 'warning' : 'neutral'}
        />
        <Kpi
          theme={theme}
          label="Очікують менеджера"
          value={summary.awaitingManager.toLocaleString('uk-UA')}
          tone={summary.awaitingManager > 0 ? 'warning' : 'neutral'}
        />
        {/* Сума `ConnectorOrder.amount` по оплачених = гроші, які реально пройшли онлайн.
            Доставка в `amount` не входить (оплачується при отриманні), тож дохід чистий. */}
        <Kpi theme={theme} label="Дохід (онлайн)" value={`${summary.revenueTotal.toLocaleString('uk-UA')} ₴`} tone="success" />
      </div>

      {/* Фільтри + пошук: один рядок */}
      <AdminPanel theme={theme} padding="px-3 py-2" className="mb-3">
        <div className="flex items-center gap-x-4 gap-y-2 flex-wrap">
          <FilterGroup
            theme={theme}
            label="Статус"
            options={orderOptions}
            value={orderStatus}
            onChange={(v) => setOrderStatus(v as 'ALL' | OrderStatus)}
          />
          <FilterGroup
            theme={theme}
            label="Оплата"
            options={paymentOptions}
            value={paymentStatus}
            onChange={(v) => setPaymentStatus(v as 'ALL' | PaymentStatus)}
          />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Пошук: ім'я, email, телефон, місто, № замовлення"
            className={`ml-auto flex-1 min-w-[220px] max-w-[380px] px-3 py-1.5 rounded-lg border text-[12px] outline-none transition-colors ${
              dark
                ? 'bg-white/[0.04] border-white/[0.08] text-slate-200 placeholder:text-slate-600 focus:border-amber-400/40'
                : 'bg-white/80 border-stone-300/60 text-stone-800 placeholder:text-stone-400 focus:border-amber-600/50'
            }`}
          />
        </div>
      </AdminPanel>

      {/* Table */}
      <AdminPanel theme={theme} padding="p-0">
        <div className="overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead className={`border-b ${dark ? 'border-white/[0.06] bg-black/10' : 'border-stone-300/40 bg-stone-50/40'}`}>
              <tr>
                <Th theme={theme}>Дата</Th>
                <Th theme={theme}>Клієнт</Th>
                <Th theme={theme}>Телефон</Th>
                <Th theme={theme} align="center">Тип доставки</Th>
                <Th theme={theme} align="right">Оплачено онлайн</Th>
                <Th theme={theme} align="center">Оплата</Th>
                <Th theme={theme} align="center">Статус</Th>
                <Th theme={theme}>TTN</Th>
              </tr>
            </thead>
            <tbody className={dark ? 'divide-y divide-white/[0.04]' : 'divide-y divide-stone-200/60'}>
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={8} className={`px-4 py-14 text-center text-sm ${dark ? 'text-slate-500' : 'text-stone-500'}`}>
                    {rows.length === 0 ? 'Поки замовлень немає.' : 'Нічого не знайдено за фільтрами.'}
                  </td>
                </tr>
              ) : (
                paged.map((r) => <RowBlock key={r.id} r={r} theme={theme} />)
              )}
            </tbody>
          </table>
        </div>
        {filtered.length > 0 && (
          <PaginationBar
            theme={theme}
            page={page}
            totalPages={totalPages}
            total={filtered.length}
            pageStart={pageStart}
            pageEnd={Math.min(pageStart + pageSize, filtered.length)}
            pageSize={pageSize}
            onPage={setPage}
            onPageSize={setPageSize}
          />
        )}
      </AdminPanel>
    </>
  );
}

function RowBlock({ r, theme }: { r: Row; theme: Theme }) {
  const dark = theme === 'dark';
  const dt = new Date(r.createdAt);
  const dateStr = dt.toLocaleString('uk-UA', { dateStyle: 'short', timeStyle: 'short' });

  return (
    <tr className={dark ? 'hover:bg-white/[0.02]' : 'hover:bg-stone-50/60'}>
      <Td theme={theme}>
        <span className="tabular-nums whitespace-nowrap">{dateStr}</span>
      </Td>
      <Td theme={theme}>
        <div className="flex max-w-[240px] items-center gap-2">
          <span className="shrink-0"><SourceBadge source={r.saleSource} /></span>
          <div className="flex min-w-0 flex-col leading-tight">
            <span title={r.fullName} className={`truncate font-medium ${dark ? 'text-slate-100' : 'text-stone-900'}`}>{r.fullName}</span>
            {r.itemsBadge && (
              <span
                data-order-items-badge
                className={`mt-1 mb-0.5 self-start px-1.5 py-0.5 rounded text-[11px] font-semibold border ${
                  dark ? 'bg-amber-400/10 text-amber-200 border-amber-400/30' : 'bg-amber-50 text-amber-900 border-amber-300/70'
                }`}
              >
                🛍 {r.itemsBadge}
              </span>
            )}
            <span title={r.email} className={`truncate text-[11px] ${dark ? 'text-slate-500' : 'text-stone-500'}`}>{r.email}</span>
          </div>
        </div>
      </Td>
      <Td theme={theme}>
        <span className="inline-flex items-center gap-1.5 tabular-nums whitespace-nowrap">
          {r.callMe && (
            <HiOutlinePhone
              title="Передзвонити"
              className={`text-xs flex-shrink-0 ${dark ? 'text-amber-400' : 'text-amber-700'}`}
            />
          )}
          {r.phone}
        </span>
      </Td>
      <Td theme={theme} align="center">
        {(() => {
          const isCourier = detectDeliveryType(r.postOffice) === 'courier';
          return (
            <span
              title={`${r.city}, ${r.postOffice}`}
              className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium border whitespace-nowrap ${
                isCourier
                  ? dark
                    ? 'bg-indigo-500/10 text-indigo-300 border-indigo-500/25'
                    : 'bg-indigo-50 text-indigo-800 border-indigo-300/60'
                  : dark
                    ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25'
                    : 'bg-emerald-50 text-emerald-800 border-emerald-300/60'
              }`}
            >
              {isCourier ? "🚗 Кур'єром за адресою" : '📦 До відділення НП'}
            </span>
          );
        })()}
      </Td>
      <Td theme={theme} align="right">
        <span className={`tabular-nums font-medium ${r.isNonStandard ? (dark ? 'text-rose-300' : 'text-rose-700') : ''}`}>
          {r.amount.toLocaleString('uk-UA')} ₴
        </span>
        {r.isNonStandard && (
          <div className={`text-[10px] mt-0.5 ${dark ? 'text-rose-400/70' : 'text-rose-600/80'}`}>
            не стандарт
          </div>
        )}
        {/* Доставка онлайн не оплачується — показуємо орієнтир НП і фактичну суму,
            яку менеджер вніс руками, окремим рядком під сумою оплати. */}
        <div className={`text-[10px] mt-0.5 whitespace-nowrap ${dark ? 'text-slate-500' : 'text-stone-500'}`}>
          {`доставка (орієнт.): ${r.shippingCost ? `${r.shippingCost.toLocaleString('uk-UA')} ₴` : '—'}`}
          {' · '}
          {`факт.: ${r.actualShippingCost != null ? `${r.actualShippingCost.toLocaleString('uk-UA')} ₴` : 'при отриманні'}`}
        </div>
      </Td>
      <Td theme={theme} align="center">
        <PaymentBadge status={r.paymentStatus} theme={theme} />
      </Td>
      <Td theme={theme} align="center">
        <OrderBadge status={r.orderStatus} theme={theme} />
      </Td>
      <Td theme={theme}>
        {r.trackingNumber ? (
          <span className={`tabular-nums text-[12px] font-mono ${dark ? 'text-slate-300' : 'text-stone-700'}`}>
            {r.trackingNumber}
          </span>
        ) : (
          <span className={dark ? 'text-slate-600' : 'text-stone-400'}>—</span>
        )}
      </Td>
    </tr>
  );
}

function PaymentBadge({ status, theme }: { status: PaymentStatus; theme: Theme }) {
  const dark = theme === 'dark';
  const map: Record<PaymentStatus, { label: string; cls: string }> = {
    PAID: {
      label: 'Оплачено',
      cls: dark ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/25' : 'bg-emerald-100 text-emerald-800 border-emerald-300',
    },
    PENDING: {
      label: 'Очікує',
      cls: dark ? 'bg-amber-500/15 text-amber-300 border-amber-500/25' : 'bg-amber-100 text-amber-800 border-amber-300',
    },
    FAILED: {
      label: 'Невдало',
      cls: dark ? 'bg-rose-500/15 text-rose-300 border-rose-500/25' : 'bg-rose-100 text-rose-700 border-rose-300',
    },
    REFUNDED: {
      label: 'Повернено',
      cls: dark ? 'bg-slate-500/15 text-slate-300 border-slate-500/25' : 'bg-stone-200 text-stone-700 border-stone-300',
    },
  };
  const cfg = map[status];
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-medium ${cfg.cls}`}>
      {cfg.label}
    </span>
  );
}

function OrderBadge({ status, theme }: { status: OrderStatus; theme: Theme }) {
  const dark = theme === 'dark';
  const map: Record<OrderStatus, { label: string; cls: string }> = {
    NEW: { label: 'Нове', cls: dark ? 'bg-sky-500/15 text-sky-300 border-sky-500/25' : 'bg-sky-100 text-sky-800 border-sky-300' },
    PROCESSING: { label: 'В обробці', cls: dark ? 'bg-amber-500/15 text-amber-300 border-amber-500/25' : 'bg-amber-100 text-amber-800 border-amber-300' },
    SHIPPED: { label: 'Відправлено', cls: dark ? 'bg-indigo-500/15 text-indigo-300 border-indigo-500/25' : 'bg-indigo-100 text-indigo-800 border-indigo-300' },
    DELIVERED: { label: 'Доставлено', cls: dark ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/25' : 'bg-emerald-100 text-emerald-800 border-emerald-300' },
    CANCELLED: { label: 'Скасовано', cls: dark ? 'bg-rose-500/15 text-rose-300 border-rose-500/25' : 'bg-rose-100 text-rose-700 border-rose-300' },
  };
  const cfg = map[status];
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-medium ${cfg.cls}`}>
      {cfg.label}
    </span>
  );
}

function Th({ children, theme, align = 'left' }: { children: React.ReactNode; theme: Theme; align?: 'left' | 'right' | 'center' }) {
  const dark = theme === 'dark';
  return (
    <th
      className={`px-4 py-2 text-[10px] uppercase tracking-[0.18em] font-medium ${
        dark ? 'text-slate-500' : 'text-stone-500'
      } text-${align}`}
    >
      {children}
    </th>
  );
}

function Td({ children, theme, align = 'left' }: { children: React.ReactNode; theme: Theme; align?: 'left' | 'right' | 'center' }) {
  const dark = theme === 'dark';
  return <td className={`px-4 py-2 align-middle ${dark ? 'text-slate-300' : 'text-stone-700'} text-${align}`}>{children}</td>;
}

function FilterGroup({
  theme,
  label,
  options,
  value,
  onChange,
}: {
  theme: Theme;
  label: string;
  options: { value: string; label: string; count?: number }[];
  value: string;
  onChange: (v: string) => void;
}) {
  const dark = theme === 'dark';
  return (
    <div className="flex items-center gap-2">
      <span className={`text-[10px] uppercase tracking-[0.18em] font-medium ${dark ? 'text-slate-500' : 'text-stone-500'}`}>
        {label}
      </span>
      <div className={`inline-flex rounded-lg p-0.5 border ${dark ? 'bg-black/30 border-white/[0.06]' : 'bg-stone-100/80 border-stone-300/50'}`}>
        {options.map((opt) => {
          const active = opt.value === value;
          return (
            <button
              key={opt.value}
              type="button"
              onClick={() => onChange(opt.value)}
              className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-all ${
                active
                  ? dark
                    ? 'bg-white/10 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                    : 'bg-stone-900 text-white shadow-sm'
                  : dark
                    ? 'text-slate-500 hover:text-slate-200'
                    : 'text-stone-500 hover:text-stone-900'
              }`}
            >
              {opt.label}
              {opt.count !== undefined && (
                <span className={`ml-1 tabular-nums font-normal ${active ? 'opacity-60' : dark ? 'text-slate-600' : 'text-stone-400'}`}>
                  {opt.count}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function Kpi({
  label,
  value,
  tone = 'neutral',
  theme,
}: {
  label: string;
  value: string;
  tone?: Tone;
  theme: Theme;
}) {
  const dark = theme === 'dark';
  const toneColor: Record<Tone, { dark: string; light: string }> = {
    neutral: { dark: 'text-white', light: 'text-stone-900' },
    success: { dark: 'text-emerald-300', light: 'text-emerald-800' },
    warning: { dark: 'text-amber-300', light: 'text-amber-800' },
    danger: { dark: 'text-rose-300', light: 'text-rose-700' },
  };
  return (
    <div className="px-4 py-2.5 flex items-baseline justify-between gap-3">
      <span className={`text-[10px] uppercase tracking-[0.14em] font-medium ${dark ? 'text-slate-500' : 'text-stone-500'}`}>
        {label}
      </span>
      <span className={`text-[17px] font-semibold tabular-nums leading-none whitespace-nowrap ${dark ? toneColor[tone].dark : toneColor[tone].light}`}>
        {value}
      </span>
    </div>
  );
}

function PaginationBar({
  theme,
  page,
  totalPages,
  total,
  pageStart,
  pageEnd,
  pageSize,
  onPage,
  onPageSize,
}: {
  theme: Theme;
  page: number;
  totalPages: number;
  total: number;
  pageStart: number;
  pageEnd: number;
  pageSize: number;
  onPage: (p: number) => void;
  onPageSize: (n: number) => void;
}) {
  const dark = theme === 'dark';
  const pages = computePageList(page, totalPages);
  const btnBase = 'inline-flex items-center justify-center h-7 min-w-7 px-2 rounded-md text-[12px] tabular-nums transition-colors';
  const btnIdle = dark
    ? 'text-slate-400 hover:text-slate-100 hover:bg-white/[0.06] border border-white/[0.06]'
    : 'text-stone-600 hover:text-stone-900 hover:bg-stone-100 border border-stone-300/50';
  const btnActive = dark
    ? 'bg-amber-400/15 text-amber-200 border border-amber-400/30'
    : 'bg-amber-100 text-amber-800 border border-amber-300/60';
  const btnDisabled = dark
    ? 'text-slate-600 border border-white/[0.04] cursor-not-allowed'
    : 'text-stone-300 border border-stone-200/60 cursor-not-allowed';

  return (
    <div className={`flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-t text-[12px] ${dark ? 'border-white/[0.06] text-slate-400' : 'border-stone-300/40 text-stone-600'}`}>
      <div className="tabular-nums">
        Показано <span className={dark ? 'text-slate-200' : 'text-stone-800'}>{pageStart + 1}–{pageEnd}</span> з{' '}
        <span className={dark ? 'text-slate-200' : 'text-stone-800'}>{total}</span>
      </div>
      <div className="flex items-center gap-3">
        <label className="flex items-center gap-2">
          <span>На сторінці:</span>
          <select
            value={pageSize}
            onChange={(e) => onPageSize(Number(e.target.value))}
            className={`h-7 px-2 rounded-md text-[12px] outline-none ${dark ? 'bg-white/[0.04] border border-white/[0.08] text-slate-200' : 'bg-white/80 border border-stone-300/60 text-stone-800'}`}
          >
            <option value={25}>25</option>
            <option value={50}>50</option>
            <option value={100}>100</option>
          </select>
        </label>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onPage(Math.max(1, page - 1))}
            disabled={page <= 1}
            className={`${btnBase} ${page <= 1 ? btnDisabled : btnIdle}`}
            aria-label="Попередня сторінка"
          >
            <HiOutlineChevronLeft className="text-sm" />
          </button>
          {pages.map((p, i) =>
            p === '…' ? (
              <span key={`dots-${i}`} className={`${btnBase} ${dark ? 'text-slate-600' : 'text-stone-400'}`}>…</span>
            ) : (
              <button
                key={p}
                type="button"
                onClick={() => onPage(p)}
                className={`${btnBase} ${p === page ? btnActive : btnIdle}`}
                aria-current={p === page ? 'page' : undefined}
              >
                {p}
              </button>
            ),
          )}
          <button
            type="button"
            onClick={() => onPage(Math.min(totalPages, page + 1))}
            disabled={page >= totalPages}
            className={`${btnBase} ${page >= totalPages ? btnDisabled : btnIdle}`}
            aria-label="Наступна сторінка"
          >
            <HiOutlineChevronRight className="text-sm" />
          </button>
        </div>
      </div>
    </div>
  );
}

function computePageList(current: number, total: number): (number | '…')[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const pages: (number | '…')[] = [1];
  if (current > 3) pages.push('…');
  for (let p = Math.max(2, current - 1); p <= Math.min(total - 1, current + 1); p++) pages.push(p);
  if (current < total - 2) pages.push('…');
  pages.push(total);
  return pages;
}
