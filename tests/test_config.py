"""The files of the user's configuration folder: read and written while something else has them."""

import os
import threading
import time
from pathlib import Path

import pytest

from databroom_gui import config
from databroom_gui.projects import recent
from databroom_gui.services import resources

NAME = "some.json"


def test_reading_and_writing_at_the_same_time():
    """What the limits did when a page asked for them while they were being saved: Windows denied it."""
    limits = [{"memory_mb": 1, "disk_mb": 1, "parallel": number} for number in (3, 4)]
    resources.write(limits[0])
    wrong, over = [], threading.Event()

    def reader():
        while not over.is_set():
            found = resources.read()
            if found not in limits:
                wrong.append(found)

    readers = [threading.Thread(target=reader) for _ in range(3)]
    for thread in readers:
        thread.start()
    try:
        for number in range(100):
            resources.write(limits[number % 2])
    finally:
        over.set()
        for thread in readers:
            thread.join()
    assert wrong == []
    assert os.listdir(config.config_dir()) == [resources.FILE_NAME]


def test_a_file_that_something_else_is_reading_is_written_when_it_ends():
    config.write_config(NAME, b"before")
    with open(config.config_dir() / NAME, "rb") as other:  # not this app, which would wait for its turn
        threading.Timer(0.05, other.close).start()
        config.write_config(NAME, b"after")
    assert config.read_config(NAME) == b"after"


def test_a_file_that_is_never_free_is_an_error_and_leaves_nothing(monkeypatch):
    monkeypatch.setattr(config, "WAITS", (0, 0))
    config.write_config(NAME, b"before")
    tries = []

    def denied(*_):
        tries.append(1)
        raise PermissionError(13, "denied")

    with monkeypatch.context() as patch:
        patch.setattr(config.os, "replace", denied)
        with pytest.raises(PermissionError):
            config.write_config(NAME, b"after")
    assert len(tries) == 3
    assert config.read_config(NAME) == b"before"
    assert os.listdir(config.config_dir()) == [NAME]


def test_the_recent_projects_are_not_forgotten_when_their_file_is_busy(monkeypatch, tmp_path):
    recent.touch(tmp_path / "one", "One", 1)
    read, times = Path.read_bytes, []

    def busy_once(path):
        times.append(path.name)
        if len(times) == 1:
            raise PermissionError(13, "denied")
        return read(path)

    monkeypatch.setattr(Path, "read_bytes", busy_once)
    recent.touch(tmp_path / "two", "Two", 1)
    assert [item["name"] for item in recent.load()] == ["Two", "One"]


def test_a_file_that_is_not_there_is_not_waited_for():
    start = time.perf_counter()
    with pytest.raises(FileNotFoundError):
        config.read_config("missing.json")
    assert time.perf_counter() - start < config.WAITS[-1]
