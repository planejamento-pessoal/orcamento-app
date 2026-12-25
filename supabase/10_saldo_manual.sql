-- Saldo da 99Pay digitado a mao (chave "Digitar o saldo" no cartao da 99Pay, versao 1.10.7).
-- Enquanto a chave estiver ligada, o app usa o valor digitado no lugar da leitura da Pluggy.
-- Usa as regras (RLS) e permissoes que app_settings ja tem. Pode rodar mais de uma vez.
alter table public.app_settings
  add column if not exists saldo99_manual boolean not null default false,
  add column if not exists saldo99_manual_cents bigint,
  add column if not exists saldo99_manual_at timestamptz;

alter table public.app_settings drop constraint if exists app_settings_saldo99_manual_ck;
alter table public.app_settings add constraint app_settings_saldo99_manual_ck check (
  (saldo99_manual_cents is null or saldo99_manual_cents between -99999999999999 and 99999999999999)
  and (not saldo99_manual or (saldo99_manual_cents is not null and saldo99_manual_at is not null))
);
