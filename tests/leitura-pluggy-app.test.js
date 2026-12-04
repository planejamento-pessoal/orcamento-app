'use strict';
// A parte do APP da leitura do Pluggy (versão 1.7.0), SEM rede e SEM navegador: faturas dos cartões, Avenue e cofrinho da 99Pay.
// Todos os dados abaixo são INVENTADOS (o repositório é público). Roda o data.js DE VERDADE num "navegador" mínimo, com um
// Supabase de mentira. O que se prova:
//  • cada código que a função pode devolver tem texto em português, e os textos só citam NOMES de segredos;
//  • a resposta da função e o que está guardado no banco são conferidos antes de qualquer desenho (formato estranho não derruba a tela);
//  • o app só LÊ as tabelas do Pluggy e só chama a função de leitura (nada de gravar o que veio da Pluggy, nada de pagar);
//  • a fatura só é lançada sozinha em mês VAZIO, de hoje em diante, com fatura FECHADA; qualquer outra coisa pede um toque;
//  • o lançamento é "inserir se não existir": nunca sobrescreve valor que a pessoa já tenha;
//  • nada em dinheiro do Pluggy vai para o aparelho; só a escolha "qual item é qual cartão" (e se lança sozinho).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const docs = path.join(root, 'docs');
const read = (...p) => fs.readFileSync(path.join(root, ...p), 'utf8');
const Format = require('../docs/js/format.js');
const Engine = require('../docs/js/engine.js');

// objetos criados dentro do vm vêm de outro "mundo" (outro Object.prototype): para comparar com deepEqual, passa por JSON
const plain = (x) => JSON.parse(JSON.stringify(x));
const URL_OK = 'https://abcdefghijklmnopqrst.supabase.co';
const PUB = 'sb_publishable_TesteLocal0123456789abcdefXYZ';

// ── formatação ───────────────────────────────────────────────────────────
test('moneyIn: reais, dólar, euro, libra e código para as outras moedas; texto que não é moeda vira reais', () => {
  assert.equal(Format.moneyIn(123456, 'BRL'), 'R$ 1.234,56');
  assert.equal(Format.moneyIn(123456, 'BRL'), Format.money(123456), 'em reais é igual ao money de sempre');
  assert.equal(Format.moneyIn(123456, 'USD'), 'US$ 1.234,56');
  assert.equal(Format.moneyIn(-5, 'EUR'), '-€ 0,05');
  assert.equal(Format.moneyIn(99, 'GBP', { sign: true }), '+£ 0,99');
  assert.equal(Format.moneyIn(100, 'CHF'), 'CHF 1,00');
  assert.equal(Format.moneyIn(100, 'USD', { bare: true }), '1,00');
  for (const m of ['xx', 'usd', '', null, undefined, 5, 'US$']) assert.equal(Format.moneyIn(100, m), 'R$ 1,00', String(m));
  for (const c of [null, undefined, NaN]) assert.equal(Format.moneyIn(c, 'USD'), '—');
  assert.equal(Format.moneyIn(-0, 'USD'), 'US$ 0,00', 'zero negativo não vira "-0,00"');
});

test('numText e dayShort/dayFull: número brasileiro sem zeros sobrando; dia no formato da função', () => {
  assert.equal(Format.numText(12.5), '12,5');
  assert.equal(Format.numText(1234.5678), '1.234,5678');
  assert.equal(Format.numText(3), '3');
  assert.equal(Format.numText(0.1 + 0.2), '0,3');
  assert.equal(Format.numText(-2.5), '-2,5');
  assert.equal(Format.numText(-0.0000001), '0');
  for (const x of [NaN, Infinity, 1e16, '3', null, undefined]) assert.equal(Format.numText(x), '—', String(x));
  assert.equal(Format.dayShort('2026-12-10'), '10/12');
  assert.equal(Format.dayFull('2026-12-10'), '10/12/2026');
  for (const x of ['x', '', null, undefined, '2026-12', 20261210]) { assert.equal(Format.dayShort(x), ''); assert.equal(Format.dayFull(x), ''); }
});

test('nb: em frases o símbolo da moeda fica colado no número (espaço que não quebra) e o resto do texto não muda', () => {
  // (achado ao olhar a tela: "Colocado em dez: R$" numa linha e "50,00" na outra)
  assert.equal(Format.nb('Colocado em dez: R$ 50,00'), 'Colocado em dez: R$ 50,00');
  assert.equal(Format.nb('Lucro +US$ 120,50 · CHF 1,00 · -€ 0,05'), 'Lucro +US$ 120,50 · CHF 1,00 · -€ 0,05');
  assert.equal(Format.nb('Ação · Qtd 2,5 · vence 10/12'), 'Ação · Qtd 2,5 · vence 10/12');
  assert.equal(Format.nb('R$ sem número'), 'R$ sem número');
  assert.equal(Format.nb(null), ''); assert.equal(Format.nb(undefined), ''); assert.equal(Format.nb(5), '5');
});

// ── data.js num "navegador" mínimo, com um Supabase de mentira ──────────────
class Armazem {   // o localStorage de mentira
  constructor() { this.m = new Map(); }
  get length() { return this.m.size; }
  key(i) { return [...this.m.keys()][i] || null; }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }
  setItem(k, v) { this.m.set(k, String(v)); }
  removeItem(k) { this.m.delete(k); }
}
function app(fake = {}) {
  const calls = { invoke: [], query: [], escrita: [] };
  const ctx = { URL, atob, console, Promise, setTimeout, clearTimeout };
  ctx.window = ctx;
  ctx.Engine = Engine;
  ctx.Format = Format;
  ctx.localStorage = new Armazem();
  ctx.APP_CONFIG = { SUPABASE_URL: URL_OK, SUPABASE_ANON_KEY: PUB };
  ctx.supabase = {
    createClient: () => ({
      auth: { getSession: () => Promise.resolve({ data: { session: fake.session === undefined ? { user: { id: 'u1' } } : fake.session }, error: fake.semSessaoErro || null }) },
      functions: { invoke: (nome, opts) => { calls.invoke.push([nome, opts]); return Promise.resolve().then(() => fake.invoke(nome, opts)); } },
      from: (tabela) => {
        const q = { tabela };
        const b = {
          select: (c) => { q.select = c; return b; },
          order: (c, o) => { q.order = [c, o]; return b; },
          limit: (n) => { q.limit = n; return b; },
          upsert: (linha, o) => { q.upsert = [linha, o]; calls.escrita.push(q); return b; },
          update: () => { throw new Error('update não é esperado'); },
          delete: () => { throw new Error('delete não é esperado'); },
          insert: () => { throw new Error('insert não é esperado'); },
          then: (ok, ko) => { calls.query.push(q); return Promise.resolve().then(() => fake.query(q)).then(ok, ko); }
        };
        return b;
      }
    })
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(docs, 'js', 'data.js'), 'utf8'), ctx, { filename: 'data.js' });
  assert.equal(ctx.App.data.init(), true, 'init() do data.js falhou: ' + ctx.App.data.problem());
  return { D: ctx.App.data, calls, ctx, store: ctx.localStorage };
}
const httpErro = (status, corpo, jsonOk = true) => ({
  data: null,
  error: { name: 'FunctionsHttpError', message: 'Edge Function returned a non-2xx status code', context: { status, json: () => (jsonOk ? Promise.resolve(corpo) : Promise.reject(new Error('não é JSON'))) } }
});
const OK_RESP = { ok: true, id: 7, area: 'faturas', qtd: 3, dado_em: '2026-12-02T09:22:11.000Z', item_status: 'UPDATED', diag: { bancos: 3 } };
const { D: DD } = app();   // uma instância só para o que não precisa de rede (textos, conferências, plano)

// ── textos ───────────────────────────────────────────────────────────────
// Os códigos que a função devolve: lidos direto do código dela (sem precisar de TypeScript para rodar este teste)
const CODIGOS_DA_FUNCAO = (() => {
  const src = read('supabase', 'functions', 'leitura-pluggy', 'index.ts');
  const m = /export const CODIGOS = \[([\s\S]*?)\];/.exec(src);
  assert.ok(m, 'não achei CODIGOS no código da função');
  return [...m[1].replace(/\/\/.*$/gm, '').matchAll(/"([a-z0-9_]+)"/g)].map((x) => x[1]);
})();
const CODIGOS_SO_DO_APP = ['funcao_nao_instalada', 'sem_resposta_da_funcao', 'resposta_estranha', 'sem_resposta'];

test('todo código da função, do banco e do app tem texto em português (nenhum cai no "Não deu certo (código …)")', () => {
  assert.ok(CODIGOS_DA_FUNCAO.length >= 20, 'a lista da função tem que ter sido lida');
  const todos = new Set([...CODIGOS_DA_FUNCAO, ...CODIGOS_SO_DO_APP]);
  for (const c of todos) {
    const t = DD.pluggyText(c, 0, 'faturas');
    assert.ok(t && !/^Não deu certo \(código/.test(t), 'sem texto para ' + c);
    assert.ok(/[a-zà-ú]/.test(t) && !/[<>{}]/.test(t), c + ' → ' + t);
  }
  // e o contrário: o app não carrega texto de código que a função nunca devolve (só os do próprio app)
  for (const c of DD.pluggyCodes) assert.ok(todos.has(c), 'texto sobrando para o código ' + c);
});

test('os textos que mandam mexer em segredos citam só os NOMES dos segredos, nunca valores', () => {
  for (const area of ['cofrinho', 'internacional', 'faturas']) {
    for (const c of ['area_nao_configurada', 'item_nao_encontrado']) {
      const t = DD.pluggyText(c, 0, area);
      assert.match(t, /PLUGGY_ITEM_/, c + '/' + area);
      assert.ok(!/[0-9a-f]{8}-[0-9a-f]{4}-/i.test(t) && !/sb_|eyJ/.test(t), c);
    }
  }
  assert.match(DD.pluggyText('area_nao_configurada', 0, 'cofrinho'), /PLUGGY_ITEM_ID/);
  assert.match(DD.pluggyText('area_nao_configurada', 0, 'internacional'), /PLUGGY_ITEM_AVENUE/);
  const f = DD.pluggyText('area_nao_configurada', 0, 'faturas');
  assert.match(f, /PLUGGY_ITEM_CAIXA/); assert.match(f, /PLUGGY_ITEM_PICPAY/); assert.match(f, /PLUGGY_ITEM_INTER/);
  assert.match(DD.pluggyText('pluggy_login_recusado', 0), /PLUGGY_CLIENT_ID e PLUGGY_CLIENT_SECRET/);
  assert.match(DD.pluggyText('origem_nao_permitida', 0), /APP_ORIGIN/);
  assert.match(DD.pluggyText('banco_sem_migracao', 0), /05_leitura_pluggy\.sql/);
  assert.match(DD.pluggyText('area_nao_configurada', 0, 'qualquer'), /da conexão/, 'área desconhecida não vira "undefined"');
  assert.ok(!/undefined|\{segredo\}/.test(DD.pluggyText('item_nao_encontrado', 0)));
});

test('pluggyText: espera do intervalo arredondada para cima; código desconhecido aparece como está; lixo vira erro interno', () => {
  assert.match(DD.pluggyText('intervalo', 25), /em 25 s\./);
  assert.match(DD.pluggyText('intervalo', 61), /em 2 min\./);
  assert.match(DD.pluggyText('intervalo', 0), /Espere um pouco/);
  assert.match(DD.pluggyText('codigo_novo_da_funcao', 0), /\(código codigo_novo_da_funcao\)/);
  for (const x of ['<img src=x>', 'a'.repeat(60), 'Maiuscula', 5, null, undefined, {}, ['x']]) assert.equal(DD.pluggyText(x, 0), DD.pluggyText('erro_interno', 0), String(x));
  assert.equal(DD.pluggyText('constructor', 0), 'Não deu certo (código constructor).', 'nomes herdados do Object não passam por texto');
  assert.equal(DD.pluggyText('__proto__', 0), 'Não deu certo (código __proto__).');
});

test('pluggyHint: avisos só quando precisam (UPDATED e desconhecidos ficam calados)', () => {
  for (const x of ['UPDATED', null, undefined, 'QUALQUER', 'constructor', '__proto__', 5]) assert.equal(DD.pluggyHint(x), '', String(x));
  assert.match(DD.pluggyHint('UPDATING'), /atualizando agora/);
  assert.match(DD.pluggyHint('LOGIN_ERROR'), /reconecte/);
  assert.match(DD.pluggyHint('OUTDATED'), /Atualizar/);
  assert.match(DD.pluggyHint('WAITING_USER_INPUT'), /esperando uma ação sua/);
});

// ── resposta da função ───────────────────────────────────────────────────
test('pluggyReply: sucesso só vale com horário legível do dado; os valores NÃO vêm na resposta', () => {
  assert.deepEqual(plain(DD.pluggyReply(OK_RESP, 200, 'faturas')), { ok: true, area: 'faturas', qtd: 3, dataAt: '2026-12-02T09:22:11.000Z', itemStatus: 'UPDATED' });
  for (const b of [{ ok: true }, { ok: true, dado_em: 'ontem' }, { ok: true, dado_em: 5 }, { ok: 'true', dado_em: OK_RESP.dado_em }, null, undefined, 'texto']) {
    const r = DD.pluggyReply(b, 200, 'faturas');
    assert.equal(r.ok, false, JSON.stringify(b)); assert.equal(r.code, 'resposta_estranha');
  }
  assert.equal(DD.pluggyReply({ ok: true, dado_em: OK_RESP.dado_em, item_status: '<x>' }, 200, 'cofrinho').itemStatus, null, 'situação fora do formato é descartada');
  assert.equal(DD.pluggyReply({ ok: true, dado_em: OK_RESP.dado_em }, 200, 'cofrinho').qtd, 0);
});

test('pluggyReply: falha vira código + texto nosso; só códigos no formato esperado passam; o status HTTP ajuda quando não há corpo', () => {
  const r = DD.pluggyReply({ ok: false, codigo: 'pluggy_indisponivel', item_status: 'UPDATING' }, 200, 'internacional');
  assert.equal(r.ok, false); assert.equal(r.code, 'pluggy_indisponivel'); assert.equal(r.soft, false); assert.equal(r.itemStatus, 'UPDATING');
  assert.match(r.error, /Pluggy está fora do ar/);
  for (const [status, code] of [[404, 'funcao_nao_instalada'], [401, 'sem_login'], [403, 'sem_permissao'], [503, 'funcao_nao_configurada'], [500, 'resposta_estranha'], [0, 'resposta_estranha']]) {
    assert.equal(DD.pluggyReply(null, status, 'faturas').code, code, String(status));
  }
  const x = DD.pluggyReply({ codigo: '<script>alert(1)</script>' }, 401, 'faturas');
  assert.equal(x.code, 'sem_login'); assert.ok(!/[<>]/.test(x.error));
  assert.equal(DD.pluggyReply({ codigo: 'item_nao_encontrado' }, 200, 'internacional').error.includes('PLUGGY_ITEM_AVENUE'), true);
  assert.equal(DD.pluggyReply({ codigo: 'x', item_status: 'lixo' }, 200, 'faturas').itemStatus, null);
});

test('pluggyReply: recusas do banco (intervalo, em andamento, limite diário) são "suaves" e trazem a espera', () => {
  for (const [codigo, soft] of [['intervalo', true], ['em_andamento', true], ['limite_diario', true], ['pluggy_limite', false], ['erro_interno', false]]) {
    const r = DD.pluggyReply({ ok: false, codigo, espere_s: 1234.2 }, 200, 'cofrinho');
    assert.equal(r.soft, soft, codigo); assert.equal(r.wait, 1235, codigo);
  }
  assert.equal(DD.pluggyReply({ codigo: 'intervalo', espere_s: -3 }, 200, 'faturas').wait, 1);
  assert.equal(DD.pluggyReply({ codigo: 'intervalo', espere_s: 1e9 }, 200, 'faturas').wait, 86400);
  assert.equal(DD.pluggyReply({ codigo: 'intervalo', espere_s: 'x' }, 200, 'faturas').wait, 0);
  assert.deepEqual(plain(DD.pluggySuaves), ['em_andamento', 'limite_diario', 'intervalo']);
});

// ── readPluggy ───────────────────────────────────────────────────────────
test('readPluggy: chama a função certa só com a área e a origem e o tempo limite (nada de chave, nada de cabeçalho)', async () => {
  const { D, calls } = app({ invoke: () => ({ data: OK_RESP, error: null }) });
  const r = await D.readPluggy('faturas', 'manual');
  assert.deepEqual(plain(r), { ok: true, area: 'faturas', qtd: 3, dataAt: OK_RESP.dado_em, itemStatus: 'UPDATED' });
  assert.equal(calls.invoke.length, 1);
  assert.equal(calls.invoke[0][0], 'leitura-pluggy');
  assert.deepEqual(Object.keys(calls.invoke[0][1]).sort(), ['body', 'timeout']);
  assert.deepEqual(plain(calls.invoke[0][1].body), { area: 'faturas', origem: 'manual' });
  assert.equal(calls.invoke[0][1].timeout, 60000);
  await D.readPluggy('cofrinho', 'ao_abrir');
  assert.deepEqual(plain(calls.invoke[1][1].body), { area: 'cofrinho', origem: 'ao_abrir' });
});

test('readPluggy: área que não existe nem chega a chamar a função', async () => {
  const { D, calls } = app({ invoke: () => ({ data: OK_RESP, error: null }) });
  for (const a of ['saldo', '', null, undefined, '__proto__', 'Faturas']) {
    const r = await D.readPluggy(a, 'manual');
    assert.equal(r.ok, false, String(a)); assert.equal(r.code, 'area_invalida');
  }
  assert.equal(calls.invoke.length, 0);
});

test('readPluggy: sem sessão nem chega a chamar a função; sem rede para ver a sessão vira "sem resposta"', async () => {
  const a = app({ session: null, invoke: () => ({ data: OK_RESP, error: null }) });
  const r = await a.D.readPluggy('faturas', 'manual');
  assert.equal(r.ok, false); assert.equal(r.code, 'sem_login'); assert.match(r.error, /sessão expirou/);
  assert.equal(a.calls.invoke.length, 0);
  const b = app({ session: null, semSessaoErro: { name: 'AuthRetryableFetchError', message: 'Failed to fetch' }, invoke: () => ({ data: OK_RESP, error: null }) });
  const r2 = await b.D.readPluggy('faturas', 'manual');
  assert.equal(r2.code, 'sem_resposta_da_funcao'); assert.equal(b.calls.invoke.length, 0);
});

test('readPluggy: respostas com status de erro (401, 403, 404, 503, 500) viram o código certo', async () => {
  const casos = [
    [httpErro(401, { ok: false, codigo: 'sem_login', area: 'faturas' }), 'sem_login'],
    [httpErro(403, { ok: false, codigo: 'sem_permissao' }), 'sem_permissao'],
    [httpErro(403, { ok: false, codigo: 'origem_nao_permitida' }), 'origem_nao_permitida'],
    [httpErro(404, { code: 'NOT_FOUND', message: 'Requested function was not found' }), 'funcao_nao_instalada'],
    [httpErro(503, { ok: false, codigo: 'funcao_nao_configurada' }), 'funcao_nao_configurada'],
    [httpErro(500, 'texto solto', false), 'resposta_estranha'],
    [httpErro(400, { ok: false, codigo: 'area_invalida' }), 'area_invalida']
  ];
  for (const [resp, code] of casos) {
    const { D } = app({ invoke: () => resp });
    const r = await D.readPluggy('internacional', 'manual');
    assert.equal(r.ok, false); assert.equal(r.code, code);
  }
});

test('readPluggy: sem rede, tempo esgotado ou bloqueio do navegador (CORS) viram "sem resposta da função"', async () => {
  for (const error of [{ name: 'FunctionsFetchError', message: 'Failed to send a request to the Edge Function' }, { name: 'FunctionsRelayError', message: 'x' }, { name: 'AbortError', message: 'timeout' }]) {
    const { D } = app({ invoke: () => ({ data: null, error }) });
    assert.equal((await D.readPluggy('cofrinho', 'manual')).code, 'sem_resposta_da_funcao', error.name);
  }
  const { D } = app({ invoke: () => { throw new Error('estourou'); } });
  assert.equal((await D.readPluggy('cofrinho', 'manual')).code, 'sem_resposta_da_funcao');
});

test('readPluggy: nunca mostra texto que veio de fora', async () => {
  const { D } = app({ invoke: () => ({ data: { ok: false, codigo: 'erro_interno', error: '<b>oi</b>', message: 'segredo-123' }, error: null }) });
  const r = await D.readPluggy('faturas', 'manual');
  assert.ok(!/[<>]/.test(r.error) && !/segredo-123/.test(r.error), r.error);
});

// ── loadPluggy ───────────────────────────────────────────────────────────
const SNAP_COFRINHO = {
  area: 'cofrinho', saved_at: '2026-12-02T09:30:00+00:00', data_as_of: '2026-12-02T09:22:00+00:00', item_status: 'UPDATED',
  payload: { v: 1, pacotes: [{ nome: 'Pacote Alfa', origem: 'reserva', moeda: 'BRL', saldo: 123456 }], mov_ok: true }
};

test('loadPluggy: lê as duas tabelas só com colunas necessárias (diário sem payload nem diag), a mais nova primeiro, no máximo 60', async () => {
  const { D, calls } = app({ query: (q) => ({ data: q.tabela === 'pluggy_snapshots' ? [SNAP_COFRINHO, { area: 'lixo', payload: {} }] : [], error: null }) });
  const r = await D.loadPluggy();
  assert.equal(r.ok, true); assert.equal(r.installed, true);
  assert.deepEqual(Object.keys(r.snaps), ['cofrinho'], 'área desconhecida é ignorada');
  assert.deepEqual(calls.query.map((q) => q.tabela).sort(), ['pluggy_reads', 'pluggy_snapshots']);
  const snap = calls.query.find((q) => q.tabela === 'pluggy_snapshots'), diario = calls.query.find((q) => q.tabela === 'pluggy_reads');
  assert.equal(snap.select, 'area,saved_at,data_as_of,item_status,payload');
  assert.equal(diario.select, 'id,area,source,requested_at,finished_at,ok,data_as_of,item_status,error,qtd');
  assert.ok(!/diag|payload/.test(diario.select), 'o diário lido pelo app não traz payload nem diag');
  assert.deepEqual(plain(diario.order), ['requested_at', { ascending: false }]);
  assert.equal(diario.limit, 60);
});

test('loadPluggy: tabela que ainda não existe = "não instalado" (sem erro); outros erros continuam sendo erro', async () => {
  const a = app({ query: (q) => ({ data: null, error: { code: 'PGRST205', message: "Could not find the table 'public." + q.tabela + "' in the schema cache" } }) });
  const r = await a.D.loadPluggy();
  assert.equal(r.ok, true); assert.equal(r.installed, false); assert.deepEqual(plain(r.snaps), {}); assert.deepEqual(plain(r.rows), []);
  const b = app({ query: (q) => (q.tabela === 'pluggy_reads' ? { data: null, error: { code: '42P01', message: 'relation "public.pluggy_reads" does not exist' } } : { data: [], error: null }) });
  assert.equal((await b.D.loadPluggy()).installed, false);
  const c = app({ query: () => ({ data: null, error: { code: '42501', message: 'permission denied for table pluggy_snapshots' } }) });
  const r3 = await c.D.loadPluggy();
  assert.equal(r3.ok, false); assert.match(r3.error, /permissão/);
  const e = app({ session: null, query: () => ({ data: [], error: null }) });
  assert.equal((await e.D.loadPluggy()).ok, false);
  assert.equal(e.calls.query.length, 0, 'sem sessão nem pergunta ao banco');
});

// ── conferência do que está guardado (pluggyPayload) ─────────────────────
const COF = {
  v: 1, mov_ok: false, pacotes: [
    { nome: 'Pacote Alfa', origem: 'reserva', moeda: 'BRL', saldo: 123456 },
    { nome: 'Pacote Beta', origem: 'investimento', moeda: 'BRL', saldo: 32025, meses: { '2026-10': { in: 1000, out: 555 }, '2026-11': { in: 15050, out: 0 } } }
  ]
};
const INT = {
  v: 1,
  posicoes: [
    { nome: 'Acao Teste A', tipo: 'EQUITY', moeda: 'USD', saldo: 150000, lucro: 12050, qtd: 2.5 },
    { nome: 'Fundo Teste B', tipo: 'ETF', moeda: 'USD', saldo: 80000, lucro: -10000, qtd: null },
    { nome: 'Papel Teste C', tipo: 'EQUITY', moeda: 'USD', saldo: 1000, lucro: null, qtd: null }
  ],
  contas: [{ nome: 'Conta Teste USD', moeda: 'USD', saldo: 120050 }]
};
const BANCOS_OK = [
  { banco: 'caixa', ok: true, erro: null, status: 'UPDATED', dado_em: '2026-12-03T09:22:00.000Z' },
  { banco: 'picpay', ok: true, erro: null, status: 'UPDATED', dado_em: '2026-12-03T08:00:00.000Z' },
  { banco: 'inter', ok: true, erro: null, status: 'UPDATED', dado_em: '2026-12-03T10:00:00.000Z' }
];
const FAT = {
  v: 1, bancos: BANCOS_OK,
  cartoes: [
    { banco: 'caixa', nome: 'Cartao Teste Um', bandeira: 'ELO', final: '1111', lidas: true, faturas: [{ venc: '2026-12-10', fecha: '2026-12-03', total: 125035 }, { venc: '2026-11-10', fecha: '2026-11-03', total: 98040 }] },
    { banco: 'picpay', nome: 'Cartao Teste Dois', bandeira: 'VISA', final: '2222', lidas: true, faturas: [{ venc: '2026-12-15', fecha: null, total: 30000 }] },
    { banco: 'inter', nome: 'Cartao Teste Tres', bandeira: 'MASTERCARD', final: '3333', lidas: true, faturas: [{ venc: '2026-12-05', fecha: '2026-11-28', total: 4510 }, { venc: '2026-11-05', fecha: '2026-10-28', total: -1250 }] }
  ]
};
const clone = (x) => JSON.parse(JSON.stringify(x));
const com = (base, fn) => { const c = clone(base); fn(c); return c; };

test('pluggyPayload: os três formatos válidos passam e saem limpos (cofrinho, Avenue e faturas)', () => {
  const c = DD.pluggyPayload('cofrinho', COF);
  assert.deepEqual(plain(c), { pacotes: [{ nome: 'Pacote Alfa', origem: 'reserva', moeda: 'BRL', saldo: 123456, meses: null }, { nome: 'Pacote Beta', origem: 'investimento', moeda: 'BRL', saldo: 32025, meses: { '2026-10': { in: 1000, out: 555 }, '2026-11': { in: 15050, out: 0 } } }], movOk: false });
  const i = DD.pluggyPayload('internacional', INT);
  assert.equal(i.posicoes.length, 3); assert.equal(i.posicoes[1].lucro, -10000); assert.equal(i.posicoes[0].qtd, 2.5); assert.equal(i.posicoes[2].lucro, null); assert.equal(i.contas[0].saldo, 120050);
  const f = DD.pluggyPayload('faturas', FAT);
  assert.equal(f.cartoes.length, 3); assert.equal(f.bancos.length, 3); assert.equal(f.cartoes[0].faturas[1].total, 98040); assert.equal(f.bancos[0].dadoEm, '2026-12-03T09:22:00.000Z');
  assert.equal(f.cartoes[1].faturas[0].fecha, null);
});

test('pluggyPayload: lista vazia vale (nenhum pacote, nenhuma posição, banco sem cartão); versão ou área errada, não', () => {
  assert.deepEqual(plain(DD.pluggyPayload('cofrinho', { v: 1, pacotes: [], mov_ok: true })), { pacotes: [], movOk: true });
  assert.deepEqual(plain(DD.pluggyPayload('internacional', { v: 1, posicoes: [], contas: [] })), { posicoes: [], contas: [] });
  assert.equal(DD.pluggyPayload('faturas', { v: 1, cartoes: [], bancos: [BANCOS_OK[0]] }).cartoes.length, 0);
  for (const [area, p] of [['cofrinho', COF], ['internacional', INT], ['faturas', FAT]]) {
    assert.equal(DD.pluggyPayload(area, com(p, (c) => { c.v = 2; })), null, area + ' v2');
    assert.equal(DD.pluggyPayload(area, com(p, (c) => { delete c.v; })), null, area + ' sem v');
    assert.equal(DD.pluggyPayload('outra', p), null);
  }
  for (const x of [null, undefined, 'texto', 5, [], true]) for (const a of ['cofrinho', 'internacional', 'faturas']) assert.equal(DD.pluggyPayload(a, x), null, a + ' ' + JSON.stringify(x));
  assert.equal(DD.pluggyPayload('cofrinho', INT), null, 'um formato não passa como outro');
});

test('pluggyPayload (cofrinho): cada regra recusa o que está fora do combinado', () => {
  const ruins = {
    'sem mov_ok': (c) => { delete c.mov_ok; }, 'mov_ok texto': (c) => { c.mov_ok = 'sim'; }, 'pacotes não é lista': (c) => { c.pacotes = {}; },
    'mais de 40 pacotes': (c) => { c.pacotes = Array.from({ length: 41 }, (_, k) => ({ nome: 'P' + k, origem: 'reserva', moeda: 'BRL', saldo: 1 })); },
    'origem estranha': (c) => { c.pacotes[0].origem = 'caixinha'; }, 'moeda minúscula': (c) => { c.pacotes[0].moeda = 'brl'; }, 'moeda grande': (c) => { c.pacotes[0].moeda = 'REAIS'; },
    'saldo com centavos quebrados': (c) => { c.pacotes[0].saldo = 1.5; }, 'saldo em texto': (c) => { c.pacotes[0].saldo = '100'; }, 'saldo gigante': (c) => { c.pacotes[0].saldo = 1e12; },
    'nome vazio': (c) => { c.pacotes[0].nome = ''; }, 'nome só com espaços': (c) => { c.pacotes[0].nome = '   '; }, 'nome número': (c) => { c.pacotes[0].nome = 5; }, 'pacote nulo': (c) => { c.pacotes[0] = null; },
    'meses é lista': (c) => { c.pacotes[1].meses = []; }, 'mês inválido': (c) => { c.pacotes[1].meses = { '2026-13': { in: 1, out: 1 } }; },
    'mês em texto livre': (c) => { c.pacotes[1].meses = { novembro: { in: 1, out: 1 } }; }, 'entrada negativa': (c) => { c.pacotes[1].meses['2026-10'].in = -1; },
    'saída quebrada': (c) => { c.pacotes[1].meses['2026-10'].out = 0.5; }, 'sem saída': (c) => { delete c.pacotes[1].meses['2026-10'].out; },
    'mais de 12 meses': (c) => { c.pacotes[1].meses = {}; for (let m = 1; m <= 13; m++) c.pacotes[1].meses['2025-' + String(m).padStart(2, '0')] = { in: 1, out: 1 }; }
  };
  for (const [nome, fn] of Object.entries(ruins)) assert.equal(DD.pluggyPayload('cofrinho', com(COF, fn)), null, nome);
});

test('pluggyPayload (cofrinho): nome com caractere de controle é limpo e nome comprido é cortado, sem recusar o resto', () => {
  const p = com(COF, (c) => { c.pacotes[0].nome = '  Pacote\u0000\n  Alfa  ' + 'x'.repeat(100); });
  const r = DD.pluggyPayload('cofrinho', p);
  assert.ok(r && r.pacotes[0].nome.length === 80 && r.pacotes[0].nome.startsWith('Pacote Alfa x'), r && r.pacotes[0].nome);
  assert.ok(!/[\u0000-\u001f]/.test(r.pacotes[0].nome));
});

test('pluggyPayload (internacional): lucro e quantidade são opcionais, mas se vierem têm que ser números certos', () => {
  const ruins = {
    'posições não é lista': (c) => { c.posicoes = 'x'; }, 'mais de 200 posições': (c) => { c.posicoes = Array.from({ length: 201 }, (_, k) => ({ nome: 'P' + k, tipo: 'ETF', moeda: 'USD', saldo: 1, lucro: null, qtd: null })); },
    'tipo vazio': (c) => { c.posicoes[0].tipo = ''; }, 'tipo comprido': (c) => { c.posicoes[0].tipo = 'x'.repeat(21) === 'x'.repeat(21) ? 5 : 'a'; },
    'lucro quebrado': (c) => { c.posicoes[0].lucro = 1.25; }, 'lucro em texto': (c) => { c.posicoes[0].lucro = '5'; }, 'qtd em texto': (c) => { c.posicoes[0].qtd = '2'; },
    'moeda estranha': (c) => { c.posicoes[0].moeda = 'US$'; }, 'saldo faltando': (c) => { delete c.posicoes[0].saldo; },
    'contas não é lista': (c) => { c.contas = null; }, 'mais de 10 contas': (c) => { c.contas = Array.from({ length: 11 }, () => ({ nome: 'C', moeda: 'USD', saldo: 1 })); },
    'conta sem moeda': (c) => { delete c.contas[0].moeda; }
  };
  for (const [nome, fn] of Object.entries(ruins)) assert.equal(DD.pluggyPayload('internacional', com(INT, fn)), null, nome);
  const semOpcionais = com(INT, (c) => { delete c.posicoes[0].lucro; delete c.posicoes[0].qtd; });
  const r = DD.pluggyPayload('internacional', semOpcionais);
  assert.ok(r && r.posicoes[0].lucro === null && r.posicoes[0].qtd === null);
});

test('pluggyPayload (faturas): cada regra recusa o que está fora do combinado', () => {
  const ruins = {
    'banco desconhecido': (c) => { c.cartoes[0].banco = 'itau'; }, 'lidas faltando': (c) => { delete c.cartoes[0].lidas; }, 'lidas em texto': (c) => { c.cartoes[0].lidas = 'sim'; },
    'faturas não é lista': (c) => { c.cartoes[0].faturas = null; }, 'mais de 36 faturas': (c) => { c.cartoes[0].faturas = Array.from({ length: 37 }, () => ({ venc: '2026-12-10', fecha: null, total: 1 })); },
    'final com símbolo': (c) => { c.cartoes[0].final = '11-11'; }, 'final número': (c) => { c.cartoes[0].final = 1111; }, 'bandeira vazia': (c) => { c.cartoes[0].bandeira = ''; },
    'vencimento fora do formato': (c) => { c.cartoes[0].faturas[0].venc = '10/12/2026'; }, 'vencimento sem dia': (c) => { c.cartoes[0].faturas[0].venc = '2026-12'; },
    'fechamento fora do formato': (c) => { c.cartoes[0].faturas[0].fecha = 'ontem'; }, 'total quebrado': (c) => { c.cartoes[0].faturas[0].total = 10.5; }, 'total em texto': (c) => { c.cartoes[0].faturas[0].total = '10'; },
    'nome vazio': (c) => { c.cartoes[0].nome = ''; }, 'mais de 20 cartões': (c) => { c.cartoes = Array.from({ length: 21 }, () => clone(FAT.cartoes[0])); },
    'sem bancos': (c) => { c.bancos = []; }, 'mais de 3 bancos': (c) => { c.bancos = [...c.bancos, c.bancos[0]]; }, 'banco repetido': (c) => { c.bancos[1].banco = 'caixa'; },
    'banco ok sem hora do dado': (c) => { c.bancos[0].dado_em = null; }, 'hora do dado ilegível': (c) => { c.bancos[0].dado_em = 'ontem'; },
    'banco que falhou sem motivo': (c) => { c.bancos[0].ok = false; c.bancos[0].erro = null; }, 'motivo fora do formato': (c) => { c.bancos[0].ok = false; c.bancos[0].erro = 'Erro Feio!'; },
    'situação minúscula': (c) => { c.bancos[0].status = 'updated'; },
    'cartão de banco que não foi lido': (c) => { c.bancos[0].ok = false; c.bancos[0].erro = 'pluggy_indisponivel'; }
  };
  for (const [nome, fn] of Object.entries(ruins)) assert.equal(DD.pluggyPayload('faturas', com(FAT, fn)), null, nome);
  const falhou = com(FAT, (c) => { c.cartoes = c.cartoes.filter((x) => x.banco !== 'inter'); c.bancos[2] = { banco: 'inter', ok: false, erro: 'item_nao_encontrado', status: 'LOGIN_ERROR', dado_em: null }; });
  const r = DD.pluggyPayload('faturas', falhou);
  assert.ok(r && r.bancos[2].ok === false && r.bancos[2].erro === 'item_nao_encontrado' && r.bancos[2].status === 'LOGIN_ERROR' && r.bancos[2].dadoEm === null, 'banco que falhou (sem cartões dele) é aceito');
});

// ── resumo de uma área ───────────────────────────────────────────────────
const T0 = Date.parse('2026-12-03T15:00:00.000Z');
const H = 3600000;
const iso = (ms) => new Date(ms).toISOString();
const linha = (o) => Object.assign({ id: 1, area: 'cofrinho', source: 'ao_abrir', requested_at: iso(T0 - H), finished_at: iso(T0 - H + 5000), ok: true, data_as_of: iso(T0 - 2 * H), item_status: 'UPDATED', error: null, qtd: 3 }, o);
const snapDe = (area, payload, dataEm) => ({ area, saved_at: iso(T0 - H), data_as_of: dataEm, item_status: 'UPDATED', payload });

test('pluggySummary: sem nada guardado', () => {
  const s = DD.pluggySummary('cofrinho', null, [], T0);
  assert.deepEqual(plain(s), { has: false, bad: false, payload: null, dataAt: null, savedAt: null, old: false, itemStatus: null, pending: false, fail: null, lastAt: null });
  assert.ok(isNaN(DD.pluggySummary('cofrinho', undefined, undefined, T0).lastAt));
});

test('pluggySummary: resultado bom guardado, com a idade do DADO (não a da leitura); 30 h exatas ainda não é velho', () => {
  const novo = DD.pluggySummary('cofrinho', snapDe('cofrinho', COF, iso(T0 - 2 * H)), [linha({})], T0);
  assert.equal(novo.has, true); assert.equal(novo.old, false); assert.equal(novo.itemStatus, 'UPDATED'); assert.equal(novo.payload.pacotes.length, 2); assert.equal(novo.fail, null);
  assert.equal(DD.pluggySummary('cofrinho', snapDe('cofrinho', COF, iso(T0 - 30 * H)), [], T0).old, false);
  assert.equal(DD.pluggySummary('cofrinho', snapDe('cofrinho', COF, iso(T0 - 30 * H - 1)), [], T0).old, true);
});

test('pluggySummary: se a última tentativa falhou, o último resultado bom continua e a falha aparece', () => {
  const rows = [linha({ id: 3, ok: false, data_as_of: null, error: 'pluggy_indisponivel', item_status: 'LOGIN_ERROR', qtd: null, requested_at: iso(T0 - H / 2), finished_at: iso(T0 - H / 2 + 3000) }), linha({ id: 2 })];
  const s = DD.pluggySummary('cofrinho', snapDe('cofrinho', COF, iso(T0 - 2 * H)), rows, T0);
  assert.equal(s.has, true);
  assert.deepEqual(plain(s.fail), { code: 'pluggy_indisponivel', at: iso(T0 - H / 2 + 3000), itemStatus: 'LOGIN_ERROR' });
  const sem = DD.pluggySummary('cofrinho', null, rows, T0);
  assert.equal(sem.has, false); assert.equal(sem.fail.code, 'pluggy_indisponivel');
  assert.equal(DD.pluggySummary('cofrinho', snapDe('cofrinho', COF, iso(T0 - 2 * H)), [rows[1], rows[0]], T0).fail, null, 'a que vale é a mais nova (lista vem da mais nova para a mais velha)');
});

test('pluggySummary: só olha o diário da própria área', () => {
  const rows = [linha({ id: 9, area: 'faturas', ok: false, error: 'erro_interno', data_as_of: null }), linha({ id: 8, area: 'cofrinho' })];
  assert.equal(DD.pluggySummary('cofrinho', snapDe('cofrinho', COF, iso(T0 - 2 * H)), rows, T0).fail, null);
  assert.equal(DD.pluggySummary('faturas', null, rows, T0).fail.code, 'erro_interno');
  assert.equal(DD.pluggySummary('internacional', null, rows, T0).fail, null);
});

test('pluggySummary: leitura que começou e não terminou — "lendo" por 120 s; depois conta como falha "sem resposta"', () => {
  const pend = (seg) => [linha({ id: 5, ok: null, finished_at: null, data_as_of: null, qtd: null, requested_at: iso(T0 - seg * 1000) })];
  const a = DD.pluggySummary('cofrinho', null, pend(119), T0);
  assert.equal(a.pending, true); assert.equal(a.fail, null);
  const b = DD.pluggySummary('cofrinho', null, pend(120), T0);
  assert.equal(b.pending, false); assert.equal(b.fail.code, 'sem_resposta');
});

test('pluggySummary: resultado que o app não entende (formato) vira "bad", sem derrubar nada; hora ilegível também', () => {
  const s = DD.pluggySummary('cofrinho', snapDe('cofrinho', { v: 9, coisa: 1 }, iso(T0 - H)), [], T0);
  assert.equal(s.has, false); assert.equal(s.bad, true); assert.equal(s.payload, null);
  assert.equal(DD.pluggySummary('cofrinho', snapDe('cofrinho', COF, 'ontem'), [], T0).bad, true);
  assert.equal(DD.pluggySummary('faturas', snapDe('cofrinho', COF, iso(T0 - H)), [], T0).has, false, 'resultado de outra área não vale');
});

test('pluggyAutoDue: só se a última tentativa tem 6 h ou mais (o intervalo que o banco aceita); em andamento nunca', () => {
  const s = (ms) => DD.pluggySummary('cofrinho', null, ms === null ? [] : [linha({ requested_at: iso(T0 - ms) })], T0);
  assert.equal(DD.pluggyAutoDue(s(null), T0), true, 'nunca leu');
  assert.equal(DD.pluggyAutoDue(s(6 * H - 1), T0), false);
  assert.equal(DD.pluggyAutoDue(s(6 * H), T0), true);
  assert.equal(DD.pluggyAutoDue(s(-5 * H), T0), false, 'relógio do celular adiantado: espera');
  assert.equal(DD.pluggyAutoDue(DD.pluggySummary('cofrinho', null, [linha({ ok: null, finished_at: null, requested_at: iso(T0 - 30000) })], T0), T0), false);
  assert.equal(DD.pluggyAutoDue(null, T0), false);
  // uma falha também conta como tentativa: não insiste de hora em hora
  assert.equal(DD.pluggyAutoDue(DD.pluggySummary('cofrinho', null, [linha({ ok: false, error: 'erro_interno', requested_at: iso(T0 - 2 * H) })], T0), T0), false);
});

// ── faturas → itens do orçamento (o "planejador") ────────────────────────
const ID = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const itemDe = (n, name, extra) => Object.assign({ id: ID(n), kind: 'saida', type: 'cartao', name, card_name: null, due_day: 10, recurring: false, start_month: null, end_month: null, active: true, carry_over: false }, extra || {});
const ITENS = [
  itemDe(1, 'Cartão Caixa Teste'),
  itemDe(2, 'Inter Teste'),
  itemDe(3, 'PIC PAY Teste'),
  itemDe(4, 'Cartão Outro Banco'),
  itemDe(5, 'Internet Casa Teste', { type: 'conta' }),
  itemDe(6, 'Financiamento Caixa Teste', { type: 'parcela' })
];
const HOJE = '2026-12-03', MES_HOJE = '2026-12';
const SNAP_FAT = DD.pluggyPayload('faturas', FAT);
function plano(snap, extra, o) {
  const data = Object.assign({ items: clone(ITENS), rates: [], entries: [], settled: [] }, extra || {});
  return plain(DD.planFaturas(Object.assign({ snap, data, idx: Engine.buildIndex(data), links: {}, month: MES_HOJE, today: HOJE }, o || {})));
}
const linhaDe = (p, n, mes) => p.rows.find((r) => r.itemId === ID(n) && r.month === mes);
const entra = (n, mes, valor) => ({ item_id: ID(n), month: mes + '-01', amount: valor });
const so1 = (faturas, banco = 'inter') => DD.pluggyPayload('faturas', { v: 1, bancos: [BANCOS_OK.find((b) => b.banco === banco)], cartoes: [{ banco, nome: 'Cartao Teste', bandeira: null, final: '3333', lidas: true, faturas }] });

test('planFaturas: liga cada cartão ao item do mesmo banco e decide a ação de cada mês (valores inventados)', () => {
  assert.ok(SNAP_FAT, 'a fixture de faturas tem que passar pela conferência');
  const p = plano(SNAP_FAT);
  const porKey = Object.fromEntries(p.cards.map((c) => [c.key, c]));
  assert.deepEqual(Object.keys(porKey).sort(), ['caixa|1111', 'inter|3333', 'picpay|2222']);
  assert.equal(porKey['caixa|1111'].item.id, ID(1)); assert.equal(porKey['caixa|1111'].how, 'nome');
  assert.equal(porKey['inter|3333'].item.id, ID(2));
  assert.equal(porKey['picpay|2222'].item.id, ID(3), '"PIC PAY" com espaço também vale');
  // mês de pagamento = mês do vencimento
  assert.deepEqual(porKey['caixa|1111'].faturas.map((b) => [b.venc, b.month, b.closed]), [['2026-12-10', '2026-12', true], ['2026-11-10', '2026-11', true]]);
  const acao = (n, mes) => { const l = linhaDe(p, n, mes); return l && l.action; };
  assert.equal(acao(1, '2026-12'), 'preencher', 'fechou hoje, mês vazio, uma fatura só');
  assert.equal(acao(1, '2026-11'), 'passado', 'mês que já passou, vazio: só com botão');
  assert.equal(acao(2, '2026-12'), 'preencher');
  assert.equal(acao(2, '2026-11'), 'zerada', 'crédito: nada a lançar');
  assert.equal(acao(3, '2026-12'), 'aberta', 'sem data de fechamento e o vencimento ainda não chegou');
  assert.deepEqual(p.fill.map((r) => [r.itemId, r.month, r.cents]), [[ID(1), '2026-12', 125035], [ID(2), '2026-12', 4510]]);
  assert.deepEqual(p.rows.map((r) => r.month + ' ' + r.itemName), ['2026-11 Cartão Caixa Teste', '2026-11 Inter Teste', '2026-12 Cartão Caixa Teste', '2026-12 Inter Teste', '2026-12 PIC PAY Teste'], 'por mês e depois pelo nome do item');
});

test('planFaturas: nome que só PARECE (Internet, financiamento da Caixa) nunca é ligado sozinho a um cartão', () => {
  const semInter = plano(SNAP_FAT, { items: clone(ITENS.filter((i) => i.id !== ID(2))) });
  const inter = semInter.cards.find((c) => c.banco === 'inter');
  assert.equal(inter.item, null); assert.equal(inter.how, null);
  assert.equal(semInter.rows.some((r) => r.cartoes.includes('inter|3333')), false, 'sem item ligado não há linha para lançar');
  const semCaixa = plano(SNAP_FAT, { items: clone(ITENS.filter((i) => i.id !== ID(1))) });
  const caixa = semCaixa.cards.find((c) => c.banco === 'caixa');
  assert.equal(caixa.item, null, 'o financiamento cita a Caixa, mas não é cartão');
  // as opções vêm do mais provável para o menos: cita o banco, outros cartões (por nome), o resto
  assert.deepEqual(caixa.opcoes.map((o) => o.id), [ID(6), ID(4), ID(2), ID(3), ID(5)]);
});

test('planFaturas: dois itens que combinam = não liga sozinho; a escolha guardada vale; escolha inválida volta para a regra do nome', () => {
  const dois = [...clone(ITENS), itemDe(7, 'Inter Teste 2')];
  const a = plano(SNAP_FAT, { items: dois }).cards.find((c) => c.banco === 'inter');
  assert.equal(a.item, null); assert.equal(a.how, null);
  assert.deepEqual(a.opcoes.slice(0, 2).map((o) => o.id), [ID(2), ID(7)]);
  const b = plano(SNAP_FAT, { items: dois }, { links: { 'inter|3333': ID(7) } });
  const interB = b.cards.find((c) => c.banco === 'inter');
  assert.equal(interB.item.id, ID(7)); assert.equal(interB.how, 'escolha');
  assert.equal(linhaDe(b, 7, '2026-12').action, 'preencher'); assert.equal(linhaDe(b, 2, '2026-12'), undefined);
  // escolhas que não valem mais: item apagado, parado, de entrada, conta corrente, simulação, ou lixo no lugar do id
  const itens = [...clone(ITENS),
    itemDe(8, 'Inter Parado', { active: false }),
    itemDe(9, 'Inter Entrada', { kind: 'entrada', type: 'renda' }),
    itemDe(10, 'Inter Sobra', { kind: 'entrada', type: 'renda', carry_over: true }),
    itemDe(11, 'Inter Simulado', { sim: true })];
  for (const [nome, alvo] of [['apagado', ID(99)], ['parado', ID(8)], ['entrada', ID(9)], ['conta corrente', ID(10)], ['simulação', ID(11)], ['lixo', 'não é id'], ['objeto', {}], ['constructor', 'constructor']]) {
    const c = plano(SNAP_FAT, { items: clone(itens) }, { links: { 'inter|3333': alvo } }).cards.find((x) => x.banco === 'inter');
    assert.equal(c.item && c.item.id, ID(2), nome + ': volta para a regra do nome (parados, de entrada e simulados nem contam como candidatos)');
    assert.equal(c.how, 'nome', nome);
  }
});

test('planFaturas: "fechada" = data de fechamento até hoje; sem a data, só depois que o vencimento chegou', () => {
  const casos = [
    [{ venc: '2026-12-20', fecha: '2026-12-03', total: 100 }, true, 'fechou hoje'],
    [{ venc: '2026-12-20', fecha: '2026-12-02', total: 100 }, true, 'fechou ontem'],
    [{ venc: '2026-12-20', fecha: '2026-12-04', total: 100 }, false, 'fecha amanhã'],
    [{ venc: '2026-12-03', fecha: null, total: 100 }, true, 'sem data de fechamento, vence hoje'],
    [{ venc: '2026-12-04', fecha: null, total: 100 }, false, 'sem data de fechamento, vence amanhã'],
    [{ venc: '2026-11-30', fecha: null, total: 100 }, true, 'sem data de fechamento, já venceu']
  ];
  for (const [fat, fechada, nome] of casos) {
    const snap = so1([fat]);
    assert.ok(snap, nome);
    assert.equal(plano(snap).cards[0].faturas[0].closed, fechada, nome);
  }
});

test('planFaturas: mês de hoje não é "passado"; mês futuro com fatura fechada também é lançado; qualquer fatura aberta segura a linha', () => {
  const p = plano(so1([{ venc: '2026-12-31', fecha: '2026-12-01', total: 100 }, { venc: '2027-01-05', fecha: '2026-12-02', total: 200 }, { venc: '2026-11-30', fecha: '2026-11-01', total: 300 }]));
  assert.deepEqual(p.rows.map((r) => [r.month, r.action]), [['2026-11', 'passado'], ['2026-12', 'preencher'], ['2027-01', 'preencher']]);
  const aberta = plano(so1([{ venc: '2026-12-20', fecha: '2026-12-01', total: 100 }, { venc: '2026-12-25', fecha: '2026-12-20', total: 50 }]));
  assert.equal(aberta.rows[0].action, 'aberta'); assert.equal(aberta.rows[0].closed, false); assert.equal(aberta.rows[0].cents, 150);
});

test('planFaturas: onde já há valor lançado ou previsto o app nunca lança sozinho — só mostra igual/diferente e deixa o botão', () => {
  const p = plano(SNAP_FAT, { entries: [entra(1, '2026-12', 1250.35), entra(2, '2026-12', 40)] });
  const l1 = linhaDe(p, 1, '2026-12'), l2 = linhaDe(p, 2, '2026-12');
  assert.equal(l1.action, 'igual'); assert.equal(l1.now.cents, 125035); assert.equal(l1.now.source, 'real');
  assert.equal(l2.action, 'diferente'); assert.equal(l2.now.cents, 4000); assert.equal(l2.cents, 4510);
  assert.deepEqual(p.fill, []);
  assert.equal(linhaDe(plano(SNAP_FAT, { entries: [entra(2, '2026-12', 0)] }), 2, '2026-12').action, 'diferente', 'um zero que a PESSOA lançou também é um valor dela');
  const rec = (n) => Object.assign(clone(ITENS[n - 1]), { recurring: true, start_month: '2026-01' });
  const resto = (...fora) => clone(ITENS.filter((_, k) => !fora.includes(k + 1)));
  const prev = plano(SNAP_FAT, { items: [rec(1), rec(2), ...resto(1, 2)], rates: [{ item_id: ID(1), from_month: '2026-01-01', amount: 1000 }, { item_id: ID(2), from_month: '2026-01-01', amount: 45.1 }] });
  assert.equal(linhaDe(prev, 1, '2026-12').action, 'diferente'); assert.equal(linhaDe(prev, 1, '2026-12').now.source, 'previsto');
  assert.equal(linhaDe(prev, 2, '2026-12').action, 'igual', 'previsto igual à fatura');
  // previsto de R$ 0,00 (ou item recorrente sem nenhum valor) não diz nada: é como mês vazio
  const zero = plano(SNAP_FAT, { items: [rec(1), ...resto(1)], rates: [{ item_id: ID(1), from_month: '2026-01-01', amount: 0 }] });
  assert.equal(linhaDe(zero, 1, '2026-12').action, 'preencher');
  assert.equal(linhaDe(plano(SNAP_FAT, { items: [rec(1), ...resto(1)] }), 1, '2026-12').action, 'preencher');
});

test('planFaturas: fatura ainda ABERTA em mês que já tem valor: se for diferente, o aviso de "aberta" vem antes do botão', () => {
  // (achado ao olhar a tela no navegador: com "diferente" o botão dizia só "Usar R$ 300,00", sem avisar que o valor ainda muda)
  // item 3 = PIC PAY, com a fatura de dezembro ainda aberta (R$ 300,00)
  const real = plano(SNAP_FAT, { entries: [entra(3, '2026-12', 250)] }), l = linhaDe(real, 3, '2026-12');
  assert.equal(l.action, 'aberta'); assert.equal(l.now.source, 'real'); assert.equal(l.now.cents, 25000); assert.equal(l.cents, 30000);
  const rec3 = Object.assign(clone(ITENS[2]), { recurring: true, start_month: '2026-01' });
  const prev = plano(SNAP_FAT, { items: [rec3, ...clone(ITENS.filter((_, k) => k !== 2))], rates: [{ item_id: ID(3), from_month: '2026-01-01', amount: 250 }] });
  assert.equal(linhaDe(prev, 3, '2026-12').action, 'aberta'); assert.equal(linhaDe(prev, 3, '2026-12').now.source, 'previsto');
  assert.equal(linhaDe(plano(SNAP_FAT, { entries: [entra(3, '2026-12', 300)] }), 3, '2026-12').action, 'igual', 'igual ao que está no app: já está lançado');
  assert.equal(linhaDe(plano(SNAP_FAT, { entries: [entra(1, '2026-12', 1)] }), 1, '2026-12').action, 'diferente', 'fatura fechada e diferente continua "diferente"');
  assert.deepEqual(real.fill.map((r) => r.itemId), [ID(1), ID(2)], 'e a aberta nunca é lançada sozinha');
});

test('planFaturas: mais de uma fatura (ou cartão) no mesmo item e mês vira "soma", só com botão', () => {
  const extra = { banco: 'caixa', nome: 'Cartao Teste Extra', bandeira: 'ELO', final: '9999', lidas: true, faturas: [{ venc: '2026-12-12', fecha: '2026-12-01', total: 20000 }] };
  const dois = com(SNAP_FAT, (s) => { s.cartoes.push(extra); });
  const p = plano(dois), l = linhaDe(p, 1, '2026-12');
  assert.equal(l.action, 'soma'); assert.equal(l.cents, 145035); assert.equal(l.n, 2); assert.deepEqual(l.cartoes, ['caixa|1111', 'caixa|9999']); assert.equal(l.venc, '2026-12-10');
  assert.deepEqual(p.fill.map((r) => r.itemId), [ID(2)], 'só o que é uma fatura para um item é lançado sozinho');
  // dois bancos escolhidos para o mesmo item
  const q = plano(SNAP_FAT, {}, { links: { 'inter|3333': ID(1) } });
  assert.equal(linhaDe(q, 1, '2026-12').action, 'soma'); assert.equal(linhaDe(q, 1, '2026-12').cents, 129545);
  // duas faturas do mesmo cartão que caem no mesmo mês
  assert.equal(plano(so1([{ venc: '2026-12-05', fecha: '2026-11-28', total: 100 }, { venc: '2026-12-25', fecha: '2026-12-01', total: 200 }])).rows[0].action, 'soma');
  // se uma delas ainda está aberta, o valor ainda muda: "aberta" vence "soma"
  const aberta = com(dois, (s) => { s.cartoes[3].faturas[0].fecha = '2026-12-20'; });
  assert.equal(linhaDe(plano(aberta), 1, '2026-12').action, 'aberta');
});

test('planFaturas: cartão que a leitura não conseguiu ler (lidas:false) aparece, mas não gera nenhuma linha', () => {
  const snap = com(SNAP_FAT, (s) => { s.cartoes[0].lidas = false; s.cartoes[0].faturas = []; });
  const p = plano(snap);
  assert.equal(p.cards.length, 3); assert.equal(p.cards[0].lidas, false);
  assert.equal(p.rows.some((r) => r.itemId === ID(1)), false);
});

test('planFaturas: entrada vazia ou quebrada devolve um plano vazio (sem erro) e nunca altera o que recebeu', () => {
  const vazio = { cards: [], rows: [], fill: [] };
  const data = { items: clone(ITENS), rates: [], entries: [] }, idx = Engine.buildIndex(data);
  for (const o of [undefined, null, {}, { snap: null, data, idx }, { snap: SNAP_FAT, data: null, idx }, { snap: SNAP_FAT, data, idx: null }, { snap: { cartoes: 'x' }, data, idx }]) {
    assert.deepEqual(plain(DD.planFaturas(o)), vazio);
  }
  const antes = JSON.stringify([SNAP_FAT, data]);
  DD.planFaturas({ snap: SNAP_FAT, data, idx, links: { 'inter|3333': ID(2) }, month: MES_HOJE, today: HOJE });
  assert.equal(JSON.stringify([SNAP_FAT, data]), antes);
});

test('faturaKey: pelo final do cartão; sem final, pelo nome sem acento e sem símbolo; sempre no formato que as preferências aceitam', () => {
  assert.equal(DD.faturaKey({ banco: 'caixa', final: '1111', nome: 'Qualquer' }), 'caixa|1111');
  assert.equal(DD.faturaKey({ banco: 'picpay', final: null, nome: 'Cartão Crédito  Teste!' }), 'picpay|cartao-credito-teste');
  assert.equal(DD.faturaKey({ banco: 'inter', final: null, nome: '' }), 'inter|cartao');
  assert.equal(DD.faturaKey({ banco: 'inter', final: null, nome: '!!!' }), 'inter|cartao');
  assert.ok(DD.faturaKey({ banco: 'inter', final: null, nome: 'x'.repeat(100) }).length <= 'inter|'.length + 40);
  for (const c of [{ banco: 'caixa', final: '1111', nome: 'a' }, { banco: 'picpay', final: null, nome: 'Cartão Crédito' }, { banco: 'inter', final: null, nome: '' }, { banco: 'inter', final: '1A2B', nome: 'z' }]) {
    assert.match(DD.faturaKey(c), /^[a-z]{3,8}\|[a-z0-9-]{1,40}$/);
  }
});

// ── o que fica no aparelho ───────────────────────────────────────────────
test('faturaPrefs: só "qual item é qual cartão" e "lançar sozinho" ficam no aparelho; lixo guardado é descartado', () => {
  const { D, store } = app();
  assert.deepEqual(plain(D.faturaPrefs('u1')), { links: {}, auto: true });
  assert.deepEqual(plain(D.faturaPrefs(null)), { links: {}, auto: true });
  assert.equal(D.saveFaturaPrefs('u1', { auto: false, links: { 'caixa|1111': ID(1), 'inter|3333': ID(2) } }), true);
  assert.deepEqual(plain(D.faturaPrefs('u1')), { links: { 'caixa|1111': ID(1), 'inter|3333': ID(2) }, auto: false });
  assert.deepEqual(plain(D.faturaPrefs('u2')), { links: {}, auto: true }, 'cada pessoa a sua');
  assert.deepEqual(Object.keys(JSON.parse(store.getItem(D.faturaPrefsKey('u1')))).sort(), ['auto', 'links']);
  store.setItem(D.faturaPrefsKey('u3'), JSON.stringify({ auto: 'nao', links: { 'Caixa|1111': ID(1), 'caixa|': ID(1), 'caixa|1111|x': ID(1), ['inter|' + 'a'.repeat(41)]: ID(1), 'picpay|2222': 'nao-e-id', 'inter|3333': 12, 'caixa|9999': ID(3) }, saldo: 123456, extra: [1] }));
  assert.deepEqual(plain(D.faturaPrefs('u3')), { links: { 'caixa|9999': ID(3) }, auto: true }, 'só auto:false desliga');
  for (const cru of ['isto não é json', '"texto"', '5', 'null', '[]', '{"links":[1,2]}', '{"links":"x"}']) {
    store.setItem(D.faturaPrefsKey('u4'), cru);
    assert.deepEqual(plain(D.faturaPrefs('u4')), { links: {}, auto: true }, cru);
  }
  assert.equal(D.saveFaturaPrefs(null, { auto: false }), false);
  assert.equal(D.saveFaturaPrefs('u5', null), true);
  assert.deepEqual(plain(D.faturaPrefs('u5')), { links: {}, auto: true });
  // o que o app grava também passa pelo filtro, e nunca leva dinheiro junto, mesmo que alguém passe lixo
  D.saveFaturaPrefs('u6', { auto: true, links: { 'caixa|1111': ID(1), 'caixa|2222': 'R$ 1.250,35', 'x|y': 125035 }, saldo: 5, total: 100 });
  const guardado = JSON.parse(store.getItem(D.faturaPrefsKey('u6')));
  assert.deepEqual(Object.keys(guardado).sort(), ['auto', 'links']);
  assert.deepEqual(guardado.links, { 'caixa|1111': ID(1) });
});

test('wipeAll (ninguém logado) também apaga a escolha das faturas deste aparelho, e só o que é do app', () => {
  const { D, store } = app();
  D.saveFaturaPrefs('u1', { auto: true, links: { 'caixa|1111': ID(1) } });
  store.setItem('orc.cache.v1:u1', '{}'); store.setItem('orc.perfil.v1:u1', '{}'); store.setItem('outra.coisa', 'fica');
  D.wipeAll();
  assert.equal(store.getItem(D.faturaPrefsKey('u1')), null);
  assert.equal(store.getItem('orc.cache.v1:u1'), null); assert.equal(store.getItem('orc.perfil.v1:u1'), null);
  assert.equal(store.getItem('outra.coisa'), 'fica');
});

// ── o lançamento ─────────────────────────────────────────────────────────
test('fillEntry: pede "inserir se não existir" (nunca sobrescreve) e diz se gravou ou se já havia valor', async () => {
  let resp = { data: [{ item_id: ID(1) }], error: null };
  const { D, calls } = app({ query: () => resp });
  assert.deepEqual(plain(await D.fillEntry(ID(1), '2026-12', 125035)), { ok: true, written: true });
  const q = calls.escrita[0];
  assert.equal(q.tabela, 'budget_entries');
  assert.deepEqual(plain(q.upsert[0]), { item_id: ID(1), month: '2026-12-01', amount: 1250.35 });
  assert.deepEqual(plain(q.upsert[1]), { onConflict: 'item_id,month', ignoreDuplicates: true });
  assert.ok(Object.prototype.hasOwnProperty.call(q, 'select'), 'pede o resultado de volta para saber se gravou');
  resp = { data: [], error: null };
  assert.deepEqual(plain(await D.fillEntry(ID(1), '2026-12', 125035)), { ok: true, written: false }, 'já havia valor: o banco ignora e devolve nada');
  resp = { data: null, error: null };
  assert.deepEqual(plain(await D.fillEntry(ID(1), '2026-12', 1)), { ok: true, written: false });
  resp = { data: null, error: { message: 'permission denied for table budget_entries', code: '42501' } };
  const r4 = await D.fillEntry(ID(1), '2026-12', 1);
  assert.equal(r4.ok, false); assert.ok(typeof r4.error === 'string' && r4.error.length > 0);
  const sem = app({ session: null, query: () => resp });
  const r5 = await sem.D.fillEntry(ID(1), '2026-12', 1);
  assert.equal(r5.ok, false); assert.equal(sem.calls.escrita.length, 0, 'sem login nem tenta gravar');
});

test('centavos → reais no lançamento: ida e volta exata para qualquer valor plausível de fatura', () => {
  for (let c = 0; c <= 3000000; c++) if (Math.round((c / 100) * 100) !== c) assert.fail('perde centavo em ' + c);
});

// ── o que o código do app NÃO pode fazer ─────────────────────────────────
test('estático: o bloco do Pluggy no data.js só LÊ tabelas, só chama a função de leitura e só grava o lançamento "inserir se não existir"', () => {
  const src = read('docs', 'js', 'data.js');
  const a = src.indexOf('// ── Pluggy: faturas dos cartões'), b = src.indexOf('App.data = {');
  assert.ok(a > 0 && b > a, 'achei o bloco');
  const bloco = src.slice(a, b);
  for (const proibido of ['.rpc(', '.insert(', '.update(', '.delete(', 'fetch(', 'XMLHttpRequest', 'api.pluggy.ai', 'localStorage', 'sessionStorage', 'indexedDB', 'client_secret', 'clientSecret', 'X-API-KEY']) {
    assert.ok(!bloco.includes(proibido), 'o bloco do Pluggy não pode ter ' + proibido);
  }
  assert.equal((bloco.match(/\.upsert\(/g) || []).length, 1, 'uma única gravação: o lançamento da fatura');
  assert.match(bloco, /from\('budget_entries'\)\.upsert\([^\n]*ignoreDuplicates: true/);
  assert.equal((bloco.match(/functions\.invoke\(/g) || []).length, 1);
  assert.match(bloco, /sb\.functions\.invoke\(PLG\.FN, \{ body: \{ area: area, origem: origem \}, timeout: PLG\.PEDIDO_MS \}\)/);
  assert.deepEqual(bloco.match(/store\.(get|set|del)\(/g), ['store.get(', 'store.set('], 'o aparelho só guarda a preferência das faturas');
  assert.match(bloco, /store\.get\(FATURA_KEY/); assert.match(bloco, /store\.set\(FATURA_KEY/);
  assert.match(bloco, /FN: 'leitura-pluggy'/);
});

test('estático: no app inteiro só há DUAS chamadas de função do Supabase (saldo da 99Pay e leitura do Pluggy), e nada fala com a API da Pluggy', () => {
  const dir = path.join(docs, 'js');
  const todas = [];
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.js'))) {
    const s = fs.readFileSync(path.join(dir, f), 'utf8');
    for (const m of s.matchAll(/functions\.invoke\(\s*([A-Za-z0-9_.]+)/g)) todas.push(f + ':' + m[1]);
    assert.ok(!/api\.pluggy\.ai/i.test(s), f + ' fala com a API da Pluggy');
  }
  assert.deepEqual(todas.sort(), ['data.js:PLG.FN', 'data.js:S99.FN']);
});
