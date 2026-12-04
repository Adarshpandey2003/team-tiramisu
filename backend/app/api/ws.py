"""WebSocket endpoint /ws/{role}/{id}. role ∈ dispatch, ambulance (id = unit), hospital (id = hospital), region."""
from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from app.realtime.hub import ROLES, hub

router = APIRouter()


@router.websocket("/ws/{role}/{room_id}")
async def websocket_endpoint(ws: WebSocket, role: str, room_id: str) -> None:
    if role not in ROLES or not room_id.strip():
        await ws.close(code=1008)  # policy violation: unknown role
        return
    await hub.connect(ws, role, room_id)
    try:
        # Server -> client stream. Client messages (e.g. app-level pings, text or binary) are read and
        # ignored; uvicorn's protocol-level ping/pong keeps idle connections alive.
        while (await ws.receive())["type"] != "websocket.disconnect":
            pass
    except WebSocketDisconnect:
        pass
    finally:
        hub.disconnect(ws, role, room_id)
