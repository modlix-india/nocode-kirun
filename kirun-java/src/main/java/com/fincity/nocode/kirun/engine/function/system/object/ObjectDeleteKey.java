package com.fincity.nocode.kirun.engine.function.system.object;

import java.util.List;
import java.util.Map;

import com.fincity.nocode.kirun.engine.function.reactive.AbstractReactiveFunction;
import com.fincity.nocode.kirun.engine.json.schema.Schema;
import com.fincity.nocode.kirun.engine.model.Event;
import com.fincity.nocode.kirun.engine.model.EventResult;
import com.fincity.nocode.kirun.engine.model.FunctionOutput;
import com.fincity.nocode.kirun.engine.model.FunctionSignature;
import com.fincity.nocode.kirun.engine.model.Parameter;
import com.fincity.nocode.kirun.engine.namespaces.Namespaces;
import com.fincity.nocode.kirun.engine.runtime.InPlace;
import com.fincity.nocode.kirun.engine.runtime.InPlaceKind;
import com.fincity.nocode.kirun.engine.runtime.reactive.ReactiveFunctionExecutionParameters;
import com.google.gson.JsonElement;
import com.google.gson.JsonNull;
import com.google.gson.JsonPrimitive;

import reactor.core.publisher.Mono;

public class ObjectDeleteKey extends AbstractReactiveFunction {

	private static final String VALUE = "value";
	private static final String SOURCE = "source";
	private static final String KEY = "key";
	private static final String IN_PLACE = InPlace.PARAMETER_NAME;

	private FunctionSignature signature;

	public ObjectDeleteKey() {

		this.signature = new FunctionSignature().setNamespace(Namespaces.SYSTEM_OBJECT)
		        .setName("ObjectDeleteKey")
		        .setParameters(Map.ofEntries(Parameter.ofEntry(SOURCE, Schema.ofAny(SOURCE)),
		                Parameter.ofEntry(KEY, Schema.ofString(KEY)),
		                Parameter.ofEntry(IN_PLACE,
		                        Schema.ofBoolean(IN_PLACE).setDefaultValue(new JsonPrimitive(false)))))
		        .setEvents(Map.ofEntries(Event.outputEventMapEntry(Map.of(VALUE, Schema.ofAny(VALUE)))));
	}

	public FunctionSignature getSignature() {
		return this.signature;
	}

	@Override
	public InPlaceKind getInPlaceKind() {
		return InPlaceKind.ARRAY_OR_OBJECT;
	}

	protected Mono<FunctionOutput> internalExecute(ReactiveFunctionExecutionParameters context) {

		JsonElement source = context.getArguments()
		        .get(SOURCE);
		String key = context.getArguments()
		        .get(KEY)
		        .getAsString();

		if (source == null || source.isJsonNull())
			return Mono.just(new FunctionOutput(List.of(EventResult.outputOf(Map.of(VALUE, JsonNull.INSTANCE)))));

		if (!context.isInPlace())
			source = source.deepCopy();
		source.getAsJsonObject()
		        .remove(key);

		return Mono.just(new FunctionOutput(List.of(EventResult.outputOf(Map.of(VALUE, source)))));
	}
}
