// Тонкая обёртка над SQLite: запросы, транзакции, сохранение.
const Db = (() => {
  const named = (params) => Object.fromEntries(Object.entries(params).map(([key, value]) => [':' + key, value]));

  // SQL это загруженная библиотека sql.js, bytes это ранее сохранённая база (если есть)
  function open(SQL, bytes) {
    const raw = bytes ? new SQL.Database(bytes) : new SQL.Database();
    raw.run('PRAGMA foreign_keys = ON');
    let depth = 0;

    const db = {
      exec: (sql) => void raw.exec(sql),
      run: (sql, params = {}) => void raw.run(sql, named(params)),
      all(sql, params = {}) {
        const statement = raw.prepare(sql);
        try {
          statement.bind(named(params));
          const rows = [];
          while (statement.step()) rows.push(statement.getAsObject());
          return rows;
        } finally {
          statement.free();
        }
      },
      one: (sql, params) => db.all(sql, params)[0],
      insert(sql, params) {
        db.run(sql, params);
        return db.one('SELECT last_insert_rowid() AS id').id;
      },
      // Всё или ничего: при ошибке база остаётся такой, какой была.
      // Внутри другой транзакции отменяется только вложенный шаг
      transaction(work) {
        const step = `step${depth}`;
        raw.run(`SAVEPOINT ${step}`);
        depth += 1;
        try {
          const result = work();
          raw.run(`RELEASE ${step}`);
          return result;
        } catch (error) {
          raw.run(`ROLLBACK TO ${step}`);
          raw.run(`RELEASE ${step}`);
          throw error;
        } finally {
          depth -= 1;
        }
      },
      close: () => raw.close(),
      toBytes() {
        const bytes = raw.export();
        raw.run('PRAGMA foreign_keys = ON'); // выгрузка сбрасывает эту настройку
        return bytes;
      },
    };
    return db;
  }

  return { open };
})();

if (typeof module !== 'undefined') module.exports = Db;
