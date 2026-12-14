'use strict';
// "Reajustar GUARDAR CARRO pela inflação": valor de hoje x (1 + IPCA); calculado no app, sem IA, nada é gravado.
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
  vm.runInNewContext(src.slice(a, b) + '\nout = reajusteInflacao; set = function (x) { ipcaDados = x; };', ctx);
  ctx.out.setIpca = ctx.set;
  return ctx.out;
}
const item = (id, name, kind, extra) => Object.assign({ id, name, kind, active: true, recurring: true, start_month: '2026-01-01', end_month: null, due_day: null }, extra);
const DATA = { items: [item('car', 'GUARDAR CARRO', 'saida'), item('luz', 'Enel', 'saida')], rates: [{ item_id: 'car', from_month: '2026-01-01', amount: 1854.58 }, { item_id: 'luz', from_month: '2026-01-01', amount: 100 }], entries: [], settled: [], settings: {} };
const DADOS = {
  ref: [{ mes: '2025-12-01', var_mensal: 0.33, acum_12m: 4.26 }, { mes: '2026-11-01', var_mensal: 0.36, acum_12m: 4.82 }],
  esp: [{ ano: 2026, ipca_mediana: 5.1822, data_pesquisa: '2026-12-04' }, { ano: 2027, ipca_mediana: 5.316, data_pesquisa: '2026-12-04' }],
};

test('inflação informada na frase vale: 10% sobre o valor do mês', () => {
  const r = carregar(DATA)('a inflação subiu 10%, reajustar o guardar carro pela inflação');
  assert.match(r, /Reajuste de GUARDAR CARRO/);
  assert.match(r, /Hoje: R\$ 1854\.58/);
  assert.match(r, /Valor corrigido: R\$ 2040\.04 por mês \(\+R\$ 185\.46\)/);
  assert.match(r, /o que você informou/);
  assert.match(r, /não alterou nada/);
});

test('em dezembro, sem oficial do ano: usa o IPCA esperado (Focus) do ano e avisa que o oficial sai em janeiro', () => {
  const f = carregar(DATA); f.setIpca(DADOS);
  const r = f('reajustar guardar carro pela inflação');
  assert.match(r, /IPCA esperado de 2026 \(pesquisa Focus de 04\/12\/2026\): 5,18%/);
  assert.match(r, /acumulado em 12 meses até 11\/2026 está em 4,82%/);
  assert.match(r, /sai em janeiro de 2027/);
  assert.match(r, /Valor corrigido: R\$ 1950\.69/);   // 1854,58 x 1,051822
});

test('de janeiro a março usa o oficial de dezembro do ano que fechou', () => {
  const f = carregar(DATA, '2027-01'); f.setIpca({ ref: [{ mes: '2026-12-01', var_mensal: 0.4, acum_12m: 5.1 }], esp: DADOS.esp });
  const r = f('reajustar guardar carro pela inflação');
  assert.match(r, /IPCA oficial de 2026 \(IBGE, acumulado de dezembro\): 5,1%/);
  assert.match(r, /Valor corrigido: R\$ 1949\.16/);
});

test('sem dados e sem % na frase: pede a inflação; conta inexistente ou frase sem inflação segue para os outros caminhos', () => {
  const f = carregar(DATA);
  assert.match(f('reajustar guardar carro pela inflação'), /Não tenho o IPCA carregado/);
  assert.equal(f('reajustar a conta inexistente pela inflação'), null);
  assert.equal(f('guardar carro todo mês com juros'), null);
});

test('o chat tenta o reajuste antes da projeção e carrega o IPCA ao abrir; sem ficar como "última projeção"', () => {
  assert.match(src, /proj = reajusteInflacao\(m\) \|\| projecaoPoupanca\(m\);/);
  assert.match(src, /D\.ipcaDados\(\)\.then/);
  assert.match(src, /!\/\^Reajuste de \/\.test\(proj\)/);
  const d = fs.readFileSync(path.join(__dirname, '..', 'docs', 'js', 'data.js'), 'utf8');
  assert.match(d, /ler\('ipca_ref', 'mes,var_mensal,acum_12m'\)/);
  assert.match(d, /ipcaDados: ipcaDados/);
});

function carregar2(data, hoje) {
  const a = src.indexOf('  // "Se eu guardar a conta X'), b = src.indexOf('  // Resumo agregado para a análise');
  const idx = E.buildIndex(data);
  const ctx = { E, F: { currentMonth: () => hoje || '2026-12' }, App: { index: () => idx, state: { data } },
    brl: (c) => 'R$ ' + (c / 100).toFixed(2), mesBR: (m) => m.slice(5, 7) + '/' + m.slice(0, 4), r: null, a: null };
  vm.runInNewContext(src.slice(a, b) + '\nr = reajusteInflacao; a = pedidoAplicar; setI = function (x) { ipcaDados = x; };', ctx);
  return ctx;
}

test('depois do reajuste, "deixar o valor a partir de janeiro 2027" devolve item, mês e valor; só grava no toque', () => {
  const c = carregar2(DATA);
  assert.equal(c.a('deixar o valor de guardar o carro a partir de janeiro 2027 já atualizado'), null);   // sem reajuste antes
  c.r('a inflação subiu 10%, reajustar guardar carro pela inflação');
  const ap = c.a('Deixar o valor de guardar o carro a partir de janeiro 2027 já atualizado');
  assert.equal(ap.item.id, 'car'); assert.equal(ap.month, '2027-01'); assert.equal(ap.cents, 204004);
  const ap2 = c.a('O item guardar carro, já deixar ele com novo valor');
  assert.equal(ap2.month, '2027-01');                                                                   // sem mês: janeiro do ano que vem
  const ap3 = c.a('aplicar R$ 1.950,00 em fevereiro');
  assert.equal(ap3.cents, 195000); assert.equal(ap3.month, '2027-02');
  assert.equal(c.a('reajustar guardar carro pela inflação'), null);                                     // pedido de reajuste não é de gravar
  const ops = E.planEdit(DATA, ap.item, ap.month, ap.cents, 'adiante');
  assert.deepEqual(ops.upsertRates, [{ from_month: '2027-01-01', amount: 204004 }]);
});

test('o chat confirma antes de gravar (applyEdit só no botão)', () => {
  assert.match(src, /var proj = null, ap = foto \? null : pedidoAplicar\(m\);/);
  assert.match(src, /ok\.onclick = function \(\) \{\s*ok\.disabled = no\.disabled = true;\s*D\.applyEdit\(ap\.item\.id, ops\)/);
});
