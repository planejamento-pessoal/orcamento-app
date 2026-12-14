// =============================================================================
// ai-assistant  ·  chat com IA gratuita (Groq, Gemini, OpenRouter) para o app Orçamento
// =============================================================================
// O que faz: recebe uma frase (ou a foto de um comprovante) e devolve JSON estruturado:
//   QUERY          "quanto gastei em novembro?"      -> o APP calcula com o motor dele (nenhuma IA vê valores)
//   ADD_SINGLE     "despesa de 120 de luz hoje"       -> proposta de lançamento (o app pede confirmação)
//   ADD_RECURRING  "escola 450 de jan/2027 a jun/2027"-> proposta de item mensal (um item, início e fim)
//   CHAT           "analise meus gastos e dê dicas"   -> texto; o app manda só um resumo (contexto) já agregado
//
// O que NUNCA faz
//   - Não escreve no banco e não lê o banco (nada de service_role). Só confere o login: o banco diz o papel da pessoa
//     (admin ou editor) pela função app_role(). Quem grava é o app, com o login da própria pessoa, depois do "Confirmar".
//   - Não escreve texto, chaves nem valores nos logs: só provedor, tipo e código.
//   - Resposta da IA nunca vira ação direta: tudo passa por validação rígida (tipos, limites, datas) antes de voltar.
//
// Roteamento (routeAIRequest = rotear): foto -> Gemini; análise/CHAT -> Gemini; comando rápido -> Groq. Escolha manual
// ("Gemini" no seletor ou "Gemini, ..." no texto) vai primeiro. Se falhar ou der 429, tenta o próximo: Groq <-> Gemini -> OpenRouter.
// Foto só vai para Gemini ou OpenRouter (o Groq do plano gratuito não lê imagem).
//
// Segredos (painel do Supabase > Edge Functions > Secrets; só VOCÊ digita)
//   GROQ_API_KEY, GEMINI_API_KEY, OPENROUTER_API_KEY   (basta ter uma)
//   APP_ORIGIN   endereço do app (https://planejamento-pessoal.github.io)
//   opcionais: GROQ_MODEL, GEMINI_MODEL, OPENROUTER_MODEL (para trocar o modelo sem republicar)
// Publicar com "Verify JWT" DESLIGADO (quem confere o login é app_role()).
// =============================================================================

type Env = { get(nome: string): string | undefined };
// deno-lint-ignore no-explicit-any
type Json = any;
type Deps = { fetch?: (url: string, init?: Json) => Promise<Response>; agora?: () => Date; tempoMs?: number };
type Prov = "groq" | "gemini" | "openrouter";

const FN = "ai-assistant";
const MODELOS: Record<Prov, string> = { groq: "openai/gpt-oss-20b", gemini: "gemini-3.6-flash", openrouter: "openrouter/free" };
const CHAVES: Record<Prov, string> = { groq: "GROQ_API_KEY", gemini: "GEMINI_API_KEY", openrouter: "OPENROUTER_API_KEY" };
const MAX_MSG = 1500, MAX_CTX = 6000, MAX_IMG_B64 = 5_500_000, MAX_HIST = 6, MAX_MESES = 60, TEMPO_PADRAO = 40_000, TEMPO_FOTO = 20_000;
const MIMES = ["image/jpeg", "image/png", "image/webp"];
const LIM_JANELA_MS = 10 * 60_000, LIM_PEDIDOS = 30;
const usos = new Map<string, number[]>();   // limite simples por pessoa (por instância; as cotas dos provedores são o limite de verdade)

// Referência de mercado para contas de rendimento: CDI anualizado (Banco Central, série 4389), guardado por 6 h; se falhar, usa o último valor pesquisado.
const CDI_FIXO = { pct: 13.65, data: "03/12/2026", fonte: "valor fixo de 03/12/2026" };
let cdiCache: { pct: number; data: string; fonte: string; ate: number } | null = null;
async function cdiRef(f: NonNullable<Deps["fetch"]>, agora: number): Promise<{ pct: number; data: string; fonte: string }> {
  if (cdiCache && cdiCache.ate > agora) return cdiCache;
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 4000);
  try {
    const r = await f("https://api.bcb.gov.br/dados/serie/bcdata.sgs.4389/dados/ultimos/1?formato=json", { signal: ctl.signal });
    if (r.ok) {
      const j: Json = await r.json(), x = Array.isArray(j) ? j[0] : null, pct = Number(String(x?.valor ?? "").replace(",", "."));
      if (x && typeof x.data === "string" && isFinite(pct) && pct > 1 && pct < 60) {
        cdiCache = { pct, data: x.data, fonte: "Banco Central (série 4389)", ate: agora + 6 * 3600_000 };
        return cdiCache;
      }
    }
  } catch { /* usa o valor fixo */ } finally { clearTimeout(t); }
  return CDI_FIXO;
}

// ── utilidades puras (testadas) ──────────────────────────────────────────────
// CDI ESPERADO por reunião do Copom (pesquisa Focus, gravada todo mês na tabela cdi_esperado); lido com o login da própria pessoa (RLS: admin/editor). Falhou? segue sem.
async function cdiFuturo(f: NonNullable<Deps["fetch"]>, sbUrl: string, auth: string, apikey: string): Promise<string> {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 4000);
  try {
    const r = await f(sbUrl + "/rest/v1/cdi_esperado?select=reuniao,cdi_esperado_aa,data_pesquisa&limit=40", { headers: { authorization: auth, apikey }, signal: ctl.signal });
    if (!r.ok) return "";
    const l: Json = await r.json();
    if (!Array.isArray(l) || !l.length) return "";
    const ord = (x: Json) => { const m = /^R(\d+)\/(\d{4})$/.exec(String(x?.reuniao)); return m ? Number(m[2]) * 100 + Number(m[1]) : 0; };
    const v = l.filter((x: Json) => ord(x) > 0 && isFinite(Number(x?.cdi_esperado_aa))).sort((x: Json, y: Json) => ord(x) - ord(y)).slice(0, 24);
    if (!v.length) return "";
    return " CDI esperado pelo mercado (pesquisa Focus de " + String(v[0].data_pesquisa) + ", Selic menos 0,10; é expectativa, não garantia), por reunião do Copom: " +
      v.map((x: Json) => x.reuniao + " " + String(Number(x.cdi_esperado_aa)).replace(".", ",") + "%").join("; ") + ". Para meses futuros use o CDI da reunião mais recente já ocorrida; as 8 reuniões do ano vão de R1 (início do ano) a R8 (dezembro).";
  } catch { return ""; } finally { clearTimeout(t); }
}

// IPCA (inflação): realizado por mês (tabela ipca_ref, IBGE via Banco Central) e esperado por ano (ipca_esperado, pesquisa Focus), lidos com o login da pessoa. Falhou? segue sem.
async function ipcaFuturo(f: NonNullable<Deps["fetch"]>, sbUrl: string, auth: string, apikey: string): Promise<string> {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 4000);
  const pt = (n: number) => String(Math.round(n * 100) / 100).replace(".", ",") + "%";
  try {
    const h = { authorization: auth, apikey };
    const [a, b] = await Promise.all([
      f(sbUrl + "/rest/v1/ipca_ref?select=mes,var_mensal,acum_12m&order=mes.desc&limit=14", { headers: h, signal: ctl.signal }),
      f(sbUrl + "/rest/v1/ipca_esperado?select=ano,ipca_mediana,data_pesquisa&order=ano.asc&limit=8", { headers: h, signal: ctl.signal }),
    ]);
    const ref: Json = a.ok ? await a.json() : [], esp: Json = b.ok ? await b.json() : [];
    const r = Array.isArray(ref) ? ref.filter((x: Json) => /^\d{4}-\d{2}/.test(String(x?.mes)) && isFinite(Number(x?.var_mensal))) : [];
    const e = Array.isArray(esp) ? esp.filter((x: Json) => /^20\d\d$/.test(String(x?.ano)) && isFinite(Number(x?.ipca_mediana))) : [];
    if (!r.length && !e.length) return "";
    let s = " INFLAÇÃO (IPCA, IBGE/Banco Central).";
    if (r.length) {
      const u = r[0], ac = Number(u.acum_12m);
      s += " Último mês divulgado " + String(u.mes).slice(5, 7) + "/" + String(u.mes).slice(0, 4) + ": " + pt(Number(u.var_mensal)) + (isFinite(ac) && u.acum_12m !== null ? ", acumulado em 12 meses " + pt(ac) : "") + ".";
      const dez = r.filter((x: Json) => String(x.mes).slice(5, 7) === "12" && x.acum_12m !== null && isFinite(Number(x.acum_12m)));
      if (dez.length) s += " Fechamento de dezembro/" + String(dez[0].mes).slice(0, 4) + ": " + pt(Number(dez[0].acum_12m)) + ".";
    }
    if (e.length) s += " IPCA esperado pelo mercado (pesquisa Focus de " + String(e[0].data_pesquisa) + "; é expectativa, não garantia): " + e.map((x: Json) => x.ano + " " + pt(Number(x.ipca_mediana))).join("; ") + ".";
    return s + " Para reajustar um valor mensal pela inflação: novo valor = valor atual x (1 + IPCA/100); use o IPCA que a pessoa disser, senão o oficial do ano que fechou (de janeiro a março) ou o esperado do ano corrente. Corrigir pelo IPCA só mantém o poder de compra do depósito; o preço do que se quer comprar pode variar diferente. O IPCA de dezembro sai em meados de janeiro.";
  } catch { return ""; } finally { clearTimeout(t); }
}

const MES = /^(\d{4})-(0[1-9]|1[0-2])$/;
export function mesValido(s: unknown): s is string { return typeof s === "string" && MES.test(s); }
function mi(m: string): number { return parseInt(m.slice(0, 4), 10) * 12 + parseInt(m.slice(5, 7), 10) - 1; }
function ms(n: number): string { const a = Math.floor(n / 12), m = (n % 12) + 1; return a + "-" + (m < 10 ? "0" : "") + m; }
export function mesesEntre(de: string, ate: string): string[] {
  const out: string[] = [];
  for (let i = mi(de); i <= mi(ate); i++) out.push(ms(i));
  return out;
}
export function dataValida(s: unknown): s is string {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + "T00:00:00Z");
  return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}
export function hojeSP(agora: Date): string {   // data de hoje em São Paulo (UTC-3, sem horário de verão desde 2019)
  return new Date(agora.getTime() - 3 * 3600_000).toISOString().slice(0, 10);
}
function texto(v: unknown, max: number): string | null {
  if (typeof v !== "string") return null;
  // deno-lint-ignore no-control-regex
  const t = v.replace(/[\u0000-\u001f\u007f<>]/g, " ").replace(/\s+/g, " ").trim();
  return t && t.length <= max ? t : null;
}
function centavos(v: unknown): number | null {
  const n = typeof v === "string" ? Number(v.replace(",", ".")) : v;
  if (typeof n !== "number" || !isFinite(n) || n <= 0 || n > 10_000_000) return null;
  return Math.round(n * 100);
}
const TIPOS_SAIDA = ["conta", "cartao", "outro"], TIPOS_ENTRADA = ["renda", "outro"];

// Valida e limpa o que a IA devolveu. null = descartar e tentar a próxima IA.
export function normalizar(o: Json, hoje: string, msg = ""): Json | null {
  if (!o || typeof o !== "object") return null;
  const intent = o.intent;
  if (intent === "NAO_ENTENDI") return { intent };
  if (intent === "QUERY") {
    const kind = ["saida", "entrada", "ambos"].includes(o.tipo) ? o.tipo : "saida";
    const de = mesValido(o.de) ? o.de : hoje.slice(0, 7), ate = mesValido(o.ate) ? o.ate : de;
    if (mi(ate) < mi(de) || mi(ate) - mi(de) > 35) return null;
    return { intent, tipo: kind, de, ate, item: texto(o.item, 60), agrupar: o.agrupar === "item" ? "item" : "total" };
  }
  if (intent === "ADD_SINGLE") {
    const ent = o.tipo === "receita", nome = texto(o.descricao, 60), c = centavos(o.valor);
    if (!nome || c === null || !dataValida(o.data)) return null;
    const cat = String(o.categoria ?? "").toLowerCase();
    return {
      intent, descricao: nome, centavos: c, tipo: ent ? "receita" : "despesa", data: o.data,
      item_tipo: (ent ? TIPOS_ENTRADA : TIPOS_SAIDA).includes(cat) ? cat : "outro", forma_pagamento: texto(o.forma_pagamento, 30),
    };
  }
  if (intent === "ADD_RECURRING") {
    const ent = o.tipo === "receita", nome = texto(o.descricao, 60), c = centavos(o.valor);
    if (!nome || c === null || !mesValido(o.inicio)) return null;
    const fim = mesValido(o.fim) ? o.fim : null;
    if (fim !== null && (mi(fim) < mi(o.inicio) || mi(fim) - mi(o.inicio) + 1 > MAX_MESES)) return null;
    // Mês sem ano na frase ("de jan a jun" em dezembro) é o próximo que chega, não um já passado: a IA pequena erra isso, então corrigimos aqui.
    let ini: string = o.inicio, fi: string | null = fim;
    const atual = mi(hoje.slice(0, 7));
    if (!/\b20\d\d\b/.test(msg) && !/desde|come[cç]ou|iniciou|j[aá] pago/i.test(msg) && mi(ini) < atual) {
      const salto = Math.ceil((atual - mi(ini)) / 12) * 12;
      ini = ms(mi(ini) + salto); if (fi) fi = ms(mi(fi) + salto);
    }
    const dia = Number.isInteger(o.dia_vencimento) && o.dia_vencimento >= 1 && o.dia_vencimento <= 31 ? o.dia_vencimento : null;
    return {
      intent, descricao: nome, centavos: c, tipo: ent ? "receita" : "despesa", inicio: ini, fim: fi, dia_vencimento: dia,
      meses: fi ? mesesEntre(ini, fi) : null,
    };
  }
  if (intent === "CHAT") { const t = texto(o.texto, 4000); return t ? { intent, texto: t } : null; }
  return null;
}

// Frase -> tipo de tarefa e provedor pedido. "Gemini, ..." no começo escolhe o Gemini e some da frase.
// Lançamento simples ("luz 120 hoje", "mercado 89,90 ontem", "padaria 12 05/12") resolve por regra, sem IA:
// mais rápido, de graça e sem o vai-e-volta que os modelos pequenos às vezes erram. Qualquer outra forma segue para a IA.
export function parseSimples(msg: string, hoje: string): Json | null {
  const m = /^([a-zà-úç][a-zà-úç .'-]{1,40}?)\s+(?:r\$\s*)?(\d{1,6}(?:[.,]\d{1,2})?)\s*(hoje|ontem|anteontem|\d{1,2}\/\d{1,2}(?:\/\d{4})?)?$/i.exec(msg.trim());
  if (!m || /\b(todo|todos|m[eê]s|meses|at[eé]|parcela|vezes|por|de|a)\b/i.test(m[1])) return null;
  const base = new Date(hoje + "T00:00:00Z"), q = (m[3] ?? "hoje").toLowerCase();
  let data = hoje;
  if (q === "ontem" || q === "anteontem") data = new Date(base.getTime() - (q === "ontem" ? 1 : 2) * 86400_000).toISOString().slice(0, 10);
  else if (q.includes("/")) {
    const [d, mo, a] = q.split("/"), ano = a ?? hoje.slice(0, 4);
    data = ano + "-" + mo.padStart(2, "0") + "-" + d.padStart(2, "0");
  }
  const nome = m[1].trim(), receita = /^(recebi|sal[aá]rio|receita|entrada|pix recebido)/i.test(nome);
  return normalizar({ intent: "ADD_SINGLE", descricao: nome.charAt(0).toUpperCase() + nome.slice(1), valor: m[2].replace(",", "."), tipo: receita ? "receita" : "despesa", categoria: receita ? "renda" : "conta", data }, hoje);
}

export function classificar(msg: string, temImagem: boolean, escolha?: string) {
  let m = msg.trim(), pref: Prov | null = escolha === "gemini" || escolha === "groq" ? escolha : null;
  const mm = /^(gemini|groq)\s*[,:\-]\s*/i.exec(m);
  if (mm) { pref = mm[1].toLowerCase() as Prov; m = m.slice(mm[0].length); }
  const chat = /\b(analis|an[aá]lise|dica|compar|economiz|resum|relat[oó]rio|por que|porque|sugest|planej|tend[eê]ncia|onde (estou )?gast)/i.test(m);
  const tarefa = temImagem ? "IMAGEM" : chat ? "CHAT" : "RAPIDO";
  return { msg: m, pref, tarefa };
}
// A fila de IAs para a tarefa; só as que têm chave. Foto: nunca Groq.
export function ordemProvedores(tarefa: string, pref: Prov | null, tem: (p: Prov) => boolean): Prov[] {
  const base: Prov[] = tarefa === "RAPIDO" ? ["groq", "gemini", "openrouter"] : ["gemini", "openrouter", "groq"];
  const fila = pref ? [pref, ...base.filter((p) => p !== pref)] : base;
  return fila.filter((p) => tem(p) && !(tarefa === "IMAGEM" && p === "groq"));
}
export const rotear = ordemProvedores;   // nome do pedido original: routeAIRequest

// ── prompts curtos (cada token conta) ────────────────────────────────────────
function promptJson(hoje: string, imagem: boolean): string {
  return `App de orçamento familiar. Hoje: ${hoje}. ${imagem ? "A imagem é um comprovante/nota: extraia UM lançamento. " : ""}Responda SÓ JSON, sem texto.
Escolha "intent":
QUERY {intent,tipo:"saida|entrada|ambos",de:"AAAA-MM",ate:"AAAA-MM",item?,agrupar?:"total|item"} (perguntas sobre quanto/total já lançado)
ADD_SINGLE {intent,descricao,valor,tipo:"despesa|receita",categoria:"conta|cartao|renda|outro",data:"AAAA-MM-DD",forma_pagamento?} (um lançamento; "hoje"=${hoje})
ADD_RECURRING {intent,descricao,valor,tipo,inicio:"AAAA-MM",fim:"AAAA-MM"|null,dia_vencimento?} (todo mês; mês sem ano = a próxima vez que esse mês chega a partir de hoje, ex.: em dezembro de 2026 "jan" = 2027-01; "até dezembro"=dezembro do mesmo ano do início; sem fim=null)
CHAT {intent,texto} (análises, dicas, comparações)
NAO_ENTENDI {intent}
valor em reais (número). Não invente dados ausentes: se faltar valor ou descrição, NAO_ENTENDI.`;
}
const REGRAS_RENDA = " Contas de rendimento: o CDI abaixo é a referência atual; 'X% do CDI' = X/100 vezes o CDI ao ano; converta para taxa mensal composta e aplique ao saldo antes de cada depósito. Cofrinho da 99Pay: 110% do CDI só até R$ 5.000 guardados (acima, 80%); lucro sem IR e sem IOF só até 31/12/2026, depois pode valer a tabela regressiva (22,5% até 180 dias, 20%, 17,5%, 15% acima de 720 dias, só sobre o ganho): trate como estimativa. Mostre as premissas e que é estimativa.";
const PROMPT_CHAT = "Você é analista financeiro de um app de orçamento familiar. Responda em português, direto, até 180 palavras, usando SÓ os números do contexto (R$ por mês e item). Não invente valores; se faltar dado, diga. Sem markdown pesado.";

// ── provedores ───────────────────────────────────────────────────────────────
type Pedido = { sistema: string; usuario: string; json: boolean; imagem?: { mime: string; b64: string }; maxTok: number };
type Saida = { ok: true; texto: string } | { ok: false; codigo: string; fallback: boolean };

async function chamar(p: Prov, chave: string, modelo: string, q: Pedido, f: NonNullable<Deps["fetch"]>, tempo: number): Promise<Saida> {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), tempo);
  try {
    let url: string, init: Json;
    if (p === "gemini") {
      url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelo)}:generateContent`;
      const partes: Json[] = [{ text: q.usuario }];
      if (q.imagem) partes.push({ inlineData: { mimeType: q.imagem.mime, data: q.imagem.b64 } });
      // Gemini 3.x: sem temperature (descontinuado) e com folga de tokens, porque o modelo pode "pensar" antes de responder
      const gen: Json = { maxOutputTokens: Math.max(q.maxTok, 3000) };
      if (q.json) { gen.responseMimeType = "application/json"; gen.thinkingConfig = { thinkingLevel: "low" }; }
      init = {
        method: "POST", signal: ctl.signal, headers: { "content-type": "application/json", "x-goog-api-key": chave },
        body: JSON.stringify({ systemInstruction: { parts: [{ text: q.sistema }] }, contents: [{ role: "user", parts: partes }], generationConfig: gen }),
      };
    } else {
      url = p === "groq" ? "https://api.groq.com/openai/v1/chat/completions" : "https://openrouter.ai/api/v1/chat/completions";
      const usr: Json = q.imagem
        ? [{ type: "text", text: q.usuario }, { type: "image_url", image_url: { url: `data:${q.imagem.mime};base64,${q.imagem.b64}` } }]
        : q.usuario;
      const corpo: Json = { model: modelo, temperature: q.json ? 0 : 0.4, max_tokens: Math.max(q.maxTok, 1500), messages: [{ role: "system", content: q.sistema }, { role: "user", content: usr }] };
      if (q.json && p === "groq") corpo.response_format = { type: "json_object" };
      if (p === "groq" && /gpt-oss/i.test(modelo)) corpo.reasoning_effort = "low";   // modelo que "pensa": sem isso o raciocínio come o limite e a resposta vem vazia
      init = { method: "POST", signal: ctl.signal, headers: { "content-type": "application/json", authorization: "Bearer " + chave }, body: JSON.stringify(corpo) };
    }
    const r = await f(url, init);
    if (!r.ok) return { ok: false, codigo: "http_" + r.status, fallback: true };   // 429, 5xx, chave ruim: tenta a próxima
    const j: Json = await r.json();
    const txt = p === "gemini" ? (j?.candidates?.[0]?.content?.parts ?? []).map((x: Json) => x?.text ?? "").join("") : j?.choices?.[0]?.message?.content;
    return typeof txt === "string" && txt.trim() ? { ok: true, texto: txt } : { ok: false, codigo: "vazio", fallback: true };
  } catch (e) {
    return { ok: false, codigo: (e as { name?: string })?.name === "AbortError" ? "tempo" : "rede", fallback: true };
  } finally { clearTimeout(t); }
}
export function lerJson(t: string): Json | null {
  const s = t.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try { return JSON.parse(s); } catch { /* tenta o primeiro objeto */ }
  const a = s.indexOf("{"), b = s.lastIndexOf("}");
  if (a >= 0 && b > a) { try { return JSON.parse(s.slice(a, b + 1)); } catch { return null; } }
  return null;
}

// ── servidor ─────────────────────────────────────────────────────────────────
function origemDe(s: string | undefined): string { try { const u = new URL(String(s ?? "")); return u.protocol === "https:" || u.protocol === "http:" ? u.origin : ""; } catch { return ""; } }
function resp(corpo: Json, http: number, cors: Record<string, string>): Response {
  return new Response(JSON.stringify(corpo), { status: http, headers: { "content-type": "application/json", "cache-control": "no-store", ...cors } });
}

export async function handle(req: Request, env: Env, deps: Deps = {}): Promise<Response> {
  const f = deps.fetch ?? ((u: string, i?: Json) => fetch(u, i)), agora = deps.agora ? deps.agora() : new Date(), tempoBase = deps.tempoMs ?? TEMPO_PADRAO;
  const app = origemDe(env.get("APP_ORIGIN")), orig = req.headers.get("origin");
  const cors: Record<string, string> = app && orig === app
    ? { "access-control-allow-origin": app, "access-control-allow-methods": "POST, OPTIONS", "access-control-allow-headers": "authorization, apikey, content-type, x-client-info", vary: "Origin" }
    : {};
  const sbUrl = origemDe(env.get("SUPABASE_URL"));
  const tem = (p: Prov) => !!(env.get(CHAVES[p]) ?? "").trim();
  if (!app || !sbUrl || !(["groq", "gemini", "openrouter"] as Prov[]).some(tem)) return resp({ ok: false, codigo: "funcao_nao_configurada" }, 503, cors);
  if (req.method === "OPTIONS") return orig === app ? new Response(null, { status: 204, headers: cors }) : resp({ ok: false, codigo: "origem_invalida" }, 403, cors);
  if (req.method !== "POST") return resp({ ok: false, codigo: "use_post" }, 405, cors);
  if (orig && orig !== app) return resp({ ok: false, codigo: "origem_invalida" }, 403, cors);
  const auth = (req.headers.get("authorization") ?? "").trim();
  if (!/^Bearer [A-Za-z0-9._-]{20,4096}$/.test(auth)) return resp({ ok: false, codigo: "sem_login" }, 401, cors);
  const apikey = (req.headers.get("apikey") ?? "").trim();

  // 1) quem é a pessoa? O banco responde pelo login dela (só admin e editor usam a IA)
  let papel: unknown = null;
  try {
    const r = await f(sbUrl + "/rest/v1/rpc/app_role", { method: "POST", headers: { authorization: auth, apikey, "content-type": "application/json" }, body: "{}" });
    if (r.status === 401) return resp({ ok: false, codigo: "sem_login" }, 401, cors);
    if (!r.ok) return resp({ ok: false, codigo: "banco_indisponivel" }, 200, cors);
    papel = await r.json();
  } catch { return resp({ ok: false, codigo: "banco_indisponivel" }, 200, cors); }
  if (papel !== "admin" && papel !== "editor") return resp({ ok: false, codigo: "sem_permissao" }, 403, cors);

  // 2) pedido
  let b: Json;
  try { b = await req.json(); } catch { return resp({ ok: false, codigo: "pedido_invalido" }, 400, cors); }
  const msgBruta = typeof b?.mensagem === "string" ? b.mensagem : "";
  const img = b?.imagem && typeof b.imagem === "object" ? b.imagem : null;
  if (img && (!MIMES.includes(img.mime) || typeof img.base64 !== "string" || !/^[A-Za-z0-9+/=]+$/.test(img.base64))) return resp({ ok: false, codigo: "imagem_invalida" }, 400, cors);
  if (img && img.base64.length > MAX_IMG_B64) return resp({ ok: false, codigo: "imagem_grande" }, 413, cors);
  if (msgBruta.length > MAX_MSG || (!msgBruta.trim() && !img)) return resp({ ok: false, codigo: "pedido_invalido" }, 400, cors);

  // 3) limite por pessoa (decodifica só o "sub" do login que o banco acabou de aceitar)
  let quem = "?";
  try { quem = String(JSON.parse(atob(auth.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).sub ?? "?"); } catch { /* segue */ }
  const t0 = agora.getTime(), lista = (usos.get(quem) ?? []).filter((x) => t0 - x < LIM_JANELA_MS);
  if (lista.length >= LIM_PEDIDOS) return resp({ ok: false, codigo: "limite_pedidos" }, 429, cors);
  lista.push(t0); usos.set(quem, lista);
  if (usos.size > 500) for (const k of usos.keys()) { if (k !== quem) { usos.delete(k); break; } }

  // 4) rotear e chamar, com fallback
  const hoje = hojeSP(agora), c = classificar(msgBruta || "comprovante", !!img, typeof b?.provedor === "string" ? b.provedor : undefined);
  // só conversas de análise (pergunta da pessoa seguida da resposta da IA); comandos de lançamento não entram, senão a IA os confunde com gastos
  const hv: Json[] = Array.isArray(b?.historico) ? b.historico.slice(-MAX_HIST) : [], par: string[] = [];
  for (let i = 0; i + 1 < hv.length; i++) if (hv[i]?.papel === "eu" && hv[i + 1]?.papel === "ia") par.push("Pessoa: " + (texto(hv[i].texto, 400) ?? ""), "IA: " + (texto(hv[i + 1].texto, 400) ?? ""));
  const hist = par.join("\n");
  const ctx = typeof b?.contexto === "string" ? b.contexto.slice(0, MAX_CTX) : "";
  const imagem = img ? { mime: img.mime, b64: img.base64 } : undefined;
  const tempo = deps.tempoMs ?? (imagem ? TEMPO_FOTO : tempoBase);   // foto: 20 s por IA (se a primeira travar, a próxima ainda cabe no tempo do app)
  let tarefa = c.tarefa;
  const tentadas: string[] = [];

  async function rodar(t: string, q: Pedido): Promise<{ prov: Prov; txt: string } | null> {
    let ne: { prov: Prov; txt: string } | null = null;   // "não entendi" de uma IA não encerra: a próxima pode entender
    for (const p of ordemProvedores(t, c.pref, tem)) {
      const modelo = (env.get(p.toUpperCase() + "_MODEL") ?? "").trim() || MODELOS[p];
      let s = await chamar(p, (env.get(CHAVES[p]) ?? "").trim(), modelo, q, f, tempo);
      if (!s.ok && s.codigo === "http_503") { await new Promise((r) => setTimeout(r, deps.tempoMs ? 1 : 700)); s = await chamar(p, (env.get(CHAVES[p]) ?? "").trim(), modelo, q, f, tempo); }   // 503 = IA sobrecarregada: uma segunda chance antes de passar para a próxima
      if (s.ok) {
        if (!q.json) return { prov: p, txt: s.texto };
        const n = normalizar(lerJson(s.texto), hoje, c.msg);
        if (n && n.intent !== "NAO_ENTENDI") return { prov: p, txt: JSON.stringify(n) };
        if (n) { ne = ne ?? { prov: p, txt: JSON.stringify(n) }; tentadas.push(p + ":nao_entendi"); } else tentadas.push(p + ":invalido");
      } else tentadas.push(p + ":" + s.codigo);
    }
    return ne;
  }
  try {
    if (tarefa === "RAPIDO") {
      const ls = parseSimples(c.msg, hoje);
      if (ls) { console.log(JSON.stringify({ fn: FN, tarefa, prov: "regra", intent: "ADD_SINGLE" })); return resp({ ok: true, provedor: "regra local", ...ls }, 200, cors); }
    }
    if (tarefa !== "CHAT") {
      const q: Pedido = { sistema: promptJson(hoje, !!imagem), usuario: "Pedido: " + c.msg, json: true, imagem, maxTok: 400 };
      const r = await rodar(tarefa, q);
      if (r) {
        const dados = JSON.parse(r.txt);
        if (dados.intent !== "CHAT") { console.log(JSON.stringify({ fn: FN, tarefa, prov: r.prov, intent: dados.intent, t: tentadas })); return resp({ ok: true, provedor: r.prov, ...dados }, 200, cors); }
        tarefa = "CHAT";   // a IA rápida achou que é análise: passa para a de raciocínio
      } else { console.log(JSON.stringify({ fn: FN, tarefa, resultado: "ia_indisponivel", t: tentadas })); return resp({ ok: false, codigo: "ia_indisponivel", diag: tentadas }, 200, cors); }   // lançamento/consulta que nenhuma IA entendeu: não vira conversa solta
    }
    const cdi = await cdiRef(f, t0);
    const [fut, inf] = await Promise.all([cdiFuturo(f, sbUrl, auth, apikey), ipcaFuturo(f, sbUrl, auth, apikey)]);
    const q: Pedido = { sistema: PROMPT_CHAT + REGRAS_RENDA + " CDI atual: " + String(cdi.pct).replace(".", ",") + "% ao ano (" + cdi.fonte + ", " + cdi.data + ")." + fut + inf, usuario: (ctx ? "Contexto:\n" + ctx + "\n\n" : "") + (hist ? hist + "\n" : "") + "Pergunta: " + c.msg, json: false, maxTok: 600 };
    const r = await rodar("CHAT", q);
    if (r) { console.log(JSON.stringify({ fn: FN, tarefa: "CHAT", prov: r.prov, t: tentadas })); return resp({ ok: true, provedor: r.prov, intent: "CHAT", texto: r.txt.trim().slice(0, 4000) }, 200, cors); }
    console.log(JSON.stringify({ fn: FN, resultado: "ia_indisponivel", t: tentadas }));
    return resp({ ok: false, codigo: "ia_indisponivel", diag: tentadas }, 200, cors);
  } catch {
    console.log(JSON.stringify({ fn: FN, resultado: "erro_interno" }));
    return resp({ ok: false, codigo: "erro_interno" }, 200, cors);
  }
}

const D = (globalThis as { Deno?: { serve: (h: (r: Request) => Promise<Response>) => unknown; env: Env } }).Deno;
if (D && typeof D.serve === "function") D.serve((req: Request) => handle(req, { get: (n: string) => D.env.get(n) }));
