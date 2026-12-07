// Edge Function "sheet-sync": entrega à planilha os valores do mês.
// Só responde a quem manda o token secreto (SHEET_SYNC_TOKEN).
import { createClient } from "npm:@supabase/supabase-js@2";

function igual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

Deno.serve(async (req) => {
  const token = Deno.env.get("SHEET_SYNC_TOKEN") ?? "";
  const enviado = req.headers.get("x-sync-token") ?? "";
  if (req.method !== "POST" || token.length < 32 || !igual(token, enviado)) {
    return new Response(JSON.stringify({ erro: "negado" }), { status: 401 });
  }
  let mes = "";
  try { mes = String((await req.json()).mes ?? ""); } catch (_) { /* vazio */ }
  if (!/^\d{4}-\d{2}-01$/.test(mes)) {
    return new Response(JSON.stringify({ erro: "mes_invalido" }), { status: 400 });
  }
  const db = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    { auth: { persistSession: false } },
  );
  const { data, error } = await db.rpc("sheet_sync_month", { p_mes: mes });
  if (error) {
    return new Response(JSON.stringify({ erro: "falha_leitura" }), { status: 500 });
  }
  return new Response(JSON.stringify(data), {
    headers: { "content-type": "application/json" },
  });
});
