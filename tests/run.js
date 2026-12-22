// Запуск: node tests/run.js  (ничего устанавливать не нужно, подойдёт Node.js 18 и новее)
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const load = (file) => require(path.join(root, file));

load('vendor/sql-wasm.js')({
  wasmBinary: Buffer.from(fs.readFileSync(path.join(root, 'vendor/sql-wasm-binary.js'), 'utf8').match(/"([^"]+)"/)[1], 'base64'),
}).then((SQL) => {
  const results = load('tests/runner.js')(SQL, {
    Db: load('app/db.js'), Store: load('app/store.js'), Reports: load('app/reports.js'),
    Brief: load('app/brief.js'), SEED: load('data/seed.js'), TESTS: load('tests/cases.js'),
  });
  for (const { name, ok, error } of results) console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : `\n    ${error}`}`);
  const failed = results.filter((result) => !result.ok).length;
  console.log(`\nПройдено ${results.length - failed} из ${results.length}`);
  process.exitCode = failed ? 1 : 0; // не process.exit(): с ним запуск изредка зависал при завершении
});
