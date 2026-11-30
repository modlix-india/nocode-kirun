package com.fincity.nocode.kirun.engine.function.system.array;

import java.util.List;
import java.util.Map;

import com.fincity.nocode.kirun.engine.exception.KIRuntimeException;
import com.fincity.nocode.kirun.engine.model.EventResult;
import com.fincity.nocode.kirun.engine.model.FunctionOutput;
import com.fincity.nocode.kirun.engine.runtime.reactive.ReactiveFunctionExecutionParameters;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonNull;

import reactor.core.publisher.Mono;

public class Insert extends AbstractArrayFunction {

	public Insert() {
		super("Insert", List.of(PARAMETER_ARRAY_SOURCE, PARAMETER_INT_OFFSET, PARAMETER_ANY_ELEMENT, PARAMETER_BOOLEAN_IN_PLACE),
				EVENT_RESULT_ARRAY);
	}

	@Override
	protected Mono<FunctionOutput> internalExecute(ReactiveFunctionExecutionParameters context) {

		JsonArray source = context.getArguments()
				.get(PARAMETER_ARRAY_SOURCE.getParameterName())
				.getAsJsonArray();

		JsonElement offsetElement = context.getArguments()
				.get(PARAMETER_INT_OFFSET.getParameterName());

		var output = context.getArguments()
				.get(PARAMETER_ANY_ELEMENT.getParameterName());

		// As kirun-rust and kirun-js: a missing element or offset, or an offset past the end, fails
		// before anything changes (kirun-java used to append past the end).
		if (output == null || output.isJsonNull() || offsetElement == null || offsetElement.isJsonNull()
				|| offsetElement.getAsInt() > source.size())
			throw new KIRuntimeException("Please provide valid resources to insert at the correct location");

		int offset = offsetElement.getAsInt();

		source = arrayToChange(context, source);
		if (source.size() == 0) {
			if (offset == 0)
				source.add(output);
			return Mono.just(new FunctionOutput(List.of(EventResult.outputOf(Map.of(EVENT_RESULT_NAME, source)))));
		}

		if (offset >= 0)
			insertAt(source, offset, output);
		else
			// As kirun-rust and kirun-js: JS swaps the element down past index 0 into the non-index
			// property `-1`, leaving `undefined` at index 0.
			insertAt(source, 0, JsonNull.INSTANCE);

		return Mono.just(new FunctionOutput(List.of(EventResult.outputOf(Map.of(EVENT_RESULT_NAME, source)))));

	}

	/** Inserts {@code element} at {@code index} (0 to size), shifting the rest up. */
	private static void insertAt(JsonArray array, int index, JsonElement element) {
		array.add(element);
		for (int i = array.size() - 1; i > index; i--)
			array.set(i, array.get(i - 1));
		array.set(index, element);

	}

}
