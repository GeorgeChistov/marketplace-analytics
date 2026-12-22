// Все изменения данных: добавить, исправить, удалить, загрузить с площадки.
// После каждого изменения себестоимость затронутых товаров считается заново по всей истории,
// поэтому операция задним числом меняет и все следующие продажи этого товара.
const Store = (() => {
  const inNode = typeof module !== 'undefined';
  const { allocate } = inNode ? require('./fifo.js') : Fifo;
  const connectors = inNode ? require('./connectors.js') : Connectors;
  const schema = inNode ? require('./schema.js') : SCHEMA_SQL;

  // Настоящая дата с разумным годом: опечатка «0026» растянула бы период отчёта на две тысячи лет
  const isDate = (text) => {
    const date = new Date(`${text}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === text && text >= '2000' && text < '2100';
  };
  const check = (condition, message) => {
    if (!condition) throw new Error(message);
  };
  const isMoney = (value) => Number.isInteger(value) && value >= 0;

  function create(db) {
    // Находит товар по названию без учёта регистра или заводит новый
    function productId(name) {
      const clean = String(name || '').trim().replace(/\s+/g, ' ');
      check(clean, 'Укажите товар.');
      const found = db.all('SELECT id, name FROM products')
        .find((product) => product.name.toLowerCase() === clean.toLowerCase());
      return found ? found.id : db.insert('INSERT INTO products (name) VALUES (:name)', { name: clean });
    }

    function recalculate(productIds) {
      for (const product of new Set(productIds)) {
        const receipts = db.all(
          'SELECT id, received_on AS date, qty, unit_cost FROM receipts WHERE product_id = :product', { product });
        const sales = db.all('SELECT id, sold_on AS date, qty FROM sales WHERE product_id = :product', { product });
        db.run(`DELETE FROM cost_allocations
                WHERE sale_id IN (SELECT id FROM sales WHERE product_id = :product)`, { product });
        for (const row of allocate(receipts, sales)) {
          db.run(`INSERT INTO cost_allocations (sale_id, receipt_id, qty, unit_cost)
                  VALUES (:sale_id, :receipt_id, :qty, :unit_cost)`, row);
        }
      }
    }

    // Записывает продажу вместе с расходами. Возвращает её номер и товары, которые надо пересчитать
    function writeSale({ id, date, marketplace_id, product_id, qty, unit_price, expenses, external_id = null }) {
      check(isDate(date), 'Проверьте дату продажи.');
      check(Number.isInteger(qty) && qty > 0, 'Количество должно быть целым числом больше нуля.');
      check(isMoney(unit_price), 'Укажите цену продажи.');
      const touched = [product_id];
      const values = { date, marketplace_id, product_id, qty, unit_price };
      if (id) {
        const before = db.one('SELECT product_id, marketplace_id, external_id FROM sales WHERE id = :id', { id });
        check(before, 'Продажа не найдена.');
        check(!before.external_id || before.marketplace_id === marketplace_id,
          'Продажа загружена с площадки, перенести её на другую нельзя. Удалите её и добавьте новую.');
        touched.push(before.product_id);
        db.run(`UPDATE sales SET sold_on = :date, marketplace_id = :marketplace_id, product_id = :product_id,
                       qty = :qty, unit_price = :unit_price WHERE id = :id`, { ...values, id });
        db.run('DELETE FROM expenses WHERE sale_id = :id', { id });
      } else {
        id = db.insert(`INSERT INTO sales (sold_on, marketplace_id, product_id, qty, unit_price, external_id)
                        VALUES (:date, :marketplace_id, :product_id, :qty, :unit_price, :external_id)`,
        { ...values, external_id });
      }
      for (const [kind_id, amount] of Object.entries(expenses || {})) {
        check(isMoney(amount), 'Расход не может быть отрицательным.');
        db.run('INSERT INTO expenses (sale_id, kind_id, amount) VALUES (:id, :kind_id, :amount)', { id, kind_id, amount });
      }
      return { id, touched };
    }

    const saveSale = ({ product, ...sale }) => db.transaction(() => {
      const { id, touched } = writeSale({ ...sale, product_id: productId(product) });
      recalculate(touched);
      return id;
    });

    const saveReceipt = ({ id, date, product, qty, unit_cost, external_id = null }) => db.transaction(() => {
      check(isDate(date), 'Проверьте дату поступления.');
      check(Number.isInteger(qty) && qty > 0, 'Количество должно быть целым числом больше нуля.');
      check(isMoney(unit_cost), 'Укажите цену закупки.');
      const product_id = productId(product);
      const touched = [product_id];
      if (id) {
        const before = db.one('SELECT product_id FROM receipts WHERE id = :id', { id });
        check(before, 'Поступление не найдено.');
        touched.push(before.product_id);
        db.run(`UPDATE receipts SET received_on = :date, product_id = :product_id, qty = :qty, unit_cost = :unit_cost
                WHERE id = :id`, { id, date, product_id, qty, unit_cost });
      } else {
        id = db.insert(`INSERT INTO receipts (received_on, product_id, qty, unit_cost, external_id)
                        VALUES (:date, :product_id, :qty, :unit_cost, :external_id)`,
        { date, product_id, qty, unit_cost, external_id });
      }
      recalculate(touched);
      return id;
    });

    const removeSale = (id) => db.transaction(() => {
      const sale = db.one('SELECT product_id FROM sales WHERE id = :id', { id });
      check(sale, 'Продажа не найдена.');
      db.run('DELETE FROM sales WHERE id = :id', { id });
      recalculate([sale.product_id]);
    });

    const removeReceipt = (id) => db.transaction(() => {
      const receipt = db.one('SELECT product_id FROM receipts WHERE id = :id', { id });
      check(receipt, 'Поступление не найдено.');
      db.run('DELETE FROM cost_allocations WHERE receipt_id = :id', { id });
      db.run('DELETE FROM receipts WHERE id = :id', { id });
      recalculate([receipt.product_id]);
    });

    // Загрузка с площадки. Её можно повторять сколько угодно раз.
    // Продажа меняется, только если изменился сам ответ площадки: ручная правка не сотрётся,
    // а удалённая вручную продажа не вернётся, пока площадка не пришлёт новые данные.
    // Плохая запись не мешает остальным: она остаётся в базе с причиной и попадает в предупреждения.
    const importSales = (source, items) => db.transaction(() => {
      const result = { received: items.length, added: 0, changed: 0, same: 0, failed: 0 };
      const touched = [];
      const dates = [];
      const now = new Date().toISOString();

      for (const item of items) {
        const key = { source, external_id: connectors[source].operation(item) };
        const payload = JSON.stringify(item);
        const last = db.one(`SELECT id, payload, problem FROM raw_documents
                             WHERE source = :source AND external_id = :external_id ORDER BY id DESC LIMIT 1`, key);
        const repeated = last && last.payload === payload;
        if (repeated && !last.problem) {
          result.same += 1;
          continue;
        }

        let problem = null;
        try {
          const written = db.transaction(() => writeImported(key, connectors[source].sale(item)));
          touched.push(...written.touched);
          dates.push(written.date);
          result[written.known ? 'changed' : 'added'] += 1;
        } catch (error) {
          problem = error.message;
          result.failed += 1;
        }
        if (repeated) db.run('UPDATE raw_documents SET problem = :problem WHERE id = :id', { problem, id: last.id });
        else {
          db.run(`INSERT INTO raw_documents (source, external_id, payload, problem, received_at)
                  VALUES (:source, :external_id, :payload, :problem, :now)`, { ...key, payload, problem, now });
        }
      }

      recalculate(touched);
      dates.sort();
      db.run(`INSERT INTO sync_runs (source, period_from, period_to, started_at, finished_at, status,
                                     rows_received, rows_added, rows_changed)
              VALUES (:source, :from, :to, :now, :now, :status, :received, :added, :changed)`,
      { source, from: dates[0] || '', to: dates[dates.length - 1] || '', now, status: result.failed ? 'partial' : 'ok',
        received: result.received, added: result.added, changed: result.changed });
      return result;
    });

    function writeImported({ source, external_id }, { external_product_id, ...sale }) {
      const link = db.one(`SELECT product_id FROM marketplace_products
                           WHERE marketplace_id = :source AND external_id = :external_product_id`, { source, external_product_id });
      check(link, `Товар с номером ${external_product_id} не связан ни с одним товаром в базе.`);
      const known = db.one('SELECT id FROM sales WHERE marketplace_id = :source AND external_id = :external_id', { source, external_id });
      const { touched } = writeSale({ ...sale, external_id, id: known && known.id, marketplace_id: source, product_id: link.product_id });
      return { touched, known: Boolean(known), date: sale.date };
    }

    // Первый запуск: создаёт базу и загружает тестовые данные
    function seed(data) {
      db.exec(schema);
      for (const row of data.marketplaces) db.run('INSERT INTO marketplaces (id, name) VALUES (:id, :name)', row);
      data.expense_kinds.forEach((row, sort) =>
        db.run('INSERT INTO expense_kinds (id, name, sort) VALUES (:id, :name, :sort)', { ...row, sort }));
      for (const product of data.products) {
        const product_id = productId(product.name);
        for (const { id } of data.marketplaces) {
          if (product[id]) {
            db.run('INSERT INTO marketplace_products VALUES (:marketplace_id, :external_id, :product_id)',
              { marketplace_id: id, external_id: product[id], product_id });
          }
        }
      }
      for (const { line, unit_cost, ...receipt } of data.purchases) {
        saveReceipt({ ...receipt, unit_cost: Math.round(unit_cost * 100), external_id: line });
      }
      for (const { id } of data.marketplaces) importSales(id, data[id]);
    }

    return { seed, saveSale, saveReceipt, removeSale, removeReceipt, importSales };
  }

  return { create };
})();

if (typeof module !== 'undefined') module.exports = Store;
