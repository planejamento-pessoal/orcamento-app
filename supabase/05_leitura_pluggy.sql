-- ════════════════════════════════════════════════════════════════════════
--  ORÇAMENTO — leituras da Pluggy para Investimentos e Faturas (versão 1.7.0)
--
--  RODE DEPOIS do 01_schema.sql (uma vez só; pode rodar de novo sem medo):
--   Supabase → SQL Editor → New query → cole este arquivo inteiro → Run.
--   (Se aparecer o aviso de "destructive operations", é só o "drop policy if exists" que deixa o
--    script repetível: confirme com "Run this query".)
--   Não depende do 02, 03 nem do 04: o saldo da 99Pay (02) continua com a tabela e as funções dele.
--
--  O QUE ISTO FAZ
--   O app ganhou a seção "Investimentos" (cofrinho da 99Pay e internacional/Avenue) e passou a
--   mostrar, no Mês, a fatura de cada cartão que o banco informa (Caixa, PicPay, Inter). Quem lê o
--   MeuPluggy é a Edge Function "leitura-pluggy" (só leitura: não existe ordem de pagamento, Pix
--   nem transferência em lugar nenhum). Aqui ficam duas coisas:
--     • pluggy_reads      o DIÁRIO: uma linha por tentativa (área, hora, deu certo ou o código do erro,
--                         quantos registros vieram). Sem nenhum valor em dinheiro e sem nome.
--     • pluggy_snapshots  a ÚLTIMA leitura boa de cada área (uma linha por área): é o que as telas mostram.
--                         Guarda nomes dos pacotes/cartões e valores em centavos. Nada de ID da Pluggy,
--                         número de conta, CPF, movimento linha a linha, senha, token ou chave.
--
--  O QUE ISTO NÃO FAZ
--   • NÃO mexe em nenhuma tabela do orçamento (itens, valores, marcas de pago, saldo, 99Pay).
--     O que o banco informa só vira valor no orçamento quando o app preenche um mês que está
--     VAZIO (nunca troca um valor que já existe), e isso passa pelas regras de sempre (admin/editor).
--   • NÃO libera nada para editor, leitor ou bloqueado: as duas tabelas e as duas funções são só do admin.
--     "anon" e "service_role" não recebem permissão nenhuma (mesma regra do 01).
--
--  ÁREAS: 'cofrinho' (pacotes da 99Pay), 'internacional' (Avenue) e 'faturas' (cartões).
--
--  LIMITES (para não martelar o MeuPluggy/Pluggy). Valem aqui no banco, não só no app, e são POR ÁREA:
--   • uma leitura por vez (a anterior que não respondeu em 90 s é dada como perdida);
--   • "ao abrir": no máximo 1 a cada 6 horas (o MeuPluggy só atualiza uma vez por dia);
--     "Ler agora" (manual): no mínimo 30 s entre uma e outra;
--   • no máximo 24 leituras a cada 24 h;
--   • leituras com mais de 90 dias são apagadas sozinhas.
--
--  SE VOCÊ CRIAR FUNÇÕES NOVAS no schema "public": veja o aviso no fim do cabeçalho do 01_schema.sql.
-- ════════════════════════════════════════════════════════════════════════

begin;

-- ─── Confere que o 01_schema.sql já foi rodado (sem ele nada aqui faz sentido) ──
do $$
begin
  if pg_catalog.to_regclass('public.profiles') is null
     or pg_catalog.to_regprocedure('public.app_role()') is null then
    raise exception 'RODE_O_01_ANTES: rode o 01_schema.sql e depois este arquivo. Nada foi aplicado.';
  end if;
end
$$;

-- ─── Diário das leituras ────────────────────────────────────────────────
-- Cada linha é UMA tentativa. Três estados possíveis (a regra pluggy_reads_state_chk impede qualquer mistura):
--   em andamento  ok vazio e nada preenchido;
--   deu certo     ok = true, com a hora do dado e quantos registros vieram (qtd);
--   falhou        ok = false, só com o código do erro.
-- "diag" é um bilhete curto só com CONTAGENS e códigos HTTP (nunca valores nem nomes): serve para achar, sem
-- olhar o seu dinheiro, em qual etapa uma leitura deu defeito.
create table if not exists public.pluggy_reads (
  id           bigint generated always as identity primary key,
  area         text not null check (area in ('cofrinho', 'internacional', 'faturas')),
  source       text not null check (source in ('ao_abrir', 'manual')),
  requested_at timestamptz not null default now(),
  finished_at  timestamptz,
  ok           boolean,
  data_as_of   timestamptz,   -- a que horas o dado vale, segundo o MeuPluggy (NÃO é a hora da leitura)
  item_status  text,          -- situação da conexão no MeuPluggy (ex.: UPDATED, LOGIN_ERROR)
  error        text,          -- código curto do erro (ex.: pluggy_indisponivel). Nunca texto livre.
  qtd          integer,       -- quantos registros vieram (pacotes, posições ou cartões)
  diag         jsonb,
  constraint pluggy_reads_state_chk check (
       (ok is null  and finished_at is null     and data_as_of is null     and error is null     and qtd is null     and item_status is null and diag is null)
    or (ok is true  and finished_at is not null and data_as_of is not null and error is null     and qtd is not null)
    or (ok is false and finished_at is not null and data_as_of is null     and error is not null and qtd is null)
  ),
  constraint pluggy_reads_error_chk  check (error is null or error ~ '^[a-z0-9_]{1,40}$'),
  constraint pluggy_reads_status_chk check (item_status is null or item_status ~ '^[A-Z_]{1,30}$'),
  constraint pluggy_reads_qtd_chk    check (qtd is null or qtd between 0 and 100000),
  constraint pluggy_reads_diag_chk   check (diag is null or (jsonb_typeof(diag) = 'object' and length(diag::text) <= 600))
);
create index if not exists pluggy_reads_area_idx on public.pluggy_reads (area, requested_at desc);

-- ─── Última leitura boa de cada área ────────────────────────────────────
-- Uma linha por área, trocada a cada leitura boa. Se a próxima tentativa falhar, a tela continua mostrando esta.
create table if not exists public.pluggy_snapshots (
  area        text primary key check (area in ('cofrinho', 'internacional', 'faturas')),
  read_id     bigint not null,
  saved_at    timestamptz not null default now(),
  data_as_of  timestamptz not null,
  item_status text,
  payload     jsonb not null,
  constraint pluggy_snap_status_chk  check (item_status is null or item_status ~ '^[A-Z_]{1,30}$'),
  constraint pluggy_snap_payload_chk check (jsonb_typeof(payload) = 'object' and length(payload::text) <= 60000)
);

-- ─── Confere o formato do que vai para a tabela de últimas leituras ─────
-- Só é chamada pela função que fecha a leitura (ninguém mais pode executá-la). Qualquer coisa fora do formato
-- (campo faltando, texto onde devia ter número, lista grande demais) recusa a gravação inteira. Valores: números
-- inteiros em centavos, até 11 dígitos (R$ 999.999.999,99), como no resto do app.
create or replace function public.pluggy_payload_ok(p_area text, p jsonb)
returns boolean
language plpgsql
stable
set search_path = ''
as $$
declare
  e jsonb;
  m record;
  f jsonb;
  v_int  constant text := '^-?[0-9]{1,11}$';
  v_uint constant text := '^[0-9]{1,11}$';
  v_dia  constant text := '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$';
begin
  if p is null or jsonb_typeof(p) is distinct from 'object' or (p -> 'v') is distinct from to_jsonb(1) then
    return false;
  end if;

  if p_area = 'cofrinho' then
    if jsonb_typeof(p -> 'pacotes') is distinct from 'array' or jsonb_array_length(p -> 'pacotes') > 40 then return false; end if;
    for e in select value from jsonb_array_elements(p -> 'pacotes') loop
      if coalesce(jsonb_typeof(e) is distinct from 'object'
          or jsonb_typeof(e -> 'nome') is distinct from 'string' or length(e ->> 'nome') not between 1 and 80
          or (e ->> 'origem') is null or (e ->> 'origem') not in ('reserva', 'investimento')
          or jsonb_typeof(e -> 'moeda') is distinct from 'string' or (e ->> 'moeda') !~ '^[A-Z]{3}$'
          or jsonb_typeof(e -> 'saldo') is distinct from 'number' or (e -> 'saldo')::text !~ v_int, true) then
        return false;
      end if;
      if e ? 'meses' then
        if jsonb_typeof(e -> 'meses') is distinct from 'object' or (select count(*) from jsonb_object_keys(e -> 'meses')) > 12 then return false; end if;
        for m in select key, value from jsonb_each(e -> 'meses') loop
          if coalesce(m.key !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' or jsonb_typeof(m.value) is distinct from 'object'
              or jsonb_typeof(m.value -> 'in') is distinct from 'number' or (m.value -> 'in')::text !~ v_uint
              or jsonb_typeof(m.value -> 'out') is distinct from 'number' or (m.value -> 'out')::text !~ v_uint, true) then
            return false;
          end if;
        end loop;
      end if;
    end loop;
    -- mov_ok: true = os movimentos de todos os investimentos foram lidos (os totais por mês são completos)
    if jsonb_typeof(p -> 'mov_ok') is distinct from 'boolean' then return false; end if;
    return true;

  elsif p_area = 'internacional' then
    if jsonb_typeof(p -> 'posicoes') is distinct from 'array' or jsonb_array_length(p -> 'posicoes') > 200 then return false; end if;
    for e in select value from jsonb_array_elements(p -> 'posicoes') loop
      if coalesce(jsonb_typeof(e) is distinct from 'object'
          or jsonb_typeof(e -> 'nome') is distinct from 'string' or length(e ->> 'nome') not between 1 and 80
          or jsonb_typeof(e -> 'tipo') is distinct from 'string' or length(e ->> 'tipo') not between 1 and 20
          or jsonb_typeof(e -> 'moeda') is distinct from 'string' or (e ->> 'moeda') !~ '^[A-Z]{3}$'
          or jsonb_typeof(e -> 'saldo') is distinct from 'number' or (e -> 'saldo')::text !~ v_int
          or (e ? 'lucro' and jsonb_typeof(e -> 'lucro') not in ('null', 'number'))
          or (e ? 'lucro' and jsonb_typeof(e -> 'lucro') = 'number' and (e -> 'lucro')::text !~ v_int)
          or (e ? 'qtd' and jsonb_typeof(e -> 'qtd') not in ('null', 'number')), true) then
        return false;
      end if;
    end loop;
    if jsonb_typeof(p -> 'contas') is distinct from 'array' or jsonb_array_length(p -> 'contas') > 10 then return false; end if;
    for e in select value from jsonb_array_elements(p -> 'contas') loop
      if coalesce(jsonb_typeof(e) is distinct from 'object'
          or jsonb_typeof(e -> 'nome') is distinct from 'string' or length(e ->> 'nome') not between 1 and 80
          or jsonb_typeof(e -> 'moeda') is distinct from 'string' or (e ->> 'moeda') !~ '^[A-Z]{3}$'
          or jsonb_typeof(e -> 'saldo') is distinct from 'number' or (e -> 'saldo')::text !~ v_int, true) then
        return false;
      end if;
    end loop;
    return true;

  elsif p_area = 'faturas' then
    if jsonb_typeof(p -> 'cartoes') is distinct from 'array' or jsonb_array_length(p -> 'cartoes') > 20 then return false; end if;
    for e in select value from jsonb_array_elements(p -> 'cartoes') loop
      if coalesce(jsonb_typeof(e) is distinct from 'object'
          or (e ->> 'banco') is null or (e ->> 'banco') not in ('caixa', 'picpay', 'inter')
          or jsonb_typeof(e -> 'nome') is distinct from 'string' or length(e ->> 'nome') not between 1 and 80
          or (e ? 'bandeira' and jsonb_typeof(e -> 'bandeira') not in ('null', 'string'))
          or (e ? 'bandeira' and jsonb_typeof(e -> 'bandeira') = 'string' and length(e ->> 'bandeira') not between 1 and 20)
          or (e ? 'final' and jsonb_typeof(e -> 'final') not in ('null', 'string'))
          or (e ? 'final' and jsonb_typeof(e -> 'final') = 'string' and (e ->> 'final') !~ '^[0-9A-Za-z]{1,8}$')
          -- lidas: false = o banco não liberou as faturas deste cartão (diferente de "sem fatura")
          or jsonb_typeof(e -> 'lidas') is distinct from 'boolean'
          or jsonb_typeof(e -> 'faturas') is distinct from 'array' or jsonb_array_length(e -> 'faturas') > 36, true) then
        return false;
      end if;
      for f in select value from jsonb_array_elements(e -> 'faturas') loop
        if coalesce(jsonb_typeof(f) is distinct from 'object'
            or jsonb_typeof(f -> 'venc') is distinct from 'string' or (f ->> 'venc') !~ v_dia
            or (f ? 'fecha' and jsonb_typeof(f -> 'fecha') not in ('null', 'string'))
            or (f ? 'fecha' and jsonb_typeof(f -> 'fecha') = 'string' and (f ->> 'fecha') !~ v_dia)
            or jsonb_typeof(f -> 'total') is distinct from 'number' or (f -> 'total')::text !~ v_int, true) then
          return false;
        end if;
      end loop;
    end loop;
    -- "bancos": um item por banco ligado (ok = leu; senão, o código do erro). O app precisa disto para nunca
    -- dizer "este cartão não tem fatura" quando, na verdade, o banco não foi lido.
    if jsonb_typeof(p -> 'bancos') is distinct from 'array' or jsonb_array_length(p -> 'bancos') not between 1 and 3 then return false; end if;
    for e in select value from jsonb_array_elements(p -> 'bancos') loop
      if coalesce(jsonb_typeof(e) is distinct from 'object'
          or (e ->> 'banco') is null or (e ->> 'banco') not in ('caixa', 'picpay', 'inter')
          or jsonb_typeof(e -> 'ok') is distinct from 'boolean'
          or (e ? 'erro' and jsonb_typeof(e -> 'erro') not in ('null', 'string'))
          or (e ? 'erro' and jsonb_typeof(e -> 'erro') = 'string' and (e ->> 'erro') !~ '^[a-z0-9_]{1,40}$')
          or (e ? 'status' and jsonb_typeof(e -> 'status') not in ('null', 'string'))
          or (e ? 'status' and jsonb_typeof(e -> 'status') = 'string' and (e ->> 'status') !~ '^[A-Z_]{1,30}$')
          or (e ? 'dado_em' and jsonb_typeof(e -> 'dado_em') not in ('null', 'string'))
          or (e ? 'dado_em' and jsonb_typeof(e -> 'dado_em') = 'string'
              and (e ->> 'dado_em') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,6})?Z$')
          -- leu: tem que dizer a que horas o dado vale; não leu: tem que dizer o motivo
          or (e -> 'ok' = to_jsonb(true) and (jsonb_typeof(e -> 'dado_em') is distinct from 'string'))
          or (e -> 'ok' = to_jsonb(false) and (jsonb_typeof(e -> 'erro') is distinct from 'string')), true) then
        return false;
      end if;
    end loop;
    if (select count(distinct b.value ->> 'banco') from jsonb_array_elements(p -> 'bancos') b) <> jsonb_array_length(p -> 'bancos') then
      return false;   -- o mesmo banco duas vezes
    end if;
    -- cada cartão tem que pertencer a um banco que consta em "bancos" e que foi lido
    for e in select value from jsonb_array_elements(p -> 'cartoes') loop
      if not exists (select 1 from jsonb_array_elements(p -> 'bancos') b
                      where b.value ->> 'banco' = e ->> 'banco' and b.value -> 'ok' = to_jsonb(true)) then
        return false;
      end if;
    end loop;
    return true;
  end if;

  return false;
end
$$;

-- ─── Começar uma leitura (a Edge Function chama ANTES de falar com a Pluggy) ─────
-- Só admin. Aplica os limites DA ÁREA e, se estiver tudo certo, registra a tentativa e devolve o número dela.
-- Devolve sempre um JSON:
--   {"permitido": true,  "id": 123}
--   {"permitido": false, "motivo": "em_andamento" | "limite_diario" | "intervalo", "espere_s": 42}
-- ("espere_s" só vem com "intervalo".) A Pluggy só é consultada se vier "permitido": true.
create or replace function public.pluggy_start_read(p_area text, p_source text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_gap  integer;
  v_last timestamptz;
  v_id   bigint;
begin
  if (select public.app_role()) is distinct from 'admin' then
    raise exception 'sem_permissao' using errcode = '42501';
  end if;
  if p_area is null or p_area not in ('cofrinho', 'internacional', 'faturas') then
    raise exception 'area_invalida' using errcode = '22023';
  end if;
  if p_source is null or p_source not in ('ao_abrir', 'manual') then
    raise exception 'origem_invalida' using errcode = '22023';
  end if;

  -- uma leitura por vez em cada área: sem isto, dois pedidos simultâneos passariam juntos pelas contas
  -- abaixo (intervalo e teto) antes de qualquer um deles ser registrado
  perform pg_advisory_xact_lock(hashtextextended('orc.pluggy.' || p_area, 0));

  delete from public.pluggy_reads where requested_at < now() - interval '90 days';

  -- tentativa que nunca respondeu (a função caiu no meio, por exemplo) vira falha, em vez de
  -- ficar "em andamento" para sempre
  update public.pluggy_reads
     set ok = false, finished_at = now(), error = 'sem_resposta'
   where area = p_area and ok is null and requested_at <= now() - interval '90 seconds';

  if exists (select 1 from public.pluggy_reads where area = p_area and ok is null) then
    return jsonb_build_object('permitido', false, 'motivo', 'em_andamento');
  end if;

  if (select count(*) from public.pluggy_reads
       where area = p_area and requested_at > now() - interval '24 hours') >= 24 then
    return jsonb_build_object('permitido', false, 'motivo', 'limite_diario');
  end if;

  v_gap := case p_source when 'ao_abrir' then 21600 else 30 end;
  select max(requested_at) into v_last from public.pluggy_reads where area = p_area;
  if v_last is not null and v_last > now() - make_interval(secs => v_gap) then
    return jsonb_build_object(
      'permitido', false, 'motivo', 'intervalo',
      'espere_s', greatest(1, ceil(extract(epoch from (v_last + make_interval(secs => v_gap) - now())))::integer));
  end if;

  insert into public.pluggy_reads (area, source) values (p_area, p_source) returning id into v_id;
  return jsonb_build_object('permitido', true, 'id', v_id);
end
$$;

-- ─── Terminar uma leitura (a Edge Function chama DEPOIS de falar com a Pluggy) ───
-- Só admin. Só fecha uma leitura que ainda está em andamento (fechar duas vezes dá erro).
-- Deu certo: p_ok = true, com p_data_as_of, p_qtd e p_payload (o formato é conferido por pluggy_payload_ok; se estiver
-- fora do combinado, nada é gravado). Falhou: p_ok = false, com p_error.
create or replace function public.pluggy_finish_read(
  p_id          bigint,
  p_ok          boolean,
  p_data_as_of  timestamptz default null,
  p_item_status text        default null,
  p_error       text        default null,
  p_qtd         integer     default null,
  p_diag        jsonb       default null,
  p_payload     jsonb       default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_area text;
begin
  if (select public.app_role()) is distinct from 'admin' then
    raise exception 'sem_permissao' using errcode = '42501';
  end if;
  if p_id is null or p_ok is null
     or (p_ok and (p_data_as_of is null or p_qtd is null or p_payload is null
                   or p_data_as_of < timestamptz '2000-01-01 00:00:00+00'
                   or p_data_as_of > now() + interval '1 day'))
     or (not p_ok and p_error is null) then
    raise exception 'parametro_invalido' using errcode = '22023';
  end if;

  select area into v_area from public.pluggy_reads where id = p_id;
  if v_area is null then
    raise exception 'leitura_nao_encontrada' using errcode = 'P0002';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('orc.pluggy.' || v_area, 0));

  if p_ok and not public.pluggy_payload_ok(v_area, p_payload) then
    raise exception 'payload_invalido' using errcode = '22023';
  end if;

  update public.pluggy_reads
     set ok          = p_ok,
         finished_at = now(),
         data_as_of  = case when p_ok then p_data_as_of end,
         item_status = p_item_status,
         error       = case when p_ok then null else p_error end,
         qtd         = case when p_ok then p_qtd end,
         diag        = p_diag
   where id = p_id and ok is null;
  if not found then
    raise exception 'leitura_nao_encontrada' using errcode = 'P0002';
  end if;

  if p_ok then
    insert into public.pluggy_snapshots (area, read_id, saved_at, data_as_of, item_status, payload)
    values (v_area, p_id, now(), p_data_as_of, p_item_status, p_payload)
    on conflict (area) do update
      set read_id = excluded.read_id, saved_at = excluded.saved_at, data_as_of = excluded.data_as_of,
          item_status = excluded.item_status, payload = excluded.payload;
  end if;
end
$$;

-- ─── Regras de acesso (RLS) ─────────────────────────────────────────────
alter table public.pluggy_reads enable row level security;
alter table public.pluggy_snapshots enable row level security;

drop policy if exists pluggy_reads_select on public.pluggy_reads;
create policy pluggy_reads_select on public.pluggy_reads for select to authenticated
  using ((select public.app_role()) = 'admin');

drop policy if exists pluggy_snapshots_select on public.pluggy_snapshots;
create policy pluggy_snapshots_select on public.pluggy_snapshots for select to authenticated
  using ((select public.app_role()) = 'admin');

-- ─── Permissões (segunda camada, além das regras acima) ─────────────────
-- Quem está logado só LÊ as tabelas (e só admin enxerga linhas). Ninguém escreve direto: as linhas só nascem e
-- mudam pelas 2 funções abaixo, que rodam como dono e conferem o papel antes.
revoke all on public.pluggy_reads, public.pluggy_snapshots from public, anon, authenticated, service_role;
grant select on public.pluggy_reads, public.pluggy_snapshots to authenticated;

do $$
begin
  execute format('revoke all on sequence %s from public, anon, authenticated, service_role',
                 pg_get_serial_sequence('public.pluggy_reads', 'id'));
end
$$;

revoke all on function public.pluggy_payload_ok(text, jsonb) from public, anon, authenticated, service_role;
revoke all on function public.pluggy_start_read(text, text) from public, anon, authenticated, service_role;
revoke all on function public.pluggy_finish_read(bigint, boolean, timestamptz, text, text, integer, jsonb, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.pluggy_start_read(text, text) to authenticated;
grant execute on function public.pluggy_finish_read(bigint, boolean, timestamptz, text, text, integer, jsonb, jsonb) to authenticated;

-- ─── Conferência final: se algo estiver fora do combinado, cancela tudo ──
-- (roda dentro da mesma transação: se falhar, NADA deste arquivo é aplicado)
do $$
declare
  v_priv  text;
  v_role  text;
  v_tab   text;
  v_has   boolean;
  v_bad   text;
  v_qual  text;
  v_func  text;
  v_seq   text := pg_catalog.pg_get_serial_sequence('public.pluggy_reads', 'id');
  v_tabs  constant text[] := array['public.pluggy_reads', 'public.pluggy_snapshots'];
  v_pols  constant text[] := array['pluggy_reads_select', 'pluggy_snapshots_select'];
  v_api   constant text[] := array['public.pluggy_start_read(text, text)',
                                   'public.pluggy_finish_read(bigint, boolean, timestamptz, text, text, integer, jsonb, jsonb)'];
  v_priv_f constant text[] := array['public.pluggy_payload_ok(text, jsonb)'];
  v_i     integer;
begin
  for v_i in 1 .. array_length(v_tabs, 1) loop
    v_tab := v_tabs[v_i];
    if not (select c.relrowsecurity from pg_catalog.pg_class c where c.oid = v_tab::regclass) then
      raise exception 'VERIFICACAO_FALHOU: a tabela % esta sem RLS. Nada foi aplicado.', v_tab;
    end if;

    -- "authenticated" só lê; "anon" e "service_role" não podem nada. (select/insert/update/references
    -- também são testados "em alguma coluna", porque permissão dada a uma coluna só não aparece no
    -- teste da tabela inteira.)
    foreach v_priv in array array['select', 'insert', 'update', 'delete', 'truncate', 'references', 'trigger'] loop
      foreach v_role in array array['anon', 'service_role', 'authenticated'] loop
        v_has := case when v_priv in ('select', 'insert', 'update', 'references')
                      then pg_catalog.has_any_column_privilege(v_role, v_tab, v_priv)
                      else pg_catalog.has_table_privilege(v_role, v_tab, v_priv) end;
        if v_role = 'authenticated' then
          if v_has is distinct from (v_priv = 'select') then
            raise exception 'VERIFICACAO_FALHOU: permissao de % para "authenticated" em % esta diferente do combinado. Nada foi aplicado.', v_priv, v_tab;
          end if;
        elsif v_has then
          raise exception 'VERIFICACAO_FALHOU: "%" tem permissao de % em %. Nada foi aplicado.', v_role, v_priv, v_tab;
        end if;
      end loop;
    end loop;

    -- regras de acesso: só a deste arquivo (uma regra de modelo do painel, como "using (true)", abriria a leitura)
    select string_agg(p.policyname, ', ' order by p.policyname) into v_bad
      from pg_catalog.pg_policies p
     where p.schemaname = 'public' and p.tablename = split_part(v_tab, '.', 2) and p.policyname <> v_pols[v_i];
    if v_bad is not null then
      raise exception 'VERIFICACAO_FALHOU: regra(s) de acesso desconhecida(s) em %: %. Apague com "drop policy" e rode de novo. Nada foi aplicado.', v_tab, v_bad;
    end if;
    -- e ela tem que ser EXATAMENTE "só admin lê" (o texto é comparado sem espaços, parênteses e "public.",
    -- porque o Postgres escreve a mesma regra de jeitos um pouco diferentes conforme o ambiente)
    select p.qual into v_qual
      from pg_catalog.pg_policies p
     where p.schemaname = 'public' and p.tablename = split_part(v_tab, '.', 2)
       and p.policyname = v_pols[v_i] and p.cmd = 'SELECT' and p.permissive = 'PERMISSIVE'
       and p.roles = array['authenticated']::name[];
    if v_qual is null
       or regexp_replace(v_qual, '[[:space:]()]|public\.', '', 'g') is distinct from 'SELECTapp_roleASapp_role=''admin''::text' then
      raise exception 'VERIFICACAO_FALHOU: a regra % nao esta como combinado (so admin le; esta assim: %). Nada foi aplicado.', v_pols[v_i], coalesce(v_qual, '(nao existe)');
    end if;
  end loop;

  -- contador das linhas do diário: ninguém além do dono mexe nele
  foreach v_role in array array['anon', 'authenticated', 'service_role'] loop
    foreach v_priv in array array['usage', 'select', 'update'] loop
      if pg_catalog.has_sequence_privilege(v_role, v_seq, v_priv) then
        raise exception 'VERIFICACAO_FALHOU: "%" tem permissao de % na sequencia %. Nada foi aplicado.', v_role, v_priv, v_seq;
      end if;
    end loop;
  end loop;

  -- funções com os nomes deste arquivo, mas com outros argumentos (sobras de versões antigas)
  select string_agg(p.oid::regprocedure::text, ', ' order by p.oid::regprocedure::text) into v_bad
    from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'
     and p.proname in ('pluggy_start_read', 'pluggy_finish_read', 'pluggy_payload_ok')
     and p.oid not in (select pg_catalog.to_regprocedure(f)::oid from unnest(v_api || v_priv_f) as f);
  if v_bad is not null then
    raise exception 'VERIFICACAO_FALHOU: funcao(oes) com nome deste app e argumentos diferentes: %. Apague com "drop function" e rode de novo. Nada foi aplicado.', v_bad;
  end if;

  -- a mesma regra geral do 01: nenhuma função do schema "public" (a API publica tudo que está ali)
  -- pode ser executada por anon nem por service_role (fora as de extensão e as de gatilho)
  select string_agg(p.oid::regprocedure::text, ', ' order by p.oid::regprocedure::text) into v_bad
    from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'
     and p.prokind in ('f', 'p')
     and p.prorettype not in ('pg_catalog.trigger'::regtype, 'pg_catalog.event_trigger'::regtype)
     and not exists (select 1 from pg_catalog.pg_depend d
                      where d.classid = 'pg_catalog.pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
     and (pg_catalog.has_function_privilege('anon', p.oid, 'execute')
          or pg_catalog.has_function_privilege('service_role', p.oid, 'execute'));
  if v_bad is not null then
    raise exception 'VERIFICACAO_FALHOU: anon ou service_role pode executar: %. Rode "revoke execute on function <nome> from public, anon, service_role;" e execute este arquivo de novo. Nada foi aplicado.', v_bad;
  end if;

  -- as 2 funções da API: liberadas para quem está logado (a conferência de admin é feita DENTRO delas)
  foreach v_func in array v_api loop
    if not pg_catalog.has_function_privilege('authenticated', v_func, 'execute') then
      raise exception 'VERIFICACAO_FALHOU: "authenticated" nao pode executar %. Nada foi aplicado.', v_func;
    end if;
    if pg_catalog.has_function_privilege('anon', v_func, 'execute')
       or pg_catalog.has_function_privilege('service_role', v_func, 'execute') then
      raise exception 'VERIFICACAO_FALHOU: anon ou service_role pode executar %. Nada foi aplicado.', v_func;
    end if;
  end loop;
  -- o conferidor de formato é interno: ninguém de fora o executa
  foreach v_func in array v_priv_f loop
    if pg_catalog.has_function_privilege('authenticated', v_func, 'execute')
       or pg_catalog.has_function_privilege('anon', v_func, 'execute')
       or pg_catalog.has_function_privilege('service_role', v_func, 'execute') then
      raise exception 'VERIFICACAO_FALHOU: %s deveria ser interna, mas alguem de fora pode executar. Nada foi aplicado.', v_func;
    end if;
  end loop;
end
$$;

commit;

-- RESULTADO: se a linha abaixo apareceu, deu tudo certo.
select 'ok' as leitura_pluggy_instalada,
       (select count(*) from public.pluggy_reads) as leituras_guardadas,
       (select count(*) from public.pluggy_snapshots) as areas_guardadas;
