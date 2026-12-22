// Запускает тесты: для каждого создаётся своя чистая база в памяти, рабочие данные не затрагиваются.
function runTests(SQL, { Db, Store, Reports, Brief, SEED, TESTS }) {
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const equal = (actual, expected) => {
    if (!same(actual, expected)) throw new Error(`получили ${JSON.stringify(actual)}, ожидали ${JSON.stringify(expected)}`);
  };
  const fails = (action) => {
    try {
      action();
    } catch {
      return;
    }
    throw new Error('ошибка должна была остановить операцию');
  };

  return TESTS.map(([name, test]) => {
    const opened = [];
    const fresh = (data) => {
      const db = Db.open(SQL);
      opened.push(db);
      const store = Store.create(db);
      store.seed(data);
      return { store, reports: Reports.create(db) };
    };
    try {
      test({ ...fresh(SEED), fresh, sumUp: Reports.sumUp, hundred: Reports.hundred, byDays: Reports.byDays, compose: Brief.compose, seed: SEED, equal, fails });
      return { name, ok: true };
    } catch (error) {
      return { name, ok: false, error: error.message };
    } finally {
      opened.forEach((db) => db.close());
    }
  });
}

if (typeof module !== 'undefined') module.exports = runTests;
