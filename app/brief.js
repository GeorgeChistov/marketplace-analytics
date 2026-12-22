// Утренняя сводка: те же цифры из отчётов, собранные в предложения по простым правилам.
// Здесь нет нейросети, поэтому сводка не может придумать число, которого нет в базе.
const Brief = (() => {
  const inNode = typeof module !== 'undefined';
  const { money, pieces, dayShort } = inNode ? require('./format.js') : Format;
  const { sumUp, groupBy, total } = inNode ? require('./reports.js') : Reports;

  // Данных не хватает: нет поступления или не внесены расходы. Такая прибыль завышена,
  // поэтому сводка и карточка называют её предварительной
  const isIncomplete = (sales) => sales.some((sale) => sale.is_draft);

  // profit, expenses, sales, stock и problems это строки одноимённых отчётов
  function compose({ profit, expenses, sales, stock, problems = [], place = '' }) {
    const totals = sumUp(profit);
    const where = place ? ` на ${place}` : '';
    const text = [];

    let headline;
    const draft = isIncomplete(sales);
    if (!sales.length) headline = { before: `Продаж${where} за этот период не было` };
    else if (totals.profit < 0) {
      headline = { before: `${draft ? 'Предварительный убыток' : 'Убыток'}${where}`, amount: money(-totals.profit), after: `при продажах на ${money(totals.revenue)}` };
    } else {
      headline = { before: `${draft ? 'Предварительно заработали' : 'Заработали'}${where}`, amount: money(totals.profit), after: `с продаж на ${money(totals.revenue)}` };
    }
    const title = [headline.before, headline.amount, headline.after].filter(Boolean).join(' ');

    const products = groupBy(profit, 'product_id');
    const complete = products.filter((product) => !product.drafts); // завышенная прибыль не должна выигрывать
    const leader = complete[0];
    if (products.length > 1 && leader && leader.profit > 0) {
      const among = complete.length < products.length ? ' среди товаров с полными данными' : '';
      text.push(`Лидер по прибыли${among}: ${leader.product}, ${money(leader.profit)}.`);
      const best = [...complete].sort((a, b) => b.margin - a.margin)[0];
      if (best !== leader) {
        text.push(`Самый выгодный: ${best.product}, с каждых 100 ₽ выручки остаётся ${Math.round(best.margin)} ₽, `
          + `у лидера ${Math.round(leader.margin)} ₽.`);
      }
    }
    if (expenses.length && expenses[0].amount > 0) {
      text.push(`Самый большой расход на площадках: ${expenses[0].kind.toLowerCase()}, ${money(expenses[0].amount)}.`);
    }
    const left = total(stock, 'left_qty');
    text.push(left ? `В остатках ${pieces(left)} на ${money(total(stock, 'value'))}.` : 'Остатков на складе нет.');

    return { title, headline, text, alerts: alerts(profit, sales, problems) };
  }

  // Что проверить в первую очередь: потерянные операции, убытки, неполные данные
  function alerts(profit, sales, problems) {
    const name = (sale) => `Продажа ${dayShort(sale.sold_on)}, ${sale.marketplace}, ${sale.product}`;
    return [
      ...problems.map((row) => ({ type: 'problem',
        text: `Операция ${row.external_id} с ${row.marketplace} не попала в отчёт. ${row.problem}` })),
      ...profit.filter((row) => row.profit < 0).map((row) => ({ type: 'loss', row,
        text: `${row.product} на ${row.marketplace} продаётся в минус: ${money(row.profit)} за период.` })),
      ...sales.filter((sale) => sale.missing_qty > 0).map((sale) => ({ type: 'no-receipt', sale,
        text: `${name(sale)}: на ${pieces(sale.missing_qty)} нет поступления до этой даты. Прибыль по ней пока завышена.` })),
      ...sales.filter((sale) => !sale.expense_rows).map((sale) => ({ type: 'no-expenses', sale,
        text: `${name(sale)}: не внесены расходы площадки. Прибыль по ней пока завышена.` })),
    ];
  }

  return { compose, isIncomplete };
})();

if (typeof module !== 'undefined') module.exports = Brief;
