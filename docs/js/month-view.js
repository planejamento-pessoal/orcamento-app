/* ════════════════════════════════════════════════════════════════════════
   month-view.js — a aba "Mês": resumo, saídas por vencimento, entradas e,
   em cada linha, a chavinha de "pago / recebido".
   ════════════════════════════════════════════════════════════════════════ */
(function (App) {
  'use strict';
  var d = App.dom, F = App.fmt, E = window.Engine, h = d.h;
  var HIDE_KEY = 'orc.esconder.baixas';   // preferência só deste aparelho (não vai para o banco)
  var pending = {};                        // marcas com pedido em andamento: um toque por vez em cada linha

  function hideOn() { try { return localStorage.getItem(HIDE_KEY) === '1'; } catch (e) { return false; } }
  function setHide(on) { try { if (on) localStorage.setItem(HIDE_KEY, '1'); else localStorage.removeItem(HIDE_KEY); } catch (e) {} }

  function metaFor(line) {
    var parts = [];
    if (line.item.type === 'cartao') parts.push('Cartão');
    if (line.inst && line.inst.n > 1) parts.push('Parcela ' + line.inst.k + ' de ' + line.inst.n);
    if (line.item.card_name) parts.push('no ' + line.item.card_name);
    return parts.join(', ');
  }

  // cópia dos dados com a marca de (item, mês) ligada ou desligada (month = "AAAA-MM").
  // A marca nova leva a hora (settled_at) só para a tela: quem grava a hora de verdade é o banco, e ela vale na próxima carga.
  function hasMark(data, itemId, month) {
    return (data.settled || []).some(function (s) { return s.item_id === itemId && String(s.month).slice(0, 7) === month; });
  }
  function withMark(data, itemId, month, on) {
    var rest = (data.settled || []).filter(function (s) { return !(s.item_id === itemId && String(s.month).slice(0, 7) === month); });
    return Object.assign({}, data, { settled: on ? rest.concat([{ item_id: itemId, month: E.toDbDate(month), settled_at: App.data.markTime(data) }]) : rest });
  }

  // Redesenha a tela logo depois do toque: dá tempo de a chavinha deslizar antes de a lista mudar.
  var timer = null;
  function soon() {
    if (timer) return;
    timer = setTimeout(function () {
      timer = null;
      if (App.state.tab === 'mes' && App.state.data) App.render(true);
    }, 160);
  }

  // Marca ou desmarca "pago/recebido". A tela muda na hora; se a internet falhar, volta ao que era e avisa.
  // Devolve false se já tem um pedido dessa linha em andamento (o toque é ignorado).
  function toggle(item, month, on) {
    var st = App.state, key = item.id + '|' + month;
    if (pending[key] || !st.data) return false;
    pending[key] = true;
    st.data = withMark(st.data, item.id, month, on);
    st.refocus = key; soon();
    App.data.setSettled(item.id, E.toDbDate(month), on).then(function (r) {
      delete pending[key];
      if (!st.user || !st.data) return;                                  // a pessoa saiu da conta enquanto isso
      if (!r.ok) {                                                       // desfaz só esta linha (outras podem estar em andamento)
        st.data = withMark(st.data, item.id, month, !on); st.refocus = key; soon();
        d.toast(r.error, 'erro');
      } else if (hasMark(st.data, item.id, month) !== on) {              // uma atualização antiga chegou no meio do caminho
        st.data = withMark(st.data, item.id, month, on); soon();
      }
      App.data.patchCache(st.user.id, st.data);
    });
    return true;
  }

  // ctx = { can: mostra a chavinha, cells: só mostra o "visto" (leitor), hide: esconde o que já foi marcado }
  function row(line, month, ctx) {
    var it = line.item, meta = metaFor(line), real = line.source === 'real';
    var verbo = it.kind === 'entrada' ? 'recebido' : 'pago';
    // Sem aria-label: o nome acessível vem do texto que se vê (mais "vence dia" e "R$"
    // escondidos), então quem usa comando de voz pode dizer o que está lendo na tela.
    var btn = h('button', { 'class': 'linha', type: 'button', on: { click: function () { App.sheets.openLaunch(it.id, month); } } },
      h('span', { 'class': 'dia' }, it.due_day ? [h('span', { 'class': 'sr', text: 'vence dia ' }), String(it.due_day)] : null),
      h('span', { 'class': 'nome' }, h('span', { 'class': 'nome-txt', text: it.name }), meta ? h('span', { 'class': 'meta', text: meta }) : null),
      h('span', { 'class': 'valor' + (real ? ' real' : '') }, h('span', { 'class': 'sr', text: 'R$ ' }), F.money(line.cents, { bare: true }),
        real ? h('span', { 'class': 'sr', text: ', valor lançado' }) : null,
        line.settled ? h('span', { 'class': 'sr', text: ', ' + verbo }) : null));
    var cell = null;
    if (ctx.can) {
      var sw = d.chave({
        label: (it.kind === 'entrada' ? 'Recebido: ' : 'Pago: ') + it.name, checked: line.settled, data: it.id + '|' + month,
        onChange: function (on) { if (!toggle(it, month, on)) sw.set(!on); }
      });
      cell = h('div', { 'class': 'baixa-cel' }, sw.el);
    } else if (ctx.cells) {
      cell = h('div', { 'class': 'baixa-cel' }, line.settled ? h('span', { 'class': 'baixa-ok' }, d.icon('check', 'p')) : null);
    }
    return h('li', { 'class': line.settled ? 'paga' : null }, btn, cell);
  }

  function section(title, kind, lines, total, month, emptyText, ctx, baixa) {
    var shown = ctx.hide ? lines.filter(function (l) { return !l.settled; }) : lines;
    var ul = h('ul', { 'class': 'livro' + (ctx.can || ctx.cells ? ' com-baixa' : '') });
    shown.forEach(function (l) { ul.appendChild(row(l, month, ctx)); });
    var vazio = lines.length && !shown.length ? (kind === 'entrada' ? 'Tudo recebido neste mês.' : 'Tudo pago neste mês.') : emptyText;
    var cab = null;
    if (lines.length && (ctx.can || ctx.cells)) {
      cab = h('div', { 'class': 'baixa-cab' },
        h('span', { text: baixa.feitas ? baixa.feitas + ' de ' + baixa.n + (kind === 'entrada' ? ' recebidas' : ' pagas') : '' }),
        ctx.can ? h('span', { 'class': 'rot', 'aria-hidden': 'true', text: kind === 'entrada' ? 'recebido' : 'pago' }) : null);
    }
    return h('section', { 'aria-label': title },
      h('div', { 'class': 'secao' }, h('h2', { text: title }), h('span', { 'class': 'total', text: F.money(total) })),
      cab,
      shown.length ? ul : h('p', { 'class': 'vazio', text: vazio }));
  }

  // ── conta corrente: a sobra do mês anterior ─────────────────────────────
  // Aparece em duas partes: uma linha no resumo ("Veio de outubro") e a linha do próprio item, que se toca
  // para corrigir com o saldo real do banco. Fica FORA de "Entradas" e do "Resultado do mês": o saldo
  // acumulado já carrega essa sobra, e somar de novo a contaria duas vezes.
  function carrySummary(c) {
    return h('div', { 'class': 'ex-linha ex-veio' },
      h('span', { text: 'Veio de ' + F.monthName(c.prev) + (c.real ? ' (corrigido)' : '') }),
      h('span', { 'class': 'v' + (c.cents < 0 ? ' neg-txt' : ''), text: F.money(c.cents) }));
  }
  // No mês em que vale o saldo lido da 99Pay (c.live) a linha mostra esse saldo e o toque faz uma leitura nova:
  // digitar um valor aqui não adiantaria, porque neste mês o saldo vem do banco.
  function carrySection(c, month, info) {
    var it = c.item;
    var meta = c.live ? 'Saldo lido da 99Pay' + (info && info.old ? ' (desatualizado)' : '') + '. Toque para ler de novo'
      : c.real ? 'Saldo real que você lançou. O previsto era ' + F.money(c.auto) : 'Sobra de ' + F.monthName(c.prev) + ', automática';
    var open = c.live ? function () { App.saldo99Read('manual'); } : function () { App.sheets.openLaunch(it.id, month); };
    var btn = h('button', { 'class': 'linha', type: 'button', on: { click: open } },
      h('span', { 'class': 'dia' }),
      h('span', { 'class': 'nome' }, h('span', { 'class': 'nome-txt', text: it.name }), h('span', { 'class': 'meta', text: meta })),
      h('span', { 'class': 'valor' + (c.real ? ' real' : '') + (c.cents < 0 ? ' neg-txt' : '') }, h('span', { 'class': 'sr', text: 'R$ ' }), F.money(c.cents, { bare: true }),
        c.real ? h('span', { 'class': 'sr', text: ', valor lançado' }) : null));
    return h('section', { 'aria-label': 'Conta corrente' },
      h('div', { 'class': 'secao' }, h('h2', { text: 'Conta corrente' }), h('span', { 'class': 'total', text: F.money(c.cents) })),
      h('ul', { 'class': 'livro' }, h('li', null, btn)));
  }

  // ── resumo do mês com o saldo lido da 99Pay ─────────────────────────────
  // No mês atual, para o admin, com a leitura valendo (o motor devolve v.live): em vez de somar tudo o que já foi
  // pago, o resumo parte do saldo que o banco informou e só considera o que ainda falta:
  //   sobra prevista no fim do mês = saldo lido + o que falta receber − o que falta pagar.
  // O que já foi pago ou recebido (até a hora da leitura) já está dentro do saldo lido e não é contado de novo.
  function itens(n) { return n ? ' · ' + n + (n === 1 ? ' item' : ' itens') : ''; }
  function lateText(L) {
    var t = L.tarde, parts = [];
    if (t.nSaidas) parts.push(t.nSaidas + (t.nSaidas === 1 ? ' pagamento' : ' pagamentos') + ' (' + F.money(t.saidas) + ')');
    if (t.nEntradas) parts.push(t.nEntradas + (t.nEntradas === 1 ? ' recebimento' : ' recebimentos') + ' (' + F.money(t.entradas) + ')');
    return parts.length ? 'Marcado depois dessa leitura: ' + parts.join(' e ') + '. Segue em "A pagar" / "A receber" até o banco atualizar o saldo; depois disso a sobra não muda.' : '';
  }
  function liveExtrato(L, info, chip, saldoCls, month) {
    var late = lateText(L);
    return h('section', { 'class': 'extrato', 'aria-label': 'Resumo de ' + F.monthLong(month) },
      h('div', { 'class': 'ex-linha ex-veio' },
        h('span', { text: 'Saldo na 99Pay' }),
        h('span', { 'class': 'v' + (L.cents < 0 ? ' neg-txt' : ''), text: F.money(L.cents) })),
      h('div', { 'class': 'ex-falta' }, h('span', { text: (info.old ? 'Desatualizado: dado de ' : 'dado de ') + info.when + ' (' + info.ago + ')' })),
      h('div', { 'class': 'ex-linha' }, h('span', { text: 'A receber' + itens(L.nReceber) }), h('span', { 'class': 'v', text: F.money(L.receber) })),
      h('div', { 'class': 'ex-linha' }, h('span', { text: 'A pagar' + itens(L.nPagar) }), h('span', { 'class': 'v', text: F.money(L.pagar) })),
      h('div', { 'class': 'ex-saldo' },
        h('span', { 'class': 'rot', text: 'Sobra prevista no fim do mês' }),
        h('span', { 'class': 'v' + saldoCls, text: F.money(L.sobra) })),
      chip,
      info.old ? h('p', { 'class': 'ajuda', text: 'O dado da 99Pay tem mais de 30 horas, então a sobra pode estar defasada. Toque em "Ler agora" mais abaixo.' }) : null,
      late ? h('p', { 'class': 'ajuda', text: late }) : null);
  }
  // Quando foi o dado da 99Pay que está valendo (L.asOf é o instante, em milissegundos) e se já está velho.
  function liveInfo(L, now) {
    var iso = new Date(L.asOf).toISOString(), S = App.state.saldo99;
    var sum = S ? App.data.saldo99Summary(S.rows, now) : null;
    return { when: F.whenShort(iso), ago: F.agoText(iso, now), old: !!(sum && sum.old) };
  }

  // ── saldo na 99Pay: só leitura, só o admin, só no mês atual ─────────────
  // O valor vem da função "saldo-99pay" (que lê o MeuPluggy). O cartão mostra a leitura e o botão "Ler agora"; nunca soma
  // nada por conta própria: quem usa o saldo lido nas contas do mês é o motor (engine.js), e só quando o resumo acima
  // mostra "Saldo na 99Pay" (v.live). Fora disso o valor é só informação, para conferir com o app da 99Pay.
  // O cartão só existe depois que o app confirmou que o banco tem a tabela (App.state.saldo99.installed === true).
  var MEUPLUGGY = 'https://meu.pluggy.ai/';
  function saldo99Visible() {
    var S = App.state.saldo99;
    return !!(S && S.installed === true && App.isAdmin() && App.state.month === F.currentMonth());
  }
  // O que o cartão diz sobre o uso do saldo lido: está valendo nas contas do mês, ou por que ainda não está.
  function liveNote() {
    var data = App.state.data, idx = App.index();
    if (E.isLive(idx, App.state.month)) return 'Este saldo é o ponto de partida das contas do mês: sobra prevista = saldo lido + o que falta receber − o que falta pagar. Marque como pago o que você pagar.';
    if (data && data.settledOk !== false && data.settledAtOk !== true) return 'Só leitura por enquanto: para este saldo entrar nas contas, falta rodar o arquivo 03_marcas_com_hora.sql no Supabase.';
    if (!data || !data.items.some(E.isCarryItem)) return 'Só leitura por enquanto: para este saldo entrar nas contas, ligue "Puxar a sobra do mês anterior" no item da 99Pay (toque nele, em Mais opções).';
    return 'Só leitura por enquanto: o saldo lido entra nas contas quando houver uma leitura boa deste mês.';
  }
  function saldo99Fill(sec) {
    var S = App.state.saldo99, D = App.data, now = Date.now(), sum = D.saldo99Summary(S.rows, now);
    var head = sec.querySelector('.secao'), body = sec.querySelector('.s99-corpo'), st = sec.querySelector('.s99-status');
    d.clear(head); d.clear(body);
    head.appendChild(h('h2', { text: 'Saldo na 99Pay' }));
    head.appendChild(h('span', { 'class': 'total' + (sum.has && sum.cents < 0 ? ' neg-txt' : ''), text: sum.has ? F.money(sum.cents) : '—' }));

    var lendo = !!S.loading;
    if (sum.has) {
      var quando = F.whenShort(sum.dataAt) + ' (' + F.agoText(sum.dataAt, now) + ')';
      body.appendChild(sum.old
        ? h('span', { 'class': 'estado low' }, d.statusIcon('low'), 'Desatualizado: dado de ' + quando)
        : h('span', { 'class': 'estado ok' }, d.statusIcon('ok'), 'Dado de ' + quando));
      body.appendChild(h('p', { 'class': 'ajuda', text: 'Lido ' + F.agoText(sum.readAt, now) + ' (' + F.whenShort(sum.readAt) + ')' }));
    } else {
      body.appendChild(h('p', { 'class': 'ajuda', text: lendo || sum.pending ? 'Lendo o saldo…' : 'Ainda não li o saldo da 99Pay.' }));
    }

    // falha: a desta sessão (já em português) ou a da última tentativa guardada no banco. O último saldo bom continua na tela.
    var fail = S.err || (sum.fail ? { text: D.saldo99Text(sum.fail.code), itemStatus: sum.fail.itemStatus } : null);
    if (fail && !lendo) body.appendChild(h('div', { 'class': 'aviso' }, h('b', { text: 'A última leitura falhou. ' }), fail.text, sum.has ? ' Mostrando o último saldo lido com sucesso.' : ''));
    var hint = D.saldo99Hint(fail ? fail.itemStatus : sum.itemStatus);
    if (hint) body.appendChild(h('p', { 'class': 'ajuda', text: hint }));

    // acompanhamento depois de "Abrir MeuPluggy" (a lógica é do app.js; aqui só se mostra): enquanto confere, o texto de
    // progresso ocupa a linha de status e aparece o botão de parar
    var seg = S.follow && S.follow.on ? S.follow : null;
    body.appendChild(h('div', { 'class': 's99-botoes' },
      h('button', { 'class': 'btn p', type: 'button', 'data-s99': 'ler', 'aria-disabled': lendo ? 'true' : null, on: { click: function () { App.saldo99Read('manual'); } } },
        d.icon('refresh', 'p'), lendo ? 'Lendo…' : 'Ler agora'),
      h('a', { 'class': 'btn p', href: MEUPLUGGY, target: '_blank', rel: 'noopener noreferrer', 'data-s99': 'abrir', on: { click: function () { App.saldo99Follow(); } } },
        'Abrir MeuPluggy', h('span', { 'class': 'sr', text: ' (abre no navegador)' })),
      seg ? h('button', { 'class': 'btn p', type: 'button', 'data-s99': 'parar', on: { click: function () { App.saldo99FollowStop(); } } }, 'Parar de conferir') : null));
    body.appendChild(h('p', { 'class': 'ajuda', text: liveNote() + ' Se não bater com o app da 99Pay, toque em Abrir MeuPluggy e use Atualizar lá. Quando você voltar para cá, o app confere sozinho, de 30 em 30 segundos, e mostra o saldo novo assim que o MeuPluggy terminar. Se passar de uns 3 minutos, toque em Ler agora mais tarde.' }));

    // linha de status: é sempre o MESMO elemento (região de aviso), para o leitor de tela anunciar cada mudança
    st.textContent = seg ? seg.text : (lendo ? 'Lendo o saldo…' : (S.msg ? S.msg.text : ''));
    st.className = 'ajuda s99-status' + (!seg && !lendo && S.msg && S.msg.erro ? ' erro' : '');
  }
  function saldo99Card() {
    if (!saldo99Visible()) return null;
    var sec = h('section', { 'aria-label': 'Saldo na 99Pay', 'data-saldo99': '1' },
      h('div', { 'class': 'secao' }), h('div', { 'class': 's99-corpo' }), h('p', { 'class': 'ajuda s99-status', role: 'status' }));
    saldo99Fill(sec);
    return sec;
  }
  // Redesenha só o cartão que já está na tela (a lista não pula). Se ele devia aparecer e ainda não está, redesenha a aba.
  function saldo99Refresh() {
    var sec = document.querySelector('[data-saldo99]');
    if (!sec) { if (App.state.tab === 'mes' && saldo99Visible()) App.render(true); return; }
    if (!saldo99Visible()) { sec.parentNode.removeChild(sec); return; }
    var foco = sec.contains(document.activeElement) ? document.activeElement.getAttribute('data-s99') : null;
    saldo99Fill(sec);
    if (foco === 'ler' || foco === 'abrir' || foco === 'parar') {
      // o botão "Parar de conferir" some quando o acompanhamento acaba: o foco vai para "Ler agora", não se perde
      var el = sec.querySelector('[data-s99="' + foco + '"]') || (foco === 'parar' ? sec.querySelector('[data-s99="ler"]') : null);
      if (el) { try { el.focus({ preventScroll: true }); } catch (e) {} }
    }
  }

  // Sob "Entradas"/"Saídas" do resumo: o que ainda falta (só aparece depois da primeira marca)
  function faltaLine(b, kind) {
    if (!b.feitas) return null;
    if (b.feitas === b.n) return h('div', { 'class': 'ex-falta feito' }, d.icon('check', 'p'), h('span', { text: kind === 'entrada' ? 'tudo recebido' : 'tudo pago' }));
    return h('div', { 'class': 'ex-falta' }, h('span', { text: kind === 'entrada' ? 'falta receber' : 'falta pagar' }), h('span', { 'class': 'v', text: F.money(b.falta) }));
  }

  function render(main) {
    var st = App.state, idx = App.index(), settings = st.data.settings, month = st.month;
    var v = E.monthView(idx, month), minC = E.minCents(settings);
    var tl = E.timeline(idx, settings, month, 1)[0], saldo = tl.saldo, stt = E.statusOf(saldo, minC);
    var cur = F.currentMonth();
    var ready = st.data.settledOk !== false;                       // o banco já tem a tabela de marcas?
    var marcadas = v.baixa.entradas.feitas + v.baixa.saidas.feitas;
    var ctx = { can: App.can() && ready, cells: !(App.can() && ready) && marcadas > 0 };
    ctx.hide = marcadas > 0 && hideOn();

    // navegação de mês
    main.appendChild(h('div', { 'class': 'mes-nav' },
      h('button', { 'class': 'icon-btn', type: 'button', 'aria-label': 'Mês anterior', on: { click: function () { App.go('mes', { month: E.addMonths(month, -1) }); } } }, d.icon('left')),
      h('button', {
        'class': 'mes-titulo', type: 'button', 'aria-label': F.monthName(month) + ' ' + month.slice(0, 4) + ', escolher outro mês',
        on: { click: function () { d.pickMonth({ value: month, title: 'Ir para o mês' }).then(function (m) { if (m) App.go('mes', { month: m }); }); } }
      }, F.monthName(month) + ' ', h('span', { 'class': 'ano', text: month.slice(0, 4) })),
      h('button', { 'class': 'icon-btn', type: 'button', 'aria-label': 'Próximo mês', on: { click: function () { App.go('mes', { month: E.addMonths(month, 1) }); } } }, d.icon('right'))));
    main.appendChild(h('div', { 'class': 'mes-sub' }, month === cur ? 'Mês atual'
      : h('button', { type: 'button', text: 'Voltar para ' + F.monthShort(cur), on: { click: function () { App.go('mes', { month: cur }); } } })));

    // banco sem a tabela de marcas (esquema antigo): o app funciona, só sem a chavinha
    if (App.can() && !ready) {
      main.appendChild(h('div', { 'class': 'aviso info' }, h('b', { text: 'Pago/Recebido ainda não está ligado. ' }),
        'No Supabase, rode o arquivo 01_schema.sql de novo (é seguro: não apaga nada) e toque em atualizar.'));
    }

    // resumo (estilo extrato)
    var saldoCls = stt === 'neg' ? ' neg-txt' : stt === 'low' ? ' low-txt' : '';
    var chip;
    if (stt === null) chip = h('span', { 'class': 'estado nulo' }, d.icon('calendar', 'p'), 'O saldo acumulado começa em ' + F.monthShort(settings.balance_start_month));
    else if (stt === 'ok') chip = h('span', { 'class': 'estado ok' }, d.statusIcon('ok'), 'Acima do mínimo de ' + F.money(minC));
    else if (stt === 'low') chip = h('span', { 'class': 'estado low' }, d.statusIcon('low'), 'Abaixo do mínimo de ' + F.money(minC));
    else chip = h('span', { 'class': 'estado neg' }, d.statusIcon('neg'), 'Saldo negativo');
    var live = v.live, info = live ? liveInfo(live, Date.now()) : null;
    if (live) main.appendChild(liveExtrato(live, info, chip, saldoCls, month));
    else main.appendChild(h('section', { 'class': 'extrato', 'aria-label': 'Resumo de ' + F.monthLong(month) },
      v.carry ? carrySummary(v.carry) : null,
      h('div', { 'class': 'ex-linha' }, h('span', { text: 'Entradas' }), h('span', { 'class': 'v', text: F.money(v.totalEntradas) })),
      faltaLine(v.baixa.entradas, 'entrada'),
      h('div', { 'class': 'ex-linha' }, h('span', { text: 'Saídas' }), h('span', { 'class': 'v', text: F.money(v.totalSaidas) })),
      faltaLine(v.baixa.saidas, 'saida'),
      h('div', { 'class': 'ex-linha ex-res' }, h('span', { text: 'Resultado do mês' }), h('span', { 'class': 'v' + (v.resultado < 0 ? ' neg-txt' : ''), text: F.money(v.resultado, { sign: true }) })),
      h('div', { 'class': 'ex-saldo' },
        h('span', { 'class': 'rot', text: 'Saldo acumulado no fim do mês' }),
        h('span', { 'class': 'v' + saldoCls, text: saldo == null ? '—' : F.money(saldo) })),
      chip));
    main.appendChild(h('p', { 'class': 'chave-cores' }, h('b', { 'class': 'az', text: 'Azul em negrito' }), ': valor que você lançou. Normal: valor que repete todo mês.'));

    // esconder o que já foi pago/recebido (como apagar a célula na planilha; só neste aparelho)
    if (marcadas > 0) {
      var escondidas = ctx.hide ? marcadas : 0;
      var hsw = d.chave({
        label: 'Esconder pagos e recebidos', checked: ctx.hide, data: 'esconder',
        onChange: function (on) { setHide(on); st.refocus = 'esconder'; soon(); }
      });
      main.appendChild(h('div', { 'class': 'filtro-baixa' },
        h('span', { on: { click: function () { hsw.el.click(); } } }, 'Esconder pagos e recebidos', escondidas ? h('span', { 'class': 'qtd', text: ' (' + escondidas + ')' }) : null),
        hsw.el));
    }

    // listas
    if (v.carry) main.appendChild(carrySection(v.carry, month, info));
    try { var s99 = saldo99Card(); if (s99) main.appendChild(s99); }   // um defeito neste cartão nunca derruba a aba
    catch (e) { if (window.console) console.error(e); }
    main.appendChild(section('Saídas', 'saida', v.saidas, v.totalSaidas, month, 'Nenhuma saída neste mês.', ctx, v.baixa.saidas));
    main.appendChild(section('Entradas', 'entrada', v.entradas, v.totalEntradas, month, 'Nenhuma entrada neste mês.', ctx, v.baixa.entradas));

    // itens sem valor neste mês (só quem pode editar)
    if (App.can()) {
      var cand = v.vazias.saidas.concat(v.vazias.entradas);
      if (cand.length) {
        var chips = h('div', { 'class': 'chips' });
        cand.forEach(function (l) {
          chips.appendChild(h('button', {
            'class': 'chip', type: 'button', 'aria-label': 'Lançar valor de ' + l.item.name,
            on: { click: function () { App.sheets.openLaunch(l.item.id, month); } }
          }, d.icon('plus', 'p'), l.item.name));
        });
        main.appendChild(h('section', { 'aria-label': 'Itens sem valor neste mês' },
          h('div', { 'class': 'secao' }, h('h2', { text: 'Sem valor neste mês' })),
          h('p', { 'class': 'sub-titulo', style: 'padding-bottom:0;font-weight:400', text: 'Toque para lançar o valor.' }),
          chips));
      }
      App.setFab({ label: 'Novo item', icon: 'plus', on: function () { App.sheets.openNew('conta', month); } });
    }

    // depois de marcar, o foco volta para a mesma chavinha (a tela é redesenhada a cada marca)
    if (st.refocus) {
      var want = st.refocus; st.refocus = null;
      var els = main.querySelectorAll('[data-baixa]');
      for (var i = 0; i < els.length; i++) {
        if (els[i].getAttribute('data-baixa') === want) { try { els[i].focus({ preventScroll: true }); } catch (e) {} break; }
      }
    }
  }

  App.views.mes = { render: render, saldo99Refresh: saldo99Refresh };
})(window.App = window.App || {});
