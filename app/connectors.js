// Переводчики: ответ каждой площадки превращается в одинаковую запись о продаже.
// Новая площадка это ещё один переводчик здесь, остальная программа не меняется.
const Connectors = (() => {
  // «Не пришло» и «ноль» для отчёта разные вещи, поэтому пустое значение остаётся пустым
  const kopecks = (rubles) => (rubles === null || rubles === undefined || rubles === '' ? null : Math.round(Number(rubles) * 100));
  const onlyKnown = (expenses) => Object.fromEntries(Object.entries(expenses).filter(([, amount]) => amount !== null));
  // Ozon присылает время по Гринвичу, а день продажи нужен московский
  const moscowDay = (time) => new Date(Date.parse(time) + 3 * 60 * 60 * 1000).toISOString().slice(0, 10);

  return {
    ozon: {
      // В одном отправлении бывает несколько товаров, поэтому номера отправления мало
      operation: (item) => `${item.posting_number}/${item.sku}`,
      sale: (item) => ({
        external_product_id: String(item.sku),
        date: moscowDay(item.delivered_at),
        qty: item.quantity,
        unit_price: kopecks(item.price),
        expenses: onlyKnown({
          commission: kopecks(item.commission),
          logistics: kopecks(item.logistics),
          ads: kopecks(item.ads),
        }),
      }),
    },
    wb: {
      operation: (item) => String(item.srid),
      sale: (item) => ({
        external_product_id: String(item.nmId),
        date: item.saleDt.slice(0, 10),
        qty: item.quantity,
        unit_price: kopecks(item.retailPrice),
        expenses: onlyKnown({
          commission: kopecks(item.commission),
          logistics: kopecks(item.delivery),
          ads: kopecks(item.promotion),
        }),
      }),
    },
  };
})();

if (typeof module !== 'undefined') module.exports = Connectors;
