-- Ladders, 29 Nov (2): on/off habits, "N times a week" habits, and a custom label for the "missed it" button.
-- Additive only: three new columns on public.habits, all with defaults, so every existing habit keeps working unchanged.
--   mode          : 'levels' (a ladder, as before) or 'simple' (just on or off)
--   weekly_target : 0 = on the chosen weekdays (as before); 1-7 = that many times a week, on any days
--   skip_label    : what the "missed it" button says ('' = a default for build / break habits)
alter table public.habits add column if not exists mode text not null default 'levels';
alter table public.habits add column if not exists weekly_target int not null default 0;
alter table public.habits add column if not exists skip_label text not null default '';
