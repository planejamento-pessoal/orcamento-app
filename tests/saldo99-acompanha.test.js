'use strict';
// Acompanhamento depois de "Abrir MeuPluggy" (versão 1.6.2), SEM rede e SEM navegador.
// Roda o data.js e o app.js DE VERDADE num "navegador" mínimo, com um Supabase de mentira (que também imita os limites do
// banco: 30 s entre leituras manuais e o teto diário) e um relógio simulado: os "30 segundos" viram um piscar de olhos e
// dá para conferir QUANDO cada leitura aconteceu. O que se prova:
//  • depois do toque, nada é lido até a pessoa voltar para o app; ao voltar, confere na hora e de 30 em 30 s;
//  • para assim que chega um dado mais novo que o do toque (na 1ª, na 3ª... ou por um "Ler agora" no meio);
//  • nunca passa de 6 conferências por pedido, nunca confere com o app fora da tela, nunca esbarra no intervalo do banco;
//  • falha que passa sozinha (Pluggy fora do ar um instante) continua; falha que não passa (chave recusada) e teto diário param;
//  • "Parar de conferir", novo toque, sair da conta e perder o papel de admin não deixam leitura escondida rodando.
// (A tela de verdade, com o app inteiro, é conferida num navegador à parte; aqui é a lógica.)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(root, ...p), 'utf8');
const Format = require('../docs/js/format.js');

const SEG = 1000, MIN = 60 * SEG, H = 60 * MIN;
const T0 = Date.parse('2026-11-30T15:00:00.000Z');
const iso = (ms) => new Date(ms).toISOString();
const DADO_VELHO = '2026-11-30T12:00:00.000Z';   // o dado que já estava na tela quando a pessoa tocou em "Abrir MeuPluggy"
const DADO_NOVO = '2026-11-30T15:01:00.000Z';    // o que o MeuPluggy manda depois do "Atualizar"
const DADO_NOVO_2 = '2026-11-30T15:09:00.000Z';
const bom = (centavos, dadoEm, item = 'UPDATED') => ({ ok: true, id: 1, saldo_centavos: centavos, dado_em: dadoEm, item_status: item });
const ruim = (codigo, extra = {}) => Object.assign({ ok: false, codigo }, extra);
const VELHO = bom(100000, DADO_VELHO), NOVO = bom(123456, DADO_NOVO);

// ── o "navegador" de mentira ────────────────────────────────────────────────
async function mundo(opc = {}) {
  let agora = T0, seq = 0;
  const timers = [];
  class DataFalsa extends Date {
    constructor(...a) { if (a.length) super(...a); else super(agora); }
    static now() { return agora; }
  }
  const fakeSetTimeout = (fn, ms) => { const id = ++seq; timers.push({ id, em: agora + (ms || 0), fn }); return id; };
  const fakeClearTimeout = (id) => { const i = timers.findIndex((t) => t.id === id); if (i >= 0) timers.splice(i, 1); };
  const doc = { hidden: !!opc.escondido, addEventListener() {}, getElementById: () => null, querySelector: () => null };

  // o banco: as leituras guardadas e as regras que ele aplica (30 s entre leituras manuais; teto diário)
  const banco = {
    invokes: [],
    rows: (opc.rows === undefined ? [{ id: 1, source: 'manual', requested_at: iso(T0 - 2 * H), finished_at: iso(T0 - 2 * H), ok: true, balance_cents: 100000, data_as_of: DADO_VELHO, item_status: 'UPDATED', error: null }] : opc.rows).slice(),
    respostas: (opc.respostas || [VELHO]).slice(),
    nextId: 10
  };
  const proxima = () => (banco.respostas.length > 1 ? banco.respostas.shift() : banco.respostas[0]);
  const sb = {
    auth: { getSession: () => Promise.resolve({ data: { session: opc.semSessao ? null : { user: { id: 'u1' } } }, error: null }) },
    functions: {
      invoke: (nome, o) => Promise.resolve().then(() => {
        const ult = banco.invokes.length ? banco.invokes[banco.invokes.length - 1].em : null;
        banco.invokes.push({ em: agora, nome, body: o.body });
        if (opc.tetoDiario) return { data: ruim('limite_diario'), error: null };
        if (!opc.semIntervaloNoBanco && ult !== null && agora - ult < 30 * SEG) { banco.recusasIntervalo = (banco.recusasIntervalo || 0) + 1; return { data: ruim('intervalo', { espere_s: Math.ceil((ult + 30 * SEG - agora) / SEG) }), error: null }; }
        const r = proxima();
        const base = { id: banco.nextId++, source: o.body.origem, requested_at: iso(agora), finished_at: iso(agora) };
        banco.rows.unshift(r.ok
          ? Object.assign(base, { ok: true, balance_cents: r.saldo_centavos, data_as_of: r.dado_em, item_status: r.item_status || null, error: null })
          : Object.assign(base, { ok: false, balance_cents: null, data_as_of: null, item_status: null, error: r.codigo }));
        return { data: r, error: null };
      })
    },
    from: () => { const b = { select: () => b, order: () => b, limit: () => b, then: (ok, ko) => Promise.resolve({ data: banco.rows.slice(0, 20), error: null }).then(ok, ko) }; return b; }
  };

  const ctx = { console, Promise, URL, atob, Date: DataFalsa, setTimeout: fakeSetTimeout, clearTimeout: fakeClearTimeout, document: doc };
  ctx.window = ctx;
  ctx.Engine = {};
  ctx.Format = Format;
  ctx.APP_CONFIG = { SUPABASE_URL: 'https://abcdefghijklmnopqrst.supabase.co', SUPABASE_ANON_KEY: 'sb_publishable_TesteLocal0123456789abcdefXYZ' };
  ctx.supabase = { createClient: () => sb };
  ctx.App = { fmt: Format, dom: { h() { return null; } }, views: { mes: { saldo99Refresh() { ctx.desenhos = (ctx.desenhos || 0) + 1; } } } };
  vm.createContext(ctx);
  vm.runInContext(read('docs', 'js', 'data.js'), ctx, { filename: 'data.js' });
  assert.equal(ctx.App.data.init(), true, 'init() do data.js falhou: ' + ctx.App.data.problem());
  const codigoApp = read('docs', 'js', 'app.js');
  vm.runInContext(codigoApp, ctx, { filename: 'app.js' });
  const App = ctx.App;

  // o estado inicial do cartão é o do próprio app.js (assim o teste não fica para trás se um campo for acrescentado)
  const lit = /\(state\.saldo99 = (\{[^}]*\})\)/.exec(codigoApp);
  assert.ok(lit, 'não achei o estado inicial do cartão (state.saldo99) no app.js');
  const S0 = vm.runInContext('(' + lit[1] + ')', ctx);
  S0.installed = true; S0.rows = banco.rows.slice();
  App.state.user = { id: 'u1' }; App.state.role = opc.papel || 'admin'; App.state.saldo99 = S0;

  const flush = async () => { for (let i = 0; i < 3; i++) await new Promise((r) => setImmediate(r)); };
  const avanca = async (ms) => {
    const alvo = agora + ms;
    await flush();
    for (;;) {
      timers.sort((a, b) => a.em - b.em || a.id - b.id);
      const t = timers[0];
      if (!t || t.em > alvo) break;
      timers.shift(); agora = Math.max(agora, t.em); t.fn(); await flush();
    }
    agora = alvo;
    await flush();
  };
  const m = {
    App, banco, doc, avanca, timers,
    S: () => App.state.saldo99,
    toca: () => App.saldo99Follow(),                                          // tocou em "Abrir MeuPluggy"
    sai: async () => { doc.hidden = true; App.saldo99Pause(); await flush(); },   // foi para o MeuPluggy
    volta: async () => { doc.hidden = false; App.saldo99Resume(); await flush(); }, // voltou para o app
    quando: () => banco.invokes.map((i) => i.em - T0),                         // quando cada leitura aconteceu (ms depois do início)
    texto: () => { const s = App.state.saldo99; return s && s.follow && s.follow.on ? s.follow.text : (s && s.msg ? s.msg.text : ''); }
  };
  return m;
}

// ── o caminho feliz ─────────────────────────────────────────────────────────
test('tocar em "Abrir MeuPluggy" só anota: nenhuma leitura sai antes de a pessoa voltar', async () => {
  const w = await mundo({ respostas: [NOVO] });
  w.toca();
  assert.equal(w.S().follow.on, false);
  assert.equal(w.S().follow.base, Date.parse(DADO_VELHO), 'parte do dado que estava na tela');
  assert.equal(w.S().follow.tries, 0);
  await w.sai();
  await w.avanca(10 * MIN);               // fica um tempão no MeuPluggy
  assert.equal(w.banco.invokes.length, 0, 'nada é lido com o app fora da tela');
});

test('voltou e o dado novo já estava lá: confere na hora, mostra e encerra (1 leitura só)', async () => {
  const w = await mundo({ respostas: [NOVO] });
  w.toca(); await w.sai(); await w.avanca(90 * SEG);
  await w.volta();
  assert.equal(w.banco.invokes.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(w.banco.invokes[0].body)), { origem: 'manual' }, 'cada conferência é uma leitura manual comum');
  assert.equal(w.S().follow, null, 'acabou');
  assert.match(w.S().msg.text, /^Chegou dado novo do MeuPluggy: R\$/);
  assert.equal(w.S().msg.erro, false);
  await w.avanca(10 * MIN);
  assert.equal(w.banco.invokes.length, 1, 'e não lê mais nada depois');
  assert.equal(w.banco.recusasIntervalo || 0, 0);
});

test('o dado chega na 3ª conferência: leituras a cada ~30 s, nunca antes do intervalo do banco, e para ao chegar', async () => {
  const w = await mundo({ respostas: [VELHO, VELHO, NOVO] });
  w.toca(); await w.sai(); await w.volta();
  assert.equal(w.S().follow.on, true);
  assert.match(w.texto(), /^Conferindo se o MeuPluggy já atualizou… \(1 de 6\)$/);
  await w.avanca(5 * MIN);
  const q = w.quando();
  assert.equal(q.length, 3, 'exatamente 3 leituras: ' + q);
  assert.equal(q[0], 0, 'a primeira é na hora em que volta');
  for (let i = 1; i < q.length; i++) assert.ok(q[i] - q[i - 1] >= 30 * SEG && q[i] - q[i - 1] <= 31 * SEG, `intervalo ${i}: ${q[i] - q[i - 1]} ms`);
  assert.equal(w.banco.recusasIntervalo || 0, 0, 'o banco nunca precisou barrar por intervalo');
  assert.equal(w.S().follow, null);
  assert.match(w.S().msg.text, /Chegou dado novo do MeuPluggy/);
  assert.equal(w.timers.length, 0, 'não sobra relógio armado');
});

test('o texto de progresso conta as conferências (n de 6) e some quando acaba', async () => {
  const w = await mundo({ respostas: [VELHO, VELHO, VELHO, NOVO] });
  w.toca(); await w.sai(); await w.volta();
  assert.match(w.texto(), /\(1 de 6\)/);
  await w.avanca(31 * SEG); assert.match(w.texto(), /\(2 de 6\)/);
  await w.avanca(31 * SEG); assert.match(w.texto(), /\(3 de 6\)/);
  await w.avanca(31 * SEG);
  assert.doesNotMatch(w.texto(), /Conferindo/);
  assert.match(w.texto(), /Chegou dado novo/);
});

test('sem nenhuma leitura antes, a primeira leitura boa já conta como dado novo', async () => {
  const w = await mundo({ rows: [], respostas: [VELHO] });
  w.toca();
  assert.equal(w.S().follow.base, null);
  await w.sai(); await w.volta();
  assert.equal(w.S().follow, null);
  assert.match(w.S().msg.text, /Chegou dado novo/);
});

test('se o MeuPluggy nunca atualiza: para na 6ª conferência (~2,5 min), avisa e não lê mais', async () => {
  const w = await mundo({ respostas: [VELHO] });
  w.toca(); await w.sai(); await w.volta();
  await w.avanca(155 * SEG);
  assert.equal(w.S().follow, null, 'o aviso final sai logo depois da 6ª leitura (~2 min 32 s), sem esperar mais 30 s');
  assert.equal(w.banco.invokes.length, 6);
  await w.avanca(10 * MIN);
  assert.equal(w.banco.invokes.length, 6, 'no máximo 6 conferências por pedido: ' + w.quando());
  assert.ok(w.quando()[5] <= 3 * MIN, 'a última sai antes dos 3 minutos: ' + w.quando()[5]);
  assert.equal(w.S().follow, null);
  assert.match(w.S().msg.text, /ainda não mandou dado novo/);
  assert.match(w.S().msg.text, /Ler agora/);
  assert.equal(w.S().msg.erro, false, 'não é defeito: só demora');
  await w.avanca(2 * H);
  assert.equal(w.banco.invokes.length, 6);
  assert.equal(w.timers.length, 0);
});

test('dado com a MESMA hora do que estava na tela não conta como novo, mesmo com o saldo diferente', async () => {
  const w = await mundo({ respostas: [bom(999, DADO_VELHO)] });
  w.toca(); await w.sai(); await w.volta();
  await w.avanca(10 * MIN);
  assert.equal(w.banco.invokes.length, 6);
  assert.match(w.S().msg.text, /ainda não mandou dado novo/);
});

// ── sair da tela, parar, recomeçar ──────────────────────────────────────────
test('saiu da tela no meio: pausa sem ler escondido e, ao voltar, continua de onde parou (o total segue sendo 6)', async () => {
  const w = await mundo({ respostas: [VELHO] });
  w.toca(); await w.sai(); await w.volta();
  await w.avanca(40 * SEG);                   // 2 leituras feitas (0 s e ~30,5 s)
  assert.equal(w.banco.invokes.length, 2);
  await w.sai();
  assert.equal(w.S().follow.on, false, 'a pausa vale na hora');
  assert.equal(w.timers.length, 0, 'e já desarma o relógio (nada fica esperando para acordar escondido)');
  await w.avanca(20 * MIN);
  assert.equal(w.banco.invokes.length, 2, 'fora da tela não lê');
  assert.equal(w.S().follow.tries, 2, 'guarda o que já gastou');
  assert.equal(w.timers.length, 0);
  await w.volta();
  await w.avanca(10 * MIN);
  assert.equal(w.banco.invokes.length, 6, 'só as 4 que faltavam');
  assert.equal(w.S().follow, null);
});

test('mesmo que o aviso de saída nunca chegue, o relógio não lê com a tela escondida', async () => {
  const w = await mundo({ respostas: [VELHO] });
  w.toca(); await w.sai(); await w.volta();
  assert.equal(w.banco.invokes.length, 1);
  w.doc.hidden = true;                           // a tela escondeu, mas ninguém avisou o app (não chamou saldo99Pause)
  await w.avanca(10 * MIN);
  assert.equal(w.banco.invokes.length, 1, 'o relógio acorda, vê que está escondido e não lê');
  assert.equal(w.S().follow.on, false);
  await w.volta();
  assert.equal(w.banco.invokes.length, 2, 'ao voltar continua');
});

test('voltar várias vezes seguidas não dispara leituras em dobro (retomar é idempotente)', async () => {
  const w = await mundo({ respostas: [VELHO] });
  w.toca(); await w.sai();
  await w.volta(); await w.volta(); w.App.saldo99Resume(); w.App.saldo99Resume();
  await w.avanca(10 * SEG);
  assert.equal(w.banco.invokes.length, 1);
  assert.equal(w.banco.recusasIntervalo || 0, 0);
  assert.equal(w.S().follow.tries, 1, 'e as retomadas repetidas não gastam conferência');
});

test('passados 30 min do toque, voltar ao app não confere mais sozinho (e não deixa lixo)', async () => {
  const w = await mundo({ respostas: [NOVO] });
  w.toca(); await w.sai();
  await w.avanca(31 * MIN);
  await w.volta();
  assert.equal(w.banco.invokes.length, 0);
  assert.equal(w.S().follow, null);
  assert.equal(w.timers.length, 0);
});

test('"Parar de conferir" encerra na hora, sem mais leituras, e deixa uma frase de despedida', async () => {
  const w = await mundo({ respostas: [VELHO] });
  w.toca(); await w.sai(); await w.volta();
  await w.avanca(40 * SEG);
  assert.equal(w.banco.invokes.length, 2);
  w.App.saldo99FollowStop();
  assert.equal(w.S().follow, null);
  assert.equal(w.S().msg.text, 'Parei de conferir. Toque em Ler agora quando quiser.');
  await w.avanca(10 * MIN);
  assert.equal(w.banco.invokes.length, 2);
  assert.equal(w.timers.length, 0);
  w.App.saldo99FollowStop();                 // sem acompanhamento, não faz nada nem dá erro
});

test('tocar de novo em "Abrir MeuPluggy" recomeça do zero, sem dois acompanhamentos ao mesmo tempo', async () => {
  const w = await mundo({ respostas: [VELHO] });
  w.toca(); await w.sai(); await w.volta();
  await w.avanca(70 * SEG);                  // 3 leituras; a próxima já está agendada
  assert.equal(w.banco.invokes.length, 3);
  assert.equal(w.timers.length, 1, 'o relógio da próxima conferência');
  w.toca();                                  // toca de novo (a tela ainda está à vista; o link vai levá-la embora)
  assert.equal(w.S().follow.tries, 0);
  assert.equal(w.S().follow.on, false);
  assert.equal(w.timers.length, 1, 'o relógio velho foi desarmado; só sobrou o de segurança do toque novo');
  await w.sai();
  await w.avanca(40 * SEG);
  assert.equal(w.banco.invokes.length, 3, 'nada lido enquanto está fora');
  await w.volta();
  await w.avanca(10 * MIN);
  assert.equal(w.banco.invokes.length, 3 + 6, 'o pedido novo tem as 6 dele; o velho não leu mais nada: ' + w.quando());
  assert.equal(w.banco.recusasIntervalo || 0, 0);
});

test('o motivo de uma leitura antiga não derruba o acompanhamento quando a conferência não consegue nem sair', async () => {
  const w = await mundo({ respostas: [VELHO, NOVO] });
  w.S().lastCode = 'pluggy_login_recusado';   // sobra de um "Ler agora" antigo que falhou
  w.S().loading = true;                         // e agora já existe outra leitura em andamento: a conferência não consegue sair
  w.toca(); await w.sai(); await w.volta();
  assert.equal(w.banco.invokes.length, 0);
  assert.ok(w.S().follow && w.S().follow.on, 'o acompanhamento segue de pé, esperando a vez');
  w.S().loading = false;
  await w.avanca(3 * MIN);
  assert.equal(w.S().follow, null);
  assert.match(w.S().msg.text, /Chegou dado novo/);
});

test('relógio de segurança: se o app NUNCA saiu da tela (janela dividida), começa 15 s depois do toque; se saiu, não', async () => {
  let w = await mundo({ respostas: [VELHO] });
  w.toca();
  await w.avanca(14 * SEG); assert.equal(w.banco.invokes.length, 0);
  await w.avanca(2 * SEG); assert.equal(w.banco.invokes.length, 1, 'aos 15 s começou sozinho');
  assert.equal(w.S().follow.on, true);

  w = await mundo({ respostas: [VELHO] });
  w.toca(); await w.sai();
  await w.avanca(60 * SEG);
  assert.equal(w.banco.invokes.length, 0, 'com a tela escondida o relógio de segurança não lê');
  await w.volta();
  assert.equal(w.banco.invokes.length, 1, 'e ao voltar começa na hora');
});

// ── falhas ──────────────────────────────────────────────────────────────────
test('falha que passa sozinha (Pluggy fora do ar por um instante) não derruba o acompanhamento', async () => {
  const w = await mundo({ respostas: [ruim('pluggy_indisponivel'), NOVO] });
  w.toca(); await w.sai(); await w.volta();
  await w.avanca(2 * MIN);
  assert.equal(w.banco.invokes.length, 2);
  assert.equal(w.S().follow, null);
  assert.match(w.S().msg.text, /Chegou dado novo/);
});

test('falha que não passa sozinha (chave recusada) para na hora e deixa o aviso de sempre do cartão', async () => {
  const w = await mundo({ respostas: [ruim('pluggy_login_recusado')] });
  w.toca(); await w.sai(); await w.volta();
  await w.avanca(10 * MIN);
  assert.equal(w.banco.invokes.length, 1);
  assert.equal(w.S().follow, null);
  assert.match(w.S().err.text, /A Pluggy recusou as chaves/);
  assert.equal(w.S().msg.text, 'Não consegui ler o saldo agora.');
  assert.equal(w.S().msg.erro, true);
});

test('teto diário (30) do banco: para na hora, com o texto certo', async () => {
  const w = await mundo({ tetoDiario: true });
  w.toca(); await w.sai(); await w.volta();
  await w.avanca(10 * MIN);
  assert.equal(w.banco.invokes.length, 1);
  assert.equal(w.S().follow, null);
  assert.equal(w.S().msg.text, 'Já foram feitas 30 leituras nas últimas 24 horas. Tente de novo mais tarde.');
});

test('"Ler agora" logo antes de voltar (menos de 30 s): a conferência espera o intervalo em vez de bater no banco', async () => {
  const w = await mundo({ respostas: [VELHO, NOVO] });
  const lida = w.App.saldo99Read('manual');   // a pessoa tocou em "Ler agora"...
  w.toca();                                    // ...e logo em "Abrir MeuPluggy"
  await lida; await w.sai();
  await w.avanca(5 * SEG);
  await w.volta();                             // volta 5 s depois
  await w.avanca(2 * MIN);
  assert.equal(w.banco.recusasIntervalo || 0, 0, 'o app não pediu ao banco antes da hora');
  assert.equal(w.S().follow, null);
  assert.match(w.S().msg.text, /Chegou dado novo/);
  const q = w.quando();
  assert.ok(q[1] - q[0] >= 30 * SEG, 'intervalo entre a leitura manual e a 1ª conferência: ' + (q[1] - q[0]));
});

// ── o que chega por outro caminho ───────────────────────────────────────────
test('um "Ler agora" no meio que traz o dado novo encerra o acompanhamento (e não sobra leitura marcada)', async () => {
  const w = await mundo({ respostas: [VELHO, NOVO] });
  w.toca(); await w.sai(); await w.volta();
  assert.equal(w.banco.invokes.length, 1);
  await w.avanca(31 * SEG);                    // 2ª conferência já aconteceu? (as respostas: 1ª VELHO, 2ª NOVO)
  assert.equal(w.S().follow, null, 'a 2ª conferência trouxe o novo');

  const x = await mundo({ respostas: [VELHO, NOVO] });
  x.toca(); await x.sai(); await x.volta();     // 1ª conferência: VELHO
  await x.avanca(10 * SEG);
  const ok = await x.App.saldo99Read('manual'); // a pessoa toca em "Ler agora" antes da hora: o app segura (intervalo)
  assert.equal(ok, false);
  await x.avanca(25 * SEG);                     // passam os 30 s: o relógio do acompanhamento faz a leitura
  assert.equal(x.S().follow, null);
  assert.equal(x.banco.invokes.length, 2);
});

test('uma leitura feita por outro caminho ("Ler agora") que traz o dado novo também encerra o acompanhamento, e o relógio dele não lê de novo', async () => {
  const w = await mundo({ respostas: [VELHO], semIntervaloNoBanco: true });
  w.toca(); await w.sai(); await w.volta();     // 1ª conferência: VELHO
  assert.equal(w.banco.invokes.length, 1);
  w.banco.respostas = [NOVO];
  await w.avanca(5 * SEG);
  w.S().until = 0;                               // (o relógio do aparelho e o do banco não são exatamente iguais)
  await w.App.saldo99Read('manual');             // outra leitura, de outro caminho, traz o novo antes do relógio do acompanhamento
  assert.equal(w.S().follow, null, 'a leitura de qualquer caminho conta');
  assert.match(w.S().msg.text, /Chegou dado novo/);
  await w.avanca(5 * MIN);
  assert.equal(w.banco.invokes.length, 2, 'o relógio do acompanhamento acordou e não leu de novo');
  assert.equal(w.timers.length, 0);
});

// ── quem não pode / quem saiu ───────────────────────────────────────────────
test('só o admin acompanha: editor não arma nada', async () => {
  const w = await mundo({ papel: 'editor' });
  w.toca();
  assert.equal(w.S().follow, null);
  await w.volta(); await w.avanca(MIN);
  assert.equal(w.banco.invokes.length, 0);
});

test('cartão que ainda não existe (banco sem a tabela): não arma nada', async () => {
  const w = await mundo();
  w.S().installed = false;
  w.toca();
  assert.equal(w.S().follow, null);
});

test('sair da conta (ou perder o acesso) no meio: nenhuma leitura escondida continua', async () => {
  const w = await mundo({ respostas: [VELHO] });
  w.toca(); await w.sai(); await w.volta();
  assert.equal(w.banco.invokes.length, 1);
  w.App.state.saldo99 = null; w.App.state.user = null;   // é o que sair da conta faz
  await w.avanca(10 * MIN);
  assert.equal(w.banco.invokes.length, 1);

  const x = await mundo({ respostas: [VELHO] });
  x.toca(); await x.sai(); await x.volta();
  x.App.state.role = 'leitor';                           // deixou de ser admin com o app aberto
  await x.avanca(10 * MIN);
  assert.equal(x.banco.invokes.length, 1);
  assert.equal(x.S().follow, null);
});

test('sem sessão (login caiu): a conferência para sem alarde e sem repetir', async () => {
  const w = await mundo({ respostas: [VELHO], semSessao: true });
  w.toca(); await w.sai(); await w.volta();
  await w.avanca(10 * MIN);
  assert.equal(w.banco.invokes.length, 0, 'sem sessão a leitura nem sai do app');
  assert.equal(w.S().follow, null);
});

// ── travas estáticas (o que só o navegador de verdade exercita) ─────────────
const sem = (txt) => txt.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
test('app.js: a volta ao app liga o acompanhamento (visibilitychange e focus) e a saída o pausa', () => {
  const a = sem(read('docs', 'js', 'app.js'));
  assert.match(a, /document\.addEventListener\('visibilitychange', function \(\) \{\s*if \(document\.hidden\) \{ followPause\(\); return; \}\s*followResume\(\);/);
  assert.match(a, /window\.addEventListener\('focus', followResume\);/);
  // continua o que já existia: ao voltar depois de 30 s, recarrega os dados
  assert.match(a, /Date\.now\(\) - state\.lastLoad > 30000 && !d\.sheetsOpen\(\)\) App\.reload\(true\)/);
});

test('app.js: números do acompanhamento (6 conferências, de 30 s, até 30 min depois do toque, relógio de 15 s) e só a origem "manual"', () => {
  const a = read('docs', 'js', 'app.js');
  assert.match(a, /S99_SEGUE_MAX = 6;/);
  assert.match(a, /S99_SEGUE_GAP_MS = 30 \* 1000;/);
  assert.match(a, /S99_SEGUE_VALE_MS = 30 \* 60 \* 1000;/);
  assert.match(a, /S99_SEGUE_INICIO_MS = 15 \* 1000;/);
  const f = sem(a.slice(a.indexOf('// ── acompanhamento depois de "Abrir MeuPluggy"'), a.indexOf('// Apaga deste aparelho')));
  assert.ok(f.length > 1500, 'trecho do acompanhamento não encontrado');
  assert.equal([...f.matchAll(/saldo99Read\(/g)].length, 1, 'o acompanhamento lê por um lugar só');
  assert.match(f, /App\.saldo99Read\('manual'\)/);
  assert.ok(!/ao_abrir/.test(f), 'não usa a origem automática');
  assert.ok(!/localStorage|sessionStorage|indexedDB|store\.(set|get|del)|cache/i.test(f), 'nada guardado no aparelho');
  assert.match(f, /if \(document\.hidden\) \{ f\.on = false; return; \}/, 'não lê com o app fora da tela');
  assert.match(f, /f\.tries >= S99_SEGUE_MAX/);
});

test('o estado do cartão ganhou lastCode e follow e a leitura anota o motivo de cada recusa (o acompanhamento decide por ele)', () => {
  const a = read('docs', 'js', 'app.js');
  assert.match(a, /lastCode: null, follow: null \}\)/);
  assert.match(a, /S\.lastCode = r\.ok \? 'ok' : r\.code;/);
  assert.match(a, /S\.lastCode = 'intervalo';/);
  assert.match(a, /followArrival\(S\);/);
});

test('month-view.js: o toque em "Abrir MeuPluggy" arma o acompanhamento sem mudar o link, e o botão de parar só existe durante ele', () => {
  const v = read('docs', 'js', 'month-view.js');
  assert.match(v, /href: MEUPLUGGY, target: '_blank', rel: 'noopener noreferrer', 'data-s99': 'abrir', on: \{ click: function \(\) \{ App\.saldo99Follow\(\); \} \}/);
  assert.ok(!/preventDefault/.test(v.slice(v.indexOf('function saldo99Fill'), v.indexOf('function saldo99Card'))), 'o link tem que abrir normalmente');
  assert.match(v, /var seg = S\.follow && S\.follow\.on \? S\.follow : null;/);
  assert.match(v, /seg \? h\('button', \{ 'class': 'btn p', type: 'button', 'data-s99': 'parar', on: \{ click: function \(\) \{ App\.saldo99FollowStop\(\); \} \} \}, 'Parar de conferir'\) : null/);
  assert.match(v, /st\.textContent = seg \? seg\.text : \(lendo \? 'Lendo o saldo…' : \(S\.msg \? S\.msg\.text : ''\)\);/);
  assert.match(v, /foco === 'parar'/, 'o foco não se perde quando o botão de parar some');
});

test('o limite virou 30 em todo lugar (banco, texto do app, README e LEIA-ME) e ninguém mais diz 12', () => {
  const sql = read('supabase', '02_saldo99.sql');
  assert.match(sql, /interval '24 hours'\) >= 30 then/);
  assert.ok(!/>= 12 then/.test(sql));
  assert.match(sql, /no máximo 30 leituras a cada 24 h/);
  assert.match(read('docs', 'js', 'data.js'), /limite_diario: 'Já foram feitas 30 leituras nas últimas 24 horas\./);
  for (const [arq, t] of [['README.md', read('README.md')], ['LEIA-ME.md', read('supabase', 'functions', 'saldo-99pay', 'LEIA-ME.md')], ['index.ts', read('supabase', 'functions', 'saldo-99pay', 'index.ts')], ['data.js', read('docs', 'js', 'data.js')]]) {
    assert.ok(!/\b12 (leituras|por dia)\b/.test(t), arq + ' ainda fala em 12 leituras');
  }
  assert.match(read('README.md'), /30 por dia/);
});
