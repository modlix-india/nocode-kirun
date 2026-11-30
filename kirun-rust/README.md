<p align="center">
  <a href="https://kirun.modlix.com">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/modlix-india/nocode-kirun/master/.github/assets/logo-dark.png">
      <img src="https://raw.githubusercontent.com/modlix-india/nocode-kirun/master/.github/assets/logo-light.png" alt="kirun" width="280">
    </picture>
  </a>
</p>

<h3 align="center">kirun-rust: the Rust runtime for KIRun</h3>

<p align="center">
  <a href="https://kirun.modlix.com/playground"><strong>Playground</strong></a> ·
  <a href="https://kirun.modlix.com/docs">Docs</a> ·
  <a href="https://kirun.modlix.com/functions">Functions</a> ·
  <a href="https://github.com/modlix-india/nocode-kirun">GitHub</a>
</p>

<p align="center">
  <a href="https://crates.io/crates/kirun"><img src="https://img.shields.io/crates/v/kirun?style=flat-square&color=7AA2F7&labelColor=0A0B11" alt="crates.io"></a>
  <a href="https://docs.rs/kirun"><img src="https://img.shields.io/docsrs/kirun?style=flat-square&labelColor=0A0B11" alt="docs.rs"></a>
  <a href="https://github.com/modlix-india/nocode-kirun/blob/master/LICENSE"><img src="https://img.shields.io/badge/license-MIT-9ECE6A?style=flat-square&labelColor=0A0B11" alt="MIT License"></a>
</p>

---

Rust runtime for **KIRun** (Kinetic Instructions), the function-graph engine behind
Modlix. It is a port of [kirun-js](https://github.com/modlix-india/nocode-kirun/tree/master/kirun-js) (same layout and names) and runs the
same JSON function definitions. Since 2.0.0 its results follow
[kirun-java](https://github.com/modlix-india/nocode-kirun/tree/master/kirun-java) 4.9.2 where kirun-js
and kirun-java differ (dates, Math result types, operators, schema messages, errors), because the
server functions it runs were written against kirun-java. [DESIGN.md](https://github.com/modlix-india/nocode-kirun/blob/master/kirun-rust/DESIGN.md)
lists each difference.

## Status

Complete port of kirun-js: schema validation and conversion, the expression engine,
every built-in function (System, Context, Loop, JSON, Math, String, Array, Object,
Date), `KIRuntime` with the debug collector, and the DSL compiler and decompiler.

* **Tests:** ported from every file in `kirun-js/__tests__` plus the DSL cases that exist
  only in kirun-py, and the `java_*` files with answers measured on kirun-java. All pass.
* **DSL conformance with kirun-js:** run over the 14,303 stored functions in
  `../test-data/functions`, kirun-rust's compiled JSON is identical for all 14,299
  that kirun-js can process. Decompiled text is identical for 14,298; the one
  difference is listed below.

## Performance

The same workloads and JSON definitions on all three runtimes (Apple Silicon, macOS; median ms,
lower is better). Details and how to rerun: [bench/README.md](https://github.com/modlix-india/nocode-kirun/blob/master/kirun-rust/bench/README.md).

| Workload (median ms) | js | java | rust | rust+mimalloc | rust+mimalloc vs js |
| --- | --- | --- | --- | --- | --- |
| Fibonacci (n=1000) | 4988.9 | 516.0 | 140.9 | 107.9 | 46.2x faster |
| Loop sum (100k) | 1457.0 | 545.5 | 376.3 | 232.5 | 6.3x faster |
| Expression x 200k | 402.7 | 245.9 | 523.7 | 346.8 | 1.2x faster |
| Schema (5,000 records) | 30.4 | 59.4 | 23.4 | 16.5 | 1.8x faster |
| DSL round trip (14k functions) | 1003.4 | n/a | 1208.4 | 791.8 | 1.3x faster |
| Peak memory (fibonacci, loopsum, expression, schema) | 245 MB | 1986 MB | 120 MB | 73 MB | |

The engine allocates many small short-lived values, which V8 and the JVM handle with cheap bump
allocation. With the system allocator Rust is fastest on Fibonacci, loop sum and schema, and behind
on expressions and the DSL; an application that sets `mimalloc` as its global allocator
(`#[global_allocator]`) gets the `rust+mimalloc` column, ahead of kirun-js everywhere and of
kirun-java everywhere except expressions.

## Install

```toml
[dependencies]
kirun = "2"
```

or `cargo add kirun`. The library is used as `kirun` (`use kirun::runtime::KIRuntime;`).

Dates use the process's default zone and locale, as the JVM does: the zone from `TZ` (else
`/etc/timezone`, else the `/etc/localtime` link), the locale from `KIRUN_LOCALE` (else `LC_ALL`,
`LC_TIME`, `LANG`, else `en_US`). To get the same answers as a kirun-java server, set both to that
JVM's values.

### Upgrading from 1.x

* Answers change where kirun-js and kirun-java differ (see DESIGN.md, "Where kirun-rust answers as
  kirun-java"); for example `Floor` and `SquareRoot` return doubles, `Round` is `Math.round`, and
  date patterns are `DateTimeFormatter` patterns.
* `function::system::date::luxon` is gone (`DateTime`, `Zone` and the calendar helpers); the date
  functions are built on `function::system::date::java_time` and `java_format`.

## Layout

The source tree mirrors `kirun-js/src/engine` file for file. See
[DESIGN.md](https://github.com/modlix-india/nocode-kirun/blob/master/kirun-rust/DESIGN.md) for the naming, value and concurrency rules.

```
src/json/schema      Schema model, validators, convertors
src/runtime          KIRuntime, expression engine, token extractors, debug
src/function/system  Built-in functions (Array, String, Math, Date, Object, Loop, Context, JSON)
src/model            FunctionDefinition, Statement, Parameter, Event, ...
src/repository       KIRunFunctionRepository, KIRunSchemaRepository
src/dsl              DSL text <-> FunctionDefinition JSON
tests/<area>         One integration test binary per area, ported from kirun-js/__tests__
examples             dsl_conformance: compares DSL output with kirun-js
```

## Build and test

```bash
cargo build
cargo test                          # everything
cargo test --test array_functions   # one area
```

DSL conformance against kirun-js (needs `../kirun-js/dist` built and the stored
functions in `../test-data/functions`):

```bash
node scripts/js_dsl_dump.js /tmp/js_dsl.jsonl
cargo run --release --example dsl_conformance -- /tmp/js_dsl.jsonl
```

## Quick start

```rust
use std::sync::Arc;
use kirun::function::Function;
use kirun::model::FunctionDefinition;
use kirun::repository::{KIRunFunctionRepository, KIRunSchemaRepository};
use kirun::runtime::{FunctionExecutionParameters, KIRuntime};

async fn run(json: serde_json::Value) -> kirun::Result<()> {
    let fd = FunctionDefinition::from_value(&json)?;
    let runtime = KIRuntime::new(fd, false)?;
    let mut fep = FunctionExecutionParameters::new(
        Arc::new(KIRunFunctionRepository::new()),
        Arc::new(KIRunSchemaRepository::new()),
    )
    .set_arguments(kirun::Map::from([("a".to_string(), serde_json::json!(2))]));
    let mut output = runtime.execute(&mut fep).await?;
    let event = output.next(); // EventResult { name: "output", result: {...} }
    Ok(())
}
```

## Where kirun-rust differs from kirun-js

All of these are deliberate. Each is also commented in the code.

**Values**
* JS `undefined` and `null` are both `Value::Null`. As a result, `String(null)` in an
  expression gives `"undefined"`. The DSL still keeps the difference: a ref with no
  `value` key prints and compiles as `undefined`.
* JSON has no `Infinity` or `NaN`. JS keeps `Infinity` in memory and only writes
  `null` when serialising; Rust stores `null` immediately. This affects arithmetic
  past `f64::MAX`, such as the Fibonacci runtime test after the 1,477th term.

**Built-in functions**
* `JSONParse` error messages are modelled on V8's wording, not copied from V8.
* Date functions port luxon 3.7 on top of chrono and chrono-tz:
  * Month names, weekday names, localized date formats and relative time cover
    English and French; other locales fall back to English.
  * Zone names (`GetTimeZoneOffsetLong`/`Short`) use a small built-in table.
  * `GetNames(TIMEZONES)` lists the chrono-tz zone names instead of Node's
    `Intl` zone list.

**DSL**
* A single-entry type array (`{"type": ["INTEGER"]}`) prints as `INTEGER`, following
  the kirun-py fix; kirun-js prints it as JSON. The one decompile difference in the
  conformance run is this case.
* Integer literals stay integers and literals written with a fraction stay floats,
  so a round trip keeps int vs float (as kirun-py does).
* `dependentStatements` stored as a list of keys is accepted (kirun-py fix).

**Runtime: `catchErrors`, an opt-in extension (kirun-rust only)**
* A step may carry `"catchErrors": true` (DSL: `... AFTER ... IF ... CATCH ERRORS`). When the
  function it calls fails (a nested definition or any other function returning an error) and
  steps of the definition wait on that step's `error` event (`dependentStatements`
  `Steps.<step>.error`, or an expression reading it), those steps run with
  `{"status": 500, "reason": "CHILD_FAILED", "message": <the error's message>,
  "details": {"step": <step>, "function": <namespace.name>}}` (the shape functions raise `error`
  with on purpose) and the run goes on; the steps on its `output` event do not run.
* `reason` is the error's own code when the embedding names one, and the embedding can keep
  its own limits from being caught (`runtime::catch_errors::set_policy`). The runtime's
  iteration guard is never caught.
* Without the property, or with nothing on the step's `error` event, a failure ends the run,
  exactly as before and as in kirun-js and kirun-java. The property is written only when set,
  so other definitions read and write unchanged; kirun-js, kirun-java and kirun-py ignore it
  when they run a definition (their runs end on the failure).

**Runtime: `inPlace`, an opt-in parameter (2.3.0, kirun-rust and kirun-js)**
* The functions that change an array or object take `inPlace` (boolean, default `false`):
  `System.Array` AddFirst, InsertLast, Insert, Delete, DeleteFirst, DeleteLast, DeleteFrom,
  Concatenate (appends `secondSource`), Sort, Reverse, Fill, Rotate, Shuffle, RemoveDuplicates,
  and `System.Object` ObjectPutValue, ObjectDeleteKey.
* With `inPlace = true` and `source` one expression naming a plain `Context.` path (names and
  literal indexes only: no `??`, no computed index) to a value of the right type, the step
  changes that value where it lives: `source` is not copied into the arguments or validated
  element by element, and the change runs under one context write lock. The other arguments are
  validated as usual. A step that fails leaves the value as it was.
* `Steps.<step>.output.result` (`.value` for the object functions) reads that same context value,
  not a copy. It is the live value: a later change to the path shows through.
* Anything else (no flag, another source, a missing path, a value of another type) runs the step
  exactly as before. A `Context.Set` that writes the result back to the same path still works; it
  is the copy the flag avoids, so leave it out.
* In a loop that grows an array this turns quadratic time into linear: 4,000 appends take 22 s
  with copy + `Context.Set` and 14 ms in place (`cargo run --release --example bench -- append`).
* Like an unknown parameter anywhere, `inPlace` fails a run on kirun-rust before 2.3.0, so a
  definition may use it only where the engine has it.

**Kept from JS on purpose**
* `exclusiveMaximum` passes a value equal to the limit.

`anyOf` / `allOf` / `oneOf` are checked as kirun-java checks them (kirun-js was fixed to
match): anyOf returns the value as validated by the first matching schema; allOf and
oneOf return the original value.
