'use strict';
// "Se eu guardar a conta X todo mês, quanto terei em dez/2027, com juros?" é uma PROJEÇÃO calculada no app (sem IA).
// Antes a IA pequena tratava como consulta e o chat respondia "Total de 12/2026 a 12/2027: R$ 0,00".
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const src = fs.readFileSync(path.join(__dirname, '..', 'docs', 'js', 'account-view.js'), 'utf8');
const E = require('../docs/js/engine.js');

function carregar(data, hoje) {
  const a = src.indexOf('  // "Se eu guardar a conta X'), b = src.indexOf('  // Resumo agregado para a análise');
  const idx = E.buildIndex(data);
  const ctx = { E, F: { currentMonth: () => hoje || '2026-12' }, App: { index: () => idx, state: { data } },
    brl: (c) => 'R$ ' + (c / 100).toFixed(2), mesBR: (m) => m.slice(5, 7) + '/' + m.slice(0, 4), out: null, set: null };
  vm.runInNewContext(src.slice(a, b) + '\nout = projecaoPoupanca; set = function (l) { curva = montarCurva(l); };', ctx);
  ctx.out.setCurva = ctx.set;
  return ctx.out;
}
const item = (id, name, kind, extra) => Object.assign({ id, name, kind, active: true, recurring: true, start_month: '2026-01-01', end_month: null, due_day: null }, extra);
const DATA = {
  items: [item('car', 'GUARDAR CARRO', 'saida'), item('luz', 'Enel', 'saida'), item('sal', 'Salário', 'entrada')],
  rates: [{ item_id: 'car', from_month: '2026-01-01', amount: 100 }, { item_id: 'luz', from_month: '2026-01-01', amount: 50 }, { item_id: 'sal', from_month: '2026-01-01', amount: 1000 }],
  entries: [], settled: [], settings: {},
};

test('projeção: valor do carro todo mês de 12/2026 a 12/2027, com juros compostos (padrão 0,5% ao mês)', () => {
  const p = carregar(DATA);
  const r = p('Caso consiga transferir o valor do carro todos os meses para o cofrinho da 99pay, quanto terei em dezembro 2027 guardado já contando com mínimo de juros?');
  assert.match(r, /GUARDAR CARRO/);
  assert.match(r, /13 meses/);
  assert.match(r, /Total guardado: R\$ 1300\.00/);
  let bal = 0; for (let i = 0; i < 13; i++) bal = Math.round(bal * 1.005) + 10000;
  assert.ok(r.includes('R$ ' + (bal / 100).toFixed(2)), r);
  assert.match(r, /0,5% ao mês/);
  assert.match(r, /uma taxa baixa de propósito/);
  assert.ok(!/Enel/.test(r) && !/Salário/.test(r), 'só a conta citada entra');
});

test('projeção: a taxa dita na frase vale (ao mês ou ao ano) e some o aviso da taxa padrão', () => {
  const p = carregar(DATA);
  const m = p('se eu guardar o carro todo mês até 12/2027 a 1% ao mês, quanto rende?');
  let bal = 0; for (let i = 0; i < 13; i++) bal = Math.round(bal * 1.01) + 10000;
  assert.ok(m.includes('R$ ' + (bal / 100).toFixed(2)), m);
  assert.ok(!/taxa baixa/.test(m));
  const a = p('guardar o carro todo mês até dez/2027 a 12% ao ano com juros');
  const r = Math.pow(1.12, 1 / 12) - 1; let b2 = 0; for (let i = 0; i < 13; i++) b2 = Math.round(b2 * (1 + r)) + 10000;
  assert.ok(a.includes('R$ ' + (b2 / 100).toFixed(2)), a);
});

test('projeção: frases que não são desse tipo seguem para a IA (retorna null)', () => {
  const p = carregar(DATA);
  assert.equal(p('quanto gastei em novembro?'), null);
  assert.equal(p('quanto gastei com o carro em novembro?'), null);                      // sem "guardar" nem "juros"
  assert.equal(p('guardar o carro todo mês com juros'), null);                           // sem mês final
  assert.equal(p('guardar o ônibus todo mês até 12/2027 com juros'), null);             // nenhuma conta com esse nome
  assert.equal(p('guardar o carro com juros até 11/2026'), null);                        // mês final já passou
});

test('projeção: conta sem valor lançado diz isso, e a consulta de item inexistente não dá R$ 0,00 solto', () => {
  const vazio = { items: [item('car', 'GUARDAR CARRO', 'saida', { start_month: '2030-01-01' })], rates: [{ item_id: 'car', from_month: '2030-01-01', amount: 100 }], entries: [], settled: [], settings: {} };
  assert.match(carregar(vazio)('guardar o carro todo mês até 12/2027 com juros'), /Não achei valor lançado/);
  assert.match(src, /Não achei nenhuma conta com/);
});

test('o envio passa pela projeção antes de chamar a IA, e só sem foto', () => {
  const i = src.indexOf('function enviar() {'), fim = src.indexOf('D.askAI(corpo)', i);
  const trecho = src.slice(i, fim);
  assert.match(trecho, /if \(!foto\) \{\s*proj = reajusteInflacao\(m\) \|\| projecaoPoupanca\(m\);/);
  assert.ok(trecho.indexOf('projecaoPoupanca') < trecho.indexOf('foto = null'), 'testa a foto antes de zerá-la');
});

test('projeção: no empate de nome, vale a conta que repete (não o gasto avulso)', () => {
  const d = JSON.parse(JSON.stringify(DATA));
  d.items.push(item('avu', 'Enfeite para Carro', 'saida', { recurring: false, start_month: null }));
  d.entries.push({ item_id: 'avu', month: '2027-03-01', amount: 999 });
  const r = carregar(d)('guardar o carro todo mês até 12/2027 com juros');
  assert.match(r, /Guardando GUARDAR CARRO todo mês/);
  assert.match(r, /Total guardado: R\$ 1300\.00/);
});

const CARRO = { items: [item('car', 'GUARDAR CARRO', 'saida')], rates: [{ item_id: 'car', from_month: '2026-01-01', amount: 1854.58 }], entries: [], settled: [], settings: {} };
const PERGUNTA = 'Caso consiga transferir o valor do carro todos os meses para o cofrinho da 99pay, quanto terei em dezembro 2027 guardado?';

test('projeção com 110% do CDI na 99Pay: sem limite, com o limite de R$ 5.000 (acima, 80%) e a faixa do imposto', () => {
  const r = carregar(CARRO)(PERGUNTA + ' No app da 99pay consta 110% do CDI, refaça a conta');
  assert.match(r, /Total guardado: R\$ 24109\.54/);
  assert.match(r, /110% do CDI \(CDI 13,65% ao ano em 03\/12\/2026, o que dá 15,11% ao ano\)/);
  assert.match(r, /R\$ 25892\.22 \(rendimento R\$ 1782\.68\)/);       // sem limite
  assert.match(r, /só até R\$ 5000\.00 guardados nos cofrinhos; acima disso, 80% do CDI/);
  assert.match(r, /R\$ 25576\.22 \(rendimento R\$ 1466\.68\)/);        // com o limite
  assert.match(r, /entre R\$ 25246\.22 e R\$ 25319\.55/);               // 22,5% e 17,5% de IR sobre o rendimento
  assert.match(r, /até 31\/12\/2026/);
  assert.match(r, /soma de todos os seus cofrinhos/);
});

test('projeção em % do CDI: o CDI dito na frase vale; sem 99Pay não há limite de R$ 5.000', () => {
  const p = carregar(CARRO);
  const r = p('guardar o carro todo mês até 12/2027 a 100% do cdi, com CDI de 10%');
  assert.match(r, /100% do CDI \(CDI 10% ao ano, o que dá 10% ao ano\)/);
  assert.ok(!/só até R\$ 5000/.test(r));
  const d = Math.pow(1.1, 1 / 252) - 1, anual = Math.pow(1 + d, 252) - 1, rm = Math.pow(1 + anual, 1 / 12) - 1;
  let b = 0; for (let i = 0; i < 13; i++) b = Math.round(b + b * rm) + 185458;
  assert.ok(r.includes('R$ ' + (b / 100).toFixed(2)), r);
});

test('o envio reaproveita a projeção anterior em ajustes com porcentagem; sem % ou sem projeção antes, segue para a IA', () => {
  const i = src.indexOf('function enviar() {'), fim = src.indexOf('D.askAI(corpo)', i);
  const trecho = src.slice(i, fim);
  assert.match(trecho, /if \(proj && !\/\^Reajuste de \/\.test\(proj\)\) ultimaProj = m;/);
  assert.match(trecho, /else if \(ultimaProj && \/\\d\\s\*%\/\.test\(m\)\) proj = projecaoPoupanca\(m \+ ' ' \+ ultimaProj\)/);
  const p = carregar(CARRO);
  assert.equal(p('Taxa de 110% do CDI aa'), null);                                        // sozinha não é projeção
  assert.match(p('Taxa de 110% do CDI aa ' + PERGUNTA), /110% do CDI/);                  // junto da pergunta anterior é
});

const CURVA = [
  { reuniao: 'R8/2026', cdi_esperado_aa: 13.65, data_pesquisa: '2026-12-04' }, { reuniao: 'R1/2027', cdi_esperado_aa: 13.65, data_pesquisa: '2026-12-04' },
  { reuniao: 'R5/2027', cdi_esperado_aa: 13.4, data_pesquisa: '2026-12-04' }, { reuniao: 'R7/2027', cdi_esperado_aa: 12.9, data_pesquisa: '2026-12-04' },
  { reuniao: 'LIXO', cdi_esperado_aa: 99, data_pesquisa: '2026-12-04' }, { reuniao: 'R9/2027', cdi_esperado_aa: 10, data_pesquisa: '2026-12-04' },
];
const MSG_CDI = PERGUNTA + ' No app da 99pay consta 110% do CDI, refaça a conta';

test('com a curva do CDI esperado: taxa muda mês a mês, texto cita a pesquisa e o CDI do fim do período', () => {
  const p = carregar(CARRO);
  const semCurva = p(MSG_CDI);
  p.setCurva(CURVA);
  const r = p(MSG_CDI);
  assert.match(r, /CDI esperado pelo mercado, pesquisa Focus de 04\/12\/2026: 13,65% ao ano hoje e 12,9% ao fim do período/);
  assert.match(r, /a curva do CDI esperado/);
  const val = (t) => Number(/sem limite de valor e antes do imposto: R\$ ([\d.]+)/.exec(t)[1]);
  assert.ok(val(r) < val(semCurva), 'CDI caindo rende menos que CDI constante');
  assert.ok(val(r) > 24109.54);
});

test('curva: CDI dito na frase vale mais que a curva; entradas inválidas (reunião 9, texto) são ignoradas; curva vazia = constante', () => {
  const p = carregar(CARRO);
  p.setCurva(CURVA);
  const r = p(MSG_CDI + ' com CDI de 10%');
  assert.ok(!/CDI esperado pelo mercado/.test(r));
  assert.match(r, /CDI 10% ao ano/);
  p.setCurva([{ reuniao: 'R9/2027', cdi_esperado_aa: 10, data_pesquisa: '2026-12-04' }]);
  assert.match(p(MSG_CDI), /CDI 13,65% ao ano em 03\/12\/2026/);
});

test('o chat carrega a curva ao abrir e o dado vem de data.js sem service_role', () => {
  assert.match(src, /function abrirChat\(\) \{ D\.cdiEsperado\(\)\.then/);
  const d = fs.readFileSync(path.join(__dirname, '..', 'docs', 'js', 'data.js'), 'utf8');
  assert.match(d, /sb\.from\('cdi_esperado'\)\.select\('reuniao,cdi_esperado_aa,data_pesquisa'\)/);
  assert.match(d, /cdiEsperado: cdiEsperado/);
});
