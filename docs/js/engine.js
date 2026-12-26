/* ════════════════════════════════════════════════════════════════════════
   engine.js — motor de cálculo do orçamento.
   Sem dependências; roda no navegador/WebView e no Node (tests/).
   Tudo em CENTAVOS inteiros (nada de float em soma de dinheiro).
   Meses são texto "AAAA-MM" (no banco: date no dia 1, "AAAA-MM-01").
   ════════════════════════════════════════════════════════════════════════ */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Engine = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ── meses ──────────────────────────────────────────────────────────────
  function mi(m) {                       // "2026-10" ou "2026-10-01" -> inteiro
    if (typeof m !== 'string' || !/^\d{4}-\d{2}/.test(m)) throw new Error('mês inválido: ' + m);
    return parseInt(m.slice(0, 4), 10) * 12 + parseInt(m.slice(5, 7), 10) - 1;
  }
  function ms(i) {                       // inteiro -> "2026-10"
    var y = Math.floor(i / 12), mo = i - y * 12 + 1;
    return y + '-' + (mo < 10 ? '0' : '') + mo;
  }
  function normMonth(m) { return ms(mi(m)); }
  function addMonths(m, n) { return ms(mi(m) + n); }
  function diffMonths(a, b) { return mi(b) - mi(a); }
  function toDbDate(m) { return normMonth(m) + '-01'; }
  function cents(x) { return Math.round(Number(x) * 100); }
  // Instante (milissegundos) de um horário do Supabase ("2026-11-19T23:51:03.430498+00:00"); null se não der para ler.
  // O Supabase manda 6 casas de fração e alguns navegadores só aceitam 3: cortamos o excesso antes de ler.
  function toMs(v) {
    if (typeof v === 'number') return isFinite(v) ? v : null;
    if (typeof v !== 'string' || v === '') return null;
    var s = v.trim().replace(' ', 'T').replace(/(\.\d{3})\d+/, '$1');
    if (s.indexOf('T') > 0) s = s.replace(/([+-]\d{2})$/, '$1:00');
    var t = new Date(s).getTime();
    return isNaN(t) ? null : t;
  }

  // ── índice dos dados ───────────────────────────────────────────────────
  // data = { items, rates, entries, settled?, settings?, saldoReal? } (formato das tabelas do Supabase).
  // settled = marcas "pago/recebido" ({ item_id, month, settled_at? }). Sem saldoReal a marca é só status: nenhuma
  //   conta usa. settled_at (a hora da marca) só importa com saldoReal (veja "saldo real da conta", abaixo).
  // settings ({ balance_start_month, opening_balance }) só é preciso para a "conta corrente" (abaixo).
  // saldoReal ({ month "AAAA-MM", cents, asOf }) é o saldo que o banco informou (a leitura da 99Pay), só na memória.
  //
  // CONTA CORRENTE ("carry_over"): um item de entrada que não repete (o que guarda o dinheiro da conta) puxa, todo mês depois
  // do mês inicial do saldo, o que sobrou do mês anterior = o saldo acumulado no fim dele.
  // O saldo acumulado JÁ carrega essa sobra de um mês para o outro; por isso a sobra mostrada na linha
  // do item NÃO entra nas entradas nem no resultado do mês (entraria duas vezes). Ela só aparece:
  //   • no mês (monthView.carry) e no valor do item (amountAt, source 'auto');
  //   • como correção: um valor lançado para o item num desses meses vale como o saldo REAL da conta
  //     no começo do mês, e os meses seguintes partem dele (source 'real').
  // No mês inicial e antes dele o item é um item comum (o valor dele é o dinheiro que já estava na conta).
  function buildIndex(data) {
    var entries = new Map(), ratesBy = new Map(), settled = new Set(), settledAt = new Map(), i;
    var es = data.entries || [], rs = data.rates || [], ss = data.settled || [];
    for (i = 0; i < es.length; i++) entries.set(es[i].item_id + '|' + mi(es[i].month), cents(es[i].amount));
    for (i = 0; i < rs.length; i++) {
      var list = ratesBy.get(rs[i].item_id);
      if (!list) { list = []; ratesBy.set(rs[i].item_id, list); }
      list.push({ from: mi(rs[i].from_month), cents: cents(rs[i].amount) });
    }
    ratesBy.forEach(function (l) { l.sort(function (a, b) { return a.from - b.from; }); });
    for (i = 0; i < ss.length; i++) {
      var sk = ss[i].item_id + '|' + mi(ss[i].month);
      settled.add(sk);
      settledAt.set(sk, toMs(ss[i].settled_at));     // hora em que a marca foi feita; null = marca antiga, sem hora
    }
    var items = data.items || [], st = data.settings, carry = null;
    for (i = 0; i < items.length && !carry; i++) if (isCarryItem(items[i])) carry = items[i];
    var idx = {
      items: items, entries: entries, ratesBy: ratesBy, settled: settled, settledAt: settledAt, cache: new Map(),
      carry: carry,
      start: st && st.balance_start_month ? mi(st.balance_start_month) : null,
      opening: st ? cents(st.opening_balance || 0) : 0,
      bal: new Map(), variants: new Map(), sr: data.saldoReal || null, live: null
    };
    idx.live = liveFrom(idx, idx.sr);
    return idx;
  }

  // Item que puxa a sobra do mês anterior: entrada que não repete e ligada (simulação nunca).
  // "Ativo" não entra aqui de propósito: para um item que não repete ele só serve para sugerir o item nos meses
  // sem valor, e a conta corrente nunca é sugerida. Se "parado" desligasse a conta corrente, o saldo real
  // lançado voltaria a somar como entrada e a sobra do mês anterior entraria duas vezes no saldo.
  function isCarryItem(it) {
    return !!it && it.carry_over === true && it.kind === 'entrada' && !it.recurring && !it.sim;
  }
  // Este item é a conta corrente deste índice?
  function isCarry(idx, item) { return !!idx.carry && !!item && item.id === idx.carry.id; }
  // A conta corrente puxa a sobra neste mês? (só depois do mês inicial do saldo)
  function carryActive(idx, m) { return idx.carry !== null && idx.start !== null && m > idx.start; }
  // Valor lançado para a conta corrente neste mês (centavos) = saldo real digitado; null se não há
  function overrideAt(idx, m) {
    if (!carryActive(idx, m)) return null;
    var k = idx.carry.id + '|' + m;
    return idx.entries.has(k) ? idx.entries.get(k) : null;
  }

  // ── saldo real da conta (a leitura da 99Pay) ───────────────────────────
  // Só no mês da leitura (o mês atual). O saldo que o banco informou (B, lido em asOf) já inclui tudo o que foi pago ou
  // recebido até asOf. Então a sobra prevista do mês é  B + o que ainda falta receber − o que ainda falta pagar:
  // não precisa digitar o saldo, e os juros e o cashback que o banco soma sozinho já vêm dentro de B.
  //   • "já está em B" = item marcado como pago/recebido E a marca foi feita até asOf (marca antiga, sem hora, também).
  //   • marca feita DEPOIS de asOf ainda não está em B: o item segue valendo como "a pagar/receber" até a próxima
  //     leitura (senão a sobra pularia no instante em que a marca é feita, antes de o banco atualizar).
  //   • a linha da conta corrente fica de fora das somas (ela é o próprio B).
  // Sem leitura, sem conta corrente definida, ou fora do mês da leitura, nada disto existe: as contas são as de sempre.
  function liveFrom(idx, sr) {
    if (!sr || idx.carry === null || idx.start === null) return null;
    if (typeof sr.month !== 'string' || !/^\d{4}-\d{2}/.test(sr.month)) return null;
    if (typeof sr.cents !== 'number' || !isFinite(sr.cents) || Math.floor(sr.cents) !== sr.cents) return null;
    var asOf = toMs(sr.asOf);
    if (asOf === null) return null;
    var m = mi(sr.month);
    if (m < idx.start) return null;
    return { m: m, cents: sr.cents, asOf: asOf };
  }
  // O mês m (inteiro) é o da leitura da 99Pay?
  function liveAt(idx, m) { return idx.live !== null && idx.live.m === m; }
  // Este mês recomeça a conta num valor "real"? (saldo real digitado na conta corrente, ou a leitura da 99Pay)
  function restartsAt(idx, m) { return liveAt(idx, m) || overrideAt(idx, m) !== null; }

  // O que já foi e o que falta no mês da leitura (centavos), sem a linha da conta corrente. Vale para itens comuns e
  // para simulações (as simulações nunca são marcadas, então sempre faltam). feito + falta = totais do mês.
  function liveParts(idx, m) {
    var key = 'L' + m, p = idx.cache.get(key);
    if (p) return p;
    var asOf = idx.live.asOf;
    p = {
      receber: 0, pagar: 0, nReceber: 0, nPagar: 0,                // ainda não está no saldo (inclui as "tarde")
      feitoEnt: 0, feitoSai: 0, nFeitoEnt: 0, nFeitoSai: 0,        // já está no saldo
      tardeEnt: 0, tardeSai: 0, nTardeEnt: 0, nTardeSai: 0,        // marcadas depois da leitura (ainda não estão no saldo)
      res: 0
    };
    for (var i = 0; i < idx.items.length; i++) {
      var it = idx.items[i];
      if (it === idx.carry) continue;
      var c = amountAt(idx, it, m).cents;
      if (c === 0) continue;
      var ent = it.kind === 'entrada';
      var tick = isSettled(idx, it, m);
      var t = tick ? idx.settledAt.get(it.id + '|' + m) : null;
      var done = tick && (t === null || t <= asOf);
      if (done) {
        if (ent) { p.feitoEnt += c; p.nFeitoEnt++; } else { p.feitoSai += c; p.nFeitoSai++; }
        continue;
      }
      if (ent) { p.receber += c; p.nReceber++; } else { p.pagar += c; p.nPagar++; }
      if (tick) {
        if (ent) { p.tardeEnt += c; p.nTardeEnt++; } else { p.tardeSai += c; p.nTardeSai++; }
      }
    }
    p.res = p.receber - p.pagar;
    idx.cache.set(key, p);
    return p;
  }

  // Mês DEPOIS do mês da leitura: o que foi pago ou recebido adiantado já está no saldo lido (ou digitado), então sai
  // das contas desse mês (senão pesaria duas vezes). Vale a mesma regra da hora da marca do mês da leitura. null = nada.
  function adiantadoAt(idx, m) {
    if (idx.live === null || m <= idx.live.m) return null;
    var p = liveParts(idx, m);
    if (!p.nFeitoEnt && !p.nFeitoSai) return null;
    return { entradas: p.feitoEnt, saidas: p.feitoSai };
  }

  // O mesmo índice, para outras configurações (mês inicial e saldo de abertura). Só muda de verdade se
  // alguém pedir uma linha do tempo com configurações diferentes das que montaram o índice (testes).
  function withSettings(idx, settings) {
    if (!settings || !settings.balance_start_month) return idx;
    var start = mi(settings.balance_start_month), opening = cents(settings.opening_balance || 0);
    if (idx.start === start && idx.opening === opening) return idx;
    var key = start + '|' + opening, v = idx.variants.get(key);
    if (!v) {
      v = Object.assign({}, idx, { start: start, opening: opening, cache: new Map(), bal: new Map(), variants: new Map() });
      v.live = liveFrom(v, idx.sr);
      idx.variants.set(key, v);
    }
    return v;
  }

  // Saldo acumulado no fim do mês m (inteiro); null antes do mês inicial.
  //   mês inicial:  saldo de abertura + resultado do mês
  //   depois:       (saldo do mês anterior, ou o saldo real digitado na conta corrente) + resultado do mês
  //   mês da leitura da 99Pay: o saldo que o banco informou + o que ainda falta receber − o que ainda falta pagar
  // O resultado do mês (totalsAt) não inclui a sobra mostrada na conta corrente: ela já está no saldo anterior.
  function balanceEnd(idx, m) {
    var st = idx.start;
    if (st === null || m < st) return null;
    var memo = idx.bal, k = m;
    if (memo.has(m)) return memo.get(m);
    while (k > st && !memo.has(k - 1)) k--;
    for (; k <= m; k++) {
      var bal;
      if (liveAt(idx, k)) bal = idx.live.cents + liveParts(idx, k).res;
      else {
        var res = totalsAt(idx, k).res, ja = adiantadoAt(idx, k);
        if (ja) res -= ja.entradas - ja.saidas;
        if (k === st) bal = idx.opening + res;
        else { var ov = overrideAt(idx, k); bal = (ov === null ? memo.get(k - 1) : ov) + res; }
      }
      memo.set(k, bal);
    }
    return memo.get(m);
  }

  // O item já foi pago/recebido neste mês (m = inteiro do mês)?
  function isSettled(idx, item, m) { return idx.settled.has(item.id + '|' + m); }

  // O item repete neste mês? (recorrente, ativo e dentro de início/fim)
  function inRange(item, m) {
    if (!item.recurring || item.active === false || !item.start_month) return false;
    if (m < mi(item.start_month)) return false;
    if (item.end_month && m > mi(item.end_month)) return false;
    return true;
  }

  // Valor "previsto" (sem olhar lançamentos do mês): o último valor "a partir de" ≤ mês
  function projectedAt(idx, item, m) {
    if (!inRange(item, m)) return 0;
    var list = idx.ratesBy.get(item.id), c = 0;
    if (!list) return 0;
    for (var i = 0; i < list.length; i++) { if (list[i].from <= m) c = list[i].cents; else break; }
    return c;
  }

  // Valor do item no mês: lançamento do mês vence; senão o previsto; senão 0.
  // Conta corrente (depois do mês inicial): o lançamento do mês (saldo real, source 'real') ou a sobra do
  // mês anterior (source 'auto'). Esse valor é só para mostrar: nunca entra nas somas do mês (ver totalsAt).
  function amountAt(idx, item, m) {
    if (isCarry(idx, item) && carryActive(idx, m)) {
      var ov = overrideAt(idx, m);
      return ov !== null ? { cents: ov, source: 'real' } : { cents: balanceEnd(idx, m - 1), source: 'auto' };
    }
    var key = item.id + '|' + m;
    if (idx.entries.has(key)) return { cents: idx.entries.get(key), source: 'real' };
    if (inRange(item, m)) return { cents: projectedAt(idx, item, m), source: 'previsto' };
    return { cents: 0, source: 'vazio' };
  }

  // "parcela k de n" para itens com data final
  function installmentAt(item, m) {
    if (!item.recurring || !item.start_month || !item.end_month) return null;
    var s = mi(item.start_month), e = mi(item.end_month);
    if (m < s || m > e) return null;
    return { k: m - s + 1, n: e - s + 1 };
  }

  function byDueThenName(a, b) {
    var da = a.item.due_day == null ? 99 : a.item.due_day;
    var db = b.item.due_day == null ? 99 : b.item.due_day;
    if (da !== db) return da - db;
    return String(a.item.name).localeCompare(String(b.item.name), 'pt-BR');
  }

  // ── mês ────────────────────────────────────────────────────────────────
  function totalsAt(idx, m) {
    var t = idx.cache.get(m);
    if (t) return t;
    var ent = 0, sai = 0, skip = (carryActive(idx, m) || liveAt(idx, m)) ? idx.carry : null;
    for (var i = 0; i < idx.items.length; i++) {
      var it = idx.items[i];
      if (it === skip) continue;             // a sobra do mês anterior (ou o saldo lido da 99Pay) não é entrada do mês
      var c = amountAt(idx, it, m).cents;
      if (it.kind === 'entrada') ent += c; else sai += c;
    }
    t = { ent: ent, sai: sai, res: ent - sai };
    idx.cache.set(m, t);
    return t;
  }

  // Linhas do mês, já separadas em entradas/saídas e ordenadas por vencimento.
  //  - mostrar: valor diferente de zero (inclui lançamento zero? não: some da lista)
  //  - vazias: itens ativos que poderiam receber valor neste mês (para digitar)
  //  - settled (em cada linha): já foi pago/recebido. Só vale para linha com valor.
  //  - baixa: "dar baixa" = marcar como pago/recebido. Por tipo de linha: n = quantas linhas,
  //    feitas = quantas já marcadas, feito/falta = soma (em centavos) do que já foi e do que falta.
  //    Os totais do mês (totalEntradas, totalSaidas, resultado) NÃO mudam com as marcas.
  //  - carry: a conta corrente neste mês (ou null). { item, cents (o que aparece), auto (a sobra do mês
  //    anterior), prev (esse mês, "AAAA-MM"), real (há saldo real lançado) }. Fica FORA de entradas, de
  //    vazias e dos totais: o saldo acumulado já carrega essa sobra (somar de novo contaria em dobro).
  //    saldo no fim do mês = cents + resultado.
  //  - live: só no mês da leitura da 99Pay (nos outros meses é null). Aí o carry mostra o saldo que o banco informou
  //    (cents, live: true, real: false) e "live" traz as contas deste modo:
  //      cents (o saldo lido), asOf (instante da leitura, em ms),
  //      receber / pagar (o que ainda falta receber / pagar, em centavos) e nReceber / nPagar (quantas linhas),
  //      sobra (cents + receber − pagar = o saldo previsto para o fim do mês),
  //      feito: { entradas, saidas, nEntradas, nSaidas }  (o que já está dentro do saldo lido),
  //      tarde: { entradas, saidas, nEntradas, nSaidas }  (marcado depois da leitura: segue em receber/pagar até a próxima).
  function monthView(idx, month) {
    var m = mi(month), lines = [], i, carry = null, lv = liveAt(idx, m) ? idx.live : null;
    for (i = 0; i < idx.items.length; i++) {
      var it = idx.items[i];
      if (it.sim) continue;
      if (lv && isCarry(idx, it)) {
        carry = { item: it, cents: lv.cents, auto: balanceEnd(idx, m - 1), prev: ms(m - 1), real: false, live: true };
        continue;
      }
      if (carryActive(idx, m) && isCarry(idx, it)) {
        var ca = amountAt(idx, it, m);
        carry = { item: it, cents: ca.cents, auto: balanceEnd(idx, m - 1), prev: ms(m - 1), real: ca.source === 'real' };
        continue;
      }
      var a = amountAt(idx, it, m);
      lines.push({
        item: it, cents: a.cents, source: a.source, inst: installmentAt(it, m),
        settled: a.cents !== 0 && isSettled(idx, it, m),
        candidate: a.cents === 0 && it.active !== false && (!it.recurring || inRange(it, m))
      });
    }
    function pick(kind, wantValue) {
      return lines.filter(function (l) {
        if (l.item.kind !== kind) return false;
        return wantValue ? l.cents !== 0 : l.candidate;
      }).sort(byDueThenName);
    }
    function baixaOf(list) {
      var b = { n: list.length, feitas: 0, feito: 0, falta: 0 };
      list.forEach(function (l) { if (l.settled) { b.feitas++; b.feito += l.cents; } else b.falta += l.cents; });
      return b;
    }
    var t = totalsAt(idx, m), ent = pick('entrada', true), sai = pick('saida', true);
    var out = {
      month: normMonth(month),
      entradas: ent, saidas: sai,
      vazias: { entradas: pick('entrada', false), saidas: pick('saida', false) },
      totalEntradas: t.ent, totalSaidas: t.sai, resultado: t.res,
      baixa: { entradas: baixaOf(ent), saidas: baixaOf(sai) },
      carry: carry
    };
    if (lv) {
      var lp = liveParts(idx, m);
      out.live = {
        cents: lv.cents, asOf: lv.asOf,
        receber: lp.receber, pagar: lp.pagar, nReceber: lp.nReceber, nPagar: lp.nPagar,
        sobra: lv.cents + lp.res,
        feito: { entradas: lp.feitoEnt, saidas: lp.feitoSai, nEntradas: lp.nFeitoEnt, nSaidas: lp.nFeitoSai },
        tarde: { entradas: lp.tardeEnt, saidas: lp.tardeSai, nEntradas: lp.nTardeEnt, nSaidas: lp.nTardeSai }
      };
    } else out.live = null;
    var ja = adiantadoAt(idx, m);
    if (ja) out.adiantado = ja;
    return out;
  }

  // A conta corrente num mês: { auto (centavos), prev, real, cents } ou null (outro item, ou mês sem "puxar").
  function carryAt(idx, item, month) {
    var m = mi(month);
    if (!isCarry(idx, item) || !carryActive(idx, m)) return null;
    var a = amountAt(idx, item, m);
    return { cents: a.cents, auto: balanceEnd(idx, m - 1), prev: ms(m - 1), real: a.source === 'real' };
  }

  // ── linha do tempo com saldo acumulado ─────────────────────────────────
  // settings = { balance_start_month, opening_balance }
  // Antes do mês inicial o saldo é null (a planilha também só acumula a partir dele).
  // Só no mês da leitura da 99Pay a linha traz também `live` (nos outros meses a chave nem existe):
  //   { cents (o saldo lido), asOf (ms), receber, pagar, variacao }
  //   variacao = saldo do fim do mês − o saldo de partida (o saldo do fim do mês anterior; no mês inicial, zero, porque
  //   o saldo lido já traz tudo o que havia na conta). É "quanto o saldo muda neste mês" e é o que a aba Projeção mostra
  //   como resultado desse mês. `resultado` segue sendo entradas − saídas das linhas do mês (sem a conta), igual ao resumo
  //   do mês: com a leitura ele não parte do saldo lido, então não fecha com o saldo, e por isso não é o que se mostra ali.
  function timeline(idx, settings, fromMonth, count) {
    idx = withSettings(idx, settings);
    var from = mi(fromMonth), m, k, out = [], t, row, lp;
    for (k = 0; k < count; k++) {
      m = from + k; t = totalsAt(idx, m);
      row = { month: ms(m), entradas: t.ent, saidas: t.sai, resultado: t.res, saldo: balanceEnd(idx, m) };
      var ja = adiantadoAt(idx, m);
      if (ja) row.adiantado = { entradas: ja.entradas, saidas: ja.saidas, variacao: t.res - ja.entradas + ja.saidas };
      if (liveAt(idx, m)) {
        lp = liveParts(idx, m);
        row.live = {
          cents: idx.live.cents, asOf: idx.live.asOf, receber: lp.receber, pagar: lp.pagar,
          variacao: row.saldo - (m === idx.start ? 0 : balanceEnd(idx, m - 1))
        };
      }
      out.push(row);
    }
    return out;
  }

  function statusOf(saldo, minCents) {
    if (saldo == null) return null;
    if (saldo < 0) return 'neg';
    if (saldo < minCents) return 'low';
    return 'ok';
  }

  // Resumo de uma linha do tempo: menor saldo e primeiros meses problemáticos
  function summarize(tl, minCents) {
    var min = null, minMonth = null, firstNeg = null, firstLow = null, last = null;
    for (var i = 0; i < tl.length; i++) {
      var s = tl[i].saldo;
      if (s == null) continue;
      last = s;
      if (min === null || s < min) { min = s; minMonth = tl[i].month; }
      if (s < 0 && firstNeg === null) firstNeg = tl[i].month;
      if (s < minCents && firstLow === null) firstLow = tl[i].month;
    }
    return { min: min, minMonth: minMonth, firstNeg: firstNeg, firstLow: firstLow, last: last };
  }

  // LED de alerta do topo: olha do mês `from` até o último mês lançado (`last`), no mínimo 12 meses,
  // e devolve os meses em que o saldo acumulado fica abaixo do saldo mínimo dos ajustes.
  function alertaSaldo(idx, settings, from, last) {
    var n = Math.max(12, last ? mi(last) - mi(from) + 1 : 0);
    var tl = timeline(idx, settings, from, Math.min(120, n)), minC = minCents(settings);
    return { minCents: minC, ate: tl[tl.length - 1].month,
      meses: tl.filter(function (p) { return p.saldo != null && p.saldo < minC; })
        .map(function (p) { return { month: p.month, saldo: p.saldo }; }) };
  }

  // ── reserva de emergência (a parte "RESERVA DE EMERGÊNCIA" da aba ANÁLISE da planilha) ─────────────
  // Base mensal = soma dos itens de saída marcados como essenciais (média dos meses em que o item tem valor, nos 12 meses
  // a partir de `from`) + alimentação (settings.reserve_food, que não é um item do orçamento). Só junta números que o
  // motor já calcula (amountAt): nada novo é lido do banco. Tudo em centavos.
  //  • meta = base × meses (meses = settings.reserve_target_months, padrão 6; a tabela mostra 3, 6, 9 e 12);
  //  • falta = quanto ainda não está guardado (settings.reserve_saved);
  //  • porMes = o que guardar por mês para chegar lá em 12, 24 ou 36 meses (arredondado para cima).
  function reserva(idx, settings, from) {
    var st = settings || {}, f = mi(from), items = idx.items || [], out = [], tot = 0, i, k, c, soma, n;
    for (i = 0; i < items.length; i++) {
      var it = items[i];
      if (!it.essential || it.kind !== 'saida' || it.active === false || isCarry(idx, it)) continue;
      soma = 0; n = 0;
      for (k = 0; k < 12; k++) { c = amountAt(idx, it, f + k).cents; if (c > 0) { soma += c; n++; } }
      var avg = n ? Math.round(soma / n) : 0;
      out.push({ id: it.id, name: it.name, cents: avg });
      tot += avg;
    }
    var food = cents(st.reserve_food || 0), base = tot + food, saved = cents(st.reserve_saved || 0);
    var alvo = Math.max(1, Math.round(Number(st.reserve_target_months) || 6)), prazo = Math.max(1, Math.round(Number(st.reserve_deadline_months) || 24));
    function linha(m) {
      var meta = base * m, falta = Math.max(0, meta - saved);
      return { meses: m, meta: meta, falta: falta, ok: saved >= meta, porMes: falta > 0 ? Math.ceil(falta / prazo) : 0 };
    }
    var target = linha(alvo), prazos = [12, 24, 36].map(function (p) { return { meses: p, porMes: target.falta > 0 ? Math.ceil(target.falta / p) : 0 }; });
    return { itens: out, essenciais: tot, food: food, base: base, saved: saved, alvo: alvo, prazo: prazo, target: target,
      linhas: [3, 6, 9, 12].map(linha), prazos: prazos };
  }

  // ── chat: reconhecer o item e o mês que a pessoa citou ────────────────
  function semAcentos(t) { return String(t == null ? '' : t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); }
  var NOME_DO_MES = ['jan(?:eiro)?', 'fev(?:ereiro)?', 'mar(?:co)?', 'abr(?:il)?', 'mai(?:o)?', 'jun(?:ho)?', 'jul(?:ho)?', 'ago(?:sto)?', 'set(?:embro)?', 'out(?:ubro)?', 'nov(?:embro)?', 'dez(?:embro)?'];
  // "AAAA-MM" quando a frase cita UM mês pelo nome (sem ano = a próxima vez que ele chega, contando o atual); senão null.
  function mesDaFrase(frase, atual) {
    var t = semAcentos(frase), ano = +atual.slice(0, 4), mes = +atual.slice(5, 7), achados = [];
    NOME_DO_MES.forEach(function (re, i) {
      var m = new RegExp('\\b' + re + '\\b\\.?(?:\\s*(?:de|\\/)?\\s*(20\\d\\d))?').exec(t);
      if (!m) return;
      var a = m[1] ? +m[1] : (i + 1 >= mes ? ano : ano + 1);
      achados.push(a + '-' + (i + 1 < 10 ? '0' : '') + (i + 1));
    });
    return achados.length === 1 ? achados[0] : null;
  }
  var PALAVRAS_GERAIS = ['cartao', 'conta', 'divida', 'fatura', 'valor', 'para', 'pra', 'dos', 'das', 'com', 'mes'];
  function palavrasDe(t) {
    return semAcentos(t).split(/[^a-z0-9]+/).filter(function (w) { return w.length >= 3 && PALAVRAS_GERAIS.indexOf(w) < 0; });
  }
  // Itens já cadastrados cujo nome tem alguma palavra citada. Devolve só os que mais combinam (pode ser mais de um).
  function itensParecidos(items, frase, kind) {
    var citadas = palavrasDe(frase), lista = [];
    (items || []).forEach(function (it) {
      if (it.sim || it.active === false || it.kind !== kind || isCarryItem(it)) return;
      var n = palavrasDe(it.name).filter(function (w) { return citadas.indexOf(w) >= 0; }).length;
      if (n) lista.push({ item: it, n: n });
    });
    if (/\bcartao\b/.test(semAcentos(frase)) && lista.some(function (x) { return x.item.type === 'cartao'; }))
      lista = lista.filter(function (x) { return x.item.type === 'cartao'; });
    var max = lista.reduce(function (m, x) { return Math.max(m, x.n); }, 0);
    return lista.filter(function (x) { return x.n === max; }).map(function (x) { return x.item; });
  }

  // Meses citados na frase, em ordem. Dois meses ligados por "a" ou "até" viram o intervalo (no máximo 12).
  function mesesDaFrase(frase, atual) {
    var t = semAcentos(frase), ano = +atual.slice(0, 4), mes = +atual.slice(5, 7), achados = [];
    NOME_DO_MES.forEach(function (re, i) {
      var r = new RegExp('\\b' + re + '\\b\\.?(?:\\s*(?:de|\\/)?\\s*(20\\d\\d))?', 'g'), m;
      while ((m = r.exec(t))) achados.push({ pos: m.index, fim: m.index + m[0].length, m: (m[1] ? +m[1] : (i + 1 >= mes ? ano : ano + 1)) * 12 + i });
    });
    achados.sort(function (a, b) { return a.pos - b.pos; });
    var lista = achados.map(function (x) { return x.m; });
    if (achados.length === 2 && /^\s*(a|ate)\s*$/.test(t.slice(achados[0].fim, achados[1].pos))) {
      var de = lista[0], ate = lista[1];
      while (ate < de) ate += 12;
      lista = [];
      for (var k = de; k <= ate && lista.length < 12; k++) lista.push(k);
    }
    return lista.map(function (v) { return Math.floor(v / 12) + '-' + (v % 12 < 9 ? '0' : '') + (v % 12 + 1); })
      .filter(function (v, i, a) { return a.indexOf(v) === i; });
  }
  // "tica a luz em janeiro", "marcar todas as contas de janeiro a março como pagas", "desmarca o aluguel".
  // null = a frase não pede marca. Não grava nada: só diz o que a pessoa pediu.
  function pedidoMarcar(items, frase, atual) {
    var t = semAcentos(frase);
    var desmarca = /\b(desmarc\w*|destic\w*|desfa\w* a baixa|tirar? a baixa)\b/.test(t);
    if (!desmarca && !/\b(tic|tica|ticar|tique|marca|marcar|marque|marcas)\b|\b(da|dar|de) baixa\b/.test(t)) return null;
    var meses = mesesDaFrase(frase, atual);
    if (!meses.length && /\b(futur\w*|proxim\w*|seguintes)\b/.test(t)) return { on: !desmarca, meses: [], itens: [], falta: 'mes' };
    if (!meses.length) meses = [atual];
    var kind = /\b(receit\w*|entradas?|recebid\w*|receb\w*)\b/.test(t) ? 'entrada' : 'saida';
    var itens = [];
    t.split(/,|\be\b/).forEach(function (parte) {
      itensParecidos(items, parte, kind).forEach(function (it) { if (itens.indexOf(it) < 0) itens.push(it); });
    });
    if (!itens.length && /\b(todas?|todos|tudo|cartoes)\b/.test(t)) {
      itens = (items || []).filter(function (it) {
        return !it.sim && it.active !== false && it.kind === kind && !isCarryItem(it) && (!/\bcartoes\b/.test(t) || it.type === 'cartao');
      });
    }
    return { on: !desmarca, meses: meses, itens: itens, falta: itens.length ? null : 'item' };
  }

  // ── relatórios ─────────────────────────────────────────────────────────
  // Só juntam, num objeto simples, as MESMAS contas que as abas Mês (monthView + timeline) e Projeção (timeline + summarize)
  // já mostram: nenhum número é calculado aqui por conta própria, então o relatório nunca discorda da tela.
  // O número cru que o banco informou (a leitura da 99Pay, só admin) NÃO entra em nenhum campo. No mês em que o saldo parte
  // dele, o relatório só traz o instante da leitura (liveAsOf), para dizer isso em texto; o saldo do fim do mês é a "sobra
  // prevista" que a aba Mês já mostra. Quem pede o relatório vê os mesmos números da própria aba Mês.
  // Atenção: isso NÃO esconde o saldo lido de quem recebe o relatório do mês atual. Com a sobra prevista e a lista do que falta
  // pagar e receber (tudo isso também está na aba Mês), dá para refazer a conta e chegar ao saldo lido.
  function reportLine(l) {
    var it = l.item;
    return {
      day: it.due_day || null, name: String(it.name == null ? '' : it.name), cents: l.cents, settled: !!l.settled, real: l.source === 'real',
      card: it.type === 'cartao', cardName: it.card_name ? String(it.card_name) : '', inst: l.inst ? { k: l.inst.k, n: l.inst.n } : null
    };
  }
  function reportBaixa(b) { return { n: b.n, feitas: b.feitas, feito: b.feito, falta: b.falta }; }
  function monthReport(idx, settings, month) {
    var v = monthView(idx, month), tl = timeline(idx, settings, month, 1)[0], minC = minCents(settings);
    return {
      kind: 'mes', month: v.month,
      // a conta corrente: de onde veio a sobra (o valor some quando é o saldo lido do banco)
      carry: v.carry ? { prev: v.carry.prev, cents: v.carry.live ? null : v.carry.cents, real: !!v.carry.real, live: !!v.carry.live } : null,
      entradas: v.entradas.map(reportLine), saidas: v.saidas.map(reportLine),
      totalEntradas: v.totalEntradas, totalSaidas: v.totalSaidas, resultado: v.resultado,
      baixa: { entradas: reportBaixa(v.baixa.entradas), saidas: reportBaixa(v.baixa.saidas) },
      saldo: tl.saldo, status: statusOf(tl.saldo, minC), minCents: minC,
      startMonth: settings && settings.balance_start_month ? normMonth(settings.balance_start_month) : null,
      liveAsOf: v.live ? v.live.asOf : null
    };
  }
  // Vários meses seguidos (de 1 a 120), a partir de fromMonth: uma linha por mês, igual à tabela da aba Projeção.
  function periodReport(idx, settings, fromMonth, count) {
    var n = Math.max(1, Math.min(120, Math.floor(Number(count)) || 1));
    var tl = timeline(idx, settings, fromMonth, n), minC = minCents(settings), sum = summarize(tl, minC), ent = 0, sai = 0, res = 0, anyLive = false;
    var rows = tl.map(function (p) {
      // "Resultado" de cada mês = o que a aba Projeção mostra: entradas − saídas e, só no mês que parte do saldo lido da 99Pay,
      // quanto o saldo muda naquele mês (p.live.variacao). O resultado do período é a soma dessa coluna.
      var r = p.live ? p.live.variacao : p.adiantado ? p.adiantado.variacao : p.resultado;
      ent += p.entradas; sai += p.saidas; res += r; if (p.live) anyLive = true;
      return { month: p.month, entradas: p.entradas, saidas: p.saidas, resultado: r, saldo: p.saldo, status: statusOf(p.saldo, minC), live: !!p.live };
    });
    return {
      kind: 'periodo', from: rows[0].month, to: rows[rows.length - 1].month, count: rows.length, rows: rows,
      totalEntradas: ent, totalSaidas: sai, resultado: res,
      min: sum.min, minMonth: sum.minMonth, firstNeg: sum.firstNeg, firstLow: sum.firstLow, last: sum.last, minCents: minC,
      startMonth: settings && settings.balance_start_month ? normMonth(settings.balance_start_month) : null, hasLive: anyLive
    };
  }

  // ── edição de valores: o que gravar quando a pessoa muda um valor ─────
  // scope 'mes'    → só aquele mês
  // scope 'adiante'→ daquele mês em diante (vira/continua item que repete)
  // Operações vazias. Os campos "addSettled"/"deleteSettled" (meses "AAAA-MM-01") mexem só nas
  // marcas de pago/recebido; os outros, só nos valores.
  function newOps() {
    return { item: null, upsertRates: [], deleteRates: [], upsertEntries: [], deleteEntries: [], addSettled: [], deleteSettled: [], replaced: 0 };
  }

  // A conta corrente puxa a sobra neste mês (inteiro m)? Olha só o item e as configurações (sem índice).
  function isCarryMonth(data, item, m) {
    var st = data.settings;
    return isCarryItem(item) && !!st && !!st.balance_start_month && m > mi(st.balance_start_month);
  }

  function planEdit(data, item, month, newCents, scope) {
    var m = mi(month), idx = buildIndex({ items: [item], rates: data.rates.filter(function (r) { return r.item_id === item.id; }), entries: [] });
    var myRates = data.rates.filter(function (r) { return r.item_id === item.id; });
    var myEntries = data.entries.filter(function (e) { return e.item_id === item.id; });
    var mySettled = (data.settled || []).filter(function (s) { return s.item_id === item.id; });
    var ops = newOps();
    var d1 = toDbDate(month), i;

    // Conta corrente: nunca repete (o banco recusa), então "daqui em diante" não existe para ela.
    // Depois do mês inicial, o valor digitado é o saldo REAL da conta no começo do mês: este plano grava o valor
    // mesmo quando ele é igual à sobra prevista (voltar ao automático é pedido à parte, planCarryAuto).
    // Quem decide se o plano é pedido é a tela: ela só pede quando o valor mudou, então abrir o item e salvar
    // sem mexer no valor não fixa nada.
    if (item.carry_over === true) {
      if (isCarryMonth(data, item, m)) { ops.upsertEntries.push({ month: d1, amount: newCents }); return ops; }
      scope = 'mes';
    }

    if (scope === 'adiante') {
      if (newCents < 0) throw new Error('valor_negativo_nao_repete');
      if (!item.recurring) ops.item = { recurring: true, start_month: d1 };
      else if (item.start_month && mi(item.start_month) > m) ops.item = { start_month: d1 };
      ops.upsertRates.push({ from_month: d1, amount: newCents });
      for (i = 0; i < myRates.length; i++) if (mi(myRates[i].from_month) > m) { ops.deleteRates.push(myRates[i].from_month); ops.replaced++; }
      for (i = 0; i < myEntries.length; i++) if (mi(myEntries[i].month) >= m) { ops.deleteEntries.push(myEntries[i].month); if (mi(myEntries[i].month) > m) ops.replaced++; }
      // valor zero daqui em diante: a linha some de todos esses meses, então as marcas também saem
      // (senão voltariam "já pagas" quando o item ganhasse valor de novo)
      if (newCents === 0) for (i = 0; i < mySettled.length; i++) if (mi(mySettled[i].month) >= m) ops.deleteSettled.push(mySettled[i].month);
      return ops;
    }

    var projected = projectedAt(idx, item, m);
    var has = myEntries.some(function (e) { return mi(e.month) === m; });
    if (newCents === projected) { if (has) ops.deleteEntries.push(d1); }
    else ops.upsertEntries.push({ month: d1, amount: newCents });
    // valor zero: a linha sai do mês, a marca sai junto
    if (newCents === 0) for (i = 0; i < mySettled.length; i++) if (mi(mySettled[i].month) === m) ops.deleteSettled.push(mySettled[i].month);
    return ops;
  }

  // Conta corrente: voltar ao automático = apagar o saldo real lançado naquele mês (se houver).
  function planCarryAuto(data, item, month) {
    var m = mi(month), ops = newOps();
    if ((data.entries || []).some(function (e) { return e.item_id === item.id && mi(e.month) === m; })) ops.deleteEntries.push(toDbDate(month));
    return ops;
  }

  // Ligar (on = true) ou desligar a conta corrente de um item.
  // Ligar: os valores que o item já tem DEPOIS do mês inicial passam a valer como saldo real da conta
  //   naquele mês (ops.afetados diz quantos; a tela avisa antes).
  // Desligar: esses mesmos valores são apagados, senão virariam entradas comuns e mexeriam no saldo.
  function planCarry(data, item, on) {
    var ops = newOps(), st = data.settings, i, after = [];
    var start = st && st.balance_start_month ? mi(st.balance_start_month) : null;
    var mine = (data.entries || []).filter(function (e) { return e.item_id === item.id; });
    if (start !== null) after = mine.filter(function (e) { return mi(e.month) > start; });
    ops.item = { carry_over: !!on };
    ops.afetados = after.length;
    if (!on) for (i = 0; i < after.length; i++) ops.deleteEntries.push(toDbDate(after[i].month));
    return ops;
  }

  // Marcar (on = true) ou desmarcar (on = false) um item como pago/recebido num mês.
  // Só mexe na marca, nunca no valor. Se `ops` vier, soma nele (para gravar junto com uma
  // edição de valor); se a marca já está como se pede, não pede nada.
  function planSettle(data, item, month, on, ops) {
    ops = ops || newOps();
    var m = mi(month), d1 = toDbDate(month);
    var has = (data.settled || []).some(function (s) { return s.item_id === item.id && mi(s.month) === m; });
    if (on && !has && ops.addSettled.indexOf(d1) < 0) ops.addSettled.push(d1);
    if (!on && has && ops.deleteSettled.indexOf(d1) < 0) ops.deleteSettled.push(d1);
    return ops;
  }

  // ── compras parceladas / simulações ────────────────────────────────────
  function splitInstallments(totalCents, n) {
    var per = Math.floor(totalCents / n), rem = totalCents - per * n;
    return { per: per, first: per + rem };
  }

  // spec → item + valores no mesmo formato dos dados do banco (id "sim:…" se não vier)
  // spec = { kind, name, start:"AAAA-MM", n:(número|null=sem fim), perCents, firstCents?, type?, card?, dueDay?, id? }
  function expandSpec(spec) {
    var id = spec.id || ('sim:' + Math.random().toString(36).slice(2, 9));
    var start = normMonth(spec.start);
    var n = spec.n && spec.n > 0 ? Math.floor(spec.n) : null;
    var per = Math.trunc(spec.perCents), first = spec.firstCents != null ? Math.trunc(spec.firstCents) : per;
    var type = spec.type;
    if (!type) type = spec.kind === 'entrada' ? (n === 1 ? 'outro' : 'renda') : (n === 1 ? 'outro' : (n ? 'parcela' : 'conta'));
    var item = {
      id: id, kind: spec.kind, type: type, name: String(spec.name || '').trim(), card_name: spec.card || null,
      due_day: spec.dueDay || null, recurring: true, start_month: start + '-01',
      end_month: n ? addMonths(start, n - 1) + '-01' : null, note: null, active: true
    };
    var rates = [{ item_id: id, from_month: start + '-01', amount: first / 100 }];
    if (n !== 1 && first !== per) rates.push({ item_id: id, from_month: addMonths(start, 1) + '-01', amount: per / 100 });
    return { item: item, rates: rates };
  }

  // Junta os dados reais com simulações (itens marcados sim:true; não aparecem no mês)
  function withSims(data, specs) {
    var items = data.items.slice(), rates = data.rates.slice();
    specs.forEach(function (sp, i) {
      var ex = expandSpec(Object.assign({}, sp, { id: 'sim:' + (sp.id || i) }));
      ex.item.sim = true;
      items.push(ex.item);
      ex.rates.forEach(function (r) { rates.push(r); });
    });
    return { items: items, rates: rates, entries: data.entries, settled: data.settled, settings: data.settings, saldoReal: data.saldoReal };
  }


  // ── cenários e formas de pagar ──────────────────────────────────────────
  function minCents(settings) { return cents(settings && settings.min_balance != null ? settings.min_balance : 0); }

  // Linha do tempo sem e com as simulações (specs), do mesmo ponto de partida
  function scenario(data, settings, specs, fromMonth, count) {
    var minC = minCents(settings);
    var base = timeline(buildIndex(data), settings, fromMonth, count);
    var sim = specs && specs.length ? timeline(buildIndex(withSims(data, specs)), settings, fromMonth, count) : base;
    return { base: base, sim: sim, baseSummary: summarize(base, minC), simSummary: summarize(sim, minC), minCents: minC };
  }

  // Uma compra de `totalCents` começando em `start`: à vista (n=1) ou em n parcelas.
  // Cabe quando o menor saldo do período continua ≥ saldo mínimo.
  function waysToPay(data, settings, o) {
    var minC = minCents(settings), horizon = o.horizon || 24, out = [];
    (o.options || [1, 2, 3, 6, 10, 12]).forEach(function (n) {
      var sp = splitInstallments(o.totalCents, n);
      var spec = { kind: 'saida', name: 'compra', start: o.start, n: n, perCents: sp.per, firstCents: sp.first };
      var tl = timeline(buildIndex(withSims(data, [spec])), settings, o.start, Math.max(horizon, n));
      var sum = summarize(tl, minC);
      out.push({
        n: n, per: sp.per, first: sp.first, min: sum.min, minMonth: sum.minMonth,
        status: statusOf(sum.min, minC), fits: sum.min != null && sum.min >= minC
      });
    });
    return out;
  }

  // Menor saldo da janela [k, k+h) depois de gastar `valor` no mês tl[k] (tl = linha do tempo SEM a compra,
  // idx = o índice dela, já com as configurações). A compra baixa o saldo de todos os meses seguintes, menos os
  // que vêm depois de um saldo real lançado na conta corrente (ou do saldo lido da 99Pay): esse saldo recomeça a conta
  // e apaga o efeito da compra (é o que a aba Simular mostra). Sem isso mais à frente, é o menor saldo menos `valor`.
  function worstAfterSpend(idx, tl, k, h, valor) {
    var worst = null, worstMonth = null, erased = false;
    for (var j = k; j < k + h && j < tl.length; j++) {
      if (j > k && restartsAt(idx, mi(tl[j].month))) erased = true;
      var sd = tl[j].saldo;
      if (sd == null) continue;
      var v = erased ? sd : sd - valor;
      if (worst === null || v < worst) { worst = v; worstMonth = tl[j].month; }
    }
    return { min: worst, minMonth: worstMonth };
  }

  // Primeiro mês (a partir de `from`) em que dá para pagar à vista mantendo o mínimo
  // durante `horizon` meses. Devolve null se não houver nos próximos `search` meses.
  function cashFitMonth(data, settings, totalCents, from, search, horizon) {
    var minC = minCents(settings);
    search = search || 24; horizon = horizon || 24;
    var idx = withSettings(buildIndex(data), settings);
    var tl = timeline(idx, settings, from, search + horizon);
    for (var k = 0; k < search; k++) {
      var w = worstAfterSpend(idx, tl, k, horizon, totalCents);
      if (w.min !== null && w.min >= minC) {
        return { month: tl[k].month, minAfter: w.min, minMonth: w.minMonth };
      }
    }
    return null;
  }

  // ── compras planejadas (a aba "Compras", a PRIORIDADES da planilha) ─────
  // Cada compra é avaliada SOZINHA contra o orçamento de hoje, como na planilha: "se eu comprar só
  // isto, no mês previsto, o saldo acumulado aguenta?". Quando uma compra é lançada no orçamento,
  // as outras passam a ser avaliadas já com ela dentro.
  //
  // compra = { id, name, priority (1-5), status ('nada'|'planejado'|'orcando'|'concluido'),
  //            est_amount, final_amount, exec_month, inst_total, inst_count, seq }   (valores em reais)
  // Tudo que sai daqui é em centavos. `today` ("AAAA-MM") vem de fora: o motor nunca olha o relógio.
  //
  // Regras (as da planilha, menos os furos dela):
  //  • valor da compra = valor final, se foi preenchido; senão o estimado;
  //  • mês avaliado = o mês previsto; se ele já passou (ou não existe), o mês de hoje;
  //  • à vista cabe quando o MENOR saldo acumulado dos próximos `horizon` meses, menos o valor, ainda
  //    fica no saldo mínimo ou acima (a planilha olhava até o último mês da tabela);
  //  • parcelado cabe quando o menor saldo, com as parcelas dentro do orçamento, fica no mínimo ou acima
  //    (a planilha só comparava o resultado do mês de início com a parcela e ignorava os outros meses);
  //  • melhor forma: à vista; senão parcelado; senão aguardar (e diz a partir de que mês cabe à vista);
  //  • melhor compra: entre as que cabem à vista e não foram concluídas, a de maior prioridade;
  //    na mesma prioridade, a mais barata; no empate, a cadastrada primeiro.
  var PURCHASE_HORIZON = 24;

  function purchaseValue(p) {
    var fin = p.final_amount == null ? 0 : cents(p.final_amount);
    var est = p.est_amount == null ? 0 : cents(p.est_amount);
    return fin > 0 ? fin : (est > 0 ? est : 0);
  }

  // ctx = { idx, data, settings, minC, horizon, today }
  function evalPurchase(ctx, p) {
    var valor = purchaseValue(p), tm = mi(ctx.today);
    var execM = p.exec_month ? normMonth(p.exec_month) : null;
    var from = execM && mi(execM) > tm ? execM : ctx.today;
    var r = {
      purchase: p, valor: valor, from: from, execMonth: execM, late: !!execM && mi(execM) < tm,
      state: 'ok', cash: null, inst: null, how: null, wait: null
    };
    if (p.status === 'concluido') { r.state = 'concluida'; return r; }
    if (valor <= 0) { r.state = 'sem-valor'; return r; }
    var tl = timeline(ctx.idx, ctx.settings, from, ctx.horizon);
    var sum = summarize(tl, ctx.minC);
    if (sum.min == null) { r.state = 'sem-saldo'; return r; }          // o saldo acumulado ainda nem começou
    var w = worstAfterSpend(ctx.idx, tl, 0, ctx.horizon, valor);        // como no Simular (um saldo real lançado mais à frente apaga o efeito)
    var after = w.min;
    r.cash = { min: sum.min, minMonth: sum.minMonth, after: after, afterMonth: w.minMonth, fits: after >= ctx.minC, missing: Math.max(0, ctx.minC - after) };
    var n = p.inst_count ? Math.floor(Number(p.inst_count)) : 0;
    if (n >= 2) {
      var given = p.inst_total != null && cents(p.inst_total) > 0;
      var total = given ? cents(p.inst_total) : valor;                   // sem total informado: sem juros
      var w = waysToPay(ctx.data, ctx.settings, { totalCents: total, start: from, options: [n], horizon: ctx.horizon })[0];
      r.inst = { n: n, total: total, totalGiven: given, per: w.per, first: w.first, min: w.min, minMonth: w.minMonth, fits: !!w.fits };
    }
    r.how = r.cash.fits ? 'avista' : (r.inst && r.inst.fits ? 'parcelado' : 'aguardar');
    if (r.how === 'aguardar') r.wait = cashFitMonth(ctx.data, ctx.settings, valor, from, 36, ctx.horizon);
    return r;
  }

  function evaluatePurchases(data, settings, list, opts) {
    opts = opts || {};
    var today = normMonth(opts.today);
    var ctx = { idx: withSettings(buildIndex(data), settings), data: data, settings: settings, minC: minCents(settings), horizon: opts.horizon || PURCHASE_HORIZON, today: today };
    // ordem da lista: prioridade maior primeiro; na mesma prioridade, a cadastrada antes (seq do banco)
    var rows = (list || []).map(function (p, i) { return { p: p, i: i }; });
    rows.sort(function (a, b) {
      if (a.p.priority !== b.p.priority) return b.p.priority - a.p.priority;
      if (a.p.seq != null && b.p.seq != null && Number(a.p.seq) !== Number(b.p.seq)) return Number(a.p.seq) - Number(b.p.seq);
      return a.i - b.i;
    });
    var items = rows.map(function (x) { return evalPurchase(ctx, x.p); });
    function better(a, b) {                                             // a vence b? (empate: quem veio antes na lista)
      if (a.purchase.priority !== b.purchase.priority) return a.purchase.priority > b.purchase.priority;
      return a.valor < b.valor;
    }
    var bestCash = null, bestInst = null;
    items.forEach(function (r) {
      if (r.how === 'avista' && (!bestCash || better(r, bestCash))) bestCash = r;
      if (r.how === 'parcelado' && (!bestInst || better(r, bestInst))) bestInst = r;
    });
    var tl0 = timeline(ctx.idx, settings, today, 1)[0];
    return { today: today, minCents: ctx.minC, horizon: ctx.horizon, saldoToday: tl0 ? tl0.saldo : null,
             items: items, best: bestCash, bestInstallment: bestCash ? null : bestInst };
  }

  // Uma compra avaliada -> simulação no formato da aba Simular (how: 'avista' | 'parcelado')
  function purchaseSpec(r, how) {
    var p = r.purchase;
    if (how === 'parcelado' && r.inst) return { kind: 'saida', name: p.name, start: r.from, n: r.inst.n, perCents: r.inst.per, firstCents: r.inst.first, totalCents: r.inst.total };
    return { kind: 'saida', name: p.name, start: r.from, n: 1, perCents: r.valor, firstCents: r.valor, totalCents: r.valor };
  }

  return {
    mi: mi, ms: ms, normMonth: normMonth, addMonths: addMonths, diffMonths: diffMonths, toDbDate: toDbDate, cents: cents,
    buildIndex: buildIndex, inRange: inRange, projectedAt: projectedAt, amountAt: amountAt, installmentAt: installmentAt, isSettled: isSettled,
    mesDaFrase: mesDaFrase, mesesDaFrase: mesesDaFrase, pedidoMarcar: pedidoMarcar, itensParecidos: itensParecidos, isCarry: isCarry, isCarryItem: isCarryItem, isCarryMonth: isCarryMonth, carryAt: carryAt,
    isLive: function (idx, month) { return liveAt(idx, mi(month)); },
    liveOf: function (idx) { return idx.live ? { month: ms(idx.live.m), cents: idx.live.cents, asOf: idx.live.asOf } : null; },
    monthView: monthView, totalsAt: totalsAt, timeline: timeline, statusOf: statusOf, summarize: summarize, reserva: reserva,
    alertaSaldo: alertaSaldo,
    monthReport: monthReport, periodReport: periodReport,
    planEdit: planEdit, planSettle: planSettle, planCarryAuto: planCarryAuto, planCarry: planCarry, newOps: newOps,
    splitInstallments: splitInstallments, expandSpec: expandSpec, withSims: withSims,
    minCents: minCents, scenario: scenario, waysToPay: waysToPay, cashFitMonth: cashFitMonth,
    purchaseValue: purchaseValue, evaluatePurchases: evaluatePurchases, purchaseSpec: purchaseSpec, PURCHASE_HORIZON: PURCHASE_HORIZON
  };
});
