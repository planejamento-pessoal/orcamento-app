/* ════════════════════════════════════════════════════════════════════════
   app.js — estado, abas, carregamento e entrada no app.
   Fluxo: configurado? → sessão? → perfil/convite? → dados (cópia local
   primeiro, internet em seguida) → telas.
   ════════════════════════════════════════════════════════════════════════ */
(function (App) {
  'use strict';
  var d = App.dom, F = App.fmt, E = window.Engine, D = App.data, h = d.h;
  App.version = '1.10.12';
  App.views = App.views || {};

  var state = App.state = {
    user: null, profile: null, role: null, data: null, idxFor: null, idxCache: null,
    tab: 'mes', month: F.currentMonth(), projCount: 12, projStart: null,
    lastTab: { orc: 'mes', inv: 'internacional' },   // a última aba de cada ficha do fichário: ao trocar de ficha, volta onde estava
    offline: false, lastLoad: 0, savedAt: 0, loading: false,
    saldo99: null,  // leituras do saldo da 99Pay (só admin, só na memória; veja "saldo na 99Pay" abaixo)
    pluggy: null    // leituras do Pluggy: faturas dos cartões, Avenue e cofrinho da 99Pay (só admin, só na memória; veja "Pluggy" abaixo)
  };
  // O app é um fichário: cada ficha (aba na lateral) é uma seção do caderno, com o seu próprio menu embaixo.
  // Ficha 1 = o orçamento de sempre; ficha 2 = Investimentos (só o admin, porque as leituras do Pluggy só ele enxerga).
  var TABS = [
    { id: 'mes', label: 'Mês', icon: 'calendar' },
    { id: 'proj', label: 'Projeção', icon: 'chart' },
    { id: 'sim', label: 'Simular', icon: 'calc' },
    { id: 'compras', label: 'Compras', icon: 'bag' },
    { id: 'itens', label: 'Itens', icon: 'list' },
    { id: 'conta', label: 'Conta', icon: 'user' }
  ];
  var INV_TABS = [
    { id: 'internacional', label: 'Internacional', icon: 'globe', area: 'internacional' },
    { id: 'cofrinho', label: 'Cofrinho 99Pay', icon: 'piggy', area: 'cofrinho' }
  ];
  var FICHAS = [{ id: 'orc', label: 'Orçamento', titulo: 'Orçamento' }, { id: 'inv', label: 'Investimentos', titulo: 'Investimentos' }];
  function fichaOf(tab) { return INV_TABS.some(function (t) { return t.id === tab; }) ? 'inv' : 'orc'; }
  App.fichaOf = fichaOf;
  var ROLE_TXT = { admin: 'Admin', editor: 'Editor', leitor: 'Só leitura', bloqueado: 'Bloqueado' };
  App.ROLE_TXT = ROLE_TXT;

  App.can = function () { return state.role === 'admin' || state.role === 'editor'; };
  App.isAdmin = function () { return state.role === 'admin'; };
  App.index = function () {
    if (state.idxFor !== state.data) { state.idxCache = E.buildIndex(state.data); state.idxFor = state.data; }
    return state.idxCache;
  };
  App.root = function () { return document.getElementById('app'); };

  // ── tema ───────────────────────────────────────────────────────────────
  App.setTheme = function (mode) { // 'auto' | 'claro' | 'escuro'
    var el = document.documentElement;
    if (mode === 'claro') el.setAttribute('data-theme', 'light');
    else if (mode === 'escuro') el.setAttribute('data-theme', 'dark');
    else el.removeAttribute('data-theme');
    try { if (mode === 'auto') localStorage.removeItem('orc.tema'); else localStorage.setItem('orc.tema', mode); } catch (e) {}
    var dark = mode === 'escuro' || (mode === 'auto' && window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', dark ? '#0E1912' : '#E8EFE3');
  };
  App.getTheme = function () { try { return localStorage.getItem('orc.tema') || 'auto'; } catch (e) { return 'auto'; } };

  // ── moldura (topo, conteúdo, abas) ─────────────────────────────────────
  function buildShell() {
    var root = App.root();
    d.clear(root);
    var refresh = h('button', { 'class': 'icon-btn', type: 'button', 'aria-label': 'Atualizar dados', id: 'btn-refresh', on: { click: refreshTop } }, d.icon('refresh'));
    var topo = h('header', { 'class': 'topo' },
      h('h1', { id: 'titulo', text: 'Orçamento' }),
      h('button', { 'class': 'led-btn', type: 'button', id: 'led', hidden: true, on: { click: abrirLed } }, h('span', { 'class': 'led' })),
      h('div', { 'class': 'acoes' }, h('span', { 'class': 'papel', id: 'papel', text: ROLE_TXT[state.role] || '' }), h('span', { id: 'fab-host' }), refresh));
    var banner = h('div', { 'class': 'faixa-offline', id: 'faixa', role: 'status', hidden: true });
    var main = h('main', { 'class': 'main', id: 'main' });
    var corpo = h('div', { 'class': 'corpo', id: 'corpo' }, main);   // o conteúdo e, só para o admin, as abas do fichário na lateral
    var tabs = h('nav', { 'class': 'tabs', id: 'abas', 'aria-label': 'Seções do app' });
    root.appendChild(h('div', { 'class': 'app' }, topo, banner, corpo, tabs));
    drawTabs();
    drawFichas();
    updateTopo();
  }
  // O menu de baixo é o da ficha em que a pessoa está.
  function drawTabs() {
    var nav = document.getElementById('abas');
    if (!nav) return;
    d.clear(nav);
    var inv = fichaOf(state.tab) === 'inv';
    (inv ? INV_TABS : TABS).forEach(function (t) {
      nav.appendChild(h('button', { 'class': 'tab', type: 'button', 'data-tab': t.id, on: { click: function () { App.go(t.id); } } }, d.icon(t.icon), h('span', { text: t.label })));
    });
    nav.setAttribute('aria-label', inv ? 'Seções de Investimentos' : 'Seções do app');
    updateTabs();
  }
  function updateTabs() {
    var btns = document.querySelectorAll('.tab');
    for (var i = 0; i < btns.length; i++) {
      if (btns[i].getAttribute('data-tab') === state.tab) btns[i].setAttribute('aria-current', 'page');
      else btns[i].removeAttribute('aria-current');
    }
  }
  // As abas do fichário, coladas na borda direita da página, como as divisórias de um caderno de argolas. Só o admin as vê: sem
  // elas o app é exatamente o de antes. (As leituras do Pluggy só o admin consegue ler, então não haveria o que mostrar aos outros.)
  function drawFichas() {
    var corpo = document.getElementById('corpo');
    if (!corpo) return;
    var old = document.getElementById('fichario');
    if (old) old.parentNode.removeChild(old);
    var show = App.isAdmin();
    corpo.classList.toggle('com-ficha', show);
    if (!show) return;
    var cur = fichaOf(state.tab);
    var nav = h('nav', { 'class': 'fichario', id: 'fichario', 'aria-label': 'Fichário: partes do caderno' });
    FICHAS.forEach(function (f) {
      nav.appendChild(h('button', {
        'class': 'ficha ficha-' + f.id, type: 'button', 'data-ficha': f.id, 'aria-current': f.id === cur ? 'page' : null,
        on: { click: function () { App.goFicha(f.id); } }
      }, h('span', { text: f.label })));
    });
    corpo.appendChild(nav);
  }
  // Título do topo e o que o botão de atualizar faz: em Investimentos ele pede uma leitura nova (só desta tela).
  function updateTopo() {
    var inv = fichaOf(state.tab) === 'inv', t = document.getElementById('titulo'), b = document.getElementById('btn-refresh');
    if (t) t.textContent = inv ? 'Investimentos' : 'Orçamento';
    if (b) b.setAttribute('aria-label', inv ? 'Ler agora (atualizar esta tela)' : 'Atualizar dados');
    drawIaFab();
  }
  // Balão flutuante que abre o chat com IA (só admin e editor). O chat em si fica em account-view.js (App.abrirChatIA).
  function drawIaFab() {
    var old = document.getElementById('ia-balao'), app = document.querySelector('.app');
    if (old) old.parentNode.removeChild(old);
    if (!app || !App.can()) return;
    app.appendChild(h('button', { 'class': 'ia-balao', id: 'ia-balao', type: 'button', title: 'Chat com IA', 'aria-label': 'Abrir o chat com IA', on: { click: function () { if (App.abrirChatIA) App.abrirChatIA(); } } }, d.icon('chatia')));
  }
  function refreshTop() {
    if (fichaOf(state.tab) === 'inv') {
      var t = INV_TABS.filter(function (x) { return x.id === state.tab; })[0];
      if (t) App.pluggyRead(t.area, 'manual');
      return;
    }
    App.reload(false);
  }
  function updateBanner() {
    var f = document.getElementById('faixa');
    if (!f) return;
    if (state.offline) {
      f.hidden = false;
      f.textContent = 'Sem conexão. Mostrando a última cópia' + (state.savedAt ? ' (salva em ' + F.whenShort(new Date(state.savedAt).toISOString()) + ')' : '') + '. Alterações só com internet.';
    } else f.hidden = true;
  }
  App.setFab = function (spec) {
    var host = document.getElementById('fab-host');
    if (!host) return;
    d.clear(host);
    if (spec) host.appendChild(h('button', { 'class': 'fab', type: 'button', title: spec.label, on: { click: spec.on } }, d.icon(spec.icon || 'plus'), h('span', { 'class': 'sr', text: spec.label })));
  };

  // ── LED de alerta: vermelho se algum mês (do atual em diante) fica abaixo do saldo mínimo ──
  function ledInfo() {
    if (!state.data) return null;
    var ultimo = null;
    state.data.entries.forEach(function (e) { var m = e.month.slice(0, 7); if (!ultimo || m > ultimo) ultimo = m; });
    return E.alertaSaldo(App.index(), state.data.settings, F.currentMonth(), ultimo);
  }
  function updateLed() {
    var el = document.getElementById('led');
    if (!el) return;
    var a = null;
    try { a = ledInfo(); } catch (e) {}
    el.hidden = !a;
    if (!a) return;
    el.classList.toggle('alerta', a.meses.length > 0);
    el.setAttribute('aria-label', a.meses.length ? 'Alerta: há mês com saldo abaixo de ' + F.money(a.minCents) : 'Nenhum mês abaixo de ' + F.money(a.minCents));
  }
  function abrirLed() {
    var a = ledInfo();
    if (!a) return;
    var body = h('div', null, h('p', { text: a.meses.length
      ? 'Saldo abaixo de ' + F.money(a.minCents) + ':'
      : 'Nenhum mês fica abaixo de ' + F.money(a.minCents) + ' até ' + F.monthShort(a.ate) + '.' }));
    a.meses.forEach(function (m) { body.appendChild(h('p', null, F.monthShort(m.month) + ': ', h('b', { text: F.money(m.saldo) }))); });
    d.openSheet({ title: 'Alerta de saldo', body: body, focus: 'none' });
  }

  // ── navegação e desenho ────────────────────────────────────────────────
  App.go = function (tab, opts) {
    opts = opts || {};
    if (!App.views[tab] || (fichaOf(tab) === 'inv' && !App.isAdmin())) tab = 'mes';   // Investimentos é só do admin
    var antes = fichaOf(state.tab);
    if (opts.month) state.month = E.normMonth(opts.month);
    state.tab = tab;
    state.lastTab[fichaOf(tab)] = tab;
    if (fichaOf(tab) !== antes) { drawTabs(); drawFichas(); updateTopo(); } else updateTabs();
    if (fichaOf(tab) === 'inv') pluggyOnOpen();   // ao abrir Investimentos, confere o que há de novo no banco (antes de desenhar: já sai "Carregando…")
    App.render(false);
  };
  // Troca de ficha (aba na lateral): volta para a última aba que a pessoa tinha aberto nela.
  App.goFicha = function (ficha) {
    if (ficha === fichaOf(state.tab)) return;
    App.go(state.lastTab[ficha] || (ficha === 'inv' ? 'internacional' : 'mes'));
  };
  App.render = function (keepScroll) {
    avisosAtualizar();
    updateLed();
    var main = document.getElementById('main');
    if (!main) return;
    var y = keepScroll ? window.scrollY : 0;
    d.clear(main);
    App.setFab(null);
    if (!state.data && state.tab !== 'conta') {
      main.appendChild(state.loadError
        ? h('div', { 'class': 'vazio' }, h('p', { text: state.loadError }), h('p', null, h('button', { 'class': 'btn primario', type: 'button', text: 'Tentar de novo', on: { click: function () { App.reload(false); } } })))
        : h('div', { 'class': 'carregando', role: 'status', text: 'Carregando seu orçamento…' }));
      return;
    }
    try { App.views[state.tab].render(main); }
    catch (e) {
      if (window.console) console.error(e);
      main.appendChild(h('div', { 'class': 'vazio' }, h('p', { text: 'Algo deu errado ao desenhar esta tela.' }), h('p', { 'class': 'ajuda', text: String(e && e.message || e) })));
    }
    window.scrollTo(0, y);
  };
  function setStale(on) { var m = document.getElementById('main'); if (m) m.classList.toggle('velho', !!on); }

  // ── saldo na 99Pay (só admin) ──────────────────────────────────────────
  // Estado só na memória (nada disso vai para o aparelho): as leituras ficam no banco e só o admin as enxerga.
  // O app NUNCA fala com a Pluggy: quem lê é a função saldo-99pay do Supabase, e só leitura (sem pagar nem transferir).
  var S99_ABRIR_MS = 5 * 60 * 1000;     // ao voltar para o app, não repete a conferência antes disso
  var S99_ESPERA_MS = 30 * 1000;        // o banco só aceita outra leitura manual 30 s depois da anterior
  var S99_HORA_MS = 60 * 60 * 1000;     // e só uma leitura automática por hora
  // Acompanhamento depois de "Abrir MeuPluggy" (mais abaixo): quantas conferências, de quanto em quanto tempo e até quando.
  var S99_SEGUE_MAX = 6;                    // conferências por pedido
  var S99_SEGUE_GAP_MS = 30 * 1000;         // entre uma e outra (o banco não aceita menos que isso entre leituras manuais)
  var S99_SEGUE_VALE_MS = 30 * 60 * 1000;   // passados 30 min do toque em "Abrir MeuPluggy", o app não confere mais sozinho
  var S99_SEGUE_INICIO_MS = 15 * 1000;      // se a tela ainda estiver à vista 15 s depois do toque (janela dividida), começa mesmo assim
  var S99_SEGUE_TENTA = ['intervalo', 'em_andamento', 'sem_resposta_da_funcao', 'pluggy_indisponivel', 'banco_indisponivel'];   // falhas que podem passar sozinhas: as outras param
  function s99() {
    return state.saldo99 || (state.saldo99 = { installed: null, rows: [], loading: false, opening: false, openedAt: 0, until: 0, msg: null, err: null, lastCode: null, follow: null });
  }
  // ── saldo real: a leitura da 99Pay como ponto de partida do mês atual ──
  // O motor só usa o saldo lido se ele vier em state.data.saldoReal (veja engine.js). Quem põe e tira isso é a função
  // abaixo, sempre que a leitura ou os dados mudam. Fica só na memória e só para o admin (só ele enxerga as leituras).
  // Sem a hora das marcas (arquivo 03 do Supabase) não liga: a sobra pularia a cada marca antes de o banco atualizar,
  // então o app segue calculando como na 1.4.0.
  function liveWanted() {
    var S = state.saldo99, dt = state.data;
    if (!dt || !state.user || !App.isAdmin()) return null;
    if (dt.settledOk === false || dt.settledAtOk !== true) return null;
    var now = Date.now(), man = D.saldoManual(dt.settings, now);
    if (man.on) return man.real;   // chave ligada: nunca cai de volta para a leitura da Pluggy
    if (!S || S.installed !== true) return null;
    return D.saldoReal(D.saldo99Summary(S.rows, now), now);
  }
  // Põe (ou tira) o saldo lido nos dados. Devolve true se algo mudou (os dados ganham um objeto novo: o índice se refaz).
  function syncLive() {
    if (!state.data) return false;
    var want = liveWanted();
    if (D.sameSaldoReal(want, state.data.saldoReal || null)) return false;
    var nd = Object.assign({}, state.data);
    if (want) nd.saldoReal = want; else delete nd.saldoReal;
    state.data = nd;
    return true;
  }
  // O que mudou na leitura pode mudar as contas de qualquer aba: se o saldo lido mudou, redesenha a aba toda;
  // senão só o cartão da 99Pay (a lista não pula).
  function s99Draw() {
    if (syncLive()) { App.render(true); return; }
    if (App.views.mes && App.views.mes.saldo99Refresh) App.views.mes.saldo99Refresh();
  }

  function saldoDigitado() { return !!(state.data && D.saldoManual(state.data.settings).on); }
  App.saldoDigitado = saldoDigitado;
  // Liga (com o valor digitado, em centavos) ou desliga a chave "Digitar o saldo". Ao desligar, pede uma leitura nova.
  App.saldo99Manual = function (on, cents) {
    var S = state.saldo99, uid = state.user && state.user.id;
    if (!uid || !S || !App.isAdmin() || S.saving) return Promise.resolve(false);
    var patch = on ? { saldo99_manual: true, saldo99_manual_cents: cents, saldo99_manual_at: new Date().toISOString() } : { saldo99_manual: false };
    S.saving = true; S.msg = null;
    s99Draw();
    return D.saveSettings(patch).then(function (r) {
      if (!state.user || state.user.id !== uid || state.saldo99 !== S) return false;
      S.saving = false;
      if (!r.ok) { S.msg = { text: r.error, erro: true }; s99Draw(); return false; }
      S.editOn = false; S.draft = null;
      if (on) App.saldo99FollowStop();
      state.data = Object.assign({}, state.data, { settings: r.settings });
      syncLive();
      S.msg = { text: on ? 'Saldo digitado salvo: ' + F.money(cents) + '.' : 'Voltou para a leitura da Pluggy.', erro: false };
      App.render(true);
      if (!on) App.saldo99Read('ao_abrir');
      return true;
    });
  };

  // Pede uma leitura nova. 'manual' = botão "Ler agora" (mostra o resultado); 'ao_abrir' = automática (quieta: só aparece se der defeito).
  App.saldo99Read = function (origem) {
    var manual = origem === 'manual', S = state.saldo99, uid = state.user && state.user.id;
    if (!uid || !S || !App.isAdmin() || S.installed !== true || S.loading || saldoDigitado()) return Promise.resolve(false);
    if (manual && S.until > Date.now()) {   // ainda dentro do intervalo: nem pergunta ao servidor
      S.msg = { text: D.saldo99Text('intervalo', Math.ceil((S.until - Date.now()) / 1000)), erro: false };
      S.lastCode = 'intervalo';
      s99Draw();
      return Promise.resolve(false);
    }
    S.loading = true; S.msg = null; S.until = Date.now() + S99_ESPERA_MS;
    s99Draw();
    return D.readSaldo99(origem).then(function (r) {
      if (!state.user || state.user.id !== uid || state.saldo99 !== S) return false;   // a pessoa saiu (ou perdeu o acesso) enquanto lia
      S.loading = false;
      S.lastCode = r.ok ? 'ok' : r.code;   // o acompanhamento (abaixo) olha isto para decidir se continua
      if (r.ok) {
        var agora = new Date().toISOString();   // já mostra o resultado; a releitura abaixo confirma com o que está no banco
        S.rows = [{ id: null, source: origem, requested_at: agora, finished_at: agora, ok: true, balance_cents: r.cents, data_as_of: r.dataAt, item_status: r.itemStatus, error: null }].concat(S.rows);
        S.err = null;
        S.msg = manual ? { text: 'Saldo lido: ' + F.money(r.cents) + '.', erro: false } : null;
      } else if (r.soft) {
        if (r.code === 'intervalo' && r.wait) S.until = Date.now() + r.wait * 1000;
        S.msg = manual ? { text: r.error, erro: false } : null;
      } else if (r.code === 'sem_login') {
        S.msg = null;                           // a sessão caiu: o app já cuida disso sozinho
      } else {
        S.err = { text: r.error, itemStatus: r.itemStatus };
        S.msg = manual ? { text: 'Não consegui ler o saldo agora.', erro: true } : null;
      }
      s99Draw();
      return D.loadSaldo99().then(function (lr) {
        if (state.saldo99 !== S) return false;
        if (lr.ok) { S.installed = lr.installed; if (lr.installed) S.rows = lr.rows; s99Draw(); }
        followArrival(S);   // esta leitura (ou qualquer outra) trouxe o dado novo que o acompanhamento esperava?
        return !!r.ok;
      });
    });
  };

  // Ao abrir o app e ao voltar para ele (só admin, só com internet): mostra a última leitura guardada e, se o banco já
  // aceita uma leitura automática (1 hora desde a última tentativa), pede uma nova. Em silêncio: só aparece se der defeito.
  function saldo99OnOpen() {
    if (!state.user || !App.isAdmin() || state.offline || !state.data) return;
    var S = s99(), uid = state.user.id, now = Date.now();
    if (S.installed === false || S.loading || S.opening || now - S.openedAt < S99_ABRIR_MS) return;
    S.openedAt = now; S.opening = true; S.err = null;
    D.loadSaldo99().then(function (r) {
      S.opening = false;
      if (!state.user || state.user.id !== uid || state.saldo99 !== S || !App.isAdmin()) return;
      if (!r.ok) { S.openedAt = 0; return; }   // sem rede ou sem resposta: o cartão fica como está e a próxima chance tenta de novo
      S.installed = r.installed; S.rows = r.rows;
      s99Draw();
      if (!r.installed) return;
      var t = r.rows[0] ? F.toMs(r.rows[0].requested_at) : NaN;
      if (!isNaN(t) && Date.now() - t < S99_HORA_MS) return;
      App.saldo99Read('ao_abrir');
    });
  }

  // ── acompanhamento depois de "Abrir MeuPluggy" ─────────────────────────
  // O MeuPluggy atualiza sozinho mais ou menos uma vez por dia; quem toca em "Atualizar" lá recebe o dado novo em segundos
  // ou poucos minutos. Para a pessoa não ficar voltando e tocando em "Ler agora": ao tocar em "Abrir MeuPluggy" o app anota
  // de que dado partiu e, quando a pessoa VOLTA para o app, confere sozinho (de 30 em 30 s, no máximo 6 vezes) até chegar um
  // dado mais novo. Cada conferência é uma leitura "manual" comum, então todos os limites do banco continuam valendo (30 s
  // entre leituras, 30 por dia). Só na memória, só para o admin, e nunca com o app fora da tela.
  var SEGUE_TEMPO = 'O MeuPluggy ainda não mandou dado novo. Às vezes ele demora mais: toque em Ler agora daqui a pouco.';
  function followClear(f) { if (f && f.timer) { clearTimeout(f.timer); f.timer = null; } }
  // Acaba (bem, mal ou a pedido) e deixa o aviso final no cartão. Sem texto: mantém o aviso que já estava lá.
  function followEnd(S, f, text) {
    followClear(f);
    f.on = false;
    if (S.follow === f) S.follow = null;
    if (text) S.msg = { text: text, erro: false };
    s99Draw();
  }
  // Chegou um dado mais novo que o do toque em "Abrir MeuPluggy"? Então o acompanhamento acabou bem. É chamada depois de
  // TODA leitura (a do próprio acompanhamento, o "Ler agora" e a automática), por isso o aviso aparece na hora.
  function followArrival(S) {
    var f = S.follow;
    if (!f || !f.on) return false;
    var sum = D.saldo99Summary(S.rows, Date.now()), t = sum.has ? F.toMs(sum.dataAt) : NaN;
    if (isNaN(t) || (f.base != null && t <= f.base)) return false;
    followEnd(S, f, 'Chegou dado novo do MeuPluggy: ' + F.money(sum.cents) + '.');
    return true;
  }
  function followStep(S, f) {
    f.timer = null;
    if (state.saldo99 !== S || S.follow !== f || !f.on) return;
    if (!state.user || !App.isAdmin() || S.installed !== true) return followEnd(S, f, '');
    if (document.hidden) { f.on = false; return; }   // saiu da tela: espera a volta (o que sobrou das conferências fica guardado)
    if (followArrival(S)) return;
    if (f.tries >= S99_SEGUE_MAX) return followEnd(S, f, SEGUE_TEMPO);
    f.tries++;
    f.text = 'Conferindo se o MeuPluggy já atualizou… (' + f.tries + ' de ' + S99_SEGUE_MAX + ')';
    S.lastCode = null;   // sem leitura nova (já tem outra em andamento, por exemplo), não vale o motivo da anterior
    App.saldo99Read('manual').then(function () {
      if (state.saldo99 !== S || S.follow !== f || !f.on) return;   // acabou (chegou o dado, a pessoa parou ou saiu) enquanto lia
      var code = S.lastCode;
      if (code && code !== 'ok' && S99_SEGUE_TENTA.indexOf(code) < 0) return followEnd(S, f, '');   // falha que não passa sozinha: o aviso do cartão já explica
      if (f.tries >= S99_SEGUE_MAX) return followEnd(S, f, SEGUE_TEMPO);
      f.timer = setTimeout(function () { followStep(S, f); }, Math.max(S99_SEGUE_GAP_MS, S.until - Date.now() + 500));
    });
  }
  // A pessoa voltou para o app (ou ele voltou à tela): começa, ou continua, as conferências que ainda faltam.
  function followResume() {
    var S = state.saldo99, f = S && S.follow;
    if (!f || f.on || document.hidden || !state.user || !App.isAdmin() || S.installed !== true) return;
    followClear(f);                                    // o relógio de segurança do toque, se ainda estiver de pé
    if (Date.now() - f.t0 > S99_SEGUE_VALE_MS) { S.follow = null; s99Draw(); return; }   // faz tempo demais: a pessoa pede de novo
    f.on = true;
    followStep(S, f);
  }
  // A pessoa saiu do app (foi para o MeuPluggy ou para outro app): não confere escondido.
  function followPause() {
    var S = state.saldo99, f = S && S.follow;
    if (!f || !f.on) return;
    followClear(f);
    f.on = false;
  }
  App.saldo99Resume = followResume;   // a tela avisa se o app voltou ou saiu (ligado a visibilitychange e focus em App.boot)
  App.saldo99Pause = followPause;
  // Toque em "Abrir MeuPluggy": o link abre normalmente; aqui só se anota de que dado se parte e se arma o acompanhamento,
  // que começa quando o app voltar à tela (ou, se ele nunca saiu dela, 15 s depois).
  App.saldo99Follow = function () {
    var S = state.saldo99;
    if (!S || S.installed !== true || !App.isAdmin()) return;
    if (S.follow) { followClear(S.follow); S.follow.on = false; }
    var sum = D.saldo99Summary(S.rows, Date.now()), t = sum.has ? F.toMs(sum.dataAt) : NaN;
    var f = S.follow = { t0: Date.now(), base: isNaN(t) ? null : t, tries: 0, on: false, text: '', timer: null };
    S.msg = null;
    f.timer = setTimeout(function () { f.timer = null; followResume(); }, S99_SEGUE_INICIO_MS);
  };
  // Botão "Parar de conferir".
  App.saldo99FollowStop = function () {
    var S = state.saldo99, f = S && S.follow;
    if (f) followEnd(S, f, 'Parei de conferir. Toque em Ler agora quando quiser.');
  };

  // Apaga deste aparelho a cópia do orçamento, do perfil e as escolhas das faturas (sair, ser bloqueado, sessão que caiu).
  function wipeLocal(uid) { avisosEnviar([]); if (uid) { D.clearCache(uid); D.store.del(profileKey(uid)); D.store.del(D.faturaPrefsKey(uid)); } }

  // ── avisos de vencimento (só no app Android) ───────────────────────────────────────────────────────
  // Todo dia em que uma conta vence (e ainda não foi marcada como paga), às 8h, o celular mostra "Vence hoje: ...". Quem agenda é o
  // APK (ponte OrcAndroid.agendarAvisos); aqui só se monta a lista dos próximos 3 meses, sem valores. Fora do APK nada acontece.
  var avisoUltimo = null;
  function avisosEnviar(lista) {
    var o = window.OrcAndroid;
    if (!o || typeof o.agendarAvisos !== 'function') return;
    var j = JSON.stringify(lista);
    if (j === avisoUltimo) return;
    avisoUltimo = j;
    try { o.agendarAvisos(j); } catch (e) { avisoUltimo = null; }
  }
  App.avisosLista = function (idx, agora) {
    var cur = E.mi(F.currentMonth()), porDia = {}, ordem = [], k, i;
    for (k = 0; k < 3; k++) {
      var mm = E.ms(cur + k), ano = parseInt(mm.slice(0, 4), 10), mes = parseInt(mm.slice(5, 7), 10), ult = new Date(ano, mes, 0).getDate();
      var linhas = E.monthView(idx, mm).saidas;
      for (i = 0; i < linhas.length; i++) {
        var l = linhas[i], dia = l.item.due_day;
        if (l.settled || !(dia >= 1 && dia <= 31)) continue;
        var quando = new Date(ano, mes - 1, Math.min(dia, ult), 8, 0, 0).getTime();
        if (quando <= agora) continue;
        var nome = String(l.item.name || '').replace(/[\u0000-\u001f<>]/g, ' ').trim().slice(0, 40);
        if (!nome) continue;
        if (!porDia[quando]) { porDia[quando] = []; ordem.push(quando); }
        porDia[quando].push(nome);
      }
    }
    ordem.sort(function (a, b) { return a - b; });
    return ordem.map(function (q) {
      var nomes = porDia[q], mostra = nomes.slice(0, 4).join(', ') + (nomes.length > 4 ? ' e mais ' + (nomes.length - 4) : '');
      return { ms: q, texto: 'Vence hoje: ' + mostra + '. Não esqueça de pagar.' };
    });
  };
  function avisosAtualizar() {
    var o = window.OrcAndroid;
    if (!o || typeof o.agendarAvisos !== 'function' || !state.data || !state.user) return;
    try { avisosEnviar(App.avisosLista(App.index(), Date.now())); } catch (e) { /* aviso nunca atrapalha o app */ }
  }

  // ── Pluggy: faturas dos cartões, Avenue e cofrinho da 99Pay (só admin) ─────────────────────────────
  // Estado só na memória (a única coisa guardada no aparelho são as escolhas das faturas, sem valor nenhum: D.faturaPrefs).
  // O app NUNCA fala com a Pluggy: quem lê é a função leitura-pluggy do Supabase, só leitura. Ela grava o resultado em tabelas
  // que só o admin consegue ler; o app as lê, pede uma leitura nova quando o banco já aceita (a cada 6 h, em silêncio) e, se a
  // pessoa deixou ligado, lança a fatura FECHADA no mês de pagamento quando esse mês ainda está vazio. Nunca troca um valor que
  // já existe: isso só acontece num toque da pessoa (botões do cartão "Faturas dos cartões", na aba Mês).
  var PLG_AREAS = ['faturas', 'cofrinho', 'internacional'];
  var PLG_ABRIR_MS = 5 * 60 * 1000;     // ao voltar para o app, não repete a conferência das tabelas antes disso
  var PLG_ESPERA_MS = 30 * 1000;        // o banco só aceita outra leitura MANUAL da mesma área 30 s depois da anterior
  function plg() {
    return state.pluggy || (state.pluggy = {
      installed: null, snaps: {}, rows: [], loading: {}, until: {}, msg: {}, err: {}, hard: {},
      openedAt: 0, opening: false, autoRunning: false, prefs: null, tried: {}, fillBusy: false
    });
  }
  function todayYmd() { var n = new Date(); return F.currentMonth(n) + '-' + (n.getDate() < 10 ? '0' : '') + n.getDate(); }
  App.pluggyState = function () { return state.pluggy; };
  // Textos prontos (sem valor nenhum) para as telas de Investimentos, que não falam com a camada de dados.
  App.pluggyText = function (code, waitS, area) { return D.pluggyText(code, waitS, area); };
  App.pluggyHint = function (itemStatus) { return D.pluggyHint(itemStatus); };
  App.pluggyInfo = function (area) {
    var P = state.pluggy;
    return D.pluggySummary(area, P && P.snaps[area] ? P.snaps[area] : null, P ? P.rows : [], Date.now());
  };
  App.pluggyPrefs = function () {
    var P = plg();
    if (!P.prefs) P.prefs = D.faturaPrefs(state.user ? state.user.id : null);
    return P.prefs;
  };
  // patch: { auto?: boolean, links?: { chave do cartão: id do item } }. Guarda neste aparelho e confere de novo o que dá para lançar.
  App.pluggySetPrefs = function (patch) {
    var P = plg(), cur = App.pluggyPrefs();
    P.prefs = { auto: patch && patch.auto != null ? !!patch.auto : cur.auto, links: patch && patch.links ? patch.links : cur.links };
    D.saveFaturaPrefs(state.user && state.user.id, P.prefs);
    P.tried = {};
    plgDraw();
    plgAutoFill();
  };
  // O que fazer com as faturas guardadas: cada cartão ligado a um item, o valor de cada mês de pagamento e a ação. null = nada a mostrar.
  App.faturasPlan = function () {
    var P = state.pluggy;
    if (!P || P.installed !== true || !state.data || !App.isAdmin()) return null;
    var sum = App.pluggyInfo('faturas');
    if (!sum.has || !sum.payload) return null;
    return D.planFaturas({ snap: sum.payload, data: state.data, idx: App.index(), links: App.pluggyPrefs().links, month: F.currentMonth(), today: todayYmd() });
  };
  // Redesenha o que mostra o Pluggy: a aba de Investimentos inteira (o foco volta para o botão em que a pessoa tocou), ou só o
  // cartão de faturas na aba Mês.
  function plgDraw() {
    if (fichaOf(state.tab) === 'inv') {
      var a = document.activeElement, foco = a && a.getAttribute ? a.getAttribute('data-foco') : null;
      App.render(true);
      if (foco) {
        var el = document.querySelector('#main [data-foco="' + foco + '"]');
        if (el) { try { el.focus({ preventScroll: true }); } catch (e) {} }
      }
    } else if (state.tab === 'mes' && App.views.mes && App.views.mes.faturasRefresh) App.views.mes.faturasRefresh();
  }
  // "Tentar de novo" quando a conferência das tabelas não conseguiu abrir o banco.
  App.pluggyReload = function () { var P = state.pluggy; if (P) P.openedAt = 0; pluggyOnOpen(); plgDraw(); };
  // Lê as duas tabelas (resultados guardados e diário). false = sem rede ou a pessoa saiu enquanto lia.
  function plgLoad() {
    var P = plg(), uid = state.user && state.user.id;
    return D.loadPluggy().then(function (r) {
      if (!state.user || state.user.id !== uid || state.pluggy !== P || !r.ok) return false;
      P.installed = r.installed; P.snaps = r.snaps; P.rows = r.rows;
      return true;
    });
  }
  // Ao abrir o app, ao abrir Investimentos e depois de cada carga dos dados: mostra o que está guardado e, se o banco já aceita
  // (6 h desde a última tentativa de cada área), pede leitura nova, uma área de cada vez e em silêncio (só aparece se der defeito).
  function pluggyOnOpen() {
    if (!state.user || !App.isAdmin() || state.offline || !state.data) return;
    var P = plg(), now = Date.now();
    if (P.opening || (P.openedAt && now - P.openedAt < PLG_ABRIR_MS)) return;
    P.openedAt = now; P.opening = true;
    plgLoad().then(function (ok) {
      P.opening = false;
      if (state.pluggy !== P) return;
      if (!ok) { P.openedAt = 0; plgDraw(); return; }   // sem rede ou sem resposta: a próxima chance tenta de novo
      plgDraw();
      if (!P.installed) return;
      plgAutoFill();                         // faturas fechadas que já estavam guardadas
      plgAutoReads();
    });
  }
  function plgAutoReads() {
    var P = state.pluggy, uid = state.user && state.user.id;
    if (!P || P.installed !== true || P.autoRunning) return;
    var fila = PLG_AREAS.filter(function (a) { return !P.hard[a] && !P.loading[a] && D.pluggyAutoDue(App.pluggyInfo(a), Date.now()); });
    if (!fila.length) return;
    P.autoRunning = true;
    (function proxima() {
      var area = fila.shift();
      if (!area || state.pluggy !== P || !state.user || state.user.id !== uid || !App.isAdmin() || state.offline) { if (state.pluggy === P) P.autoRunning = false; return; }
      App.pluggyRead(area, 'ao_abrir').then(proxima, proxima);
    })();
  }
  // Pede uma leitura nova de UMA área. 'manual' = botão (mostra o resultado); 'ao_abrir' = automática (quieta: só aparece se der defeito).
  App.pluggyRead = function (area, origem) {
    var P = state.pluggy, uid = state.user && state.user.id, manual = origem === 'manual';
    if (!uid || !P || !App.isAdmin() || P.installed !== true || P.loading[area]) return Promise.resolve(false);
    if (manual && state.offline) { P.msg[area] = { text: 'Sem conexão com a internet. Tente de novo quando voltar.', erro: false }; plgDraw(); return Promise.resolve(false); }
    if (manual && (P.until[area] || 0) > Date.now()) {   // ainda dentro do intervalo: nem pergunta ao servidor
      P.msg[area] = { text: D.pluggyText('intervalo', Math.ceil((P.until[area] - Date.now()) / 1000), area), erro: false };
      plgDraw();
      return Promise.resolve(false);
    }
    P.loading[area] = true; P.msg[area] = null; P.until[area] = Date.now() + PLG_ESPERA_MS;
    plgDraw();
    return D.readPluggy(area, origem).then(function (r) {
      if (!state.user || state.user.id !== uid || state.pluggy !== P) return false;   // a pessoa saiu (ou perdeu o acesso) enquanto lia
      P.loading[area] = false;
      if (r.ok) {
        P.err[area] = null; P.hard[area] = false;
        P.msg[area] = manual ? { text: 'Leitura feita.', erro: false } : null;
      } else if (r.soft) {
        if (r.code === 'intervalo' && r.wait) P.until[area] = Date.now() + r.wait * 1000;
        P.msg[area] = manual ? { text: r.error, erro: false } : null;
      } else if (r.code === 'sem_login') {
        P.msg[area] = null;                       // a sessão caiu: o app já cuida disso sozinho
      } else {
        P.err[area] = { text: r.error, itemStatus: r.itemStatus, code: r.code };
        P.hard[area] = true;                      // defeito que não passa sozinho: não insiste sozinho nesta sessão
        P.msg[area] = manual ? { text: 'Não consegui ler agora.', erro: true } : null;
      }
      plgDraw();
      return plgLoad().then(function (ok) {
        if (state.pluggy !== P) return false;
        if (ok) { plgDraw(); plgAutoFill(); }
        return !!r.ok;
      });
    });
  };
  // Lança sozinho as faturas FECHADAS cujo mês de pagamento ainda está vazio (D.planFaturas decide quais; D.fillEntry nunca
  // sobrescreve). Cada linha é tentada uma vez por sessão. Só com a escolha "Lançar sozinho" ligada (padrão) neste aparelho.
  function plgAutoFill() {
    var P = state.pluggy, uid = state.user && state.user.id;
    if (!P || P.installed !== true || P.fillBusy || !uid || !App.isAdmin() || state.offline || !state.data || !App.pluggyPrefs().auto) return Promise.resolve(0);
    var plan = App.faturasPlan();
    if (!plan) return Promise.resolve(0);
    var fila = plan.fill.filter(function (r) { return !P.tried[r.itemId + '|' + r.month + '|' + r.cents]; });
    if (!fila.length) return Promise.resolve(0);
    P.fillBusy = true;
    var feitas = [], falhou = false;
    return fila.reduce(function (p, r) {
      return p.then(function () {
        if (falhou || state.pluggy !== P) return null;
        P.tried[r.itemId + '|' + r.month + '|' + r.cents] = true;
        return D.fillEntry(r.itemId, r.month, r.cents).then(function (res) {
          if (res.ok) { if (res.written) feitas.push(r); } else falhou = true;
        });
      });
    }, Promise.resolve()).then(function () {
      if (state.pluggy !== P || !state.user || state.user.id !== uid) return 0;
      P.fillBusy = false;
      if (feitas.length) {
        d.toast(feitas.length === 1
          ? 'Fatura lançada: ' + feitas[0].itemName + ', ' + F.monthShort(feitas[0].month) + ', ' + F.money(feitas[0].cents) + '.'
          : feitas.length + ' faturas lançadas nos meses de pagamento.');
        App.reload(true);
      } else if (falhou) d.toast('Não consegui lançar a fatura sozinho. Use o botão no cartão "Faturas dos cartões".', 'erro');
      return feitas.length;
    });
  }

  // Atualiza os dados. Junto, confere o acesso da pessoa: se o admin mudou o papel dela
  // (ou a bloqueou) com o app aberto, a tela acompanha e a cópia local some.
  // skipProfile: já conferimos o perfil agora há pouco (primeira carga ao entrar).
  App.reload = function (quiet, skipProfile) {
    if (!state.user) return Promise.resolve(false);
    var uid = state.user.id;
    if (!quiet) setStale(true);
    return Promise.all([D.loadAll(uid), skipProfile ? Promise.resolve({ ok: false }) : D.loadProfile(uid)]).then(function (res) {
      var r = res[0], pr = res[1];
      if (!state.user || state.user.id !== uid) return false; // a pessoa saiu enquanto carregava
      setStale(false);
      if (pr.ok && (!pr.profile || pr.profile.role === 'bloqueado')) { // perdeu o acesso com o app aberto
        state.data = null; state.idxFor = null; state.offline = false; state.saldo99 = null; state.pluggy = null;
        d.closeAllSheets();
        afterProfile(pr.profile);
        return false;
      }
      if (pr.ok && pr.profile.role !== state.role) {
        state.profile = pr.profile; state.role = pr.profile.role;
        D.store.set(profileKey(uid), pr.profile);
        var tag = document.getElementById('papel');
        if (tag) tag.textContent = ROLE_TXT[state.role] || '';
        if (!App.isAdmin() && state.saldo99) { state.saldo99 = null; s99Draw(); }   // deixou de ser admin: o cartão some
        if (!App.isAdmin()) {                                                       // e o Investimentos também (as leituras do Pluggy são só do admin)
          state.pluggy = null;
          if (fichaOf(state.tab) === 'inv') { state.tab = 'mes'; drawTabs(); updateTopo(); }
        }
        drawFichas();
      }
      if (!r.ok) {
        state.offline = !!state.data;
        state.loadError = state.data ? null : r.error;
        updateBanner();
        if (state.data) d.toast(r.error, 'erro'); else App.render(false);
        return false;
      }
      state.offline = false; state.loadError = null;
      state.data = r.data; state.lastLoad = Date.now(); state.savedAt = Date.now();
      syncLive();                                 // dados novos chegaram sem o saldo lido: põe de volta o que já temos na memória
      updateBanner();
      App.render(true);
      saldo99OnOpen();
      pluggyOnOpen();                             // Investimentos e faturas (só admin); o que já está na memória confere já com os dados novos
      plgAutoFill();
      return true;
    });
  };

  // ── entrada no app ─────────────────────────────────────────────────────
  function profileKey(uid) { return D.profileKey(uid); }

  function startApp(fromCache) {
    buildShell();
    setTimeout(function () { App.bio.offer(); }, 2500);   // uma vez só: "Entrar com a digital?" (só onde o aparelho sabe pedir a digital)
    var cache = D.readCache(state.user.id);
    if (cache) { state.data = cache.data; state.savedAt = cache.at; }
    if (fromCache) { state.offline = true; updateBanner(); App.render(false); return; }
    App.render(false);
    App.reload(!!cache, true); // o perfil acabou de ser conferido em App.enter
  }

  // opts.offline: sem internet (ou sem resposta): abre direto a cópia local, sem esperar a rede.
  App.enter = function (session, opts) {
    state.user = session.user;
    state.data = null; state.idxFor = null; state.loadError = null; state.offline = false; state.saldo99 = null; state.pluggy = null;
    var root = App.root();
    d.clear(root);
    root.appendChild(h('div', { 'class': 'carregando', role: 'status', text: 'Entrando…' }));
    if (opts && opts.offline) {
      var p0 = D.store.get(profileKey(session.user.id), null), c0 = D.readCache(session.user.id);
      if (p0 && c0 && p0.role !== 'bloqueado') { state.profile = p0; state.role = p0.role; startApp(true); }
      else App.authView.failed(root, 'Sem conexão com a internet. Tente de novo.');
      return Promise.resolve();
    }
    return D.loadProfile(session.user.id).then(function (r) {
      if (!r.ok) {
        // sem internet: tenta abrir com a cópia local
        var p = D.store.get(profileKey(session.user.id), null), cache = D.readCache(session.user.id);
        if (p && cache && p.role !== 'bloqueado') { state.profile = p; state.role = p.role; return startApp(true); }
        return App.authView.failed(root, r.error);
      }
      var pending = D.store.get('orc.convite.pendente', null);
      if (!r.profile && pending && pending.code) {
        return D.redeem(pending.code, pending.name).then(function (rr) {
          D.store.del('orc.convite.pendente');
          return D.loadProfile(session.user.id).then(function (r2) { return afterProfile(r2.ok ? r2.profile : null, rr); });
        });
      }
      return afterProfile(r.profile);
    });
  };
  function afterProfile(profile, redeemResult) {
    var root = App.root();
    if (!profile) { wipeLocal(state.user.id); state.data = null; state.saldo99 = null; state.pluggy = null; return App.authView.needInvite(root, redeemResult || null); }
    state.profile = profile; state.role = profile.role;
    if (profile.role === 'bloqueado') { wipeLocal(state.user.id); state.data = null; state.saldo99 = null; state.pluggy = null; return App.authView.blocked(root); }
    D.store.set(profileKey(state.user.id), profile);
    startApp(false);
  }

  function resetView() { state.tab = 'mes'; state.lastTab = { orc: 'mes', inv: 'internacional' }; state.month = F.currentMonth(); state.projStart = null; state.projCount = 12; }
  App.signOutNow = function () {
    var uid = state.user && state.user.id;
    return D.signOut().then(function () {
      wipeLocal(uid);
      state.user = null; state.profile = null; state.role = null; state.data = null; state.saldo99 = null; state.pluggy = null; resetView();
      d.closeAllSheets();
      App.authView.login(App.root());
    });
  };

  // Abre o app: confere a sessão guardada e entra (ou mostra o login). Com a digital ligada neste aparelho, ela é pedida
  // antes de mostrar qualquer coisa do orçamento (se a pergunta der defeito, o app abre: o defeito não pode tirar o app do ar).
  App.resume = function () {
    return D.openSession().then(function (r) {
      if (!r.session) { D.wipeAll(); App.authView.login(App.root()); return; }
      return Promise.resolve().then(function () { return App.bio.gate(r.session.user.id); }).then(function (open) { return open; }, function (e) {
        if (window.console) console.error(e);
        return true;
      }).then(function (open) {
        if (open) return App.enter(r.session, { offline: r.offline });
      });
    });
  };

  App.boot = function () {
    App.setTheme(App.getTheme());
    var root = App.root();
    // Link do e-mail ("esqueci a senha"): o endereço chega com #...type=recovery. A biblioteca apaga isso da barra
    // assim que lê, por isso olhamos ANTES de criar o cliente.
    var hash = location.hash || '';
    var recovery = /(^|[#&])type=recovery(&|$)/.test(hash), linkError = /(^|[#&])error(_code|_description)?=/.test(hash);
    if (!D.init()) return App.authView.setup(root, D.problem());
    App.bio.watch();                       // voltar para o app depois de um tempo pede a digital (se estiver ligada)
    var recoveryShown = false;
    D.onAuth(function (event) {
      if (event === 'PASSWORD_RECOVERY') { recoveryShown = true; App.authView.newPassword(root); }
      else if (event === 'SIGNED_OUT' && state.user) { // sessão caiu (revogada, vencida ou saiu em outra aba)
        wipeLocal(state.user.id);
        state.user = null; state.profile = null; state.role = null; state.data = null; state.saldo99 = null; state.pluggy = null; resetView(); d.closeAllSheets(); App.authView.login(root);
      }
    });
    if (recovery || linkError) {
      D.getSession().then(function (session) {
        // Com link de recuperação válido, o evento PASSWORD_RECOVERY chega logo depois e mostra a tela de senha nova.
        // Se não vier, o link não valeu: segue como uma abertura normal (ou volta ao login explicando).
        setTimeout(function () {
          if (recoveryShown) return;
          try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {}
          if (session) App.resume();
          else App.authView.login(root, 'O link do e-mail não vale mais (venceu ou já foi usado). Peça outro em "Esqueci a senha".');
        }, 1500);
      });
    } else App.resume();
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) { followPause(); return; }
      followResume();                         // voltou do MeuPluggy: confere sozinho o que faltava (só se a pessoa tocou em "Abrir MeuPluggy")
      if (state.user && state.data && Date.now() - state.lastLoad > 30000 && !d.sheetsOpen()) App.reload(true);
    });
    window.addEventListener('focus', followResume);   // alguns aparelhos só avisam a volta por aqui; repetir é inofensivo
    window.addEventListener('online', function () { if (state.user && state.data) App.reload(true); });
  };
})(window.App = window.App || {});
