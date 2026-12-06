'use strict';
// Testa a Edge Function "ai-assistant" SEM rede: Groq, Gemini, OpenRouter e o banco são simulados.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const ARQ = path.join(__dirname, '..', 'supabase', 'functions', 'ai-assistant', 'index.ts');
const f = process.features && process.features.typescript ? test : test.skip;
let F = null;
test.before(async () => { if (process.features && process.features.typescript) F = await import(pathToFileURL(ARQ).href); });

const APP = 'https://planejamento-pessoal.github.io', SB = 'https://abcdefghijklmnopqrst.supabase.co';
const b64u = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const JWT = `${b64u({ alg: 'HS256' })}.${b64u({ sub: 'u1' })}.assinatura_do_login_da_pessoa`;
const AGORA = new Date('2026-12-05T15:00:00Z');
const env = (o) => ({ get: (k) => ({ APP_ORIGIN: APP, SUPABASE_URL: SB, GROQ_API_KEY: 'k-groq', GEMINI_API_KEY: 'k-gem', OPENROUTER_API_KEY: 'k-or', ...o })[k] });
const req = (body, h) => new Request(SB + '/functions/v1/ai-assistant', { method: 'POST', headers: { origin: APP, authorization: 'Bearer ' + JWT, apikey: 'sb_publishable_x', 'content-type': 'application/json', ...h }, body: JSON.stringify(body) });
const oai = (o) => new Response(JSON.stringify({ choices: [{ message: { content: typeof o === 'string' ? o : JSON.stringify(o) } }] }), { status: 200 });
const gem = (o) => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: typeof o === 'string' ? o : JSON.stringify(o) }] } }] }), { status: 200 });
// roteador simulado: { papel, groq, gemini, or } -> função ou resposta; registra as chamadas
function rede(c) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, init });
    if (url.includes('/rpc/app_role')) return new Response(JSON.stringify(c.papel ?? 'editor'), { status: 200 });
    const k = url.includes('groq') ? 'groq' : url.includes('googleapis') ? 'gemini' : 'or';
    const r = c[k]; return typeof r === 'function' ? r(init) : r ?? new Response('{}', { status: 500 });
  };
  return { fetch, calls, de: (k) => calls.filter((x) => x.url.includes(k)) };
}
const run = async (body, c, e, h) => { const n = rede(c); const r = await F.handle(req(body, h), e ?? env(), { fetch: n.fetch, agora: () => AGORA }); return { r, j: await r.json(), n }; };

f('comando rápido vai para a Groq e vira ADD_SINGLE validado em centavos', async () => {
  const { j, n } = await run({ mensagem: 'gastei 120,50 de luz hoje' }, { groq: oai({ intent: 'ADD_SINGLE', descricao: 'Luz', valor: 120.5, tipo: 'despesa', categoria: 'conta', data: '2026-12-05' }) });
  assert.equal(j.ok, true); assert.equal(j.provedor, 'groq'); assert.equal(j.intent, 'ADD_SINGLE'); assert.equal(j.centavos, 12050); assert.equal(n.de('googleapis').length, 0);
});
f('ADD_RECURRING expande os meses e respeita o limite', async () => {
  const { j } = await run({ mensagem: 'escola 450 de jan a jun' }, { groq: oai({ intent: 'ADD_RECURRING', descricao: 'Escola', valor: 450, tipo: 'despesa', inicio: '2027-01', fim: '2027-06' }) });
  assert.deepEqual(j.meses, ['2027-01', '2027-02', '2027-03', '2027-04', '2027-05', '2027-06']); assert.equal(j.centavos, 45000);
  assert.equal(F.normalizar({ intent: 'ADD_RECURRING', descricao: 'x', valor: 1, inicio: '2027-01', fim: '2035-01' }, '2026-12-05'), null);
  assert.equal(F.normalizar({ intent: 'ADD_RECURRING', descricao: 'x', valor: 1, inicio: '2027-06', fim: '2027-01' }, '2026-12-05'), null);
});
f('foto vai para o Gemini e nunca para a Groq', async () => {
  const { j, n } = await run({ mensagem: '', imagem: { mime: 'image/jpeg', base64: 'QUJD' } }, { gemini: gem({ intent: 'ADD_SINGLE', descricao: 'Mercado', valor: 89.9, tipo: 'despesa', categoria: 'outro', data: '2026-12-04' }) });
  assert.equal(j.provedor, 'gemini'); assert.equal(n.de('groq').length, 0); assert.ok(n.de('googleapis')[0].init.body.includes('inlineData'));
});
f('análise (CHAT) vai para o Gemini com o contexto agregado', async () => {
  const { j, n } = await run({ mensagem: 'analise meus gastos', contexto: 'nov: 1000' }, { gemini: gem('Você gastou mais em novembro.') });
  assert.equal(j.intent, 'CHAT'); assert.equal(j.provedor, 'gemini'); assert.ok(n.de('googleapis')[0].init.body.includes('nov: 1000'));
});
f('"Gemini, ..." e o seletor mudam o provedor; o prefixo some da frase', async () => {
  const c = F.classificar('Gemini, quanto gastei?', false); assert.equal(c.pref, 'gemini'); assert.equal(c.msg, 'quanto gastei?');
  const { j } = await run({ mensagem: 'gastei 10 de x hoje', provedor: 'gemini' }, { gemini: gem({ intent: 'ADD_SINGLE', descricao: 'x', valor: 10, tipo: 'despesa', categoria: 'outro', data: '2026-12-05' }) });
  assert.equal(j.provedor, 'gemini');
});
f('fallback: Groq 429 -> Gemini; os dois caem -> OpenRouter', async () => {
  const ok = { intent: 'QUERY', tipo: 'saida', de: '2026-11', ate: '2026-11' };
  let r = await run({ mensagem: 'quanto gastei em novembro' }, { groq: new Response('', { status: 429 }), gemini: gem(ok) });
  assert.equal(r.j.provedor, 'gemini'); assert.equal(r.j.intent, 'QUERY');
  r = await run({ mensagem: 'quanto gastei em novembro' }, { groq: new Response('', { status: 429 }), gemini: new Response('', { status: 503 }), or: oai(ok) });
  assert.equal(r.j.provedor, 'openrouter');
  r = await run({ mensagem: 'quanto gastei' }, { groq: new Response('', { status: 429 }), gemini: new Response('', { status: 429 }), or: new Response('', { status: 429 }) });
  assert.equal(r.j.ok, false); assert.equal(r.j.codigo, 'ia_indisponivel');
});
f('JSON inválido/inventado da IA é descartado e passa para a próxima', async () => {
  const { j } = await run({ mensagem: 'gastei 10 de luz' }, { groq: oai('desculpe, não sei'), gemini: gem({ intent: 'ADD_SINGLE', descricao: 'Luz', valor: -5, tipo: 'despesa', data: '2026-12-05' }), or: oai({ intent: 'NAO_ENTENDI' }) });
  assert.equal(j.intent, 'NAO_ENTENDI'); assert.equal(j.provedor, 'openrouter');
});
f('sem login válido, sem papel ou origem errada: nenhuma IA é chamada', async () => {
  let r = await run({ mensagem: 'a' }, { papel: 'viewer' }); assert.equal(r.r.status, 403); assert.equal(r.n.calls.length, 1);
  r = await run({ mensagem: 'a' }, {}, undefined, { authorization: 'Bearer curto' }); assert.equal(r.r.status, 401); assert.equal(r.n.calls.length, 0);
  r = await run({ mensagem: 'a' }, {}, undefined, { origin: 'https://evil.example' }); assert.equal(r.r.status, 403); assert.equal(r.n.calls.length, 0);
  r = await run({ mensagem: 'a' }, {}, env({ GROQ_API_KEY: '', GEMINI_API_KEY: '', OPENROUTER_API_KEY: '' })); assert.equal(r.r.status, 503);
});
f('limites: mensagem grande, imagem de tipo errado e imagem enorme', async () => {
  assert.equal((await run({ mensagem: 'a'.repeat(1600) }, {})).r.status, 400);
  assert.equal((await run({ mensagem: 'a', imagem: { mime: 'image/svg+xml', base64: 'QUJD' } }, {})).r.status, 400);
  assert.equal((await run({ mensagem: 'a', imagem: { mime: 'image/png', base64: 'A'.repeat(5_600_000) } }, {})).r.status, 413);
});
f('chaves só vão para o provedor certo (cabeçalho), nunca na URL nem no corpo', async () => {
  const { n } = await run({ mensagem: 'gastei 10 de luz hoje' }, { groq: oai({ intent: 'NAO_ENTENDI' }) });
  const g = n.de('groq')[0]; assert.equal(g.init.headers.authorization, 'Bearer k-groq'); assert.ok(!g.url.includes('k-groq') && !g.init.body.includes('k-groq'));
  const { n: n2 } = await run({ mensagem: 'analise' }, { gemini: gem('ok') });
  const m = n2.de('googleapis')[0]; assert.equal(m.init.headers['x-goog-api-key'], 'k-gem'); assert.ok(!m.url.includes('k-gem') && !JSON.stringify(m.init.headers).includes('k-groq'));
});
f('utilidades: data, mês e ordem dos provedores', () => {
  assert.equal(F.dataValida('2026-02-30'), false); assert.equal(F.dataValida('2026-02-28'), true); assert.equal(F.mesValido('2026-13'), false);
  assert.equal(F.hojeSP(new Date('2026-12-05T02:00:00Z')), '2026-12-04');
  const tem = () => true;
  assert.deepEqual(F.ordemProvedores('RAPIDO', null, tem), ['groq', 'gemini', 'openrouter']);
  assert.deepEqual(F.ordemProvedores('IMAGEM', 'groq', tem), ['gemini', 'openrouter']);
  assert.deepEqual(F.ordemProvedores('CHAT', 'groq', tem), ['groq', 'gemini', 'openrouter']);
});

f('Groq gpt-oss recebe limite folgado e raciocínio baixo (senão a resposta vem vazia)', async () => {
  const { n } = await run({ mensagem: 'gastei 10 de luz hoje' }, { groq: oai({ intent: 'NAO_ENTENDI' }) });
  const c = JSON.parse(n.de('groq')[0].init.body); assert.equal(c.reasoning_effort, 'low'); assert.ok(c.max_tokens >= 1500);
});
f('lançamento que nenhuma IA entendeu não vira conversa solta; devolve só códigos de diagnóstico', async () => {
  const { j } = await run({ mensagem: 'gastei 10 de luz hoje' }, { groq: oai(''), gemini: new Response('', { status: 400 }), or: oai('texto solto') });
  assert.equal(j.ok, false); assert.equal(j.codigo, 'ia_indisponivel');
  assert.deepEqual(j.diag, ['groq:vazio', 'gemini:http_400', 'openrouter:invalido']);
});

f('lançamento não recebe histórico; análise só recebe pares pergunta/resposta (comandos não viram "gastos")', async () => {
  const hist = [{ papel: 'eu', texto: 'luz 120 hoje' }, { papel: 'eu', texto: 'como estou?' }, { papel: 'ia', texto: 'Bem.' }, { papel: 'eu', texto: 'escola 450' }];
  const a = await run({ mensagem: 'gastei 10 de mercado hoje', historico: hist }, { groq: oai({ intent: 'NAO_ENTENDI' }) });
  assert.ok(!a.n.de('groq')[0].init.body.includes('luz 120'));
  const b = await run({ mensagem: 'analise', historico: hist }, { gemini: gem('ok') });
  const corpo = b.n.de('googleapis')[0].init.body;
  assert.ok(corpo.includes('como estou?') && corpo.includes('Bem.') && !corpo.includes('luz 120') && !corpo.includes('escola 450'));
});
f('Gemini: modelo atual, sem temperature e com folga de tokens', async () => {
  const { n } = await run({ mensagem: 'analise' }, { gemini: gem('ok') });
  assert.ok(n.de('googleapis')[0].url.includes('gemini-3.6-flash'));
  const c = JSON.parse(n.de('googleapis')[0].init.body).generationConfig; assert.equal(c.temperature, undefined); assert.ok(c.maxOutputTokens >= 3000);
});

f('mês sem ano já passado vira o próximo (dez/2026: "jan a jun" = 2027); com ano escrito ou "desde", fica como veio', async () => {
  const o = { intent: 'ADD_RECURRING', descricao: 'Escola', valor: 450, tipo: 'despesa', inicio: '2026-01', fim: '2026-06' };
  let r = F.normalizar(o, '2026-12-06', 'escola 450 de jan a jun'); assert.equal(r.inicio, '2027-01'); assert.equal(r.fim, '2027-06'); assert.equal(r.meses.length, 6);
  assert.equal(F.normalizar(o, '2026-12-06', 'escola 450 de jan/2026 a jun/2026').inicio, '2026-01');
  assert.equal(F.normalizar(o, '2026-12-06', 'aluguel 450 desde janeiro').inicio, '2026-01');
  assert.equal(F.normalizar({ ...o, inicio: '2027-01', fim: '2027-06' }, '2026-12-06', 'escola 450 de jan a jun').inicio, '2027-01');
});
f('estouro de tempo vira o código "tempo" (diagnóstico)', async () => {
  const trava = (init) => new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(Object.assign(new Error('x'), { name: 'AbortError' }))));
  const n = rede({ groq: trava, gemini: trava, or: trava });
  const r = await F.handle(req({ mensagem: 'gastei 1 de x hoje' }), env(), { fetch: n.fetch, agora: () => AGORA, tempoMs: 20 });
  const j = await r.json(); assert.equal(j.ok, false); assert.deepEqual(j.diag, ['groq:tempo', 'gemini:tempo', 'openrouter:tempo']);
});

f('503 (IA sobrecarregada) ganha uma segunda chance antes de passar para a próxima', async () => {
  let n503 = 0;
  const { j, n } = await run({ mensagem: 'gastei 5 de x hoje', provedor: 'gemini' }, { gemini: () => (n503++ ? gem({ intent: 'QUERY', tipo: 'saida', de: '2026-11', ate: '2026-11' }) : new Response('', { status: 503 })) });
  assert.equal(j.provedor, 'gemini'); assert.equal(n.de('googleapis').length, 2); assert.equal(n.de('groq').length, 0);
});

f('lançamento simples resolve por regra local, sem chamar nenhuma IA', async () => {
  const { j, n } = await run({ mensagem: 'luz 120 hoje' }, {});
  assert.equal(j.ok, true); assert.equal(j.intent, 'ADD_SINGLE'); assert.equal(j.centavos, 12000); assert.equal(j.data, '2026-12-05'); assert.equal(j.provedor, 'regra local');
  assert.equal(n.de('groq').length + n.de('googleapis').length + n.de('openrouter').length, 0);
  const hoje = '2026-12-05';
  assert.equal(F.parseSimples('mercado 89,90 ontem', hoje).data, '2026-12-04');
  assert.equal(F.parseSimples('padaria R$ 12 03/12', hoje).data, '2026-12-03');
  assert.equal(F.parseSimples('salário 5000 hoje', hoje).tipo, 'receita');
  for (const x of ['escola 450 de jan a jun', 'aluguel 900 todo mês', 'gastei 10 de luz', 'quanto gastei em novembro', '120 luz', 'tv 300 em 10 vezes']) assert.equal(F.parseSimples(x, hoje), null, x);
});
f('"não entendi" de uma IA não encerra: a próxima tenta; se todas não entendem, devolve não entendi', async () => {
  const ok = { intent: 'ADD_SINGLE', descricao: 'Luz', valor: 120, tipo: 'despesa', categoria: 'conta', data: '2026-12-05' };
  let r = await run({ mensagem: 'paguei a conta de luz de 120 hoje' }, { groq: oai({ intent: 'NAO_ENTENDI' }), gemini: gem(ok) });
  assert.equal(r.j.intent, 'ADD_SINGLE'); assert.equal(r.j.provedor, 'gemini');
  r = await run({ mensagem: 'paguei a conta de luz de 120 hoje' }, { groq: oai({ intent: 'NAO_ENTENDI' }), gemini: gem({ intent: 'NAO_ENTENDI' }), or: oai({ intent: 'NAO_ENTENDI' }) });
  assert.equal(r.j.ok, true); assert.equal(r.j.intent, 'NAO_ENTENDI');
});
