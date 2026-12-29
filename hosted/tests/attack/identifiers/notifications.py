from app.models import Notification, NotificationKind


def rows(db, admin, mark):
    notification = Notification(user_id=admin.id, kind=NotificationKind.comment, text=mark)
    db.add(notification)
    db.flush()
    return {"notification_id": notification.id}


ANSWERED = {"POST /api/notifications/{notification_id}/read": "it does not say whether there is one"}
