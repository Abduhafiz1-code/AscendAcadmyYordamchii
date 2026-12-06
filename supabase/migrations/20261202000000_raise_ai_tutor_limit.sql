  alter table public.app_settings
    alter column ai_tutor_per_day set default 100;

  -- Existing projects start with the old default of 20; raise that old default for current users.
  update public.app_settings
  set ai_tutor_per_day = 100
  where ai_tutor_per_day = 20;
