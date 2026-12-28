-- Importação do extrato (supabase/functions/bank-import).
--
-- Registro do que já foi decidido para cada transação do banco: importada,
-- ligada a um lançamento à mão, ignorada, ou deixada para depois ("held", a
-- única que pode ser trocada). A chave primária é o que impede
-- cópia, e o registro sobrevive a apagar o lançamento (senão ele voltaria).
-- Só a função (service_role) lê e grava; o navegador não tem acesso.

create table if not exists public.bank_imports (
  user_id uuid not null references auth.users(id) on delete cascade,
  account text not null,            -- conta do app ("principal")
  bank_key text not null,           -- identificador da transação no banco
  pluggy_id text not null,
  decision text not null check (decision in ('imported', 'linked', 'ignored', 'held')),
  app_tx_id text,                   -- id antigo do app pode não ser número
  date date not null,
  val numeric(12, 2) not null,
  type text not null check (type in ('Entrada', 'Saída')),
  created_at timestamptz not null default now(),
  primary key (user_id, account, bank_key)
);

alter table public.bank_imports enable row level security;
revoke all on public.bank_imports from anon, authenticated;
grant select, insert, delete on public.bank_imports to service_role;

-- Grava o documento e o registro juntos, na mesma transação, e só se ninguém
-- gravou o documento desde a leitura (a mesma trava do app). Devolve false se
-- a versão mudou; chave repetida desfaz tudo (erro 23505).
create or replace function public.apply_bank_import(p_user uuid, p_account text, p_version timestamptz, p_doc jsonb, p_rows jsonb)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
begin
  update public.user_data set data = p_doc where user_id = p_user and updated_at = p_version;
  if not found then
    return false;
  end if;
  delete from public.bank_imports
  where user_id = p_user and account = p_account and decision = 'held'
    and bank_key in (select e->>'bank_key' from jsonb_array_elements(p_rows) e);
  insert into public.bank_imports (user_id, account, bank_key, pluggy_id, decision, app_tx_id, date, val, type)
  select p_user, p_account, r.bank_key, r.pluggy_id, r.decision, r.app_tx_id, r.date, r.val, r.type
  from jsonb_to_recordset(p_rows) as r(bank_key text, pluggy_id text, decision text, app_tx_id text, date date, val numeric, type text);
  return true;
end $$;

revoke execute on function public.apply_bank_import(uuid, text, timestamptz, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.apply_bank_import(uuid, text, timestamptz, jsonb, jsonb) to service_role;
