import { useState } from "react";
import { downloadSql } from "../lib/krillion_sql.ts";

/** The SQL script that sets up a session on this site's files. */
export function Download() {
  // Never revoked: it's a few kilobytes, wanted for as long as the page is open.
  const [url] = useState(() =>
    URL.createObjectURL(new Blob([downloadSql(location.origin)], { type: "application/sql" })),
  );
  return (
    <a
      href={url}
      download="krillion.sql"
      className="inline-flex min-h-10 items-center rounded-md bg-ink px-4 font-semibold text-sea hover:bg-white"
    >
      Download krillion.sql
    </a>
  );
}
