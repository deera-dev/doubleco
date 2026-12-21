-- 1. Editing a card's pcs (1 or 2 more) works again. The CMT migration (20261109000100) rewrote
--    update_sewing_card from an older version and lost the cut-result correction added in
--    20261026000500, so a bigger quantity was refused as more than was cut.
create or replace function public.update_sewing_card(
  p_number text,
  p_quantity integer default null,
  p_tailor_id uuid default null,
  p_reason text default null,
  p_cmt_vendor_id uuid default null
)
returns public.sewing_cards
language plpgsql
security definer
set search_path = ''
as $$
declare
  card public.sewing_cards;
  previous_line uuid;
  maker_changed boolean;
begin
  perform public.require_role('production_head');
  card := public.lock_sewing_card(p_number);
  perform public.require_card_correctable(card);
  if p_tailor_id is not null and p_cmt_vendor_id is not null then
    perform public.raise_app_error('INVALID_INPUT');
  end if;
  if p_tailor_id is not null and not exists (select 1 from public.tailors where id = p_tailor_id and status = 'active') then
    perform public.raise_app_error('TAILOR_NOT_ACTIVE', jsonb_build_object('tailor_id', p_tailor_id));
  end if;
  if p_cmt_vendor_id is not null and not exists (select 1 from public.cmt_vendors where id = p_cmt_vendor_id and is_active) then
    perform public.raise_app_error('CMT_NOT_ACTIVE', jsonb_build_object('cmt_vendor_id', p_cmt_vendor_id));
  end if;

  maker_changed := (p_tailor_id is not null and p_tailor_id is distinct from card.tailor_id)
    or (p_cmt_vendor_id is not null and p_cmt_vendor_id is distinct from card.cmt_vendor_id);
  if card.status = 'submitted' and maker_changed
     and exists (select 1 from public.inspections where sewing_card_id = card.id) then
    perform public.raise_app_error('CARD_ALREADY_INSPECTED', jsonb_build_object('number', card.number));
  end if;

  perform 1 from public.work_order_items where id = card.work_order_item_id for update;
  -- The card is the bundle: a corrected quantity (e.g. 1 or 2 more pcs) corrects the cut result
  -- with it, so the guard does not refuse it as more than was cut.
  if p_quantity is not null and p_quantity <> card.quantity then
    update public.work_order_items
    set cut_quantity = coalesce(cut_quantity, 0) + p_quantity - card.quantity
    where id = card.work_order_item_id;
  end if;
  perform public.set_audit_reason(p_reason);
  previous_line := card.payroll_line_id;
  update public.sewing_cards
  set quantity = coalesce(p_quantity, quantity),
      tailor_id = case
        when p_cmt_vendor_id is not null then null
        else coalesce(p_tailor_id, tailor_id)
      end,
      cmt_vendor_id = case
        when p_tailor_id is not null then null
        else coalesce(p_cmt_vendor_id, cmt_vendor_id)
      end,
      cmt_rate = case
        when p_tailor_id is not null then null
        when p_cmt_vendor_id is not null then public.cmt_rate_for(p_cmt_vendor_id, wage_category)
        else cmt_rate
      end,
      -- Another maker: the card leaves the old payroll line; a tailor's joins on the next rekap.
      payroll_line_id = case when maker_changed then null else payroll_line_id end
  where id = card.id
  returning * into card;

  if maker_changed then
    perform public.prune_payroll_line(previous_line);
  elsif previous_line is not null then
    perform public.recompute_payroll_line(previous_line);
  end if;
  perform public.refresh_work_order_status(public.work_order_id_of_card(card));
  return card;
end;
$$;

-- 2. A WO can have its own wage per pcs (e.g. a model with changes), instead of the S/M/L rate.
alter table public.work_orders add column if not exists wage_rate bigint check (wage_rate > 0);

-- Sets (or clears, with null) the WO's wage. Cards not paid yet take it at once; paid cards keep
-- what was paid. Their payroll lines are recomputed.
create or replace function public.set_work_order_wage_rate(p_work_order_id uuid, p_rate bigint)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  changed integer := 0;
  card record;
begin
  perform public.require_role('production_head');
  if p_rate is not null and (p_rate <= 0 or p_rate > 10000000) then
    perform public.raise_app_error('INVALID_AMOUNT');
  end if;
  update public.work_orders set wage_rate = p_rate where id = p_work_order_id;
  if not found then
    perform public.raise_app_error('NOT_FOUND');
  end if;

  for card in
    select sc.id, sc.payroll_line_id, sc.wage_category, sc.taken_on
    from public.sewing_cards sc
    join public.work_order_items woi on woi.id = sc.work_order_item_id
    where woi.work_order_id = p_work_order_id and sc.status in ('taken', 'submitted')
    for update of sc
  loop
    update public.sewing_cards
    set wage_rate = coalesce(p_rate, public.wage_rate_on(card.wage_category, card.taken_on), wage_rate)
    where id = card.id and wage_rate is distinct from
      coalesce(p_rate, public.wage_rate_on(card.wage_category, card.taken_on), wage_rate);
    if found then
      changed := changed + 1;
      if card.payroll_line_id is not null then
        perform public.recompute_payroll_line(card.payroll_line_id);
      end if;
    end if;
  end loop;
  return changed;
end;
$$;

grant execute on function public.set_work_order_wage_rate(uuid, bigint) to authenticated;

-- 3. New cards of a WO with its own wage take that wage.
create or replace function public.issue_sewing_cards(
  p_cards jsonb,
  p_taken_on date default null,
  p_confirmed boolean default false,
  p_override_reason text default null
)
returns setof public.sewing_cards
language plpgsql
security definer
set search_path = ''
as $$
declare
  taken date := coalesce(p_taken_on, public.app_today());
  entry jsonb;
  item public.work_order_items;
  wo public.work_orders;
  category public.wage_category;
  rate bigint;
  tailor uuid;
  warnings jsonb := '[]'::jsonb;
  created public.sewing_cards;
  touched_work_orders uuid[] := '{}';
begin
  perform public.require_role('production_head');

  if coalesce(jsonb_array_length(p_cards), 0) = 0 then
    perform public.raise_app_error('CARDS_REQUIRED');
  end if;

  for entry in select * from jsonb_array_elements(p_cards) loop
    select * into item from public.work_order_items where id = (entry ->> 'work_order_item_id')::uuid for update;
    if item.id is null then
      perform public.raise_app_error('WORK_ORDER_ITEM_NOT_FOUND', jsonb_build_object('work_order_item_id', entry ->> 'work_order_item_id'));
    end if;
    select * into wo from public.work_orders where id = item.work_order_id;
    if wo.status = 'cancelled' then
      perform public.raise_app_error('WORK_ORDER_CANCELLED', jsonb_build_object('number', wo.number));
    end if;
    if item.cut_quantity is null then
      perform public.raise_app_error('NOT_CUT_YET', jsonb_build_object('work_order_item_id', item.id));
    end if;
    tailor := nullif(entry ->> 'tailor_id', '')::uuid;
    if tailor is not null then
      if not exists (select 1 from public.tailors where id = tailor and status = 'active') then
        perform public.raise_app_error('TAILOR_NOT_ACTIVE', jsonb_build_object('tailor_id', tailor));
      end if;
      warnings := warnings || public.sewing_card_issue_warnings(item.id, tailor);
    end if;
  end loop;

  select warnings || coalesce(jsonb_agg(jsonb_build_object('code', 'TAILOR_MULTIPLE_CARDS_IN_BATCH', 'tailor_id', tailor_id)), '[]'::jsonb)
  into warnings
  from (
    select value ->> 'tailor_id' as tailor_id
    from jsonb_array_elements(p_cards)
    where nullif(value ->> 'tailor_id', '') is not null
    group by 1
    having count(*) > 1
  ) repeated;

  perform public.require_confirmation(warnings, p_confirmed);
  perform public.set_audit_reason(p_override_reason);

  for entry in select * from jsonb_array_elements(p_cards) loop
    select woi.* into item from public.work_order_items woi where woi.id = (entry ->> 'work_order_item_id')::uuid;
    select p.wage_category into category
    from public.work_orders w join public.products p on p.id = w.product_id
    where w.id = item.work_order_id;
    if category is null then
      perform public.raise_app_error('PRODUCT_CATEGORY_MISSING', jsonb_build_object('work_order_id', item.work_order_id));
    end if;
    -- A WO with its own wage (e.g. a changed model) uses it instead of the S/M/L rate.
    rate := coalesce(
      (select w.wage_rate from public.work_orders w where w.id = item.work_order_id),
      public.wage_rate_on(category, taken)
    );
    if rate is null then
      perform public.raise_app_error('WAGE_RATE_MISSING', jsonb_build_object('wage_category', category, 'on', taken));
    end if;

    insert into public.sewing_cards (
      number, work_order_item_id, tailor_id, quantity, taken_on, wage_category, wage_rate, warning_override_reason
    )
    values (
      public.next_document_number('KJ', taken), item.id, nullif(entry ->> 'tailor_id', '')::uuid,
      (entry ->> 'quantity')::integer, taken, category, rate,
      case when jsonb_array_length(warnings) > 0 then p_override_reason end
    )
    returning * into created;
    touched_work_orders := array_append(touched_work_orders, item.work_order_id);
    return next created;
  end loop;

  perform public.refresh_work_order_status(id) from unnest(touched_work_orders) as t(id) group by id;
end;
$$;
