-- Convertește anii existenți în text și păstrează valorile NULL.
alter table public.dezmembrari_items
  drop constraint dezmembrari_items_an_fabricatie_check,
  alter column an_fabricatie type text using an_fabricatie::text,
  add constraint dezmembrari_items_an_fabricatie_check check (
    an_fabricatie is null or (
      an_fabricatie ~ '^[0-9]{4}(-[0-9]{4})?$'
      and left(an_fabricatie, 4) collate "C" >= '1950'
      and right(an_fabricatie, 4) collate "C" <= '2100'
      and left(an_fabricatie, 4) collate "C" <= right(an_fabricatie, 4) collate "C"
    )
  );
