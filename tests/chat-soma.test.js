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
