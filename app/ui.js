// Экран владельца. Сам ничего не считает: берёт готовые строки из отчётов и показывает их.
(() => {
  const { money, percent, pieces, day, dayShort, dayFull, range, plural } = Format;
  const { sumUp, groupBy, total, share, hundred, byDays, SQL: QUERIES } = Reports;
  const STORAGE_KEY = 'marketplace-analytics-v2';
  const NEW_PRODUCT = '+';
  const ALERTS_SHOWN = 3;
  const $ = (id) => document.getElementById(id);

  let engine; // SQLite
  let db;
  let store;
  let reports;
  const state = { from: null, to: null, marketplace: '', group: 'product_id', tab: 'sales', allAlerts: false, allGroups: false };

  // ---------- Мелкие помощники ----------

  // Создаёт элемент страницы. Текст вставляется только как текст,
  // поэтому название товара не может превратиться в код
  function h(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (value === null || value === undefined || value === false) continue;
      if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
      else if (key === 'class') node.className = value;
      else if (key in node && key !== 'style') node[key] = value;
      else node.setAttribute(key, value);
    }
    node.append(...children.flat(Infinity).filter((child) => child !== null && child !== undefined && child !== false));
    return node;
  }

  const fill = (id, ...children) => $(id).replaceChildren(...children.flat().filter(Boolean));
  const signed = (kopecks) => (kopecks < 0 ? h('span', { class: 'loss' }, money(kopecks)) : money(kopecks));
  const shareOf = (part, whole) => percent(share(part, whole));
  const flag = (text) => h('span', { class: 'flag' }, text);
  // Чего не хватает продаже, чтобы её прибыль стала точной
  const saleFlags = (sale) => [
    sale.missing_qty > 0 && flag(`нет прихода: ${pieces(sale.missing_qty)}`),
    !sale.expense_rows && flag('нет расходов'),
  ];
  const saleExpenses = (sale) => (sale.expense_rows ? money(sale.expenses) : '—');
  // Раскладывает строки по продажам, чтобы не искать их перебором
  function bySale(rows) {
    const map = new Map();
    for (const row of rows) map.set(row.sale_id, [...(map.get(row.sale_id) || []), row]);
    return (id) => map.get(id) || [];
  }

  function today() {
    const now = new Date(); // по часам пользователя, а не по Гринвичу
    return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((part) => String(part).padStart(2, '0')).join('-');
  }

  // Таблица: columns описывает столбцы, onRow открывает расшифровку строки
  function table(columns, rows, { onRow, foot, rowClass } = {}) {
    const cellClass = (column) => [column.num && 'num', column.wide && 'wide', column.class].filter(Boolean).join(' ');
    const cell = (column, row, index) => {
      const content = column.cell(row);
      const first = index === 0 && onRow;
      return h('td', { class: cellClass(column) },
        first ? h('button', { type: 'button', class: 'row-link', onclick: () => onRow(row) }, content) : content);
    };
    return h('div', { class: 'scroll' }, h('table', {},
      h('thead', {}, h('tr', {}, columns.map((column) =>
        h('th', { class: cellClass(column), scope: 'col' }, column.title || h('span', { 'aria-label': column.label || '' }))))),
      h('tbody', {}, rows.map((row) => h('tr', {
        class: [onRow && 'click', rowClass && rowClass(row)].filter(Boolean).join(' '),
        onclick: onRow && ((event) => event.target.closest('button') || onRow(row)),
      }, columns.map((column, index) => cell(column, row, index))))),
      foot && h('tfoot', {}, h('tr', {}, columns.map((column, index) =>
        h('td', { class: cellClass(column) }, index === 0 ? 'Итого' : column.total ? column.total(foot) : ''))))));
  }

  // ---------- База: открыть, сохранить, отменить ----------

  const toText = (bytes) => {
    let text = '';
    for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
    return btoa(text);
  };
  const toBytes = (text) => Uint8Array.from(atob(text), (char) => char.charCodeAt(0));

  function connect(bytes) {
    if (db) db.close();
    db = Db.open(engine, bytes);
    store = Store.create(db);
    reports = Reports.create(db);
    if (bytes) reports.bounds(); // если сохранённая база повреждена, ошибка появится здесь
    else store.seed(SEED);
  }

  function persist() {
    try {
      localStorage.setItem(STORAGE_KEY, toText(db.toBytes()));
      return '';
    } catch {
      return ' Браузер не разрешил сохранить данные: после перезагрузки изменения пропадут.';
    }
  }

  // Любое изменение проходит здесь: выполнить, сохранить, пересчитать экран, предложить отмену
  function change(work, describe) {
    const before = db.toBytes();
    const result = work();
    const problem = persist();
    render();
    toast(describe(result) + problem, () => {
      connect(before);
      const undoProblem = persist();
      render();
      toast('Изменение отменено.' + undoProblem);
    });
  }

  let toastTimer;
  function toast(text, undo) {
    clearTimeout(toastTimer);
    fill('toast', h('span', {}, text), undo && h('button', { type: 'button', onclick: undo }, 'Отменить'));
    $('toast').hidden = false;
    toastTimer = setTimeout(() => { $('toast').hidden = true; }, 9000);
  }

  // ---------- Рисунки ----------

  function svg(tag, props = {}, ...children) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [key, value] of Object.entries(props)) {
      if (value === null || value === undefined || value === false) continue;
      if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
      else node.setAttribute(key, value);
    }
    node.append(...children.flat(Infinity).filter((child) => child !== null && child !== undefined && child !== false));
    return node;
  }

  // Значки Lucide, лицензия ISC
  const ICONS = {
    open: ['M7 17 17 7', 'M7 7h10v10'],
    commission: ['M19 5 5 19', 'M9 6.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Z', 'M20 17.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Z'],
    logistics: ['M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2', 'M15 18H9',
      'M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.624l-3.48-4.35A1 1 0 0 0 17.52 8H14',
      'M19 18a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z', 'M9 18a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z'],
    ads: ['m3 11 18-5v12L3 14v-3z', 'M11.6 16.8a3 3 0 1 1-5.8-1.6'],
    other: ['M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z', 'M8 12h8'],
  };
  const icon = (name) => svg('svg', { class: 'icon', viewBox: '0 0 24 24', 'aria-hidden': 'true' },
    (ICONS[name] || ICONS.other).map((d) => svg('path', { d })));

  // Цвет закреплён за смыслом: закупка синяя, площадки оранжевые, прибыль зелёная
  const tint = (id) => `var(--c-${id}, #7a6f8f)`;
  const chip = (id, name) => h('span', { class: `chip ${id}` }, name);

  // Эмблема товара: узор из простых фигур, всегда одинаковый для одного названия
  const EMBLEM_COLORS = [['#5b3df5', '#ffc95c'], ['#f2622e', '#ffe2c4'], ['#0e9f6e', '#d6f27a'], ['#c2388f', '#ffd3e6'], ['#12403a', '#ff9d4d'], ['#3b6bf5', '#cfe0ff']];
  function emblem(name) {
    let hash = 2166136261;
    for (const char of name) hash = Math.imul(hash ^ char.codePointAt(0), 16777619) >>> 0;
    hash = Math.imul(hash ^ (hash >>> 15), 2246822519) >>> 0;
    const [back, front] = EMBLEM_COLORS[hash % EMBLEM_COLORS.length];
    const figures = [
      (x, y) => `M${x} ${y}h20a20 20 0 0 1-20 20z`,
      (x, y) => `M${x + 20} ${y + 20}h-20a20 20 0 0 1 20-20z`,
      (x, y) => `M${x + 10} ${y + 1}a9 9 0 1 1 0 18a9 9 0 1 1 0-18z`,
      (x, y) => `M${x} ${y + 20}V${y}a20 20 0 0 1 20 20z`,
      (x, y) => `M${x + 20} ${y}v20a20 20 0 0 1-20-20z`,
    ];
    const cells = [[0, 0], [20, 0], [0, 20], [20, 20]].map(([x, y], i) => figures[(hash >>> (4 + i * 6)) % figures.length](x, y));
    return svg('svg', { class: 'emblem', viewBox: '0 0 40 40', 'aria-hidden': 'true' },
      svg('rect', { width: 40, height: 40, fill: back }), svg('path', { d: cells.join(''), fill: front }));
  }

  // Кольцо маржинальности
  function ring(margin) {
    const length = 2 * Math.PI * 31;
    const part = Math.min(Math.abs(margin || 0), 100) / 100;
    return svg('svg', { class: margin < 0 ? 'ring minus' : 'ring', viewBox: '0 0 76 76', role: 'img', 'aria-label': `Маржинальность ${percent(margin)}` },
      svg('circle', { class: 'track', cx: 38, cy: 38, r: 31 }),
      part > 0 && svg('circle', { class: 'value', cx: 38, cy: 38, r: 31, 'stroke-dasharray': `${part * length} ${length}`, transform: 'rotate(-90 38 38)' }),
      svg('text', { x: 38, y: 43 }, percent(margin)));
  }

  // ---------- Экран ----------

  const GROUPS_SHOWN = 6;

  function currentFilter() {
    const bounds = reports.bounds();
    const from = state.from || bounds.from || today();
    const to = state.to || bounds.to || today();
    return { from, to, marketplace: state.marketplace, product: 0 };
  }

  const placeName = () => (reports.marketplaces().find((place) => place.id === state.marketplace) || {}).name || '';

  let shown; // данные, которые сейчас на экране: по ним поток денег перерисовывается при смене ширины окна
  function render() {
    const filter = currentFilter();
    const profit = reports.profit(filter);
    shown = {
      filter, profit,
      totals: sumUp(profit),
      expenses: reports.expenses(filter),
      sales: reports.sales(filter),
      stock: reports.stock(filter),
    };
    renderFilters(shown);
    renderHero(shown);
    renderHundred(shown);
    renderKpis(shown);
    renderFlow(shown);
    renderProducts(shown);
    renderFees(shown);
    renderWarehouse(shown);
    renderOperations(shown);
  }

  function renderFilters({ filter }) {
    $('from').value = filter.from;
    $('to').value = filter.to;
    $('period-error').hidden = true;
    $('whole-period').hidden = !state.from && !state.to;
    fill('marketplaces', [{ id: '', name: 'Все площадки' }, ...reports.marketplaces()].map((place) =>
      h('button', {
        type: 'button', class: place.id, 'aria-pressed': String(state.marketplace === place.id),
        onclick: () => { state.marketplace = place.id; render(); },
      }, place.name)));
  }

  // Рассвет: солнце стоит тем выше, чем больше маржинальность, а при убытке заходит
  function renderHero({ filter, totals, profit, expenses, sales, stock }) {
    const brief = Brief.compose({ profit, expenses, sales, stock, problems: reports.problems(), place: placeName() });
    const { before, amount, after } = brief.headline;
    const { margin } = totals;
    $('when').textContent = `${range(filter.from, filter.to)}, ${placeName() || 'все площадки'}`;
    fill('headline', h('span', {}, `${before} `), amount && h('b', { style: `--chars: ${amount.length}` }, amount), after && h('span', {}, ` ${after}`));
    $('story').textContent = brief.text.join(' ');
    $('open-profit').hidden = !sales.length;
    $('open-profit').onclick = () => showProfit(filter);
    $('sun-value').textContent = margin === null ? '' : percent(margin);
    $('hero').className = `hero ${margin === null ? 'calm' : margin < 0 ? 'night' : ''}`;
    $('hero').style.setProperty('--rise', String(Math.max(0, Math.min(margin || 0, 40)) / 40));
    renderAlerts(brief.alerts, filter);
  }

  function renderAlerts(alerts, filter) {
    const actions = {
      problem: () => [],
      'no-receipt': ({ sale }) => ['Внести поступление', () => openForm('receipt',
        { received_on: sale.sold_on, product: sale.product, qty: sale.missing_qty })],
      'no-expenses': ({ sale }) => ['Внести расходы', () => openForm('sale', sale)],
      loss: ({ row }) => ['Разобрать', () => showProfit(scoped(filter, row))],
    };
    $('alerts').hidden = !alerts.length;
    fill('alerts', alerts.length > 0 && [
      h('h2', {}, 'Проверьте в первую очередь'),
      h('ul', {}, alerts.slice(0, state.allAlerts ? Infinity : ALERTS_SHOWN).map((alert) => {
        const [label, onclick] = actions[alert.type](alert);
        return h('li', {}, h('span', {}, alert.text), label && h('button', { type: 'button', onclick }, label));
      })),
      alerts.length > ALERTS_SHOWN && h('button', {
        type: 'button', class: 'quiet', onclick: () => { state.allAlerts = !state.allAlerts; render(); },
      }, state.allAlerts ? 'Свернуть' : `Показать ещё ${alerts.length - ALERTS_SHOWN}`)]);
  }

  // Сто монет: куда уходит каждый рубль покупателя
  function renderHundred({ filter, totals }) {
    const parts = hundred(totals);
    const names = { cost: 'закупка товара', expenses: 'площадкам', profit: 'остаётся вам' };
    const open = { cost: () => showCost(filter), expenses: () => showExpenses(filter), profit: () => showProfit(filter) };
    fill('hundred',
      h('h2', {}, 'Из каждых 100 ₽, которые платит покупатель'),
      parts
        ? h('div', { class: 'hundred' },
          h('div', { class: 'coins', 'aria-hidden': 'true' }, parts.flatMap((part) => Array.from({ length: part.coins }, () => h('i', { class: part.id })))),
          h('ul', {}, parts.map((part) => h('li', {}, h('button', { type: 'button', class: part.rubles < 0 ? 'minus' : part.id, onclick: open[part.id] },
            h('b', {}, `${part.rubles < 0 ? '−' : ''}${Math.abs(part.rubles)}\u00a0₽`), h('span', {}, part.rubles < 0 ? 'доплачиваете вы' : names[part.id]))))))
        : h('div', { class: 'hundred' },
          h('div', { class: 'coins', 'aria-hidden': 'true' }, Array.from({ length: 100 }, () => h('i', { class: 'none' }))),
          h('p', { class: 'empty' }, 'Продаж за этот период не было.')),
      parts && h('p', { class: 'hint' }, 'Без налогов и общих расходов компании'));
  }

  function renderKpis({ filter, totals, sales, stock, expenses }) {
    const tile = (tone, label, value, note, picture, onclick) => h('button', { type: 'button', class: `tile kpi ${tone}`, onclick },
      h('span', { class: 'label' }, label, icon('open')), h('span', { class: 'value', style: `--chars: ${value.length}` }, value), h('span', { class: 'note' }, note), picture);
    fill('kpis',
      tile('lilac', 'Выручка', money(totals.revenue), `${sales.length} ${plural(sales.length, 'продажа', 'продажи', 'продаж')}, ${pieces(totals.qty)}`,
        columns(byDays(sales, filter.from, filter.to)), () => showRevenue(filter)),
      tile('peach', 'Расходы площадок', money(totals.expenses), `${shareOf(totals.expenses, totals.revenue)} от выручки`,
        kindRows(expenses), () => showExpenses(filter)),
      tile('sand', 'Деньги в остатках', money(total(stock, 'value')), `${pieces(total(stock, 'left_qty'))} на ${day(filter.to)}`,
        pile(stock), () => showStock(filter)));
  }

  // Выручка по дням
  function columns(days) {
    const largest = Math.max(1, ...days.map((item) => item.revenue));
    const single = days.every((item) => item.from === item.to);
    return h('span', { class: 'columns' }, days.map((item, index) => h('span', {
      class: item.revenue ? 'column' : 'column none',
      'data-tip': `${money(item.revenue)}\n${single ? day(item.from) : range(item.from, item.to)}`,
    },
    h('i', { style: `--h: ${Math.max(8, (84 * item.revenue) / largest)}` }),
    h('small', {}, single ? String(Number(item.from.slice(8))) : index % 3 === 0 ? dayShort(item.from) : ''))));
  }

  // Расходы по видам, от большего к меньшему
  function kindRows(expenses) {
    const largest = Math.max(1, ...expenses.map((row) => row.amount));
    return h('span', { class: 'kinds' }, expenses.slice(0, 4).map((row) => h('span', { class: 'kind' },
      icon(row.kind_id),
      h('span', { class: 'kind-name' }, row.kind, h('i', { style: `width: ${Math.max(2, (100 * row.amount) / largest)}%; background: ${tint(row.kind_id)}` })),
      h('b', {}, money(row.amount)))));
  }

  // Остатки коробками. Когда товара много, одна коробка обозначает несколько штук
  function pile(stock) {
    const left = total(stock, 'left_qty');
    const unit = Math.max(1, Math.ceil(left / 40));
    const products = [...new Set(stock.map((lot) => lot.product))]
      .map((product) => ({ product, qty: total(stock.filter((lot) => lot.product === product), 'left_qty') }))
      .filter((item) => item.qty > 0).sort((a, b) => b.qty - a.qty).slice(0, 4);
    const count = products.reduce((sum, item) => sum + Math.ceil(item.qty / unit), 0);
    return h('span', { class: 'pile', style: `--box: ${count <= 8 ? 50 : count <= 16 ? 40 : 28}px` }, products.map((item) => h('span', { class: 'pile-row' },
      h('span', {}, item.product),
      h('span', { class: 'boxes' }, Array.from({ length: Math.ceil(item.qty / unit) }, () => h('i', {}))))),
    unit > 1 && h('small', {}, `Одна коробка: ${pieces(unit)}`));
  }

  // Поток денег: площадки → выручка → закупка, расходы, прибыль. Толщина ленты равна сумме
  function renderFlow({ filter, totals, profit, expenses }) {
    const card = $('flow');
    const targets = [
      { id: 'cost', name: 'Закупка товара', value: totals.cost, open: () => showCost(filter) },
      ...expenses.map((row) => ({ id: row.kind_id, name: row.kind, value: row.amount, open: () => showExpenses(filter) })),
      { id: 'profit', name: 'Прибыль', value: totals.profit, open: () => showProfit(filter) },
    ].filter((item) => item.value > 0);
    card.hidden = !targets.length;
    if (card.hidden) return;

    const width = Math.max(240, $('flow-chart').clientWidth);
    const wide = width >= 640;
    const whole = total(targets, 'value');
    const scale = (wide ? 250 : 230) / whole;
    const sources = groupBy(profit, 'marketplace_id').sort((a, b) => b.revenue - a.revenue)
      .map((row) => ({ name: row.marketplace, value: row.revenue, open: () => showProfit(scoped(filter, { marketplace_id: row.marketplace_id })) }));
    if (totals.profit < 0) sources.push({ name: 'Убыток', value: -totals.profit, loss: true, open: () => showProfit(filter) });

    // Каждой ленте достаётся место не меньше высоты подписи
    const place = (items, gap, least) => {
      let y = 0;
      for (const item of items) {
        item.size = Math.max(2, item.value * scale);
        const slot = Math.max(item.size, least);
        item.y = y + (slot - item.size) / 2;
        y += slot + gap;
      }
      return y - gap;
    };
    const rightHeight = place(targets, 12, 46);
    const leftHeight = place(sources, 26, 46);
    const top = 44;
    const height = Math.max(rightHeight, leftHeight, whole * scale) + top + 4;
    const center = (size) => top + (height - top - 4 - size) / 2;
    const bar = 14;
    const midX = wide ? Math.round(width * 0.42) : 0;
    const leftX = 132;
    const rightX = width - (wide ? 220 : 148);
    const midY = wide ? center(whole * scale) : top; // на узком экране подпись «Выручка» стоит прямо над полосой

    const ribbon = (x1, y1, x2, y2, size) => {
      const bend = (x1 + x2) / 2;
      return `M${x1} ${y1}C${bend} ${y1} ${bend} ${y2} ${x2} ${y2}V${y2 + size}C${bend} ${y2 + size} ${bend} ${y1 + size} ${x1} ${y1 + size}Z`;
    };
    const active = (item, text) => ({
      class: 'stream', role: 'button', tabindex: 0, 'aria-label': text, onclick: item.open,
      onkeydown: (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); item.open(); } },
    });

    let offset = midY;
    const right = targets.map((item) => {
      const y = center(rightHeight) + item.y;
      const middle = y + item.size / 2;
      const node = svg('g', active(item, `${item.name}: ${money(item.value)}, ${shareOf(item.value, totals.revenue)} выручки`),
        svg('path', { class: 'ribbon', d: ribbon(midX + bar, offset, rightX, y, item.size), style: `fill: ${tint(item.id)}` }),
        svg('rect', { x: rightX, y, width: bar, height: item.size, rx: Math.min(4, item.size / 2), style: `fill: ${tint(item.id)}` }),
        svg('text', { class: 'sum', x: rightX + bar + 12, y: middle - 1 }, money(item.value)),
        svg('text', { class: 'name', x: rightX + bar + 12, y: middle + 16 }, wide ? `${item.name}, ${shareOf(item.value, totals.revenue)}` : item.name));
      offset += item.size;
      return node;
    });
    offset = midY;
    const left = wide && sources.map((item) => {
      const y = center(leftHeight) + item.y;
      const middle = y + item.size / 2;
      const node = svg('g', active(item, `${item.name}: ${money(item.value)}`),
        svg('path', { class: `ribbon source ${item.loss ? 'loss' : ''}`, d: ribbon(leftX + bar, y, midX, offset, item.size) }),
        svg('rect', { class: `source-bar ${item.loss ? 'loss' : ''}`, x: leftX, y, width: bar, height: item.size, rx: Math.min(4, item.size / 2) }),
        svg('text', { class: 'sum end', x: leftX - 12, y: middle - 1 }, money(item.value)),
        svg('text', { class: 'name end', x: leftX - 12, y: middle + 16 }, item.name));
      offset += item.size;
      return node;
    });

    fill('flow-chart', svg('svg', { class: 'flow-svg', width, height, viewBox: `0 0 ${width} ${height}`, role: 'group', 'aria-label': 'Поток денег от выручки к прибыли' },
      left, right,
      svg('rect', { class: 'middle', x: midX, y: midY, width: bar, height: whole * scale, rx: 4 }),
      svg('text', { class: wide ? 'sum mid' : 'sum', x: wide ? midX + bar / 2 : 0, y: midY - 14 }, `Выручка ${money(totals.revenue)}`)));
  }

  // Из чего состоит выручка: закупка, расходы, прибыль
  function partsOf({ revenue, cost, expenses, profit }) {
    const whole = Math.max(revenue, cost + expenses);
    return [['cost', 'Закупка', cost], ['expenses', 'Площадки', expenses], ['profit', 'Прибыль', profit]]
      .filter(([, , value]) => value > 0)
      .map(([id, name, value]) => ({ id, name, value, width: (100 * value) / whole, share: shareOf(value, revenue) }));
  }

  function splitBar(row) {
    const parts = partsOf(row);
    const text = parts.map((part) => `${part.name}: ${money(part.value)}, ${part.share}`).join('\n');
    return h('div', { class: 'split', role: 'img', 'aria-label': `Из выручки. ${text.replace(/\n/g, '. ')}`, 'data-tip': text },
      parts.map((part) => h('i', { style: `flex: ${part.width} 1 0; background: ${tint(part.id)}` })));
  }

  function renderProducts({ filter, profit }) {
    const byProduct = state.group === 'product_id';
    const groups = groupBy(profit, state.group);
    const only = (group) => (byProduct ? { product_id: group.product_id, product: group.product } : { marketplace_id: group.marketplace_id });
    const fact = (name, value) => h('div', {}, h('dt', {}, name), h('dd', {}, value));

    const card = (group) => h('article', { class: 'tile product' },
      h('header', {},
        byProduct ? emblem(group.product) : h('span', { class: `emblem place ${group.marketplace_id}` }, group.marketplace[0]),
        h('h3', {}, byProduct ? group.product : group.marketplace, group.drafts > 0 && flag('предварительно')),
        h('button', { type: 'button', class: 'round', 'aria-label': `Расшифровать: ${byProduct ? group.product : group.marketplace}`, onclick: () => showProfit(scoped(filter, only(group))) }, icon('open'))),
      h('div', { class: 'product-main' },
        h('p', {}, h('b', { class: group.profit < 0 ? 'loss' : '', style: `--chars: ${money(group.profit).length}` }, money(group.profit)), h('span', {}, group.profit < 0 ? 'убыток' : 'прибыль')),
        ring(group.margin)),
      splitBar(group),
      h('dl', {}, fact('Выручка', money(group.revenue)), fact('Закупка', money(group.cost)), fact('Площадки', money(group.expenses)), fact('Продано', pieces(group.qty))),
      h('ul', { class: 'places' }, group.items.map((item) => h('li', {}, h('button', { type: 'button', onclick: () => showProfit(scoped(filter, item)) },
        byProduct ? chip(item.marketplace_id, item.marketplace) : h('span', { class: 'mini' }, emblem(item.product), item.product),
        h('span', { class: 'qty' }, pieces(item.qty)),
        h('span', {}, h('small', {}, 'прибыль '), h('b', { class: item.profit < 0 ? 'loss' : '' }, money(item.profit))),
        h('span', {}, h('small', {}, 'маржа '), percent(item.margin)))))));

    fill('products',
      h('div', { class: 'section-head' },
        h('h2', {}, byProduct ? 'Какие товары приносят прибыль' : 'Какие площадки приносят прибыль'),
        h('div', { class: 'switch', role: 'group', 'aria-label': 'Как сгруппировать' },
          [['product_id', 'По товарам'], ['marketplace_id', 'По площадкам']].map(([group, label]) => h('button', {
            type: 'button', 'aria-pressed': String(state.group === group),
            onclick: () => { state.group = group; render(); },
          }, label)))),
      groups.length
        ? h('div', { class: 'cards' }, groups.slice(0, state.allGroups ? Infinity : GROUPS_SHOWN).map(card))
        : h('p', { class: 'tile empty' }, 'За этот период продаж не было.'),
      groups.length > GROUPS_SHOWN && h('button', {
        type: 'button', class: 'more', onclick: () => { state.allGroups = !state.allGroups; render(); },
      }, state.allGroups ? 'Показать только лидеров' : `Показать все: ${groups.length}`));
  }

  // Сколько площадка забирает с каждых 100 ₽ продаж. Самые дорогие места сверху
  function renderFees({ filter, profit, sales, expenses }) {
    const saleById = new Map(sales.map((sale) => [sale.id, sale]));
    const amounts = new Map();
    for (const item of reports.saleExpenses(filter)) {
      const sale = saleById.get(item.sale_id);
      const key = `${sale.product_id}|${sale.marketplace_id}|${item.kind_id}`;
      amounts.set(key, (amounts.get(key) || 0) + item.amount);
    }
    const rows = profit.filter((row) => row.revenue > 0 && row.expenses > 0)
      .map((row) => ({ ...row, fee: share(row.expenses, row.revenue) })).sort((a, b) => b.fee - a.fee).slice(0, GROUPS_SHOWN);
    const largest = Math.max(1, ...rows.map((row) => row.fee));
    fill('fees',
      h('h2', {}, 'Сколько забирают площадки'),
      h('p', { class: 'hint' }, 'С каждых 100 ₽ продаж'),
      rows.length ? h('ul', { class: 'fees' }, rows.map((row) => h('li', {}, h('button', { type: 'button', onclick: () => showExpenses(scoped(filter, row)) },
        h('span', { class: 'fee-name' }, h('b', {}, row.product), chip(row.marketplace_id, row.marketplace)),
        h('span', { class: 'fee-sum' }, `${percent(row.fee).replace('%', '')}\u00a0₽`),
        h('span', { class: 'fee-bar' }, h('span', { style: `width: ${(100 * row.fee) / largest}%` }, expenses.map((kind) => {
          const amount = amounts.get(`${row.product_id}|${row.marketplace_id}|${kind.kind_id}`) || 0;
          return amount > 0 && h('i', { style: `flex: ${amount} 1 0; background: ${tint(kind.kind_id)}`, 'data-tip': `${money(amount)}\n${kind.kind}` });
        }))))))) : h('p', { class: 'empty' }, 'Расходов за этот период нет.'),
      rows.length > 0 && h('p', { class: 'legend' }, expenses.map((kind) => h('span', {}, h('i', { style: `background: ${tint(kind.kind_id)}` }), kind.kind))));
  }

  // Склад по партиям: проданные коробки пустые, оставшиеся целые. Видно, как работает FIFO
  function renderWarehouse({ filter, stock }) {
    const balance = reports.balance(filter.to);
    const products = [...new Set(stock.map((lot) => lot.product))]
      .map((product) => ({ product, lots: stock.filter((lot) => lot.product === product) }))
      .sort((a, b) => total(b.lots, 'value') - total(a.lots, 'value')).slice(0, GROUPS_SHOWN);
    const lotRow = (lot) => {
      const sold = lot.received - lot.left_qty;
      return h('div', { class: 'lot' },
        h('span', {}, `${day(lot.received_on)}, по ${money(lot.unit_cost)}`),
        lot.received <= 24
          ? h('span', { class: 'boxes', 'aria-hidden': 'true' }, Array.from({ length: lot.received }, (_, i) => h('i', { class: i < sold ? 'gone' : '' })))
          : h('span', { class: 'lot-bar', 'aria-hidden': 'true' }, h('i', { style: `width: ${(100 * lot.left_qty) / lot.received}%` })),
        h('span', { class: 'lot-left' }, lot.left_qty ? `осталось ${lot.left_qty} из ${lot.received}` : 'продано'));
    };
    fill('warehouse',
      h('h2', {}, `Склад на ${day(filter.to)}`),
      h('p', { class: 'hint' }, 'Сначала продаётся самая старая партия. Пустые коробки уже проданы'),
      products.length ? h('ul', { class: 'stock' }, products.map(({ product, lots }) => h('li', {}, h('button', {
        type: 'button', onclick: () => showStock({ ...filter, product: lots[0].product_id, productName: product }),
      },
      h('span', { class: 'stock-head' }, emblem(product), h('b', {}, product), h('span', {}, money(total(lots, 'value')))),
      lots.map(lotRow))))) : h('p', { class: 'empty' }, 'Поступлений до этой даты не было.'),
      h('p', { class: 'balance' }, h('b', {}, balance.ok ? 'Сверка сошлась. ' : 'Сверка не сошлась! '),
        `Закупили на ${money(balance.purchased)}: продано на ${money(balance.sold)} по закупочной цене, осталось на ${money(balance.stock)}.`));
  }

  function renderOperations({ filter, sales }) {
    const receipts = reports.receipts(filter);
    const isSales = state.tab === 'sales';
    const tab = (id, label, count) => h('button', {
      type: 'button', 'aria-pressed': String(state.tab === id), onclick: () => { state.tab = id; render(); },
    }, `${label} (${count})`);
    const editButton = (type, row, name) => h('button', {
      type: 'button', class: 'quiet', 'aria-label': `Изменить: ${name}`, onclick: () => openForm(type, row),
    }, 'Изменить');
    const date = (text) => h('span', { class: 'date' }, h('b', {}, String(Number(text.slice(8)))), day(text).split(' ')[1].slice(0, 3));
    const saleColumns = [
      { title: 'Дата', cell: (row) => date(row.sold_on) },
      { title: 'Товар', cell: (row) => h('span', { class: 'what' }, h('b', {}, row.product), chip(row.marketplace_id, row.marketplace), saleFlags(row)) },
      { title: 'Количество и цена', num: true, wide: true, cell: (row) => `${row.qty} × ${money(row.unit_price)}` },
      { title: 'Выручка', num: true, wide: true, cell: (row) => money(row.revenue) },
      { title: 'Прибыль', num: true, class: 'strong', cell: (row) => signed(row.profit) },
      { label: 'Действия', class: 'tools', wide: true, cell: (row) => editButton('sale', row, `продажа ${dayFull(row.sold_on)}, ${row.product}`) },
    ];
    const receiptColumns = [
      { title: 'Дата', cell: (row) => date(row.received_on) },
      { title: 'Товар', cell: (row) => h('span', { class: 'what' }, h('b', {}, row.product)) },
      { title: 'Количество и цена', num: true, cell: (row) => `${row.qty} × ${money(row.unit_cost)}` },
      { title: 'Сумма', num: true, wide: true, cell: (row) => money(row.total) },
      { title: 'Осталось сейчас', num: true, wide: true, cell: (row) => pieces(row.left_qty) },
      { label: 'Действия', class: 'tools', wide: true, cell: (row) => editButton('receipt', row, `поступление ${dayFull(row.received_on)}, ${row.product}`) },
    ];
    const rows = isSales ? sales : receipts;
    fill('operations',
      h('div', { class: 'section-head' },
        h('h2', {}, 'Операции'),
        h('div', { class: 'switch', role: 'group', 'aria-label': 'Вид операций' },
          tab('sales', 'Продажи', sales.length), tab('receipts', 'Поступления', receipts.length))),
      rows.length
        ? table(isSales ? saleColumns : receiptColumns, rows,
          { onRow: (row) => (isSales ? showSale(filter, row.id) : openForm('receipt', row)) })
        : h('p', { class: 'empty' }, `За этот период ${isSales ? 'продаж' : 'поступлений'} не было.`));
  }

  // ---------- Расшифровка: из каких операций сложилась цифра ----------

  // Сужает фильтр до товара и площадки из выбранной строки
  const scoped = (filter, row) => ({
    ...filter,
    product: row.product_id || filter.product,
    productName: row.product_id ? row.product : filter.productName,
    marketplace: row.marketplace_id || filter.marketplace,
  });

  function scopeText(filter, withPlace = true) {
    const place = reports.marketplaces().find((item) => item.id === filter.marketplace);
    return [filter.productName, withPlace && (place ? place.name : 'все площадки'), range(filter.from, filter.to)].filter(Boolean).join(', ');
  }

  function openDrawer({ tone = '', title, subtitle, queries = [], back, edit }, ...body) {
    const drawer = $('drawer');
    $('tip').hidden = true;
    const texts = queries.map((name) => QUERIES[name]);
    if (texts.some((text) => text.includes('sale_economics'))) {
      texts.push('-- Основа отчётов: экономика каждой продажи\n' + SCHEMA_SQL.slice(SCHEMA_SQL.indexOf('CREATE VIEW sale_economics')).trim());
    }
    fill('drawer', h('div', { class: `dialog-head tone-${tone}` },
      h('div', {}, h('h2', { id: 'drawer-title' }, title), subtitle && h('p', {}, subtitle)),
      h('div', { class: 'buttons' },
        back && h('button', { type: 'button', onclick: back }, 'Назад'),
        edit && h('button', { type: 'button', onclick: edit }, 'Изменить'),
        h('button', { type: 'button', onclick: () => drawer.close() }, 'Закрыть'))),
    h('div', { class: 'inside' },
      body,
      texts.length > 0 && h('details', {}, h('summary', {}, 'SQL-запрос, которым это посчитано'), texts.map((text) => h('pre', {}, text)))));
    if (!drawer.open) drawer.showModal();
    drawer.scrollTop = 0;
  }

  const formula = (...lines) => h('dl', { class: 'formula' }, lines.filter(Boolean).map(([name, value, kind]) =>
    h('div', { class: kind }, h('dt', {}, name), h('dd', {}, value))));

  const saleColumns = [
    { title: 'Дата', cell: (row) => dayShort(row.sold_on) },
    { title: 'Площадка', cell: (row) => row.marketplace },
    { title: 'Товар', cell: (row) => [row.product, saleFlags(row)] },
  ];

  function showProfit(filter) {
    const sales = reports.sales(filter);
    const sum = sumUp(sales);
    openDrawer({ tone: 'profit', title: `${sum.drafts ? 'Прибыль, предварительно' : 'Прибыль'} ${money(sum.profit)}`, subtitle: scopeText(filter), queries: ['profit'] },
      formula(
        ['Выручка', money(sum.revenue)],
        ['Минус себестоимость', money(sum.cost)],
        ['Минус расходы площадок', money(sum.expenses)],
        ['Прибыль', signed(sum.profit), 'sum'],
        sum.revenue > 0 && ['Маржинальность: прибыль, делённая на выручку', percent(sum.margin)]),
      h('h3', {}, 'Продажи, из которых сложилась цифра'),
      table([...saleColumns,
        { title: 'Выручка', num: true, cell: (row) => money(row.revenue), total: () => money(sum.revenue) },
        { title: 'Себестоимость', num: true, wide: true, cell: (row) => money(row.cost), total: () => money(sum.cost) },
        { title: 'Расходы', num: true, wide: true, cell: saleExpenses, total: () => money(sum.expenses) },
        { title: 'Прибыль', num: true, cell: (row) => signed(row.profit), total: () => signed(sum.profit) },
      ], sales, { foot: sum, onRow: (row) => showSale(filter, row.id, () => showProfit(filter)) }));
  }

  function showRevenue(filter) {
    const sales = reports.sales(filter);
    const sum = sumUp(sales);
    openDrawer({ tone: 'revenue', title: `Выручка ${money(sum.revenue)}`, subtitle: scopeText(filter), queries: ['sales'] },
      table([...saleColumns,
        { title: 'Количество и цена', num: true, cell: (row) => `${row.qty} × ${money(row.unit_price)}` },
        { title: 'Сумма', num: true, cell: (row) => money(row.revenue), total: () => money(sum.revenue) },
      ], sales, { foot: sum, onRow: (row) => showSale(filter, row.id, () => showRevenue(filter)) }));
  }

  function showCost(filter) {
    const sales = reports.sales(filter);
    const lotsOf = bySale(reports.cost(filter));
    const sum = sumUp(sales);
    openDrawer({ tone: 'cost', title: `Себестоимость ${money(sum.cost)}`, subtitle: scopeText(filter), queries: ['cost'] },
      h('p', {}, 'Метод FIFO: первым списывается товар из самой ранней партии.'),
      table([...saleColumns,
        { title: 'Из каких партий', cell: (row) => lotsOf(row.id).map((lot) => h('div', {}, lotText(lot))) },
        { title: 'Сумма', num: true, cell: (row) => money(row.cost), total: () => money(sum.cost) },
      ], sales, { foot: sum, onRow: (row) => showSale(filter, row.id, () => showCost(filter)) }));
  }

  const lotText = (lot) => (lot.received_on
    ? `${lot.qty} × ${money(lot.unit_cost)}, партия ${dayShort(lot.received_on)}`
    : `${pieces(lot.qty)} без поступления`);

  function showExpenses(filter) {
    const kinds = reports.expenseKinds();
    const itemsOf = bySale(reports.saleExpenses(filter));
    const sales = reports.sales(filter);
    const sum = sumUp(sales);
    openDrawer({ tone: 'expenses', title: `Расходы площадок ${money(sum.expenses)}`, subtitle: scopeText(filter), queries: ['expenses', 'saleExpenses'] },
      formula(...reports.expenses(filter).map((row) => [row.kind, money(row.amount)]), ['Всего', money(sum.expenses), 'sum']),
      h('h3', {}, 'По каждой продаже'),
      table([...saleColumns,
        ...kinds.map((kind) => ({ title: kind.name, num: true, cell: (row) => {
          const found = itemsOf(row.id).find((item) => item.kind_id === kind.id);
          return found ? money(found.amount) : '—';
        } })),
        { title: 'Всего', num: true, cell: saleExpenses, total: () => money(sum.expenses) },
      ], sales, { foot: sum, onRow: (row) => showSale(filter, row.id, () => showExpenses(filter)) }));
  }

  function showStock(filter) {
    const lots = reports.stock(filter).filter((lot) => !filter.product || lot.product_id === filter.product);
    openDrawer({
      tone: 'stock', title: `В остатках ${money(total(lots, 'value'))}`,
      subtitle: [filter.productName, `на ${day(filter.to)}`].filter(Boolean).join(', '), queries: ['stock'],
    },
    h('p', {}, 'Каждая партия хранит свою цену закупки. Остаток партии умножается на эту цену.'),
    table([
      { title: 'Партия', cell: (lot) => dayShort(lot.received_on) },
      { title: 'Товар', cell: (lot) => lot.product },
      { title: 'Пришло', num: true, cell: (lot) => lot.received },
      { title: 'Осталось', num: true, cell: (lot) => lot.left_qty, total: () => total(lots, 'left_qty') },
      { title: 'Цена закупки', num: true, cell: (lot) => money(lot.unit_cost) },
      { title: 'Стоимость', num: true, cell: (lot) => money(lot.value), total: () => money(total(lots, 'value')) },
    ], lots, { foot: {} }));
  }

  function showSale(filter, id, back) {
    const sale = reports.sales(filter).find((row) => row.id === id);
    const lots = bySale(reports.cost(filter))(id);
    const items = bySale(reports.saleExpenses(filter))(id);
    openDrawer({
      title: `Продажа ${dayFull(sale.sold_on)}`,
      subtitle: `${sale.marketplace}, ${sale.product}, ${pieces(sale.qty)}${sale.external_id ? `, операция ${sale.external_id}` : ', внесена вручную'}`,
      queries: ['cost'], back, edit: () => openForm('sale', sale),
    },
    formula(
      [`Выручка: ${sale.qty} × ${money(sale.unit_price)}`, money(sale.revenue)],
      ['Себестоимость по FIFO', money(sale.cost)],
      ...lots.map((lot) => [lotText(lot), lot.cost === null ? 'цена неизвестна' : money(lot.cost), 'part']),
      ['Расходы площадки', items.length ? money(sale.expenses) : 'не внесены'],
      ...items.map((item) => [item.kind, money(item.amount), 'part']),
      [sale.is_draft ? 'Прибыль, предварительно' : 'Прибыль', signed(sale.profit), 'sum'],
      sale.revenue > 0 && ['Маржинальность', shareOf(sale.profit, sale.revenue)]),
    sale.missing_qty > 0 && h('p', { class: 'error' },
      `На ${pieces(sale.missing_qty)} нет поступления не позже ${dayShort(sale.sold_on)}. Внесите его или исправьте дату, если товар записан более поздним числом.`));
  }

  // ---------- Форма ----------

  function parseMoney(text, label) {
    const clean = text.replace(/[\s₽]/g, '').replace(',', '.');
    if (clean === '') return null;
    if (!/^\d+(\.\d{1,2})?$/.test(clean)) throw new Error(`${label}: введите сумму в рублях, например 1500 или 99,90.`);
    return Math.round(Number(clean) * 100);
  }
  const rubles = (kopecks) => (kopecks === undefined || kopecks === null ? '' : String(kopecks / 100).replace('.', ','));

  function openForm(type, values = {}) {
    const isSale = type === 'sale';
    const dialog = $('form');
    const products = reports.products();
    const kinds = reports.expenseKinds();
    const saved = isSale && values.id
      ? Object.fromEntries(db.all('SELECT kind_id, amount FROM expenses WHERE sale_id = :id', { id: values.id }).map((row) => [row.kind_id, row.amount]))
      : {};

    const input = (name, props) => h('input', { name, autocomplete: 'off', ...props });
    const field = (label, control, full) => h('label', { class: full ? 'field full' : 'field' }, h('span', {}, label), control);
    const moneyInput = (name, value, required) => input(name, { type: 'text', inputMode: 'decimal', value: rubles(value), required, placeholder: '0' });

    const newName = field('Название нового товара', input('newProduct', { type: 'text' }), true);
    const product = h('select', { name: 'product', onchange: () => syncProduct() },
      products.map((item) => h('option', { value: item.name, selected: item.name === values.product }, item.name)),
      h('option', { value: NEW_PRODUCT }, 'Новый товар…'));
    function syncProduct() {
      const isNew = product.value === NEW_PRODUCT;
      newName.hidden = !isNew;
      newName.style.display = isNew ? '' : 'none';
      newName.querySelector('input').required = isNew;
    }

    const error = h('p', { class: 'error', role: 'alert', hidden: true });
    const form = h('form', { onsubmit: submit, noValidate: true },
      h('div', { class: 'dialog-head' }, h('h2', { id: 'form-title' },
        `${values.id ? 'Изменить' : 'Добавить'} ${isSale ? 'продажу' : 'поступление'}`)),
      h('div', { class: 'grid' },
        field(isSale ? 'Дата продажи' : 'Дата поступления', input('date', { type: 'date', value: values.sold_on || values.received_on || today(), required: true })),
        isSale && field('Площадка', h('select', { name: 'marketplace', disabled: Boolean(values.external_id) }, reports.marketplaces().map((place) =>
          h('option', { value: place.id, selected: place.id === (values.marketplace_id || state.marketplace) }, place.name)))),
        field('Товар', product, isSale),
        newName,
        field('Количество, шт.', input('qty', { type: 'text', inputMode: 'numeric', value: values.qty || 1, required: true })),
        field(isSale ? 'Цена за единицу, ₽' : 'Цена закупки за единицу, ₽', moneyInput('price', isSale ? values.unit_price : values.unit_cost, true)),
        isSale && [h('span', { class: 'group-title' }, 'Расходы на всю продажу, ₽'), kinds.map((kind) => field(kind.name, moneyInput(kind.id, saved[kind.id])))]),
      isSale && values.external_id && h('p', { class: 'form-note' },
        'Продажа загружена с площадки. Ваша правка сохранится, пока площадка не пришлёт новые данные по этой операции.'),
      error,
      h('div', { class: 'buttons' },
        values.id && h('button', { type: 'button', class: 'quiet danger', onclick: remove }, 'Удалить'),
        h('button', { type: 'button', onclick: () => dialog.close() }, 'Отмена'),
        h('button', { type: 'submit', class: 'primary' }, 'Сохранить')));
    syncProduct();

    function read() {
      const get = (name) => form.elements[name].value;
      const price = parseMoney(get('price'), 'Цена');
      if (price === null) throw new Error('Укажите цену.');
      const data = {
        id: values.id,
        date: get('date'),
        product: get('product') === NEW_PRODUCT ? get('newProduct') : get('product'),
        qty: /^\d+$/.test(get('qty').trim()) ? Number(get('qty')) : NaN,
      };
      if (!isSale) return { ...data, unit_cost: price };
      const expenses = {};
      for (const kind of kinds) {
        const amount = parseMoney(get(kind.id), kind.name);
        if (amount !== null) expenses[kind.id] = amount;
      }
      return { ...data, marketplace_id: get('marketplace'), unit_price: price, expenses };
    }

    function submit(event) {
      event.preventDefault();
      try {
        const data = read();
        change(() => {
          const id = isSale ? store.saveSale(data) : store.saveReceipt(data);
          reveal(data);
          return id;
        }, (id) => describe(id));
        dialog.close();
      } catch (problem) {
        error.textContent = problem.message;
        error.hidden = false;
      }
    }

    function remove() {
      dialog.close();
      change(() => (isSale ? store.removeSale(values.id) : store.removeReceipt(values.id)),
        () => `${isSale ? 'Продажа удалена' : 'Поступление удалено'}, показатели пересчитаны.`);
    }

    // После сохранения операция должна быть видна: если она вне выбранного периода или площадки, фильтр сбрасывается
    function reveal({ date, marketplace_id }) {
      if ((state.from && date < state.from) || (state.to && date > state.to)) state.from = state.to = null;
      if (marketplace_id && state.marketplace && state.marketplace !== marketplace_id) state.marketplace = '';
      state.tab = isSale ? 'sales' : 'receipts';
    }

    function describe(id) {
      if (!isSale) return 'Поступление сохранено, показатели пересчитаны.';
      const sale = reports.sales(currentFilter()).find((row) => row.id === id);
      return Brief.isIncomplete([sale])
        ? 'Продажа сохранена. Прибыль по ней предварительная: посмотрите предупреждения вверху.'
        : `Продажа сохранена: себестоимость ${money(sale.cost)}, прибыль ${money(sale.profit)}.`;
    }

    dialog.replaceChildren(form);
    if ($('drawer').open) $('drawer').close();
    dialog.showModal();
  }

  // ---------- Служебные действия ----------

  function syncAll() {
    change(() => reports.marketplaces().map(({ id }) => store.importSales(id, SEED[id])), (results) => {
      const sum = (field) => total(results, field);
      const failed = sum('failed') ? `, не принято ${sum('failed')}` : '';
      return `Получено продаж: ${sum('received')}. Новых ${sum('added')}, обновлено ${sum('changed')}, без изменений ${sum('same')}${failed}.`;
    });
  }

  function showChecks() {
    const results = runTests(engine, { Db, Store, Reports, Brief, SEED, TESTS });
    const passed = results.filter((result) => result.ok).length;
    openDrawer({ title: `Пройдено проверок: ${passed} из ${results.length}`,
      subtitle: 'Проверки идут на отдельной базе с данными из задания, ваши изменения не затронуты.' },
    h('ul', { class: 'checks' }, results.map(({ name, ok, error }) => h('li', { class: ok ? '' : 'bad' }, name, error && h('div', {}, error)))));
  }

  // Подсказка над частью полосы: по наведению и с клавиатуры
  function setupTips() {
    const tip = $('tip');
    const show = (event) => {
      const target = event.target.closest && event.target.closest('[data-tip]');
      tip.hidden = !target;
      if (!target) return;
      tip.textContent = target.dataset.tip;
      const box = target.getBoundingClientRect();
      const x = event.clientX || box.left + box.width / 2;
      tip.style.left = `${Math.min(Math.max(8, x - tip.offsetWidth / 2), innerWidth - tip.offsetWidth - 8)}px`;
      tip.style.top = `${box.top - tip.offsetHeight - 8 < 0 ? box.bottom + 8 : box.top - tip.offsetHeight - 8}px`;
    };
    document.addEventListener('pointermove', show);
    document.addEventListener('focusin', show);
    document.addEventListener('scroll', () => { tip.hidden = true; }, true);
  }

  function setupControls() {
    // Пока год набирают с клавиатуры, браузер присылает даты вроде 0002-12-06: такие не трогают отчёт
    const setPeriod = () => {
      const [from, to] = [$('from').value, $('to').value];
      const complete = [from, to].every((date) => date >= '2000' && date < '2100');
      $('period-error').hidden = !complete || from <= to;
      if (!complete || from > to) return;
      const bounds = reports.bounds();
      const whole = from === bounds.from && to === bounds.to;
      state.from = whole ? null : from;
      state.to = whole ? null : to;
      render();
    };
    $('from').addEventListener('change', setPeriod);
    $('to').addEventListener('change', setPeriod);
    $('whole-period').addEventListener('click', () => { state.from = state.to = null; render(); });
    $('add-sale').addEventListener('click', () => openForm('sale'));
    $('add-receipt').addEventListener('click', () => openForm('receipt'));
    $('sync').addEventListener('click', syncAll);
    $('check').addEventListener('click', showChecks);
    $('reset').addEventListener('click', () => change(() => {
      Object.assign(state, { from: null, to: null, marketplace: '' });
      connect();
    }, () => 'Вернули исходные данные из задания.'));
    for (const id of ['drawer', 'form']) {
      $(id).addEventListener('click', (event) => { if (event.target === $(id)) $(id).close(); }); // щелчок мимо окна
    }
    // Данные изменили в соседней вкладке: показываем их и здесь, чтобы вкладки не затирали друг друга
    window.addEventListener('storage', (event) => {
      if (event.key !== STORAGE_KEY || !event.newValue) return;
      connect(toBytes(event.newValue));
      render();
    });
  }

  async function start() {
    engine = await initSqlJs({ wasmBinary: toBytes(SQLITE_WASM_BASE64) });
    let saved = null;
    try {
      saved = localStorage.getItem(STORAGE_KEY);
    } catch { /* хранилище закрыто: работаем без сохранения */ }
    try {
      connect(saved && toBytes(saved));
    } catch {
      connect();
    }
    setupControls();
    setupTips();
    render();
    let flowWidth = $('flow-chart').clientWidth;
    new ResizeObserver(() => {
      const width = $('flow-chart').clientWidth;
      if (width === flowWidth || !width) return;
      flowWidth = width;
      renderFlow(shown);
    }).observe($('flow'));
    try {
      sessionStorage.removeItem('reloaded'); // всё загрузилось: следующий сбой снова можно исправить обновлением
    } catch { /* хранилище закрыто */ }
  }

  start().catch((error) => {
    fill('brief', h('h1', {}, 'Не получилось открыть базу'), h('p', { class: 'text' }, error.message));
  });
})();
