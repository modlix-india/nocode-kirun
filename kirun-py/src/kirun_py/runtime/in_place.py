"""Support for the opt-in ``inPlace`` flag (port of kirun-js runtime/InPlace.ts).

The flag exists on the array functions AddFirst, InsertLast, Insert, Delete, DeleteFirst,
DeleteLast, DeleteFrom, Concatenate, Sort, Reverse, Fill, Rotate, Shuffle, RemoveDuplicates and on
System.Object ObjectPutValue / ObjectDeleteKey.

Without the flag these functions copy their ``source`` on every call, the runtime validates every
element of it and rebuilds the result into Steps, so a loop that grows a Context array one item at
a time is O(n^2). With the flag, and only when the statement's ``source`` is a plain Context path
(see :data:`InPlace.SOURCE_PATH_REGEX`) to a value of the right type, the runtime hands the function
the object at that path and the function changes it directly.

Ownership: a Context value can be an object that the caller also holds (Context.Set stores the
reference it is given). Such an object is never changed. The first in-place change of a path in a
run makes a shallow copy, writes it at the Context path and records it in the run's
:class:`InPlaceOwnership`; later changes in the same run change the copy. Every check that can fail
is made before anything changes, so a failing step leaves the value as it was.
"""
from __future__ import annotations

import re
from enum import Enum
from typing import Any, Dict, List, Optional, Union

from kirun_py.runtime.context_element import ContextElement


class InPlaceKind(Enum):
    # The value at the path must be a list.
    ARRAY = 'ARRAY'
    # The value at the path must be a plain dict.
    OBJECT = 'OBJECT'
    # The value at the path may be a list or a plain dict.
    ARRAY_OR_OBJECT = 'ARRAY_OR_OBJECT'


def _is_container(v: Any) -> bool:
    return isinstance(v, (list, dict))


class InPlaceOwnership:
    """The objects a single KIRuntime execution created itself and may therefore change in place.

    One instance per KIRuntime execution; a child function run gets its own. Lists and dicts are
    not weak-referenceable, so the owned objects are kept by id together with a strong reference
    (which also keeps their ids from being reused while the run lives).
    """

    def __init__(self) -> None:
        self._owned: Dict[int, Any] = {}

    def is_owned(self, obj: Any) -> bool:
        return _is_container(obj) and self._owned.get(id(obj)) is obj

    def own(self, obj: Any) -> None:
        if _is_container(obj):
            self._owned[id(obj)] = obj

    def owned_copy_of(self, obj: Any) -> Any:
        """obj when owned, otherwise a shallow copy of it that is recorded as owned. Values that
        are not lists or dicts are returned as they are."""
        if self.is_owned(obj) or not _is_container(obj):
            return obj
        copy = list(obj) if isinstance(obj, list) else dict(obj)
        self.own(copy)
        return copy


class InPlaceTarget:
    """What a function receives when the flag applies: the object it changes (owned by the run and
    already at the Context path) and the run's ownership, for functions that also change
    containers nested inside it (ObjectPutValue)."""

    def __init__(self, value: Any, ownership: InPlaceOwnership) -> None:
        self._value = value
        self._ownership = ownership

    def get_value(self) -> Any:
        return self._value

    def get_ownership(self) -> InPlaceOwnership:
        return self._ownership


_MISSING = object()

PathSegment = Union[str, int]


class InPlace:
    # Name of the boolean parameter that opts a statement in.
    PARAMETER_NAME: str = 'inPlace'

    # Name of the parameter whose value is changed in place.
    SOURCE_PARAMETER_NAME: str = 'source'

    # The only `source` expressions that qualify: a plain Context path made of identifiers and
    # literal non-negative indexes. No computed index, no quotes, no operators, no other prefix.
    # ASCII only, like the JavaScript regex (Python's \d would also match other digits).
    SOURCE_PATH_REGEX: re.Pattern = re.compile(
        r'Context\.[A-Za-z_$][A-Za-z0-9_$]*(\.[A-Za-z_$][A-Za-z0-9_$]*|\[[0-9]+\])*',
        re.ASCII,
    )

    _FIRST_REGEX: re.Pattern = re.compile(r'Context\.([A-Za-z_$][A-Za-z0-9_$]*)', re.ASCII)

    _SEGMENT_REGEX: re.Pattern = re.compile(
        r'\.([A-Za-z_$][A-Za-z0-9_$]*)|\[([0-9]+)\]', re.ASCII
    )

    @staticmethod
    def resolve_target(
        context: Optional[Dict[str, ContextElement]],
        expression: Optional[str],
        evaluated_source: Any,
        kind: InPlaceKind,
        ownership: InPlaceOwnership,
    ) -> Optional[InPlaceTarget]:
        """The object a statement changes in place, or None when the flag does not apply and the
        step must run exactly as it does without the flag.

        When the value at the path is not owned by the run yet, it is shallow-copied (and so is
        every container above it that the run does not own), the copy is written at the Context
        path and recorded as owned, and the copy is returned. This happens before the function
        runs: the copy has the same content, so a failing step still leaves the value as it was.

        ``evaluated_source`` is what the runtime evaluated ``source`` to; the value at the path
        must be this very object, so the in-place path never disagrees with normal evaluation.
        """
        if not context or not expression:
            return None

        path = expression.strip()
        if InPlace.SOURCE_PATH_REGEX.fullmatch(path) is None:
            return None

        first = InPlace._FIRST_REGEX.match(path)
        ce = context.get(first.group(1))
        if ce is None:
            return None

        segments: List[PathSegment] = []
        for m in InPlace._SEGMENT_REGEX.finditer(path, first.end()):
            segments.append(m.group(1) if m.group(1) is not None else int(m.group(2)))

        # values[0] is the Context element's value, values[i] the value after segments[i - 1].
        values: List[Any] = [ce.get_element()]
        for seg in segments:
            nxt = InPlace._child(values[-1], seg)
            if nxt is _MISSING:
                return None
            values.append(nxt)

        value = values[-1]
        if value is not evaluated_source or not InPlace._is_kind(value, kind):
            return None

        if ownership.is_owned(value):
            return InPlaceTarget(value, ownership)

        # Copy the value, then every container above it the run does not own, linking each copy
        # into the copy of its parent; the topmost copy goes into the first owned ancestor or into
        # the Context element itself.
        target = ownership.owned_copy_of(value)
        child = target
        for i in range(len(values) - 2, -1, -1):
            parent = values[i]
            if ownership.is_owned(parent):
                InPlace._set_child(parent, segments[i], child)
                return InPlaceTarget(target, ownership)
            parent_copy = ownership.owned_copy_of(parent)
            InPlace._set_child(parent_copy, segments[i], child)
            child = parent_copy
        ce.set_element(child)

        return InPlaceTarget(target, ownership)

    @staticmethod
    def _child(parent: Any, seg: PathSegment) -> Any:
        """Reads one path segment the way a plain Context path is read; _MISSING when it can't."""
        if isinstance(parent, list):
            if not isinstance(seg, int) or seg >= len(parent):
                return _MISSING
            return parent[seg]
        # Only JSON-like containers are walked (and possibly shallow-copied).
        if not isinstance(parent, dict):
            return _MISSING
        key = str(seg)
        # `length` reads a size, never a member; `__proto__` is excluded as in kirun-js.
        if key == 'length' or key == '__proto__':
            return _MISSING
        if key not in parent:
            return _MISSING
        return parent[key]

    @staticmethod
    def _set_child(parent: Any, seg: PathSegment, child: Any) -> None:
        if isinstance(parent, list):
            parent[seg] = child
        else:
            parent[str(seg)] = child

    @staticmethod
    def _is_kind(value: Any, kind: InPlaceKind) -> bool:
        is_array = isinstance(value, list)
        is_object = isinstance(value, dict)
        if kind == InPlaceKind.ARRAY:
            return is_array
        if kind == InPlaceKind.OBJECT:
            return is_object
        return is_array or is_object
