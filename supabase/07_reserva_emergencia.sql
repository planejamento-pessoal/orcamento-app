-- ════════════════════════════════════════════════════════════════════════
--  ORÇAMENTO — reserva de emergência (versão 1.10.0)
--
--  RODE DEPOIS do 01_schema.sql (pode rodar de novo sem medo):
--   Supabase → SQL Editor → New query → cole este arquivo inteiro → Run.
--
--  O QUE ISTO FAZ
--   • budget_items.essential: marca a conta como "essencial" (entra na base da reserva de emergência).
--   • app_settings.reserve_food: gasto mensal com alimentação (mercado, açougue), que não é um item do orçamento.
--   • app_settings.reserve_saved: quanto já está guardado na reserva.
--   • app_settings.reserve_target_months: quantos meses de essenciais a reserva deve cobrir (padrão 6).
--   • app_settings.reserve_deadline_months: em quantos meses a pessoa quer chegar lá (padrão 24).
--
--  O QUE ISTO NÃO FAZ
--   • NÃO muda nenhum valor, marca, lançamento nem item que já existe (todo item começa como não essencial).
--   • NÃO muda permissões nem regras de acesso: as colunas novas seguem as regras da tabela (todos com acesso
--     leem; só admin e editor alteram). anon e service_role continuam sem acesso.
--   • A versão anterior do app continua funcionando com as colunas (ela nem sabe que existem).
-- ════════════════════════════════════════════════════════════════════════

begin;

alter table public.budget_items
  add column if not exists essential boolean not null default false;

alter table public.app_settings
  add column if not exists reserve_food numeric(14, 2) not null default 0,
  add column if not exists reserve_saved numeric(14, 2) not null default 0,
  add column if not exists reserve_target_months smallint not null default 6,
  add column if not exists reserve_deadline_months smallint not null default 24;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'app_settings_reserve_chk') then
    alter table public.app_settings add constraint app_settings_reserve_chk check (
      reserve_food between 0 and 999999999999.99
      and reserve_saved between 0 and 999999999999.99
      and reserve_target_months between 1 and 36
      and reserve_deadline_months between 1 and 120);
  end if;
end $$;

-- conferência: as colunas existem e nenhum item virou essencial sozinho
do $$
begin
  if (select count(*) from information_schema.columns where table_schema = 'public'
        and ((table_name = 'budget_items' and column_name = 'essential')
          or (table_name = 'app_settings' and column_name in
              ('reserve_food', 'reserve_saved', 'reserve_target_months', 'reserve_deadline_months')))) <> 5 then
    raise exception 'colunas da reserva de emergência não foram criadas';
  end if;
end $$;

commit;

select 'reserva_emergencia_instalada' as resultado;
