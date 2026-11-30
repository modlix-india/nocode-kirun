package com.fincity.nocode.kirun.engine.runtime;

import com.google.gson.JsonElement;

/**
 * What a function receives when the {@code inPlace} flag applies: the object it changes (owned by
 * the run and already at the Context path) and the run's ownership, for functions that also change
 * containers nested inside it (ObjectPutValue).
 */
public class InPlaceTarget {

	private final JsonElement value;
	private final InPlaceOwnership ownership;

	public InPlaceTarget(JsonElement value, InPlaceOwnership ownership) {
		this.value = value;
		this.ownership = ownership;
	}

	public JsonElement getValue() {
		return this.value;
	}

	public InPlaceOwnership getOwnership() {
		return this.ownership;
	}
}
