package com.fincity.nocode.kirun.engine.runtime;

/**
 * The kind of value a function's {@code source} must be for the {@code inPlace} flag to apply
 * (see {@link InPlace}).
 */
public enum InPlaceKind {

	/** The value at the path must be a JsonArray. */
	ARRAY,

	/** The value at the path must be a JsonObject. */
	OBJECT,

	/** The value at the path may be a JsonArray or a JsonObject. */
	ARRAY_OR_OBJECT
}
