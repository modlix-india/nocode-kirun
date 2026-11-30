package com.fincity.nocode.kirun.engine.function.reactive;

import java.util.HashMap;
import java.util.List;
import java.util.Map;

import com.fincity.nocode.kirun.engine.exception.KIRuntimeException;
import com.fincity.nocode.kirun.engine.json.schema.Schema;
import com.fincity.nocode.kirun.engine.model.Event;
import com.fincity.nocode.kirun.engine.model.FunctionOutput;
import com.fincity.nocode.kirun.engine.model.FunctionSignature;
import com.fincity.nocode.kirun.engine.runtime.InPlace;
import com.fincity.nocode.kirun.engine.runtime.InPlaceKind;
import com.fincity.nocode.kirun.engine.runtime.InPlaceTarget;
import com.fincity.nocode.kirun.engine.runtime.StatementExecution;
import com.google.gson.JsonElement;
import com.fincity.nocode.kirun.engine.runtime.reactive.ReactiveFunctionExecutionParameters;
import com.fincity.nocode.kirun.engine.util.ErrorMessageFormatter;
import com.fincity.nocode.kirun.engine.util.arguments.ReactiveArgumentsValidationUtil;

import reactor.core.publisher.Mono;

public abstract class AbstractReactiveFunction implements ReactiveFunction {

	@Override
	public Map<String, Event> getProbableEventSignature(Map<String, List<Schema>> probableParameters) {
		return this.getSignature()
		        .getEvents();
	}

	@Override
	public Mono<FunctionOutput> execute(ReactiveFunctionExecutionParameters context) {

		try {
			// In place, `source` is the object to change: the runtime already checked its type, so its
			// elements are not validated one by one and it is passed on as the same reference.
			InPlaceTarget inPlaceTarget = context.getInPlaceTarget();
			return ReactiveArgumentsValidationUtil
			        .validateArguments(this.getSignature(), context.getArguments(), context.getSchemaRepository(),
			                context.getStatementExecution(),
			                inPlaceTarget == null ? null : InPlace.SOURCE_PARAMETER_NAME)
			        .map(args -> {
				        if (inPlaceTarget == null)
					        return context.setArguments(args);
				        Map<String, JsonElement> withSource = new HashMap<>(args);
				        withSource.put(InPlace.SOURCE_PARAMETER_NAME, inPlaceTarget.getValue());
				        return context.setArguments(withSource);
			        })
			        .flatMap(this::internalExecute);
		} catch (Exception sve) {
			FunctionSignature signature = this.getSignature();

			String statementName = null;
			StatementExecution statementExecution = context.getStatementExecution();
			if (statementExecution != null && statementExecution.getStatement() != null)
				statementName = statementExecution.getStatement()
				        .getStatementName();

			String functionName = ErrorMessageFormatter.formatFunctionName(
			        signature.getNamespace(), signature.getName());
			String formattedStatementName = ErrorMessageFormatter.formatStatementName(statementName);
			String errorMessage = ErrorMessageFormatter.buildFunctionExecutionError(
			        functionName,
			        formattedStatementName,
			        ErrorMessageFormatter.formatErrorMessage(sve));

			throw new KIRuntimeException(errorMessage, sve);
		}
	}

	/**
	 * Functions that support the {@code inPlace} flag return the kind of value their {@code source}
	 * must be for the flag to apply. Everything else returns null and never runs in place.
	 */
	public InPlaceKind getInPlaceKind() {
		return null;
	}

	protected abstract Mono<FunctionOutput> internalExecute(ReactiveFunctionExecutionParameters context);
}
