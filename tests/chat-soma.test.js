// Chat: somar num item que já existe e respeitar o mês dito. Só dados inventados.
const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../docs/js/engine.js');

const item = (id, name, type, kind) => ({ id, name, type: type || 'conta', kind: kind || 'saida', active: true });
const itens = [item('v', 'BANCO VISA', 'cartao'), item('e', 'BANCO ELO', 'cartao'), item('a', 'AMORT. BANCO'), item('l', 'Luz')];
const ids = (frase) => E.itensParecidos(itens, frase, 'saida').map((x) => x.id);

test('mês dito na frase: sem ano é o próximo que chega; dois meses não decidem', () => {
  assert.equal(E.mesDaFrase('colocar a dívida pra janeiro', '2026-12'), '2027-01');
  assert.equal(E.mesDaFrase('soma em maio', '2026-12'), '2027-05');
  assert.equal(E.mesDaFrase('em dezembro', '2026-12'), '2026-12');
  assert.equal(E.mesDaFrase('março de 2028', '2026-12'), '2028-03');
  assert.equal(E.mesDaFrase('de janeiro a março', '2026-12'), null);
  assert.equal(E.mesDaFrase('mercado 30 hoje', '2026-12'), null);
});

test('item citado: acha o cartão certo, pergunta quando há mais de um e não inventa', () => {
  assert.deepEqual(ids('adicionar 10 no cartão visa'), ['v']);
  assert.deepEqual(ids('adicionar 10 no cartão do banco'), ['v', 'e']);
  assert.deepEqual(ids('luz 120'), ['l']);
  assert.deepEqual(ids('padaria 12'), []);
  assert.deepEqual(E.itensParecidos(itens, 'visa', 'entrada'), []);
});

test('pedido de marcar: meses, contas, desmarcar e o que não é pedido', () => {
  const ped = (f) => E.pedidoMarcar(itens, f, '2026-12');
  const r = ped('tica a luz de janeiro a março');
  assert.deepEqual([r.on, r.meses, r.itens.map((x) => x.id), r.falta], [true, ['2027-01', '2027-02', '2027-03'], ['l'], null]);
  assert.deepEqual(ped('marcar luz e cartão visa como pagos em janeiro').itens.map((x) => x.id), ['l', 'v']);
  assert.equal(ped('marca todas as contas de janeiro como pagas').itens.length, 4);
  assert.deepEqual(ped('dar baixa nos cartões').itens.map((x) => x.id), ['v', 'e']);
  assert.equal(ped('desmarca a luz').on, false);
  assert.deepEqual(ped('desmarca a luz').meses, ['2026-12']);
  assert.equal(ped('ticar as contas futuras').falta, 'mes');
  assert.equal(ped('tica o condomínio').falta, 'item');
  assert.equal(ped('paguei 50 no mercado'), null);
  assert.equal(ped('luz 120 hoje'), null);
});
