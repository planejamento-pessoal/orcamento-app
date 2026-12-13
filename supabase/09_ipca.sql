-- IPCA: tabelas ipca_ref (realizado, IBGE via BCB SGS 433 e 13522), ipca_esperado (Focus, por ano) e ipca_pedidos.
-- Criadas em producao pelas migracoes ipca_tabelas_09 e ipca_processar_ordem_09b (13/12/2026).
-- Este arquivo guarda as funcoes como estao hoje (processar: mensal ANTES de acum12). Jobs pg_cron: ipca_pedir '10 9 1 * *' -> ipca_atualizar(); ipca_gravar '15 9 1 * *' -> ipca_processar().

create or replace function public.ipca_atualizar() returns text language plpgsql security definer set search_path to 'public', 'extensions', 'net' as $f$
declare a bigint; b bigint; c bigint; ini text;
begin
  ini := to_char(current_date - 500, 'DD/MM/YYYY');
  select net.http_get(url := 'https://api.bcb.gov.br/dados/serie/bcdata.sgs.433/dados?formato=json&dataInicial=' || ini, timeout_milliseconds := 20000) into a;
  insert into public.ipca_pedidos(id, tipo) values (a, 'mensal');
  select net.http_get(url := 'https://api.bcb.gov.br/dados/serie/bcdata.sgs.13522/dados?formato=json&dataInicial=' || ini, timeout_milliseconds := 20000) into b;
  insert into public.ipca_pedidos(id, tipo) values (b, 'acum12');
  select net.http_get(url := 'https://olinda.bcb.gov.br/olinda/servico/Expectativas/versao/v1/odata/ExpectativasMercadoAnuais?$top=300&$format=json&$orderby=Data%20desc&$filter=Indicador%20eq%20%27IPCA%27%20and%20baseCalculo%20eq%200%20and%20Data%20ge%20%27' || to_char(current_date - 21, 'YYYY-MM-DD') || '%27', timeout_milliseconds := 20000) into c;
  insert into public.ipca_pedidos(id, tipo) values (c, 'focus');
  return 'pedidos ' || a || ', ' || b || ' e ' || c;
end $f$;

create or replace function public.ipca_processar() returns text language plpgsql security definer set search_path to 'public', 'extensions', 'net' as $f$
declare p record; j jsonb; n int; out text := '';
begin
  for p in select cp.id, cp.tipo, h.status_code, h.content from public.ipca_pedidos cp join net._http_response h on h.id = cp.id where cp.processado_em is null order by case cp.tipo when 'mensal' then 0 when 'acum12' then 1 else 2 end, cp.id loop
    n := 0;
    begin
      if p.status_code <> 200 then raise exception 'http %', p.status_code; end if;
      j := p.content::jsonb;
      if p.tipo = 'mensal' then
        insert into public.ipca_ref(mes, var_mensal)
        select date_trunc('month', to_date(e->>'data', 'DD/MM/YYYY'))::date, (e->>'valor')::numeric from jsonb_array_elements(j) e where (e->>'valor')::numeric > -10 and (e->>'valor')::numeric < 30
        on conflict (mes) do update set var_mensal = excluded.var_mensal, atualizado_em = now();
        get diagnostics n = row_count;
      elsif p.tipo = 'acum12' then
        update public.ipca_ref r set acum_12m = u.v, atualizado_em = now()
        from (select date_trunc('month', to_date(e->>'data', 'DD/MM/YYYY'))::date as mes, (e->>'valor')::numeric as v from jsonb_array_elements(j) e where (e->>'valor')::numeric > -20 and (e->>'valor')::numeric < 200) u
        where r.mes = u.mes;
        get diagnostics n = row_count;
      else
        insert into public.ipca_esperado(ano, ipca_mediana, respondentes, data_pesquisa)
        select ano, med, resp, dt from (
          select distinct on (e->>'DataReferencia') (e->>'DataReferencia')::int as ano, (e->>'Mediana')::numeric as med, nullif(e->>'numeroRespondentes','')::int as resp, (e->>'Data')::date as dt
          from jsonb_array_elements(j->'value') e
          where e->>'DataReferencia' ~ '^20[0-9]{2}$' and (e->>'Mediana')::numeric > -10 and (e->>'Mediana')::numeric < 100
          order by e->>'DataReferencia', (e->>'Data')::date desc
        ) u
        on conflict (ano) do update set ipca_mediana = excluded.ipca_mediana, respondentes = excluded.respondentes, data_pesquisa = excluded.data_pesquisa, atualizado_em = now();
        get diagnostics n = row_count;
      end if;
      update public.ipca_pedidos set processado_em = now(), resultado = 'ok ' || n where id = p.id;
      out := out || p.tipo || ':ok' || n || ' ';
    exception when others then
      update public.ipca_pedidos set processado_em = now(), resultado = left('erro ' || sqlerrm, 200) where id = p.id;
      out := out || p.tipo || ':erro ';
    end;
  end loop;
  delete from public.ipca_pedidos where criado_em < now() - interval '60 days';
  return coalesce(nullif(out, ''), 'nada a processar');
end $f$;
