from datetime import date

from app.models import Task, TaskChecklistItem, TaskComment, TaskDependency, TaskMilestone, TaskStatus, TaskTag

LATE = date(2026, 1, 5)


def rows(db, admin, mark):
    # overdue, blocked and flagged: on the first page, in the workload and on an agenda that fills itself
    task = Task(title=f"Task {mark}", owner_id=admin.id, status=TaskStatus.blocked, support_needed=mark, end_date=LATE, approval_due=LATE, raise_at_huddle=True)
    needed, free = Task(title=f"Needed {mark}", owner_id=admin.id), Task(title=f"Free {mark}", owner_id=admin.id)
    db.add_all([task, needed, free])
    db.flush()
    link = TaskDependency(task_id=task.id, depends_on_id=needed.id)
    db.add_all([link, TaskTag(task_id=task.id, tag=mark.lower()), TaskChecklistItem(task_id=task.id, text=mark), TaskMilestone(task_id=task.id, label=mark),
                TaskComment(task_id=task.id, author_id=admin.id, body=mark)])
    db.flush()
    return {"task_id": task.id, "dependency_id": link.id, "free_task": free.id}


BODIES = {
    "POST /api/tasks": lambda ids: {"title": "New", "collaborator_ids": [ids["user_id"]]},
    "PATCH /api/tasks/{task_id}": lambda ids: {"title": "Changed", "collaborator_ids": [ids["user_id"]]},
    "PATCH /api/tasks/{task_id}/status": lambda ids: {"status": "done"},
    "POST /api/tasks/{task_id}/comments": lambda ids: {"body": "x"},
    "PUT /api/tasks/{task_id}/checklist": lambda ids: [{"text": "x"}],
    "PUT /api/tasks/{task_id}/milestones": lambda ids: [{"label": "x"}],
    "POST /api/tasks/{task_id}/dependencies": lambda ids: {"depends_on_id": ids["free_task"]},
}
QUERY = {"GET /api/tasks": lambda ids: {"owner_id": ids["user_id"], "involving": ids["user_id"]}}
ANSWERED = {
    "GET /api/tasks": "a filter: nobody of that number has a task",
    "POST /api/tasks": "the task is the caller's own, and is shared only with people who exist (test_team_isolation.py looks at who)",
}
