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
  function withMark(data, itemId, month, on, atIso) {
    var rest = (data.settled || []).filter(function (s) { return !(s.item_id === itemId && String(s.month).slice(0, 7) === month); });
    return Object.assign({}, data, { settled: on ? rest.concat([{ item_id: itemId, month: E.toDbDate(month), settled_at: atIso || App.data.markTime(data) }]) : rest });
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
  // No mês da leitura da 99Pay, ao MARCAR, o app não sabe se o valor já está dentro do saldo lido (a pessoa pode ter recebido
  // ou pago ANTES da leitura e só marcado depois): sem perguntar, o valor entraria duas vezes na sobra até a próxima leitura.
  // Por isso pergunta (só nesse caso). "Sim" grava a marca na hora da leitura (conta como já estando no saldo); "Ainda não"
  // grava como sempre (hora do toque). Fechar a pergunta não marca nada (revert desfaz a chavinha).
  function inclusaoAsOf(item, month) {
    var st = App.state;
    if (!st.data || item.carry_over === true) return null;
    var idx = App.index(), lv = E.liveOf(idx);
    if (!lv || E.mi(month) < E.mi(lv.month) || typeof lv.asOf !== 'number' || !isFinite(lv.asOf)) return null;
    if (E.amountAt(idx, item, E.mi(month)).cents === 0) return null;
    return lv.asOf;
  }
  function perguntaInclusao(item, month, asOf) {
    return new Promise(function (resolve) {
      var done = false, rec, verbo = item.kind === 'entrada' ? 'recebeu' : 'pagou';
      function fim(v) { if (done) return; done = true; resolve(v); if (rec) rec.close(); }
      var nao = h('button', { 'class': 'btn', type: 'button', text: 'Ainda não está', on: { click: function () { fim('nao'); } } });
      var sim = h('button', { 'class': 'btn primario', type: 'button', text: 'Sim, já está no saldo', on: { click: function () { fim('sim'); } } });
      rec = d.openSheet({
        title: 'O saldo da 99Pay já tem este valor?', focus: 'none', footer: [nao, sim],
        body: h('p', { style: 'font-size:17px', text: F.nb(item.name + (App.saldoDigitado() ? ': o saldo foi digitado ' : ': o saldo foi lido ') + F.whenShort(new Date(asOf).toISOString()) + '. Se você já ' + verbo + ' antes dessa hora, ele já está no saldo e o app não deve contar de novo. Se foi depois, toque em "Ainda não está".') }),
        onClose: function () { if (!done) { done = true; resolve(null); } }
      });
    });
  }
  function toggle(item, month, on, revert) {
    var st = App.state, key = item.id + '|' + month;
    if (pending[key] || !st.data) return false;
    var asOf = on ? inclusaoAsOf(item, month) : null;
    if (asOf === null) { commitMark(item, month, on, null); return true; }
    pending[key] = true;
    perguntaInclusao(item, month, asOf).then(function (a) {
      delete pending[key];
      if (a === null) { if (revert) revert(); return; }
      if (!st.user || !st.data) return;
      commitMark(item, month, on, a === 'sim' ? new Date(asOf).toISOString() : null);
    });
    return true;
  }
  function commitMark(item, month, on, atIso) {
    var st = App.state, key = item.id + '|' + month;
    if (pending[key]) return;
    pending[key] = true;
    st.data = withMark(st.data, item.id, month, on, atIso);
    st.refocus = key; soon();
    App.data.setSettled(item.id, E.toDbDate(month), on, atIso).then(function (r) {
      delete pending[key];
      if (!st.user || !st.data) return;                                  // a pessoa saiu da conta enquanto isso
      if (!r.ok) {                                                       // desfaz só esta linha (outras podem estar em andamento)
        st.data = withMark(st.data, item.id, month, !on); st.refocus = key; soon();
        d.toast(r.error, 'erro');
      } else if (hasMark(st.data, item.id, month) !== on) {              // uma atualização antiga chegou no meio do caminho
        st.data = withMark(st.data, item.id, month, on, atIso); soon();
      }
      App.data.patchCache(st.user.id, st.data);
    });
  }

  // ctx = { can: mostra a chavinha, cells: só mostra o "visto" (leitor), hide: esconde o que já foi marcado }
  function row(line, month, ctx) {
    var it = line.item, meta = metaFor(line), real = line.source === 'real';
    var verbo = it.kind === 'entrada' ? 'recebido' : 'pago';
    // Sem aria-label: o nome acessível vem do texto que se vê (mais "vence dia" e "R$"
    // escondidos), então quem usa comando de voz pode dizer o que está lendo na tela.
    var btn = h('button', { 'class': 'linha' + (it.kind === 'entrada' ? ' ent' : ''), type: 'button', on: { click: function () { App.sheets.openLaunch(it.id, month); } } },
      h('span', { 'class': 'dia' }, it.due_day ? [h('span', { 'class': 'sr', text: 'vence dia ' }), String(it.due_day)] : null),
      h('span', { 'class': 'nome' }, h('span', { 'class': 'nome-txt', text: it.name }), meta ? h('span', { 'class': 'meta', text: meta }) : null),
      h('span', { 'class': 'valor' + (real ? ' real' : '') }, h('span', { 'class': 'sr', text: 'R$ ' }), F.money(line.cents, { bare: true }),
        real ? h('span', { 'class': 'sr', text: ', valor lançado' }) : null,
        line.settled ? h('span', { 'class': 'sr', text: ', ' + verbo }) : null));
    var cell = null;
    if (ctx.can) {
      var sw = d.chave({
        label: (it.kind === 'entrada' ? 'Recebido: ' : 'Pago: ') + it.name, checked: line.settled, data: it.id + '|' + month,
        onChange: function (on) { if (!toggle(it, month, on, function () { sw.set(!on); })) sw.set(!on); }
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
    var it = c.item, digitado = c.live && App.saldoDigitado();
    var meta = c.live && digitado ? 'Saldo da 99Pay digitado por você. Para mudar, use a chave abaixo.' : c.live ? 'Saldo lido da 99Pay' + (info && info.old ? ' (desatualizado)' : '') + '. Toque para ler de novo'
      : c.real ? 'Saldo real que você lançou. O previsto era ' + F.money(c.auto) : 'Sobra de ' + F.monthName(c.prev) + ', automática';
    var open = c.live ? function () { App.saldo99Read('manual'); } : function () { App.sheets.openLaunch(it.id, month); };
    if (digitado && c.live) open = function () { var el = document.querySelector('[data-saldo99]'); if (el) el.scrollIntoView(); };
    var btn = h('button', { 'class': 'linha ent', type: 'button', on: { click: open } },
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
    var late = lateText(L), digitado = App.saldoDigitado();
    return h('section', { 'class': 'extrato', 'aria-label': 'Resumo de ' + F.monthLong(month) },
      h('div', { 'class': 'ex-linha ex-veio' },
        h('span', { text: digitado ? 'Saldo na 99Pay (digitado)' : 'Saldo na 99Pay' }),
        h('span', { 'class': 'v' + (L.cents < 0 ? ' neg-txt' : ''), text: F.money(L.cents) })),
      h('div', { 'class': 'ex-falta' }, h('span', { text: (digitado ? 'digitado em ' : info.old ? 'Desatualizado: dado de ' : 'dado de ') + info.when + ' (' + info.ago + ')' })),
      h('div', { 'class': 'ex-linha' }, h('span', { text: 'A receber' + itens(L.nReceber) }), h('span', { 'class': 'v', text: F.money(L.receber) })),
      h('div', { 'class': 'ex-linha' }, h('span', { text: 'A pagar' + itens(L.nPagar) }), h('span', { 'class': 'v', text: F.money(L.pagar) })),
      h('div', { 'class': 'ex-saldo' },
        h('span', { 'class': 'rot', text: 'Sobra prevista no fim do mês' }),
        h('span', { 'class': 'v' + saldoCls, text: F.money(L.sobra) })),
      chip,
      info.old && !digitado ? h('p', { 'class': 'ajuda', text: 'O dado da 99Pay tem mais de 30 horas, então a sobra pode estar defasada. Toque em "Ler agora" mais abaixo.' }) : null,
      late ? h('p', { 'class': 'ajuda', text: late }) : null);
  }
  // Quando foi o dado da 99Pay que está valendo (L.asOf é o instante, em milissegundos) e se já está velho.
  function liveInfo(L, now) {
    var iso = new Date(L.asOf).toISOString(), S = App.state.saldo99;
    var sum = S ? App.data.saldo99Summary(S.rows, now) : null;
    return { when: F.whenShort(iso), ago: F.agoText(iso, now), old: !App.saldoDigitado() && !!(sum && sum.old) };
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
  // Chave "Digitar o saldo": ligada, aparece o campo; desligada, vale a leitura da Pluggy.
  function manualBox(man, body) {
    var S = App.state.saldo99, on = man.on || !!S.editOn;
    body.appendChild(d.chaveRow('Digitar o saldo', on, function (v) {
      if (!v && man.on) return void App.saldo99Manual(false);
      S.editOn = v; S.draft = null; S.msg = null;
      saldo99Refresh();
    }).el);
    if (!on) return;
    var val = d.moneyInput(man.cents, { 'aria-label': 'Saldo da 99Pay agora', 'data-s99': 'valor' });
    if (S.draft != null) val.value = S.draft;
    val.addEventListener('input', function () { S.draft = val.value; });
    var err = h('p', { 'class': 'erro-txt', role: 'alert', hidden: true });
    body.appendChild(d.field('Saldo da 99Pay agora', val, 'Digite o que o app da 99Pay mostra neste momento.'));
    body.appendChild(err);
    body.appendChild(h('button', { 'class': 'btn primario', type: 'button', 'data-s99': 'salvar', 'aria-disabled': S.saving ? 'true' : null, on: { click: function () {
      var cents = F.parseMoney(val.value.trim());
      if (val.value.trim() === '' || isNaN(cents)) { err.textContent = 'Digite o valor assim: 1.234,56'; err.hidden = false; return; }
      App.saldo99Manual(true, cents);
    } } }, S.saving ? 'Salvando…' : 'Salvar saldo'));
  }
  function saldo99Fill(sec) {
    var S = App.state.saldo99, D = App.data, now = Date.now(), sum = D.saldo99Summary(S.rows, now);
    var head = sec.querySelector('.secao'), body = sec.querySelector('.s99-corpo'), st = sec.querySelector('.s99-status');
    d.clear(head); d.clear(body);
    var man = D.saldoManual(App.state.data.settings, now);
    var total = man.on ? man.cents : sum.has ? sum.cents : null;
    head.appendChild(h('h2', { text: 'Saldo na 99Pay' }));
    head.appendChild(h('span', { 'class': 'total' + (total !== null && total < 0 ? ' neg-txt' : ''), text: total !== null ? F.money(total) : '—' }));
    if (man.installed) manualBox(man, body);
    if (man.on) {
      body.appendChild(man.real
        ? h('p', { 'class': 'aviso', text: 'Modo manual: valor digitado em ' + F.whenShort(man.at) + ' (' + F.agoText(man.at, now) + '). A Pluggy não é lida até você desligar a chave.' })
        : h('p', { 'class': 'aviso', text: 'O valor digitado é de outro mês e não entra nas contas. Digite o saldo de agora ou desligue a chave.' }));
      st.textContent = S.msg ? S.msg.text : '';
      st.className = 'ajuda s99-status' + (S.msg && S.msg.erro ? ' erro' : '');
      return;
    }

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

  // ── faturas dos cartões (Pluggy): só o admin, com o banco instalado ──────────
  // Mostra, no mês de pagamento que está na tela, as faturas que o MeuPluggy informou (Caixa, PicPay e Inter) e o que o app tem
  // lançado naquele mês. Quem lança SOZINHO (só mês vazio, fatura fechada) é o app.js; aqui ficam os botões, que só valem com o
  // toque da pessoa, e a escolha de qual item do orçamento é cada cartão. Nada aqui paga fatura: só lê e anota no orçamento.
  var FAT_BANCOS = { caixa: 'Caixa', picpay: 'PicPay', inter: 'Inter' };
  var fatBusy = {};   // lançamentos com pedido em andamento (um toque por vez em cada linha)
  function cardLabel(c) { return (FAT_BANCOS[c.banco] || c.banco) + (c.final ? ' final ' + c.final : '') + (c.nome ? ' · ' + c.nome : ''); }
  // Tudo o que o cartão precisa para decidir o que mostrar (null = o cartão não existe para esta pessoa agora).
  function faturasModel() {
    var S = App.state.pluggy, st = App.state;
    if (!S || S.installed !== true || !App.isAdmin() || !st.data) return null;
    var D = App.data, sum = App.pluggyInfo('faturas'), plan = App.faturasPlan(), month = st.month, atual = month === F.currentMonth();
    var rows = plan ? plan.rows.filter(function (r) { return r.month === month; }) : [];
    var soltos = plan ? plan.cards.filter(function (c) { return !c.item && c.lidas && c.faturas.some(function (b) { return b.month === month; }); }) : [];
    var falhas = sum.has ? sum.payload.bancos.filter(function (b) { return !b.ok; }) : [];
    // cartões lidos que ainda não têm item: sem a escolha (feita só aqui dentro) nunca entram faturas dele; por isso o cartão aparece
    // no mês atual mesmo sem fatura caindo nele
    var semLigar = plan ? plan.cards.filter(function (c) { return !c.item && c.lidas && soltos.indexOf(c) < 0; }) : [];
    var semLer = plan ? plan.cards.filter(function (c) { return !c.lidas; }) : [];
    var fail = S.err.faturas || (sum.fail ? { text: D.pluggyText(sum.fail.code, 0, 'faturas'), itemStatus: sum.fail.itemStatus } : null);
    var problema = atual && !!(fail || falhas.length || semLer.length || !sum.has);
    return { S: S, sum: sum, plan: plan, rows: rows, soltos: soltos, semLigar: semLigar, falhas: falhas, semLer: semLer, fail: fail, atual: atual, mostra: rows.length > 0 || soltos.length > 0 || problema || (atual && semLigar.length > 0) };
  }
  // Lança o valor da fatura no item, SÓ com o toque da pessoa. Troca de um valor que ela mesma lançou: pergunta antes.
  function launchBill(r) {
    var st = App.state, key = r.itemId + '|' + r.month;
    var item = st.data && st.data.items.filter(function (i) { return i.id === r.itemId; })[0];
    if (!item || !App.can() || fatBusy[key]) return;
    function go() {
      var ops;
      try { ops = E.planEdit(st.data, item, r.month, r.cents, 'mes'); } catch (e) { d.toast('Não consegui lançar este valor.', 'erro'); return; }
      fatBusy[key] = true; faturasRefresh();
      App.data.applyEdit(item.id, ops).then(function (res) {
        delete fatBusy[key];
        if (!res.ok) { d.toast(res.error, 'erro'); faturasRefresh(); return; }
        App.reload(true).then(function () { d.toast('Lançado: ' + item.name + ', ' + F.monthShort(r.month) + ', ' + F.money(r.cents) + '.'); });
      });
    }
    var cur = E.amountAt(App.index(), item, E.mi(r.month));
    if (cur.source === 'real' && cur.cents !== r.cents) {
      d.confirmBox({ title: 'Trocar o valor lançado?', text: F.nb(item.name + ' em ' + F.monthLong(r.month) + ' está com ' + F.money(cur.cents) + '. Trocar por ' + F.money(r.cents) + ', o valor da fatura que o banco informou?'), ok: 'Trocar' })
        .then(function (yes) { if (yes) go(); });
    } else go();
  }
  // O que a linha diz e o botão que oferece (só o toque da pessoa lança).
  function billNote(r) {
    var now = r.now, atual = now.source === 'real' ? 'valor lançado' : 'valor previsto';
    switch (r.action) {
      case 'igual': return { icon: 'check', text: 'Já está lançado neste mês.' };
      case 'preencher': return { text: 'Mês vazio.', btn: 'Lançar ' + F.money(r.cents) };
      case 'passado': return { text: 'Este mês já passou e está vazio no app.', btn: 'Lançar ' + F.money(r.cents) };
      case 'diferente': return { text: 'No app: ' + F.money(now.cents) + ' (' + atual + ').', btn: 'Usar ' + F.money(r.cents) };
      case 'aberta': return { icon: 'warn', text: 'Fatura ainda aberta: o valor pode mudar até ela fechar.' + (now.source !== 'vazio' ? ' No app: ' + F.money(now.cents) + ' (' + atual + ').' : ''), btn: 'Lançar mesmo assim' };
      case 'soma': return { text: r.n + ' faturas neste item, somadas.' + (now.source !== 'vazio' ? ' No app: ' + F.money(now.cents) + ' (' + atual + ').' : ''), btn: 'Lançar a soma ' + F.money(r.cents) };
      default: return { text: 'Nada a pagar neste mês.' };
    }
  }
  function faturasFill(sec) {
    var D = App.data, m = faturasModel(), now = Date.now();
    var head = sec.querySelector('.secao'), body = sec.querySelector('.fat-corpo'), st = sec.querySelector('.fat-status');
    d.clear(head); d.clear(body);
    var total = m.rows.reduce(function (a, r) { return a + (r.cents > 0 ? r.cents : 0); }, 0) + m.soltos.reduce(function (a, c) { return a + c.faturas.filter(function (b) { return b.month === App.state.month && b.total > 0; }).reduce(function (x, b) { return x + b.total; }, 0); }, 0);
    head.appendChild(h('h2', { text: 'Faturas dos cartões' }));
    head.appendChild(h('span', { 'class': 'total', text: total > 0 ? F.nb(F.money(total)) : '—' }));
    var lendo = !!m.S.loading.faturas, sum = m.sum;

    if (sum.has) {
      var quando = F.whenShort(sum.dataAt) + ' (' + F.agoText(sum.dataAt, now) + ')';
      body.appendChild(sum.old
        ? h('span', { 'class': 'estado low' }, d.statusIcon('low'), 'Desatualizado: dado de ' + quando)
        : h('span', { 'class': 'estado ok' }, d.statusIcon('ok'), 'Dado de ' + quando));
    } else {
      body.appendChild(h('p', { 'class': 'ajuda', text: lendo || sum.pending ? 'Lendo as faturas…' : sum.bad ? 'O que está guardado não tem o formato esperado. Veja se o app e a função de leitura são da mesma versão.' : 'Ainda não li as faturas dos cartões.' }));
    }
    if (m.fail && !lendo) body.appendChild(h('div', { 'class': 'aviso' }, h('b', { text: 'A última leitura falhou. ' }), m.fail.text, sum.has ? ' Mostrando a última leitura boa.' : ''));
    m.falhas.forEach(function (b) {
      body.appendChild(h('div', { 'class': 'aviso' }, h('b', { text: (FAT_BANCOS[b.banco] || b.banco) + ': não consegui ler. ' }), D.pluggyText(b.erro, 0, b.banco)));
    });
    m.semLer.forEach(function (c) {
      body.appendChild(h('div', { 'class': 'aviso' }, h('b', { text: cardLabel(c) + ': ' }), 'não vieram as faturas deste cartão. Nada foi lançado por ele.'));
    });
    var hint = D.pluggyHint(m.fail ? m.fail.itemStatus : sum.itemStatus);
    if (hint) body.appendChild(h('p', { 'class': 'ajuda', text: hint }));

    var can = App.can();
    if (m.rows.length) {
      var ul = h('ul', { 'class': 'livro' });
      m.rows.forEach(function (r) {
        var nt = billNote(r), key = r.itemId + '|' + r.month, ocupado = !!fatBusy[key];
        var cartoes = m.plan.cards.filter(function (c) { return r.cartoes.indexOf(c.key) >= 0; });
        var meta = r.n > 1 ? cartoes.map(function (c) { return FAT_BANCOS[c.banco] || c.banco; }).join(' + ') + ' · vence a partir de ' + F.dayShort(r.venc)
          : (r.closed ? 'Fatura fechada' : 'Fatura aberta') + ' · vence ' + F.dayShort(r.venc) + ' · ' + cartoes.map(cardLabel).join(' + ');
        ul.appendChild(h('li', { 'class': 'fat-linha' },
          h('div', { 'class': 'fat-topo' }, h('span', { 'class': 'nome-txt', text: r.itemName }), h('span', { 'class': 'fat-valor', text: F.money(r.cents) })),
          h('div', { 'class': 'meta', text: meta }),
          h('div', { 'class': 'fat-acao' },
            h('span', { 'class': 'fat-nota' }, nt.icon ? d.icon(nt.icon, 'p') : null, F.nb(nt.text)),
            nt.btn && can ? h('button', { 'class': 'btn p', type: 'button', 'data-foco': 'lancar:' + key, 'aria-disabled': ocupado ? 'true' : null, on: { click: function () { launchBill(r); } } }, ocupado ? 'Lançando…' : F.nb(nt.btn)) : null)));
      });
      body.appendChild(ul);
    }
    m.soltos.forEach(function (c) {
      var bs = c.faturas.filter(function (b) { return b.month === App.state.month; });
      body.appendChild(h('div', { 'class': 'fat-solto' },
        h('div', { 'class': 'fat-nota' }, h('b', { text: cardLabel(c) }), F.nb(': ' + bs.map(function (b) { return F.money(b.total) + ' (vence ' + F.dayShort(b.venc) + ')'; }).join(' + ') + '. Não sei a qual item do seu orçamento esta fatura pertence.')),
        can ? h('button', { 'class': 'btn p', type: 'button', 'data-foco': 'ligar:' + c.key, on: { click: function () { linkSheet(c); } } }, 'Escolher o item') : null));
    });
    if (m.atual) m.semLigar.forEach(function (c) {
      body.appendChild(h('div', { 'class': 'fat-solto' },
        h('div', { 'class': 'fat-nota' }, h('b', { text: cardLabel(c) }), F.nb(': ainda não sei a qual item do seu orçamento este cartão pertence. Escolha uma vez (fica só neste aparelho) para as faturas dele aparecerem nos meses.')),
        can ? h('button', { 'class': 'btn p', type: 'button', 'data-foco': 'ligar:' + c.key, on: { click: function () { linkSheet(c); } } }, 'Escolher o item') : null));
    });
    if (!m.rows.length && !m.soltos.length && !(m.atual && m.semLigar.length) && sum.has) body.appendChild(h('p', { 'class': 'ajuda', text: 'Nenhuma fatura dos cartões cai neste mês.' }));

    body.appendChild(h('div', { 'class': 'inv-botoes' },
      h('button', { 'class': 'btn p', type: 'button', 'data-foco': 'ler', 'aria-disabled': lendo ? 'true' : null, on: { click: function () { App.pluggyRead('faturas', 'manual'); } } }, d.icon('refresh', 'p'), lendo ? 'Lendo…' : 'Ler agora'),
      can ? h('button', { 'class': 'btn p', type: 'button', 'data-foco': 'ajustes', on: { click: function () { settingsSheet(); } } }, 'Ajustes') : null,
      h('a', { 'class': 'btn p', href: MEUPLUGGY, target: '_blank', rel: 'noopener noreferrer' }, 'Abrir MeuPluggy', h('span', { 'class': 'sr', text: ' (abre no navegador)' }))));
    body.appendChild(h('p', { 'class': 'ajuda', text: 'O mês de pagamento é o do vencimento. O app lança sozinho a fatura que já fechou, quando o mês está vazio; onde já tem valor, só mostra o botão. O cartão Porto Seguro continua manual.' }));
    var msg = m.S.msg.faturas;
    st.textContent = lendo ? 'Lendo as faturas…' : (msg ? msg.text : '');
    st.className = 'ajuda fat-status' + (!lendo && msg && msg.erro ? ' erro' : '');
  }
  function faturasCard() {
    var m = faturasModel();
    if (!m || !m.mostra) return null;
    var sec = h('section', { 'aria-label': 'Faturas dos cartões', 'data-faturas': '1' },
      h('div', { 'class': 'secao' }), h('div', { 'class': 'fat-corpo' }), h('p', { 'class': 'ajuda fat-status', role: 'status' }));
    faturasFill(sec);
    return sec;
  }
  // Redesenha só o cartão que já está na tela (a lista não pula); o foco volta para o mesmo botão.
  function faturasRefresh() {
    if (App.state.tab !== 'mes' || !App.state.data) return;
    var old = document.querySelector('[data-faturas]'), neu = null;
    try { neu = faturasCard(); } catch (e) { if (window.console) console.error(e); }
    if (!old) { if (neu) App.render(true); return; }   // devia aparecer e ainda não está: redesenha a aba (põe no lugar certo)
    var foco = old.contains(document.activeElement) ? document.activeElement.getAttribute('data-foco') : null;
    if (!neu) { old.parentNode.removeChild(old); return; }
    old.parentNode.replaceChild(neu, old);
    if (foco) {
      var el = neu.querySelector('[data-foco="' + foco + '"]');
      if (el) { try { el.focus({ preventScroll: true }); } catch (e) {} }
    }
  }
  // Qual item do orçamento é este cartão? Fica guardado só neste aparelho (sem valor nenhum).
  function linkSheet(c) {
    var prefs = App.pluggyPrefs(), rec;
    var corpo = h('div', null, h('p', { 'class': 'ajuda', style: 'margin:0 0 12px', text: 'Escolha o item do orçamento que recebe a fatura deste cartão. Só neste aparelho.' }));
    c.opcoes.forEach(function (o) {
      corpo.appendChild(h('button', {
        'class': 'btn cheio fat-opcao', type: 'button', 'aria-pressed': c.item && c.item.id === o.id ? 'true' : 'false',
        on: { click: function () { var links = Object.assign({}, prefs.links); links[c.key] = o.id; rec.close(); App.pluggySetPrefs({ links: links }); } }
      }, o.name));
    });
    rec = d.openSheet({ title: 'Qual item é este cartão?', sub: cardLabel(c), body: corpo });
  }
  // Ajustes: lançar sozinho (liga/desliga), os cartões e a que item cada um vai, e a situação de cada banco.
  function settingsSheet() {
    var m = faturasModel();
    if (!m) return;
    var D = App.data, prefs = App.pluggyPrefs(), rec;
    var auto = d.chaveRow('Lançar sozinho a fatura que fechou', prefs.auto, function (on) { App.pluggySetPrefs({ auto: on }); });
    var corpo = h('div', null, auto.el,
      h('p', { 'class': 'ajuda', style: 'margin:0 0 12px', text: 'O app só lança em mês vazio, de hoje em diante, e depois que a fatura fecha. Onde já existe valor (lançado por você ou previsto), ele não mexe: mostra o botão. Vale só neste aparelho.' }));
    if (m.plan && m.plan.cards.length) {
      corpo.appendChild(h('h3', { 'class': 'sub-titulo fat-sub', text: 'Cartões' }));
      m.plan.cards.forEach(function (c) {
        corpo.appendChild(h('div', { 'class': 'fat-cartao' },
          h('div', { 'class': 'fat-cartao-txt' }, h('b', { text: cardLabel(c) }),
            h('div', { 'class': 'ajuda', text: !c.lidas ? 'Não vieram as faturas deste cartão.' : c.item ? 'Vai para: ' + c.item.name + (c.how === 'nome' ? ' (achei pelo nome)' : '') : 'Ainda sem item no orçamento.' })),
          h('button', { 'class': 'btn p', type: 'button', on: { click: function () { rec.close(); linkSheet(c); } } }, c.item ? 'Mudar' : 'Escolher')));
      });
    }
    var bancos = m.sum.has ? m.sum.payload.bancos : [];
    if (bancos.length) {
      corpo.appendChild(h('h3', { 'class': 'sub-titulo fat-sub', text: 'Bancos' }));
      bancos.forEach(function (b) {
        corpo.appendChild(h('div', { 'class': 'fat-cartao' }, h('div', { 'class': 'fat-cartao-txt' }, h('b', { text: FAT_BANCOS[b.banco] || b.banco }),
          h('div', { 'class': 'ajuda', text: b.ok ? 'Lido. Dado de ' + F.whenShort(b.dadoEm) + ' (' + F.agoText(b.dadoEm, Date.now()) + ').' : D.pluggyText(b.erro, 0, b.banco) }))));
      });
    }
    corpo.appendChild(h('p', { 'class': 'ajuda', style: 'margin-top:14px', text: 'O MeuPluggy só traz cartões que estão no seu CPF e ligados lá. Se uma fatura não aparece, abra o MeuPluggy e toque em Atualizar na conexão do banco.' }));
    rec = d.openSheet({ title: 'Faturas dos cartões', sub: 'Ajustes', body: corpo, focus: 'none' });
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
      v.adiantado && v.adiantado.saidas ? h('div', { 'class': 'ex-linha' }, h('span', { text: 'Já pago (está no saldo atual)' }), h('span', { 'class': 'v', text: F.money(v.adiantado.saidas) })) : null,
      v.adiantado && v.adiantado.entradas ? h('div', { 'class': 'ex-linha' }, h('span', { text: 'Já recebido (está no saldo atual)' }), h('span', { 'class': 'v', text: F.money(v.adiantado.entradas) })) : null,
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
    try { var fat = faturasCard(); if (fat) main.appendChild(fat); }   // idem: o cartão das faturas é só leitura e só do admin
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

  App.views.mes = { render: render, saldo99Refresh: saldo99Refresh, faturasRefresh: faturasRefresh };
})(window.App = window.App || {});
