import { decompress } from "fzstd";
import { parquetReadObjects } from "hyparquet";

/** Parquet files compressed with zstd, which is all the ones we write. */
export function readParquet(file: ArrayBuffer, columns?: string[]) {
  return parquetReadObjects({
    file,
    ...(columns && { columns }),
    compressors: { ZSTD: (input, length) => decompress(input, new Uint8Array(length)) },
  });
}
