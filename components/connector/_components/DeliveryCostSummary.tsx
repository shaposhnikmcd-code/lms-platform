'use client';

/// Підсумок замовлення. Онлайн оплачуються ТІЛЬКИ товари — і для України, і для ЄС.
/// Доставка показується довідково (орієнтир з калькулятора НП) і оплачується при
/// отриманні, тому в «Разом» вона не входить.
interface Props {
  isUkraine: boolean;
  deliveryCost: number | null;
  loadingDeliveryCost: boolean;
  citySelected: boolean;
  /// Рядки замовлення (назва вже з кількістю) і сума до оплати онлайн.
  lines: { label: string; amount: number }[];
  total: number;
  labels: {
    total: string;
    calculating: string;
    selectCity: string;
    selectBranch: string;
    novaPoshtaDelivery: string;
    deliveryOnReceipt: string;
    uaPickupNote: string;
    euPickupNote: string;
    currency?: string;
  };
}

export default function DeliveryCostSummary({ isUkraine, deliveryCost, loadingDeliveryCost, citySelected, lines, total, labels }: Props) {
  const cur = labels.currency ?? 'грн';

  if (!isUkraine) {
    return (
      <div className="bg-gray-50 rounded-xl p-4 space-y-2">
        {lines.map((line) => (
          <div key={line.label} className="flex justify-between gap-3 text-sm text-gray-600">
            <span>{line.label}</span>
            <span className="whitespace-nowrap">{`${line.amount} ${cur}`}</span>
          </div>
        ))}
        <div className="border-t border-gray-200 pt-2 flex justify-between font-bold text-[#1C3A2E]">
          <span>{labels.total}</span>
          <span className="text-[#D4A017]">{`${total} ${cur}`}</span>
        </div>
        <p className="text-xs text-gray-400 pt-1">
          {labels.euPickupNote}
        </p>
      </div>
    );
  }

  const renderDeliveryValue = () => {
    if (loadingDeliveryCost) return <span className="text-gray-400">{labels.calculating}</span>;
    // НП може віддати дробовий тариф (95.5) — це орієнтир, показуємо цілим.
    if (deliveryCost) return <span>{`~${Math.round(deliveryCost)} ${cur}`}</span>;
    if (!citySelected) return <span className="text-gray-400">{labels.selectCity}</span>;
    return <span className="text-gray-400">{labels.selectBranch}</span>;
  };

  return (
    <div className="bg-gray-50 rounded-xl p-4 space-y-2">
      {lines.map((line) => (
        <div key={line.label} className="flex justify-between gap-3 text-sm text-gray-600">
          <span>{line.label}</span>
          <span className="whitespace-nowrap">{`${line.amount} ${cur}`}</span>
        </div>
      ))}
      <div className="flex justify-between text-sm text-gray-600">
        <span>{`${labels.novaPoshtaDelivery} (${labels.deliveryOnReceipt})`}</span>
        {renderDeliveryValue()}
      </div>
      <div className="border-t border-gray-200 pt-2 flex justify-between font-bold text-[#1C3A2E]">
        <span>{labels.total}</span>
        <span className="text-[#D4A017]">{`${total} ${cur}`}</span>
      </div>
      <p className="text-xs text-gray-400 pt-1">
        {labels.uaPickupNote}
      </p>
    </div>
  );
}
