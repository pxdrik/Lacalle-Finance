# Importação do extrato Itaú (Pluggy Passport)

Conta corrente PF, só leitura, desde 01/11/2026. Não há Pix, pagamento nem transferência: fora o `POST /auth`, o código só faz `GET` na Pluggy.

**Estado: desligada.** Nada disto está em produção até você fazer os passos abaixo. Nunca foi testada com uma conexão real; só com dados fictícios.

## Como decide

| Caso | O que acontece |
|---|---|
| Pendente | Fica de fora; entra quando o banco efetivar |
| Já decidido (mesmo identificador do banco) | Não aparece de novo, mesmo que o lançamento tenha sido apagado |
| Lançamento à mão com mesmo valor e direção, até 3 dias | Possível duplicata: você diz se é o mesmo |
| Outra ponta com o mesmo CPF da conta | Transferência entre contas suas (categoria "Transferência": muda o saldo, não é gasto nem entrada) |
| Aplicação, resgate, rendimento | Investimento; rendimento não entra no saldo |
| Estorno | Sempre revisão |
| Pagamento de fatura | Sempre revisão: se as compras no cartão já estão lançadas, importar conta duas vezes |
| Categoria | Revisão, a não ser que você já tenha confirmado duas vezes a mesma categoria para o mesmo texto do banco |
| Forma de pagamento | Pix, depósito e cartão (débito) são reconhecidos; o resto é revisão |

O agendamento grava só o que não tem nenhuma dúvida. O resto espera em **Minha Conta → Extrato do Itaú**.

A conexão vencida aparece no Início e na tela do extrato. A Pluggy atualiza o banco cerca de uma vez por dia, então consultar a cada 12h não deixa o dado mais novo que isso. O Client Secret da Pluggy vence em 180 dias.

## Ativar (na ordem)

1. No Pluggy Passport (passport.pluggy.ai), conecte o Itaú, abra **Acesso via API**, crie o acesso, marque a conexão e copie Client ID, Client Secret (aparece uma vez) e itemId. **Se o Itaú não conectar, pare aqui.**
2. No SQL Editor do Supabase do Finance, cole `supabase/migrations/20261227000000_bank_imports.sql`. Só cria uma tabela e uma função.
3. Segredos (nunca no repositório nem no chat). `FINANCE_API_USER_ID` e `ALLOWED_ORIGINS` já existem:
   ```
   npx supabase secrets set PLUGGY_CLIENT_ID=... PLUGGY_CLIENT_SECRET=... PLUGGY_ITEM_ID=...
   ```
4. Publique as duas funções (a `api` precisa conhecer a categoria "Transferência"):
   ```
   npx supabase functions deploy bank-import --no-verify-jwt --use-api
   npx supabase functions deploy api --no-verify-jwt --use-api
   ```
5. Mescle o PR. Abra o app → **Minha Conta → Extrato do Itaú**. É a prévia da primeira carga, com o saldo antes e depois. Nada é gravado.

## Depois de aprovar a prévia

6. `npx supabase secrets set BANK_IMPORT_ENABLED=true`, abra o extrato de novo, resolva as pendências e toque em **Importar**. Antes, exporte um backup (Minha Conta → Exportar tudo).
7. Agendamento, só depois da primeira carga. Gere uma chave (32+ caracteres), grave com `npx supabase secrets set BANK_IMPORT_CRON_KEY=...` e rode no SQL Editor, trocando a chave:
   ```sql
   create extension if not exists pg_cron;
   create extension if not exists pg_net;
   select vault.create_secret('COLE_A_CHAVE', 'bank_import_cron_key');
   select cron.schedule('importar-itau', '0 9,21 * * *', $$
     select net.http_post(
       url := 'https://mspkkvpmjruuxgggsxdr.supabase.co/functions/v1/bank-import',
       headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization',
         'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'bank_import_cron_key')),
       body := '{"action":"sync"}'::jsonb,
       timeout_milliseconds := 120000);
   $$);
   ```
   (09h e 21h UTC = 06h e 18h em São Paulo.)

**Desligar:** `npx supabase secrets unset BANK_IMPORT_ENABLED` e `select cron.unschedule('importar-itau');`. Revogar o acesso: no Passport.

## Limites conhecidos

- Se você (ou o Instinct) lançar à mão uma compra **depois** de o banco já a ter importado, ficam duas. Vale conferir o extrato antes de relançar.
- Restaurar um backup antigo não traz de volta importados posteriores a ele: o registro (`bank_imports`) já os dá como resolvidos.
- Com mais de uma corrente Itaú na conexão, informe `PLUGGY_ACCOUNT_ID`. Se o Itaú do app não for a "Conta principal", informe `BANK_IMPORT_APP_ACCOUNT`.
