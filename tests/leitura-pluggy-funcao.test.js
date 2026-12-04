'use strict';
// Testa a Edge Function "leitura-pluggy" SEM rede: a Pluggy e o banco são simulados, e TODOS os dados abaixo
// são inventados. O que se prova aqui:
//  • a Pluggy só é chamada DEPOIS que o banco autoriza (admin + limites da área);
//  • para a Pluggy só saem chamadas de LEITURA; nada de PATCH, pagamento, Pix, transferência;
//  • as chaves de cada lado nunca vão para o outro; nada de chave, ID, nome, CPF, descrição de movimento
//    nem valor nos logs; só totais por mês (nunca linha a linha) chegam ao banco;
//  • cada erro da Pluggy vira um código curto que o banco aceita guardar;
//  • um banco com problema não derruba os outros (faturas), e "o banco não liberou" nunca vira "sem fatura".
// (O teste real contra o Supabase e a Pluggy só dá para fazer depois de publicar a função.)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ARQ = path.join(__dirname, '..', 'supabase', 'functions', 'leitura-pluggy', 'index.ts');
const FONTE = fs.readFileSync(ARQ, 'utf8');
// O Node precisa entender TypeScript (a partir da 22.18 já vem ligado). Se não entender, só os testes de texto rodam.
const TEM_TS = Boolean(process.features && process.features.typescript);
const f = TEM_TS ? test : test.skip;

let F = null;
test.before(async () => { if (TEM_TS) F = await import(pathToFileURL(ARQ).href); });

const APP = 'https://planejamento-pessoal.github.io';
const SB = 'https://abcdefghijklmnopqrst.supabase.co';
const PLUGGY = 'https://api.pluggy.ai';
const ITEM_99 = '11111111-2222-3333-4444-555555555555';
const ITEM_AVE = '22222222-3333-4444-5555-666666666666';
const ITEM_CX = 'aaaaaaaa-0001-4000-8000-000000000001';
const ITEM_PP = 'aaaaaaaa-0002-4000-8000-000000000002';
const ITEM_IN = 'aaaaaaaa-0003-4000-8000-000000000003';
const CONTA_99 = 'bbbbbbbb-0001-4000-8000-000000000001';
const CONTA_AVE = 'bbbbbbbb-0002-4000-8000-000000000002';
const CARTAO_CX1 = 'cccccccc-0001-4000-8000-000000000001';
const CARTAO_PP1 = 'cccccccc-0002-4000-8000-000000000002';
const CARTAO_IN1 = 'cccccccc-0003-4000-8000-000000000003';
const CARTAO_IN2 = 'cccccccc-0004-4000-8000-000000000004';
const INV1 = 'dddddddd-0001-4000-8000-000000000001';
const INV2 = 'dddddddd-0002-4000-8000-000000000002';
const INV3 = 'dddddddd-0003-4000-8000-000000000003';
const IDS_DA_PLUGGY = [ITEM_99, ITEM_AVE, ITEM_CX, ITEM_PP, ITEM_IN, CONTA_99, CONTA_AVE, CARTAO_CX1, CARTAO_PP1, CARTAO_IN1, CARTAO_IN2, INV1, INV2, INV3];
const b64u = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const JWT = `${b64u({ alg: 'HS256', typ: 'JWT' })}.${b64u({ sub: 'pessoa-logada', role: 'authenticated' })}.assinatura_do_login_da_pessoa`;
const APIKEY = 'sb_publishable_TesteLocal0123456789abcdefXYZ';
const CHAVE_PLUGGY = 'chave-temporaria-da-pluggy-0987654321';
const SEGREDO_ID = 'cid-SEGREDO-id-0123456789';
const SEGREDO_SENHA = 'csecret-SEGREDO-senha-9876543210';
const NOME_TITULAR = 'FULANO DE TAL DA SILVA';
const CPF = '123.456.789-00';
const NUMERO_CONTA = '0001/12345-0';
const DESCRICAO_SECRETA = 'APLICACAO-DESCRICAO-SECRETA-777';
const ENV = {
  PLUGGY_CLIENT_ID: SEGREDO_ID, PLUGGY_CLIENT_SECRET: SEGREDO_SENHA, PLUGGY_ITEM_ID: ITEM_99, PLUGGY_ITEM_AVENUE: ITEM_AVE,
  PLUGGY_ITEM_CAIXA: ITEM_CX, PLUGGY_ITEM_PICPAY: ITEM_PP, PLUGGY_ITEM_INTER: ITEM_IN, APP_ORIGIN: APP, SUPABASE_URL: SB
};
const AGORA = new Date('2026-11-14T12:00:00Z');
const ULTIMA = '2026-11-14T09:22:00.000Z';
const codigosVistos = new Set();

const resp = (status, corpo) => new Response(status === 204 || corpo === undefined ? null : JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json' } });
const lista = (...itens) => ({ status: 200, corpo: { page: 1, total: itens.length, totalPages: 1, results: itens } });
const itemOk = (extra = {}) => ({ status: 200, corpo: { id: 'x', status: 'UPDATED', executionStatus: 'SUCCESS', lastUpdatedAt: ULTIMA, connector: { name: 'MeuPluggy' }, ...extra } });

// ── Dados de mentira ─────────────────────────────────────────────────────
const reserva = (name, ...valores) => ({ name, identification: 'id-' + name, availableAmounts: valores.map((v) => (typeof v === 'object' ? v : { amount: v, currencyCode: 'BRL' })) });
const conta99 = (reservas, extra = {}) => ({
  id: CONTA_99, type: 'BANK', subtype: 'CHECKING_ACCOUNT', name: 'Conta 99Pay', number: NUMERO_CONTA, owner: NOME_TITULAR, taxNumber: CPF,
  balance: 5814, currencyCode: 'BRL', bankData: { transferNumber: NUMERO_CONTA, hasReservedBalance: Boolean(reservas && reservas.length), reservedBalances: reservas }, ...extra
});
const RESERVAS = [reserva('Pacote Alfa', 1234.56), reserva('Pacote Beta', 300, 20.25), reserva('Pacote Gama', 10)];
const invest = (id, name, balance, extra = {}) => ({ id, itemId: ITEM_99, type: 'FIXED_INCOME', subtype: 'CDB', name, balance, currencyCode: 'BRL', date: '2026-11-13T00:00:00.000Z', status: 'ACTIVE', ...extra });
const mov = (type, amount, date, extra = {}) => ({ id: 'm-' + Math.random(), type, amount, date, tradeDate: date, description: DESCRICAO_SECRETA, ...extra });
const TRANSACOES_INV1 = [
  mov('BUY', 100, '2026-11-03T00:00:00.000Z', { movementType: 'CREDIT' }),
  mov('BUY', 50.5, '2026-11-10T00:00:00.000Z', { tradeDate: '2026-11-11T00:00:00.000Z' }),
  mov('SELL', 20, '2026-11-12T00:00:00.000Z', { movementType: 'DEBIT' }),
  mov('INTEREST', 3.2, '2026-11-13T00:00:00.000Z', { movementType: 'DEBIT' }),
  mov('TAX', 0.5, '2026-11-13T00:00:00.000Z'),
  mov('TRANSFER', 10, '2026-10-30T00:00:00', { movementType: 'CREDIT' }),
  mov('TRANSFER', 5.55, '2026-10-02', { movementType: 'DEBIT' }),
  mov('TRANSFER', null, '2026-10-02', { movementType: 'CREDIT', netAmount: null }),
  mov('BUY', 77, '2026-06-01T00:00:00Z'),
  mov('BUY', 88, '2026-05-31T23:59:59Z'),
  mov('BUY', 99, 'lixo'),
  mov('TRANSFER', 9, '2026-11-01', { movementType: null }),
  mov('BUY', 'x', '2026-09-15', { netAmount: 12.34 })
];
const MESES_INV1 = {
  '2026-06': { in: 7700, out: 0 }, '2026-09': { in: 1234, out: 0 },
  '2026-10': { in: 1000, out: 555 }, '2026-11': { in: 15050, out: 2000 }
};
const contaAvenue = (extra = {}) => ({ id: CONTA_AVE, type: 'BANK', subtype: 'CHECKING_ACCOUNT', name: 'Conta Teste USD', number: NUMERO_CONTA, owner: NOME_TITULAR, taxNumber: CPF, balance: 1200.5, currencyCode: 'USD', ...extra });
const posicao = (name, balance, extra = {}) => ({ id: 'p-' + name, itemId: ITEM_AVE, type: 'EQUITY', subtype: 'STOCK', name, balance, currencyCode: 'USD', date: '2026-11-13T00:00:00.000Z', status: 'ACTIVE', ...extra });
const cartao = (id, itemId, numero, nome, extra = {}) => ({
  id, itemId, type: 'CREDIT', subtype: 'CREDIT_CARD', number: numero, name: nome, marketingName: nome.toUpperCase() + ' PLATINUM', balance: 999.99,
  taxNumber: CPF, owner: NOME_TITULAR, currencyCode: 'BRL',
  creditData: { level: 'PLATINUM', brand: 'Mastercard', balanceCloseDate: '2026-11-03', balanceDueDate: '2026-11-10', creditLimit: 5000, availableCreditLimit: 3000 }, ...extra
});
const fatura = (dueDate, totalAmount, extra = {}) => ({
  id: 'f-' + Math.random(), dueDate, billClosingDate: null, totalAmount, totalAmountCurrencyCode: 'BRL', minimumPaymentAmount: 10,
  allowsInstallments: true, financeCharges: [], payments: [], ...extra
});

function padrao() {
  return {
    start: { status: 200, corpo: { permitido: true, id: 7 } },
    finish: { status: 204 },
    auth: { status: 200, corpo: { apiKey: CHAVE_PLUGGY } },
    itens: {
      [ITEM_99]: itemOk(), [ITEM_AVE]: itemOk(),
      [ITEM_CX]: itemOk({ lastUpdatedAt: '2026-11-14T09:22:00.000Z' }),
      [ITEM_PP]: itemOk({ lastUpdatedAt: '2026-11-14T08:00:00.000Z' }),
      [ITEM_IN]: itemOk({ lastUpdatedAt: '2026-11-14T10:00:00.000Z' })
    },
    contas: {
      [ITEM_99 + ':BANK']: lista(conta99(RESERVAS)),
      [ITEM_AVE + ':']: lista(contaAvenue()),
      [ITEM_CX + ':CREDIT']: lista(cartao(CARTAO_CX1, ITEM_CX, 'xxxx8670', 'Cartao Teste Um')),
      [ITEM_PP + ':CREDIT']: lista(cartao(CARTAO_PP1, ITEM_PP, 'xxxx1111', 'Cartao Teste Dois', { creditData: { brand: 'VISA' } })),
      [ITEM_IN + ':CREDIT']: lista(cartao(CARTAO_IN1, ITEM_IN, 'xxxx2222', 'Cartao Teste Tres'), cartao(CARTAO_IN2, ITEM_IN, '5555 5555 5555 3333', 'Cartao Teste Quatro', { creditData: {} }))
    },
    invest: {
      [ITEM_99]: lista(),
      [ITEM_AVE]: lista(posicao('Acao Teste A', 1500, { quantity: 2.5, amountProfit: 120.5 }), posicao('Fundo Teste B', 800, { type: 'ETF', amountOriginal: 900, amountProfit: null, quantity: null }), posicao('Papel Teste C', 10, { amountOriginal: null, amountProfit: null }))
    },
    mov: { [INV1]: lista(...TRANSACOES_INV1), [INV2]: lista(), [INV3]: lista() },
    faturas: {
      [CARTAO_CX1]: lista(fatura('2026-11-10T00:00:00.000Z', 980.4, { billClosingDate: '2026-11-03T00:00:00.000Z' }), fatura('2026-12-10T00:00:00', 1250.35, { billClosingDate: '2026-12-03T00:00:00' })),
      [CARTAO_PP1]: lista(fatura('2026-12-15', 300)),
      [CARTAO_IN1]: lista(fatura('2026-12-05T00:00:00.000Z', 45.1, { billClosingDate: '2026-11-28' }), fatura('2026-11-05T00:00:00.000Z', -12.5)),
      [CARTAO_IN2]: lista()
    }
  };
}

// Mundo simulado: registra tudo que a função tenta enviar e responde conforme "conf".
function mundo(opc = {}) {
  const chamadas = [];
  let areaAtual = null;
  const base = padrao();
  const conf = { ...base };
  for (const [k, v] of Object.entries(opc)) conf[k] = (['itens', 'contas', 'invest', 'mov', 'faturas'].includes(k)) ? { ...base[k], ...v } : v;
  const responde = (c) => {
    if (c instanceof Error) throw c;
    if (typeof c === 'function') return c();
    return resp(c.status, c.corpo);
  };
  const fetch = async (url, init = {}) => {
    const u = new URL(url);
    chamadas.push({
      host: u.origin, caminho: u.pathname, consulta: Object.fromEntries(u.searchParams), metodo: init.method,
      cab: init.headers || {}, corpo: init.body ? JSON.parse(init.body) : undefined, cru: JSON.stringify({ url, init: { ...init, signal: undefined } })
    });
    if (u.origin === PLUGGY) {
      let m;
      if (u.pathname === '/auth' && init.method === 'POST') return responde(conf.auth);
      if (init.method === 'GET') {
        if ((m = /^\/items\/([0-9a-f-]{36})$/.exec(u.pathname))) return responde(conf.itens[m[1]] || { status: 404 });
        if (u.pathname === '/accounts') return responde(conf.contas[u.searchParams.get('itemId') + ':' + (u.searchParams.get('type') || '')] || { status: 404 });
        if (u.pathname === '/investments') return responde(conf.invest[u.searchParams.get('itemId')] || { status: 404 });
        if ((m = /^\/investments\/([0-9a-f-]{36})\/transactions$/.exec(u.pathname))) return responde(conf.mov[m[1]] || { status: 404 });
        if (u.pathname === '/bills') return responde(conf.faturas[u.searchParams.get('accountId')] || { status: 404 });
      }
      throw new Error('a função tentou uma chamada que não deveria: ' + init.method + ' ' + u.pathname);
    }
    if (u.origin === SB && u.pathname === '/rest/v1/rpc/pluggy_start_read') { areaAtual = JSON.parse(init.body).p_area; return responde(conf.start); }
    if (u.origin === SB && u.pathname === '/rest/v1/rpc/pluggy_finish_read') {
      // Só para conferência manual: DUMP_FINISH=arquivo grava (uma linha por leitura) o que seria enviado ao banco,
      // para rodar contra pluggy_payload_ok / pluggy_finish_read num Postgres de teste. Não é usado nos testes.
      if (process.env.DUMP_FINISH) fs.appendFileSync(process.env.DUMP_FINISH, JSON.stringify({ area: areaAtual, ...JSON.parse(init.body) }) + '\n');
      return responde(conf.finish);
    }
    throw new Error('a função tentou falar com um lugar que não deveria: ' + init.method + ' ' + url);
  };
  const daPluggy = () => chamadas.filter((c) => c.host === PLUGGY);
  const doBanco = () => chamadas.filter((c) => c.host === SB);
  const fechamentos = () => chamadas.filter((c) => c.caminho === '/rest/v1/rpc/pluggy_finish_read');
  const aberturas = () => chamadas.filter((c) => c.caminho === '/rest/v1/rpc/pluggy_start_read');
  const rotulos = () => daPluggy().map((c) => c.metodo + ' ' + c.caminho);
  return { chamadas, fetch, conf, daPluggy, doBanco, fechamentos, aberturas, rotulos };
}

async function chamar(m, o = {}) {
  const metodo = o.metodo || 'POST';
  const cab = { ...(o.semContentType ? {} : { 'content-type': 'application/json' }) };
  if (o.origin !== null) cab.origin = o.origin || APP;
  if (o.jwt !== null) cab.authorization = o.authorization || 'Bearer ' + (o.jwt || JWT);
  if (o.apikey !== null) cab.apikey = o.apikey || APIKEY;
  Object.assign(cab, o.cab || {});
  const req = new Request(SB + '/functions/v1/leitura-pluggy', {
    method: metodo, headers: cab,
    body: metodo === 'GET' || metodo === 'OPTIONS' || metodo === 'HEAD' ? undefined : (o.corpo !== undefined ? o.corpo : JSON.stringify({ origem: o.origem || 'manual', area: o.area || 'cofrinho' }))
  });
  const env = { ...ENV, ...(o.env || {}) };
  for (const k of Object.keys(env)) if (env[k] === undefined) delete env[k];
  const logs = [];
  const orig = console.log;
  console.log = (...a) => { logs.push(a.map(String).join(' ')); };
  let r;
  try {
    r = await F.handle(req, { get: (n) => env[n] }, {
      fetch: m.fetch, agora: o.agora || (() => AGORA), tempoLimiteMs: o.tempoLimiteMs || 500, ...(o.relogio ? { relogio: o.relogio } : {}), ...(o.prazoMs ? { prazoMs: o.prazoMs } : {})
    });
  } finally { console.log = orig; }
  const texto = await r.text();
  const corpo = texto ? JSON.parse(texto) : null;
  if (corpo && corpo.codigo) codigosVistos.add(corpo.codigo);
  return { status: r.status, h: r.headers, corpo, texto, logs: logs.join('\n') };
}
const ler = (m, area, o = {}) => chamar(m, { area, ...o });
const final = (m) => m.fechamentos()[0].corpo;

// ── O caminho feliz de cada área ─────────────────────────────────────────
f('cofrinho: o banco autoriza, a Pluggy é lida (item, contas, investimentos) e o banco grava, nessa ordem', async () => {
  const m = mundo();
  const r = await ler(m, 'cofrinho');
  assert.equal(r.status, 200);
  const seq = m.chamadas.map((c) => `${c.metodo} ${c.host === SB ? 'BANCO' : 'PLUGGY'}${c.caminho}`);
  assert.deepEqual(seq, [
    'POST BANCO/rest/v1/rpc/pluggy_start_read',
    'POST PLUGGY/auth',
    `GET PLUGGY/items/${ITEM_99}`,
    'GET PLUGGY/accounts',
    'GET PLUGGY/investments',
    'POST BANCO/rest/v1/rpc/pluggy_finish_read'
  ]);
  assert.deepEqual(m.chamadas[0].corpo, { p_area: 'cofrinho', p_source: 'manual' });
  assert.deepEqual(m.chamadas[3].consulta, { itemId: ITEM_99, type: 'BANK', pageSize: '500' });
  assert.deepEqual(m.chamadas[4].consulta, { itemId: ITEM_99, pageSize: '500' });
  const diag = { contas: 1, reservas: 3, invest: 0, descartados: 0, duplicados: 0, mov_ok: 0, mov_falhou: 0, invest_indisponivel: 0 };
  assert.deepEqual(final(m), {
    p_id: 7, p_ok: true, p_data_as_of: ULTIMA, p_item_status: 'UPDATED', p_qtd: 3, p_diag: diag,
    p_payload: {
      v: 1, mov_ok: true,
      pacotes: [
        { nome: 'Pacote Alfa', origem: 'reserva', moeda: 'BRL', saldo: 123456 },
        { nome: 'Pacote Beta', origem: 'reserva', moeda: 'BRL', saldo: 32025 },
        { nome: 'Pacote Gama', origem: 'reserva', moeda: 'BRL', saldo: 1000 }
      ]
    }
  });
  assert.deepEqual(r.corpo, { ok: true, id: 7, area: 'cofrinho', qtd: 3, dado_em: ULTIMA, item_status: 'UPDATED', diag });
});

f('"ao_abrir" também é repassada ao banco, junto com a área', async () => {
  for (const area of ['cofrinho', 'internacional', 'faturas']) {
    const m = mundo();
    assert.equal((await ler(m, area, { origem: 'ao_abrir' })).corpo.ok, true, area);
    assert.deepEqual(m.aberturas()[0].corpo, { p_area: area, p_source: 'ao_abrir' });
  }
});

f('cofrinho com investimentos: movimentos viram só totais por mês; rendimento, imposto e resgate total ficam de fora; pacote repetido conta uma vez', async () => {
  const m = mundo({
    invest: {
      [ITEM_99]: lista(
        invest(INV1, 'Pacote Delta', 500.1),
        invest(INV2, 'Pacote Velho', 0, { status: 'TOTAL_WITHDRAWAL' }),
        invest(INV3, '  pacote   ALFA ', 1235.01)
      )
    }
  });
  const r = await ler(m, 'cofrinho');
  assert.equal(r.corpo.ok, true);
  const p = final(m).p_payload;
  assert.equal(p.mov_ok, true);
  // "Pacote Alfa" veio nas duas listas: fica o investimento (que tem movimentos), sem repetir a reserva
  assert.deepEqual(p.pacotes.map((x) => [x.nome, x.origem, x.saldo]), [
    ['Pacote Beta', 'reserva', 32025], ['Pacote Gama', 'reserva', 1000], ['Pacote Delta', 'investimento', 50010], ['pacote ALFA', 'investimento', 123501]
  ]);
  assert.deepEqual(p.pacotes[2].meses, MESES_INV1);
  assert.deepEqual(p.pacotes[3].meses, {});
  assert.equal(final(m).p_qtd, 4);
  assert.deepEqual(final(m).p_diag, { contas: 1, reservas: 3, invest: 2, descartados: 0, duplicados: 1, mov_ok: 2, mov_falhou: 0, invest_indisponivel: 0, mov_ignorados: 3, mov_sem_valor: 1, mov_sem_data: 1 });
  // o movimento é pedido por investimento, só desde o começo da janela de 6 meses, e o INV2 (resgatado) nem é consultado
  const trs = m.daPluggy().filter((c) => c.caminho.endsWith('/transactions'));
  assert.deepEqual(trs.map((c) => c.caminho), [`/investments/${INV1}/transactions`, `/investments/${INV3}/transactions`]);
  for (const c of trs) assert.deepEqual(c.consulta, { from: '2026-06-01', pageSize: '500' });
});

f('o texto dos movimentos NUNCA sai da função: só totais chegam ao banco, e nada vai ao log', async () => {
  const m = mundo({ invest: { [ITEM_99]: lista(invest(INV1, 'Pacote Delta', 500.1)) } });
  const r = await ler(m, 'cofrinho');
  assert.equal(r.corpo.ok, true);
  const enviado = JSON.stringify(final(m));
  assert.ok(!enviado.includes(DESCRICAO_SECRETA));
  assert.ok(!r.logs.includes(DESCRICAO_SECRETA));
  assert.ok(!r.texto.includes(DESCRICAO_SECRETA));
  assert.ok(!enviado.includes('m-0.'), 'o ID de um movimento saiu da função');
});

f('cofrinho: os movimentos só valem se TODOS foram lidos (mov_ok); o investimento que falha fica sem "meses", e o que leu mantém os dele', async () => {
  const dois = lista(invest(INV1, 'Pacote Delta', 500.1), invest(INV2, 'Pacote Eps', 20));
  const pac = (m, nome) => final(m).p_payload.pacotes.find((p) => p.nome === nome);
  // 404/403 em um investimento: segue para o outro (as 3 reservas padrão vêm antes e nunca têm "meses")
  let m = mundo({ invest: { [ITEM_99]: dois }, mov: { [INV1]: { status: 404 }, [INV2]: lista(mov('BUY', 5, '2026-11-02')) } });
  let r = await ler(m, 'cofrinho');
  assert.equal(r.corpo.ok, true);
  assert.equal(final(m).p_payload.mov_ok, false);
  assert.equal(final(m).p_payload.pacotes.length, 5);
  assert.equal(pac(m, 'Pacote Delta').meses, undefined);
  assert.deepEqual(pac(m, 'Pacote Eps').meses, { '2026-11': { in: 500, out: 0 } });
  assert.equal(pac(m, 'Pacote Alfa').meses, undefined);
  assert.equal(m.daPluggy().filter((c) => c.caminho.endsWith('/transactions')).length, 2);
  assert.equal(final(m).p_diag.mov_ok, 1); assert.equal(final(m).p_diag.mov_falhou, 1);
  // 429, 5xx ou rede caída: para de insistir (a Pluggy está sobrecarregada) e nenhum pacote leva "meses"
  for (const falha of [{ status: 429 }, { status: 503 }, new Error('rede')]) {
    m = mundo({ invest: { [ITEM_99]: dois }, mov: { [INV1]: falha } });
    r = await ler(m, 'cofrinho');
    assert.equal(r.corpo.ok, true, String(falha.status));
    assert.equal(final(m).p_payload.mov_ok, false);
    assert.ok(final(m).p_payload.pacotes.every((p) => p.meses === undefined));
    assert.equal(m.daPluggy().filter((c) => c.caminho.endsWith('/transactions')).length, 1, 'insistiu depois de erro de sobrecarga');
    assert.deepEqual(final(m).p_diag.mov_falhou, 2);
  }
  // resposta incompleta (várias páginas) ou torta também não vale
  for (const corpo of [{ status: 200, corpo: { total: 9, results: [mov('BUY', 5, '2026-11-02')] } }, { status: 200, corpo: { results: 'x' } }]) {
    m = mundo({ invest: { [ITEM_99]: lista(invest(INV1, 'Pacote Delta', 500.1)) }, mov: { [INV1]: corpo } });
    await ler(m, 'cofrinho');
    assert.equal(final(m).p_payload.mov_ok, false);
    assert.equal(pac(m, 'Pacote Delta').meses, undefined);
  }
});

f('cofrinho: investimento com ID que não é UUID não tem movimento consultado; passando de 20, só 20 são consultados', async () => {
  let m = mundo({ invest: { [ITEM_99]: lista(invest('nao-e-uuid', 'Pacote Delta', 5)) } });
  await ler(m, 'cofrinho');
  assert.equal(m.daPluggy().filter((c) => c.caminho.endsWith('/transactions')).length, 0);
  assert.equal(final(m).p_payload.mov_ok, false);
  const ids = Array.from({ length: 22 }, (_, i) => 'eeeeeeee-0000-4000-8000-' + String(i).padStart(12, '0'));
  m = mundo({ invest: { [ITEM_99]: lista(...ids.map((id, i) => invest(id, 'Pacote ' + i, i + 1))) }, mov: Object.fromEntries(ids.map((id) => [id, lista()])) });
  await ler(m, 'cofrinho');
  assert.equal(m.daPluggy().filter((c) => c.caminho.endsWith('/transactions')).length, 20);
  assert.equal(final(m).p_payload.mov_ok, false);
  assert.equal(final(m).p_payload.pacotes.filter((p) => p.meses).length, 20);
});

f('cofrinho: sem permissão para investimentos (400/403/404), valem as reservas; erro de verdade (429/5xx) derruba a leitura', async () => {
  for (const st of [400, 403, 404]) {
    const m = mundo({ invest: { [ITEM_99]: { status: st } } });
    const r = await ler(m, 'cofrinho');
    assert.equal(r.corpo.ok, true, String(st));
    assert.equal(final(m).p_diag.invest_indisponivel, 1);
    assert.equal(final(m).p_payload.pacotes.length, 3);
    assert.equal(final(m).p_payload.mov_ok, true, 'sem investimentos, não há movimento a ler');
  }
  for (const [st, codigo] of [[429, 'pluggy_limite'], [500, 'pluggy_indisponivel'], [401, 'pluggy_login_recusado'], [418, 'pluggy_resposta_inesperada']]) {
    const m = mundo({ invest: { [ITEM_99]: { status: st } } });
    const r = await ler(m, 'cofrinho');
    assert.equal(r.corpo.codigo, codigo, String(st));
    assert.equal(final(m).p_ok, false);
    assert.deepEqual(final(m).p_diag, { etapa: 'invest', http: st });
  }
});

f('cofrinho: nomes são limpos (controle, espaços, tamanho, emoji cortado); reservas sem nome, sem valor ou em moedas misturadas são tratadas', async () => {
  const emoji = '😀';
  const m = mundo({
    contas: {
      [ITEM_99 + ':BANK']: lista(conta99([
        reserva('  Viagem \n\t  de   ferias\u0000 ', 100),
        reserva('A'.repeat(79) + emoji, 1),
        reserva('', 5), { identification: 'sem-nome', availableAmounts: [{ amount: 9, currencyCode: 'BRL' }] },
        reserva('Sem valor'), reserva('Valor torto', { amount: 'x', currencyCode: 'BRL' }),
        reserva('Mistura', { amount: 10, currencyCode: 'BRL' }, { amount: 99, currencyCode: 'USD' }, { amount: 5.5, currencyCode: 'brl' }),
        reserva('Absurdo', 1e12), reserva('Moeda ruim', { amount: 1, currencyCode: 'REAIS' }),
        { name: 'Lista que não é lista', availableAmounts: 'x' }
      ]), conta99(undefined, { id: 'outra' }), { type: 'BANK', name: 'sem reservedBalances' }, null)
    }
  });
  const r = await ler(m, 'cofrinho');
  assert.equal(r.corpo.ok, true);
  const p = final(m).p_payload.pacotes;
  assert.deepEqual(p.map((x) => [x.nome, x.saldo, x.moeda]), [
    ['Viagem de ferias', 10000, 'BRL'],
    ['A'.repeat(79), 100, 'BRL'],
    ['Mistura', 1550, 'BRL']
  ], 'o emoji cortado ao meio não pode ficar como lixo; moeda diferente não é somada');
  for (const x of p) assert.ok(x.nome.length >= 1 && x.nome.length <= 80);
  assert.ok(!JSON.stringify(final(m)).includes('\\u0000'));
  assert.equal(final(m).p_diag.descartados, 7, 'sem nome (2), sem valor (3: vazio, torto, absurdo), moeda inválida e lista que não é lista');
});

f('cofrinho: se a Pluggy não mostra nenhuma reserva nem investimento, a leitura vale e o app mostra "nenhum pacote" (com os números do diagnóstico)', async () => {
  const m = mundo({ contas: { [ITEM_99 + ':BANK']: lista(conta99([])) } });
  const r = await ler(m, 'cofrinho');
  assert.equal(r.corpo.ok, true);
  assert.equal(r.corpo.qtd, 0);
  assert.deepEqual(final(m).p_payload, { v: 1, pacotes: [], mov_ok: true });
  assert.deepEqual(final(m).p_diag, { contas: 1, reservas: 0, invest: 0, descartados: 0, duplicados: 0, mov_ok: 0, mov_falhou: 0, invest_indisponivel: 0 });
});

f('internacional: contas e posições vêm na moeda de origem, com lucro (informado, ou saldo menos o investido), quantidade e tipo', async () => {
  const m = mundo();
  const r = await ler(m, 'internacional');
  assert.equal(r.corpo.ok, true);
  const seq = m.chamadas.map((c) => `${c.metodo} ${c.host === SB ? 'BANCO' : 'PLUGGY'}${c.caminho}`);
  assert.deepEqual(seq, [
    'POST BANCO/rest/v1/rpc/pluggy_start_read', 'POST PLUGGY/auth', `GET PLUGGY/items/${ITEM_AVE}`,
    'GET PLUGGY/accounts', 'GET PLUGGY/investments', 'POST BANCO/rest/v1/rpc/pluggy_finish_read'
  ]);
  assert.deepEqual(m.chamadas[3].consulta, { itemId: ITEM_AVE, pageSize: '500' });
  assert.deepEqual(final(m).p_payload, {
    v: 1,
    contas: [{ nome: 'Conta Teste USD', moeda: 'USD', saldo: 120050 }],
    posicoes: [
      { nome: 'Acao Teste A', tipo: 'EQUITY', moeda: 'USD', saldo: 150000, lucro: 12050, qtd: 2.5 },
      { nome: 'Fundo Teste B', tipo: 'ETF', moeda: 'USD', saldo: 80000, lucro: -10000, qtd: null },
      { nome: 'Papel Teste C', tipo: 'EQUITY', moeda: 'USD', saldo: 1000, lucro: null, qtd: null }
    ]
  });
  assert.equal(final(m).p_qtd, 4);
  assert.deepEqual(final(m).p_diag, { contas: 1, posicoes: 3, descartados: 0, contas_indisponivel: 0, invest_indisponivel: 0 });
});

f('internacional: cartão de crédito e posição resgatada ficam de fora; item sem moeda/saldo/nome é descartado e contado', async () => {
  const m = mundo({
    contas: { [ITEM_AVE + ':']: lista(contaAvenue(), contaAvenue({ type: 'CREDIT' }), contaAvenue({ currencyCode: undefined }), contaAvenue({ balance: 'x' }), contaAvenue({ name: undefined, marketingName: 'Nome de marketing', balance: 3 })) },
    invest: { [ITEM_AVE]: lista(posicao('Boa', 5), posicao('Resgatada', 0, { status: 'TOTAL_WITHDRAWAL' }), posicao('', 5), posicao('Sem moeda', 5, { currencyCode: null }), posicao('Sem saldo', null), posicao('Tipo comprido', 7, { type: 'T'.repeat(40) })) }
  });
  const r = await ler(m, 'internacional');
  assert.equal(r.corpo.ok, true);
  const p = final(m).p_payload;
  assert.deepEqual(p.contas.map((c) => [c.nome, c.saldo]), [['Conta Teste USD', 120050], ['Nome de marketing', 300]]);
  assert.deepEqual(p.posicoes.map((x) => x.nome), ['Boa', 'Tipo comprido']);
  assert.equal(p.posicoes[1].tipo.length, 20);
  assert.equal(final(m).p_diag.descartados, 5);
});

f('internacional: sem permissão em um dos dois, vale o outro; sem permissão nos dois, "produto_indisponivel"', async () => {
  let m = mundo({ contas: { [ITEM_AVE + ':']: { status: 403 } } });
  let r = await ler(m, 'internacional');
  assert.equal(r.corpo.ok, true); assert.deepEqual(final(m).p_payload.contas, []); assert.equal(final(m).p_diag.contas_indisponivel, 1);
  m = mundo({ invest: { [ITEM_AVE]: { status: 404 } } });
  r = await ler(m, 'internacional');
  assert.equal(r.corpo.ok, true); assert.deepEqual(final(m).p_payload.posicoes, []); assert.equal(final(m).p_diag.invest_indisponivel, 1);
  m = mundo({ contas: { [ITEM_AVE + ':']: { status: 403 } }, invest: { [ITEM_AVE]: { status: 404 } } });
  r = await ler(m, 'internacional');
  assert.equal(r.corpo.codigo, 'produto_indisponivel');
  assert.deepEqual(final(m).p_diag, { etapa: 'contas', http: 403 });
  m = mundo({ contas: { [ITEM_AVE + ':']: { status: 500 } } });
  assert.equal((await ler(m, 'internacional')).corpo.codigo, 'pluggy_indisponivel');
});

f('faturas: cada banco lê item, cartões e faturas; o payload leva só nome, bandeira, final (4 dígitos), vencimento, fechamento e total', async () => {
  const m = mundo();
  const r = await ler(m, 'faturas');
  assert.equal(r.corpo.ok, true);
  assert.deepEqual(m.aberturas()[0].corpo, { p_area: 'faturas', p_source: 'manual' });
  // 1 login + (item + contas + faturas por cartão) por banco
  assert.equal(m.daPluggy().length, 1 + (1 + 1 + 1) + (1 + 1 + 1) + (1 + 1 + 2));
  assert.equal(m.daPluggy()[0].caminho, '/auth');
  const contasPedidas = m.daPluggy().filter((c) => c.caminho === '/accounts').map((c) => c.consulta);
  for (const c of contasPedidas) assert.equal(c.type, 'CREDIT');
  assert.deepEqual(contasPedidas.map((c) => c.itemId).sort(), [ITEM_CX, ITEM_IN, ITEM_PP].sort());
  const bills = m.daPluggy().filter((c) => c.caminho === '/bills').map((c) => c.consulta);
  assert.deepEqual(bills.map((c) => c.accountId).sort(), [CARTAO_CX1, CARTAO_IN1, CARTAO_IN2, CARTAO_PP1].sort());
  for (const c of bills) assert.equal(c.pageSize, '100');
  const ok = (banco, dado) => ({ banco, ok: true, erro: null, status: 'UPDATED', dado_em: dado });
  assert.deepEqual(final(m), {
    p_id: 7, p_ok: true, p_data_as_of: '2026-11-14T08:00:00.000Z', p_item_status: 'UPDATED', p_qtd: 4,
    p_diag: { bancos: 3, falharam: 0, cartoes: 4, faturas: 5, sem_faturas: 0, descartados: 0 },
    p_payload: {
      v: 1,
      cartoes: [
        { banco: 'caixa', nome: 'Cartao Teste Um', bandeira: 'MASTERCARD', final: '8670', lidas: true, faturas: [{ venc: '2026-12-10', fecha: '2026-12-03', total: 125035 }, { venc: '2026-11-10', fecha: '2026-11-03', total: 98040 }] },
        { banco: 'picpay', nome: 'Cartao Teste Dois', bandeira: 'VISA', final: '1111', lidas: true, faturas: [{ venc: '2026-12-15', fecha: null, total: 30000 }] },
        { banco: 'inter', nome: 'Cartao Teste Tres', bandeira: 'MASTERCARD', final: '2222', lidas: true, faturas: [{ venc: '2026-12-05', fecha: '2026-11-28', total: 4510 }, { venc: '2026-11-05', fecha: null, total: -1250 }] },
        { banco: 'inter', nome: 'Cartao Teste Quatro', bandeira: null, final: '3333', lidas: true, faturas: [] }
      ],
      bancos: [ok('caixa', '2026-11-14T09:22:00.000Z'), ok('picpay', '2026-11-14T08:00:00.000Z'), ok('inter', '2026-11-14T10:00:00.000Z')]
    }
  });
  assert.deepEqual(r.corpo, { ok: true, id: 7, area: 'faturas', qtd: 4, dado_em: '2026-11-14T08:00:00.000Z', item_status: 'UPDATED', diag: final(m).p_diag });
});

f('faturas: só os bancos cadastrados são lidos (basta um); os outros nem entram em "bancos"', async () => {
  const m = mundo();
  const r = await ler(m, 'faturas', { env: { PLUGGY_ITEM_CAIXA: undefined, PLUGGY_ITEM_PICPAY: '' } });
  assert.equal(r.corpo.ok, true);
  assert.deepEqual(final(m).p_payload.bancos.map((b) => b.banco), ['inter']);
  assert.deepEqual([...new Set(final(m).p_payload.cartoes.map((c) => c.banco))], ['inter']);
  assert.ok(m.daPluggy().every((c) => !c.cru.includes(ITEM_CX) && !c.cru.includes(ITEM_PP)));
});

f('faturas: formatos de data da Pluggy (com Z, sem Z, só dia) valem sem mudar de dia por causa do fuso; datas impossíveis são descartadas', async () => {
  const m = mundo({
    faturas: {
      [CARTAO_CX1]: lista(
        fatura('2026-12-31T00:00:00.000Z', 1), fatura('2027-01-01T00:00:00', 2), fatura('2027-02-28', 3), fatura('2027-03-01T23:59:59.999-03:00', 4),
        fatura('2027-02-30', 5), fatura('2027-13-01', 6), fatura('ontem', 7), fatura(null, 8), fatura(undefined, 9), fatura(20270101, 10), fatura('2026-11-10', 'x')
      )
    }
  });
  await ler(m, 'faturas');
  const cx = final(m).p_payload.cartoes[0];
  assert.deepEqual(cx.faturas.map((x) => [x.venc, x.total]), [['2027-03-01', 400], ['2027-02-28', 300], ['2027-01-01', 200], ['2026-12-31', 100]]);
  assert.equal(final(m).p_diag.descartados, 7);
});

f('faturas: ordem do vencimento mais recente para o mais antigo, no máximo 12 por cartão, sem a mesma fatura repetida, sem fatura em outra moeda', async () => {
  const muitas = Array.from({ length: 15 }, (_, i) => fatura(`2026-${String((i % 12) + 1).padStart(2, '0')}-10`, i + 1, { id: 'f' + i }));
  const m = mundo({
    faturas: {
      [CARTAO_CX1]: lista(...muitas.slice(0, 11), fatura('2026-02-10', 2), fatura('2026-12-10', 77, { totalAmountCurrencyCode: 'USD' }), fatura('2026-12-11', 50, { totalAmountCurrencyCode: ' brl ' }), fatura('2026-12-12', 51, { totalAmountCurrencyCode: undefined }))
    }
  });
  await ler(m, 'faturas');
  const fs_ = final(m).p_payload.cartoes[0].faturas;
  assert.equal(fs_.length, 12);
  assert.deepEqual(fs_.map((x) => x.venc), [...fs_.map((x) => x.venc)].sort().reverse());
  assert.equal(fs_.filter((x) => x.venc === '2026-02-10' && x.total === 200).length, 1, 'a fatura repetida entrou duas vezes');
  assert.ok(fs_.some((x) => x.venc === '2026-12-11' && x.total === 5000), 'moeda " brl " vale');
  assert.ok(fs_.some((x) => x.venc === '2026-12-12' && x.total === 5100), 'sem moeda vale como real');
  assert.ok(!fs_.some((x) => x.total === 7700), 'fatura em dólar entrou no orçamento em reais');
  assert.equal(final(m).p_diag.descartados, 1);
});

f('faturas: cartão sem número ou com número curto (sem final); número com texto ao redor ou comprido (só os 4 últimos dígitos); nome vazio cai no nome de marketing e depois em "Cartão"; no máximo 6 por banco', async () => {
  const sete = Array.from({ length: 8 }, (_, i) => cartao('ffffffff-0000-4000-8000-' + String(i).padStart(12, '0'), ITEM_IN, 'xxxx' + String(1000 + i), 'Cartao ' + i));
  let m = mundo({
    contas: {
      [ITEM_CX + ':CREDIT']: lista(
        cartao(CARTAO_CX1, ITEM_CX, undefined, 'Sem numero'), cartao('ffffffff-1111-4000-8000-000000000001', ITEM_CX, '123', 'Curto'),
        cartao('ffffffff-1111-4000-8000-000000000002', ITEM_CX, 'final 9876 (adicional)', 'Com texto'), cartao('ffffffff-1111-4000-8000-000000000003', ITEM_CX, '1234567890123456', '', { marketingName: 'So marketing' }),
        cartao('ffffffff-1111-4000-8000-000000000004', ITEM_CX, 'xxxx0000', '', { marketingName: '' }), cartao('nao-uuid', ITEM_CX, 'xxxx4444', 'Id ruim'),
        { type: 'BANK', name: 'conta que veio no meio' }, null
      ),
      [ITEM_IN + ':CREDIT']: lista(...sete)
    },
    faturas: Object.fromEntries([...sete.map((c) => [c.id, lista()]), ['ffffffff-1111-4000-8000-000000000001', lista()], ['ffffffff-1111-4000-8000-000000000002', lista()], ['ffffffff-1111-4000-8000-000000000003', lista()], ['ffffffff-1111-4000-8000-000000000004', lista()], [CARTAO_CX1, lista()]])
  });
  await ler(m, 'faturas');
  const cs = final(m).p_payload.cartoes;
  assert.deepEqual(cs.filter((c) => c.banco === 'caixa').map((c) => [c.nome, c.final]), [['Sem numero', null], ['Curto', null], ['Com texto', '9876'], ['So marketing', '3456'], ['Cartão', '0000']]);
  assert.equal(cs.filter((c) => c.banco === 'inter').length, 6);
  assert.equal(final(m).p_diag.descartados, 3, 'id ruim + 2 cartões acima de 6');
});

f('faturas: o banco que não liberou as faturas de um cartão aparece como "lidas: false" (nunca como "sem fatura")', async () => {
  for (const st of [400, 403, 404]) {
    const m = mundo({ faturas: { [CARTAO_CX1]: { status: st } } });
    const r = await ler(m, 'faturas');
    assert.equal(r.corpo.ok, true, String(st));
    const cx = final(m).p_payload.cartoes.find((c) => c.banco === 'caixa');
    assert.equal(cx.lidas, false); assert.deepEqual(cx.faturas, []);
    assert.equal(final(m).p_diag.sem_faturas, 1);
    assert.equal(final(m).p_payload.cartoes.find((c) => c.banco === 'picpay').lidas, true);
  }
});

f('faturas: um banco com problema NÃO derruba os outros; ele aparece em "bancos" com o código e sem cartões', async () => {
  const casos = [
    ['item 404', { itens: { [ITEM_CX]: { status: 404 } } }, 'item_nao_encontrado', null],
    ['item 429', { itens: { [ITEM_CX]: { status: 429 } } }, 'pluggy_limite', null],
    ['item sem hora do dado', { itens: { [ITEM_CX]: itemOk({ lastUpdatedAt: 'ontem', status: 'LOGIN_ERROR' }) } }, 'sem_hora_do_dado', 'LOGIN_ERROR'],
    ['rede no item', { itens: { [ITEM_CX]: new Error('x') } }, 'pluggy_indisponivel', null],
    ['contas 403', { contas: { [ITEM_CX + ':CREDIT']: { status: 403 } } }, 'produto_indisponivel', 'UPDATED'],
    ['contas 500', { contas: { [ITEM_CX + ':CREDIT']: { status: 500 } } }, 'pluggy_indisponivel', 'UPDATED'],
    ['contas em páginas', { contas: { [ITEM_CX + ':CREDIT']: { status: 200, corpo: { total: 5, results: [cartao(CARTAO_CX1, ITEM_CX, 'xxxx8670', 'Um')] } } } }, 'pluggy_resposta_inesperada', 'UPDATED'],
    ['faturas 500', { faturas: { [CARTAO_CX1]: { status: 500 } } }, 'pluggy_indisponivel', 'UPDATED'],
    ['faturas 429', { faturas: { [CARTAO_CX1]: { status: 429 } } }, 'pluggy_limite', 'UPDATED'],
    ['faturas com rede caída', { faturas: { [CARTAO_CX1]: new Error('x') } }, 'pluggy_indisponivel', 'UPDATED'],
    ['faturas em páginas', { faturas: { [CARTAO_CX1]: { status: 200, corpo: { total: 300, results: [fatura('2026-11-10', 1)] } } } }, 'pluggy_resposta_inesperada', 'UPDATED'],
    ['faturas sem lista', { faturas: { [CARTAO_CX1]: { status: 200, corpo: { results: 'x' } } } }, 'pluggy_resposta_inesperada', 'UPDATED']
  ];
  for (const [nome, conf, codigo, status] of casos) {
    const m = mundo(conf);
    const r = await ler(m, 'faturas');
    assert.equal(r.corpo.ok, true, nome);
    const p = final(m).p_payload;
    const cx = p.bancos.find((b) => b.banco === 'caixa');
    assert.equal(cx.ok, false, nome); assert.equal(cx.erro, codigo, nome); assert.equal(cx.status, status, nome);
    assert.deepEqual(p.cartoes.map((c) => c.banco), ['picpay', 'inter', 'inter'], nome);
    assert.deepEqual(p.bancos.map((b) => b.ok), [false, true, true], nome);
    assert.equal(final(m).p_diag.falharam, 1, nome);
    assert.equal(final(m).p_data_as_of, '2026-11-14T08:00:00.000Z', 'a hora do dado vem só dos bancos lidos');
  }
});

f('faturas: se TODOS os bancos falham, a leitura falha com o código do primeiro (e o diário diz onde)', async () => {
  const m = mundo({ itens: { [ITEM_CX]: { status: 429 }, [ITEM_PP]: { status: 404 }, [ITEM_IN]: { status: 500 } } });
  const r = await ler(m, 'faturas');
  assert.equal(r.corpo.ok, false); assert.equal(r.corpo.codigo, 'pluggy_limite');
  assert.deepEqual(final(m), { p_id: 7, p_ok: false, p_error: 'pluggy_limite', p_item_status: null, p_diag: { etapa: 'item', http: 429, banco: 'caixa' } });
  // um banco só, que falha: o mesmo
  const m2 = mundo({ itens: { [ITEM_IN]: { status: 404 } } });
  const r2 = await ler(m2, 'faturas', { env: { PLUGGY_ITEM_CAIXA: undefined, PLUGGY_ITEM_PICPAY: undefined } });
  assert.equal(r2.corpo.codigo, 'item_nao_encontrado');
  assert.deepEqual(final(m2).p_diag, { etapa: 'item', http: 404, banco: 'inter' });
});

f('faturas: a situação geral é a primeira que não seja "UPDATED" (para o app avisar); o dado vale pelo banco mais antigo', async () => {
  const m = mundo({ itens: { [ITEM_PP]: itemOk({ status: 'LOGIN_ERROR', lastUpdatedAt: '2026-11-10T08:00:00Z' }), [ITEM_IN]: itemOk({ status: 'OUTDATED' }) } });
  const r = await ler(m, 'faturas');
  assert.equal(r.corpo.item_status, 'LOGIN_ERROR');
  assert.equal(r.corpo.dado_em, '2026-11-10T08:00:00.000Z');
  assert.deepEqual(final(m).p_payload.bancos.map((b) => b.status), ['UPDATED', 'LOGIN_ERROR', 'OUTDATED']);
});

// ── Segurança do que entra e do que sai ──────────────────────────────────
f('cada lado só recebe as próprias chaves (a da Pluggy nunca vai ao banco; o login da pessoa nunca vai à Pluggy)', async () => {
  for (const area of ['cofrinho', 'internacional', 'faturas']) {
    const m = mundo({ invest: { [ITEM_99]: lista(invest(INV1, 'Pacote Delta', 500.1)) } });
    await ler(m, area);
    const auth = m.daPluggy()[0];
    assert.deepEqual(auth.corpo, { clientId: SEGREDO_ID, clientSecret: SEGREDO_SENHA });
    assert.equal(auth.cab['x-api-key'], undefined, 'o /auth não leva chave');
    for (const c of m.daPluggy().slice(1)) assert.equal(c.cab['x-api-key'], CHAVE_PLUGGY);
    for (const c of m.daPluggy()) {
      for (const proibido of [JWT, APIKEY, 'Bearer ']) assert.ok(!c.cru.includes(proibido), `a Pluggy recebeu "${proibido.slice(0, 12)}…"`);
      assert.equal(c.cab.authorization, undefined);
    }
    for (const c of m.doBanco()) {
      assert.equal(c.cab.authorization, 'Bearer ' + JWT, 'o banco recebe o login da pessoa, igualzinho');
      assert.equal(c.cab.apikey, APIKEY);
      for (const proibido of [SEGREDO_ID, SEGREDO_SENHA, CHAVE_PLUGGY, NOME_TITULAR, CPF, NUMERO_CONTA, DESCRICAO_SECRETA, ...IDS_DA_PLUGGY]) assert.ok(!c.cru.includes(proibido), `${area}: o banco recebeu "${proibido.slice(0, 12)}…"`);
    }
  }
});

f('a resposta ao app, os logs e o que vai ao banco não carregam chave, ID, nome, CPF, número de conta/cartão nem valor em dinheiro nos logs', async () => {
  const confs = [
    ['cofrinho', { invest: { [ITEM_99]: lista(invest(INV1, 'Pacote Delta', 500.1)) } }],
    ['internacional', {}], ['faturas', {}],
    ['cofrinho', { itens: { [ITEM_99]: { status: 404, corpo: { message: 'item ' + ITEM_99 + ' não existe ' + CPF } } } }],
    ['faturas', { contas: { [ITEM_CX + ':CREDIT']: { status: 500, corpo: { message: NOME_TITULAR } } } }],
    ['internacional', { invest: { [ITEM_AVE]: { status: 500, corpo: { message: NUMERO_CONTA } } } }]
  ];
  for (const [area, conf] of confs) {
    const m = mundo(conf);
    const r = await ler(m, area);
    const tudo = r.texto + '\n' + r.logs;
    for (const s of [JWT, APIKEY, CHAVE_PLUGGY, SEGREDO_ID, SEGREDO_SENHA, NOME_TITULAR, CPF, NUMERO_CONTA, DESCRICAO_SECRETA, 'Bearer', ...IDS_DA_PLUGGY]) {
      assert.ok(!tudo.includes(s), `${area}: vazou "${s}"`);
    }
    for (const c of m.fechamentos()) for (const s of [NOME_TITULAR, CPF, NUMERO_CONTA, DESCRICAO_SECRETA, '5555 5555', ...IDS_DA_PLUGGY]) assert.ok(!c.cru.includes(s), `${area}: o banco recebeu "${s}"`);
    // valores em dinheiro: nem nos logs nem na resposta ao app
    for (const s of ['123456', '32025', '1250.35', '125035', '120050', '1200.5', '150000', '98040']) {
      assert.ok(!r.logs.includes(s), `${area}: log com o valor ${s}`);
      assert.ok(!r.texto.includes('"' + s + '"') && !r.texto.includes(':' + s), `${area}: resposta ao app com o valor ${s}`);
    }
    assert.ok(r.logs.length > 0, 'a função deveria registrar quais chamadas fez');
    for (const linha of r.logs.split('\n')) assert.ok(/^\{.*\}$/.test(linha), 'log fora do formato JSON: ' + linha);
  }
});

// ── Só leitura ──────────────────────────────────────────────────────────
f('chamadaPermitida: só POST /auth e GETs de leitura (item, contas, investimentos, movimentos, faturas)', () => {
  const ok = [
    ['POST', '/auth'], ['GET', `/items/${ITEM_99}`], ['GET', '/accounts'], ['GET', '/investments'],
    ['GET', `/investments/${INV1}/transactions`], ['GET', '/bills']
  ];
  for (const [mt, p] of ok) assert.equal(F.chamadaPermitida(mt, p), true, mt + ' ' + p);
  const nao = [
    ['PATCH', `/items/${ITEM_99}`], ['DELETE', `/items/${ITEM_99}`], ['POST', `/items/${ITEM_99}`], ['PUT', `/items/${ITEM_99}`], ['POST', '/items'],
    ['POST', '/bills'], ['PATCH', '/bills'], ['DELETE', '/bills'], ['POST', '/investments'], ['PUT', '/investments'], ['DELETE', `/investments/${INV1}`],
    ['POST', `/investments/${INV1}/transactions`], ['GET', `/investments/${INV1}`], ['GET', `/investments/${INV1}/transactions/x`], ['GET', '/investments/nao-uuid/transactions'],
    ['GET', '/investments/'], ['GET', '/bills/' + CARTAO_CX1], ['GET', '/transactions'], ['GET', '/v2/transactions'], ['GET', `/accounts/${CONTA_99}/transactions`],
    ['GET', `/accounts/${CONTA_99}/balance`], ['GET', `/accounts/${CONTA_99}`], ['POST', '/payments'], ['POST', '/payment-intents'], ['POST', '/payment-requests'], ['POST', '/boletos'],
    ['POST', '/scheduled-payments'], ['POST', '/automatic-pix'], ['GET', '/auth'], ['GET', '/items'], ['GET', '/items/nao-e-um-id'], ['GET', `/items/${ITEM_99}/x`],
    ['GET', `/items/${ITEM_99}/resources`], ['GET', `/items/${ITEM_99}/`], ['GET', '/accounts/'], ['GET', '/accounts?itemId=' + ITEM_99], ['GET', '//accounts'],
    ['GET', '/identity'], ['GET', '/loans'], ['GET', '/consents'], ['GET', '/connectors'], ['POST', '/connect-token'], ['GET', '/webhooks'], ['POST', '/webhooks']
  ];
  for (const [mt, p] of nao) assert.equal(F.chamadaPermitida(mt, p), false, mt + ' ' + p);
});

f('em toda leitura, só essas chamadas saem para a Pluggy, e só com os parâmetros combinados (mesmo nas falhas)', async () => {
  const permitidas = [/^POST \/auth$/, /^GET \/items\/[0-9a-f-]{36}$/, /^GET \/accounts$/, /^GET \/investments$/, /^GET \/investments\/[0-9a-f-]{36}\/transactions$/, /^GET \/bills$/];
  const parametros = new Set(['itemId', 'type', 'pageSize', 'accountId', 'from']);
  const cenarios = [
    ['cofrinho', {}], ['cofrinho', { invest: { [ITEM_99]: lista(invest(INV1, 'Pacote Delta', 500.1), invest(INV3, 'Outro', 5)) } }], ['cofrinho', { auth: { status: 401 } }],
    ['internacional', {}], ['internacional', { invest: { [ITEM_AVE]: { status: 500 } } }], ['faturas', {}], ['faturas', { itens: { [ITEM_PP]: { status: 404 } } }], ['faturas', { faturas: { [CARTAO_IN1]: { status: 500 } } }]
  ];
  for (const [area, conf] of cenarios) {
    const m = mundo(conf);
    await ler(m, area);
    for (const c of m.daPluggy()) {
      const r = `${c.metodo} ${c.caminho}`;
      assert.ok(permitidas.some((re) => re.test(r)), `saiu ${r}`);
      for (const k of Object.keys(c.consulta)) assert.ok(parametros.has(k), `parâmetro estranho ${k} em ${r}`);
      assert.ok(['GET', 'POST'].includes(c.metodo));
    }
  }
});

test('o texto da função não tem como pagar, transferir, resgatar, pedir atualização, listar movimentos de conta nem usar a chave secreta', () => {
  const codigo = FONTE.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
  for (const proibido of ['PATCH', '"PUT"', '"DELETE"', '/payments', 'payment-', 'boleto', 'SERVICE_ROLE', 'service_role', 'localStorage', 'eval(', 'new Function', 'document.', 'innerHTML']) {
    assert.ok(!codigo.includes(proibido), `a função contém "${proibido}"`);
  }
  assert.ok(!/\bPix\b|\bpix\b|\btransfer\b|resgat[ae]r?\b/i.test(codigo.replace(/"TRANSFER"/g, '').replace(/movimentos|resgatad[oa]|resgate/gi, '')), 'a função fala de Pix/transferência/resgate');
  assert.ok(!/\/accounts\/|\/transactions"/.test(codigo.replace(/"\/investments\/" \+ p\.id \+ "\/transactions"/, '')), 'a função lê movimentos de conta');
  assert.match(codigo, /chamadaPermitida\(metodo, caminho\)\) throw/, 'a porta de saída da Pluggy precisa ser conferida em toda chamada');
  assert.match(codigo, /RPCS_DO_BANCO\.includes\(nome\)\) throw/, 'só as 2 funções do banco podem ser chamadas');
  assert.match(codigo, /CONSULTA_PERMITIDA\.includes\(k\)\) throw/, 'os parâmetros da consulta também são conferidos');
});

// ── A Pluggy só entra depois que o banco autoriza ───────────────────────
f('banco recusa ou não autoriza: a Pluggy NÃO é chamada e nada é fechado (em qualquer área)', async () => {
  const casos = [
    [{ start: { status: 401, corpo: { code: 'PGRST301' } } }, 401, 'sem_login'],
    [{ start: { status: 403, corpo: { code: '42501', message: 'sem_permissao' } } }, 403, 'sem_permissao'],
    [{ start: { status: 404, corpo: { code: 'PGRST202' } } }, 200, 'banco_sem_migracao'],
    [{ start: { status: 500 } }, 200, 'banco_indisponivel'],
    [{ start: { status: 400, corpo: { message: 'area_invalida' } } }, 200, 'banco_indisponivel'],
    [{ start: new Error('rede caiu') }, 200, 'banco_indisponivel'],
    [{ start: { status: 200, corpo: { permitido: false, motivo: 'em_andamento' } } }, 200, 'em_andamento'],
    [{ start: { status: 200, corpo: { permitido: false, motivo: 'limite_diario' } } }, 200, 'limite_diario'],
    [{ start: { status: 200, corpo: { permitido: false, motivo: 'intervalo', espere_s: 42 } } }, 200, 'intervalo'],
    [{ start: { status: 200, corpo: { permitido: false, motivo: 'inventado' } } }, 200, 'banco_indisponivel'],
    [{ start: { status: 200, corpo: { permitido: false } } }, 200, 'banco_indisponivel'],
    [{ start: { status: 200, corpo: { permitido: 'true', id: 7 } } }, 200, 'banco_indisponivel'],
    [{ start: { status: 200, corpo: { permitido: true } } }, 200, 'banco_indisponivel'],
    [{ start: { status: 200, corpo: { permitido: true, id: '7' } } }, 200, 'banco_indisponivel'],
    [{ start: { status: 200, corpo: { permitido: true, id: 0 } } }, 200, 'banco_indisponivel'],
    [{ start: { status: 200, corpo: null } }, 200, 'banco_indisponivel'],
    [{ start: { status: 200, corpo: [] } }, 200, 'banco_indisponivel']
  ];
  for (const area of ['cofrinho', 'internacional', 'faturas']) {
    for (const [conf, http, codigo] of casos) {
      const m = mundo(conf);
      const r = await ler(m, area);
      assert.equal(r.status, http, codigo);
      assert.equal(r.corpo.ok, false); assert.equal(r.corpo.codigo, codigo); assert.equal(r.corpo.area, area);
      assert.equal(m.daPluggy().length, 0, `${area}/${codigo}: a Pluggy foi chamada sem autorização do banco`);
      assert.equal(m.fechamentos().length, 0, `${area}/${codigo}: fechou uma leitura que nunca começou`);
    }
  }
});

f('"intervalo" devolve quanto esperar (limitado a 1 s até 1 dia); os outros motivos não trazem espera', async () => {
  const esp = async (v, motivo = 'intervalo') => (await ler(mundo({ start: { status: 200, corpo: { permitido: false, motivo, espere_s: v } } }), 'faturas')).corpo;
  assert.deepEqual(await esp(42), { ok: false, codigo: 'intervalo', area: 'faturas', espere_s: 42 });
  assert.equal((await esp(0.2)).espere_s, 1);
  assert.equal((await esp(999999)).espere_s, 86400);
  assert.equal((await esp('x')).espere_s, undefined);
  assert.equal((await esp(30, 'limite_diario')).espere_s, undefined);
});

// ── Pedido inválido: nem o banco é chamado ──────────────────────────────
f('pedidos inválidos são barrados antes de qualquer chamada', async () => {
  const casos = [
    ['GET', { metodo: 'GET' }, 405, 'use_post'],
    ['PUT', { metodo: 'PUT', corpo: '{}' }, 405, 'use_post'],
    ['sem login', { jwt: null }, 401, 'sem_login'],
    ['login que não é Bearer', { authorization: 'Basic dXNlcjpwYXNz' }, 401, 'sem_login'],
    ['Bearer curto', { authorization: 'Bearer abc' }, 401, 'sem_login'],
    ['Bearer com espaço no meio', { authorization: 'Bearer aaaaaaaaaaaaaaaaaaaa bbbbbbbbbbbbbbbbbbbb' }, 401, 'sem_login'],
    ['origem de outro site', { origin: 'https://site-do-golpe.example' }, 403, 'origem_nao_permitida'],
    ['origem parecida com a do app', { origin: APP + '.golpe.example' }, 403, 'origem_nao_permitida'],
    ['corpo que não é JSON', { corpo: 'oi' }, 400, 'origem_invalida'],
    ['corpo vazio', { corpo: '' }, 400, 'origem_invalida'],
    ['sem o campo origem', { corpo: '{"area":"faturas"}' }, 400, 'origem_invalida'],
    ['origem "agendada" (ainda não existe)', { corpo: '{"origem":"agendada","area":"faturas"}' }, 400, 'origem_invalida'],
    ['origem em maiúscula', { corpo: '{"origem":"MANUAL","area":"faturas"}' }, 400, 'origem_invalida'],
    ['origem que não é texto', { corpo: '{"origem":["manual"],"area":"faturas"}' }, 400, 'origem_invalida'],
    ['corpo enorme', { corpo: JSON.stringify({ origem: 'manual', area: 'faturas', lixo: 'x'.repeat(600) }) }, 400, 'origem_invalida'],
    ['sem área', { corpo: '{"origem":"manual"}' }, 400, 'area_invalida'],
    ['área desconhecida', { corpo: '{"origem":"manual","area":"extrato"}' }, 400, 'area_invalida'],
    ['área em maiúscula', { corpo: '{"origem":"manual","area":"FATURAS"}' }, 400, 'area_invalida'],
    ['área que não é texto', { corpo: '{"origem":"manual","area":["faturas"]}' }, 400, 'area_invalida'],
    ['área "toString"', { corpo: '{"origem":"manual","area":"toString"}' }, 400, 'area_invalida'],
    ['área "__proto__"', { corpo: '{"origem":"manual","area":"__proto__"}' }, 400, 'area_invalida']
  ];
  for (const [nome, o, http, codigo] of casos) {
    const m = mundo();
    const r = await chamar(m, o);
    assert.equal(r.status, http, nome); assert.equal(r.corpo.codigo, codigo, nome);
    assert.equal(m.chamadas.length, 0, `${nome}: saiu chamada para a rede`);
  }
});

f('chamada sem cabeçalho Origin (não é navegador) com login passa a ser tratada normalmente, mas sem liberar CORS', async () => {
  const m = mundo();
  const r = await chamar(m, { origin: null });
  assert.equal(r.corpo.ok, true);
  assert.equal(r.h.get('access-control-allow-origin'), null);
});

f('a chave pública (apikey) vem do pedido; se não vier, usa a do ambiente; se nenhuma, não manda', async () => {
  let m = mundo(); await chamar(m, { apikey: null, env: { SUPABASE_ANON_KEY: 'sb_publishable_do_ambiente_0123456789' } });
  assert.equal(m.doBanco()[0].cab.apikey, 'sb_publishable_do_ambiente_0123456789');
  m = mundo(); await chamar(m, { apikey: null });
  assert.equal(m.doBanco()[0].cab.apikey, undefined);
  m = mundo(); await chamar(m, { apikey: 'tem espaço e coisa estranha', env: { SUPABASE_ANON_KEY: 'sb_publishable_do_ambiente_0123456789' } });
  assert.equal(m.doBanco()[0].cab.apikey, 'sb_publishable_do_ambiente_0123456789', 'apikey torta é ignorada');
});

// ── Configuração ────────────────────────────────────────────────────────
f('configuração geral incompleta ou torta: 503 sem dizer o que falta (só o log diz) e nenhuma chamada', async () => {
  const faltas = [
    ['PLUGGY_CLIENT_ID', undefined], ['PLUGGY_CLIENT_SECRET', ''], ['PLUGGY_CLIENT_SECRET', '   '], ['APP_ORIGIN', undefined],
    ['APP_ORIGIN', 'isto não é um endereço'], ['SUPABASE_URL', undefined], ['SUPABASE_URL', 'lixo']
  ];
  for (const [nome, valor] of faltas) {
    const m = mundo();
    const r = await chamar(m, { env: { [nome]: valor } });
    assert.equal(r.status, 503, `${nome}=${valor}`); assert.equal(r.corpo.codigo, 'funcao_nao_configurada');
    assert.equal(m.chamadas.length, 0, `${nome}: chamou a rede mesmo mal configurada`);
    assert.ok(!r.texto.includes(nome), `a resposta entregou o nome ${nome}`);
    assert.ok(r.logs.includes(nome), `o log deveria dizer o que falta (${nome})`);
  }
});

f('conexão da área não cadastrada ou torta: "area_nao_configurada", sem gastar leitura do banco nem falar com a Pluggy; só o log diz qual', async () => {
  const casos = [
    ['cofrinho', { PLUGGY_ITEM_ID: undefined }, 'PLUGGY_ITEM_ID'], ['cofrinho', { PLUGGY_ITEM_ID: 'isto-nao-e-um-id' }, 'PLUGGY_ITEM_ID_invalido'],
    ['internacional', { PLUGGY_ITEM_AVENUE: undefined }, 'PLUGGY_ITEM_AVENUE'], ['internacional', { PLUGGY_ITEM_AVENUE: ' ' }, 'PLUGGY_ITEM_AVENUE'],
    ['faturas', { PLUGGY_ITEM_CAIXA: undefined, PLUGGY_ITEM_PICPAY: undefined, PLUGGY_ITEM_INTER: undefined }, 'PLUGGY_ITEM_CAIXA/PICPAY/INTER'],
    ['faturas', { PLUGGY_ITEM_PICPAY: 'quebrado' }, 'PLUGGY_ITEM_PICPAY_invalido'],
    ['faturas', { PLUGGY_ITEM_CAIXA: undefined, PLUGGY_ITEM_PICPAY: undefined, PLUGGY_ITEM_INTER: 'x' }, 'PLUGGY_ITEM_INTER_invalido']
  ];
  for (const [area, env, nome] of casos) {
    const m = mundo();
    const r = await ler(m, area, { env });
    assert.equal(r.status, 200, nome);
    assert.deepEqual(r.corpo, { ok: false, codigo: 'area_nao_configurada', area }, nome);
    assert.equal(m.chamadas.length, 0, `${nome}: saiu chamada`);
    assert.ok(r.logs.includes(nome), `o log deveria dizer o que falta (${nome})`);
  }
  // as outras áreas continuam funcionando quando só uma conexão falta
  const m = mundo();
  assert.equal((await ler(m, 'cofrinho', { env: { PLUGGY_ITEM_AVENUE: undefined, PLUGGY_ITEM_CAIXA: undefined } })).corpo.ok, true);
});

f('APP_ORIGIN aceita o endereço completo (com pasta e barra no fim): vale só o "https://site"', async () => {
  const m = mundo();
  const r = await chamar(m, { env: { APP_ORIGIN: APP + '/orcamento-app/' } });
  assert.equal(r.corpo.ok, true);
  assert.equal(r.h.get('access-control-allow-origin'), APP);
});

// ── CORS ────────────────────────────────────────────────────────────────
f('CORS: o navegador pergunta antes (OPTIONS): só o endereço do app é liberado, e nunca "*"', async () => {
  const m = mundo();
  const r = await chamar(m, { metodo: 'OPTIONS', jwt: null, apikey: null, cab: { 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization, apikey, content-type, x-client-info' } });
  assert.equal(r.status, 204); assert.equal(r.texto, '');
  assert.equal(r.h.get('access-control-allow-origin'), APP);
  assert.equal(r.h.get('access-control-allow-methods'), 'POST, OPTIONS');
  assert.equal(r.h.get('access-control-allow-headers'), 'authorization, apikey, content-type, x-client-info');
  assert.match(r.h.get('vary'), /Origin/i);
  assert.equal(m.chamadas.length, 0);
  const outro = await chamar(mundo(), { metodo: 'OPTIONS', origin: 'https://site-do-golpe.example', jwt: null, apikey: null });
  assert.equal(outro.status, 403); assert.equal(outro.h.get('access-control-allow-origin'), null);
  const sem = await chamar(mundo(), { metodo: 'OPTIONS', origin: null, jwt: null, apikey: null });
  assert.equal(sem.status, 403);
  const esquisito = await chamar(mundo(), { metodo: 'OPTIONS', jwt: null, apikey: null, cab: { 'access-control-request-headers': 'x;drop table' } });
  assert.equal(esquisito.h.get('access-control-allow-headers'), 'authorization, apikey, content-type, x-client-info');
});

f('CORS: respostas de sucesso e de erro (do app) levam o endereço do app; de outros sites, não', async () => {
  for (const conf of [{}, { start: { status: 403 } }, { auth: { status: 500 } }]) {
    const r = await ler(mundo(conf), 'faturas');
    assert.equal(r.h.get('access-control-allow-origin'), APP);
    assert.notEqual(r.h.get('access-control-allow-origin'), '*');
  }
  const semLogin = await chamar(mundo(), { jwt: null });
  assert.equal(semLogin.h.get('access-control-allow-origin'), APP, 'o app precisa conseguir LER o erro de login');
  const semArea = await chamar(mundo(), { corpo: '{"origem":"manual"}' });
  assert.equal(semArea.h.get('access-control-allow-origin'), APP);
  const naoConf = await ler(mundo(), 'cofrinho', { env: { PLUGGY_ITEM_ID: undefined } });
  assert.equal(naoConf.h.get('access-control-allow-origin'), APP);
  const golpe = await chamar(mundo(), { origin: 'https://site-do-golpe.example' });
  assert.equal(golpe.h.get('access-control-allow-origin'), null);
  const r = await chamar(mundo());
  assert.equal(r.h.get('cache-control'), 'no-store');
  assert.equal(r.h.get('x-content-type-options'), 'nosniff');
});

// ── Erros da Pluggy → código curto, gravado no banco ────────────────────
f('cada erro da Pluggy vira um código, é gravado como falha (com a etapa e o HTTP, sem valores) e volta ao app', async () => {
  const casos = [
    ['login 400', { auth: { status: 400 } }, 'pluggy_login_recusado', null, { etapa: 'login', http: 400 }],
    ['login 401', { auth: { status: 401 } }, 'pluggy_login_recusado', null, { etapa: 'login', http: 401 }],
    ['login 403', { auth: { status: 403 } }, 'pluggy_login_recusado', null, { etapa: 'login', http: 403 }],
    ['login 429', { auth: { status: 429 } }, 'pluggy_limite', null, { etapa: 'login', http: 429 }],
    ['login 500', { auth: { status: 500 } }, 'pluggy_indisponivel', null, { etapa: 'login', http: 500 }],
    ['login 503', { auth: { status: 503 } }, 'pluggy_indisponivel', null, { etapa: 'login', http: 503 }],
    ['login 418', { auth: { status: 418 } }, 'pluggy_resposta_inesperada', null, { etapa: 'login', http: 418 }],
    ['login sem apiKey', { auth: { status: 200, corpo: {} } }, 'pluggy_resposta_inesperada', null, { etapa: 'login', http: 200 }],
    ['login com apiKey que não é texto', { auth: { status: 200, corpo: { apiKey: 123 } } }, 'pluggy_resposta_inesperada', null, { etapa: 'login', http: 200 }],
    ['rede caiu no login', { auth: new Error('x') }, 'pluggy_indisponivel', null, { etapa: 'rede' }],
    ['item 404', { itens: { [ITEM_99]: { status: 404 } } }, 'item_nao_encontrado', null, { etapa: 'item', http: 404 }],
    ['item 401', { itens: { [ITEM_99]: { status: 401 } } }, 'pluggy_login_recusado', null, { etapa: 'item', http: 401 }],
    ['item 429', { itens: { [ITEM_99]: { status: 429 } } }, 'pluggy_limite', null, { etapa: 'item', http: 429 }],
    ['item 502', { itens: { [ITEM_99]: { status: 502 } } }, 'pluggy_indisponivel', null, { etapa: 'item', http: 502 }],
    ['rede caiu no item', { itens: { [ITEM_99]: new Error('x') } }, 'pluggy_indisponivel', null, { etapa: 'rede' }],
    ['contas 401', { contas: { [ITEM_99 + ':BANK']: { status: 401 } }, itens: { [ITEM_99]: itemOk({ status: 'OUTDATED' }) } }, 'pluggy_login_recusado', 'OUTDATED', { etapa: 'contas', http: 401 }],
    ['contas 403', { contas: { [ITEM_99 + ':BANK']: { status: 403 } } }, 'produto_indisponivel', 'UPDATED', { etapa: 'contas', http: 403 }],
    ['contas 404', { contas: { [ITEM_99 + ':BANK']: { status: 404 } } }, 'item_nao_encontrado', 'UPDATED', { etapa: 'contas', http: 404 }],
    ['contas 429', { contas: { [ITEM_99 + ':BANK']: { status: 429 } }, itens: { [ITEM_99]: itemOk({ status: 'UPDATING' }) } }, 'pluggy_limite', 'UPDATING', { etapa: 'contas', http: 429 }],
    ['contas 500', { contas: { [ITEM_99 + ':BANK']: { status: 500 } }, itens: { [ITEM_99]: itemOk({ status: 'LOGIN_ERROR' }) } }, 'pluggy_indisponivel', 'LOGIN_ERROR', { etapa: 'contas', http: 500 }],
    ['contas sem "results"', { contas: { [ITEM_99 + ':BANK']: { status: 200, corpo: { page: 1 } } } }, 'pluggy_resposta_inesperada', 'UPDATED', { etapa: 'contas', http: 200 }],
    ['contas que não são lista', { contas: { [ITEM_99 + ':BANK']: { status: 200, corpo: { results: 'x' } } } }, 'pluggy_resposta_inesperada', 'UPDATED', { etapa: 'contas', http: 200 }],
    ['contas em várias páginas (total maior que o recebido)', { contas: { [ITEM_99 + ':BANK']: { status: 200, corpo: { total: 3, results: [conta99(RESERVAS)] } } } }, 'pluggy_resposta_inesperada', 'UPDATED', { etapa: 'contas', http: 200 }],
    ['investimentos em várias páginas', { invest: { [ITEM_99]: { status: 200, corpo: { total: 9, results: [invest(INV1, 'Pacote Delta', 5)] } } } }, 'pluggy_resposta_inesperada', 'UPDATED', { etapa: 'invest', http: 200 }],
    ['investimentos sem lista', { invest: { [ITEM_99]: { status: 200, corpo: { results: {} } } } }, 'pluggy_resposta_inesperada', 'UPDATED', { etapa: 'invest', http: 200 }],
    ['sem hora do dado', { itens: { [ITEM_99]: itemOk({ lastUpdatedAt: undefined }) } }, 'sem_hora_do_dado', 'UPDATED', { etapa: 'item', http: 200 }],
    ['hora do dado que não é data', { itens: { [ITEM_99]: itemOk({ lastUpdatedAt: 'ontem' }) } }, 'sem_hora_do_dado', 'UPDATED', { etapa: 'item', http: 200 }],
    ['hora do dado em número', { itens: { [ITEM_99]: itemOk({ lastUpdatedAt: 1731575000000 }) } }, 'sem_hora_do_dado', 'UPDATED', { etapa: 'item', http: 200 }],
    ['hora do dado antes de 2000', { itens: { [ITEM_99]: itemOk({ lastUpdatedAt: '1999-12-31T23:59:59Z' }) } }, 'sem_hora_do_dado', 'UPDATED', { etapa: 'item', http: 200 }],
    ['hora do dado 2 h no futuro', { itens: { [ITEM_99]: itemOk({ lastUpdatedAt: '2026-11-14T14:00:00Z' }) } }, 'sem_hora_do_dado', 'UPDATED', { etapa: 'item', http: 200 }]
  ];
  for (const [nome, conf, codigo, status, diag] of casos) {
    const m = mundo(conf);
    const r = await ler(m, 'cofrinho');
    assert.equal(r.status, 200, nome);
    assert.equal(r.corpo.ok, false, nome); assert.equal(r.corpo.codigo, codigo, nome); assert.equal(r.corpo.area, 'cofrinho');
    assert.equal(m.fechamentos().length, 1, `${nome}: deveria fechar a leitura uma vez`);
    assert.deepEqual(m.fechamentos()[0].corpo, { p_id: 7, p_ok: false, p_error: codigo, p_item_status: status, p_diag: diag }, nome);
    assert.match(codigo, /^[a-z0-9_]{1,40}$/, 'o banco só aceita este formato de código');
    assert.equal(r.corpo.item_status, status || undefined, nome);
  }
});

f('hora do dado: vem do item (não do relógio); até 1 h no futuro (relógio adiantado) passa; fuso é convertido para UTC', async () => {
  let m = mundo({ itens: { [ITEM_99]: itemOk({ lastUpdatedAt: '2026-11-13T09:22:11.456-03:00' }) } });
  let r = await ler(m, 'cofrinho');
  assert.equal(r.corpo.dado_em, '2026-11-13T12:22:11.456Z');
  m = mundo({ itens: { [ITEM_99]: itemOk({ lastUpdatedAt: '2026-11-14T12:59:00Z' }) } });
  r = await ler(m, 'cofrinho');
  assert.equal(r.corpo.ok, true);
});

f('situação da conexão: só maiúsculas e "_" são aceitas; o resto vira vazio; a leitura continua valendo', async () => {
  for (const [entra, sai] of [['UPDATED', 'UPDATED'], ['LOGIN_ERROR', 'LOGIN_ERROR'], ['WAITING_USER_INPUT', 'WAITING_USER_INPUT'],
    ['updated', null], ['UPDATED; drop table', null], ['A'.repeat(31), null], [123, null], [undefined, null], ['', null]]) {
    const m = mundo({ itens: { [ITEM_99]: itemOk({ status: entra }) } });
    const r = await ler(m, 'cofrinho');
    assert.equal(r.corpo.ok, true, String(entra));
    assert.equal(r.corpo.item_status, sai, String(entra));
    assert.equal(final(m).p_item_status, sai);
  }
});

f('valores em reais viram centavos inteiros, inclusive os que o computador erra por 1e-13; acima do teto da tabela o item é descartado', async () => {
  const tabela = [[0, 0], [0.01, 1], [0.07, 7], [0.29, 29], [1.1, 110], [8.2, 820], [19.99, 1999], [5760.33, 576033], [5814, 581400], [123456.78, 12345678],
    [-50.25, -5025], [-0.01, -1], [1234567.89, 123456789], [999999999.99, 99999999999], [-999999999.99, -99999999999]];
  for (const [reais, cts] of tabela) {
    const m = mundo({ contas: { [ITEM_99 + ':BANK']: lista(conta99([reserva('Pacote Teste', reais)])) } });
    const r = await ler(m, 'cofrinho');
    assert.equal(r.corpo.ok, true, String(reais));
    assert.equal(final(m).p_payload.pacotes[0].saldo, cts, `R$ ${reais}`);
    assert.ok(Number.isInteger(final(m).p_payload.pacotes[0].saldo));
    assert.ok(!Object.is(final(m).p_payload.pacotes[0].saldo, -0));
  }
  for (const reais of [1000000000, 1e20, -1e12, NaN, Infinity]) {
    const m = mundo({ contas: { [ITEM_99 + ':BANK']: lista(conta99([reserva('Pacote Teste', reais)])) } });
    await ler(m, 'cofrinho');
    assert.deepEqual(final(m).p_payload.pacotes, [], String(reais));
  }
});

// ── Fechar a leitura no banco ───────────────────────────────────────────
f('gravar o resultado: erro 5xx ou de rede tenta mais uma vez; erro 4xx não; falhando, avisa "gravacao_falhou"', async () => {
  const seq = (...respostas) => { let i = 0; return () => { const c = respostas[Math.min(i++, respostas.length - 1)]; if (c instanceof Error) throw c; return resp(c.status, c.corpo); }; };
  let m = mundo({ finish: seq({ status: 500 }, { status: 204 }) });
  let r = await ler(m, 'faturas');
  assert.equal(r.corpo.ok, true); assert.equal(m.fechamentos().length, 2, '5xx + sucesso');
  m = mundo({ finish: seq(new Error('x'), { status: 204 }) });
  r = await ler(m, 'faturas');
  assert.equal(r.corpo.ok, true); assert.equal(m.fechamentos().length, 2, 'rede + sucesso');
  m = mundo({ finish: seq({ status: 500 }, { status: 500 }, { status: 500 }, { status: 500 }, { status: 204 }) });
  r = await ler(m, 'faturas');
  assert.equal(r.corpo.codigo, 'gravacao_falhou');
  assert.equal(m.fechamentos().length, 4, '2 tentativas do resultado + 2 do fechamento como falha');
});

f('o banco recusa o resultado (formato fora do combinado): a leitura é fechada como falha em vez de ficar travada e o app recebe "gravacao_falhou"', async () => {
  const seq = (...respostas) => { let i = 0; return () => { const c = respostas[Math.min(i++, respostas.length - 1)]; return resp(c.status, c.corpo); }; };
  const m = mundo({ finish: seq({ status: 400, corpo: { code: '22023', message: 'payload_invalido' } }, { status: 204 }) });
  const r = await ler(m, 'cofrinho');
  assert.equal(r.corpo.codigo, 'gravacao_falhou'); assert.equal(r.corpo.ok, false);
  assert.equal(m.fechamentos().length, 2, '4xx não repete o resultado, mas fecha como falha');
  assert.equal(m.fechamentos()[0].corpo.p_ok, true);
  assert.deepEqual(m.fechamentos()[1].corpo, { p_id: 7, p_ok: false, p_error: 'gravacao_falhou', p_item_status: 'UPDATED', p_diag: { etapa: 'gravacao' } });
  const m2 = mundo({ finish: { status: 403 } });
  assert.equal((await ler(m2, 'cofrinho')).corpo.codigo, 'gravacao_falhou');
});

f('se a Pluggy falha E o banco não deixa gravar a falha, o app ainda recebe o erro da Pluggy', async () => {
  const m = mundo({ auth: { status: 429 }, finish: { status: 500 } });
  const r = await ler(m, 'faturas');
  assert.equal(r.corpo.codigo, 'pluggy_limite');
  assert.equal(m.fechamentos().length, 2);
});

f('tempo esgotado: a Pluggy que não responde vira "pluggy_indisponivel" (e a leitura é fechada)', async () => {
  const m = mundo();
  const normal = m.fetch;
  m.fetch = (url, init = {}) => {
    if (new URL(url).pathname !== '/auth') return normal(url, init);
    // a Pluggy "trava": só termina quando a função desiste (o sinal de cancelamento dispara)
    return new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(new Error('abortado'))));
  };
  const t0 = Date.now();
  const r = await ler(m, 'internacional', { tempoLimiteMs: 60 });
  assert.equal(r.corpo.codigo, 'pluggy_indisponivel');
  assert.ok(Date.now() - t0 < 3000, 'demorou demais para desistir');
  assert.equal(m.fechamentos().length, 1);
  assert.equal(m.fechamentos()[0].corpo.p_error, 'pluggy_indisponivel');
});

f('prazo total: a leitura que passa do prazo para de chamar a Pluggy, mas AINDA fecha a leitura no banco', async () => {
  let t = 0;
  const m = mundo();
  // cada consulta à Pluggy "gasta" 1 s no relógio; o prazo é 3,5 s: a 4ª chamada (investimentos) já não sai
  const r = await ler(m, 'cofrinho', { relogio: () => (t += 1000), prazoMs: 3500 });
  assert.equal(r.corpo.codigo, 'pluggy_indisponivel');
  assert.deepEqual(m.rotulos(), ['POST /auth', `GET /items/${ITEM_99}`, 'GET /accounts']);
  assert.equal(m.fechamentos().length, 1, 'o prazo não pode impedir de fechar a leitura');
  assert.equal(final(m).p_error, 'pluggy_indisponivel');
  assert.ok(r.logs.includes('"erro":"prazo"'));
  // folgado: passa normalmente
  t = 0;
  const m2 = mundo();
  assert.equal((await ler(m2, 'cofrinho', { relogio: () => (t += 1), prazoMs: 100000 })).corpo.ok, true);
});

f('erro inesperado nosso depois que a leitura começou: devolve "erro_interno" e tenta fechar a leitura como falha', async () => {
  const m = mundo();
  const r = await ler(m, 'cofrinho', { agora: () => { throw new Error('bug'); } });
  assert.equal(r.status, 200); assert.equal(r.corpo.codigo, 'erro_interno');
  assert.equal(m.daPluggy().length, 0);
  assert.equal(m.fechamentos().length, 1);
  assert.deepEqual(m.fechamentos()[0].corpo, { p_id: 7, p_ok: false, p_error: 'erro_interno', p_item_status: null, p_diag: { etapa: 'interno' } });
  // erro inesperado ANTES de o banco autorizar: nada a fechar
  const m2 = mundo();
  const normal = m2.fetch;
  m2.fetch = (url, init) => { if (new URL(url).pathname.endsWith('pluggy_start_read')) throw new TypeError('x'); return normal(url, init); };
  const r2 = await ler(m2, 'cofrinho');
  assert.equal(r2.corpo.codigo, 'banco_indisponivel');
  assert.equal(m2.fechamentos().length, 0);
});

f('erro de programação dentro da leitura vira "erro_interno" e a leitura é fechada; um banco com bug não derruba os outros', async () => {
  // falha da conexão com a Pluggy (qualquer exceção na chamada) vira "indisponível", não "erro interno"
  const m = mundo({ itens: { [ITEM_99]: () => { throw new RangeError('x'); } } });
  const r = await ler(m, 'cofrinho');
  assert.equal(r.corpo.codigo, 'pluggy_indisponivel', 'qualquer falha de rede/cliente vira indisponível');
  assert.equal(m.fechamentos().length, 1);
  // bug nosso no meio do processamento (simulado com uma exceção em Date.parse, usado só ao ler a hora do dado)
  const original = Date.parse;
  Date.parse = (x) => { if (x === 'BOMBA') throw new RangeError('explodiu'); return original(x); };
  try {
    const m1 = mundo({ itens: { [ITEM_99]: itemOk({ lastUpdatedAt: 'BOMBA' }) } });
    const r1 = await ler(m1, 'cofrinho');
    assert.equal(r1.corpo.codigo, 'erro_interno');
    assert.deepEqual(m1.fechamentos()[0].corpo, { p_id: 7, p_ok: false, p_error: 'erro_interno', p_item_status: null, p_diag: { etapa: 'interno' } });
    // nas faturas, o banco com bug é marcado como falho e os outros continuam
    const m2 = mundo({ itens: { [ITEM_CX]: itemOk({ lastUpdatedAt: 'BOMBA' }) } });
    const r2 = await ler(m2, 'faturas');
    assert.equal(r2.corpo.ok, true);
    assert.deepEqual(final(m2).p_payload.bancos.map((b) => [b.banco, b.ok, b.erro]), [['caixa', false, 'erro_interno'], ['picpay', true, null], ['inter', true, null]]);
    assert.deepEqual(final(m2).p_payload.cartoes.map((c) => c.banco), ['picpay', 'inter', 'inter']);
    // se TODOS os bancos tiverem bug, a leitura falha como erro interno
    const m3 = mundo({ itens: { [ITEM_CX]: itemOk({ lastUpdatedAt: 'BOMBA' }), [ITEM_PP]: itemOk({ lastUpdatedAt: 'BOMBA' }), [ITEM_IN]: itemOk({ lastUpdatedAt: 'BOMBA' }) } });
    const r3 = await ler(m3, 'faturas');
    assert.equal(r3.corpo.codigo, 'erro_interno');
    assert.equal(m3.fechamentos().length, 1);
  } finally { Date.parse = original; }
});

f('Pluggy respondendo texto que não é JSON não derruba a função', async () => {
  const m = mundo({ auth: () => new Response('<html>erro</html>', { status: 200 }) });
  const r = await ler(m, 'cofrinho');
  assert.equal(r.corpo.codigo, 'pluggy_resposta_inesperada');
});

f('os piores casos de cada área (todos os limites no máximo, nomes de 80 letras) continuam aceitos e ficam abaixo do teto de 50 mil caracteres', async () => {
  const nome = (i) => (String(i) + 'N'.repeat(80)).slice(0, 80);
  const uuid = (p, i) => `${p}-0000-4000-8000-${String(i).padStart(12, '0')}`;
  const tamanhos = {};
  // internacional: 200 posições + 10 contas
  const posicoes = Array.from({ length: 205 }, (_, i) => posicao(nome(i), 99999999.99, { id: 'p' + i, type: 'FIXED_INCOME_X'.repeat(3), amountProfit: -99999999.99, quantity: 123456789.123456 }));
  const contasUsd = Array.from({ length: 12 }, (_, i) => contaAvenue({ id: uuid('bbbbbbbb', i), name: nome(i), balance: 99999999.99 }));
  let m = mundo({ invest: { [ITEM_AVE]: lista(...posicoes) }, contas: { [ITEM_AVE + ':']: lista(...contasUsd) } });
  let r = await ler(m, 'internacional');
  assert.equal(r.corpo.ok, true);
  assert.equal(final(m).p_payload.posicoes.length, 200); assert.equal(final(m).p_payload.contas.length, 10);
  tamanhos.internacional = JSON.stringify(final(m).p_payload).length;
  // cofrinho: 20 reservas + 25 investimentos = 45; só 40 passam (20 reservas + 20 investimentos, todos com 6 meses de movimento)
  const reservas = Array.from({ length: 20 }, (_, i) => reserva(nome(100 + i), 99999999.99));
  const ids = Array.from({ length: 25 }, (_, i) => uuid('eeeeeeee', i));
  const movs = ids.map((id) => [id, lista(...['2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11'].flatMap((mes) => [mov('BUY', 9999999.99, mes + '-05'), mov('SELL', 9999999.99, mes + '-06')]))]);
  m = mundo({ contas: { [ITEM_99 + ':BANK']: lista(conta99(reservas)) }, invest: { [ITEM_99]: lista(...ids.map((id, i) => invest(id, nome(i), 99999999.99))) }, mov: Object.fromEntries(movs) });
  r = await ler(m, 'cofrinho');
  assert.equal(r.corpo.ok, true);
  assert.equal(final(m).p_payload.pacotes.length, 40);
  assert.equal(final(m).p_payload.pacotes.filter((p) => p.meses).length, 20);
  tamanhos.cofrinho = JSON.stringify(final(m).p_payload).length;
  // faturas: 3 bancos x 6 cartões x 12 faturas
  const cartoes = (item, pref) => Array.from({ length: 6 }, (_, i) => cartao(uuid(pref, i), item, 'xxxx' + String(1000 + i), nome(i)));
  const bills = (pref) => Object.fromEntries(Array.from({ length: 6 }, (_, i) => [uuid(pref, i), lista(...Array.from({ length: 14 }, (_, k) => fatura(`2026-${String((k % 12) + 1).padStart(2, '0')}-${String(10 + (k >= 12 ? 1 : 0))}`, 99999999.99 - k, { billClosingDate: '2026-01-01' })))]));
  m = mundo({
    contas: { [ITEM_CX + ':CREDIT']: lista(...cartoes(ITEM_CX, 'c1c1c1c1')), [ITEM_PP + ':CREDIT']: lista(...cartoes(ITEM_PP, 'c2c2c2c2')), [ITEM_IN + ':CREDIT']: lista(...cartoes(ITEM_IN, 'c3c3c3c3')) },
    faturas: { ...bills('c1c1c1c1'), ...bills('c2c2c2c2'), ...bills('c3c3c3c3') }
  });
  r = await ler(m, 'faturas');
  assert.equal(r.corpo.ok, true);
  assert.equal(final(m).p_payload.cartoes.length, 18);
  assert.ok(final(m).p_payload.cartoes.every((c) => c.faturas.length === 12));
  tamanhos.faturas = JSON.stringify(final(m).p_payload).length;
  for (const [area, n] of Object.entries(tamanhos)) assert.ok(n < 50000, `${area}: ${n} caracteres (o teto da função é 50 mil, o da tabela é 60 mil medidos com espaços)`);
  if (process.env.MOSTRAR_TAMANHOS) console.error('tamanhos', tamanhos);
});

f('"LOGIN_ERROR" no MeuPluggy NÃO impede de mostrar a última leitura (a idade do dado é que mostra que está velho)', async () => {
  const m = mundo({ itens: { [ITEM_99]: itemOk({ status: 'LOGIN_ERROR', lastUpdatedAt: '2026-11-10T08:00:00Z' }) } });
  const r = await ler(m, 'cofrinho');
  assert.equal(r.corpo.ok, true);
  assert.equal(r.corpo.item_status, 'LOGIN_ERROR');
  assert.equal(r.corpo.dado_em, '2026-11-10T08:00:00.000Z');
});

// ── Fechamento: todos os códigos usados existem na lista e cabem no banco ─
test('todos os códigos devolvidos fazem parte de CODIGOS, e todos cabem na regra do banco', { skip: !TEM_TS }, () => {
  for (const c of codigosVistos) assert.ok(F.CODIGOS.includes(c), `código fora da lista: ${c}`);
  for (const c of F.CODIGOS) assert.match(c, /^[a-z0-9_]{1,40}$/, c);
  assert.equal(new Set(F.CODIGOS).size, F.CODIGOS.length, 'código repetido');
  // e nenhum código da lista ficou sem teste (código sem teste é código que ninguém sabe se funciona)
  for (const c of F.CODIGOS) assert.ok(codigosVistos.has(c), `nenhum teste produziu o código ${c}`);
});

test('importar a função não liga servidor nenhum (só dentro do Supabase)', { skip: !TEM_TS }, () => {
  assert.equal(typeof globalThis.Deno, 'undefined');
  assert.deepEqual(Object.keys(F).sort(), ['CODIGOS', 'chamadaPermitida', 'handle']);
});
