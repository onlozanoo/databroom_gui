"""Snapshots of the open project: inputs of join / concat steps (see ``projects/snapshots.py``)."""

from typing import Any, Dict

from fastapi import APIRouter, Request

from databroom_gui.projects.session import ProjectSession

router = APIRouter()


def _session(request: Request) -> ProjectSession:
    return request.app.state.session


@router.post("/snapshots/{snapshot_id}/update")
def update(snapshot_id: str, request: Request) -> Dict[str, Any]:
    """Freeze the origin dataset's current state again; the datasets that use the snapshot run again."""
    return _session(request).update_snapshot(snapshot_id)


@router.post("/snapshots/{snapshot_id}/revert")
def revert(snapshot_id: str, request: Request) -> Dict[str, Any]:
    """Put back the version the snapshot had before its last update."""
    return _session(request).revert_snapshot(snapshot_id)


@router.delete("/snapshots/{snapshot_id}")
def remove(snapshot_id: str, request: Request) -> Dict[str, Any]:
    """Remove a snapshot no step uses (``snapshot_in_use`` otherwise)."""
    return _session(request).remove_snapshot(snapshot_id)
