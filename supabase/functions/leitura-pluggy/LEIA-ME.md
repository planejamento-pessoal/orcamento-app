# Investimentos e faturas dos cartões no app Orçamento (somente leitura) — LEIA-ME

As mensagens do app que dizem "veja o LEIA-ME" falando de Investimentos, do cofrinho, da Avenue ou das faturas dos cartões se referem a este guia. (O guia do saldo da 99Pay no Mês continua sendo o da pasta `saldo-99pay/`; as duas funções convivem.)

**Situação em 03/12/2026 (versão 1.7.0):** o código foi testado no meu ambiente de teste (Pluggy e Supabase **simulados**). **No Supabase de verdade, os passos 1 e 2 já foram feitos hoje**: a função `leitura-pluggy` foi publicada (por volta das 22h50) e o banco (`05_leitura_pluggy.sql`) foi aplicado às 23h14, como a migração `leitura_pluggy_05`; as duas coisas foram conferidas depois (o resto do banco ficou idêntico ao de antes, as 2 tabelas novas estão vazias e só o admin as enxerga, e o texto da função no ar é idêntico ao `index.ts`). **Continuam pendentes:** as autorizações dos bancos na Pluggy e os segredos de conexão (passo 3, **só você**) e a publicação do app 1.7.0 no GitHub Pages (passo 4, só quando você mandar mesclar o pedido). **Ninguém viu uma leitura real funcionar ainda**, e nenhuma leitura foi disparada no ar. O item 9 diz exatamente o que falta provar.

---

## 1. O que o app passa a ter (versão 1.7.0)

**Só para o admin (você).** Editor, leitor e bloqueado continuam vendo o app exatamente como era: sem a lateral, sem Investimentos, sem o cartão de faturas e sem nenhum pedido ao MeuPluggy.

### O fichário

O app ganha **abas na lateral direita, como as de um fichário de antigamente**: cada matéria numa aba, escrita na vertical, na borda do caderno.

- **Orçamento** (aba 1): é o app de sempre, com o menu de baixo de sempre (Mês, Projeção, Simulação, Compras, Itens, Conta). Nada mudou de lugar.
- **Investimentos** (aba 2): uma "página nova" com o **seu próprio menu embaixo**: **Internacional** (a Avenue) e **Cofrinho 99Pay** (os pacotes).
- O app lembra em qual tela de cada aba você estava; ao trocar de aba você volta para onde parou.
- Em Investimentos, o botão de atualizar do topo vira **"Ler agora"** (lê a tela aberta); na aba Orçamento ele continua recarregando os dados como sempre.

### Internacional (Avenue)

As posições e o saldo da Avenue **na moeda original** (dólar não é convertido: o app não inventa câmbio) e, quando o MeuPluggy informa, o lucro de cada posição. Os valores são os da hora do dado, que aparece na tela.

### Cofrinho 99Pay (pacotes)

Cada **pacote** do cofrinho (cada "caixinha" ou investimento da 99Pay) com o saldo e, **quando o MeuPluggy entrega as movimentações**, quanto entrou e saiu por mês (os 6 últimos meses, somados dentro da função: o banco guarda só o total do mês, nunca linha a linha). Se o MeuPluggy só informar os saldos, a tela **diz isso com todas as letras** em vez de inventar o histórico. Os nomes dos pacotes vêm do MeuPluggy; **não estão escritos em nenhum arquivo deste repositório**.

### Faturas dos cartões (no Mês)

Um cartão **"Faturas dos cartões"** aparece no Mês para o admin, com a fatura de cada cartão da **Caixa, do PicPay e do Inter** (total e vencimento). O valor vai para o **mês do vencimento**, que é quando você paga (a fatura que vence em janeiro entra em janeiro, mesmo tendo sido gastada em dezembro). A **Porto Seguro continua manual** (não está ligada ao MeuPluggy).

Como o app trata a fatura (as regras estão no código e nos testes):
- Cada cartão precisa estar ligado a **um item do orçamento** (o item "Caixa", por exemplo). O app **sugere pelo nome**; você confirma ou troca em **Ajustes** (no próprio cartão). Essa escolha é a **única coisa guardada no aparelho** (qual cartão alimenta qual item, e se o preenchimento sozinho está ligado). Nenhum valor é guardado no aparelho.
- **Preenchimento sozinho (ligado de fábrica; dá para desligar em Ajustes):** o app só lança a fatura **sozinho** quando ela já está **fechada**, o mês de pagamento está **vazio** (sem valor, ou com previsto zero), há uma só fatura e um só cartão para aquele item. Ele **nunca troca** um valor que já existe (a gravação é "inserir se não existir").
- Em **todos os outros casos** o app não mexe em nada e mostra o botão **"Usar R$ …"**: o valor só entra quando **você toca**, pelo mesmo caminho de sempre da edição de um mês. Se o mês já tem um valor que **você** lançou, o app **pergunta antes** de trocar. Fatura **aberta** (ainda muda) sempre vem com aviso e botão, nunca sozinha. Fatura **zerada** não é lançada.
- Quando um mesmo item recebe mais de um cartão ou mais de uma fatura no mesmo mês, o app avisa "N faturas neste item, somadas" e oferece o botão **"Lançar a soma R$ …"** (só quando todas já estão fechadas e o mês está vazio; com alguma aberta, vem o aviso). Isso nunca é lançado sozinho.

Tudo isso passa pelas regras de sempre do banco: quem não pode editar não consegue lançar.

---

## 2. O que você pediu e como ficou

| Pedido (1/12) | Como ficou |
|---|---|
| Pegar o valor dos cartões da Caixa, PicPay e Inter | Cartão "Faturas dos cartões" no Mês (item 1), valor no mês do vencimento. |
| Criar uma parte para pegar o que você coloca no cofrinho da 99Pay | **Cofrinho 99Pay** em Investimentos, pacote por pacote. O quanto "entra" por mês só aparece se o MeuPluggy entregar as movimentações (item 9). |
| Parte de investimentos "como uma nova página com novos menus abaixo", puxada por uma **aba lateral tipo fichário** | O fichário da lateral, com **Orçamento** e **Investimentos**; menu de baixo próprio com **Internacional** e **Cofrinho 99Pay**. |
| Internacional = **Avenue**, cadastrada no MeuPluggy | Tela **Internacional**, na moeda original. |
| Cofrinho com os "devidos pacotes" | Um bloco por pacote, com o nome que o MeuPluggy informa. |

---

## 3. Quem faz o quê (e o que precisa da sua autorização)

| Passo | Quem | Autorização | Situação em 03/12 |
|---|---|---|---|
| 1. Criar as 2 tabelas e as 3 funções no banco (`05_leitura_pluggy.sql`) | você no SQL Editor, **ou eu** | eu só faço com a sua ordem expressa, com cópia de segurança e contagens **antes** e conferência **depois** | **Feito em 03/12 (23h14)**, com a sua ordem, e conferido depois |
| 2. Publicar a função `leitura-pluggy` (com "Verify JWT" desligado) | você no editor do Supabase, **ou eu** | idem; depois eu comparo o texto no ar com o `index.ts` | **Feito em 03/12 (por volta das 22h50)**; o texto no ar é idêntico ao `index.ts` |
| 3. Ligar as contas na Pluggy e criar os segredos de conexão | **só você** | os IDs e as chaves **nunca passam por mim nem pelo chat** | **Pendente (você)** |
| 4. Publicar o app 1.7.0 (aceitar o pedido de mesclagem no GitHub) | **eu**, só com a sua ordem escrita no chat | o `main` é o que os celulares leem | **Pendente** |
| 5. Primeira leitura de verdade | você abre o app | — | Pendente |

Se algum passo faltar, **o app não quebra** (nos meus testes, nenhum destes casos derrubou o app):
- sem o passo 1: Investimentos explica que falta rodar o `05_leitura_pluggy.sql`, o cartão de faturas **nem aparece** e o app não chama a função;
- sem o passo 2: as telas dizem que a função ainda não foi instalada;
- sem o passo 3: a tela diz qual segredo falta, pelo **nome**.

---

## 4. Passo a passo (copiar e colar)

Siga **nesta ordem**. Os nomes de menus do Supabase e da Pluggy podem ter mudado; se a sua tela for diferente, pare e me diga o que aparece.

### Passo 1: o banco

1. Supabase → projeto **orcamento** → **SQL Editor** → **New query**.
2. Abra `supabase/05_leitura_pluggy.sql`, copie **tudo**, cole e toque em **Run**.
3. Se aparecer um aviso de "destructive operations", é só o `drop policy if exists` que deixa o arquivo repetível. Confirme em **Run this query**.
4. Deve terminar sem erro (normalmente "Success. No rows returned"). Se aparecer `RODE_O_01_ANTES`, rode primeiro o `01_schema.sql`. Se aparecer `VERIFICACAO_FALHOU`, **pare e me mande o texto**: o arquivo se autoverifica e cancela tudo se algo ficar aberto.
5. Pode rodar de novo quando quiser: não apaga as leituras. **Não mexe em nenhuma tabela do orçamento** (itens, valores, marcas de pago, saldo, 99Pay) e não depende do 02, 03 nem do 04.

### Passo 2: a função

1. Supabase → **Edge Functions** → **Deploy a new function** → **Via Editor**.
2. Nome: exatamente `leitura-pluggy` (minúsculas, com hífen).
3. Apague o exemplo, cole **tudo** de `supabase/functions/leitura-pluggy/index.ts` e toque em **Deploy**.
4. **Desligue a verificação de JWT** da função (aparece como "Verify JWT", "Enforce JWT Verification" ou parecido). Por quê: quem confere o login é o **banco** (a função repassa o seu login e o banco decide se você é admin). Sem login de admin válido, o banco recusa e a Pluggy nem é chamada. Se esta chave ficar ligada, as telas dirão "Sua sessão expirou" logo depois de entrar. Se não achar a chave, me diga o que aparece.

### Passo 3: ligar as contas e criar os segredos (só você digita)

**3a. As conexões na Pluggy.** O Meu Pluggy gratuito aceita até **5 conexões ativas, todas de contas do mesmo titular, sem uso comercial** (segundo a Pluggy; confira no seu painel): 99Pay (que você já tem), **Caixa, PicPay, Inter e Avenue**. O conector "MeuPluggy" pede **uma autorização por banco**: para cada banco, no painel da Pluggy (Dashboard), dentro da **mesma aplicação** cujas chaves (Client ID e Client Secret) já estão nos segredos da função `saldo-99pay`, crie uma conexão com o conector **MeuPluggy**, entre com a sua conta do Meu Pluggy e autorize **aquele** banco. Um banco que você adicionar no Meu Pluggy depois também precisa da própria autorização. Se uma conexão estiver em outra aplicação, a Pluggy responde "não encontrada". Cada conexão gera o seu próprio **Item ID** (passo 3b). Se a sua tela for diferente, pare e me diga o que aparece.

**3b. Os segredos.** Supabase → **Edge Functions** → **Secrets** → adicionar cada um (nome e valor) e salvar. **Os que já existem não precisam ser refeitos** (esta função usa os mesmos da `saldo-99pay`):

| Nome (exatamente assim) | Valor | Já existe? |
|---|---|---|
| `PLUGGY_CLIENT_ID` | o Client ID da sua aplicação na Pluggy | sim |
| `PLUGGY_CLIENT_SECRET` | o Client Secret da **mesma** aplicação | sim |
| `APP_ORIGIN` | `https://planejamento-pessoal.github.io` (exatamente isso, sem barra no fim e sem `/orcamento-app`) | sim |
| `PLUGGY_ITEM_ID` | o Item ID da conexão da **99Pay** (vale para o cofrinho e para o saldo) | sim |
| `PLUGGY_ITEM_AVENUE` | o Item ID da **Avenue** | **novo** |
| `PLUGGY_ITEM_CAIXA` | o Item ID do cartão da **Caixa** | **novo** |
| `PLUGGY_ITEM_PICPAY` | o Item ID do cartão do **PicPay** | **novo** |
| `PLUGGY_ITEM_INTER` | o Item ID do cartão do **Inter** | **novo** |

- Para achar um Item ID: Pluggy → **Demo** → três pontinhos da conexão → **Copiar Item ID** (a mesma tela de quando você pegou o da 99Pay).
- **Basta ter um** dos três de cartão: o cartão que faltar simplesmente não é lido (a tela de faturas avisa qual segredo falta).
- Copie **direto** do painel da Pluggy para o do Supabase. **Nunca** cole no chat, WhatsApp, e-mail, print ou bloco de notas.
- A função ignora espaços nas pontas, mas confira se não sobrou nada colado junto.
- Os segredos valem na hora, sem publicar a função de novo. Se uma tela ainda disser que falta segredo depois de 1 minuto, me avise.

### Passo 4: publicar o app 1.7.0

Eu abro um **pedido de mesclagem** (pull request) no GitHub, com a descrição em português, e **só aceito quando você mandar, por escrito, aqui no chat**. Depois que aceitar:

- Em até uns 10 minutos o GitHub Pages publica; o app pega a versão nova na próxima abertura (faixa "Tem uma versão nova do app", ou Conta → Sobre → Atualizar agora).
- **O APK instalado não precisa ser refeito** (e nenhum arquivo de segurança foi mexido): `docs/index.html`, a lista de arquivos do carregador, `docs/sw.js` e `docs/config.js` **não mudaram** e nenhum arquivo `.js` novo foi criado. O APK abre o mesmo endereço de sempre.
- Pode ser feito antes ou depois dos passos 1 a 3: sem eles o app só explica o que falta (item 3).
- **Para voltar atrás:** me peça para desfazer a mesclagem (um "revert" do pedido da 1.7.0), ou veja o item 10.

### Passo 5: primeira leitura de verdade

1. Entre como admin. Deve aparecer a **lateral com duas abas**. Toque em **Investimentos**.
2. Em **Internacional** e em **Cofrinho 99Pay** deve aparecer "Lendo…" e depois os dados, com "Dado de dd/mm às hh:mm". No **Mês**, o cartão **Faturas dos cartões**.
3. Compare com os aplicativos de cada banco. Uma pequena diferença é esperada se o banco mexeu depois da última atualização do MeuPluggy (que atualiza mais ou menos 1 vez por dia).
4. Apareceu aviso? Procure o texto no item 5. Se não resolver, me mande **só o texto do aviso** (nunca chaves, IDs nem prints com CPF, número de conta ou saldo).
5. Me avise que abriu o app: se esta conversa ainda estiver aberta, eu confiro no diário do Supabase **só** hora, situação e contagens (nunca saldo nem valores).

---

## 5. Mensagens e o que fazer

| O que aparece | O que fazer |
|---|---|
| O banco ainda não tem a leitura dos investimentos e das faturas… `05_leitura_pluggy.sql` | Passo 1. |
| A função leitura-pluggy ainda não foi instalada | Passo 2. |
| A função de leitura não aceitou o endereço deste app… `APP_ORIGIN` | Confira o segredo `APP_ORIGIN` (sem barra no fim). |
| …faltam segredos dela no Supabase | Confira `PLUGGY_CLIENT_ID`, `PLUGGY_CLIENT_SECRET` e `APP_ORIGIN`. |
| Falta ligar esta conexão… informe o segredo `PLUGGY_ITEM_…` | Passo 3b: o nome do segredo que falta vem na própria mensagem. |
| A Pluggy recusou as chaves da função | As chaves foram trocadas na Pluggy? Atualize `PLUGGY_CLIENT_ID` e `PLUGGY_CLIENT_SECRET` (as duas, da mesma aplicação). |
| A Pluggy não encontrou esta conexão | A conexão foi refeita ou apagada no MeuPluggy, ou está em outra aplicação da Pluggy. Copie o Item ID de novo e atualize o segredo. |
| O MeuPluggy não libera esse tipo de dado desta conexão | Nada foi alterado. É um limite do banco/MeuPluggy; me avise qual tela foi. |
| A Pluggy não disse quando o dado foi atualizado, então não mostro os valores | De propósito: sem a hora do dado, ele poderia estar velho sem eu saber. Tente de novo mais tarde. |
| Esta parte já foi lida 24 vezes nas últimas 24 horas / Leitura feita há pouco / Já tem uma leitura em andamento | Os limites do banco funcionando (item 7). Espere. |
| A Pluggy pediu para esperar / está fora do ar | Tente mais tarde. O app continua mostrando a última leitura boa. |
| Deu erro dentro da função (não foi a Pluggy) | Tente de novo; se repetir, me avise (eu olho os registros da função). |
| *Situação da conexão:* "O MeuPluggy não conseguiu entrar na conta" | Abra o MeuPluggy (botão na tela) e reconecte o banco. |
| *Situação da conexão:* "A última atualização do MeuPluggy deu erro…" | Abra o MeuPluggy e toque em Atualizar; depois "Ler agora". |
| *Situação da conexão:* "O MeuPluggy está esperando uma ação sua" | Abra o MeuPluggy e conclua o que ele pede (aprovação no banco, por exemplo). |

Sempre que uma leitura falha, **a tela continua mostrando a última leitura boa** (com a hora dela) e diz o motivo em português.

---

## 6. Segurança, em resumo

- **Somente leitura.** Para a Pluggy só saem chamadas de **leitura**, de uma lista fechada (login da aplicação, a conexão, as contas, os investimentos e os movimentos deles, as faturas); qualquer outra é recusada **antes de ir à rede**. Não existe pagamento, Pix, transferência, resgate nem aplicação em lugar nenhum do código, e a função não pede atualização do MeuPluggy (a Pluggy não deixa).
- **Quem decide é o banco.** A função só chama a Pluggy **depois** que o banco confirma que você é admin e que os limites permitem. A função **não usa** a chave `service_role`: ela repassa o seu login.
- **O que é guardado no banco** (só o admin lê; `anon` e `service_role` não têm permissão nenhuma): `pluggy_reads` é o **diário** (hora, área, deu certo ou o código do erro, quantos registros vieram; **sem valor e sem nome**) e `pluggy_snapshots` é a **última leitura boa** de cada área (nomes de pacotes/cartões e valores em centavos). **Nunca** vão para o banco: número de conta ou de cartão (só os 4 últimos dígitos do cartão), CPF, nome do titular, descrição de compra, ID da Pluggy, senha, token ou chave.
- **O que fica no aparelho:** só a escolha de qual cartão alimenta qual item do orçamento (e se o preenchimento sozinho está ligado). **Nenhum valor** e nenhum dado do Pluggy vai para a cópia do aparelho: tudo vive só na memória do app do admin e some ao sair, bloquear ou trocar de conta.
- **Nada novo na política de segurança do app** (CSP): o app **nunca fala com a Pluggy**, só com o seu Supabase. O único link externo é o botão **Abrir MeuPluggy** (abre `https://meu.pluggy.ai/` fora do app).
- **Nos registros da função** (logs) não entram valores, nomes nem chaves: só "qual chamada", o código HTTP e contagens.

## 7. Limites

Valem **no banco** (não só no app) e **por área** (cofrinho, internacional e faturas contam separado):
- uma leitura por vez (se a anterior não respondeu em 90 s, é dada como perdida);
- **ao abrir** (automática): no máximo 1 a cada **6 horas** (o MeuPluggy só atualiza uma vez por dia). O app pede sozinho, em silêncio, uma área de cada vez, ao abrir o app, ao abrir Investimentos e depois de recarregar os dados; só aparece se der defeito;
- **Ler agora** (manual): no mínimo **30 segundos** entre uma e outra;
- no máximo **24 leituras a cada 24 horas**;
- leituras do diário com mais de **90 dias** são apagadas sozinhas.

Dado com mais de **30 horas** fica marcado como desatualizado na tela.

## 8. Arquivos desta entrega

| Arquivo | Para quê |
|---|---|
| `supabase/05_leitura_pluggy.sql` | As 2 tabelas, as 3 funções, as regras de acesso e a autoverificação (passo 1). |
| `supabase/functions/leitura-pluggy/index.ts` | A função (passo 2). |
| `supabase/functions/leitura-pluggy/LEIA-ME.md` | Este guia. |
| `docs/js/app.js`, `proj-view.js`, `month-view.js`, `data.js`, `format.js`, `dom.js` e `docs/app.css` | O app 1.7.0: fichário, telas de Investimentos, cartão de faturas, leitura e conferência. **Nenhum arquivo novo; `index.html`, `sw.js`, `config.js` e o APK não mudaram.** |
| `tests/leitura-pluggy-funcao.test.js`, `leitura-pluggy-app.test.js`, `leitura-pluggy-tela.test.js` | Testes automáticos da função, da camada de dados e da ligação das telas (e mais três arquivos de teste de versões antigas, atualizados de propósito para a 1.7.0). |

## 9. O que foi e o que NÃO foi testado

**Testado (no meu ambiente de teste, com dados inventados):**
- A **função** com a Pluggy simulada: 52 testes (só chamadas de leitura da lista fechada; nada de valor nem nome em log; cada código de erro; limites; formato de tudo que ela grava).
- O **banco** num Postgres 16 de verdade, limpo: aplicar o `05`, aplicar de novo, as regras de acesso (só admin), os limites e a recusa de formato errado; **o roteiro de desfazer** do item 10 (remove só o que o `05` criou e deixa o resto idêntico).
- O **app**: a conferência de cada formato que o banco guarda (o app confere de novo antes de desenhar), o plano das faturas (todas as combinações de mês vazio/preenchido, fechada/aberta, um/vários cartões), e a ligação das telas.
- A **tela num Chromium de verdade**, com a função e o banco simulados (81 conferências): o admin vê a lateral e as duas abas; o editor vê o app de sempre; sem sobra de rolagem lateral em 320 e 360 px; a lateral nunca cobre o conteúdo nem o menu de baixo; alvos de toque de pelo menos 44 px de altura; tema claro e escuro; as leituras automáticas acontecem uma vez por abertura e só com 6 h ou mais desde a última; o preenchimento sozinho faz **uma** gravação "inserir se não existir"; recusa da função e banco sem as tabelas mostram o aviso em português e não derrubam nada.

**NÃO foi testado — vai ser o primeiro teste de verdade:**
- **Nenhuma leitura real da Pluggy.** O que o MeuPluggy de fato devolve depende de cada banco, e eu não vi nenhuma resposta real.
- **Investimentos no seu plano da Pluggy:** a lista de produtos liberados para a sua conta (vista só nos dados de cadastro, sem tocar em nenhum valor) mostra **contas, cartões de crédito e transações** e **não** mostra "investimentos"; já o conector MeuPluggy declara suportar investimentos e a Pluggy diz que o Meu Pluggy gratuito cobre investimentos. Não consegui confirmar daqui qual das duas vale para a sua conta. Se a leitura de investimentos for recusada, a função não quebra: no cofrinho ficam só os pacotes que vierem como conta (a "reserva"), no Avenue ficam só as contas, e, se nada vier, a tela mostra "O MeuPluggy não libera esse tipo de dado desta conexão. Nada foi alterado." Isso afetaria o Avenue e os pacotes do cofrinho que a 99Pay guarda como investimento; as **faturas dos cartões**, segundo a Pluggy, vêm junto com o produto de cartões de crédito (que está na lista do seu plano), mas isso também não foi testado.
- **Cofrinho da 99Pay:** não sei se o MeuPluggy entrega os pacotes um a um e se entrega as **movimentações** (o saldo da 99Pay, na função antiga, já mostrou que o pedido de transações pode voltar erro). Se só vierem saldos, a tela mostra os saldos e diz que não há histórico; **o "quanto entra por mês" pode não ser possível** nesse caso.
- **Faturas:** o Open Finance pode não informar a **data de fechamento** da fatura. Sem ela, o app só considera a fatura **fechada quando o vencimento já chegou**; antes disso ela aparece como aberta (aviso e botão, nunca sozinha), então o lançamento sozinho pode acontecer mais tarde do que seria o ideal. Também não sei se cada banco informa mais de uma fatura por cartão.
- **Avenue:** a forma como o MeuPluggy descreve as posições (e se informa o lucro) é a parte mais incerta; o app mostra o que vier e esconde o que não vier.
- **O ligar cartão → item:** é sugerido pelo nome e pode precisar do seu ajuste na primeira vez.
- **No celular** (APK e Chrome do Android): só foi visto no Chromium do computador, com tela estreita simulada.
- **No Supabase de verdade:** o `05` e a função já estão instalados (03/12/2026) e conferidos (o resto do banco ficou idêntico; o texto da função no ar é idêntico ao `index.ts`), mas **ninguém chamou a função ainda**: o caminho "login de admin → o banco autoriza → Pluggy" nunca rodou de ponta a ponta no ar. A primeira abertura de Investimentos ou do Mês, depois dos passos 3 e 4, é esse teste.

## 10. Desfazer

- **O app:** me peça para desfazer a mesclagem (um "revert" do pedido da 1.7.0); ou suba de novo os arquivos da 1.6.2. Sem o app novo, as tabelas e a função ficam sem uso e **não atrapalham** nada.
- **A função:** Supabase → Edge Functions → `leitura-pluggy` → apagar. Os segredos `PLUGGY_ITEM_AVENUE`, `PLUGGY_ITEM_CAIXA`, `PLUGGY_ITEM_PICPAY` e `PLUGGY_ITEM_INTER` podem ser apagados em Secrets (os outros são da `saldo-99pay`: **não apague**).
- **O banco** (opcional; apaga o diário e as últimas leituras, que podem ser lidas de novo). Cole no SQL Editor:

```sql
begin;
drop function if exists public.pluggy_start_read(text, text);
drop function if exists public.pluggy_finish_read(bigint, boolean, timestamptz, text, text, integer, jsonb, jsonb);
drop function if exists public.pluggy_payload_ok(text, jsonb);
drop table if exists public.pluggy_reads;
drop table if exists public.pluggy_snapshots;
commit;
```

  (O Supabase vai avisar de "destructive operations": é isso mesmo.) Este roteiro foi testado num banco de teste: remove só o que o `05` criou, pode ser repetido e o `05` pode ser aplicado de novo depois.
- Os lançamentos que o app fez (ou que você fez com o botão "Usar R$ …") são **valores comuns do orçamento**: desfazer o app **não** os remove. Apague-os pelo próprio app, como qualquer valor.

## 11. Regras que não mudam

- Custo zero: nada aqui exige plano pago; só a Pluggy limita o número de conexões do plano gratuito.
- Integração **somente leitura**.
- **Nunca** me envie senha, PIN, código de verificação, cookies, chaves nem Item IDs. As chaves e os IDs ficam só nos segredos do Supabase, digitados por você.
- Este repositório é **público**: nenhum valor em dinheiro, nenhum nome de pacote seu e nenhum dado pessoal entra aqui. Os testes usam só dados inventados.
- Nada vai para a `main` sem a sua ordem escrita no chat; nada é forçado (`force push`) no GitHub; mudança nos dados de produção só com cópia de segurança antes e conferência de valores depois.
