-- Office production uses the managed catalog. Customer ordering remains unchanged.
-- Preserve the deployed report optimizations, grants and all other validations.
DO $migration$
DECLARE
  fn regprocedure := 'public.pastry_office(text,jsonb,text)'::regprocedure;
  definition text := pg_get_functiondef(fn);
  guard text := $guard$if action='add' and not exists(select from private.production_families family where family.id=target and family.active) then raise exception 'Produsul este inactiv.';end if;$guard$;
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=fn) <> 'dbcbe45b42a686adf2032b8687b42950'
     OR strpos(definition,guard)=0 OR strpos(definition,'fam.id=f.id and fam.managed')=0 THEN
    RAISE EXCEPTION 'Unexpected pastry_office version';
  END IF;
  EXECUTE replace(definition,guard,'-- The managed production family was validated above.');
END
$migration$;
