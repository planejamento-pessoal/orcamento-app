'use strict';
// Avisos de vencimento: a página monta a lista (sem valores) e o APK agenda. Aqui: a lista e as travas do lado do Android.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(root, ...p), 'utf8');
const E = require('../docs/js/engine.js');
const app = read('docs', 'js', 'app.js');

function carregar(data, agoraStr) {
  const a = app.indexOf('  App.avisosLista = function'), b = app.indexOf('  function avisosAtualizar()');
  const idx = E.buildIndex(data);
  const F = { currentMonth: () => agoraStr.slice(0, 7) };
  const ctx = { E, F, App: {}, out: null };
  vm.runInNewContext(app.slice(a, b) + '\nout = App.avisosLista;', ctx);
  return (agora) => ctx.out(idx, agora);
}
const item = (id, name, kind, extra) => Object.assign({ id, name, kind, active: true, recurring: true, start_month: '2026-01', end_month: null, due_day: null }, extra);
const DATA = {
  items: [item('enel', 'Enel', 'saida', { due_day: 10 }), item('net', 'Internet', 'saida', { due_day: 10 }), item('agua', 'Água', 'saida', { due_day: 31 }), item('sal', 'Salário', 'entrada', { due_day: 5 }), item('sem', 'Sem dia', 'saida')],
  rates: [{ item_id: 'enel', from_month: '2026-01', amount: 200 }, { item_id: 'net', from_month: '2026-01', amount: 100 }, { item_id: 'agua', from_month: '2026-01', amount: 50 }, { item_id: 'sal', from_month: '2026-01', amount: 5000 }, { item_id: 'sem', from_month: '2026-01', amount: 10 }],
  entries: [], settings: {}, settled: [{ item_id: 'agua', month: '2026-12-01' }],
};
test('lista: só saídas com dia de vencimento, agrupadas por dia, às 8h, sem valores, sem o que já foi pago nem o que já passou', () => {
  const l = carregar(DATA, '2026-12-06');
  const lista = l(new Date(2026, 11, 6, 20, 0).getTime());
  assert.equal(lista[0].ms, new Date(2026, 11, 10, 8, 0).getTime());
  assert.equal(lista[0].texto, 'Vence hoje: Enel, Internet. Não esqueça de pagar.');
  assert.ok(!lista.some((x) => /Água/.test(x.texto) && x.ms === new Date(2026, 11, 31, 8, 0).getTime()), 'Água de dezembro já está paga');
  assert.ok(!lista.some((x) => /Salário|Sem dia/.test(x.texto)));
  assert.ok(lista.every((x) => !/\d+[.,]\d\d|R\$/.test(x.texto)), 'nada de valor no aviso');
  assert.ok(lista.every((x) => x.ms > new Date(2026, 11, 6, 20, 0).getTime()));
  // dia 31 em mês curto vira o último dia do mês (Água em fevereiro/2027 não está nos 3 meses de dezembro, mas janeiro tem 31)
  assert.ok(lista.some((x) => x.ms === new Date(2027, 0, 31, 8, 0).getTime() && /Água/.test(x.texto)));
});
test('lista: hoje depois das 8h não avisa de novo; antes das 8h ainda avisa', () => {
  const l = carregar(DATA, '2026-12-10');
  assert.ok(!l(new Date(2026, 11, 10, 9, 0).getTime()).some((x) => x.ms === new Date(2026, 11, 10, 8, 0).getTime()));
  assert.ok(l(new Date(2026, 11, 10, 7, 0).getTime()).some((x) => x.ms === new Date(2026, 11, 10, 8, 0).getTime()));
});
test('lista: mais de 4 contas no mesmo dia resume com "e mais N"', () => {
  const items = [], rates = [];
  for (let i = 0; i < 6; i++) { items.push(item('i' + i, 'Conta ' + i, 'saida', { due_day: 12 })); rates.push({ item_id: 'i' + i, from_month: '2026-01', amount: 10 }); }
  const lista = carregar({ items, rates, entries: [], settings: {}, settled: [] }, '2026-12-06')(new Date(2026, 11, 6).getTime());
  assert.equal(lista[0].texto, 'Vence hoje: Conta 0, Conta 1, Conta 2, Conta 3 e mais 2. Não esqueça de pagar.');
});
test('página: só dentro do APK, apaga ao sair/bloquear e nunca atrapalha o app', () => {
  assert.match(app, /function wipeLocal\(uid\) \{ avisosEnviar\(\[\]\);/);
  assert.match(app, /if \(!o \|\| typeof o\.agendarAvisos !== 'function'\) return;/);
  assert.match(app, /try \{ avisosEnviar\(App\.avisosLista\(App\.index\(\), Date\.now\(\)\)\); \} catch \(e\)/);
  assert.match(app, /App\.render = function \(keepScroll\) \{\n    avisosAtualizar\(\);/);
});
test('Android: receiver não exportado, lista conferida e limitada, tela bloqueada sem nomes, nada de rede', () => {
  const r = read('android', 'app', 'src', 'main', 'java', 'com', 'bruno', 'orcamento', 'AvisoReceiver.java');
  assert.match(r, /if \(!ACAO_ALARME\.equals\(acao\) && !Intent\.ACTION_BOOT_COMPLETED\.equals\(acao\)\) return;/);
  assert.match(r, /MAX_AVISOS = 70/); assert.match(r, /MAX_TEXTO = 220/);
  assert.match(r, /ms > agora \+ 100 \* UM_DIA/);
  assert.match(r, /setVisibility\(Notification\.VISIBILITY_PRIVATE\)/); assert.match(r, /setPublicVersion\(publica\)/);
  assert.match(r, /Há contas vencendo hoje\./);
  assert.match(r, /setAndAllowWhileIdle/);
  assert.ok(!/http|Socket|URL\b|HttpURLConnection/.test(r.replace(/\/\*\*[\s\S]*?\*\//g, '')), 'o receiver não fala com a internet');
  const j = read('android', 'app', 'src', 'main', 'java', 'com', 'bruno', 'orcamento', 'MainActivity.java');
  assert.match(j, /public void agendarAvisos\(final String json\) \{\s*if \(json == null \|\| json\.length\(\) > 20000\) return;/);
  assert.match(j, /AvisoReceiver\.salvar\(getApplicationContext\(\), json\);/);
  const man = read('android', 'app', 'src', 'main', 'AndroidManifest.xml');
  assert.ok(!/SCHEDULE_EXACT_ALARM|USE_EXACT_ALARM/.test(man), 'sem alarme exato: não precisa de permissão especial');
});
