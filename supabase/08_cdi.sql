-- 08_cdi.sql · CDI histórico e Selic/CDI ESPERADOS (pesquisa Focus do Banco Central), atualizados todo mês.
-- Só cria objetos novos (nada do orçamento é tocado). Repetível. Sem segredos: o banco busca dados PÚBLICOS do Banco Central pelo pg_net.
-- Leitura: só admin/editor do app. Escrita: só as funções abaixo (security definer), chamadas pelo pg_cron.
create extension if not exists pg_net;
create extension if not exists pg_cron;

create table if not exists public.cdi_ref (
  mes date primary key,                       -- 1º dia do mês
  cdi_aa numeric(7,4) not null check (cdi_aa > 0 and cdi_aa < 60),   -- CDI anualizado (% a.a.), último dia útil do mês (BCB SGS 4389)
  atualizado_em timestamptz not null default now()
);
create table if not exists public.cdi_esperado (
  reuniao text primary key check (reuniao ~ '^R[0-9]{1,2}/20[0-9]{2}$'),   -- reunião do Copom, como o Focus chama: R1/2027
  selic_mediana numeric(7,4) not null check (selic_mediana > 0 and selic_mediana < 60),  -- Selic esperada ao fim da reunião (% a.a., mediana do mercado)
  cdi_esperado_aa numeric(7,4) not null,      -- aproximação: Selic − 0,10 ponto (o CDI costuma ficar 0,10 abaixo da Selic)
  respondentes int,
  data_pesquisa date not null,
  atualizado_em timestamptz not null default now()
);
create table if not exists public.cdi_pedidos (
  id bigint primary key,                      -- id do pedido no pg_net
  tipo text not null check (tipo in ('cdi','focus')),
  criado_em timestamptz not null default now(),
  processado_em timestamptz,
  resultado text
);
alter table public.cdi_ref enable row level security;
alter table public.cdi_esperado enable row level security;
alter table public.cdi_pedidos enable row level security;
revoke all on public.cdi_ref, public.cdi_esperado, public.cdi_pedidos from anon, authenticated;
grant select on public.cdi_ref, public.cdi_esperado to authenticated;
drop policy if exists cdi_ref_le on public.cdi_ref;
create policy cdi_ref_le on public.cdi_ref for select to authenticated using (public.app_role() in ('admin','editor'));
drop policy if exists cdi_esperado_le on public.cdi_esperado;
create policy cdi_esperado_le on public.cdi_esperado for select to authenticated using (public.app_role() in ('admin','editor'));

-- 1) dispara os 2 pedidos ao Banco Central (a resposta chega depois, de forma assíncrona)
create or replace function public.cdi_atualizar() returns text
language plpgsql security definer set search_path = public, extensions, net as $$
declare r1 bigint; r2 bigint; ini text;
begin
  ini := to_char(current_date - 120, 'DD/MM/YYYY');
  select net.http_get(url := 'https://api.bcb.gov.br/dados/serie/bcdata.sgs.4389/dados?formato=json&dataInicial=' || ini, timeout_milliseconds := 20000) into r1;
  insert into public.cdi_pedidos(id, tipo) values (r1, 'cdi');
  select net.http_get(url := 'https://olinda.bcb.gov.br/olinda/servico/Expectativas/versao/v1/odata/ExpectativasMercadoSelic?$top=400&$format=json&$orderby=Data%20desc&$filter=baseCalculo%20eq%200%20and%20Data%20ge%20%27' || to_char(current_date - 21, 'YYYY-MM-DD') || '%27', timeout_milliseconds := 20000) into r2;
  insert into public.cdi_pedidos(id, tipo) values (r2, 'focus');
  return 'pedidos ' || r1 || ' e ' || r2;
end $$;

-- 2) lê as respostas já chegadas e grava (só valores que passam nas conferências)
create or replace function public.cdi_processar() returns text
language plpgsql security definer set search_path = public, extensions, net as $$
declare p record; j jsonb; n int; out text := '';
begin
  for p in select cp.id, cp.tipo, h.status_code, h.content from public.cdi_pedidos cp join net._http_response h on h.id = cp.id where cp.processado_em is null loop
    n := 0;
    begin
      if p.status_code <> 200 then raise exception 'http %', p.status_code; end if;
      j := p.content::jsonb;
      if p.tipo = 'cdi' then
        insert into public.cdi_ref(mes, cdi_aa, atualizado_em)
        select mes, v, now() from (
          select distinct on (date_trunc('month', d)) date_trunc('month', d)::date as mes, v from (
            select to_date(e->>'data', 'DD/MM/YYYY') as d, replace(e->>'valor', ',', '.')::numeric as v from jsonb_array_elements(j) e
          ) t where v > 0 and v < 60 order by date_trunc('month', d), d desc
        ) u
        on conflict (mes) do update set cdi_aa = excluded.cdi_aa, atualizado_em = now();
        get diagnostics n = row_count;
      else
        insert into public.cdi_esperado(reuniao, selic_mediana, cdi_esperado_aa, respondentes, data_pesquisa, atualizado_em)
        select reuniao, med, round(med - 0.10, 4), resp, dt, now() from (
          select distinct on (e->>'Reuniao') e->>'Reuniao' as reuniao, (e->>'Mediana')::numeric as med, nullif(e->>'numeroRespondentes','')::int as resp, (e->>'Data')::date as dt
          from jsonb_array_elements(j->'value') e
          where e->>'Reuniao' ~ '^R[0-9]{1,2}/20[0-9]{2}$' and (e->>'Mediana')::numeric > 0 and (e->>'Mediana')::numeric < 60
          order by e->>'Reuniao', (e->>'Data')::date desc
        ) u
        on conflict (reuniao) do update set selic_mediana = excluded.selic_mediana, cdi_esperado_aa = excluded.cdi_esperado_aa, respondentes = excluded.respondentes, data_pesquisa = excluded.data_pesquisa, atualizado_em = now();
        get diagnostics n = row_count;
      end if;
      update public.cdi_pedidos set processado_em = now(), resultado = 'ok ' || n where id = p.id;
      out := out || p.tipo || ':ok' || n || ' ';
    exception when others then
      update public.cdi_pedidos set processado_em = now(), resultado = left('erro ' || sqlerrm, 200) where id = p.id;
      out := out || p.tipo || ':erro ';
    end;
  end loop;
  delete from public.cdi_pedidos where criado_em < now() - interval '60 days';
  return coalesce(nullif(out, ''), 'nada a processar');
end $$;
revoke all on function public.cdi_atualizar(), public.cdi_processar() from public, anon, authenticated;

-- todo dia 1 às 09:00 UTC (06:00 em São Paulo) pede; 09:05 grava. Mês a mês basta: o Focus muda toda segunda e o Copom, a cada ~45 dias.
select cron.unschedule(jobid) from cron.job where jobname in ('cdi_pedir', 'cdi_gravar');
select cron.schedule('cdi_pedir', '0 9 1 * *', $c$select public.cdi_atualizar()$c$);
select cron.schedule('cdi_gravar', '5 9 1 * *', $c$select public.cdi_processar()$c$);
