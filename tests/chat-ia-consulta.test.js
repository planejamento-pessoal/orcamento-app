'use strict';
// A consulta do chat ("quanto gastei em novembro?") usa o motor com o índice numérico do mês; antes passava texto e dava R$ 0,00.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '..', 'docs', 'js');
const src = fs.readFileSync(path.join(root, 'account-view.js'), 'utf8');
const E = require('../docs/js/engine.js');

function carregar(data) {
  const a = src.indexOf('  function responderQuery(q, msg) {'), b = src.indexOf('  // Resumo agregado para a análise');
  const idx = E.buildIndex(data);
  const ctx = { E, App: { index: () => idx, state: { data } }, brl: (c) => 'R$ ' + (c / 100).toFixed(2), mesBR: (m) => m.slice(5, 7) + '/' + m.slice(0, 4), out: null };
  vm.runInNewContext(src.slice(a, b) + '\nout = responderQuery;', ctx);
  return ctx.out;
}
const item = (id, name, kind, extra) => Object.assign({ id, name, kind, active: true, recurring: false, start_month: null, end_month: null, due_day: null }, extra);
const DATA = {
  items: [item('luz', 'Luz', 'saida'), item('mer', 'Mercado', 'saida'), item('sal', 'Salário', 'entrada')],
  rates: [], settled: [], settings: {},
  entries: [
    { item_id: 'luz', month: '2026-11-01', amount: 120 }, { item_id: 'mer', month: '2026-11-01', amount: 80.5 },
    { item_id: 'luz', month: '2026-12-01', amount: 100 }, { item_id: 'sal', month: '2026-11-01', amount: 5000 },
  ],
};
test('consulta soma as saídas do mês (e não dá zero)', () => {
  const q = carregar(DATA);
  assert.match(q({ tipo: 'saida', de: '2026-11', ate: '2026-11', agrupar: 'total' }), /R\$ 200\.50/);
  assert.match(q({ tipo: 'saida', de: '2026-11', ate: '2026-12', agrupar: 'total' }), /R\$ 300\.50/);
  assert.match(q({ tipo: 'entrada', de: '2026-11', ate: '2026-11', agrupar: 'total' }), /R\$ 5000\.00/);
});
test('consulta por item e por grupo', () => {
  const q = carregar(DATA);
  const r = q({ tipo: 'saida', de: '2026-11', ate: '2026-12', item: 'luz', agrupar: 'total' });
  assert.match(r, /R\$ 220\.00/); assert.match(r, /Luz: R\$ 220\.00/); assert.ok(!/Mercado/.test(r));
  assert.match(q({ tipo: 'saida', de: '2026-11', ate: '2026-11', agrupar: 'item' }), /Luz: R\$ 120\.00\nMercado: R\$ 80\.50/);
});
test('datas do chat no formato brasileiro', () => {
  const s = fs.readFileSync(path.join(root, 'account-view.js'), 'utf8');
  assert.match(s, /function dataBR\(iso\) \{ return iso\.slice\(8, 10\) \+ '\/' \+ iso\.slice\(5, 7\) \+ '\/' \+ iso\.slice\(0, 4\); \}/);
  assert.match(s, /'em ' \+ dataBR\(p\.data\)/); assert.match(s, /'Total de ' \+ mesBR\(q\.de\)/);
  assert.equal(carregar(DATA)({ tipo: 'saida', de: '2026-11', ate: '2026-12', agrupar: 'total' }).slice(0, 26), 'Total de 11/2026 a 12/2026');
});

test('depois de gravar, o chat recarrega do banco e abre o mês do lançamento (senão o item novo não aparece)', () => {
  const s = fs.readFileSync(path.join(root, 'account-view.js'), 'utf8');
  assert.match(s, /if \(r && r\.ok\) App\.reload\(true\)\.then\(function \(\) \{ App\.go\('mes', \{ month: \(p\.data \|\| p\.inicio\)\.slice\(0, 7\) \}\); \}\);/);
});

test('foto do chat: lida com createImageBitmap (a política img-src do app barra <img> com blob:)', () => {
  const fs = require('fs'), path = require('path');
  const a = fs.readFileSync(path.join(__dirname, '..', 'docs', 'js', 'account-view.js'), 'utf8');
  const f = /function lerFoto[\s\S]*?\n  \}\n/.exec(a)[0];
  assert.match(f, /createImageBitmap\(file\)/);
  assert.ok(!/new Image\(\)|createObjectURL/.test(f));
});

test('"quanto sobra" (tipo ambos) = entradas menos saídas, nunca a soma dos dois', () => {
  const q = carregar(DATA);
  const r = q({ tipo: 'ambos', de: '2026-11', ate: '2026-11', agrupar: 'total' });
  assert.match(r, /entradas R\$ 5000\.00, saídas R\$ 200\.50/);
  assert.match(r, /Sobra R\$ 4799\.50/);
  assert.ok(!/5200\.50/.test(r));
  assert.match(q({ tipo: 'ambos', de: '2026-12', ate: '2026-12', agrupar: 'total' }), /Falta R\$ 100\.00/);
});

test('balão flutuante: só admin/editor, abre o mesmo chat da Conta e usa um ícone que existe', () => {
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8'), av = fs.readFileSync(path.join(root, 'account-view.js'), 'utf8');
  const dom = fs.readFileSync(path.join(root, 'dom.js'), 'utf8'), css = fs.readFileSync(path.join(root, '..', 'app.css'), 'utf8');
  const f = /function drawIaFab\(\) \{[\s\S]*?\n  \}/.exec(app)[0];
  assert.match(f, /if \(!app \|\| !App\.can\(\)\) return;/);
  assert.match(f, /App\.abrirChatIA/); assert.match(f, /d\.icon\('chatia'\)/);
  assert.match(dom, /\n    chatia: \[/);
  assert.match(av, /App\.abrirChatIA = abrirChat;/); assert.match(av, /on: \{ click: abrirChat \}/);
  assert.match(css, /\.ia-balao \{[\s\S]*?position: fixed/); assert.ok(!/gradient|animation/.test(/\.ia-balao \{[\s\S]*?\n\}/.exec(css)[0]));
});

test('"qual a maior e a menor conta" devolve a lista por item com maior e menor, mesmo que a IA mande só o total', () => {
  const q = carregar(DATA);
  const r = q({ tipo: 'saida', de: '2026-11', ate: '2026-11', agrupar: 'total' }, 'qual conta tem o maior valor e qual o menor?');
  assert.match(r, /Maior: Luz \(R\$ 120\.00\)/); assert.match(r, /Menor: Mercado \(R\$ 80\.50\)/);
  assert.match(r, /Luz: R\$ 120\.00\nMercado: R\$ 80\.50/);
  assert.ok(!/Maior:/.test(q({ tipo: 'saida', de: '2026-11', ate: '2026-11', agrupar: 'total' }, 'quanto gastei em novembro')));
  const a = fs.readFileSync(path.join(root, 'account-view.js'), 'utf8');
  assert.match(a, /sugest\|maior\|menor\|mais cara/);   // a pergunta de maior/menor leva a lista de contas à IA
  assert.match(a, /responderQuery\(r, m\)/);
});
