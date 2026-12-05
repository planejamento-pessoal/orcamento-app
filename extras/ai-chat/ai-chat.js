/* Chat com IA do Orçamento (NÃO ligado ao app ainda: veja LEIA-ME.md, passo 4).
   Regras: a IA só entende a frase; quem calcula e grava é o app, com o login da pessoa, depois do "Confirmar".
   Depende de: App.data.askAI(body) (3 linhas no data.js, no LEIA-ME), App.data.createItem, App.state, App.index(), Engine (E). */
(function () {
  'use strict';
  var E = window.Engine, F = window.Format;
  var NOMES = { groq: 'Groq', gemini: 'Gemini', openrouter: 'OpenRouter' };
  var ERROS = { ia_indisponivel: 'Nenhuma IA respondeu agora (limite grátis ou instabilidade). Tente em instantes.', sem_permissao: 'Só quem edita o orçamento pode usar o chat.',
    limite_pedidos: 'Muitos pedidos seguidos. Espere alguns minutos.', imagem_grande: 'Foto grande demais. Tire outra mais leve.', funcao_nao_configurada: 'O chat ainda não foi configurado no Supabase.' };

  function el(t, c, x) { var e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; }
  function brl(c) { return F && F.money ? F.money(c) : 'R$ ' + (c / 100).toFixed(2).replace('.', ','); }

  // Foto -> base64 menor (lado máx. 1280px, JPEG 0.8) para caber no limite e gastar menos da cota grátis.
  function lerFoto(file) {
    return new Promise(function (ok, no) {
      var img = new Image(), url = URL.createObjectURL(file);
      img.onload = function () {
        var k = Math.min(1, 1280 / Math.max(img.width, img.height)), c = document.createElement('canvas');
        c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
        ok({ mime: 'image/jpeg', base64: c.toDataURL('image/jpeg', 0.8).split(',')[1] });
      };
      img.onerror = function () { URL.revokeObjectURL(url); no(new Error('foto')); };
      img.src = url;
    });
  }

  // QUERY: o próprio motor do app soma (nenhum valor sai do aparelho).
  function responderQuery(q) {
    var st = App.state, data = st.data, idx = App.index(), tot = 0, linhas = {}, m;
    var ms = []; for (m = E.mi(q.de); m <= E.mi(q.ate); m++) ms.push(E.ms(m));
    data.items.forEach(function (it) {
      if (q.tipo !== 'ambos' && (q.tipo === 'saida') !== (it.kind === 'saida')) return;
      if (q.item && it.name.toLowerCase().indexOf(q.item.toLowerCase()) < 0) return;
      ms.forEach(function (mm) { var c = E.amountAt(idx, it, mm).cents; tot += c; linhas[it.name] = (linhas[it.name] || 0) + c; });
    });
    var nomes = Object.keys(linhas).filter(function (n) { return linhas[n]; }).sort(function (a, b) { return linhas[b] - linhas[a]; });
    var txt = 'Total de ' + q.de + (q.ate !== q.de ? ' a ' + q.ate : '') + ': ' + brl(tot) + '.';
    if (q.agrupar === 'item') txt += '\n' + nomes.slice(0, 10).map(function (n) { return n + ': ' + brl(linhas[n]); }).join('\n');
    return txt;
  }

  // Resumo agregado para a análise (CHAT): só totais por mês e por item dos próximos/últimos meses. Nada de nomes de pessoas ou contas.
  function contexto() {
    var data = App.state.data, idx = App.index(), cur = E.mi(App.state.month), out = [];
    for (var m = cur - 2; m <= cur + 2; m++) {
      var s = 0, e = 0, top = [];
      data.items.forEach(function (it) { var c = E.amountAt(idx, it, E.ms(m)).cents; if (!c) return; if (it.kind === 'saida') { s += c; top.push([it.name, c]); } else e += c; });
      top.sort(function (a, b) { return b[1] - a[1]; });
      out.push(E.ms(m) + ': entra ' + brl(e) + '; sai ' + brl(s) + '; maiores: ' + top.slice(0, 5).map(function (t) { return t[0] + ' ' + brl(t[1]); }).join(', '));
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
    if (p.intent === 'ADD_RECURRING') return App.data.createItem(itemBase(p, true), [{ from_month: E.toDbDate(p.inicio), amount: v }], []);
    var mes = p.data.slice(0, 7);   // lançamento único: item sem repetição, com o valor só naquele mês
    return App.data.createItem(itemBase(p, false), [], [{ month: E.toDbDate(mes), amount: v }]);
  }

  function montar(raiz) {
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
        (rec ? 'de ' + p.inicio + (p.fim ? ' até ' + p.fim + ' (' + p.meses.length + ' meses)' : ' sem data final') : 'em ' + p.data));
      var ok = el('button', 'ia-ok', 'Confirmar Lançamento'), no = el('button', 'ia-no', 'Cancelar');
      ok.onclick = function () { ok.disabled = no.disabled = true; gravar(p).then(function (r) { ok.remove(); no.remove(); b.appendChild(el('div', 'ia-selo', r && r.ok ? 'Gravado.' : 'Não gravou: ' + ((r && r.error) || 'erro'))); if (r && r.ok && App.render) App.render(true); }); };
      no.onclick = function () { ok.remove(); no.remove(); b.appendChild(el('div', 'ia-selo', 'Cancelado.')); };
      b.appendChild(ok); b.appendChild(no); selo(b, prov);
    }

    function enviar() {
      var m = txt.value.trim(); if (!m && !foto) return;
      add('eu', m || '(foto)'); txt.value = ''; env.disabled = true;
      var corpo = { mensagem: m, provedor: sel.value === 'auto' ? undefined : sel.value, historico: hist.slice(-6), contexto: /analis|dica|compar|economiz|resum|por que|sugest/i.test(m) ? contexto() : undefined, imagem: foto || undefined };
      foto = null; btnCam.textContent = '📷'; hist.push({ papel: 'eu', texto: m });
      App.data.askAI(corpo).then(function (r) {
        env.disabled = false;
        if (!r || !r.ok) return add('ia', ERROS[r && r.codigo] || 'Não consegui responder agora.');
        var b;
        if (r.intent === 'QUERY') { b = add('ia', responderQuery(r)); selo(b, r.provedor); }
        else if (r.intent === 'CHAT') { b = add('ia', r.texto); selo(b, r.provedor); hist.push({ papel: 'ia', texto: r.texto.slice(0, 300) }); }
        else if (r.intent === 'ADD_SINGLE' || r.intent === 'ADD_RECURRING') cartao(r, r.provedor);
        else add('ia', 'Não entendi. Diga o que, quanto e quando (ex.: "mercado 89,90 ontem").');
      });
    }
    env.onclick = enviar; txt.onkeydown = function (e) { if (e.key === 'Enter') enviar(); };
    var aviso = el('div', 'ia-aviso', 'As IAs gratuitas podem guardar o que você enviar. A análise recebe só totais por mês e item; fotos vão inteiras. Nada é gravado sem o seu "Confirmar".');
    var barra = el('div', 'ia-barra'); [btnCam, txt, env].forEach(function (x) { barra.appendChild(x); });
    [aviso, sel, log, barra, cam].forEach(function (x) { raiz.appendChild(x); });
  }
  window.AIChat = { montar: montar };
})();
