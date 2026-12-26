// LED de alerta: meses abaixo do saldo mínimo. Só dados inventados.
const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../docs/js/engine.js');

const data = () => ({
  items: [{ id: 's', name: 'Conta', kind: 'saida', type: 'conta', recurring: true, start_month: '2027-01-01', active: true }],
  rates: [{ item_id: 's', from_month: '2027-01-01', amount: 100 }], entries: [], settled: []
});
const cfg = (min) => ({ opening_balance: 1500, balance_start_month: '2027-01-01', min_balance: min });

test('acende só nos meses abaixo do mínimo e olha pelo menos 12 meses', () => {
  const a = E.alertaSaldo(E.buildIndex(data()), cfg(1000), '2027-01', null);
  assert.equal(a.ate, '2027-12');
  assert.equal(a.meses[0].month, '2027-06');
  assert.equal(a.meses[0].saldo, 90000);
});

test('vai até o último mês lançado; sem mês abaixo, fica apagado', () => {
  const a = E.alertaSaldo(E.buildIndex(data()), cfg(0), '2027-01', '2028-03');
  assert.equal(a.ate, '2028-03');
  assert.equal(E.alertaSaldo(E.buildIndex(data()), cfg(-100000), '2027-01', null).meses.length, 0);
});
