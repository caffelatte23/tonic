import * as v from 'valibot';

/** The schema's output, or null when the input does not match it. */
export function parseOrNull<S extends v.GenericSchema>(
  schema: S,
  input: unknown,
): v.InferOutput<S> | null {
  const result = v.safeParse(schema, input);
  return result.success ? result.output : null;
}

/**
 * The schema's output, or a plain Error with the first issue's message. Not valibot's ValiError: over IPC the
 * renderer sees `Error: <message>`, and the message is what it shows.
 */
export function parseOrThrow<S extends v.GenericSchema>(
  schema: S,
  input: unknown,
): v.InferOutput<S> {
  const result = v.safeParse(schema, input, { abortEarly: true });
  if (result.success) return result.output;
  throw new Error(result.issues[0].message);
}

/** A whole number >= 1, the shape of every row id, typed as the branded id `T`. */
export const rowId = <T extends number>() =>
  v.pipe(
    v.number(),
    v.safeInteger(),
    v.minValue(1),
    v.transform((id) => id as T),
  );
