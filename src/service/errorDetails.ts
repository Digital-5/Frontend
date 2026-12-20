export const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export function errorDetails(error: unknown): string {
  const details: string[] = [];
  const seen = new Set<Error>();

  while (error instanceof Error && !seen.has(error)) {
    seen.add(error);
    const summary = `${error.name}: ${error.message}`;
    const stack = error.stack;
    details.push(!stack ? summary : stack.includes(summary) ? stack : `${summary}\n${stack}`);
    error = error.cause;
  }
  if (!details.length || (error !== undefined && !(error instanceof Error))) {
    details.push(errorText(error));
  }
  return details.join('\nCaused by: ');
}
