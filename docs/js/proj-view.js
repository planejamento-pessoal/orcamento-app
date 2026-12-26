/* ════════════════════════════════════════════════════════════════════════
   proj-view.js — a aba "Projeção": saldo mês a mês, para onde você quiser
   (6 meses, 12, 2 anos, 5 anos), com gráfico e tabela. Mais abaixo, as duas
   telas da ficha "Investimentos" (só o admin): Internacional e Cofrinho 99Pay.
   ════════════════════════════════════════════════════════════════════════ */
(function (App) {
  'use strict';
  var d = App.dom, F = App.fmt, E = window.Engine, h = d.h;
  var chartApi = null;

  var RANGES = [{ v: 6, t: '6 meses' }, { v: 12, t: '12 meses' }, { v: 24, t: '2 anos' }, { v: 60, t: '5 anos' }];
  var STATUS_CLS = { ok: 'ic-ok', low: 'ic-low', neg: 'ic-neg' };

  function render(main) {
    if (chartApi) { chartApi.destroy(); chartApi = null; }
    var st = App.state, idx = App.index(), settings = st.data.settings, minC = E.minCents(settings);
    var start = st.projStart || F.currentMonth(), count = st.projCount;
    var tl = E.timeline(idx, settings, start, count);
    var sum = E.summarize(tl, minC);

    // filtros (uma linha só, em cima de tudo que eles controlam)
    var seg = d.segmented(RANGES, count, function (v) { st.projCount = v; App.render(true); }, 'Período');
    main.appendChild(h('div', { 'class': 'filtros' }, seg.el,
      h('button', {
        'class': 'btn p', type: 'button',
        on: { click: function () { d.pickMonth({ value: start, title: 'Começar em' }).then(function (m) { if (m) { st.projStart = m; App.render(true); } }); } }
      }, d.icon('calendar', 'p'), 'Começa em ' + F.monthShort(start))));

    // resumo em uma frase
    var resumo;
    if (sum.min === null) resumo = h('p', { 'class': 'resumo-proj' }, 'O saldo acumulado começa em ' + F.monthShort(settings.balance_start_month) + '. Escolha um período a partir dele.');
    else {
      resumo = h('p', { 'class': 'resumo-proj' }, 'Menor saldo: ', h('b', { text: F.money(sum.min) }), ' em ' + F.monthShort(sum.minMonth) + '. ',
        sum.firstNeg ? h('b', { 'class': 'neg-txt', text: 'Fica negativo a partir de ' + F.monthShort(sum.firstNeg) + '.' })
          : sum.firstLow ? h('b', { 'class': 'low-txt', text: 'Fica abaixo do mínimo a partir de ' + F.monthShort(sum.firstLow) + '.' })
            : 'Sempre acima do mínimo de ' + F.money(minC) + (st.data.items.some(function (i) { return i.active !== false && !i.recurring && i.kind === 'saida'; }) ? ', contando só o que está lançado.' : '.'));
    }
    main.appendChild(resumo);

    // itens que não repetem ficam zerados nos meses sem lançamento: a linha pode estar otimista
    // (a conta corrente, que puxa a sobra do mês anterior, não entra: ela não depende de lançamento)
    var fora = st.data.items.filter(function (i) { return i.active !== false && !i.recurring && !E.isCarry(idx, i); });
    if (fora.length) {
      var lastEntry = {};
      st.data.entries.forEach(function (e) { var m = e.month.slice(0, 7); if (!lastEntry[e.item_id] || m > lastEntry[e.item_id]) lastEntry[e.item_id] = m; });
      var fs = fora.filter(function (i) { return i.kind === 'saida'; }), fe = fora.filter(function (i) { return i.kind === 'entrada'; });
      var aviso = h('div', { 'class': 'aviso' }, h('b', { text: 'Só conta o que está lançado. ' }));
      if (fs.length) {
        aviso.appendChild(document.createTextNode('Estas saídas não repetem: nos meses sem valor ficam zeradas, e a linha pode estar otimista.'));
        var cs = h('div', { 'class': 'chips', style: 'padding:10px 0 0' });
        fs.forEach(function (i) {
          // abre no mês seguinte ao último valor lançado, para "Deste mês em diante" não apagar nada
          var m = lastEntry[i.id] ? E.addMonths(lastEntry[i.id], 1) : F.currentMonth();
          if (App.can()) cs.appendChild(h('button', { 'class': 'chip', type: 'button', text: i.name, on: { click: function () { App.sheets.openLaunch(i.id, m); } } }));
          else cs.appendChild(h('span', { 'class': 'chip', text: i.name }));
        });
        aviso.appendChild(cs);
        if (App.can()) aviso.appendChild(h('div', { style: 'margin-top:8px', text: 'Para repetir um valor, toque no item e escolha "Deste mês em diante".' }));
      }
      if (fe.length) aviso.appendChild(h('div', { style: 'margin-top:8px', text: 'Entradas avulsas (' + fe.map(function (i) { return i.name; }).join(', ') + ') também só contam onde foram lançadas.' }));
      main.appendChild(aviso);
    }

    // gráfico
    var host = h('div', { 'class': 'grafico' });
    main.appendChild(host);
    var rows = [];
    var series = [{ key: 'saldo', label: 'Saldo acumulado', color: 'var(--serie)', area: true, emphasis: true, pts: tl }];
    var hasValues = tl.some(function (p) { return p.saldo != null; });
    if (hasValues && count >= 2) {
      chartApi = App.chart.line(host, {
        series: series, minCents: minC, ariaLabel: 'Saldo acumulado de ' + F.monthShort(tl[0].month) + ' a ' + F.monthShort(tl[tl.length - 1].month),
        extras: function (i) {
          var p = tl[i], stt = E.statusOf(p.saldo, minC), sit = ['Situação', stt ? d.STATUS_TXT[stt] : 'Antes do saldo inicial'];
          // mês com o saldo lido da 99Pay: o saldo parte dele, então é isso que explica o número (e não "entradas − saídas")
          if (p.live) return [['Saldo na 99Pay', F.money(p.live.cents)], ['A receber', F.money(p.live.receber)], ['A pagar', F.money(p.live.pagar)], ['Resultado', F.money(p.live.variacao, { sign: true })], sit];
          return [['Entradas', F.money(p.entradas)], ['Saídas', F.money(p.saidas)], ['Resultado', F.money(p.adiantado ? p.adiantado.variacao : p.resultado, { sign: true })], sit];
        },
        onPick: function (i) { rows.forEach(function (r, k) { r.classList.toggle('sel', k === i); }); }
      });
    }
    main.appendChild(h('div', { 'class': 'legenda', 'aria-hidden': 'true' },
      h('span', null, h('i', { 'class': 'k', style: 'border-top-color:var(--serie)' }), 'Saldo acumulado'),
      h('span', null, h('i', { 'class': 'k min' }), 'Saldo mínimo')));

    // tabela (o mesmo dado do gráfico, sem precisar tocar nele)
    var tbody = h('tbody');
    tl.forEach(function (p) {
      var stt = E.statusOf(p.saldo, minC);
      // no mês com o saldo lido da 99Pay o resultado é quanto o saldo muda no mês (fecha com a coluna Saldo)
      var res = p.live ? p.live.variacao : p.adiantado ? p.adiantado.variacao : p.resultado;
      var tr = h('tr', { 'class': 'btn-linha', tabindex: '0', 'aria-label': F.monthLong(p.month) + ': resultado ' + F.money(res, { sign: true }) + ', saldo ' + (p.saldo == null ? 'não calculado' : F.money(p.saldo)) + (stt ? ', ' + d.STATUS_TXT[stt] : ''), on: {
        click: function () { App.go('mes', { month: p.month }); },
        keydown: function (ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); App.go('mes', { month: p.month }); } }
      } },
        h('td', null, h('div', { 'class': 'cel', text: F.monthShort(p.month) })),
        h('td', null, h('div', { 'class': 'cel' + (res < 0 ? ' neg-txt' : ''), text: F.money(res, { sign: true, bare: true }) })),
        h('td', null, h('div', { 'class': 'cel' + (stt === 'neg' ? ' neg-txt' : '') },
          stt ? h('span', { 'class': STATUS_CLS[stt], style: 'display:inline-flex' }, d.statusIcon(stt)) : null,
          h('span', { text: p.saldo == null ? '—' : F.money(p.saldo, { bare: true }) }),
          stt ? h('span', { 'class': 'sr', text: d.STATUS_TXT[stt] }) : null)));
      rows.push(tr); tbody.appendChild(tr);
    });
    main.appendChild(h('table', { 'class': 'tabela' },
      h('caption', { text: 'Mês a mês' }),
      h('thead', null, h('tr', null, h('th', { scope: 'col', text: 'Mês' }), h('th', { scope: 'col', text: 'Resultado' }), h('th', { scope: 'col', text: 'Saldo (R$)' }))),
      tbody));
    main.appendChild(h('p', { 'class': 'ajuda', style: 'padding:10px 16px 0', text: 'Toque em um mês para abrir os lançamentos dele.' }));
    // mês com o saldo lido da 99Pay: diz de onde vem o número (os meses seguintes partem dele)
    var lv = null;
    tl.forEach(function (p) { if (p.live && !lv) lv = p; });
    if (lv) main.appendChild(h('p', { 'class': 'ajuda', style: 'padding:6px 16px 0', text: F.monthShort(lv.month) + (App.saldoDigitado() ? ' parte do saldo da 99Pay que você digitou (em ' : ' parte do saldo que a 99Pay informou (dado de ') + F.whenShort(new Date(lv.live.asOf).toISOString()) + '): saldo lido + o que falta receber − o que falta pagar. Os meses seguintes partem desse saldo.' }));

    reservaCard(main, idx, settings);
  }

  // ══ Reserva de emergência ═════════════════════════════════════════════════════════════════════════
  // Só as contas que a família marcou como essenciais + alimentação; a meta é a base × os meses escolhidos. O que já foi
  // guardado e os prazos ficam no banco (app_settings), então os dois enxergam o mesmo. O motor (Engine.reserva) faz as contas.
  function reservaCard(main, idx, settings) {
    var r = E.reserva(idx, settings, F.currentMonth()), can = App.can();
    main.appendChild(h('div', { 'class': 'secao' }, h('h2', { text: 'Reserva de emergência' })));
    if (!r.base) {
      main.appendChild(h('p', { 'class': 'ajuda', style: 'padding:0 16px', text: 'Escolha as contas essenciais (as que precisam ser pagas mesmo se vocês ficarem sem renda) e informe a alimentação.' }));
    } else {
      main.appendChild(h('p', { 'class': 'resumo-proj' }, 'Custo essencial: ', h('b', { text: F.money(r.base) }), ' por mês (contas essenciais ' + F.money(r.essenciais) + ' + alimentação ' + F.money(r.food) + ').'));
      if (r.itens.length) main.appendChild(h('p', { 'class': 'ajuda', style: 'padding:0 16px', text: 'Contas essenciais: ' + r.itens.map(function (i) { return i.name; }).join(', ') + '.' }));
      main.appendChild(h('p', { 'class': 'resumo-proj' }, 'Meta de ' + r.alvo + ' meses: ', h('b', { text: F.money(r.target.meta) }), '. Já guardado: ', h('b', { text: F.money(r.saved) }), '. ',
        r.target.ok ? h('b', { text: 'Meta atingida.' }) : h('b', { 'class': 'low-txt', text: 'Faltam ' + F.money(r.target.falta) + '.' })));
      var rb = h('tbody');
      r.linhas.forEach(function (l) {
        rb.appendChild(h('tr', null,
          h('td', null, h('div', { 'class': 'cel', text: l.meses + ' meses' })),
          h('td', null, h('div', { 'class': 'cel', text: F.money(l.meta, { bare: true }) })),
          h('td', null, h('div', { 'class': 'cel' + (l.ok ? '' : ' neg-txt'), text: l.ok ? 'Atingida' : 'Faltam ' + F.money(l.falta) }))));
      });
      main.appendChild(h('table', { 'class': 'tabela' },
        h('caption', { text: 'Reserva de emergência' }),
        h('thead', null, h('tr', null, h('th', { scope: 'col', text: 'Prazo' }), h('th', { scope: 'col', text: 'Meta (R$)' }), h('th', { scope: 'col', text: 'Situação' }))), rb));
      if (!r.target.ok) {
        var pb = h('tbody');
        r.prazos.forEach(function (p) {
          pb.appendChild(h('tr', null, h('td', null, h('div', { 'class': 'cel', text: 'Em ' + p.meses + ' meses' })), h('td', null, h('div', { 'class': 'cel', text: F.money(p.porMes, { bare: true }) }))));
        });
        main.appendChild(h('table', { 'class': 'tabela' },
          h('caption', { text: 'Quanto guardar por mês para a meta de ' + r.alvo + ' meses' }),
          h('thead', null, h('tr', null, h('th', { scope: 'col', text: 'Chegar lá' }), h('th', { scope: 'col', text: 'Guardar por mês (R$)' }))), pb));
      }
      main.appendChild(h('p', { 'class': 'ajuda', style: 'padding:6px 16px 0', text: 'A base é a média dos valores lançados das contas essenciais nos próximos 12 meses, mais a alimentação.' }));
    }
    if (can) main.appendChild(h('div', { 'class': 'filtros' },
      h('button', { 'class': 'btn p', type: 'button', text: 'Escolher essenciais', on: { click: function () { App.sheets.openEssenciais(idx); } } }),
      h('button', { 'class': 'btn p', type: 'button', text: 'Ajustar reserva', on: { click: function () { App.sheets.openAjuste(settings); } } })));
  }

  // ══ Investimentos: a segunda ficha do caderno (só o admin) ═══════════════════════════════════════════
  // As duas telas só MOSTRAM o que a função leitura-pluggy guardou (App.pluggyInfo): nada aqui compra, vende ou move dinheiro.
  // Os valores vêm em centavos da moeda de cada posição (a Avenue é em dólar) e nunca são convertidos nem somados entre moedas.
  var MEUPLUGGY = 'https://meu.pluggy.ai/';
  var TIPOS = { EQUITY: 'Ação', ETF: 'ETF', MUTUAL_FUND: 'Fundo', FIXED_INCOME: 'Renda fixa', COE: 'COE', SECURITY: 'Título', OTHER: 'Outro' };
  function tipoTxt(t) { return Object.prototype.hasOwnProperty.call(TIPOS, t) ? TIPOS[t] : t; }

  // Porta de entrada comum: se ainda não dá para mostrar valores (carregando, sem internet, banco sem as tabelas), mostra isso e devolve true.
  function invPorta(main) {
    var P = App.pluggyState();
    if (P && P.installed === true) return false;
    if (P && P.installed === false) {
      main.appendChild(h('div', { 'class': 'aviso info' }, h('b', { text: 'Falta ligar a leitura no banco. ' }), App.pluggyText('banco_sem_migracao')));
      return true;
    }
    if (App.state.offline) main.appendChild(h('div', { 'class': 'vazio' }, h('p', { text: 'Sem internet agora. Os investimentos aparecem quando a conexão voltar.' })));
    else if (P && !P.opening) {   // a conferência terminou sem conseguir ler o banco
      main.appendChild(h('div', { 'class': 'vazio' }, h('p', { text: 'Não consegui abrir os investimentos agora.' }),
        h('p', null, h('button', { 'class': 'btn primario', type: 'button', text: 'Tentar de novo', on: { click: function () { App.pluggyReload(); } } }))));
    } else main.appendChild(h('div', { 'class': 'carregando', role: 'status', text: 'Carregando…' }));
    return true;
  }
  // "Dado de 03/12 09:22 (há 5 h)", a falha da última tentativa (o último valor bom continua na tela) e a situação do MeuPluggy.
  function invStatus(corpo, area, sum, P, now) {
    var lendo = !!P.loading[area];
    if (sum.has) {
      var quando = F.whenShort(sum.dataAt) + ' (' + F.agoText(sum.dataAt, now) + ')';
      corpo.appendChild(sum.old
        ? h('span', { 'class': 'estado low' }, d.statusIcon('low'), 'Desatualizado: dado de ' + quando)
        : h('span', { 'class': 'estado ok' }, d.statusIcon('ok'), 'Dado de ' + quando));
      corpo.appendChild(h('p', { 'class': 'ajuda', text: 'Lido ' + F.agoText(sum.savedAt, now) + ' (' + F.whenShort(sum.savedAt) + ')' }));
    } else {
      corpo.appendChild(h('p', { 'class': 'ajuda', text: lendo || sum.pending ? 'Lendo…'
        : sum.bad ? 'O que está guardado não tem o formato esperado. Veja se o app e a função de leitura são da mesma versão.' : 'Ainda não li esta parte.' }));
    }
    var fail = P.err[area] || (sum.fail ? { text: App.pluggyText(sum.fail.code, 0, area), itemStatus: sum.fail.itemStatus } : null);
    if (fail && !lendo) corpo.appendChild(h('div', { 'class': 'aviso' }, h('b', { text: 'A última leitura falhou. ' }), fail.text, sum.has ? ' Mostrando a última leitura boa.' : ''));
    var hint = App.pluggyHint(fail ? fail.itemStatus : sum.itemStatus);
    if (hint) corpo.appendChild(h('p', { 'class': 'ajuda', text: hint }));
  }
  function invBotoes(area, P) {
    var lendo = !!P.loading[area], msg = P.msg[area];
    return h('div', null,
      h('div', { 'class': 'inv-botoes' },
        h('button', { 'class': 'btn p', type: 'button', 'data-foco': 'ler', 'aria-disabled': lendo ? 'true' : null, on: { click: function () { App.pluggyRead(area, 'manual'); } } },
          d.icon('refresh', 'p'), lendo ? 'Lendo…' : 'Ler agora'),
        h('a', { 'class': 'btn p', href: MEUPLUGGY, target: '_blank', rel: 'noopener noreferrer' }, 'Abrir MeuPluggy', h('span', { 'class': 'sr', text: ' (abre no navegador)' }))),
      h('p', { 'class': 'ajuda inv-status' + (!lendo && msg && msg.erro ? ' erro' : ''), role: 'status', text: lendo ? 'Lendo…' : (msg ? msg.text : '') }));
  }
  function invRodape(texto) { return h('p', { 'class': 'ajuda inv-rodape', text: texto }); }
  // Soma por moeda (nunca entre moedas): "US$ 1.234,56" ou "US$ 10,00 + € 5,00".
  function subtotal(lista) {
    var por = {}, ordem = [];
    lista.forEach(function (x) { if (!(x.moeda in por)) { por[x.moeda] = 0; ordem.push(x.moeda); } por[x.moeda] += x.saldo; });
    return ordem.map(function (m) { return F.moneyIn(por[m], m); }).join(' + ');
  }
  // linhas: [{ nome, valor, neg?, meta: [texto | nó, ...] }]
  function invLista(titulo, linhas, totalTxt) {
    var ul = h('ul', { 'class': 'livro' });
    linhas.forEach(function (l) {
      var meta = (l.meta || []).filter(Boolean);
      ul.appendChild(h('li', { 'class': 'inv-linha' },
        h('span', { 'class': 'inv-nome' }, h('span', { 'class': 'nome-txt', text: l.nome }), meta.length ? h('span', { 'class': 'meta' }, meta) : null),
        h('span', { 'class': 'inv-valor' + (l.neg ? ' neg-txt' : ''), text: F.nb(l.valor) })));
    });
    return h('section', { 'aria-label': titulo }, h('div', { 'class': 'secao' }, h('h2', { text: titulo }), totalTxt ? h('span', { 'class': 'total', text: F.nb(totalTxt) }) : null), ul);
  }
  function sep(nodes) {   // "a · b · c"
    var out = [];
    nodes.filter(Boolean).forEach(function (n, i) { if (i) out.push(' · '); out.push(typeof n === 'string' ? F.nb(n) : n); });
    return out;
  }

  // ── Internacional (Avenue) ──────────────────────────────────────────────
  function renderInternacional(main) {
    if (invPorta(main)) return;
    var P = App.pluggyState(), sum = App.pluggyInfo('internacional'), now = Date.now(), pl = sum.has ? sum.payload : null;
    var corpo = h('div', { 'class': 'inv-corpo' });
    invStatus(corpo, 'internacional', sum, P, now);
    main.appendChild(corpo);
    if (pl) {
      if (!pl.contas.length && !pl.posicoes.length) main.appendChild(h('p', { 'class': 'vazio', text: 'A conexão da Avenue não trouxe nenhuma conta nem posição.' }));
      if (pl.contas.length) {
        main.appendChild(invLista('Conta (dinheiro)', pl.contas.map(function (c) { return { nome: c.nome, valor: F.moneyIn(c.saldo, c.moeda), neg: c.saldo < 0 }; }), subtotal(pl.contas)));
      }
      if (pl.posicoes.length) {
        var ps = pl.posicoes.slice().sort(function (a, b) { return b.saldo - a.saldo; });
        main.appendChild(invLista('Posições', ps.map(function (p) {
          return {
            nome: p.nome, valor: F.moneyIn(p.saldo, p.moeda), neg: p.saldo < 0,
            meta: sep([
              tipoTxt(p.tipo),
              p.qtd != null ? 'Qtd ' + F.numText(p.qtd) : null,
              p.lucro != null ? h('span', { 'class': p.lucro < 0 ? 'neg-txt' : '', text: F.nb('Lucro ' + F.moneyIn(p.lucro, p.moeda, { sign: true })) }) : null
            ])
          };
        }), subtotal(ps)));
      }
    }
    main.appendChild(invBotoes('internacional', P));
    main.appendChild(invRodape('Valores como o MeuPluggy informa, na moeda de cada posição (nada é convertido para reais). O app só lê: não compra, não vende e não move dinheiro.'));
  }

  // ── Cofrinho 99Pay: os pacotes e quanto entrou em cada mês ──────────────
  function renderCofrinho(main) {
    if (invPorta(main)) return;
    var P = App.pluggyState(), sum = App.pluggyInfo('cofrinho'), now = Date.now(), pl = sum.has ? sum.payload : null, cur = F.currentMonth();
    var corpo = h('div', { 'class': 'inv-corpo' });
    invStatus(corpo, 'cofrinho', sum, P, now);
    main.appendChild(corpo);
    if (pl) {
      if (!pl.pacotes.length) main.appendChild(h('p', { 'class': 'vazio', text: 'A conexão da 99Pay não trouxe nenhum pacote.' }));
      else {
        var comMov = pl.pacotes.filter(function (p) { return p.meses; });
        main.appendChild(resumoMes(pl, comMov, cur));
        main.appendChild(invLista('Pacotes', pl.pacotes.map(function (p) {
          var m = p.meses ? (p.meses[cur] || { 'in': 0, out: 0 }) : null;
          return {
            nome: p.nome, valor: F.moneyIn(p.saldo, p.moeda), neg: p.saldo < 0,
            meta: sep([
              p.origem === 'reserva' ? 'Reserva da conta' : 'Investimento',
              m ? 'Colocado em ' + F.monthAbbr(cur) + ': ' + F.moneyIn(m['in'], p.moeda) : (p.origem === 'reserva' ? 'sem movimentos' : 'movimentos não informados'),
              m && m.out ? 'Retirado: ' + F.moneyIn(m.out, p.moeda) : null
            ])
          };
        }), subtotal(pl.pacotes)));
        var tab = tabelasMeses(comMov);
        if (tab.length) tab.forEach(function (t) { main.appendChild(t); });
      }
    }
    main.appendChild(invBotoes('cofrinho', P));
    main.appendChild(invRodape('"Colocado" soma as aplicações e depósitos do mês; "Retirado", os resgates. Rendimentos e impostos não entram. O app só lê: não move dinheiro.'));
  }
  // O que entrou e saiu neste mês, somando os pacotes que informaram movimentos (por moeda).
  function resumoMes(pl, comMov, cur) {
    var box = h('section', { 'class': 'extrato', 'aria-label': 'Resumo de ' + F.monthLong(cur) });
    if (!comMov.length) {
      box.appendChild(h('p', { 'class': 'ajuda', text: 'O MeuPluggy só informou o saldo dos pacotes, sem os movimentos: por isso não dá para mostrar quanto você colocou em cada mês.' }));
      return box;
    }
    var por = {}, ordem = [];
    comMov.forEach(function (p) {
      var m = p.meses[cur] || { 'in': 0, out: 0 };
      if (!(p.moeda in por)) { por[p.moeda] = { 'in': 0, out: 0 }; ordem.push(p.moeda); }
      por[p.moeda]['in'] += m['in']; por[p.moeda].out += m.out;
    });
    ordem.forEach(function (mo) {
      box.appendChild(h('div', { 'class': 'ex-linha' }, h('span', { text: 'Colocado em ' + F.monthLong(cur) }), h('span', { 'class': 'v', text: F.nb(F.moneyIn(por[mo]['in'], mo)) })));
      box.appendChild(h('div', { 'class': 'ex-linha' }, h('span', { text: 'Retirado' }), h('span', { 'class': 'v', text: F.nb(F.moneyIn(por[mo].out, mo)) })));
    });
    if (!pl.movOk || comMov.length < pl.pacotes.filter(function (p) { return p.origem === 'investimento'; }).length) {
      box.appendChild(h('div', { 'class': 'aviso', style: 'margin:10px 0 0' }, h('b', { text: 'Pode estar incompleto. ' }), 'Os movimentos de algum pacote não vieram do MeuPluggy; o total acima soma só os que vieram.'));
    }
    return box;
  }
  // Mês a mês (do mais novo para o mais velho), uma tabela por moeda.
  function tabelasMeses(comMov) {
    var porMoeda = {}, ordem = [];
    comMov.forEach(function (p) {
      if (!(p.moeda in porMoeda)) { porMoeda[p.moeda] = {}; ordem.push(p.moeda); }
      Object.keys(p.meses).forEach(function (mes) {
        var o = porMoeda[p.moeda][mes] || (porMoeda[p.moeda][mes] = { 'in': 0, out: 0 });
        o['in'] += p.meses[mes]['in']; o.out += p.meses[mes].out;
      });
    });
    return ordem.map(function (mo) {
      var meses = Object.keys(porMoeda[mo]).sort().reverse().slice(0, 12);
      if (!meses.length) return null;
      var tbody = h('tbody');
      meses.forEach(function (mes) {
        var o = porMoeda[mo][mes];
        tbody.appendChild(h('tr', null,
          h('td', null, h('div', { 'class': 'cel', text: F.monthShort(mes) })),
          h('td', null, h('div', { 'class': 'cel', text: F.moneyIn(o['in'], mo, { bare: true }) })),
          h('td', null, h('div', { 'class': 'cel', text: F.moneyIn(o.out, mo, { bare: true }) }))));
      });
      return h('table', { 'class': 'tabela' },
        h('caption', { text: 'Mês a mês' + (ordem.length > 1 ? ' (' + mo + ')' : '') }),
        h('thead', null, h('tr', null, h('th', { scope: 'col', text: 'Mês' }), h('th', { scope: 'col', text: 'Colocado' }), h('th', { scope: 'col', text: 'Retirado' }))),
        tbody);
    }).filter(Boolean);
  }

  App.views.proj = { render: render };
  App.views.internacional = { render: renderInternacional };
  App.views.cofrinho = { render: renderCofrinho };
})(window.App = window.App || {});
