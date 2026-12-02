begin;
-- Every writer takes the same lock as the pastry phones and the shift close.
lock table public.orders, public.order_items in share row exclusive mode;
create table pastry.office_edits (
 id uuid primary key, args jsonb not null, actor text not null, at timestamptz not null default clock_timestamp()
);
create table pastry.office_changes (
 edit uuid not null references pastry.office_edits, day date not null, product uuid not null references public.products,
 old_qty bigint not null, new_qty bigint not null check(new_qty>=0), primary key(edit,day,product)
);
create index office_changes_day on pastry.office_changes(day,product);
create table pastry.order_balances (
 order_id uuid not null, product uuid not null references pastry.inventory_start, qty bigint not null,
 primary key(order_id,product)
);
create table pastry.dispatched_before_cutover(order_id uuid primary key);
revoke all on pastry.dispatched_before_cutover from public,anon,authenticated;
create table pastry.order_cutover(singleton boolean primary key default true check(singleton), first_day date not null);
insert into pastry.order_cutover(first_day) select coalesce((select day from pastry.shift),(now() at time zone 'Europe/London')::date+1);
revoke all on pastry.office_edits,pastry.office_changes,pastry.order_balances,pastry.order_cutover from public,anon,authenticated;

-- For an article without a physical opening count, known production and commitments
-- are tracked immediately. Office recount confirms the unknown carry-in separately.
create table pastry.provisional_opening(product uuid primary key references pastry.inventory_start);
revoke all on pastry.provisional_opening from public,anon,authenticated;
create function pastry.start_tracking(p uuid,d date) returns void language plpgsql set search_path='' as $$
begin
 if p is null or d is null or not exists(select from public.products f join private.production_demand_catalog c
   on c.sku_id=f.id and c.production_id=f.id where f.id=p and f.category='patisserie') then return;end if;
 insert into pastry.inventory_start(product,day,at) values(p,d,'-infinity') on conflict do nothing;
 if not found then return;end if;
 insert into pastry.provisional_opening values(p);
 insert into pastry.inventory_events(id,product,day,kind,qty,delta,actor,ref)
 select id,p,d,'lot',qty,qty,worker::text,id from pastry.lots where product_id=p and day=d;
end $$;
do $$ declare p uuid; begin
 for p in select distinct production_id from private.production_demand_catalog loop
 perform pastry.start_tracking(p,(select day from pastry.shift));end loop;
end $$;
create function pastry.start_for_lot() returns trigger language plpgsql set search_path='' as $$
begin perform pastry.start_tracking(new.product_id,(select day from pastry.shift));return new;end $$;
create trigger start_for_lot before insert on pastry.lots for each row execute function pastry.start_for_lot();
revoke all on function pastry.start_tracking(uuid,date),pastry.start_for_lot() from public,anon,authenticated;

-- Seed the previously dispatched orders without posting their sales again.
insert into pastry.dispatched_before_cutover select id from public.orders
 where delivery_date<(select first_day from pastry.order_cutover);
insert into pastry.order_balances
 select h.id,c.production_id,sum(case when h.status='delivered' then coalesce(i.qty_delivered,i.qty_ordered) else i.qty_ordered end)
 from public.orders h join public.order_items i on i.order_id=h.id
 join private.production_demand_catalog c on c.sku_id=i.product_id join pastry.inventory_start s on s.product=c.production_id
 where h.status<>'cancelled' and (exists(select from pastry.dispatched_before_cutover old where old.order_id=h.id)
   or (h.status='delivered' and not exists(select from pastry.provisional_opening po where po.product=c.production_id)))
 group by h.id,c.production_id;

-- Track the amount already taken for each order and canonical production variant.
create function pastry.sync_order(o uuid) returns void language plpgsql security definer set search_path='' as $$
declare active date; r record;
begin
 select day into active from pastry.shift for update;
 active:=coalesce(active,(now() at time zone 'Europe/London')::date+1);
 perform pastry.start_tracking(c.production_id,active) from public.order_items i join private.production_demand_catalog c on c.sku_id=i.product_id
 where i.order_id=o and not exists(select from pastry.inventory_start s where s.product=c.production_id);
 for r in
 with desired as (
  select c.production_id product,sum(case when h.status='delivered' then coalesce(i.qty_delivered,i.qty_ordered) else i.qty_ordered end)::bigint qty
  from public.orders h join public.order_items i on i.order_id=h.id
  join private.production_demand_catalog c on c.sku_id=i.product_id join pastry.inventory_start s on s.product=c.production_id
  where h.id=o and h.status<>'cancelled' group by c.production_id
 ), prior as (select product,qty from pastry.order_balances where order_id=o)
 select product,coalesce(d.qty,0) wanted,coalesce(b.qty,0)-coalesce(d.qty,0) delta
 from desired d full join prior b using(product) where coalesce(d.qty,0)<>coalesce(b.qty,0)
 loop
  insert into pastry.order_balances values(o,r.product,r.wanted)
   on conflict(order_id,product) do update set qty=excluded.qty;
  insert into pastry.inventory_events(id,product,day,kind,qty,delta,actor,ref)
   values(gen_random_uuid(),r.product,(clock_timestamp() at time zone 'Europe/London')::date+1,case when r.delta>0 then 'order_return' else 'order_sale' end,abs(r.delta),r.delta,'Comandă',o);
 end loop;
end $$;
create function pastry.order_changed() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_table_name='orders' then perform pastry.sync_order(coalesce(new.id,old.id));
 else
  if tg_op<>'INSERT' then perform pastry.sync_order(old.order_id); end if;
  if tg_op='INSERT' or (tg_op='UPDATE' and new.order_id<>old.order_id) then perform pastry.sync_order(new.order_id); end if;
 end if;
 return null;
end $$;
drop trigger inventory_close on pastry.shift;
create trigger inventory_order_line after insert or update of qty_ordered,qty_delivered,product_id,order_id or delete on public.order_items
 for each row execute function pastry.order_changed();
create trigger inventory_order_state after update of status,delivery_date or delete on public.orders
 for each row execute function pastry.order_changed();
do $$ declare o uuid; begin
 for o in select id from public.orders where status<>'cancelled' and delivery_date >= (select first_day from pastry.order_cutover)
 loop perform pastry.sync_order(o); end loop;
end $$;

-- Phones, the office and older clients all read the corrected daily production.
alter function pastry.targets_for(date) rename to targets_before_office;
create function pastry.targets_for(p_day date) returns table(id uuid,name text,variant text,ordered bigint,made bigint,estimate bigint,target bigint)
language sql stable set search_path='' as $$
 with edits as (select product,sum(new_qty-old_qty)::bigint delta from pastry.office_changes where day=p_day group by product)
 select p.id,coalesce(t.name,p.name_ro,p.name),coalesce(t.variant,p.variant_label::text),coalesce(t.ordered,0),
 coalesce(t.made,0)+coalesce(e.delta,0),t.estimate,coalesce(t.target,0)
 from pastry.targets_before_office(p_day) t full join edits e on t.id=e.product join public.products p on p.id=coalesce(t.id,e.product)
$$;
-- A phone may add after a correction; reject a revision that would make daily production negative.
create function pastry.check_daily_qty() returns trigger language plpgsql set search_path='' as $$
begin
 if exists(select from pastry.office_changes where day=new.day and product=new.product_id)
 and (select sum(qty) from pastry.lots where day=new.day and product_id=new.product_id)
   +(select sum(new_qty-old_qty) from pastry.office_changes where day=new.day and product=new.product_id)<0
 then raise exception 'Corecția ar face producția zilei negativă.'; end if;
 return null;
end $$;
create trigger check_daily_qty after update of qty on pastry.lots for each row execute function pastry.check_daily_qty();

create function pastry.declaration_state(d date,p uuid) returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('qty',coalesce((select sum(qty) from pastry.lots where day=d and product_id=p),0)
  +coalesce((select sum(new_qty-old_qty) from pastry.office_changes where day=d and product=p),0),
  'version',md5(coalesce((select string_agg(id::text||':'||revision,',' order by id) from pastry.lots where day=d and product_id=p),'')
  ||'/'||coalesce((select string_agg(edit::text,',' order by edit) from pastry.office_changes where day=d and product=p),'')))
$$;
create function pastry.apply_office_change(op uuid,d date,p uuid,prior bigint,wanted bigint,active date,reason text) returns void
 language plpgsql set search_path='' as $$
declare opened date; start_time timestamptz; delta bigint:=wanted-prior; tracked bigint;
begin
 insert into pastry.office_changes values(op,d,p,prior,wanted);
 select day,at into opened,start_time from pastry.inventory_start where product=p;
 if opened is null or d<opened or delta=0 then return; end if;
 if d=opened and delta<0 then
  -- Quantities made before the first physical count are already included in that count.
  select coalesce(sum(l.qty),0) into tracked from pastry.lots l where l.day=d and l.product_id=p and l.entered_at>=start_time;
  select tracked+coalesce(sum(e.delta),0) into tracked from pastry.inventory_events e join pastry.office_changes c
   on c.edit=e.ref and c.product=e.product where c.day=d and e.product=p and e.kind='office_edit' and c.edit<>op;
  delta:=greatest(delta,-greatest(tracked,0));
 end if;
 insert into pastry.inventory_events(id,product,day,kind,qty,delta,actor,ref,note)
 values(gen_random_uuid(),p,active,'office_edit',wanted,delta,'Birou VR Management',op,reason);
end $$;

alter function public.pastry_office(text,jsonb,text) rename to pastry_office_before_edits;
create function public.pastry_office(p_action text,p_args jsonb,p_actor text) returns jsonb
 language plpgsql security definer set search_path='' as $$
declare active date; d date; p uuid; dest date; target uuid; amount integer; reason text; action text;
 source_state jsonb; target_state jsonb; prior bigint; target_prior bigint; op uuid; saved pastry.office_edits;
 report jsonb; edits jsonb; states jsonb; o uuid; change bigint; recorded pastry.inventory_events;
begin
 if p_action='report' then
  report:=public.pastry_office_before_edits('report',p_args,p_actor); d:=(report->>'day')::date;
  select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'day',c.day,'product',c.product,'before',c.old_qty,'after',c.new_qty,
   'reason',e.args->>'reason','action',e.args->>'action','fromDay',e.args->>'day','toDay',e.args->>'toDay',
   'fromProduct',e.args->>'product','toProduct',e.args->>'toProduct','at',e.at) order by e.at,e.id),'[]') into edits
   from pastry.office_changes c join pastry.office_edits e on e.id=c.edit where c.day=d;
  select coalesce(jsonb_object_agg(id,pastry.declaration_state(d,id)),'{}') into states
   from (select (v->>'id')::uuid id from jsonb_array_elements(report->'products') v union
     select product_id from pastry.lots where day=d union select product from pastry.office_changes where day=d) products;
  -- Signed adjustments let previously installed office clients sum the corrected production as well.
  return report||jsonb_build_object('provisional',coalesce((select jsonb_agg(product) from pastry.provisional_opening),'[]'::jsonb),'aliases',coalesce((select jsonb_object_agg(c.sku_id::text,c.production_id) from private.production_demand_catalog c
   join pastry.inventory_start i on i.product=c.production_id),'{}'::jsonb),'counts',coalesce((select jsonb_agg(jsonb_build_object('id',k.id,'product',k.product,'actor',a.username,'at',k.at,'expected',k.expected,'counted',k.counted) order by k.at desc)
   from pastry.shelf_counts k join pastry.accounts a on a.id=k.actor where k.day=d),'[]'::jsonb),'physical',coalesce((select jsonb_object_agg(i.product::text,pastry.physical(i.product)) from pastry.inventory_start i),'{}'::jsonb),'edits',edits,'states',states,'lots',(report->'lots')||coalesce((
   select jsonb_agg(jsonb_build_object('id',e.id,'product',c.product,'name',coalesce(p.name_ro,p.name),'variant',p.variant_label,
    'qty',c.new_qty-c.old_qty,'time',e.at,'worker','Birou VR Management','revision',0))
   from pastry.office_changes c join pastry.office_edits e on e.id=c.edit join public.products p on p.id=c.product where c.day=d),'[]'::jsonb));
 end if;
 select day into active from pastry.shift for update;
 if active is null then raise exception 'Tura nu a început.'; end if;
 if p_action='post' then
  action:=p_args->>'kind';
  if action in ('invoice_sale','invoice_return','stock_return','return_reversal') then
   op:=(p_args->>'request')::uuid; p:=(p_args->>'product')::uuid; amount:=(p_args->>'qty')::integer;
   if p is null or amount is null or amount<=0 then raise exception 'Mișcare nevalidă'; end if;
   select * into recorded from pastry.inventory_events where id=op;
   if found then
    if (recorded.kind,recorded.qty,recorded.product,recorded.actor) is distinct from (action,amount::bigint,p,p_actor) then raise exception 'Operație incompatibilă'; end if;
   else
    change:=case when action in ('invoice_return','stock_return') then amount else -amount end;
    insert into pastry.inventory_events(id,product,day,kind,qty,delta,actor) values(op,p,active,action,amount,change,p_actor);
   end if;
   return '{"ok":true}';
  end if;
  report:=public.pastry_office_before_edits(p_action,p_args,p_actor);
  if action='recount' then delete from pastry.provisional_opening where product=(p_args->>'product')::uuid;end if;
  if action='open' then
   for o in select distinct h.id from public.orders h join public.order_items i on i.order_id=h.id
    join private.production_demand_catalog c on c.sku_id=i.product_id where h.status in ('open','locked') and not exists(select from pastry.dispatched_before_cutover old where old.order_id=h.id)
    and c.production_id=(p_args->>'product')::uuid loop perform pastry.sync_order(o);end loop;
  end if;
  return report;
 end if;
 if p_action<>'edit' then raise exception 'Operație necunoscută'; end if;
 op:=(p_args->>'request')::uuid; d:=(p_args->>'day')::date; p:=(p_args->>'product')::uuid;
 dest:=(p_args->>'toDay')::date; target:=(p_args->>'toProduct')::uuid; amount:=(p_args->>'qty')::integer;
 reason:=trim(p_args->>'reason'); action:=p_args->>'action';
 if op is null or d is null or p is null or dest is null or target is null or amount is null or amount<0
 or nullif(reason,'') is null or length(reason)>500 or action is null or action not in ('add','edit','cancel')
 or d>active or dest>active or (action='cancel')<>(amount=0) or (action<>'edit' and (d,p)<>(dest,target))
 then raise exception 'Verifică produsul, ziua, cantitatea și motivul.';end if;
 select * into saved from pastry.office_edits where id=op;
 if found then
  if saved.args<>p_args or saved.actor<>p_actor then raise exception 'Operație incompatibilă';end if;
  return '{"ok":true}';
 end if;
 if not exists(select from private.production_demand_catalog c join public.products f on f.id=c.sku_id where f.category='patisserie' and c.sku_id=target and c.production_id=target)
 then raise exception 'Produsul nu aparține catalogului de patiserie'; end if;
 source_state:=pastry.declaration_state(d,p); target_state:=pastry.declaration_state(dest,target);
 if source_state->>'version' is distinct from p_args->>'version' or target_state->>'version' is distinct from p_args->>'targetVersion'
 then raise exception 'Declarația s-a schimbat. Verifică totalul și reconfirmă.';end if;
 prior:=(source_state->>'qty')::bigint;target_prior:=(target_state->>'qty')::bigint;
 if action<>'add' and prior=0 then raise exception 'Declarația nu mai conține produse.';end if;
 if action='edit' and (d,p,prior)=(dest,target,amount) then raise exception 'Declarația este deja identică.';end if;
 perform pastry.start_tracking(target,active);
 insert into pastry.office_edits(id,args,actor) values(op,p_args,p_actor);
 if (d,p)<>(dest,target) then
  perform pastry.apply_office_change(op,d,p,prior,0,active,reason);
  perform pastry.apply_office_change(op,dest,target,target_prior,target_prior+amount,active,reason);
 else
  perform pastry.apply_office_change(op,d,p,prior,case when action='add' then prior+amount else amount end,active,reason);
 end if;
 if exists(select from (select distinct v from (values(p),(target)) ids(v)) touched
   where pastry.physical(v)<0 and exists(select from pastry.inventory_events e where e.ref=op and e.product=v group by e.product having sum(delta)<0))
 then raise exception 'Corecția ar face stocul fizic negativ.'; end if;
 return '{"ok":true}';
end $$;
revoke all on function public.pastry_office_before_edits(text,jsonb,text) from public,anon,authenticated,service_role;
revoke all on function public.pastry_office(text,jsonb,text),pastry.check_daily_qty(),pastry.sync_order(uuid),pastry.order_changed(),
 pastry.targets_for(date),pastry.declaration_state(date,uuid),pastry.apply_office_change(uuid,date,uuid,bigint,bigint,date,text) from public,anon,authenticated;
grant execute on function public.pastry_office(text,jsonb,text) to service_role;
-- Net availability includes all submitted orders. Physical stock includes items still awaiting dispatch.
create view pastry.committed_stock as
 select b.product,h.delivery_date,sum(b.qty)::bigint qty from pastry.order_balances b join public.orders h on h.id=b.order_id
 where h.status in ('open','locked') and not exists(select from pastry.dispatched_before_cutover past where past.order_id=h.id) group by b.product,h.delivery_date;
create function pastry.physical(p uuid) returns bigint language sql stable set search_path='' as $$
 select b.balance+coalesce((select sum(qty) from pastry.committed_stock where product=p),0)::bigint
 from pastry.inventory_balance b where b.product=p
$$;
create or replace function pastry.inventory_post(d date,p uuid,k text,q bigint,operation uuid,reference uuid,who text,reason text,expected bigint)
returns void language plpgsql set search_path='' as $$
declare bal bigint; amount bigint; original pastry.inventory_events; prior pastry.inventory_events;
begin
 if operation is null or p is null or d is null or q is null or q<0 or q>2147483647 or k is null then raise exception 'Date incomplete';end if;
 perform 1 from pastry.shift for update;
 select * into prior from pastry.inventory_events where id=operation;
 if found then
 if (prior.product,prior.day,prior.kind,prior.qty,prior.actor,prior.ref,prior.note) is distinct from (p,d,k,q,who,reference,reason) then raise exception 'Operație incompatibilă';end if;
 return;end if;
 if d is distinct from (select day from pastry.shift) then raise exception 'Tura s-a schimbat';end if;
 select pastry.physical(p) into bal;
 if k='open' then
 if bal is not null or not exists(select from public.products where id=p and category='patisserie' and exists(select from private.production_demand_catalog c where c.sku_id=p and c.production_id=p)) then raise exception 'Sold deja deschis sau produs nevalid';end if;
 insert into pastry.inventory_start(product,day) values(p,d);amount:=q;
 elsif bal is null then raise exception 'Biroul trebuie să confirme inventarul inițial';
 elsif k='recount' then
 if expected is distinct from bal or nullif(trim(reason),'') is null then raise exception 'Verifică soldul și explică diferența';end if;amount:=q-bal;
 elsif k='check' then
 if expected is distinct from bal or q<>bal then raise exception 'Soldul s-a schimbat. Verifică raftul.';end if;amount:=0;
 elsif k in ('hold','waste','employee','sale','cash_sale','other') then
 if q=0 or q>bal then raise exception 'Cantitatea depășește stocul';end if;
 if k='other' and nullif(trim(reason),'') is null then raise exception 'Introdu motivul';end if;amount:=-q;
 elsif k='goods_return' then
 if q=0 or nullif(trim(reason),'') is null then raise exception 'Introdu cantitatea și motivul returului';end if;amount:=q;
 elsif k='cash_return' then
 select * into original from pastry.inventory_events where id=reference and product=p and kind='cash_sale';
 if not found or original.qty<>q then raise exception 'Vânzare inițială nevalidă';end if;amount:=q;
 elsif k in ('accept','restore') then
 select * into original from pastry.inventory_events where id=reference and product=p and kind='hold';
 if not found or original.qty<>q then raise exception 'Sesizare invalidă';end if;
 amount:=case when k='restore' then q else 0 end;
 else raise exception 'Operație necunoscută';end if;
 insert into pastry.inventory_events values(operation,p,d,k,q,amount,who,reference,reason,clock_timestamp());
end $$;

create or replace function pastry.capture_lot() returns trigger language plpgsql set search_path='' as $$
declare start_at timestamptz; change_qty int; who text; ref_id uuid;
begin
 select at into start_at from pastry.inventory_start where product=new.product_id;
 if start_at is null or (tg_op='UPDATE' and not exists(select from pastry.inventory_events where id=new.id and kind='lot')) then return new; end if;
 if tg_op='UPDATE' then
  change_qty:=new.qty-old.qty;
  select actor::text,id into who,ref_id from pastry.corrections where lot_id=new.id and revision=new.revision;
 else change_qty:=new.qty;who:=new.worker::text;ref_id:=new.id;end if;
 if change_qty<0 and pastry.physical(new.product_id)+change_qty<0 then raise exception 'Corecția ar face stocul negativ. Verifică ieșirile la birou.';end if;
 insert into pastry.inventory_events(id,product,day,kind,qty,delta,actor,ref)
 values(ref_id,new.product_id,(select day from pastry.shift),'lot',new.qty,change_qty,who,new.id);
 return new;
end $$;

create table pastry.shelf_counts (
 id uuid primary key, product uuid not null references public.products, day date not null, actor uuid not null references pastry.accounts,
 expected bigint, counted integer not null check(counted>=0), at timestamptz not null default clock_timestamp()
);
create index shelf_counts_day on pastry.shelf_counts(day,product,at);
create function public.pastry_count(p_token text,p_day date,p_product uuid,p_qty integer,p_request uuid,p_expected bigint)
returns void language plpgsql security definer set search_path='' as $$
declare worker pastry.accounts; prior pastry.shelf_counts; expected bigint; active date;
begin
 worker:=pastry.identity(p_token);
 if worker.kind<>'worker' then raise exception 'Acces interzis' using errcode='42501';end if;
 select day into active from pastry.shift for update;
 select * into prior from pastry.shelf_counts where id=p_request;
 if found then
  if (prior.product,prior.day,prior.actor,prior.counted,prior.expected) is distinct from (p_product,p_day,worker.id,p_qty,p_expected)
  then raise exception 'Numărătoare incompatibilă';end if;return;
 end if;
 if p_day is distinct from active or p_qty is null or p_qty<0 or not exists(select from public.products p
  join private.production_demand_catalog c on c.sku_id=p.id and c.production_id=p.id where p.id=p_product and p.category='patisserie')
 then raise exception 'Verifică tura, produsul și cantitatea.';end if;
 expected:=pastry.physical(p_product);
 if expected is distinct from p_expected then raise exception 'Stocul s-a schimbat. Reverifică raftul.';end if;
 insert into pastry.shelf_counts(id,product,day,actor,expected,counted) values(p_request,p_product,p_day,worker.id,expected,p_qty);
end $$;
create or replace function pastry.inventory_rows(d date) returns table(item jsonb) language sql stable set search_path='' as $$
 with items as (select p.id,p.name,p.name_ro,p.variant_label from public.products p join private.production_demand_catalog c
 on c.sku_id=p.id and c.production_id=p.id where p.category='patisserie'),
 allocations as (select product,sum(qty) filter(where delivery_date=d) booked,sum(qty) filter(where delivery_date>d) future,
 sum(qty) filter(where delivery_date<d) earlier from pastry.committed_stock group by product)
 select jsonb_build_object('id',p.id,'name',coalesce(t.name,p.name_ro,p.name),'variant',coalesce(t.variant,p.variant_label::text),
 'ordered',coalesce(t.ordered,0),'made',coalesce(t.made,0),'estimate',t.estimate,'target',coalesce(t.target,0),
 'provisional',exists(select from pastry.provisional_opening where product=p.id),'shelf',f.physical,'free',b.balance,'reserved',coalesce(a.booked,0),'futureReserved',coalesce(a.future,0),
 'checked',k.id is not null,'counted',k.counted,'countExpected',k.expected,
 'remaining',greatest(0,greatest(coalesce(t.target,0),coalesce(a.booked,0))-coalesce(f.physical-coalesce(a.earlier,0),t.made,0)))
 from items p left join pastry.targets_for(d) t on t.id=p.id left join pastry.inventory_balance b on b.product=p.id
 left join allocations a on a.product=p.id cross join lateral(select pastry.physical(p.id) physical) f
 left join lateral(select id,counted,expected from pastry.shelf_counts where day=d and product=p.id order by at desc limit 1) k on true
$$;
revoke all on pastry.committed_stock,pastry.shelf_counts from public,anon,authenticated;
revoke all on function pastry.physical(uuid),public.pastry_count(text,date,uuid,int,uuid,bigint) from public,anon,authenticated;
grant execute on function public.pastry_count(text,date,uuid,int,uuid,bigint) to anon,authenticated;
commit;
