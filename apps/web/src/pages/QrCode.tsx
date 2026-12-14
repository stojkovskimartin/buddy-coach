import qrcode from "qrcode-generator";

/** A QR code as one SVG path (dark modules on a light quiet zone in both themes, so phone cameras
 * read it). No inline styles: the colours come from the stylesheet (CSP). */
export function QrCode({ value, label, large }: { value: string; label: string; large?: boolean }) {
  const code = qrcode(0, "M");
  code.addData(value);
  code.make();
  const size = code.getModuleCount();
  const quiet = 4;
  let path = "";
  for (let row = 0; row < size; row++)
    for (let col = 0; col < size; col++)
      if (code.isDark(row, col)) path += `M${col + quiet} ${row + quiet}h1v1h-1z`;
  const box = size + 2 * quiet;
  return (
    <svg className={large ? "qr large" : "qr"} role="img" aria-label={label} viewBox={`0 0 ${box} ${box}`} shapeRendering="crispEdges">
      <rect width={box} height={box} />
      <path d={path} />
    </svg>
  );
}
