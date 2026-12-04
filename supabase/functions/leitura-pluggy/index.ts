// =============================================================================
// leitura-pluggy  ·  lê cofrinho da 99Pay, Avenue e faturas de cartão (via MeuPluggy / Pluggy)
//                    SOMENTE LEITURA
// =============================================================================
// Para que serve
//   O app chama esta função quando o admin abre a seção Investimentos ou o Mês
//   ("ao_abrir") ou toca em "Ler agora" ("manual"), dizendo QUAL área quer ler:
//     cofrinho       pacotes do cofrinho da 99Pay (cada "caixinha" ou investimento) e o que entrou/saiu por mês
//     internacional  posições e saldo da Avenue (em dólar, na moeda original)
//     faturas        fatura fechada de cada cartão da Caixa, do PicPay e do Inter
//   Ela pergunta à Pluggy o que o MeuPluggy enxerga e guarda o resultado nas tabelas
//   pluggy_reads (diário) e pluggy_snapshots (última leitura boa), criadas por
//   supabase/05_leitura_pluggy.sql. O app só MOSTRA esses números; a única exceção é a
//   fatura, que o app copia para o mês de pagamento quando ele está vazio (e só nesse caso).
//
// O que ela NUNCA faz
//   - Não cria pagamento, Pix, transferência, resgate, aplicação nem ordem de qualquer tipo.
//     Para a Pluggy só saem chamadas de LEITURA (veja chamadaPermitida); qualquer outra é
//     recusada antes de ir à rede. Não pede atualização do MeuPluggy (a Pluggy não deixa).
//   - Não devolve nem guarda número de conta ou de cartão (só os 4 últimos dígitos do cartão),
//     CPF, nome do titular, descrição de compra, ID da Pluggy ou chave. Movimentos do cofrinho
//     são somados por mês dentro da função: só os totais são guardados, nunca linha a linha.
//   - Não usa a chave secreta do Supabase (service_role). Fala com o banco COMO a pessoa que está
//     logada (repassa o login dela) e o banco decide se é admin.
//   - Não escreve valores nem chaves nos logs: só "qual chamada", "código HTTP" e contagens.
//
// Ordem das coisas (a Pluggy só é chamada depois que o BANCO autoriza)
//   1. confere o pedido (método, origem, login, área);
//   2. pluggy_start_read: o banco confere se é admin e aplica os limites DA ÁREA (6 h entre
//      leituras "ao abrir", 30 s entre manuais, 24 por dia, uma por vez). Se não permitir, para aqui;
//   3. Pluggy: POST /auth e, para cada conexão da área, GET /items/{id}, /accounts, /investments
//      (+ movimentos) ou /bills;
//   4. pluggy_finish_read: grava o resultado (ou o código do erro). Sempre tenta fechar a leitura.
//
// Segredos e variáveis (painel do Supabase: Edge Functions > Secrets; só VOCÊ digita)
//   PLUGGY_CLIENT_ID, PLUGGY_CLIENT_SECRET   os mesmos da função saldo-99pay
//   APP_ORIGIN           endereço do app, ex.: https://planejamento-pessoal.github.io
//   PLUGGY_ITEM_ID       conexão da 99Pay (a mesma da saldo-99pay)          -> área cofrinho
//   PLUGGY_ITEM_AVENUE   conexão da Avenue                                  -> área internacional
//   PLUGGY_ITEM_CAIXA, PLUGGY_ITEM_PICPAY, PLUGGY_ITEM_INTER                -> área faturas
//                        (basta ter UMA; a que faltar simplesmente não é lida)
//   SUPABASE_URL         o Supabase preenche sozinho
//
// Esta função precisa ser publicada com "Verify JWT" DESLIGADO: quem confere o login é o
// banco (passo 2). Sem login válido de admin, nada chega à Pluggy.
// =============================================================================

type Env = { get(nome: string): string | undefined };
// deno-lint-ignore no-explicit-any
type Corpo = any;
type Resp = { http: number; corpo: Corpo };
type Deps = {
  // deno-lint-ignore no-explicit-any
  fetch?: (url: string, init?: any) => Promise<Response>;
  agora?: () => Date;
  relogio?: () => number; // milissegundos (só para medir o prazo; os testes trocam)
  tempoLimiteMs?: number;
  prazoMs?: number;
};
type Ctx = {
  // deno-lint-ignore no-explicit-any
  fetch: (url: string, init?: any) => Promise<Response>;
  tempoLimiteMs: number;
  relogio: () => number;
  fim: number;
};
type Area = "cofrinho" | "internacional" | "faturas";
type BancoCartao = "caixa" | "picpay" | "inter";
type Itens = { cofrinho: string; internacional: string; caixa: string; picpay: string; inter: string };
type Cfg = { clientId: string; clientSecret: string; itens: Itens; appOrigin: string; supabaseUrl: string };
type LigacaoBanco = { url: string; auth: string; apikey: string };
type Diag = Record<string, number | string>;
type Resultado = { payload: Corpo; qtd: number; dadoEm: number; status: string | null; diag: Diag };
type Lista = { http: number; itens: Corpo[] | null; parcial: boolean };

const FN = "leitura-pluggy";
const PLUGGY = "https://api.pluggy.ai";
const TEMPO_LIMITE_MS = 8000;
const PRAZO_TOTAL_MS = 45000;
const AREAS: Area[] = ["cofrinho", "internacional", "faturas"];
const ORIGENS = ["ao_abrir", "manual"];
const BANCOS: BancoCartao[] = ["caixa", "picpay", "inter"];
const RPCS_DO_BANCO = ["pluggy_start_read", "pluggy_finish_read"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LIMITE_CENTAVOS = 99999999999; // o mesmo teto da tabela (999.999.999,99)
const MESES_DE_MOVIMENTO = 6; // o mês atual e os 5 anteriores
const MAX_INVESTIMENTOS_COM_MOVIMENTO = 20;
const MAX_CARTOES_POR_BANCO = 6;
const MAX_FATURAS_POR_CARTAO = 12;
const MAX_PACOTES = 40;
const MAX_POSICOES = 200;
const MAX_TEXTO_PAYLOAD = 50000;
// A Pluggy responde assim quando o MeuPluggy não libera um tipo de dado (é diferente de "caiu").
const INDISPONIVEL = [400, 403, 404];
const CONSULTA_PERMITIDA = ["itemId", "type", "pageSize", "accountId", "from"];

// Todos os códigos que esta função devolve em { ok:false, codigo } (o app traduz cada um).
export const CODIGOS = [
  // o banco não deixou (limites)
  "em_andamento", "limite_diario", "intervalo",
  // pedido / acesso
  "sem_login", "sem_permissao", "origem_invalida", "area_invalida", "origem_nao_permitida",
  "funcao_nao_configurada", "area_nao_configurada", "use_post",
  // banco de dados
  "banco_sem_migracao", "banco_indisponivel", "gravacao_falhou",
  // Pluggy / MeuPluggy
  "pluggy_login_recusado", "pluggy_limite", "pluggy_indisponivel", "item_nao_encontrado",
  "pluggy_resposta_inesperada", "produto_indisponivel", "sem_hora_do_dado",
  // bug nosso
  "erro_interno",
];

const CABECALHOS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-robots-tag": "noindex, nofollow",
};

// Uma falha "esperada" da leitura: leva o código que o app entende e onde ela aconteceu.
class Falha extends Error {
  codigo: string;
  statusItem: string | null;
  etapa: string;
  http: number | null;
  banco: string | null;
  constructor(codigo: string, statusItem: string | null = null, etapa = "", http: number | null = null, banco: string | null = null) {
    super(codigo);
    this.codigo = codigo;
    this.statusItem = statusItem;
    this.etapa = etapa;
    this.http = http;
    this.banco = banco;
  }
}

// ---------------------------------------------------------------- utilidades

function resposta(corpo: unknown, status: number, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(corpo), { status, headers: { ...CABECALHOS, ...extra } });
}

// Cabeçalhos de CORS: só para o endereço do app (APP_ORIGIN). CORS não é segurança de verdade
// (quem manda é o login, conferido pelo banco), mas impede outros sites de ler a resposta.
function cabecalhosCors(req: Request, origem: string): Record<string, string> {
  const pedidos = (req.headers.get("access-control-request-headers") ?? "").toLowerCase().trim();
  const permitidos = /^[a-z0-9,\- ]{1,200}$/.test(pedidos)
    ? pedidos
    : "authorization, apikey, content-type, x-client-info";
  return {
    "access-control-allow-origin": origem,
    "access-control-allow-methods": "POST, OPTIONS",
    "access-control-allow-headers": permitidos,
    "access-control-max-age": "600",
    "vary": "Origin",
  };
}

// "https://site.com/pasta/" vira "https://site.com". Vazio ou inválido vira "".
function origemDe(txt: string): string {
  try {
    const u = new URL(txt);
    return u.protocol === "https:" || u.protocol === "http:" ? u.origin : "";
  } catch {
    return "";
  }
}

// Única porta de saída para a Pluggy: só estas combinações método + caminho (todas de LEITURA,
// menos o /auth, que só troca Client ID + Client Secret por uma chave temporária).
export function chamadaPermitida(metodo: string, caminho: string): boolean {
  const u = "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";
  const regras: Array<[string, RegExp]> = [
    ["POST", /^\/auth$/],
    ["GET", new RegExp("^/items/" + u + "$")],
    ["GET", /^\/accounts$/],
    ["GET", /^\/investments$/],
    ["GET", new RegExp("^/investments/" + u + "/transactions$")],
    ["GET", /^\/bills$/],
  ];
  return regras.some(([m, r]) => m === metodo && r.test(caminho));
}

// Pedido HTTP com limite de tempo (por chamada e, para a Pluggy, no total: "comPrazo"). Resposta
// com erro HTTP NÃO lança: volta em { http }. Só lança (Error "rede") se a conexão falhar, estourar
// o tempo ou o prazo total acabar. O prazo NÃO vale para o banco: fechar a leitura tem que ser possível
// mesmo depois de a Pluggy ter demorado. Nunca registra valores.
async function pedir(
  ctx: Ctx,
  rotulo: string,
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string },
  comPrazo: boolean,
): Promise<Resp> {
  if (comPrazo && ctx.relogio() > ctx.fim) {
    console.log(JSON.stringify({ fn: FN, chamada: rotulo, erro: "prazo" }));
    throw new Error("rede");
  }
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ctx.tempoLimiteMs);
  try {
    const r = await ctx.fetch(url, { ...init, signal: ctl.signal });
    const texto = await r.text();
    let corpo: Corpo = null;
    try {
      corpo = texto ? JSON.parse(texto) : null;
    } catch {
      corpo = null;
    }
    console.log(JSON.stringify({ fn: FN, chamada: rotulo, http: r.status }));
    return { http: r.status, corpo };
  } catch {
    console.log(JSON.stringify({ fn: FN, chamada: rotulo, erro: "rede" }));
    throw new Error("rede");
  } finally {
    clearTimeout(timer);
  }
}

async function chamarPluggy(
  ctx: Ctx,
  metodo: string,
  caminho: string,
  opc: { chave?: string; consulta?: Record<string, string>; corpo?: unknown } = {},
): Promise<Resp> {
  if (!chamadaPermitida(metodo, caminho)) throw new Error("chamada_nao_permitida");
  const alvo = new URL(PLUGGY + caminho);
  for (const [k, v] of Object.entries(opc.consulta ?? {})) {
    if (!CONSULTA_PERMITIDA.includes(k)) throw new Error("chamada_nao_permitida");
    alvo.searchParams.set(k, v);
  }
  const cab: Record<string, string> = { accept: "application/json" };
  if (opc.corpo !== undefined) cab["content-type"] = "application/json";
  if (opc.chave) cab["x-api-key"] = opc.chave;
  const rotulo = "pluggy " + metodo + " " + caminho.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, ":id");
  return pedir(ctx, rotulo, alvo.toString(), {
    method: metodo,
    headers: cab,
    body: opc.corpo !== undefined ? JSON.stringify(opc.corpo) : undefined,
  }, true);
}

// Chama uma das 2 funções do banco, COMO a pessoa logada (repassa o login dela).
async function chamarBanco(ctx: Ctx, banco: LigacaoBanco, nome: string, args: Record<string, unknown>): Promise<Resp> {
  if (!RPCS_DO_BANCO.includes(nome)) throw new Error("chamada_nao_permitida");
  const cab: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json",
    authorization: banco.auth,
  };
  if (banco.apikey) cab.apikey = banco.apikey;
  return pedir(ctx, "banco " + nome, banco.url + "/rest/v1/rpc/" + nome, {
    method: "POST",
    headers: cab,
    body: JSON.stringify(args),
  }, false);
}

// ------------------------------------------------------- conversões de dados

// reais (número da Pluggy) -> centavos inteiros; null se não for número ou passar do teto da tabela
function centavos(x: unknown): number | null {
  if (typeof x !== "number" || !Number.isFinite(x)) return null;
  const c = Math.round(x * 100);
  if (!Number.isSafeInteger(c) || Math.abs(c) > LIMITE_CENTAVOS) return null;
  return c === 0 ? 0 : c;
}

// Texto curto e limpo (sem controle, sem espaços repetidos, sem metade de emoji), ou null se ficar vazio.
function limpa(x: unknown, max: number): string | null {
  if (typeof x !== "string") return null;
  let t = x
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, " ")
    .replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "?")
    .replace(/\s+/g, " ")
    .trim();
  if (t.length > max) t = t.slice(0, max);
  if (/[\ud800-\udbff]$/.test(t)) t = t.slice(0, -1);
  t = t.trim();
  return t ? t : null;
}

function moeda(x: unknown): string | null {
  return typeof x === "string" && /^[A-Za-z]{3}$/.test(x.trim()) ? x.trim().toUpperCase() : null;
}

// "2024-04-10T00:00:00.000Z", "2023-07-20T00:00:00" ou "2022-01-03" -> "2024-04-10" (sem converter fuso:
// a data que o banco mostra é a que vale). null se não for uma data de calendário real.
function dia(x: unknown): string | null {
  if (typeof x !== "string") return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(x.trim());
  if (!m) return null;
  const a = Number(m[1]), me = Number(m[2]), d = Number(m[3]);
  if (a < 2000 || a > 2100 || me < 1 || me > 12 || d < 1 || d > 31) return null;
  const t = new Date(Date.UTC(a, me - 1, d));
  if (t.getUTCFullYear() !== a || t.getUTCMonth() !== me - 1 || t.getUTCDate() !== d) return null;
  return m[0];
}

function statusDoItem(x: unknown): string | null {
  return typeof x === "string" && /^[A-Z_]{1,30}$/.test(x) ? x : null;
}

// Os últimos n meses (inclusive o atual) como "AAAA-MM", do mais antigo para o mais novo.
function ultimosMeses(agora: Date, n: number): string[] {
  const r: string[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(agora.getUTCFullYear(), agora.getUTCMonth() - i, 1));
    r.push(d.getUTCFullYear() + "-" + String(d.getUTCMonth() + 1).padStart(2, "0"));
  }
  return r;
}

// Para achar o mesmo pacote nas duas listas (reserva e investimento): sem maiúsculas, acento ou espaço sobrando.
function chaveDeNome(nome: string, moedaCod: string): string {
  return nome.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim() + "|" + moedaCod;
}

// ------------------------------------------------------------- leitura na Pluggy

function codigoHttp(http: number, etapa: "login" | "item" | "contas" | "invest" | "faturas"): string {
  if (http === 429) return "pluggy_limite";
  if (http >= 500) return "pluggy_indisponivel";
  if (etapa === "login" && (http === 400 || http === 401 || http === 403)) return "pluggy_login_recusado";
  if (http === 401) return "pluggy_login_recusado"; // a chave acabou de ser dada e foi recusada
  if (etapa === "item" && http === 404) return "item_nao_encontrado";
  if (etapa === "contas" && http === 404) return "item_nao_encontrado";
  if (http === 403) return "produto_indisponivel";
  return "pluggy_resposta_inesperada";
}

// Troca Client ID + Client Secret por uma chave que vale 2 horas.
async function entrar(ctx: Ctx, cfg: Cfg): Promise<string> {
  const login = await chamarPluggy(ctx, "POST", "/auth", {
    corpo: { clientId: cfg.clientId, clientSecret: cfg.clientSecret },
  });
  if (login.http !== 200) throw new Falha(codigoHttp(login.http, "login"), null, "login", login.http);
  const apiKey = typeof login.corpo?.apiKey === "string" ? login.corpo.apiKey : "";
  if (!apiKey) throw new Falha("pluggy_resposta_inesperada", null, "login", 200);
  return apiKey;
}

// Situação e hora da última sincronização do MeuPluggy (a hora do DADO, não a desta leitura).
async function lerItem(ctx: Ctx, chave: string, itemId: string, agora: Date, banco: string | null = null): Promise<{ status: string | null; ultima: number }> {
  const it = await chamarPluggy(ctx, "GET", "/items/" + itemId, { chave });
  if (it.http !== 200) throw new Falha(codigoHttp(it.http, "item"), null, "item", it.http, banco);
  const status = statusDoItem(it.corpo?.status);
  const ult = typeof it.corpo?.lastUpdatedAt === "string" ? Date.parse(it.corpo.lastUpdatedAt) : NaN;
  if (!Number.isFinite(ult) || ult < Date.parse("2000-01-01T00:00:00Z") || ult > agora.getTime() + 3600000) {
    throw new Falha("sem_hora_do_dado", status, "item", 200, banco);
  }
  return { status, ultima: ult };
}

// Lista paginada da Pluggy. "parcial" = veio só parte dos registros (melhor recusar do que mostrar pela metade).
async function listar(ctx: Ctx, chave: string, caminho: string, consulta: Record<string, string>): Promise<Lista> {
  const r = await chamarPluggy(ctx, "GET", caminho, { chave, consulta });
  if (r.http !== 200) return { http: r.http, itens: null, parcial: false };
  const itens: Corpo[] | null = Array.isArray(r.corpo?.results) ? r.corpo.results : null;
  if (!itens) return { http: 200, itens: null, parcial: false };
  const total = Number(r.corpo?.total);
  return { http: 200, itens, parcial: Number.isFinite(total) && total > itens.length };
}

// Igual a "listar", mas falha de rede vira http 0 em vez de derrubar a leitura inteira (usada onde o dado é secundário).
async function listarTolerante(ctx: Ctx, chave: string, caminho: string, consulta: Record<string, string>): Promise<Lista> {
  try {
    return await listar(ctx, chave, caminho, consulta);
  } catch (e) {
    if (e instanceof Error && e.message === "rede") return { http: 0, itens: null, parcial: false };
    throw e;
  }
}

// ---- área "cofrinho": pacotes da 99Pay

// Soma, por mês, o que entrou e o que saiu do investimento. Só os totais saem daqui; nenhuma linha de movimento.
function somarMovimentos(itens: Corpo[], janela: string[], diag: Diag): Record<string, { in: number; out: number }> {
  const r: Record<string, { in: number; out: number }> = {};
  const conta = (k: string) => { diag[k] = (Number(diag[k]) || 0) + 1; };
  for (const t of itens) {
    if (!t || typeof t !== "object") continue;
    const d = dia(t.date) ?? dia(t.tradeDate);
    if (!d) { conta("mov_sem_data"); continue; }
    const mes = d.slice(0, 7);
    if (!janela.includes(mes)) continue;
    let sentido: "in" | "out" | null = null;
    if (t.type === "BUY") sentido = "in"; // aplicação: dinheiro entrou no pacote
    else if (t.type === "SELL") sentido = "out"; // resgate: dinheiro saiu do pacote
    else if (t.type === "TRANSFER") sentido = t.movementType === "CREDIT" ? "in" : t.movementType === "DEBIT" ? "out" : null;
    // rendimento (INTEREST), imposto (TAX) e amortização não são "o que eu coloquei"
    if (!sentido) { conta("mov_ignorados"); continue; }
    const v = centavos(typeof t.amount === "number" ? t.amount : t.netAmount);
    if (v === null) { conta("mov_sem_valor"); continue; }
    const o = r[mes] ?? (r[mes] = { in: 0, out: 0 });
    o[sentido] = Math.min(LIMITE_CENTAVOS, o[sentido] + Math.abs(v));
  }
  return r;
}

async function lerCofrinho(ctx: Ctx, chave: string, itemId: string, agora: Date): Promise<Resultado> {
  const info = await lerItem(ctx, chave, itemId, agora);
  const diag: Diag = { contas: 0, reservas: 0, invest: 0, descartados: 0, duplicados: 0, mov_ok: 0, mov_falhou: 0, invest_indisponivel: 0 };
  const contaDiag = (k: string) => { diag[k] = (Number(diag[k]) || 0) + 1; };

  // 1) Reservas da conta (as "caixinhas"): é onde a Pluggy mostra pacotes que NÃO são investimento.
  const ac = await listar(ctx, chave, "/accounts", { itemId, type: "BANK", pageSize: "500" });
  if (ac.http !== 200) throw new Falha(codigoHttp(ac.http, "contas"), info.status, "contas", ac.http);
  if (!ac.itens || ac.parcial) throw new Falha("pluggy_resposta_inesperada", info.status, "contas", 200);
  const reservas: Corpo[] = [];
  for (const c of ac.itens) {
    if (!c || typeof c !== "object") continue;
    diag.contas = Number(diag.contas) + 1;
    const lista = c.bankData?.reservedBalances;
    if (!Array.isArray(lista)) continue;
    for (const r of lista) {
      const nome = limpa(r?.name, 80);
      const valores: Corpo[] = Array.isArray(r?.availableAmounts) ? r.availableAmounts : [];
      let mo: string | null = null;
      let soma = 0;
      let n = 0;
      for (const a of valores) {
        const m = moeda(a?.currencyCode);
        const cts = centavos(a?.amount);
        if (!m || cts === null) continue;
        if (mo === null) mo = m;
        if (m !== mo) continue; // faixas em outra moeda não se somam
        soma += cts;
        n++;
      }
      if (!nome || mo === null || n === 0 || Math.abs(soma) > LIMITE_CENTAVOS) { contaDiag("descartados"); continue; }
      reservas.push({ nome, origem: "reserva", moeda: mo, saldo: soma });
      diag.reservas = Number(diag.reservas) + 1;
    }
  }

  // 2) Investimentos (o cofrinho da 99Pay pode aparecer aqui, com movimentos).
  const iv = await listar(ctx, chave, "/investments", { itemId, pageSize: "500" });
  const candidatos: Array<{ id: string | null; nome: string; moeda: string; saldo: number }> = [];
  if (iv.http === 200) {
    if (!iv.itens || iv.parcial) throw new Falha("pluggy_resposta_inesperada", info.status, "invest", 200);
    for (const i of iv.itens) {
      if (!i || typeof i !== "object") continue;
      if (i.status === "TOTAL_WITHDRAWAL") continue; // resgatado por completo
      const nome = limpa(i.name, 80);
      const mo = moeda(i.currencyCode);
      const saldo = centavos(i.balance);
      if (!nome || !mo || saldo === null) { contaDiag("descartados"); continue; }
      candidatos.push({ id: typeof i.id === "string" && UUID.test(i.id) ? i.id : null, nome, moeda: mo, saldo });
    }
  } else if (INDISPONIVEL.includes(iv.http)) {
    diag.invest_indisponivel = 1; // o MeuPluggy não libera investimentos desta conexão: só as reservas valem
  } else {
    throw new Falha(codigoHttp(iv.http, "invest"), info.status, "invest", iv.http);
  }
  diag.invest = candidatos.length;

  // 3) Movimentos (só os totais por mês). Se algum falhar, os totais não são completos: mov_ok = false.
  const janela = ultimosMeses(agora, MESES_DE_MOVIMENTO);
  const desde = janela[0] + "-01";
  let movOk = true;
  let parar = false;
  const investimentos: Corpo[] = [];
  for (let k = 0; k < candidatos.length; k++) {
    const p = candidatos[k];
    let meses: Record<string, { in: number; out: number }> | null = null;
    if (k < MAX_INVESTIMENTOS_COM_MOVIMENTO && p.id && !parar) {
      const tr = await listarTolerante(ctx, chave, "/investments/" + p.id + "/transactions", { from: desde, pageSize: "500" });
      if (tr.http === 200 && tr.itens && !tr.parcial) {
        meses = somarMovimentos(tr.itens, janela, diag);
        diag.mov_ok = Number(diag.mov_ok) + 1;
      } else {
        diag.mov_falhou = Number(diag.mov_falhou) + 1;
        if (tr.http === 0 || tr.http === 429 || tr.http >= 500) parar = true; // a Pluggy está sobrecarregada ou fora: não insistir
      }
    } else {
      diag.mov_falhou = Number(diag.mov_falhou) + 1;
    }
    if (!meses) movOk = false;
    const pac: Corpo = { nome: p.nome, origem: "investimento", moeda: p.moeda, saldo: p.saldo };
    if (meses) pac.meses = meses;
    investimentos.push(pac);
  }

  // 4) Junta. O mesmo pacote nas duas listas conta uma vez só (fica o investimento, que tem movimentos).
  const chavesInv = new Set(investimentos.map((p: Corpo) => chaveDeNome(p.nome, p.moeda)));
  const reservasUnicas = reservas.filter((p: Corpo) => {
    if (chavesInv.has(chaveDeNome(p.nome, p.moeda))) { contaDiag("duplicados"); return false; }
    return true;
  });
  let pacotes: Corpo[] = [...reservasUnicas, ...investimentos];
  if (pacotes.length > MAX_PACOTES) { diag.cortados = pacotes.length - MAX_PACOTES; pacotes = pacotes.slice(0, MAX_PACOTES); }

  return { payload: { v: 1, pacotes, mov_ok: movOk }, qtd: pacotes.length, dadoEm: info.ultima, status: info.status, diag };
}

// ---- área "internacional": Avenue

async function lerInternacional(ctx: Ctx, chave: string, itemId: string, agora: Date): Promise<Resultado> {
  const info = await lerItem(ctx, chave, itemId, agora);
  const diag: Diag = { contas: 0, posicoes: 0, descartados: 0, contas_indisponivel: 0, invest_indisponivel: 0 };

  const contas: Corpo[] = [];
  const ac = await listar(ctx, chave, "/accounts", { itemId, pageSize: "500" });
  if (ac.http === 200) {
    if (!ac.itens || ac.parcial) throw new Falha("pluggy_resposta_inesperada", info.status, "contas", 200);
    for (const c of ac.itens) {
      if (!c || typeof c !== "object" || c.type === "CREDIT") continue;
      const nome = limpa(c.name, 80) ?? limpa(c.marketingName, 80) ?? "Conta";
      const mo = moeda(c.currencyCode);
      const saldo = centavos(c.balance);
      if (!mo || saldo === null) { diag.descartados = Number(diag.descartados) + 1; continue; }
      contas.push({ nome, moeda: mo, saldo });
    }
    if (contas.length > 10) contas.length = 10;
    diag.contas = contas.length;
  } else if (INDISPONIVEL.includes(ac.http)) {
    diag.contas_indisponivel = 1;
  } else {
    throw new Falha(codigoHttp(ac.http, "contas"), info.status, "contas", ac.http);
  }

  const posicoes: Corpo[] = [];
  const iv = await listar(ctx, chave, "/investments", { itemId, pageSize: "500" });
  if (iv.http === 200) {
    if (!iv.itens || iv.parcial) throw new Falha("pluggy_resposta_inesperada", info.status, "invest", 200);
    for (const i of iv.itens) {
      if (!i || typeof i !== "object" || i.status === "TOTAL_WITHDRAWAL") continue;
      const nome = limpa(i.name, 80);
      const mo = moeda(i.currencyCode);
      const saldo = centavos(i.balance);
      if (!nome || !mo || saldo === null) { diag.descartados = Number(diag.descartados) + 1; continue; }
      // lucro: o que a Pluggy informa; senão, saldo menos o valor originalmente investido; senão, desconhecido
      const bruto = typeof i.amountProfit === "number"
        ? i.amountProfit
        : (typeof i.amountOriginal === "number" && typeof i.balance === "number" ? i.balance - i.amountOriginal : null);
      const lucro = bruto === null ? null : centavos(bruto);
      const qtd = typeof i.quantity === "number" && Number.isFinite(i.quantity) ? i.quantity : null;
      posicoes.push({ nome, tipo: limpa(i.type, 20) ?? "OTHER", moeda: mo, saldo, lucro, qtd });
    }
    if (posicoes.length > MAX_POSICOES) posicoes.length = MAX_POSICOES;
    diag.posicoes = posicoes.length;
  } else if (INDISPONIVEL.includes(iv.http)) {
    diag.invest_indisponivel = 1;
  } else {
    throw new Falha(codigoHttp(iv.http, "invest"), info.status, "invest", iv.http);
  }

  // O MeuPluggy não liberou nem contas nem investimentos desta conexão: não há o que mostrar.
  if (diag.contas_indisponivel === 1 && diag.invest_indisponivel === 1) {
    throw new Falha("produto_indisponivel", info.status, "contas", ac.http);
  }
  return {
    payload: { v: 1, posicoes, contas },
    qtd: posicoes.length + contas.length,
    dadoEm: info.ultima,
    status: info.status,
    diag,
  };
}

// ---- área "faturas": cartões da Caixa, PicPay e Inter

type ResultadoBanco = {
  banco: BancoCartao;
  ok: boolean;
  erro: string | null;
  status: string | null;
  ultima: number | null;
  cartoes: Corpo[];
  contagem: { cartoes: number; faturas: number; sem_faturas: number; descartados: number };
  falha: Falha | null;
};

function converterFaturas(itens: Corpo[], contagem: ResultadoBanco["contagem"]): Array<{ venc: string; fecha: string | null; total: number }> {
  const lista: Array<{ venc: string; fecha: string | null; total: number }> = [];
  const vistos = new Set<string>();
  for (const b of itens) {
    if (!b || typeof b !== "object") continue;
    const mo = b.totalAmountCurrencyCode;
    // fatura em dólar etc. não cabe no orçamento em reais: fora
    if (typeof mo === "string" && mo.trim() !== "" && mo.trim().toUpperCase() !== "BRL") { contagem.descartados++; continue; }
    const venc = dia(b.dueDate);
    const total = centavos(b.totalAmount);
    if (!venc || total === null) { contagem.descartados++; continue; }
    const fecha = dia(b.billClosingDate);
    const chave = venc + "|" + (fecha ?? "") + "|" + total;
    if (vistos.has(chave)) continue; // a mesma fatura repetida
    vistos.add(chave);
    lista.push({ venc, fecha, total });
  }
  lista.sort((a, b) => (a.venc < b.venc ? 1 : a.venc > b.venc ? -1 : 0)); // vencimento mais recente primeiro
  return lista.slice(0, MAX_FATURAS_POR_CARTAO);
}

// Lê UM banco. Nunca lança: o resultado diz se leu ou o código do erro (um banco com problema não derruba os outros).
async function lerBanco(ctx: Ctx, chave: string, banco: BancoCartao, itemId: string, agora: Date): Promise<ResultadoBanco> {
  const r: ResultadoBanco = {
    banco, ok: false, erro: null, status: null, ultima: null, cartoes: [],
    contagem: { cartoes: 0, faturas: 0, sem_faturas: 0, descartados: 0 }, falha: null,
  };
  try {
    const info = await lerItem(ctx, chave, itemId, agora, banco);
    r.status = info.status;
    r.ultima = info.ultima;
    const ac = await listar(ctx, chave, "/accounts", { itemId, type: "CREDIT", pageSize: "500" });
    if (ac.http !== 200) throw new Falha(codigoHttp(ac.http, "contas"), info.status, "contas", ac.http, banco);
    if (!ac.itens || ac.parcial) throw new Falha("pluggy_resposta_inesperada", info.status, "contas", 200, banco);
    for (const c of ac.itens) {
      if (!c || typeof c !== "object" || c.type === "BANK") continue;
      if (r.cartoes.length >= MAX_CARTOES_POR_BANCO) { r.contagem.descartados++; continue; }
      const idc = typeof c.id === "string" && UUID.test(c.id) ? c.id : null;
      if (!idc) { r.contagem.descartados++; continue; }
      let faturas: Array<{ venc: string; fecha: string | null; total: number }> = [];
      let lidas = false;
      const bl = await listarTolerante(ctx, chave, "/bills", { accountId: idc, pageSize: "100" });
      if (bl.http === 200) {
        // veio só parte das faturas (ou formato estranho): melhor recusar do que mostrar uma lista incompleta
        if (!bl.itens || bl.parcial) throw new Falha("pluggy_resposta_inesperada", info.status, "faturas", 200, banco);
        faturas = converterFaturas(bl.itens, r.contagem);
        lidas = true;
      } else if (INDISPONIVEL.includes(bl.http)) {
        r.contagem.sem_faturas++; // o banco não liberou as faturas deste cartão: o app avisa em vez de dizer "sem fatura"
      } else {
        throw new Falha(codigoHttp(bl.http === 0 ? 503 : bl.http, "faturas"), info.status, "faturas", bl.http === 0 ? null : bl.http, banco);
      }
      const ultimos4 = /(\d{4})\D*$/.exec(typeof c.number === "string" ? c.number : "");
      r.cartoes.push({
        banco,
        nome: limpa(c.name, 80) ?? limpa(c.marketingName, 80) ?? "Cartão",
        bandeira: limpa(c.creditData?.brand, 20)?.toUpperCase() ?? null,
        final: ultimos4 ? ultimos4[1] : null,
        lidas, // false = o banco não liberou as faturas deste cartão (não é o mesmo que "sem fatura")
        faturas,
      });
      r.contagem.cartoes++;
      r.contagem.faturas += faturas.length;
    }
    r.ok = true;
  } catch (e) {
    r.ok = false;
    r.cartoes = [];
    if (e instanceof Falha) {
      r.falha = e;
      r.erro = e.codigo;
      if (e.statusItem) r.status = e.statusItem;
    } else if (e instanceof Error && e.message === "rede") {
      r.erro = "pluggy_indisponivel";
    } else {
      r.erro = "erro_interno";
    }
  }
  return r;
}

async function lerFaturas(ctx: Ctx, chave: string, itens: Itens, agora: Date): Promise<Resultado> {
  const ligados = BANCOS.filter((b) => itens[b] !== "");
  // um banco por vez dentro de cada banco; os bancos andam em paralelo
  const resultados = await Promise.all(ligados.map((b) => lerBanco(ctx, chave, b, itens[b], agora)));

  const bons = resultados.filter((r) => r.ok);
  if (bons.length === 0) {
    const f = resultados[0].falha;
    throw new Falha(resultados[0].erro ?? "erro_interno", resultados[0].status, f?.etapa ?? "faturas", f?.http ?? null, resultados[0].banco);
  }
  const cartoes = bons.flatMap((r) => r.cartoes);
  const bancos = resultados.map((r) => ({
    banco: r.banco,
    ok: r.ok,
    erro: r.ok ? null : r.erro,
    status: r.status,
    dado_em: r.ultima === null ? null : new Date(r.ultima).toISOString(),
  }));
  const diag: Diag = {
    bancos: resultados.length,
    falharam: resultados.length - bons.length,
    cartoes: cartoes.length,
    faturas: bons.reduce((s, r) => s + r.contagem.faturas, 0),
    sem_faturas: bons.reduce((s, r) => s + r.contagem.sem_faturas, 0),
    descartados: bons.reduce((s, r) => s + r.contagem.descartados, 0),
  };
  // situação geral: a primeira que não seja "atualizado" (para o app avisar); senão "UPDATED"
  const todas = resultados.map((r) => r.status).filter((s): s is string => s !== null);
  const status = todas.find((s) => s !== "UPDATED") ?? (todas.length ? "UPDATED" : null);
  const dadoEm = Math.min(...bons.map((r) => r.ultima as number));
  return { payload: { v: 1, cartoes, bancos }, qtd: cartoes.length, dadoEm, status, diag };
}

// ---- uma área inteira (login + leitura), sem nunca lançar

type Lido = { ok: true; r: Resultado } | { ok: false; codigo: string; status: string | null; diag: Diag };

async function lerArea(ctx: Ctx, cfg: Cfg, area: Area, agora: Date): Promise<Lido> {
  try {
    const chave = await entrar(ctx, cfg);
    let r: Resultado;
    if (area === "cofrinho") r = await lerCofrinho(ctx, chave, cfg.itens.cofrinho, agora);
    else if (area === "internacional") r = await lerInternacional(ctx, chave, cfg.itens.internacional, agora);
    else r = await lerFaturas(ctx, chave, cfg.itens, agora);
    if (JSON.stringify(r.payload).length > MAX_TEXTO_PAYLOAD) {
      return { ok: false, codigo: "pluggy_resposta_inesperada", status: r.status, diag: { etapa: "tamanho" } };
    }
    return { ok: true, r };
  } catch (e) {
    if (e instanceof Falha) {
      const diag: Diag = { etapa: e.etapa || "leitura" };
      if (e.http !== null) diag.http = e.http;
      if (e.banco) diag.banco = e.banco;
      return { ok: false, codigo: e.codigo, status: e.statusItem, diag };
    }
    if (e instanceof Error && e.message === "rede") {
      return { ok: false, codigo: "pluggy_indisponivel", status: null, diag: { etapa: "rede" } };
    }
    return { ok: false, codigo: "erro_interno", status: null, diag: { etapa: "interno" } };
  }
}

// Quais conexões a área precisa; devolve os nomes das variáveis que faltam ou estão fora do formato.
function problemasDaArea(area: Area, itens: Itens): string[] {
  const nomes: Record<keyof Itens, string> = {
    cofrinho: "PLUGGY_ITEM_ID", internacional: "PLUGGY_ITEM_AVENUE",
    caixa: "PLUGGY_ITEM_CAIXA", picpay: "PLUGGY_ITEM_PICPAY", inter: "PLUGGY_ITEM_INTER",
  };
  const confere = (k: keyof Itens): string | null => (itens[k] !== "" && !UUID.test(itens[k]) ? nomes[k] + "_invalido" : null);
  const p: string[] = [];
  if (area === "cofrinho" || area === "internacional") {
    if (itens[area] === "") p.push(nomes[area]);
    else { const x = confere(area); if (x) p.push(x); }
  } else {
    if (BANCOS.every((b) => itens[b] === "")) p.push("PLUGGY_ITEM_CAIXA/PICPAY/INTER");
    for (const b of BANCOS) { const x = confere(b); if (x) p.push(x); }
  }
  return p;
}

// ------------------------------------------------------------------ principal

export async function handle(req: Request, env: Env, deps: Deps = {}): Promise<Response> {
  const doFetch = deps.fetch ?? ((u: string, i?: unknown) => fetch(u, i as RequestInit));
  const agora = deps.agora ?? (() => new Date());
  const relogio = deps.relogio ?? (() => Date.now());
  const ctx: Ctx = {
    fetch: doFetch,
    tempoLimiteMs: deps.tempoLimiteMs ?? TEMPO_LIMITE_MS,
    relogio,
    fim: relogio() + (deps.prazoMs ?? PRAZO_TOTAL_MS),
  };

  const valor = (n: string) => (env.get(n) ?? "").trim();
  const appOrigin = origemDe(valor("APP_ORIGIN"));
  const origemDoPedido = req.headers.get("origin");
  // Resposta de navegador só é liberada para o endereço do app.
  const cors = appOrigin && origemDoPedido === appOrigin ? cabecalhosCors(req, appOrigin) : {};

  // Configuração geral. Quem chama não vê O QUE falta (isso só aparece nos logs do Supabase).
  const supabaseUrl = origemDe(valor("SUPABASE_URL"));
  const problemas: string[] = [];
  if (!valor("PLUGGY_CLIENT_ID")) problemas.push("PLUGGY_CLIENT_ID");
  if (!valor("PLUGGY_CLIENT_SECRET")) problemas.push("PLUGGY_CLIENT_SECRET");
  if (!appOrigin) problemas.push("APP_ORIGIN");
  if (!supabaseUrl) problemas.push("SUPABASE_URL");
  if (problemas.length) {
    console.log(JSON.stringify({ fn: FN, aviso: "configuracao_incompleta", problemas }));
    return resposta({ ok: false, codigo: "funcao_nao_configurada" }, 503, cors);
  }

  if (req.method === "OPTIONS") {
    // o navegador pergunta "posso?" antes de mandar o login: só o endereço do app pode
    if (origemDoPedido === appOrigin) return new Response(null, { status: 204, headers: { ...cors, "cache-control": "no-store" } });
    return resposta({ ok: false, codigo: "origem_nao_permitida" }, 403);
  }
  if (req.method !== "POST") return resposta({ ok: false, codigo: "use_post" }, 405, cors);
  if (origemDoPedido && origemDoPedido !== appOrigin) {
    return resposta({ ok: false, codigo: "origem_nao_permitida" }, 403);
  }

  // Login: o app manda o login da pessoa; quem confere de verdade é o banco (passo 2).
  const auth = (req.headers.get("authorization") ?? "").trim();
  if (!/^Bearer [A-Za-z0-9._~+\/=-]{20,4096}$/.test(auth)) {
    return resposta({ ok: false, codigo: "sem_login" }, 401, cors);
  }
  const apikeyEnviada = (req.headers.get("apikey") ?? "").trim();
  const apikey = /^[A-Za-z0-9._-]{10,512}$/.test(apikeyEnviada) ? apikeyEnviada : valor("SUPABASE_ANON_KEY");
  const banco: LigacaoBanco = { url: supabaseUrl, auth, apikey };

  let origem = "";
  let areaTxt = "";
  try {
    const txt = await req.text();
    if (txt.length <= 500) {
      const b = JSON.parse(txt);
      if (typeof b?.origem === "string") origem = b.origem;
      if (typeof b?.area === "string") areaTxt = b.area;
    }
  } catch {
    origem = "";
    areaTxt = "";
  }
  if (!ORIGENS.includes(origem)) return resposta({ ok: false, codigo: "origem_invalida" }, 400, cors);
  if (!(AREAS as string[]).includes(areaTxt)) return resposta({ ok: false, codigo: "area_invalida" }, 400, cors);
  const area = areaTxt as Area;

  const cfg: Cfg = {
    clientId: valor("PLUGGY_CLIENT_ID"),
    clientSecret: valor("PLUGGY_CLIENT_SECRET"),
    itens: {
      cofrinho: valor("PLUGGY_ITEM_ID"),
      internacional: valor("PLUGGY_ITEM_AVENUE"),
      caixa: valor("PLUGGY_ITEM_CAIXA"),
      picpay: valor("PLUGGY_ITEM_PICPAY"),
      inter: valor("PLUGGY_ITEM_INTER"),
    },
    appOrigin,
    supabaseUrl,
  };
  // Conexão desta área não cadastrada: não gasta uma leitura do limite do banco nem fala com a Pluggy.
  const faltas = problemasDaArea(area, cfg.itens);
  if (faltas.length) {
    console.log(JSON.stringify({ fn: FN, area, aviso: "area_nao_configurada", problemas: faltas }));
    return resposta({ ok: false, codigo: "area_nao_configurada", area }, 200, cors);
  }

  // Fecha a leitura no banco (sucesso ou falha). Se der erro de rede ou 5xx, tenta mais uma vez.
  // Devolve se conseguiu. Nunca lança.
  let id = 0;
  const fechar = async (args: Record<string, unknown>): Promise<boolean> => {
    for (let tentativa = 0; tentativa < 2; tentativa++) {
      try {
        const f = await chamarBanco(ctx, banco, "pluggy_finish_read", { p_id: id, ...args });
        if (f.http >= 200 && f.http < 300) return true;
        if (f.http < 500) return false;
      } catch { /* tenta de novo */ }
    }
    return false;
  };

  try {
    // 2) O banco confere se é admin e aplica os limites da área. A Pluggy só entra depois disto.
    let ini: Resp;
    try {
      ini = await chamarBanco(ctx, banco, "pluggy_start_read", { p_area: area, p_source: origem });
    } catch {
      return resposta({ ok: false, codigo: "banco_indisponivel", area }, 200, cors);
    }
    if (ini.http === 401) return resposta({ ok: false, codigo: "sem_login", area }, 401, cors);
    if (ini.http === 403) return resposta({ ok: false, codigo: "sem_permissao", area }, 403, cors);
    if (ini.http === 404) return resposta({ ok: false, codigo: "banco_sem_migracao", area }, 200, cors);
    if (ini.http !== 200 || typeof ini.corpo !== "object" || ini.corpo === null) {
      return resposta({ ok: false, codigo: "banco_indisponivel", area }, 200, cors);
    }
    if (ini.corpo.permitido !== true) {
      const motivo = String(ini.corpo.motivo ?? "");
      if (["em_andamento", "limite_diario", "intervalo"].includes(motivo)) {
        const espere = Number(ini.corpo.espere_s);
        return resposta(
          {
            ok: false,
            codigo: motivo,
            area,
            ...(motivo === "intervalo" && Number.isFinite(espere) ? { espere_s: Math.max(1, Math.min(86400, Math.round(espere))) } : {}),
          },
          200,
          cors,
        );
      }
      return resposta({ ok: false, codigo: "banco_indisponivel", area }, 200, cors);
    }
    const novoId = ini.corpo.id;
    if (typeof novoId !== "number" || !Number.isSafeInteger(novoId) || novoId < 1) {
      return resposta({ ok: false, codigo: "banco_indisponivel", area }, 200, cors);
    }
    id = novoId;

    // 3) Pluggy (leitura).
    const lido = await lerArea(ctx, cfg, area, agora());

    // 4) Fecha a leitura no banco.
    if (lido.ok) {
      const r = lido.r;
      const dadoEm = new Date(r.dadoEm).toISOString();
      const gravou = await fechar({
        p_ok: true,
        p_data_as_of: dadoEm,
        p_item_status: r.status,
        p_qtd: r.qtd,
        p_diag: r.diag,
        p_payload: r.payload,
      });
      if (!gravou) {
        // o banco recusou ou não respondeu: se a leitura ainda estiver aberta, fecha como falha (senão ela
        // trava as próximas por 90 s). Se o banco já tinha gravado, este segundo fechamento é só ignorado.
        await fechar({ p_ok: false, p_error: "gravacao_falhou", p_item_status: r.status, p_diag: { etapa: "gravacao" } });
        console.log(JSON.stringify({ fn: FN, area, origem, resultado: "gravacao_falhou" }));
        return resposta({ ok: false, codigo: "gravacao_falhou", area }, 200, cors);
      }
      console.log(JSON.stringify({ fn: FN, area, origem, resultado: "ok", qtd: r.qtd }));
      return resposta(
        { ok: true, id, area, qtd: r.qtd, dado_em: dadoEm, item_status: r.status, diag: r.diag },
        200,
        cors,
      );
    }

    // Falhou na Pluggy: registra o código (melhor esforço; se não der, o banco dá a leitura como
    // perdida sozinho depois de 90 s) e devolve o mesmo código ao app.
    await fechar({ p_ok: false, p_error: lido.codigo, p_item_status: lido.status, p_diag: lido.diag });
    console.log(JSON.stringify({ fn: FN, area, origem, resultado: lido.codigo }));
    return resposta({ ok: false, codigo: lido.codigo, area, ...(lido.status ? { item_status: lido.status } : {}) }, 200, cors);
  } catch {
    // Erro nosso, inesperado. Se a leitura já tinha começado, tenta fechá-la como falha (senão o banco
    // a dá como perdida sozinho depois de 90 s, e até lá barra outras leituras).
    if (id) await fechar({ p_ok: false, p_error: "erro_interno", p_item_status: null, p_diag: { etapa: "interno" } });
    console.log(JSON.stringify({ fn: FN, area, origem, resultado: "erro_interno" }));
    return resposta({ ok: false, codigo: "erro_interno", area }, 200, cors);
  }
}

// Só liga o servidor dentro do Supabase/Deno. Nos testes (Node) não existe "Deno".
const D = (globalThis as { Deno?: { serve: (h: (r: Request) => Promise<Response>) => unknown; env: Env } }).Deno;
if (D && typeof D.serve === "function") {
  D.serve((req: Request) => handle(req, { get: (n: string) => D.env.get(n) }));
}
