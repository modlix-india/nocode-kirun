package com.fincity.nocode.kirun.engine.runtime;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNotSame;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.jupiter.api.Assertions.fail;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.UnaryOperator;

import java.util.stream.Stream;

import org.junit.jupiter.api.DynamicTest;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestFactory;

import com.fincity.nocode.kirun.engine.function.reactive.ReactiveFunction;
import com.fincity.nocode.kirun.engine.function.system.array.AbstractArrayFunction;
import com.fincity.nocode.kirun.engine.json.schema.Schema;
import com.fincity.nocode.kirun.engine.json.schema.array.ArraySchemaType;
import com.fincity.nocode.kirun.engine.json.schema.array.ArraySchemaType.ArraySchemaTypeAdapter;
import com.fincity.nocode.kirun.engine.json.schema.object.AdditionalType;
import com.fincity.nocode.kirun.engine.json.schema.object.AdditionalType.AdditionalTypeAdapter;
import com.fincity.nocode.kirun.engine.json.schema.type.SchemaType;
import com.fincity.nocode.kirun.engine.json.schema.type.Type;
import com.fincity.nocode.kirun.engine.json.schema.type.Type.SchemaTypeAdapter;
import com.fincity.nocode.kirun.engine.model.FunctionDefinition;
import com.fincity.nocode.kirun.engine.model.Parameter;
import com.fincity.nocode.kirun.engine.reactive.ReactiveRepository;
import com.fincity.nocode.kirun.engine.repository.reactive.KIRunReactiveFunctionRepository;
import com.fincity.nocode.kirun.engine.repository.reactive.KIRunReactiveSchemaRepository;
import com.fincity.nocode.kirun.engine.runtime.expression.tokenextractor.TokenValueExtractor;
import com.fincity.nocode.kirun.engine.runtime.reactive.ReactiveFunctionExecutionParameters;
import com.fincity.nocode.kirun.engine.runtime.reactive.ReactiveKIRuntime;
import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.google.gson.JsonPrimitive;

import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * The opt-in {@code inPlace} flag (runtime/InPlace): with it a step changes the value at a plain
 * Context path instead of a copy; in every other case the step behaves exactly as without it. A port
 * of kirun-js __tests__/engine/runtime/KIRuntimeInPlaceTest.ts; where kirun-java itself answers
 * differently without the flag (Insert past the end, ObjectDeleteKey on an array, ...), the test
 * checks that the flag changes nothing about that answer.
 */
class KIRuntimeInPlaceTest {

	private static final String ARRAY_NS = "System.Array";
	private static final String OBJECT_NS = "System.Object";

	private static final Gson GSON;

	static {
		AdditionalTypeAdapter additional = new AdditionalTypeAdapter();
		ArraySchemaTypeAdapter arraySchema = new ArraySchemaTypeAdapter();
		GSON = new GsonBuilder().registerTypeAdapter(Type.class, new SchemaTypeAdapter())
				.registerTypeAdapter(AdditionalType.class, additional)
				.registerTypeAdapter(ArraySchemaType.class, arraySchema)
				.create();
		additional.setGson(GSON);
		arraySchema.setGson(GSON);
	}

	// -----------------------------------------------------------------------------------------
	// Definition builders
	// -----------------------------------------------------------------------------------------

	private static JsonElement json(String text) {
		return JsonParser.parseString(text);
	}

	private static JsonObject ref(String type, String field, JsonElement value, Integer order) {
		JsonObject r = new JsonObject();
		r.addProperty("key", "one");
		r.addProperty("type", type);
		r.add(field, value);
		if (order != null)
			r.addProperty("order", order);
		return r;
	}

	private static JsonObject value(Object v) {
		JsonElement je = v instanceof JsonElement e ? e : GSON.toJsonTree(v);
		JsonObject o = new JsonObject();
		o.add("one", ref("VALUE", "value", je, null));
		return o;
	}

	private static JsonObject expr(String expression) {
		JsonObject o = new JsonObject();
		o.add("one", ref("EXPRESSION", "expression", new JsonPrimitive(expression), null));
		return o;
	}

	private static Map<String, JsonObject> params(Object... kv) {
		Map<String, JsonObject> m = new LinkedHashMap<>();
		for (int i = 0; i < kv.length; i += 2)
			m.put((String) kv[i], (JsonObject) kv[i + 1]);
		return m;
	}

	private static JsonObject step(String statementName, String namespace, String name, Map<String, JsonObject> params,
			String... dependentStatements) {
		JsonObject s = new JsonObject();
		s.addProperty("statementName", statementName);
		s.addProperty("namespace", namespace);
		s.addProperty("name", name);
		JsonObject pm = new JsonObject();
		params.forEach(pm::add);
		s.add("parameterMap", pm);
		if (dependentStatements.length > 0) {
			JsonObject deps = new JsonObject();
			for (String d : dependentStatements)
				deps.addProperty(d, true);
			s.add("dependentStatements", deps);
		}
		return s;
	}

	private static JsonObject arrayParameters(String... names) {
		JsonObject p = new JsonObject();
		for (String n : names)
			p.add(n, json("{\"parameterName\":\"" + n + "\",\"schema\":{\"type\":[\"ARRAY\"],\"version\":1}}"));
		return p;
	}

	private static FunctionDefinition definitionWith(JsonObject parameters, JsonObject... steps) {
		JsonObject d = new JsonObject();
		d.addProperty("name", "inPlaceTest");
		d.addProperty("namespace", "Test");
		d.add("parameters", parameters == null ? new JsonObject() : parameters);
		JsonObject st = new JsonObject();
		for (JsonObject s : steps)
			st.add(s.get("statementName")
					.getAsString(), s);
		d.add("steps", st);
		return GSON.fromJson(d, FunctionDefinition.class);
	}

	private static FunctionDefinition definition(JsonObject... steps) {
		return definitionWith(null, steps);
	}

	// -----------------------------------------------------------------------------------------
	// Running
	// -----------------------------------------------------------------------------------------

	private static class PageExtractor extends TokenValueExtractor {

		private final JsonElement store;

		PageExtractor(JsonElement store) {
			this.store = store;
		}

		@Override
		protected JsonElement getValueInternal(String token) {
			return this.retrieveElementFrom(token, TokenValueExtractor.splitPath(token), 1, this.store);
		}

		@Override
		public String getPrefix() {
			return "Page.";
		}

		@Override
		public JsonElement getStore() {
			return this.store;
		}
	}

	private record Run(ReactiveFunctionExecutionParameters fep) {

		JsonElement ctx(String key) {
			return this.fep.getContext()
					.get(key)
					.getElement();
		}

		JsonElement output(String step, String param) {
			return this.fep.getSteps()
					.get(step)
					.get("output")
					.get(param);
		}
	}

	private static Map<String, ContextElement> context(Map<String, JsonElement> values) {
		Map<String, ContextElement> ctx = Collections.synchronizedMap(new LinkedHashMap<>());
		values.forEach((k, v) -> ctx.put(k, new ContextElement(Schema.ofAny(k), v)));
		return ctx;
	}

	private static ReactiveFunctionExecutionParameters fep(ReactiveRepository<ReactiveFunction> fRepo) {
		return new ReactiveFunctionExecutionParameters(fRepo, new KIRunReactiveSchemaRepository());
	}

	private static ReactiveFunctionExecutionParameters fep() {
		return fep(new KIRunReactiveFunctionRepository());
	}

	private static Run run(FunctionDefinition fd, Map<String, JsonElement> ctx, Map<String, JsonElement> args,
			JsonElement page) {
		ReactiveFunctionExecutionParameters fep = fep().setArguments(new HashMap<>(args))
				.setContext(context(ctx));
		if (page != null)
			fep.addTokenValueExtractor(new PageExtractor(page));
		new ReactiveKIRuntime(fd).execute(fep)
				.block();
		return new Run(fep);
	}

	private static Run run(FunctionDefinition fd, Map<String, JsonElement> ctx) {
		return run(fd, ctx, Map.of(), null);
	}

	private static String errorOf(Runnable r) {
		try {
			r.run();
		} catch (Exception e) {
			return e.getMessage();
		}
		fail("Expected the run to fail");
		return null;
	}

	private static String errorOfRun(FunctionDefinition fd, Map<String, JsonElement> ctx) {
		return errorOf(() -> run(fd, ctx));
	}

	// -----------------------------------------------------------------------------------------
	// Every function with the flag: flag off is today's behaviour, flag on changes the Context value.
	// -----------------------------------------------------------------------------------------

	private record Case(String fn, String namespace, String out, String initial, Map<String, JsonObject> params,
			String expected, UnaryOperator<JsonElement> normalize) {

		@Override
		public String toString() {
			return this.fn;
		}
	}

	private static JsonElement sortNumbers(JsonElement v) {
		List<Double> l = new ArrayList<>();
		v.getAsJsonArray()
				.forEach(e -> l.add(e.getAsDouble()));
		Collections.sort(l);
		JsonArray a = new JsonArray();
		l.forEach(a::add);
		return a;
	}

	private static Case arrayCase(String fn, String initial, Map<String, JsonObject> params, String expected) {
		return new Case(fn, ARRAY_NS, "result", initial, params, expected, UnaryOperator.identity());
	}

	static List<Case> cases() {
		return List.of(arrayCase("AddFirst", "[1,2,3]", params("element", value(0)), "[0,1,2,3]"),
				arrayCase("InsertLast", "[1,2,3]", params("element", value(4)), "[1,2,3,4]"),
				arrayCase("Insert", "[1,2,3]", params("offset", value(1), "element", value(9)), "[1,9,2,3]"),
				arrayCase("Delete", "[1,2,3,2]", params("element", value(2)), "[1,3]"),
				arrayCase("DeleteFirst", "[1,2,3]", params(), "[2,3]"),
				arrayCase("DeleteLast", "[1,2,3]", params(), "[1,2]"),
				arrayCase("DeleteFrom", "[1,2,3,4]", params("srcFrom", value(1), "length", value(2)), "[1,4]"),
				arrayCase("Concatenate", "[1,2]", params("secondSource", value(json("[3,4]"))), "[1,2,3,4]"),
				arrayCase("Sort", "[3,1,2]", params(), "[1,2,3]"),
				arrayCase("Reverse", "[1,2,3]", params(), "[3,2,1]"),
				arrayCase("Fill", "[1,2,3]", params("srcFrom", value(1), "element", value(7)), "[1,7,7]"),
				arrayCase("Rotate", "[1,2,3,4]", params("rotateLength", value(1)), "[2,3,4,1]"),
				new Case("Shuffle", ARRAY_NS, "result", "[5,1,4,2,3]", params(), "[1,2,3,4,5]",
						KIRuntimeInPlaceTest::sortNumbers),
				// The first of equal elements is kept, as in kirun-rust and kirun-js.
				arrayCase("RemoveDuplicates", "[1,2,2,3,1]", params(), "[1,2,3]"),
				new Case("ObjectPutValue", OBJECT_NS, "value", "{\"a\":1,\"n\":{\"x\":1}}",
						params("key", value("Data.n.y"), "value", value(2)), "{\"a\":1,\"n\":{\"x\":1,\"y\":2}}",
						UnaryOperator.identity()),
				new Case("ObjectDeleteKey", OBJECT_NS, "value", "{\"a\":1,\"b\":2}", params("key", value("a")),
						"{\"b\":2}", UnaryOperator.identity()));
	}

	private static FunctionDefinition caseDefinition(Case c, Boolean inPlace) {
		Map<String, JsonObject> p = new LinkedHashMap<>();
		p.put("source", expr("Context.target"));
		p.putAll(c.params());
		if (inPlace != null)
			p.put("inPlace", value(inPlace));
		return definition(step("x", c.namespace(), c.fn(), p));
	}

	@Test
	void theSixteenFunctionsAndOnlyTheyDeclareInPlace() {

		KIRunReactiveFunctionRepository repo = new KIRunReactiveFunctionRepository();
		for (Case c : cases()) {
			ReactiveFunction fun = repo.find(c.namespace(), c.fn())
					.block();
			assertNotNull(fun, c.fn());
			Parameter p = fun.getSignature()
					.getParameters()
					.get("inPlace");
			assertNotNull(p, c.fn());
			assertTrue(p.getSchema()
					.getType()
					.contains(SchemaType.BOOLEAN), c.fn());
			assertEquals(new JsonPrimitive(false), p.getSchema()
					.getDefaultValue(), c.fn());
		}
		assertEquals("inPlace", AbstractArrayFunction.PARAMETER_BOOLEAN_IN_PLACE.getParameterName());

		List<String> all = repo.filter("")
				.collectList()
				.block();
		assertTrue(all.size() > 100);

		List<String> withFlag = new ArrayList<>();
		for (String name : all) {
			int dot = name.lastIndexOf('.');
			ReactiveFunction fun = repo.find(name.substring(0, dot), name.substring(dot + 1))
					.block();
			if (fun != null && fun.getSignature()
					.getParameters()
					.containsKey("inPlace"))
				withFlag.add(name);
		}
		Collections.sort(withFlag);

		List<String> expected = new ArrayList<>(cases().stream()
				.map(c -> c.namespace() + "." + c.fn())
				.toList());
		Collections.sort(expected);
		assertEquals(expected, withFlag);
	}

	@TestFactory
	Stream<DynamicTest> flagOff() {
		return cases().stream()
				.map(c -> DynamicTest.dynamicTest(
						c.fn() + ": flag off (absent and false) leaves the Context value and returns a new value",
						() -> flagOff(c)));
	}

	private static void flagOff(Case c) {
		for (Boolean flag : new Boolean[] { null, false }) {
			JsonElement initial = json(c.initial());
			JsonElement snapshot = initial.deepCopy();
			Run r = run(caseDefinition(c, flag), Map.of("target", initial));

			assertSame(initial, r.ctx("target"));
			assertEquals(snapshot, initial);
			JsonElement result = r.output("x", c.out());
			assertNotSame(initial, result);
			assertEquals(json(c.expected()), c.normalize()
					.apply(result));
		}
	}

	@TestFactory
	Stream<DynamicTest> flagOn() {
		return cases().stream()
				.map(c -> DynamicTest.dynamicTest(
						c.fn() + ": flag on changes the Context value; the step result is the same reference",
						() -> flagOn(c)));
	}

	private static void flagOn(Case c) {
		JsonElement initial = json(c.initial());
		JsonElement snapshot = initial.deepCopy();
		Run r = run(caseDefinition(c, true), Map.of("target", initial));

		JsonElement value = r.ctx("target");
		assertEquals(json(c.expected()), c.normalize()
				.apply(value));
		assertSame(value, r.output("x", c.out()));
		// The object given to the Context from outside the run is never changed.
		assertEquals(snapshot, initial);
	}

	@Test
	void secondStepChangesTheCopyTheFirstMade() {
		FunctionDefinition fd = definition(
				step("a", ARRAY_NS, "InsertLast",
						params("source", expr("Context.list"), "element", value(4), "inPlace", value(true))),
				step("b", ARRAY_NS, "InsertLast",
						params("source", expr("Context.list"), "element", value(5), "inPlace", value(true)),
						"Steps.a.output"));
		Run r = run(fd, Map.of("list", json("[1,2,3]")));
		assertEquals(json("[1,2,3,4,5]"), r.ctx("list"));
		assertSame(r.ctx("list"), r.output("a", "result"));
		assertSame(r.ctx("list"), r.output("b", "result"));
	}

	@Test
	void nestedContextPathAndIndexPath() {
		FunctionDefinition fd = definition(
				step("a", ARRAY_NS, "InsertLast",
						params("source", expr("Context.obj.items"), "element", value("z"), "inPlace", value(true))),
				step("b", ARRAY_NS, "DeleteFirst", params("source", expr("Context.grid[1]"), "inPlace", value(true))));
		JsonElement obj = json("{\"items\":[\"x\"],\"other\":1}");
		JsonElement grid = json("[[1],[2,3]]");
		Run r = run(fd, Map.of("obj", obj, "grid", grid));

		assertEquals(json("{\"items\":[\"x\",\"z\"],\"other\":1}"), r.ctx("obj"));
		assertSame(r.ctx("obj")
				.getAsJsonObject()
				.get("items"), r.output("a", "result"));
		assertEquals(json("[[1],[3]]"), r.ctx("grid"));
		assertSame(r.ctx("grid")
				.getAsJsonArray()
				.get(1), r.output("b", "result"));
		// Outside objects untouched, including the containers above the changed value.
		assertEquals(json("{\"items\":[\"x\"],\"other\":1}"), obj);
		assertEquals(json("[[1],[2,3]]"), grid);
	}

	@Test
	void objectPutValueCreatesMissingContainersAndCopiesSharedOnes() {
		JsonElement shared = json("{\"deep\":{\"k\":1}}");
		JsonObject o = new JsonObject();
		o.add("s", shared);
		FunctionDefinition fd = definition(
				step("a", OBJECT_NS, "ObjectPutValue",
						params("source", expr("Context.o"), "key", value("Data.s.deep.k2"), "value", value(2),
								"inPlace", value(true))),
				step("b", OBJECT_NS, "ObjectPutValue", params("source", expr("Context.o"), "key",
						value("Data.fresh.list[1]"), "value", value("v"), "inPlace", value(true)), "Steps.a.output"));
		Run r = run(fd, Map.of("o", o));
		assertEquals(json("{\"s\":{\"deep\":{\"k\":1,\"k2\":2}},\"fresh\":{\"list\":[null,\"v\"]}}"), r.ctx("o"));
		assertSame(r.ctx("o"), r.output("b", "value"));
		assertEquals(json("{\"deep\":{\"k\":1}}"), shared);
		assertEquals(json("{\"s\":{\"deep\":{\"k\":1}}}"), o);
	}

	@Test
	void objectDeleteKeyOnAnArrayAnswersAsWithoutTheFlag() {
		// kirun-js deletes the index; kirun-java's ObjectDeleteKey has always refused an array. The
		// flag changes neither: same message, and the outside array is untouched.
		java.util.function.Function<Boolean, FunctionDefinition> def = inPlace -> definition(step("x", OBJECT_NS,
				"ObjectDeleteKey", params("source", expr("Context.arr"), "key", value("1"), "inPlace", value(inPlace))));
		String off = errorOfRun(def.apply(false), Map.of("arr", json("[1,2,3]")));
		JsonElement original = json("[1,2,3]");
		String on = errorOfRun(def.apply(true), Map.of("arr", original));
		assertEquals(off, on);
		assertEquals(json("[1,2,3]"), original);
	}

	@Test
	void concatenateOfAnArrayWithItselfDoublesIt() {
		FunctionDefinition fd = definition(
				step("a", ARRAY_NS, "InsertLast",
						params("source", expr("Context.list"), "element", value(3), "inPlace", value(true))),
				step("b", ARRAY_NS, "Concatenate", params("source", expr("Context.list"), "secondSource",
						expr("Context.list"), "inPlace", value(true)), "Steps.a.output"));
		Run r = run(fd, Map.of("list", json("[1,2]")));
		assertEquals(json("[1,2,3,1,2,3]"), r.ctx("list"));
	}

	// -----------------------------------------------------------------------------------------
	// Fallbacks: everything that is not a plain Context path to a value of the right type.
	// -----------------------------------------------------------------------------------------

	private static FunctionDefinition insertLast(String source, boolean inPlace, boolean withArg) {
		return definitionWith(withArg ? arrayParameters("arr") : null, step("x", ARRAY_NS, "InsertLast",
				params("source", expr(source), "element", value(9), "inPlace", value(inPlace))));
	}

	@Test
	void argumentsSourceFallsBack() {
		for (boolean flag : new boolean[] { false, true }) {
			JsonElement arr = json("[1,2]");
			Run r = run(insertLast("Arguments.arr", flag, true), Map.of(), Map.of("arr", arr), null);
			assertEquals(json("[1,2]"), arr);
			assertEquals(json("[1,2,9]"), r.output("x", "result"));
			assertNotSame(arr, r.output("x", "result"));
		}
	}

	@Test
	void pageSourceFallsBack() {
		for (boolean flag : new boolean[] { false, true }) {
			JsonObject page = json("{\"list\":[1,2]}").getAsJsonObject();
			Run r = run(insertLast("Page.list", flag, false), Map.of(), Map.of(), page);
			assertEquals(json("[1,2]"), page.get("list"));
			assertEquals(json("[1,2,9]"), r.output("x", "result"));
			assertNotSame(page.get("list"), r.output("x", "result"));
		}
	}

	static List<Object[]> expressionCases() {
		return List.of(new Object[] { "computed index", "Context.a[Context.i]", "{\"a\":[[1,2]],\"i\":0}", "a" },
				// `??` is tested with a path on the right (no [] literal in KIRun expressions).
				new Object[] { "?? fallback", "Context.x ?? Context.y", "{\"x\":[1,2],\"y\":[3]}", "x" },
				new Object[] { "surrounding spaces still apply", "  Context.x  ", "{\"x\":[1,2]}", null });
	}

	private static Map<String, JsonElement> contextOf(String jsonText) {
		Map<String, JsonElement> m = new LinkedHashMap<>();
		json(jsonText).getAsJsonObject()
				.entrySet()
				.forEach(e -> m.put(e.getKey(), e.getValue()));
		return m;
	}

	@TestFactory
	Stream<DynamicTest> expressionSources() {
		return expressionCases().stream()
				.map(a -> DynamicTest.dynamicTest((String) a[0],
						() -> expressionSource((String) a[0], (String) a[1], (String) a[2], (String) a[3])));
	}

	private static void expressionSource(String label, String source, String ctx, String unchangedKey) {
		JsonObject snapshot = json(ctx).getAsJsonObject();
		Run off = run(insertLast(source, false, false), contextOf(ctx));
		Run on = run(insertLast(source, true, false), contextOf(ctx));

		assertEquals(off.output("x", "result"), on.output("x", "result"), label);
		if (unchangedKey != null) {
			assertEquals(snapshot.get(unchangedKey), on.ctx(unchangedKey), label);
			assertNotSame(on.ctx(unchangedKey), on.output("x", "result"), label);
		} else {
			// A plain path with spaces around it is still a plain path.
			assertSame(on.ctx("x"), on.output("x", "result"), label);
		}
	}

	@Test
	void missingPathGivesTheSameError() {
		assertEquals(errorOfRun(insertLast("Context.list.missing", false, false), contextOf("{\"list\":{\"a\":1}}")),
				errorOfRun(insertLast("Context.list.missing", true, false), contextOf("{\"list\":{\"a\":1}}")));
		assertEquals(errorOfRun(insertLast("Context.nothing", false, false), Map.of()),
				errorOfRun(insertLast("Context.nothing", true, false), Map.of()));
	}

	@Test
	void wrongTypeGivesTheSameError() {
		assertEquals(errorOfRun(insertLast("Context.s", false, false), contextOf("{\"s\":\"text\"}")),
				errorOfRun(insertLast("Context.s", true, false), contextOf("{\"s\":\"text\"}")));

		JsonElement objectAsArray = json("{\"a\":1}");
		String off = errorOfRun(insertLast("Context.o", false, false), contextOf("{\"o\":{\"a\":1}}"));
		String on = errorOfRun(insertLast("Context.o", true, false), Map.of("o", objectAsArray));
		assertEquals(off, on);
		assertEquals(json("{\"a\":1}"), objectAsArray);
	}

	@Test
	void objectPutValueOnAnArrayFallsBack() {
		java.util.function.Function<Boolean, FunctionDefinition> put = inPlace -> definition(
				step("x", OBJECT_NS, "ObjectPutValue", params("source", expr("Context.arr"), "key", value("Data.a"),
						"value", value(1), "inPlace", value(inPlace))));
		JsonElement arr = json("[1]");
		String off = errorOfRun(put.apply(false), Map.of("arr", json("[1]")));
		String on = errorOfRun(put.apply(true), Map.of("arr", arr));
		assertEquals(off, on);
		assertEquals(json("[1]"), arr);
	}

	@Test
	void sourceWithTwoReferencesFallsBack() {
		JsonObject source = new JsonObject();
		source.add("one", ref("EXPRESSION", "expression", new JsonPrimitive("Context.list"), 1));
		JsonObject two = ref("EXPRESSION", "expression", new JsonPrimitive("Context.list"), 2);
		two.addProperty("key", "two");
		source.add("two", two);
		FunctionDefinition fd = definition(
				step("x", ARRAY_NS, "InsertLast", params("source", source, "element", value(9), "inPlace", value(true))));
		JsonElement list = json("[1]");
		Run r = run(fd, Map.of("list", list));
		assertEquals(json("[1]"), list);
		assertSame(list, r.ctx("list"));
		assertEquals(json("[1,9]"), r.output("x", "result"));
	}

	// -----------------------------------------------------------------------------------------
	// All or nothing, and ownership.
	// -----------------------------------------------------------------------------------------

	static List<Object[]> failingSteps() {
		return List.of(
				// An offset past the end is refused before anything changes, as in kirun-rust and kirun-js.
				new Object[] { "Insert past the end", "Insert", params("offset", value(9), "element", value(1)) },
				new Object[] { "DeleteFrom out of range", "DeleteFrom", params("srcFrom", value(5)) },
				new Object[] { "Reverse with a bad length", "Reverse", params("srcFrom", value(1), "length", value(9)) },
				new Object[] { "Fill with a negative start", "Fill", params("srcFrom", value(-1), "element", value(1)) },
				new Object[] { "RemoveDuplicates out of range", "RemoveDuplicates",
						params("srcFrom", value(2), "length", value(5)) },
				new Object[] { "Sort out of range", "Sort", params("findFrom", value(7)) });
	}

	@TestFactory
	@SuppressWarnings("unchecked")
	Stream<DynamicTest> failingStepIsAllOrNothing() {
		return failingSteps().stream()
				.map(a -> DynamicTest.dynamicTest(a[0] + " leaves the value untouched and throws the same message",
						() -> failingStep((String) a[0], (String) a[1], (Map<String, JsonObject>) a[2])));
	}

	private static void failingStep(String label, String fn, Map<String, JsonObject> fnParams) {
		java.util.function.Function<Boolean, FunctionDefinition> def = inPlace -> {
			Map<String, JsonObject> p = new LinkedHashMap<>();
			p.put("source", expr("Context.list"));
			p.putAll(fnParams);
			p.put("inPlace", value(inPlace));
			return definition(
					step("first", ARRAY_NS, "InsertLast",
							params("source", expr("Context.list"), "element", value(4), "inPlace", value(true))),
					step("x", ARRAY_NS, fn, p, "Steps.first.output"));
		};

		String offMessage = errorOfRun(def.apply(false), Map.of("list", json("[1,2,3]")));

		// The first step makes the list owned, so the failing step would change it directly.
		JsonElement original = json("[1,2,3]");
		ReactiveFunctionExecutionParameters fep = fep().setContext(context(Map.of("list", original)));
		String onMessage = errorOf(() -> new ReactiveKIRuntime(def.apply(true)).execute(fep)
				.block());

		assertEquals(offMessage, onMessage, label);
		assertEquals(json("[1,2,3,4]"), fep.getContext()
				.get("list")
				.getElement(), label);
		assertEquals(json("[1,2,3]"), original, label);
	}

	@Test
	void failingFirstInPlaceStepLeavesValueAndOutsideArray() {
		JsonElement original = json("[1,2,3]");
		FunctionDefinition fd = definition(step("x", ARRAY_NS, "Insert", params("source", expr("Context.list"),
				"offset", value(9), "element", value(1), "inPlace", value(true))));
		ReactiveFunctionExecutionParameters fep = fep().setContext(context(Map.of("list", original)));
		errorOf(() -> new ReactiveKIRuntime(fd).execute(fep)
				.block());
		assertEquals(json("[1,2,3]"), fep.getContext()
				.get("list")
				.getElement());
		assertEquals(json("[1,2,3]"), original);
	}

	@Test
	void independentInPlaceStepsOnTheSamePathInOneWaveAllApply() {
		FunctionDefinition fd = definition(
				step("a", ARRAY_NS, "InsertLast",
						params("source", expr("Context.list"), "element", value("a"), "inPlace", value(true))),
				step("b", ARRAY_NS, "InsertLast",
						params("source", expr("Context.list"), "element", value("b"), "inPlace", value(true))));
		JsonElement original = new JsonArray();
		Run r = run(fd, Map.of("list", original));
		List<String> items = new ArrayList<>();
		r.ctx("list")
				.getAsJsonArray()
				.forEach(e -> items.add(e.getAsString()));
		Collections.sort(items);
		assertEquals(List.of("a", "b"), items);
		assertEquals(new JsonArray(), original);
	}

	@Test
	void objectPutValueWithABadNestedKeyLeavesTheObjectUntouched() {
		java.util.function.Function<Boolean, FunctionDefinition> def = inPlace -> definition(
				step("first", OBJECT_NS, "ObjectPutValue", params("source", expr("Context.o"), "key", value("Data.made"),
						"value", value(1), "inPlace", value(true))),
				// `x` succeeds (it creates n.m.s); `y` walks into a string and fails.
				step("x", OBJECT_NS, "ObjectPutValue", params("source", expr("Context.o"), "key",
						value("Data.n.m.s.deeper"), "value", value(1), "inPlace", value(inPlace)), "Steps.first.output"),
				step("y", OBJECT_NS, "ObjectPutValue", params("source", expr("Context.o"), "key",
						value("Data.str.inner"), "value", value(1), "inPlace", value(inPlace)), "Steps.x.output"));

		String offMessage = errorOfRun(def.apply(false), contextOf("{\"o\":{\"str\":\"abc\"}}"));
		JsonElement outside = json("{\"str\":\"abc\"}");
		ReactiveFunctionExecutionParameters fep = fep().setContext(context(Map.of("o", outside)));
		String onMessage = errorOf(() -> new ReactiveKIRuntime(def.apply(true)).execute(fep)
				.block());

		assertEquals(offMessage, onMessage);
		assertTrue(onMessage.contains("Expected an object but found"), onMessage);
		assertEquals(json("{\"str\":\"abc\",\"made\":1,\"n\":{\"m\":{\"s\":{\"deeper\":1}}}}"), fep.getContext()
				.get("o")
				.getElement());
		assertEquals(json("{\"str\":\"abc\"}"), outside);
	}

	@Test
	void objectPutValueFailingAfterAMissingContainerChangesNothing() {
		// The key creates `n` and then needs `n.s` to be an object while it is a string: the check
		// runs before anything is written, so no empty `n` is left behind.
		FunctionDefinition fd = definition(
				step("first", OBJECT_NS, "ObjectPutValue", params("source", expr("Context.o"), "key", value("Data.made"),
						"value", value(1), "inPlace", value(true))),
				step("x", OBJECT_NS, "ObjectPutValue", params("source", expr("Context.o"), "key",
						value("Data.list[0].str.inner"), "value", value(1), "inPlace", value(true)),
						"Steps.first.output"));
		JsonElement outside = json("{\"list\":[{\"str\":\"abc\"}]}");
		ReactiveFunctionExecutionParameters fep = fep().setContext(context(Map.of("o", outside)));
		errorOf(() -> new ReactiveKIRuntime(fd).execute(fep)
				.block());
		assertEquals(json("{\"list\":[{\"str\":\"abc\"}],\"made\":1}"), fep.getContext()
				.get("o")
				.getElement());
		assertEquals(json("{\"list\":[{\"str\":\"abc\"}]}"), outside);
	}

	@Test
	void contextValueSetFromArgumentsLeavesTheOutsideObjectUntouched() {
		FunctionDefinition fd = definitionWith(arrayParameters("ext"),
				step("create", "System.Context", "Create",
						params("name", value("list"), "schema", value(json("{\"type\":\"ARRAY\",\"defaultValue\":[]}")))),
				step("set", "System.Context", "Set", params("name", value("Context.list"), "value", expr("Arguments.ext")),
						"Steps.create.output"),
				step("ins", ARRAY_NS, "InsertLast",
						params("source", expr("Context.list"), "element", value("new"), "inPlace", value(true)),
						"Steps.set.output"),
				step("ins2", ARRAY_NS, "AddFirst",
						params("source", expr("Context.list"), "element", value("first"), "inPlace", value(true)),
						"Steps.ins.output"));
		JsonElement ext = json("[\"a\",\"b\"]");
		ReactiveFunctionExecutionParameters fep = fep().setArguments(new HashMap<>(Map.of("ext", ext)));
		new ReactiveKIRuntime(fd).execute(fep)
				.block();

		assertEquals(json("[\"a\",\"b\"]"), ext);
		JsonElement list = fep.getContext()
				.get("list")
				.getElement();
		assertEquals(json("[\"first\",\"a\",\"b\",\"new\"]"), list);
		assertSame(list, fep.getSteps()
				.get("ins2")
				.get("output")
				.get("result"));
	}

	@Test
	void contextElementCreatedFromASchemaDefaultNeverChangesTheSchema() {
		FunctionDefinition fd = definition(
				step("create", "System.Context", "Create",
						params("name", value("list"), "schema", value(json("{\"type\":\"ARRAY\",\"defaultValue\":[1]}")))),
				step("ins", ARRAY_NS, "InsertLast",
						params("source", expr("Context.list"), "element", value(2), "inPlace", value(true)),
						"Steps.create.output"));
		Run r1 = run(fd, Map.of());
		Run r2 = run(fd, Map.of());
		assertEquals(json("[1,2]"), r1.ctx("list"));
		assertEquals(json("[1,2]"), r2.ctx("list"));
	}

	@Test
	void childFunctionGetsItsOwnOwnership() {
		JsonObject childJson = json("""
				{
				  "name": "child", "namespace": "Test",
				  "parameters": { "arr": { "parameterName": "arr", "schema": { "type": ["ARRAY"], "version": 1 } } },
				  "events": { "output": { "name": "output", "parameters": { "result": { "name": "result", "type": "ARRAY" } } } }
				}
				""").getAsJsonObject();
		JsonObject childSteps = new JsonObject();
		childSteps.add("create", step("create", "System.Context", "Create",
				params("name", value("c"), "schema", value(json("{\"type\":\"ARRAY\"}")))));
		childSteps.add("set", step("set", "System.Context", "Set",
				params("name", value("Context.c"), "value", expr("Arguments.arr")), "Steps.create.output"));
		childSteps.add("ins", step("ins", ARRAY_NS, "InsertLast",
				params("source", expr("Context.c"), "element", value("child"), "inPlace", value(true)),
				"Steps.set.output"));
		childSteps.add("out",
				step("out", "System", "GenerateEvent",
						params("eventName", value("output"), "results",
								value(json("{\"name\":\"result\",\"value\":{\"isExpression\":true,"
										+ "\"value\":\"Steps.ins.output.result\"}}"))),
						"Steps.ins.output"));
		childJson.add("steps", childSteps);
		ReactiveKIRuntime childRuntime = new ReactiveKIRuntime(GSON.fromJson(childJson, FunctionDefinition.class));

		FunctionDefinition parentFd = definition(
				step("first", ARRAY_NS, "InsertLast",
						params("source", expr("Context.list"), "element", value("parent"), "inPlace", value(true))),
				step("call", "Test", "child", params("arr", expr("Context.list")), "Steps.first.output"));

		KIRunReactiveFunctionRepository repo = new KIRunReactiveFunctionRepository();
		ReactiveRepository<ReactiveFunction> fRepo = new ReactiveRepository<>() {

			@Override
			public Mono<ReactiveFunction> find(String namespace, String name) {
				return "Test".equals(namespace) && "child".equals(name) ? Mono.just(childRuntime)
						: repo.find(namespace, name);
			}

			@Override
			public Flux<String> filter(String name) {
				return repo.filter(name);
			}
		};

		ReactiveFunctionExecutionParameters fep = fep(fRepo).setContext(context(Map.of("list", new JsonArray())));
		new ReactiveKIRuntime(parentFd).execute(fep)
				.block();

		// The parent's owned list was handed to the child, which does not own it: it copied.
		assertEquals(json("[\"parent\"]"), fep.getContext()
				.get("list")
				.getElement());
		assertEquals(json("[\"parent\",\"child\"]"), fep.getSteps()
				.get("call")
				.get("output")
				.get("result"));
	}

	// -----------------------------------------------------------------------------------------
	// Loops.
	// -----------------------------------------------------------------------------------------

	@Test
	void forEachLoopOverAnArrayThatGrowsInsideTheLoopEndsAfterTheOriginalItems() {
		FunctionDefinition fd = definition(step("loop", "System.Loop", "ForEachLoop", params("source", expr("Context.list"))),
				step("ins", ARRAY_NS, "InsertLast", params("source", expr("Context.list"), "element",
						expr("Steps.loop.iteration.each"), "inPlace", value(true))));
		Run r = run(fd, Map.of("list", json("[1,2,3]")));
		assertEquals(json("[1,2,3,1,2,3]"), r.ctx("list"));
		assertEquals(3, r.output("loop", "value")
				.getAsInt());
	}

	private static FunctionDefinition builder(int count, boolean inPlace, boolean withSet) {
		List<JsonObject> steps = new ArrayList<>();
		steps.add(step("loop", "System.Loop", "CountLoop", params("count", value(count))));
		steps.add(step("ins", ARRAY_NS, "InsertLast", params("source", expr("Context.list"), "element",
				expr("Steps.loop.iteration.index"), "inPlace", value(inPlace))));
		if (withSet)
			steps.add(step("set", "System.Context", "Set",
					params("name", value("Context.list"), "value", expr("Steps.ins.output.result"))));
		return definition(steps.toArray(new JsonObject[0]));
	}

	private record Timed(Run r, long ms) {
	}

	private static Timed timed(FunctionDefinition fd) {
		long start = System.currentTimeMillis();
		Run r = run(fd, Map.of("list", new JsonArray()));
		return new Timed(r, System.currentTimeMillis() - start);
	}

	private static JsonArray range(int n) {
		JsonArray a = new JsonArray(n);
		for (int i = 0; i < n; i++)
			a.add(i);
		return a;
	}

	@Test
	void buildingFiveThousandItemsInPlaceIsFastFlagOffIsQuadratic() {
		int n = 5000;
		int offN = 600; // flag off is O(n^2)

		// Warm the JIT a little so the comparison is about the algorithm.
		timed(builder(200, true, false));
		timed(builder(200, false, true));

		Timed on = timed(builder(n, true, false));
		Timed onWithSet = timed(builder(n, true, true));
		Timed off = timed(builder(offN, false, true));

		assertEquals(range(n), on.r()
				.ctx("list"));
		assertEquals(range(n), onWithSet.r()
				.ctx("list"));
		assertEquals(range(offN), off.r()
				.ctx("list"));

		System.out.println("inPlace: " + n + " items " + on.ms() + " ms (with the redundant Context.Set "
				+ onWithSet.ms() + " ms); flag off: " + offN + " items " + off.ms() + " ms");

		// Sanity bounds only, generous for slow machines.
		assertTrue(on.ms() < 30000, "in place took " + on.ms() + " ms");
		assertTrue(onWithSet.ms() < 60000, "in place with Context.Set took " + onWithSet.ms() + " ms");
		// Eight times the items in place still beats flag off.
		assertTrue(on.ms() < off.ms(), on.ms() + " ms in place vs " + off.ms() + " ms flag off");
	}

	// ---- behaviour aligned with kirun-rust and kirun-js in 4.11.0 ------------------------------

	@Test
	void objectPutValueOverwritesByDefault() {
		FunctionDefinition fd = definition(step("x", "System.Object", "ObjectPutValue",
				params("source", expr("Context.obj"), "key", value("Data.a"), "value", value(2))));
		assertEquals(json("{\"a\":2}"), run(fd, Map.of("obj", json("{\"a\":1}"))).output("x", "value"));
	}

	@Test
	void insertWithANegativeOffsetPutsNullFirst() {
		FunctionDefinition fd = definition(step("x", ARRAY_NS, "Insert",
				params("source", expr("Context.list"), "offset", value(-1), "element", value(9))));
		assertEquals(json("[null,1,2,3]"), run(fd, Map.of("list", json("[1,2,3]"))).output("x", "result"));
	}

	@Test
	void aStepsEventReadGivesTheEventResults() {
		FunctionDefinition fd = definition(
				step("x", ARRAY_NS, "InsertLast", params("source", expr("Context.list"), "element", value(2))),
				step("y", ARRAY_NS, "InsertLast",
						params("source", expr("Context.other"), "element", expr("Steps.x.output")), "Steps.x.output"));
		Run r = run(fd, Map.of("list", json("[1]"), "other", json("[]")));
		assertEquals(json("[{\"result\":[1,2]}]"), r.output("y", "result"));
	}
}
