# ai-assistant — chat com IA gratuita (Groq · Gemini · OpenRouter)

**Situação:** código pronto e testado com IAs simuladas. Nunca foi chamado de verdade (depende das 3 chaves que só você digita).

## O que faz
Você escreve (ou manda foto de comprovante) e a função devolve um JSON; **quem calcula e grava é o app**, só depois do seu "Confirmar".

| Intenção | Exemplo | O que acontece |
|---|---|---|
| QUERY | "quanto gastei em novembro?" | o app soma com o motor dele; a IA só entende a frase (nenhum valor seu vai para a IA) |
| ADD_SINGLE | "luz 120,50 hoje" | cartão "Confirmar Lançamento" |
| ADD_RECURRING | "escola 450 de jan a jun" | **um** item que repete todo mês, com início e fim (não 6 lançamentos soltos) |
| CHAT | "analise meus gastos" | texto; recebe só totais por mês e os 5 maiores itens |

Roteamento: foto e análise → Gemini; comando rápido → Groq; escolha manual (seletor ou "Gemini, ...") vai primeiro. Se der 429/erro/JSON inválido, tenta o próximo: Groq ↔ Gemini → OpenRouter. Foto nunca vai para a Groq.

## Segurança (o que o teste prova)
- Só admin/editor (o banco confere com `app_role()` usando o login da pessoa). Sem `service_role`; a função não lê nem escreve no banco.
- Chaves só no cabeçalho do provedor certo; nada de chave, texto ou valor nos logs.
- Resposta da IA é validada (tipos, datas reais, valor > 0, máx. 60 meses) antes de voltar; lixo é descartado.
- Limites: 1.500 caracteres, foto até ~4 MB (jpeg/png/webp), 30 pedidos / 10 min por pessoa.

## Passo a passo (só copiar e colar)
1. **Chaves grátis:** Groq (console.groq.com), Gemini (aistudio.google.com/apikey), OpenRouter (openrouter.ai/keys). Basta uma; ter as 3 dá mais folga.
2. **Supabase → Edge Functions → Secrets:** `GROQ_API_KEY`, `GEMINI_API_KEY`, `OPENROUTER_API_KEY` (você digita) e `APP_ORIGIN` = `https://planejamento-pessoal.github.io` (já existe, é o mesmo das outras funções).
3. **Publicar:** Edge Functions → Deploy a new function → nome `ai-assistant` → colar o `index.ts` → **Verify JWT desligado**. (Pela linha de comando: `supabase functions deploy ai-assistant --no-verify-jwt`.)
4. **Ligar no app (ainda não feito):** precisa de 3 linhas em `docs/js/data.js` (`App.data.askAI`, chama `sb.functions.invoke('ai-assistant', { body })`), copiar `extras/ai-chat/ai-chat.js` para `docs/js/`, e acrescentá-lo à lista de arquivos de `docs/index.html` e do `docs/sw.js`. Esses dois são arquivos travados por testes: só mexo com a sua autorização.

## Modelos (podem mudar)
Padrão: `openai/gpt-oss-20b` (Groq), `gemini-2.5-flash`, `openrouter/free`. Para trocar sem republicar: secrets `GROQ_MODEL`, `GEMINI_MODEL`, `OPENROUTER_MODEL`. Cotas grátis mudam; se uma IA ficar sem cota, o fallback cobre.

## Privacidade
No plano grátis os provedores podem registrar e usar o que você envia. Por isso o app manda à IA só a frase, a foto (se você anexar) e, na análise, totais agregados.
