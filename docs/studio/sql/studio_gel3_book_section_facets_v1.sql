-- Applied migration studio_gel3_book_section_facets_v1
create view public.studio_book_section_facets with (security_invoker=true) as
select e.id,jsonb_agg(jsonb_build_array(l.book_code,l.section_code,l.relation_kind,l.review_status) order by l.book_code,l.section_code,l.relation_kind) sections
from public.studio_exercises e join public.exercise_book_section_links l on l.exercise_id=e.id
where l.review_status in ('candidate','verified') and l.relation_kind in ('origin','topic','prerequisite') and (select auth.jwt()->'app_metadata'->>'aepp_role')='teacher'
group by e.id;
revoke all on public.studio_book_section_facets from public,anon;
grant select on public.studio_book_section_facets to authenticated;
