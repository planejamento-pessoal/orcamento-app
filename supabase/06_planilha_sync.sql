-- ════════════════════════════════════════════════════════════════════════
--  ORÇAMENTO — espelho do mês atual na planilha do Google (opcional)
--
--  RODE DEPOIS do 01, 02 e 03 (usa as tabelas do orçamento e as leituras da 99Pay).
--  Pode rodar de novo sem medo.
--
--  O QUE FAZ
--   1) sheet_sync_month(mês): devolve os valores do mês com a MESMA regra do app
--      (pago/recebido até a hora da leitura da 99Pay some; marcado depois continua).
--      Só o service_role executa (a Edge Function "sheet-sync").
--   2) sheet_sync_config: guarda o endereço do script da planilha e a senha. Fica
--      fechada (RLS ligado, sem política). PREENCHA VOCÊ (veja o fim deste arquivo).
--   3) notify_sheet() + gatilhos: avisam o script da planilha na hora em que algo muda.
--      Se o aviso falhar, o app não é afetado.
--
--  NUNCA coloque a senha ou o endereço real neste arquivo: o repositório é público.
-- ════════════════════════════════════════════════════════════════════════

create or replace function public.sheet_sync_month(p_mes date)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with leitura as (
    select balance_cents, data_as_of
    from pay99_balance_reads
    where ok and balance_cents is not null
    order by requested_at desc
    limit 1
  ),
  itens as (
    select i.kind, i.name, i.carry_over, i.due_day,
      coalesce(e.amount, (select r.amount from item_rates r
        where r.item_id = i.id and r.from_month <= p_mes
        order by r.from_month desc limit 1)) as valor,
      (s.item_id is not null) as marcado,
      s.settled_at
    from budget_items i
    left join budget_entries e on e.item_id = i.id and e.month = p_mes
    left join budget_settled s on s.item_id = i.id and s.month = p_mes
    where i.active
      and (i.start_month is null or i.start_month <= p_mes)
      and (i.end_month is null or i.end_month >= p_mes)
  )
  select jsonb_build_object(
    'mes', p_mes,
    'saldo99_cents', (select balance_cents from leitura),
    'lido_em', (select data_as_of from leitura),
    'itens', coalesce(jsonb_agg(jsonb_build_object(
        'kind', kind, 'nome', name, 'carry', carry_over, 'due_day', due_day,
        'cents', round(valor * 100)::bigint,
        'pago', marcado and (settled_at is null
                 or (select data_as_of from leitura) is null
                 or settled_at <= (select data_as_of from leitura))
      )) filter (where valor is not null and valor <> 0), '[]'::jsonb))
  from itens;
$$;
revoke all on function public.sheet_sync_month(date) from public, anon, authenticated;
grant execute on function public.sheet_sync_month(date) to service_role;

create extension if not exists pg_net with schema extensions;

create table if not exists public.sheet_sync_config (
  id smallint primary key default 1 check (id = 1),
  url text not null,
  token text not null
);
alter table public.sheet_sync_config enable row level security;
revoke all on public.sheet_sync_config from anon, authenticated, public;

create or replace function public.notify_sheet()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
declare c record;
begin
  select url, token into c from public.sheet_sync_config where id = 1;
  if c.url is not null then
    begin
      perform net.http_post(
        url := c.url,
        body := jsonb_build_object('token', c.token),
        headers := jsonb_build_object('Content-Type', 'application/json'),
        timeout_milliseconds := 5000
      );
    exception when others then
      null; -- nunca atrapalha o app se o aviso falhar
    end;
  end if;
  return null;
end;
$$;
revoke all on function public.notify_sheet() from public, anon, authenticated;

drop trigger if exists sheet_sync_settled on public.budget_settled;
create trigger sheet_sync_settled after insert or update or delete on public.budget_settled
  for each statement execute function public.notify_sheet();
drop trigger if exists sheet_sync_entries on public.budget_entries;
create trigger sheet_sync_entries after insert or update or delete on public.budget_entries
  for each statement execute function public.notify_sheet();
drop trigger if exists sheet_sync_rates on public.item_rates;
create trigger sheet_sync_rates after insert or update or delete on public.item_rates
  for each statement execute function public.notify_sheet();
drop trigger if exists sheet_sync_items on public.budget_items;
create trigger sheet_sync_items after insert or update or delete on public.budget_items
  for each statement execute function public.notify_sheet();
drop trigger if exists sheet_sync_pay99 on public.pay99_balance_reads;
create trigger sheet_sync_pay99 after update on public.pay99_balance_reads
  for each statement execute function public.notify_sheet();

-- DEPOIS de publicar o script da planilha (tools/planilha-sync.gs como "App da Web"), rode UMA vez,
-- com o endereço e a senha de verdade (a mesma de SHEET_SYNC_TOKEN e do script):
--   insert into public.sheet_sync_config (id, url, token)
--   values (1, 'https://script.google.com/macros/s/SEU-CODIGO/exec', 'SUA-SENHA-LONGA')
--   on conflict (id) do update set url = excluded.url, token = excluded.token;
