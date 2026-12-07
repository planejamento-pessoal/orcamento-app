// Orçamento → planilha. Atualiza a linha do mês atual (aba ORÇAMENTO).
// Rode "instalar" uma vez; depois roda sozinho a cada 1 minuto.
var URL_FUNCAO = 'https://tgxfkeqrwahnieesnlyd.supabase.co/functions/v1/sheet-sync';
var TOKEN = 'COLE_AQUI_A_SENHA_SHEET_SYNC_TOKEN';
var ABA = 'ORÇAMENTO';
var MESES = ['jan.','fev.','mar.','abr.','mai.','jun.','jul.','ago.','set.','out.','nov.','dez.'];

// nome no app -> coluna da planilha (nome sem acento, maiúsculo)
var COLUNAS = {
  'INTER':'B', 'GARAGEM':'C', 'PERUA LUAN':'D', 'SANTANDER':'E', 'FIES':'F',
  'CONDOMINIO':'G', 'INTERNET MAE':'H', 'CAIXA ELO':'I', 'CAIXA VISA':'J',
  'ENEL':'K', 'INTERNET CASA':'L', 'GUARDAR CARRO':'M', 'CARTAO PORTO SEGURO':'N',
  'RENEGOCIACAO JESSICA':'O', 'FINAC. CAIXA AP':'P', 'AMORTIZAR CAIXA':'Q',
  'CONVENIO CHRIS':'R',
  'SALARIO BRUNO':'U', 'SALARIO JESSICA':'V', 'VALE':'W', '2°PARC 13':'Y',
  'GARAGEM RENDA':'Z', 'INT. DENISE':'AA', 'INT. BETINHO':'AB'
};
var COL_99PAY = 'X';

function chave(nome) {
  return String(nome).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim();
}

function sincronizar() {
  var trava = LockService.getScriptLock();
  if (!trava.tryLock(20000)) return;
  try { sincronizar_(); } finally { trava.releaseLock(); }
}

// Aviso instantâneo vindo do banco (opcional; precisa publicar como app da web)
function doPost(e) {
  var ok = false;
  try { ok = JSON.parse(e.postData.contents).token === TOKEN; } catch (x) {}
  if (ok) sincronizar();
  return ContentService.createTextOutput(ok ? 'ok' : 'negado');
}

function sincronizar_() {
  var agora = new Date();
  var ano = Number(Utilities.formatDate(agora, 'America/Sao_Paulo', 'yyyy'));
  var mm = Number(Utilities.formatDate(agora, 'America/Sao_Paulo', 'M'));
  var mes = ano + '-' + (mm < 10 ? '0' : '') + mm + '-01';
  var rotulo = MESES[mm - 1] + '/' + ano;

  var resp = UrlFetchApp.fetch(URL_FUNCAO, {
    method: 'post', contentType: 'application/json',
    headers: { 'x-sync-token': TOKEN },
    payload: JSON.stringify({ mes: mes }), muteHttpExceptions: true
  });
  if (resp.getResponseCode() !== 200) { registrar_('Erro ' + resp.getResponseCode() + ' ao ler o app', []); return; }
  var d = JSON.parse(resp.getContentText());

  var aba = SpreadsheetApp.getActive().getSheetByName(ABA);
  var rotulos = aba.getRange('A8:A16').getDisplayValues();
  var linha = 0;
  for (var i = 0; i < rotulos.length; i++) if (String(rotulos[i][0]).trim() === rotulo) linha = 8 + i;
  if (!linha) { registrar_('Linha ' + rotulo + ' não encontrada na planilha', []); return; }

  var valores = {}; var sobras = [];
  Object.keys(COLUNAS).forEach(function (k) { valores[COLUNAS[k]] = 0; });
  d.itens.forEach(function (it) {
    if (it.carry || it.pago) return;
    var col = COLUNAS[chave(it.nome)];
    if (col) valores[col] += it.cents / 100;
    else sobras.push(it.nome + ' ' + (it.cents / 100).toFixed(2).replace('.', ','));
  });
  if (d.saldo99_cents !== null && d.saldo99_cents !== undefined) valores[COL_99PAY] = d.saldo99_cents / 100;

  Object.keys(valores).forEach(function (col) {
    var v = Math.round(valores[col] * 100) / 100;
    var cel = aba.getRange(col + linha);
    var novo = v === 0 ? '' : v;
    if (cel.getValue() !== novo) cel.setValue(novo);
  });
  registrar_('OK ' + rotulo, sobras);
}

function registrar_(status, sobras) {
  var ss = SpreadsheetApp.getActive();
  var aba = ss.getSheetByName('SYNC_LOG') || ss.insertSheet('SYNC_LOG');
  aba.getRange('A1:A3').setValues([
    ['Última atualização: ' + Utilities.formatDate(new Date(), 'America/Sao_Paulo', 'dd/MM/yyyy HH:mm')],
    ['Situação: ' + status],
    ['Contas do app sem coluna na planilha: ' + (sobras.length ? sobras.join(' | ') : 'nenhuma')]
  ]);
}

function instalar() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'sincronizar') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('sincronizar').timeBased().everyMinutes(1).create();
  sincronizar();
}
