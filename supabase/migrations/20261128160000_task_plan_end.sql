-- Planner (28 Nov): a task can be planned across a few days.
-- my_day_date is the first planned day (as before); plan_end is the last one (null = just that one day).
-- Additive only: existing rows get null, which means exactly what they meant before.
alter table public.tasks add column if not exists plan_end date;
