interface Props {
  size?: number;
}

/** MiniGIS 教学站标识：三张错位的几何图层，不使用表情或装饰性位图。 */
export function BrandMark({ size = 26 }: Props) {
  return (
    <svg
      className="brand-mark-svg"
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M16 3 28 9.5 16 16 4 9.5 16 3Z" fill="#1f6feb" />
      <path d="m5 15.5 11 6 11-6" stroke="#1557b0" strokeWidth="2" />
      <path d="m5 21.5 11 6 11-6" stroke="#7aa7df" strokeWidth="2" />
      <path d="M16 7.2 21 10l-5 2.8L11 10l5-2.8Z" fill="#fff" fillOpacity="0.82" />
    </svg>
  );
}
