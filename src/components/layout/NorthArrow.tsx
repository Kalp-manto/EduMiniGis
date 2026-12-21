/**
 * 布局视图 - 指北针图案集（SVG 绘制，真北朝上）
 */
export type NorthArrowStyle = 'compassRose' | 'simpleArrow' | 'doubleTriangle' | 'letterN';

export const NORTH_ARROW_STYLES: Array<{ id: NorthArrowStyle; name: string }> = [
  { id: 'compassRose', name: '罗盘玫瑰' },
  { id: 'simpleArrow', name: '简约箭头' },
  { id: 'doubleTriangle', name: '双三角针' },
  { id: 'letterN', name: '字母标识' },
];

export function NorthArrow({ style, size = 64 }: { style: NorthArrowStyle; size?: number }) {
  const common = { width: size, height: size, viewBox: '0 0 100 100' } as const;

  if (style === 'compassRose') {
    return (
      <svg {...common} aria-label="指北针">
        <circle cx="50" cy="50" r="46" fill="#ffffff" stroke="#333" strokeWidth="2.5" />
        <circle cx="50" cy="50" r="38" fill="none" stroke="#999" strokeWidth="1" />
        {/* 四主向长针 */}
        <polygon points="50,6 57,50 50,60 43,50" fill="#d63031" />
        <polygon points="50,6 43,50 50,60 57,50" fill="#333" />
        <polygon points="50,94 43,50 50,40 57,50" fill="#333" />
        <polygon points="94,50 50,57 40,50 50,43" fill="#333" />
        <polygon points="6,50 50,43 60,50 50,57" fill="#333" />
        {/* 四斜向短针 */}
        <polygon points="76,24 57,50 50,43" fill="#888" />
        <polygon points="24,24 43,50 50,43" fill="#888" />
        <polygon points="76,76 50,57 57,50" fill="#888" />
        <polygon points="24,76 43,57 50,57" fill="#888" />
        <text x="50" y="20" textAnchor="middle" fontSize="15" fontWeight="bold" fill="#d63031">N</text>
      </svg>
    );
  }

  if (style === 'simpleArrow') {
    return (
      <svg {...common} aria-label="指北针">
        <circle cx="50" cy="50" r="44" fill="rgba(255,255,255,0.9)" stroke="#333" strokeWidth="2" />
        <polygon points="50,10 68,72 50,58 32,72" fill="#d63031" stroke="#333" strokeWidth="1.5" />
        <text x="50" y="90" textAnchor="middle" fontSize="18" fontWeight="bold" fill="#333">N</text>
      </svg>
    );
  }

  if (style === 'doubleTriangle') {
    return (
      <svg {...common} aria-label="指北针">
        <polygon points="50,6 66,58 50,48" fill="#333" />
        <polygon points="50,6 34,58 50,48" fill="#ffffff" stroke="#333" strokeWidth="2" />
        <line x1="50" y1="6" x2="50" y2="72" stroke="#333" strokeWidth="2" />
        <text x="50" y="92" textAnchor="middle" fontSize="20" fontWeight="bold" fill="#333">N</text>
      </svg>
    );
  }

  // letterN
  return (
    <svg {...common} aria-label="指北针">
      <text x="50" y="40" textAnchor="middle" fontSize="40" fontWeight="bold" fill="#d63031">N</text>
      <polygon points="50,48 62,88 50,78 38,88" fill="#333" />
      <line x1="30" y1="94" x2="70" y2="94" stroke="#333" strokeWidth="2.5" />
    </svg>
  );
}
