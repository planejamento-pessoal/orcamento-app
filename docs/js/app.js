/* ════════════════════════════════════════════════════════════════════════
   app.js — estado, abas, carregamento e entrada no app.
   Fluxo: configurado? → sessão? → perfil/convite? → dados (cópia local
   primeiro, internet em seguida) → telas.
   ════════════════════════════════════════════════════════════════════════ */
(function (App) {
  'use strict';
  var d = App.dom, F = App.fmt, E = window.Engine, D = App.data, h = d.h;
  App.version = '1.6.2';
  App.views = App.views || {};

  var state = App.state = {
    user: null, profile: null, role: null, data: null, idxFor: null, idxCache: null,
    tab: 'mes', month: F.currentMonth(), projCount: 12, projStart: null,
    offline: false, lastLoad: 0, savedAt: 0, loading: false,
    saldo99: null   // leituras do saldo da 99Pay (só admin, só na memória; veja "saldo na 99Pay" abaixo)
  };
  var TABS = [
    { id: 'mes', label: 'Mês', icon: 'calendar' },
    { id: 'proj', label: 'Projeção', icon: 'chart' },
    { id: 'sim', label: 'Simular', icon: 'calc' },
    { id: 'compras', label: 'Compras', icon: 'bag' },
    { id: 'itens', label: 'Itens', icon: 'list' },
    { id: 'conta', label: 'Conta', icon: 'user' }
  ];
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
    var refresh = h('button', { 'class': 'icon-btn', type: 'button', 'aria-label': 'Atualizar dados', id: 'btn-refresh', on: { click: function () { App.reload(false); } } }, d.icon('refresh'));
    var topo = h('header', { 'class': 'topo' },
      h('h1', { text: 'Orçamento' }),
      h('div', { 'class': 'acoes' }, h('span', { 'class': 'papel', id: 'papel', text: ROLE_TXT[state.role] || '' }), h('span', { id: 'fab-host' }), refresh));
    var banner = h('div', { 'class': 'faixa-offline', id: 'faixa', role: 'status', hidden: true });
    var main = h('main', { 'class': 'main', id: 'main' });
    var tabs = h('nav', { 'class': 'tabs', 'aria-label': 'Seções do app' });
    TABS.forEach(function (t) {
      tabs.appendChild(h('button', { 'class': 'tab', type: 'button', 'data-tab': t.id, on: { click: function () { App.go(t.id); } } }, d.icon(t.icon), h('span', { text: t.label })));
    });
    root.appendChild(h('div', { 'class': 'app' }, topo, banner, main, tabs));
    updateTabs();
  }
  function updateTabs() {
    var btns = document.querySelectorAll('.tab');
    for (var i = 0; i < btns.length; i++) {
      if (btns[i].getAttribute('data-tab') === state.tab) btns[i].setAttribute('aria-current', 'page');
      else btns[i].removeAttribute('aria-current');
    }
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

  // ── navegação e desenho ────────────────────────────────────────────────
  App.go = function (tab, opts) {
    opts = opts || {};
    if (opts.month) state.month = E.normMonth(opts.month);
    state.tab = tab;
    updateTabs();
    App.render(false);
  };
  App.render = function (keepScroll) {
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
    if (!dt || !state.user || !App.isAdmin() || !S || S.installed !== true) return null;
    if (dt.settledOk === false || dt.settledAtOk !== true) return null;
    var now = Date.now();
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

  // Pede uma leitura nova. 'manual' = botão "Ler agora" (mostra o resultado); 'ao_abrir' = automática (quieta: só aparece se der defeito).
  App.saldo99Read = function (origem) {
    var manual = origem === 'manual', S = state.saldo99, uid = state.user && state.user.id;
    if (!uid || !S || !App.isAdmin() || S.installed !== true || S.loading) return Promise.resolve(false);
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

  // Apaga deste aparelho a cópia do orçamento e do perfil (sair, ser bloqueado, sessão que caiu).
  function wipeLocal(uid) { if (uid) { D.clearCache(uid); D.store.del(profileKey(uid)); } }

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
        state.data = null; state.idxFor = null; state.offline = false; state.saldo99 = null;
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
    state.data = null; state.idxFor = null; state.loadError = null; state.offline = false; state.saldo99 = null;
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
    if (!profile) { wipeLocal(state.user.id); state.data = null; state.saldo99 = null; return App.authView.needInvite(root, redeemResult || null); }
    state.profile = profile; state.role = profile.role;
    if (profile.role === 'bloqueado') { wipeLocal(state.user.id); state.data = null; state.saldo99 = null; return App.authView.blocked(root); }
    D.store.set(profileKey(state.user.id), profile);
    startApp(false);
  }

  function resetView() { state.tab = 'mes'; state.month = F.currentMonth(); state.projStart = null; state.projCount = 12; }
  App.signOutNow = function () {
    var uid = state.user && state.user.id;
    return D.signOut().then(function () {
      wipeLocal(uid);
      state.user = null; state.profile = null; state.role = null; state.data = null; state.saldo99 = null; resetView();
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
        state.user = null; state.profile = null; state.role = null; state.data = null; state.saldo99 = null; resetView(); d.closeAllSheets(); App.authView.login(root);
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
