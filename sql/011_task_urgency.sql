-- Urgency nudge for the urgency/importance layout (11 Dec 2026).
-- 0 = "sometime" (left edge), 1 = "do now" (right edge). Set by dragging a bubble sideways.
-- The bubble sits at whichever is more urgent: this nudge or its due date. Null = no nudge.
alter table public.tasks
  add column if not exists urgency real check (urgency >= 0 and urgency <= 1);
