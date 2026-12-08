'use strict';
// Corretor ortográfico (1.6.1): as caixas de texto livre (nome de conta, de simulação e de compra, categoria)
// pedem o corretor do aparelho. No Android (WebView do APK) ele só aparece se a página pedir (spellcheck="true").
// ATENÇÃO: autocomplete="off" no Chromium/Android vira TYPE_TEXT_FLAG_NO_SUGGESTIONS (ImeUtils.computeEditorInfo): o teclado
// deixa de sugerir e de corrigir, mesmo com spellcheck="true". Por isso as caixas com corretor NÃO podem ter autocomplete="off".
// Senha, e-mail, código do convite e valores NÃO ganham corretor. Só dados inventados e sem rede.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(root, ...p), 'utf8');

// Mini-DOM: o bastante para o dom.js carregar e montar uma caixa de texto.
function el(tag) {
  const attrs = {}, kids = [];
  return {
    tagName: String(tag).toUpperCase(), attrs, kids, style: {}, dataset: {}, value: '',
    setAttribute(k, v) { attrs[k] = String(v); }, getAttribute(k) { return k in attrs ? attrs[k] : null; },
    appendChild(c) { kids.push(c); return c; }, addEventListener() {}, removeEventListener() {},
    classList: { add() {}, remove() {}, toggle() {} }, querySelector() { return null; }, querySelectorAll() { return []; }
  };
}
function carregaDom() {
  const document = {
    createElement: el, createElementNS: (ns, t) => el(t), createTextNode: (t) => ({ nodeType: 3, text: String(t) }),
    body: el('body'), documentElement: el('html'), addEventListener() {}, querySelector() { return null; }, getElementById() { return null; }
  };
  const window = { Format: require('../docs/js/format.js'), document, addEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }), navigator: {}, location: { protocol: 'https:' } };
  vm.runInContext(read('docs', 'js', 'dom.js'), vm.createContext({ window, document, console, setTimeout, clearTimeout, navigator: window.navigator, location: window.location }), { filename: 'dom.js' });
  return window.App.dom;
}

test('dom.textInput: liga o corretor (spellcheck e autocorrect), NÃO põe autocomplete=off, mantém o resto e repassa o que vier', () => {
  const d = carregaDom();
  const calls = [];
  const x = d.textInput({ maxlength: 80, placeholder: 'Ex.: Nubank', value: 'Enel', 'aria-label': 'Nome', on: { input: (e) => calls.push(e) } });
  assert.equal(x.tagName, 'INPUT');
  assert.equal(x.attrs.type, 'text');
  assert.equal(x.attrs['class'], 'entrada');
  assert.equal(x.attrs.spellcheck, 'true');
  assert.equal(x.attrs.autocorrect, 'on');
  assert.equal(x.attrs.autocomplete, undefined);   // autocomplete=off desligaria as sugestões do teclado no Android
  assert.equal(x.attrs.maxlength, '80');
  assert.equal(x.attrs.placeholder, 'Ex.: Nubank');
  assert.equal(x.attrs['aria-label'], 'Nome');
  assert.equal(x.value, 'Enel');
  // sem argumentos também funciona
  assert.equal(d.textInput().attrs.spellcheck, 'true');
});

test('dom.textInput: quem chama pode trocar o padrão (ex.: tirar o corretor de um campo)', () => {
  const d = carregaDom();
  const x = d.textInput({ spellcheck: 'false', autocorrect: 'off' });
  assert.equal(x.attrs.spellcheck, 'false');
  assert.equal(x.attrs.autocorrect, 'off');
});

test('campo de valor (dinheiro) não ganha corretor', () => {
  const d = carregaDom();
  const m = d.moneyInput(0);
  assert.equal(m.attrs.spellcheck, undefined);
  assert.equal(m.attrs.autocorrect, undefined);
  assert.equal(m.attrs.inputmode, 'decimal');
});

test('telas: nome do item (editar e novo), simulação, compra, categoria, loja, modelo e lembrete do convite usam d.textInput', () => {
  const sheets = read('docs', 'js', 'sheets.js');
  const sim = read('docs', 'js', 'sim-view.js');
  const account = read('docs', 'js', 'account-view.js');
  assert.equal((sheets.match(/\bd\.textInput\(/g) || []).length, 2, 'sheets.js: nome do item ao editar e ao criar');
  assert.equal((sim.match(/\bd\.textInput\(/g) || []).length, 5, 'sim-view.js: nome da simulação, nome da compra, categoria, loja e modelo');
  assert.equal((account.match(/\bd\.textInput\(/g) || []).length, 1, 'account-view.js: lembrete do convite');
  assert.match(sheets, /var name = d\.textInput\(\{ maxlength: 80, value: item\.name \}\);/);
  assert.match(sheets, /var name = d\.textInput\(\{ maxlength: 80, placeholder: 'Ex\.: Nubank, Internet, Salário' \}\);/);
  assert.match(sim, /var cat = d\.textInput\(\{ maxlength: 40,/);
  // nomes de loja/pessoa, modelo e lembrete: o teclado sugere, mas não troca a palavra sozinho
  assert.match(sim, /var sup = d\.textInput\(\{ maxlength: 80, autocorrect: 'off',/);
  assert.match(sim, /var mod = d\.textInput\(\{ maxlength: 80, autocorrect: 'off',/);
  assert.match(account, /var nota = d\.textInput\(\{ maxlength: 120, autocorrect: 'off',/);
});

test('nenhuma caixa com corretor (d.textInput) pede autocomplete="off": no Android isso desliga o teclado inteligente', () => {
  const dir = path.join(root, 'docs', 'js');
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.js'))) {
    read('docs', 'js', f).split('\n').forEach((linha, i) => {
      if (/\bd\.textInput\(/.test(linha)) assert.doesNotMatch(linha, /autocomplete\s*:\s*'off'/, `${f}:${i + 1} usa d.textInput com autocomplete off`);
    });
  }
  // e a própria função não pode trazê-lo de fábrica
  const dom = read('docs', 'js', 'dom.js');
  const corpo = dom.slice(dom.indexOf('function textInput('), dom.indexOf('// Grupo de botões'));
  assert.doesNotMatch(corpo, /autocomplete\s*:/);
});

test('guarda: nenhuma caixa de texto livre nova pode ficar sem decisão (usar d.textInput ou entrar na lista de exceções)', () => {
  // Exceções de propósito (corretor ali só atrapalha): nome da pessoa no cadastro (autocomplete=name, do navegador) e
  // código do convite (2 telas: maiúsculas, sem sugestão).
  const EXCECOES = { 'auth-view.js': 3 };
  const dir = path.join(root, 'docs', 'js');
  const achou = {};
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.js'))) {
    const src = read('docs', 'js', f);
    // uma caixa "crua": h('input', { ... type: 'text' ... })
    const n = (src.match(/h\('input',\s*\{[^}]*type:\s*'text'/g) || []).length;
    if (f === 'dom.js') continue;   // moneyInput (valor) e textInput (o próprio corretor) moram aqui
    if (n) achou[f] = n;
  }
  assert.deepEqual(achou, EXCECOES,
    'Há uma caixa de texto livre fora da lista. Se for um nome/descrição, use d.textInput({...}); se não for (código, nome de pessoa...), acrescente aqui de propósito.');
});

test('e-mail, senha e código do convite continuam sem corretor', () => {
  const auth = read('docs', 'js', 'auth-view.js');
  assert.match(auth, /type: 'email'[^}]*spellcheck: 'false'/);
  assert.equal((auth.match(/autocapitalize: 'characters', spellcheck: 'false'/g) || []).length, 2, 'código do convite nas 2 telas');
  assert.doesNotMatch(read('docs', 'js', 'account-view.js'), /type: 'password'[^}]*spellcheck: 'true'/);
});

test('só arquivos que já existiam (desde a 1.6.1): index.html, sw.js e a lista de arquivos ficam como estão', () => {
  assert.match(read('docs', 'js', 'app.js'), /App\.version = '1\.(?:6\.[1-9]\d*|7\.\d+|8\.\d+|9\.\d+|10\.\d+)';/);   // 1.7.0 trouxe o fichário e o Pluggy, sem arquivo novo
  const idx = read('docs', 'index.html');
  assert.doesNotMatch(idx, /corretor|textInput/);          // o carregador não precisa saber disso
  assert.equal(fs.existsSync(path.join(root, 'docs', 'js', 'corretor.js')), false);
});
