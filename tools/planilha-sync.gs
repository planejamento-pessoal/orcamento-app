// Orçamento → planilha. Atualiza do mês atual até o último mês da aba ORÇAMENTO.
// Rode "instalar" uma vez; depois roda sozinho (a cada 1 minuto e quando o app avisa).
// As colunas são achadas pelo NOME do título (não pela letra). Conta nova do app = coluna nova,
// criada na ordem de vencimento.
var URL_FUNCAO = 'https://tgxfkeqrwahnieesnlyd.supabase.co/functions/v1/sheet-sync';
var TOKEN = 'COLE_AQUI_A_SENHA_SHEET_SYNC_TOKEN';
var ABA = 'ORÇAMENTO';
var LINHA_TITULO = 7;      // linha dos títulos das colunas
var PRIMEIRA = 8;          // primeira linha de mês (abr./2026)
var ULTIMA = 23;           // última linha de mês (jun./2027); linhas que não são mês (ex.: TOTAL ANO) são puladas
var MAX_NOVAS = 3;         // no máximo 3 colunas criadas por vez
var MESES = ['jan.','fev.','mar.','abr.','mai.','jun.','jul.','ago.','set.','out.','nov.','dez.'];

// Quando o nome no app é diferente do título da planilha (ambos sem acento, maiúsculos, sem "Venc N").
var APELIDO_SAIDA = {
  'INTERNET MAE': 'INT. MAE', 'ENEL': 'ENNEL', 'INTERNET CASA': 'INTERNET',
  'GUARDAR CARRO': 'CARRO QUARDAR', 'CARTAO PORTO SEGURO': 'PORTO SEGURO',
  'AMORTIZAR CAIXA': 'AMORT. CAIXA', 'CONVENIO CHRIS': 'CONV CHRIS'
};
var APELIDO_ENTRADA = { '2°PARC 13': 'BONUS' };

function norma_(t) {
  return String(t).normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase()
    .replace(/\s+/g, ' ').trim();
}
function tituloChave_(t) {
  return norma_(t).replace(/\b(VENC|DIA)\s*\d+\b/g, '').replace(/\s+/g, ' ').trim();
}
function diaDoTitulo_(t) {
  var m = norma_(t).match(/\bVENC\s*(\d+)\b/);
  return m ? Number(m[1]) : null;
}
function ehMes_(r) { return /^[a-zç]{3}\.\/\d{4}$/i.test(String(r).trim()); }
function letra_(n) {
  var s = '';
  while (n > 0) { var r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); }
  return s;
}

function sincronizar() {
  var trava = LockService.getScriptLock();
  if (!trava.tryLock(20000)) return;
  try { sincronizar_(); } finally { trava.releaseLock(); }
}

// Aviso instantâneo vindo do banco (App da Web)
function doPost(e) {
  var ok = false;
  try { ok = JSON.parse(e.postData.contents).token === TOKEN; } catch (x) {}
  if (ok) sincronizar();
  return ContentService.createTextOutput(ok ? 'ok' : 'negado');
}

function mesAtual_() {
  var agora = new Date();
  var ano = Number(Utilities.formatDate(agora, 'America/Sao_Paulo', 'yyyy'));
  var mm = Number(Utilities.formatDate(agora, 'America/Sao_Paulo', 'M'));
  return { mes: ano + '-' + (mm < 10 ? '0' : '') + mm + '-01', rotulo: MESES[mm - 1] + '/' + ano };
}

function sincronizar_() {
  var atual = mesAtual_();
  var ano = Number(atual.mes.slice(0, 4)), mm = Number(atual.mes.slice(5, 7));
  var aba = SpreadsheetApp.getActive().getSheetByName(ABA);
  var rotulos = aba.getRange(PRIMEIRA, 1, ULTIMA - PRIMEIRA + 1, 1).getDisplayValues()
    .map(function (r) { return String(r[0]).trim(); });
  // do mês atual até o último mês que existir na planilha
  for (var i = 0; i < 24; i++) {
    var n = mm - 1 + i, a = ano + Math.floor(n / 12), k = n % 12;
    var rotulo = MESES[k] + '/' + a;
    if (i > 0 && rotulos.indexOf(rotulo) < 0) break;
    var resp = UrlFetchApp.fetch(URL_FUNCAO, {
      method: 'post', contentType: 'application/json',
      headers: { 'x-sync-token': TOKEN },
      payload: JSON.stringify({ mes: a + '-' + (k < 9 ? '0' : '') + (k + 1) + '-01' }),
      muteHttpExceptions: true
    });
    if (resp.getResponseCode() !== 200) { registrar_('Erro ' + resp.getResponseCode() + ' ao ler o app', [], []); return; }
    var d = JSON.parse(resp.getContentText());
    if (i > 0) d.saldo99_cents = null;   // nos meses futuros a coluna 99Pay não é tocada
    aplicar_(d, rotulo);
  }
}

// Lê a linha de títulos e separa as colunas de saídas e de entradas.
function secoes_(aba) {
  var ult = aba.getLastColumn();
  var cab = aba.getRange(LINHA_TITULO, 1, 1, ult).getDisplayValues()[0];
  var totS = 0, totM = 0, i;
  for (i = 0; i < cab.length; i++) {
    var k = norma_(cab[i]);
    if (!totS && k.indexOf('TOTAL SAIDAS') === 0) totS = i + 1;
    if (!totM && k.indexOf('TOTAL MES') === 0) totM = i + 1;
  }
  if (!totS || !totM) return null;
  var saidas = [], entradas = [];
  for (i = 2; i < totS; i++) saidas.push(i);                 // colunas 2..totS-1 (1 = MÊS)
  var primE = 0, ultE = 0;
  for (i = totS + 1; i < totM; i++) {
    if (String(cab[i - 1]).trim() !== '') { if (!primE) primE = i; ultE = i; }
  }
  if (primE) for (i = primE; i <= ultE; i++) entradas.push(i);
  return { cab: cab, totS: totS, totM: totM, saidas: saidas, entradas: entradas, primE: primE, ultE: ultE };
}

function mapa_(cab, cols) {
  var mp = {};
  cols.forEach(function (c) {
    var k = tituloChave_(cab[c - 1]);
    if (k && !mp[k]) mp[k] = c;
  });
  return mp;
}

function chaveItem_(it) {
  var k = norma_(it.nome);
  var ap = it.kind === 'saida' ? APELIDO_SAIDA : APELIDO_ENTRADA;
  return ap[k] || k;
}

// Cria uma coluna para uma conta nova, na ordem de vencimento (saídas) ou no fim das entradas.
function criarColuna_(aba, it) {
  var s = secoes_(aba);
  var pos, origem;
  if (it.kind === 'saida') {
    pos = s.totS;                                   // por padrão, no fim das saídas
    if (it.due_day) {
      for (var j = 0; j < s.saidas.length; j++) {
        var d = diaDoTitulo_(s.cab[s.saidas[j] - 1]);
        if (d !== null && d > it.due_day) { pos = s.saidas[j]; break; }
      }
    }
    aba.insertColumnBefore(pos);
    origem = pos === 2 ? 3 : 2;                    // copia o visual da primeira coluna de saídas
  } else {
    pos = s.ultE + 1;                               // depois da última entrada (ainda dentro da soma)
    aba.insertColumnBefore(pos);
    origem = s.primE;
  }
  aba.getRange(LINHA_TITULO, origem, ULTIMA - LINHA_TITULO + 2, 1)
     .copyTo(aba.getRange(LINHA_TITULO, pos, ULTIMA - LINHA_TITULO + 2, 1));
  var rot = aba.getRange(PRIMEIRA, 1, ULTIMA - PRIMEIRA + 1, 1).getDisplayValues();
  for (var q = 0; q < rot.length; q++) if (ehMes_(rot[q][0])) aba.getRange(PRIMEIRA + q, pos).clearContent();
  var tit = String(it.nome).trim();
  if (it.kind === 'saida' && it.due_day) tit += '\nVenc ' + it.due_day;
  aba.getRange(LINHA_TITULO, pos).setValue(tit);
  return tit.replace('\n', ' ');
}

// As somas de cada mês precisam cobrir todas as colunas, mesmo as recém-criadas.
function refazerSomas_(aba) {
  var s = secoes_(aba);
  var tS = letra_(s.totS), fimS = letra_(s.totS - 1);
  var iniE = letra_(s.primE), fimE = letra_(s.totM - 1);
  var rot = aba.getRange(PRIMEIRA, 1, ULTIMA - PRIMEIRA + 1, 1).getDisplayValues();
  for (var r = PRIMEIRA; r <= ULTIMA; r++) {
    if (!ehMes_(rot[r - PRIMEIRA][0])) continue;   // pula a linha TOTAL ANO
    aba.getRange(tS + r).setFormula('=SUM(B' + r + ':' + fimS + r + ')');
    aba.getRange(letra_(s.totM) + r).setFormula('=SUM(' + iniE + r + ':' + fimE + r + ')-' + tS + r);
  }
}

function aplicar_(d, rotulo) {
  var aba = SpreadsheetApp.getActive().getSheetByName(ABA);
  var rotulos = aba.getRange(PRIMEIRA, 1, ULTIMA - PRIMEIRA + 1, 1).getDisplayValues();
  var linha = 0;
  for (var i = 0; i < rotulos.length; i++) if (String(rotulos[i][0]).trim() === rotulo) linha = PRIMEIRA + i;
  if (!linha) { registrar_('Linha ' + rotulo + ' não encontrada na planilha', [], []); return; }

  var s = secoes_(aba);
  if (!s) { registrar_('Não achei TOTAL SAÍDAS / TOTAL MÊS na linha de títulos', [], []); return; }

  // 1) contas em aberto sem coluna -> cria a coluna
  var criadas = [];
  var ms = mapa_(s.cab, s.saidas), me = mapa_(s.cab, s.entradas);
  var faltam = [], vistos = {};
  d.itens.forEach(function (it) {
    if (it.carry || it.pago) return;
    var k = chaveItem_(it);
    if (k === '99PAY') return;
    var mp = it.kind === 'saida' ? ms : me;
    var id = it.kind + '|' + k;
    if (!mp[k] && !vistos[id]) { vistos[id] = 1; faltam.push(it); }
  });
  var sobras = [];
  faltam.forEach(function (it, n) {
    if (n < MAX_NOVAS) criadas.push(criarColuna_(aba, it));
    else sobras.push(it.nome);
  });
  if (criadas.length) { SpreadsheetApp.flush(); refazerSomas_(aba); }

  // 2) valores da linha do mês
  s = secoes_(aba);
  ms = mapa_(s.cab, s.saidas); me = mapa_(s.cab, s.entradas);
  var valores = {};                                   // coluna -> valor
  s.saidas.concat(s.entradas).forEach(function (c) { valores[c] = 0; });
  var col99 = me['99PAY'];
  d.itens.forEach(function (it) {
    if (it.carry || it.pago) return;
    var k = chaveItem_(it);
    if (k === '99PAY') return;
    var c = (it.kind === 'saida' ? ms : me)[k];
    if (c) valores[c] += it.cents / 100;
  });
  if (col99 && d.saldo99_cents !== null && d.saldo99_cents !== undefined) valores[col99] = d.saldo99_cents / 100;
  else if (col99) delete valores[col99];

  Object.keys(valores).forEach(function (c) {
    var v = Math.round(valores[c] * 100) / 100;
    var cel = aba.getRange(linha, Number(c));
    var novo = v === 0 ? '' : v;
    if (cel.getValue() !== novo) cel.setValue(novo);
  });
  registrar_('OK ' + rotulo, sobras, criadas);
}

function registrar_(status, sobras, criadas) {
  var ss = SpreadsheetApp.getActive();
  var aba = ss.getSheetByName('SYNC_LOG') || ss.insertSheet('SYNC_LOG');
  var agora = Utilities.formatDate(new Date(), 'America/Sao_Paulo', 'dd/MM/yyyy HH:mm');
  var linhas = [
    ['Última atualização: ' + agora],
    ['Situação: ' + status],
    ['Contas do app sem coluna na planilha: ' + (sobras.length ? sobras.join(' | ') : 'nenhuma')]
  ];
  if (criadas && criadas.length) {
    linhas.push(['Colunas criadas em ' + agora + ' (confira o visual): ' + criadas.join(' | ')]);
  } else {
    var ant = aba.getRange('A4').getValue();
    linhas.push([ant && String(ant).indexOf('Colunas criadas') === 0 ? ant : '']);
  }
  aba.getRange(1, 1, 4, 1).setValues(linhas);
}

function instalar() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'sincronizar') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('sincronizar').timeBased().everyMinutes(1).create();
  sincronizar();
}
