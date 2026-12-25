'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Format = require('../docs/js/format.js');

const ctx = { URL, atob, console, Promise, setTimeout, clearTimeout, Format, Engine: {} };
ctx.window = ctx;
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'docs', 'js', 'data.js'), 'utf8'), ctx);
const D = ctx.App.data;
const NOW = Date.parse('2026-12-25T23:00:00Z');
const row = (o) => Object.assign({ saldo99_manual: true, saldo99_manual_cents: 123456, saldo99_manual_at: '2026-12-25T22:00:00Z' }, o);

test('banco sem as colunas: a chave não existe', () => {
  assert.equal(D.saldoManual({ min_balance: 1 }, NOW).installed, false);
});
test('chave ligada no mês: vira o ponto de partida, marcado como manual', () => {
  const r = D.saldoManual(row(), NOW).real;
  assert.equal(r.cents, 123456);
  assert.equal(r.manual, true);
  assert.equal(r.month, '2026-12');
});
test('chave desligada ou valor de outro mês: não entra nas contas', () => {
  assert.equal(D.saldoManual(row({ saldo99_manual: false }), NOW).real, null);
  assert.equal(D.saldoManual(row({ saldo99_manual_at: '2026-11-20T12:00:00Z' }), NOW).real, null);
});
test('valor digitado e valor lido iguais não são a mesma coisa', () => {
  const m = D.saldoManual(row(), NOW).real;
  assert.equal(D.sameSaldoReal(m, { month: m.month, cents: m.cents, asOf: m.asOf }), false);
});
