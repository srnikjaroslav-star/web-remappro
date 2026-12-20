-- LOCAL DRAFT ONLY. Do not run until the next approved deploy step.
-- Inserts only the missing system_status key on huswisewblkfcozdgvrq.
-- Does not change invoice, service_important_notes, credits, or documents 20260001-20260003.

insert into public.system_settings (key, value, updated_at)
values (
  'system_status',
  '{
    "mode": "auto",
    "schedule": {
      "mon": {"open": true, "from": "08:00", "to": "20:00"},
      "tue": {"open": true, "from": "08:00", "to": "20:00"},
      "wed": {"open": true, "from": "07:00", "to": "20:00"},
      "thu": {"open": true, "from": "08:00", "to": "20:00"},
      "fri": {"open": true, "from": "08:00", "to": "20:00"},
      "sat": {"open": false, "from": "08:00", "to": "20:00"},
      "sun": {"open": false, "from": "08:00", "to": "20:00"}
    }
  }'::jsonb,
  '2026-12-18 11:15:18.847+00'
)
on conflict (key) do nothing;
