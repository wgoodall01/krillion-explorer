/** What went wrong, in the error's own words, so a screenshot is enough to go on. */
export function ErrorDetail({ error }: { error: Error }) {
  return (
    <p className="mx-auto max-w-2xl font-mono text-sm wrap-anywhere whitespace-pre-wrap text-muted">
      {error.message || error.name}
    </p>
  );
}
