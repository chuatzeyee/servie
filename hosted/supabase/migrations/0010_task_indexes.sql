-- Servie, migration 0010: indexes for tasks, huddles and what is told about them. The self-hosted
-- tables have none for these: there is one organisation there, and a whole scan is short.

-- what belongs to a task or to a huddle, read with it and deleted with it
create index task_checklist_items_task_idx on servie.task_checklist_items (org_id, task_id);
create index task_comments_task_idx on servie.task_comments (org_id, task_id);
create index task_milestones_task_idx on servie.task_milestones (org_id, task_id);
create index huddle_items_huddle_idx on servie.huddle_items (org_id, huddle_id);
create index huddle_items_task_idx on servie.huddle_items (org_id, task_id);
create index huddle_minutes_huddle_idx on servie.huddle_minutes (org_id, huddle_id);
create index action_items_huddle_idx on servie.action_items (org_id, huddle_id);
create index notifications_task_idx on servie.notifications (org_id, task_id);

-- the tasks shared with a person
create index task_collaborators_user_idx on servie.task_collaborators (org_id, user_id);

-- the history of one thing, and whether a recurring task has already had its next one
create index audit_logs_entity_idx on servie.audit_logs (org_id, entity_type, entity_id, at);
create index audit_logs_recurring_idx on servie.audit_logs (org_id, detail) where action = 'recurring_spawn';
