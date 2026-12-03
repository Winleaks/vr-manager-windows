begin;
set local lock_timeout='5s';
lock table public.products, public.orders, public.order_items in share row exclusive mode;
lock table pastry.shift, pastry.lots, pastry.office_changes, pastry.inventory_events, pastry.shelf_counts in share row exclusive mode;

create table private.production_entry_backup(dataset text not null, original jsonb not null);
revoke all on private.production_entry_backup from public,anon,authenticated,service_role;
do $$ declare t text; copied bigint; expected bigint;
begin
 foreach t in array array['inventory_start','provisional_opening','inventory_events','daily_lots','lots','office_changes','office_edits','order_balances','shelf_counts'] loop
  execute format('insert into private.production_entry_backup select %L,to_jsonb(r) from pastry.%I r',t,t);
  get diagnostics copied=row_count;
  execute format('select count(*) from pastry.%I',t) into expected;
  if copied<>expected then raise exception 'Backup incomplet: %',t;end if;
 end loop;
end $$;
insert into private.production_entry_backup select 'function',jsonb_build_object('def',pg_get_functiondef(p.oid))
 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='pastry' or (n.nspname='public' and (p.proname like 'pastry_%' or p.proname='admin_read_daily_forecast'));
insert into private.production_entry_backup values('balance_view',to_jsonb(pg_get_viewdef('pastry.inventory_balance'::regclass)));
insert into private.production_entry_backup select 'order_trigger',to_jsonb(pg_get_triggerdef(oid)) from pg_trigger where tgname in ('inventory_order_line','inventory_order_state');
-- The forecasting engine keeps its SKU-level inputs and frozen estimates.
-- This crosswalk is applied once, after packaging parents have been resolved.
create table private.production_family_members (
 member uuid primary key references public.products, family uuid not null references public.products,
 label text not null
);
revoke all on private.production_family_members from public,anon,authenticated,service_role;
insert into private.production_family_members values
 ('34741e4d-227b-4f5a-9fb2-78f99bf1a069','34741e4d-227b-4f5a-9fb2-78f99bf1a069','Chifle 6x85g'),
 ('3ecb8e08-8f69-4888-8d86-d3b9eb750f34','34741e4d-227b-4f5a-9fb2-78f99bf1a069','Chifle 6x85g'),
 ('6d75e5d4-0076-41dc-af5e-f3cd024462d9','6d75e5d4-0076-41dc-af5e-f3cd024462d9','Covrig 90g'),
 ('b0df7580-ba00-4a35-8655-fb9f6ad05ea6','6d75e5d4-0076-41dc-af5e-f3cd024462d9','Covrig 90g'),
 ('387c5588-0edb-44f2-9d34-899b61105960','387c5588-0edb-44f2-9d34-899b61105960','Franzelă 800g'),
 ('e4add3af-8267-4fd4-b974-355fabacc2b1','387c5588-0edb-44f2-9d34-899b61105960','Franzelă 800g'),
 ('7c141216-05b1-4763-ac8b-f892f4ecd7ac','7c141216-05b1-4763-ac8b-f892f4ecd7ac','Pâine împletită Mac 400g'),
 ('88888888-8888-8888-8888-888888888888','7c141216-05b1-4763-ac8b-f892f4ecd7ac','Pâine împletită Mac 400g'),
 ('6aa36e58-c1dd-479f-b279-fcc47f286498','6aa36e58-c1dd-479f-b279-fcc47f286498','Pâine împletită Susan 400g'),
 ('6ecf8b53-c410-49c4-a534-517b988b36bd','6aa36e58-c1dd-479f-b279-fcc47f286498','Pâine împletită Susan 400g'),
 ('d01f8f0e-f91d-4d7b-8860-3dd166b34f2b','d01f8f0e-f91d-4d7b-8860-3dd166b34f2b','Pâine Țărănească 400g'),
 ('ce2f0d01-e202-4e97-87ef-d1adb645e5a4','d01f8f0e-f91d-4d7b-8860-3dd166b34f2b','Pâine Țărănească 400g'),
 ('06bbe6ab-d21b-4aeb-b8d0-9605ced1fa1f','06bbe6ab-d21b-4aeb-b8d0-9605ced1fa1f','Saleuri'),
 ('cc05a290-a2ae-4636-9d7f-8fcd3b529a49','5956d0b5-059d-4ed6-96cb-4cd7f135361d','Cornulețe'),
 ('738d4ed5-9254-4feb-8102-27819084ff79','5956d0b5-059d-4ed6-96cb-4cd7f135361d','Cornulețe'),
 ('413a76cf-d708-4050-8263-45e1ef884323','5956d0b5-059d-4ed6-96cb-4cd7f135361d','Cornulețe'),
 ('6bdccefd-dc04-4817-8419-ee5e220a7aae','5956d0b5-059d-4ed6-96cb-4cd7f135361d','Cornulețe'),
 ('ec759f05-8e65-40d7-a187-1165bb109d28','5956d0b5-059d-4ed6-96cb-4cd7f135361d','Cornulețe'),
 ('5956d0b5-059d-4ed6-96cb-4cd7f135361d','5956d0b5-059d-4ed6-96cb-4cd7f135361d','Cornulețe');
-- Grams are a production unit. Retail documents retain their package quantities.
create function pastry.grams_per_pack(label text) returns integer language plpgsql immutable set search_path='' as $$
declare parts text[]; grams numeric;
begin
 parts:=regexp_match(lower(trim(label)),'^([0-9]+(?:[.,][0-9]+)?)\s*(kg|g)$');
 grams:=replace(parts[1],',','.')::numeric * case when parts[2]='kg' then 1000 else 1 end;
 if grams is null or grams<=0 or grams<>trunc(grams) or grams>2147483647 then
  raise exception 'Gramajul pachetului trebuie să fie o greutate exactă în g sau kg: %',label;end if;
 return grams::integer;
end $$;
create view private.production_stock_catalog with (security_invoker=true) as
 select c.sku_id, coalesce(m.family,c.production_id) production_id,
 case when m.label in ('Cornulețe','Saleuri') then pastry.grams_per_pack(coalesce(nullif(trim(s.weight_label),''),parent.weight_label)) else 1 end factor
 from private.production_demand_catalog c join public.products s on s.id=c.sku_id join public.products parent on parent.id=c.production_id left join private.production_family_members m on m.member=c.production_id;

create view private.production_families with (security_invoker=true) as
 select p.id, coalesce(m.label,p.name_ro,p.name) name,
 case when m.label is null then p.variant_label::text end variant,case when m.label in ('Cornulețe','Saleuri') then 'g' else p.unit::text end unit,p.category,
 bool_or(s.available) active,min(s.display_order) filter(where s.available) display_order,
 p.category='patisserie' or m.family is not null or count(*)>1 managed
 from private.production_stock_catalog c join public.products s on s.id=c.sku_id
 join public.products p on p.id=c.production_id left join private.production_family_members m on m.member=p.id
 group by p.id,m.label,m.family;
revoke all on private.production_stock_catalog,private.production_families from public,anon,authenticated,service_role;
create function pastry.family(p uuid) returns uuid language sql stable set search_path='' as $$
 select coalesce((select production_id from private.production_stock_catalog where sku_id=p),p)
$$;
revoke all on function pastry.family(uuid) from public,anon,authenticated;

create function pastry.sale_factor(p uuid) returns integer language sql stable set search_path='' as $$
 select coalesce((select factor from private.production_stock_catalog where sku_id=p),1)
$$;
revoke all on function pastry.sale_factor(uuid),pastry.grams_per_pack(text) from public,anon,authenticated;
-- A physical count previously entered without a unit needs explicit reconciliation.
do $$ begin
 if exists(select from pastry.inventory_events where pastry.sale_factor(product)>1 and
 kind not in ('order_sale','order_return','invoice_sale','invoice_return','stock_return','return_reversal','cash_sale','cash_return','dispatch','lot','office_edit'))
 or exists(select from pastry.shelf_counts where pastry.sale_factor(product)>1) then
 raise exception 'Reconciliază unitatea inventarelor istorice la cornulețe și saleuri înainte de conversie.';end if;
end $$;
-- Save the exact pre-cutover records for reconciliation and recovery. The source
-- documents and commercial SKUs remain untouched.
create table private.production_family_cutover as
 select 'opening' dataset,to_jsonb(i) original from pastry.inventory_start i where i.product<>pastry.family(i.product)
 union all select 'balance',to_jsonb(b) from pastry.inventory_balance b
 union all select 'commitment',to_jsonb(b) from pastry.order_balances b where b.product<>pastry.family(b.product) or pastry.sale_factor(b.product)>1
 union all select 'lot',to_jsonb(l) from pastry.lots l where l.product_id<>pastry.family(l.product_id)
 union all select 'movement',to_jsonb(e) from pastry.inventory_events e where e.product<>pastry.family(e.product) or pastry.sale_factor(e.product)>1
 union all select 'edit',to_jsonb(e) from pastry.office_changes e where e.product<>pastry.family(e.product) or pastry.sale_factor(e.product)>1;
revoke all on private.production_family_cutover from public,anon,authenticated,service_role;
create temporary table family_commitments on commit drop as
 select order_id,pastry.family(product) product,sum(qty*pastry.sale_factor(product))::bigint qty from pastry.order_balances group by 1,2;
insert into pastry.inventory_start(product,day,at)
 select pastry.family(product),min(day),min(at) from pastry.inventory_start group by 1
 on conflict(product) do update set day=least(excluded.day,inventory_start.day),at=least(excluded.at,inventory_start.at);
insert into pastry.provisional_opening select distinct pastry.family(product) from pastry.provisional_opening on conflict do nothing;
delete from pastry.provisional_opening where product<>pastry.family(product);
delete from pastry.order_balances where product<>pastry.family(product);
insert into pastry.order_balances select * from family_commitments
 on conflict(order_id,product) do update set qty=excluded.qty where order_balances.qty<>excluded.qty;

-- A check made on one shelf before cutover is not a check of the whole family.
alter table pastry.inventory_events add column original_product uuid;
drop index pastry.pastry_check_once;
update pastry.inventory_events set original_product=product,product=pastry.family(product),
 qty=qty*case when kind in ('office_edit','lot') then 1 else pastry.sale_factor(product) end,
 delta=delta*case when kind in ('office_edit','lot') then 1 else pastry.sale_factor(product) end
 where product<>pastry.family(product) or pastry.sale_factor(product)>1 or (kind='check' and product in(select family from private.production_family_members));
create unique index pastry_check_once on pastry.inventory_events(product,day) where kind='check' and original_product is null;
insert into pastry.daily_lots select distinct day,pastry.family(product_id) from pastry.daily_lots on conflict do nothing;
update pastry.lots set product_id=pastry.family(product_id) where product_id<>pastry.family(product_id);
create temporary table merged_changes on commit drop as
 select edit,day,pastry.family(product) product,sum(old_qty)::bigint old_qty,sum(new_qty)::bigint new_qty
 from pastry.office_changes group by 1,2,3;
delete from pastry.office_changes where product<>pastry.family(product);
insert into pastry.office_changes select * from merged_changes on conflict(edit,day,product) do update
 set old_qty=excluded.old_qty,new_qty=excluded.new_qty;
delete from pastry.inventory_start where product<>pastry.family(product);
alter table pastry.shelf_counts add column whole_family boolean not null default true;
update pastry.shelf_counts set whole_family=false where product in(select member from private.production_family_members);

do $$ begin
 if exists(with expected as (
 select product,sum(value) balance from (
  select pastry.family((original->>'product')::uuid) product,(original->>'balance')::bigint value
  from private.production_family_cutover where dataset='balance'
  union all select pastry.family((original->>'product')::uuid),(original->>'delta')::bigint*(pastry.sale_factor((original->>'product')::uuid)-1)
  from private.production_family_cutover where dataset='movement' and original->>'kind' not in ('office_edit','lot')
 ) amounts group by 1)
 select from expected e full join pastry.inventory_balance b using(product) where e.balance is distinct from b.balance)
 or exists(select * from family_commitments except select order_id,product,qty from pastry.order_balances)
 or exists(select order_id,product,qty from pastry.order_balances except select * from family_commitments)
 then raise exception 'Soldurile sau comenzile nu se reconciliază';end if;
end $$;

-- Internal report keys refer to the following delivery date. Subtract the
-- three hours in London wall time *after* timezone conversion for DST safety.
create function pastry.production_date(at_time timestamptz) returns date language sql stable strict set search_path='' as $$
 select ((at_time at time zone 'Europe/London')-interval '3 hours')::date
$$;
create function pastry.sync_clock() returns date language plpgsql set search_path='' as $$
declare wanted date:=pastry.production_date(statement_timestamp())+1;
begin
 perform 1 from pastry.shift for update;
 update pastry.shift set day=wanted,changed_by=null,changed_at=statement_timestamp() where day<>wanted;
 return wanted;
end $$;
revoke all on function pastry.production_date(timestamptz),pastry.sync_clock() from public,anon,authenticated;
CREATE OR REPLACE FUNCTION pastry.start_tracking(p uuid, d date)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
 if p is null or d is null or not exists(select from public.products f join private.production_stock_catalog c
   on c.sku_id=f.id and c.production_id=f.id where f.id=p and exists(select from private.production_families fam where fam.id=f.id and fam.managed)) then return;end if;
 insert into pastry.inventory_start(product,day,at) values(p,d,'-infinity') on conflict do nothing;
 if not found then return;end if;
 insert into pastry.provisional_opening values(p);
 insert into pastry.inventory_events(id,product,day,kind,qty,delta,actor,ref)
 select id,p,d,'lot',qty,qty,worker::text,id from pastry.lots where product_id=p and day=d;
end $function$;

-- Production-entry period: commercial orders can change without posting stock.
drop trigger inventory_order_line on public.order_items;
drop trigger inventory_order_state on public.orders;
create or replace view pastry.inventory_balance as
 select s.product,s.day start_day,coalesce(sum(e.delta) filter(where e.kind not in ('order_sale','order_return','dispatch')),0)::bigint balance
 from pastry.inventory_start s left join pastry.inventory_events e on e.product=s.product group by s.product;
create or replace function pastry.physical(p uuid) returns bigint language sql stable set search_path='' as $$
 select balance from pastry.inventory_balance where product=p
$$;


CREATE OR REPLACE FUNCTION pastry.inventory_post(d date, p uuid, k text, q bigint, operation uuid, reference uuid, who text, reason text, expected bigint)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare bal bigint; amount bigint; original pastry.inventory_events; prior pastry.inventory_events;
begin
 p:=pastry.family(p);
 if operation is null or p is null or d is null or q is null or q<0 or q>2147483647 or k is null then raise exception 'Date incomplete';end if;
 perform 1 from pastry.shift for update;
 select * into prior from pastry.inventory_events where id=operation;
 if found then
 if (prior.product,prior.day,prior.kind,prior.qty,prior.actor,prior.ref,prior.note) is distinct from (p,d,k,q,who,reference,reason) then raise exception 'Operație incompatibilă';end if;
 return;end if;
 if d is distinct from (select day from pastry.shift) then raise exception 'Tura s-a schimbat';end if;
 select pastry.physical(p) into bal;
 if k='open' then
 if bal is not null or not exists(select from public.products where id=p and exists(select from private.production_families fam where fam.id=p and fam.managed) and exists(select from private.production_stock_catalog c where c.sku_id=p and c.production_id=p)) then raise exception 'Sold deja deschis sau produs nevalid';end if;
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
end $function$;

CREATE OR REPLACE FUNCTION public.pastry_count(p_token text, p_day date, p_product uuid, p_qty integer, p_request uuid, p_expected bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare worker pastry.accounts; prior pastry.shelf_counts; expected bigint; active date;
begin
 worker:=pastry.identity(p_token);
 if worker.kind<>'worker' then raise exception 'Acces interzis' using errcode='42501';end if;
 active:=pastry.sync_clock();
 select * into prior from pastry.shelf_counts where id=p_request;
 if found then
  if (prior.product,prior.day,prior.actor,prior.counted,prior.expected) is distinct from (p_product,p_day,worker.id,p_qty,p_expected)
  then raise exception 'Numărătoare incompatibilă';end if;return;
 end if;
 if p_day is distinct from active or p_qty is null or p_qty<0 or not exists(select from public.products p
  join private.production_stock_catalog c on c.sku_id=p.id and c.production_id=p.id where p.id=p_product and exists(select from private.production_families fam where fam.id=p.id and fam.managed) and exists(select from private.production_families fam where fam.id=p.id and fam.active))
 then raise exception 'Verifică tura, produsul și cantitatea.';end if;
 expected:=pastry.physical(p_product);
 if expected is distinct from p_expected then raise exception 'Stocul s-a schimbat. Reverifică raftul.';end if;
 insert into pastry.shelf_counts(id,product,day,actor,expected,counted) values(p_request,p_product,p_day,worker.id,expected,p_qty);
end $function$;

CREATE OR REPLACE FUNCTION public.pastry_write(p_token text, p_action text, p_day date, p_request uuid, p_product uuid DEFAULT NULL::uuid, p_qty integer DEFAULT NULL::integer, p_lot uuid DEFAULT NULL::uuid, p_revision integer DEFAULT NULL::integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare a pastry.accounts; admin boolean:=p_token is null and pastry.is_admin(); actor_id uuid; active_day date; lot pastry.lots; prior pastry.corrections;
begin
 if admin then actor_id:=auth.uid(); else a:=pastry.identity(p_token); actor_id:=a.id;
  if a.kind<>'worker' then raise exception 'Afișajul permite doar citirea' using errcode='42501'; end if;
 end if;
 if p_day is null or p_request is null or p_action is null then raise exception 'Date incomplete'; end if;
 -- The singleton lock orders shifts, retries and corrections against concurrent phones.
 active_day:=pastry.sync_clock();
 if active_day is null then raise exception 'Tura nu a început'; end if;
 if p_action='advance' and exists(select 1 from pastry.shift_changes sc where sc.id=p_request and sc.actor=actor_id and old_day=p_day) then return;
 elsif p_action='add' then
   select * into lot from pastry.lots where id=p_request;
   if found then
     if (lot.worker,lot.day,lot.product_id,lot.initial_qty) is not distinct from (actor_id,p_day,pastry.family(p_product),p_qty) then return; end if;
     raise exception 'Înregistrare incompatibilă'; end if;
 elsif p_action='correct' then
   select * into prior from pastry.corrections where id=p_request;
   if found then
    if (prior.actor,prior.lot_id,prior.new_qty,prior.revision) is not distinct from (actor_id,p_lot,p_qty,p_revision+1) then return; end if;
    raise exception 'Corecție incompatibilă'; end if;
 end if;
 if p_day<>active_day and not (admin and p_action='correct') then raise exception 'Tura s-a schimbat'; end if;
 case p_action
 when 'advance' then raise exception 'Ziua de producție se schimbă automat la 03:00.';
 when 'add' then
   if admin or p_qty is null or p_qty<=0 or not exists(select 1 from private.production_families f where f.id=p_product and f.active and f.managed)
   then raise exception 'Verifică produsul și cantitatea'; end if;
   insert into pastry.lots(id,day,product_id,worker,initial_qty,qty) values(p_request,p_day,p_product,actor_id,p_qty,p_qty);
 when 'correct' then
   select * into lot from pastry.lots where id=p_lot and day=p_day and (admin or worker=actor_id) for update;
   if not found then raise exception 'Acces interzis' using errcode='42501'; end if;
   if p_revision is distinct from lot.revision or p_qty is null or p_qty<0 then raise exception 'Reverifică lotul înainte de corecție'; end if;
   insert into pastry.corrections values(p_request,p_lot,actor_id,lot.qty,p_qty,lot.revision+1,now());
   update pastry.lots set qty=p_qty,revision=revision+1 where id=p_lot;
 else raise exception 'Operație necunoscută'; end case;
end $function$;

CREATE OR REPLACE FUNCTION pastry.targets_before_office(p_day date)
 RETURNS TABLE(id uuid, name text, variant text, ordered bigint, made bigint, estimate bigint, target bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 with raw_forecasts as (
 select r.family,r.product,r.ordered::bigint booked,case
 when c.final_values ? r.family::text then (c.final_values->>r.family::text)::bigint
 when private.store_cadence_status(c,p_day,f.delivery_day is not null)='pending' and exists(select from jsonb_array_elements(c.baseline) b where b->>'family'=r.family::text) then null
 when f.delivery_day is not null then r.estimate::bigint end planned
 from private.daily_forecast_rows(p_day,now()) r left join private.fixed_daily_forecasts f on f.delivery_day=p_day
 left join private.store_cadence_plans c on c.delivery_day=f.delivery_day
 ), forecasts as (
 select pastry.family(family) family,sum(booked*pastry.sale_factor(family))::bigint booked,
 case when count(planned)=count(*) then sum(planned*pastry.sale_factor(family))::bigint end planned from raw_forecasts group by 1
 ), produced as (
 select coalesce(c.production_id,l.product_id) family,sum(l.qty)::bigint qty from pastry.lots l
 left join private.production_stock_catalog c on c.sku_id=l.product_id where l.day=p_day group by 1
 )
 select p.id,p.name,p.variant,coalesce(f.booked,0),coalesce(m.qty,0),f.planned,greatest(coalesce(f.booked,0),coalesce(f.planned,0))
 from forecasts f full join produced m using(family) join private.production_families p on p.id=coalesce(f.family,m.family)
 where p.managed and (f.booked>0 or f.planned>0 or m.family is not null)
$function$;

CREATE OR REPLACE FUNCTION pastry.targets_for(p_day date)
 RETURNS TABLE(id uuid, name text, variant text, ordered bigint, made bigint, estimate bigint, target bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 with edits as (select product,sum(new_qty-old_qty)::bigint delta from pastry.office_changes where day=p_day group by product)
 select p.id,p.name,p.variant,coalesce(t.ordered,0),
 coalesce(t.made,0)+coalesce(e.delta,0),t.estimate,coalesce(t.target,0)
 from pastry.targets_before_office(p_day) t full join edits e on t.id=e.product join private.production_families p on p.id=coalesce(t.id,e.product)
$function$;

CREATE OR REPLACE FUNCTION pastry.inventory_rows(d date)
 RETURNS TABLE(item jsonb)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 with items as (select f.id,f.name,f.variant,f.unit from private.production_families f where f.managed and f.active),
 allocations as (select product,sum(qty) filter(where delivery_date=d) booked,sum(qty) filter(where delivery_date>d) future,
 sum(qty) filter(where delivery_date<d) earlier from pastry.committed_stock where false group by product)
 select jsonb_build_object('id',p.id,'name',p.name,'variant',p.variant,'stockUnit',p.unit,
 'ordered',coalesce(t.ordered,0),'made',coalesce(t.made,0),'estimate',t.estimate,'target',coalesce(t.target,0),
 'provisional',exists(select from pastry.provisional_opening where product=p.id),'shelf',f.physical,'free',b.balance,'reserved',coalesce(a.booked,0),'futureReserved',coalesce(a.future,0),
 'checked',k.id is not null,'counted',k.counted,'countExpected',k.expected,
 'remaining',greatest(0,greatest(coalesce(t.target,0),coalesce(a.booked,0))-coalesce(f.physical-coalesce(a.earlier,0),t.made,0)))
 from items p left join pastry.targets_for(d) t on t.id=p.id left join pastry.inventory_balance b on b.product=p.id
 left join allocations a on a.product=p.id cross join lateral(select pastry.physical(p.id) physical) f
 left join lateral(select id,counted,expected from pastry.shelf_counts where day=d and product=p.id and whole_family order by at desc limit 1) k on true
$function$;

CREATE OR REPLACE FUNCTION public.pastry_stock(p_token text, p_day date, p_product uuid, p_kind text, p_qty integer, p_request uuid, p_expected bigint DEFAULT NULL::bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare a pastry.accounts;
begin
 a:=pastry.identity(p_token);
 if a.kind<>'worker' or p_kind not in ('hold','check') then raise exception 'Acces interzis' using errcode='42501';end if;
 perform pastry.sync_clock();
 perform pastry.inventory_post(p_day,p_product,p_kind,p_qty,p_request,null,a.id::text,null,p_expected);
end $function$
;
CREATE OR REPLACE FUNCTION public.pastry_target_board(p_token text DEFAULT NULL::text, p_history date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare a pastry.accounts; admin boolean:=p_token is null and pastry.is_admin(); active_day date; chosen date; rows jsonb; lots jsonb:='[]';
begin
 if not admin then a:=pastry.identity(p_token); end if;
 active_day:=pastry.production_date(statement_timestamp())+1;
 chosen:=case when admin then coalesce(p_history,active_day) else active_day end;
 if chosen=active_day then
  select coalesce(jsonb_agg(item order by f.display_order nulls last,f.name,f.id),'[]') into rows from pastry.inventory_rows(chosen) join private.production_families f on f.id=(item->>'id')::uuid;
 else
 select coalesce(jsonb_agg(to_jsonb(r)||jsonb_build_object('stockUnit',f.unit) order by f.display_order nulls last,f.name,f.id),'[]') into rows from pastry.targets_for(chosen) r join private.production_families f on f.id=r.id and f.active;
 end if;
 if admin or a.kind='worker' then
  select coalesce(jsonb_agg(jsonb_build_object('id',l.id,'product',product_id,'qty',qty,'revision',revision,'time',entered_at,
    'worker',case when admin then u.username end) order by entered_at desc),'[]') into lots
  from pastry.lots l join pastry.accounts u on u.id=l.worker where l.day=chosen and (admin or l.worker=a.id);
 end if;
 return jsonb_build_object('day',chosen,'activeDay',active_day,'updated',clock_timestamp(),'rows',rows,'lots',lots);
end $function$;

create or replace function public.pastry_board(p_token text default null,p_history date default null) returns jsonb
language sql security definer set search_path='' as $$ select public.pastry_target_board(p_token,p_history) $$;
CREATE OR REPLACE FUNCTION public.pastry_office_before_edits(p_action text, p_args jsonb, p_actor text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare active date; d date; rows jsonb; lots jsonb; journal jsonb; pending jsonb;
begin
 active:=pastry.production_date(statement_timestamp())+1;
 d:=coalesce((p_args->>'day')::date,active);
 if p_action='post' then
 if p_args->>'kind' in ('cash_sale','cash_return') then
   select coalesce((select day from pastry.inventory_events where id=(p_args->>'request')::uuid),active) into d;
 end if;
 perform pastry.inventory_post(d,(p_args->>'product')::uuid,p_args->>'kind',(p_args->>'qty')::bigint,(p_args->>'request')::uuid,
 (p_args->>'ref')::uuid,p_actor,p_args->>'note',(p_args->>'expected')::bigint);return '{"ok":true}';
 elsif p_action<>'report' then raise exception 'Operație necunoscută';end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',l.id,'product',l.product_id,'name',p.name,'variant',p.variant,'qty',l.qty,'time',l.entered_at,'worker',a.username,'revision',l.revision) order by l.entered_at desc),'[]') into lots
 from pastry.lots l join private.production_families p on p.id=l.product_id join pastry.accounts a on a.id=l.worker where l.day=d;
 select coalesce(jsonb_agg(to_jsonb(e) order by at desc),'[]') into journal from pastry.inventory_events e where e.day=d and e.kind not in ('order_sale','order_return','dispatch');
 select coalesce(jsonb_agg(to_jsonb(e) order by at),'[]') into pending from pastry.inventory_events e where kind='hold' and not exists(select from pastry.inventory_events x where x.ref=e.id and x.kind in ('restore','accept'));
 select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'variant',p.variant,'stockUnit',p.unit,'active',p.active,'displayOrder',p.display_order,'shelf',b.balance) order by p.display_order nulls last,p.name,p.id),'[]') into rows
 from private.production_families p left join pastry.inventory_balance b on b.product=p.id where p.managed;
 return jsonb_build_object('day',d,'activeDay',active,'lots',lots,'products',rows,'journal',journal,'pending',pending,'totals',(
  select coalesce(jsonb_agg(to_jsonb(t)),'[]') from (
   select product,coalesce(sum(delta) filter(where day<d or day=d and kind='open'),0) as opening,sum(delta) as closing
   from pastry.inventory_events where day<=d and kind not in ('order_sale','order_return','dispatch') group by product
  ) t));
end $function$;

CREATE OR REPLACE FUNCTION pastry.apply_office_change(op uuid, d date, p uuid, prior bigint, wanted bigint, active date, reason text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
end $function$
;
CREATE OR REPLACE FUNCTION public.pastry_office(p_action text, p_args jsonb, p_actor text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  return report||jsonb_build_object('provisional',coalesce((select jsonb_agg(product) from pastry.provisional_opening),'[]'::jsonb),'officeLastDay',(now() at time zone 'Europe/London')::date+1,'familyCatalog',true,'factors',(select jsonb_object_agg(sku_id,factor) from private.production_stock_catalog where factor>1),'saleAliases',(select jsonb_object_agg(c.sku_id,case when c.factor>1 then c.sku_id else c.production_id end) from private.production_stock_catalog c join pastry.inventory_start i on i.product=c.production_id),'aliases',coalesce((select jsonb_object_agg(c.sku_id::text,c.production_id) from private.production_stock_catalog c
   join pastry.inventory_start i on i.product=c.production_id),'{}'::jsonb),'counts',coalesce((select jsonb_agg(jsonb_build_object('id',k.id,'product',k.product,'actor',a.username,'at',k.at,'expected',k.expected,'counted',k.counted) order by k.at desc)
   from pastry.shelf_counts k join pastry.accounts a on a.id=k.actor where k.day=d),'[]'::jsonb),'physical',coalesce((select jsonb_object_agg(i.product::text,pastry.physical(i.product)) from pastry.inventory_start i),'{}'::jsonb),'edits',edits,'states',states,'lots',(report->'lots')||coalesce((
   select jsonb_agg(jsonb_build_object('id',e.id,'product',c.product,'name',p.name,'variant',p.variant,
    'qty',c.new_qty-c.old_qty,'time',e.at,'worker','Birou VR Management','revision',0))
   from pastry.office_changes c join pastry.office_edits e on e.id=c.edit join private.production_families p on p.id=c.product where c.day=d),'[]'::jsonb));
 end if;
 active:=pastry.sync_clock();
 if active is null then raise exception 'Tura nu a început.'; end if;
 if p_action='post' then
  action:=p_args->>'kind';
   if action in ('invoice_sale','invoice_return','stock_return','return_reversal','cash_sale','cash_return') then
    p_args:=jsonb_set(p_args,'{qty}',to_jsonb((p_args->>'qty')::bigint * pastry.sale_factor((p_args->>'product')::uuid)));
   end if;
   p_args:=jsonb_set(p_args,'{product}',to_jsonb(pastry.family((p_args->>'product')::uuid)));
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
  return report;
 end if;
 if p_action<>'edit' then raise exception 'Operație necunoscută'; end if;
 op:=(p_args->>'request')::uuid; d:=(p_args->>'day')::date; p:=(p_args->>'product')::uuid;
 dest:=(p_args->>'toDay')::date; target:=(p_args->>'toProduct')::uuid; amount:=(p_args->>'qty')::integer;
 reason:=trim(p_args->>'reason'); action:=p_args->>'action';
 if op is null or d is null or p is null or dest is null or target is null or amount is null or amount<0
 or nullif(reason,'') is null or length(reason)>500 or action is null or action not in ('add','edit','cancel')
 or d>(now() at time zone 'Europe/London')::date+1 or dest>(now() at time zone 'Europe/London')::date+1 or (action='cancel')<>(amount=0) or (action<>'edit' and (d,p)<>(dest,target))
 then raise exception 'Verifică produsul, ziua, cantitatea și motivul.';end if;
 select * into saved from pastry.office_edits where id=op;
 if found then
  if saved.args<>p_args or saved.actor<>p_actor then raise exception 'Operație incompatibilă';end if;
  return '{"ok":true}';
 end if;
 if not exists(select from private.production_stock_catalog c join public.products f on f.id=c.sku_id where exists(select from private.production_families fam where fam.id=f.id and fam.managed) and c.sku_id=target and c.production_id=target)
 then raise exception 'Produsul nu aparține catalogului de patiserie'; end if;
 if action='add' and not exists(select from private.production_families family where family.id=target and family.active) then raise exception 'Produsul este inactiv.';end if;
 if (select unit from private.production_families where id=p) is distinct from
    (select unit from private.production_families where id=target) then raise exception 'Unitățile de producție diferă.';end if;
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
end $function$;

-- Start remaining production families with provisional physical balances.
create temporary table newly_tracked on commit drop as select id from private.production_families f
 where managed and not exists(select from pastry.inventory_start where product=f.id);
select pastry.start_tracking(id,(select day from pastry.shift)) from newly_tracked;
create function private.read_grouped_production_forecast(p_day date) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare report jsonb; grouped jsonb;
begin
 -- The original function authenticates the administrator and validates the date.
 report:=private.read_catalog_forecast(p_day);
 select coalesce(jsonb_agg(jsonb_build_object('product',product,'ordered',ordered,'estimate',estimate)
 order by display_order nulls last,name,id),'[]') into grouped from (
 select f.id,f.display_order,f.name,jsonb_build_object('id',f.id,'name',p.name,'ro',f.name,'variant',f.variant,'category',f.category,'stockUnit',f.unit) product,
 sum((e->>'ordered')::bigint*c.factor) ordered,
 case when count(e->>'estimate')=count(*) then sum((e->>'estimate')::bigint*c.factor) end estimate
 from jsonb_array_elements(report->'rows') e join private.production_stock_catalog c on c.sku_id=(e#>>'{product,id}')::uuid
 join private.production_families f on f.id=c.production_id and f.active join public.products p on p.id=f.id
 group by f.id,f.display_order,f.name,f.variant,f.category,f.unit,p.name) rows;
 return jsonb_set(report,'{rows}',grouped);
end $$;
revoke all on function private.read_grouped_production_forecast(date) from public,anon,service_role;
grant execute on function private.read_grouped_production_forecast(date) to authenticated;
create or replace function public.admin_read_daily_forecast(delivery_day date) returns jsonb
language sql stable set search_path='' as $$ select private.read_grouped_production_forecast(delivery_day) $$;
commit;
