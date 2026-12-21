import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { GLOSSARY } from '../content/glossary.ts';

/**
 * 行内术语：正文里写 [[gis]] 或 [[gis|地理信息系统]]。
 * 渲染为带虚线下划线的词，点击/聚焦/悬停时弹出课堂解释。
 * 名词注解统一走这里，不再在侧栏重复放一张注解卡。
 */
export function Term({ k, children }: { k: string; children?: ReactNode }) {
  const entry = GLOSSARY[k];
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onOutside);
    return () => document.removeEventListener('pointerdown', onOutside);
  }, [open]);

  if (!entry) return <>{children ?? k}</>;

  return (
    <span
      ref={ref}
      className={`term${open ? ' is-open' : ''}`}
      tabIndex={0}
      role="button"
      aria-expanded={open}
      onClick={(e) => {
        e.stopPropagation();
        setOpen((v) => !v);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          e.stopPropagation();
          setOpen((v) => !v);
        } else if (e.key === 'Escape') {
          setOpen(false);
        }
      }}
    >
      {children ?? entry.term}
      <span className="term-pop" role="tooltip">
        <b>{entry.term}</b>
        <span>{entry.explain}</span>
      </span>
    </span>
  );
}

const TOKEN = /\[\[([a-zA-Z][\w-]*)(?:\|([^\]]+))?\]\]/g;

/** 解析正文中的术语标记；无法识别的键按原样输出，不静默吞字。 */
export function RichText({ text }: { text: string }) {
  const out: ReactNode[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  TOKEN.lastIndex = 0;
  while ((m = TOKEN.exec(text)) !== null) {
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push(
      <Term key={`${m.index}-${m[1]}`} k={m[1]}>
        {m[2] ?? undefined}
      </Term>,
    );
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return <>{out}</>;
}
