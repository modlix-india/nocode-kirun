"""The opt-in `inPlace` flag (runtime/in_place.py): with it a step changes the value at a plain
Context path instead of a copy; in every other case the step behaves exactly as without it.

Ported from kirun-js __tests__/engine/runtime/KIRuntimeInPlaceTest.ts.
"""
from __future__ import annotations

import copy
import time
from typing import Any, Callable, Dict, List, Optional

import pytest

from kirun_py.function.system.array.abstract_array_function import AbstractArrayFunction
from kirun_py.json.schema.type.schema_type import SchemaType
from kirun_py.model.function_definition import FunctionDefinition
from kirun_py.repository.ki_run_function_repository import KIRunFunctionRepository
from kirun_py.repository.ki_run_schema_repository import KIRunSchemaRepository
from kirun_py.runtime.context_element import ContextElement
from kirun_py.runtime.expression.tokenextractor.token_value_extractor import TokenValueExtractor
from kirun_py.runtime.function_execution_parameters import FunctionExecutionParameters
from kirun_py.runtime.ki_runtime import KIRuntime


def VALUE(value: Any) -> Dict[str, Any]:
    return {'one': {'key': 'one', 'type': 'VALUE', 'value': value}}


def EXPR(expression: str) -> Dict[str, Any]:
    return {'one': {'key': 'one', 'type': 'EXPRESSION', 'expression': expression}}


def step(
    statement_name: str,
    namespace: str,
    name: str,
    parameter_map: Dict[str, Any],
    dependent_statements: Optional[List[str]] = None,
) -> Dict[str, Any]:
    s: Dict[str, Any] = {
        'statementName': statement_name,
        'namespace': namespace,
        'name': name,
        'parameterMap': parameter_map,
    }
    if dependent_statements:
        s['dependentStatements'] = {d: True for d in dependent_statements}
    return s


def definition(steps: List[Dict[str, Any]], parameters: Optional[Dict[str, Any]] = None) -> FunctionDefinition:
    return FunctionDefinition.from_value({
        'name': 'inPlaceTest',
        'namespace': 'Test',
        'parameters': parameters or {},
        'steps': {s['statementName']: s for s in steps},
    })


class _PageExtractor(TokenValueExtractor):

    def __init__(self, store: Any) -> None:
        super().__init__()
        self._store = store

    def get_value_internal(self, token: str) -> Any:
        return self.retrieve_element_from(token, TokenValueExtractor.split_path(token), 1, self._store)

    def get_prefix(self) -> str:
        return 'Page.'

    def get_store(self) -> Any:
        return self._store


class Run:

    def __init__(self, fep: FunctionExecutionParameters, context: Dict[str, ContextElement]) -> None:
        self.fep = fep
        self.context = context
        self.steps = fep.get_steps()


def _fep(context: Optional[Dict[str, ContextElement]] = None, f_repo: Any = None) -> FunctionExecutionParameters:
    fep = FunctionExecutionParameters(f_repo or KIRunFunctionRepository(), KIRunSchemaRepository())
    if context is not None:
        fep.set_context(context)
    return fep


async def run(
    fd: FunctionDefinition,
    context: Optional[Dict[str, Any]] = None,
    args: Optional[Dict[str, Any]] = None,
    page: Any = None,
) -> Run:
    ctx = {k: ContextElement(v) for k, v in (context or {}).items()}
    fep = _fep(ctx).set_arguments(dict(args or {}))
    if page is not None:
        fep.add_token_value_extractor(_PageExtractor(page))

    await KIRuntime(fd).execute(fep)
    return Run(fep, ctx)


async def error_of(coro: Any) -> str:
    with pytest.raises(Exception) as ei:
        await coro
    return str(ei.value)


def ctx_value(r: Run, key: str) -> Any:
    return r.context[key].get_element()


def output(r: Run, step_name: str, param: str) -> Any:
    return r.steps[step_name]['output'][param]


# -------------------------------------------------------------------------------------------------
# Every function with the flag: flag off is today's behaviour, flag on changes the Context value.
# -------------------------------------------------------------------------------------------------

ARRAY_NS = 'System.Array'

CASES: List[Dict[str, Any]] = [
    dict(fn='AddFirst', initial=lambda: [1, 2, 3], params={'element': VALUE(0)}, expected=[0, 1, 2, 3]),
    dict(fn='InsertLast', initial=lambda: [1, 2, 3], params={'element': VALUE(4)}, expected=[1, 2, 3, 4]),
    dict(fn='Insert', initial=lambda: [1, 2, 3], params={'offset': VALUE(1), 'element': VALUE(9)},
         expected=[1, 9, 2, 3]),
    dict(fn='Delete', initial=lambda: [1, 2, 3, 2], params={'element': VALUE(2)}, expected=[1, 3]),
    dict(fn='DeleteFirst', initial=lambda: [1, 2, 3], params={}, expected=[2, 3]),
    dict(fn='DeleteLast', initial=lambda: [1, 2, 3], params={}, expected=[1, 2]),
    dict(fn='DeleteFrom', initial=lambda: [1, 2, 3, 4], params={'srcFrom': VALUE(1), 'length': VALUE(2)},
         expected=[1, 4]),
    dict(fn='Concatenate', initial=lambda: [1, 2], params={'secondSource': VALUE([3, 4])}, expected=[1, 2, 3, 4]),
    dict(fn='Sort', initial=lambda: [3, 1, 2], params={}, expected=[1, 2, 3]),
    dict(fn='Reverse', initial=lambda: [1, 2, 3], params={}, expected=[3, 2, 1]),
    dict(fn='Fill', initial=lambda: [1, 2, 3], params={'srcFrom': VALUE(1), 'element': VALUE(7)},
         expected=[1, 7, 7]),
    dict(fn='Rotate', initial=lambda: [1, 2, 3, 4], params={'rotateLength': VALUE(1)}, expected=[2, 3, 4, 1]),
    # Shuffle has no fixed result; compare sorted.
    dict(fn='Shuffle', initial=lambda: [5, 1, 4, 2, 3], params={}, expected=[1, 2, 3, 4, 5],
         normalize=lambda v: sorted(v)),
    dict(fn='RemoveDuplicates', initial=lambda: [1, 2, 2, 3, 1], params={}, expected=[1, 2, 3]),
    dict(fn='ObjectPutValue', namespace='System.Object', out='value',
         initial=lambda: {'a': 1, 'n': {'x': 1}}, params={'key': VALUE('Data.n.y'), 'value': VALUE(2)},
         expected={'a': 1, 'n': {'x': 1, 'y': 2}}),
    dict(fn='ObjectDeleteKey', namespace='System.Object', out='value',
         initial=lambda: {'a': 1, 'b': 2}, params={'key': VALUE('a')}, expected={'b': 2}),
]


def case_definition(c: Dict[str, Any], in_place: Optional[bool], source: str = 'Context.target') -> FunctionDefinition:
    params: Dict[str, Any] = {'source': EXPR(source), **c['params']}
    if in_place is not None:
        params['inPlace'] = VALUE(in_place)
    return definition([step('x', c.get('namespace', ARRAY_NS), c['fn'], params)])


async def test_the_16_functions_and_only_they_declare_in_place() -> None:
    repo = KIRunFunctionRepository()
    for c in CASES:
        fun = await repo.find(c.get('namespace', ARRAY_NS), c['fn'])
        p = fun.get_signature().get_parameters().get('inPlace')
        assert p is not None
        assert p.get_schema().get_type().contains(SchemaType.BOOLEAN)
        assert p.get_schema().get_default_value() is False
    assert AbstractArrayFunction.PARAMETER_BOOLEAN_IN_PLACE.get_parameter_name() == 'inPlace'

    with_flag: List[str] = []
    all_names = await repo.filter('')
    assert len(all_names) > 100
    for name in all_names:
        dot = name.rindex('.')
        fun = await repo.find(name[:dot], name[dot + 1:])
        if fun is not None and 'inPlace' in (fun.get_signature().get_parameters() or {}):
            with_flag.append(name)
    assert sorted(with_flag) == sorted(f"{c.get('namespace', ARRAY_NS)}.{c['fn']}" for c in CASES)


@pytest.mark.parametrize('c', CASES, ids=[c['fn'] for c in CASES])
async def test_flag_off_leaves_the_context_value_and_returns_a_new_value(c: Dict[str, Any]) -> None:
    norm: Callable[[Any], Any] = c.get('normalize', lambda v: v)
    out_name = c.get('out', 'result')
    for flag in (None, False):
        initial = c['initial']()
        snapshot = copy.deepcopy(initial)
        r = await run(case_definition(c, flag), {'target': initial})

        assert ctx_value(r, 'target') is initial
        assert initial == snapshot
        result = output(r, 'x', out_name)
        assert result is not initial
        assert norm(result) == c['expected']


@pytest.mark.parametrize('c', CASES, ids=[c['fn'] for c in CASES])
async def test_flag_on_changes_the_context_value_and_returns_the_same_reference(c: Dict[str, Any]) -> None:
    norm: Callable[[Any], Any] = c.get('normalize', lambda v: v)
    out_name = c.get('out', 'result')
    initial = c['initial']()
    snapshot = copy.deepcopy(initial)
    r = await run(case_definition(c, True), {'target': initial})

    value = ctx_value(r, 'target')
    assert norm(value) == c['expected']
    assert output(r, 'x', out_name) is value
    # The object given to the Context from outside the run is never changed.
    assert initial == snapshot


async def test_flag_on_second_step_changes_the_copy_the_first_one_made() -> None:
    fd = definition([
        step('a', ARRAY_NS, 'InsertLast', {
            'source': EXPR('Context.list'), 'element': VALUE(4), 'inPlace': VALUE(True),
        }),
        step('b', ARRAY_NS, 'InsertLast', {
            'source': EXPR('Context.list'), 'element': VALUE(5), 'inPlace': VALUE(True),
        }, ['Steps.a.output']),
    ])
    r = await run(fd, {'list': [1, 2, 3]})
    assert ctx_value(r, 'list') == [1, 2, 3, 4, 5]
    assert output(r, 'a', 'result') is ctx_value(r, 'list')
    assert output(r, 'b', 'result') is ctx_value(r, 'list')


async def test_flag_on_nested_context_path_and_index_path() -> None:
    fd = definition([
        step('a', ARRAY_NS, 'InsertLast', {
            'source': EXPR('Context.obj.items'), 'element': VALUE('z'), 'inPlace': VALUE(True),
        }),
        step('b', ARRAY_NS, 'DeleteFirst', {
            'source': EXPR('Context.grid[1]'), 'inPlace': VALUE(True),
        }),
    ])
    obj = {'items': ['x'], 'other': 1}
    grid = [[1], [2, 3]]
    r = await run(fd, {'obj': obj, 'grid': grid})

    assert ctx_value(r, 'obj') == {'items': ['x', 'z'], 'other': 1}
    assert output(r, 'a', 'result') is ctx_value(r, 'obj')['items']
    assert ctx_value(r, 'grid') == [[1], [3]]
    assert output(r, 'b', 'result') is ctx_value(r, 'grid')[1]
    # Outside objects untouched, including the containers above the changed value.
    assert obj == {'items': ['x'], 'other': 1}
    assert grid == [[1], [2, 3]]


async def test_flag_on_object_put_value_creates_missing_and_copies_shared_containers() -> None:
    shared = {'deep': {'k': 1}}
    fd = definition([
        step('a', 'System.Object', 'ObjectPutValue', {
            'source': EXPR('Context.o'), 'key': VALUE('Data.s.deep.k2'), 'value': VALUE(2),
            'inPlace': VALUE(True),
        }),
        step('b', 'System.Object', 'ObjectPutValue', {
            'source': EXPR('Context.o'), 'key': VALUE('Data.fresh.list[1]'), 'value': VALUE('v'),
            'inPlace': VALUE(True),
        }, ['Steps.a.output']),
    ])
    r = await run(fd, {'o': {'s': shared}})
    assert ctx_value(r, 'o') == {'s': {'deep': {'k': 1, 'k2': 2}}, 'fresh': {'list': [None, 'v']}}
    assert output(r, 'b', 'value') is ctx_value(r, 'o')
    assert shared == {'deep': {'k': 1}}


async def test_flag_on_object_delete_key_on_a_list_matches_flag_off() -> None:
    def make(in_place: bool) -> FunctionDefinition:
        return definition([
            step('x', 'System.Object', 'ObjectDeleteKey', {
                'source': EXPR('Context.arr'), 'key': VALUE('1'), 'inPlace': VALUE(in_place),
            }),
        ])

    off = await run(make(False), {'arr': [1, 2, 3]})
    original = [1, 2, 3]
    on = await run(make(True), {'arr': original})
    assert ctx_value(on, 'arr') == output(off, 'x', 'value')
    assert output(on, 'x', 'value') is ctx_value(on, 'arr')
    assert original == [1, 2, 3]


async def test_flag_on_concatenate_with_itself_doubles_it() -> None:
    fd = definition([
        step('a', ARRAY_NS, 'InsertLast', {
            'source': EXPR('Context.list'), 'element': VALUE(3), 'inPlace': VALUE(True),
        }),
        step('b', ARRAY_NS, 'Concatenate', {
            'source': EXPR('Context.list'), 'secondSource': EXPR('Context.list'), 'inPlace': VALUE(True),
        }, ['Steps.a.output']),
    ])
    r = await run(fd, {'list': [1, 2]})
    assert ctx_value(r, 'list') == [1, 2, 3, 1, 2, 3]


# -------------------------------------------------------------------------------------------------
# Fallbacks: everything that is not a plain Context path to a value of the right type.
# -------------------------------------------------------------------------------------------------

def insert_last(source: str, in_place: bool, with_arg: bool = False) -> FunctionDefinition:
    return definition(
        [step('x', ARRAY_NS, 'InsertLast', {
            'source': EXPR(source), 'element': VALUE(9), 'inPlace': VALUE(in_place),
        })],
        {'arr': {'parameterName': 'arr', 'schema': {'type': ['ARRAY'], 'version': 1}}} if with_arg else {},
    )


async def test_fallback_arguments() -> None:
    for flag in (False, True):
        arr = [1, 2]
        r = await run(insert_last('Arguments.arr', flag, True), {}, {'arr': arr})
        assert arr == [1, 2]
        assert output(r, 'x', 'result') == [1, 2, 9]
        assert output(r, 'x', 'result') is not arr


async def test_fallback_page_store_is_never_changed_in_place() -> None:
    for flag in (False, True):
        page = {'list': [1, 2]}
        r = await run(insert_last('Page.list', flag), {}, {}, page)
        assert page['list'] == [1, 2]
        assert output(r, 'x', 'result') == [1, 2, 9]
        assert output(r, 'x', 'result') is not page['list']


@pytest.mark.parametrize('source,context,unchanged_key', [
    ('Context.a[Context.i]', {'a': [[1, 2]], 'i': 0}, 'a'),
    # `Context.x ?? []` does not parse (no [] literal in KIRun expressions), so `??` is tested
    # with a path on the right.
    ('Context.x ?? Context.y', {'x': [1, 2], 'y': [3]}, 'x'),
    ('  Context.x  ', {'x': [1, 2]}, None),
], ids=['computed index', '?? fallback', 'surrounding spaces still apply'])
async def test_fallback_expressions(source: str, context: Dict[str, Any], unchanged_key: Optional[str]) -> None:
    snapshot = copy.deepcopy(context)
    off = await run(insert_last(source, False), copy.deepcopy(context))
    on = await run(insert_last(source, True), context)

    assert output(on, 'x', 'result') == output(off, 'x', 'result')
    if unchanged_key:
        assert ctx_value(on, unchanged_key) == snapshot[unchanged_key]
        assert output(on, 'x', 'result') is not ctx_value(on, unchanged_key)
    else:
        # A plain path with spaces around it is still a plain path.
        assert output(on, 'x', 'result') is ctx_value(on, 'x')


async def test_fallback_missing_path_same_error() -> None:
    off = await error_of(run(insert_last('Context.list.missing', False), {'list': {'a': 1}}))
    on = await error_of(run(insert_last('Context.list.missing', True), {'list': {'a': 1}}))
    assert on == off

    off_no_key = await error_of(run(insert_last('Context.nothing', False), {}))
    on_no_key = await error_of(run(insert_last('Context.nothing', True), {}))
    assert on_no_key == off_no_key


async def test_fallback_wrong_type_same_error() -> None:
    off = await error_of(run(insert_last('Context.s', False), {'s': 'text'}))
    on = await error_of(run(insert_last('Context.s', True), {'s': 'text'}))
    assert on == off

    object_as_array = {'a': 1}
    off_obj = await error_of(run(insert_last('Context.o', False), {'o': {'a': 1}}))
    on_obj = await error_of(run(insert_last('Context.o', True), {'o': object_as_array}))
    assert on_obj == off_obj
    assert object_as_array == {'a': 1}


async def test_fallback_object_put_value_on_a_list_same_error() -> None:
    def put(in_place: bool) -> FunctionDefinition:
        return definition([
            step('x', 'System.Object', 'ObjectPutValue', {
                'source': EXPR('Context.arr'), 'key': VALUE('Data.a'), 'value': VALUE(1),
                'inPlace': VALUE(in_place),
            }),
        ])

    arr = [1]
    off = await error_of(run(put(False), {'arr': [1]}))
    on = await error_of(run(put(True), {'arr': arr}))
    assert on == off
    assert arr == [1]


async def test_fallback_source_with_two_references() -> None:
    fd = definition([
        step('x', ARRAY_NS, 'InsertLast', {
            'source': {
                'one': {'key': 'one', 'type': 'EXPRESSION', 'expression': 'Context.list', 'order': 1},
                'two': {'key': 'two', 'type': 'EXPRESSION', 'expression': 'Context.list', 'order': 2},
            },
            'element': VALUE(9),
            'inPlace': VALUE(True),
        }),
    ])
    lst = [1]
    r = await run(fd, {'list': lst})
    assert lst == [1]
    assert ctx_value(r, 'list') is lst
    assert output(r, 'x', 'result') == [1, 9]


async def test_fallback_in_place_not_exactly_true() -> None:
    # Only the boolean True opts in; a truthy non-boolean is rejected by validation as today.
    fd = definition([
        step('x', ARRAY_NS, 'InsertLast', {
            'source': EXPR('Context.list'), 'element': VALUE(9), 'inPlace': VALUE(1),
        }),
    ])
    lst = [1]
    msg_on = await error_of(run(fd, {'list': lst}))
    assert 'inPlace' in msg_on
    assert lst == [1]


# -------------------------------------------------------------------------------------------------
# All or nothing, and ownership.
# -------------------------------------------------------------------------------------------------

@pytest.mark.parametrize('fn,params', [
    ('Insert', {'offset': VALUE(10), 'element': VALUE(1)}),
    ('DeleteFrom', {'srcFrom': VALUE(5)}),
    ('Reverse', {'srcFrom': VALUE(1), 'length': VALUE(9)}),
    ('Fill', {'srcFrom': VALUE(-1), 'element': VALUE(1)}),
    ('RemoveDuplicates', {'srcFrom': VALUE(2), 'length': VALUE(5)}),
    ('Sort', {'findFrom': VALUE(7)}),
], ids=[
    'Insert with a bad offset', 'DeleteFrom out of range', 'Reverse with a bad length',
    'Fill with a negative start', 'RemoveDuplicates out of range', 'Sort out of range',
])
async def test_failing_step_leaves_the_value_untouched_and_throws_the_same_message(
    fn: str, params: Dict[str, Any]
) -> None:
    def make(in_place: bool) -> FunctionDefinition:
        return definition([
            step('first', ARRAY_NS, 'InsertLast', {
                'source': EXPR('Context.list'), 'element': VALUE(4), 'inPlace': VALUE(True),
            }),
            step('x', ARRAY_NS, fn, {
                'source': EXPR('Context.list'), **params, 'inPlace': VALUE(in_place),
            }, ['Steps.first.output']),
        ])

    off_message = await error_of(run(make(False), {'list': [1, 2, 3]}))

    # The first step makes the list owned, so the failing step would change it directly.
    original = [1, 2, 3]
    fep = _fep({'list': ContextElement(original)})
    on_message = await error_of(KIRuntime(make(True)).execute(fep))

    assert on_message == off_message
    assert fep.get_context()['list'].get_element() == [1, 2, 3, 4]
    assert original == [1, 2, 3]


async def test_failing_first_in_place_step_leaves_value_and_outside_list() -> None:
    original = [1, 2, 3]
    fd = definition([
        step('x', ARRAY_NS, 'Insert', {
            'source': EXPR('Context.list'), 'offset': VALUE(10), 'element': VALUE(1), 'inPlace': VALUE(True),
        }),
    ])
    ctx = {'list': ContextElement(original)}
    await error_of(KIRuntime(fd).execute(_fep(ctx)))
    assert ctx['list'].get_element() == [1, 2, 3]
    assert original == [1, 2, 3]


async def test_independent_in_place_steps_on_the_same_path_in_one_wave_all_apply() -> None:
    fd = definition([
        step('a', ARRAY_NS, 'InsertLast', {
            'source': EXPR('Context.list'), 'element': VALUE('a'), 'inPlace': VALUE(True),
        }),
        step('b', ARRAY_NS, 'InsertLast', {
            'source': EXPR('Context.list'), 'element': VALUE('b'), 'inPlace': VALUE(True),
        }),
    ])
    original: List[str] = []
    r = await run(fd, {'list': original})
    assert sorted(ctx_value(r, 'list')) == ['a', 'b']
    assert original == []


async def test_object_put_value_with_a_bad_nested_key_leaves_the_object_untouched() -> None:
    def make(in_place: bool) -> FunctionDefinition:
        return definition([
            step('first', 'System.Object', 'ObjectPutValue', {
                'source': EXPR('Context.o'), 'key': VALUE('Data.made'), 'value': VALUE(1),
                'inPlace': VALUE(True),
            }),
            step('x', 'System.Object', 'ObjectPutValue', {
                'source': EXPR('Context.o'), 'key': VALUE('Data.n.m.s.deeper'), 'value': VALUE(1),
                'inPlace': VALUE(in_place),
            }, ['Steps.first.output']),
            step('y', 'System.Object', 'ObjectPutValue', {
                'source': EXPR('Context.o'), 'key': VALUE('Data.str.inner'), 'value': VALUE(1),
                'inPlace': VALUE(in_place),
            }, ['Steps.x.output']),
        ])

    # `x` succeeds (it creates n.m.s); `y` walks into a string and fails.
    off_message = await error_of(run(make(False), {'o': {'str': 'abc'}}))
    outside = {'str': 'abc'}
    fep = _fep({'o': ContextElement(outside)})
    on_message = await error_of(KIRuntime(make(True)).execute(fep))

    assert on_message == off_message
    assert 'Expected an object but found abc' in on_message
    assert fep.get_context()['o'].get_element() == {
        'str': 'abc',
        'made': 1,
        'n': {'m': {'s': {'deeper': 1}}},
    }
    assert outside == {'str': 'abc'}


async def test_object_put_value_bad_index_fails_before_any_change() -> None:
    # A negative index at the end of the key fails only at the final write: nothing along the
    # key may be created first.
    fd = definition([
        step('first', 'System.Object', 'ObjectPutValue', {
            'source': EXPR('Context.o'), 'key': VALUE('Data.made'), 'value': VALUE(1), 'inPlace': VALUE(True),
        }),
        step('x', 'System.Object', 'ObjectPutValue', {
            'source': EXPR('Context.o'), 'key': VALUE('Data.new.list[0][-1]'), 'value': VALUE(1),
            'inPlace': VALUE(True),
        }, ['Steps.first.output']),
    ])
    fep = _fep({'o': ContextElement({})})
    msg = await error_of(KIRuntime(fd).execute(fep))
    assert 'Array index is out of bound - -1' in msg
    assert fep.get_context()['o'].get_element() == {'made': 1}


async def test_context_value_set_from_arguments_outside_object_untouched() -> None:
    fd = definition(
        [
            step('create', 'System.Context', 'Create', {
                'name': VALUE('list'), 'schema': VALUE({'type': 'ARRAY', 'defaultValue': []}),
            }),
            step('set', 'System.Context', 'Set', {
                'name': VALUE('Context.list'), 'value': EXPR('Arguments.ext'),
            }, ['Steps.create.output']),
            step('ins', ARRAY_NS, 'InsertLast', {
                'source': EXPR('Context.list'), 'element': VALUE('new'), 'inPlace': VALUE(True),
            }, ['Steps.set.output']),
            step('ins2', ARRAY_NS, 'AddFirst', {
                'source': EXPR('Context.list'), 'element': VALUE('first'), 'inPlace': VALUE(True),
            }, ['Steps.ins.output']),
        ],
        {'ext': {'parameterName': 'ext', 'schema': {'type': ['ARRAY'], 'version': 1}}},
    )
    ext = ['a', 'b']
    fep = _fep().set_arguments({'ext': ext})
    await KIRuntime(fd).execute(fep)

    assert ext == ['a', 'b']
    lst = fep.get_context()['list'].get_element()
    assert lst == ['first', 'a', 'b', 'new']
    assert fep.get_steps()['ins2']['output']['result'] is lst


async def test_context_element_created_from_a_schema_default_never_changes_the_schema() -> None:
    fd = definition([
        step('create', 'System.Context', 'Create', {
            'name': VALUE('list'), 'schema': VALUE({'type': 'ARRAY', 'defaultValue': [1]}),
        }),
        step('ins', ARRAY_NS, 'InsertLast', {
            'source': EXPR('Context.list'), 'element': VALUE(2), 'inPlace': VALUE(True),
        }, ['Steps.create.output']),
    ])
    r1 = await run(fd)
    r2 = await run(fd)
    assert r1.fep.get_context()['list'].get_element() == [1, 2]
    assert r2.fep.get_context()['list'].get_element() == [1, 2]


async def test_child_function_gets_its_own_ownership() -> None:
    child = FunctionDefinition.from_value({
        'name': 'child',
        'namespace': 'Test',
        'parameters': {'arr': {'parameterName': 'arr', 'schema': {'type': ['ARRAY'], 'version': 1}}},
        'events': {
            'output': {
                'name': 'output',
                'parameters': {'result': {'name': 'result', 'type': 'ARRAY'}},
            },
        },
        'steps': {
            'create': step('create', 'System.Context', 'Create', {
                'name': VALUE('c'), 'schema': VALUE({'type': 'ARRAY'}),
            }),
            'set': step('set', 'System.Context', 'Set', {
                'name': VALUE('Context.c'), 'value': EXPR('Arguments.arr'),
            }, ['Steps.create.output']),
            'ins': step('ins', ARRAY_NS, 'InsertLast', {
                'source': EXPR('Context.c'), 'element': VALUE('child'), 'inPlace': VALUE(True),
            }, ['Steps.set.output']),
            'out': step('out', 'System', 'GenerateEvent', {
                'eventName': VALUE('output'),
                'results': {
                    'one': {
                        'key': 'one',
                        'type': 'VALUE',
                        'value': {'name': 'result', 'value': {'isExpression': True, 'value': 'Steps.ins.output.result'}},
                    },
                },
            }, ['Steps.ins.output']),
        },
    })

    parent_fd = definition([
        step('first', ARRAY_NS, 'InsertLast', {
            'source': EXPR('Context.list'), 'element': VALUE('parent'), 'inPlace': VALUE(True),
        }),
        step('call', 'Test', 'child', {'arr': EXPR('Context.list')}, ['Steps.first.output']),
    ])

    child_runtime = KIRuntime(child)
    repo = KIRunFunctionRepository()

    class _Repo:
        async def find(self, ns: str, name: str) -> Any:
            if ns == 'Test' and name == 'child':
                return child_runtime
            return await repo.find(ns, name)

        async def filter(self, name: str) -> List[str]:
            return await repo.filter(name)

    fep = _fep({'list': ContextElement([])}, _Repo())
    await KIRuntime(parent_fd).execute(fep)

    # The parent's owned list was handed to the child, which does not own it: it copied.
    assert fep.get_context()['list'].get_element() == ['parent']
    assert fep.get_steps()['call']['output']['result'] == ['parent', 'child']


# -------------------------------------------------------------------------------------------------
# Loops.
# -------------------------------------------------------------------------------------------------

async def test_for_each_loop_over_a_list_that_grows_inside_the_loop_ends_after_the_original_items() -> None:
    fd = definition([
        step('loop', 'System.Loop', 'ForEachLoop', {'source': EXPR('Context.list')}),
        step('ins', ARRAY_NS, 'InsertLast', {
            'source': EXPR('Context.list'), 'element': EXPR('Steps.loop.iteration.each'), 'inPlace': VALUE(True),
        }),
    ])
    r = await run(fd, {'list': [1, 2, 3]})
    assert ctx_value(r, 'list') == [1, 2, 3, 1, 2, 3]
    assert output(r, 'loop', 'value') == 3


def _builder(count: int, in_place: bool, with_set: bool) -> FunctionDefinition:
    # InsertLast into Context.list inside a CountLoop; `with_set` adds the
    # `Context.Set(Context.list = Steps.ins.output.result)` step that flag-off loops need.
    steps = [
        step('loop', 'System.Loop', 'CountLoop', {'count': VALUE(count)}),
        step('ins', ARRAY_NS, 'InsertLast', {
            'source': EXPR('Context.list'), 'element': EXPR('Steps.loop.iteration.index'),
            'inPlace': VALUE(in_place),
        }),
    ]
    if with_set:
        steps.append(step('set', 'System.Context', 'Set', {
            'name': VALUE('Context.list'), 'value': EXPR('Steps.ins.output.result'),
        }))
    return definition(steps)


async def _timed(fd: FunctionDefinition) -> Any:
    start = time.perf_counter()
    r = await run(fd, {'list': []})
    return r, (time.perf_counter() - start) * 1000


async def test_building_items_in_place_is_fast_flag_off_is_quadratic() -> None:
    n = 5000
    off_n = 600  # flag off is O(n^2): 5,000 items take minutes.

    on, on_ms = await _timed(_builder(n, True, False))
    on_with_set, on_with_set_ms = await _timed(_builder(n, True, True))
    off, off_ms = await _timed(_builder(off_n, False, True))

    assert ctx_value(on, 'list') == list(range(n))
    assert ctx_value(on_with_set, 'list') == list(range(n))
    assert ctx_value(off, 'list') == list(range(off_n))

    print(
        f'inPlace: {n} items {on_ms:.0f} ms (with the redundant Context.Set {on_with_set_ms:.0f} ms); '
        f'flag off: {off_n} items {off_ms:.0f} ms'
    )

    # Sanity bounds only, generous for slow machines.
    assert on_ms < 20000
    assert on_with_set_ms < 60000
    # Eight times the items in place still beats flag off.
    assert on_ms < off_ms
