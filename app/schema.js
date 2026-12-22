// Структура базы. По этому тексту прототип создаёт свою базу при запуске.
// Деньги хранятся целыми числами в копейках, даты текстом ГГГГ-ММ-ДД.
const SCHEMA_SQL = `
-- ============ Справочники ============

CREATE TABLE products (
  id    INTEGER PRIMARY KEY,
  name  TEXT NOT NULL UNIQUE
);

CREATE TABLE marketplaces (
  id    TEXT PRIMARY KEY,               -- 'ozon', 'wb'
  name  TEXT NOT NULL
);

-- Один товар, разные номера на разных площадках
CREATE TABLE marketplace_products (
  marketplace_id  TEXT    NOT NULL REFERENCES marketplaces(id),
  external_id     TEXT    NOT NULL,     -- sku на Ozon, nmId на Wildberries
  product_id      INTEGER NOT NULL REFERENCES products(id),
  PRIMARY KEY (marketplace_id, external_id)
);

-- Новый вид расхода по продаже (эквайринг, упаковка) добавляется строкой, без переделки базы
CREATE TABLE expense_kinds (
  id    TEXT PRIMARY KEY,               -- 'commission', 'logistics', 'ads'
  name  TEXT NOT NULL,
  sort  INTEGER NOT NULL DEFAULT 0
);

-- ============ Факты: что произошло ============

-- Поступление. Каждая строка это партия со своей ценой закупки
CREATE TABLE receipts (
  id           INTEGER PRIMARY KEY,
  received_on  TEXT    NOT NULL,
  product_id   INTEGER NOT NULL REFERENCES products(id),
  qty          INTEGER NOT NULL CHECK (qty > 0),
  unit_cost    INTEGER NOT NULL CHECK (unit_cost >= 0),
  external_id  TEXT UNIQUE              -- номер строки в документе закупки
);

CREATE TABLE sales (
  id              INTEGER PRIMARY KEY,
  sold_on         TEXT    NOT NULL,
  marketplace_id  TEXT    NOT NULL REFERENCES marketplaces(id),
  product_id      INTEGER NOT NULL REFERENCES products(id),
  qty             INTEGER NOT NULL CHECK (qty > 0),
  unit_price      INTEGER NOT NULL CHECK (unit_price >= 0),
  external_id     TEXT,                 -- номер операции на площадке
  UNIQUE (marketplace_id, external_id)  -- одна операция не запишется дважды
);

-- Возврат ссылается на продажу: товар возвращается в ту же партию, из которой ушёл
CREATE TABLE returns (
  id           INTEGER PRIMARY KEY,
  sale_id      INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
  returned_on  TEXT    NOT NULL,
  qty          INTEGER NOT NULL CHECK (qty > 0),
  refund       INTEGER NOT NULL CHECK (refund >= 0),
  to_stock     INTEGER NOT NULL DEFAULT 1,   -- 1: вернулся в продажу, 0: брак
  external_id  TEXT UNIQUE
);

CREATE TABLE expenses (
  id       INTEGER PRIMARY KEY,
  sale_id  INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
  kind_id  TEXT    NOT NULL REFERENCES expense_kinds(id),
  amount   INTEGER NOT NULL CHECK (amount >= 0),
  UNIQUE (sale_id, kind_id)
);

-- Выплаты площадок: для сверки «сколько должны» и «сколько пришло»
CREATE TABLE payouts (
  id              INTEGER PRIMARY KEY,
  marketplace_id  TEXT    NOT NULL REFERENCES marketplaces(id),
  period_from     TEXT    NOT NULL,
  period_to       TEXT    NOT NULL,
  amount          INTEGER NOT NULL,
  received_on     TEXT,
  external_id     TEXT,
  UNIQUE (marketplace_id, external_id)
);

-- ============ Расчёт: из какой партии списан товар ============

-- Эту таблицу заполняет программа. Её можно стереть и посчитать заново по фактам
CREATE TABLE cost_allocations (
  id          INTEGER PRIMARY KEY,
  sale_id     INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
  receipt_id  INTEGER REFERENCES receipts(id),  -- пусто: прихода не хватило
  qty         INTEGER NOT NULL CHECK (qty > 0),
  unit_cost   INTEGER                           -- пусто: цена закупки неизвестна
);

-- ============ Загрузка: что и когда пришло от площадок ============

-- Ответ площадки сохраняется как есть, чтобы любую цифру можно было проверить по источнику.
-- Новая строка появляется, только если ответ по операции изменился
CREATE TABLE raw_documents (
  id           INTEGER PRIMARY KEY,
  source       TEXT NOT NULL,           -- 'ozon', 'wb'
  external_id  TEXT NOT NULL,           -- номер операции
  payload      TEXT NOT NULL,
  problem      TEXT,                    -- почему операция не попала в отчёт; пусто: попала
  received_at  TEXT NOT NULL
);

CREATE TABLE sync_runs (
  id             INTEGER PRIMARY KEY,
  source         TEXT NOT NULL,
  period_from    TEXT NOT NULL,
  period_to      TEXT NOT NULL,
  started_at     TEXT NOT NULL,
  finished_at    TEXT,
  status         TEXT NOT NULL,         -- 'ok', 'partial', 'failed'
  rows_received  INTEGER,
  rows_added     INTEGER,
  rows_changed   INTEGER,
  control_total  INTEGER                -- сумма по отчёту площадки, для сверки
);

CREATE INDEX receipts_by_product ON receipts (product_id, received_on);
CREATE INDEX sales_by_product    ON sales (product_id, sold_on);
CREATE INDEX sales_by_date       ON sales (sold_on, marketplace_id);
CREATE INDEX raw_by_operation    ON raw_documents (source, external_id, id);
CREATE INDEX allocations_by_sale ON cost_allocations (sale_id);
CREATE INDEX allocations_by_lot  ON cost_allocations (receipt_id);

-- ============ Экономика каждой продажи: основа всех отчётов ============

-- Партии и расходы складываются по отдельности и только потом соединяются с продажей.
-- Если соединить их сразу, продажа из двух партий с тремя расходами даст шесть строк
-- и выручка вырастет в шесть раз.
CREATE VIEW sale_economics AS
WITH cost AS (
  SELECT sale_id,
         SUM(qty * unit_cost) AS cost,
         SUM(CASE WHEN receipt_id IS NULL THEN qty ELSE 0 END) AS missing_qty
  FROM cost_allocations
  GROUP BY sale_id
),
spend AS (
  SELECT sale_id, SUM(amount) AS expenses, COUNT(*) AS expense_rows
  FROM expenses
  GROUP BY sale_id
)
SELECT s.id, s.sold_on, s.marketplace_id, s.product_id, s.qty, s.unit_price, s.external_id,
       s.qty * s.unit_price                                                        AS revenue,
       COALESCE(cost.cost, 0)                                                      AS cost,
       COALESCE(spend.expenses, 0)                                                 AS expenses,
       s.qty * s.unit_price - COALESCE(cost.cost, 0) - COALESCE(spend.expenses, 0) AS profit,
       COALESCE(cost.missing_qty, 0)                                               AS missing_qty,
       COALESCE(spend.expense_rows, 0)                                             AS expense_rows,
       -- 1: нет прихода или не внесены расходы, прибыль завышена и считается предварительной
       (COALESCE(cost.missing_qty, 0) > 0 OR spend.expense_rows IS NULL)           AS is_draft
FROM sales s
LEFT JOIN cost  ON cost.sale_id  = s.id
LEFT JOIN spend ON spend.sale_id = s.id;
`;

if (typeof module !== 'undefined') module.exports = SCHEMA_SQL;
