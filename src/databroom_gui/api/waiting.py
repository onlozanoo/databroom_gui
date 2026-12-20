"""Requests whose work is only useful while the interface waits for the answer."""

import asyncio
from typing import Callable, TypeVar

from fastapi import Request
from starlette.concurrency import run_in_threadpool

from databroom_gui.services.function_runner import Cancellation, functions

T = TypeVar("T")


async def _disconnected(request: Request) -> None:
    """Ends when the interface gives up the request. (``request.is_disconnected()`` never says so behind a
    ``BaseHTTPMiddleware``.)"""
    while (await request.receive())["type"] != "http.disconnect":
        pass


async def while_wanted(request: Request, work: Callable[[Cancellation], T]) -> T:
    """Run ``work`` in a thread, like any other endpoint. When the interface gives up the request (another value in the
    form, the form closed) the functions of the user that ``work`` runs are stopped: they would keep the project busy
    until their time limit, for an answer nobody reads."""
    cancellation = Cancellation()
    task = asyncio.ensure_future(run_in_threadpool(work, cancellation))
    left = asyncio.ensure_future(_disconnected(request))
    try:
        await asyncio.wait({task, left}, return_when=asyncio.FIRST_COMPLETED)
        if not task.done() and left.exception() is None:
            functions.give_up(cancellation)
        return await task
    finally:
        left.cancel()
