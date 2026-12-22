"""Row positions of the rows removed by hand in the table (Core ``remove_rows`` steps)."""

from typing import List, Sequence

Range = List[int]  # [first, last], both included, counted from 0


def ranges(rows: Sequence) -> List[Range]:
    """Positions and ``[first, last]`` ranges as sorted ranges that do not touch each other."""
    result: List[Range] = []
    for first, last in sorted((item, item) if isinstance(item, int) else (item[0], item[1]) for item in rows):
        if result and first <= result[-1][1] + 1:
            result[-1][1] = max(result[-1][1], last)
        else:
            result.append([first, last])
    return result


def count(rows: Sequence) -> int:
    return sum(last - first + 1 for first, last in ranges(rows))


def before_removal(removed: Sequence, chosen: Sequence) -> List[Range]:
    """Where the rows ``chosen`` in the data left by removing ``removed`` were before that."""
    kept = []  # (first position left, last one, how many rows were removed before them)
    start = shift = 0
    for first, last in ranges(removed):
        if first > start:
            kept.append((start - shift, first - 1 - shift, shift))
        shift += last - first + 1
        start = last + 1
    kept.append((start - shift, None, shift))
    result: List[Range] = []
    part = 0
    for first, last in ranges(chosen):
        while first <= last:
            while kept[part][1] is not None and kept[part][1] < first:
                part += 1
            end = last if kept[part][1] is None else min(last, kept[part][1])
            result.append([first + kept[part][2], end + kept[part][2]])
            first = end + 1
    return result
