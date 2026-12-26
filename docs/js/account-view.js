/* ════════════════════════════════════════════════════════════════════════
   account-view.js — a aba "Conta": seus dados, configurações do orçamento,
   aparência e (para admin) pessoas e convites.
   ════════════════════════════════════════════════════════════════════════ */
(function (App) {
  'use strict';
  var d = App.dom, F = App.fmt, E = window.Engine, D = App.data, h = d.h;
  var ROLE_HELP = {
    admin: 'Pode tudo: lança e altera o orçamento e gerencia quem tem acesso.',
    editor: 'Pode lançar e alterar o orçamento.',
    leitor: 'Só consulta: não consegue alterar nada.'
  };
  var ROLE_OPTS = [{ v: 'admin', t: 'Admin' }, { v: 'editor', t: 'Editor' }, { v: 'leitor', t: 'Só leitura' }, { v: 'bloqueado', t: 'Bloqueado' }];

  function sectionHead(title) { return h('div', { 'class': 'secao' }, h('h2', { text: title })); }

  function render(main) {
    var st = App.state, p = st.profile || {}, user = st.user || {};
    // ── sua conta ────────────────────────────────────────────────────────
    main.appendChild(sectionHead('Sua conta'));
    main.appendChild(h('div', { 'class': 'bloco', style: 'padding-top:12px' },
      h('p', { style: 'font-size:20px;font-weight:600', text: p.name || user.email || '' }),
      h('p', { 'class': 'ajuda', text: p.email || user.email || '' }),
      h('p', { style: 'margin:10px 0 4px' }, h('span', { 'class': 'selo ok', text: App.ROLE_TXT[st.role] || st.role })),
      h('p', { 'class': 'ajuda', text: ROLE_HELP[st.role] || '' }),
      h('div', { style: 'display:flex;gap:10px;margin-top:14px;flex-wrap:wrap' },
        h('button', { 'class': 'btn', type: 'button', text: 'Trocar senha', on: { click: openPassword } }),
        h('button', { 'class': 'btn', type: 'button', text: 'Sair', on: { click: function () { App.signOutNow(); } } }))));

    // ── relatórios ───────────────────────────────────────────────────────
    if (st.data) { main.appendChild(sectionHead('Relatórios')); main.appendChild(reportBlock()); }

    // ── orçamento ────────────────────────────────────────────────────────
    if (st.data) main.appendChild(settingsBlock(st.data.settings));

    // ── aparência ────────────────────────────────────────────────────────
    main.appendChild(sectionHead('Aparência'));
    var tema = d.segmented([{ v: 'auto', t: 'Automático' }, { v: 'claro', t: 'Claro' }, { v: 'escuro', t: 'Escuro' }], App.getTheme(), function (v) { App.setTheme(v); }, 'Tema');
    main.appendChild(h('div', { 'class': 'bloco', style: 'padding-top:14px' }, tema.el));

    if (App.can()) { main.appendChild(sectionHead('Assistente (IA)')); main.appendChild(iaBloco()); }

    // ── segurança neste aparelho ─────────────────────────────────────────
    main.appendChild(sectionHead('Segurança'));
    main.appendChild(bioBlock());

    // ── acessos (admin) ──────────────────────────────────────────────────
    if (App.isAdmin()) {
      var box = h('div', { id: 'acessos' }, h('p', { 'class': 'vazio', text: 'Carregando acessos…' }));
      main.appendChild(sectionHead('Acessos'));
      main.appendChild(box);
      loadAccess(box);
    }

    // ── sobre ────────────────────────────────────────────────────────────
    main.appendChild(sectionHead('Sobre'));
    main.appendChild(h('div', { 'class': 'bloco', style: 'padding-top:12px' },
      h('p', { text: 'Orçamento, versão ' + App.version }),
      h('p', { 'class': 'ajuda', text: 'O app confere se há versão nova toda vez que abre.' }),
      h('button', { 'class': 'btn', type: 'button', style: 'margin-top:10px', text: 'Atualizar agora', on: { click: function () { location.replace(location.pathname + '?r=' + Date.now()); } } })));
  }

  // ── relatórios ─────────────────────────────────────────────────────────
  // Aqui na aba Conta a pessoa escolhe o que quer; o relatório pronto abre num painel. As contas vêm do motor
  // (Engine.monthReport / periodReport): as mesmas das abas Mês e Projeção, sem nenhum número calculado por esta tela.
  // Dá para ler na tela, copiar e compartilhar. No navegador (celular ou computador) também dá para baixar a planilha (CSV) e
  // imprimir / salvar em PDF. No app do Android o painel só tem copiar e compartilhar: a WebView dele não baixa arquivo nem imprime.
  // Quem só consulta (leitor) também gera: o relatório mostra só o que a pessoa já enxerga nas outras abas.
  var REPORT_RANGES = [{ v: 6, t: '6 meses' }, { v: 12, t: '12 meses' }, { v: 24, t: '2 anos' }];
  var SHARE_LIMIT = 4800;           // o botão de compartilhar do app Android recusa texto com mais de 5000 caracteres (ficaria calado)
  function inApk() { return !!(window.OrcAndroid && typeof window.OrcAndroid.share === 'function'); }
  function pickerBtn(text, label, onClick) {
    return h('button', { 'class': 'btn cheio', type: 'button', 'aria-label': label, on: { click: onClick } }, d.icon('calendar', 'p'), text);
  }

  function reportBlock() {
    var cur = F.currentMonth();
    var cfg = { type: 'mes', month: E.normMonth(App.state.month || cur), from: cur, count: 12 };
    var area = h('div');
    var kind = d.segmented([{ v: 'mes', t: 'De um mês' }, { v: 'periodo', t: 'De vários meses' }], cfg.type, function (v) { cfg.type = v; draw(); }, 'Tipo de relatório');
    function draw() {
      d.clear(area);
      if (cfg.type === 'mes') {
        area.appendChild(h('div', { 'class': 'campo' }, h('span', { 'class': 'rot', text: 'Mês' }),
          pickerBtn(F.monthLong(cfg.month), F.monthLong(cfg.month) + ', escolher outro mês', function () {
            d.pickMonth({ value: cfg.month, title: 'Relatório de qual mês?' }).then(function (m) { if (m) { cfg.month = m; draw(); } });
          })));
      } else {
        var rg = d.segmented(REPORT_RANGES, cfg.count, function (v) { cfg.count = v; }, 'Quantos meses');
        area.appendChild(h('div', { 'class': 'campo' }, h('span', { 'class': 'rot', text: 'Quantos meses' }), rg.el));
        area.appendChild(h('div', { 'class': 'campo' }, h('span', { 'class': 'rot', text: 'Começa em' }),
          pickerBtn(F.monthShort(cfg.from), 'Começa em ' + F.monthLong(cfg.from) + ', escolher outro mês', function () {
            d.pickMonth({ value: cfg.from, title: 'Começar em' }).then(function (m) { if (m) { cfg.from = m; draw(); } });
          })));
      }
    }
    draw();
    var go = h('button', { 'class': 'btn primario cheio', type: 'button', text: 'Gerar relatório', on: { click: function () {
      var data = App.state.data;
      if (!data) return d.toast('Os dados ainda não carregaram. Toque em atualizar e tente de novo.', 'erro');
      var rep;
      try { rep = cfg.type === 'mes' ? E.monthReport(App.index(), data.settings, cfg.month) : E.periodReport(App.index(), data.settings, cfg.from, cfg.count); }
      catch (e) { if (window.console) console.error(e); return d.toast('Não consegui montar o relatório. Toque em atualizar e tente de novo.', 'erro'); }
      openReport(rep);
    } } });
    return h('div', { 'class': 'bloco', style: 'padding-top:14px' }, kind.el, area, go,
      h('p', { 'class': 'ajuda', text: 'Abre o relatório na tela, para ler, copiar ou compartilhar. Os números são os mesmos das abas Mês e Projeção.' }));
  }

  function moneyLine(label, cents, cls, extra) {
    return h('div', { 'class': 'ex-linha' + (extra ? ' ' + extra : '') }, h('span', { text: label }), h('span', { 'class': 'v' + (cls ? ' ' + cls : ''), text: F.money(cents, extra === 'ex-res' ? { sign: true } : null) }));
  }
  function statusChip(rep) {
    var t = F.reportStatusText(rep);
    if (rep.status === null) return h('span', { 'class': 'estado nulo' }, d.icon('calendar', 'p'), t);
    return h('span', { 'class': 'estado ' + rep.status }, d.statusIcon(rep.status), t);
  }

  function reportList(kind, lines, total, baixa, emptyText) {
    var ul = h('ul', { 'class': 'rel-lista' });
    lines.forEach(function (l) {
      var meta = F.reportLineMeta(l);
      ul.appendChild(h('li', null,
        h('span', { 'class': 'rel-dia' }, l.day ? [h('span', { 'class': 'sr', text: 'vence dia ' }), String(l.day)] : null),
        h('span', { 'class': 'rel-nome' }, h('span', { text: l.name }), meta ? h('span', { 'class': 'rel-meta', text: meta }) : null),
        h('span', { 'class': 'rel-val' + (l.real ? ' real' : '') }, h('span', { 'class': 'sr', text: 'R$ ' }), F.money(l.cents, { bare: true }),
          h('span', { 'class': 'rel-est' + (l.settled ? ' ok' : ''), text: F.reportLineState(l, kind) }))));
    });
    var bx = F.reportBaixaText(baixa, kind);
    return h('section', { 'aria-label': kind === 'entrada' ? 'Entradas' : 'Saídas' },
      h('div', { 'class': 'rel-titulo' }, h('h3', { text: kind === 'entrada' ? 'Entradas' : 'Saídas' }), h('span', { 'class': 'total', text: F.money(total) })),
      lines.length ? ul : h('p', { 'class': 'vazio', text: emptyText }),
      bx ? h('p', { 'class': 'ajuda', text: bx }) : null);
  }

  function monthBody(rep) {
    var c = rep.carry, saldoCls = rep.status === 'neg' ? 'neg-txt' : rep.status === 'low' ? 'low-txt' : '', ln = F.reportLiveNote(rep.liveAsOf);
    return h('div', null,
      h('section', { 'class': 'rel-resumo', 'aria-label': 'Resumo de ' + F.monthLong(rep.month) },
        c && c.cents != null ? moneyLine('Veio de ' + F.monthName(c.prev) + (c.real ? ' (corrigido)' : ''), c.cents, c.cents < 0 ? 'neg-txt' : '', 'ex-veio') : null,
        moneyLine('Entradas', rep.totalEntradas), moneyLine('Saídas', rep.totalSaidas),
        moneyLine('Resultado do mês', rep.resultado, rep.resultado < 0 ? 'neg-txt' : '', 'ex-res'),
        h('div', { 'class': 'ex-saldo' }, h('span', { 'class': 'rot', text: 'Saldo no fim do mês' }), h('span', { 'class': 'v ' + saldoCls, text: rep.saldo == null ? '—' : F.money(rep.saldo) })),
        statusChip(rep),
        ln ? h('p', { 'class': 'ajuda', text: ln }) : null),
      reportList('saida', rep.saidas, rep.totalSaidas, rep.baixa.saidas, 'Nenhuma saída neste mês.'),
      reportList('entrada', rep.entradas, rep.totalEntradas, rep.baixa.entradas, 'Nenhuma entrada neste mês.'),
      // mesma legenda da aba Mês para o valor em negrito azul
      rep.saidas.concat(rep.entradas).some(function (l) { return l.real; }) ? h('p', { 'class': 'ajuda', text: 'Azul em negrito: valor que você lançou. Normal: valor que repete todo mês.' }) : null);
  }

  function periodBody(rep) {
    var tbody = h('tbody');
    rep.rows.forEach(function (r) {
      var cls = { ok: 'ic-ok', low: 'ic-low', neg: 'ic-neg' };
      tbody.appendChild(h('tr', null,
        h('th', { scope: 'row', text: F.monthShort(r.month) }),
        h('td', { text: F.money(r.entradas, { bare: true }) }),
        h('td', { text: F.money(r.saidas, { bare: true }) }),
        h('td', { 'class': r.status === 'neg' ? 'neg-txt' : r.status === 'low' ? 'low-txt' : '' },
          r.status ? h('span', { 'class': cls[r.status], style: 'display:inline-flex;vertical-align:middle;margin-right:3px' }, d.statusIcon(r.status)) : null,
          r.saldo == null ? '—' : F.money(r.saldo, { bare: true }),
          r.status ? h('span', { 'class': 'sr', text: ', ' + d.STATUS_TXT[r.status] }) : null)));
    });
    var frase;
    if (rep.min === null) frase = 'O saldo acumulado começa em ' + (rep.startMonth ? F.monthShort(rep.startMonth) : 'um mês que ainda não foi definido') + '. Escolha um período a partir dele para ver o saldo.';
    else frase = rep.firstNeg ? 'Fica negativo a partir de ' + F.monthShort(rep.firstNeg) + '.' : rep.firstLow ? 'Fica abaixo do mínimo (' + F.money(rep.minCents) + ') a partir de ' + F.monthShort(rep.firstLow) + '.' : 'Sempre acima do mínimo de ' + F.money(rep.minCents) + '.';
    var pn = F.reportPeriodLiveNote(rep);
    return h('div', null,
      h('section', { 'class': 'rel-resumo', 'aria-label': 'Resumo do período' },
        moneyLine('Entradas no período', rep.totalEntradas), moneyLine('Saídas no período', rep.totalSaidas),
        moneyLine('Resultado do período', rep.resultado, rep.resultado < 0 ? 'neg-txt' : '', 'ex-res'),
        rep.min === null ? null : moneyLine('Menor saldo (' + F.monthShort(rep.minMonth) + ')', rep.min, rep.min < 0 ? 'neg-txt' : ''),
        h('p', { 'class': 'rel-frase' + (rep.firstNeg ? ' neg-txt' : rep.firstLow ? ' low-txt' : ''), text: frase })),
      h('table', { 'class': 'rel-tabela' },
        h('caption', { text: 'Mês a mês' }),
        h('thead', null, h('tr', null, h('th', { scope: 'col', text: 'Mês' }), h('th', { scope: 'col', text: 'Entradas' }), h('th', { scope: 'col', text: 'Saídas' }), h('th', { scope: 'col', text: 'Saldo' }))),
        tbody),
      h('p', { 'class': 'ajuda', text: 'Valores em R$. Meses que ainda não chegaram são previsão: só contam o que repete todo mês ou o que já foi lançado.' }),
      pn ? h('p', { 'class': 'ajuda', text: pn }) : null);
  }

  function downloadCsv(rep, now) {
    var name = F.reportFile(rep) + '.csv';
    try {
      var url = URL.createObjectURL(new Blob(['\ufeff' + F.reportCsv(rep, now)], { type: 'text/csv;charset=utf-8' }));
      var a = h('a', { href: url, download: name, style: 'display:none' });
      document.body.appendChild(a); a.click();
      setTimeout(function () { if (a.parentNode) a.parentNode.removeChild(a); URL.revokeObjectURL(url); }, 2000);
      d.toast('Planilha gerada: ' + name);
    } catch (e) { d.toast('Não consegui criar a planilha neste aparelho.', 'erro'); }
  }
  // Impressão: a classe só existe enquanto o relatório está aberto e serve ao CSS de impressão (esconde o app e deixa só o relatório)
  var PRINT_CLS = 'imprime-rel';
  function printReport() {
    var root = document.documentElement;
    function done() { root.classList.remove(PRINT_CLS); window.removeEventListener('afterprint', done); }
    root.classList.add(PRINT_CLS);
    window.addEventListener('afterprint', done);
    try { window.print(); } catch (e) { done(); d.toast('Não consegui abrir a impressão neste aparelho.', 'erro'); }
  }

  function openReport(rep) {
    var now = new Date(), text = F.reportText(rep, now), title = F.reportTitle(rep);
    var body = h('div', { 'class': 'relatorio' }, rep.kind === 'mes' ? monthBody(rep) : periodBody(rep));
    if (!inApk()) {
      body.appendChild(h('div', { 'class': 'rel-extras' },
        h('button', { 'class': 'btn p', type: 'button', text: 'Baixar planilha (CSV)', on: { click: function () { downloadCsv(rep, now); } } }),
        h('button', { 'class': 'btn p', type: 'button', text: 'Imprimir ou salvar em PDF', on: { click: printReport } })));
    }
    function onCopy() { d.copyText(text).then(function (ok) { d.toast(ok ? 'Relatório copiado. Cole na conversa.' : 'Não consegui copiar.', ok ? null : 'erro'); }); }
    function onShare() {
      if (inApk() && text.length > SHARE_LIMIT) {
        d.copyText(text).then(function (ok) { d.toast(ok ? 'Relatório grande demais para o compartilhar: copiei o texto. Cole na conversa.' : 'Relatório grande demais para compartilhar. Escolha menos meses.', ok ? null : 'erro'); });
        return;
      }
      d.shareText(text, title).then(function (r) {
        if (r === 'copied') d.toast('Relatório copiado. Cole na conversa.');
        else if (r === 'fail') d.toast('Não consegui compartilhar. Use o botão Copiar.', 'erro');
      });
    }
    d.openSheet({
      title: title, sub: 'Gerado em ' + F.stampOf(now), body: body, focus: 'none',
      onClose: function () { document.documentElement.classList.remove(PRINT_CLS); },
      footer: [h('button', { 'class': 'btn', type: 'button', text: 'Copiar', on: { click: onCopy } }), h('button', { 'class': 'btn primario', type: 'button', text: 'Compartilhar', on: { click: onShare } })]
    });
  }

  // ── configurações do orçamento ─────────────────────────────────────────
  function settingsBlock(s) {
    var can = App.can();
    var min = d.moneyInput(E.cents(s.min_balance), { 'aria-label': 'Saldo mínimo' });
    var open = d.moneyInput(E.cents(s.opening_balance), { 'aria-label': 'Saldo no início' });
    var start = App.sheets.monthField('O saldo acumulado começa em', E.normMonth(s.balance_start_month), { fallback: F.currentMonth() });
    var err = h('p', { 'class': 'erro-txt', role: 'alert', hidden: true });
    var save = h('button', { 'class': 'btn primario', type: 'button', text: 'Salvar', on: { click: onSave } });
    function onSave() {
      err.hidden = true;
      var m = F.parseMoney(min.value.trim() === '' ? '0' : min.value), o = F.parseMoney(open.value.trim() === '' ? '0' : open.value);
      if (isNaN(m) || m < 0) { err.textContent = 'O saldo mínimo precisa ser um valor de zero para cima.'; err.hidden = false; return; }
      if (isNaN(o)) { err.textContent = 'Digite o saldo do início assim: 1.234,56'; err.hidden = false; return; }
      save.disabled = true;
      D.saveSettings({ min_balance: m / 100, opening_balance: o / 100, balance_start_month: E.toDbDate(start.get()) }).then(function (r) {
        save.disabled = false;
        if (!r.ok) { err.textContent = r.error; err.hidden = false; return; }
        App.reload(true).then(function () { d.toast('Configurações salvas'); });
      });
    }
    var body = h('div', { 'class': 'bloco', style: 'padding-top:14px' },
      d.field('Saldo mínimo', min, 'Abaixo disso o app avisa em amarelo; abaixo de zero, em vermelho.'),
      start.el,
      d.field('Saldo no início desse mês (antes dos lançamentos)', open),
      err, can ? save : h('p', { 'class': 'ajuda', text: 'Só admin e editor alteram estes valores.' }));
    if (!can) { min.disabled = true; open.disabled = true; start.el.querySelector('button').disabled = true; }
    return h('section', null, sectionHead('Orçamento'), body);
  }

  // ── digital (vale só para este aparelho e só para esta pessoa) ─────────
  var BIO_HELP = 'Ao abrir o app (e ao voltar para ele depois de alguns instantes), ele pede a sua digital. Vale só neste aparelho. A senha continua valendo, e é ela que entra de novo depois de "Sair".';
  function bioBlock() {
    var uid = App.state.user && App.state.user.id;
    var help = h('p', { 'class': 'ajuda', text: 'Conferindo se este aparelho tem digital…' });
    var row = d.chaveRow('Entrar com a digital', App.bio.isOn(uid), onToggle);
    var sw = row.el.querySelector('button');
    sw.disabled = true;
    App.bio.support().then(function (sp) {
      if (sp.ok) { sw.disabled = false; help.textContent = BIO_HELP; return; }
      sw.disabled = !App.bio.isOn(uid);       // sem digital neste aparelho: só dá para desligar o que já estava ligado
      help.textContent = App.bio.why(sp.why);
    });
    function onToggle(on) {
      sw.disabled = true;
      if (!on) { App.bio.disable(uid); sw.disabled = false; d.toast('Digital desligada neste aparelho'); return; }
      App.bio.enable(uid).then(function (r) {
        sw.disabled = false;
        if (r.ok) return d.toast('Digital ligada neste aparelho');
        row.set(false);
        if (!r.quiet) d.toast(r.text, 'erro');
      });
    }
    return h('div', { 'class': 'bloco', style: 'padding-top:8px' }, row.el, help);
  }

  // ── trocar a própria senha ─────────────────────────────────────────────
  function openPassword() {
    var email = (App.state.user && App.state.user.email) || (App.state.profile && App.state.profile.email) || '';
    var cur = h('input', { 'class': 'entrada', type: 'password', autocomplete: 'current-password' });
    var p1 = h('input', { 'class': 'entrada', type: 'password', autocomplete: 'new-password' });
    var p2 = h('input', { 'class': 'entrada', type: 'password', autocomplete: 'new-password' });
    var err = h('p', { 'class': 'erro-txt', role: 'alert', hidden: true });
    // verificação de segurança (Cloudflare): só existe se o app estiver configurado para ela; trocar a senha confere a senha
    // atual entrando de novo, e o Supabase pode exigir a verificação nessa entrada
    var cap = App.authView && App.authView.captcha ? App.authView.captcha() : null;
    function say(msg) { err.textContent = msg; err.hidden = false; }
    var ok = h('button', { 'class': 'btn primario', type: 'button', text: 'Salvar senha', on: { click: function () {
      err.hidden = true;
      if (!cur.value) return say('Digite a senha atual.');
      var weak = F.passwordProblem(p1.value, email);
      if (weak) return say(weak);
      if (p1.value === cur.value) return say('A nova senha precisa ser diferente da atual.');
      if (p1.value !== p2.value) return say('As duas senhas não são iguais.');
      ok.disabled = true;
      App.authView.tokenOf(cap).then(function (tk) { return D.changePassword(email, cur.value, p1.value, tk); }).then(function (r) {
        ok.disabled = false;
        if (!r.ok) { if (cap) cap.reset(); return say(r.error); }
        rec.close(); d.toast('Senha trocada');
      });
    } } });
    var rec = d.openSheet({ title: 'Trocar senha', onClose: function () { if (cap) cap.drop(); },
      body: h('div', null, d.field('Senha atual', cur), d.field('Senha nova (10 ou mais caracteres)', p1), d.field('Repita a senha nova', p2), cap ? cap.el : null, err),
      footer: [h('button', { 'class': 'btn', type: 'button', text: 'Cancelar', on: { click: function () { rec.close(); } } }), ok] });
  }

  // ── acessos: pessoas e convites ────────────────────────────────────────
  function loadAccess(box) {
    Promise.all([D.listProfiles(), D.listInvites()]).then(function (res) {
      d.clear(box);
      if (!res[0].ok) { box.appendChild(h('p', { 'class': 'vazio', text: res[0].error })); return; }
      var people = res[0].rows, invites = res[1].ok ? res[1].rows : [];
      var nameOf = {}; people.forEach(function (x) { nameOf[x.id] = x.name || x.email; });

      var lista = h('div');
      people.forEach(function (x) {
        var self = x.id === App.state.user.id;
        var sel = h('select', { 'aria-label': 'Acesso de ' + (x.name || x.email), disabled: self, 'class': 'sel-papel' });
        ROLE_OPTS.forEach(function (o) { sel.appendChild(h('option', { value: o.v, text: o.t })); });
        sel.value = x.role;
        sel.addEventListener('change', function () {
          var novo = sel.value, antigo = x.role;
          function revert() { sel.value = antigo; }
          function go() {
            sel.disabled = true;
            D.setRole(x.id, novo).then(function (r) {
              sel.disabled = false;
              if (!r.ok) { revert(); return d.toast(r.error, 'erro'); }
              x.role = novo; d.toast((x.name || x.email) + ': ' + App.ROLE_TXT[novo]);
              // quem deixa de ser admin perde os convites que ainda não foram usados (o banco apaga): atualiza a lista
              if (novo !== 'admin' && invites.some(function (c) { return c.created_by === x.id && !c.used_at; })) loadAccess(box);
            });
          }
          if (novo === 'bloqueado') d.confirmBox({ title: 'Bloquear ' + (x.name || x.email) + '?', text: 'A pessoa deixa de ver qualquer dado. Dá para liberar de novo depois.', ok: 'Bloquear', danger: true }).then(function (yes) { if (yes) go(); else revert(); });
          else go();
        });
        lista.appendChild(h('div', { 'class': 'pessoa' },
          h('div', null, h('span', { 'class': 'nome', text: (x.name || x.email) + (self ? ' (você)' : '') }), h('span', { 'class': 'meta', text: x.email + ', desde ' + F.dateShort(x.created_at) })),
          sel));
      });

      var inv = h('div');
      var shown = 0;
      invites.forEach(function (c) {
        if (shown >= 15) return; shown++;
        var used = !!c.used_at, expired = !used && new Date(c.expires_at) <= new Date();
        var status = used ? h('span', { 'class': 'selo', text: 'usado por ' + (nameOf[c.used_by] || 'alguém') + ' em ' + F.dateShort(c.used_at) })
          : expired ? h('span', { 'class': 'selo perigo', text: 'venceu em ' + F.dateShort(c.expires_at) })
            : h('span', { 'class': 'selo ok', text: 'vale até ' + F.dateShort(c.expires_at) });
        // compartilhar só faz sentido enquanto o código vale; apagar vale para qualquer convite (ativo, vencido ou usado)
        inv.appendChild(h('div', { 'class': 'pessoa' },
          h('div', null, h('span', { 'class': 'nome num', text: F.prettyCode(c.code) }), h('span', { 'class': 'meta' }, App.ROLE_TXT[c.role] + (c.note ? ', ' + c.note : '') + ' '), status),
          h('div', { style: 'display:flex' },
            !used && !expired ? h('button', { 'class': 'icon-btn', type: 'button', 'aria-label': 'Compartilhar convite', on: { click: function () { shareInvite(c.code, c.expires_at); } } }, d.icon('share')) : null,
            h('button', { 'class': 'icon-btn', type: 'button', 'aria-label': 'Apagar convite', on: { click: function () { dropInvite(c, nameOf[c.used_by] || 'alguém', box); } } }, d.icon('trash')))));
      });

      box.appendChild(h('p', { 'class': 'sub-titulo', text: 'Pessoas' }));
      box.appendChild(lista);
      box.appendChild(h('p', { 'class': 'sub-titulo', text: 'Convites' }));
      box.appendChild(invites.length ? inv : h('p', { 'class': 'vazio', text: 'Nenhum convite ainda.' }));
      box.appendChild(h('div', { 'class': 'bloco', style: 'padding-top:12px' },
        h('button', { 'class': 'btn primario', type: 'button', text: 'Novo convite', on: { click: function () { openInvite(function () { loadAccess(box); }); } } })));
    });
  }

  // Apagar convite. O que ainda não foi usado some na hora (como sempre foi). O já usado pede confirmação: some o registro
  // de quem entrou com ele, mas a pessoa continua com o acesso (o acesso fica na conta dela, não no convite).
  function dropInvite(c, who, box) {
    var used = !!c.used_at;
    function go() {
      D.deleteInvite(c.code, used).then(function (r) {
        if (!r.ok) return d.toast(r.error, 'erro');
        d.toast('Convite apagado');
        loadAccess(box);
      });
    }
    if (!used) return go();
    d.confirmBox({ title: 'Apagar este convite?', text: 'Ele foi usado por ' + who + '. A pessoa continua com acesso ao app; só some o registro do convite.', ok: 'Apagar', danger: true }).then(function (yes) { if (yes) go(); });
  }

  function inviteText(code, expires) {
    return 'Convite para o app Orçamento.\nCódigo: ' + F.prettyCode(code) + '\nVale até ' + F.dateShort(expires) + ' e só pode ser usado uma vez.\nAbra o app, toque em "Criar conta com convite" e digite o código.' +
      (/^https:/.test(location.href) ? '\n' + location.origin + location.pathname : '');
  }
  function shareInvite(code, expires) {
    d.shareText(inviteText(code, expires), 'Convite do Orçamento').then(function (r) {
      if (r === 'copied') d.toast('Convite copiado. Cole na conversa.');
      else if (r === 'fail') d.toast('Não consegui copiar. Anote o código.', 'erro');
    });
  }

  function openInvite(after) {
    var papel = d.segmented([{ v: 'leitor', t: 'Só leitura' }, { v: 'editor', t: 'Editor' }, { v: 'admin', t: 'Admin' }], 'leitor', function () { help(); }, 'Acesso do convite');
    var dias = h('select', { 'class': 'entrada' });
    [1, 3, 7, 15, 30].forEach(function (n) { dias.appendChild(h('option', { value: String(n), text: n === 1 ? '1 dia' : n + ' dias' })); });
    dias.value = '7';
    var nota = d.textInput({ maxlength: 120, autocorrect: 'off', placeholder: 'Ex.: Maria' });
    var ajuda = h('div', { 'class': 'ajuda' });
    var err = h('p', { 'class': 'erro-txt', role: 'alert', hidden: true });
    function help() { ajuda.textContent = ROLE_HELP[papel.get()]; }
    help();
    var go = h('button', { 'class': 'btn primario', type: 'button', text: 'Gerar código', on: { click: function () {
      err.hidden = true; go.disabled = true;
      D.createInvite(papel.get(), parseInt(dias.value, 10), nota.value.trim()).then(function (r) {
        go.disabled = false;
        if (!r.ok) { err.textContent = r.error; err.hidden = false; return; }
        rec.close();
        showCode(r.code, new Date(Date.now() + parseInt(dias.value, 10) * 86400000).toISOString());
        if (after) after();
      });
    } } });
    var rec = d.openSheet({
      title: 'Novo convite', body: h('div', null, h('div', { 'class': 'campo' }, h('span', { 'class': 'rot', text: 'Que acesso a pessoa vai ter?' }), papel.el, ajuda), d.field('O código vale por', dias, 'Prazo para a pessoa usar o código. Depois que ela entra, o acesso dela não vence.'), d.field('Lembrete (opcional)', nota), err),
      footer: [h('button', { 'class': 'btn', type: 'button', text: 'Cancelar', on: { click: function () { rec.close(); } } }), go], focus: 'none'
    });
  }
  function showCode(code, expires) {
    var rec = d.openSheet({
      title: 'Convite criado', focus: 'none',
      body: h('div', null,
        h('p', { text: 'Mande este código para a pessoa. Ele serve uma vez e vale até ' + F.dateShort(expires) + '.' }),
        h('div', { 'class': 'codigo-grande', 'aria-label': 'Código ' + F.prettyCode(code).split('').join(' '), text: F.prettyCode(code) })),
      footer: [
        h('button', { 'class': 'btn', type: 'button', text: 'Copiar código', on: { click: function () { d.copyText(F.prettyCode(code)).then(function (ok) { d.toast(ok ? 'Código copiado' : 'Não consegui copiar', ok ? null : 'erro'); }); } } }),
        h('button', { 'class': 'btn primario', type: 'button', text: 'Compartilhar', on: { click: function () { shareInvite(code, expires); } } })]
    });
  }

  // ── assistente com IA ──────────────────────────────────────────────────
  // A IA só entende a frase; quem soma e grava é o app, com o seu login, depois do "Confirmar Lançamento".
  var NOMES = { groq: 'Groq', gemini: 'Gemini', openrouter: 'OpenRouter' };
  var ERROS = { ia_indisponivel: 'Nenhuma IA respondeu agora (limite grátis ou instabilidade). Tente em instantes.', sem_permissao: 'Só quem edita o orçamento pode usar o chat.',
    limite_pedidos: 'Muitos pedidos seguidos. Espere alguns minutos.', imagem_grande: 'Foto grande demais. Tire outra mais leve.', funcao_nao_configurada: 'O chat ainda não foi configurado no Supabase.', funcao_nao_instalada: 'O chat ainda não foi publicado no Supabase.', sem_resposta: 'Sem resposta. Confira a internet e tente de novo.', sem_login: 'Entre de novo no app.' };

  function el(t, c, x) { var e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; }
  function brl(c) { return F.money(c); }
  function dataBR(iso) { return iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4); }   // 2026-12-06 -> 06/12/2026
  function mesBR(m) { return m.slice(5, 7) + '/' + m.slice(0, 4); }                                      // 2027-01 -> 01/2027

  // Foto -> base64 menor (lado máx. 1280px, JPEG 0.8) para caber no limite e gastar menos da cota grátis.
  function lerFoto(file) {
    // A política de segurança da página só deixa carregar imagens do próprio site (img-src 'self'), então uma <img> com
    // blob: é barrada. createImageBitmap lê o arquivo direto, sem passar por essa regra.
    function reduzir(src, w, h) {
      var k = Math.min(1, 1280 / Math.max(w, h)), c = document.createElement('canvas');
      c.width = Math.round(w * k); c.height = Math.round(h * k);
      c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
      return { mime: 'image/jpeg', base64: c.toDataURL('image/jpeg', 0.8).split(',')[1] };
    }
    if (typeof createImageBitmap !== 'function') return Promise.reject(new Error('foto'));
    return createImageBitmap(file).then(function (bm) {
      var r = reduzir(bm, bm.width, bm.height);
      if (bm.close) bm.close();
      return r;
    });
  }

  // QUERY: o próprio motor do app soma (nenhum valor sai do aparelho).
  function responderQuery(q, msg) {
    // "qual é a maior / a menor conta?": a pessoa quer a lista por item, não só o total (a IA às vezes devolve só o total)
    var rank = /maior|menor|mais cara|mais caro|mais barat|ranking|quais|qual conta/i.test(msg || '');
    if (rank && !q.item) { q = Object.assign({}, q, { agrupar: 'item', tipo: q.tipo === 'ambos' ? 'saida' : q.tipo }); }
    var idx = App.index(), data = App.state.data, tot = 0, ent = 0, sai = 0, linhas = {}, m, i0 = E.mi(q.de), i1 = E.mi(q.ate);
    var skip = idx.carry || null;   // a conta corrente (sobra do mês anterior) não entra nas somas
    for (m = i0; m <= i1; m++) {
      var t = E.totalsAt(idx, m);
      if (!q.item) { ent += t.ent; sai += t.sai; tot += q.tipo === 'entrada' ? t.ent : t.sai; }
      data.items.forEach(function (it) {
        if (it === skip || (skip && it.id === skip.id)) return;
        if (q.tipo !== 'ambos' && (q.tipo === 'saida') !== (it.kind === 'saida')) return;
        var c = E.amountAt(idx, it, m).cents;
        if (!c) return;
        if (q.item && it.name.toLowerCase().indexOf(q.item.toLowerCase()) < 0) return;
        if (q.item) tot += c;
        linhas[it.name] = (linhas[it.name] || 0) + c;
      });
    }
    var nomes = Object.keys(linhas).sort(function (a, b) { return linhas[b] - linhas[a]; });
    // "ambos" = quanto sobra: entradas menos saídas do período (nunca a soma dos dois). Não conta o saldo que veio do mês anterior.
    if (q.tipo === 'ambos' && !q.item) {
      var sobra = ent - sai, per = mesBR(q.de) + (q.ate !== q.de ? ' a ' + mesBR(q.ate) : '');
      return 'Em ' + per + ': entradas ' + brl(ent) + ', saídas ' + brl(sai) + '.\n' + (sobra < 0 ? 'Falta' : 'Sobra') + ' ' + brl(Math.abs(sobra)) + ' (entradas menos saídas, sem contar o saldo que veio do mês anterior).';
    }
    if (q.item && !nomes.length) return 'Não achei nenhuma conta com "' + q.item + '" com valor em ' + mesBR(q.de) + (q.ate !== q.de ? ' a ' + mesBR(q.ate) : '') + '. Confira o nome na aba Itens.';
    var txt = 'Total de ' + mesBR(q.de) + (q.ate !== q.de ? ' a ' + mesBR(q.ate) : '') + ': ' + brl(tot) + '.';
    if (rank && !q.item && nomes.length) txt += '\nMaior: ' + nomes[0] + ' (' + brl(linhas[nomes[0]]) + ')\nMenor: ' + nomes[nomes.length - 1] + ' (' + brl(linhas[nomes[nomes.length - 1]]) + ')';
    if (q.agrupar === 'item' || q.item) txt += '\n' + nomes.slice(0, 10).map(function (n) { return n + ': ' + brl(linhas[n]); }).join('\n');
    return txt;
  }

  // "Se eu guardar a conta X todo mês, quanto terei em dez/2027, com juros?": é uma projeção, não uma soma do que já está lançado.
  // Resolvida AQUI, sem IA (a IA pequena a tratava como consulta e respondia R$ 0,00). Devolve null se a frase não for desse tipo.
  // Regras: guarda o valor que cada mês tem hoje no app (E.amountAt) em cada mês, do mês atual até o mês dito; o rendimento é composto,
  // aplicado ao saldo antes de cada depósito (conta conservadora). Sem taxa na frase usa 0,5% ao mês, baixo de propósito.
  var MESES_ABREV = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  var TAXA_PADRAO = 0.005;
  // Referências de mercado (a pesquisa é de 03 a 09/12/2026; mudam a cada Copom: a pessoa pode dizer outro CDI na frase).
  // CDI 13,65% a.a.; 99Pay: cofrinho paga 110% do CDI só até R$ 5.000 guardados (acima, 80%); lucro sem IR/IOF só até 31/12/2026.
  var REF = { cdi: 0.1365, data: '03/12/2026', selic: 0.1375, limite: 500000, pctAcima: 0.8, pctCofrinho: 1.1 };
  // Curva do CDI esperado (Focus), carregada do banco quando o chat abre. Mês aproximado de cada reunião do Copom (R1..R8): jan, mar, mai, jun, jul, set, nov, dez.
  var curva = null, MES_REUNIAO = [1, 3, 5, 6, 7, 9, 11, 12];
  function montarCurva(lista) {
    var pts = [], dataPesq = '';
    (lista || []).forEach(function (x) {
      var m = /^R(\d)\/(20\d\d)$/.exec(String(x.reuniao)), v = Number(x.cdi_esperado_aa);
      if (!m || +m[1] < 1 || +m[1] > 8 || !isFinite(v) || v <= 0 || v >= 60) return;
      pts.push({ mi: E.mi(m[2] + '-' + ('0' + MES_REUNIAO[+m[1] - 1]).slice(-2)), cdi: v / 100, nome: x.reuniao });
      if (x.data_pesquisa && String(x.data_pesquisa) > dataPesq) dataPesq = String(x.data_pesquisa);
    });
    pts.sort(function (a, b) { return a.mi - b.mi; });
    return pts.length ? { pts: pts, data: dataPesq } : null;
  }
  function cdiNoMes(c, mi, padrao) { var v = padrao; c.pts.forEach(function (p) { if (p.mi <= mi) v = p.cdi; }); return v; }
  function semAcento(t) { return String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); }
  function pctBR(x) { return (x * 100).toFixed(2).replace('.', ',').replace(/,?0+$/, ''); }
  // taxa MENSAL de "pct × CDI": o CDI rende por dia útil (252 por ano); pct × taxa do dia, composta, dá o ano; depois vira mês.
  function taxaCdiMensal(cdiAnual, pct) {
    var dia = Math.pow(1 + cdiAnual, 1 / 252) - 1, ano = Math.pow(1 + pct * dia, 252) - 1;
    return Math.pow(1 + ano, 1 / 12) - 1;
  }
  function projecaoPoupanca(msg) {
    var t = semAcento(msg);
    if (!/(guard|transfer|poup|cofrinho|deposit|aplic)/.test(t) || !/(juro|rend|render|rentab|cdi)/.test(t)) return null;
    var fim = null, mm = /\b(jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)[a-z]*\.?\s*(?:de|\/)?\s*(20\d\d)\b/.exec(t), n2 = /\b(\d{1,2})\s*\/\s*(20\d\d)\b/.exec(t);
    if (mm) fim = mm[2] + '-' + ('0' + (MESES_ABREV.indexOf(mm[1]) + 1)).slice(-2);
    else if (n2 && +n2[1] >= 1 && +n2[1] <= 12) fim = n2[2] + '-' + ('0' + n2[1]).slice(-2);
    var ini = F.currentMonth();
    if (!fim || E.mi(fim) < E.mi(ini) || E.mi(fim) - E.mi(ini) > 120) return null;
    var idx = App.index(), skip = idx.carry || null, palavras = t.split(/[^a-z0-9]+/).filter(function (w) { return w.length >= 4 && !/^(todo|todos|mes|meses|valor|conta|total|cofrinho|guardar|transferir|poupar|juros|minimo|quanto|terei|guardado|contando|dezembro|janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|99pay|caso|consiga|ainda|para|essa|esse|deste|desta|ate|com|taxa|refaca|verifique|fico|ficarei|consta|aplicativo|app)$/.test(w); });
    var melhor = 0, achados = [];
    App.state.data.items.forEach(function (it) {
      if (it.kind !== 'saida' || it.active === false || (skip && it.id === skip.id)) return;
      var nome = semAcento(it.name), pts = palavras.filter(function (w) { return nome.indexOf(w) >= 0; }).length;
      if (!pts) return;
      if (pts > melhor) { melhor = pts; achados = []; }
      if (pts === melhor) achados.push(it);
    });
    if (!achados.length) return null;
    var fixos = achados.filter(function (i) { return i.recurring; });   // empate: "guardar todo mês" fala da conta que repete, não de um gasto avulso do mesmo nome
    if (fixos.length) achados = fixos;
    var cdi = null, tc = /\bcdi\s*(?:de|a|em|esta em|ta em)?\s*(\d{1,2}(?:[.,]\d+)?)\s*%/.exec(t), pc = /(\d{2,3}(?:[.,]\d+)?)\s*%\s*(?:do|de)\s*cdi/.exec(t);
    var cofrinho = /(99\s*pay|cofrinho)/.test(t), pct = null;
    if (pc) pct = parseFloat(pc[1].replace(',', '.')) / 100; else if (/\bcdi\b/.test(t) && cofrinho) pct = REF.pctCofrinho;
    var cdiAno = tc ? parseFloat(tc[1].replace(',', '.')) / 100 : REF.cdi;
    var tx = /(\d+(?:[.,]\d+)?)\s*%\s*(?:ao|a)\s*(mes|ano|\.?m\b|\.?a\b)/.exec(t), r = TAXA_PADRAO, custom = false;
    if (tx && !pc) {
      var v = parseFloat(tx[1].replace(',', '.')) / 100;
      r = /^(ano|\.?a)$/.test(tx[2]) ? Math.pow(1 + v, 1 / 12) - 1 : v; custom = true;
    }
    var valores = [], dep = 0, meses = 0, m;
    for (m = E.mi(ini); m <= E.mi(fim); m++) {
      var c = 0; achados.forEach(function (it) { c += E.amountAt(idx, it, m).cents; });
      valores.push(c); dep += c; meses++;
    }
    var nomes = achados.map(function (i) { return i.name; }).join(' + ');
    if (!dep) return 'Não achei valor lançado para ' + nomes + ' de ' + mesBR(ini) + ' a ' + mesBR(fim) + '.';
    function simular(juros) { var bal = 0; valores.forEach(function (c, i) { bal = Math.round(bal + juros(bal, i)) + c; }); return bal; }
    var cab = 'Guardando ' + nomes + ' todo mês, de ' + mesBR(ini) + ' a ' + mesBR(fim) + ' (' + meses + ' meses):\nTotal guardado: ' + brl(dep) + '.\n';
    if (pct === null) {
      var bal0 = simular(function (b) { return b * r; }), p0 = pctBR(r);
      return cab + 'Com juros de ' + p0 + '% ao mês: ' + brl(bal0) + ' (rendimento ' + brl(bal0 - dep) + ').\n' +
        (custom ? '' : 'Usei ' + p0 + '% ao mês, uma taxa baixa de propósito. Diga a sua (ex.: "a 0,8% ao mês", "10% ao ano" ou "110% do CDI") para refazer.\n') +
        'O valor de cada mês é o que está lançado hoje no app; o rendimento real do Cofrinho pode ser diferente.';
    }
    // rendimento em % do CDI
    var usaCurva = !tc && curva, m0 = E.mi(ini), rpL = [], raL = [];
    valores.forEach(function (c, i) { var cd = usaCurva ? cdiNoMes(curva, m0 + i, cdiAno) : cdiAno; rpL.push(taxaCdiMensal(cd, pct)); raL.push(taxaCdiMensal(cd, REF.pctAcima)); });
    var rp = rpL[0], anualP = Math.pow(1 + rp, 12) - 1, cdiFim = usaCurva ? cdiNoMes(curva, m0 + valores.length - 1, cdiAno) : cdiAno;
    var bruto = simular(function (b, i) { return b * rpL[i]; });
    var txt = cab + 'Com ' + pctBR(pct) + '% do CDI (' + (usaCurva
      ? 'CDI esperado pelo mercado, pesquisa Focus de ' + curva.data.slice(8, 10) + '/' + curva.data.slice(5, 7) + '/' + curva.data.slice(0, 4) + ': ' + pctBR(cdiAno) + '% ao ano hoje e ' + pctBR(cdiFim) + '% ao fim do período'
      : 'CDI ' + pctBR(cdiAno) + '% ao ano' + (tc ? '' : ' em ' + REF.data) + ', o que dá ' + pctBR(anualP) + '% ao ano') + '), sem limite de valor e antes do imposto: ' + brl(bruto) + ' (rendimento ' + brl(bruto - dep) + ').\n';
    var liq = bruto;
    if (cofrinho && Math.abs(pct - REF.pctCofrinho) < 1e-9) {
      liq = simular(function (b, i) { return Math.min(b, REF.limite) * rpL[i] + Math.max(b - REF.limite, 0) * raL[i]; });
      txt += 'Mas a 99Pay paga ' + pctBR(pct) + '% só até ' + brl(REF.limite) + ' guardados nos cofrinhos; acima disso, ' + pctBR(REF.pctAcima) + '% do CDI. Com esse limite: ' + brl(liq) + ' (rendimento ' + brl(liq - dep) + ').\n' +
        'O limite vale para a soma de todos os seus cofrinhos: o que você já guarda neles para outras finalidades ocupa parte dos ' + brl(REF.limite) + ', e o resultado piora.\n';
    }
    txt += 'Imposto: a 99Pay informa lucro sem IR e sem IOF só até 31/12/2026. Depois disso, se valer a tabela regressiva (22,5% a 17,5% sobre o rendimento, nesse prazo), o total fica entre ' + brl(dep + Math.round((liq - dep) * 0.775)) + ' e ' + brl(dep + Math.round((liq - dep) * 0.825)) + '.\n' +
      (usaCurva ? 'Conta feita com a curva do CDI esperado (o mês de cada reunião do Copom é aproximado; o futuro muda a cada pesquisa)' : 'Conta feita com o CDI constante (ele muda a cada reunião do Copom)') + ' e com o valor que está lançado hoje no app para cada mês. É estimativa, não promessa de ganho.';
    return txt;
  }

  // Reajuste pela inflação: "reajustar GUARDAR CARRO pela inflação" -> valor de hoje x (1 + IPCA). IPCA da frase ("subiu 10%") vale mais; sem ele, usa o oficial do ano
  // que fechou (de janeiro a março) ou o esperado pelo mercado (Focus) para o ano corrente. Só devolve texto; nada é gravado.
  var ipcaDados = null, ultimoReajuste = null;
  function itensDaFrase(t) {
    var palavras = t.split(/[^a-z0-9]+/).filter(function (w) { return w.length >= 4 && !/^(todo|todos|mes|meses|valor|conta|total|inflacao|ipca|reajustar|reajuste|corrigir|corrigido|atualizar|aumentar|ajustar|quanto|pela|pelo|para|ano|anos|subiu|virar|devo|preciso|colocar|guardar|reserva|quando)$/.test(w); });
    var melhor = 0, achados = [];
    App.state.data.items.forEach(function (it) {
      if (it.kind !== 'saida' || it.active === false) return;
      var nome = semAcento(it.name), pts = palavras.filter(function (w) { return nome.indexOf(w) >= 0; }).length;
      if (!pts) return;
      if (pts > melhor) { melhor = pts; achados = []; }
      if (pts === melhor) achados.push(it);
    });
    var fixos = achados.filter(function (i) { return i.recurring; });
    return fixos.length ? fixos : achados;
  }
  function reajusteInflacao(msg) {
    var t = semAcento(msg);
    if (!/(reajust|corrig|atualiz|aument|ajust)/.test(t) || !/(inflac|ipca)/.test(t)) return null;
    var itens = itensDaFrase(t);
    if (!itens.length) return null;
    var cur = F.currentMonth(), ano = +cur.slice(0, 4), mes = +cur.slice(5, 7), idx = App.index(), cents = 0;
    itens.forEach(function (it) { cents += E.amountAt(idx, it, E.mi(cur)).cents; });
    var nomes = itens.map(function (i) { return i.name; }).join(' + ');
    if (!cents) return 'Não achei valor lançado para ' + nomes + ' em ' + mesBR(cur) + '.';
    var pct = null, fonte = '', tp = /(\d+(?:[.,]\d+)?)\s*%/.exec(t), d = ipcaDados || { ref: [], esp: [] };
    if (tp) { pct = parseFloat(tp[1].replace(',', '.')); fonte = 'IPCA de ' + pctBR(pct / 100) + '% (o que você informou)'; }
    else {
      var dez = null, ult = null, esp = null;
      d.ref.forEach(function (r) { if (r.acum_12m == null) return; if (String(r.mes).slice(0, 7) === (ano - 1) + '-12') dez = r; if (!ult || String(r.mes) > String(ult.mes)) ult = r; });
      d.esp.forEach(function (r) { if (+r.ano === ano) esp = r; });
      var dt = function (s) { s = String(s); return s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + s.slice(0, 4); };
      if (dez && mes <= 3) { pct = Number(dez.acum_12m); fonte = 'IPCA oficial de ' + (ano - 1) + ' (IBGE, acumulado de dezembro): ' + pctBR(pct / 100) + '%'; }
      else if (esp) {
        pct = Number(esp.ipca_mediana);
        fonte = 'IPCA esperado de ' + ano + ' (pesquisa Focus de ' + dt(esp.data_pesquisa) + '): ' + pctBR(pct / 100) + '%' + (ult ? '; o acumulado em 12 meses até ' + String(ult.mes).slice(5, 7) + '/' + String(ult.mes).slice(0, 4) + ' está em ' + pctBR(Number(ult.acum_12m) / 100) + '%' : '') +
          '. O oficial de ' + ano + ' sai em janeiro de ' + (ano + 1) + ': refaça a conta nessa data';
      } else if (ult) { pct = Number(ult.acum_12m); fonte = 'IPCA acumulado em 12 meses até ' + String(ult.mes).slice(5, 7) + '/' + String(ult.mes).slice(0, 4) + ': ' + pctBR(pct / 100) + '%'; }
    }
    if (pct === null || !isFinite(pct)) return 'Não tenho o IPCA carregado agora. Diga a inflação na frase (ex.: "reajustar ' + nomes + ' pela inflação de 5%").';
    var novo = Math.round(cents * (1 + pct / 100));
    ultimoReajuste = itens.length === 1 ? { item: itens[0], cents: novo } : null;
    return 'Reajuste de ' + nomes + ' pela inflação:\nHoje: ' + brl(cents) + ' por mês.\n' + fonte + '.\nValor corrigido: ' + brl(novo) + ' por mês (' + (novo >= cents ? '+' : '-') + brl(Math.abs(novo - cents)) + ').\n' +
      'Isso só mantém o poder de compra do depósito. Se o preço do que você quer comprar sobe mais (ou menos) que o IPCA, a meta real muda. O app não alterou nada: ajuste o valor em "a partir de" no item.';
  }

  // "Deixar o valor a partir de janeiro 2027 já atualizado": depois de um reajuste, devolve o que gravar (item, mês, valor). A gravação só acontece no toque em Confirmar.
  var MESES_ABREV = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  function pedidoAplicar(msg) {
    if (!ultimoReajuste) return null;
    var t = semAcento(msg);
    if (/(inflac|ipca)/.test(t)) return null;
    if (!/(deix|aplic|atualiz|coloc|grav|ajust|troc|mud|lanc|fix)/.test(t) || !/(valor|novo|reajust|corrig|a partir|jan|ano que vem|r\$)/.test(t)) return null;
    var cur = F.currentMonth(), ano = +cur.slice(0, 4), mes = +cur.slice(5, 7), alvo = null;
    var mm = /\b(jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)(?:eiro|ereiro|co|il|io|ho|osto|embro|ubro)?\b\.?\s*(?:de|\/)?\s*(20\d\d)?/.exec(t);
    if (mm) {
      var n = MESES_ABREV.indexOf(mm[1]) + 1, a = mm[2] ? +mm[2] : (n > mes ? ano : ano + 1);
      alvo = a + '-' + (n < 10 ? '0' : '') + n;
    } else alvo = (ano + 1) + '-01';
    if (E.mi(alvo) <= E.mi(cur) && !mm) alvo = (ano + 1) + '-01';
    var cents = ultimoReajuste.cents, rs = /r\$\s*(\d{1,3}(?:\.\d{3})*,\d{2}|\d+(?:,\d{1,2})?)/.exec(t);
    if (rs) cents = Math.round(parseFloat(rs[1].replace(/\./g, '').replace(',', '.')) * 100);
    if (!(cents > 0)) return null;
    return { item: ultimoReajuste.item, month: alvo, cents: cents };
  }

  // Resumo agregado para a análise (CHAT): só totais por mês e por item dos próximos/últimos meses. Nada de nomes de pessoas ou contas.
  function contexto() {
    var data = App.state.data, idx = App.index(), cur = E.mi(App.state.month), out = [], skip = idx.carry || null;
    for (var m = cur - 2; m <= cur + 2; m++) {
      var t = E.totalsAt(idx, m), top = [];
      data.items.forEach(function (it) { if (skip && it.id === skip.id) return; var c = E.amountAt(idx, it, m).cents; if (c && it.kind === 'saida') top.push([it.name, c]); });
      top.sort(function (a, b) { return b[1] - a[1]; });
      out.push(E.ms(m) + ': entra ' + brl(t.ent) + '; sai ' + brl(t.sai) + '; contas (da maior para a menor): ' + top.slice(0, 40).map(function (x) { return x[0] + ' ' + brl(x[1]); }).join(', '));
    }
    return out.join('\n');
  }

  function itemBase(p, rec) {
    var ent = p.tipo === 'receita';
    return { kind: ent ? 'entrada' : 'saida', type: ent ? 'renda' : (p.item_tipo || 'conta'), name: p.descricao, card_name: null, due_day: p.dia_vencimento || null, note: 'Criado pelo chat', active: true,
      recurring: !!rec, start_month: rec ? E.toDbDate(p.inicio) : null, end_month: rec && p.fim ? E.toDbDate(p.fim) : null };
  }
  function gravar(p) {
    var v = p.centavos / 100;
    if (p.intent === 'ADD_RECURRING') return D.createItem(itemBase(p, true), [{ from_month: E.toDbDate(p.inicio), amount: v }], []);
    var mes = p.data.slice(0, 7);   // lançamento único: item sem repetição, com o valor só naquele mês
    return D.createItem(itemBase(p, false), [], [{ month: E.toDbDate(mes), amount: v }]);
  }

  function montarChat(raiz) {
    var hist = [], foto = null;
    var log = el('div', 'ia-log'), sel = el('select', 'ia-sel'), txt = el('input', 'ia-txt'), env = el('button', 'ia-env', 'Enviar'), cam = el('input'), btnCam = el('button', 'ia-cam', '📷');
    [['auto', 'Automático (Inteligente)'], ['gemini', 'Gemini'], ['groq', 'Groq']].forEach(function (o) { var op = el('option', null, o[1]); op.value = o[0]; sel.appendChild(op); });
    txt.placeholder = 'Ex.: luz 120 hoje · escola 450 de jan a jun · quanto gastei em novembro?'; txt.maxLength = 1500;
    cam.type = 'file'; cam.accept = 'image/*'; cam.hidden = true; btnCam.onclick = function () { cam.click(); };
    cam.onchange = function () { if (!cam.files[0]) return; lerFoto(cam.files[0]).then(function (f) { foto = f; btnCam.textContent = '📷✓'; }, function () { add('ia', 'Não consegui ler a foto.'); }); };
    function add(quem, t) { var b = el('div', 'ia-msg ia-' + quem, t); log.appendChild(b); log.scrollTop = log.scrollHeight; return b; }
    function selo(b, prov) { b.appendChild(el('div', 'ia-selo', 'Respondido por ' + (NOMES[prov] || prov))); }

    function cartao(p, prov) {
      var rec = p.intent === 'ADD_RECURRING', b = add('ia', (rec ? 'Repetir todo mês: ' : 'Lançar: ') + p.descricao + ' — ' + brl(p.centavos) + ' (' + (p.tipo === 'receita' ? 'entrada' : 'saída') + ') ' +
        (rec ? 'de ' + mesBR(p.inicio) + (p.fim ? ' até ' + mesBR(p.fim) + ' (' + p.meses.length + ' meses)' : ' sem data final') : 'em ' + dataBR(p.data)));
      var ok = el('button', 'ia-ok', 'Confirmar Lançamento'), no = el('button', 'ia-no', 'Cancelar');
      ok.onclick = function () { ok.disabled = no.disabled = true; gravar(p).then(function (r) { ok.remove(); no.remove(); b.appendChild(el('div', 'ia-selo', r && r.ok ? 'Gravado.' : 'Não gravou: ' + ((r && r.error) || 'erro'))); if (r && r.ok) App.reload(true).then(function () { App.go('mes', { month: (p.data || p.inicio).slice(0, 7) }); }); }); };   // busca de novo no banco (o app guarda uma cópia) e mostra o mês onde caiu
      no.onclick = function () { ok.remove(); no.remove(); b.appendChild(el('div', 'ia-selo', 'Cancelado.')); };
      b.appendChild(ok); b.appendChild(no); selo(b, prov);
    }

    // O lançamento único citou um item que já existe: oferece somar nele (mostrando de quanto para quanto) antes de criar outro.
    function cartaoSoma(p, itens, prov) {
      var mes = p.data.slice(0, 7);
      var b = add('ia', (itens.length > 1 ? 'Em qual destes somar ' : 'Somar ') + brl(p.centavos) + ' em ' + F.monthLong(mes) + '?');
      var botoes = [];
      function fim(texto) { botoes.forEach(function (x) { x.remove(); }); b.appendChild(el('div', 'ia-selo', texto)); }
      function botao(classe, texto, aoTocar) { var x = el('button', classe, texto); x.onclick = function () { botoes.forEach(function (y) { y.disabled = true; }); aoTocar(); }; botoes.push(x); b.appendChild(x); }
      itens.forEach(function (it) {
        var idx = App.index(), antes = E.amountAt(idx, it, E.mi(mes)).cents, depois = antes + p.centavos;
        var pago = E.isSettled(idx, it, E.mi(mes)) ? ' (já marcado como pago)' : '';
        botao('ia-ok', it.name + ': de ' + brl(antes) + ' para ' + brl(depois) + pago, function () {
          var ops; try { ops = E.planEdit(App.state.data, it, mes, depois, 'mes'); } catch (e) { return fim('Não consegui preparar essa soma.'); }
          D.applyEdit(it.id, ops).then(function (r) {
            fim(r && r.ok ? 'Gravado em ' + it.name + '.' : 'Não gravou: ' + ((r && r.error) || 'erro'));
            if (r && r.ok) App.reload(true).then(function () { App.go('mes', { month: mes }); });
          });
        });
      });
      botao('ia-no', 'Criar item novo', function () { fim('Criar item novo:'); cartao(p, prov); });
      botao('ia-no', 'Cancelar', function () { fim('Cancelado.'); });
      selo(b, prov);
    }

    // Pedido de marcar/desmarcar pago: mostra a lista e só grava no toque.
    function cartaoMarcar(pm) {
      if (pm.falta) return void add('ia', pm.falta === 'mes' ? 'De quais meses? Ex.: "tica a luz de janeiro a março".' : 'Não achei essa conta. Escreva o nome como aparece no app, ou "todas as contas de janeiro".');
      var idx = App.index(), linhas = [], tot = 0;
      pm.meses.forEach(function (mes) {
        var m = E.mi(mes);
        pm.itens.forEach(function (it) {
          var c = E.amountAt(idx, it, m).cents;
          if (c !== 0 && E.isSettled(idx, it, m) !== pm.on) { linhas.push({ item: it, mes: mes, cents: c }); tot += c; }
        });
      });
      if (!linhas.length) return void add('ia', pm.on ? 'Não há nada em aberto para marcar nesse pedido.' : 'Não há nada marcado para desfazer nesse pedido.');
      var b = add('ia', (pm.on ? 'Marcar como pago/recebido ' : 'Desmarcar ') + linhas.length + (linhas.length === 1 ? ' conta' : ' contas') + ' (' + brl(tot) + '):');
      linhas.forEach(function (l) { b.appendChild(el('div', null, mesBR(l.mes) + ' · ' + l.item.name + ' · ' + brl(l.cents))); });
      var botoes = [];
      function fim(texto) { botoes.forEach(function (x) { x.remove(); }); b.appendChild(el('div', 'ia-selo', texto)); }
      function gravarMarcas(atIso) {
        botoes.forEach(function (x) { x.disabled = true; });
        var falhas = 0;
        linhas.reduce(function (fila, l) {
          return fila.then(function () { return D.setSettled(l.item.id, E.toDbDate(l.mes), pm.on, atIso).then(function (r) { if (!r.ok) falhas++; }); });
        }, Promise.resolve()).then(function () {
          fim(falhas ? falhas + ' não gravaram. Confira na aba Mês.' : 'Gravado.');
          App.reload(true);
        });
      }
      function botao(classe, texto, aoTocar) { var x = el('button', classe, texto); x.onclick = aoTocar; botoes.push(x); b.appendChild(x); }
      var lv = E.liveOf(idx);
      if (pm.on && lv && pm.meses.some(function (mes) { return E.mi(mes) >= E.mi(lv.month); })) {
        b.appendChild(el('div', null, 'O saldo da 99Pay de ' + F.whenShort(new Date(lv.asOf).toISOString()) + ' já tem estes valores?'));
        botao('ia-ok', 'Sim, já estão no saldo', function () { gravarMarcas(new Date(lv.asOf).toISOString()); });
        botao('ia-ok', 'Ainda não estão', function () { gravarMarcas(null); });
      } else botao('ia-ok', 'Confirmar', function () { gravarMarcas(null); });
      botao('ia-no', 'Cancelar', function () { fim('Cancelado.'); });
      b.appendChild(el('div', 'ia-selo', 'Calculado pelo app, sem IA'));
    }

    function cartaoReajuste(ap) {
      var ops; try { ops = E.planEdit(App.state.data, ap.item, ap.month, ap.cents, 'adiante'); } catch (e) { add('ia', 'Não consegui preparar essa troca de valor.'); return; }
      var b = add('ia', 'Deixar ' + ap.item.name + ' em ' + brl(ap.cents) + ' por mês a partir de ' + F.monthLong(ap.month) + ', valendo para os meses seguintes' + (ops.replaced ? ' (substitui ' + ops.replaced + ' valor(es) já lançado(s) depois dessa data)' : '') + '.');
      var ok = el('button', 'ia-ok', 'Confirmar valor'), no = el('button', 'ia-no', 'Cancelar');
      ok.onclick = function () {
        ok.disabled = no.disabled = true;
        D.applyEdit(ap.item.id, ops).then(function (r) {
          ok.remove(); no.remove();
          b.appendChild(el('div', 'ia-selo', r && r.ok ? 'Gravado.' : 'Não gravou: ' + ((r && r.error) || 'erro')));
          if (r && r.ok) { ultimoReajuste = null; App.reload(true); }
        });
      };
      no.onclick = function () { ok.remove(); no.remove(); b.appendChild(el('div', 'ia-selo', 'Cancelado.')); };
      b.appendChild(ok); b.appendChild(no); b.appendChild(el('div', 'ia-selo', 'Calculado pelo app, sem IA'));
    }

    var ultimaProj = null;   // última pergunta de projeção, para ajustes como "e a 110% do CDI?"
    function enviar() {
      var m = txt.value.trim(); if (!m && !foto) return;
      add('eu', m || '(foto)'); txt.value = ''; env.disabled = true;
      var pm = foto ? null : E.pedidoMarcar(App.state.data.items, m, F.currentMonth());
      if (pm) { env.disabled = false; hist.push({ papel: 'eu', texto: m }); cartaoMarcar(pm); return; }
      var proj = null, ap = foto ? null : pedidoAplicar(m);
      if (ap) { env.disabled = false; hist.push({ papel: 'eu', texto: m }); cartaoReajuste(ap); return; }
      if (!foto) {
        proj = reajusteInflacao(m) || projecaoPoupanca(m);
        if (proj && !/^Reajuste de /.test(proj)) ultimaProj = m;
        else if (ultimaProj && /\d\s*%/.test(m)) proj = projecaoPoupanca(m + ' ' + ultimaProj);   // ajuste da conta anterior ("e a 110% do CDI?"): a frase nova vem primeiro e vale
      }
      if (proj) { env.disabled = false; hist.push({ papel: 'eu', texto: m }); var bp = add('ia', proj); bp.appendChild(el('div', 'ia-selo', 'Calculado pelo app, sem IA')); hist.push({ papel: 'ia', texto: proj.slice(0, 300) }); return; }
      var corpo = { mensagem: m, provedor: sel.value === 'auto' ? undefined : sel.value, historico: hist.slice(-6), contexto: /analis|dica|compar|economiz|resum|por que|sugest|maior|menor|mais cara|mais caro|mais barat|qual conta|quais/i.test(m) ? contexto() : undefined, imagem: foto || undefined };
      foto = null; btnCam.textContent = '📷'; hist.push({ papel: 'eu', texto: m });
      D.askAI(corpo).then(function (r) {
        env.disabled = false;
        if (!r || !r.ok) return add('ia', ERROS[r && r.codigo] || 'Não consegui responder agora.');
        var b;
        if (r.intent === 'QUERY') { b = add('ia', responderQuery(r, m)); selo(b, r.provedor); }
        else if (r.intent === 'CHAT') { b = add('ia', r.texto); selo(b, r.provedor); hist.push({ papel: 'ia', texto: r.texto.slice(0, 300) }); }
        else if (r.intent === 'ADD_SINGLE') {
          var citado = E.mesDaFrase(m, F.currentMonth());   // o mês dito na frase vale mais que o que a IA devolveu
          if (citado && citado !== r.data.slice(0, 7)) r = Object.assign({}, r, { data: citado + '-01' });
          var parecidos = E.itensParecidos(App.state.data.items, m + ' ' + r.descricao, r.tipo === 'receita' ? 'entrada' : 'saida');
          if (parecidos.length) cartaoSoma(r, parecidos, r.provedor); else cartao(r, r.provedor);
        }
        else if (r.intent === 'ADD_RECURRING') cartao(r, r.provedor);
        else add('ia', 'Não entendi. Diga o que, quanto e quando (ex.: "mercado 89,90 ontem").');
      });
    }
    env.onclick = enviar; txt.onkeydown = function (e) { if (e.key === 'Enter') enviar(); };
    var aviso = el('div', 'ia-aviso', 'As IAs gratuitas podem guardar o que você enviar. A análise recebe os totais por mês e a lista de contas com valores; fotos vão inteiras. Nada é gravado sem o seu "Confirmar".');
    var barra = el('div', 'ia-barra'); [btnCam, txt, env].forEach(function (x) { barra.appendChild(x); });
    [aviso, sel, log, barra, cam].forEach(function (x) { raiz.appendChild(x); });
  }

  function abrirChat() { D.cdiEsperado().then(function (l) { curva = montarCurva(l); }); D.ipcaDados().then(function (x) { ipcaDados = x; }); var box = h('div', { 'class': 'ia' }); montarChat(box); d.openSheet({ title: 'Chat com IA', body: box, footer: [], focus: 'none' }); }
  App.abrirChatIA = abrirChat;   // o balão flutuante (app.js) abre o mesmo chat

  function iaBloco() {
    return h('div', { 'class': 'bloco', style: 'padding-top:12px' },
      h('p', { 'class': 'ajuda', text: 'Escreva "luz 120 hoje", "escola 450 de jan a jun" ou "quanto gastei em novembro?". Também lê foto de comprovante.' }),
      h('button', { 'class': 'btn', type: 'button', text: 'Abrir o chat', on: { click: abrirChat } }));
  }

  App.views.conta = { render: render };
})(window.App = window.App || {});
