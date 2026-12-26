-- A planilha segue o app: usa o saldo digitado quando a chave "Digitar o saldo" está ligada, e nos meses futuros só
-- retira o que foi pago/recebido adiantado. Rode depois do 06 e do 10. Pode rodar mais de uma vez.
create or replace function public.sheet_sync_month(p_mes date)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with hoje as (
    select date_trunc('month', now() at time zone 'America/Sao_Paulo')::date as mes
  ),
  chave as (
    select saldo99_manual, saldo99_manual_cents, saldo99_manual_at from app_settings limit 1
  ),
  leitura as (
    select saldo99_manual_cents as balance_cents, saldo99_manual_at as data_as_of
    from chave, hoje
    where saldo99_manual
      and date_trunc('month', saldo99_manual_at at time zone 'America/Sao_Paulo')::date = hoje.mes
    union all
    (select balance_cents, data_as_of
     from pay99_balance_reads
     where ok and balance_cents is not null
       and not coalesce((select saldo99_manual from chave), false)
     order by requested_at desc
     limit 1)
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
        'pago', marcado and case
                 when (select data_as_of from leitura) is null then p_mes <= (select mes from hoje)
                 else settled_at is null or settled_at <= (select data_as_of from leitura)
               end
      )) filter (where valor is not null and valor <> 0), '[]'::jsonb))
  from itens;
$$;
revoke all on function public.sheet_sync_month(date) from public, anon, authenticated;
grant execute on function public.sheet_sync_month(date) to service_role;
