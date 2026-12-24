-- =====================================================================
--  Modo mantenimiento — correr una vez en Supabase > SQL Editor
-- =====================================================================

-- 1) Columna para el estado de mantenimiento
alter table public.rifa
  add column if not exists mantenimiento boolean default false;

-- 2) Permitir leer la config de la rifa SIN login,
--    así el cartel "App en mantenimiento" aparece aun antes de entrar.
--    (La tabla rifa solo tiene nombre, precio y este flag: no es sensible.)
drop policy if exists rifa_select on public.rifa;
create policy rifa_select on public.rifa for select using (true);
