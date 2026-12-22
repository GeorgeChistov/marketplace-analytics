// Тестовые данные из задания. Продажи записаны так, как их прислали бы площадки:
// у Ozon и Wildberries свои названия полей и свои номера одного и того же товара.
const SEED = {
  marketplaces: [
    { id: 'ozon', name: 'Ozon' },
    { id: 'wb', name: 'Wildberries' },
  ],
  expense_kinds: [
    { id: 'commission', name: 'Комиссия' },
    { id: 'logistics', name: 'Логистика' },
    { id: 'ads', name: 'Реклама' },
  ],
  products: [
    { name: 'Товар А', ozon: '148820011', wb: '220771034' },
    { name: 'Товар Б', ozon: '148820027' },
  ],
  purchases: [
    { line: 'P-1', date: '2026-12-01', product: 'Товар А', qty: 1, unit_cost: 800 },
    { line: 'P-2', date: '2026-12-03', product: 'Товар А', qty: 3, unit_cost: 1000 },
    { line: 'P-3', date: '2026-12-04', product: 'Товар Б', qty: 5, unit_cost: 600 },
  ],
  ozon: [
    { posting_number: 'OZ-0001', delivered_at: '2026-12-05T12:10:00Z', sku: 148820011, quantity: 2, price: '1500.00',
      commission: 300, logistics: 100, ads: 150 },
    { posting_number: 'OZ-0002', delivered_at: '2026-12-07T09:42:00Z', sku: 148820027, quantity: 2, price: '1200.00',
      commission: 240, logistics: 120, ads: 80 },
  ],
  wb: [
    { srid: 'WB-0001', saleDt: '2026-12-06T18:05:00', nmId: 220771034, quantity: 1, retailPrice: 1500,
      commission: 150, delivery: 50, promotion: 100 },
  ],
};

if (typeof module !== 'undefined') module.exports = SEED;
