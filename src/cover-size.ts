// Smaller pictures for small covers. Pure.

const SIZES = [100, 200, 300, 400];

/** Apple's covers come in any size: the smallest that is still sharp at `px` pixels. Any other address is left alone. */
export function smallCover(uri: string, px: number): string {
  const size = SIZES.find((s) => s >= px);
  return size ? uri.replace(/\/600x600bb\.(?=[a-z]+$)/i, `/${size}x${size}bb.`) : uri;
}
