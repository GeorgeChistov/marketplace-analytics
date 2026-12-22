// Отчёты: каждая цифра на экране получена одним из этих запросов.
const Reports = (() => {
  const FILTER = `WHERE e.sold_on BETWEEN :from AND :to
  AND (:marketplace = '' OR e.marketplace_id = :marketplace)
  AND (:product = 0 OR e.product_id = :product)`;

  const SQL = {
    // Прибыль и маржинальность по товарам и площадкам
    profit: `SELECT p.id AS product_id, p.name AS product,
       m.id AS marketplace_id, m.name AS marketplace,
       SUM(e.qty)      AS qty,
       SUM(e.revenue)  AS revenue,
       SUM(e.cost)     AS cost,
       SUM(e.expenses) AS expenses,
       SUM(e.profit)   AS profit,
       ROUND(1000.0 * SUM(e.profit) / NULLIF(SUM(e.revenue), 0)) / 10 AS margin,
       SUM(e.is_draft) AS drafts   -- у скольких продаж не хватает данных
FROM sale_economics e
JOIN products p     ON p.id = e.product_id
JOIN marketplaces m ON m.id = e.marketplace_id
${FILTER}
GROUP BY p.id, m.id
ORDER BY SUM(e.profit) DESC`,

    // Расходы по видам, от большего к меньшему
    expenses: `SELECT k.id AS kind_id, k.name AS kind, SUM(x.amount) AS amount
FROM expenses x
JOIN expense_kinds k  ON k.id = x.kind_id
JOIN sale_economics e ON e.id = x.sale_id
${FILTER}
GROUP BY k.id
ORDER BY SUM(x.amount) DESC, k.sort`,

    // Каждая продажа со своей экономикой
    sales: `SELECT e.*, e.is_draft AS drafts, p.name AS product, m.name AS marketplace
FROM sale_economics e
JOIN products p     ON p.id = e.product_id
JOIN marketplaces m ON m.id = e.marketplace_id
${FILTER}
ORDER BY e.sold_on, e.id`,

    // Из каких партий списан товар по каждой продаже
    cost: `SELECT a.sale_id, a.qty, a.unit_cost, a.qty * a.unit_cost AS cost, r.received_on
FROM cost_allocations a
JOIN sale_economics e ON e.id = a.sale_id
LEFT JOIN receipts r  ON r.id = a.receipt_id
${FILTER}
ORDER BY a.sale_id, a.id`,

    // Расходы каждой продажи по видам
    saleExpenses: `SELECT x.sale_id, k.id AS kind_id, k.name AS kind, x.amount
FROM expenses x
JOIN expense_kinds k  ON k.id = x.kind_id
JOIN sale_economics e ON e.id = x.sale_id
${FILTER}
ORDER BY x.sale_id, k.sort`,

    // Остатки на конец периода: что осталось от каждой партии и сколько в ней денег
    stock: `SELECT r.id, r.received_on, p.id AS product_id, p.name AS product,
       r.qty AS received,
       r.qty - COALESCE(SUM(used.qty), 0) AS left_qty,
       r.unit_cost,
       (r.qty - COALESCE(SUM(used.qty), 0)) * r.unit_cost AS value
FROM receipts r
JOIN products p ON p.id = r.product_id
LEFT JOIN (
  SELECT a.receipt_id, a.qty
  FROM cost_allocations a
  JOIN sales s ON s.id = a.sale_id
  WHERE s.sold_on <= :to
) used ON used.receipt_id = r.id
WHERE r.received_on <= :to
GROUP BY r.id
ORDER BY p.name, r.received_on, r.id`,

    receipts: `SELECT r.id, r.received_on, p.name AS product, r.qty, r.unit_cost, r.qty * r.unit_cost AS total,
       r.qty - COALESCE((SELECT SUM(a.qty) FROM cost_allocations a WHERE a.receipt_id = r.id), 0) AS left_qty
FROM receipts r
JOIN products p ON p.id = r.product_id
WHERE r.received_on BETWEEN :from AND :to
ORDER BY r.received_on, r.id`,

    // Операции, которые пришли от площадок, но не попали в отчёт
    problems: `SELECT m.name AS marketplace, d.external_id, d.problem
FROM raw_documents d
JOIN marketplaces m ON m.id = d.source
WHERE d.problem IS NOT NULL
  AND d.id = (SELECT MAX(x.id) FROM raw_documents x WHERE x.source = d.source AND x.external_id = d.external_id)
ORDER BY d.id`,

    bounds: `SELECT MIN(day) AS "from", MAX(day) AS "to"
FROM (SELECT sold_on AS day FROM sales UNION ALL SELECT received_on FROM receipts)`,

    // Сверка: всё закупленное либо продано, либо лежит на складе
    balance: `SELECT
  (SELECT COALESCE(SUM(qty * unit_cost), 0) FROM receipts WHERE received_on <= :to) AS purchased,
  (SELECT COALESCE(SUM(cost), 0) FROM sale_economics WHERE sold_on <= :to) AS sold`,
  };

  const total = (rows, field) => rows.reduce((sum, row) => sum + row[field], 0);

  // Доля в процентах с одним знаком. Половинки округляются от нуля, как в SQL: −6,25 превращается в −6,3
  function share(part, whole) {
    if (!whole) return null;
    const tenths = (1000 * part) / whole;
    return (Math.sign(tenths) * Math.round(Math.abs(tenths))) / 10;
  }

  // Складывает строки отчёта в одну: количество, выручка, себестоимость, расходы, прибыль, число неполных продаж
  function sumUp(rows) {
    const result = {};
    for (const field of ['qty', 'revenue', 'cost', 'expenses', 'profit', 'drafts']) result[field] = total(rows, field);
    result.margin = share(result.profit, result.revenue);
    return result;
  }

  // Группирует строки отчёта по товару или по площадке, самые прибыльные сверху
  function groupBy(rows, field) {
    const groups = new Map();
    for (const row of rows) {
      if (!groups.has(row[field])) groups.set(row[field], []);
      groups.get(row[field]).push(row);
    }
    return [...groups.values()]
      .map((items) => ({ ...items[0], ...sumUp(items), items }))
      .sort((a, b) => b.profit - a.profit);
  }

  // Раскладывает 100 ₽ покупателя на закупку, площадки и прибыль. Монет всегда ровно сто:
  // остаток от округления достаётся тем частям, которые потеряли больше всего
  function hundred({ revenue, cost, expenses, profit }) {
    if (!revenue) return null;
    const whole = Math.max(revenue, cost + expenses);
    const parts = [['cost', cost], ['expenses', expenses], ['profit', Math.max(profit, 0)]].map(([id, value]) => {
      const exact = (100 * value) / whole;
      return { id, coins: Math.floor(exact), rest: exact - Math.floor(exact) };
    });
    let spare = 100 - total(parts, 'coins');
    for (const part of [...parts].sort((a, b) => b.rest - a.rest)) {
      if (spare > 0) {
        part.coins += 1;
        spare -= 1;
      }
    }
    if (profit >= 0) return parts.map(({ id, coins }) => ({ id, coins, rubles: coins }));
    // При убытке закупка и расходы съедают больше ста рублей, разницу платит владелец
    const spent = [Math.round((100 * cost) / revenue), Math.round((100 * expenses) / revenue)];
    return parts.map(({ id, coins }, index) => ({ id, coins, rubles: index < 2 ? spent[index] : 100 - spent[0] - spent[1] }));
  }

  // Выручка по дням. Длинный период делится на равные отрезки, чтобы столбиков было не больше limit
  function byDays(sales, from, to, limit = 14) {
    const number = (date) => Math.round(Date.parse(date) / 864e5);
    const text = (day) => new Date(day * 864e5).toISOString().slice(0, 10);
    const first = number(from);
    const days = number(to) - first + 1;
    const step = Math.ceil(days / limit);
    const result = Array.from({ length: Math.ceil(days / step) }, (_, i) => ({
      from: text(first + i * step), to: text(Math.min(first + (i + 1) * step - 1, number(to))), revenue: 0,
    }));
    for (const sale of sales) result[Math.floor((number(sale.sold_on) - first) / step)].revenue += sale.revenue;
    return result;
  }

  function create(db) {
    const run = (name) => (filter = {}) => db.all(SQL[name], { marketplace: '', product: 0, ...filter });
    const reports = {};
    for (const name of ['profit', 'expenses', 'sales', 'cost', 'saleExpenses', 'stock', 'receipts']) reports[name] = run(name);
    reports.bounds = () => db.one(SQL.bounds);
    reports.problems = () => db.all(SQL.problems);
    reports.balance = (to) => {
      const { purchased, sold } = db.one(SQL.balance, { to });
      const stock = total(reports.stock({ to }), 'value');
      return { purchased, sold, stock, ok: purchased === sold + stock };
    };
    reports.products = () => db.all('SELECT id, name FROM products ORDER BY name');
    reports.marketplaces = () => db.all('SELECT id, name FROM marketplaces ORDER BY rowid');
    reports.expenseKinds = () => db.all('SELECT id, name FROM expense_kinds ORDER BY sort');
    return reports;
  }

  return { create, sumUp, groupBy, total, share, hundred, byDays, SQL };
})();

if (typeof module !== 'undefined') module.exports = Reports;
