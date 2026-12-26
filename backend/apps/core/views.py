from django.db import DatabaseError, connection, transaction
from rest_framework.decorators import api_view, authentication_classes, permission_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response


@transaction.non_atomic_requests  # иначе транзакция откроется раньше проверки базы
@api_view(["GET"])
@authentication_classes([])
@permission_classes([AllowAny])
def health(request):
    """Живы и приложение, и база: без базы сайт не работает, хотя сервер отвечает."""
    try:
        with connection.cursor() as cur:
            cur.execute("SELECT 1")
    except DatabaseError:
        return Response({"status": "db_unavailable"}, status=503)
    return Response({"status": "ok"})
