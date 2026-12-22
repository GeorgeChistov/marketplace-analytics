// Автотесты расчётов. Один и тот же список запускается командой node tests/run.js и кнопкой внизу страницы.
const TESTS = (() => {
  const rub = (rubles) => rubles * 100;
  const ALL = { from: '2026-12-01', to: '2026-12-31' };
  const productA = 'Товар А';
  const costs = (reports, filter = ALL) => reports.sales(filter).map((sale) => sale.cost);

  return [
    ['Себестоимость по FIFO: 1 800, 1 000 и 1 200 ₽', ({ reports, equal }) => {
      equal(costs(reports), [rub(1800), rub(1000), rub(1200)]);
    }],

    ['Итоги по данным задания: выручка 6 900, расходы 1 290, прибыль 1 610 ₽', ({ reports, sumUp, equal }) => {
      const { revenue, cost, expenses, profit, margin } = sumUp(reports.profit(ALL));
      equal([revenue, cost, expenses, profit], [rub(6900), rub(4000), rub(1290), rub(1610)]);
      equal(margin, 23.3);
    }],

    ['Остатки 2 800 ₽, и закупки сходятся: 6 800 = 4 000 + 2 800 ₽', ({ reports, equal }) => {
      equal(reports.stock(ALL).map((lot) => lot.left_qty), [0, 1, 3]);
      equal(reports.balance(ALL.to), { purchased: rub(6800), sold: rub(4000), stock: rub(2800), ok: true });
    }],

    ['Выбор периода не меняет себестоимость: продажа 06.12 стоит 1 000, а не 800 ₽', ({ reports, equal }) => {
      equal(costs(reports, { from: '2026-12-06', to: '2026-12-06' }), [rub(1000)]);
      equal(reports.balance('2026-12-05').stock, rub(5000));
    }],

    ['Продажа задним числом пересчитывает все следующие', ({ store, reports, equal }) => {
      store.saveSale({ date: '2026-12-04', marketplace_id: 'wb', product: productA, qty: 1, unit_price: rub(1500), expenses: {} });
      equal(costs(reports), [rub(800), rub(2000), rub(1000), rub(1200)]);
    }],

    ['Продажа без прихода принимается, прибыль становится предварительной, приход всё исправляет', ({ store, reports, compose, equal }) => {
      const title = () => compose({
        profit: reports.profit(ALL), expenses: [], sales: reports.sales(ALL), stock: [] }).title.split(' ')[0];
      store.saveSale({ date: '2026-12-10', marketplace_id: 'ozon', product: productA, qty: 3, unit_price: rub(1500), expenses: { ads: 0 } });
      const last = () => reports.sales(ALL).pop();
      equal([last().missing_qty, last().cost, title()], [2, rub(1000), 'Предварительно']);

      store.saveReceipt({ date: '2026-12-11', product: productA, qty: 5, unit_cost: rub(900) }); // пришло позже продажи
      equal(last().missing_qty, 2);

      store.saveReceipt({ date: '2026-12-09', product: productA, qty: 2, unit_cost: rub(1100) });
      equal([last().missing_qty, last().cost, title()], [0, rub(3200), 'Заработали']);
      equal(reports.balance(ALL.to).ok, true);
    }],

    ['Повторная загрузка с площадки не задваивает продажи, изменённая продажа обновляется', ({ store, seed, reports, sumUp, equal }) => {
      const again = store.importSales('ozon', seed.ozon);
      equal([again.added, again.changed, again.same], [0, 0, 2]);

      const corrected = seed.ozon.map((item, index) => (index === 0 ? { ...item, price: '1400.00' } : item));
      const update = store.importSales('ozon', corrected);
      equal([update.added, update.changed, update.same], [0, 1, 1]);
      equal(sumUp(reports.profit(ALL)).revenue, rub(6700));
    }],

    ['Операция с ошибкой не сохраняется и не портит базу', ({ store, reports, equal, fails }) => {
      const before = reports.sales(ALL);
      fails(() => store.saveSale({ date: '2026-12-08', marketplace_id: 'ozon', product: 'Новый', qty: 0, unit_price: rub(100) }));
      fails(() => store.saveSale({ date: '2026-02-31', marketplace_id: 'ozon', product: 'Новый', qty: 1, unit_price: rub(100) }));
      fails(() => store.saveSale({ date: '0026-12-08', marketplace_id: 'ozon', product: 'Новый', qty: 1, unit_price: rub(100) }));
      equal(reports.sales(ALL), before);
      equal(reports.products().length, 2);
    }],

    ['Сводка различает «больше заработал» (А) и «выгоднее» (Б)', ({ reports, compose, equal }) => {
      const { title, text } = compose({
        profit: reports.profit(ALL), expenses: reports.expenses(ALL), sales: reports.sales(ALL), stock: reports.stock(ALL) });
      const plain = [title, ...text].join(' ').replace(/\u00a0/g, ' ');
      equal(plain, 'Заработали 1 610 ₽ с продаж на 6 900 ₽ Лидер по прибыли: Товар А, 850 ₽. '
        + 'Самый выгодный: Товар Б, с каждых 100 ₽ выручки остаётся 32 ₽, у лидера 19 ₽. '
        + 'Самый большой расход на площадках: комиссия, 690 ₽. В остатках 4 шт. на 2 800 ₽.');
    }],

    ['Правка и удаление продажи и поступления пересчитывают показатели', ({ store, reports, equal }) => {
      const [first] = reports.sales(ALL);
      const edit = (changes) => store.saveSale({ id: first.id, date: first.sold_on, marketplace_id: 'ozon',
        product: productA, qty: 2, unit_price: rub(1500), expenses: { ads: rub(10) }, ...changes });
      edit({ product: 'Товар Б' }); // партия за 800 ₽ освободилась и досталась следующей продаже Товара А
      equal(costs(reports), [rub(1200), rub(800), rub(1200)]);
      equal(reports.sales(ALL)[0].expenses, rub(10));
      edit({});
      equal(costs(reports), [rub(1800), rub(1000), rub(1200)]);
      store.removeSale(first.id);
      equal(costs(reports), [rub(800), rub(1200)]);

      const [lot] = reports.receipts(ALL);
      store.saveReceipt({ id: lot.id, date: '2026-12-01', product: productA, qty: 2, unit_cost: rub(700) });
      equal(costs(reports), [rub(700), rub(1200)]);
      store.removeReceipt(lot.id);
      equal(costs(reports), [rub(1000), rub(1200)]);
      equal(reports.balance(ALL.to).ok, true);
    }],

    ['Отчёт по площадке и по товару берёт только свои продажи', ({ reports, sumUp, equal }) => {
      const profit = (filter) => sumUp(reports.profit({ ...ALL, ...filter })).profit;
      const [a, b] = reports.products().map((product) => product.id);
      equal([profit({ marketplace: 'ozon' }), profit({ marketplace: 'wb' })], [rub(1410), rub(200)]);
      equal([profit({ product: a }), profit({ product: b })], [rub(850), rub(760)]);
      equal(reports.expenses({ ...ALL, marketplace: 'wb' }).map((row) => row.amount), [rub(150), rub(100), rub(50)]);
      equal(reports.cost({ ...ALL, marketplace: 'wb' }).map((row) => row.cost), [rub(1000)]);
    }],

    ['Несколько товаров в одном отправлении Ozon записываются все', ({ store, seed, reports, sumUp, equal }) => {
      const [first, second] = seed.ozon;
      const result = store.importSales('ozon', [first, { ...second, posting_number: first.posting_number }]);
      equal([result.added, result.same], [1, 1]);
      equal(sumUp(reports.profit(ALL)).revenue, rub(9300));
    }],

    ['Ручная правка и удаление держатся, пока площадка не пришлёт новые данные', ({ store, seed, reports, sumUp, equal, fails }) => {
      const [first] = seed.ozon;
      const { id } = reports.sales(ALL)[0];
      const edited = { id, date: '2026-12-05', marketplace_id: 'ozon', product: productA, qty: 2, unit_price: rub(1400), expenses: {} };
      store.saveSale(edited);
      store.removeSale(reports.sales(ALL)[2].id);
      equal(store.importSales('ozon', seed.ozon).same, 2);
      equal(sumUp(reports.profit(ALL)).revenue, rub(4300));
      fails(() => store.saveSale({ ...edited, marketplace_id: 'wb' })); // иначе повторная загрузка создала бы вторую такую же

      store.importSales('ozon', [{ ...first, price: '1600.00' }]);
      equal(reports.sales(ALL)[0].unit_price, rub(1600));
      store.importSales('ozon', [first]); // площадка вернула прежнюю цену: это тоже изменение
      equal(reports.sales(ALL)[0].unit_price, rub(1500));
    }],

    ['Плохая запись не мешает остальным и видна в предупреждениях', ({ store, seed, reports, equal }) => {
      const [first] = seed.ozon;
      const result = store.importSales('ozon', [
        { ...first, posting_number: 'N-1', sku: 999 },
        { ...first, posting_number: 'N-2', quantity: 0 },
        { ...first, posting_number: 'N-3' },
      ]);
      equal([result.added, result.failed], [1, 2]);
      equal(reports.problems().map((row) => row.external_id), ['N-1/999', `N-2/${first.sku}`]);
      store.importSales('ozon', [{ ...first, posting_number: 'N-2' }]); // площадка исправила количество
      equal(reports.problems().length, 1);
    }],

    ['Время Ozon переводится в московский день, не пришедший расход не считается нулём', ({ store, seed, reports, equal }) => {
      store.importSales('ozon', [{ ...seed.ozon[0], posting_number: 'N-4', delivered_at: '2026-12-07T22:30:00Z',
        commission: null, logistics: null, ads: null }]);
      const { sold_on, expense_rows, is_draft } = reports.sales(ALL).pop();
      equal([sold_on, expense_rows, is_draft], ['2026-12-08', 0, 1]);
    }],

    ['Товар с неполными данными не становится лидером', ({ store, reports, compose, equal }) => {
      store.saveSale({ date: '2026-12-07', marketplace_id: 'wb', product: 'Товар В', qty: 1, unit_price: rub(5000), expenses: { ads: 0 } });
      const { text } = compose({
        profit: reports.profit(ALL), expenses: reports.expenses(ALL), sales: reports.sales(ALL), stock: reports.stock(ALL) });
      equal(text[0].replace(/\u00a0/g, ' '), 'Лидер по прибыли среди товаров с полными данными: Товар А, 850 ₽.');
    }],

    ['Копейки в ценах не теряются, проценты строки и итога округляются одинаково', ({ store, reports, sumUp, seed, fresh, equal }) => {
      store.saveReceipt({ date: '2026-12-01', product: 'Товар Г', qty: 1, unit_cost: rub(850) });
      store.saveSale({ date: '2026-12-02', marketplace_id: 'wb', product: 'Товар Г', qty: 1, unit_price: rub(800), expenses: { ads: 0 } });
      const row = reports.profit(ALL).find((item) => item.product === 'Товар Г');
      equal([row.margin, sumUp([row]).margin], [-6.3, -6.3]);

      const kopecks = fresh({ ...seed, purchases: seed.purchases.map((item) => ({ ...item, unit_cost: 19.99 })) });
      equal(kopecks.reports.receipts(ALL).map((item) => item.unit_cost), [1999, 1999, 1999]);
    }],

    ['Сто монет и столбики выручки: ничего не теряется при округлении', ({ store, reports, sumUp, hundred, byDays, equal }) => {
      const rubles = () => hundred(sumUp(reports.profit(ALL))).map((part) => part.rubles);
      equal(rubles(), [58, 19, 23]);
      const days = byDays(reports.sales(ALL), '2026-12-01', '2026-12-07');
      equal(days.map((item) => item.revenue), [0, 0, 0, 0, rub(3000), rub(1500), rub(2400)]);
      equal(byDays(reports.sales(ALL), '2026-01-01', '2026-12-31').reduce((sum, item) => sum + item.revenue, 0), rub(6900));

      store.saveSale({ date: '2026-12-07', marketplace_id: 'wb', product: 'Товар Б', qty: 1, unit_price: rub(100), expenses: { ads: rub(9000) } });
      const loss = hundred(sumUp(reports.profit(ALL)));
      equal([loss.reduce((sum, part) => sum + part.coins, 0), loss.reduce((sum, part) => sum + part.rubles, 0)], [100, 100]);
      equal(loss[2].rubles < 0, true);
    }],
  ];
})();

if (typeof module !== 'undefined') module.exports = TESTS;
