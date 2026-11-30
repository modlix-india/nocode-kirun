package com.fincity.nocode.kirun.engine.util.arguments;

import java.util.Map;
import java.util.Map.Entry;
import java.util.stream.Collectors;

import com.fincity.nocode.kirun.engine.exception.KIRuntimeException;
import com.fincity.nocode.kirun.engine.json.schema.Schema;
import com.fincity.nocode.kirun.engine.json.schema.validator.reactive.ReactiveSchemaValidator;
import com.fincity.nocode.kirun.engine.model.FunctionSignature;
import com.fincity.nocode.kirun.engine.model.Parameter;
import com.fincity.nocode.kirun.engine.reactive.ReactiveRepository;
import com.fincity.nocode.kirun.engine.runtime.StatementExecution;
import com.fincity.nocode.kirun.engine.util.ErrorMessageFormatter;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonNull;

import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;
import reactor.util.function.Tuple2;
import reactor.util.function.Tuples;

public class ReactiveArgumentsValidationUtil {

	public static Mono<Map<String, JsonElement>> validateArguments(FunctionSignature signature,
	        final Map<String, JsonElement> arguments, ReactiveRepository<Schema> repository,
	        StatementExecution statementExecution) {
		return validateArguments(signature, arguments, repository, statementExecution, null);
	}

	/**
	 * Validates every argument except {@code skipParameter}, which is left out of the result (used
	 * by the {@code inPlace} flag: the runtime already checked the type of {@code source}, and the
	 * caller puts it back as the very object to change).
	 */
	public static Mono<Map<String, JsonElement>> validateArguments(FunctionSignature signature,
	        final Map<String, JsonElement> arguments, ReactiveRepository<Schema> repository,
	        StatementExecution statementExecution, String skipParameter) {

		return Flux.fromIterable(signature.getParameters()
		        .entrySet())
		        .filter(e -> skipParameter == null || !skipParameter.equals(e.getKey()))
		        .flatMap(e -> validateArgument(arguments, repository, e, e.getValue())

		                .onErrorMap(sve ->
						{
			                String statementName = null;
			                if (statementExecution != null && statementExecution.getStatement() != null)
				                statementName = statementExecution.getStatement()
				                        .getStatementName();

			                String functionName = ErrorMessageFormatter.formatFunctionName(
			                        signature.getNamespace(), signature.getName());
			                String formattedStatementName = ErrorMessageFormatter.formatStatementName(statementName);

			                String errorMessage = ErrorMessageFormatter.buildFunctionExecutionError(
			                        functionName,
			                        formattedStatementName,
			                        ErrorMessageFormatter.formatErrorMessage(sve),
			                        e.getValue().getParameterName(),
			                        e.getValue().getSchema());

			                throw new KIRuntimeException(errorMessage, sve);
		                }))
		        .collect(Collectors.toMap(Map.Entry::getKey, Map.Entry::getValue));
	}

	private static Mono<Entry<String, JsonElement>> validateArgument(final Map<String, JsonElement> arguments,
	        ReactiveRepository<Schema> repository, Entry<String, Parameter> e, Parameter param) {

		JsonElement jsonElement = arguments.get(e.getKey());

		if ((jsonElement == null || jsonElement.isJsonNull()) && !param.isVariableArgument()) {
			return ReactiveSchemaValidator.validate(null, param.getSchema(), repository, jsonElement)
			        .map(element -> Map.entry(e.getKey(), element));
		}

		if (!param.isVariableArgument())
			return ReactiveSchemaValidator.validate(null, param.getSchema(), repository, jsonElement)
			        .map(element -> Map.entry(e.getKey(), element));

		JsonArray array = null;

		if (jsonElement != null && jsonElement.isJsonArray())
			array = jsonElement.getAsJsonArray();
		else {
			array = new JsonArray();
			if (jsonElement != null && !jsonElement.isJsonNull())
				array.add(jsonElement);
			else if (param.getSchema()
			        .getDefaultValue() != null)
				array.add(param.getSchema()
				        .getDefaultValue());
		}

		JsonArray actualArray = array;

		return validateVariableArguments(repository, e, param, actualArray);

	}

	private static Mono<Entry<String, JsonElement>> validateVariableArguments(ReactiveRepository<Schema> repository,
	        Entry<String, Parameter> e, Parameter param, JsonArray actualArray) {
		return Flux.<Tuple2<Integer, JsonElement>>create(sink -> {

			for (int i = 0; i < actualArray.size(); i++)
				sink.next(Tuples.of(i, actualArray.get(i)));

			sink.complete();
		})
		        .flatMap(tup -> ReactiveSchemaValidator.validate(null, param.getSchema(), repository, tup.getT2())
		                .map(v -> tup.mapT2(x -> v)))
		        .collectList()
		        .map(tups ->
				{
			        JsonArray arr = new JsonArray(tups.size());
			        for (int i=0;i<tups.size();i++) arr.add(JsonNull.INSTANCE);

			        for (var tup : tups) {
				        arr.set(tup.getT1(), tup.getT2());
			        }

			        return Map.entry(e.getKey(), arr);
		        });
	}

	private ReactiveArgumentsValidationUtil() {
	}
}