-- 3c tuzatish: outbox_claim ichida bir batchdagi per-chat chegarasi.
-- Eski funksiya faqat oldindan "sent"/"sending" qatorlarni sanardi; bitta
-- chaqiruvda bir chatdan chegaradan ko'p qator olishi mumkin edi.
-- Endi navbatdagi pending qatorlar ham chat bo'yicha sanaladi.
-- Eski migratsiya o'zgartirilmagan; bu qo'shimcha (additive) migratsiya.
-- Ishlatish: foydalanuvchi lokal bazada `supabase db reset` qilgach qo'llanadi.

create or replace function public.outbox_claim(
  p_batch integer default 10,
  p_per_chat_per_min integer default 20,
  p_global_per_sec integer default 25,
  p_worker text default 'worker',
  p_now timestamptz default now()
)
returns setof public.outbox
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := coalesce(p_now, now());
  v_global integer;
  v_batch integer := greatest(1, least(coalesce(p_batch, 10), 200));
  v_per_chat integer := greatest(1, coalesce(p_per_chat_per_min, 20));
  v_global_cap integer := greatest(1, coalesce(p_global_per_sec, 25));
begin
  -- Qotib qolgan sending qatorlarini qaytarish.
  update public.outbox
  set status = 'pending', locked_at = null, claimed_by = null
  where status = 'sending'
    and (locked_at is null or locked_at < v_now - interval '5 minutes');

  -- Global tezlik: oxirgi 1 soniyada yuborilganlar.
  select count(*)::integer into v_global
  from public.outbox
  where status = 'sent'
    and sent_at > v_now - interval '1 second';

  if v_global >= v_global_cap then
    return;
  end if;

  return query
  with picked as (
    select o.id
    from public.outbox o
    where o.status = 'pending'
      and o.scheduled_at <= v_now
      and (o.next_attempt_at is null or o.next_attempt_at <= v_now)
      and (
        -- Oxirgi 60 soniyada yuborilgan yoki hozir sending bo'lganlar.
        (select count(*)
         from public.outbox c
         where c.chat_id = o.chat_id
           and (
             (c.status = 'sent' and c.sent_at > v_now - interval '60 seconds')
             or (c.status = 'sending' and c.locked_at > v_now - interval '5 minutes')
           ))
        -- Shu batchda oldin turgan pending qatorlar (tartib: scheduled_at, id).
        + (select count(*)
           from public.outbox p
           where p.chat_id = o.chat_id
             and p.status = 'pending'
             and p.scheduled_at <= v_now
             and (p.next_attempt_at is null or p.next_attempt_at <= v_now)
             and (p.scheduled_at, p.id) < (o.scheduled_at, o.id))
      ) < v_per_chat
    order by o.scheduled_at asc, o.id asc
    limit least(v_batch, v_global_cap - v_global)
    for update skip locked
  )
  update public.outbox o
  set status = 'sending',
      locked_at = v_now,
      claimed_by = coalesce(p_worker, 'worker'),
      attempts = o.attempts + 1
  from picked
  where o.id = picked.id
  returning o.*;
end;
$$;

revoke all on function public.outbox_claim(integer, integer, integer, text, timestamptz) from public, anon, authenticated;
grant execute on function public.outbox_claim(integer, integer, integer, text, timestamptz) to service_role;

notify pgrst, 'reload schema';
