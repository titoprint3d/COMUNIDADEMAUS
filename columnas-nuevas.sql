-- =====================================================================
--  Correr UNA vez en Supabase > SQL Editor.
--  Agrega las columnas nuevas (mantenimiento, sorteo finalizado, premiado)
--  y refresca el caché del esquema para evitar el error
--  "Could not find the column ... in the schema cache".
-- =====================================================================

-- Columnas (idempotente: si ya existen, no pasa nada)
alter table public.rifa    add column if not exists mantenimiento boolean default false;
alter table public.rifa    add column if not exists finalizado    boolean default false;
alter table public.numeros add column if not exists premiado       boolean default false;

-- Permitir leer la config de la rifa SIN login (para el cartel de mantenimiento)
drop policy if exists rifa_select on public.rifa;
create policy rifa_select on public.rifa for select using (true);

-- Refrescar el caché del esquema
notify pgrst, 'reload schema';
