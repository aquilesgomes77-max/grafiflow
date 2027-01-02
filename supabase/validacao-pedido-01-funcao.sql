-- ============================================================================
-- Orbia — Validação de pedido público no servidor (PARTE 1 de 2)
-- ============================================================================
-- O QUE FAZ:
--   Cria a função public.criar_pedido_publico(...), que é o único caminho
--   pensado para o cliente da vitrine criar pedido. O navegador envia só:
--   id da loja, nome, telefone, observação, data desejada e a lista de
--   itens (id + quantidade). Nome e preço de cada item são buscados em
--   catalog_items NO SERVIDOR, o total é calculado no servidor e o pedido
--   nasce sempre com status 'Pendente' e origem 'Link do Cliente'.
--   Também há um freio simples contra flood (ver "rate limit" abaixo).
--
-- ORDEM DE APLICAÇÃO (importante, não pular etapas):
--   1. Rode ESTE arquivo (parte 1) no SQL Editor do Supabase.
--      Isso NÃO quebra o site atual: a função nova só passa a existir.
--   2. Faça merge/publicação do front novo (script.js chamando a RPC).
--   3. Teste um pedido pela vitrine pública e confira no painel.
--   4. Só então rode a PARTE 2 (validacao-pedido-02-fechar-insert-direto.sql),
--      que remove a policy de INSERT direto e fecha o caminho antigo.
--   Se a parte 2 rodar antes do front novo estar no ar, a vitrine antiga
--   para de conseguir enviar pedidos.
--
-- ANTES DE RODAR (conferência rápida, opcional — descomente e rode):
--   -- Tipos das colunas usadas (a função foi escrita para funcionar com
--   -- id uuid ou numérico, mas vale conferir):
--   -- select table_name, column_name, data_type
--   --   from information_schema.columns
--   --  where table_schema = 'public'
--   --    and table_name in ('stores', 'catalog_items', 'orders')
--   --  order by table_name, ordinal_position;
--   -- Policies atuais de orders (guarde o resultado para um eventual rollback):
--   -- select policyname, roles, cmd, qual, with_check
--   --   from pg_policies
--   --  where schemaname = 'public' and tablename = 'orders';
--
-- ROLLBACK DESTA PARTE (só se o front novo ainda NÃO estiver no ar,
-- senão a vitrine fica sem conseguir pedir):
--   -- drop function if exists public.criar_pedido_publico(text, text, text, text, text, jsonb);
--   -- drop index if exists public.orders_store_phone_created_idx;
-- ============================================================================

-- Índice para a contagem do rate limit não varrer a tabela inteira.
create index if not exists orders_store_phone_created_idx
  on public.orders (store_id, phone, created_at desc);

create or replace function public.criar_pedido_publico(
  p_store_id         text,   -- id da loja (como vem no link da vitrine)
  p_cliente_nome     text,   -- nome do cliente (2 a 120 caracteres)
  p_cliente_telefone text,   -- WhatsApp (10 a 15 dígitos; máscara é removida)
  p_observacao       text,   -- observação opcional (até 500 caracteres)
  p_data_pedido      text,   -- data/hora desejada (formato do input datetime-local)
  p_itens            jsonb   -- [{"item_id": "...", "quantidade": 1}, ...]
                             -- lista vazia = "Atendimento Geral (a combinar)", total 0
)
returns jsonb  -- {"id": "<id do pedido>", "total": 123.45}
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_store_id     stores.id%type;  -- tipo real da coluna (uuid ou numérico)
  v_nome         text := btrim(coalesce(p_cliente_nome, ''));
  v_telefone     text := regexp_replace(coalesce(p_cliente_telefone, ''), '\D', '', 'g');
  v_observacao   text := btrim(coalesce(p_observacao, ''));
  v_data         timestamp;
  v_total        numeric := 0;
  v_servico      text := '';
  v_pedido_id    text;
  v_recentes     integer;
  v_elem         jsonb;
  v_item_id      text;
  v_quantidade   integer;
  v_item_nome    text;
  v_item_preco   numeric;
  v_qtd_itens    integer;
  v_qtd_distintos integer;
begin
  -- ---- Loja -------------------------------------------------------------
  if p_store_id is null or btrim(p_store_id) = '' or length(p_store_id) > 64 then
    raise exception 'loja não encontrada';
  end if;

  select s.id into v_store_id
    from public.stores s
   where s.id::text = btrim(p_store_id);

  if not found then
    raise exception 'loja não encontrada';
  end if;

  -- ---- Dados do cliente ---------------------------------------------------
  if length(v_nome) < 2 or length(v_nome) > 120 then
    raise exception 'nome do cliente inválido';
  end if;

  if length(v_telefone) < 10 or length(v_telefone) > 15 then
    raise exception 'telefone do cliente inválido';
  end if;

  if length(v_observacao) > 500 then
    raise exception 'observação muito longa';
  end if;

  -- ---- Data desejada --------------------------------------------------------
  begin
    v_data := p_data_pedido::timestamp;
  exception when others then
    raise exception 'data do pedido inválida';
  end;

  -- Janela generosa (fuso do navegador x servidor) só para barrar lixo:
  -- nada muito no passado nem agendamento absurdo daqui a anos.
  if v_data < (now() - interval '7 days')::timestamp
     or v_data > (now() + interval '180 days')::timestamp then
    raise exception 'data do pedido fora do período aceito';
  end if;

  -- ---- Itens ----------------------------------------------------------------
  if p_itens is null or jsonb_typeof(p_itens) <> 'array' then
    raise exception 'itens do pedido inválidos';
  end if;

  v_qtd_itens := jsonb_array_length(p_itens);
  if v_qtd_itens > 20 then
    raise exception 'itens do pedido: máximo de 20 itens por pedido';
  end if;

  -- Sem itens repetidos na lista (some as quantidades antes de enviar).
  select count(distinct elem ->> 'item_id') into v_qtd_distintos
    from jsonb_array_elements(p_itens) as elem;
  if v_qtd_distintos <> v_qtd_itens then
    raise exception 'itens do pedido repetidos';
  end if;

  if v_qtd_itens = 0 then
    -- Loja sem catálogo: mantém o comportamento atual da vitrine
    -- ("Atendimento Geral (A combinar)"), total zero para combinar no WhatsApp.
    v_servico := 'Atendimento Geral';
    v_total := 0;
  else
    for v_elem in select * from jsonb_array_elements(p_itens)
    loop
      v_item_id := btrim(coalesce(v_elem ->> 'item_id', ''));

      if v_item_id = '' or length(v_item_id) > 64
         or coalesce(v_elem ->> 'quantidade', '') !~ '^[0-9]+$' then
        raise exception 'item do pedido inválido';
      end if;

      v_quantidade := (v_elem ->> 'quantidade')::integer;
      if v_quantidade < 1 or v_quantidade > 99 then
        raise exception 'quantidade do item inválida (1 a 99)';
      end if;

      -- Nome e preço vêm do catálogo, e o item precisa ser DESTA loja.
      select c.name, c.price into v_item_nome, v_item_preco
        from public.catalog_items c
       where c.id::text = v_item_id
         and c.store_id = v_store_id;

      if not found or v_item_preco is null or v_item_preco < 0 then
        raise exception 'item não disponível nesta loja';
      end if;

      v_total := v_total + (v_item_preco * v_quantidade);
      v_servico := v_servico
        || case when v_servico = '' then '' else '; ' end
        || case when v_quantidade > 1 then v_quantidade || 'x ' else '' end
        || coalesce(nullif(btrim(v_item_nome), ''), 'Item');
    end loop;
  end if;

  v_total := round(v_total, 2);

  if v_observacao <> '' then
    v_servico := v_servico || ' — Obs: ' || v_observacao;
  end if;

  -- ---- Rate limit simples ---------------------------------------------------
  -- Serializa pedidos simultâneos do mesmo telefone nesta loja para a
  -- contagem abaixo não ser furada por requisições em paralelo.
  perform pg_advisory_xact_lock(
    hashtext('orbia-pedido:' || v_store_id::text || ':' || v_telefone)
  );

  -- Mesmo telefone: no máximo 5 pedidos a cada 10 minutos nesta loja.
  select count(*) into v_recentes
    from public.orders o
   where o.store_id = v_store_id
     and o.phone = v_telefone
     and o.created_at > now() - interval '10 minutes';

  if v_recentes >= 5 then
    raise exception 'muitos pedidos recentes deste telefone, aguarde alguns minutos';
  end if;

  -- Freio de flood na loja inteira (telefones rotacionados):
  -- no máximo 60 pedidos a cada 10 minutos. Contagem aproximada sob
  -- concorrência alta, suficiente como freio; captcha fica como passo futuro.
  select count(*) into v_recentes
    from public.orders o
   where o.store_id = v_store_id
     and o.created_at > now() - interval '10 minutes';

  if v_recentes >= 60 then
    raise exception 'muitos pedidos recentes nesta loja, aguarde alguns minutos';
  end if;

  -- ---- Grava o pedido ---------------------------------------------------------
  -- Status e origem são fixos aqui; preço/total já foram calculados acima.
  insert into public.orders (store_id, client, phone, service, order_date, price, status, origin)
  values (v_store_id, v_nome, v_telefone, v_servico, v_data, v_total, 'Pendente', 'Link do Cliente')
  returning id::text into v_pedido_id;

  return jsonb_build_object('id', v_pedido_id, 'total', v_total);
end;
$$;

comment on function public.criar_pedido_publico(text, text, text, text, text, jsonb) is
  'Orbia: cria pedido da vitrine pública validando loja/itens e calculando o total no servidor.';

-- Só quem pode chamar: visitante da vitrine (anon) e usuário logado.
-- (A função é SECURITY DEFINER, então ela grava em orders mesmo sem a
--  policy pública de INSERT — é isso que permite fechar o caminho antigo
--  na parte 2 sem quebrar a vitrine.)
revoke all on function public.criar_pedido_publico(text, text, text, text, text, jsonb) from public;
grant execute on function public.criar_pedido_publico(text, text, text, text, text, jsonb) to anon, authenticated;

-- ============================================================================
-- CONFERÊNCIA DEPOIS DE RODAR (opcional, descomente):
--   select proname, prosecdef
--     from pg_proc
--    where proname = 'criar_pedido_publico';  -- prosecdef deve ser true
--
-- TESTE MANUAL (cria um pedido DE VERDADE: use uma loja de teste e apague
-- o pedido no painel depois; troque os ids pelos de teste):
--   select public.criar_pedido_publico(
--     '<id-da-loja-de-teste>', 'Cliente Teste', '92999998888', 'teste',
--     to_char(now() + interval '1 day', 'YYYY-MM-DD"T"HH24:MI'),
--     '[{"item_id": "<id-de-item-da-loja>", "quantidade": 2}]'::jsonb
--   );
--   -- Esperado: {"id": "...", "total": <2x o preço do item no catálogo>}
--   -- Teste também: item de OUTRA loja deve dar erro
--   -- 'item não disponível nesta loja' e não gravar nada.
--
-- OPCIONAL / FUTURO (não rodar junto sem conferir os dados existentes):
--   -- Trava extra no banco contra preço negativo vindo de qualquer caminho:
--   -- alter table public.orders
--   --   add constraint orders_price_nao_negativo check (price >= 0);
--   -- (falha se já existir pedido com price negativo; limpe antes.)
-- ============================================================================
