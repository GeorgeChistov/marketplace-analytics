// Себестоимость методом FIFO: первым уходит товар из самой ранней партии.
const Fifo = (() => {
  const byDate = (a, b) => (a.date === b.date ? a.id - b.id : a.date < b.date ? -1 : 1);

  // На вход поступления и продажи одного товара.
  // На выходе строки списания: из какой партии, сколько штук и по какой цене ушло на каждую продажу.
  // Если партий не хватило, строка приходит без партии и без цены: программа предупредит об этом.
  function allocate(receipts, sales) {
    const lots = [...receipts].sort(byDate).map((lot) => ({ ...lot, left: lot.qty }));
    const rows = [];

    for (const sale of [...sales].sort(byDate)) {
      let need = sale.qty;
      for (const lot of lots) {
        if (need === 0 || lot.date > sale.date) break; // эта партия пришла позже продажи
        if (lot.left === 0) continue;
        const take = Math.min(need, lot.left);
        lot.left -= take;
        need -= take;
        rows.push({ sale_id: sale.id, receipt_id: lot.id, qty: take, unit_cost: lot.unit_cost });
      }
      if (need > 0) rows.push({ sale_id: sale.id, receipt_id: null, qty: need, unit_cost: null });
    }
    return rows;
  }

  return { allocate };
})();

if (typeof module !== 'undefined') module.exports = Fifo;
