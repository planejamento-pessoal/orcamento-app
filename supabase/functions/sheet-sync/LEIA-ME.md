# sheet-sync — espelho do mês atual na planilha

Opcional. Entrega os valores do mês (regra idêntica à do app) para um script do Google Sheets.

1. Rode `supabase/06_planilha_sync.sql` no SQL Editor.
2. Publique esta função com `verify_jwt` desligado (ela se protege sozinha com a senha).
3. Crie o segredo `SHEET_SYNC_TOKEN` (uma sequência aleatória de 64 letras e números) em
   Edge Functions → Secrets. Só quem manda essa senha no cabeçalho `x-sync-token` recebe dados.
4. Na planilha: Extensões → Apps Script, cole `tools/planilha-sync.gs`, troque
   `COLE_AQUI_A_SENHA_SHEET_SYNC_TOKEN` pela mesma senha, rode `instalar` e autorize.
5. Para o aviso instantâneo: Implantar → App da Web (executar como você, acesso "Qualquer pessoa";
   a senha protege) e rode o `insert` do fim do `06_planilha_sync.sql` com o endereço e a senha.

A planilha atualiza só a linha do mês atual (colunas mapeadas no topo do script). Contas do app
sem coluna na planilha aparecem na aba `SYNC_LOG`. Itens pagos/recebidos até a hora da leitura da
99Pay ficam em branco; o 99PAY recebe o saldo lido. Não guarde a senha neste repositório.
