package com.fincity.nocode.kirun.engine.runtime.expression.tokenextractor;

import java.util.ArrayList;
import java.util.List;

import com.fincity.nocode.kirun.engine.exception.KIRuntimeException;
import com.fincity.nocode.kirun.engine.runtime.InPlaceOwnership;
import com.fincity.nocode.kirun.engine.runtime.expression.Operation;
import com.fincity.nocode.kirun.engine.util.string.StringFormatter;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonNull;
import com.google.gson.JsonObject;

public class ObjectValueSetterExtractor extends TokenValueExtractor {

    private JsonElement store;
    private String prefix;

    public ObjectValueSetterExtractor(JsonElement store, String prefix) {
        super();
        this.store = store;
        this.prefix = prefix;
    }

    public JsonElement getStore() {
        return this.store;
    }

    @Override
    public String getPrefix() {
        return this.prefix;
    }

    public void setStore(JsonElement store) {
        this.store = store;
    }

    public void setValue(String token, JsonElement value, Boolean overwrite, Boolean deleteOnNull) {
        this.store = store.deepCopy();
        this.modifyStore(token, value, overwrite, deleteOnNull);
    }

    @Override
    protected JsonElement getValueInternal(String token) {

        String[] parts = TokenValueExtractor.splitPath(token);
        return this.retrieveElementFrom(token, parts, 1, getStore());

    }

    /**
     * The {@code inPlace} variant of {@link #setValue}, used by ObjectPutValue. The store is the
     * object to change and is not copied. Every existing container along the key that the run does
     * not own is shallow-copied, written into its parent and recorded as owned before the final
     * write, so an object shared with the outside is never changed. The whole key is checked before
     * anything changes: a failing call leaves the store untouched and throws the same message
     * setValue would.
     */
    public void setValueInPlace(String token, JsonElement value, Boolean overwrite, Boolean deleteOnNull,
            InPlaceOwnership ownership) {

        overwrite = overwrite != null ? overwrite : true;
        deleteOnNull = deleteOnNull != null ? deleteOnNull : false;

        PathSteps steps = this.pathSteps(token);

        JsonElement el = this.store;
        for (WalkStep step : steps.walk())
            el = this.peekInto(el, step.segment(), step.nextOp());
        this.checkFinal(el, steps.last());

        el = this.store;
        for (WalkStep step : steps.walk())
            el = this.stepInto(el, step.segment(), step.nextOp(), ownership);
        this.putFinal(el, steps.last(), value, overwrite, deleteOnNull);
    }

    private void modifyStore(String stringToken, JsonElement value, Boolean overwrite, Boolean deleteOnNull) {
        overwrite = overwrite != null ? overwrite : true;
        deleteOnNull = deleteOnNull != null ? deleteOnNull : false;

        PathSteps steps = this.pathSteps(stringToken);

        // Start from index 1 (skip the prefix like 'Store')
        JsonElement el = this.store;

        // Navigate to the parent of the final element
        for (WalkStep step : steps.walk())
            el = this.stepInto(el, step.segment(), step.nextOp(), null);

        // Set the final value
        this.putFinal(el, steps.last(), value, overwrite, deleteOnNull);
    }

    private record WalkStep(String segment, Operation nextOp) {
    }

    private record PathSteps(List<WalkStep> walk, String last) {
    }

    /**
     * Splits a key into the segments to walk through (each with the kind of container to create
     * when it is missing) and the last segment, which is the one written.
     */
    private PathSteps pathSteps(String stringToken) {

        // Use TokenValueExtractor.splitPath to get path segments instead of Expression parsing
        // This is more reliable as it directly handles the path string
        String[] parts = TokenValueExtractor.splitPath(stringToken);

        if (parts.length < 2) {
            throw new KIRuntimeException(
                StringFormatter.format("Invalid path: $", stringToken));
        }

        List<WalkStep> walk = new ArrayList<>();

        // Start from index 1 (skip the prefix like 'Store')
        for (int i = 1; i < parts.length - 1; i++) {
            String part = parts[i];
            String nextPart = parts[i + 1];

            // Parse bracket segments within this part
            String[] segments = parseBracketSegments(part);

            for (int j = 0; j < segments.length; j++) {
                String segment = segments[j];
                boolean isLastSegmentOfPart = (j == segments.length - 1);

                Operation nextOp;
                if (isLastSegmentOfPart) {
                    // This is the last segment of this part, look at the next part
                    boolean isLastPart = (i == parts.length - 2);
                    if (isLastPart) {
                        nextOp = getOpForSegment(parts[parts.length - 1]);
                    } else {
                        nextOp = getOpForSegment(nextPart);
                    }
                } else {
                    // There are more segments in this part, look at the next segment
                    nextOp = isArrayIndex(segments[j + 1]) ? Operation.ARRAY_OPERATOR : Operation.OBJECT_OPERATOR;
                }

                walk.add(new WalkStep(segment, nextOp));
            }
        }

        // Handle the final part (set the value)
        String finalPart = parts[parts.length - 1];
        String[] finalSegments = parseBracketSegments(finalPart);

        // Navigate through all but the last segment of the final part
        for (int j = 0; j < finalSegments.length - 1; j++) {
            String segment = finalSegments[j];
            Operation nextOp = isArrayIndex(finalSegments[j + 1]) ? Operation.ARRAY_OPERATOR : Operation.OBJECT_OPERATOR;
            walk.add(new WalkStep(segment, nextOp));
        }

        return new PathSteps(walk, finalSegments[finalSegments.length - 1]);
    }

    private JsonElement stepInto(JsonElement el, String segment, Operation nextOp, InPlaceOwnership ownership) {
        if (isArrayIndex(segment) && el.isJsonArray())
            return getDataFromArray(el, segment, nextOp, ownership);
        return getDataFromObject(el, stripQuotes(segment), nextOp, ownership);
    }

    /** {@link #stepInto} without changing anything: same checks, a missing container is new. */
    private JsonElement peekInto(JsonElement el, String segment, Operation nextOp) {
        JsonElement je;
        if (isArrayIndex(segment) && el.isJsonArray()) {
            int index = checkArrayIndex(el, segment);
            JsonArray arr = el.getAsJsonArray();
            // An index past the end is padded with nulls by stepInto: a missing element.
            je = index < arr.size() ? arr.get(index) : null;
        } else {
            checkObject(el);
            je = el.getAsJsonObject().get(stripQuotes(segment));
        }
        if (je == null || je.isJsonNull())
            return nextOp == Operation.OBJECT_OPERATOR ? new JsonObject() : new JsonArray();
        return je;
    }

    /** The checks {@link #putFinal} makes before it writes. */
    private void checkFinal(JsonElement el, String lastSegment) {
        if (isArrayIndex(lastSegment) && el.isJsonArray())
            checkArrayIndex(el, lastSegment);
        else
            checkObject(el);
    }

    private void putFinal(JsonElement el, String lastSegment, JsonElement value, Boolean overwrite,
            Boolean deleteOnNull) {
        if (isArrayIndex(lastSegment) && el.isJsonArray()) {
            putDataInArray(el, lastSegment, value, overwrite, deleteOnNull);
        } else {
            putDataInObject(el, stripQuotes(lastSegment), value, overwrite, deleteOnNull);
        }
    }

    /**
     * Parse a path segment that may contain bracket notation.
     * E.g., "addresses[0]" -> ["addresses", "0"]
     * E.g., "obj[\"key\"]" -> ["obj", "key"]
     */
    private String[] parseBracketSegments(String part) {
        List<String> segments = new ArrayList<>();
        int start = 0;
        int i = 0;
        
        while (i < part.length()) {
            if (part.charAt(i) == '[') {
                if (i > start) {
                    segments.add(part.substring(start, i));
                }
                // Find matching ]
                int end = i + 1;
                boolean inQuote = false;
                char quoteChar = 0;
                while (end < part.length()) {
                    if (inQuote) {
                        if (part.charAt(end) == quoteChar && (end == 0 || part.charAt(end - 1) != '\\')) {
                            inQuote = false;
                        }
                    } else {
                        if (part.charAt(end) == '"' || part.charAt(end) == '\'') {
                            inQuote = true;
                            quoteChar = part.charAt(end);
                        } else if (part.charAt(end) == ']') {
                            break;
                        }
                    }
                    end++;
                }
                // Extract bracket content (without the brackets)
                segments.add(part.substring(i + 1, end));
                start = end + 1;
                i = start;
            } else {
                i++;
            }
        }
        
        if (start < part.length()) {
            segments.add(part.substring(start));
        }
        
        return segments.isEmpty() ? new String[]{part} : segments.toArray(new String[0]);
    }
    
    /**
     * Check if a segment is an array index (numeric)
     */
    private boolean isArrayIndex(String segment) {
        // Check if it's a pure number (possibly negative)
        return segment.matches("^-?\\d+$");
    }
    
    /**
     * Strip quotes from a segment if present
     */
    private String stripQuotes(String segment) {
        if ((segment.startsWith("\"") && segment.endsWith("\"")) ||
            (segment.startsWith("'") && segment.endsWith("'"))) {
            return segment.substring(1, segment.length() - 1);
        }
        return segment;
    }
    
    /**
     * Determine the operation type for the next segment
     */
    private Operation getOpForSegment(String segment) {
        // Check if the segment starts with a bracket or is a pure number
        if (isArrayIndex(segment) || segment.startsWith("[")) {
            return Operation.ARRAY_OPERATOR;
        }
        return Operation.OBJECT_OPERATOR;
    }

    private int checkArrayIndex(JsonElement el, String mem) {
        if (!el.isJsonArray())
            throw new KIRuntimeException(
                    StringFormatter.format("Expected an array but found $", el));

        int index;
        try {
            index = Integer.parseInt(mem);
        } catch (Exception e) {
            throw new KIRuntimeException(
                    StringFormatter.format("Expected an array index but found $", mem));
        }

        if (index < 0)
            throw new KIRuntimeException(
                    StringFormatter.format("Array index is out of bound - $", mem));

        return index;
    }

    private void checkObject(JsonElement el) {
        if (el.isJsonArray() || !el.isJsonObject())
            throw new KIRuntimeException(
                    StringFormatter.format("Expected an object but found $", el));
    }

    /**
     * Without ownership this is the existing child (or a new one when missing). With ownership (in
     * place) an existing container child the run does not own is replaced by an owned shallow copy
     * first, and a new child is recorded as owned.
     */
    private JsonElement ownedChild(JsonElement je, Operation nextOp, InPlaceOwnership ownership,
            java.util.function.Consumer<JsonElement> writer) {

        if (je == null || je.isJsonNull()) {
            je = nextOp == Operation.OBJECT_OPERATOR ? new JsonObject() : new JsonArray();
            writer.accept(je);
            if (ownership != null)
                ownership.own(je);
        } else if (ownership != null && !ownership.isOwned(je)) {
            JsonElement copy = ownership.ownedCopyOf(je);
            if (copy != je) { // NOSONAR identity is intended
                writer.accept(copy);
                je = copy;
            }
        }
        return je;
    }

    private JsonElement getDataFromArray(JsonElement el, String mem, Operation nextOp, InPlaceOwnership ownership) {
        int index = checkArrayIndex(el, mem);

        JsonArray arr = el.getAsJsonArray();
        while (index >= arr.size())
            arr.add(JsonNull.INSTANCE);

        return ownedChild(arr.get(index), nextOp, ownership, v -> arr.set(index, v));
    }

    private JsonElement getDataFromObject(JsonElement el, String mem, Operation nextOp, InPlaceOwnership ownership) {
        checkObject(el);

        JsonObject jo = el.getAsJsonObject();
        return ownedChild(jo.get(mem), nextOp, ownership, v -> jo.add(mem, v));
    }

    private void putDataInArray(JsonElement el, String mem, JsonElement value, Boolean overwrite,
            Boolean deleteOnNull) {
        int index = checkArrayIndex(el, mem);

        JsonArray arr = el.getAsJsonArray();
        while (index >= arr.size())
            arr.add(JsonNull.INSTANCE);

        if (Boolean.TRUE.equals(overwrite) || arr.get(index) == null || arr.get(index).isJsonNull()) {
            if (Boolean.TRUE.equals(deleteOnNull) && (value == null || value.isJsonNull())) {
                arr.remove(index);
            } else {
                arr.set(index, value);
            }
        }
    }

    private void putDataInObject(JsonElement el, String mem, JsonElement value, Boolean overwrite,
            Boolean deleteOnNull) {
        checkObject(el);

        JsonObject jo = el.getAsJsonObject();
        if (Boolean.TRUE.equals(overwrite) || jo.get(mem) == null || jo.get(mem).isJsonNull()) {
            if (Boolean.TRUE.equals(deleteOnNull) && (value == null || value.isJsonNull())) {
                jo.remove(mem);
            } else {
                jo.add(mem, value);
            }
        }
    }
}
