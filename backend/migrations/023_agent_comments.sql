-- Kauz – 023: agents comment, ask and wait for an answer
-- Run the whole file in the SQL Editor (after 022). It is one transaction: either everything or nothing.
-- backend/sync-config.yaml stays the same. Then deploy backend/functions/mcp again.
--
--   • An agent comments where it was added and where the person using it may comment, in documents only.
--   • A comment is a question or a hint. A question mentions the person, so it shows up in the inbox.
--   • An answer counts if its author may edit the page. Only then can the agent tick off its question, never anything else.

begin;

create or replace function public.kauz_schema() returns integer
language sql immutable set search_path = '' as $$ select 23 $$;

-- When a comment has reached the server. created_at comes from the device, whose clock can be wrong.
-- Empty for comments from before.
alter table public.comments add column got_at timestamptz;

create function public.comment_got_() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.got_at := case when tg_op = 'UPDATE' then old.got_at else clock_timestamp() end;
  return new;
end $$;
create trigger comment_got before insert or update on public.comments for each row execute function public.comment_got_();

/** What agents have written, for whom, and whether it is a question. */
create table public.agent_comments (
  comment_id  text primary key references public.comments on delete cascade,
  agent_id    uuid not null,
  person_id   uuid not null references auth.users on delete cascade,
  question    boolean not null
);
create index on public.agent_comments (person_id);
alter table public.agent_comments enable row level security;
revoke all on public.agent_comments from public, anon, authenticated;

/** Role of somebody on a page. Unlike page_role, this works without being signed in. */
create function public.agent_role_(u uuid, pid text) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select m.role from public.workspace_members m where m.workspace_id = p.workspace_id and m.user_id = u),
    (select pm.role from public.page_members pm where pm.page_id = p.id and pm.user_id = u))
  from public.pages p where p.id = pid
$$;

/** Comments of a page, in the order they arrived. `counts`: the author may edit the page. `question`: asked by this agent for this person. */
create function public.agent_comment_rows_(u uuid, pid text)
returns table (id text, author text, body text, anchor text, at timestamptz, got timestamptz, resolved boolean, mine boolean, counts boolean, question boolean)
language sql stable security definer set search_path = '' as $$
  select c.id, c.author_name, c.body, c.anchor, c.created_at, coalesce(c.got_at, c.created_at), c.resolved_at is not null,
    c.author_id is not distinct from public.agent_me_(),
    coalesce(public.agent_role_(c.author_id, pid) in ('owner', 'editor'), false),
    coalesce(a.question and a.person_id = u and a.agent_id = public.agent_me_(), false)
  from public.comments c left join public.agent_comments a on a.comment_id = c.id
  where c.page_id = pid order by coalesce(c.got_at, c.created_at), c.id
$$;

create or replace function public.agent_read(tok text, ids text[]) returns json
language plpgsql security definer set search_path = '' as $$
declare u uuid := public.agent_person_(tok);
begin
  return (select coalesce(json_agg(json_build_object(
    'id', p.id, 'title', p.title, 'kind', p.kind, 'may', public.agent_may_(u, p.id), 'ended', p.ended_at is not null, 'updated_at', p.updated_at,
    'updates', (select coalesce(json_agg(x.data order by x.created_at, x.id), '[]') from public.page_updates x where x.page_id = p.id),
    'people', (select coalesce(json_agg(json_build_object('id', q.id, 'name', q.name)), '[]') from (
        select m.user_id as id, m.name from public.workspace_members m where m.workspace_id = p.workspace_id
        union select pm.user_id, pm.name from public.page_members pm where pm.page_id = p.id
        union select l.id, l.name from public.agent_list_() l join public.workspaces w on w.id = p.workspace_id
              where l.id = public.agent_me_() or case when w.kind = 'team' then w.agent else p.agent end & l.flag <> 0) q),
    'comments', (select coalesce(json_agg(json_build_object('id', c.id, 'author', c.author, 'text', c.body, 'at', c.at, 'anchor', c.anchor,
        'mine', c.mine, 'counts', c.counts, 'question', c.question) order by c.got, c.id), '[]')
        from public.agent_comment_rows_(u, p.id) c where not c.resolved)
  )), '[]') from public.pages p where p.id = any (ids[1:200]) and public.agent_may_(u, p.id) is not null);
end $$;

/** The comments an agent waits on, and everything that has arrived since the first of them. */
create function public.agent_replies(tok text, pid text, known text[]) returns json
language plpgsql security definer set search_path = '' as $$
declare u uuid := public.agent_person_(tok);
begin
  if public.agent_may_(u, pid) is null then return null; end if;
  return (
    with c as materialized (select * from public.agent_comment_rows_(u, pid))
    select coalesce(json_agg(json_build_object('id', c.id, 'author', c.author, 'text', c.body, 'at', c.at, 'anchor', c.anchor,
      'mine', c.mine, 'counts', c.counts, 'question', c.question, 'resolved', c.resolved) order by c.got, c.id), '[]')
    from c where c.id = any (known) or c.got >= (select min(k.got) from c k where k.id = any (known)));
end $$;

create function public.agent_comment(tok text, pid text, anchor text, body text, question boolean) returns text
language plpgsql security definer set search_path = '' as $$
declare u uuid := public.agent_person_(tok); me uuid := public.agent_me_(); cid text := public.id16_(); t text := trim(agent_comment.body); who text;
begin
  -- Locked, so that the limit holds
  perform 1 from public.pages p where p.id = pid and p.kind = 'doc' for update;
  if not found or public.agent_may_(u, pid) is null or coalesce(public.agent_role_(u, pid) not in ('owner', 'editor', 'viewer'), true) then
    raise exception 'This page can not be commented' using errcode = 'KZ403';
  end if;
  if t = '' or length(t) > 2000 then raise exception 'A comment has between 1 and 2000 characters' using errcode = 'KZ403'; end if;
  if (select count(*) from public.comments c where c.page_id = pid and c.author_id = me and c.resolved_at is null) >= 30 then
    raise exception 'There are already 30 open comments from you on this page. Wait until some are ticked off.' using errcode = 'KZ403';
  end if;
  if agent_comment.question then
    -- The inbox shows comments that mention somebody
    select split_part(regexp_replace(trim(p.name), '\s+', ' ', 'g'), ' ', 1) into who from public.profiles p where p.id = u;
    if who <> '' and t !~* ('(^|[^[:alnum:]])@' || regexp_replace(who, '([^[:alnum:]])', '\\\1', 'g') || '(?!-?[[:alnum:]])') then t := '@' || who || ' ' || t; end if;
  end if;
  insert into public.comments (id, page_id, workspace_id, anchor, body, author_id, author_name)
  select cid, pid, p.workspace_id, agent_comment.anchor, t, me, (select l.name from public.agent_list_() l where l.id = me) from public.pages p where p.id = pid;
  insert into public.agent_comments values (cid, me, u, coalesce(agent_comment.question, false));
  return cid;
end $$;

/**
 * Ticks off a question of this agent for this person, up to the answer that settled it. `ids`: what belongs to the same
 * conversation. What came before the question or after the answer stays open.
 */
create function public.agent_settle(tok text, pid text, asked text, answer text, ids text[]) returns void
language plpgsql security definer set search_path = '' as $$
declare u uuid := public.agent_person_(tok); q record; a record;
begin
  if public.agent_may_(u, pid) is null then raise exception 'This page can not be opened' using errcode = 'KZ403'; end if;
  select * into q from public.agent_comment_rows_(u, pid) c where c.id = asked and c.question;
  if q.id is null then raise exception 'You can only tick off questions that you have asked for this person' using errcode = 'KZ403'; end if;
  if q.resolved then return; end if;
  select * into a from public.agent_comment_rows_(u, pid) c where c.id = answer and c.id = any (ids) and c.counts and c.got > q.got;
  if a.id is null then raise exception 'There is no answer yet from somebody who may edit this page' using errcode = 'KZ403'; end if;
  update public.comments c set resolved_at = now()
   where c.page_id = pid and c.resolved_at is null and (c.id = asked or c.id = any (ids))
     and coalesce(c.got_at, c.created_at) between q.got and a.got;
end $$;

/** Open comments for the agent: where it is mentioned and has not written since, and its own questions for this person. */
create function public.agent_mentions(tok text) returns table (id text, page_id text, page text, author text, content text, question boolean, answered boolean)
language plpgsql security definer set search_path = '' as $$
declare u uuid := public.agent_person_(tok); me uuid := public.agent_me_(); called text;
begin
  select l.name into called from public.agent_list_() l where l.id = me;
  return query
  with c as (
    select x.*, coalesce(x.got_at, x.created_at) as got, coalesce(a.question and a.person_id = u and a.agent_id = me, false) as asked,
      -- The part of the anchor that says which block it is
      coalesce(nullif(split_part(x.anchor, U&'\2063', 2), ''), x.anchor, '') as place
    from public.comments x left join public.agent_comments a on a.comment_id = x.id where x.resolved_at is null
      and x.page_id in (select p.id from public.pages p join public.workspaces w on w.id = p.workspace_id
        where p.trash_at is null and (w.agent & public.agent_bit_() <> 0 or p.agent & public.agent_bit_() <> 0) and public.agent_may_(u, p.id) is not null)
  )
  select c.id, c.page_id, p.title, c.author_name, c.body, c.asked,
    exists (select 1 from c l where l.page_id = c.page_id and l.place = c.place and l.got > c.got and l.author_id is distinct from me
      and public.agent_role_(l.author_id, l.page_id) in ('owner', 'editor'))
  from c join public.pages p on p.id = c.page_id
  where c.asked or (c.author_id is distinct from me
    and c.body ~* ('(^|[^[:alnum:]])@' || called || '(?!-?[[:alnum:]])')
    -- Also if the answer has been ticked off since
    and not exists (select 1 from public.comments l where l.page_id = c.page_id and l.author_id = me and coalesce(l.got_at, l.created_at) > c.got
      and coalesce(nullif(split_part(l.anchor, U&'\2063', 2), ''), l.anchor, '') = c.place))
  order by c.got limit 100;
end $$;

revoke all on function public.comment_got_(), public.agent_role_(uuid, text), public.agent_comment_rows_(uuid, text), public.agent_replies(text, text, text[]),
  public.agent_comment(text, text, text, text, boolean), public.agent_settle(text, text, text, text, text[]), public.agent_mentions(text) from public, anon, authenticated;
grant execute on function public.agent_replies(text, text, text[]), public.agent_comment(text, text, text, text, boolean),
  public.agent_settle(text, text, text, text, text[]), public.agent_mentions(text) to service_role;

commit;
