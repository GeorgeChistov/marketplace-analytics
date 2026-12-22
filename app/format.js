// Как показывать деньги, проценты, количество и даты.
const Format = (() => {
  const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня',
    'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
  const whole = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 });
  const cents = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const tenth = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 });
  const minus = (text) => text.replace('-', '−');
  const parts = (date) => date.split('-').map(Number);

  // 161000 копеек → «1 610 ₽»
  const money = (kopecks) => minus((kopecks % 100 ? cents : whole).format(kopecks / 100)) + '\u00a0₽';
  const percent = (value) => (value === null ? '—' : minus(tenth.format(value)) + '%');
  const pieces = (qty) => whole.format(qty) + '\u00a0шт.';
  const dayShort = (date) => `${date.slice(8, 10)}.${date.slice(5, 7)}`;
  const dayFull = (date) => `${dayShort(date)}.${date.slice(0, 4)}`;
  const day = (date) => `${parts(date)[2]} ${MONTHS[parts(date)[1] - 1]}`;

  // «1–7 декабря 2026»
  function range(from, to) {
    const [y1, m1, d1] = parts(from);
    const [y2, m2] = parts(to);
    if (from === to) return `${day(from)} ${y1}`;
    if (y1 === y2 && m1 === m2) return `${d1}–${day(to)} ${y2}`;
    if (y1 === y2) return `${day(from)} – ${day(to)} ${y2}`;
    return `${day(from)} ${y1} – ${day(to)} ${y2}`;
  }

  const plural = (n, one, few, many) => {
    const tail = Math.abs(n) % 100;
    if (tail > 10 && tail < 20) return many;
    if (tail % 10 === 1) return one;
    return tail % 10 >= 2 && tail % 10 <= 4 ? few : many;
  };

  return { money, percent, pieces, day, dayShort, dayFull, range, plural };
})();

if (typeof module !== 'undefined') module.exports = Format;
