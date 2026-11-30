package com.fincity.nocode.kirun.engine.runtime;

import java.util.Collections;
import java.util.IdentityHashMap;
import java.util.Map;
import java.util.Set;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;

/**
 * The containers a single ReactiveKIRuntime execution created itself and may therefore change in
 * place. One instance per execution; a child function run gets its own.
 *
 * Membership is by identity, never by {@code equals}: Gson's JsonObject and JsonArray compare by
 * content, and two equal objects are still two different objects that may be held by different
 * owners.
 */
public class InPlaceOwnership {

	private final Set<JsonElement> owned = Collections.synchronizedSet(Collections.newSetFromMap(new IdentityHashMap<>()));

	public boolean isOwned(JsonElement element) {
		return isContainer(element) && this.owned.contains(element);
	}

	public void own(JsonElement element) {
		if (isContainer(element))
			this.owned.add(element);
	}

	/**
	 * Returns element when owned, otherwise a shallow copy of it that is recorded as owned. Values
	 * that are not a JsonArray or a JsonObject (primitives, null, ...) are returned as they are.
	 */
	public JsonElement ownedCopyOf(JsonElement element) {

		if (!isContainer(element) || this.isOwned(element))
			return element;

		JsonElement copy = shallowCopy(element);
		this.own(copy);
		return copy;
	}

	static boolean isContainer(JsonElement element) {
		return element instanceof JsonArray || element instanceof JsonObject;
	}

	static JsonElement shallowCopy(JsonElement element) {

		if (element instanceof JsonArray array) {
			JsonArray copy = new JsonArray(array.size());
			copy.addAll(array);
			return copy;
		}

		JsonObject copy = new JsonObject();
		for (Map.Entry<String, JsonElement> e : ((JsonObject) element).entrySet())
			copy.add(e.getKey(), e.getValue());
		return copy;
	}
}
