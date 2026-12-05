'use strict';
// Travas ESTÁTICAS da parte de TELA da versão 1.7.0 (fichário, Investimentos e faturas dos cartões), sem rede e sem navegador:
// o texto dos arquivos é lido e conferido. (O que aparece na tela, o toque e o encaixe em 320/360 px foram conferidos num
// Chromium de verdade, com dados inventados; isso não cabe nos testes sem dependências.)
//  • o fichário e Investimentos são só do admin; ninguém mais vê a lateral, as telas nem faz pedido ao Pluggy;
//  • ao sair, bloquear ou trocar de conta, o que veio do Pluggy some da memória junto com o resto;
//  • as telas só MOSTRAM o que foi lido (nada de gravar o que veio do Pluggy, nada de chamar função fora da camada de dados);
//  • o botão de atualizar do topo faz o que o nome da ficha promete;
//  • o CSS novo usa só as cores que o app já tem, a lateral tem alvo de toque e as abas escritas na vertical;
//  • nenhum arquivo novo entrou na lista do carregador (index.html), no sw.js nem no config.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(root, ...p), 'utf8');
const sem = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"\\])\/\/.*$/gm, '$1');   // sem comentários
const APP = read('docs', 'js', 'app.js'), MES = read('docs', 'js', 'month-view.js'), PROJ = read('docs', 'js', 'proj-view.js'), DATA = read('docs', 'js', 'data.js');
const CSS = read('docs', 'app.css'), INDEX = read('docs', 'index.html');
// O texto de uma função do app.js (do "function nome(" até o fecho no mesmo recuo de dois espaços).
function corpo(src, assinatura) {
  const i = src.indexOf(assinatura);
  assert.ok(i >= 0, 'não achei ' + assinatura);
  const cands = [src.indexOf('\n  }\n', i), src.indexOf('\n  };\n', i)].filter((k) => k > i);
  assert.ok(cands.length, 'não achei o fim de ' + assinatura);
  return src.slice(i, Math.min.apply(null, cands) + 5);
}

// ── quem vê o quê ───────────────────────────────────────────────────────
test('o fichário (lateral) só é desenhado para o admin; sem ele o conteúdo ocupa a tela toda', () => {
  const f = sem(corpo(APP, 'function drawFichas() {'));
  assert.match(f, /var show = App\.isAdmin\(\);/);
  assert.match(f, /corpo\.classList\.toggle\('com-ficha', show\);/);
  assert.match(f, /if \(!show\) return;\s*\n\s*var cur/, 'sem admin, sai antes de criar qualquer botão');
  // o CSS da lateral só vale com a classe com-ficha; sem ela, .main é o de sempre
  assert.match(CSS, /\.corpo\.com-ficha\s*\{[^}]*display:\s*flex/);
  assert.match(CSS, /\.corpo\.com-ficha\s*>\s*\.main\s*\{[^}]*margin:\s*0/);
  assert.ok(!/(^|\n)\.corpo\s*\{/.test(CSS), 'nada mexe em .corpo para quem não é admin');
});

test('App.go nunca abre Investimentos para quem não é admin (cai no Mês)', () => {
  const g = sem(corpo(APP, 'App.go = function (tab, opts) {'));
  assert.match(g, /\(fichaOf\(tab\) === 'inv' && !App\.isAdmin\(\)\)\) tab = 'mes'/);
  // pedir leitura ao Pluggy também é só do admin
  assert.match(sem(corpo(APP, 'function pluggyOnOpen() {')), /!App\.isAdmin\(\)/);
  assert.match(sem(MES.slice(MES.indexOf('function faturasModel() {'))), /^function faturasModel\(\) \{\s*var S = App\.state\.pluggy, st = App\.state;\s*if \(!S \|\| S\.installed !== true \|\| !App\.isAdmin\(\) \|\| !st\.data\) return null;/);
  assert.match(sem(corpo(APP, 'App.faturasPlan = function () {')), /!App\.isAdmin\(\)\) return null/);
});

test('tudo que veio do Pluggy some da memória sempre que os dados do orçamento somem (sair, bloquear, sessão caída, trocar de conta)', () => {
  const linhas = sem(APP).split('\n').filter((l) => /state\.data = null;/.test(l));
  assert.ok(linhas.length >= 6, 'as linhas que esvaziam os dados foram encontradas: ' + linhas.length);
  for (const l of linhas) assert.match(l, /state\.pluggy = null;/, 'esta linha esvazia os dados mas não o Pluggy: ' + l.trim());
  // e andam juntas com o saldo da 99Pay (mesma regra que já existia)
  for (const l of linhas) assert.match(l, /state\.saldo99 = null;/, l.trim());
  assert.match(APP, /pluggy: null\s*\/\/ leituras do Pluggy/, 'o estado começa vazio');
  // nada do Pluggy é guardado no aparelho, a não ser a escolha das faturas (data.js: faturaPrefs/saveFaturaPrefs, sem valor)
  // (o month-view.js já guardava, desde antes, só a chave de "esconder valores"; o proj-view.js não guarda nada)
  const guardaMes = sem(MES).split('\n').filter((l) => /localStorage|sessionStorage|indexedDB|caches\./.test(l));
  assert.equal(guardaMes.length, 2, 'só as duas linhas de sempre (ler e gravar HIDE_KEY)');
  for (const l of guardaMes) assert.match(l, /HIDE_KEY/, 'month-view.js guarda algo além de HIDE_KEY: ' + l.trim());
  assert.ok(!/localStorage|sessionStorage|indexedDB|caches\./.test(sem(PROJ)), 'proj-view.js guarda algo no aparelho');
  // o Pluggy do data.js: só a escolha das faturas (sem valor) vai para o aparelho
  const pl = sem(DATA).slice(sem(DATA).indexOf('function faturaLinksOk'), sem(DATA).indexOf('App.data = {'));
  assert.match(pl, /store\.set\(FATURA_KEY \+ uid, \{ auto: [^}]*links: faturaLinksOk\(prefs && prefs\.links\) \}\)/);
  assert.equal([...sem(DATA).matchAll(/store\.set\(/g)].filter((m) => /FATURA_KEY/.test(sem(DATA).slice(m.index, m.index + 60))).length, 1, 'um só ponto grava algo do Pluggy no aparelho');
});

// ── o que as telas podem fazer ──────────────────────────────────────────
test('as telas de Investimentos só mostram: sem camada de dados, sem gravar, sem função, sem rede, sem HTML cru', () => {
  const ini = PROJ.indexOf('// ══ Investimentos');
  assert.ok(ini > 0, 'achei o começo do bloco de Investimentos');
  const inv = sem(PROJ.slice(ini));
  for (const proibido of [/App\.data/, /\bD\./, /functions\.invoke/, /\.rpc\(/, /\.insert\(/, /\.update\(/, /\.upsert\(/, /\.delete\(/, /fetch\(/, /XMLHttpRequest/, /innerHTML|outerHTML|insertAdjacentHTML|document\.write/, /localStorage|sessionStorage/, /eval\(|new Function/, /readPluggy|readSaldo99|pluggyRead\(.*'ao_abrir'/]) {
    assert.ok(!proibido.test(inv), 'Investimentos usa ' + proibido);
  }
  // o único pedido que a tela faz é o botão "Ler agora" (leitura manual da área aberta), pelo App
  const pedidos = [...inv.matchAll(/App\.pluggyRead\(([^)]*)\)/g)].map((m) => m[1].replace(/\s+/g, ' '));
  assert.deepEqual(pedidos, ["area, 'manual'"], 'a tela só pede leitura manual da área que mostra');
  assert.match(inv, /App\.views\.internacional = \{ render: renderInternacional \};/);
  assert.match(inv, /App\.views\.cofrinho = \{ render: renderCofrinho \};/);
});

test('dinheiro com símbolo nas telas novas nunca quebra a linha entre o "R$" e o número (F.nb em todo texto que o mostra)', () => {
  const ini = PROJ.indexOf('// ══ Investimentos');
  assert.ok(ini > 0);
  const inv = sem(PROJ.slice(ini));
  // todo "text: F.moneyIn(...)" sem "bare" (ou seja, com símbolo) vem embrulhado em F.nb
  for (const m of inv.matchAll(/text:\s*(F\.nb\()?F\.moneyIn\(([^\n]*)/g)) {
    if (/bare:\s*true/.test(m[2].split('}))')[0])) continue;
    assert.ok(m[1], 'valor com símbolo sem F.nb: ' + m[0].slice(0, 90));
  }
  assert.match(inv, /'class': 'inv-valor'[^\n]*text: F\.nb\(l\.valor\)/, 'o valor de cada linha passa pelo F.nb');
  assert.match(inv, /'class': 'total', text: F\.nb\(totalTxt\)/, 'o total de cada lista passa pelo F.nb');
  const mes = sem(MES);
  assert.match(mes, /'class': 'total', text: total > 0 \? F\.nb\(F\.money\(total\)\) : '—'/, 'o total do cartão de faturas passa pelo F.nb');
  assert.match(mes, /'class': 'fat-valor'/, 'o valor de cada fatura existe');
  assert.match(CSS, /\.fat-valor\s*\{[^}]*white-space:\s*nowrap/, 'o valor de cada fatura não quebra');
  assert.match(CSS, /\.inv-valor\s*\{[^}]*white-space:\s*nowrap/, 'o valor de cada linha de investimento não quebra');
});

test('o cartão de faturas: só mostra; lançar é toque da pessoa (applyEdit) ou o preenchimento do app (fillEntry, só em mês vazio)', () => {
  const m = sem(MES), ini = m.indexOf('function faturasModel()'), fim = m.indexOf('function render(main)');
  assert.ok(ini > 0 && fim > ini);
  const f = m.slice(ini, fim);
  for (const proibido of [/functions\.invoke/, /\.rpc\(/, /fetch\(/, /innerHTML|outerHTML|insertAdjacentHTML|document\.write/, /localStorage|sessionStorage/, /readSaldo99|saldo99Read/, /fillEntry/]) {
    assert.ok(!proibido.test(f), 'o cartão de faturas usa ' + proibido);
  }
  assert.match(f, /App\.data\.applyEdit\(item\.id, ops\)/, 'o toque lança pelo caminho de sempre (planEdit + applyEdit)');
  assert.match(f, /E\.planEdit\(st\.data, item, r\.month, r\.cents, 'mes'\)/);
  // trocar um valor que a pessoa lançou: pergunta antes
  assert.match(f, /cur\.source === 'real' && cur\.cents !== r\.cents[\s\S]*d\.confirmBox\(/);
  // só o app.js lança sozinho, e só pelo fillEntry
  assert.ok(/D\.fillEntry\(/.test(sem(APP)), 'o preenchimento sozinho usa fillEntry');
  assert.ok(!/fillEntry/.test(sem(MES)) && !/fillEntry/.test(sem(PROJ)), 'as telas não preenchem nada sozinhas');
});

test('o cartão de faturas está FORA do trecho do saldo da 99Pay (os testes antigos desse trecho continuam valendo como estavam)', () => {
  const ini = MES.indexOf('// ── saldo na 99Pay: só leitura'), fim = MES.indexOf('// Sob "Entradas"/"Saídas" do resumo');
  assert.ok(ini > 0 && fim > ini);
  const trecho = MES.slice(ini, fim);
  assert.ok(!/faturas|fat-|pluggyRead|pluggyInfo|pluggyState|pluggyPrefs|pluggyText|faturasPlan|inv-/.test(trecho), 'o trecho do saldo 99Pay não pode citar nada do Pluggy novo');
  // o cartão novo de faturas fica depois do trecho e não faz nenhum pedido do saldo (os dois que existem são de antes)
  assert.ok(MES.indexOf('function faturasModel()') > fim, 'o cartão de faturas vem depois do trecho do saldo');
  assert.equal([...MES.matchAll(/saldo99Read\('manual'\)/g)].length, 2, 'os dois pedidos manuais do saldo são os de antes');
  assert.ok(!/saldo99Read/.test(MES.slice(MES.indexOf('function faturasModel()'), MES.indexOf('function render(main)'))), 'o cartão de faturas não pede o saldo');
});

test('o botão de atualizar do topo: em Investimentos pede UMA leitura manual da área aberta; no Orçamento é o de sempre', () => {
  const r = sem(corpo(APP, 'function refreshTop() {'));
  assert.match(r, /if \(fichaOf\(state\.tab\) === 'inv'\) \{\s*var t = INV_TABS\.filter\([^\n]*\n\s*if \(t\) App\.pluggyRead\(t\.area, 'manual'\);\s*return;\s*\}\s*App\.reload\(false\);/);
  assert.ok(!/App\.reload/.test(r.slice(0, r.indexOf('return;'))), 'em Investimentos não recarrega o orçamento');
  // o texto do botão e o título acompanham a ficha
  assert.match(sem(corpo(APP, 'function updateTopo() {')), /'Ler agora \(atualizar esta tela\)' : 'Atualizar dados'/);
});

test('só duas fichas e duas telas de investimento, com os nomes combinados', () => {
  assert.match(APP, /var FICHAS = \[\{ id: 'orc', label: 'Orçamento', titulo: 'Orçamento' \}, \{ id: 'inv', label: 'Investimentos', titulo: 'Investimentos' \}\];/);
  assert.match(APP, /\{ id: 'internacional', label: 'Internacional', icon: 'globe', area: 'internacional' \}/);
  assert.match(APP, /\{ id: 'cofrinho', label: 'Cofrinho 99Pay', icon: 'piggy', area: 'cofrinho' \}/);
  assert.equal([...APP.matchAll(/var INV_TABS = \[([\s\S]*?)\];/g)][0][1].match(/id: '/g).length, 2);
  // as 6 abas de sempre continuam as mesmas, na mesma ordem
  const abas = [...APP.match(/var TABS = \[([\s\S]*?)\];/)[1].matchAll(/id: '([a-z]+)'/g)].map((m) => m[1]);
  assert.deepEqual(abas, ['mes', 'proj', 'sim', 'compras', 'itens', 'conta']);
});

test('links externos do Pluggy: um só endereço, abre fora do app e sem passar a página de origem', () => {
  for (const [nome, src] of [['proj-view.js', PROJ], ['month-view.js', MES]]) {
    assert.match(src, /var MEUPLUGGY = 'https:\/\/meu\.pluggy\.ai\/';/, nome);
    const ancoras = [...sem(src).matchAll(/h\('a', \{([^}]*)\}/g)].map((m) => m[1]);
    assert.ok(ancoras.length >= 1, nome + ' tem o link');
    for (const a of ancoras) assert.match(a, /href: MEUPLUGGY, target: '_blank', rel: 'noopener noreferrer'/, nome + ': ' + a);
  }
  for (const [nome, src] of [['app.js', APP], ['data.js', DATA], ['proj-view.js', PROJ], ['month-view.js', MES]]) {
    const enderecos = [...sem(src).matchAll(/https?:\/\/[^\s'"`)]+/g)].map((m) => m[0]);
    for (const e of enderecos) assert.ok(/^https:\/\/(meu\.pluggy\.ai\/|abcdefghijklmnopqrst\.supabase\.co|[a-z0-9-]+\.supabase\.co|challenges\.cloudflare\.com|www\.w3\.org\/)/.test(e) || /^https:\/\/[a-z0-9.-]+\.supabase\.co/.test(e), nome + ' cita ' + e);
  }
});

test('as telas novas não usam HTML cru (só nós criados com h()) nem texto vindo de fora sem passar por textContent', () => {
  for (const [nome, src] of [['app.js', APP], ['proj-view.js', PROJ], ['month-view.js', MES], ['data.js', DATA]]) {
    assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(sem(src)), nome);
  }
});

// ── visual ──────────────────────────────────────────────────────────────
const BLOCO = CSS.slice(CSS.indexOf('/* ── fichário: as abas na lateral do caderno'), CSS.indexOf('/* ── relatórios'));
test('o CSS novo usa só cores que já existem no app (nenhuma cor nova, nenhum par sem teste de contraste)', () => {
  assert.ok(BLOCO.length > 2000, 'o bloco do fichário foi encontrado');
  assert.ok(!/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/.test(BLOCO), 'cor escrita direto no CSS novo');
  const definidas = new Set([...CSS.slice(0, CSS.indexOf('/* ── base')).matchAll(/(--[a-z0-9-]+):/g)].map((m) => m[1]));
  for (const m of BLOCO.matchAll(/var\((--[a-z0-9-]+)/g)) assert.ok(definidas.has(m[1]), 'variável sem definição: ' + m[1]);
});

test('a lateral do fichário: abas escritas na vertical, grudadas na borda, que acompanham a rolagem e cabem no toque', () => {
  const ficha = /\.ficha\s*\{([^}]*)\}/.exec(BLOCO)[1], fichario = /\.fichario\s*\{([^}]*)\}/.exec(BLOCO)[1];
  assert.match(ficha, /writing-mode:\s*vertical-rl/);
  assert.match(ficha, /min-height:\s*44px/, 'altura mínima de toque');
  assert.match(ficha, /width:\s*30px/);
  assert.match(fichario, /position:\s*sticky/);
  assert.match(fichario, /top:\s*calc\(73px \+ var\(--safe-t\)\)/, 'logo abaixo do topo');
  assert.match(fichario, /z-index:\s*4/, 'abaixo do topo (5), do menu de baixo (6) e das folhas (21)');
  assert.match(fichario, /width:\s*34px/);
  // a ficha aberta se destaca por cor E por tamanho (não só pela cor), usando o par azul/sobre-azul do app
  assert.match(BLOCO, /\.ficha\[aria-current="page"\]\s*\{[^}]*width:\s*34px;[^}]*background:\s*var\(--azul\);[^}]*color:\s*var\(--sobre-azul\)/);
  // e a coluna do conteúdo reserva a largura da lateral (34 px): .corpo.com-ficha cabe 640 + 34
  assert.match(BLOCO, /max-width:\s*calc\(640px \+ 34px\)/);
});

test('todo nome de classe que as telas novas criam tem estilo no app.css (nada ficou sem visual)', () => {
  const usadas = new Set();
  const ini = PROJ.indexOf('// ══ Investimentos'), mes = sem(MES);
  assert.ok(ini > 0, 'achei o começo do bloco de Investimentos');
  const fontes = sem(PROJ.slice(ini)) + mes.slice(mes.indexOf('function faturasModel()'), mes.indexOf('function render(main)')) + sem(corpo(APP, 'function drawFichas() {'));
  for (const m of fontes.matchAll(/'class':\s*'([^']+)'/g)) m[1].split(/\s+/).forEach((c) => usadas.add(c));
  for (const c of [...usadas]) if (c.endsWith('-')) usadas.delete(c);   // prefixo + id montado na hora (ficha-orc, ficha-inv): só gancho
  // classes que já existiam no app (ou são só ganchos de comportamento) e as montadas com sufixo
  const jaExistiam = new Set(['aviso', 'info', 'ajuda', 'estado', 'ok', 'low', 'neg', 'nulo', 'livro', 'secao', 'total', 'meta', 'nome-txt', 'neg-txt', 'btn', 'p', 'primario', 'cheio', 'vazio', 'carregando', 'sr', 'sub-titulo', 'extrato', 'ex-linha', 'v', 'ex-res', 'tabela', 'cel', 'erro', 'fichario', 'ficha']);
  assert.ok(usadas.size >= 30, 'o teste enxergou as classes das telas novas: ' + usadas.size);
  for (const c of usadas) {
    if (jaExistiam.has(c)) continue;
    assert.ok(new RegExp('\\.' + c.replace(/[-]/g, '\\-') + '(?![a-z0-9-])').test(CSS), 'a classe ' + c + ' não tem estilo no app.css');
  }
});

// ── o que NÃO mudou ─────────────────────────────────────────────────────
test('a lista de arquivos do carregador não mudou: nenhum arquivo novo (as telas novas moraram nos arquivos que já existiam)', () => {
  const lista = [...INDEX.match(/var FILES = \[([\s\S]*?)\];/)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual(lista, [
    'config.js', 'vendor/supabase.js',
    'js/format.js', 'js/engine.js', 'js/dom.js', 'js/data.js', 'js/chart.js',
    'js/sheets.js', 'js/auth-view.js', 'js/month-view.js', 'js/proj-view.js',
    'js/sim-view.js', 'js/items-view.js', 'js/account-view.js', 'js/app.js'
  ]);
  const emDisco = fs.readdirSync(path.join(root, 'docs', 'js')).map((f) => 'js/' + f).sort();
  assert.deepEqual(emDisco, lista.filter((f) => f.startsWith('js/')).sort(), 'todo arquivo de docs/js está na lista, e só ele');
  // o Pluggy novo não pede nenhum endereço novo à política de segurança
  assert.ok(!/pluggy/i.test(INDEX.match(/Content-Security-Policy" content="([^"]*)"/)[1]), 'a política de segurança não cita a Pluggy: o app nunca fala com ela');
});

test('o sw.js e o config.js não citam o Pluggy (nada mudou neles)', () => {
  assert.ok(!/pluggy/i.test(read('docs', 'sw.js')));
  assert.ok(!/pluggy/i.test(read('docs', 'config.js')));
});

// 1.7.1: o cartão das faturas aparece no mês atual mesmo sem fatura nele quando há cartão lido sem item (a escolha do item só
// existe dentro do cartão: sem isso o cartão sumia e a pessoa nunca conseguia ligar o cartão)
test('month-view.js: cartão lido sem item faz o cartão de faturas aparecer no mês atual, com o botão "Escolher o item"', () => {
  const fs = require('node:fs'), path = require('node:path');
  const m = fs.readFileSync(path.join(__dirname, '..', 'docs', 'js', 'month-view.js'), 'utf8');
  assert.match(m, /var semLigar = plan \? plan\.cards\.filter\(function \(c\) \{ return !c\.item && c\.lidas && soltos\.indexOf\(c\) < 0; \}\) : \[\];/);
  assert.match(m, /mostra: rows\.length > 0 \|\| soltos\.length > 0 \|\| problema \|\| \(atual && semLigar\.length > 0\)/);
  assert.match(m, /if \(m\.atual\) m\.semLigar\.forEach\(function \(c\) \{[\s\S]{0,700}linkSheet\(c\)[\s\S]{0,120}Escolher o item/);
});
