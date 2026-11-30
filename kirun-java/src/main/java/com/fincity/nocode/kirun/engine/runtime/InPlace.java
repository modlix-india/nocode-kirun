package com.fincity.nocode.kirun.engine.runtime;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;

/**
 * Support for the opt-in {@code inPlace} flag of the array functions (AddFirst, InsertLast, Insert,
 * Delete, DeleteFirst, DeleteLast, DeleteFrom, Concatenate, Sort, Reverse, Fill, Rotate, Shuffle,
 * RemoveDuplicates) and of System.Object ObjectPutValue / ObjectDeleteKey. A port of kirun-js
 * runtime/InPlace.ts.
 *
 * Without the flag these functions copy their {@code source} on every call, the runtime validates
 * every element of it and rebuilds the result into Steps, so a loop that grows a Context array one
 * item at a time is O(n^2). With the flag, and only when the statement's {@code source} is a plain
 * Context path (see {@link #SOURCE_PATH_REGEX}) to a value of the right type, the runtime hands the
 * function the object at that path and the function changes it directly.
 *
 * Ownership: a Context value can be an object that the caller also holds (Context.Set stores the
 * reference it is given). Such an object is never changed. The first in-place change of a path in a
 * run makes a shallow copy, writes it at the Context path and records it in the run's
 * {@link InPlaceOwnership}; later changes in the same run change the copy. Every check that can fail
 * is made before anything changes, so a failing step leaves the value as it was.
 */
public final class InPlace {

	/** Name of the boolean parameter that opts a statement in. */
	public static final String PARAMETER_NAME = "inPlace";

	/** Name of the parameter whose value is changed in place. */
	public static final String SOURCE_PARAMETER_NAME = "source";

	/**
	 * The only {@code source} expressions that qualify: a plain Context path made of identifiers and
	 * literal non-negative indexes. No computed index, no quotes, no operators, no other prefix.
	 */
	public static final Pattern SOURCE_PATH_REGEX = Pattern
			.compile("^Context\\.[A-Za-z_$][A-Za-z0-9_$]*(\\.[A-Za-z_$][A-Za-z0-9_$]*|\\[\\d+\\])*$");

	private static final Pattern FIRST_REGEX = Pattern.compile("^Context\\.([A-Za-z_$][A-Za-z0-9_$]*)");

	private static final Pattern SEGMENT_REGEX = Pattern.compile("\\.([A-Za-z_$][A-Za-z0-9_$]*)|\\[(\\d+)\\]");

	/** One step of the path: a member name, or a literal index (kept as written). */
	private record Segment(String key, String index) {

		boolean isIndex() {
			return this.index != null;
		}
	}

	/**
	 * Resolves the object a statement changes in place, or returns null when the flag does not apply
	 * and the step must run exactly as it does without the flag.
	 *
	 * When the value at the path is not owned by the run yet, it is shallow-copied (and so is every
	 * container above it that the run does not own), the copy is written at the Context path and
	 * recorded as owned, and the copy is returned. This happens before the function runs: the copy
	 * has the same content, so a failing step still leaves the value as it was, and steps of the same
	 * wave that change the same path all change the one copy.
	 *
	 * @param context         the Context of the running ReactiveKIRuntime
	 * @param expression      the statement's single {@code source} EXPRESSION
	 * @param evaluatedSource what the runtime evaluated {@code source} to; the value at the path must
	 *                        be this very object, so the in-place path never disagrees with normal
	 *                        evaluation
	 */
	public static InPlaceTarget resolveTarget(Map<String, ContextElement> context, String expression,
			JsonElement evaluatedSource, InPlaceKind kind, InPlaceOwnership ownership) {

		if (context == null || expression == null || kind == null || ownership == null)
			return null;

		String path = expression.strip();
		if (!SOURCE_PATH_REGEX.matcher(path)
				.matches())
			return null;

		Matcher first = FIRST_REGEX.matcher(path);
		if (!first.find())
			return null;

		// Steps of the same wave can resolve concurrently; the walk, the copies and the write into
		// the Context are one unit per run.
		synchronized (ownership) {

			ContextElement ce = context.get(first.group(1));
			if (ce == null)
				return null;

			List<Segment> segments = new ArrayList<>();
			Matcher m = SEGMENT_REGEX.matcher(path);
			m.region(first.end(), path.length());
			while (m.find())
				segments.add(new Segment(m.group(1), m.group(2)));

			// values[0] is the Context element's value, values[i] the value after segments[i - 1].
			List<JsonElement> values = new ArrayList<>(segments.size() + 1);
			values.add(ce.getElement());
			for (Segment seg : segments) {
				JsonElement next = child(values.get(values.size() - 1), seg);
				if (next == null)
					return null;
				values.add(next);
			}

			JsonElement value = values.get(values.size() - 1);
			if (value != evaluatedSource || !isKind(value, kind)) // NOSONAR identity is intended
				return null;

			if (ownership.isOwned(value))
				return new InPlaceTarget(value, ownership);

			// Copy the value, then every container above it the run does not own, linking each copy
			// into the copy of its parent; the topmost copy goes into the first owned ancestor or
			// into the Context element itself.
			JsonElement target = ownership.ownedCopyOf(value);
			JsonElement childValue = target;
			for (int i = values.size() - 2; i >= 0; i--) {
				JsonElement parent = values.get(i);
				if (ownership.isOwned(parent)) {
					put(parent, segments.get(i), childValue);
					return new InPlaceTarget(target, ownership);
				}
				JsonElement parentCopy = ownership.ownedCopyOf(parent);
				put(parentCopy, segments.get(i), childValue);
				childValue = parentCopy;
			}
			ce.setElement(childValue);

			return new InPlaceTarget(target, ownership);
		}
	}

	/** Reads one path segment the way a plain Context path is read; null when it can't. */
	private static JsonElement child(JsonElement parent, Segment seg) {

		if (parent instanceof JsonArray array) {
			if (!seg.isIndex())
				return null;
			int index = parseIndex(seg.index());
			if (index < 0 || index >= array.size())
				return null;
			return array.get(index);
		}

		// Only JSON containers are walked (and possibly shallow-copied).
		if (!(parent instanceof JsonObject object))
			return null;

		String key = seg.isIndex() ? seg.index() : seg.key();
		// `length` reads a size, never a member; `__proto__` is never a path (as in kirun-js).
		if ("length".equals(key) || "__proto__".equals(key) || !object.has(key))
			return null;

		return object.get(key);
	}

	private static void put(JsonElement parent, Segment seg, JsonElement value) {

		if (parent instanceof JsonArray array)
			array.set(parseIndex(seg.index()), value);
		else
			((JsonObject) parent).add(seg.isIndex() ? seg.index() : seg.key(), value);
	}

	/** The index, or -1 when it does not fit an int (and so is past the end of any array). */
	private static int parseIndex(String index) {
		try {
			return Integer.parseInt(index);
		} catch (NumberFormatException ex) {
			return -1;
		}
	}

	private static boolean isKind(JsonElement value, InPlaceKind kind) {

		boolean isArray = value instanceof JsonArray;
		boolean isObject = value instanceof JsonObject;

		return switch (kind) {
		case ARRAY -> isArray;
		case OBJECT -> isObject;
		case ARRAY_OR_OBJECT -> isArray || isObject;
		};
	}

	private InPlace() {
	}
}
