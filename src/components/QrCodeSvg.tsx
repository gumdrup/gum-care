"use client";

import { useMemo } from "react";
import { generateQrMatrix } from "@/lib/care-pass/qr";

interface QrCodeSvgProps {
  value: string;
  size?: number;
  label?: string;
}

export function QrCodeSvg({
  value,
  size = 208,
  label = "Gumdrup Care Pass QR code",
}: QrCodeSvgProps) {
  const matrix = useMemo(() => generateQrMatrix(value), [value]);
  const quietZone = 4;
  const totalModules = matrix.length + quietZone * 2;

  const rects: Array<{ x: number; y: number }> = [];
  for (let r = 0; r < matrix.length; r += 1) {
    const row = matrix[r]!;
    for (let c = 0; c < row.length; c += 1) {
      if (row[c]) {
        rects.push({ x: c + quietZone, y: r + quietZone });
      }
    }
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${totalModules} ${totalModules}`}
      role="img"
      aria-label={label}
      shapeRendering="crispEdges"
      style={{ display: "block", borderRadius: "4px", maxWidth: "100%", height: "auto" }}
    >
      <rect width={totalModules} height={totalModules} fill="#FFFFFF" />
      {rects.map((cell) => (
        <rect
          key={`${cell.x}-${cell.y}`}
          x={cell.x}
          y={cell.y}
          width={1}
          height={1}
          fill="#3B1230"
        />
      ))}
    </svg>
  );
}
