-- ============================================================================
-- Orbia — Validação de pedido público no servidor (PARTE 2 de 2)
-- ============================================================================
-- O QUE FAZ:
--   Remove a policy que permitia INSERT direto em public.orders pelo
--   navegador. Depois disso, pedido público só entra pela função
--   criar_pedido_publico (parte 1), que valida loja/itens e calcula o
--   total no servidor. O dono continua gerenciando pedidos pela policy
--   dele ("Dono gerencia pedidos"), inclusive criando pedido pelo painel.
--
-- ⚠️  SÓ RODE DEPOIS QUE:
--   1. A parte 1 (validacao-pedido-01-funcao.sql) já foi aplicada; E
--   2. O front novo (script.js chamando supabase.rpc) já foi publicado; E
--   3. Um pedido de teste pela vitrine pública chegou no painel.
--   Rodar antes disso quebra o envio de pedidos da vitrine antiga.
--
-- ANTES DE RODAR — guarde a definição atual das policies (para rollback):
--   Rode a consulta abaixo, copie o resultado e guarde. Se o nome da
--   policy pública for diferente de 'Cliente público envia pedido',
--   ajuste o DROP POLICY mais abaixo para o nome real — com nome errado,
--   o DROP não remove nada e o caminho antigo continua aberto.
-- ============================================================================

select policyname, roles, cmd, qual, with_check
  from pg_policies
 where schemaname = 'public' and tablename = 'orders';

-- Fecha o caminho antigo: sem INSERT direto anônimo/autenticado em orders.
drop policy if exists "Cliente público envia pedido" on public.orders;

-- Conferência: a policy pública de INSERT não deve mais aparecer;
-- deve restar a policy do dono (e eventuais outras que já existiam).
select policyname, roles, cmd, qual, with_check
  from pg_policies
 where schemaname = 'public' and tablename = 'orders';

-- ============================================================================
-- TESTES DEPOIS DE RODAR:
--   1. Vitrine pública: enviar um pedido de teste → deve chegar no painel
--      como 'Pendente', origem 'Link do Cliente', com o preço do catálogo.
--   2. Painel do dono: criar um pedido manual → deve continuar funcionando
--      (quem autoriza é a policy do dono, não a que foi removida).
--      Se o pedido manual do painel parar, rode o rollback abaixo e avise:
--      a policy do dono pode não cobrir INSERT e precisará de ajuste.
--   3. (Opcional, técnico) INSERT direto em orders sem login deve falhar
--      com erro de RLS/policy.
--
-- ROLLBACK (reabre o caminho antigo — volta o risco de preço forjado,
-- usar só para emergência; prefira restaurar a definição exata que você
-- guardou na consulta acima, se ela for diferente desta):
--   -- create policy "Cliente público envia pedido"
--   --   on public.orders
--   --   for insert
--   --   to anon, authenticated
--   --   with check (true);
-- ============================================================================
