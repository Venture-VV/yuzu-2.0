import { touchillMarkVector, type PrintBitmap, type touchillCup } from '@shared/touchill-print';

function Bitmap({ image }: { image: PrintBitmap }) {
  let path = '';
  for (let row = 0; row < image.height; row++) {
    for (let col = 0; col < image.width; col++) {
      if (image.bytes[(row * image.width) / 8 + (col >> 3)]! & (128 >> (col % 8))) path += 'M' + col + ' ' + row + 'h1v1h-1z';
    }
  }
  return <path fill="black" d={path} shapeRendering="crispEdges" />;
}

export function TouchillLogo() {
  return (
    <svg viewBox={touchillMarkVector.box.join(' ')} style={{ width: '9mm', margin: '0 auto 1.5mm' }} aria-label="汤崎 TANGQI">
      {touchillMarkVector.paths.map((d, i) => (
        <path key={i} fill="black" d={d} />
      ))}
    </svg>
  );
}

export function TouchillLabel({ layout }: { layout: NonNullable<ReturnType<typeof touchillCup>> }) {
  const { width, height, parts } = layout;
  const inset = 320 === width ? 0 : 8;
  return (
    <svg viewBox={`0 0 ${width + 2 * inset} ${height}`} style={{ width: '100%', height: '100%', printColorAdjust: 'exact' }} xmlns="http://www.w3.org/2000/svg">
      <g transform={`translate(${inset} 0)`}>
        {[...parts.filter((part) => part.kind === 'ink'), ...parts.filter((part) => part.kind !== 'ink')].map((part, index) => {
          const { left, top } = part;
          if (part.kind === 'image')
            return (
              <g key={index} transform={`translate(${left} ${top})`}>
                <Bitmap image={part.image} />
              </g>
            );
          if (part.kind === 'ink') return <rect key={index} x={left} y={top} width={part.width} height={part.height} rx={part.reverse ? 6 : 0} fill="black" />;
          return (
            <text
              key={index}
              x={left}
              y={top + part.height * 0.86}
              fontSize={part.height}
              fontFamily="Arial, PingFang SC, sans-serif"
              fontWeight={part.height >= 36 ? 700 : 500}
              fill={part.white ? 'white' : 'black'}
              textLength={part.width}
              lengthAdjust="spacingAndGlyphs"
            >
              {part.content}
            </text>
          );
        })}
      </g>
    </svg>
  );
}
