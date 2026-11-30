//! `inPlace = true` on the functions that change an array or object (kirun-rust 2.3.0).
//!
//! With the flag on and `source` a plain `Context.` path, the step changes the context value
//! where it lives and `Steps.<step>.output.<result>` reads that same value. Everything else
//! (flag off or absent, any other source, a missing path, a value of another type) must run
//! exactly as before; most tests here compare the two runs.

use std::sync::Arc;
use std::time::Instant;

use kirun::function::system::array::delete_from::DeleteFrom;
use kirun::function::system::array::insert::Insert;
use kirun::function::system::array::remove_duplicates::RemoveDuplicates;
use kirun::function::system::array::reverse::Reverse;
use kirun::function::system::array::sort::Sort;
use kirun::function::system::object::object_put_value::ObjectPutValue;
use kirun::function::Function;
use kirun::model::FunctionDefinition;
use kirun::runtime::{FunctionExecutionParameters, KIRuntime};
use kirun::{Map, Value};
use serde_json::{json, Value as J};

use crate::common::{function_repo, schema_repo};
use crate::shared_lock;

// ---- definition builders --------------------------------------------------------------------

fn reference(t: &str, key: &str, extra: J) -> J {
    let mut r = json!({ "key": key, "type": t });
    for (k, v) in extra.as_object().unwrap() {
        r[k] = v.clone();
    }
    json!({ key: r })
}

fn value(v: J) -> J {
    reference("VALUE", "k", json!({ "value": v }))
}

fn expr(e: &str) -> J {
    reference("EXPRESSION", "k", json!({ "expression": e }))
}

fn step(name: &str, ns: &str, fun: &str, params: J, after: Option<&str>) -> J {
    let mut s = json!({ "statementName": name, "namespace": ns, "name": fun, "parameterMap": params });
    if let Some(a) = after {
        s["dependentStatements"] = json!({ a: true });
    }
    s
}

/// `GenerateEvent` of `output` with one result per `(name, expression)`.
fn generate(results: &[(&str, &str)], after: &str) -> J {
    let mut refs = serde_json::Map::new();
    for (i, (name, e)) in results.iter().enumerate() {
        let key = format!("r{i}");
        refs.insert(
            key.clone(),
            json!({
                "key": key, "type": "VALUE", "order": i + 1,
                "value": { "name": name, "value": { "isExpression": true, "value": e } }
            }),
        );
    }
    step("ge", "System", "GenerateEvent", json!({ "results": J::Object(refs) }), Some(after))
}

/// Steps that create `Context.x` with `schema_type` and set it to `init`.
fn context_x(schema_type: &str, init: J) -> Vec<(String, J)> {
    vec![
        (
            "create".into(),
            step(
                "create",
                "System.Context",
                "Create",
                json!({ "name": value(json!("x")), "schema": value(json!({ "type": schema_type })) }),
                None,
            ),
        ),
        (
            "init".into(),
            step(
                "init",
                "System.Context",
                "Set",
                json!({ "name": value(json!("Context.x")), "value": value(init) }),
                Some("Steps.create.output"),
            ),
        ),
    ]
}

fn def(steps: Vec<(String, J)>) -> J {
    def_with(steps, json!({}))
}

/// `parameters`: name → schema.
fn def_with(steps: Vec<(String, J)>, parameters: J) -> J {
    let steps: serde_json::Map<String, J> = steps.into_iter().collect();
    let parameters: serde_json::Map<String, J> = parameters
        .as_object()
        .unwrap()
        .iter()
        .map(|(k, s)| (k.clone(), json!({ "parameterName": k, "schema": s })))
        .collect();
    json!({ "name": "inPlaceTest", "namespace": "Test", "parameters": parameters, "steps": steps })
}

/// Runs a definition; the `output` event's results, or the error text.
#[allow(clippy::await_holding_lock)] // the shared test lock, as in the other runtime tests
async fn run(d: J, args: J) -> Result<J, String> {
    let _lock = shared_lock();
    let runtime = KIRuntime::new(FunctionDefinition::from_value(&d).map_err(|e| e.to_string())?, false).unwrap();
    let args: Map<Value> = args.as_object().unwrap().iter().map(|(k, v)| (k.clone(), v.clone())).collect();
    let mut fep = FunctionExecutionParameters::new(function_repo(), schema_repo()).set_arguments(args);
    let mut out = runtime.execute(&mut fep).await.map_err(|e| e.to_string())?;
    let er = out.next().ok_or("no events")?;
    Ok(J::Object(er.get_result().iter().map(|(k, v)| (k.clone(), v.clone())).collect()))
}

/// One step of `ns.fun` on `source` with `params`, `inPlace` absent / false / true, after
/// `Context.x` is set to `init`; returns `Context.x` and the step's result afterwards.
#[allow(clippy::too_many_arguments)]
async fn run_op(
    ns: &str,
    fun: &str,
    schema_type: &str,
    init: J,
    source: &str,
    params: J,
    in_place: Option<bool>,
    result: &str,
) -> Result<(J, J), String> {
    let mut p = params.as_object().unwrap().clone();
    p.insert("source".into(), expr(source));
    if let Some(f) = in_place {
        p.insert("inPlace".into(), value(json!(f)));
    }
    let mut steps = context_x(schema_type, init);
    steps.push(("op".into(), step("op", ns, fun, J::Object(p), Some("Steps.init.output"))));
    let res = format!("Steps.op.output.{result}");
    steps.push(("ge".into(), generate(&[("ctx", "Context.x"), ("res", &res)], "Steps.op.output")));
    let out = run(def(steps), json!({})).await?;
    Ok((out["ctx"].clone(), out["res"].clone()))
}

/// Flag absent, false and true agree on the changed value; only with the flag on is
/// `Context.x` itself changed, and then the result reads that same value.
async fn check(ns: &str, fun: &str, schema_type: &str, init: J, params: J, result: &str) {
    let (ctx0, res0) = run_op(ns, fun, schema_type, init.clone(), "Context.x", params.clone(), None, result)
        .await
        .unwrap_or_else(|e| panic!("{fun} without the flag: {e}"));
    assert_eq!(ctx0, init, "{fun}: without the flag Context.x is unchanged");

    let off = run_op(ns, fun, schema_type, init.clone(), "Context.x", params.clone(), Some(false), result).await;
    assert_eq!(off, Ok((ctx0.clone(), res0.clone())), "{fun}: inPlace = false runs as before");

    let on = run_op(ns, fun, schema_type, init.clone(), "Context.x", params, Some(true), result).await;
    assert_eq!(on, Ok((res0.clone(), res0)), "{fun}: inPlace = true changes Context.x and returns it");
}

// ---- every function -------------------------------------------------------------------------

#[tokio::test]
async fn every_array_function_changes_the_context_value_in_place() {
    let a = "System.Array";
    check(a, "AddFirst", "ARRAY", json!([1, 2, 3]), json!({ "element": value(json!(0)) }), "result").await;
    check(a, "InsertLast", "ARRAY", json!([1, 2]), json!({ "element": value(json!(3)) }), "result").await;
    check(
        a,
        "Insert",
        "ARRAY",
        json!([1, 2, 3]),
        json!({ "offset": value(json!(1)), "element": value(json!(9)) }),
        "result",
    )
    .await;
    check(a, "Delete", "ARRAY", json!([1, 2, 3, 2]), json!({ "element": value(json!(2)) }), "result").await;
    check(a, "DeleteFirst", "ARRAY", json!([1, 2, 3]), json!({}), "result").await;
    check(a, "DeleteLast", "ARRAY", json!([1, 2, 3]), json!({}), "result").await;
    check(
        a,
        "DeleteFrom",
        "ARRAY",
        json!([1, 2, 3, 4, 5]),
        json!({ "srcFrom": value(json!(1)), "length": value(json!(2)) }),
        "result",
    )
    .await;
    check(a, "Concatenate", "ARRAY", json!([1, 2]), json!({ "secondSource": value(json!([3, 4])) }), "result")
        .await;
    check(a, "Sort", "ARRAY", json!([3, 1, 2]), json!({}), "result").await;
    check(a, "Sort", "ARRAY", json!([{ "n": 2 }, { "n": 1 }]), json!({ "keyPath": value(json!("n")) }), "result")
        .await;
    check(a, "Reverse", "ARRAY", json!([1, 2, 3]), json!({}), "result").await;
    check(
        a,
        "Fill",
        "ARRAY",
        json!([1, 2, 3]),
        json!({ "srcFrom": value(json!(1)), "length": value(json!(1)), "element": value(json!("x")) }),
        "result",
    )
    .await;
    check(a, "Rotate", "ARRAY", json!([1, 2, 3, 4]), json!({ "rotateLength": value(json!(1)) }), "result").await;
    check(a, "Shuffle", "ARRAY", json!([7]), json!({}), "result").await;
    check(a, "RemoveDuplicates", "ARRAY", json!([1, 2, 1, 3, 2]), json!({}), "result").await;
}

#[tokio::test]
async fn shuffle_in_place_keeps_the_same_items() {
    let (ctx, res) = run_op(
        "System.Array",
        "Shuffle",
        "ARRAY",
        json!([1, 2, 3, 4, 5]),
        "Context.x",
        json!({}),
        Some(true),
        "result",
    )
    .await
    .unwrap();
    assert_eq!(ctx, res);
    let mut items: Vec<i64> = ctx.as_array().unwrap().iter().map(|v| v.as_i64().unwrap()).collect();
    items.sort();
    assert_eq!(items, vec![1, 2, 3, 4, 5]);
}

#[tokio::test]
async fn both_object_functions_change_the_context_value_in_place() {
    let o = "System.Object";
    check(
        o,
        "ObjectPutValue",
        "OBJECT",
        json!({ "a": 1 }),
        json!({ "key": value(json!("Data.b")), "value": value(json!(2)) }),
        "value",
    )
    .await;
    check(
        o,
        "ObjectPutValue",
        "OBJECT",
        json!({ "a": 1 }),
        json!({ "key": value(json!("Data.b.c[1]")), "value": value(json!(5)) }),
        "value",
    )
    .await;
    check(
        o,
        "ObjectPutValue",
        "OBJECT",
        json!({ "a": 1, "b": 2 }),
        json!({ "key": value(json!("Data.a")), "value": value(J::Null), "deleteKeyOnNull": value(json!(true)) }),
        "value",
    )
    .await;
    check(
        o,
        "ObjectPutValue",
        "OBJECT",
        json!({ "a": 1 }),
        json!({ "key": value(json!("Data.a")), "value": value(json!(9)), "overwrite": value(json!(false)) }),
        "value",
    )
    .await;
    check(o, "ObjectDeleteKey", "OBJECT", json!({ "a": 1, "b": 2 }), json!({ "key": value(json!("a")) }), "value").await;
    check(o, "ObjectDeleteKey", "ARRAY", json!([1, 2, 3]), json!({ "key": value(json!("1")) }), "value").await;
}

// ---- when the flag does not apply, nothing changes --------------------------------------------

#[tokio::test]
async fn a_source_that_is_not_a_plain_context_path_copies_as_before() {
    let params = json!({ "element": value(json!(3)) });
    for source in ["Context.x ?? []", "Context.x.length > 0 ? Context.x : []", "Context . x"] {
        let off = run_op("System.Array", "InsertLast", "ARRAY", json!([1, 2]), source, params.clone(), None, "result").await;
        let on =
            run_op("System.Array", "InsertLast", "ARRAY", json!([1, 2]), source, params.clone(), Some(true), "result").await;
        assert_eq!(on, off, "source {source}");
        if let Ok((ctx, _)) = on {
            assert_eq!(ctx, json!([1, 2]), "source {source}: Context.x untouched");
        }
    }
}

#[tokio::test]
async fn a_computed_index_or_an_arguments_source_copies_as_before() {
    // `Context.x[Arguments.i]` and `Arguments.list`.
    let mut steps = context_x("ARRAY", json!([[1], [2]]));
    steps.push((
        "op".into(),
        step(
            "op",
            "System.Array",
            "InsertLast",
            json!({ "source": expr("Context.x[Arguments.i]"), "element": value(json!(9)), "inPlace": value(json!(true)) }),
            Some("Steps.init.output"),
        ),
    ));
    steps.push((
        "op2".into(),
        step(
            "op2",
            "System.Array",
            "InsertLast",
            json!({ "source": expr("Arguments.list"), "element": value(json!(9)), "inPlace": value(json!(true)) }),
            Some("Steps.op.output"),
        ),
    ));
    steps.push((
        "ge".into(),
        generate(
            &[
                ("ctx", "Context.x"),
                ("res", "Steps.op.output.result"),
                ("list", "Arguments.list"),
                ("res2", "Steps.op2.output.result"),
            ],
            "Steps.op2.output",
        ),
    ));
    let params = json!({ "i": { "type": "INTEGER" }, "list": { "type": "ARRAY" } });
    let out = run(def_with(steps, params), json!({ "i": 1, "list": [5] })).await.unwrap();
    assert_eq!(out["ctx"], json!([[1], [2]]));
    assert_eq!(out["res"], json!([2, 9]));
    assert_eq!(out["list"], json!([5]));
    assert_eq!(out["res2"], json!([5, 9]));
}

#[tokio::test]
async fn a_value_of_the_wrong_type_fails_as_before() {
    let params = json!({ "element": value(json!(3)) });
    let off = run_op("System.Array", "InsertLast", "OBJECT", json!({ "a": 1 }), "Context.x", params.clone(), None, "result")
        .await;
    let on = run_op("System.Array", "InsertLast", "OBJECT", json!({ "a": 1 }), "Context.x", params, Some(true), "result")
        .await;
    assert!(off.is_err());
    assert_eq!(on, off);
}

#[tokio::test]
async fn a_missing_path_fails_as_before() {
    let params = json!({ "element": value(json!(3)) });
    let off =
        run_op("System.Array", "InsertLast", "OBJECT", json!({}), "Context.x.list", params.clone(), None, "result").await;
    let on = run_op("System.Array", "InsertLast", "OBJECT", json!({}), "Context.x.list", params, Some(true), "result").await;
    assert!(off.is_err());
    assert_eq!(on, off);
}

#[tokio::test]
async fn a_failing_step_fails_with_the_same_message() {
    let a = "System.Array";
    let cases = [
        ("Insert", json!({ "offset": value(json!(9)), "element": value(json!(1)) })),
        ("DeleteFrom", json!({ "srcFrom": value(json!(7)) })),
        ("Reverse", json!({ "srcFrom": value(json!(2)), "length": value(json!(5)) })),
        ("Sort", json!({ "findFrom": value(json!(9)) })),
        ("RemoveDuplicates", json!({ "srcFrom": value(json!(1)), "length": value(json!(9)) })),
    ];
    for (fun, params) in cases {
        let off = run_op(a, fun, "ARRAY", json!([3, 1, 2]), "Context.x", params.clone(), None, "result").await;
        let on = run_op(a, fun, "ARRAY", json!([3, 1, 2]), "Context.x", params, Some(true), "result").await;
        assert!(off.is_err(), "{fun} fails");
        assert_eq!(on, off, "{fun}: same error");
    }
    let o = "System.Object";
    let params = json!({ "key": value(json!("Data.a.b")), "value": value(json!(1)) });
    let off = run_op(o, "ObjectPutValue", "OBJECT", json!({ "a": "s" }), "Context.x", params.clone(), None, "value").await;
    let on = run_op(o, "ObjectPutValue", "OBJECT", json!({ "a": "s" }), "Context.x", params, Some(true), "value").await;
    assert!(off.is_err());
    assert_eq!(on, off);
}

// ---- all or nothing ---------------------------------------------------------------------------

fn args(pairs: J) -> Map<Value> {
    pairs.as_object().unwrap().iter().map(|(k, v)| (k.clone(), v.clone())).collect()
}

#[test]
fn a_failing_in_place_change_leaves_the_value_untouched() {
    let arrays: Vec<(Box<dyn Function>, J)> = vec![
        (Box::new(Insert::new()), json!({ "offset": 9, "element": 1 })),
        (Box::new(DeleteFrom::new()), json!({ "srcFrom": 7, "length": -1 })),
        (Box::new(Reverse::new()), json!({ "srcFrom": 2, "length": 5 })),
        (Box::new(Sort::new()), json!({ "findFrom": 9, "length": -1, "ascending": true, "keyPath": "" })),
        (Box::new(RemoveDuplicates::new()), json!({ "srcFrom": 1, "length": 9 })),
    ];
    for (fun, a) in arrays {
        let mut v = json!([3, 1, 2]);
        assert!(fun.execute_in_place(&mut v, &args(a)).is_err(), "{}", fun.get_signature().get_name());
        assert_eq!(v, json!([3, 1, 2]), "{}", fun.get_signature().get_name());
    }

    // ObjectPutValue would create `q` and `w` before failing on index -1; in place it must not.
    let put = ObjectPutValue::new();
    let mut v = json!({ "a": [1] });
    let err = put.execute_in_place(&mut v, &args(json!({ "key": "Data.q.w[-1]", "value": 1, "overwrite": true })));
    assert!(err.is_err());
    assert_eq!(v, json!({ "a": [1] }));

    let mut v = json!({ "a": "s", "b": {} });
    let err = put.execute_in_place(&mut v, &args(json!({ "key": "Data.b.c.d", "value": 1 }))).map(|_| ());
    assert!(err.is_ok());
    assert_eq!(v, json!({ "a": "s", "b": { "c": { "d": 1 } } }));
    let err = put.execute_in_place(&mut v, &args(json!({ "key": "Data.a.b", "value": 1 })));
    assert_eq!(err.unwrap_err().to_string(), "Expected an object but found s");
    assert_eq!(v, json!({ "a": "s", "b": { "c": { "d": 1 } } }));
}

// ---- the result is an alias ---------------------------------------------------------------------

#[tokio::test]
async fn the_result_reads_the_live_value_by_any_path() {
    let mut steps = context_x("ARRAY", json!([{ "a": 1 }]));
    steps.push((
        "op".into(),
        step(
            "op",
            "System.Array",
            "InsertLast",
            json!({ "source": expr("Context.x"), "element": value(json!({ "a": 2 })), "inPlace": value(json!(true)) }),
            Some("Steps.init.output"),
        ),
    ));
    steps.push((
        "ge".into(),
        generate(
            &[
                ("whole", "Steps.op.output"),
                ("item", "Steps.op.output.result[1].a"),
                ("len", "Steps.op.output.result.length"),
            ],
            "Steps.op.output",
        ),
    ));
    let out = run(def(steps), json!({})).await.unwrap();
    assert_eq!(out["whole"], json!({ "result": [{ "a": 1 }, { "a": 2 }] }));
    assert_eq!(out["item"], json!(2));
    assert_eq!(out["len"], json!(2));
}

#[tokio::test]
async fn an_old_write_back_set_after_the_step_still_gives_the_right_value() {
    let mut steps = context_x("ARRAY", json!([1]));
    steps.push((
        "op".into(),
        step(
            "op",
            "System.Array",
            "InsertLast",
            json!({ "source": expr("Context.x"), "element": value(json!(2)), "inPlace": value(json!(true)) }),
            Some("Steps.init.output"),
        ),
    ));
    steps.push((
        "back".into(),
        step(
            "back",
            "System.Context",
            "Set",
            json!({ "name": value(json!("Context.x")), "value": expr("Steps.op.output.result") }),
            Some("Steps.op.output"),
        ),
    ));
    steps.push(("ge".into(), generate(&[("ctx", "Context.x")], "Steps.back.output")));
    assert_eq!(run(def(steps), json!({})).await.unwrap()["ctx"], json!([1, 2]));
}

// ---- loops -------------------------------------------------------------------------------------

/// `ForEachLoop` over `loop_source`, appending each item to `Context.x` (set to `init`).
fn append_loop(init: J, loop_source: &str, in_place: bool) -> J {
    let mut steps = context_x("ARRAY", init);
    steps.push((
        "loop".into(),
        step("loop", "System.Loop", "ForEachLoop", json!({ "source": expr(loop_source) }), Some("Steps.init.output")),
    ));
    steps.push((
        "add".into(),
        step(
            "add",
            "System.Array",
            "InsertLast",
            json!({
                "source": expr("Context.x"),
                "element": expr("Steps.loop.iteration.each"),
                "inPlace": value(json!(in_place))
            }),
            Some("Steps.loop.iteration"),
        ),
    ));
    if !in_place {
        steps.push((
            "back".into(),
            step(
                "back",
                "System.Context",
                "Set",
                json!({ "name": value(json!("Context.x")), "value": expr("Steps.add.output.result") }),
                Some("Steps.add.output"),
            ),
        ));
    }
    steps.push(("ge".into(), generate(&[("ctx", "Context.x")], "Steps.loop.output")));
    def_with(steps, json!({ "src": { "type": "ARRAY", "defaultValue": [] } }))
}

#[tokio::test]
async fn a_loop_builds_the_same_array_with_and_without_the_flag() {
    let src: Vec<i64> = (0..500).collect();
    let off = run(append_loop(json!([]), "Arguments.src", false), json!({ "src": src })).await.unwrap();
    let on = run(append_loop(json!([]), "Arguments.src", true), json!({ "src": src })).await.unwrap();
    assert_eq!(on, off);
    assert_eq!(on["ctx"], json!(src));
}

#[tokio::test]
async fn a_loop_over_the_array_it_changes_walks_the_original_items() {
    let out = run(append_loop(json!([1, 2, 3]), "Context.x", true), json!({})).await.unwrap();
    assert_eq!(out["ctx"], json!([1, 2, 3, 1, 2, 3]));
}

#[tokio::test]
async fn a_loop_with_the_flag_grows_linearly() {
    // Not a benchmark (see bench/): with copies, 4x the items costs ~16x; in place ~4x.
    // The bound is loose on purpose so a slow machine does not fail it.
    async fn time(n: i64) -> f64 {
        let src: Vec<i64> = (0..n).collect();
        let t = Instant::now();
        let out = run(append_loop(json!([]), "Arguments.src", true), json!({ "src": src })).await.unwrap();
        assert_eq!(out["ctx"].as_array().unwrap().len() as i64, n);
        t.elapsed().as_secs_f64()
    }
    let small = time(1_000).await;
    let large = time(4_000).await;
    assert!(large < small * 10.0, "1k items {small:.3}s, 4k items {large:.3}s");
}

#[test]
fn the_flag_is_on_every_function_that_supports_it() {
    use kirun::repository::{KIRunFunctionRepository, Repository};
    let repo = Arc::new(KIRunFunctionRepository::new());
    let names = [
        ("System.Array", "AddFirst"),
        ("System.Array", "InsertLast"),
        ("System.Array", "Insert"),
        ("System.Array", "Delete"),
        ("System.Array", "DeleteFirst"),
        ("System.Array", "DeleteLast"),
        ("System.Array", "DeleteFrom"),
        ("System.Array", "Concatenate"),
        ("System.Array", "Sort"),
        ("System.Array", "Reverse"),
        ("System.Array", "Fill"),
        ("System.Array", "Rotate"),
        ("System.Array", "Shuffle"),
        ("System.Array", "RemoveDuplicates"),
        ("System.Object", "ObjectPutValue"),
        ("System.Object", "ObjectDeleteKey"),
    ];
    let rt = tokio::runtime::Builder::new_current_thread().build().unwrap();
    for (ns, name) in names {
        let f = rt.block_on(repo.find(ns, name)).unwrap_or_else(|| panic!("{ns}.{name}"));
        let p = f.get_signature().get_parameters().get("inPlace").unwrap_or_else(|| panic!("{ns}.{name} inPlace"));
        assert_eq!(p.get_schema().get_default_value(), Some(&json!(false)), "{ns}.{name}");
        assert!(f.in_place().is_some(), "{ns}.{name}");
    }
    for (ns, name) in [("System.Array", "Copy"), ("System.Array", "SubArray"), ("System.Context", "Set")] {
        let f = rt.block_on(repo.find(ns, name)).unwrap();
        assert!(f.get_signature().get_parameters().get("inPlace").is_none(), "{ns}.{name}");
        assert!(f.in_place().is_none(), "{ns}.{name}");
    }
}
